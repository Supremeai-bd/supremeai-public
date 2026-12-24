import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, FlipVertical2, RotateCcw, Trophy, Undo2 } from 'lucide-react';
import { gameAudio } from '../gameAudio';
import type { AiDifficulty, GameActionEnvelope, PlayMode, RoomSnapshot } from '../types';
import {
  applyChessMove,
  chooseChessAiMove,
  coordToSquare,
  createInitialChessState,
  findKing,
  getLegalMoves,
  getMaterialDiff,
  undoChessMove,
  type ChessColor,
  type ChessCoord,
  type ChessMove,
  type ChessState,
  type PieceType,
} from './chessEngine';
import { ChessPieceSvg } from './ChessPieces';

export interface ChessBoardProps {
  mode: PlayMode;
  difficulty: AiDifficulty;
  playerNames: string[];
  room?: RoomSnapshot | null;
  selfSeat?: number;
  incomingAction?: GameActionEnvelope | null;
  onSendAction?: (actionType: string, payload: unknown, seatOverride?: number) => void;
  onGameEnd?: (outcome: 'win' | 'loss' | 'draw') => void;
  onStateSummary?: (summary: {
    turnLabel: string;
    log: Array<{ id: string | number; label: string; text: string; color?: string }>;
    players: Array<{ name: string; color: string; detail: string; active: boolean; isBot?: boolean; team?: number }>;
  }) => void;
}

type BoardTheme = 'wood' | 'emerald' | 'slate';
const BOARD_THEMES: Record<BoardTheme, { light: string; dark: string; label: string }> = {
  wood: { light: '#f0d9b5', dark: '#b58863', label: 'Wood' },
  emerald: { light: '#eeeed2', dark: '#769656', label: 'Emerald' },
  slate: { light: '#e2e8f0', dark: '#475569', label: 'Slate' },
};

const CLOCK_PRESETS = [
  { label: '∞', seconds: 0 },
  { label: '1m', seconds: 60 },
  { label: '3m', seconds: 180 },
  { label: '5m', seconds: 300 },
  { label: '10m', seconds: 600 },
];

const FILES = 'abcdefgh';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  mode,
  difficulty,
  playerNames,
  room,
  selfSeat = 0,
  incomingAction,
  onSendAction,
  onGameEnd,
  onStateSummary,
}) => {
  const [state, setState] = useState<ChessState>(() => createInitialChessState());
  const [selected, setSelected] = useState<ChessCoord | null>(null);
  const [cursor, setCursor] = useState<ChessCoord>({ r: 6, c: 4 });
  const [flipped, setFlipped] = useState(() => Boolean(room && selfSeat === 1));
  const [theme, setTheme] = useState<BoardTheme>('emerald');
  const [clockBase, setClockBase] = useState<number>(300);
  const [clocks, setClocks] = useState<{ w: number; b: number }>({ w: 300, b: 300 });
  const [flaggedWinner, setFlaggedWinner] = useState<ChessColor | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: ChessCoord; to: ChessCoord } | null>(null);
  const [dragState, setDragState] = useState<{ from: ChessCoord; x: number; y: number } | null>(null);

  const recordedRef = useRef(false);
  const lastSeqRef = useRef(-1);
  const boardRef = useRef<HTMLDivElement | null>(null);

  const isOnline = Boolean(room && (mode === 'universal' || mode === 'team') && onSendAction);
  const myColor: ChessColor | 'both' = useMemo(() => {
    if (isOnline && room) return selfSeat === 0 ? 'w' : 'b';
    if (mode === 'solo') return 'w';
    return 'both';
  }, [isOnline, mode, room, selfSeat]);

  const whiteName = room
    ? room.players.find((p) => p.seat === 0)?.name || 'White'
    : playerNames[0] || 'You';
  const blackName = room
    ? room.players.find((p) => p.seat === 1)?.name || 'Black'
    : mode === 'solo'
      ? `Stock-AI (${difficulty})`
      : playerNames[1] || 'Player 2';

  const isGameOver =
    flaggedWinner !== null ||
    state.status === 'checkmate' ||
    state.status === 'stalemate' ||
    state.status === 'draw_insufficient' ||
    state.status === 'draw_fifty' ||
    state.status === 'draw_repetition';

  const isMyTurn = useMemo(() => {
    if (isGameOver) return false;
    if (myColor === 'both') return true;
    return state.turn === myColor;
  }, [isGameOver, myColor, state.turn]);

  const legalForSelected = useMemo(() => {
    if (!selected || isGameOver) return [];
    return getLegalMoves(state, selected);
  }, [isGameOver, selected, state]);

  const checkKingCoord = useMemo(() => {
    if (state.status === 'check' || state.status === 'checkmate') {
      return findKing(state.board, state.turn);
    }
    return null;
  }, [state.board, state.status, state.turn]);

  const commitMove = useCallback(
    (move: ChessMove, fromRemote = false) => {
      setState((prev) => {
        const next = applyChessMove(prev, move);
        if (next === prev) return prev;
        if (next.status === 'checkmate') gameAudio.victory();
        else if (next.status === 'check') gameAudio.chessCheck();
        else if (move.captured || next.history[next.history.length - 1]?.move.captured) {
          gameAudio.chessCapture();
        } else {
          gameAudio.chessMove();
        }
        return next;
      });
      setSelected(null);
      setPendingPromo(null);
      if (!fromRemote && isOnline) {
        onSendAction?.('chess_move', {
          from: move.from,
          to: move.to,
          promotion: move.promotion,
        });
      }
    },
    [isOnline, onSendAction]
  );

  const handleRestart = useCallback(
    (fromRemote = false, nextClockSec = clockBase) => {
      recordedRef.current = false;
      setFlaggedWinner(null);
      setSelected(null);
      setPendingPromo(null);
      setState(createInitialChessState());
      setClocks({ w: nextClockSec, b: nextClockSec });
      if (!fromRemote && isOnline) {
        onSendAction?.('chess_restart', { clockBase: nextClockSec });
      }
      gameAudio.click();
    },
    [clockBase, isOnline, onSendAction]
  );

  const handleUndo = useCallback(() => {
    if (isOnline || isGameOver) return;
    const steps = mode === 'solo' ? 2 : 1;
    setState((prev) => undoChessMove(prev, steps));
    setSelected(null);
    setPendingPromo(null);
    gameAudio.click();
  }, [isGameOver, isOnline, mode]);

  // Sync incoming remote actions
  useEffect(() => {
    if (!incomingAction || incomingAction.seq <= lastSeqRef.current) return;
    lastSeqRef.current = incomingAction.seq;
    const p = (incomingAction.payload || {}) as Record<string, unknown>;
    if (incomingAction.type === 'chess_move' && p.from && p.to) {
      commitMove(
        {
          from: p.from as ChessCoord,
          to: p.to as ChessCoord,
          promotion: p.promotion as Exclude<PieceType, 'p' | 'k'> | undefined,
        },
        true
      );
    } else if (incomingAction.type === 'chess_restart') {
      const sec = typeof p.clockBase === 'number' ? p.clockBase : clockBase;
      handleRestart(true, sec);
    }
  }, [clockBase, commitMove, handleRestart, incomingAction]);

  // Flip automatically when seated as Black online
  useEffect(() => {
    if (isOnline) setFlipped(selfSeat === 1);
  }, [isOnline, selfSeat]);

  // Reset on room / mode change
  useEffect(() => {
    recordedRef.current = false;
    setFlaggedWinner(null);
    setSelected(null);
    setPendingPromo(null);
    setState(createInitialChessState());
    setClocks({ w: clockBase, b: clockBase });
  }, [mode, room?.code, room?.seed]);

  // Chess clock countdown
  useEffect(() => {
    if (clockBase <= 0 || isGameOver || state.history.length === 0) return;
    const id = window.setInterval(() => {
      setClocks((prev) => {
        const key = state.turn;
        const nextVal = Math.max(0, prev[key] - 1);
        if (nextVal === 0) {
          setFlaggedWinner(key === 'w' ? 'b' : 'w');
          gameAudio.foul();
        }
        return { ...prev, [key]: nextVal };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [clockBase, isGameOver, state.history.length, state.turn]);

  // AI turn (Black in Solo mode)
  useEffect(() => {
    if (mode !== 'solo' || isGameOver || state.turn !== 'b') return;
    const t = window.setTimeout(() => {
      const move = chooseChessAiMove(state, difficulty);
      if (move) commitMove(move, true);
    }, 320);
    return () => window.clearTimeout(t);
  }, [commitMove, difficulty, isGameOver, mode, state]);

  // Record finished match
  useEffect(() => {
    if (!isGameOver || recordedRef.current) return;
    recordedRef.current = true;
    const winner = flaggedWinner ?? state.winner;
    if (!winner) {
      onGameEnd?.('draw');
    } else if (myColor === 'both') {
      onGameEnd?.('win');
    } else {
      onGameEnd?.(winner === myColor ? 'win' : 'loss');
    }
  }, [flaggedWinner, isGameOver, myColor, onGameEnd, state.winner]);

  // Push summary to Hub sidebar
  useEffect(() => {
    const matDiff = getMaterialDiff(state);
    const turnText = isGameOver
      ? flaggedWinner
        ? `${flaggedWinner === 'w' ? whiteName : blackName} wins on time!`
        : state.status === 'checkmate'
          ? `Checkmate! ${state.winner === 'w' ? whiteName : blackName} wins`
          : 'Draw'
      : `${state.turn === 'w' ? whiteName : blackName} to move${state.status === 'check' ? ' (CHECK!)' : ''}`;

    const logRows = [];
    for (let i = state.history.length - 1; i >= 0; i -= 2) {
      const pairIdx = Math.floor(i / 2);
      const wItem = state.history[pairIdx * 2];
      const bItem = state.history[pairIdx * 2 + 1];
      logRows.push({
        id: pairIdx + 1,
        label: `${pairIdx + 1}.`,
        text: `${wItem?.san || ''} ${bItem?.san || ''}`.trim(),
        color: '#06b6d4',
      });
    }

    onStateSummary?.({
      turnLabel: turnText,
      log: logRows,
      players: [
        {
          name: whiteName,
          color: '#cbd5e1',
          detail: `White${matDiff > 0 ? ` +${matDiff}` : ''}${clockBase > 0 ? ` · ${formatClock(clocks.w)}` : ''}`,
          active: state.turn === 'w' && !isGameOver,
        },
        {
          name: blackName,
          color: '#334155',
          detail: `Black${matDiff < 0 ? ` +${Math.abs(matDiff)}` : ''}${clockBase > 0 ? ` · ${formatClock(clocks.b)}` : ''}`,
          active: state.turn === 'b' && !isGameOver,
          isBot: mode === 'solo',
        },
      ],
    });
  }, [blackName, clockBase, clocks.b, clocks.w, flaggedWinner, isGameOver, mode, onStateSummary, state, whiteName]);

  const attemptSquareAction = useCallback(
    (coord: ChessCoord) => {
      if (!isMyTurn || pendingPromo) return;
      const piece = state.board[coord.r][coord.c];

      if (selected) {
        if (selected.r === coord.r && selected.c === coord.c) {
          setSelected(null);
          return;
        }
        const candidates = legalForSelected.filter((m) => m.to.r === coord.r && m.to.c === coord.c);
        if (candidates.length > 0) {
          const isPromo = candidates.some((m) => m.promotion);
          if (isPromo) {
            setPendingPromo({ from: selected, to: coord });
            return;
          }
          commitMove(candidates[0]);
          return;
        }
      }

      if (piece && piece.color === state.turn && (myColor === 'both' || piece.color === myColor)) {
        setSelected(coord);
        setCursor(coord);
      } else {
        setSelected(null);
      }
    },
    [commitMove, isMyTurn, legalForSelected, myColor, pendingPromo, selected, state.board, state.turn]
  );

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'f') { e.preventDefault(); setFlipped((v) => !v); return; }
      if (key === 'u') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        handleRestart();
        return;
      }
      if (e.key === 'Escape') {
        setSelected(null);
        setPendingPromo(null);
        return;
      }

      const dir = flipped ? -1 : 1;
      if (e.key === 'ArrowUp' || key === 'w') {
        e.preventDefault();
        setCursor((c) => ({ r: Math.max(0, Math.min(7, c.r - dir)), c: c.c }));
      } else if (e.key === 'ArrowDown' || key === 's') {
        e.preventDefault();
        setCursor((c) => ({ r: Math.max(0, Math.min(7, c.r + dir)), c: c.c }));
      } else if (e.key === 'ArrowLeft' || key === 'a') {
        e.preventDefault();
        setCursor((c) => ({ r: c.r, c: Math.max(0, Math.min(7, c.c - dir)) }));
      } else if (e.key === 'ArrowRight' || key === 'd') {
        e.preventDefault();
        setCursor((c) => ({ r: c.r, c: Math.max(0, Math.min(7, c.c + dir)) }));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        attemptSquareAction(cursor);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attemptSquareAction, cursor, flipped, handleRestart, handleUndo]);

  const squareFromPointer = (clientX: number, clientY: number): ChessCoord | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;
    const colIdx = Math.floor((x / rect.width) * 8);
    const rowIdx = Math.floor((y / rect.height) * 8);
    return {
      r: flipped ? 7 - rowIdx : rowIdx,
      c: flipped ? 7 - colIdx : colIdx,
    };
  };

  const handlePointerDown = (e: React.PointerEvent, coord: ChessCoord) => {
    if (!isMyTurn || pendingPromo) return;
    const piece = state.board[coord.r][coord.c];
    if (piece && piece.color === state.turn && (myColor === 'both' || piece.color === myColor)) {
      setSelected(coord);
      setCursor(coord);
      setDragState({ from: coord, x: e.clientX, y: e.clientY });
    } else if (selected) {
      attemptSquareAction(coord);
    }
  };

  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      setDragState((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
    };
    const onUp = (e: PointerEvent) => {
      const targetSq = squareFromPointer(e.clientX, e.clientY);
      const fromSq = dragState.from;
      setDragState(null);
      if (targetSq && (targetSq.r !== fromSq.r || targetSq.c !== fromSq.c)) {
        attemptSquareAction(targetSq);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragState, attemptSquareAction]);

  const rows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const topColor: ChessColor = flipped ? 'w' : 'b';
  const bottomColor: ChessColor = flipped ? 'b' : 'w';
  const matDiff = getMaterialDiff(state);
  const tPalette = BOARD_THEMES[theme];

  const renderPlayerBar = (color: ChessColor) => {
    const name = color === 'w' ? whiteName : blackName;
    const active = state.turn === color && !isGameOver;
    const captured = color === 'w' ? state.capturedByWhite : state.capturedByBlack;
    const advantage = color === 'w' ? (matDiff > 0 ? `+${matDiff}` : '') : matDiff < 0 ? `+${Math.abs(matDiff)}` : '';
    return (
      <div
        className={`w-full max-w-[540px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border transition-colors ${
          active
            ? 'border-cyan-500/70 bg-cyan-500/10'
            : 'border-slate-200/70 dark:border-slate-800 bg-white/75 dark:bg-slate-900/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
              color === 'w' ? 'bg-amber-50 border-slate-400' : 'bg-slate-900 border-slate-600'
            }`}
          />
          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{name}</span>
          {advantage && (
            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 font-mono">
              {advantage}
            </span>
          )}
          {captured.length > 0 && (
            <span className="hidden sm:inline-flex items-center text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {captured.slice(-6).map((pt) => pt.toUpperCase()).join(' ')}
            </span>
          )}
        </div>
        {clockBase > 0 && (
          <div
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-mono text-xs font-bold tabular-nums ${
              active
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>{formatClock(clocks[color])}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col items-center gap-2.5 w-full max-w-[660px] mx-auto select-none">
      {/* Toolbar */}
      <div className="w-full max-w-[540px] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(['emerald', 'wood', 'slate'] as BoardTheme[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setTheme(k)}
              className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer transition-colors ${
                theme === k
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {BOARD_THEMES[k].label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {CLOCK_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setClockBase(p.seconds);
                handleRestart(false, p.seconds);
              }}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                clockBase === p.seconds
                  ? 'border-cyan-500 bg-cyan-500 text-white'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setFlipped((v) => !v)}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Flip board (F)"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
          </button>
          {!isOnline && (
            <button
              type="button"
              disabled={state.snapshots.length === 0 || isGameOver}
              onClick={handleUndo}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              title="Undo move (U)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => handleRestart()}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="New game (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {renderPlayerBar(topColor)}

      {/* 8×8 Board */}
      <div
        ref={boardRef}
        className="relative w-full aspect-square max-w-[540px] grid grid-cols-8 grid-rows-8 rounded-xl overflow-hidden shadow-2xl border-2 border-slate-800/40 dark:border-slate-700 touch-none"
        data-testid="chess-board"
      >
        {rows.map((r, rIdx) =>
          cols.map((c, cIdx) => {
            const isLight = (r + c) % 2 === 0;
            const piece = state.board[r][c];
            const isSelected = selected?.r === r && selected?.c === c;
            const isCursor = cursor.r === r && cursor.c === c;
            const isLastMove =
              (state.lastMove?.from.r === r && state.lastMove?.from.c === c) ||
              (state.lastMove?.to.r === r && state.lastMove?.to.c === c);
            const isCheckSq = checkKingCoord?.r === r && checkKingCoord?.c === c;
            const legalMatch = legalForSelected.find((m) => m.to.r === r && m.to.c === c);
            const isDraggingSource = dragState?.from.r === r && dragState?.from.c === c;

            return (
              <div
                key={`${r}-${c}`}
                onPointerDown={(e) => handlePointerDown(e, { r, c })}
                style={{ backgroundColor: isLight ? tPalette.light : tPalette.dark }}
                data-square={coordToSquare({ r, c })}
                className={`relative flex items-center justify-center cursor-pointer ${
                  isSelected ? 'ring-inset ring-4 ring-cyan-400' : ''
                } ${isCursor ? 'outline-2 outline-dashed outline-amber-400 -outline-offset-2' : ''}`}
              >
                {isLastMove && (
                  <span className="absolute inset-0 bg-amber-300/40 pointer-events-none" />
                )}
                {isCheckSq && (
                  <span className="absolute inset-0 bg-rose-500/60 animate-pulse pointer-events-none" />
                )}

                {/* Coordinates */}
                {cIdx === 0 && (
                  <span
                    className="absolute top-0.5 left-1 text-[9px] font-bold opacity-70 pointer-events-none"
                    style={{ color: isLight ? tPalette.dark : tPalette.light }}
                  >
                    {8 - r}
                  </span>
                )}
                {rIdx === 7 && (
                  <span
                    className="absolute bottom-0.5 right-1 text-[9px] font-bold opacity-70 pointer-events-none"
                    style={{ color: isLight ? tPalette.dark : tPalette.light }}
                  >
                    {FILES[c]}
                  </span>
                )}

                {/* Legal move marker */}
                {legalMatch && !piece && (
                  <span className="w-3.5 h-3.5 rounded-full bg-slate-900/25 pointer-events-none z-10" />
                )}
                {legalMatch && piece && (
                  <span className="absolute inset-1 rounded-full border-4 border-slate-900/35 pointer-events-none z-10" />
                )}

                {/* Vector Piece */}
                {piece && !isDraggingSource && (
                  <div className="w-[86%] h-[86%] relative z-20 pointer-events-none drop-shadow-sm transition-transform">
                    <ChessPieceSvg color={piece.color} type={piece.type} />
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Pawn Promotion Picker */}
        {pendingPromo && (
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] z-30 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3 text-center">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Promote Pawn
              </div>
              <div className="flex items-center gap-2">
                {(['q', 'r', 'b', 'n'] as const).map((promo) => (
                  <button
                    key={promo}
                    type="button"
                    onClick={() =>
                      commitMove({
                        from: pendingPromo.from,
                        to: pendingPromo.to,
                        promotion: promo,
                      })
                    }
                    className="w-14 h-14 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-cyan-500 hover:bg-cyan-500/10 cursor-pointer transition-colors"
                  >
                    <ChessPieceSvg color={state.turn} type={promo} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Game Over Overlay */}
        {isGameOver && (
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] z-30 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-2xl text-center max-w-xs w-full space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-cyan-100 dark:bg-cyan-500/20 flex items-center justify-center">
                <Trophy className="w-6 h-6 text-cyan-500" />
              </div>
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {flaggedWinner
                  ? `${flaggedWinner === 'w' ? whiteName : blackName} Wins on Time!`
                  : state.status === 'checkmate'
                    ? `Checkmate! ${state.winner === 'w' ? whiteName : blackName} Wins`
                    : state.status === 'stalemate'
                      ? 'Draw — Stalemate'
                      : 'Draw Game'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {state.history.length} plies played.
              </p>
              <button
                type="button"
                onClick={() => handleRestart()}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 text-white text-sm font-bold cursor-pointer hover:opacity-95"
              >
                Play Again
              </button>
            </div>
          </div>
        )}
      </div>

      {renderPlayerBar(bottomColor)}

      {/* Floating dragged piece */}
      {dragState && state.board[dragState.from.r][dragState.from.c] && (
        <div
          className="fixed pointer-events-none z-50 w-14 h-14 -translate-x-1/2 -translate-y-1/2 drop-shadow-xl"
          style={{ left: dragState.x, top: dragState.y }}
        >
          <ChessPieceSvg
            color={state.board[dragState.from.r][dragState.from.c]!.color}
            type={state.board[dragState.from.r][dragState.from.c]!.type}
          />
        </div>
      )}
    </div>
  );
};
