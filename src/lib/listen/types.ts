export type RepeatMode = "off" | "all" | "one";

export interface Track {
  id: string;
  title: string;
  artist: string;
  duration: number;
  size: number;
  mime: string;
  ownerId: string;
  seed: number;
  kind: "file" | "demo";
  /** 0–1 while a remote file is arriving; 1 when playable locally. */
  ready: number;
  album?: string;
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
  hasCover?: boolean;
}

export interface Playback {
  trackId: string | null;
  playing: boolean;
  position: number;
  at: number;
  startAt: number | null;
  seq: number;
}

export interface ChatLine {
  id: string;
  from: string;
  name: string;
  text: string;
  at: number;
}

export type WireMsg =
  | { type: "hello"; name: string; platform?: "ios" | "android" | "desktop"; exts?: string[]; binaryFiles?: boolean }
  | { type: "playlist"; tracks: Track[] }
  | { type: "track"; track: Track }
  | { type: "remove"; trackId: string }
  | { type: "file-start"; trackId: string; size: number; mime: string; total: number }
  | { type: "file-chunk"; trackId: string; index: number; data: string }
  | { type: "file-end"; trackId: string }
  | { type: "ready"; trackId: string | null; seq: number }
  | { type: "media-share"; sharing: boolean }
  | {
      type: "ctrl";
      action: "play" | "pause" | "seek" | "select";
      trackId?: string | null;
      position?: number;
      at: number;
      startAt?: number | null;
      seq: number;
      shuffle?: boolean;
      repeat?: RepeatMode;
    }
  | {
      type: "sync";
      trackId: string | null;
      playing: boolean;
      position: number;
      duration?: number;
      at: number;
      startAt?: number | null;
      seq: number;
      shuffle: boolean;
      repeat: RepeatMode;
    }
  | { type: "chat"; id: string; text: string; name: string; at: number };

export const AUDIO_EXT =
  /\.(mp3|mp2|mpga|m2a|aac|wav|wave|bwf|flac|ogg|oga|ogx|opus|spx|m4a|m4b|m4r|mp4|webm|weba|wma|asf|aiff|aif|aifc|caf|ape|wv|wvp|mpc|dsf|dff|mka)$/i;

export const AUDIO_ACCEPT = [
  "audio/*",
  ".mp3",
  ".mp2",
  ".aac",
  ".wav",
  ".wave",
  ".bwf",
  ".flac",
  ".ogg",
  ".oga",
  ".opus",
  ".spx",
  ".m4a",
  ".m4b",
  ".webm",
  ".wma",
  ".asf",
  ".aiff",
  ".aif",
  ".aifc",
  ".caf",
  ".ape",
  ".wv",
  ".mpc",
  ".dsf",
  ".dff",
  ".mka",
].join(",");

export function isAudioFile(file: { name: string; type: string }) {
  if (file.type.startsWith("video/") && !AUDIO_EXT.test(file.name)) return false;
  if (file.type.startsWith("audio/")) return true;
  return AUDIO_EXT.test(file.name);
}

export function mimeFromName(name: string, fallback = "audio/mpeg"): string {
  const ext = name.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "mp3":
    case "mpeg":
    case "mpga":
    case "mp2":
    case "m2a":
      return "audio/mpeg";
    case "m4a":
    case "m4b":
    case "m4r":
    case "mp4":
      return "audio/mp4";
    case "aac":
      return "audio/aac";
    case "wav":
    case "wave":
    case "bwf":
      return "audio/wav";
    case "flac":
      return "audio/flac";
    case "ogg":
    case "oga":
    case "ogx":
      return "audio/ogg";
    case "opus":
      return "audio/ogg; codecs=opus";
    case "spx":
      return "audio/ogg; codecs=speex";
    case "webm":
    case "weba":
      return "audio/webm";
    case "mka":
      return "audio/x-matroska";
    case "caf":
      return "audio/x-caf";
    case "wma":
    case "asf":
      return "audio/x-ms-wma";
    case "aiff":
    case "aif":
    case "aifc":
      return "audio/aiff";
    case "ape":
      return "audio/ape";
    case "wv":
    case "wvp":
      return "audio/x-wavpack";
    case "mpc":
      return "audio/musepack";
    case "dsf":
      return "audio/x-dsf";
    case "dff":
      return "audio/x-dff";
    default:
      return fallback || "audio/mpeg";
  }
}

export function extFromMime(mime: string, name = "") {
  const match = name.match(AUDIO_EXT);
  if (match?.[1]) return match[1].toLowerCase();
  const type = mime.toLowerCase();
  if (type.includes("flac")) return "flac";
  if (type.includes("wavpack")) return "wv";
  if (type.includes("wav")) return "wav";
  if (type.includes("ogg") || type.includes("opus") || type.includes("speex")) return "ogg";
  if (type.includes("mp4") || type.includes("m4a")) return "m4a";
  if (type.includes("aac")) return "aac";
  if (type.includes("webm")) return "webm";
  if (type.includes("aiff")) return "aiff";
  if (type.includes("ape")) return "ape";
  if (type.includes("dsf")) return "dsf";
  if (type.includes("dff")) return "dff";
  if (type.includes("wma") || type.includes("asf")) return "wma";
  if (type.includes("musepack")) return "mpc";
  if (type.includes("matroska")) return "mka";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  return "bin";
}

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
