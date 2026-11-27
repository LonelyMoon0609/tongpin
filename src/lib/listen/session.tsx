import { useEffect, useRef } from "react";
import { useP2PRoom, type P2PRoomHandle } from "@/lib/multiplayer";
import { blobs } from "./blobs";
import { capsFromHello, detectCaps } from "./caps";
import { makeDemoWav } from "./demo";
import { engine, setEngineAuthority } from "./engine";
import { newId } from "./media";
import { useListenStore } from "./store";
import { TransferBus } from "./transfer";
import type { WireMsg } from "./types";
import { getSyncedNow, syncInternetTime } from "./world-time";

let meshSend: ((data: unknown, peerId?: string) => void) | null = null;
let lastReceivedSeq = -1;

function isWire(data: unknown): data is WireMsg {
  return !!data && typeof data === "object" && "type" in data && typeof (data as WireMsg).type === "string";
}

function isAuthority(selfId: string, peers: { id: string }[]) {
  return peers.every((p) => selfId < p.id);
}

export function RoomMesh({ code, name }: { code: string; name: string }) {
  const p2p = useP2PRoom({ room: code, name });
  useListenSync(p2p);
  return null;
}

function useListenSync(p2p: P2PRoomHandle) {
  const transferRef = useRef<TransferBus | null>(null);
  const prevPeers = useRef<Set<string>>(new Set());
  const prevOpenChannels = useRef<Set<string>>(new Set());
  const p2pRef = useRef(p2p);
  p2pRef.current = p2p;

  useEffect(() => {
    void syncInternetTime();
    useListenStore.getState().setSelfId(p2p.selfId);
    meshSend = (data, peerId) => p2p.send(data, peerId);
    transferRef.current = new TransferBus(
      (msg, peerId) => p2p.sendDirect(msg, peerId),
      (msg, peerId) => p2p.send(msg, peerId),
      p2p.selfId,
    );
    engine.setCaptureHandler((track) => p2p.setAudioTrack(track));
    const offAudio = p2p.onAudio((_from, stream) => engine.setRemoteStream(stream));
    return () => {
      meshSend = null;
      transferRef.current = null;
      engine.setCaptureHandler(null);
      engine.setRemoteStream(null);
      offAudio();
    };
  }, [p2p, p2p.selfId, p2p.send, p2p.sendDirect, p2p.setAudioTrack, p2p.onAudio]);

  useEffect(() => {
    if (p2p.joined) {
      if (useListenStore.getState().meshFailed) useListenStore.getState().setMesh(p2p.peers.length, false);
      return;
    }
    const timer = setTimeout(() => {
      if (p2pRef.current.joined) return;
      useListenStore.getState().setMesh(0, true);
    }, 10_000);
    return () => clearTimeout(timer);
  }, [p2p.joined, p2p.peers.length]);

  useEffect(() => {
    const live = p2p.peers;
    setEngineAuthority(isAuthority(p2p.selfId, p2p.peers));
    useListenStore.getState().setMesh(live.length, false);

    const now = new Set(live.map((p) => p.id));
    const newcomers = live.filter((p) => !prevPeers.current.has(p.id));
    const gone = [...prevPeers.current].filter((id) => !now.has(id));
    for (const id of gone) {
      useListenStore.getState().forgetPeer(id);
      prevOpenChannels.current.delete(id);
    }

    if (newcomers.length > 0) {
      const state = useListenStore.getState();
      const livePos = engine.getCurrentTime() ?? state.playback.position;
      for (const peer of newcomers) {
        const caps = detectCaps();
        p2p.send(
          { type: "hello", name: state.name, platform: caps.platform, exts: caps.exts },
          peer.id,
        );
        p2p.send(
          {
            type: "sync",
            trackId: state.playback.trackId,
            playing: state.playback.playing,
            position: livePos,
            at: getSyncedNow(),
            seq: state.playback.seq,
            shuffle: state.shuffle,
            repeat: state.repeat,
          } satisfies WireMsg,
          peer.id,
        );
      }
    }

    // Trigger file transfer once a peer's reliable DataChannel opens
    for (const peer of live) {
      if (peer.channelOpen && !prevOpenChannels.current.has(peer.id)) {
        prevOpenChannels.current.add(peer.id);
        const state = useListenStore.getState();
        const localTracks = state.tracks.filter((t) => blobs.has(t.id));
        if (localTracks.length > 0) {
          void transferRef.current?.offerFiles(localTracks, peer.id);
        }
      }
    }

    prevPeers.current = now;
  }, [p2p, p2p.peers, p2p.selfId, p2p.send]);

  useEffect(() => {
    return p2p.onMessage((from, data) => {
      if (!isWire(data)) return;
      const store = useListenStore.getState();
      switch (data.type) {
        case "hello": {
          const isNewPeer = !store.peerNames[from];
          store.rememberPeer(from, data.name);
          const incoming = capsFromHello(data.platform, data.exts);
          if (incoming) store.rememberCaps(from, incoming);
          if (isNewPeer) {
            const localTracks = store.tracks.filter((x) => blobs.has(x.id));
            for (const t of localTracks) {
              p2p.send({ type: "track", track: { ...t, ready: 0 } }, from);
            }
            const peerInfo = p2pRef.current.peers.find((p) => p.id === from);
            if (peerInfo?.channelOpen && localTracks.length > 0) {
              void transferRef.current?.offerFiles(localTracks, from);
            }
          }
          break;
        }
        case "playlist":
          for (const t of data.tracks) store.addRemoteTrack(t);
          break;
        case "track":
          store.addRemoteTrack(data.track);
          if (data.track.kind === "demo" && !blobs.has(data.track.id)) {
            const wav = makeDemoWav();
            blobs.putFile(data.track.id, new File([wav], "晚风.wav", { type: "audio/wav" }));
            store.setReady(data.track.id, 1);
          }
          break;
        case "remove":
          store.removeTrack(data.trackId);
          break;
        case "file-start":
        case "file-chunk":
        case "file-end":
          transferRef.current?.onMessage(data);
          break;
        case "ctrl":
        case "sync":
          lastReceivedSeq = data.seq;
          store.applyRemote({
            trackId: data.trackId,
            playing:
              data.type === "ctrl"
                ? data.action === "play"
                  ? true
                  : data.action === "pause"
                    ? false
                    : undefined
                : data.playing,
            position: data.position,
            at: data.at,
            seq: data.seq,
            shuffle: data.shuffle,
            repeat: data.repeat,
          });
          break;
        case "chat":
          store.addChat({ id: data.id, from, name: data.name, text: data.text, at: data.at });
          break;
        default:
          break;
      }
    });
  }, [p2p]);

  useEffect(() => {
    const unsub = useListenStore.subscribe((s, prev) => {
      const live = p2pRef.current.peers.length > 0;
      if (!live) return;

      // Broadcast nickname updates without tearing down WebRTC connections
      if (s.name !== prev.name) {
        const caps = detectCaps();
        p2pRef.current.send({
          type: "hello",
          name: s.name,
          platform: caps.platform,
          exts: caps.exts,
        } satisfies WireMsg);
      }

      const seqChanged = s.playback.seq !== prev.playback.seq && s.playback.seq !== lastReceivedSeq;
      const modeChanged = s.shuffle !== prev.shuffle || s.repeat !== prev.repeat;
      if (seqChanged || modeChanged) {
        p2pRef.current.send({
          type: "ctrl",
          action: s.playback.playing ? "play" : "pause",
          trackId: s.playback.trackId,
          position: s.playback.position,
          at: s.playback.at,
          seq: s.playback.seq,
          shuffle: s.shuffle,
          repeat: s.repeat,
        } satisfies WireMsg);
      }
      if (s.tracks !== prev.tracks) {
        const added = s.tracks.filter(
          (t) => t.ownerId === s.selfId && t.ready >= 1 && !prev.tracks.some((p) => p.id === t.id),
        );
        if (added.length) {
          void transferRef.current?.offerFiles(added);
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!isAuthority(p2p.selfId, p2p.peers)) return;
      if (p2p.peers.length === 0) return;
      const s = useListenStore.getState();
      const livePos = engine.getCurrentTime() ?? s.playback.position;
      p2p.broadcast({
        type: "sync",
        trackId: s.playback.trackId,
        playing: s.playback.playing,
        position: livePos,
        at: getSyncedNow(),
        seq: s.playback.seq,
        shuffle: s.shuffle,
        repeat: s.repeat,
      } satisfies WireMsg);
    }, 1000);
    return () => clearInterval(timer);
  }, [p2p, p2p.peers, p2p.selfId, p2p.broadcast]);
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
  meshSend?.({ type: "chat", id: line.id, text: trimmed, name: state.name, at: line.at } satisfies WireMsg);
}

export function removeTrackEverywhere(trackId: string) {
  useListenStore.getState().removeTrack(trackId);
  meshSend?.({ type: "remove", trackId } satisfies WireMsg);
}
