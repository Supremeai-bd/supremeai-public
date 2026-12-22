import type { WebSocket } from 'ws';

export type ServerGameId = 'ludo' | 'carrom' | 'chess';
export type ServerRoomMode = 'team' | 'universal';

export interface ServerPlayerSlot {
  seat: number;
  id: string;
  name: string;
  avatar?: string;
  color: string;
  team?: number;
  isBot: boolean;
  isHost: boolean;
  connected: boolean;
  roleLabel?: string;
}

export interface ServerRoomState {
  code: string;
  game: ServerGameId;
  mode: ServerRoomMode;
  status: 'waiting' | 'playing' | 'finished';
  maxPlayers: number;
  hostId: string;
  players: ServerPlayerSlot[];
  seq: number;
  seed: number;
  teamName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomChatPayload {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  isReaction?: boolean;
  timestamp: number;
}

const VALID_GAMES = new Set<ServerGameId>(['ludo', 'carrom', 'chess']);
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 500;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;

const GAME_COLORS: Record<ServerGameId, string[]> = {
  ludo: ['#ef4444', '#22c55e', '#eab308', '#3b82f6'],
  carrom: ['#f8fafc', '#1e293b', '#f8fafc', '#1e293b'],
  chess: ['#f8fafc', '#1e293b'],
};

function sanitizeString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  let cleaned = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) cleaned += value[i];
  }
  cleaned = cleaned.trim();
  return cleaned ? cleaned.slice(0, maxLen) : fallback;
}

function defaultMaxPlayers(game: ServerGameId): number {
  return game === 'chess' ? 2 : 4;
}

function clampMaxPlayers(game: ServerGameId, requested: unknown): number {
  const n = typeof requested === 'number' && Number.isFinite(requested) ? Math.floor(requested) : 0;
  if (game === 'chess') return 2;
  if (game === 'carrom') return n === 4 ? 4 : 2;
  if (n === 2) return 2;
  return 4;
}

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

function serializeRoom(room: ServerRoomState): Omit<ServerRoomState, 'updatedAt'> {
  return {
    code: room.code,
    game: room.game,
    mode: room.mode,
    status: room.status,
    maxPlayers: room.maxPlayers,
    hostId: room.hostId,
    players: room.players.map((p) => ({ ...p })),
    seq: room.seq,
    seed: room.seed,
    teamName: room.teamName,
    createdAt: room.createdAt,
  };
}

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close?: () => void;
}

interface ClientBinding {
  socket: SocketLike;
  playerId: string;
  playerName: string;
  roomCode: string | null;
}

export class GamesRoomManager {
  private readonly rooms = new Map<string, ServerRoomState>();
  private readonly clients = new Map<SocketLike, ClientBinding>();
  private readonly roomSockets = new Map<string, Set<SocketLike>>();
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(enableTimer = true) {
    if (enableTimer) {
      this.pruneTimer = setInterval(() => this.pruneIdleRooms(), 5 * 60 * 1000);
      this.pruneTimer.unref?.();
    }
  }

  dispose(): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  getRoom(code: string): ServerRoomState | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  pruneIdleRooms(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const sockets = this.roomSockets.get(code);
      const hasOpen = sockets && sockets.size > 0;
      if (!hasOpen && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
        this.rooms.delete(code);
        this.roomSockets.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  registerSocket(socket: SocketLike): void {
    this.clients.set(socket, {
      socket,
      playerId: '',
      playerName: 'Player',
      roomCode: null,
    });
  }

  handleDisconnect(socket: SocketLike): void {
    const binding = this.clients.get(socket);
    if (!binding) return;
    if (binding.roomCode) {
      this.leaveRoomInternal(socket, binding, true);
    }
    this.clients.delete(socket);
  }

  handleRawMessage(socket: SocketLike, raw: string | Buffer): void {
    const str = typeof raw === 'string' ? raw : raw.toString('utf8');
    if (str.length > MAX_PAYLOAD_BYTES) {
      this.send(socket, { type: 'error', message: 'Message payload too large.' });
      return;
    }
    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(str);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.send(socket, { type: 'error', message: 'Invalid JSON payload.' });
        return;
      }
      msg = parsed as Record<string, unknown>;
    } catch {
      this.send(socket, { type: 'error', message: 'Malformed JSON.' });
      return;
    }

    const binding = this.clients.get(socket);
    if (!binding) return;

    const type = String(msg.type || '');
    switch (type) {
      case 'ping':
        this.send(socket, { type: 'pong', ts: Date.now(), echo: msg.ts });
        break;
      case 'create_room':
        this.onCreateRoom(socket, binding, msg);
        break;
      case 'join_room':
        this.onJoinRoom(socket, binding, msg);
        break;
      case 'quick_match':
        this.onQuickMatch(socket, binding, msg);
        break;
      case 'leave_room':
        this.leaveRoomInternal(socket, binding, false);
        this.send(socket, { type: 'room_left' });
        break;
      case 'fill_bots':
        this.onFillBots(socket, binding);
        break;
      case 'start_game':
        this.onStartGame(socket, binding);
        break;
      case 'game_action':
        this.onGameAction(socket, binding, msg);
        break;
      case 'chat':
        this.onChat(socket, binding, msg);
        break;
      case 'rematch':
        this.onRematch(socket, binding);
        break;
      case 'list_public':
        this.onListPublic(socket, msg);
        break;
      default:
        this.send(socket, { type: 'error', message: `Unknown message type: ${type}` });
    }
  }

  private allocateCode(): string {
    for (let i = 0; i < 20; i++) {
      const candidate = generateRoomCode();
      if (!this.rooms.has(candidate)) return candidate;
    }
    return `${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }

  private findOpenSeat(room: ServerRoomState): number {
    const taken = new Set(room.players.filter((p) => !p.isBot).map((p) => p.seat));
    for (let s = 0; s < room.maxPlayers; s++) {
      if (!taken.has(s)) return s;
    }
    return -1;
  }

  private parseValidGame(socket: SocketLike, msg: Record<string, unknown>): ServerGameId | null {
    const rawGame = String(msg.game || 'ludo') as ServerGameId;
    if (!VALID_GAMES.has(rawGame)) {
      this.send(socket, { type: 'error', message: 'Unsupported game id.' });
      return null;
    }
    return rawGame;
  }

  private onCreateRoom(
    socket: SocketLike,
    binding: ClientBinding,
    msg: Record<string, unknown>
  ): void {
    const rawGame = this.parseValidGame(socket, msg);
    if (!rawGame) return;
    if (this.rooms.size >= MAX_ROOMS) {
      this.pruneIdleRooms();
      if (this.rooms.size >= MAX_ROOMS) {
        this.send(socket, { type: 'error', message: 'Game servers are full. Try again shortly.' });
        return;
      }
    }
    if (binding.roomCode) {
      this.leaveRoomInternal(socket, binding, false);
    }

    const mode: ServerRoomMode = msg.mode === 'team' ? 'team' : 'universal';
    const maxPlayers = clampMaxPlayers(rawGame, msg.maxPlayers ?? defaultMaxPlayers(rawGame));
    const playerId = sanitizeString(
      msg.playerId,
      48,
      `p_${Math.random().toString(36).slice(2, 10)}`
    );
    const playerName = sanitizeString(msg.playerName, 32, 'Player 1');
    const avatar = sanitizeString(msg.avatar, 8, '');
    const teamName = sanitizeString(msg.teamName, 40, '');
    const code = this.allocateCode();
    const now = Date.now();

    const hostSlot: ServerPlayerSlot = {
      seat: 0,
      id: playerId,
      name: playerName,
      avatar: avatar || undefined,
      color: GAME_COLORS[rawGame][0],
      team: mode === 'team' || rawGame === 'carrom' ? 0 : undefined,
      isBot: false,
      isHost: true,
      connected: true,
      roleLabel: mode === 'team' ? 'Team Host' : 'Host',
    };

    const room: ServerRoomState = {
      code,
      game: rawGame,
      mode,
      status: 'waiting',
      maxPlayers,
      hostId: playerId,
      players: [hostSlot],
      seq: 0,
      seed: Math.floor(Math.random() * 1_000_000_000),
      teamName: teamName || undefined,
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.set(code, room);
    this.roomSockets.set(code, new Set([socket]));
    binding.playerId = playerId;
    binding.playerName = playerName;
    binding.roomCode = code;

    this.send(socket, {
      type: 'room_joined',
      room: serializeRoom(room),
      selfId: playerId,
      seat: 0,
    });
  }

  private onJoinRoom(
    socket: SocketLike,
    binding: ClientBinding,
    msg: Record<string, unknown>
  ): void {
    const code = sanitizeString(msg.code, 10).toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      this.send(socket, { type: 'error', message: `Room ${code || '(empty)'} not found.` });
      return;
    }

    const playerId = sanitizeString(
      msg.playerId,
      48,
      `p_${Math.random().toString(36).slice(2, 10)}`
    );
    const playerName = sanitizeString(msg.playerName, 32, 'Player');
    const avatar = sanitizeString(msg.avatar, 8, '');

    if (binding.roomCode && binding.roomCode !== code) {
      this.leaveRoomInternal(socket, binding, false);
    }

    let existing = room.players.find((p) => p.id === playerId);
    let assignedSeat: number;

    if (existing) {
      existing.connected = true;
      existing.name = playerName;
      assignedSeat = existing.seat;
    } else {
      // Replace a bot slot if waiting, otherwise find open seat
      const openSeat = this.findOpenSeat(room);
      if (openSeat === -1) {
        this.send(socket, { type: 'error', message: 'This room is full.' });
        return;
      }
      room.players = room.players.filter((p) => p.seat !== openSeat);
      const team = room.mode === 'team' || room.game === 'carrom' ? openSeat % 2 : undefined;
      existing = {
        seat: openSeat,
        id: playerId,
        name: playerName,
        avatar: avatar || undefined,
        color: GAME_COLORS[room.game][openSeat] || '#64748b',
        team,
        isBot: false,
        isHost: false,
        connected: true,
        roleLabel: room.mode === 'team' ? 'Team Member' : 'Universal Player',
      };
      room.players.push(existing);
      room.players.sort((a, b) => a.seat - b.seat);
      assignedSeat = openSeat;
    }

    room.updatedAt = Date.now();
    let set = this.roomSockets.get(code);
    if (!set) {
      set = new Set();
      this.roomSockets.set(code, set);
    }
    set.add(socket);

    binding.playerId = playerId;
    binding.playerName = playerName;
    binding.roomCode = code;

    this.send(socket, {
      type: 'room_joined',
      room: serializeRoom(room),
      selfId: playerId,
      seat: assignedSeat,
    });
    this.broadcast(code, { type: 'room_updated', room: serializeRoom(room) }, socket);
  }

  private onQuickMatch(
    socket: SocketLike,
    binding: ClientBinding,
    msg: Record<string, unknown>
  ): void {
    const rawGame = this.parseValidGame(socket, msg);
    if (!rawGame) return;
    for (const room of this.rooms.values()) {
      if (
        room.game === rawGame &&
        room.mode === 'universal' &&
        room.status === 'waiting' &&
        room.players.filter((p) => !p.isBot).length < room.maxPlayers
      ) {
        this.onJoinRoom(socket, binding, { ...msg, code: room.code });
        return;
      }
    }
    this.onCreateRoom(socket, binding, {
      ...msg,
      game: rawGame,
      mode: 'universal',
      maxPlayers: clampMaxPlayers(rawGame, msg.maxPlayers ?? (rawGame === 'chess' ? 2 : 2)),
    });
  }

  private onFillBots(socket: SocketLike, binding: ClientBinding): void {
    const room = binding.roomCode ? this.rooms.get(binding.roomCode) : undefined;
    if (!room || room.hostId !== binding.playerId) return;
    const occupied = new Set(room.players.map((p) => p.seat));
    const botNames = ['Astra Bot', 'Nova Bot', 'Atlas Bot', 'Vega Bot'];
    for (let s = 0; s < room.maxPlayers; s++) {
      if (!occupied.has(s)) {
        room.players.push({
          seat: s,
          id: `bot_${room.code}_${s}`,
          name: botNames[s % botNames.length],
          color: GAME_COLORS[room.game][s] || '#64748b',
          team: room.mode === 'team' || room.game === 'carrom' ? s % 2 : undefined,
          isBot: true,
          isHost: false,
          connected: true,
          roleLabel: 'AI Bot',
        });
      }
    }
    room.players.sort((a, b) => a.seat - b.seat);
    room.updatedAt = Date.now();
    this.broadcast(room.code, { type: 'room_updated', room: serializeRoom(room) });
  }

  private onStartGame(socket: SocketLike, binding: ClientBinding): void {
    const room = binding.roomCode ? this.rooms.get(binding.roomCode) : undefined;
    if (!room) return;
    if (room.hostId !== binding.playerId) {
      this.send(socket, { type: 'error', message: 'Only the host can start the game.' });
      return;
    }
    if (room.players.length < 2) {
      // Automatically add an AI opponent if someone launches right away
      this.onFillBots(socket, binding);
    }
    this.startRoomPlay(room);
  }

  private startRoomPlay(room: ServerRoomState): void {
    room.status = 'playing';
    room.seq = 0;
    room.seed = Math.floor(Math.random() * 1_000_000_000);
    room.updatedAt = Date.now();
    this.broadcast(room.code, { type: 'game_started', room: serializeRoom(room) });
  }

  private onRematch(socket: SocketLike, binding: ClientBinding): void {
    const room = binding.roomCode ? this.rooms.get(binding.roomCode) : undefined;
    if (!room) return;
    this.startRoomPlay(room);
  }

  private onGameAction(
    socket: SocketLike,
    binding: ClientBinding,
    msg: Record<string, unknown>
  ): void {
    const room = binding.roomCode ? this.rooms.get(binding.roomCode) : undefined;
    if (!room) return;
    const player = room.players.find((p) => p.id === binding.playerId);
    if (!player) return;

    room.seq += 1;
    room.updatedAt = Date.now();
    const actionType = sanitizeString(msg.actionType, 40, 'action');
    const seat =
      typeof msg.seat === 'number' && player.isHost && Number.isInteger(msg.seat)
        ? msg.seat
        : player.seat;

    if (actionType === 'game_over') {
      room.status = 'finished';
    }

    this.broadcast(
      room.code,
      {
        type: 'game_action',
        action: {
          type: actionType,
          seat,
          senderId: binding.playerId,
          seq: room.seq,
          payload: msg.payload ?? null,
          timestamp: Date.now(),
        },
      },
      socket
    );
  }

  private onChat(_socket: SocketLike, binding: ClientBinding, msg: Record<string, unknown>): void {
    const room = binding.roomCode ? this.rooms.get(binding.roomCode) : undefined;
    if (!room) return;
    const text = sanitizeString(msg.text, 160);
    if (!text) return;
    const payload: RoomChatPayload = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      senderId: binding.playerId,
      senderName: binding.playerName,
      text,
      isReaction: Boolean(msg.isReaction),
      timestamp: Date.now(),
    };
    room.updatedAt = Date.now();
    this.broadcast(room.code, { type: 'chat', message: payload });
  }

  private onListPublic(socket: SocketLike, msg: Record<string, unknown>): void {
    const filterGame =
      typeof msg.game === 'string' && VALID_GAMES.has(msg.game as ServerGameId)
        ? (msg.game as ServerGameId)
        : null;
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.mode !== 'universal' || room.status !== 'waiting') continue;
      if (filterGame && room.game !== filterGame) continue;
      list.push({
        code: room.code,
        game: room.game,
        players: room.players.length,
        maxPlayers: room.maxPlayers,
        hostName: room.players.find((p) => p.isHost)?.name || 'Host',
      });
    }
    this.send(socket, { type: 'public_rooms', rooms: list.slice(0, 20) });
  }

  private leaveRoomInternal(
    socket: SocketLike,
    binding: ClientBinding,
    isDisconnect: boolean
  ): void {
    const code = binding.roomCode;
    if (!code) return;
    const room = this.rooms.get(code);
    const sockets = this.roomSockets.get(code);
    if (sockets) {
      sockets.delete(socket);
      if (sockets.size === 0) {
        this.roomSockets.delete(code);
      }
    }
    binding.roomCode = null;
    if (!room) return;

    const p = room.players.find((pl) => pl.id === binding.playerId);
    if (p) {
      if (isDisconnect && room.status === 'playing') {
        p.connected = false;
      } else {
        room.players = room.players.filter((pl) => pl.id !== binding.playerId);
      }
    }
    room.updatedAt = Date.now();

    const humansLeft = room.players.filter((pl) => !pl.isBot && pl.connected);
    if (humansLeft.length === 0 && (!sockets || sockets.size === 0)) {
      this.rooms.delete(code);
      return;
    }

    if (room.hostId === binding.playerId && humansLeft.length > 0) {
      const nextHost = humansLeft[0];
      room.hostId = nextHost.id;
      for (const pl of room.players) pl.isHost = pl.id === nextHost.id;
    }

    this.broadcast(code, { type: 'room_updated', room: serializeRoom(room) });
  }

  private send(socket: SocketLike, data: unknown): void {
    if (socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(data));
    } catch {
      // socket closing
    }
  }

  private broadcast(code: string, data: unknown, except?: SocketLike): void {
    const sockets = this.roomSockets.get(code);
    if (!sockets) return;
    const serialized = JSON.stringify(data);
    for (const s of sockets) {
      if (s === except || s.readyState !== 1) continue;
      try {
        s.send(serialized);
      } catch {
        // ignore broken socket
      }
    }
  }
}

export function wireGamesWebSocket(ws: WebSocket, manager: GamesRoomManager): void {
  manager.registerSocket(ws);
  ws.on('message', (data) => {
    manager.handleRawMessage(ws, data as Buffer);
  });
  ws.on('close', () => {
    manager.handleDisconnect(ws);
  });
  ws.on('error', () => {
    manager.handleDisconnect(ws);
  });
}
