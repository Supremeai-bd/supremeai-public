import {
  createDeck,
  compareTiebreak,
  pushLog as appendLog,
  rankLabel,
  shuffleDeck,
  type PlayingCardData,
} from '../cards';
import type { AiDifficulty } from '../types';

// বাংলা মন্তব্য: Texas Hold'em engine (4-handed vs bots) — blinds, streets,
// call/raise/fold, 7-card best-hand showdown। Pure transitions; Board timing করে।

export const POKER_SMALL_BLIND = 10;
export const POKER_BIG_BLIND = 20;
export const POKER_STARTING_STACK = 1000;

export interface PokerPlayerConfig {
  name: string;
  isBot: boolean;
}

export interface PokerPlayer extends PokerPlayerConfig {
  cards: PlayingCardData[];
  chips: number;
  bet: number; // this street
  totalBet: number; // this hand
  folded: boolean;
  allIn: boolean;
  acted: boolean;
}

export type PokerStreet = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
export type PokerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number }
  | { type: 'allin' };

export interface PokerState {
  street: PokerStreet;
  players: PokerPlayer[];
  community: PlayingCardData[];
  deck: PlayingCardData[];
  dealerIndex: number;
  activeIndex: number;
  pot: number; // banked from completed streets
  currentBet: number;
  minRaise: number;
  handNumber: number;
  winnerIds: number[];
  lastPot: number;
  log: string[];
}

export function pokerPotTotal(state: PokerState): number {
  return state.pot + state.players.reduce((sum, p) => sum + p.bet, 0);
}

export interface PokerHandValue {
  category: number; // 8 straight flush … 0 high card
  name: string;
  tiebreak: number[];
}

export function evaluateFive(cards: PlayingCardData[]): PokerHandValue {
  const ranks = cards.map((c) => c.rank);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const uniqueDesc = [...new Set(ranks)].sort((a, b) => b - a);
  const isWheel = uniqueDesc.join(',') === '14,5,4,3,2';
  const straightTop =
    uniqueDesc.length === 5 && uniqueDesc[0] - uniqueDesc[4] === 4
      ? uniqueDesc[0]
      : isWheel
        ? 5
        : null;

  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()]
    .map(([rank, count]) => ({ rank, count }))
    .sort((a, b) => b.count - a.count || b.rank - a.rank);
  const desc = [...ranks].sort((a, b) => b - a);

  if (flush && straightTop !== null) {
    return {
      category: 8,
      name: straightTop === 14 ? 'Royal flush' : 'Straight flush',
      tiebreak: [straightTop],
    };
  }
  if (groups[0].count === 4) {
    return { category: 7, name: 'Four of a kind', tiebreak: [groups[0].rank, groups[1].rank] };
  }
  if (groups[0].count === 3 && groups[1]?.count === 2) {
    return { category: 6, name: 'Full house', tiebreak: [groups[0].rank, groups[1].rank] };
  }
  if (flush) return { category: 5, name: 'Flush', tiebreak: desc };
  if (straightTop !== null) {
    return { category: 4, name: 'Straight', tiebreak: [straightTop] };
  }
  if (groups[0].count === 3) {
    const kickers = groups
      .slice(1)
      .map((g) => g.rank)
      .sort((a, b) => b - a);
    return { category: 3, name: 'Three of a kind', tiebreak: [groups[0].rank, ...kickers] };
  }
  if (groups[0].count === 2 && groups[1]?.count === 2) {
    const pairs = [groups[0].rank, groups[1].rank].sort((a, b) => b - a);
    return { category: 2, name: 'Two pair', tiebreak: [...pairs, groups[2].rank] };
  }
  if (groups[0].count === 2) {
    const kickers = groups
      .slice(1)
      .map((g) => g.rank)
      .sort((a, b) => b - a);
    return { category: 1, name: 'Pair', tiebreak: [groups[0].rank, ...kickers] };
  }
  return { category: 0, name: 'High card', tiebreak: desc };
}

export function comparePokerHands(a: PokerHandValue, b: PokerHandValue): number {
  return compareTiebreak(a.category, a.tiebreak, b.category, b.tiebreak);
}

export function evaluateBestHand(cards: PlayingCardData[]): PokerHandValue {
  if (cards.length <= 5) return evaluateFive(cards);
  let best: PokerHandValue | null = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const value = evaluateFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || comparePokerHands(value, best) > 0) best = value;
          }
  return best as PokerHandValue;
}

function withPlayer(state: PokerState, idx: number, patch: Partial<PokerPlayer>): PokerState {
  return {
    ...state,
    players: state.players.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
  };
}

export function createPokerHand(opts: {
  configs: PokerPlayerConfig[];
  stacks?: number[];
  dealerIndex: number;
  handNumber: number;
  rng?: () => number;
}): PokerState {
  const deck = shuffleDeck(createDeck(), opts.rng);
  const n = opts.configs.length;
  const players: PokerPlayer[] = opts.configs.map((cfg, idx) => {
    let chips = opts.stacks?.[idx] ?? POKER_STARTING_STACK;
    if (chips < POKER_BIG_BLIND * 2) chips = POKER_STARTING_STACK; // rebuy
    return {
      ...cfg,
      cards: [deck[idx * 2], deck[idx * 2 + 1]],
      chips,
      bet: 0,
      totalBet: 0,
      folded: false,
      allIn: false,
      acted: false,
    };
  });
  const remaining = deck.slice(n * 2);
  let state: PokerState = {
    street: 'preflop',
    players,
    community: [],
    deck: remaining,
    dealerIndex: opts.dealerIndex,
    activeIndex: (opts.dealerIndex + 3) % n,
    pot: 0,
    currentBet: POKER_BIG_BLIND,
    minRaise: POKER_BIG_BLIND,
    handNumber: opts.handNumber,
    winnerIds: [],
    lastPot: 0,
    log: [`Hand #${opts.handNumber} — blinds ${POKER_SMALL_BLIND}/${POKER_BIG_BLIND}.`],
  };
  const sbIdx = (opts.dealerIndex + 1) % n;
  const bbIdx = (opts.dealerIndex + 2) % n;
  state = withPlayer(state, sbIdx, {
    chips: players[sbIdx].chips - POKER_SMALL_BLIND,
    bet: POKER_SMALL_BLIND,
    totalBet: POKER_SMALL_BLIND,
  });
  state = withPlayer(state, bbIdx, {
    chips: state.players[bbIdx].chips - POKER_BIG_BLIND,
    bet: POKER_BIG_BLIND,
    totalBet: POKER_BIG_BLIND,
  });
  state = appendLog(
    state,
    `${state.players[sbIdx].name} posts ${POKER_SMALL_BLIND}, ${state.players[bbIdx].name} posts ${POKER_BIG_BLIND}.`
  );
  return state;
}

function nonFolded(state: PokerState): PokerPlayer[] {
  return state.players.filter((p) => !p.folded);
}

function runShowdown(state: PokerState, reason: string): PokerState {
  const potTotal = pokerPotTotal(state);
  const contenders = state.players.map((p, idx) => ({ p, idx })).filter(({ p }) => !p.folded);
  let best: PokerHandValue | null = null;
  let winnerIds: number[] = [];
  for (const { p, idx } of contenders) {
    const value = evaluateBestHand([...p.cards, ...state.community]);
    const cmp = best ? comparePokerHands(value, best) : 1;
    if (cmp > 0) {
      best = value;
      winnerIds = [idx];
    } else if (cmp === 0) {
      winnerIds.push(idx);
    }
  }
  const share = Math.floor(potTotal / winnerIds.length);
  const players = state.players.map((p, idx) =>
    winnerIds.includes(idx) ? { ...p, chips: p.chips + share, bet: 0 } : { ...p, bet: 0 }
  );
  const remainder = potTotal - share * winnerIds.length;
  if (remainder > 0 && winnerIds.length > 0) {
    const first = players[winnerIds[0]];
    players[winnerIds[0]] = { ...first, chips: first.chips + remainder };
  }
  const names = winnerIds.map((id) => state.players[id].name).join(' & ');
  return appendLog(
    {
      ...state,
      street: 'showdown',
      players,
      pot: 0,
      currentBet: 0,
      winnerIds,
      lastPot: potTotal,
    },
    `${reason} ${names} win${winnerIds.length === 1 ? 's' : ''} ${potTotal} (${best?.name ?? 'hand'}).`
  );
}

function awardToLastStanding(state: PokerState): PokerState {
  const alive = nonFolded(state)[0];
  const idx = state.players.indexOf(alive);
  const potTotal = pokerPotTotal(state);
  const players = state.players.map((p, i) =>
    i === idx ? { ...p, chips: p.chips + potTotal, bet: 0 } : { ...p, bet: 0 }
  );
  return appendLog(
    {
      ...state,
      street: 'showdown',
      players,
      pot: 0,
      currentBet: 0,
      winnerIds: [idx],
      lastPot: potTotal,
    },
    `Everyone folded — ${alive.name} wins ${potTotal}.`
  );
}

function isStreetComplete(state: PokerState): boolean {
  return state.players.every((p) => {
    if (p.folded || p.allIn) return true;
    return p.acted && p.bet === state.currentBet;
  });
}

function nextActor(state: PokerState, fromIdx: number): number {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (fromIdx + i) % n;
    const p = state.players[idx];
    if (!p.folded && !p.allIn) return idx;
  }
  return fromIdx;
}

function advanceStreet(state: PokerState): PokerState {
  const banked = state.players.reduce((sum, p) => sum + p.bet, 0);
  let next: PokerState = {
    ...state,
    pot: state.pot + banked,
    players: state.players.map((p) => ({ ...p, bet: 0, acted: p.folded || p.allIn })),
    currentBet: 0,
    minRaise: POKER_BIG_BLIND,
  };
  const draw = (count: number) => {
    const drawn = next.deck.slice(0, count);
    next = { ...next, community: [...next.community, ...drawn], deck: next.deck.slice(count) };
  };
  if (next.street === 'preflop') {
    draw(3);
    next = appendLog({ ...next, street: 'flop' }, 'Flop dealt.');
  } else if (next.street === 'flop') {
    draw(1);
    next = appendLog({ ...next, street: 'turn' }, 'Turn dealt.');
  } else if (next.street === 'turn') {
    draw(1);
    next = appendLog({ ...next, street: 'river' }, 'River dealt.');
  } else {
    return runShowdown(next, 'Showdown —');
  }
  // Everyone still alive is all-in → run the board out immediately.
  if (nonFolded(next).every((p) => p.allIn)) {
    let ran = next;
    while (ran.street !== 'showdown') {
      ran = advanceStreet(ran);
    }
    return ran;
  }
  return { ...next, activeIndex: nextActor(next, next.dealerIndex) };
}

function afterAction(state: PokerState): PokerState {
  if (nonFolded(state).length <= 1) return awardToLastStanding(state);
  if (isStreetComplete(state)) return advanceStreet(state);
  return { ...state, activeIndex: nextActor(state, state.activeIndex) };
}

export function applyPokerAction(state: PokerState, action: PokerAction): PokerState {
  if (state.street === 'showdown') return state;
  const idx = state.activeIndex;
  const player = state.players[idx];
  if (!player || player.folded || player.allIn) return state;
  const toCall = Math.max(0, state.currentBet - player.bet);

  if (action.type === 'fold') {
    const next = appendLog(
      withPlayer(state, idx, { folded: true, acted: true }),
      `${player.name} folds.`
    );
    return afterAction(next);
  }
  if (action.type === 'check') {
    if (toCall > 0) return state;
    const next = appendLog(withPlayer(state, idx, { acted: true }), `${player.name} checks.`);
    return afterAction(next);
  }
  if (action.type === 'call') {
    const paid = Math.min(toCall, player.chips);
    const next = appendLog(
      withPlayer(state, idx, {
        chips: player.chips - paid,
        bet: player.bet + paid,
        totalBet: player.totalBet + paid,
        allIn: player.chips - paid === 0,
        acted: true,
      }),
      `${player.name} calls ${paid}.`
    );
    return afterAction(next);
  }

  const targetBet =
    action.type === 'allin'
      ? player.bet + player.chips
      : Math.min(action.to, player.bet + player.chips);
  if (action.type === 'raise' && targetBet <= state.currentBet) return state;
  const paid = targetBet - player.bet;
  const isFullRaise = targetBet >= state.currentBet + state.minRaise;
  let next: PokerState = {
    ...state,
    currentBet: Math.max(state.currentBet, targetBet),
    minRaise: isFullRaise ? targetBet - state.currentBet : state.minRaise,
    players: state.players.map((p, i) => {
      if (i === idx) {
        return {
          ...p,
          chips: p.chips - paid,
          bet: targetBet,
          totalBet: p.totalBet + paid,
          allIn: p.chips - paid === 0,
          acted: true,
        };
      }
      return isFullRaise && !p.folded && !p.allIn ? { ...p, acted: false } : p;
    }),
  };
  next = appendLog(next, `${player.name} raises to ${targetBet}.`);
  return afterAction(next);
}

function preflopStrength(cards: PlayingCardData[]): number {
  const [a, b] = cards;
  if (a.rank === b.rank) return 0.55 + (a.rank / 14) * 0.45;
  let score = (Math.max(a.rank, b.rank) / 14) * 0.45 + (Math.min(a.rank, b.rank) / 14) * 0.18;
  if (a.suit === b.suit) score += 0.08;
  if (Math.abs(a.rank - b.rank) === 1) score += 0.05;
  return Math.min(0.92, score);
}

function postflopStrength(state: PokerState, player: PokerPlayer): number {
  const all = [...player.cards, ...state.community];
  const made = evaluateBestHand(all);
  let score = (made.category / 8) * 0.85;
  if (made.category === 1) score += made.tiebreak[0] / 14 / 2;
  const suitCounts = new Map<string, number>();
  for (const c of all) suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  if ([...suitCounts.values()].some((n) => n === 4)) score += 0.1; // flush draw
  const uniqueRanks = new Set(all.map((c) => c.rank));
  for (const r of uniqueRanks) {
    if (uniqueRanks.has(r + 1) && uniqueRanks.has(r + 2) && uniqueRanks.has(r + 3)) score += 0.08;
  }
  return Math.min(1, score);
}

export function choosePokerBotAction(
  state: PokerState,
  difficulty: AiDifficulty = 'medium',
  rng: () => number = Math.random
): PokerAction {
  const player = state.players[state.activeIndex];
  if (!player || player.folded || player.allIn || state.street === 'showdown')
    return { type: 'fold' };
  const strength =
    state.street === 'preflop' ? preflopStrength(player.cards) : postflopStrength(state, player);
  const toCall = Math.max(0, state.currentBet - player.bet);
  const maxRaiseTo = player.bet + player.chips;

  const tryRaise = (mult: number): PokerAction => {
    const to = Math.min(maxRaiseTo, state.currentBet + state.minRaise * mult);
    return to > state.currentBet ? { type: 'raise', to } : { type: 'call' };
  };

  if (difficulty === 'easy' && rng() < 0.18) {
    return toCall === 0 ? { type: 'check' } : { type: 'call' };
  }

  const raiseAbove = difficulty === 'hard' ? 0.72 : difficulty === 'medium' ? 0.8 : 0.88;
  const foldBelow = difficulty === 'hard' ? 0.28 : difficulty === 'medium' ? 0.36 : 0.3;

  if (toCall === 0) {
    return strength >= raiseAbove ? tryRaise(strength > 0.9 ? 3 : 2) : { type: 'check' };
  }
  if (strength >= raiseAbove) return tryRaise(strength > 0.9 ? 3 : 2);
  if (strength < foldBelow) return { type: 'fold' };
  return { type: 'call' };
}

export function pokerHandLabel(cards: PlayingCardData[]): string {
  const value = evaluateBestHand(cards);
  return value.name;
}

export { rankLabel };
