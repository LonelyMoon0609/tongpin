import { parseBlob, parseBuffer, selectCover } from "music-metadata";
import { blobs } from "./blobs";
import { mimeFromName } from "./types";

export type FileTags = {
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  sampleRate?: number;
  bitsPerSample?: number;
  channels?: number;
  codec?: string;
  container?: string;
  bitrate?: number;
  lossless?: boolean;
  year?: number;
  genre?: string;
  trackNo?: number;
  coverUrl?: string;
};

const covers = new Map<string, string>();
const attempted = new Set<string>();
const tagQueue: string[] = [];
let activeTagJobs = 0;
const MAX_CONCURRENT_TAG_JOBS = 3;

export function getCoverUrl(id: string | undefined | null): string | undefined {
  if (!id) return undefined;
  return covers.get(id);
}

export function dropCover(id: string) {
  const prev = covers.get(id);
  if (prev) URL.revokeObjectURL(prev);
  covers.delete(id);
  attempted.delete(id);
}

function setCover(id: string, url: string) {
  const prev = covers.get(id);
  if (prev && prev !== url) URL.revokeObjectURL(prev);
  covers.set(id, url);
}

function asBytes(data: unknown): Uint8Array | null {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  return null;
}

function firstText(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === "string") {
    const t = value.trim();
    return t || undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const t = firstText(item);
      if (t) return t;
    }
  }
  return undefined;
}

function prettyCodec(codec?: string, container?: string, mime = "", name = "") {
  const blob = `${codec || ""} ${container || ""} ${mime} ${name}`.toLowerCase();
  if (blob.includes("flac")) return "FLAC";
  if (blob.includes("wavpack") || /\.wv(\b|$)/.test(blob)) return "WavPack";
  if (blob.includes("dsf") || blob.includes("dsd")) return "DSD";
  if (blob.includes("dff")) return "DSDIFF";
  if (blob.includes("ape") || blob.includes("monkey")) return "APE";
  if (blob.includes("opus")) return "Opus";
  if (blob.includes("vorbis") || blob.includes("ogg")) return "OGG";
  if (blob.includes("aac") || blob.includes("mp4a")) return "AAC";
  if (blob.includes("alac")) return "ALAC";
  if (blob.includes("m4a") || blob.includes("mp4") || blob.includes("mpeg-4")) return "M4A";
  if (blob.includes("layer 3") || blob.includes("mp3") || blob.includes("mpeg")) return "MP3";
  if (blob.includes("pcm") || blob.includes("wave") || blob.includes("wav") || blob.includes("aiff")) {
    if (blob.includes("aiff") || blob.includes("aif")) return "AIFF";
    return "WAV";
  }
  if (blob.includes("wma") || blob.includes("asf")) return "WMA";
  if (blob.includes("musepack") || blob.includes("mpc")) return "MPC";
  if (codec) return codec;
  if (container) return container;
  const ext = name.split(".").pop()?.toUpperCase();
  if (ext && ext !== name.toUpperCase()) return ext;
  return undefined;
}

async function parseWithLibrary(file: Blob, name: string) {
  const info = {
    mimeType: file.type || mimeFromName(name, ""),
    path: name || undefined,
    size: file.size,
  };
  try {
    return await parseBlob(file);
  } catch {
    // Only read up to first 2MB for header fallback instead of loading entire lossless file
    const headerSlice = file.slice(0, Math.min(file.size, 2 * 1024 * 1024));
    const buf = new Uint8Array(await headerSlice.arrayBuffer());
    return parseBuffer(buf, info);
  }
}

/**
 * Lightweight duration probe using HTMLAudioElement metadata preload instead
 * of full AudioContext.decodeAudioData (which allocates 50MB+ PCM per track).
 */
function probeDurationLightweight(file: Blob): Promise<number | undefined> {
  if (typeof Audio === "undefined") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    el.preload = "metadata";
    let settled = false;
    const finish = (dur?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(dur && Number.isFinite(dur) && dur > 0 ? dur : undefined);
    };
    const timer = setTimeout(() => finish(undefined), 3000);
    el.onloadedmetadata = () => finish(el.duration);
    el.onerror = () => finish(undefined);
    el.src = url;
  });
}

export async function readTags(file: Blob, filename = ""): Promise<FileTags> {
  const name = filename || (file instanceof File ? file.name : "");
  const inferred = prettyCodec(undefined, undefined, file.type, name);
  let tags: FileTags = { codec: inferred, container: inferred };
  try {
    const meta = await parseWithLibrary(file, name);
    const common = meta.common;
    const format = meta.format;
    const picture = selectCover(common.picture ?? undefined);
    let coverUrl: string | undefined;
    const bytes = picture ? asBytes(picture.data) : null;
    if (picture && bytes && bytes.byteLength > 0) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: picture.format || "image/jpeg" });
      coverUrl = URL.createObjectURL(blob);
    }
    const year = common.year || common.originalyear;
    const trackNo = common.track?.no ?? undefined;
    tags = {
      title: firstText(common.title),
      artist: firstText(common.artist) || firstText(common.artists) || firstText(common.albumartist),
      album: firstText(common.album),
      duration: format.duration && Number.isFinite(format.duration) ? format.duration : undefined,
      sampleRate: format.sampleRate,
      bitsPerSample: format.bitsPerSample,
      channels: format.numberOfChannels,
      codec: prettyCodec(format.codec, format.container, file.type, name) || inferred,
      container: format.container,
      bitrate: format.bitrate,
      lossless: format.lossless,
      year: typeof year === "number" && year > 0 ? year : undefined,
      genre: firstText(common.genre),
      trackNo: typeof trackNo === "number" && trackNo > 0 ? trackNo : undefined,
      coverUrl,
    };
  } catch {
    /* fall through to lightweight duration probe */
  }
  if (!tags.duration) {
    const duration = await probeDurationLightweight(file);
    if (duration) tags = { ...tags, duration };
  }
  return tags;
}

function pumpTagQueue() {
  while (activeTagJobs < MAX_CONCURRENT_TAG_JOBS && tagQueue.length > 0) {
    const id = tagQueue.shift()!;
    const file = blobs.get(id)?.file;
    if (!file) {
      attempted.delete(id);
      continue;
    }
    activeTagJobs += 1;
    void readTags(file, file.name)
      .then(async (tags) => {
        if (tags.coverUrl) setCover(id, tags.coverUrl);
        const { useListenStore } = await import("./store");
        useListenStore.getState().applyTags(id, tags);
      })
      .catch(() => {
        attempted.delete(id);
      })
      .finally(() => {
        activeTagJobs -= 1;
        pumpTagQueue();
      });
  }
}

export async function hydrateTags(id: string) {
  if (typeof window === "undefined") return;
  if (attempted.has(id)) return;
  if (!blobs.get(id)?.file) return;
  attempted.add(id);
  tagQueue.push(id);
  pumpTagQueue();
}

export function formatAudioFormat(track: {
  sampleRate?: number;
  bitsPerSample?: number;
  channels?: number;
  codec?: string;
  container?: string;
  bitrate?: number;
  lossless?: boolean;
  mime?: string;
  title?: string;
}) {
  const parts: string[] = [];
  const label = prettyCodec(track.codec, track.container, track.mime, track.title);
  if (label) parts.push(label);
  else if (track.lossless) parts.push("无损");
  if (track.sampleRate && track.sampleRate > 0) {
    if (track.sampleRate >= 1_000_000) {
      const mhz = track.sampleRate / 1_000_000;
      parts.push(Number.isInteger(mhz) ? `${mhz} MHz` : `${mhz.toFixed(1)} MHz`);
    } else {
      const khz = track.sampleRate / 1000;
      parts.push(Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`);
    }
  }
  if (track.bitsPerSample && track.bitsPerSample > 1) parts.push(`${track.bitsPerSample}-bit`);
  if (track.channels === 1) parts.push("单声道");
  else if (track.channels === 2) parts.push("立体声");
  else if (track.channels && track.channels > 2) parts.push(`${track.channels} 声道`);
  if (track.bitrate && track.bitrate >= 8000 && !track.lossless) {
    parts.push(`${Math.round(track.bitrate / 1000)} kbps`);
  }
  return parts.join(" · ");
}
