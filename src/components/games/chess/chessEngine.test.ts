import { describe, expect, it } from 'vitest';
import {
  applyChessMove,
  chooseChessAiMove,
  createInitialChessState,
  getLegalMoves,
  squareToCoord,
  undoChessMove,
  type ChessState,
} from './chessEngine';

function playSanSequence(state: ChessState, pairs: Array<[string, string]>): ChessState {
  let s = state;
  for (const [fromSq, toSq] of pairs) {
    const from = squareToCoord(fromSq)!;
    const to = squareToCoord(toSq)!;
    s = applyChessMove(s, { from, to });
  }
  return s;
}

describe('Chess engine', () => {
  it('generates 20 legal opening moves for White', () => {
    const s = createInitialChessState();
    expect(getLegalMoves(s)).toHaveLength(20);
  });

  it('detects Fool’s Mate checkmate accurately', () => {
    let s = createInitialChessState();
    s = playSanSequence(s, [
      ['f2', 'f3'],
      ['e7', 'e5'],
      ['g2', 'g4'],
      ['d8', 'h4'],
    ]);
    expect(s.status).toBe('checkmate');
    expect(s.winner).toBe('b');
    expect(s.history[s.history.length - 1].san).toBe('Qh4#');
  });

  it('supports kingside castling when path is clear and unattacked', () => {
    let s = createInitialChessState();
    s = playSanSequence(s, [
      ['e2', 'e4'],
      ['e7', 'e5'],
      ['g1', 'f3'],
      ['b8', 'c6'],
      ['f1', 'c4'],
      ['g8', 'f6'],
    ]);
    const e1Moves = getLegalMoves(s, squareToCoord('e1')!);
    expect(e1Moves.some((m) => m.isCastle === 'kingside')).toBe(true);
    const castled = applyChessMove(s, {
      from: squareToCoord('e1')!,
      to: squareToCoord('g1')!,
    });
    expect(castled.board[7][6]?.type).toBe('k');
    expect(castled.board[7][5]?.type).toBe('r');
    expect(castled.history[castled.history.length - 1].san).toBe('O-O');
  });

  it('supports en passant capture', () => {
    let s = createInitialChessState();
    s = playSanSequence(s, [
      ['e2', 'e4'],
      ['a7', 'a6'],
      ['e4', 'e5'],
      ['d7', 'd5'],
    ]);
    expect(s.enPassant).toEqual(squareToCoord('d6'));
    const afterEp = applyChessMove(s, {
      from: squareToCoord('e5')!,
      to: squareToCoord('d6')!,
    });
    expect(afterEp.board[squareToCoord('d6')!.r][squareToCoord('d6')!.c]?.color).toBe('w');
    expect(afterEp.board[squareToCoord('d5')!.r][squareToCoord('d5')!.c]).toBeNull();
  });

  it('supports pawn promotion and undo', () => {
    const s = createInitialChessState();
    s.board = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => null));
    s.board[7][4] = { color: 'w', type: 'k' };
    s.board[0][7] = { color: 'b', type: 'k' };
    s.board[1][0] = { color: 'w', type: 'p' };
    const promo = applyChessMove(s, {
      from: squareToCoord('a7')!,
      to: squareToCoord('a8')!,
      promotion: 'q',
    });
    expect(promo.board[0][0]).toEqual({ color: 'w', type: 'q' });
    expect(promo.history[0].san).toContain('=Q');

    const undone = undoChessMove(promo, 1);
    expect(undone.board[1][0]).toEqual({ color: 'w', type: 'p' });
    expect(undone.board[0][0]).toBeNull();
  });

  it('AI picks a legal move quickly', () => {
    const s = createInitialChessState();
    const move = chooseChessAiMove(s, 'medium');
    expect(move).not.toBeNull();
    const next = applyChessMove(s, move!);
    expect(next.turn).toBe('b');
  });
});
