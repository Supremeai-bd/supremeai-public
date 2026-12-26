import { describe, expect, it } from 'vitest';
import {
  TEEN_PATTI_BOOT,
  applyTeenPattiAction,
  chooseTeenPattiBotAction,
  compareTeenPattiHands,
  createTeenPattiHand,
  evaluateTeenPattiHand,
  type TeenPattiState,
} from './teenPattiEngine';
import type { PlayingCardData } from '../cards';

const card = (suit: PlayingCardData['suit'], rank: number): PlayingCardData => ({ suit, rank });

const CONFIGS = [
  { name: 'You', isBot: false },
  { name: 'Astra AI', isBot: true },
  { name: 'Nova AI', isBot: true },
  { name: 'Atlas AI', isBot: true },
];

function freshHand(): TeenPattiState {
  return createTeenPattiHand({ configs: CONFIGS, dealerIndex: 3, handNumber: 1 });
}

describe('Teen Patti hand evaluation', () => {
  it('orders trio > straight flush > flush > straight > pair > high', () => {
    const trio = evaluateTeenPattiHand([card('spades', 14), card('hearts', 14), card('clubs', 14)]);
    const straightFlush = evaluateTeenPattiHand([
      card('hearts', 9),
      card('hearts', 8),
      card('hearts', 7),
    ]);
    const flush = evaluateTeenPattiHand([card('clubs', 14), card('clubs', 11), card('clubs', 5)]);
    const straight = evaluateTeenPattiHand([
      card('spades', 12),
      card('hearts', 11),
      card('clubs', 10),
    ]);
    const pair = evaluateTeenPattiHand([card('spades', 13), card('hearts', 13), card('clubs', 2)]);
    const high = evaluateTeenPattiHand([card('spades', 14), card('hearts', 11), card('clubs', 5)]);

    expect(compareTeenPattiHands(trio, straightFlush)).toBeGreaterThan(0);
    expect(compareTeenPattiHands(straightFlush, flush)).toBeGreaterThan(0);
    expect(compareTeenPattiHands(flush, straight)).toBeGreaterThan(0);
    expect(compareTeenPattiHands(straight, pair)).toBeGreaterThan(0);
    expect(compareTeenPattiHands(pair, high)).toBeGreaterThan(0);
  });

  it('ranks A-2-3 above K-Q-J but below A-K-Q, and breaks pair ties by kicker', () => {
    const a23 = evaluateTeenPattiHand([card('spades', 14), card('hearts', 2), card('clubs', 3)]);
    const kqj = evaluateTeenPattiHand([card('spades', 13), card('hearts', 12), card('clubs', 11)]);
    const akq = evaluateTeenPattiHand([card('spades', 14), card('hearts', 13), card('clubs', 12)]);
    expect(compareTeenPattiHands(a23, kqj)).toBeGreaterThan(0);
    expect(compareTeenPattiHands(akq, a23)).toBeGreaterThan(0);

    const pairKingsAceKicker = evaluateTeenPattiHand([
      card('spades', 13),
      card('hearts', 13),
      card('clubs', 14),
    ]);
    const pairKingsTwoKicker = evaluateTeenPattiHand([
      card('diamonds', 13),
      card('clubs', 13),
      card('spades', 2),
    ]);
    expect(compareTeenPattiHands(pairKingsAceKicker, pairKingsTwoKicker)).toBeGreaterThan(0);
  });
});

describe('Teen Patti flow', () => {
  it('deals 3 cards each after boot deduction', () => {
    const s = freshHand();
    expect(s.players).toHaveLength(4);
    expect(s.players.every((p) => p.cards.length === 3)).toBe(true);
    expect(s.pot).toBe(TEEN_PATTI_BOOT * 4);
    expect(s.players[0].chips).toBe(1000 - TEEN_PATTI_BOOT);
    expect(s.activeIndex).toBe(0);
  });

  it('blind chaal costs the stake and advances; see flips seen without advancing', () => {
    const s0 = freshHand();
    const s1 = applyTeenPattiAction(s0, { type: 'blind' });
    expect(s1.players[0].bet).toBe(TEEN_PATTI_BOOT * 2);
    expect(s1.pot).toBe(TEEN_PATTI_BOOT * 5);
    expect(s1.activeIndex).toBe(1);

    const s2 = applyTeenPattiAction(s1, { type: 'see' });
    expect(s2.players[1].seen).toBe(true);
    expect(s2.activeIndex).toBe(1);

    const s3 = applyTeenPattiAction(s2, { type: 'chaal' });
    expect(s3.players[1].bet).toBe(TEEN_PATTI_BOOT * 3); // boot + seen chaal 2x
    expect(s3.stake).toBe(TEEN_PATTI_BOOT * 2);
    expect(s3.activeIndex).toBe(2);
  });

  it('last player standing wins the pot when everyone packs', () => {
    let s = freshHand();
    s = applyTeenPattiAction(s, { type: 'pack' });
    s = applyTeenPattiAction(s, { type: 'pack' });
    s = applyTeenPattiAction(s, { type: 'pack' });
    expect(s.phase).toBe('showdown');
    expect(s.winnerIds).toEqual([3]);
    expect(s.players[3].chips).toBe(1000 - TEEN_PATTI_BOOT + TEEN_PATTI_BOOT * 4);
    expect(s.pot).toBe(0);
  });

  it('show compares hands and pays the strongest', () => {
    const s0 = freshHand();
    s0.players[0].cards = [card('spades', 14), card('hearts', 14), card('clubs', 14)]; // trio
    s0.players[1].cards = [card('spades', 13), card('hearts', 13), card('clubs', 13)]; // trio K
    s0.players[2].folded = true;
    s0.players[3].folded = true;
    const seen = applyTeenPattiAction(s0, { type: 'see' });
    const shown = applyTeenPattiAction(seen, { type: 'show' });
    expect(shown.phase).toBe('showdown');
    expect(shown.winnerIds).toEqual([0]);
  });

  it('bot sees strong hands and packs weak seen hands', () => {
    const s = freshHand();
    s.players[0].cards = [card('spades', 14), card('hearts', 14), card('clubs', 14)];
    expect(chooseTeenPattiBotAction(s, 'hard', () => 0.9)).toEqual({ type: 'see' });

    const weak = freshHand();
    weak.players[0].cards = [card('spades', 6), card('hearts', 4), card('clubs', 2)];
    weak.players[0].seen = true;
    expect(chooseTeenPattiBotAction(weak, 'hard', () => 0.9)).toEqual({ type: 'pack' });
  });
});
