import { describe, expect, it } from 'vitest';
import {
  HOME_STEP,
  LUDO_MAIN_TRACK,
  LUDO_SAFE_INDICES,
  applyLudoMove,
  applyLudoRoll,
  chooseLudoAiMove,
  createInitialLudoState,
  getGlobalTrackIndex,
  getLegalTokenIds,
  getObviousTokenId,
  getTokenCoord,
} from './ludoEngine';

describe('Ludo engine', () => {
  it('defines a closed 52-square outer track with unique cells', () => {
    expect(LUDO_MAIN_TRACK).toHaveLength(52);
    const unique = new Set(LUDO_MAIN_TRACK.map((c) => `${c.row},${c.col}`));
    expect(unique.size).toBe(52);
    // Start of red (6,1) sits adjacent to last cell (6,0)
    expect(LUDO_MAIN_TRACK[0]).toEqual({ row: 6, col: 1 });
    expect(LUDO_MAIN_TRACK[51]).toEqual({ row: 6, col: 0 });
  });

  it('requires a 6 to leave the yard and grants bonus roll on 6', () => {
    const s0 = createInitialLudoState({ playerCount: 2 });
    const s1 = applyLudoRoll(s0, 3);
    // No legal moves, turn passes to player 2 (yellow)
    expect(s1.activeIndex).toBe(1);
    expect(s1.phase).toBe('roll');

    const s2 = applyLudoRoll(s1, 6);
    expect(s2.phase).toBe('move');
    expect(s2.selectableTokenIds).toEqual([0, 1, 2, 3]);

    const s3 = applyLudoMove(s2, 0);
    expect(s3.players[1].tokens[0].step).toBe(0);
    // Bonus roll keeps active player at index 1
    expect(s3.activeIndex).toBe(1);
    expect(s3.phase).toBe('roll');
  });

  it('captures an unprotected enemy token and blocks capture on safe squares', () => {
    const base = createInitialLudoState({ playerCount: 2 });
    // Put Red token 0 at step 1 (global 1), Yellow token 0 at step 26 (global 0 — safe start!)
    base.players[0].tokens[0].step = 1;
    base.players[1].tokens[0].step = 26;
    base.activeIndex = 1;
    // Moving Yellow from global 0 by 1 lands on global 1 (Red token 0, NOT safe!)
    const rolled = applyLudoRoll(base, 1);
    expect(rolled.selectableTokenIds).toContain(0);
    const afterCap = applyLudoMove(rolled, 0);
    expect(afterCap.players[0].tokens[0].step).toBe(-1); // sent back to yard!
    expect(afterCap.lastEvent?.kind).toBe('capture');
    expect(afterCap.activeIndex).toBe(1); // bonus turn for capture

    // Safe square protection check
    expect(LUDO_SAFE_INDICES.has(8)).toBe(true);
    const safeState = createInitialLudoState({ playerCount: 2 });
    safeState.players[0].tokens[0].step = 8; // global 8 (star safe!)
    safeState.players[1].tokens[0].step = 32; // global (26+32)%52 = 6 -> +2 = 8
    safeState.activeIndex = 1;
    const safeRolled = applyLudoRoll(safeState, 2);
    const afterSafe = applyLudoMove(safeRolled, 0);
    expect(afterSafe.players[0].tokens[0].step).toBe(8); // safe! NOT captured
  });

  it('prevents capturing a teammate in 2v2 team mode', () => {
    const team = createInitialLudoState({ teamMode: true });
    // Red (team 0) and Yellow (team 0)
    team.players[0].tokens[0].step = 28; // global 28
    team.players[2].tokens[0].step = 0; // global 26
    team.activeIndex = 2;
    const rolled = applyLudoRoll(team, 2);
    const after = applyLudoMove(rolled, 0);
    expect(after.players[0].tokens[0].step).toBe(28); // teammate untouched
  });

  it('forfeits turn on triple 6', () => {
    let s = createInitialLudoState({ playerCount: 2, tripleSixForfeit: true });
    s.players[0].tokens[0].step = 0;
    s = applyLudoRoll(s, 6);
    s = applyLudoMove(s, 0);
    s = applyLudoRoll(s, 6);
    s = applyLudoMove(s, 0);
    s = applyLudoRoll(s, 6); // third consecutive 6!
    expect(s.activeIndex).toBe(1);
    expect(s.lastEvent?.kind).toBe('forfeit');
  });

  it('requires exact roll to enter home and triggers win condition', () => {
    const s = createInitialLudoState({ playerCount: 2 });
    s.players[0].tokens[0].step = HOME_STEP;
    s.players[0].tokens[1].step = HOME_STEP;
    s.players[0].tokens[2].step = HOME_STEP;
    s.players[0].tokens[3].step = HOME_STEP - 2;

    expect(getLegalTokenIds(s.players[0], 3)).toEqual([]); // overshoots!
    expect(getLegalTokenIds(s.players[0], 2)).toEqual([3]);

    const rolled = applyLudoRoll(s, 2);
    const finished = applyLudoMove(rolled, 3);
    expect(finished.phase).toBe('finished');
    expect(finished.winnerColors).toEqual(['red']);
  });

  it('AI prefers winning/capturing move and maps global track coords accurately', () => {
    const s = createInitialLudoState({ playerCount: 2 });
    s.players[0].tokens[0].step = 5;
    s.players[0].tokens[1].step = HOME_STEP - 4;
    const rolled = applyLudoRoll(s, 4);
    expect(chooseLudoAiMove(rolled, 'hard')).toBe(1); // finishes token 1!

    expect(getGlobalTrackIndex('yellow', 0)).toBe(26);
    expect(getGlobalTrackIndex('blue', 13)).toBe(0);
    expect(getTokenCoord({ id: 0, color: 'red', step: 51 })).toEqual({ row: 7, col: 1 });
  });

  it('flags the obvious move: single legal token, stacked tokens, or all-yard six', () => {
    // Single legal token (others already home) → obvious, text says auto-moving
    const single = createInitialLudoState({ playerCount: 2 });
    single.players[0].tokens[0].step = 10;
    single.players[0].tokens[1].step = HOME_STEP;
    single.players[0].tokens[2].step = HOME_STEP;
    single.players[0].tokens[3].step = HOME_STEP;
    const rolledSingle = applyLudoRoll(single, 3);
    expect(rolledSingle.selectableTokenIds).toEqual([0]);
    expect(getObviousTokenId(rolledSingle)).toBe(0);
    expect(rolledSingle.lastEvent?.text).toContain('Auto-moving');

    // Two tokens stacked on the same step → either pick is identical → obvious
    const stacked = createInitialLudoState({ playerCount: 2 });
    stacked.players[0].tokens[0].step = 10;
    stacked.players[0].tokens[1].step = 10;
    stacked.players[0].tokens[2].step = HOME_STEP;
    stacked.players[0].tokens[3].step = HOME_STEP;
    const rolledStacked = applyLudoRoll(stacked, 2);
    expect(rolledStacked.selectableTokenIds).toEqual([0, 1]);
    expect(getObviousTokenId(rolledStacked)).toBe(0);

    // All four in the yard + a six → every pick enters the board identically
    const yard = createInitialLudoState({ playerCount: 2 });
    const rolledSix = applyLudoRoll(yard, 6);
    expect(getObviousTokenId(rolledSix)).toBe(0);
  });

  it('keeps real choices manual: distinct legal steps are not obvious', () => {
    const s = createInitialLudoState({ playerCount: 2 });
    s.players[0].tokens[0].step = 10;
    s.players[0].tokens[1].step = 20;
    s.players[0].tokens[2].step = HOME_STEP;
    s.players[0].tokens[3].step = HOME_STEP;
    const rolled = applyLudoRoll(s, 2);
    expect(rolled.selectableTokenIds).toEqual([0, 1]);
    expect(getObviousTokenId(rolled)).toBeNull();
    expect(rolled.lastEvent?.text).toContain('Choose a token');

    // Not in move phase → never obvious
    expect(getObviousTokenId(createInitialLudoState({ playerCount: 2 }))).toBeNull();
  });
});
