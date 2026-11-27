import { EssentiaWASM } from "essentia.js/dist/essentia-wasm.es.js";
import Essentia from "essentia.js/dist/essentia.js-core.es.js";

const TARGET_RATE = 44100;
const MAX_SECONDS = 75;

type InMsg =
  | { type: "analyze-bytes"; jobId: number; trackId: string; buffer: ArrayBuffer }
  | {
      type: "analyze-pcm";
      jobId: number;
      trackId: string;
      samples: Float32Array;
      sampleRate: number;
      windowStart?: number;
    };

type OutMsg =
  | {
      type: "ok";
      jobId: number;
      trackId: string;
      bpm: number;
      key: string;
      scale: string;
      strength: number;
      confidence: number;
      ticks: number[];
      windowStart: number;
    }
  | { type: "need-pcm"; jobId: number; trackId: string }
  | { type: "error"; jobId: number; trackId: string; message: string };

let essentia: Essentia | null = null;
let boot: Promise<Essentia> | null = null;

function waitRuntime() {
  const wasm = EssentiaWASM as typeof EssentiaWASM & { calledRun?: boolean };
  if (wasm.calledRun) return Promise.resolve(wasm);
  return new Promise<typeof EssentiaWASM>((resolve) => {
    const prev = wasm.onRuntimeInitialized;
    wasm.onRuntimeInitialized = () => {
      prev?.();
      resolve(wasm);
    };
  });
}

async function getEngine() {
  if (essentia) return essentia;
  if (!boot) {
    boot = waitRuntime().then((wasm) => new Essentia(wasm));
  }
  essentia = await boot;
  return essentia;
}

function mixAndResample(channel: Float32Array, other: Float32Array | null, sampleRate: number) {
  const duration = channel.length / sampleRate;
  if (duration < 3) throw new Error("too-short");
  const start = duration > 24 ? 12 : 0;
  const span = Math.min(MAX_SECONDS, duration - start);
  const outLen = Math.max(1, Math.floor(span * TARGET_RATE));
  const out = new Float32Array(outLen);
  const origin = start * sampleRate;
  const step = sampleRate / TARGET_RATE;
  const last = channel.length - 1;
  for (let i = 0; i < outLen; i += 1) {
    const src = origin + i * step;
    const i0 = Math.min(last, Math.max(0, Math.floor(src)));
    const i1 = Math.min(last, i0 + 1);
    const t = src - Math.floor(src);
    const a = channel[i0]! * (1 - t) + channel[i1]! * t;
    if (other) {
      const b = other[i0]! * (1 - t) + other[i1]! * t;
      out[i] = (a + b) * 0.5;
    } else {
      out[i] = a;
    }
  }
  return { pcm: out, windowStart: start };
}

async function decodeBytes(buffer: ArrayBuffer) {
  const Ctx =
    (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ??
    (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctx) throw new Error("no-decode");
  const probe = new Ctx(1, 8, TARGET_RATE);
  const decoded = await probe.decodeAudioData(buffer.slice(0));
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
  return mixAndResample(left, right, decoded.sampleRate);
}

function deleteVec(value: { delete?: () => void } | undefined) {
  try {
    value?.delete?.();
  } catch {
    /* already freed */
  }
}

function toTicks(engine: Essentia, vec: { delete?: () => void } | undefined) {
  if (!vec) return [] as number[];
  try {
    const arr = engine.vectorToArray(vec);
    return Array.from(arr, (n) => Number(n)).filter((n) => Number.isFinite(n));
  } catch {
    return [];
  }
}

function analyzePcm(engine: Essentia, samples: Float32Array, sampleRate: number, initialWindowStart = 0) {
  const mixed =
    sampleRate === TARGET_RATE && samples.length / sampleRate <= MAX_SECONDS + 1
      ? { pcm: samples, windowStart: initialWindowStart }
      : mixAndResample(samples, null, sampleRate);
  const vec = engine.arrayToVector(mixed.pcm);
  try {
    const rhythm = engine.RhythmExtractor2013(vec, 208, "multifeature", 40);
    const tonal = engine.KeyExtractor(vec);
    const bpm = Number(rhythm.bpm) || 0;
    const confidence = Number(rhythm.confidence) || 0;
    const ticks = toTicks(engine, rhythm.ticks);
    deleteVec(rhythm.ticks);
    deleteVec(rhythm.estimates);
    deleteVec(rhythm.bpmIntervals);
    return {
      bpm,
      confidence,
      key: String(tonal.key || ""),
      scale: String(tonal.scale || ""),
      strength: Number(tonal.strength) || 0,
      ticks,
      windowStart: mixed.windowStart,
    };
  } finally {
    deleteVec(vec);
  }
}

function reply(msg: OutMsg) {
  postMessage(msg);
}

self.onmessage = (event: MessageEvent<InMsg>) => {
  const data = event.data;
  void (async () => {
    try {
      const engine = await getEngine();
      let samples: Float32Array;
      let rate = TARGET_RATE;
      let windowStart = 0;
      if (data.type === "analyze-bytes") {
        try {
          const decoded = await decodeBytes(data.buffer);
          samples = decoded.pcm;
          windowStart = decoded.windowStart;
        } catch {
          reply({ type: "need-pcm", jobId: data.jobId, trackId: data.trackId });
          return;
        }
      } else {
        samples = data.samples;
        rate = data.sampleRate;
        windowStart = data.windowStart ?? 0;
      }
      const result = analyzePcm(engine, samples, rate, windowStart);
      reply({
        type: "ok",
        jobId: data.jobId,
        trackId: data.trackId,
        bpm: result.bpm,
        key: result.key,
        scale: result.scale,
        strength: result.strength,
        confidence: result.confidence,
        ticks: result.ticks,
        windowStart: windowStart || result.windowStart,
      });
    } catch (err) {
      reply({
        type: "error",
        jobId: data.jobId,
        trackId: data.trackId,
        message: err instanceof Error ? err.message : "analyze-failed",
      });
    }
  })();
};
