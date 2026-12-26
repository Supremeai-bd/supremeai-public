// Shared board primitives for carrom/ludo/chess — single implementation of
// logic the three boards previously kept byte-identical (duplicate-regression
// gate: detect_new_duplicates.py --max-new 0).

import { useCallback, useEffect, useRef } from 'react';

import { gameAudio } from './gameAudio';
import type { AiDifficulty, GameActionEnvelope, PlayMode, RoomSnapshot } from './types';

/** Payload of the boards' identical `onStateSummary` callback prop. */
export interface GameStateSummary {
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
}

/** Prop fields every board interface kept byte-identical. */
export interface BoardBaseProps {
  mode: PlayMode;
  difficulty: AiDifficulty;
  playerNames: string[];
  room?: RoomSnapshot | null;
  selfSeat?: number;
  incomingAction?: GameActionEnvelope | null;
  onSendAction?: (actionType: string, payload: unknown, seatOverride?: number) => void;
  onGameEnd?: (outcome: 'win' | 'loss' | 'draw') => void;
  onStateSummary?: (summary: GameStateSummary) => void;
}

export interface BoardPlayerConfig {
  name: string;
  isBot: boolean;
  team: number;
  seat: number;
}

const BOT_NAMES = ['Astra', 'Nova', 'Atlas', 'Vega'];

/**
 * Local (no-room) start configs shared by the boards: seat 0 is the human,
 * solo mode fills the rest with named bots, `teamOf` maps seat → team.
 */
export function buildLocalPlayerConfigs(opts: {
  count: number;
  playerNames: string[];
  mode: PlayMode;
  teamOf: (idx: number) => number;
}): BoardPlayerConfig[] {
  return Array.from({ length: opts.count }, (_, idx) => ({
    name:
      opts.playerNames[idx] ||
      (idx === 0 ? 'You' : opts.mode === 'solo' ? `${BOT_NAMES[idx]} AI` : `Player ${idx + 1}`),
    isBot: opts.mode === 'solo' ? idx !== 0 : false,
    team: opts.teamOf(idx),
    seat: idx,
  }));
}

/**
 * Shared restart body: optional bookkeeping (`before`) → rebuild state →
 * broadcast `<actionType>` when online → click sound. Options ride a ref so
 * the returned callback keeps a stable identity across renders.
 */
export function useGameRestart<S>(opts: {
  actionType: string;
  isOnline: boolean;
  onSendAction?: (actionType: string, payload: unknown) => void;
  buildState: () => S;
  setState: (state: S) => void;
  before?: () => void;
}): (fromRemote?: boolean) => void {
  const ref = useRef(opts);
  ref.current = opts;
  return useCallback((fromRemote = false) => {
    const cur = ref.current;
    cur.before?.();
    cur.setState(cur.buildState());
    if (!fromRemote && cur.isOnline) {
      cur.onSendAction?.(cur.actionType, {});
    }
    gameAudio.click();
  }, []);
}

/**
 * Guarded read of the next remote action payload: null when absent or stale,
 * otherwise advances the seq cursor and returns the payload.
 */
export function consumeIncomingAction<P = Record<string, unknown>>(
  incoming: { seq: number; payload: unknown } | null | undefined,
  lastSeqRef: { current: number }
): P | null {
  if (!incoming || incoming.seq <= lastSeqRef.current) return null;
  lastSeqRef.current = incoming.seq;
  return (incoming.payload || {}) as P;
}

/**
 * Window-level keydown listener with the shared preamble every board kept
 * byte-identical: text-input guard, lowercase key, `r` restart, then the
 * `isMyTurn` gate (skip with `requireTurn: false`) before game-specific keys.
 * Handlers ride a ref so the listener binds once.
 */
export function useBoardKeyboard(opts: {
  isMyTurn: boolean;
  onRestart: () => void;
  /** When false the shared isMyTurn gate is skipped (chess navigates off-turn). */
  requireTurn?: boolean;
  onKey: (e: KeyboardEvent, key: string) => void;
}): void {
  const ref = useRef(opts);
  ref.current = opts;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const cur = ref.current;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        cur.onRestart();
        return;
      }
      if ((cur.requireTurn ?? true) && !cur.isMyTurn) return;
      cur.onKey(e, key);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * বাংলা মন্তব্য: bot turn timer — turnKey বদলালেই (পরের player/action) নতুন
 * timeout; enabled না হলে কিছুই না। Card boards (Teen Patti/Poker) shared।
 */
export function useBotTurnTimer(opts: {
  turnKey: string;
  enabled: boolean;
  delayMs: number;
  run: () => void;
}): void {
  const runRef = useRef(opts.run);
  runRef.current = opts.run;
  const { turnKey, enabled, delayMs } = opts;
  useEffect(() => {
    if (!enabled) return;
    const t = window.setTimeout(() => runRef.current(), delayMs);
    return () => window.clearTimeout(t);
  }, [turnKey, enabled, delayMs]);
}

/** বাংলা মন্তব্য: solo-vs-bots boards-এর shared 4-seat config (seat 0 = human)। */
export function buildSoloConfigs(playerNames: string[]): Array<{ name: string; isBot: boolean }> {
  return [0, 1, 2, 3].map((idx) => ({
    name: playerNames[idx] || (idx === 0 ? 'You' : `Bot ${idx}`),
    isBot: idx !== 0,
  }));
}

/**
 * বাংলা মন্তব্য: card hand শেষ হলে hub stats-এ একবারই win/loss/draw রেকর্ড করে
 * (fold = draw) — Teen Patti/Poker shared।
 */
export function useCardHandResult(opts: {
  done: boolean;
  handNumber: number;
  won: boolean;
  folded: boolean;
  onGameEnd?: (outcome: 'win' | 'loss' | 'draw') => void;
}): void {
  const recordedRef = useRef(0);
  const { done, handNumber, won, folded, onGameEnd } = opts;
  useEffect(() => {
    if (!done || recordedRef.current === handNumber) return;
    recordedRef.current = handNumber;
    if (won) {
      onGameEnd?.('win');
      gameAudio.victory();
    } else if (folded) {
      onGameEnd?.('draw');
    } else {
      onGameEnd?.('loss');
      gameAudio.foul();
    }
  }, [done, folded, handNumber, onGameEnd, won]);
}
