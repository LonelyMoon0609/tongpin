/**
 * React binding for P2PRoom. Identity and room id are captured once on mount
 * so re-renders or nickname edits never tear down the active WebRTC mesh.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { P2PRoom, type PeerInfo } from "./p2p";

export interface UseP2PRoomOptions {
  room?: string;
  name?: string;
}

export interface P2PRoomHandle {
  selfId: string;
  room: string;
  peers: PeerInfo[];
  joined: boolean;
  broadcast: (data: unknown) => void;
  send: (data: unknown, peerId?: string) => void;
  sendDirect: (data: unknown, peerId?: string) => Promise<boolean>;
  setAudioTrack: (track: MediaStreamTrack | null) => void;
  onMessage: (
    fn: (from: string, data: unknown, channel: "state" | "reliable") => void,
  ) => () => void;
  onAudio: (fn: (from: string, stream: MediaStream) => void) => () => void;
}

function defaultRoom(): string {
  if (typeof window === "undefined") return "room-ssr";
  return `room-${window.location.hostname.split(".")[0]}`.slice(0, 64);
}

export function useP2PRoom(options: UseP2PRoomOptions = {}): P2PRoomHandle {
  const [selfId] = useState(() => `p-${Math.random().toString(36).slice(2, 10)}`);
  const [room] = useState(() => options.room ?? defaultRoom());
  const initialNameRef = useRef(options.name ?? selfId);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [joined, setJoined] = useState(false);
  const roomRef = useRef<P2PRoom | null>(null);
  const listeners = useRef(
    new Set<(from: string, data: unknown, channel: "state" | "reliable") => void>(),
  );
  const audioListeners = useRef(new Set<(from: string, stream: MediaStream) => void>());

  useEffect(() => {
    const p2p = new P2PRoom({
      room,
      selfId,
      name: initialNameRef.current,
      onPeersChanged: setPeers,
      onMessage: (from, data, channel) => {
        for (const fn of listeners.current) fn(from, data, channel);
      },
      onAudio: (from, stream) => {
        for (const fn of audioListeners.current) fn(from, stream);
      },
      onConnected: () => setJoined(true),
    });
    roomRef.current = p2p;
    void p2p.join();
    const onWake = () => {
      if (document.visibilityState === "hidden") return;
      p2p.poke();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("pageshow", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("pageshow", onWake);
      roomRef.current = null;
      p2p.close();
    };
  }, [room, selfId]);

  useEffect(() => {
    if (options.name) {
      roomRef.current?.setName(options.name);
    }
  }, [options.name]);

  const broadcast = useCallback((data: unknown) => roomRef.current?.broadcast(data), []);
  const send = useCallback(
    (data: unknown, peerId?: string) => roomRef.current?.send(data, peerId),
    [],
  );
  const sendDirect = useCallback(
    (data: unknown, peerId?: string) =>
      roomRef.current ? roomRef.current.sendDirect(data, peerId) : Promise.resolve(false),
    [],
  );
  const setAudioTrack = useCallback((track: MediaStreamTrack | null) => {
    roomRef.current?.setAudioTrack(track);
  }, []);
  const onMessage = useCallback(
    (fn: (from: string, data: unknown, channel: "state" | "reliable") => void) => {
      listeners.current.add(fn);
      return () => {
        listeners.current.delete(fn);
      };
    },
    [],
  );
  const onAudio = useCallback((fn: (from: string, stream: MediaStream) => void) => {
    audioListeners.current.add(fn);
    return () => {
      audioListeners.current.delete(fn);
    };
  }, []);

  return {
    selfId,
    room,
    peers,
    joined,
    broadcast,
    send,
    sendDirect,
    setAudioTrack,
    onMessage,
    onAudio,
  };
}
