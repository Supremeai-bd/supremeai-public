import { describe, expect, it } from 'vitest';
import {
  POKER_BIG_BLIND,
  POKER_SMALL_BLIND,
  applyPokerAction,
  choosePokerBotAction,
  comparePokerHands,
  createPokerHand,
  evaluateBestHand,
  evaluateFive,
  type PokerState,
} from './pokerEngine';
import type { PlayingCardData } from '../cards';

const card = (suit: PlayingCardData['suit'], rank: number): PlayingCardData => ({ suit, rank });

const CONFIGS = [
  { name: 'You', isBot: false },
  { name: 'Astra AI', isBot: true },
  { name: 'Nova AI', isBot: true },
  { name: 'Atlas AI', isBot: true },
];

function freshHand(): PokerState {
  return createPokerHand({ configs: CONFIGS, dealerIndex: 3, handNumber: 1 });
}

describe('Poker hand evaluation', () => {
  it('orders royal > quads > full house > flush > straight > trips > two pair > pair > high', () => {
    const royal = evaluateFive([
      card('spades', 14),
      card('spades', 13),
      card('spades', 12),
      card('spades', 11),
      card('spades', 10),
    ]);
    const quads = evaluateFive([
      card('spades', 9),
      card('hearts', 9),
      card('clubs', 9),
      card('diamonds', 9),
      card('spades', 2),
    ]);
    const boat = evaluateFive([
      card('spades', 12),
      card('hearts', 12),
      card('clubs', 12),
      card('spades', 4),
      card('hearts', 4),
    ]);
    const flush = evaluateFive([
      card('hearts', 14),
      card('hearts', 10),
      card('hearts', 7),
      card('hearts', 5),
      card('hearts', 3),
    ]);
    const straight = evaluateFive([
      card('spades', 9),
      card('hearts', 8),
      card('clubs', 7),
      card('diamonds', 6),
      card('spades', 5),
    ]);
    const trips = evaluateFive([
      card('spades', 11),
      card('hearts', 11),
      card('clubs', 11),
      card('diamonds', 6),
      card('spades', 3),
    ]);
    const twoPair = evaluateFive([
      card('spades', 13),
      card('hearts', 13),
      card('clubs', 8),
      card('diamonds', 8),
      card('spades', 2),
    ]);
    const pair = evaluateFive([
      card('spades', 14),
      card('hearts', 14),
      card('clubs', 9),
      card('diamonds', 7),
      card('spades', 4),
    ]);
    const high = evaluateFive([
      card('spades', 14),
      card('hearts', 12),
      card('clubs', 9),
      card('diamonds', 7),
      card('spades', 4),
    ]);

    const ordered = [royal, quads, boat, flush, straight, trips, twoPair, pair, high];
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(comparePokerHands(ordered[i], ordered[i + 1]), `cat ${8 - i}`).toBeGreaterThan(0);
    }
    expect(royal.name).toBe('Royal flush');
  });

  it('treats the wheel A-2-3-4-5 as the lowest straight and breaks pair ties by kickers', () => {
    const wheel = evaluateFive([
      card('spades', 14),
      card('hearts', 2),
      card('clubs', 3),
      card('diamonds', 4),
      card('spades', 5),
    ]);
    const sixHigh = evaluateFive([
      card('spades', 6),
      card('hearts', 5),
      card('clubs', 4),
      card('diamonds', 3),
      card('spades', 2),
    ]);
    expect(wheel.category).toBe(4);
    expect(comparePokerHands(sixHigh, wheel)).toBeGreaterThan(0);

    const pairAceGoodKicker = evaluateFive([
      card('spades', 14),
      card('hearts', 14),
      card('clubs', 13),
      card('diamonds', 7),
      card('spades', 4),
    ]);
    const pairAceBadKicker = evaluateFive([
      card('diamonds', 14),
      card('clubs', 14),
      card('spades', 12),
      card('hearts', 7),
      card('diamonds', 4),
    ]);
    expect(comparePokerHands(pairAceGoodKicker, pairAceBadKicker)).toBeGreaterThan(0);
  });

  it('finds the best 5 of 7 (flush over pair, board straight plays)', () => {
    const flushDraw = [
      card('hearts', 14),
      card('hearts', 9),
      card('hearts', 7),
      card('hearts', 5),
      card('hearts', 3),
      card('spades', 14),
      card('clubs', 2),
    ];
    expect(evaluateBestHand(flushDraw).category).toBe(5);

    const boardStraight = [
      card('spades', 10),
      card('hearts', 9),
      card('clubs', 8),
      card('diamonds', 7),
      card('spades', 6),
      card('hearts', 2),
      card('clubs', 13),
    ];
    const best = evaluateBestHand(boardStraight);
    expect(best.category).toBe(4);
    expect(best.tiebreak).toEqual([10]);
  });
});

describe('Poker flow', () => {
  it('posts blinds and deals 2 hole cards each', () => {
    const s = freshHand();
    expect(s.street).toBe('preflop');
    expect(s.players.every((p) => p.cards.length === 2)).toBe(true);
    // dealer 3 → SB seat 0, BB seat 1
    expect(s.players[0].bet).toBe(POKER_SMALL_BLIND);
    expect(s.players[1].bet).toBe(POKER_BIG_BLIND);
    expect(s.currentBet).toBe(POKER_BIG_BLIND);
    expect(s.activeIndex).toBe(2);
  });

  it('calls around and advances to the flop with a banked pot', () => {
    let s = freshHand();
    // seats 2,3 act; seat 0 completes SB; seat 1 checks BB option
    s = applyPokerAction(s, { type: 'call' });
    s = applyPokerAction(s, { type: 'call' });
    s = applyPokerAction(s, { type: 'call' });
    expect(s.street).toBe('preflop');
    s = applyPokerAction(s, { type: 'check' });
    expect(s.street).toBe('flop');
    expect(s.community).toHaveLength(3);
    expect(s.pot).toBe(POKER_BIG_BLIND * 4);
    expect(s.currentBet).toBe(0);
  });

  it('a raise resets the action and everyone must respond', () => {
    let s = freshHand();
    s = applyPokerAction(s, { type: 'raise', to: 60 });
    expect(s.currentBet).toBe(60);
    expect(s.minRaise).toBe(40);
    // remaining three must call/fold before the street can advance
    s = applyPokerAction(s, { type: 'call' });
    s = applyPokerAction(s, { type: 'call' });
    expect(s.street).toBe('preflop');
    s = applyPokerAction(s, { type: 'call' });
    expect(s.street).toBe('flop');
    expect(s.pot).toBe(60 * 4);
  });

  it('last standing wins uncontested, showdown pays the best hand', () => {
    let s = freshHand();
    s = applyPokerAction(s, { type: 'fold' });
    s = applyPokerAction(s, { type: 'fold' });
    s = applyPokerAction(s, { type: 'fold' });
    expect(s.street).toBe('showdown');
    // seats 2, 3, 0 folded — the BB (seat 1) is last standing
    expect(s.winnerIds).toEqual([1]);
    expect(s.lastPot).toBe(POKER_SMALL_BLIND + POKER_BIG_BLIND);

    const show = freshHand();
    // Force a made royal-capable board: give seat 0 the nuts vs seat 1 trash
    show.players[0].cards = [card('spades', 14), card('spades', 13)];
    show.players[1].cards = [card('clubs', 2), card('diamonds', 7)];
    show.players[2].folded = true;
    show.players[3].folded = true;
    show.community = [
      card('spades', 12),
      card('spades', 11),
      card('spades', 10),
      card('hearts', 3),
      card('clubs', 4),
    ];
    show.street = 'river';
    show.players[0].bet = 0;
    show.players[1].bet = 0;
    show.currentBet = 0;
    show.activeIndex = 1;
    const checked = applyPokerAction(show, { type: 'check' });
    const called = applyPokerAction(checked, { type: 'check' });
    expect(called.street).toBe('showdown');
    expect(called.winnerIds).toEqual([0]);
  });

  it('bot folds trash preflop on hard and raises premiums', () => {
    const trash = freshHand();
    trash.players[2].cards = [card('clubs', 2), card('diamonds', 7)];
    trash.activeIndex = 2;
    expect(choosePokerBotAction(trash, 'hard', () => 0.5).type).toBe('fold');

    const premium = freshHand();
    premium.players[2].cards = [card('spades', 14), card('hearts', 14)];
    premium.activeIndex = 2;
    const action = choosePokerBotAction(premium, 'hard', () => 0.5);
    expect(action.type).toBe('raise');
  });
});
