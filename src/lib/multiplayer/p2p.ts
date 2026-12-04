/**
 * Full-mesh WebRTC rooms: one RTCPeerConnection per remote peer, signaled
 * through /api/rtc (see signaling.server.ts), game/music data flowing directly
 * browser-to-browser afterwards.
 *
 * Negotiation follows the "perfect negotiation" pattern: on a glare (both
 * sides offering at once) the polite peer — the lexicographically smaller id —
 * rolls back and accepts, so pairs converge without wedging.
 */

export type SignalKind = "offer" | "answer" | "ice" | "data";

export interface PeerRow {
  id: string;
  name: string;
}
export interface SignalRow {
  id: number;
  from: string;
  kind: SignalKind;
  payload: unknown;
}
export interface RtcPollResponse {
  peers: PeerRow[];
  signals: SignalRow[];
}

export interface PeerInfo {
  id: string;
  name: string;
  connectionState: RTCPeerConnectionState;
  /** Selected local ICE candidate type: host | srflx | prflx | relay. */
  candidateType: string | null;
  /** Data-channel ping RTT (ms), measured every 2s once connected. */
  rttMs: number | null;
  /** True when the ordered reliable RTCDataChannel is open for direct P2P transfers. */
  channelOpen?: boolean;
}

export interface P2PRoomOptions {
  room: string;
  selfId: string;
  name?: string;
  /** Defaults to VITE_ICE_SERVERS / VITE_TURN_URLS / VITE_STUN_URLS or public STUN. */
  iceServers?: RTCIceServer[];
  onPeersChanged?: (peers: PeerInfo[]) => void;
  /** Fires for both the unreliable "state" and reliable "reliable" channels. */
  onMessage?: (from: string, data: unknown, channel: "state" | "reliable") => void;
  /** Fires once, on the first successful signaling poll (registration). */
  onConnected?: () => void;
  /** Remote audio track (the other peer's browser player). */
  onAudio?: (from: string, stream: MediaStream) => void;
}

interface PeerSlot {
  pc: RTCPeerConnection;
  state?: RTCDataChannel;
  reliable?: RTCDataChannel;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** ICE candidates that arrived before the remote description (buffered). */
  pendingCandidates: RTCIceCandidateInit[];
  /** Last time this pair made observable progress toward connected. */
  lastProgressAt: number;
  /** Watchdog recreations (dialer) / stall windows (receiver) so far. */
  recoveryAttempts: number;
  /** Gave up after MAX_RECOVERY_ATTEMPTS — excluded from fast-poll pressure. */
  terminal?: boolean;
  /** One-shot: pc was already recreated to absorb a failing remote offer. */
  recreatedForOffer?: boolean;
  info: PeerInfo;
  pingSentAt?: number;
}

const FAST_POLL_MS = 400;
const IDLE_POLL_MS = 2000;
const PING_INTERVAL_MS = 2000;
const STALL_MS = 10_000;
const MAX_RECOVERY_ATTEMPTS = 3;
const SIGNAL_RETRY_DELAYS_MS = [250, 750];

const DC_LOW_WATER = 32 * 1024;
const DC_HIGH_WATER = 128 * 1024;
const MAX_RELAY_BYTES = 4096;

export function defaultIceServers(): RTCIceServer[] {
  const env = import.meta.env as Record<string, string | undefined>;
  const rawJson = env.VITE_ICE_SERVERS?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as RTCIceServer[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      /* fall through */
    }
  }

  const servers: RTCIceServer[] = [];
  const stunUrls = env.VITE_STUN_URLS
    ?.split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (stunUrls?.length) {
    servers.push({ urls: stunUrls });
  } else {
    servers.push(
      { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
      { urls: ["stun:stun.cloudflare.com:3478"] },
    );
  }

  const turnUrls = env.VITE_TURN_URLS
    ?.split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (turnUrls?.length) {
    servers.push({
      urls: turnUrls,
      username: env.VITE_TURN_USERNAME || undefined,
      credential: env.VITE_TURN_CREDENTIAL || undefined,
    });
  }

  return servers;
}

/** Enhance Opus SDP parameters for stereo high-bitrate music playback. */
function enhanceMusicSdp(sdp: string | undefined): string | undefined {
  if (!sdp) return sdp;
  return sdp.replace(/a=fmtp:(\d+) minptime=10;useinbandfec=1/g, (line) => {
    if (line.includes("stereo=")) return line;
    return `${line};stereo=1;sprop-stereo=1;maxaveragebitrate=256000;usedtx=0`;
  });
}

function sdpInit(desc: RTCSessionDescription | RTCSessionDescriptionInit | null): RTCSessionDescriptionInit {
  if (!desc?.type) throw new Error("missing sdp");
  return { type: desc.type, sdp: enhanceMusicSdp(desc.sdp) ?? "" };
}

function iceInit(candidate: RTCIceCandidate): RTCIceCandidateInit {
  return {
    candidate: candidate.candidate,
    sdpMid: candidate.sdpMid,
    sdpMLineIndex: candidate.sdpMLineIndex,
    usernameFragment: candidate.usernameFragment,
  };
}

function isFileTransferPayload(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const type = (data as { type?: unknown }).type;
  return type === "file-start" || type === "file-chunk" || type === "file-end";
}

function waitForChannelDrain(channel: RTCDataChannel): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      channel.removeEventListener("bufferedamountlow", finish);
      channel.removeEventListener("close", finish);
      resolve();
    };
    const timer = setTimeout(finish, 1000);
    channel.addEventListener("bufferedamountlow", finish);
    channel.addEventListener("close", finish);
  });
}

export class P2PRoom {
  private readonly opts: P2PRoomOptions;
  private readonly peers = new Map<string, PeerSlot>();
  /** Per-remote-peer signal delivery chains (order-preserving). */
  private readonly signalQueues = new Map<string, Promise<void>>();
  private cursor = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private everPolled = false;
  private lastPeersFingerprint = "";
  private localAudio: MediaStreamTrack | null = null;

  constructor(opts: P2PRoomOptions) {
    this.opts = opts;
  }

  setName(name: string): void {
    this.opts.name = name;
  }

  async join(): Promise<void> {
    try {
      await this.pollOnce();
    } catch {
      // First poll can fail transiently; the scheduled loop below retries.
    }
    if (this.closed) return;
    this.schedulePoll(this.anyPairConnecting() ? FAST_POLL_MS : IDLE_POLL_MS);
    this.pingTimer = setInterval(() => {
      this.pingAll();
      this.watchdog();
    }, PING_INTERVAL_MS);
  }

  close(): void {
    this.closed = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const slot of this.peers.values()) slot.pc.close();
    this.peers.clear();
    void fetch("/api/rtc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "leave", room: this.opts.room, peer: this.opts.selfId }),
      keepalive: true,
    }).catch(() => {});
  }

  /** Immediate poll — iOS Safari freezes timers in the background. */
  poke(): void {
    if (this.closed) return;
    this.schedulePoll(0);
  }

  setAudioTrack(track: MediaStreamTrack | null): void {
    this.localAudio = track;
    this.pushAudio();
  }

  private pushAudio(): void {
    for (const slot of this.peers.values()) {
      const audio = slot.pc.getTransceivers().find((t) => t.receiver.track.kind === "audio");
      if (audio && audio.sender.track !== this.localAudio) {
        void audio.sender.replaceTrack(this.localAudio).catch(() => {});
      }
    }
  }

  /** Send on the unreliable game-state channel (drops stale packets). */
  broadcast(data: unknown): void {
    const wire = JSON.stringify({ t: "d", d: data });
    let viaDc = false;
    for (const slot of this.peers.values()) {
      if (slot.state?.readyState === "open") {
        try {
          slot.state.send(wire);
          viaDc = true;
        } catch {
          /* ignore transient buffer overflow on unreliable channel */
        }
      }
    }
    if (!viaDc && !isFileTransferPayload(data)) void this.relayData(data);
  }

  /** Send control messages reliably (ordered) to one peer, or to all when peerId is omitted. */
  send(data: unknown, peerId?: string): void {
    const wire = JSON.stringify({ t: "d", d: data });
    const targets = peerId ? [this.peers.get(peerId)] : [...this.peers.values()];
    for (const slot of targets) {
      if (slot?.reliable?.readyState === "open") {
        try {
          slot.reliable.send(wire);
          continue;
        } catch {
          /* channel buffer full or closing */
        }
      }
      if (slot) void this.relayData(data, slot.info.id);
    }
  }

  /**
   * Send bulk binary/chunk payloads strictly over open RTCDataChannels with
   * backpressure control. Never falls back to database signaling relay.
   */
  async sendDirect(data: unknown, peerId: string): Promise<boolean> {
    if (this.closed) return false;
    const ch = this.peers.get(peerId)?.reliable;
    if (!ch) return false;
    while (ch.readyState === "open" && ch.bufferedAmount > DC_HIGH_WATER) {
      await waitForChannelDrain(ch);
    }
    if (ch.readyState !== "open") return false;
    try {
      if (data instanceof ArrayBuffer) ch.send(data);
      else ch.send(JSON.stringify({ t: "d", d: data }));
      return true;
    } catch {
      return false;
    }
  }

  peerList(): PeerInfo[] {
    return [...this.peers.values()].map((s) => ({ ...s.info }));
  }

  // ── signaling loop ─────────────────────────────────────────────────────────

  private schedulePoll(delay: number): void {
    if (this.closed) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), delay);
  }

  private anyPairConnecting(): boolean {
    for (const s of this.peers.values()) {
      if (s.terminal) continue;
      if (s.info.connectionState !== "connected") return true;
    }
    return false;
  }

  private async pollOnce(): Promise<void> {
    const params = new URLSearchParams({
      room: this.opts.room,
      peer: this.opts.selfId,
      name: this.opts.name ?? "",
      since: String(this.cursor),
    });
    const res = await fetch(`/api/rtc?${params}`);
    if (this.closed) return;
    if (!res.ok) throw new Error(`signaling poll failed: ${res.status}`);
    const body = (await res.json()) as RtcPollResponse;
    if (this.closed) return;
    if (!this.everPolled) {
      this.everPolled = true;
      this.opts.onConnected?.();
    }
    this.reconcileRoster(body.peers);
    const roster = new Set(body.peers.map((p) => p.id));
    for (const sig of body.signals) {
      this.cursor = Math.max(this.cursor, sig.id);
      await this.onSignal(sig.from, sig.kind, sig.payload, roster);
      if (this.closed) return;
    }
  }

  private async poll(): Promise<void> {
    if (this.closed) return;
    try {
      await this.pollOnce();
    } catch {
      // Transient poll failures are expected (tab sleep, deploy roll); retry.
    }
    this.schedulePoll(this.anyPairConnecting() ? FAST_POLL_MS : IDLE_POLL_MS);
  }

  private reconcileRoster(peers: { id: string; name: string }[]): void {
    const alive = new Set(peers.map((p) => p.id));
    for (const p of peers) {
      if (p.id === this.opts.selfId) continue;
      const existing = this.peers.get(p.id);
      if (existing) {
        existing.info.name = p.name;
      } else {
        this.connectTo(p.id, p.name, this.opts.selfId > p.id);
      }
    }
    for (const [id, slot] of this.peers) {
      if (!alive.has(id)) {
        slot.pc.close();
        this.peers.delete(id);
      }
    }
    this.emitPeers();
  }

  // ── per-pair connection ────────────────────────────────────────────────────

  private connectTo(peerId: string, name: string, initiator: boolean): PeerSlot | null {
    if (this.closed) return null;
    const pc = new RTCPeerConnection({
      iceServers: this.opts.iceServers ?? defaultIceServers(),
      iceCandidatePoolSize: 4,
    });
    const slot: PeerSlot = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      pendingCandidates: [],
      lastProgressAt: Date.now(),
      recoveryAttempts: 0,
      info: {
        id: peerId,
        name,
        connectionState: pc.connectionState,
        candidateType: null,
        rttMs: null,
        channelOpen: false,
      },
    };
    this.peers.set(peerId, slot);

    pc.onicecandidate = (e) => {
      if (!e.candidate?.candidate) return;
      void this.sendSignal(peerId, "ice", iceInit(e.candidate));
    };
    pc.onconnectionstatechange = () => {
      slot.info.connectionState = pc.connectionState;
      if (pc.connectionState === "connecting" || pc.connectionState === "connected") {
        slot.lastProgressAt = Date.now();
      }
      if (pc.connectionState === "connected") {
        slot.recoveryAttempts = 0;
        slot.terminal = false;
        void this.readCandidateType(slot);
        this.pushAudio();
      }
      this.emitPeers();
      if (pc.connectionState === "failed") {
        pc.restartIce();
      }
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        this.schedulePoll(FAST_POLL_MS);
      }
    };
    pc.ondatachannel = (e) => this.attachChannel(slot, e.channel);
    pc.ontrack = (ev) => {
      if (ev.track.kind !== "audio") return;
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.opts.onAudio?.(peerId, stream);
    };
    if (initiator) {
      pc.addTransceiver("audio", { direction: "sendrecv" });
      if (this.localAudio) this.pushAudio();
      pc.onnegotiationneeded = () => void this.makeOffer(slot, peerId);
      this.attachChannel(
        slot,
        pc.createDataChannel("state", { ordered: false, maxRetransmits: 0 }),
      );
      this.attachChannel(slot, pc.createDataChannel("reliable", { ordered: true }));
      void this.makeOffer(slot, peerId);
    }
    return slot;
  }

  private async makeOffer(slot: PeerSlot, peerId: string): Promise<void> {
    if (this.closed || slot.makingOffer) return;
    if (slot.pc.signalingState !== "stable") return;
    try {
      slot.makingOffer = true;
      const offer = await slot.pc.createOffer();
      if (this.closed) return;
      await slot.pc.setLocalDescription(offer);
      if (this.closed) return;
      await this.sendSignal(peerId, "offer", sdpInit(slot.pc.localDescription));
    } catch {
      // A failed offer is retried on the next negotiationneeded / watchdog.
    } finally {
      slot.makingOffer = false;
    }
  }

  private attachChannel(slot: PeerSlot, channel: RTCDataChannel): void {
    channel.binaryType = "arraybuffer";
    if (channel.label === "state") {
      slot.state = channel;
    } else {
      slot.reliable = channel;
      try {
        channel.bufferedAmountLowThreshold = DC_LOW_WATER;
      } catch {
        /* older browsers */
      }
    }
    const onOpen = () => {
      slot.lastProgressAt = Date.now();
      if (channel.label === "reliable") {
        slot.info.channelOpen = true;
        this.emitPeers();
      }
    };
    channel.onopen = onOpen;
    if (channel.readyState === "open") onOpen();
    channel.onclose = () => {
      if (channel.label === "reliable") {
        slot.info.channelOpen = false;
        this.emitPeers();
      }
    };
    channel.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer && channel.label === "reliable") {
        this.opts.onMessage?.(slot.info.id, e.data, "reliable");
        return;
      }
      let msg: { t: string; d?: unknown };
      try {
        msg = JSON.parse(e.data as string) as { t: string; d?: unknown };
      } catch {
        return;
      }
      if (msg.t === "ping") {
        if (slot.state?.readyState === "open") {
          slot.state.send(JSON.stringify({ t: "pong" }));
        }
      } else if (msg.t === "pong") {
        if (slot.pingSentAt) {
          slot.info.rttMs = Math.round(performance.now() - slot.pingSentAt);
          slot.pingSentAt = undefined;
          this.emitPeers();
        }
      } else {
        this.opts.onMessage?.(
          slot.info.id,
          msg.d,
          channel.label === "state" ? "state" : "reliable",
        );
      }
    };
  }

  /** Apply buffered ICE candidates once a remote description is in place. */
  private async flushPendingCandidates(slot: PeerSlot): Promise<void> {
    while (slot.pendingCandidates.length > 0) {
      const candidate = slot.pendingCandidates.shift()!;
      try {
        await slot.pc.addIceCandidate(candidate);
      } catch (err) {
        if (!slot.ignoreOffer) console.warn("[p2p] addIceCandidate failed:", err);
      }
      if (this.closed) return;
    }
  }

  private async onSignal(
    from: string,
    kind: SignalKind,
    payload: unknown,
    roster: Set<string>,
  ): Promise<void> {
    if (this.closed) return;
    let slot = this.peers.get(from);
    if (!slot) {
      if (!roster.has(from)) return;
      const created = this.connectTo(from, "", false);
      if (!created) return;
      slot = created;
    }
    const polite = this.opts.selfId < from;

    try {
      if (kind === "offer" || kind === "answer") {
        const description = payload as RTCSessionDescriptionInit;
        const collision =
          kind === "offer" && (slot.makingOffer || slot.pc.signalingState !== "stable");
        slot.ignoreOffer = !polite && collision;
        if (slot.ignoreOffer) return;
        try {
          await slot.pc.setRemoteDescription(description);
        } catch (err) {
          if (kind !== "offer" || slot.recreatedForOffer) throw err;
          const attempts = slot.recoveryAttempts;
          const name = slot.info.name;
          slot.pc.close();
          this.peers.delete(from);
          const fresh = this.connectTo(from, name, false);
          if (!fresh) return;
          fresh.recoveryAttempts = attempts;
          fresh.recreatedForOffer = true;
          slot = fresh;
          await slot.pc.setRemoteDescription(description);
        }
        if (this.closed) return;
        await this.flushPendingCandidates(slot);
        if (this.closed) return;
        if (kind === "offer") {
          // Use the transceiver created by the remote offer. The answerer must
          // enable sending too, even if nobody is sharing audio at room entry.
          const audio = slot.pc.getTransceivers().find((t) => t.receiver.track.kind === "audio");
          if (audio) {
            audio.direction = "sendrecv";
            if (this.localAudio) this.pushAudio();
          }
          const answer = await slot.pc.createAnswer();
          if (this.closed) return;
          await slot.pc.setLocalDescription(answer);
          if (this.closed) return;
          await this.sendSignal(from, "answer", sdpInit(slot.pc.localDescription));
        }
      } else if (kind === "ice") {
        const candidate = payload as RTCIceCandidateInit;
        if (!slot.pc.remoteDescription) {
          slot.pendingCandidates.push(candidate);
          return;
        }
        try {
          await slot.pc.addIceCandidate(candidate);
        } catch (err) {
          if (!slot.ignoreOffer) console.warn("[p2p] addIceCandidate failed:", err);
        }
      } else if (kind === "data") {
        this.opts.onMessage?.(from, payload, "reliable");
      }
    } catch {
      // Negotiation errors resolve on the next offer cycle.
    }
  }

  private async relayData(data: unknown, peerId?: string): Promise<void> {
    // Hard safeguard: never relay bulk file chunks or large payloads into the database
    if (isFileTransferPayload(data)) return;
    try {
      if (JSON.stringify(data).length > MAX_RELAY_BYTES) return;
    } catch {
      return;
    }
    const targets = peerId ? [peerId] : [...this.peers.keys()];
    for (const to of targets) {
      if (!to) continue;
      await this.sendSignal(to, "data", data);
    }
  }

  private sendSignal(to: string, kind: SignalKind, payload: unknown): Promise<void> {
    const prev = this.signalQueues.get(to) ?? Promise.resolve();
    const next = prev.then(() => this.postSignal(to, kind, payload));
    this.signalQueues.set(
      to,
      next.catch(() => {}),
    );
    return next;
  }

  private async postSignal(to: string, kind: SignalKind, payload: unknown): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      if (this.closed) return;
      try {
        const res = await fetch("/api/rtc", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            op: "signal",
            room: this.opts.room,
            from: this.opts.selfId,
            to,
            kind,
            payload,
          }),
        });
        if (res.ok) return;
        throw new Error(`signal POST failed: ${res.status}`);
      } catch (err) {
        if (attempt >= SIGNAL_RETRY_DELAYS_MS.length) {
          console.warn(`[p2p] signal ${kind} to ${to} failed after retries`, err);
          return;
        }
        await new Promise((r) => setTimeout(r, SIGNAL_RETRY_DELAYS_MS[attempt]));
      }
    }
  }

  // ── diagnostics + recovery ─────────────────────────────────────────────────

  private pingAll(): void {
    const wire = JSON.stringify({ t: "ping" });
    for (const slot of this.peers.values()) {
      if (slot.state?.readyState !== "open") continue;
      const stale =
        slot.pingSentAt !== undefined && performance.now() - slot.pingSentAt > 2 * PING_INTERVAL_MS;
      if (slot.pingSentAt === undefined || stale) {
        slot.pingSentAt = performance.now();
        slot.state.send(wire);
      }
    }
  }

  private watchdog(): void {
    if (this.closed) return;
    const now = Date.now();
    for (const [peerId, slot] of this.peers) {
      const live = slot.pc.connectionState;
      if (live !== slot.info.connectionState) {
        slot.info.connectionState = live;
        if (live === "connecting" || live === "connected") slot.lastProgressAt = now;
        this.emitPeers();
      }
      if (slot.terminal || live === "connected") continue;
      if (now - slot.lastProgressAt <= STALL_MS) continue;
      if (slot.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
        slot.terminal = true;
        this.emitPeers();
        continue;
      }
      slot.recoveryAttempts += 1;
      slot.lastProgressAt = now;
      if (this.opts.selfId > peerId) {
        const { name } = slot.info;
        const attempts = slot.recoveryAttempts;
        slot.pc.close();
        this.peers.delete(peerId);
        const fresh = this.connectTo(peerId, name, true);
        if (fresh) fresh.recoveryAttempts = attempts;
        this.schedulePoll(FAST_POLL_MS);
      }
    }
  }

  private async readCandidateType(slot: PeerSlot): Promise<void> {
    try {
      const stats = await slot.pc.getStats();
      let selected: RTCIceCandidatePairStats | undefined;
      stats.forEach((s) => {
        if (s.type === "candidate-pair" && (s as RTCIceCandidatePairStats).nominated) {
          selected = s as RTCIceCandidatePairStats;
        }
      });
      const localId = selected?.localCandidateId;
      if (localId) {
        const local = stats.get(localId) as { candidateType?: string } | undefined;
        slot.info.candidateType = local?.candidateType ?? null;
        this.emitPeers();
      }
    } catch {
      // getStats is best-effort diagnostics only.
    }
  }

  private emitPeers(): void {
    const list = this.peerList();
    const fingerprint = JSON.stringify(
      list.map((p) => [p.id, p.name, p.connectionState, p.candidateType, p.rttMs, p.channelOpen]),
    );
    if (fingerprint === this.lastPeersFingerprint) return;
    this.lastPeersFingerprint = fingerprint;
    this.opts.onPeersChanged?.(list);
  }
}
