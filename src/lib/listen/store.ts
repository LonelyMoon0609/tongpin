import { create } from "zustand";
import { blobs } from "./blobs";
import { makeDemoWav } from "./demo";
import { hashSeed, newId, parseFilename, saveName } from "./media";
import { dropCover, hydrateTags, type FileTags } from "./tags";
import type { ChatLine, Playback, RepeatMode, Track } from "./types";
import { extFromMime, isAudioFile, mimeFromName } from "./types";
import type { ClientCaps } from "./caps";
import { getSyncedNow } from "./world-time";

const DEMO_ID = "demo-evening";
const GAP_MS = 5000;
const SCALE_KEY = "tongpin-visualizer-scale";

let gapTimer: ReturnType<typeof setTimeout> | null = null;

function clearGapTimer() {
  if (gapTimer) {
    clearTimeout(gapTimer);
    gapTimer = null;
  }
}

function loadInitialVisualizerScale(): number {
  if (typeof localStorage === "undefined") return 0.85;
  try {
    const raw = localStorage.getItem(SCALE_KEY);
    const val = raw ? parseFloat(raw) : NaN;
    if (Number.isFinite(val) && val >= 0.4 && val <= 1.4) return val;
  } catch {
    /* ignore */
  }
  return 0.85;
}

export interface ListenState {
  selfId: string;
  name: string;
  roomCode: string | null;
  tracks: Track[];
  playback: Playback;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  visualizerScale: number;
  needsGesture: boolean;
  readyTrackId: string | null;
  chat: ChatLine[];
  peerNames: Record<string, string>;
  peerCaps: Record<string, ClientCaps>;
  dragging: boolean;
  meshConnected: number;
  meshFailed: boolean;
  createdHere: boolean;
  gapUntil: number | null;

  setSelfId: (id: string) => void;
  setName: (name: string) => void;
  setRoomCode: (code: string | null) => void;
  setCreatedHere: (v: boolean) => void;
  setDragging: (v: boolean) => void;
  setVolume: (v: number) => void;
  setVisualizerScale: (v: number) => void;
  setNeedsGesture: (v: boolean) => void;
  setReadyTrack: (id: string | null) => void;
  rememberPeer: (id: string, name: string) => void;
  rememberCaps: (id: string, caps: ClientCaps) => void;
  forgetPeer: (id: string) => void;
  setMesh: (connected: number, failed: boolean) => void;

  addLocalFiles: (files: File[]) => Track[];
  ensureDemo: () => Track;
  addRemoteTrack: (track: Track) => void;
  setReady: (id: string, ready: number) => void;
  completeRemoteFile: (id: string, parts: BlobPart[], mime: string) => void;
  removeTrack: (id: string) => void;
  applyTags: (id: string, tags: FileTags) => void;

  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (position: number) => void;
  select: (trackId: string, opts?: { play?: boolean; position?: number }) => void;
  next: () => void;
  prev: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  reportTime: (position: number, duration: number) => void;
  holdRoomPlayback: (position?: number) => void;
  scheduleRoomPlayback: (startAt: number) => void;
  setDuration: (id: string, duration: number) => void;
  handleEnded: (isAuthority: boolean) => void;
  applyRemote: (patch: {
    trackId?: string | null;
    playing?: boolean;
    position?: number;
    at: number;
    startAt?: number | null;
    seq: number;
    shuffle?: boolean;
    repeat?: RepeatMode;
  }) => void;
  addChat: (line: ChatLine) => void;
  leaveRoom: () => void;
}

function bump(playback: Playback, patch: Partial<Playback>): Playback {
  const restart =
    (patch.playing !== undefined && patch.playing !== playback.playing) ||
    (patch.trackId !== undefined && patch.trackId !== playback.trackId);
  return {
    ...playback,
    startAt: restart ? null : playback.startAt,
    ...patch,
    at: patch.at ?? getSyncedNow(),
    seq: playback.seq + 1,
  };
}

/**
 * Deterministic track ordering across all peers in a room.
 * Uses the shared roomCode as the shuffle seed (never selfId) and pre-sorts
 * by track.id so peers that received track metadata in different orders still
 * compute the exact same shuffle sequence.
 */
function orderTracks(tracks: Track[], shuffle: boolean, roomSeed: string): Track[] {
  if (!shuffle) return tracks;
  const copy = [...tracks].sort((a, b) => a.id.localeCompare(b.id));
  let h = hashSeed(roomSeed || "tongpin-default-seed");
  for (let i = copy.length - 1; i > 0; i -= 1) {
    h = (h * 1664525 + 1013904223) >>> 0;
    const j = h % (i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export const useListenStore = create<ListenState>((set, get) => ({
  selfId: "local",
  name: "听者",
  roomCode: null,
  tracks: [],
  playback: { trackId: null, playing: false, position: 0, at: getSyncedNow(), startAt: null, seq: 0 },
  shuffle: false,
  repeat: "off",
  volume: 0.9,
  visualizerScale: loadInitialVisualizerScale(),
  needsGesture: false,
  readyTrackId: null,
  chat: [],
  peerNames: {},
  peerCaps: {},
  dragging: false,
  meshConnected: 0,
  meshFailed: false,
  createdHere: false,
  gapUntil: null,

  setSelfId: (id) =>
    set((s) => ({
      selfId: id,
      tracks: s.tracks.map((track) => track.ownerId === s.selfId ? { ...track, ownerId: id } : track),
    })),
  setName: (name) => {
    const trimmed = name.trim().slice(0, 24) || "听者";
    saveName(trimmed);
    set({ name: trimmed });
  },
  setRoomCode: (code) =>
    set((s) => {
      if (s.roomCode === code) return s;
      if (code && !s.createdHere) {
        clearGapTimer();
        return {
          roomCode: code,
          gapUntil: null,
          playback: { trackId: null, playing: false, position: 0, at: getSyncedNow(), startAt: null, seq: 0 },
        };
      }
      return { roomCode: code, playback: bump(s.playback, { startAt: null }) };
    }),
  setCreatedHere: (v) => set({ createdHere: v }),
  setDragging: (v) => set({ dragging: v }),
  setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),
  setVisualizerScale: (v) => {
    const clamped = Math.min(1.4, Math.max(0.4, Number(v.toFixed(2))));
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(SCALE_KEY, String(clamped));
      } catch {
        /* ignore */
      }
    }
    set({ visualizerScale: clamped });
  },
  setNeedsGesture: (v) => set({ needsGesture: v }),
  setReadyTrack: (id) => set((s) => s.readyTrackId === id ? s : { readyTrackId: id }),
  rememberPeer: (id, name) =>
    set((s) => ({ peerNames: { ...s.peerNames, [id]: name } })),
  rememberCaps: (id, caps) =>
    set((s) => ({ peerCaps: { ...s.peerCaps, [id]: caps } })),
  forgetPeer: (id) =>
    set((s) => {
      const next = { ...s.peerNames };
      delete next[id];
      const caps = { ...s.peerCaps };
      delete caps[id];
      return { peerNames: next, peerCaps: caps };
    }),
  setMesh: (connected, failed) => set({ meshConnected: connected, meshFailed: failed }),

  leaveRoom: () =>
    set((s) => {
      clearGapTimer();
      const kept = s.tracks.filter((t) => t.ownerId === s.selfId || (t.ready >= 1 && blobs.has(t.id)));
      for (const t of s.tracks) {
        if (!kept.some((k) => k.id === t.id)) {
          blobs.remove(t.id);
          dropCover(t.id);
        }
      }
      const keepCurrent = kept.some((t) => t.id === s.playback.trackId);
      return {
        roomCode: null,
        createdHere: false,
        peerNames: {},
        peerCaps: {},
        meshConnected: 0,
        meshFailed: false,
        chat: [],
        tracks: kept,
        gapUntil: null,
        playback: keepCurrent
          ? bump(s.playback, { startAt: null })
          : bump(s.playback, { trackId: kept[0]?.id ?? null, playing: false, position: 0 }),
      };
    }),

  addLocalFiles: (files) => {
    const audio = files.filter(isAudioFile);
    if (audio.length === 0) return [];
    const { selfId, tracks } = get();
    const added: Track[] = [];
    for (const file of audio) {
      const id = newId(`t-${selfId}`);
      const parsed = parseFilename(file.name);
      blobs.putFile(id, file);
      added.push({
        id,
        title: parsed.title,
        artist: parsed.artist,
        duration: 0,
        size: file.size,
        mime: file.type || mimeFromName(file.name),
        ownerId: selfId,
        seed: hashSeed(file.name + file.size),
        kind: "file",
        ready: 1,
      });
    }
    set({ tracks: [...tracks, ...added] });
    const { playback } = get();
    if (!playback.trackId && added[0]) {
      set({ playback: bump(playback, { trackId: added[0].id, playing: true, position: 0 }) });
    }
    for (const track of added) void hydrateTags(track.id);
    return added;
  },

  ensureDemo: () => {
    const existing = get().tracks.find((t) => t.id === DEMO_ID);
    if (existing) return existing;
    const wav = makeDemoWav();
    const file = new File([wav], "晚风.wav", { type: "audio/wav" });
    blobs.putFile(DEMO_ID, file);
    const track: Track = {
      id: DEMO_ID,
      title: "晚风",
      artist: "同频",
      duration: 32,
      size: file.size,
      mime: "audio/wav",
      ownerId: get().selfId,
      seed: hashSeed(DEMO_ID),
      kind: "demo",
      ready: 1,
    };
    set((s) => ({ tracks: [track, ...s.tracks] }));
    void hydrateTags(DEMO_ID);
    return track;
  },

  addRemoteTrack: (track) => {
    const hasLocalBlob = blobs.has(track.id);
    set((s) => {
      if (s.tracks.some((t) => t.id === track.id)) {
        return {
          tracks: s.tracks.map((t) =>
            t.id === track.id ? { ...t, ...track, ready: Math.max(t.ready, hasLocalBlob ? 1 : 0) } : t,
          ),
        };
      }
      return { tracks: [...s.tracks, { ...track, ready: hasLocalBlob ? 1 : 0 }] };
    });
    if (!hasLocalBlob && track.kind === "file") {
      void blobs.restore(track.id).then((restored) => {
        if (restored) {
          get().setReady(track.id, 1);
          void hydrateTags(track.id);
        }
      });
    }
  },

  setReady: (id, ready) =>
    set((s) => {
      const track = s.tracks.find((t) => t.id === id);
      if (!track || track.ready === ready || track.ready >= 1) return s;
      return { tracks: s.tracks.map((t) => t.id === id ? { ...t, ready } : t) };
    }),

  completeRemoteFile: (id, parts, mime) => {
    const existing = get().tracks.find((t) => t.id === id);
    const name = `${(existing?.title || "track").replace(/\.[^.]+$/, "")}.${extFromMime(mime, existing?.title || "")}`;
    blobs.putBytes(id, parts, mime, name);
    set((s) => ({
      tracks: s.tracks.map((t) => (t.id === id ? { ...t, ready: 1 } : t)),
    }));
    void hydrateTags(id);
  },

  applyTags: (id, tags) => {
    set((s) => ({
      tracks: s.tracks.map((t) => {
        if (t.id !== id) return t;
        return {
          ...t,
          title: tags.title || t.title,
          artist: tags.artist || t.artist,
          album: tags.album || t.album,
          duration: t.duration > 0 ? t.duration : tags.duration ?? t.duration,
          sampleRate: tags.sampleRate ?? t.sampleRate,
          bitsPerSample: tags.bitsPerSample ?? t.bitsPerSample,
          channels: tags.channels ?? t.channels,
          codec: tags.codec ?? t.codec,
          container: tags.container ?? t.container,
          bitrate: tags.bitrate ?? t.bitrate,
          lossless: tags.lossless ?? t.lossless,
          year: tags.year ?? t.year,
          genre: tags.genre ?? t.genre,
          trackNo: tags.trackNo ?? t.trackNo,
          hasCover: Boolean(tags.coverUrl) || t.hasCover,
        };
      }),
    }));
  },

  removeTrack: (id) => {
    blobs.remove(id);
    dropCover(id);
    set((s) => {
      const tracks = s.tracks.filter((t) => t.id !== id);
      if (s.playback.trackId !== id) return { tracks };
      return {
        tracks,
        playback: bump(s.playback, {
          trackId: tracks[0]?.id ?? null,
          playing: false,
          position: 0,
        }),
      };
    });
  },

  play: () => {
    clearGapTimer();
    const { playback, tracks, ensureDemo } = get();
    if (!playback.trackId) {
      const demo = tracks[0] ?? ensureDemo();
      set({
        playback: bump(playback, { trackId: demo.id, playing: true, position: 0 }),
        needsGesture: false,
        gapUntil: null,
      });
      return;
    }
    set({ playback: bump(playback, { playing: true }), needsGesture: false, gapUntil: null });
  },
  pause: () => {
    clearGapTimer();
    set((s) => ({ playback: bump(s.playback, { playing: false }), gapUntil: null }));
  },
  toggle: () => {
    const { playback } = get();
    if (playback.playing) get().pause();
    else get().play();
  },
  seek: (position) =>
    set((s) => ({ playback: bump(s.playback, { position: Math.max(0, position) }) })),
  select: (trackId, opts) => {
    clearGapTimer();
    set((s) => ({
      playback: bump(s.playback, {
        trackId,
        playing: opts?.play ?? true,
        position: opts?.position ?? 0,
      }),
      needsGesture: false,
      gapUntil: null,
    }));
  },
  next: () => {
    clearGapTimer();
    const { tracks, playback, shuffle, repeat, roomCode } = get();
    if (tracks.length === 0) return;
    const ordered = orderTracks(tracks, shuffle, roomCode || "tongpin");
    const idx = ordered.findIndex((t) => t.id === playback.trackId);
    if (repeat === "one" && playback.trackId) {
      set({ playback: bump(playback, { position: 0, playing: true }), gapUntil: null });
      return;
    }
    const next = ordered[(idx + 1) % ordered.length];
    if (!next) return;
    if (idx === ordered.length - 1 && repeat === "off") {
      set({ playback: bump(playback, { playing: false, position: 0 }), gapUntil: null });
      return;
    }
    set({ playback: bump(playback, { trackId: next.id, playing: true, position: 0 }), gapUntil: null });
  },
  prev: () => {
    clearGapTimer();
    const { tracks, playback, shuffle, roomCode } = get();
    if (tracks.length === 0) return;
    if (playback.position > 3) {
      set({ playback: bump(playback, { position: 0 }), gapUntil: null });
      return;
    }
    const ordered = orderTracks(tracks, shuffle, roomCode || "tongpin");
    const idx = ordered.findIndex((t) => t.id === playback.trackId);
    const prev = ordered[(idx - 1 + ordered.length) % ordered.length];
    if (!prev) return;
    set({ playback: bump(playback, { trackId: prev.id, playing: true, position: 0 }), gapUntil: null });
  },
  toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle, playback: bump(s.playback, {}) })),
  cycleRepeat: () =>
    set((s) => ({
      repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off",
      playback: bump(s.playback, {}),
    })),
  reportTime: (position, duration) => {
    const { playback, tracks } = get();
    const id = playback.trackId;
    const durPatch =
      id && duration && Number.isFinite(duration) && tracks.some((t) => t.id === id && t.duration <= 0)
        ? tracks.map((t) => (t.id === id && t.duration <= 0 ? { ...t, duration } : t))
        : tracks;
    if (Math.abs(position - playback.position) < 0.2 && durPatch === tracks) return;
    set({
      tracks: durPatch,
      playback: { ...playback, position, at: getSyncedNow() },
    });
  },
  holdRoomPlayback: (position) =>
    set((s) => {
      if (!s.roomCode || s.playback.startAt === null) return s;
      return {
        playback: bump(s.playback, { startAt: null, position: position ?? s.playback.position }),
      };
    }),
  scheduleRoomPlayback: (startAt) =>
    set((s) => {
      if (!s.roomCode || !s.playback.playing || s.playback.startAt !== null) return s;
      return { playback: bump(s.playback, { startAt, at: startAt }) };
    }),
  setDuration: (id, duration) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    set((s) => {
      const track = s.tracks.find((t) => t.id === id);
      if (!track || track.duration === duration) return s;
      return { tracks: s.tracks.map((t) => (t.id === id ? { ...t, duration } : t)) };
    });
  },
  handleEnded: (isAuthority) => {
    if (!isAuthority) return;
    clearGapTimer();
    const { tracks, playback, shuffle, repeat, roomCode } = get();
    if (repeat === "one") {
      set({ playback: bump(playback, { position: 0, playing: true }), gapUntil: null });
      return;
    }
    if (tracks.length === 0) return;
    const ordered = orderTracks(tracks, shuffle, roomCode || "tongpin");
    const idx = ordered.findIndex((t) => t.id === playback.trackId);
    const next = ordered[(idx + 1) % ordered.length];
    if (!next || (idx === ordered.length - 1 && repeat === "off")) {
      set({ playback: bump(playback, { playing: false, position: 0 }), gapUntil: null });
      return;
    }
    const until = getSyncedNow() + GAP_MS;
    set({
      playback: bump(playback, { trackId: next.id, playing: false, position: 0 }),
      gapUntil: until,
    });
    gapTimer = setTimeout(() => {
      gapTimer = null;
      const now = get();
      if (now.gapUntil && now.playback.trackId === next.id && !now.playback.playing) {
        now.play();
      }
    }, GAP_MS);
  },
  applyRemote: (patch) => {
    const { playback } = get();
    if (patch.seq < playback.seq) return;
    clearGapTimer();
    const now = getSyncedNow();
    set((s) => {
      const nextPlaying = patch.playing ?? s.playback.playing;
      const trackId = patch.trackId === undefined ? s.playback.trackId : patch.trackId;
      const startAt = !nextPlaying
        ? null
        : patch.startAt !== undefined
          ? patch.startAt
          : trackId === s.playback.trackId ? s.playback.startAt : null;
      const anchor = Math.max(patch.at, startAt ?? 0);
      const rawDelayMs = now - anchor;
      const transitSec =
        nextPlaying && (!s.roomCode || startAt !== null) && rawDelayMs > 0 && rawDelayMs < 8000
          ? rawDelayMs / 1000
          : 0;
      const nextPosition =
        typeof patch.position === "number"
          ? Math.max(0, patch.position + transitSec)
          : s.playback.position;
      return {
        shuffle: patch.shuffle ?? s.shuffle,
        repeat: patch.repeat ?? s.repeat,
        gapUntil: null,
        playback: {
          trackId,
          playing: nextPlaying,
          position: nextPosition,
          at: Math.max(now, startAt ?? 0),
          startAt,
          seq: Math.max(s.playback.seq, patch.seq),
        },
      };
    });
  },
  addChat: (line) =>
    set((s) => ({ chat: [...s.chat, line].slice(-80) })),
}));

export function currentTrack(): Track | undefined {
  const { tracks, playback } = useListenStore.getState();
  return tracks.find((t) => t.id === playback.trackId);
}
