import type { AiDifficulty } from '../types';

export type CarromCoinKind = 'white' | 'black' | 'queen' | 'striker';

export interface CarromCoin {
  id: string;
  kind: CarromCoinKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  mass: number;
  pocketed: boolean;
}

export interface CarromPocket {
  x: number;
  y: number;
  r: number;
}

export interface CarromSeatConfig {
  seat: number;
  name: string;
  color: 'white' | 'black';
  team: number;
  isBot: boolean;
  /** Baseline endpoints and inward normal angle in radians */
  side: 'bottom' | 'top' | 'right' | 'left';
  baseStart: { x: number; y: number };
  baseEnd: { x: number; y: number };
  defaultAimAngle: number;
}

export interface CarromEvent {
  kind: 'strike' | 'collision' | 'wall' | 'pocket' | 'foul' | 'queen' | 'turn' | 'win';
  text?: string;
  intensity?: number;
}

export interface CarromTurnSummary {
  pocketedKinds: CarromCoinKind[];
  strikerPocketed: boolean;
  events: CarromEvent[];
}

export interface CarromState {
  coins: CarromCoin[];
  seats: CarromSeatConfig[];
  activeSeatIdx: number;
  phase: 'aim' | 'moving' | 'finished';
  strikerPosT: number; // 0..1 along baseline
  aimAngle: number; // radians
  power: number; // 0..1
  scores: [number, number]; // Team 0 (White), Team 1 (Black)
  pocketedWhite: number;
  pocketedBlack: number;
  queenState: 'board' | 'pending' | 'covered';
  queenPendingTeam: number | null;
  queenCoveredByTeam: number | null;
  winnerTeam: number | null;
  turnCount: number;
  shotPocketed: CarromCoinKind[];
  shotHadFoul: boolean;
  statusText: string;
  log: Array<{ id: number; label: string; text: string; color: string }>;
  nextLogId: number;
  fourPlayer: boolean;
}

export const BOARD_SIZE = 600;
export const FRAME_WIDTH = 38;
export const PLAY_MIN = FRAME_WIDTH;
export const PLAY_MAX = BOARD_SIZE - FRAME_WIDTH;
export const CENTER = BOARD_SIZE / 2;
export const COIN_RADIUS = 13.5;
export const STRIKER_RADIUS = 18.5;
export const POCKET_RADIUS = 24;
export const MAX_SHOT_SPEED = 1180; // px / s
export const MIN_SHOT_SPEED = 240;

const FRICTION_PER_SEC = 0.24; // smooth powdered wood decay
const STOP_SPEED = 10;
const RESTITUTION_COIN = 0.91;
const RESTITUTION_WALL = 0.82;

export const CARROM_POCKETS: CarromPocket[] = [
  { x: PLAY_MIN + 21, y: PLAY_MIN + 21, r: POCKET_RADIUS },
  { x: PLAY_MAX - 21, y: PLAY_MIN + 21, r: POCKET_RADIUS },
  { x: PLAY_MIN + 21, y: PLAY_MAX - 21, r: POCKET_RADIUS },
  { x: PLAY_MAX - 21, y: PLAY_MAX - 21, r: POCKET_RADIUS },
];

export const BASELINE_MARGIN = 112;
const BASE_OFFSET = 86;

function makeSeat(
  seat: number,
  name: string,
  color: 'white' | 'black',
  team: number,
  isBot: boolean,
  side: CarromSeatConfig['side']
): CarromSeatConfig {
  if (side === 'bottom') {
    return {
      seat,
      name,
      color,
      team,
      isBot,
      side,
      baseStart: { x: PLAY_MIN + BASELINE_MARGIN, y: PLAY_MAX - BASE_OFFSET },
      baseEnd: { x: PLAY_MAX - BASELINE_MARGIN, y: PLAY_MAX - BASE_OFFSET },
      defaultAimAngle: -Math.PI / 2,
    };
  }
  if (side === 'top') {
    return {
      seat,
      name,
      color,
      team,
      isBot,
      side,
      baseStart: { x: PLAY_MIN + BASELINE_MARGIN, y: PLAY_MIN + BASE_OFFSET },
      baseEnd: { x: PLAY_MAX - BASELINE_MARGIN, y: PLAY_MIN + BASE_OFFSET },
      defaultAimAngle: Math.PI / 2,
    };
  }
  if (side === 'right') {
    return {
      seat,
      name,
      color,
      team,
      isBot,
      side,
      baseStart: { x: PLAY_MAX - BASE_OFFSET, y: PLAY_MIN + BASELINE_MARGIN },
      baseEnd: { x: PLAY_MAX - BASE_OFFSET, y: PLAY_MAX - BASELINE_MARGIN },
      defaultAimAngle: Math.PI,
    };
  }
  return {
    seat,
    name,
    color,
    team,
    isBot,
    side,
    baseStart: { x: PLAY_MIN + BASE_OFFSET, y: PLAY_MIN + BASELINE_MARGIN },
    baseEnd: { x: PLAY_MIN + BASE_OFFSET, y: PLAY_MAX - BASELINE_MARGIN },
    defaultAimAngle: 0,
  };
}

export function getStrikerBaselinePoint(
  seat: CarromSeatConfig,
  t: number
): { x: number; y: number } {
  const clamped = Math.min(1, Math.max(0, t));
  return {
    x: seat.baseStart.x + (seat.baseEnd.x - seat.baseStart.x) * clamped,
    y: seat.baseStart.y + (seat.baseEnd.y - seat.baseStart.y) * clamped,
  };
}

export function isStrikerSpotClear(coins: CarromCoin[], x: number, y: number): boolean {
  for (const c of coins) {
    if (c.pocketed || c.kind === 'striker') continue;
    const dx = c.x - x;
    const dy = c.y - y;
    const minDist = c.r + STRIKER_RADIUS + 2;
    if (dx * dx + dy * dy < minDist * minDist) return false;
  }
  return true;
}

export function findNearestClearT(
  coins: CarromCoin[],
  seat: CarromSeatConfig,
  preferredT: number
): number {
  const p0 = getStrikerBaselinePoint(seat, preferredT);
  if (isStrikerSpotClear(coins, p0.x, p0.y)) return preferredT;
  for (let delta = 0.03; delta <= 1; delta += 0.03) {
    for (const sign of [-1, 1]) {
      const candidate = preferredT + sign * delta;
      if (candidate < 0 || candidate > 1) continue;
      const pt = getStrikerBaselinePoint(seat, candidate);
      if (isStrikerSpotClear(coins, pt.x, pt.y)) return candidate;
    }
  }
  return 0.5;
}

function createInitialCoins(): CarromCoin[] {
  const coins: CarromCoin[] = [];
  // Queen in dead center
  coins.push({
    id: 'queen',
    kind: 'queen',
    x: CENTER,
    y: CENTER,
    vx: 0,
    vy: 0,
    r: COIN_RADIUS,
    mass: 1,
    pocketed: false,
  });

  // Inner ring: 6 coins (alternating white & black)
  const ring1R = COIN_RADIUS * 2.08;
  let wCount = 0;
  let bCount = 0;
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    const kind: 'white' | 'black' = i % 2 === 0 ? 'white' : 'black';
    coins.push({
      id: kind === 'white' ? `w${wCount++}` : `b${bCount++}`,
      kind,
      x: CENTER + Math.cos(angle) * ring1R,
      y: CENTER + Math.sin(angle) * ring1R,
      vx: 0,
      vy: 0,
      r: COIN_RADIUS,
      mass: 1,
      pocketed: false,
    });
  }

  // Outer ring: 12 coins (6 white, 6 black)
  const ring2R = COIN_RADIUS * 4.08;
  for (let i = 0; i < 12; i++) {
    const angle = (Math.PI * 2 * i) / 12 - Math.PI / 2;
    const kind: 'white' | 'black' = i % 2 === 0 ? 'white' : 'black';
    coins.push({
      id: kind === 'white' ? `w${wCount++}` : `b${bCount++}`,
      kind,
      x: CENTER + Math.cos(angle) * ring2R,
      y: CENTER + Math.sin(angle) * ring2R,
      vx: 0,
      vy: 0,
      r: COIN_RADIUS,
      mass: 1,
      pocketed: false,
    });
  }

  // Striker starts at bottom baseline center
  coins.push({
    id: 'striker',
    kind: 'striker',
    x: CENTER,
    y: PLAY_MAX - BASE_OFFSET,
    vx: 0,
    vy: 0,
    r: STRIKER_RADIUS,
    mass: 2.35,
    pocketed: false,
  });

  return coins;
}

export function createInitialCarromState(opts: {
  playerConfigs?: Array<{ name: string; isBot: boolean; team?: number; seat?: number }>;
  fourPlayer?: boolean;
}): CarromState {
  const four = Boolean(opts.fourPlayer);
  const seats: CarromSeatConfig[] = four
    ? [
        makeSeat(
          0,
          opts.playerConfigs?.[0]?.name || 'You',
          'white',
          0,
          opts.playerConfigs?.[0]?.isBot ?? false,
          'bottom'
        ),
        makeSeat(
          1,
          opts.playerConfigs?.[1]?.name || 'Nova AI',
          'black',
          1,
          opts.playerConfigs?.[1]?.isBot ?? true,
          'right'
        ),
        makeSeat(
          2,
          opts.playerConfigs?.[2]?.name || 'Atlas AI',
          'white',
          0,
          opts.playerConfigs?.[2]?.isBot ?? true,
          'top'
        ),
        makeSeat(
          3,
          opts.playerConfigs?.[3]?.name || 'Vega AI',
          'black',
          1,
          opts.playerConfigs?.[3]?.isBot ?? true,
          'left'
        ),
      ]
    : [
        makeSeat(
          0,
          opts.playerConfigs?.[0]?.name || 'You',
          'white',
          0,
          opts.playerConfigs?.[0]?.isBot ?? false,
          'bottom'
        ),
        makeSeat(
          1,
          opts.playerConfigs?.[1]?.name || 'Astra AI',
          'black',
          1,
          opts.playerConfigs?.[1]?.isBot ?? true,
          'top'
        ),
      ];

  const coins = createInitialCoins();
  const startPt = getStrikerBaselinePoint(seats[0], 0.5);
  const striker = coins.find((c) => c.kind === 'striker')!;
  striker.x = startPt.x;
  striker.y = startPt.y;

  return {
    coins,
    seats,
    activeSeatIdx: 0,
    phase: 'aim',
    strikerPosT: 0.5,
    aimAngle: seats[0].defaultAimAngle,
    power: 0.65,
    scores: [0, 0],
    pocketedWhite: 0,
    pocketedBlack: 0,
    queenState: 'board',
    queenPendingTeam: null,
    queenCoveredByTeam: null,
    winnerTeam: null,
    turnCount: 1,
    shotPocketed: [],
    shotHadFoul: false,
    statusText: `${seats[0].name}'s turn (White) — Aim & strike!`,
    log: [
      {
        id: 1,
        label: 'Carrom',
        text: four
          ? '2v2 Team match! White (Team A) vs Black (Team B).'
          : 'Pocket all 9 coins! Cover the Queen with a coin.',
        color: '#f59e0b',
      },
    ],
    nextLogId: 2,
    fourPlayer: four,
  };
}

export function setStrikerPosition(state: CarromState, posT: number): CarromState {
  if (state.phase !== 'aim') return state;
  const seat = state.seats[state.activeSeatIdx];
  const clamped = Math.min(1, Math.max(0, posT));
  const pt = getStrikerBaselinePoint(seat, clamped);
  const coins = state.coins.map((c) =>
    c.kind === 'striker' ? { ...c, x: pt.x, y: pt.y, vx: 0, vy: 0, pocketed: false } : c
  );
  return { ...state, strikerPosT: clamped, coins };
}

export function fireStriker(
  state: CarromState,
  aimAngle: number,
  power: number,
  posT?: number
): CarromState {
  if (state.phase !== 'aim') return state;
  const seat = state.seats[state.activeSeatIdx];
  const usedT = posT !== undefined ? Math.min(1, Math.max(0, posT)) : state.strikerPosT;
  const clearT = findNearestClearT(state.coins, seat, usedT);
  const pt = getStrikerBaselinePoint(seat, clearT);
  const p = Math.min(1, Math.max(0.08, power));
  const speed = MIN_SHOT_SPEED + (MAX_SHOT_SPEED - MIN_SHOT_SPEED) * p;

  const coins = state.coins.map((c) => {
    if (c.kind === 'striker') {
      return {
        ...c,
        x: pt.x,
        y: pt.y,
        vx: Math.cos(aimAngle) * speed,
        vy: Math.sin(aimAngle) * speed,
        pocketed: false,
      };
    }
    return { ...c };
  });

  return {
    ...state,
    coins,
    phase: 'moving',
    strikerPosT: clearT,
    aimAngle,
    power: p,
    shotPocketed: [],
    shotHadFoul: false,
    statusText: `${seat.name} strikes...`,
  };
}

function respawnCoinAtCenter(coins: CarromCoin[], target: CarromCoin): void {
  const candidates = [
    { x: CENTER, y: CENTER },
    { x: CENTER + COIN_RADIUS * 2.3, y: CENTER },
    { x: CENTER - COIN_RADIUS * 2.3, y: CENTER },
    { x: CENTER, y: CENTER + COIN_RADIUS * 2.3 },
    { x: CENTER, y: CENTER - COIN_RADIUS * 2.3 },
    { x: CENTER + COIN_RADIUS * 2.1, y: CENTER + COIN_RADIUS * 2.1 },
    { x: CENTER - COIN_RADIUS * 2.1, y: CENTER - COIN_RADIUS * 2.1 },
    { x: CENTER + COIN_RADIUS * 2.1, y: CENTER - COIN_RADIUS * 2.1 },
    { x: CENTER - COIN_RADIUS * 2.1, y: CENTER + COIN_RADIUS * 2.1 },
  ];
  for (const spot of candidates) {
    let blocked = false;
    for (const c of coins) {
      if (c.id === target.id || c.pocketed || c.kind === 'striker') continue;
      const dx = c.x - spot.x;
      const dy = c.y - spot.y;
      if (dx * dx + dy * dy < (c.r + target.r + 1) ** 2) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      target.x = spot.x;
      target.y = spot.y;
      target.vx = 0;
      target.vy = 0;
      target.pocketed = false;
      return;
    }
  }
  target.x = CENTER;
  target.y = CENTER;
  target.vx = 0;
  target.vy = 0;
  target.pocketed = false;
}

export function stepCarromPhysics(
  state: CarromState,
  dt: number
): { state: CarromState; events: CarromEvent[] } {
  if (state.phase !== 'moving') return { state, events: [] };

  const clampedDt = Math.min(0.05, Math.max(0.001, dt));
  const substeps = 8;
  const subDt = clampedDt / substeps;
  const events: CarromEvent[] = [];

  const coins = state.coins.map((c) => ({ ...c }));
  const shotPocketed = [...state.shotPocketed];
  let shotHadFoul = state.shotHadFoul;
  let lastClack = 0;

  for (let step = 0; step < substeps; step++) {
    // 1. Move + apply powdered-wood friction
    const decay = Math.pow(FRICTION_PER_SEC, subDt);
    for (const c of coins) {
      if (c.pocketed) continue;
      c.x += c.vx * subDt;
      c.y += c.vy * subDt;
      c.vx *= decay;
      c.vy *= decay;

      // Wall bounce
      if (c.x - c.r < PLAY_MIN) {
        c.x = PLAY_MIN + c.r;
        c.vx = Math.abs(c.vx) * RESTITUTION_WALL;
        if (Math.abs(c.vx) > 60 && lastClack !== step) {
          events.push({ kind: 'wall', intensity: Math.min(1, Math.abs(c.vx) / 700) });
          lastClack = step;
        }
      } else if (c.x + c.r > PLAY_MAX) {
        c.x = PLAY_MAX - c.r;
        c.vx = -Math.abs(c.vx) * RESTITUTION_WALL;
        if (Math.abs(c.vx) > 60 && lastClack !== step) {
          events.push({ kind: 'wall', intensity: Math.min(1, Math.abs(c.vx) / 700) });
          lastClack = step;
        }
      }

      if (c.y - c.r < PLAY_MIN) {
        c.y = PLAY_MIN + c.r;
        c.vy = Math.abs(c.vy) * RESTITUTION_WALL;
        if (Math.abs(c.vy) > 60 && lastClack !== step) {
          events.push({ kind: 'wall', intensity: Math.min(1, Math.abs(c.vy) / 700) });
          lastClack = step;
        }
      } else if (c.y + c.r > PLAY_MAX) {
        c.y = PLAY_MAX - c.r;
        c.vy = -Math.abs(c.vy) * RESTITUTION_WALL;
        if (Math.abs(c.vy) > 60 && lastClack !== step) {
          events.push({ kind: 'wall', intensity: Math.min(1, Math.abs(c.vy) / 700) });
          lastClack = step;
        }
      }
    }

    // 2. Circle-circle elastic collisions
    for (let i = 0; i < coins.length; i++) {
      const a = coins[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < coins.length; j++) {
        const b = coins[j];
        if (b.pocketed) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        const minDist = a.r + b.r;
        if (distSq >= minDist * minDist || distSq === 0) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;

        // Positional separation to prevent sticking
        const overlap = minDist - dist;
        const invMassA = 1 / a.mass;
        const invMassB = 1 / b.mass;
        const invSum = invMassA + invMassB;
        a.x -= nx * overlap * (invMassA / invSum);
        a.y -= ny * overlap * (invMassA / invSum);
        b.x += nx * overlap * (invMassB / invSum);
        b.y += ny * overlap * (invMassB / invSum);

        // Relative velocity along normal
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;
        if (velAlongNormal > 0) continue;

        const impulse = (-(1 + RESTITUTION_COIN) * velAlongNormal) / invSum;
        a.vx -= impulse * invMassA * nx;
        a.vy -= impulse * invMassA * ny;
        b.vx += impulse * invMassB * nx;
        b.vy += impulse * invMassB * ny;

        const impactSpeed = Math.abs(velAlongNormal);
        if (impactSpeed > 45 && lastClack !== step) {
          events.push({ kind: 'collision', intensity: Math.min(1, impactSpeed / 750) });
          lastClack = step;
        }
      }
    }

    // 3. Pocket detection
    for (const c of coins) {
      if (c.pocketed) continue;
      for (const pocket of CARROM_POCKETS) {
        const dx = c.x - pocket.x;
        const dy = c.y - pocket.y;
        const captureR = c.kind === 'striker' ? pocket.r - 1.5 : pocket.r + 1.5;
        if (dx * dx + dy * dy <= captureR * captureR) {
          c.pocketed = true;
          c.vx = 0;
          c.vy = 0;
          shotPocketed.push(c.kind);
          if (c.kind === 'striker') {
            shotHadFoul = true;
            events.push({ kind: 'foul', text: 'Striker pocketed! Foul!' });
          } else if (c.kind === 'queen') {
            events.push({ kind: 'queen', text: 'Queen pocketed! Cover it with your coin!' });
          } else {
            events.push({ kind: 'pocket', text: `${c.kind} coin pocketed!` });
          }
          break;
        }
      }
    }
  }

  // Stop tiny velocities
  let anyMoving = false;
  for (const c of coins) {
    if (c.pocketed) continue;
    const speed = Math.hypot(c.vx, c.vy);
    if (speed < STOP_SPEED) {
      c.vx = 0;
      c.vy = 0;
    } else {
      anyMoving = true;
    }
  }

  let nextState: CarromState = {
    ...state,
    coins,
    shotPocketed,
    shotHadFoul,
  };

  if (!anyMoving) {
    nextState = resolveShotEnd(nextState, events);
  }

  return { state: nextState, events };
}

function resolveShotEnd(state: CarromState, events: CarromEvent[]): CarromState {
  const coins = state.coins.map((c) => ({ ...c }));
  const activeSeat = state.seats[state.activeSeatIdx];
  const ownKind = activeSeat.color;

  let pocketedWhite = state.pocketedWhite;
  let pocketedBlack = state.pocketedBlack;
  let queenState = state.queenState;
  let queenPendingTeam = state.queenPendingTeam;
  let queenCoveredByTeam = state.queenCoveredByTeam;

  const whiteHit = state.shotPocketed.filter((k) => k === 'white').length;
  const blackHit = state.shotPocketed.filter((k) => k === 'black').length;
  const queenHit = state.shotPocketed.includes('queen');
  const ownHitCount = ownKind === 'white' ? whiteHit : blackHit;
  const oppHitCount = ownKind === 'white' ? blackHit : whiteHit;

  pocketedWhite += whiteHit;
  pocketedBlack += blackHit;

  let note = '';
  let keepTurn = false;

  // Queen logic
  if (queenHit) {
    if (ownHitCount > 0 && !state.shotHadFoul) {
      queenState = 'covered';
      queenCoveredByTeam = activeSeat.team;
      queenPendingTeam = null;
      note = `${activeSeat.name} pocketed & covered the Queen (+3)!`;
      keepTurn = true;
    } else {
      queenState = 'pending';
      queenPendingTeam = activeSeat.team;
      note = `${activeSeat.name} pocketed the Queen — cover it next shot!`;
      keepTurn = !state.shotHadFoul;
    }
  } else if (queenState === 'pending' && queenPendingTeam === activeSeat.team) {
    if (ownHitCount > 0 && !state.shotHadFoul) {
      queenState = 'covered';
      queenCoveredByTeam = activeSeat.team;
      queenPendingTeam = null;
      note = `${activeSeat.name} covered the Queen (+3)!`;
      keepTurn = true;
    } else {
      // Return queen to board center
      const q = coins.find((c) => c.kind === 'queen');
      if (q) respawnCoinAtCenter(coins, q);
      queenState = 'board';
      queenPendingTeam = null;
      note = 'Queen not covered — returned to center.';
    }
  }

  // Foul penalty: return 1 pocketed own coin to center
  if (state.shotHadFoul) {
    keepTurn = false;
    const returnedCoin = coins.find((c) => c.pocketed && c.kind === ownKind);
    if (returnedCoin) {
      respawnCoinAtCenter(coins, returnedCoin);
      if (ownKind === 'white') pocketedWhite = Math.max(0, pocketedWhite - 1);
      else pocketedBlack = Math.max(0, pocketedBlack - 1);
      note = `${activeSeat.name} fouled! Striker pocketed — 1 coin returned.`;
    } else {
      note = `${activeSeat.name} fouled! Turn forfeited.`;
    }
  } else if (!note) {
    if (ownHitCount > 0) {
      keepTurn = true;
      note = `${activeSeat.name} pocketed ${ownHitCount} ${ownKind} coin${ownHitCount > 1 ? 's' : ''}! Shoot again.`;
    } else if (oppHitCount > 0) {
      note = `${activeSeat.name} pocketed opponent's coin!`;
    } else {
      note = 'No coins pocketed.';
    }
  }

  // Calculate scores (9 coins + 3 for covered queen)
  const scoreWhite = pocketedWhite + (queenCoveredByTeam === 0 ? 3 : 0);
  const scoreBlack = pocketedBlack + (queenCoveredByTeam === 1 ? 3 : 0);

  // Check victory
  const remainingWhite = coins.filter((c) => c.kind === 'white' && !c.pocketed).length;
  const remainingBlack = coins.filter((c) => c.kind === 'black' && !c.pocketed).length;
  let winnerTeam: number | null = null;
  if (remainingWhite === 0 || remainingBlack === 0) {
    if (remainingWhite === 0 && remainingBlack === 0) {
      winnerTeam = scoreWhite >= scoreBlack ? 0 : 1;
    } else {
      winnerTeam = remainingWhite === 0 ? 0 : 1;
    }
    events.push({ kind: 'win', text: `Team ${winnerTeam === 0 ? 'White' : 'Black'} wins!` });
  }

  const nextSeatIdx =
    winnerTeam !== null
      ? state.activeSeatIdx
      : keepTurn
        ? state.activeSeatIdx
        : (state.activeSeatIdx + 1) % state.seats.length;
  const nextSeat = state.seats[nextSeatIdx];
  const nextT = findNearestClearT(coins, nextSeat, 0.5);
  const nextPt = getStrikerBaselinePoint(nextSeat, nextT);
  const striker = coins.find((c) => c.kind === 'striker');
  if (striker) {
    striker.x = nextPt.x;
    striker.y = nextPt.y;
    striker.vx = 0;
    striker.vy = 0;
    striker.pocketed = false;
  }

  const logEntry = {
    id: state.nextLogId,
    label: activeSeat.name,
    text: note,
    color: activeSeat.color === 'white' ? '#f59e0b' : '#475569',
  };

  return {
    ...state,
    coins,
    activeSeatIdx: nextSeatIdx,
    phase: winnerTeam !== null ? 'finished' : 'aim',
    strikerPosT: nextT,
    aimAngle: nextSeat.defaultAimAngle,
    scores: [scoreWhite, scoreBlack],
    pocketedWhite,
    pocketedBlack,
    queenState,
    queenPendingTeam,
    queenCoveredByTeam,
    winnerTeam,
    turnCount: state.turnCount + 1,
    shotPocketed: [],
    shotHadFoul: false,
    statusText:
      winnerTeam !== null
        ? `Team ${winnerTeam === 0 ? 'White' : 'Black'} wins (${scoreWhite}–${scoreBlack})!`
        : `${note} · Next: ${nextSeat.name}`,
    log: [logEntry, ...state.log].slice(0, 30),
    nextLogId: state.nextLogId + 1,
  };
}

/** Compute live aim ray preview + predicted first coin hit & deflect direction. */
export function computeAimPreview(
  coins: CarromCoin[],
  sx: number,
  sy: number,
  angle: number
): {
  hitX: number;
  hitY: number;
  targetCoin: CarromCoin | null;
  targetDirX?: number;
  targetDirY?: number;
} {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let bestT = 460;
  let targetCoin: CarromCoin | null = null;

  for (const c of coins) {
    if (c.pocketed || c.kind === 'striker') continue;
    const fx = sx - c.x;
    const fy = sy - c.y;
    const combinedR = STRIKER_RADIUS + c.r;
    const b = 2 * (fx * dx + fy * dy);
    const cc = fx * fx + fy * fy - combinedR * combinedR;
    const disc = b * b - 4 * cc;
    if (disc < 0) continue;
    const t = (-b - Math.sqrt(disc)) / 2;
    if (t > 1 && t < bestT) {
      bestT = t;
      targetCoin = c;
    }
  }

  // Clamp to inner board walls
  const walls: number[] = [];
  if (dx < -1e-4) walls.push((PLAY_MIN + STRIKER_RADIUS - sx) / dx);
  if (dx > 1e-4) walls.push((PLAY_MAX - STRIKER_RADIUS - sx) / dx);
  if (dy < -1e-4) walls.push((PLAY_MIN + STRIKER_RADIUS - sy) / dy);
  if (dy > 1e-4) walls.push((PLAY_MAX - STRIKER_RADIUS - sy) / dy);
  for (const wt of walls) {
    if (wt > 0 && wt < bestT) {
      bestT = wt;
      targetCoin = null;
    }
  }

  const hitX = sx + dx * bestT;
  const hitY = sy + dy * bestT;

  if (targetCoin) {
    const nx = targetCoin.x - hitX;
    const ny = targetCoin.y - hitY;
    const len = Math.hypot(nx, ny) || 1;
    return { hitX, hitY, targetCoin, targetDirX: nx / len, targetDirY: ny / len };
  }
  return { hitX, hitY, targetCoin: null };
}

/** Smart AI shot planner using ghost-ball alignment toward corner pockets. */
export function chooseCarromAiShot(
  state: CarromState,
  difficulty: AiDifficulty = 'medium'
): { posT: number; angle: number; power: number } {
  const seat = state.seats[state.activeSeatIdx];
  const ownCoins = state.coins.filter((c) => !c.pocketed && c.kind === seat.color);
  const queen = state.coins.find((c) => !c.pocketed && c.kind === 'queen');
  const targets =
    state.queenState === 'pending' && state.queenPendingTeam === seat.team && ownCoins.length > 0
      ? ownCoins
      : queen && ownCoins.length <= 3
        ? [queen, ...ownCoins]
        : ownCoins.length > 0
          ? ownCoins
          : queen
            ? [queen]
            : [];

  let bestScore = -Infinity;
  let best = {
    posT: findNearestClearT(state.coins, seat, 0.5),
    angle: seat.defaultAimAngle,
    power: 0.72,
  };

  const tSamples = [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9];

  for (const target of targets) {
    for (const pocket of CARROM_POCKETS) {
      const pvx = pocket.x - target.x;
      const pvy = pocket.y - target.y;
      const pDist = Math.hypot(pvx, pvy);
      if (pDist < 1) continue;
      const pnx = pvx / pDist;
      const pny = pvy / pDist;

      // Ghost ball point behind target coin
      const gx = target.x - pnx * (STRIKER_RADIUS + target.r);
      const gy = target.y - pny * (STRIKER_RADIUS + target.r);

      for (const t of tSamples) {
        const sp = getStrikerBaselinePoint(seat, t);
        if (!isStrikerSpotClear(state.coins, sp.x, sp.y)) continue;

        const svx = gx - sp.x;
        const svy = gy - sp.y;
        const sDist = Math.hypot(svx, svy);
        if (sDist < 20) continue;
        const angle = Math.atan2(svy, svx);

        // Must be a clean forward cut (angle between shot & target->pocket < ~72°)
        const dot = (svx / sDist) * pnx + (svy / sDist) * pny;
        if (dot < 0.35) continue;

        // Verify preview hits our target coin directly (no blocker!)
        const preview = computeAimPreview(state.coins, sp.x, sp.y, angle);
        if (preview.targetCoin?.id !== target.id) continue;

        const score = dot * 120 - pDist * 0.14 - sDist * 0.08 + (target.kind === 'queen' ? 25 : 0);
        if (score > bestScore) {
          bestScore = score;
          const power = Math.min(0.95, Math.max(0.45, 0.42 + (sDist + pDist) / 900));
          best = { posT: t, angle, power };
        }
      }
    }
  }

  // Fallback: shoot straight at nearest own coin
  if (bestScore === -Infinity && targets.length > 0) {
    const t = findNearestClearT(state.coins, seat, 0.5);
    const sp = getStrikerBaselinePoint(seat, t);
    const target = targets[0];
    best = {
      posT: t,
      angle: Math.atan2(target.y - sp.y, target.x - sp.x),
      power: 0.72,
    };
  }

  // Apply difficulty-scaled human jitter
  const jitterRad = difficulty === 'easy' ? 0.16 : difficulty === 'medium' ? 0.065 : 0.015;
  const powerJitter = difficulty === 'easy' ? 0.18 : difficulty === 'medium' ? 0.08 : 0.02;
  return {
    posT: best.posT,
    angle: best.angle + (Math.random() - 0.5) * jitterRad,
    power: Math.min(1, Math.max(0.3, best.power + (Math.random() - 0.5) * powerJitter)),
  };
}
