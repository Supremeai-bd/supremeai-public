import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Gamepad2,
  Globe,
  HelpCircle,
  Keyboard,
  Link2,
  Play,
  Send,
  Smartphone,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCustomerStore } from '../../stores/useCustomerStore';
import { gameAudio } from './gameAudio';
import { GameRoomTransport, type PublicRoomSummary } from './roomTransport';
import { loadGameStats, recordGameResult } from './statsStore';
import {
  GAME_META,
  QUICK_REACTIONS,
  createPlayerId,
  type AiDifficulty,
  type AllGameStats,
  type ConnectionKind,
  type GameActionEnvelope,
  type GameId,
  type PlayMode,
  type RoomChatMessage,
  type RoomSnapshot,
} from './types';
import { LudoBoard } from './ludo/LudoBoard';
import { CarromBoard } from './carrom/CarromBoard';
import { ChessBoard } from './chess/ChessBoard';
import { TeenPattiBoard } from './teenpatti/TeenPattiBoard';
import { PokerBoard } from './poker/PokerBoard';

function GameCardArtwork({ game }: { game: GameId }) {
  if (game === 'ludo') {
    return (
      <svg viewBox="0 0 180 120" className="w-full h-full">
        <defs>
          <linearGradient id="ludoBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fef2f2" />
            <stop offset="100%" stopColor="#fef9c3" />
          </linearGradient>
        </defs>
        <rect width="180" height="120" fill="url(#ludoBg)" />
        <g transform="translate(46, 12) rotate(-6, 44, 48)">
          <rect
            x="0"
            y="0"
            width="96"
            height="96"
            rx="14"
            fill="#ffffff"
            stroke="#e2e8f0"
            strokeWidth="2"
          />
          <rect x="6" y="6" width="32" height="32" rx="6" fill="#e11d48" />
          <rect x="58" y="6" width="32" height="32" rx="6" fill="#16a34a" />
          <rect x="6" y="58" width="32" height="32" rx="6" fill="#2563eb" />
          <rect x="58" y="58" width="32" height="32" rx="6" fill="#eab308" />
          <polygon points="38,38 58,38 48,48" fill="#16a34a" />
          <polygon points="58,38 58,58 48,48" fill="#eab308" />
          <polygon points="38,58 58,58 48,48" fill="#2563eb" />
          <polygon points="38,38 38,58 48,48" fill="#e11d48" />
          <circle cx="22" cy="22" r="7" fill="#fff" />
          <circle cx="22" cy="22" r="4" fill="#e11d48" />
          <circle cx="74" cy="22" r="7" fill="#fff" />
          <circle cx="74" cy="22" r="4" fill="#16a34a" />
          <circle cx="74" cy="74" r="7" fill="#fff" />
          <circle cx="74" cy="74" r="4" fill="#eab308" />
          <circle cx="22" cy="74" r="7" fill="#fff" />
          <circle cx="22" cy="74" r="4" fill="#2563eb" />
        </g>
        {/* Mini die */}
        <g transform="translate(128, 66) rotate(14)">
          <rect width="32" height="32" rx="7" fill="#ffffff" stroke="#e11d48" strokeWidth="2.5" />
          <circle cx="9" cy="9" r="3" fill="#e11d48" />
          <circle cx="16" cy="16" r="3" fill="#e11d48" />
          <circle cx="23" cy="23" r="3" fill="#e11d48" />
        </g>
      </svg>
    );
  }
  if (game === 'carrom') {
    return (
      <svg viewBox="0 0 180 120" className="w-full h-full">
        <rect width="180" height="120" fill="#3b190d" />
        <rect
          x="14"
          y="10"
          width="152"
          height="100"
          rx="10"
          fill="#edd5ad"
          stroke="#d97706"
          strokeWidth="2"
        />
        <circle cx="24" cy="20" r="8" fill="#09090b" />
        <circle cx="156" cy="20" r="8" fill="#09090b" />
        <circle cx="24" cy="100" r="8" fill="#09090b" />
        <circle cx="156" cy="100" r="8" fill="#09090b" />
        <circle cx="90" cy="60" r="24" fill="none" stroke="#991b1b" strokeWidth="2" />
        <circle cx="90" cy="60" r="7.5" fill="#e11d48" stroke="#fde68a" strokeWidth="1.5" />
        <circle cx="76" cy="52" r="6" fill="#fef3c7" stroke="#92400e" strokeWidth="1.2" />
        <circle cx="104" cy="52" r="6" fill="#1e293b" stroke="#0f172a" strokeWidth="1.2" />
        <circle cx="76" cy="68" r="6" fill="#1e293b" stroke="#0f172a" strokeWidth="1.2" />
        <circle cx="104" cy="68" r="6" fill="#fef3c7" stroke="#92400e" strokeWidth="1.2" />
        {/* Striker + aim line */}
        <line
          x1="90"
          y1="95"
          x2="90"
          y2="67"
          stroke="#0f172a"
          strokeWidth="1.8"
          strokeDasharray="4 3"
        />
        <circle cx="90" cy="95" r="8.5" fill="#fde68a" stroke="#78350f" strokeWidth="2" />
        <circle cx="90" cy="95" r="4" fill="none" stroke="#0ea5e9" strokeWidth="1.6" />
      </svg>
    );
  }
  if (game === 'teen-patti') {
    return (
      <svg viewBox="0 0 180 120" className="w-full h-full">
        <rect width="180" height="120" fill="#065f46" />
        <ellipse cx="90" cy="62" rx="74" ry="44" fill="#047857" stroke="#34d399" strokeWidth="3" />
        <g transform="translate(52, 22) rotate(-9, 30, 42)">
          <rect width="60" height="84" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
          <text x="10" y="24" fontSize="20" fontWeight="800" fill="#dc2626">
            A
          </text>
          <text x="32" y="62" fontSize="30" fill="#dc2626">
            ♥
          </text>
        </g>
        <g transform="translate(88, 26) rotate(7, 30, 42)">
          <rect width="60" height="84" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
          <text x="10" y="24" fontSize="20" fontWeight="800" fill="#0f172a">
            K
          </text>
          <text x="32" y="62" fontSize="30" fill="#0f172a">
            ♠
          </text>
        </g>
        <circle cx="140" cy="36" r="11" fill="#f59e0b" stroke="#92400e" strokeWidth="3" />
        <circle cx="140" cy="36" r="5" fill="none" stroke="#92400e" strokeWidth="1.6" />
        <circle cx="152" cy="52" r="11" fill="#a855f7" stroke="#581c87" strokeWidth="3" />
        <circle cx="152" cy="52" r="5" fill="none" stroke="#581c87" strokeWidth="1.6" />
      </svg>
    );
  }
  if (game === 'poker') {
    return (
      <svg viewBox="0 0 180 120" className="w-full h-full">
        <rect width="180" height="120" fill="#0f3d2e" />
        <ellipse cx="90" cy="60" rx="76" ry="46" fill="#115e43" stroke="#d4af37" strokeWidth="3" />
        <g transform="translate(38, 30) rotate(-12, 24, 34)">
          <rect width="48" height="68" rx="7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
          <text x="8" y="20" fontSize="16" fontWeight="800" fill="#0f172a">
            Q
          </text>
          <text x="26" y="50" fontSize="24" fill="#0f172a">
            ♠
          </text>
        </g>
        <g transform="translate(94, 30) rotate(10, 24, 34)">
          <rect width="48" height="68" rx="7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
          <text x="8" y="20" fontSize="16" fontWeight="800" fill="#dc2626">
            Q
          </text>
          <text x="26" y="50" fontSize="24" fill="#dc2626">
            ♥
          </text>
        </g>
        <g transform="translate(70, 76)">
          <rect width="40" height="28" rx="4" fill="#b45309" />
          <rect x="4" y="4" width="32" height="20" rx="2" fill="#fbbf24" />
          <text x="20" y="19" fontSize="10" fontWeight="800" fill="#78350f" textAnchor="middle">
            POKER
          </text>
        </g>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 180 120" className="w-full h-full">
      <rect width="180" height="120" fill="#0f172a" />
      <g transform="translate(34, 8)">
        {[0, 1, 2, 3].map((r) =>
          [0, 1, 2, 3].map((c) => (
            <rect
              key={`${r}-${c}`}
              x={c * 28}
              y={r * 26}
              width="28"
              height="26"
              fill={(r + c) % 2 === 0 ? '#eeeed2' : '#769656'}
            />
          ))
        )}
        <rect width="112" height="104" fill="none" stroke="#334155" strokeWidth="2.5" rx="4" />
        <text x="28" y="47" fontSize="22" textAnchor="middle" fill="#0f172a">
          ♛
        </text>
        <text x="84" y="73" fontSize="22" textAnchor="middle" fill="#0f172a">
          ♞
        </text>
        <text
          x="56"
          y="99"
          fontSize="22"
          textAnchor="middle"
          fill="#f8fafc"
          stroke="#0f172a"
          strokeWidth="0.6"
        >
          ♔
        </text>
      </g>
    </svg>
  );
}

export const GamesHubView: React.FC = () => {
  const { authUser } = useAuthStore();
  const { teamMembers } = useCustomerStore();

  const selfIdRef = useRef<string>('');
  if (!selfIdRef.current) {
    selfIdRef.current = authUser?.id ? `u_${authUser.id.slice(0, 12)}` : createPlayerId();
  }
  const selfName = authUser?.name || authUser?.email?.split('@')[0] || 'You';

  const [stats, setStats] = useState<AllGameStats>(() => loadGameStats());
  const [selectedGame, setSelectedGame] = useState<GameId | null>(null);
  const [playMode, setPlayMode] = useState<PlayMode>('solo');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [playerCount, setPlayerCount] = useState<2 | 4>(4);
  const [ludoTeamMode, setLudoTeamMode] = useState(false);
  const [carromFourPlayer, setCarromFourPlayer] = useState(false);

  const [selectedTeammates, setSelectedTeammates] = useState<string[]>([]);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [connectionKind, setConnectionKind] = useState<ConnectionKind>('offline');
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [selfSeat, setSelfSeat] = useState(0);
  const [incomingAction, setIncomingAction] = useState<GameActionEnvelope | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);

  const [muted, setMuted] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [summary, setSummary] = useState<{
    turnLabel: string;
    log: Array<{ id: string | number; label: string; text: string; color?: string }>;
    players: Array<{
      name: string;
      color: string;
      detail: string;
      active: boolean;
      isBot?: boolean;
      team?: number;
    }>;
  } | null>(null);

  const transportRef = useRef<GameRoomTransport | null>(null);

  useEffect(() => {
    const transport = new GameRoomTransport({
      onConnectionChange: setConnectionKind,
      onRoomChange: (nextRoom, seat) => {
        setRoom(nextRoom);
        setSelfSeat(seat);
        if (nextRoom) {
          setSelectedGame(nextRoom.game);
          setRoomError(null);
        }
      },
      onGameStarted: (startedRoom) => {
        setRoom(startedRoom);
        setSelectedGame(startedRoom.game);
        gameAudio.turnAlert();
      },
      onGameAction: (action) => {
        setIncomingAction(action);
      },
      onChat: (msg) => {
        setChatMessages((prev) => [...prev.slice(-49), msg]);
      },
      onPublicRooms: setPublicRooms,
      onError: (msg) => setRoomError(msg),
    });
    transportRef.current = transport;

    // Deep link support: ?tab=games&game=ludo&room=ABC123
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const g = params.get('game') as GameId | null;
      const r = params.get('room');
      if (
        g &&
        (g === 'ludo' || g === 'carrom' || g === 'chess' || g === 'teen-patti' || g === 'poker')
      ) {
        setSelectedGame(g);
      }
      if (r && r.trim().length >= 4) {
        const cleanCode = r.trim().toUpperCase();
        setPlayMode('universal');
        setJoinCodeInput(cleanCode);
        void transport.joinRoom({
          code: cleanCode,
          game:
            g &&
            (g === 'ludo' || g === 'carrom' || g === 'chess' || g === 'teen-patti' || g === 'poker')
              ? g
              : 'ludo',
          playerId: selfIdRef.current,
          playerName: selfName,
        });
      }
    }

    return () => {
      transport.destroy();
      transportRef.current = null;
    };
  }, [selfName]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    gameAudio.setMuted(next);
  };

  const handleGameEnd = useCallback(
    (outcome: 'win' | 'loss' | 'draw') => {
      if (!selectedGame) return;
      setStats(recordGameResult(selectedGame, outcome));
    },
    [selectedGame]
  );

  const handleSendAction = useCallback(
    (actionType: string, payload: unknown, seatOverride?: number) => {
      transportRef.current?.sendAction(actionType, payload, seatOverride);
    },
    []
  );

  const playerNames = useMemo(() => {
    if (playMode === 'local' || playMode === 'team') {
      const chosenMembers = teamMembers.filter((m) => selectedTeammates.includes(m.id));
      const names = [selfName, ...chosenMembers.map((m) => m.name.split(' ')[0])];
      while (names.length < 4) names.push(`Player ${names.length + 1}`);
      return names;
    }
    return [selfName, 'Astra AI', 'Nova AI', 'Atlas AI'];
  }, [playMode, selectedTeammates, selfName, teamMembers]);

  const launchGame = async (game: GameId, modeOverride?: PlayMode) => {
    // বাংলা মন্তব্য: card games v1 solo-vs-bots — hidden cards online sync নেই বলে room তৈরি হয় না।
    const mode: PlayMode =
      game === 'teen-patti' || game === 'poker' ? 'solo' : (modeOverride ?? playMode);
    setPlayMode(mode);
    setRoomError(null);
    setIncomingAction(null);
    setChatMessages([]);
    gameAudio.click();

    if (mode === 'solo' || mode === 'local') {
      transportRef.current?.leaveRoom();
      setSelectedGame(game);
      return;
    }

    if (mode === 'team') {
      setSelectedGame(game);
      await transportRef.current?.createRoom({
        game,
        mode: 'team',
        playerId: selfIdRef.current,
        playerName: selfName,
        maxPlayers:
          game === 'chess' ? 2 : game === 'carrom' ? (carromFourPlayer ? 4 : 2) : playerCount,
        teamName: 'Studio Team',
      });
      return;
    }

    // universal quick match
    setSelectedGame(game);
    await transportRef.current?.quickMatch({
      game,
      playerId: selfIdRef.current,
      playerName: selfName,
      maxPlayers: game === 'chess' ? 2 : game === 'carrom' ? (carromFourPlayer ? 4 : 2) : 2,
    });
  };

  const handleJoinByCode = async (game: GameId) => {
    const code = joinCodeInput.trim().toUpperCase();
    if (code.length < 4) {
      setRoomError('Enter a valid 6-character room code.');
      return;
    }
    setRoomError(null);
    setPlayMode('universal');
    setSelectedGame(game);
    await transportRef.current?.joinRoom({
      code,
      game,
      playerId: selfIdRef.current,
      playerName: selfName,
    });
  };

  const handleCopy = (kind: 'code' | 'link') => {
    if (!room) return;
    const text =
      kind === 'code'
        ? room.code
        : `${window.location.origin}${window.location.pathname}?tab=games&game=${room.game}&room=${room.code}`;
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(kind);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleBackToLobby = () => {
    transportRef.current?.leaveRoom();
    setSelectedGame(null);
    setSummary(null);
    setIncomingAction(null);
    setRoomError(null);
    gameAudio.click();
  };

  const handleSendChat = (e?: React.FormEvent, reaction?: string) => {
    e?.preventDefault();
    const text = reaction ?? chatInput.trim();
    if (!text) return;
    transportRef.current?.sendChat(text, Boolean(reaction));
    if (!reaction) setChatInput('');
  };

  const totalWins =
    stats.ludo.wins +
    stats.carrom.wins +
    stats.chess.wins +
    stats['teen-patti'].wins +
    stats.poker.wins;
  const totalPlayed =
    stats.ludo.played +
    stats.carrom.played +
    stats.chess.played +
    stats['teen-patti'].played +
    stats.poker.played;
  const bestStreak = Math.max(
    stats.ludo.bestStreak,
    stats.carrom.bestStreak,
    stats.chess.bestStreak,
    stats['teen-patti'].bestStreak,
    stats.poker.bestStreak
  );

  const isWaitingRoom =
    selectedGame !== null &&
    (playMode === 'team' || playMode === 'universal') &&
    room !== null &&
    room.status === 'waiting';

  const connectionBadge = () => {
    if (connectionKind === 'ws') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
          <Wifi className="w-3 h-3" /> Live Server
        </span>
      );
    }
    if (connectionKind === 'broadcast') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <Globe className="w-3 h-3" /> Tab Sync
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-500">
        <WifiOff className="w-3 h-3" /> Local
      </span>
    );
  };

  // --- LOBBY VIEW ---
  if (!selectedGame) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-6">
          {/* Hero Header */}
          <div className="relative overflow-hidden rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-5 sm:p-7 shadow-xl">
            <div className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-cyan-500/20 blur-3xl pointer-events-none" />
            <div className="absolute -left-10 -bottom-14 w-52 h-52 rounded-full bg-amber-500/20 blur-3xl pointer-events-none" />
            <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2 max-w-xl">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-cyan-200">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>SupremeAI Games Arcade</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                  Play Ludo, Carrom &amp; Chess
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Challenge smart AI solo, invite your workspace team members, or match with
                  universal players via room codes. Full keyboard and touch controls included.
                </p>
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                {[
                  { label: 'Wins', value: totalWins, icon: Trophy, color: 'text-amber-300' },
                  { label: 'Played', value: totalPlayed, icon: Gamepad2, color: 'text-cyan-300' },
                  {
                    label: 'Best Streak',
                    value: bestStreak,
                    icon: Sparkles,
                    color: 'text-emerald-300',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-sm text-center min-w-[76px]"
                  >
                    <item.icon className={`w-4 h-4 mx-auto mb-1 ${item.color}`} />
                    <div className="text-lg font-extrabold tabular-nums leading-none">
                      {item.value}
                    </div>
                    <div className="text-[10px] text-slate-300 mt-1">{item.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Mode Selector Panel */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 p-4 space-y-4 shadow-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'solo', label: 'Solo vs AI', desc: 'Smart bots', icon: Bot },
                  { id: 'local', label: 'Pass & Play', desc: 'Same device', icon: Smartphone },
                  { id: 'team', label: 'Team Room', desc: 'Private code', icon: Users },
                  { id: 'universal', label: 'Universal Match', desc: 'Global room', icon: Globe },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setPlayMode(m.id);
                    setRoomError(null);
                    if (m.id === 'universal') {
                      void transportRef.current?.connect().then(() => {
                        transportRef.current?.listPublicRooms('ludo');
                      });
                    }
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    playMode === m.id
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)] text-slate-900 dark:text-white shadow-sm'
                      : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <m.icon className="w-4 h-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{m.label}</div>
                    <div className="text-[10px] opacity-70 truncate">{m.desc}</div>
                  </div>
                </button>
              ))}
            </div>

            {/* Mode-specific controls */}
            {playMode === 'solo' && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    AI Difficulty:
                  </span>
                  {(['easy', 'medium', 'hard'] as AiDifficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold capitalize border cursor-pointer transition-colors ${
                        difficulty === d
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ludoTeamMode}
                      onChange={(e) => {
                        setLudoTeamMode(e.target.checked);
                        if (e.target.checked) setPlayerCount(4);
                      }}
                      className="rounded accent-rose-500"
                    />
                    <span>Ludo 2v2 Teams</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={carromFourPlayer}
                      onChange={(e) => setCarromFourPlayer(e.target.checked)}
                      className="rounded accent-amber-500"
                    />
                    <span>Carrom 4-Player</span>
                  </label>
                </div>
              </div>
            )}

            {(playMode === 'local' || playMode === 'team') && (
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {playMode === 'local'
                      ? 'Pick team members for same-device play:'
                      : 'Create a private room for your team members:'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPlayerCount(2)}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        playerCount === 2
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      2P
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlayerCount(4)}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        playerCount === 4
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      4P
                    </button>
                  </div>
                </div>
                {teamMembers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {teamMembers.slice(0, 8).map((m) => {
                      const active = selectedTeammates.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setSelectedTeammates((prev) =>
                              prev.includes(m.id)
                                ? prev.filter((id) => id !== m.id)
                                : [...prev, m.id].slice(0, 3)
                            )
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                            active
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span>{m.name}</span>
                          <span className="opacity-60 text-[10px]">({m.role})</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {playMode === 'universal' && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                  <input
                    type="text"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase().slice(0, 8))}
                    placeholder="Room code (e.g. A7K9P2)"
                    className="flex-1 max-w-[200px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono font-bold tracking-widest uppercase focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleJoinByCode('ludo')}
                    className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Join Room
                  </button>
                </div>
                {connectionBadge()}
              </div>
            )}

            {roomError && <p className="text-xs font-medium text-rose-500">{roomError}</p>}
          </div>

          {/* Game Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {(['ludo', 'carrom', 'chess', 'teen-patti', 'poker'] as GameId[]).map((gid) => {
              const meta = GAME_META[gid];
              const gStat = stats[gid];
              return (
                <div
                  key={gid}
                  className="group flex flex-col rounded-3xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 shadow-md hover:shadow-xl hover:-translate-y-0.5 transition-all"
                >
                  <div className="relative h-36 overflow-hidden">
                    <GameCardArtwork game={gid} />
                    <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-950/75 text-white backdrop-blur-sm">
                      {meta.badgeText}
                    </span>
                    {gStat.wins > 0 && (
                      <span className="absolute top-3 right-3 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shadow">
                        <Trophy className="w-2.5 h-2.5" /> {gStat.wins}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 flex flex-col p-4 gap-3">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                        {meta.title}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {meta.subtitle}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
                        {meta.playersLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
                        {meta.modesLabel}
                      </span>
                    </div>

                    <div className="mt-auto flex items-center gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => void launchGame(gid)}
                        data-testid={`games-play-${gid}`}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-gradient-to-r ${meta.gradient} text-white text-xs font-extrabold shadow-md hover:opacity-95 cursor-pointer transition-opacity`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>
                          {playMode === 'solo'
                            ? 'Play Solo'
                            : playMode === 'local'
                              ? 'Pass & Play'
                              : playMode === 'team'
                                ? 'Create Team Room'
                                : 'Quick Match'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Open Public Rooms (if any) */}
          {playMode === 'universal' && publicRooms.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 p-4 space-y-2">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Open Universal Rooms
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {publicRooms.map((pr) => (
                  <button
                    key={pr.code}
                    type="button"
                    onClick={() => {
                      setJoinCodeInput(pr.code);
                      void transportRef.current?.joinRoom({
                        code: pr.code,
                        game: pr.game,
                        playerId: selfIdRef.current,
                        playerName: selfName,
                      });
                    }}
                    className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-cyan-500 text-xs cursor-pointer"
                  >
                    <span className="font-bold capitalize">
                      {pr.game} · {pr.hostName}
                    </span>
                    <span className="font-mono text-[10px] text-cyan-600 dark:text-cyan-400">
                      {pr.code} ({pr.players}/{pr.maxPlayers})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Controls Summary Footer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50">
              <Keyboard className="w-4 h-4 text-cyan-500 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-slate-900 dark:text-white">
                  Full Keyboard Controls
                </div>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Arrow keys / WASD to aim or navigate, Space/Enter to roll, fire, or move, and 1–4
                  quick keys in Ludo.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50">
              <Smartphone className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-slate-900 dark:text-white">
                  Touch &amp; Mobile Ready
                </div>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Tap dice &amp; glowing tokens in Ludo, drag slingshot aim in Carrom, and tap or
                  drag pieces in Chess.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- WAITING ROOM VIEW ---
  if (isWaitingRoom && room) {
    const isHost = room.hostId === selfIdRef.current;
    return (
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-6">
        <div className="max-w-lg mx-auto rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleBackToLobby}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
            {connectionBadge()}
          </div>

          <div className="text-center space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              {room.mode === 'team' ? 'Private Team Room' : 'Universal Match Room'} ·{' '}
              {GAME_META[room.game].title}
            </div>
            <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-2xl font-mono font-black tracking-[0.2em] text-slate-900 dark:text-white">
                {room.code}
              </span>
              <button
                type="button"
                onClick={() => handleCopy('code')}
                className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                title="Copy room code"
              >
                {copiedKey === 'code' ? (
                  <Check className="w-4 h-4 text-emerald-500" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
            <div>
              <button
                type="button"
                onClick={() => handleCopy('link')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                {copiedKey === 'link' ? 'Invite link copied!' : 'Copy shareable invite link'}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Players ({room.players.length}/{room.maxPlayers})
            </div>
            <div className="space-y-1.5">
              {room.players.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: p.color }} />
                    <span className="font-bold text-slate-900 dark:text-white">{p.name}</span>
                    {p.isHost && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold">
                        Host
                      </span>
                    )}
                    {p.isBot && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold">
                        AI
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400">Seat #{p.seat + 1}</span>
                </div>
              ))}
            </div>
          </div>

          {roomError && <p className="text-xs text-rose-500 text-center">{roomError}</p>}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => transportRef.current?.fillWithBots()}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold cursor-pointer"
            >
              Fill Empty Seats with AI
            </button>
            <button
              type="button"
              disabled={!isHost}
              onClick={() => transportRef.current?.startGame()}
              className={`flex-1 py-2.5 rounded-xl bg-gradient-to-r ${GAME_META[room.game].gradient} text-white text-xs font-extrabold shadow-md hover:opacity-95 disabled:opacity-50 cursor-pointer`}
            >
              {isHost ? 'Start Match Now' : 'Waiting for Host...'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- ACTIVE GAME ARENA ---
  const meta = GAME_META[selectedGame];

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Slim Arena Top Bar */}
      <div className="shrink-0 px-3 sm:px-5 py-2 border-b border-slate-200/70 dark:border-slate-800 bg-white/75 dark:bg-slate-900/70 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleBackToLobby}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Arcade</span>
          </button>

          <div className="flex items-center gap-1 p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-x-auto">
            {(['ludo', 'carrom', 'chess', 'teen-patti', 'poker'] as GameId[]).map((gid) => (
              <button
                key={gid}
                type="button"
                onClick={() => {
                  setSelectedGame(gid);
                  setIncomingAction(null);
                  setSummary(null);
                  if (room) transportRef.current?.leaveRoom();
                  setPlayMode(playMode === 'local' ? 'local' : 'solo');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize cursor-pointer transition-colors ${
                  selectedGame === gid
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {gid === 'teen-patti' ? 'Teen Patti' : gid === 'poker' ? 'Poker' : gid}
              </button>
            ))}
          </div>

          {room && (
            <button
              type="button"
              onClick={() => handleCopy('code')}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              title="Copy room code"
            >
              <span>{room.code}</span>
              {copiedKey === 'code' ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {connectionBadge()}
          <button
            type="button"
            onClick={toggleMute}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
          >
            {muted ? (
              <VolumeX className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Controls guide"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Arena Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-5 items-start">
          {/* Game Board */}
          <div className="min-w-0 flex justify-center">
            {selectedGame === 'ludo' && (
              <LudoBoard
                mode={playMode}
                difficulty={difficulty}
                playerNames={playerNames}
                playerCount={playerCount}
                teamMode={ludoTeamMode}
                room={room}
                selfSeat={selfSeat}
                incomingAction={incomingAction}
                onSendAction={handleSendAction}
                onGameEnd={handleGameEnd}
                onStateSummary={setSummary}
              />
            )}
            {selectedGame === 'carrom' && (
              <CarromBoard
                mode={playMode}
                difficulty={difficulty}
                playerNames={playerNames}
                fourPlayer={carromFourPlayer}
                room={room}
                selfSeat={selfSeat}
                incomingAction={incomingAction}
                onSendAction={handleSendAction}
                onGameEnd={handleGameEnd}
                onStateSummary={setSummary}
              />
            )}
            {selectedGame === 'chess' && (
              <ChessBoard
                mode={playMode}
                difficulty={difficulty}
                playerNames={playerNames}
                room={room}
                selfSeat={selfSeat}
                incomingAction={incomingAction}
                onSendAction={handleSendAction}
                onGameEnd={handleGameEnd}
                onStateSummary={setSummary}
              />
            )}
            {selectedGame === 'teen-patti' && (
              <TeenPattiBoard
                mode="solo"
                difficulty={difficulty}
                playerNames={playerNames}
                onGameEnd={handleGameEnd}
                onStateSummary={setSummary}
              />
            )}
            {selectedGame === 'poker' && (
              <PokerBoard
                mode="solo"
                difficulty={difficulty}
                playerNames={playerNames}
                onGameEnd={handleGameEnd}
                onStateSummary={setSummary}
              />
            )}
          </div>

          {/* Side HUD: Players, Chat/Reactions, Move Log, Controls */}
          <aside className="space-y-3">
            {/* Players Card */}
            {summary && (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 p-3.5 space-y-2 shadow-sm">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Players &amp; Score
                </div>
                <div className="space-y-1.5">
                  {summary.players.map((p, i) => (
                    <div
                      key={`${p.name}-${i}`}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs transition-colors ${
                        p.active
                          ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                          : 'border-slate-200/60 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="font-bold truncate text-slate-900 dark:text-white">
                          {p.name}
                        </span>
                        {p.isBot && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-slate-500 font-bold">
                            AI
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {p.detail}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Reactions & Room Chat */}
            {room && (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 p-3.5 space-y-2.5 shadow-sm">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Room Chat
                </div>
                <div className="flex flex-wrap gap-1">
                  {QUICK_REACTIONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleSendChat(undefined, r)}
                      className="px-2 py-0.5 rounded-full text-[11px] font-bold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <div className="max-h-28 overflow-y-auto space-y-1 text-xs">
                  {chatMessages.map((m) => (
                    <div key={m.id} className="leading-snug">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {m.senderName}:{' '}
                      </span>
                      <span
                        className={
                          m.isReaction
                            ? 'font-bold text-amber-500'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {m.text}
                      </span>
                    </div>
                  ))}
                  {chatMessages.length === 0 && (
                    <div className="text-[11px] text-slate-400">
                      Send a quick reaction or message!
                    </div>
                  )}
                </div>
                <form onSubmit={(e) => handleSendChat(e)} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Message..."
                    maxLength={140}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                  <button
                    type="submit"
                    className="p-1.5 rounded-lg bg-cyan-600 text-white hover:bg-cyan-500 cursor-pointer"
                    aria-label="Send message"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            )}

            {/* Controls Card */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 p-3.5 space-y-2 shadow-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <Keyboard className="w-3.5 h-3.5" /> Controls
              </div>
              <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                {meta.controlsHint.keyboard.map((line) => (
                  <li key={line} className="font-mono text-[10px] leading-snug">
                    • {line}
                  </li>
                ))}
              </ul>
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                <Smartphone className="w-3 h-3 shrink-0" />
                <span>{meta.controlsHint.touch.join(' · ')}</span>
              </div>
            </div>

            {/* Move Log */}
            {summary && summary.log.length > 0 && (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 p-3.5 space-y-2 shadow-sm">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Move Log
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                  {summary.log.slice(0, 16).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-baseline gap-1.5 text-[11px] leading-snug"
                    >
                      <span
                        className="font-bold shrink-0"
                        style={{ color: item.color || '#64748b' }}
                      >
                        {item.label}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300 truncate">
                        {item.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Help Modal */}
      {showHelp && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 max-w-sm w-full shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {meta.title} — Controls &amp; Rules
              </h3>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase text-slate-400">Keyboard</div>
              {meta.controlsHint.keyboard.map((line) => (
                <div key={line} className="text-xs font-mono text-slate-700 dark:text-slate-200">
                  {line}
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase text-slate-400">
                Touch &amp; Mouse
              </div>
              {meta.controlsHint.touch.map((line) => (
                <div key={line} className="text-xs text-slate-700 dark:text-slate-200">
                  • {line}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
