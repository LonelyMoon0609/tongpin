import { blobs } from "./blobs";
import { arrayBufferToBase64, base64ToBytes } from "./media";
import { useListenStore } from "./store";
import type { Track, WireMsg } from "./types";

const CHUNK = 16 * 1024;
const HEADER = Uint32Array.BYTES_PER_ELEMENT;
const PROGRESS_INTERVAL_MS = 250;

type Incoming = {
  trackId: string;
  mime: string;
  size: number;
  parts: Uint8Array<ArrayBuffer>[];
  progressAt: number;
};

type Outgoing = {
  pending: Map<string, Track>;
  sent: Set<string>;
  running: boolean;
};

export class TransferBus {
  private incoming = new Map<string, Incoming>();
  private outgoing = new Map<string, Outgoing>();
  private binaryPeers = new Set<string>();

  constructor(
    private sendDirect: (msg: WireMsg | ArrayBuffer, peerId: string) => Promise<boolean>,
    private sendMeta: (msg: WireMsg, peerId: string) => void,
  ) {}

  useBinary(peerId: string) {
    this.binaryPeers.add(peerId);
  }

  resetPeer(peerId: string) {
    this.incoming.delete(peerId);
    this.outgoing.delete(peerId);
  }

  close() {
    this.incoming.clear();
    this.outgoing.clear();
    this.binaryPeers.clear();
  }

  offerFiles(tracks: Track[], peerId: string) {
    let job = this.outgoing.get(peerId);
    if (!job) {
      job = { pending: new Map(), sent: new Set(), running: false };
      this.outgoing.set(peerId, job);
    }
    for (const track of tracks) {
      if (job.sent.has(track.id)) continue;
      job.sent.add(track.id);
      this.sendMeta({ type: "track", track: { ...track, ready: 0 } }, peerId);
      if (track.kind === "file" && blobs.get(track.id)?.file?.size) {
        job.pending.set(track.id, track);
      }
    }
    void this.drain(peerId, job);
  }

  private async drain(peerId: string, job: Outgoing) {
    if (job.running) return;
    job.running = true;
    while (this.outgoing.get(peerId) === job && job.pending.size) {
      const activeId = useListenStore.getState().playback.trackId;
      const track = (activeId && job.pending.get(activeId)) || job.pending.values().next().value;
      if (!track) break;
      job.pending.delete(track.id);
      try {
        if (await this.pushFile(track, peerId, job)) continue;
      } catch {
        // A local file may become unreadable after it was queued.
      }
      job.sent.delete(track.id);
    }
    job.running = false;
  }

  private async pushFile(track: Track, peerId: string, job: Outgoing): Promise<boolean> {
    const entry = blobs.get(track.id);
    const file = entry?.file;
    if (!entry || !file?.size) return false;

    const total = Math.ceil(file.size / CHUNK);
    if (
      !(await this.sendDirect(
        {
          type: "file-start",
          trackId: track.id,
          size: file.size,
          mime: entry.mime,
          total,
        },
        peerId,
      ))
    )
      return false;

    for (let index = 0; index < total; index += 1) {
      const bytes = await file.slice(index * CHUNK, (index + 1) * CHUNK).arrayBuffer();
      if (this.outgoing.get(peerId) !== job || blobs.get(track.id) !== entry) return false;
      if (this.binaryPeers.has(peerId)) {
        const packet = new ArrayBuffer(HEADER + bytes.byteLength);
        new DataView(packet).setUint32(0, index);
        new Uint8Array(packet, HEADER).set(new Uint8Array(bytes));
        if (!(await this.sendDirect(packet, peerId))) return false;
      } else {
        const data = arrayBufferToBase64(bytes);
        if (
          !(await this.sendDirect({ type: "file-chunk", trackId: track.id, index, data }, peerId))
        ) {
          return false;
        }
      }
    }
    if (this.outgoing.get(peerId) !== job) return false;
    return this.sendDirect({ type: "file-end", trackId: track.id }, peerId);
  }

  onMessage(peerId: string, msg: WireMsg | ArrayBuffer) {
    const store = useListenStore.getState();
    if (!(msg instanceof ArrayBuffer) && msg.type === "file-start") {
      this.incoming.delete(peerId);
      const track = store.tracks.find((t) => t.id === msg.trackId);
      if (
        !track ||
        blobs.has(msg.trackId) ||
        !Number.isSafeInteger(msg.size) ||
        msg.size <= 0 ||
        msg.size !== track.size ||
        msg.total !== Math.ceil(msg.size / CHUNK)
      )
        return;
      this.incoming.set(peerId, {
        trackId: msg.trackId,
        mime: msg.mime,
        size: msg.size,
        parts: [],
        progressAt: performance.now(),
      });
      store.setReady(msg.trackId, 0.01);
      return;
    }

    const rec = this.incoming.get(peerId);
    if (!rec) return;
    if (blobs.has(rec.trackId) || !store.tracks.some((t) => t.id === rec.trackId)) {
      this.incoming.delete(peerId);
      return;
    }
    if (msg instanceof ArrayBuffer) {
      if (msg.byteLength < HEADER || msg.byteLength > HEADER + CHUNK) return;
      this.append(rec, new DataView(msg).getUint32(0), new Uint8Array(msg, HEADER));
    } else if (msg.type === "file-chunk" && msg.trackId === rec.trackId) {
      if (msg.index !== rec.parts.length || msg.data.length > Math.ceil(CHUNK / 3) * 4) return;
      try {
        this.append(rec, msg.index, base64ToBytes(msg.data));
      } catch {
        this.incoming.delete(peerId);
      }
    } else if (msg.type === "file-end" && msg.trackId === rec.trackId) {
      this.incoming.delete(peerId);
      if (rec.parts.length === Math.ceil(rec.size / CHUNK)) {
        store.completeRemoteFile(rec.trackId, rec.parts, rec.mime);
      }
    }
  }

  private append(rec: Incoming, index: number, bytes: Uint8Array<ArrayBuffer>) {
    const expected = Math.min(CHUNK, rec.size - index * CHUNK);
    if (index !== rec.parts.length || expected <= 0 || bytes.byteLength !== expected) return;
    rec.parts.push(bytes);
    const now = performance.now();
    if (now - rec.progressAt < PROGRESS_INTERVAL_MS) return;
    rec.progressAt = now;
    useListenStore
      .getState()
      .setReady(rec.trackId, Math.min(0.99, (rec.parts.length * CHUNK) / rec.size));
  }
}
