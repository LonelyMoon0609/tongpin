import { blobs } from "./blobs";
import { arrayBufferToBase64, base64ToBytes } from "./media";
import { useListenStore } from "./store";
import type { Track, WireMsg } from "./types";
import { mimeFromName } from "./types";

const CHUNK = 16 * 1024;

type Incoming = {
  mime: string;
  total: number;
  parts: (Uint8Array | undefined)[];
  received: number;
};

export class TransferBus {
  private incoming = new Map<string, Incoming>();
  private sent = new Set<string>();
  private sending = false;
  private queue: Array<() => Promise<void>> = [];

  constructor(
    private sendDirect: (msg: WireMsg, peerId?: string) => Promise<boolean>,
    private sendMeta: (msg: WireMsg, peerId?: string) => void,
    private selfId: string,
  ) {}

  key(peerId: string, trackId: string) {
    return `${peerId}:${trackId}`;
  }

  async offerFiles(tracks: Track[], peerId?: string) {
    for (const track of tracks) {
      if (track.kind === "demo") {
        this.sendMeta({ type: "track", track: { ...track, ready: 0 } }, peerId);
        continue;
      }
      const entry = blobs.get(track.id);
      if (!entry?.file && !entry?.url) continue;
      this.sendMeta({ type: "track", track: { ...track, ready: 0 } }, peerId);
      const targets = peerId ? [peerId] : [undefined];
      for (const to of targets) {
        const k = this.key(to ?? "*", track.id);
        if (this.sent.has(k)) continue;
        this.sent.add(k);
        this.enqueue(async () => {
          const ok = await this.pushFile(track, entry, to);
          if (!ok) {
            // DataChannel was not open yet or closed mid-transfer; allow retry when open
            this.sent.delete(k);
          }
        });
      }
    }
  }

  private enqueue(job: () => Promise<void>) {
    this.queue.push(job);
    void this.drain();
  }

  private async drain() {
    if (this.sending) return;
    this.sending = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      if (job) {
        try {
          await job();
        } catch {
          /* drop a failed transfer; peer can re-request when channel opens */
        }
      }
    }
    this.sending = false;
  }

  private async pushFile(
    track: Track,
    entry: NonNullable<ReturnType<typeof blobs.get>>,
    peerId?: string,
  ): Promise<boolean> {
    const file = entry.file ?? (await urlToFile(entry.url, track.title, entry.mime));
    const total = Math.max(1, Math.ceil(file.size / CHUNK));
    const started = await this.sendDirect(
      {
        type: "file-start",
        trackId: track.id,
        size: file.size,
        mime: entry.mime || mimeFromName(file.name, track.mime),
        total,
      },
      peerId,
    );
    if (!started) return false;

    for (let i = 0; i < total; i += 1) {
      const slice = file.slice(i * CHUNK, (i + 1) * CHUNK);
      const buf = await slice.arrayBuffer();
      const ok = await this.sendDirect(
        { type: "file-chunk", trackId: track.id, index: i, data: arrayBufferToBase64(buf) },
        peerId,
      );
      if (!ok) return false;
      if (i % 8 === 7) await yieldTick();
    }
    return this.sendDirect({ type: "file-end", trackId: track.id }, peerId);
  }

  onMessage(msg: WireMsg) {
    if (msg.type === "file-start") {
      // Skip if we already restored this track from IndexedDB
      if (blobs.has(msg.trackId)) {
        useListenStore.getState().setReady(msg.trackId, 1);
        return;
      }
      this.incoming.set(msg.trackId, {
        mime: msg.mime,
        total: msg.total,
        parts: new Array(msg.total),
        received: 0,
      });
      useListenStore.getState().setReady(msg.trackId, 0.01);
      return;
    }
    if (msg.type === "file-chunk") {
      if (blobs.has(msg.trackId)) return;
      let rec = this.incoming.get(msg.trackId);
      if (!rec) {
        rec = { mime: "audio/mpeg", total: msg.index + 1, parts: [], received: 0 };
        this.incoming.set(msg.trackId, rec);
      }
      if (!rec.parts[msg.index]) {
        rec.parts[msg.index] = base64ToBytes(msg.data);
        rec.received += 1;
      }
      const progress = rec.total > 0 ? rec.received / rec.total : 0;
      useListenStore.getState().setReady(msg.trackId, Math.min(0.99, progress));
      if (rec.received >= rec.total) this.finish(msg.trackId, rec);
      return;
    }
    if (msg.type === "file-end") {
      const rec = this.incoming.get(msg.trackId);
      if (rec) this.finish(msg.trackId, rec);
    }
  }

  private finish(trackId: string, rec: Incoming) {
    if (rec.received < rec.total || rec.parts.some((p) => !p)) return;
    const parts = rec.parts.filter((p): p is Uint8Array => !!p);
    if (parts.length !== rec.total) return;
    const buffers: ArrayBuffer[] = parts.map((p) => {
      const copy = new Uint8Array(p.byteLength);
      copy.set(p);
      return copy.buffer;
    });
    useListenStore.getState().completeRemoteFile(trackId, buffers, rec.mime);
    this.incoming.delete(trackId);
  }
}

async function urlToFile(url: string, name: string, mime: string): Promise<File> {
  const res = await fetch(url);
  const blob = await res.blob();
  return new File([blob], name, { type: mime });
}

function yieldTick() {
  return new Promise<void>((r) => setTimeout(r, 0));
}
