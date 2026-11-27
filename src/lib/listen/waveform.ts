import { blobs } from "./blobs";
import { useListenStore } from "./store";

export type WaveformPeaks = {
  status: "queued" | "running" | "done" | "error";
  mins: Float32Array;
  maxs: Float32Array;
  duration: number;
};

// 9600 high-resolution transient buckets (~40 sample points per second for a 4-minute track)
const BUCKETS = 9600;
const cache = new Map<string, WaveformPeaks>();
const queued = new Set<string>();
const waiters: string[] = [];
const listeners = new Set<() => void>();
let busy = false;
let decodeCtx: AudioContext | null = null;

const inflightDecode = new Map<string, Promise<AudioBuffer>>();
let recentBuffer: { id: string; audio: AudioBuffer; timer: ReturnType<typeof setTimeout> } | null = null;

export function decodeSharedAudioBuffer(id: string): Promise<AudioBuffer> {
  if (recentBuffer?.id === id) {
    return Promise.resolve(recentBuffer.audio);
  }
  const existing = inflightDecode.get(id);
  if (existing) return existing;

  const job = (async () => {
    const entry = blobs.get(id);
    if (!entry) throw new Error("missing-blob");
    const buffer = await (await fetch(entry.url)).arrayBuffer();
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) throw new Error("no-audio-context");
    decodeCtx ??= new Ctx();
    if (decodeCtx.state === "suspended") await decodeCtx.resume().catch(() => {});
    const audio = await decodeCtx.decodeAudioData(buffer.slice(0));

    // Backfill sampleRate / channels / duration on the track if missing
    useListenStore.getState().applyTags(id, {
      sampleRate: audio.sampleRate,
      channels: audio.numberOfChannels,
      duration: audio.duration,
    });

    if (recentBuffer) clearTimeout(recentBuffer.timer);
    const timer = setTimeout(() => {
      if (recentBuffer?.id === id) recentBuffer = null;
    }, 2500);
    recentBuffer = { id, audio, timer };
    return audio;
  })().finally(() => {
    inflightDecode.delete(id);
  });

  inflightDecode.set(id, job);
  return job;
}

function emit() {
  for (const fn of listeners) fn();
}

function setWave(id: string, next: WaveformPeaks) {
  cache.set(id, next);
  emit();
}

function peaksFromBuffer(audio: AudioBuffer): Pick<WaveformPeaks, "mins" | "maxs" | "duration"> {
  const left = audio.getChannelData(0);
  const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
  const total = left.length;
  const buckets = Math.min(BUCKETS, Math.max(256, Math.floor(total / 4)));
  const mins = new Float32Array(buckets);
  const maxs = new Float32Array(buckets);
  const step = total / buckets;

  for (let i = 0; i < buckets; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let lo = 0;
    let hi = 0;
    for (let s = start; s < end; s += 1) {
      let v = left[s] ?? 0;
      if (right) v = (v + (right[s] ?? 0)) * 0.5;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    mins[i] = lo;
    maxs[i] = hi;
  }
  return { mins, maxs, duration: audio.duration };
}

function pump() {
  if (busy) return;
  const id = waiters.shift();
  if (!id) return;
  if (!blobs.has(id)) {
    queued.delete(id);
    setWave(id, { status: "error", mins: new Float32Array(), maxs: new Float32Array(), duration: 0 });
    pump();
    return;
  }
  busy = true;
  setWave(id, { status: "running", mins: new Float32Array(), maxs: new Float32Array(), duration: 0 });
  void (async () => {
    try {
      const audio = await decodeSharedAudioBuffer(id);
      const peaks = peaksFromBuffer(audio);
      queued.delete(id);
      setWave(id, { status: "done", ...peaks });
    } catch {
      queued.delete(id);
      setWave(id, { status: "error", mins: new Float32Array(), maxs: new Float32Array(), duration: 0 });
    } finally {
      busy = false;
      pump();
    }
  })();
}

export function getWaveform(id: string | undefined | null): WaveformPeaks | undefined {
  if (!id) return undefined;
  return cache.get(id);
}

export function subscribeWaveform(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function requestWaveform(id: string) {
  if (typeof window === "undefined") return;
  const current = cache.get(id);
  if (current && current.status !== "error") return;
  if (queued.has(id)) return;
  if (!blobs.has(id)) return;
  queued.add(id);
  setWave(id, { status: "queued", mins: new Float32Array(), maxs: new Float32Array(), duration: 0 });
  waiters.push(id);
  pump();
}

export function beatPhase(ticks: number[] | undefined, windowStart: number, bpm: number) {
  const period = 60 / bpm;
  if (!Number.isFinite(period) || period <= 0) return 0;
  if (!ticks?.length) return 0;
  let x = 0;
  let y = 0;
  for (const tick of ticks) {
    const abs = tick + windowStart;
    let m = abs % period;
    if (m < 0) m += period;
    const ang = (m / period) * Math.PI * 2;
    x += Math.cos(ang);
    y += Math.sin(ang);
  }
  const ang = Math.atan2(y, x);
  let phase = (ang / (Math.PI * 2)) * period;
  if (phase < 0) phase += period;
  return phase;
}
