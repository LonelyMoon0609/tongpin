import { create } from "zustand";
import { useListenStore } from "./store";

export type MediaScope = "application" | "system";

type Capture = {
  audio: MediaStreamTrack;
  context: AudioContext;
  analyser: AnalyserNode;
  spectrum: Uint8Array<ArrayBuffer>;
  samples: Float32Array<ArrayBuffer>;
};

type IncomingAudio = {
  stream?: MediaStream;
  player?: HTMLAudioElement;
  sharing: boolean;
  blocked?: boolean;
};

type MonitorState = {
  scope: MediaScope | null;
  sharedTrack: MediaStreamTrack | null;
  sharedRoom: string | null;
  incomingCount: number;
  incomingMuted: boolean;
  incomingBlocked: boolean;
};

export const useMediaMonitor = create<MonitorState>(() => ({
  scope: null,
  sharedTrack: null,
  sharedRoom: null,
  incomingCount: 0,
  incomingMuted: false,
  incomingBlocked: false,
}));

let capture: Capture | null = null;
let captureRequest = 0;
const incoming = new Map<string, IncomingAudio>();

type CaptureOptions = DisplayMediaStreamOptions & {
  selfBrowserSurface: "exclude";
  surfaceSwitching: "exclude";
  windowAudio: "window" | "exclude";
  systemAudio: "include" | "exclude";
  monitorTypeSurfaces: "include" | "exclude";
  audioSelection: "preferred";
  audio: MediaTrackConstraints & { suppressLocalAudioPlayback: boolean };
};

export function canMonitorMedia() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
    typeof AudioContext !== "undefined"
  );
}

export async function startMediaMonitor(scope: MediaScope): Promise<void> {
  if (!canMonitorMedia())
    throw new Error("当前浏览器无法监听本机媒体，请使用桌面版 Chrome 或 Edge。");
  const request = ++captureRequest;
  const system = scope === "system";
  const options: CaptureOptions = {
    video: { displaySurface: system ? "monitor" : "window" },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      suppressLocalAudioPlayback: false,
    },
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
    windowAudio: system ? "exclude" : "window",
    systemAudio: system ? "include" : "exclude",
    monitorTypeSurfaces: system ? "include" : "exclude",
    audioSelection: "preferred",
  };

  const context = new AudioContext();
  let stream: MediaStream | undefined;
  try {
    const selection = navigator.mediaDevices.getDisplayMedia(options);
    void context.resume().catch(() => {});
    stream = await selection;
    if (request !== captureRequest) {
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
      return;
    }
    const [audio] = stream.getAudioTracks();
    const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
    // Chromium can fall back to "System Audio" for a window on some platforms.
    // Only accept a window when Chromium confirms application-only audio.
    if (!audio) {
      throw new Error(
        system
          ? "没有收到系统音频。选中一个屏幕，打开底部的系统音频开关，再点「分享」。"
          : "没有收到音频。选中窗口或标签页，打开底部的音频开关，再点「分享」。",
      );
    }
    if (
      system
        ? surface !== "monitor"
        : surface !== "browser" && !(surface === "window" && audio.label === "Application Audio")
    ) {
      throw new Error(
        system
          ? "请在浏览器选择器里选「整个屏幕」。"
          : "浏览器没有提供这个应用的独立音频。请选择支持共享应用音频的窗口，或改选浏览器标签页。",
      );
    }

    // The display picker requires video. Keep only audio and never render or send video.
    stream.getVideoTracks().forEach((track) => track.stop());
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.76;
    context.createMediaStreamSource(new MediaStream([audio])).connect(analyser);
    if (audio.readyState !== "live") throw new Error("浏览器已结束音频捕获，请重新选择来源。");
    audio.contentHint = "music";

    releaseCapture();
    capture = {
      audio,
      context,
      analyser,
      spectrum: new Uint8Array(analyser.frequencyBinCount),
      samples: new Float32Array(analyser.fftSize),
    };
    audio.addEventListener(
      "ended",
      () => {
        if (capture?.audio === audio) stopMediaMonitor();
      },
      { once: true },
    );
    window.addEventListener("pagehide", stopMediaMonitor);
    useMediaMonitor.setState({ scope });
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
    throw error;
  }
}

function releaseCapture() {
  stopSharingMedia();
  if (!capture) return;
  window.removeEventListener("pagehide", stopMediaMonitor);
  capture.audio.stop();
  void capture.context.close().catch(() => {});
  capture = null;
}

export function stopMediaMonitor() {
  captureRequest += 1;
  releaseCapture();
  useMediaMonitor.setState({ scope: null });
}

export function mediaSpectrum() {
  if (!capture) return null;
  capture.analyser.getByteFrequencyData(capture.spectrum);
  return capture.spectrum;
}

export function mediaInputLevel() {
  if (!capture) return 0;
  const { analyser, samples } = capture;
  analyser.getFloatTimeDomainData(samples);
  let power = 0;
  for (const sample of samples) power += sample * sample;
  const decibels = 10 * Math.log10(power / samples.length);
  return Math.round(Math.min(1, Math.max(0, (decibels + 60) / 60)) * 100);
}

export function shareMediaWithRoom() {
  const room = useListenStore.getState();
  if (!capture || capture.audio.readyState !== "live" || !room.roomCode || room.meshConnected === 0)
    return;
  if (useMediaMonitor.getState().sharedTrack) return;
  if (room.playback.playing || room.gapUntil) room.pause();
  const sharedTrack = capture.audio.clone();
  sharedTrack.contentHint = "music";
  useMediaMonitor.setState({ sharedTrack, sharedRoom: room.roomCode });
  syncIncomingAudio();
}

export function stopSharingMedia() {
  const { sharedTrack } = useMediaMonitor.getState();
  if (!sharedTrack) return;
  sharedTrack.stop();
  useMediaMonitor.setState({ sharedTrack: null, sharedRoom: null });
  syncIncomingAudio();
}

function peerAudio(peerId: string): IncomingAudio {
  const peer = incoming.get(peerId) ?? { sharing: false };
  incoming.set(peerId, peer);
  return peer;
}

export function setIncomingMedia(peerId: string, stream: MediaStream) {
  const peer = peerAudio(peerId);
  if (peer.stream === stream) return;
  peer.stream = stream;
  peer.blocked = false;
  syncIncomingAudio();
}

export function setPeerMediaSharing(peerId: string, sharing: boolean) {
  const peer = peerAudio(peerId);
  if (peer.sharing === sharing) return;
  peer.sharing = sharing;
  syncIncomingAudio();
}

export function forgetIncomingMedia(peerId: string) {
  const peer = incoming.get(peerId);
  if (!peer) return;
  detachPeerAudio(peer);
  incoming.delete(peerId);
  syncIncomingAudio();
}

export function clearIncomingMedia() {
  for (const peer of incoming.values()) detachPeerAudio(peer);
  incoming.clear();
  useMediaMonitor.setState({ incomingCount: 0, incomingBlocked: false });
}

export function muteIncomingMedia(muted: boolean) {
  useMediaMonitor.setState({ incomingMuted: muted });
  syncIncomingAudio();
}

export function unlockIncomingMedia() {
  for (const peer of incoming.values()) peer.blocked = false;
  syncIncomingAudio();
}

function detachPeerAudio(peer: IncomingAudio) {
  if (!peer.player) return;
  peer.player.pause();
  peer.player.srcObject = null;
  peer.player = undefined;
  peer.blocked = false;
}

export function setIncomingMediaVolume(volume: number) {
  for (const peer of incoming.values()) {
    if (peer.player) peer.player.volume = volume;
  }
}

function syncIncomingAudio() {
  const { sharedTrack, incomingMuted } = useMediaMonitor.getState();
  let incomingCount = 0;
  let incomingBlocked = false;
  for (const peer of incoming.values()) {
    if (peer.sharing) incomingCount += 1;
    // Keep received sound out of the outgoing system capture.
    if (!peer.sharing || !peer.stream || sharedTrack || incomingMuted) {
      detachPeerAudio(peer);
      continue;
    }
    if (!peer.player || peer.player.srcObject !== peer.stream) {
      detachPeerAudio(peer);
      const player = new Audio();
      player.srcObject = peer.stream;
      player.setAttribute("playsinline", "true");
      player.volume = useListenStore.getState().volume;
      peer.player = player;
      playIncoming(peer, player);
    } else if (peer.player.paused && !peer.blocked) {
      playIncoming(peer, peer.player);
    }
    incomingBlocked ||= !!peer.blocked;
  }
  useMediaMonitor.setState({ incomingCount, incomingBlocked });
}

function playIncoming(peer: IncomingAudio, player: HTMLAudioElement) {
  void player.play().catch((error: unknown) => {
    if (
      peer.player !== player ||
      !(error instanceof DOMException) ||
      error.name !== "NotAllowedError"
    )
      return;
    peer.blocked = true;
    useMediaMonitor.setState({ incomingBlocked: true });
  });
}
