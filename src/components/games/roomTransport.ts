import {
  createRoomCode,
  type ConnectionKind,
  type GameActionEnvelope,
  type GameId,
  type PlayerSlot,
  type RoomChatMessage,
  type RoomSnapshot,
} from './types';

export interface PublicRoomSummary {
  code: string;
  game: GameId;
  players: number;
  maxPlayers: number;
  hostName: string;
}

export interface RoomTransportEvents {
  onConnectionChange?: (kind: ConnectionKind) => void;
  onRoomChange?: (room: RoomSnapshot | null, selfSeat: number) => void;
  onGameStarted?: (room: RoomSnapshot) => void;
  onGameAction?: (action: GameActionEnvelope) => void;
  onChat?: (msg: RoomChatMessage) => void;
  onPublicRooms?: (rooms: PublicRoomSummary[]) => void;
  onError?: (message: string) => void;
}

const GAME_COLORS: Record<GameId, string[]> = {
  ludo: ['#ef4444', '#22c55e', '#eab308', '#3b82f6'],
  carrom: ['#f8fafc', '#1e293b', '#f8fafc', '#1e293b'],
  chess: ['#f8fafc', '#1e293b'],
  'teen-patti': ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'],
  poker: ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'],
};

function getWsUrl(): string | null {
  if (typeof window === 'undefined' || !window.location?.host) return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/games/ws`;
}

/**
 * Real-time multiplayer transport:
 * 1) Attempts same-origin WebSocket at `/api/games/ws` (supports team rooms & universal quick match across devices).
 * 2) Automatically falls back to `BroadcastChannel` (cross-tab multiplayer on the same browser) when WS is unavailable.
 */
export class GameRoomTransport {
  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private kind: ConnectionKind = 'offline';
  private events: RoomTransportEvents;
  private room: RoomSnapshot | null = null;
  private selfId = '';
  private selfName = 'Player';
  private selfSeat = 0;
  private destroyed = false;
  private connectPromise: Promise<ConnectionKind> | null = null;

  constructor(events: RoomTransportEvents = {}) {
    this.events = events;
  }

  setEvents(events: RoomTransportEvents): void {
    this.events = events;
  }

  getConnectionKind(): ConnectionKind {
    return this.kind;
  }

  getRoom(): RoomSnapshot | null {
    return this.room;
  }

  getSelfSeat(): number {
    return this.selfSeat;
  }

  private setKind(kind: ConnectionKind): void {
    if (this.kind === kind) return;
    this.kind = kind;
    this.events.onConnectionChange?.(kind);
  }

  async connect(): Promise<ConnectionKind> {
    if (this.destroyed) return 'offline';
    if (this.kind === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      return 'ws';
    }
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<ConnectionKind>((resolve) => {
      const wsUrl = getWsUrl();
      if (!wsUrl || typeof WebSocket === 'undefined') {
        this.enableBroadcastFallback();
        this.connectPromise = null;
        resolve(this.kind);
        return;
      }

      this.setKind('connecting');
      let settled = false;
      const done = (k: ConnectionKind) => {
        if (settled) return;
        settled = true;
        this.connectPromise = null;
        resolve(k);
      };

      const timer = window.setTimeout(() => {
        if (!settled) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          this.enableBroadcastFallback();
          done(this.kind);
        }
      }, 2500);

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        window.clearTimeout(timer);
        this.enableBroadcastFallback();
        done(this.kind);
        return;
      }

      this.ws = ws;

      ws.addEventListener('open', () => {
        window.clearTimeout(timer);
        if (this.destroyed) {
          ws.close();
          return;
        }
        this.setKind('ws');
        done('ws');
      });

      ws.addEventListener('message', (ev) => {
        this.handleWsMessage(String(ev.data || ''));
      });

      ws.addEventListener('error', () => {
        window.clearTimeout(timer);
        if (!settled) {
          this.enableBroadcastFallback();
          done(this.kind);
        }
      });

      ws.addEventListener('close', () => {
        window.clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        if (!this.destroyed && this.kind === 'ws') {
          this.enableBroadcastFallback();
        }
        done(this.kind);
      });
    });

    return this.connectPromise;
  }

  private enableBroadcastFallback(): void {
    if (this.destroyed) return;
    if (typeof BroadcastChannel !== 'undefined') {
      if (!this.bc) {
        this.bc = new BroadcastChannel('supremeai_games_local_sync_v1');
        this.bc.onmessage = (ev) => this.handleBroadcastMessage(ev.data);
      }
      this.setKind('broadcast');
    } else {
      this.setKind('offline');
    }
  }

  private handleWsMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');
    if (type === 'room_joined') {
      const room = msg.room as RoomSnapshot;
      this.room = room;
      this.selfSeat = typeof msg.seat === 'number' ? msg.seat : 0;
      this.events.onRoomChange?.(room, this.selfSeat);
    } else if (type === 'room_updated') {
      const room = msg.room as RoomSnapshot;
      this.room = room;
      const me = room.players.find((p) => p.id === this.selfId);
      if (me) this.selfSeat = me.seat;
      this.events.onRoomChange?.(room, this.selfSeat);
    } else if (type === 'room_left') {
      this.room = null;
      this.events.onRoomChange?.(null, 0);
    } else if (type === 'game_started') {
      const room = msg.room as RoomSnapshot;
      this.room = room;
      const me = room.players.find((p) => p.id === this.selfId);
      if (me) this.selfSeat = me.seat;
      this.events.onRoomChange?.(room, this.selfSeat);
      this.events.onGameStarted?.(room);
    } else if (type === 'game_action') {
      const action = msg.action as GameActionEnvelope;
      if (action) this.events.onGameAction?.(action);
    } else if (type === 'chat') {
      const chat = msg.message as RoomChatMessage;
      if (chat) this.events.onChat?.(chat);
    } else if (type === 'public_rooms') {
      this.events.onPublicRooms?.((msg.rooms as PublicRoomSummary[]) || []);
    } else if (type === 'error') {
      this.events.onError?.(String(msg.message || 'Room error'));
    }
  }

  private handleBroadcastMessage(data: unknown): void {
    if (!data || typeof data !== 'object' || !this.room) return;
    const msg = data as Record<string, unknown>;
    if (msg.roomCode !== this.room.code) return;
    if (msg.senderId === this.selfId) return;

    if (msg.type === 'bc_join') {
      const player = msg.player as PlayerSlot;
      if (
        !this.room.players.some((p) => p.id === player.id) &&
        this.room.players.length < this.room.maxPlayers
      ) {
        const seat = this.room.players.length;
        const added: PlayerSlot = {
          ...player,
          seat,
          color: GAME_COLORS[this.room.game][seat] || '#64748b',
          team: this.room.mode === 'team' || this.room.game === 'carrom' ? seat % 2 : undefined,
        };
        this.room = {
          ...this.room,
          players: [...this.room.players, added],
        };
        this.events.onRoomChange?.(this.room, this.selfSeat);
        this.bc?.postMessage({
          type: 'bc_room_state',
          roomCode: this.room.code,
          senderId: this.selfId,
          room: this.room,
        });
      }
    } else if (msg.type === 'bc_room_state') {
      const room = msg.room as RoomSnapshot;
      this.room = room;
      const me = room.players.find((p) => p.id === this.selfId);
      if (me) this.selfSeat = me.seat;
      this.events.onRoomChange?.(room, this.selfSeat);
    } else if (msg.type === 'bc_game_started') {
      const room = msg.room as RoomSnapshot;
      this.room = room;
      this.events.onRoomChange?.(room, this.selfSeat);
      this.events.onGameStarted?.(room);
    } else if (msg.type === 'bc_action') {
      const action = msg.action as GameActionEnvelope;
      this.events.onGameAction?.(action);
    } else if (msg.type === 'bc_chat') {
      const chat = msg.message as RoomChatMessage;
      this.events.onChat?.(chat);
    }
  }

  private sendWs(payload: Record<string, unknown>): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  private async connectAndSendWs(
    playerId: string,
    playerName: string,
    payload: Record<string, unknown>
  ): Promise<boolean> {
    this.selfId = playerId;
    this.selfName = playerName;
    const kind = await this.connect();
    return kind === 'ws' && this.sendWs(payload);
  }

  async createRoom(opts: {
    game: GameId;
    mode: 'team' | 'universal';
    playerId: string;
    playerName: string;
    maxPlayers: number;
    teamName?: string;
    avatar?: string;
  }): Promise<void> {
    if (
      await this.connectAndSendWs(opts.playerId, opts.playerName, {
        type: 'create_room',
        game: opts.game,
        mode: opts.mode,
        playerId: opts.playerId,
        playerName: opts.playerName,
        maxPlayers: opts.maxPlayers,
        teamName: opts.teamName,
        avatar: opts.avatar,
      })
    ) {
      return;
    }

    // Local / BroadcastChannel fallback room
    const code = createRoomCode();
    const room: RoomSnapshot = {
      code,
      game: opts.game,
      mode: opts.mode,
      status: 'waiting',
      maxPlayers: opts.maxPlayers,
      hostId: opts.playerId,
      players: [
        {
          seat: 0,
          id: opts.playerId,
          name: opts.playerName,
          avatar: opts.avatar,
          color: GAME_COLORS[opts.game][0],
          team: opts.mode === 'team' || opts.game === 'carrom' ? 0 : undefined,
          isBot: false,
          isHost: true,
          isLocal: true,
          connected: true,
        },
      ],
      seq: 0,
      seed: Math.floor(Math.random() * 1_000_000_000),
      teamName: opts.teamName,
      createdAt: Date.now(),
    };
    this.room = room;
    this.selfSeat = 0;
    this.events.onRoomChange?.(room, 0);
  }

  async joinRoom(opts: {
    code: string;
    game: GameId;
    playerId: string;
    playerName: string;
    avatar?: string;
  }): Promise<void> {
    this.selfId = opts.playerId;
    this.selfName = opts.playerName;
    const normalized = opts.code.trim().toUpperCase();
    const kind = await this.connect();
    if (
      kind === 'ws' &&
      this.sendWs({
        type: 'join_room',
        code: normalized,
        playerId: opts.playerId,
        playerName: opts.playerName,
        avatar: opts.avatar,
      })
    ) {
      return;
    }

    if (this.bc) {
      this.room = {
        code: normalized,
        game: opts.game,
        mode: 'universal',
        status: 'waiting',
        maxPlayers: opts.game === 'chess' ? 2 : 4,
        hostId: '',
        players: [
          {
            seat: 0,
            id: opts.playerId,
            name: opts.playerName,
            color: GAME_COLORS[opts.game][0],
            isBot: false,
            isLocal: true,
            connected: true,
          },
        ],
        seq: 0,
        seed: Date.now(),
        createdAt: Date.now(),
      };
      this.bc.postMessage({
        type: 'bc_join',
        roomCode: normalized,
        senderId: opts.playerId,
        player: this.room.players[0],
      });
      this.events.onRoomChange?.(this.room, 0);
    } else {
      this.events.onError?.('Live game server is offline. Use Solo or Local Team mode.');
    }
  }

  async quickMatch(opts: {
    game: GameId;
    playerId: string;
    playerName: string;
    maxPlayers?: number;
    avatar?: string;
  }): Promise<void> {
    if (
      await this.connectAndSendWs(opts.playerId, opts.playerName, {
        type: 'quick_match',
        game: opts.game,
        playerId: opts.playerId,
        playerName: opts.playerName,
        maxPlayers: opts.maxPlayers,
        avatar: opts.avatar,
      })
    ) {
      return;
    }
    await this.createRoom({
      game: opts.game,
      mode: 'universal',
      playerId: opts.playerId,
      playerName: opts.playerName,
      maxPlayers: opts.maxPlayers ?? (opts.game === 'chess' ? 2 : 2),
      avatar: opts.avatar,
    });
  }

  fillWithBots(): void {
    if (!this.room) return;
    if (this.kind === 'ws' && this.sendWs({ type: 'fill_bots' })) return;
    const botNames = ['Astra Bot', 'Nova Bot', 'Atlas Bot', 'Vega Bot'];
    const occupied = new Set(this.room.players.map((p) => p.seat));
    const players = [...this.room.players];
    for (let s = 0; s < this.room.maxPlayers; s++) {
      if (!occupied.has(s)) {
        players.push({
          seat: s,
          id: `bot_${s}`,
          name: botNames[s % botNames.length],
          color: GAME_COLORS[this.room.game][s] || '#64748b',
          team: this.room.mode === 'team' || this.room.game === 'carrom' ? s % 2 : undefined,
          isBot: true,
          connected: true,
          roleLabel: 'AI Bot',
        });
      }
    }
    this.room = { ...this.room, players: players.sort((a, b) => a.seat - b.seat) };
    this.events.onRoomChange?.(this.room, this.selfSeat);
  }

  startGame(): void {
    if (!this.room) return;
    if (this.kind === 'ws' && this.sendWs({ type: 'start_game' })) return;
    if (this.room.players.length < 2) {
      this.fillWithBots();
    }
    this.room = { ...this.room, status: 'playing', seq: 0, seed: Math.floor(Math.random() * 1e9) };
    this.bc?.postMessage({
      type: 'bc_game_started',
      roomCode: this.room.code,
      senderId: this.selfId,
      room: this.room,
    });
    this.events.onRoomChange?.(this.room, this.selfSeat);
    this.events.onGameStarted?.(this.room);
  }

  rematch(): void {
    if (!this.room) return;
    if (this.kind === 'ws' && this.sendWs({ type: 'rematch' })) return;
    this.startGame();
  }

  sendAction(actionType: string, payload: unknown, seatOverride?: number): void {
    if (!this.room) return;
    if (
      this.kind === 'ws' &&
      this.sendWs({
        type: 'game_action',
        actionType,
        payload,
        seat: seatOverride,
      })
    ) {
      return;
    }
    if (this.bc) {
      const action: GameActionEnvelope = {
        type: actionType,
        seat: seatOverride ?? this.selfSeat,
        senderId: this.selfId,
        seq: this.room.seq + 1,
        payload,
        timestamp: Date.now(),
      };
      this.room = { ...this.room, seq: action.seq };
      this.bc.postMessage({
        type: 'bc_action',
        roomCode: this.room.code,
        senderId: this.selfId,
        action,
      });
    }
  }

  sendChat(text: string, isReaction = false): void {
    if (!this.room) return;
    const trimmed = text.trim().slice(0, 160);
    if (!trimmed) return;
    if (this.kind === 'ws' && this.sendWs({ type: 'chat', text: trimmed, isReaction })) {
      return;
    }
    const message: RoomChatMessage = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderId: this.selfId,
      senderName: this.selfName,
      text: trimmed,
      isReaction,
      timestamp: Date.now(),
    };
    this.events.onChat?.(message);
    this.bc?.postMessage({
      type: 'bc_chat',
      roomCode: this.room.code,
      senderId: this.selfId,
      message,
    });
  }

  listPublicRooms(game: GameId): void {
    if (this.kind === 'ws') {
      this.sendWs({ type: 'list_public', game });
    }
  }

  leaveRoom(): void {
    if (this.kind === 'ws') {
      this.sendWs({ type: 'leave_room' });
    }
    this.room = null;
    this.selfSeat = 0;
    this.events.onRoomChange?.(null, 0);
  }

  destroy(): void {
    this.destroyed = true;
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
    try {
      this.bc?.close();
    } catch {
      // ignore
    }
    this.bc = null;
  }
}
