import {
  createDeck,
  compareTiebreak,
  pushLog as appendLog,
  rankLabel,
  shuffleDeck,
  type PlayingCardData,
} from '../cards';
import type { AiDifficulty } from '../types';

// বাংলা মন্তব্য: Teen Patti engine — 3-card desi poker vs bots (boot, blind/seen
// chaal, pack, show). Pure state transitions; Board শুধু render + bot timing করে।

export const TEEN_PATTI_BOOT = 10;
export const TEEN_PATTI_MAX_STAKE = TEEN_PATTI_BOOT * 16;
export const TEEN_PATTI_STARTING_CHIPS = 1000;
const MAX_ACTIONS_PER_HAND = 80;

export interface TeenPattiPlayerConfig {
  name: string;
  isBot: boolean;
}

export interface TeenPattiPlayer extends TeenPattiPlayerConfig {
  chips: number;
  bet: number;
  folded: boolean;
  seen: boolean;
  cards: PlayingCardData[];
}

export type TeenPattiAction =
  { type: 'blind' } | { type: 'chaal' } | { type: 'see' } | { type: 'pack' } | { type: 'show' };

export interface TeenPattiState {
  phase: 'betting' | 'showdown';
  players: TeenPattiPlayer[];
  pot: number;
  lastPot: number;
  boot: number;
  stake: number; // current blind chaal amount
  dealerIndex: number;
  activeIndex: number;
  actionCount: number;
  handNumber: number;
  winnerIds: number[];
  log: string[];
}

export interface TeenPattiHandValue {
  categoryRank: number; // 6 trio … 1 high card
  categoryLabel: string;
  tiebreak: number[];
}

const STRAIGHT_SCORES: Record<string, number> = {
  '14,13,12': 12,
  '14,3,2': 11,
  '13,12,11': 10,
  '12,11,10': 9,
  '11,10,9': 8,
  '10,9,8': 7,
  '9,8,7': 6,
  '8,7,6': 5,
  '7,6,5': 4,
  '6,5,4': 3,
  '5,4,3': 2,
  '4,3,2': 1,
};

export function evaluateTeenPattiHand(cards: PlayingCardData[]): TeenPattiHandValue {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const [a, b, c] = ranks;
  if (a === b && b === c) {
    return { categoryRank: 6, categoryLabel: `Trio of ${rankLabel(a)}s`, tiebreak: [a] };
  }
  const straightScore = STRAIGHT_SCORES[ranks.join(',')];
  if (flush && straightScore !== undefined) {
    return { categoryRank: 5, categoryLabel: 'Straight flush', tiebreak: [straightScore] };
  }
  if (flush) {
    return { categoryRank: 4, categoryLabel: 'Flush', tiebreak: ranks };
  }
  if (straightScore !== undefined) {
    return { categoryRank: 3, categoryLabel: 'Straight', tiebreak: [straightScore] };
  }
  if (a === b || b === c) {
    const pairRank = a === b ? a : b;
    const kicker = a === b ? c : a;
    return {
      categoryRank: 2,
      categoryLabel: `Pair of ${rankLabel(pairRank)}s`,
      tiebreak: [pairRank, kicker],
    };
  }
  return { categoryRank: 1, categoryLabel: `High card ${rankLabel(a)}`, tiebreak: ranks };
}

export function compareTeenPattiHands(a: TeenPattiHandValue, b: TeenPattiHandValue): number {
  return compareTiebreak(a.categoryRank, a.tiebreak, b.categoryRank, b.tiebreak);
}

export function createTeenPattiHand(opts: {
  configs: TeenPattiPlayerConfig[];
  chips?: number[];
  dealerIndex: number;
  handNumber: number;
  boot?: number;
  rng?: () => number;
}): TeenPattiState {
  const boot = opts.boot ?? TEEN_PATTI_BOOT;
  const deck = shuffleDeck(createDeck(), opts.rng);
  const players: TeenPattiPlayer[] = opts.configs.map((cfg, idx) => {
    let chips = opts.chips?.[idx] ?? TEEN_PATTI_STARTING_CHIPS;
    if (chips < boot) chips = TEEN_PATTI_STARTING_CHIPS; // rebuy
    chips -= boot;
    return {
      ...cfg,
      chips,
      bet: boot,
      folded: false,
      seen: false,
      cards: [deck[idx * 3], deck[idx * 3 + 1], deck[idx * 3 + 2]],
    };
  });
  return {
    phase: 'betting',
    players,
    pot: boot * players.length,
    lastPot: 0,
    boot,
    stake: boot,
    dealerIndex: opts.dealerIndex,
    activeIndex: (opts.dealerIndex + 1) % players.length,
    actionCount: 0,
    handNumber: opts.handNumber,
    winnerIds: [],
    log: [`Hand #${opts.handNumber} dealt — boot ${boot} each.`],
  };
}

function activePlayers(state: TeenPattiState): TeenPattiPlayer[] {
  return state.players.filter((p) => !p.folded);
}

function runShowdown(state: TeenPattiState, reason: string): TeenPattiState {
  const contenders = activePlayers(state);
  let best: TeenPattiHandValue | null = null;
  let winnerIds: number[] = [];
  contenders.forEach((player, idx) => {
    const value = evaluateTeenPattiHand(player.cards);
    const cmp = best ? compareTeenPattiHands(value, best) : 1;
    if (cmp > 0) {
      best = value;
      winnerIds = [idx === -1 ? -1 : state.players.indexOf(player)];
    } else if (cmp === 0) {
      winnerIds.push(state.players.indexOf(player));
    }
  });
  const pot = state.pot;
  const share = Math.floor(pot / winnerIds.length);
  const players = state.players.map((p, idx) =>
    winnerIds.includes(idx) ? { ...p, chips: p.chips + share } : p
  );
  // Remainder chip(s) go to the first winner so the pot always fully pays out.
  const remainder = pot - share * winnerIds.length;
  if (remainder > 0 && winnerIds.length > 0) {
    const first = players[winnerIds[0]];
    players[winnerIds[0]] = { ...first, chips: first.chips + remainder };
  }
  const winnerNames = winnerIds.map((id) => state.players[id].name).join(' & ');
  return appendLog(
    {
      ...state,
      phase: 'showdown',
      players,
      pot: 0,
      lastPot: pot,
      winnerIds,
    },
    `${reason} ${winnerNames} win${winnerIds.length === 1 ? 's' : ''} ${pot} chips.`
  );
}

function advanceTurn(state: TeenPattiState): TeenPattiState {
  const remaining = activePlayers(state);
  if (remaining.length <= 1) {
    return runShowdown(state, 'Last player standing —');
  }
  const n = state.players.length;
  let next = state.activeIndex;
  for (let i = 0; i < n; i++) {
    next = (next + 1) % n;
    if (!state.players[next].folded) break;
  }
  return { ...state, activeIndex: next };
}

export function applyTeenPattiAction(
  state: TeenPattiState,
  action: TeenPattiAction
): TeenPattiState {
  if (state.phase !== 'betting') return state;
  const player = state.players[state.activeIndex];
  if (!player || player.folded) return state;

  if (action.type === 'see') {
    if (player.seen) return state;
    const players = state.players.map((p, idx) =>
      idx === state.activeIndex ? { ...p, seen: true } : p
    );
    return appendLog({ ...state, players }, `${player.name} sees their cards.`);
  }

  let next: TeenPattiState = { ...state, actionCount: state.actionCount + 1 };

  if (action.type === 'pack') {
    const players = state.players.map((p, idx) =>
      idx === state.activeIndex ? { ...p, folded: true } : p
    );
    next = appendLog({ ...next, players }, `${player.name} packs.`);
    return advanceTurnOrShowdown(next);
  }

  if (action.type === 'show') {
    if (!player.seen || activePlayers(state).length < 2) return state;
    return runShowdown(next, `${player.name} shows —`);
  }

  if (action.type === 'blind') {
    if (player.seen) return state;
    const cost = Math.min(state.stake, player.chips);
    const players = state.players.map((p, idx) =>
      idx === state.activeIndex ? { ...p, chips: p.chips - cost, bet: p.bet + cost } : p
    );
    next = appendLog(
      { ...next, players, pot: state.pot + cost },
      `${player.name} blind chaal ${cost}.`
    );
    return advanceTurnOrShowdown(next);
  }

  // chaal (seen)
  if (!player.seen) return state;
  const wanted = state.stake * 2;
  const cost = Math.min(wanted, player.chips);
  const players = state.players.map((p, idx) =>
    idx === state.activeIndex ? { ...p, chips: p.chips - cost, bet: p.bet + cost } : p
  );
  const stake = cost >= wanted ? Math.min(wanted, TEEN_PATTI_MAX_STAKE) : state.stake;
  next = appendLog(
    { ...next, players, pot: state.pot + cost, stake },
    `${player.name} chaal ${cost}.`
  );
  return advanceTurnOrShowdown(next);
}

function advanceTurnOrShowdown(state: TeenPattiState): TeenPattiState {
  if (state.actionCount >= MAX_ACTIONS_PER_HAND) {
    return runShowdown(state, 'Max stakes reached — showdown:');
  }
  return advanceTurn(state);
}

function handStrength(cards: PlayingCardData[]): number {
  const value = evaluateTeenPattiHand(cards);
  switch (value.categoryRank) {
    case 6:
      return 1;
    case 5:
      return 0.97;
    case 4:
      return 0.88;
    case 3:
      return 0.82;
    case 2:
      return 0.5 + value.tiebreak[0] / 100;
    default:
      return (value.tiebreak[0] ?? 0) / 14 / 2;
  }
}

export function chooseTeenPattiBotAction(
  state: TeenPattiState,
  difficulty: AiDifficulty = 'medium',
  rng: () => number = Math.random
): TeenPattiAction {
  const player = state.players[state.activeIndex];
  if (!player || player.folded || state.phase !== 'betting') return { type: 'pack' };
  const strength = handStrength(player.cards);
  const activeCount = activePlayers(state).length;

  if (difficulty === 'easy' && rng() < 0.22) {
    return rng() < 0.5 ? { type: 'blind' } : { type: 'pack' };
  }

  if (!player.seen) {
    const seeThreshold = difficulty === 'hard' ? 0.6 : 0.72;
    if (strength >= seeThreshold) return { type: 'see' };
    if (strength < 0.16 && difficulty !== 'easy' && rng() < 0.4) return { type: 'pack' };
    return { type: 'blind' };
  }

  if (strength > 0.85 && activeCount === 2) return { type: 'show' };
  const packBelow = difficulty === 'hard' ? 0.28 : difficulty === 'medium' ? 0.36 : 0.48;
  if (strength < packBelow) return { type: 'pack' };
  return { type: 'chaal' };
}
