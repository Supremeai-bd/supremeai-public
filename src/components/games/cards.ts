// বাংলা মন্তব্য: Teen Patti ও Poker-এর shared 52-card deck (rank 2–14, 14 = Ace)।
export type CardSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs';

export interface PlayingCardData {
  suit: CardSuit;
  rank: number; // 2..14 (11=J, 12=Q, 13=K, 14=A)
}

export const CARD_SUITS: CardSuit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

export const SUIT_GLYPH: Record<CardSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export function isRedSuit(suit: CardSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export function rankLabel(rank: number): string {
  if (rank === 14) return 'A';
  if (rank === 13) return 'K';
  if (rank === 12) return 'Q';
  if (rank === 11) return 'J';
  return String(rank);
}

function randomUint32(rng?: () => number): number {
  if (rng) return Math.floor(rng() * 0xffffffff);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0];
  }
  return Math.floor(Math.random() * 0xffffffff);
}

export function createDeck(): PlayingCardData[] {
  const deck: PlayingCardData[] = [];
  for (const suit of CARD_SUITS) {
    for (let rank = 2; rank <= 14; rank++) {
      deck.push({ suit, rank });
    }
  }
  return deck;
}

export function shuffleDeck(deck: PlayingCardData[], rng?: () => number): PlayingCardData[] {
  const next = [...deck];
  for (let i = next.length - 1; i > 0; i--) {
    const j = randomUint32(rng) % (i + 1);
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

export function cardKey(card: PlayingCardData): string {
  return `${card.suit}-${card.rank}`;
}

/** বাংলা মন্তব্য: card-game engines-এর shared log append (শেষ 40 entry রাখে)। */
export function pushLog<T extends { log: string[] }>(state: T, message: string): T {
  return { ...state, log: [...state.log.slice(-39), message] };
}

/** বাংলা মন্তব্য: category → tiebreak lexicographic compare (দুই engine shared)। */
export function compareTiebreak(
  aCategory: number,
  aTiebreak: number[],
  bCategory: number,
  bTiebreak: number[]
): number {
  if (aCategory !== bCategory) return aCategory - bCategory;
  const len = Math.max(aTiebreak.length, bTiebreak.length);
  for (let i = 0; i < len; i++) {
    const diff = (aTiebreak[i] ?? 0) - (bTiebreak[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
