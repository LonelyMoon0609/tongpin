import { blobs } from "./blobs";
import { formatCamelot, toCamelot } from "./camelot";
import { decodeSharedAudioBuffer } from "./waveform";

export type TrackAnalysis = {
  status: "queued" | "running" | "done" | "error";
  bpm?: number;
  key?: string;
  scale?: string;
  strength?: number;
  confidence?: number;
  ticks?: number[];
  windowStart?: number;
};

type WorkerOk = {
  type: "ok";
  jobId: number;
  trackId: string;
  bpm: number;
  key: string;
  scale: string;
  strength: number;
  confidence: number;
  ticks?: number[];
  windowStart?: number;
};
type WorkerNeed = { type: "need-pcm"; jobId: number; trackId: string };
type WorkerErr = { type: "error"; jobId: number; trackId: string; message: string };

const TARGET_RATE = 44100;
const MAX_SECONDS = 75;

const results = new Map<string, TrackAnalysis>();
const queued = new Set<string>();
const listeners = new Set<() => void>();
const waiters: string[] = [];
let worker: Worker | null = null;
let jobId = 1;
let busy = false;

function emit() {
  for (const fn of listeners) fn();
}

function setResult(id: string, next: TrackAnalysis) {
  results.set(id, next);
  emit();
}

/**
 * Downmix and resample only the analysis window (up to 75s at 44.1kHz mono)
 * before transferring to the worker, avoiding sending 50MB+ raw buffers.
 */
function extractAnalysisWindow(audio: AudioBuffer): { pcm: Float32Array; windowStart: number } {
  const left = audio.getChannelData(0);
  const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
  const sampleRate = audio.sampleRate;
  const duration = left.length / sampleRate;
  if (duration < 3) throw new Error("too-short");
  const start = duration > 24 ? 12 : 0;
  const span = Math.min(MAX_SECONDS, duration - start);
  const outLen = Math.max(1, Math.floor(span * TARGET_RATE));
  const out = new Float32Array(outLen);
  const origin = start * sampleRate;
  const step = sampleRate / TARGET_RATE;
  const last = left.length - 1;
  for (let i = 0; i < outLen; i += 1) {
    const src = origin + i * step;
    const i0 = Math.min(last, Math.max(0, Math.floor(src)));
    const i1 = Math.min(last, i0 + 1);
    const t = src - Math.floor(src);
    const a = left[i0]! * (1 - t) + left[i1]! * t;
    if (right) {
      const b = right[i0]! * (1 - t) + right[i1]! * t;
      out[i] = (a + b) * 0.5;
    } else {
      out[i] = a;
    }
  }
  return { pcm: out, windowStart: start };
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./essentia.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<WorkerOk | WorkerNeed | WorkerErr>) => {
    const msg = event.data;
    if (msg.type === "need-pcm") {
      void decodeAndSendPcm(msg.trackId, msg.jobId);
      return;
    }
    busy = false;
    queued.delete(msg.trackId);
    if (msg.type === "ok") {
      setResult(msg.trackId, {
        status: "done",
        bpm: msg.bpm,
        key: msg.key,
        scale: msg.scale,
        strength: msg.strength,
        confidence: msg.confidence,
        ticks: msg.ticks,
        windowStart: msg.windowStart,
      });
    } else {
      setResult(msg.trackId, { status: "error" });
    }
    pump();
  };
  worker.onerror = () => {
    busy = false;
    pump();
  };
  return worker;
}

async function decodeAndSendPcm(trackId: string, currentJob: number) {
  try {
    const audio = await decodeSharedAudioBuffer(trackId);
    const { pcm, windowStart } = extractAnalysisWindow(audio);
    getWorker().postMessage(
      {
        type: "analyze-pcm",
        jobId: currentJob,
        trackId,
        samples: pcm,
        sampleRate: TARGET_RATE,
        windowStart,
      },
      [pcm.buffer],
    );
  } catch {
    busy = false;
    queued.delete(trackId);
    setResult(trackId, { status: "error" });
    pump();
  }
}

function pump() {
  if (busy) return;
  const id = waiters.shift();
  if (!id) return;
  if (!blobs.has(id)) {
    queued.delete(id);
    setResult(id, { status: "error" });
    pump();
    return;
  }
  busy = true;
  setResult(id, { status: "running" });
  const currentJob = jobId;
  jobId += 1;
  void decodeAndSendPcm(id, currentJob);
}

export function getAnalysis(id: string | undefined | null): TrackAnalysis | undefined {
  if (!id) return undefined;
  return results.get(id);
}

export function subscribeAnalysis(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function requestAnalysis(id: string) {
  if (typeof window === "undefined") return;
  const current = results.get(id);
  if (current && current.status !== "error") return;
  if (queued.has(id)) return;
  if (!blobs.has(id)) return;
  queued.add(id);
  setResult(id, { status: "queued" });
  waiters.push(id);
  pump();
}

export function formatAnalysis(info: TrackAnalysis | undefined) {
  if (!info) return "";
  if (info.status === "queued" || info.status === "running") return "分析中";
  if (info.status !== "done" || !info.bpm || !info.key) return "";
  const bpm = Math.round(info.bpm);
  const key = info.key.replace(/#/g, "♯");
  const scale = info.scale === "minor" ? "小调" : "大调";
  const camelot = formatCamelot(info.key, info.scale);
  return camelot ? `${bpm} BPM · ${key} ${scale} · ${camelot}` : `${bpm} BPM · ${key} ${scale}`;
}

export function formatCamelotHint(info: TrackAnalysis | undefined) {
  if (!info || info.status !== "done") return "";
  const hit = toCamelot(info.key, info.scale);
  if (!hit) return "";
  return `可混 ${hit.neighbors.join(" / ")}`;
}
