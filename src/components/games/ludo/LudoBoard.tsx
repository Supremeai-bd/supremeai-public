import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dices, RotateCcw, Shield, Trophy, Users } from 'lucide-react';
import { gameAudio } from '../gameAudio';
import type { AiDifficulty, GameActionEnvelope, PlayMode, RoomSnapshot } from '../types';
import {
  HOME_STEP,
  LUDO_COLOR_PALETTE,
  LUDO_HOME_STRETCH,
  LUDO_MAIN_TRACK,
  LUDO_STAR_INDICES,
  LUDO_START_INDEX,
  applyLudoMove,
  applyLudoRoll,
  chooseLudoAiMove,
  createInitialLudoState,
  getTokenCoord,
  rollLudoDie,
  type LudoColor,
  type LudoState,
  type LudoToken,
} from './ludoEngine';

export interface LudoBoardProps {
  mode: PlayMode;
  difficulty: AiDifficulty;
  playerNames: string[];
  playerCount?: 2 | 4;
  teamMode?: boolean;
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

const CELL = 40;
const BOARD_SIZE = CELL * 15; // 600

const DIE_PIPS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

function StarIconSvg({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const rad = (Math.PI / 5) * i - Math.PI / 2;
    const dist = i % 2 === 0 ? r : r * 0.44;
    pts.push(`${cx + Math.cos(rad) * dist},${cy + Math.sin(rad) * dist}`);
  }
  return <polygon points={pts.join(' ')} fill="currentColor" />;
}

export const LudoBoard: React.FC<LudoBoardProps> = ({
  mode,
  difficulty,
  playerNames,
  playerCount = 4,
  teamMode = false,
  room,
  selfSeat = 0,
  incomingAction,
  onSendAction,
  onGameEnd,
  onStateSummary,
}) => {
  const buildState = useCallback((): LudoState => {
    if (room && room.players.length >= 2) {
      const count: 2 | 4 = room.maxPlayers === 2 ? 2 : 4;
      const configs = Array.from({ length: count }, (_, idx) => {
        const p = room.players.find((pl) => pl.seat === idx);
        return {
          name: p ? p.name : `Bot ${idx + 1}`,
          isBot: p ? p.isBot : true,
          team: p?.team ?? (room.mode === 'team' ? idx % 2 : idx),
          seat: idx,
        };
      });
      return createInitialLudoState({
        playerConfigs: configs,
        playerCount: count,
        teamMode: room.mode === 'team' && count === 4,
      });
    }

    const effectiveCount: 2 | 4 = teamMode ? 4 : mode === 'solo' ? playerCount : playerCount;
    const configs = Array.from({ length: effectiveCount }, (_, idx) => ({
      name:
        playerNames[idx] ||
        (idx === 0
          ? 'You'
          : mode === 'solo'
            ? `${['Astra', 'Nova', 'Atlas', 'Vega'][idx]} AI`
            : `Player ${idx + 1}`),
      isBot: mode === 'solo' ? idx !== 0 : false,
      team: teamMode ? idx % 2 : idx,
      seat: idx,
    }));

    return createInitialLudoState({
      playerConfigs: configs,
      playerCount: effectiveCount,
      teamMode,
    });
  }, [mode, playerCount, playerNames, room, teamMode]);

  const [state, setState] = useState<LudoState>(() => buildState());
  const [rollingFace, setRollingFace] = useState<number | null>(null);
  const [focusedTokenIdx, setFocusedTokenIdx] = useState(0);
  const recordedWinRef = useRef(false);
  const lastSeqRef = useRef(-1);
  const stateRef = useRef(state);
  stateRef.current = state;

  const isOnline = Boolean(room && (mode === 'universal' || mode === 'team') && onSendAction);
  const activePlayer = state.players[state.activeIndex];
  const isMyTurn = useMemo(() => {
    if (state.phase === 'finished') return false;
    if (activePlayer.isBot) return false;
    if (isOnline && room) {
      return activePlayer.seat === selfSeat;
    }
    return true;
  }, [activePlayer, isOnline, room, selfSeat, state.phase]);

  const playTransitionAudio = useCallback((next: LudoState) => {
    const kind = next.lastEvent?.kind;
    if (kind === 'capture') gameAudio.capture();
    else if (kind === 'home') gameAudio.homeReach();
    else if (kind === 'win') gameAudio.victory();
    else if (kind === 'forfeit' || kind === 'skip') gameAudio.foul();
    else if (kind === 'move') gameAudio.tokenStep();
    else if (kind === 'bonus') gameAudio.turnAlert();
  }, []);

  const executeRoll = useCallback(
    (forcedVal?: number, fromRemote = false) => {
      const cur = stateRef.current;
      if (cur.phase !== 'roll') return;
      const value = forcedVal ?? rollLudoDie();
      gameAudio.diceRoll();

      if (!fromRemote && isOnline) {
        onSendAction?.('ludo_roll', { value }, cur.players[cur.activeIndex].seat);
      }

      let ticks = 0;
      const anim = window.setInterval(() => {
        ticks += 1;
        setRollingFace(((ticks * 2 + value) % 6) + 1);
        if (ticks >= 6) {
          window.clearInterval(anim);
          setRollingFace(null);
          setState((prev) => {
            if (prev.phase !== 'roll') return prev;
            const next = applyLudoRoll(prev, value);
            if (next.lastEvent?.kind === 'skip' || next.lastEvent?.kind === 'forfeit') {
              playTransitionAudio(next);
            }
            return next;
          });
          setFocusedTokenIdx(0);
        }
      }, 48);
    },
    [isOnline, onSendAction, playTransitionAudio]
  );

  const executeMove = useCallback(
    (tokenId: number, fromRemote = false) => {
      const cur = stateRef.current;
      if (cur.phase !== 'move') return;
      if (!cur.selectableTokenIds.includes(tokenId)) return;
      if (!fromRemote && isOnline) {
        onSendAction?.('ludo_move', { tokenId }, cur.players[cur.activeIndex].seat);
      }
      setState((prev) => {
        const next = applyLudoMove(prev, tokenId);
        playTransitionAudio(next);
        return next;
      });
    },
    [isOnline, onSendAction, playTransitionAudio]
  );

  const handleRestart = useCallback(
    (fromRemote = false) => {
      recordedWinRef.current = false;
      setRollingFace(null);
      setFocusedTokenIdx(0);
      setState(buildState());
      if (!fromRemote && isOnline) {
        onSendAction?.('ludo_restart', {});
      }
      gameAudio.click();
    },
    [buildState, isOnline, onSendAction]
  );

  // Sync incoming multiplayer actions
  useEffect(() => {
    if (!incomingAction || incomingAction.seq <= lastSeqRef.current) return;
    lastSeqRef.current = incomingAction.seq;
    const payload = (incomingAction.payload || {}) as Record<string, unknown>;
    if (incomingAction.type === 'ludo_roll' && typeof payload.value === 'number') {
      executeRoll(payload.value, true);
    } else if (incomingAction.type === 'ludo_move' && typeof payload.tokenId === 'number') {
      executeMove(payload.tokenId, true);
    } else if (incomingAction.type === 'ludo_restart') {
      handleRestart(true);
    }
  }, [executeMove, executeRoll, handleRestart, incomingAction]);

  // Reset board if key game config changes
  useEffect(() => {
    recordedWinRef.current = false;
    setState(buildState());
  }, [mode, playerCount, teamMode, room?.code, room?.seed]);

  // Record game result once finished
  useEffect(() => {
    if (state.phase !== 'finished' || recordedWinRef.current) return;
    recordedWinRef.current = true;
    const winnerColor = state.winnerColors[0];
    const myPlayer = isOnline
      ? state.players.find((p) => p.seat === selfSeat)
      : state.players[0];
    if (!myPlayer) return;
    const won = state.teamMode
      ? state.winningTeam === myPlayer.team
      : winnerColor === myPlayer.color;
    onGameEnd?.(won ? 'win' : 'loss');
  }, [isOnline, onGameEnd, selfSeat, state.phase, state.players, state.teamMode, state.winnerColors, state.winningTeam]);

  // Report summary to Hub sidebar
  useEffect(() => {
    onStateSummary?.({
      turnLabel:
        state.phase === 'finished'
          ? state.lastEvent?.text || 'Match Complete'
          : `${activePlayer.name}'s turn (${state.phase === 'roll' ? 'Roll' : 'Move'})`,
      log: state.log.map((l) => ({
        id: l.id,
        label: l.playerName,
        text: l.text,
        color: LUDO_COLOR_PALETTE[l.color].main,
      })),
      players: state.players.map((p, idx) => {
        const homeCount = p.tokens.filter((t) => t.step === HOME_STEP).length;
        return {
          name: p.name,
          color: LUDO_COLOR_PALETTE[p.color].main,
          detail: p.finishedRank ? `Rank #${p.finishedRank}` : `${homeCount}/4 home`,
          active: idx === state.activeIndex && state.phase !== 'finished',
          isBot: p.isBot,
          team: state.teamMode ? p.team : undefined,
        };
      }),
    });
  }, [activePlayer.name, onStateSummary, state]);

  // Smart AI automation (only host runs bot turns in online rooms)
  useEffect(() => {
    if (state.phase === 'finished') return;
    if (!activePlayer.isBot) return;
    if (isOnline && room && room.hostId && selfSeat !== 0) return;

    if (rollingFace !== null) return;

    if (state.phase === 'roll') {
      const t = window.setTimeout(() => {
        executeRoll();
      }, 650);
      return () => window.clearTimeout(t);
    }
    if (state.phase === 'move') {
      const t = window.setTimeout(() => {
        const pick = chooseLudoAiMove(state, difficulty);
        executeMove(pick);
      }, 520);
      return () => window.clearTimeout(t);
    }
  }, [activePlayer.isBot, difficulty, executeMove, executeRoll, isOnline, rollingFace, room, selfSeat, state]);

  // Auto-move when only one token is legal for a snappy experience? Keep manual unless user clicks or hits Enter,
  // but ensure focus stays in bounds.
  useEffect(() => {
    if (state.phase === 'move' && focusedTokenIdx >= state.selectableTokenIds.length) {
      setFocusedTokenIdx(0);
    }
  }, [focusedTokenIdx, state.phase, state.selectableTokenIds.length]);

  // Full keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'r') { e.preventDefault(); handleRestart(); return; }
      if (!isMyTurn || rollingFace !== null) return;

      if (state.phase === 'roll' && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        executeRoll();
        return;
      }

      if (state.phase === 'move') {
        if (['1', '2', '3', '4'].includes(e.key)) {
          const wanted = Number(e.key) - 1;
          if (state.selectableTokenIds.includes(wanted)) {
            e.preventDefault();
            executeMove(wanted);
          }
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || key === 'd') {
          e.preventDefault();
          setFocusedTokenIdx((i) => (i + 1) % Math.max(1, state.selectableTokenIds.length));
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || key === 'a') {
          e.preventDefault();
          setFocusedTokenIdx(
            (i) =>
              (i - 1 + Math.max(1, state.selectableTokenIds.length)) %
              Math.max(1, state.selectableTokenIds.length)
          );
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const chosen = state.selectableTokenIds[focusedTokenIdx] ?? state.selectableTokenIds[0];
          if (chosen !== undefined) executeMove(chosen);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [executeMove, executeRoll, focusedTokenIdx, handleRestart, isMyTurn, rollingFace, state.phase, state.selectableTokenIds]);

  // Group tokens occupying nearly identical coords so stacked pieces fan neatly
  const tokenRenderItems = useMemo(() => {
    const all: Array<{ token: LudoToken; x: number; y: number; selectable: boolean; focused: boolean }> = [];
    const groups = new Map<string, LudoToken[]>();
    for (const p of state.players) {
      for (const tok of p.tokens) {
        const coord = getTokenCoord(tok);
        const key = `${coord.row.toFixed(1)}_${coord.col.toFixed(1)}`;
        const arr = groups.get(key) || [];
        arr.push(tok);
        groups.set(key, arr);
      }
    }
    const activeSelectable =
      isMyTurn && state.phase === 'move' ? new Set(state.selectableTokenIds) : new Set<number>();
    const focusedId = state.selectableTokenIds[focusedTokenIdx];

    for (const tokens of groups.values()) {
      const count = tokens.length;
      tokens.forEach((tok, idx) => {
        const c = getTokenCoord(tok);
        let dx = 0;
        let dy = 0;
        if (count > 1) {
          const angle = (Math.PI * 2 * idx) / count - Math.PI / 4;
          const spread = count === 2 ? 7 : 9;
          dx = Math.cos(angle) * spread;
          dy = Math.sin(angle) * spread;
        }
        const selectable =
          tok.color === activePlayer.color && activeSelectable.has(tok.id);
        all.push({
          token: tok,
          x: c.col * CELL + CELL / 2 + dx,
          y: c.row * CELL + CELL / 2 + dy,
          selectable,
          focused: selectable && tok.id === focusedId,
        });
      });
    }
    // Render selectable tokens last (on top)
    all.sort((a, b) => Number(a.selectable) - Number(b.selectable));
    return all;
  }, [activePlayer.color, focusedTokenIdx, isMyTurn, state.phase, state.players, state.selectableTokenIds]);

  const dieDisplay = rollingFace ?? state.dice ?? 6;
  const activePalette = LUDO_COLOR_PALETTE[activePlayer.color];

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[680px] mx-auto select-none">
      {/* Turn status banner */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 backdrop-blur-sm shadow-sm">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-white dark:ring-slate-900 shadow"
            style={{ backgroundColor: activePalette.main }}
          />
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
              {state.phase === 'finished' ? (
                <>
                  <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>{state.lastEvent?.text}</span>
                </>
              ) : (
                <>
                  <span>{activePlayer.name}</span>
                  {state.teamMode && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      <Users className="w-2.5 h-2.5" />T{activePlayer.team + 1}
                    </span>
                  )}
                  <span className="text-slate-400 font-normal">
                    · {state.phase === 'roll' ? 'Roll Dice' : `Move (${state.dice})`}
                  </span>
                </>
              )}
            </div>
            {state.lastEvent && state.phase !== 'finished' && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {state.lastEvent.text}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleRestart()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
          title="Restart match (R)"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">New</span>
        </button>
      </div>

      {/* Responsive SVG Board */}
      <div className="relative w-full aspect-square max-w-[560px] rounded-2xl overflow-hidden shadow-xl border-4 border-amber-900/20 dark:border-slate-700 bg-[#fdfbf7] dark:bg-slate-900 touch-manipulation">
        <svg viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} className="w-full h-full block">
          {/* Outer cream board base */}
          <rect width={BOARD_SIZE} height={BOARD_SIZE} fill="#faf6ee" />

          {/* Four colored yards */}
          {(
            [
              { color: 'red' as LudoColor, x: 0, y: 0 },
              { color: 'green' as LudoColor, x: 9 * CELL, y: 0 },
              { color: 'yellow' as LudoColor, x: 9 * CELL, y: 9 * CELL },
              { color: 'blue' as LudoColor, x: 0, y: 9 * CELL },
            ] as const
          ).map(({ color, x, y }) => {
            const pal = LUDO_COLOR_PALETTE[color];
            const yardActive = activePlayer.color === color && state.phase !== 'finished';
            return (
              <g key={color}>
                <rect x={x} y={y} width={6 * CELL} height={6 * CELL} fill={pal.main} opacity={yardActive ? 1 : 0.9} />
                {yardActive && (
                  <rect
                    x={x + 4}
                    y={y + 4}
                    width={6 * CELL - 8}
                    height={6 * CELL - 8}
                    rx={14}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={3}
                    strokeDasharray="8 6"
                  />
                )}
                <rect
                  x={x + 28}
                  y={y + 28}
                  width={6 * CELL - 56}
                  height={6 * CELL - 56}
                  rx={16}
                  fill="#ffffff"
                  stroke={pal.dark}
                  strokeWidth={2}
                />
                {/* Yard resting pads */}
                {[
                  [1.7, 1.7],
                  [3.3, 1.7],
                  [1.7, 3.3],
                  [3.3, 3.3],
                ].map(([colOff, rowOff], i) => {
                  const baseCol = x === 0 ? 0 : 9;
                  const baseRow = y === 0 ? 0 : 9;
                  return (
                    <circle
                      key={i}
                      cx={(baseCol + colOff) * CELL + CELL / 2}
                      cy={(baseRow + rowOff) * CELL + CELL / 2}
                      r={18}
                      fill={pal.light}
                      stroke={pal.main}
                      strokeWidth={2.5}
                    />
                  );
                })}
              </g>
            );
          })}

          {/* 52 main track squares */}
          {LUDO_MAIN_TRACK.map((c, idx) => {
            let fill = '#ffffff';
            if (idx === LUDO_START_INDEX.red) fill = LUDO_COLOR_PALETTE.red.main;
            else if (idx === LUDO_START_INDEX.green) fill = LUDO_COLOR_PALETTE.green.main;
            else if (idx === LUDO_START_INDEX.yellow) fill = LUDO_COLOR_PALETTE.yellow.main;
            else if (idx === LUDO_START_INDEX.blue) fill = LUDO_COLOR_PALETTE.blue.main;

            const isStar = LUDO_STAR_INDICES.has(idx);
            const isStart = Object.values(LUDO_START_INDEX).includes(idx);

            return (
              <g key={`track-${idx}`}>
                <rect
                  x={c.col * CELL}
                  y={c.row * CELL}
                  width={CELL}
                  height={CELL}
                  fill={fill}
                  stroke="#cbd5e1"
                  strokeWidth={1.2}
                />
                {isStar && (
                  <g className="text-slate-400">
                    <StarIconSvg
                      cx={c.col * CELL + CELL / 2}
                      cy={c.row * CELL + CELL / 2}
                      r={11}
                    />
                  </g>
                )}
                {isStart && (
                  <circle
                    cx={c.col * CELL + CELL / 2}
                    cy={c.row * CELL + CELL / 2}
                    r={6}
                    fill="rgba(255,255,255,0.8)"
                  />
                )}
              </g>
            );
          })}

          {/* Home stretches */}
          {(['red', 'green', 'yellow', 'blue'] as LudoColor[]).map((color) =>
            LUDO_HOME_STRETCH[color].map((c, idx) => (
              <rect
                key={`stretch-${color}-${idx}`}
                x={c.col * CELL}
                y={c.row * CELL}
                width={CELL}
                height={CELL}
                fill={LUDO_COLOR_PALETTE[color].main}
                opacity={0.86}
                stroke="#ffffff"
                strokeWidth={1.4}
              />
            ))
          )}

          {/* Center finish triangles */}
          <g>
            <polygon
              points={`${6 * CELL},${6 * CELL} ${6 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={LUDO_COLOR_PALETTE.red.main}
              stroke="#fff"
              strokeWidth={1.5}
            />
            <polygon
              points={`${6 * CELL},${6 * CELL} ${9 * CELL},${6 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={LUDO_COLOR_PALETTE.green.main}
              stroke="#fff"
              strokeWidth={1.5}
            />
            <polygon
              points={`${9 * CELL},${6 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={LUDO_COLOR_PALETTE.yellow.main}
              stroke="#fff"
              strokeWidth={1.5}
            />
            <polygon
              points={`${6 * CELL},${9 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={LUDO_COLOR_PALETTE.blue.main}
              stroke="#fff"
              strokeWidth={1.5}
            />
            <circle cx={7.5 * CELL} cy={7.5 * CELL} r={14} fill="#ffffff" opacity={0.92} />
            <g className="text-amber-500">
              <StarIconSvg cx={7.5 * CELL} cy={7.5 * CELL} r={9} />
            </g>
          </g>

          {/* Tokens */}
          {tokenRenderItems.map(({ token, x, y, selectable, focused }) => {
            const pal = LUDO_COLOR_PALETTE[token.color];
            return (
              <g
                key={`${token.color}-${token.id}`}
                transform={`translate(${x}, ${y})`}
                onClick={selectable ? () => executeMove(token.id) : undefined}
                style={{ cursor: selectable ? 'pointer' : 'default' }}
                data-testid={`ludo-token-${token.color}-${token.id}`}
                aria-label={`${pal.label} token ${token.id + 1}`}
              >
                {selectable && (
                  <circle
                    r={focused ? 20 : 18}
                    fill="none"
                    stroke={focused ? '#0f172a' : '#ffffff'}
                    strokeWidth={focused ? 3.5 : 2.5}
                    opacity={0.95}
                  >
                    <animate
                      attributeName="r"
                      values="15;21;15"
                      dur="1s"
                      repeatCount="indefinite"
                    />
                  </circle>
                )}
                {/* Ground shadow */}
                <circle cx={0} cy={2.5} r={12.5} fill="rgba(15,23,42,0.28)" />
                {/* Token body */}
                <circle
                  r={12.5}
                  fill={pal.main}
                  stroke="#ffffff"
                  strokeWidth={2.5}
                />
                {/* Glossy inner dome */}
                <circle r={6.5} fill={pal.dark} opacity={0.4} />
                <circle cx={-3} cy={-3.5} r={2.5} fill="#ffffff" opacity={0.6} />
                {/* Numeric keyboard hint badge for selectable tokens */}
                {selectable && (
                  <g transform="translate(9, -10)">
                    <circle r={7.5} fill="#0f172a" stroke="#ffffff" strokeWidth={1.4} />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="9"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      {token.id + 1}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Finished overlay */}
        {state.phase === 'finished' && (
          <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-2xl text-center max-w-xs w-full space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 dark:bg-amber-500/20 flex items-center justify-center">
                <Trophy className="w-6 h-6 text-amber-500" />
              </div>
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {state.lastEvent?.text}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Completed in {state.turnNumber} turns.
              </p>
              <button
                type="button"
                onClick={() => handleRestart()}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 hover:opacity-95 text-white text-sm font-bold cursor-pointer transition-opacity"
              >
                Play Again
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tactile Dice & Token Quick-Select Controls (touch + keyboard friendly!) */}
      <div className="w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!isMyTurn || state.phase !== 'roll' || rollingFace !== null}
            onClick={() => executeRoll()}
            data-testid="ludo-roll-btn"
            className={`relative w-14 h-14 rounded-2xl border-2 flex items-center justify-center transition-all touch-manipulation ${
              isMyTurn && state.phase === 'roll'
                ? 'cursor-pointer shadow-lg hover:scale-105 active:scale-95 bg-white dark:bg-slate-800'
                : 'opacity-65 cursor-not-allowed bg-slate-100 dark:bg-slate-800/50'
            }`}
            style={{
              borderColor: isMyTurn && state.phase === 'roll' ? activePalette.main : '#94a3b8',
            }}
            title="Roll dice (Space / Enter)"
          >
            <svg viewBox="0 0 100 100" className="w-10 h-10">
              {(DIE_PIPS[dieDisplay] || DIE_PIPS[6]).map(([px, py], i) => (
                <circle
                  key={i}
                  cx={px}
                  cy={py}
                  r={10}
                  fill={rollingFace !== null ? '#64748b' : activePalette.main}
                />
              ))}
            </svg>
          </button>

          <div className="space-y-0.5">
            <button
              type="button"
              disabled={!isMyTurn || state.phase !== 'roll' || rollingFace !== null}
              onClick={() => executeRoll()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                isMyTurn && state.phase === 'roll'
                  ? 'text-white shadow-md hover:opacity-95'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
              }`}
              style={
                isMyTurn && state.phase === 'roll'
                  ? { backgroundColor: activePalette.main }
                  : undefined
              }
            >
              <Dices className="w-3.5 h-3.5" />
              <span>
                {rollingFace !== null
                  ? 'Rolling...'
                  : state.phase === 'roll'
                    ? isMyTurn
                      ? 'Roll Dice'
                      : activePlayer.isBot
                        ? 'AI Rolling...'
                        : 'Waiting...'
                    : `Rolled ${state.dice}`}
              </span>
            </button>
            <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
              <Shield className="w-3 h-3" />
              <span>Stars & starts are safe zones</span>
            </div>
          </div>
        </div>

        {/* Quick token buttons for mobile & keyboard clarity */}
        {isMyTurn && state.phase === 'move' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
              Move:
            </span>
            {state.selectableTokenIds.map((tokId, idx) => (
              <button
                key={tokId}
                type="button"
                onClick={() => executeMove(tokId)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border-2 transition-all cursor-pointer ${
                  idx === focusedTokenIdx
                    ? 'scale-105 text-white shadow'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
                style={{
                  borderColor: activePalette.main,
                  backgroundColor: idx === focusedTokenIdx ? activePalette.main : undefined,
                }}
              >
                #{tokId + 1}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
