import type { PeerRow, RtcPollResponse, SignalRow } from "./p2p";

const PEER_TTL_MS = 90_000;
const SIGNAL_TTL_MS = 180_000;
const MAX_PEERS = 1_024;
const MAX_SIGNALS = 512;

const peers = new Map<string, { room: string; peer: PeerRow; expires: number }>();
const signals = new Map<number, { room: string; to: string; signal: SignalRow; expires: number }>();
let nextSignalId = 1;
let nextPrune = 0;

function prune(now: number) {
  if (now < nextPrune) return;
  nextPrune = now + 1_000;
  for (const [key, peer] of peers) {
    if (peer.expires <= now) peers.delete(key);
  }
  for (const [key, signal] of signals) {
    if (signal.expires <= now) signals.delete(key);
  }
}

export const memorySignaling = {
  poll(room: string, id: string, name: string, since: number): RtcPollResponse | null {
    const now = Date.now();
    prune(now);
    const key = `${room}:${id}`;
    if (!peers.has(key) && peers.size >= MAX_PEERS) return null;
    peers.set(key, { room, peer: { id, name }, expires: now + PEER_TTL_MS });

    const roster: PeerRow[] = [];
    for (const entry of peers.values()) {
      if (entry.room === room && entry.expires > now) roster.push(entry.peer);
    }
    roster.sort((a, b) => a.id.localeCompare(b.id));

    const inbox: SignalRow[] = [];
    for (const entry of signals.values()) {
      if (
        entry.room === room &&
        entry.to === id &&
        entry.signal.id > since &&
        entry.expires > now
      ) {
        inbox.push(entry.signal);
        if (inbox.length === 200) break;
      }
    }
    return { peers: roster.slice(0, 32), signals: inbox };
  },

  signal(room: string, to: string, { from, kind, payload }: Omit<SignalRow, "id">): boolean {
    const now = Date.now();
    prune(now);
    if (signals.size >= MAX_SIGNALS) return false;
    const id = nextSignalId++;
    signals.set(id, {
      room,
      to,
      signal: { id, from, kind, payload },
      expires: now + SIGNAL_TTL_MS,
    });
    return true;
  },

  leave(room: string, id: string) {
    peers.delete(`${room}:${id}`);
  },
};
