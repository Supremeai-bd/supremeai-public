import type { AiDifficulty } from '../types';

export type LudoColor = 'red' | 'green' | 'yellow' | 'blue';

export interface LudoCoord {
  row: number;
  col: number;
}

export interface LudoToken {
  id: number; // 0..3
  color: LudoColor;
  /** -1 = yard, 0..50 = outer track steps from own start, 51..55 = home stretch, 56 = finished home */
  step: number;
}

export interface LudoPlayerState {
  seat: number;
  color: LudoColor;
  name: string;
  team: number;
  isBot: boolean;
  tokens: LudoToken[];
  finishedRank: number | null; // 1..4
}

export interface LudoMoveLogEntry {
  id: number;
  color: LudoColor;
  playerName: string;
  text: string;
}

export interface LudoState {
  players: LudoPlayerState[];
  activeIndex: number; // index into players[]
  phase: 'roll' | 'move' | 'finished';
  dice: number | null;
  consecutiveSixes: number;
  selectableTokenIds: number[];
  winnerColors: LudoColor[];
  winningTeam: number | null;
  teamMode: boolean;
  tripleSixForfeit: boolean;
  turnNumber: number;
  lastEvent: {
    kind: 'roll' | 'move' | 'capture' | 'home' | 'bonus' | 'skip' | 'forfeit' | 'win';
    color: LudoColor;
    text: string;
  } | null;
  log: LudoMoveLogEntry[];
  nextLogId: number;
}

export const LUDO_COLORS_ORDER: LudoColor[] = ['red', 'green', 'yellow', 'blue'];

export const LUDO_COLOR_PALETTE: Record<
  LudoColor,
  { main: string; light: string; dark: string; ring: string; label: string }
> = {
  red: { main: '#e11d48', light: '#ffe4e6', dark: '#9f1239', ring: '#fb7185', label: 'Red' },
  green: { main: '#16a34a', light: '#dcfce7', dark: '#166534', ring: '#4ade80', label: 'Green' },
  yellow: { main: '#eab308', light: '#fef9c3', dark: '#a16207', ring: '#facc15', label: 'Yellow' },
  blue: { main: '#2563eb', light: '#dbeafe', dark: '#1e40af', ring: '#60a5fa', label: 'Blue' },
};

/** 52 outer track coordinates in clockwise order starting at Red's entry (6, 1). */
export const LUDO_MAIN_TRACK: LudoCoord[] = [
  // 0..4 (Red arm -> center)
  { row: 6, col: 1 },
  { row: 6, col: 2 },
  { row: 6, col: 3 },
  { row: 6, col: 4 },
  { row: 6, col: 5 },
  // 5..10 (up left side of Green arm)
  { row: 5, col: 6 },
  { row: 4, col: 6 },
  { row: 3, col: 6 },
  { row: 2, col: 6 },
  { row: 1, col: 6 },
  { row: 0, col: 6 },
  // 11..12 (top edge)
  { row: 0, col: 7 },
  { row: 0, col: 8 },
  // 13..17 (Green start down)
  { row: 1, col: 8 },
  { row: 2, col: 8 },
  { row: 3, col: 8 },
  { row: 4, col: 8 },
  { row: 5, col: 8 },
  // 18..23 (right along top of Yellow arm)
  { row: 6, col: 9 },
  { row: 6, col: 10 },
  { row: 6, col: 11 },
  { row: 6, col: 12 },
  { row: 6, col: 13 },
  { row: 6, col: 14 },
  // 24..25 (right edge)
  { row: 7, col: 14 },
  { row: 8, col: 14 },
  // 26..30 (Yellow start left)
  { row: 8, col: 13 },
  { row: 8, col: 12 },
  { row: 8, col: 11 },
  { row: 8, col: 10 },
  { row: 8, col: 9 },
  // 31..36 (down right side of Blue arm)
  { row: 9, col: 8 },
  { row: 10, col: 8 },
  { row: 11, col: 8 },
  { row: 12, col: 8 },
  { row: 13, col: 8 },
  { row: 14, col: 8 },
  // 37..38 (bottom edge)
  { row: 14, col: 7 },
  { row: 14, col: 6 },
  // 39..43 (Blue start up)
  { row: 13, col: 6 },
  { row: 12, col: 6 },
  { row: 11, col: 6 },
  { row: 10, col: 6 },
  { row: 9, col: 6 },
  // 44..49 (left along bottom of Red arm)
  { row: 8, col: 5 },
  { row: 8, col: 4 },
  { row: 8, col: 3 },
  { row: 8, col: 2 },
  { row: 8, col: 1 },
  { row: 8, col: 0 },
  // 50..51 (left edge)
  { row: 7, col: 0 },
  { row: 6, col: 0 },
];

export const LUDO_START_INDEX: Record<LudoColor, number> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

export const LUDO_SAFE_INDICES = new Set<number>([0, 8, 13, 21, 26, 34, 39, 47]);
export const LUDO_STAR_INDICES = new Set<number>([8, 21, 34, 47]);

export const LUDO_HOME_STRETCH: Record<LudoColor, LudoCoord[]> = {
  red: [
    { row: 7, col: 1 },
    { row: 7, col: 2 },
    { row: 7, col: 3 },
    { row: 7, col: 4 },
    { row: 7, col: 5 },
  ],
  green: [
    { row: 1, col: 7 },
    { row: 2, col: 7 },
    { row: 3, col: 7 },
    { row: 4, col: 7 },
    { row: 5, col: 7 },
  ],
  yellow: [
    { row: 7, col: 13 },
    { row: 7, col: 12 },
    { row: 7, col: 11 },
    { row: 7, col: 10 },
    { row: 7, col: 9 },
  ],
  blue: [
    { row: 13, col: 7 },
    { row: 12, col: 7 },
    { row: 11, col: 7 },
    { row: 10, col: 7 },
    { row: 9, col: 7 },
  ],
};

export const LUDO_YARD_COORDS: Record<LudoColor, LudoCoord[]> = {
  red: [
    { row: 1.7, col: 1.7 },
    { row: 1.7, col: 3.3 },
    { row: 3.3, col: 1.7 },
    { row: 3.3, col: 3.3 },
  ],
  green: [
    { row: 1.7, col: 10.7 },
    { row: 1.7, col: 12.3 },
    { row: 3.3, col: 10.7 },
    { row: 3.3, col: 12.3 },
  ],
  yellow: [
    { row: 10.7, col: 10.7 },
    { row: 10.7, col: 12.3 },
    { row: 12.3, col: 10.7 },
    { row: 12.3, col: 12.3 },
  ],
  blue: [
    { row: 10.7, col: 1.7 },
    { row: 10.7, col: 3.3 },
    { row: 12.3, col: 1.7 },
    { row: 12.3, col: 3.3 },
  ],
};

export const LUDO_HOME_CENTER_OFFSET: Record<LudoColor, LudoCoord> = {
  red: { row: 7, col: 6.3 },
  green: { row: 6.3, col: 7 },
  yellow: { row: 7, col: 7.7 },
  blue: { row: 7.7, col: 7 },
};

export const HOME_STEP = 56;
export const MAIN_TRACK_MAX_STEP = 50; // 0..50 = 51 squares before home stretch

export function getGlobalTrackIndex(color: LudoColor, step: number): number | null {
  if (step < 0 || step > MAIN_TRACK_MAX_STEP) return null;
  return (LUDO_START_INDEX[color] + step) % 52;
}

export function getTokenCoord(token: LudoToken): LudoCoord {
  if (token.step === -1) {
    return LUDO_YARD_COORDS[token.color][token.id];
  }
  if (token.step === HOME_STEP) {
    const base = LUDO_HOME_CENTER_OFFSET[token.color];
    const jitter = [
      { r: -0.18, c: -0.18 },
      { r: -0.18, c: 0.18 },
      { r: 0.18, c: -0.18 },
      { r: 0.18, c: 0.18 },
    ][token.id];
    return { row: base.row + jitter.r, col: base.col + jitter.c };
  }
  if (token.step > MAIN_TRACK_MAX_STEP) {
    const stretchIdx = token.step - (MAIN_TRACK_MAX_STEP + 1);
    return LUDO_HOME_STRETCH[token.color][Math.min(4, Math.max(0, stretchIdx))];
  }
  const idx = getGlobalTrackIndex(token.color, token.step)!;
  return LUDO_MAIN_TRACK[idx];
}

export function rollLudoDie(rng?: () => number): number {
  if (rng) {
    return Math.min(6, Math.max(1, Math.floor(rng() * 6) + 1));
  }
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return (buf[0] % 6) + 1;
  }
  return Math.floor(Math.random() * 6) + 1;
}

export function createInitialLudoState(opts: {
  playerConfigs?: Array<{ name: string; isBot: boolean; team?: number; seat?: number }>;
  playerCount?: 2 | 4;
  teamMode?: boolean;
  tripleSixForfeit?: boolean;
}): LudoState {
  const teamMode = Boolean(opts.teamMode);
  const count = teamMode ? 4 : (opts.playerCount ?? (opts.playerConfigs?.length === 2 ? 2 : 4));
  const colors: LudoColor[] = count === 2 ? ['red', 'yellow'] : ['red', 'green', 'yellow', 'blue'];

  const players: LudoPlayerState[] = colors.map((color, idx) => {
    const cfg = opts.playerConfigs?.[idx];
    const team = cfg?.team ?? (teamMode ? idx % 2 : idx);
    return {
      seat: cfg?.seat ?? idx,
      color,
      name: cfg?.name || (idx === 0 ? 'You' : `${LUDO_COLOR_PALETTE[color].label} Bot`),
      team,
      isBot: cfg?.isBot ?? idx !== 0,
      finishedRank: null,
      tokens: [0, 1, 2, 3].map((id) => ({ id, color, step: -1 })),
    };
  });

  return {
    players,
    activeIndex: 0,
    phase: 'roll',
    dice: null,
    consecutiveSixes: 0,
    selectableTokenIds: [],
    winnerColors: [],
    winningTeam: null,
    teamMode,
    tripleSixForfeit: opts.tripleSixForfeit ?? true,
    turnNumber: 1,
    lastEvent: null,
    log: [
      {
        id: 1,
        color: players[0].color,
        playerName: players[0].name,
        text: teamMode
          ? '2v2 Team match started! Red+Yellow vs Green+Blue.'
          : 'Match started! Roll a 6 to launch a token.',
      },
    ],
    nextLogId: 2,
  };
}

function appendLog(
  state: LudoState,
  color: LudoColor,
  playerName: string,
  text: string
): LudoState {
  const entry: LudoMoveLogEntry = { id: state.nextLogId, color, playerName, text };
  return {
    ...state,
    nextLogId: state.nextLogId + 1,
    log: [entry, ...state.log].slice(0, 30),
  };
}

export function getLegalTokenIds(player: LudoPlayerState, dice: number): number[] {
  return player.tokens
    .filter((token) => {
      if (token.step === HOME_STEP) return false;
      if (token.step === -1) return dice === 6;
      return token.step + dice <= HOME_STEP;
    })
    .map((t) => t.id);
}

/**
 * বাংলা মন্তব্য: obvious move — legal token একটাই, বা সব legal token একই
 * step-এ stacked (যেকোনোটা নিলেও একই ফল)। থাকলে পছন্দের কিছু নেই: UI/screen
 * নিজে থেকে সেই token move করে দেয়, tap/Enter-এর অপেক্ষা করে না।
 */
export function getObviousTokenId(state: LudoState): number | null {
  if (state.phase !== 'move') return null;
  const ids = state.selectableTokenIds;
  if (ids.length === 0) return null;
  const player = state.players[state.activeIndex];
  if (!player) return null;
  const steps = new Set(ids.map((id) => player.tokens.find((t) => t.id === id)?.step));
  return steps.size === 1 ? ids[0] : null;
}

function hasPlayerFinished(player: LudoPlayerState): boolean {
  return player.tokens.every((t) => t.step === HOME_STEP);
}

function advanceTurn(state: LudoState): LudoState {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const candidateIdx = (state.activeIndex + i) % n;
    if (state.players[candidateIdx].finishedRank === null) {
      return {
        ...state,
        activeIndex: candidateIdx,
        phase: 'roll',
        dice: null,
        consecutiveSixes: 0,
        selectableTokenIds: [],
        turnNumber: state.turnNumber + 1,
      };
    }
  }
  return {
    ...state,
    phase: 'finished',
    selectableTokenIds: [],
  };
}

export function applyLudoRoll(state: LudoState, value: number): LudoState {
  if (state.phase !== 'roll') return state;
  const dice = Math.min(6, Math.max(1, Math.floor(value)));
  const active = state.players[state.activeIndex];
  const nextSixes = dice === 6 ? state.consecutiveSixes + 1 : 0;

  if (state.tripleSixForfeit && nextSixes >= 3) {
    const withEvent = appendLog(
      {
        ...state,
        dice,
        consecutiveSixes: 0,
        lastEvent: {
          kind: 'forfeit',
          color: active.color,
          text: `${active.name} rolled three 6s — turn forfeited!`,
        },
      },
      active.color,
      active.name,
      'Rolled triple 6 — turn forfeited!'
    );
    return advanceTurn(withEvent);
  }

  const legal = getLegalTokenIds(active, dice);
  if (legal.length === 0) {
    const withLog = appendLog(
      {
        ...state,
        dice,
        consecutiveSixes: nextSixes,
        selectableTokenIds: [],
        lastEvent: {
          kind: 'skip',
          color: active.color,
          text: `${active.name} rolled ${dice} — no legal moves.`,
        },
      },
      active.color,
      active.name,
      `Rolled ${dice} (no moves)`
    );
    if (dice === 6) {
      return {
        ...withLog,
        phase: 'roll',
        lastEvent: {
          kind: 'bonus',
          color: active.color,
          text: `${active.name} rolled 6 — roll again!`,
        },
      };
    }
    return advanceTurn(withLog);
  }

  const rolledState: LudoState = {
    ...state,
    dice,
    consecutiveSixes: nextSixes,
    phase: 'move',
    selectableTokenIds: legal,
    lastEvent: {
      kind: 'roll',
      color: active.color,
      text: `${active.name} rolled ${dice}. Choose a token.`,
    },
  };
  // বাংলা মন্তব্য: একটাই obvious move হলে board নিজে থেকে সেটা নেয় — text-ও তাই বলে।
  if (getObviousTokenId(rolledState) !== null) {
    return {
      ...rolledState,
      lastEvent: {
        kind: 'roll',
        color: active.color,
        text: `${active.name} rolled ${dice}. Auto-moving…`,
      },
    };
  }
  return rolledState;
}

export function applyLudoMove(state: LudoState, tokenId: number): LudoState {
  if (state.phase !== 'move' || state.dice === null) return state;
  if (!state.selectableTokenIds.includes(tokenId)) return state;

  const dice = state.dice;
  const players = state.players.map((p) => ({
    ...p,
    tokens: p.tokens.map((t) => ({ ...t })),
  }));
  const active = players[state.activeIndex];
  const token = active.tokens.find((t) => t.id === tokenId);
  if (!token) return state;

  const prevStep = token.step;
  const nextStep = prevStep === -1 ? 0 : prevStep + dice;
  token.step = nextStep;

  let captured = false;
  const reachedHome = nextStep === HOME_STEP;
  let eventText =
    prevStep === -1
      ? `${active.name} deployed token #${tokenId + 1}!`
      : reachedHome
        ? `${active.name} brought token #${tokenId + 1} HOME!`
        : `${active.name} moved token #${tokenId + 1} by ${dice}.`;

  // Check capture on main track (not safe zones, not teammates!)
  const destGlobal = getGlobalTrackIndex(active.color, nextStep);
  if (destGlobal !== null && !LUDO_SAFE_INDICES.has(destGlobal)) {
    for (const other of players) {
      if (other.color === active.color) continue;
      if (state.teamMode && other.team === active.team) continue;
      // Count enemy tokens sitting on destGlobal (2+ same-color on same square forms a safe blockade)
      const enemiesOnSquare = other.tokens.filter(
        (ot) => getGlobalTrackIndex(ot.color, ot.step) === destGlobal
      );
      if (enemiesOnSquare.length === 1) {
        enemiesOnSquare[0].step = -1;
        captured = true;
        eventText = `${active.name} captured ${other.name}'s token! Bonus roll!`;
      }
    }
  }

  const nextWinnerColors = [...state.winnerColors];
  const winningTeam = state.winningTeam;
  let playerJustFinished = false;

  if (hasPlayerFinished(active) && active.finishedRank === null) {
    active.finishedRank = nextWinnerColors.length + 1;
    nextWinnerColors.push(active.color);
    playerJustFinished = true;
  }

  let nextState: LudoState = {
    ...state,
    players,
    winnerColors: nextWinnerColors,
    winningTeam,
    selectableTokenIds: [],
    lastEvent: {
      kind: captured ? 'capture' : reachedHome ? 'home' : 'move',
      color: active.color,
      text: eventText,
    },
  };

  nextState = appendLog(
    nextState,
    active.color,
    active.name,
    captured
      ? `Rolled ${dice} — captured opponent!`
      : reachedHome
        ? `Rolled ${dice} — token HOME!`
        : prevStep === -1
          ? 'Rolled 6 — entered board'
          : `Rolled ${dice} — moved token #${tokenId + 1}`
  );

  // Check end conditions
  if (state.teamMode) {
    const teamFinished = players
      .filter((p) => p.team === active.team)
      .every((p) => p.finishedRank !== null);
    if (teamFinished) {
      return {
        ...nextState,
        phase: 'finished',
        winningTeam: active.team,
        lastEvent: {
          kind: 'win',
          color: active.color,
          text: `Team ${active.team === 0 ? 'A (Red & Yellow)' : 'B (Green & Blue)'} wins!`,
        },
      };
    }
  } else {
    if (playerJustFinished && nextWinnerColors.length === 1) {
      return {
        ...nextState,
        phase: 'finished',
        winningTeam: active.team,
        lastEvent: {
          kind: 'win',
          color: active.color,
          text: `${active.name} wins the match!`,
        },
      };
    }
  }

  const getsBonusTurn = !playerJustFinished && (dice === 6 || captured || reachedHome);
  if (getsBonusTurn) {
    return {
      ...nextState,
      phase: 'roll',
      dice: null,
      lastEvent: {
        kind: captured ? 'capture' : reachedHome ? 'home' : 'bonus',
        color: active.color,
        text: `${eventText} Roll again!`,
      },
    };
  }

  return advanceTurn(nextState);
}

/**
 * Evaluate how threatened a token is on a given global track index.
 * Returns number of enemy tokens within 1..6 steps behind it.
 */
function dangerAtGlobal(state: LudoState, mover: LudoPlayerState, globalIdx: number): number {
  if (LUDO_SAFE_INDICES.has(globalIdx)) return 0;
  let threats = 0;
  for (const other of state.players) {
    if (other.color === mover.color) continue;
    if (state.teamMode && other.team === mover.team) continue;
    for (const ot of other.tokens) {
      const og = getGlobalTrackIndex(ot.color, ot.step);
      if (og === null) continue;
      const dist = (globalIdx - og + 52) % 52;
      if (dist >= 1 && dist <= 6) threats += 1;
    }
  }
  return threats;
}

export function chooseLudoAiMove(state: LudoState, difficulty: AiDifficulty = 'medium'): number {
  const legal = state.selectableTokenIds;
  if (legal.length <= 1) return legal[0] ?? 0;
  if (difficulty === 'easy' && Math.random() < 0.45) {
    return legal[Math.floor(Math.random() * legal.length)];
  }
  const active = state.players[state.activeIndex];
  const dice = state.dice ?? 1;

  let bestId = legal[0];
  let bestScore = -Infinity;

  for (const id of legal) {
    const token = active.tokens.find((t) => t.id === id)!;
    const prevStep = token.step;
    const nextStep = prevStep === -1 ? 0 : prevStep + dice;
    let score = 0;

    if (nextStep === HOME_STEP) score += 120;
    else if (nextStep > MAIN_TRACK_MAX_STEP) score += 45 + (nextStep - MAIN_TRACK_MAX_STEP) * 6;
    if (prevStep === -1) score += 62;

    const prevGlobal = getGlobalTrackIndex(active.color, prevStep);
    const nextGlobal = getGlobalTrackIndex(active.color, nextStep);

    if (nextGlobal !== null) {
      if (LUDO_SAFE_INDICES.has(nextGlobal)) score += 28;
      // Check if captures an opponent
      for (const other of state.players) {
        if (other.color === active.color) continue;
        if (state.teamMode && other.team === active.team) continue;
        const enemies = other.tokens.filter(
          (ot) => getGlobalTrackIndex(ot.color, ot.step) === nextGlobal
        );
        if (enemies.length === 1) {
          score += 95 + enemies[0].step * 0.8;
        }
      }
      if (difficulty !== 'easy') {
        const riskBefore = prevGlobal !== null ? dangerAtGlobal(state, active, prevGlobal) : 0;
        const riskAfter = dangerAtGlobal(state, active, nextGlobal);
        score += (riskBefore - riskAfter) * 20;
      }
      // Bonus for forming a protective blockade with own token
      const matesHere = active.tokens.filter(
        (t) => t.id !== id && getGlobalTrackIndex(t.color, t.step) === nextGlobal
      ).length;
      if (matesHere >= 1) score += 14;
    }

    // Prefer advancing furthest non-finished token when safe
    score += Math.max(0, prevStep) * 0.7;

    if (difficulty === 'medium') score += Math.random() * 8;
    if (difficulty === 'hard') score += Math.random() * 1.5;

    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  return bestId;
}
