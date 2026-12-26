export type GameId = 'ludo' | 'carrom' | 'chess' | 'teen-patti' | 'poker';

export type PlayMode = 'solo' | 'local' | 'team' | 'universal';

export type AiDifficulty = 'easy' | 'medium' | 'hard';

export type ConnectionKind = 'offline' | 'broadcast' | 'ws' | 'connecting';

export interface PlayerSlot {
  seat: number;
  id: string;
  name: string;
  avatar?: string;
  color: string;
  team?: number;
  isBot: boolean;
  isHost?: boolean;
  isLocal?: boolean;
  connected: boolean;
  roleLabel?: string;
}

export interface RoomChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  isReaction?: boolean;
  timestamp: number;
}

export interface RoomSnapshot {
  code: string;
  game: GameId;
  mode: 'team' | 'universal';
  status: 'waiting' | 'playing' | 'finished';
  maxPlayers: number;
  hostId: string;
  players: PlayerSlot[];
  seq: number;
  seed: number;
  teamName?: string;
  createdAt: number;
}

export interface GameActionEnvelope {
  type: string;
  seat: number;
  senderId: string;
  seq: number;
  payload: unknown;
  timestamp: number;
}

export interface GameRecordStats {
  played: number;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  bestStreak: number;
  lastPlayedAt: number | null;
}

export type AllGameStats = Record<GameId, GameRecordStats>;

export interface GameMeta {
  id: GameId;
  title: string;
  subtitle: string;
  playersLabel: string;
  modesLabel: string;
  accent: string;
  gradient: string;
  badgeText: string;
  controlsHint: {
    keyboard: string[];
    touch: string[];
  };
}

export const GAME_META: Record<GameId, GameMeta> = {
  ludo: {
    id: 'ludo',
    title: 'Ludo Classic',
    subtitle: 'Race four tokens home with safe stars, captures, bonus rolls, and 2v2 teams.',
    playersLabel: '2–4 Players',
    modesLabel: 'Solo · 2v2 Team · Online',
    accent: '#ef4444',
    gradient: 'from-rose-500 via-amber-500 to-emerald-500',
    badgeText: 'Board · Strategy',
    controlsHint: {
      keyboard: [
        'Space / Enter — Roll dice',
        '1–4 or ←/→ — Select token',
        'Enter — Move token',
        'R — Restart game',
      ],
      touch: ['Tap dice to roll', 'Tap glowing token to move'],
    },
  },
  carrom: {
    id: 'carrom',
    title: 'Carrom Striker',
    subtitle: 'Tactile 2D physics board with wood grain, Queen cover rule, and live aim guide.',
    playersLabel: '2 or 4 Players',
    modesLabel: 'Solo · Team · Online',
    accent: '#f59e0b',
    gradient: 'from-amber-600 via-orange-500 to-rose-500',
    badgeText: 'Physics · Precision',
    controlsHint: {
      keyboard: [
        '←/→ or A/D — Slide striker',
        '↑/↓ or W/S — Aim angle',
        'Q/E or -/+ — Adjust power',
        'Space / Enter — Fire shot',
      ],
      touch: ['Drag slider to place striker', 'Pull back on striker to aim & shoot'],
    },
  },
  chess: {
    id: 'chess',
    title: 'Chess Arena',
    subtitle: 'Full rules engine with castling, en passant, promotion, clocks, and smart AI.',
    playersLabel: '2 Players',
    modesLabel: 'Solo · Team · Online',
    accent: '#06b6d4',
    gradient: 'from-cyan-500 via-indigo-500 to-slate-700',
    badgeText: 'Classic · Tactical',
    controlsHint: {
      keyboard: [
        'Arrow keys / WASD — Move cursor',
        'Enter / Space — Select & move piece',
        'U — Undo · F — Flip board',
        'Esc — Clear selection',
      ],
      touch: ['Tap piece then destination', 'Or drag & drop pieces directly'],
    },
  },
  'teen-patti': {
    id: 'teen-patti',
    title: 'Teen Patti',
    subtitle: 'Classic 3-card desi poker — blind chaal, seen raises, pack or show your trio.',
    playersLabel: 'You + 3 Bots',
    modesLabel: 'Solo vs AI',
    accent: '#a855f7',
    gradient: 'from-purple-500 via-fuchsia-500 to-rose-500',
    badgeText: 'Cards · Desi Classic',
    controlsHint: {
      keyboard: ['Tab through buttons — Chaal / Pack / Show'],
      touch: ['Tap Blind, Chaal, Pack or Show to play your turn'],
    },
  },
  poker: {
    id: 'poker',
    title: 'Texas Poker',
    subtitle: 'Hold’em streets from flop to river — call, raise, fold, and read the board.',
    playersLabel: 'You + 3 Bots',
    modesLabel: 'Solo vs AI',
    accent: '#10b981',
    gradient: 'from-emerald-500 via-teal-500 to-cyan-600',
    badgeText: 'Cards · Hold’em',
    controlsHint: {
      keyboard: ['Tab through buttons — Fold / Call / Raise'],
      touch: ['Tap Fold, Call or Raise to play your turn'],
    },
  },
};

export const QUICK_REACTIONS = ['GG!', 'Nice!', '🔥', '👏', '😮', '🤝'] as const;

export function createRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buf, (b) => alphabet[b % alphabet.length]).join('');
}

export function createPlayerId(): string {
  const buf = new Uint8Array(8);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < 8; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return `p_${Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
