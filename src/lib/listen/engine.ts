import { blobs } from "./blobs";
import { useListenStore, type ListenState } from "./store";
import { getCoverUrl } from "./tags";
import { getSyncedNow } from "./world-time";
import { toast } from "sonner";

let authorityFlag = true;
export function setEngineAuthority(value: boolean) {
  authorityFlag = value;
}

type PlayAttempt = { silent: boolean };

class AudioEngine {
  element: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private localGain: GainNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private freq: Uint8Array<ArrayBuffer> | null = null;
  private loadedUrl: string | null = null;
  private preparedUrl: string | null = null;
  private pending: PlayAttempt | null = null;
  private blocked = false;
  private reportingTime = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private armedAt: number | null = null;

  getCurrentTime(): number | null {
    const el = this.element;
    return el && this.loadedUrl && !this.pending?.silent && !el.error && el.readyState >= 1
      ? el.currentTime
      : null;
  }

  attach() {
    if (typeof Audio === "undefined" || this.element) return () => {};
    const el = new Audio();
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    el.preload = "auto";
    this.element = el;

    el.ontimeupdate = () => {
      if (el.paused || this.getCurrentTime() === null || el.seeking) return;
      this.reportingTime = true;
      try {
        useListenStore.getState().reportTime(el.currentTime, el.duration || 0);
      } finally {
        this.reportingTime = false;
      }
      this.syncPosition(el);
    };
    el.onended = () => {
      el.playbackRate = 1;
      if (this.loadedUrl && !this.pending?.silent) {
        useListenStore.getState().handleEnded(authorityFlag);
      }
    };
    el.onloadedmetadata = () => {
      if (!this.loadedUrl || el.currentSrc !== this.loadedUrl) return;
      const state = useListenStore.getState();
      this.align(el, state, 0.04);
      if (state.playback.trackId) state.setDuration(state.playback.trackId, el.duration);
      this.syncPosition(el);
    };
    el.oncanplay = () => {
      const state = useListenStore.getState();
      this.apply(state, state);
    };
    el.onplaying = () => {
      if (!this.pending?.silent) this.syncMediaSession(useListenStore.getState());
    };
    el.onerror = () => {
      if (!el.error || !this.loadedUrl || el.src !== this.loadedUrl) return;
      this.preparedUrl = null;
      useListenStore.getState().setReadyTrack(null);
      toast("这首音频加载失败，请重新添加文件或检查文件能否播放。");
    };

    const unsub = useListenStore.subscribe((state, prev) => this.apply(state, prev));
    const state = useListenStore.getState();
    this.apply(state, state);

    return () => {
      unsub();
      this.cancelStart();
      this.clearSource(el);
      el.ontimeupdate =
        el.onended =
        el.onloadedmetadata =
        el.oncanplay =
        el.onplaying =
        el.onerror =
          null;
      this.element = null;
      void this.ctx?.close().catch(() => {});
      this.ctx = this.source = this.analyser = this.localGain = this.freq = null;
      useListenStore.getState().setReadyTrack(null);
    };
  }

  private ensureGraph() {
    if (!this.element || this.source) return;
    try {
      const ctx = this.ctx ?? new AudioContext();
      this.ctx = ctx;
      const gain = ctx.createGain();
      gain.gain.value = useListenStore.getState().volume;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.84;
      const source = ctx.createMediaElementSource(this.element);
      source.connect(analyser);
      source.connect(gain);
      gain.connect(ctx.destination);
      this.analyser = analyser;
      this.localGain = gain;
      this.source = source;
      this.freq = new Uint8Array(analyser.frequencyBinCount);
      this.element.volume = 1;
    } catch {
      // Native media still works on browsers without Web Audio.
    }
  }

  unlock() {
    const state = useListenStore.getState();
    this.blocked = false;
    this.resume();
    this.apply(state, state);
  }

  private resume() {
    this.ensureGraph();
    if (this.ctx && this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
  }

  getSpectrum(): Uint8Array<ArrayBuffer> | null {
    if (!this.analyser || !this.freq || this.pending?.silent) return null;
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
    return { bass: avg(1, 8), mid: avg(8, 28), high: avg(28, 90) };
  }

  private drift(el: HTMLAudioElement, state: ListenState) {
    const { at, startAt, playing, position } = state.playback;
    const elapsed =
      playing && (!state.roomCode || startAt !== null)
        ? Math.max(0, Math.min(5, (getSyncedNow() - Math.max(at, startAt ?? 0)) / 1000))
        : 0;
    const duration = Number.isFinite(el.duration) ? el.duration : Infinity;
    return Math.min(duration, Math.max(0, position + elapsed)) - el.currentTime;
  }

  private align(el: HTMLAudioElement, state: ListenState, tolerance: number) {
    const drift = this.drift(el, state);
    if (Math.abs(drift) > tolerance) el.currentTime += drift;
    el.playbackRate = 1;
  }

  private apply(state: ListenState, prev: ListenState) {
    const el = this.element;
    if (!el || this.reportingTime) return;
    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    const url = track && track.ready >= 1 ? (blobs.get(track.id)?.url ?? null) : null;
    const sourceChanged = url !== this.loadedUrl;
    const command = state.playback.seq !== prev.playback.seq;
    const playingChanged = state.playback.playing !== prev.playback.playing;
    const startAt = state.roomCode ? state.playback.startAt : null;

    if (sourceChanged) {
      this.pause(el);
      this.preparedUrl = null;
      this.loadedUrl = url;
      this.blocked = false;
      el.playbackRate = 1;
      if (url) el.src = url;
      else this.clearSource(el);
      if (state.readyTrackId !== null) state.setReadyTrack(null);
    } else if (
      url &&
      el.readyState >= 1 &&
      state.playback !== prev.playback &&
      !this.pending?.silent
    ) {
      if (command || playingChanged) {
        this.align(el, state, 0.12);
      } else if (!authorityFlag && !el.seeking) {
        const drift = this.drift(el, state);
        if (!state.playback.playing || Math.abs(drift) > 0.45) {
          this.align(el, state, 0.12);
        } else {
          el.playbackRate =
            Math.abs(drift) > 0.15 ? Math.min(1.04, Math.max(0.96, 1 + drift * 0.06)) : 1;
        }
      }
    }

    this.setVolume(el, this.pending?.silent ? 0 : state.volume);

    if (!state.playback.playing || !url || el.error) {
      this.cancelStart();
      this.pause(el);
      if (playingChanged || sourceChanged) this.blocked = false;
      if (state.needsGesture && (!state.playback.playing || !url)) this.setNeedsGesture(false);
    } else if (state.roomCode && startAt === null) {
      this.cancelStart();
      if (!this.pending?.silent) this.pause(el);
      if (state.meshConnected > 0 && el.readyState >= 2 && this.preparedUrl !== url) {
        this.playElement(el, true);
      }
    } else if (startAt !== null && startAt > getSyncedNow()) {
      if (!el.paused) this.pause(el);
      this.armStart(startAt);
    } else if ((el.paused || sourceChanged) && !this.pending?.silent) {
      this.cancelStart();
      if (!this.pending && el.readyState >= 1) this.align(el, state, 0.04);
      this.playElement(el, false);
    }

    if (sourceChanged || playingChanged || state.playback.startAt !== prev.playback.startAt) {
      this.syncMediaSession(state);
    }
  }

  private armStart(at: number) {
    if (this.armedAt === at) return;
    this.cancelStart();
    this.armedAt = at;
    this.startTimer = setTimeout(
      () => {
        this.startTimer = this.armedAt = null;
        const state = useListenStore.getState();
        this.apply(state, state);
      },
      Math.max(0, at - getSyncedNow()),
    );
  }

  private cancelStart() {
    if (this.startTimer !== null) clearTimeout(this.startTimer);
    this.startTimer = this.armedAt = null;
  }

  private clearSource(el: HTMLAudioElement) {
    this.pause(el);
    el.removeAttribute("src");
    el.load();
    this.loadedUrl = this.preparedUrl = null;
  }

  private pause(el: HTMLAudioElement) {
    this.pending = null;
    if (!el.paused) el.pause();
  }

  private setVolume(el: HTMLAudioElement, volume: number) {
    if (this.localGain) this.localGain.gain.value = volume;
    else el.volume = volume;
  }

  private playElement(el: HTMLAudioElement, silent: boolean) {
    if (this.pending || this.blocked) return;
    this.resume();
    const attempt = { silent };
    const url = this.loadedUrl;
    const trackId = useListenStore.getState().playback.trackId;
    this.pending = attempt;
    if (silent) this.setVolume(el, 0);
    void el.play().then(
      () => {
        if (this.pending !== attempt) return;
        this.pending = null;
        if (silent) {
          el.pause();
          const state = useListenStore.getState();
          this.align(el, state, 0);
          this.setVolume(el, state.volume);
          this.preparedUrl = url;
          state.setReadyTrack(trackId);
        }
        this.setNeedsGesture(false);
      },
      (error: unknown) => {
        if (this.pending !== attempt) return;
        this.pending = null;
        const state = useListenStore.getState();
        this.setVolume(el, state.volume);
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          this.blocked = true;
          this.preparedUrl = null;
          state.setReadyTrack(null);
          this.setNeedsGesture(true);
        }
      },
    );
  }

  isReady(trackId: string): boolean {
    return !!this.preparedUrl && blobs.get(trackId)?.url === this.preparedUrl;
  }

  private setNeedsGesture(value: boolean) {
    const state = useListenStore.getState();
    if (state.needsGesture !== value) state.setNeedsGesture(value);
  }

  private syncMediaSession(state: ListenState) {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    const track = state.tracks.find((t) => t.id === state.playback.trackId);
    try {
      const cover = track && getCoverUrl(track.id);
      navigator.mediaSession.metadata = track
        ? new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: track.album || "同频",
            artwork: cover ? [{ src: cover, sizes: "512x512", type: "image/jpeg" }] : [],
          })
        : null;
      navigator.mediaSession.playbackState = this.element?.paused ? "paused" : "playing";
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
