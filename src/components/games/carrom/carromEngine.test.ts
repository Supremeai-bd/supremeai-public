import { describe, expect, it } from 'vitest';
import {
  BOARD_SIZE,
  CARROM_POCKETS,
  PLAY_MAX,
  PLAY_MIN,
  chooseCarromAiShot,
  computeAimPreview,
  createInitialCarromState,
  fireStriker,
  setStrikerPosition,
  stepCarromPhysics,
} from './carromEngine';

describe('Carrom physics engine', () => {
  it('initializes 9 white coins, 9 black coins, 1 queen, and 1 striker', () => {
    const state = createInitialCarromState({ fourPlayer: false });
    expect(state.coins.filter((c) => c.kind === 'white')).toHaveLength(9);
    expect(state.coins.filter((c) => c.kind === 'black')).toHaveLength(9);
    expect(state.coins.filter((c) => c.kind === 'queen')).toHaveLength(1);
    expect(state.coins.filter((c) => c.kind === 'striker')).toHaveLength(1);
    expect(state.phase).toBe('aim');
    expect(CARROM_POCKETS).toHaveLength(4);
  });

  it('moves striker along baseline and keeps coins inside walls after high-power shot', () => {
    let state = createInitialCarromState({ fourPlayer: false });
    state = setStrikerPosition(state, 0.25);
    const strikerBefore = state.coins.find((c) => c.kind === 'striker')!;
    expect(strikerBefore.x).toBeLessThan(BOARD_SIZE / 2);

    state = fireStriker(state, -Math.PI / 2, 1.0);
    expect(state.phase).toBe('moving');

    for (let i = 0; i < 400 && state.phase === 'moving'; i++) {
      const res = stepCarromPhysics(state, 1 / 60);
      state = res.state;
      for (const c of state.coins) {
        if (c.pocketed) continue;
        expect(c.x).toBeGreaterThanOrEqual(PLAY_MIN);
        expect(c.x).toBeLessThanOrEqual(PLAY_MAX);
        expect(c.y).toBeGreaterThanOrEqual(PLAY_MIN);
        expect(c.y).toBeLessThanOrEqual(PLAY_MAX);
      }
    }
    // Eventually friction settles all pieces and returns to aim phase
    expect(state.phase).toBe('aim');
  });

  it('detects foul when striker enters a corner pocket and passes turn', () => {
    let state = createInitialCarromState({ fourPlayer: false });
    // Clear coins so striker has an unobstructed line to top-right pocket
    state.coins = state.coins.map((c) =>
      c.kind === 'striker' ? c : { ...c, pocketed: c.kind === 'black' ? false : true }
    );
    // Keep one black far away so game doesn't finish immediately, and one white already pocketed
    state.pocketedWhite = 1;
    const oneWhite = state.coins.find((c) => c.kind === 'white')!;
    oneWhite.pocketed = true;
    const oneBlack = state.coins.find((c) => c.kind === 'black')!;
    oneBlack.x = 200;
    oneBlack.y = 200;

    state = setStrikerPosition(state, 0.5);
    const striker = state.coins.find((c) => c.kind === 'striker')!;
    const pocket = CARROM_POCKETS[1]; // top-right
    const angle = Math.atan2(pocket.y - striker.y, pocket.x - striker.x);

    state = fireStriker(state, angle, 0.9);
    let sawFoul = false;
    for (let i = 0; i < 300 && state.phase === 'moving'; i++) {
      const res = stepCarromPhysics(state, 1 / 60);
      if (res.events.some((e) => e.kind === 'foul')) sawFoul = true;
      state = res.state;
    }
    expect(sawFoul).toBe(true);
    expect(state.activeSeatIdx).toBe(1); // turn passed to opponent
  });

  it('computes aim preview hits and produces valid AI shots', () => {
    const state = createInitialCarromState({ fourPlayer: false });
    const striker = state.coins.find((c) => c.kind === 'striker')!;
    const preview = computeAimPreview(state.coins, striker.x, striker.y, -Math.PI / 2);
    expect(preview.targetCoin).not.toBeNull();
    expect(preview.targetDirY).toBeDefined();

    const shot = chooseCarromAiShot(state, 'hard');
    expect(shot.posT).toBeGreaterThanOrEqual(0);
    expect(shot.posT).toBeLessThanOrEqual(1);
    expect(shot.power).toBeGreaterThan(0.1);
    expect(shot.power).toBeLessThanOrEqual(1);
  });
});
