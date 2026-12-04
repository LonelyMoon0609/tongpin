import { useEffect, useRef } from "react";
import { useP2PRoom, type P2PRoomHandle } from "@/lib/multiplayer";
import { blobs } from "./blobs";
import { capsFromHello, detectCaps } from "./caps";
import { makeDemoWav } from "./demo";
import { engine, setEngineAuthority } from "./engine";
import {
  clearIncomingMedia,
  forgetIncomingMedia,
  setIncomingMedia,
  setIncomingMediaVolume,
  setPeerMediaSharing,
  stopSharingMedia,
  useMediaMonitor,
} from "./media-monitor";
import { newId } from "./media";
import { useListenStore, type ListenState } from "./store";
import { TransferBus } from "./transfer";
import type { WireMsg } from "./types";
import { getSyncedNow, syncInternetTime } from "./world-time";

let meshSend: P2PRoomHandle["send"] | null = null;

function isWire(data: unknown): data is WireMsg {
  return !!data && typeof data === "object" && "type" in data && typeof data.type === "string";
}

function clockPeer(state: ListenState, selfId: string, connected: Set<string>) {
  const owner = state.tracks.find((track) => track.id === state.playback.trackId)?.ownerId;
  if (owner && (owner === selfId || connected.has(owner))) return owner;
  return [...connected, selfId].sort()[0];
}

function hello(name: string): WireMsg {
  const caps = detectCaps();
  return { type: "hello", name, platform: caps.platform, exts: caps.exts, binaryFiles: true };
}

function snapshot(state: ListenState): WireMsg {
  const started = state.playback.startAt !== null && state.playback.startAt <= getSyncedNow();
  const position = started ? engine.getCurrentTime() : null;
  const track = state.tracks.find((track) => track.id === state.playback.trackId);
  return {
    type: "sync",
    trackId: state.playback.trackId,
    playing: state.playback.playing,
    position: position ?? state.playback.position,
    duration: track?.duration,
    at: position === null ? state.playback.at : getSyncedNow(),
    startAt: state.playback.startAt,
    seq: state.playback.seq,
    shuffle: state.shuffle,
    repeat: state.repeat,
  };
}

export function RoomMesh({ code, name }: { code: string; name: string }) {
  const p2p = useP2PRoom({ room: code, name });
  useListenSync(p2p);
  return null;
}

function useListenSync({
  selfId,
  room,
  send,
  sendDirect,
  onMessage,
  onAudio,
  setAudioTrack,
  broadcast,
  peers,
  joined,
}: P2PRoomHandle) {
  const transferRef = useRef<TransferBus | null>(null);
  const openPeers = useRef(new Set<string>());
  const knownPeers = useRef(new Set<string>());
  const readyPeers = useRef(new Map<string, { trackId: string; seq: number }>());
  const refreshRoom = useRef<((peerId?: string) => void) | null>(null);
  const startLeadMs = useRef(700);

  useEffect(() => {
    void syncInternetTime();
    useListenStore.getState().setSelfId(selfId);
    meshSend = send;
    const transfer = new TransferBus(sendDirect, send);
    transferRef.current = transfer;
    const offAudio = onAudio(setIncomingMedia);
    const offMedia = useMediaMonitor.subscribe((state, prev) => {
      if (state.sharedTrack === prev.sharedTrack) return;
      const track = state.sharedRoom === room ? state.sharedTrack : null;
      setAudioTrack(track);
      for (const id of openPeers.current) {
        send({ type: "media-share", sharing: track !== null } satisfies WireMsg, id);
      }
    });
    let applyingRemote = false;
    let lastRemote: { at: number; seq: number } | undefined;
    let lastReady: string | null = null;

    const updateReadiness = (peerId?: string) => {
      const state = useListenStore.getState();
      const trackId = state.playback.trackId;
      const localReady =
        trackId && state.readyTrackId === trackId && engine.isReady(trackId) ? trackId : null;
      const connected = openPeers.current;
      const seq = state.playback.seq;
      const readyMessage = { type: "ready", trackId: localReady, seq } satisfies WireMsg;
      const readyKey = `${seq}:${localReady ?? ""}`;
      if (peerId) {
        send(readyMessage, peerId);
      } else if (readyKey !== lastReady) {
        lastReady = readyKey;
        for (const id of connected) send(readyMessage, id);
      }
      if (
        !applyingRemote &&
        localReady &&
        state.playback.playing &&
        state.playback.startAt === null &&
        connected.size > 0 &&
        clockPeer(state, selfId, connected) === selfId &&
        [...connected].every((id) => {
          const ready = readyPeers.current.get(id);
          return ready?.trackId === localReady && ready.seq === seq;
        })
      ) {
        state.scheduleRoomPlayback(getSyncedNow() + startLeadMs.current);
      }
    };
    refreshRoom.current = updateReadiness;

    const offMessage = onMessage((from, data, channel) => {
      if (data instanceof ArrayBuffer) {
        transfer.onMessage(from, data);
        return;
      }
      if (!isWire(data)) return;
      const store = useListenStore.getState();
      switch (data.type) {
        case "hello": {
          store.rememberPeer(from, data.name);
          const incoming = capsFromHello(data.platform, data.exts);
          if (incoming) store.rememberCaps(from, incoming);
          if (data.binaryFiles) transfer.useBinary(from);
          break;
        }
        case "playlist":
          for (const track of data.tracks) store.addRemoteTrack(track);
          break;
        case "track":
          if (data.track.kind === "demo" && !blobs.has(data.track.id)) {
            blobs.putFile(
              data.track.id,
              new File([makeDemoWav()], "晚风.wav", { type: "audio/wav" }),
            );
          }
          store.addRemoteTrack(data.track);
          break;
        case "remove":
          applyingRemote = true;
          try {
            store.removeTrack(data.trackId);
          } finally {
            applyingRemote = false;
          }
          break;
        case "file-start":
        case "file-chunk":
        case "file-end":
          transfer.onMessage(from, data);
          break;
        case "ready":
          if (!Number.isSafeInteger(data.seq)) break;
          if (typeof data.trackId === "string") {
            readyPeers.current.set(from, { trackId: data.trackId, seq: data.seq });
          } else readyPeers.current.delete(from);
          updateReadiness();
          break;
        case "media-share":
          if (typeof data.sharing === "boolean") setPeerMediaSharing(from, data.sharing);
          break;
        case "ctrl":
        case "sync": {
          if (data.seq < store.playback.seq) break;
          if (data.type === "sync" && data.seq === store.playback.seq) {
            // The source owns periodic sync for the current song. A waiting listener
            // must not overwrite its clock when it joins or reconnects.
            if (store.playback.trackId && !data.trackId) break;
            if (channel === "state" && from !== clockPeer(store, selfId, openPeers.current)) break;
            if (
              data.trackId === store.playback.trackId &&
              from !== clockPeer(store, selfId, openPeers.current)
            )
              break;
          }
          if (lastRemote?.seq === data.seq && data.at < lastRemote.at) break;
          lastRemote = { at: data.at, seq: data.seq };
          applyingRemote = true;
          try {
            if (data.type === "sync" && data.trackId && data.duration) {
              store.setDuration(data.trackId, data.duration);
            }
            store.applyRemote({
              trackId: data.trackId,
              playing:
                data.type === "sync"
                  ? data.playing
                  : data.action === "play"
                    ? true
                    : data.action === "pause"
                      ? false
                      : undefined,
              position: data.position,
              at: data.at,
              startAt: data.startAt,
              seq: data.seq,
              shuffle: data.shuffle,
              repeat: data.repeat,
            });
          } finally {
            applyingRemote = false;
          }
          updateReadiness();
          break;
        }
        case "chat":
          store.addChat({ id: data.id, from, name: data.name, text: data.text, at: data.at });
          break;
      }
    });

    const unsubscribe = useListenStore.subscribe((state, prev) => {
      const connected = openPeers.current;
      if (state.volume !== prev.volume) setIncomingMediaVolume(state.volume);
      if (state.playback.playing && !prev.playback.playing) stopSharingMedia();
      if (state.playback.trackId !== prev.playback.trackId || state.tracks !== prev.tracks) {
        setEngineAuthority(clockPeer(state, selfId, connected) === selfId);
      }
      if (connected.size === 0) return;
      if (state.name !== prev.name) send(hello(state.name));
      if (!applyingRemote && state.playback.seq !== prev.playback.seq) {
        send({
          type: "ctrl",
          action: state.playback.playing ? "play" : "pause",
          trackId: state.playback.trackId,
          position: state.playback.position,
          at: state.playback.at,
          startAt: state.playback.startAt,
          seq: state.playback.seq,
          shuffle: state.shuffle,
          repeat: state.repeat,
        } satisfies WireMsg);
      }
      if (state.tracks !== prev.tracks && state.tracks.length > prev.tracks.length) {
        const previousIds = new Set(prev.tracks.map((track) => track.id));
        const added = state.tracks.filter(
          (track) => track.ownerId === selfId && blobs.has(track.id) && !previousIds.has(track.id),
        );
        if (added.length) {
          for (const peerId of connected) transfer.offerFiles(added, peerId);
        }
      }
      if (state.playback.seq !== prev.playback.seq || state.readyTrackId !== prev.readyTrackId) {
        updateReadiness();
      }
    });

    const timer = setInterval(() => {
      const state = useListenStore.getState();
      if (openPeers.current.size === 0 || clockPeer(state, selfId, openPeers.current) !== selfId)
        return;
      broadcast(snapshot(state));
    }, 1000);

    return () => {
      clearInterval(timer);
      unsubscribe();
      offMessage();
      offAudio();
      offMedia();
      transfer.close();
      transferRef.current = null;
      openPeers.current.clear();
      knownPeers.current.clear();
      readyPeers.current.clear();
      refreshRoom.current = null;
      meshSend = null;
      setEngineAuthority(true);
      if (useMediaMonitor.getState().sharedRoom === room) stopSharingMedia();
      setAudioTrack(null);
      clearIncomingMedia();
    };
  }, [selfId, room, send, sendDirect, onMessage, onAudio, setAudioTrack, broadcast]);

  useEffect(() => {
    if (joined) return;
    const timer = setTimeout(() => useListenStore.getState().setMesh(0, true), 10_000);
    return () => clearTimeout(timer);
  }, [joined]);

  useEffect(() => {
    const previous = openPeers.current;
    const connected = new Set(peers.filter((peer) => peer.channelOpen).map((peer) => peer.id));
    const roster = new Set(peers.map((peer) => peer.id));
    const hasNewcomer = [...connected].some((id) => !previous.has(id));
    startLeadMs.current = Math.min(
      2500,
      Math.max(700, ...peers.map((p) => (p.rttMs ?? 0) * 2 + 300)),
    );
    openPeers.current = connected;
    const previousRoster = knownPeers.current;
    knownPeers.current = roster;
    const store = useListenStore.getState();
    const authority = clockPeer(store, selfId, connected) === selfId;
    setEngineAuthority(authority);

    for (const id of previous) {
      if (!connected.has(id)) {
        transferRef.current?.resetPeer(id);
        readyPeers.current.delete(id);
        setPeerMediaSharing(id, false);
      }
    }
    for (const id of previousRoster) {
      if (roster.has(id)) continue;
      store.forgetPeer(id);
      forgetIncomingMedia(id);
    }

    if (authority && (hasNewcomer || connected.size === 0)) {
      store.holdRoomPlayback(engine.getCurrentTime() ?? undefined);
    }
    if (store.meshConnected !== connected.size || (joined && store.meshFailed)) {
      store.setMesh(connected.size, false);
    }

    const latest = useListenStore.getState();
    const tracks = latest.tracks.filter((track) => blobs.has(track.id));
    for (const id of connected) {
      if (previous.has(id)) continue;
      send(hello(latest.name), id);
      if (useMediaMonitor.getState().sharedRoom === room) {
        send({ type: "media-share", sharing: true } satisfies WireMsg, id);
      }
      transferRef.current?.offerFiles(tracks, id);
      if (latest.playback.trackId && authority) {
        send(snapshot(latest), id);
      }
      refreshRoom.current?.(id);
    }
    refreshRoom.current?.();
  }, [peers, joined, selfId, room, send]);
}

export function sendChat(text: string) {
  const trimmed = text.trim().slice(0, 240);
  if (!trimmed) return;
  const state = useListenStore.getState();
  const line = {
    id: newId("c"),
    from: state.selfId,
    name: state.name,
    text: trimmed,
    at: getSyncedNow(),
  };
  state.addChat(line);
  meshSend?.({
    type: "chat",
    id: line.id,
    text: trimmed,
    name: state.name,
    at: line.at,
  } satisfies WireMsg);
}

export function removeTrackEverywhere(trackId: string) {
  useListenStore.getState().removeTrack(trackId);
  meshSend?.({ type: "remove", trackId } satisfies WireMsg);
}
