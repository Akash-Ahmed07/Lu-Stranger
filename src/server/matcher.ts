export type MatchScope = 'campus' | 'open';

export interface QueueEntry {
  clientId: string;
  scope: MatchScope;
  topic: string;
  enqueuedAt: number;
}

export interface ChatMessageRecord {
  id: string;
  senderId: string;
  text: string;
  timestamp: number;
}

export interface EphemeralRoom {
  roomId: string;
  mode: 'random' | 'private';
  scope: MatchScope;
  topic: string;
  participants: [string, string];
  activeParticipants: Set<string>;
  messages: ChatMessageRecord[];
  createdAt: number;
  closedAt: number | null;
  reported: boolean;
}

export interface ReportRecord {
  reportId: string;
  roomId: string;
  reporterId: string;
  reason: string;
  details: string;
  createdAt: number;
  transcript: Array<{ senderRole: 'reporter' | 'partner'; text: string; timestamp: number }>;
}

export interface FeedbackRecord {
  id: string;
  category: string;
  message: string;
  createdAt: number;
}

export interface PrivateInvite {
  code: string;
  creatorId: string;
  createdAt: number;
}

export type JoinQueueResult =
  | { status: 'matched'; room: EphemeralRoom; partnerId: string }
  | { status: 'waiting'; entry: QueueEntry; position: number }
  | { status: 'error'; message: string };

export type JoinPrivateResult =
  | { status: 'matched'; room: EphemeralRoom; partnerId: string }
  | { status: 'error'; message: string };

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_MESSAGE_LENGTH = 1000;
const MAX_TOPIC_LENGTH = 24;
const MAX_STORED_REPORTS = 500;
const MAX_STORED_FEEDBACK = 300;
const REPORT_GRACE_MS = 60_000;
const PRIVATE_INVITE_TTL_MS = 30 * 60_000;
const MAX_MESSAGES_PER_5S = 12;
const MAX_QUEUE_ACTIONS_PER_10S = 10;

export function normalizeTopic(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_TOPIC_LENGTH);
}

export function sanitizeMessageText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return cleaned.slice(0, MAX_MESSAGE_LENGTH);
}

export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function canEntriesMatch(a: QueueEntry, b: QueueEntry): boolean {
  if (a.clientId === b.clientId) return false;
  if (a.scope !== b.scope) return false;
  if (a.topic && b.topic) {
    return a.topic === b.topic;
  }
  return true;
}

export class StrangerMatcher {
  private connectedClients = new Set<string>();
  // O(1) indexed queue storage
  private queueByClient = new Map<string, QueueEntry>();
  private untaggedQueue: Record<MatchScope, Set<string>> = {
    campus: new Set(),
    open: new Set(),
  };
  private taggedQueue: Record<MatchScope, Map<string, Set<string>>> = {
    campus: new Map(),
    open: new Map(),
  };
  private allScopeQueue: Record<MatchScope, Set<string>> = {
    campus: new Set(),
    open: new Set(),
  };

  private rooms = new Map<string, EphemeralRoom>();
  private activeRoomCount = 0;
  private clientToRoom = new Map<string, string>();
  private privateByCode = new Map<string, PrivateInvite>();
  private clientToPrivateCode = new Map<string, string>();
  private messageTimestamps = new Map<string, number[]>();
  private queueActionTimestamps = new Map<string, number[]>();
  private reports: ReportRecord[] = [];
  private feedbacks: FeedbackRecord[] = [];
  private idCounter = 0;

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${this.idCounter.toString(36)}`;
  }

  private isActionRateLimited(
    store: Map<string, number[]>,
    clientId: string,
    windowMs: number,
    maxCount: number,
    now: number,
  ): boolean {
    const existing = store.get(clientId);
    if (!existing) {
      store.set(clientId, [now]);
      return false;
    }
    const cutoff = now - windowMs;
    let firstValid = 0;
    while (firstValid < existing.length && existing[firstValid] <= cutoff) {
      firstValid += 1;
    }
    if (firstValid > 0) {
      existing.splice(0, firstValid);
    }
    if (existing.length >= maxCount) {
      return true;
    }
    existing.push(now);
    return false;
  }

  private enqueueEntry(entry: QueueEntry): void {
    this.queueByClient.set(entry.clientId, entry);
    this.allScopeQueue[entry.scope].add(entry.clientId);

    if (!entry.topic) {
      this.untaggedQueue[entry.scope].add(entry.clientId);
    } else {
      let topicSet = this.taggedQueue[entry.scope].get(entry.topic);
      if (!topicSet) {
        topicSet = new Set();
        this.taggedQueue[entry.scope].set(entry.topic, topicSet);
      }
      topicSet.add(entry.clientId);
    }
  }

  private dequeueEntry(clientId: string): QueueEntry | undefined {
    const entry = this.queueByClient.get(clientId);
    if (!entry) return undefined;

    this.queueByClient.delete(clientId);
    this.allScopeQueue[entry.scope].delete(clientId);

    if (!entry.topic) {
      this.untaggedQueue[entry.scope].delete(clientId);
    } else {
      const topicSet = this.taggedQueue[entry.scope].get(entry.topic);
      if (topicSet) {
        topicSet.delete(clientId);
        if (topicSet.size === 0) {
          this.taggedQueue[entry.scope].delete(entry.topic);
        }
      }
    }
    return entry;
  }

  private pickFirstFromSet(set: Set<string> | undefined, excludeId: string): string | undefined {
    if (!set || set.size === 0) return undefined;
    for (const id of set) {
      if (id !== excludeId) return id;
    }
    return undefined;
  }

  registerClient(clientId: string): void {
    this.connectedClients.add(clientId);
  }

  unregisterClient(clientId: string, now = Date.now()): {
    leftRoom?: EphemeralRoom;
    partnerId?: string;
    wasWaiting: boolean;
  } {
    const wasWaiting = this.leaveQueue(clientId);
    this.cancelPrivateInvite(clientId);
    const leaveResult = this.leaveRoom(clientId, now);
    this.connectedClients.delete(clientId);
    this.messageTimestamps.delete(clientId);
    this.queueActionTimestamps.delete(clientId);
    return {
      leftRoom: leaveResult.room,
      partnerId: leaveResult.partnerId,
      wasWaiting,
    };
  }

  getStats(): { onlineCount: number; waitingCount: number; activeRooms: number } {
    return {
      onlineCount: this.connectedClients.size,
      waitingCount: this.queueByClient.size,
      activeRooms: this.activeRoomCount,
    };
  }

  getRoomForClient(clientId: string): EphemeralRoom | undefined {
    const roomId = this.clientToRoom.get(clientId);
    if (!roomId) return undefined;
    return this.rooms.get(roomId);
  }

  getRoomById(roomId: string): EphemeralRoom | undefined {
    return this.rooms.get(roomId);
  }

  joinQueue(
    clientId: string,
    scope: MatchScope,
    rawTopic?: string,
    now = Date.now(),
  ): JoinQueueResult {
    if (!this.connectedClients.has(clientId)) {
      return { status: 'error', message: 'Session is not connected.' };
    }

    if (this.isActionRateLimited(this.queueActionTimestamps, clientId, 10_000, MAX_QUEUE_ACTIONS_PER_10S, now)) {
      return { status: 'error', message: 'Too many match requests. Please wait a few seconds.' };
    }

    const existingRoomId = this.clientToRoom.get(clientId);
    if (existingRoomId) {
      const existing = this.rooms.get(existingRoomId);
      if (existing && existing.closedAt === null) {
        return { status: 'error', message: 'Already in an active chat.' };
      }
      this.detachClientFromClosedRoom(clientId, now);
    }

    this.cancelPrivateInvite(clientId);
    this.leaveQueue(clientId);

    const topic = normalizeTopic(rawTopic);
    const candidate: QueueEntry = {
      clientId,
      scope,
      topic,
      enqueuedAt: now,
    };

    let partnerId: string | undefined;

    if (topic) {
      // Pass 1: Exact topic match in O(1)
      partnerId = this.pickFirstFromSet(this.taggedQueue[scope].get(topic), clientId);
      // Pass 2: Compatible untagged user in same scope in O(1)
      if (!partnerId) {
        partnerId = this.pickFirstFromSet(this.untaggedQueue[scope], clientId);
      }
    } else {
      // Pass 1: Untagged user in same scope in O(1)
      partnerId = this.pickFirstFromSet(this.untaggedQueue[scope], clientId);
      // Pass 2: Any user in same scope in O(1)
      if (!partnerId) {
        partnerId = this.pickFirstFromSet(this.allScopeQueue[scope], clientId);
      }
    }

    if (partnerId) {
      const partner = this.dequeueEntry(partnerId);
      if (partner) {
        const room = this.createRoom({
          mode: 'random',
          scope,
          topic: topic && partner.topic === topic ? topic : '',
          clientA: partner.clientId,
          clientB: clientId,
          now,
        });
        return { status: 'matched', room, partnerId: partner.clientId };
      }
    }

    this.enqueueEntry(candidate);
    return { status: 'waiting', entry: candidate, position: this.queueByClient.size };
  }

  leaveQueue(clientId: string): boolean {
    return Boolean(this.dequeueEntry(clientId));
  }

  createPrivateInvite(clientId: string, now = Date.now()): { code: string } | { error: string } {
    if (!this.connectedClients.has(clientId)) {
      return { error: 'Session is not connected.' };
    }
    if (this.isActionRateLimited(this.queueActionTimestamps, clientId, 10_000, MAX_QUEUE_ACTIONS_PER_10S, now)) {
      return { error: 'Too many room requests. Please wait a few seconds.' };
    }

    const existingRoomId = this.clientToRoom.get(clientId);
    if (existingRoomId) {
      const existing = this.rooms.get(existingRoomId);
      if (existing && existing.closedAt === null) {
        return { error: 'Leave your current chat before creating a private room.' };
      }
      this.detachClientFromClosedRoom(clientId, now);
    }

    this.leaveQueue(clientId);
    this.cancelPrivateInvite(clientId);

    let code = '';
    for (let attempt = 0; attempt < 24; attempt++) {
      let candidate = '';
      for (let i = 0; i < 6; i++) {
        candidate += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!this.privateByCode.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      return { error: 'Unable to allocate room code. Please try again.' };
    }

    this.privateByCode.set(code, { code, creatorId: clientId, createdAt: now });
    this.clientToPrivateCode.set(clientId, code);
    return { code };
  }

  cancelPrivateInvite(clientId: string): boolean {
    const existingCode = this.clientToPrivateCode.get(clientId);
    if (!existingCode) return false;
    this.clientToPrivateCode.delete(clientId);
    this.privateByCode.delete(existingCode);
    return true;
  }

  joinPrivateInvite(clientId: string, rawCode: string, now = Date.now()): JoinPrivateResult {
    if (!this.connectedClients.has(clientId)) {
      return { status: 'error', message: 'Session is not connected.' };
    }
    if (this.isActionRateLimited(this.queueActionTimestamps, clientId, 10_000, MAX_QUEUE_ACTIONS_PER_10S, now)) {
      return { status: 'error', message: 'Too many join attempts. Please wait a few seconds.' };
    }

    const code = sanitizeRoomCode(rawCode);
    if (code.length < 4) {
      return { status: 'error', message: 'Enter a valid 6-character room code.' };
    }

    const invite = this.privateByCode.get(code);
    if (!invite) {
      return { status: 'error', message: 'Private room code not found or expired.' };
    }
    if (now - invite.createdAt > PRIVATE_INVITE_TTL_MS) {
      this.privateByCode.delete(code);
      this.clientToPrivateCode.delete(invite.creatorId);
      return { status: 'error', message: 'Private room code expired.' };
    }
    if (invite.creatorId === clientId) {
      return { status: 'error', message: 'You cannot join your own room code.' };
    }
    if (!this.connectedClients.has(invite.creatorId)) {
      this.privateByCode.delete(code);
      this.clientToPrivateCode.delete(invite.creatorId);
      return { status: 'error', message: 'The room creator is no longer online.' };
    }

    this.leaveQueue(clientId);
    this.cancelPrivateInvite(clientId);
    this.detachClientFromClosedRoom(clientId, now);
    this.detachClientFromClosedRoom(invite.creatorId, now);

    this.privateByCode.delete(code);
    this.clientToPrivateCode.delete(invite.creatorId);

    const room = this.createRoom({
      mode: 'private',
      scope: 'campus',
      topic: '',
      clientA: invite.creatorId,
      clientB: clientId,
      now,
    });

    return { status: 'matched', room, partnerId: invite.creatorId };
  }

  private createRoom(params: {
    mode: 'random' | 'private';
    scope: MatchScope;
    topic: string;
    clientA: string;
    clientB: string;
    now: number;
  }): EphemeralRoom {
    const roomId = this.nextId('room');
    const room: EphemeralRoom = {
      roomId,
      mode: params.mode,
      scope: params.scope,
      topic: params.topic,
      participants: [params.clientA, params.clientB],
      activeParticipants: new Set([params.clientA, params.clientB]),
      messages: [],
      createdAt: params.now,
      closedAt: null,
      reported: false,
    };
    this.rooms.set(roomId, room);
    this.activeRoomCount += 1;
    this.clientToRoom.set(params.clientA, roomId);
    this.clientToRoom.set(params.clientB, roomId);
    return room;
  }

  sendMessage(
    clientId: string,
    rawText: unknown,
    now = Date.now(),
  ): { ok: true; room: EphemeralRoom; partnerId: string; message: ChatMessageRecord } | { ok: false; error: string } {
    const room = this.getRoomForClient(clientId);
    if (!room || room.closedAt !== null || !room.activeParticipants.has(clientId)) {
      return { ok: false, error: 'You are not in an active chat.' };
    }

    const text = sanitizeMessageText(rawText);
    if (!text) {
      return { ok: false, error: 'Message cannot be empty.' };
    }

    if (this.isActionRateLimited(this.messageTimestamps, clientId, 5_000, MAX_MESSAGES_PER_5S, now)) {
      return { ok: false, error: 'You are sending messages too quickly. Please slow down.' };
    }

    const partnerId = room.participants.find((id) => id !== clientId);
    if (!partnerId || !room.activeParticipants.has(partnerId)) {
      return { ok: false, error: 'Stranger is no longer connected.' };
    }

    const message: ChatMessageRecord = {
      id: this.nextId('msg'),
      senderId: clientId,
      text,
      timestamp: now,
    };

    room.messages.push(message);
    if (room.messages.length > 250) {
      room.messages.shift();
    }

    return { ok: true, room, partnerId, message };
  }

  getPartnerId(clientId: string): string | undefined {
    const room = this.getRoomForClient(clientId);
    if (!room || room.closedAt !== null) return undefined;
    const partner = room.participants.find((id) => id !== clientId);
    if (!partner || !room.activeParticipants.has(partner)) return undefined;
    return partner;
  }

  leaveRoom(clientId: string, now = Date.now()): { room?: EphemeralRoom; partnerId?: string } {
    const roomId = this.clientToRoom.get(clientId);
    if (!roomId) return {};
    const room = this.rooms.get(roomId);
    if (!room) {
      this.clientToRoom.delete(clientId);
      return {};
    }

    const wasActive = room.closedAt === null;
    const partnerId = room.participants.find((id) => id !== clientId);
    room.activeParticipants.delete(clientId);
    this.clientToRoom.delete(clientId);

    if (wasActive) {
      room.closedAt = now;
      this.activeRoomCount = Math.max(0, this.activeRoomCount - 1);
    }

    if (room.activeParticipants.size === 0) {
      this.purgeRoom(roomId);
    }

    return {
      room,
      partnerId: wasActive && partnerId && room.activeParticipants.has(partnerId) ? partnerId : undefined,
    };
  }

  private detachClientFromClosedRoom(clientId: string, now: number): void {
    const roomId = this.clientToRoom.get(clientId);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) {
      this.clientToRoom.delete(clientId);
      return;
    }
    if (room.closedAt !== null) {
      room.activeParticipants.delete(clientId);
      this.clientToRoom.delete(clientId);
      if (room.activeParticipants.size === 0 || now - room.closedAt > REPORT_GRACE_MS) {
        this.purgeRoom(roomId);
      }
    }
  }

  private purgeRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.closedAt === null) {
      this.activeRoomCount = Math.max(0, this.activeRoomCount - 1);
    }
    room.messages.length = 0;
    for (const pid of room.participants) {
      if (this.clientToRoom.get(pid) === roomId) {
        this.clientToRoom.delete(pid);
      }
    }
    this.rooms.delete(roomId);
  }

  pruneExpiredClosedRooms(now = Date.now()): number {
    let purged = 0;
    for (const [roomId, room] of this.rooms.entries()) {
      if (room.closedAt !== null && now - room.closedAt >= REPORT_GRACE_MS) {
        this.purgeRoom(roomId);
        purged += 1;
      }
    }
    for (const [code, invite] of this.privateByCode.entries()) {
      if (now - invite.createdAt >= PRIVATE_INVITE_TTL_MS) {
        this.privateByCode.delete(code);
        if (this.clientToPrivateCode.get(invite.creatorId) === code) {
          this.clientToPrivateCode.delete(invite.creatorId);
        }
        purged += 1;
      }
    }
    return purged;
  }

  reportCurrentRoom(
    reporterId: string,
    reason: string,
    details = '',
    now = Date.now(),
  ): { ok: true; report: ReportRecord; partnerId?: string } | { ok: false; error: string } {
    const cleanReason = sanitizeMessageText(reason).slice(0, 80);
    if (!cleanReason) {
      return { ok: false, error: 'Please select a reason for your report.' };
    }

    const room = this.getRoomForClient(reporterId);
    if (!room) {
      return { ok: false, error: 'No active or recent chat session found to report.' };
    }

    const transcript = room.messages.map((msg) => ({
      senderRole: msg.senderId === reporterId ? ('reporter' as const) : ('partner' as const),
      text: msg.text,
      timestamp: msg.timestamp,
    }));

    const report: ReportRecord = {
      reportId: this.nextId('rep'),
      roomId: room.roomId,
      reporterId,
      reason: cleanReason,
      details: sanitizeMessageText(details).slice(0, 400),
      createdAt: now,
      transcript,
    };

    room.reported = true;
    this.reports.push(report);
    if (this.reports.length > MAX_STORED_REPORTS) {
      this.reports.shift();
    }

    const { partnerId } = this.leaveRoom(reporterId, now);
    return { ok: true, report, partnerId };
  }

  getReportsCount(): number {
    return this.reports.length;
  }

  addFeedback(category: string, message: string, now = Date.now()): FeedbackRecord | { error: string } {
    const cleanMessage = sanitizeMessageText(message);
    if (cleanMessage.length < 3) {
      return { error: 'Please enter a short message (at least 3 characters).' };
    }
    const cleanCategory = sanitizeMessageText(category || 'general').slice(0, 40) || 'general';
    const record: FeedbackRecord = {
      id: this.nextId('fb'),
      category: cleanCategory,
      message: cleanMessage,
      createdAt: now,
    };
    this.feedbacks.push(record);
    if (this.feedbacks.length > MAX_STORED_FEEDBACK) {
      this.feedbacks.shift();
    }
    return record;
  }
}
