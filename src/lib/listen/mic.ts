export type Levels = { bass: number; mid: number; high: number };

export const ZERO_LEVELS: Levels = { bass: 0, mid: 0, high: 0 };

export function levelsFromSpectrum(spec: Uint8Array | null): Levels {
  if (!spec || spec.length < 16) return ZERO_LEVELS;
  const avg = (from: number, to: number) => {
    let sum = 0;
    const end = Math.min(to, spec.length);
    for (let i = from; i < end; i += 1) sum += spec[i] ?? 0;
    const n = Math.max(1, end - from);
    return Math.min(1, sum / n / 255);
  };
  return {
    bass: avg(1, 8),
    mid: avg(8, 28),
    high: avg(28, 90),
  };
}

export function mergeLevels(a: Levels, b: Levels): Levels {
  return {
    bass: Math.max(a.bass, b.bass),
    mid: Math.max(a.mid, b.mid),
    high: Math.max(a.high, b.high),
  };
}

type MicState = {
  stream: MediaStream | null;
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  freq: Uint8Array<ArrayBuffer> | null;
};

const mic: MicState = { stream: null, ctx: null, analyser: null, freq: null };
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function micEnabled() {
  return Boolean(mic.stream);
}

export function onMicChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export async function startMic() {
  if (mic.stream) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    video: false,
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.72;
  ctx.createMediaStreamSource(stream).connect(analyser);
  if (ctx.state === "suspended") await ctx.resume();
  mic.stream = stream;
  mic.ctx = ctx;
  mic.analyser = analyser;
  mic.freq = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>;
  emit();
}

export function stopMic() {
  mic.stream?.getTracks().forEach((t) => t.stop());
  void mic.ctx?.close();
  mic.stream = null;
  mic.ctx = null;
  mic.analyser = null;
  mic.freq = null;
  emit();
}

export function micLevels(): Levels {
  if (!mic.analyser || !mic.freq) return ZERO_LEVELS;
  mic.analyser.getByteFrequencyData(mic.freq);
  return levelsFromSpectrum(mic.freq);
}

export function micSpectrum(): Uint8Array<ArrayBuffer> | null {
  if (!mic.analyser || !mic.freq) return null;
  mic.analyser.getByteFrequencyData(mic.freq);
  return mic.freq;
}
