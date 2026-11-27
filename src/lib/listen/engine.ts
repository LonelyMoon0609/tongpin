import { blobs } from "./blobs";
import { useListenStore } from "./store";
import { getCoverUrl } from "./tags";
import { getSyncedNow } from "./world-time";
import { toast } from "sonner";

let authorityFlag = true;
export function setEngineAuthority(v: boolean) {
  authorityFlag = v;
}

export function isEngineAuthority() {
  return authorityFlag;
}

function isiOS() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iP(hone|ad|od)/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function formatHint() {
  if (isiOS()) return "这台 iPhone 请用 FLAC、MP3、M4A 或 WAV 格式。";
  return "无法播放此格式。请改用 FLAC、MP3、M4A 或 WAV 格式。";
}

type CaptureHandler = (track: MediaStreamTrack | null) => void;

class AudioEngine {
  element: HTMLAudioElement | null = null;
  private follow: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private freq: Uint8Array<ArrayBuffer> | null = null;
  private loadedUrl: string | null = null;
  private applying = false;
  private lastSeekSeq = -1;
  private lastSyncAt = 0;
  private lastErrorAt = 0;
  private remoteStream: MediaStream | null = null;
  private captureHandler: CaptureHandler | null = null;
  private published: MediaStreamTrack | null = null;

  getCurrentTime(): number | null {
    if (this.element && this.loadedUrl && Number.isFinite(this.element.currentTime)) {
      return this.element.currentTime;
    }
    return null;
  }

  attach() {
    if (typeof Audio === "undefined") return () => {};
    if (this.element) return () => {};

    const el = new Audio();
    el.preload = "auto";
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    this.element = el;

    const onTime = () => {
      if (this.applying) return;
      const state = useListenStore.getState();
      // Reset smooth rate correction once local playhead has converged
      if (el.playbackRate !== 1) {
        const elapsed = state.playback.playing
          ? Math.max(0, Math.min(5, (getSyncedNow() - state.playback.at) / 1000))
          : 0;
        const expected = state.playback.position + elapsed;
        if (Math.abs(expected - el.currentTime) < 0.06) {
          el.playbackRate = 1;
        }
      }
      state.reportTime(el.currentTime, el.duration || 0);
      this.syncPosition(el);
    };
    const onEnded = () => {
      el.playbackRate = 1;
      const s = useListenStore.getState();
      const t = s.tracks.find((x) => x.id === s.playback.trackId);
      if (t && blobs.get(t.id)) s.handleEnded(authorityFlag);
    };
    const onMeta = () => {
      const id = useListenStore.getState().playback.trackId;
      if (id && Number.isFinite(el.duration)) {
        useListenStore.getState().setDuration(id, el.duration);
      }
      this.syncPosition(el);
    };
    const onError = () => {
      const state = useListenStore.getState();
      const track = state.tracks.find((t) => t.id === state.playback.trackId);
      if (!track || track.ready < 1) return;
      if (!el.currentSrc) return;
      const now = Date.now();
      if (now - this.lastErrorAt < 4000) return;
      this.lastErrorAt = now;
      toast(formatHint());
    };

    el.addEventListener("timeupdate", onTime);
    el.addEventListener("ended", onEnded);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("error", onError);

    const unsub = useListenStore.subscribe((state, prev) => {
      void this.apply(state, prev);
    });
    void this.apply(useListenStore.getState(), useListenStore.getState());

    return () => {
      el.pause();
      this.stopFollow();
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("error", onError);
      unsub();
      this.element = null;
      this.loadedUrl = null;
    };
  }

  private ensureGraph() {
    if (this.source || !this.element) return;
    if (isiOS()) return;
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.84;
      const source = ctx.createMediaElementSource(this.element);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      this.ctx = ctx;
      this.analyser = analyser;
      this.source = source;
      this.freq = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      /* ignore Web Audio graph errors */
    }
  }

  setCaptureHandler(fn: CaptureHandler | null) {
    this.captureHandler = fn;
    if (fn && this.published) fn(this.published);
  }

  setRemoteStream(stream: MediaStream | null) {
    this.remoteStream = stream;
    if (stream) this.connectAnalyser(stream);
    this.syncFollow();
  }

  private captureFrom(el: HTMLAudioElement): MediaStream | null {
    const anyEl = el as HTMLAudioElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    try {
      if (typeof anyEl.captureStream === "function") return anyEl.captureStream();
      if (typeof anyEl.mozCaptureStream === "function") return anyEl.mozCaptureStream();
    } catch {
      return null;
    }
    return null;
  }

  private publishCapture() {
    const el = this.element;
    if (!el) return;
    let stream = this.captureFrom(el);
    if (!stream && this.ctx && this.source) {
      if (!this.streamDest) {
        this.streamDest = this.ctx.createMediaStreamDestination();
        this.source.connect(this.streamDest);
      }
      stream = this.streamDest.stream;
    }
    const track = stream?.getAudioTracks()[0] ?? null;
    if (stream) this.connectAnalyser(stream);
    if (track === this.published) return;
    this.published = track;
    this.captureHandler?.(track);
  }

  private followEl() {
    if (this.follow) return this.follow;
    const el = new Audio();
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    this.follow = el;
    return el;
  }

  private stopFollow() {
    if (!this.follow) return;
    this.follow.pause();
    if (this.follow.srcObject) this.follow.srcObject = null;
  }

  private syncFollow() {
    const state = useListenStore.getState();
    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    const haveLocal = !!(track && track.ready >= 1 && blobs.get(track.id)?.url);
    const shouldFollow = !haveLocal && !!this.remoteStream && state.meshConnected > 0;
    if (!shouldFollow) {
      // Only stop follow immediately if we are not mid-transition to local audio
      if (!this.applying) this.stopFollow();
      return false;
    }
    const el = this.followEl();
    if (el.srcObject !== this.remoteStream) el.srcObject = this.remoteStream;
    el.volume = state.volume;
    if (state.playback.playing) {
      void el.play().then(
        () => useListenStore.getState().setNeedsGesture(false),
        () => useListenStore.getState().setNeedsGesture(true),
      );
    } else {
      el.pause();
    }
    return true;
  }

  async resume() {
    this.ensureGraph();
    if (this.ctx?.state === "suspended") await this.ctx.resume();
  }

  getSpectrum(): Uint8Array<ArrayBuffer> | null {
    if (!this.analyser || !this.freq) return null;
    this.analyser.getByteFrequencyData(this.freq);
    return this.freq;
  }

  getLevels(): { bass: number; mid: number; high: number } {
    const spec = this.getSpectrum();
    if (!spec || spec.length < 16) return { bass: 0, mid: 0, high: 0 };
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

  private connectAnalyser(stream: MediaStream) {
    if (this.analyser) return;
    try {
      const ctx = this.ctx ?? new AudioContext();
      this.ctx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.76;
      src.connect(analyser);
      this.analyser = analyser;
      this.freq = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      /* capture/stream tap not available */
    }
  }

  private expectedPosition(state: ReturnType<typeof useListenStore.getState>): number {
    const elapsed = state.playback.playing
      ? Math.max(0, Math.min(5, (getSyncedNow() - state.playback.at) / 1000))
      : 0;
    return Math.max(0, state.playback.position + elapsed);
  }

  private async apply(
    state: ReturnType<typeof useListenStore.getState>,
    prev: ReturnType<typeof useListenStore.getState>,
  ) {
    const el = this.element;
    if (!el) return;
    el.volume = state.volume;

    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    const url = track && track.ready >= 1 ? blobs.get(track.id)?.url : undefined;
    const following = this.syncFollow();
    if (following) {
      if (this.loadedUrl) {
        el.pause();
        el.removeAttribute("src");
        this.loadedUrl = null;
      }
      this.applying = false;
      return;
    }

    const trackChanged =
      state.playback.trackId !== prev.playback.trackId || (url !== undefined && url !== this.loadedUrl);

    if (trackChanged) {
      this.applying = true;
      if (url) {
        el.src = url;
        el.playbackRate = 1;
        this.loadedUrl = url;
        const onReady = () => {
          const liveState = useListenStore.getState();
          const targetPos = this.expectedPosition(liveState);
          try {
            el.currentTime = targetPos;
          } catch {
            /* ignore */
          }
          this.applying = false;
          if (liveState.playback.playing) {
            void this.tryPlay().then(() => {
              // Seamless handoff: stop remote stream only after local playback starts
              this.stopFollow();
            });
          } else {
            this.stopFollow();
          }
        };
        if (el.readyState >= 1) onReady();
        else el.addEventListener("loadedmetadata", onReady, { once: true });
      } else {
        el.pause();
        if (this.loadedUrl) {
          el.removeAttribute("src");
        }
        this.loadedUrl = null;
        this.applying = false;
        this.stopFollow();
      }
      this.lastSeekSeq = state.playback.seq;
      this.lastSyncAt = state.playback.at;
      this.syncMediaSession(state);
      return;
    }

    const seekChanged = state.playback.seq !== prev.playback.seq && state.playback.seq !== this.lastSeekSeq;
    const syncArrived = state.playback.at !== prev.playback.at && state.playback.at !== this.lastSyncAt;

    if (seekChanged && url) {
      this.applying = true;
      const targetPos = this.expectedPosition(state);
      try {
        if (Math.abs(el.currentTime - targetPos) > 0.08) {
          el.currentTime = targetPos;
        }
        el.playbackRate = 1;
      } catch {
        /* metadata not ready */
      }
      this.applying = false;
      this.lastSeekSeq = state.playback.seq;
      this.lastSyncAt = state.playback.at;
    } else if (syncArrived && url && !this.applying && !authorityFlag) {
      this.lastSyncAt = state.playback.at;
      const expected = this.expectedPosition(state);
      const drift = expected - el.currentTime;
      const absDrift = Math.abs(drift);
      if (absDrift > 1.5 || !state.playback.playing) {
        if (absDrift > 0.25) {
          try {
            el.currentTime = expected;
          } catch {
            /* ignore */
          }
        }
        if (el.playbackRate !== 1) el.playbackRate = 1;
      } else if (absDrift > 0.12) {
        // Smoothly nudge playbackRate (0.96x–1.04x) to eliminate drift without audible jumps
        el.playbackRate = Math.min(1.04, Math.max(0.96, 1 + drift * 0.08));
      } else if (el.playbackRate !== 1) {
        el.playbackRate = 1;
      }
    }

    if (state.playback.playing && el.paused && url) {
      void this.tryPlay();
    } else if (!state.playback.playing && !el.paused) {
      el.pause();
      el.playbackRate = 1;
    }
  }

  private async tryPlay() {
    if (this.syncFollow()) return;
    const el = this.element;
    if (!el?.src) return;
    const state = useListenStore.getState();
    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    if (!track || track.ready < 1) return;
    try {
      if (!isiOS()) await this.resume();
      await el.play();
      useListenStore.getState().setNeedsGesture(false);
      if (!isiOS()) await this.resume();
      this.publishCapture();
    } catch {
      useListenStore.getState().setNeedsGesture(true);
    }
  }

  private syncMediaSession(state: ReturnType<typeof useListenStore.getState>) {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    try {
      navigator.mediaSession.metadata = track
        ? new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: track.album || "同频",
            artwork: getCoverUrl(track.id)
              ? [{ src: getCoverUrl(track.id)!, sizes: "512x512", type: "image/jpeg" }]
              : [],
          })
        : null;
      navigator.mediaSession.playbackState = state.playback.playing ? "playing" : "paused";
    } catch {
      /* some browsers throw if metadata is locked */
    }
  }

  private syncPosition(el: HTMLAudioElement) {
    if (typeof navigator === "undefined" || !navigator.mediaSession?.setPositionState) return;
    if (!Number.isFinite(el.duration) || el.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: el.duration,
        playbackRate: el.playbackRate || 1,
        position: Math.min(el.currentTime, el.duration),
      });
    } catch {
      /* Firefox / older Edge */
    }
  }
}

export const engine = new AudioEngine();

export function bindMediaKeys() {
  if (typeof navigator === "undefined" || !navigator.mediaSession) return () => {};
  const ms = navigator.mediaSession;
  const store = () => useListenStore.getState();
  try {
    ms.setActionHandler("play", () => store().play());
    ms.setActionHandler("pause", () => store().pause());
    ms.setActionHandler("previoustrack", () => store().prev());
    ms.setActionHandler("nexttrack", () => store().next());
    ms.setActionHandler("seekto", (e) => {
      if (typeof e.seekTime === "number") store().seek(e.seekTime);
    });
    ms.setActionHandler("seekforward", (e) => {
      const step = typeof e.seekOffset === "number" ? e.seekOffset : 10;
      store().seek(store().playback.position + step);
    });
    ms.setActionHandler("seekbackward", (e) => {
      const step = typeof e.seekOffset === "number" ? e.seekOffset : 10;
      store().seek(Math.max(0, store().playback.position - step));
    });
    ms.setActionHandler("stop", () => store().pause());
  } catch {
    /* unsupported */
  }
  return () => {
    try {
      ms.setActionHandler("play", null);
      ms.setActionHandler("pause", null);
      ms.setActionHandler("previoustrack", null);
      ms.setActionHandler("nexttrack", null);
      ms.setActionHandler("seekto", null);
      ms.setActionHandler("seekforward", null);
      ms.setActionHandler("seekbackward", null);
      ms.setActionHandler("stop", null);
    } catch {
      /* ignore */
    }
  };
}
