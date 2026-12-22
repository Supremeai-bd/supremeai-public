import type { AiDifficulty } from '../types';

export type ChessColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface ChessPiece {
  color: ChessColor;
  type: PieceType;
}

export interface ChessCoord {
  r: number; // 0 = rank 8 (top), 7 = rank 1 (bottom)
  c: number; // 0 = file a, 7 = file h
}

export interface ChessMove {
  from: ChessCoord;
  to: ChessCoord;
  promotion?: Exclude<PieceType, 'p' | 'k'>;
  isCastle?: 'kingside' | 'queenside';
  isEnPassant?: boolean;
  captured?: ChessPiece;
}

export interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

export interface ChessHistoryItem {
  san: string;
  color: ChessColor;
  move: ChessMove;
  fromSq: string;
  toSq: string;
}

export interface ChessState {
  board: Array<Array<ChessPiece | null>>;
  turn: ChessColor;
  castling: CastlingRights;
  enPassant: ChessCoord | null;
  halfMoveClock: number;
  fullMoveNumber: number;
  lastMove: { from: ChessCoord; to: ChessCoord } | null;
  status:
    | 'playing'
    | 'check'
    | 'checkmate'
    | 'stalemate'
    | 'draw_insufficient'
    | 'draw_fifty'
    | 'draw_repetition';
  winner: ChessColor | null;
  history: ChessHistoryItem[];
  capturedByWhite: PieceType[];
  capturedByBlack: PieceType[];
  positionCounts: Record<string, number>;
  snapshots: Array<Omit<ChessState, 'snapshots'>>;
}

const FILES = 'abcdefgh';

export function coordToSquare(c: ChessCoord): string {
  return `${FILES[c.c]}${8 - c.r}`;
}

export function squareToCoord(sq: string): ChessCoord | null {
  if (sq.length !== 2) return null;
  const c = FILES.indexOf(sq[0]);
  const rank = Number(sq[1]);
  if (c < 0 || c > 7 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return { r: 8 - rank, c };
}

export function oppositeColor(color: ChessColor): ChessColor {
  return color === 'w' ? 'b' : 'w';
}

function cloneBoard(board: Array<Array<ChessPiece | null>>): Array<Array<ChessPiece | null>> {
  return board.map((row) => row.map((p) => (p ? { ...p } : null)));
}

function positionKey(
  board: Array<Array<ChessPiece | null>>,
  turn: ChessColor,
  castling: CastlingRights,
  enPassant: ChessCoord | null
): string {
  let s = '';
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) empty++;
      else {
        if (empty) {
          s += empty;
          empty = 0;
        }
        s += p.color === 'w' ? p.type.toUpperCase() : p.type;
      }
    }
    if (empty) s += empty;
    if (r < 7) s += '/';
  }
  const castleStr =
    `${castling.wK ? 'K' : ''}${castling.wQ ? 'Q' : ''}${castling.bK ? 'k' : ''}${castling.bQ ? 'q' : ''}` ||
    '-';
  const epStr = enPassant ? coordToSquare(enPassant) : '-';
  return `${s} ${turn} ${castleStr} ${epStr}`;
}

export function createInitialChessState(): ChessState {
  const backRank: PieceType[] = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  const board: Array<Array<ChessPiece | null>> = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => null)
  );
  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: 'b', type: backRank[c] };
    board[1][c] = { color: 'b', type: 'p' };
    board[6][c] = { color: 'w', type: 'p' };
    board[7][c] = { color: 'w', type: backRank[c] };
  }
  const castling: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };
  const key = positionKey(board, 'w', castling, null);
  return {
    board,
    turn: 'w',
    castling,
    enPassant: null,
    halfMoveClock: 0,
    fullMoveNumber: 1,
    lastMove: null,
    status: 'playing',
    winner: null,
    history: [],
    capturedByWhite: [],
    capturedByBlack: [],
    positionCounts: { [key]: 1 },
    snapshots: [],
  };
}

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

const KNIGHT_DELTAS: readonly [number, number][] = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];

function pushStepMove(
  board: Array<Array<ChessPiece | null>>,
  from: ChessCoord,
  nr: number,
  nc: number,
  opp: ChessColor,
  moves: ChessMove[]
): void {
  if (!inBounds(nr, nc)) return;
  const target = board[nr][nc];
  if (!target || target.color === opp) {
    moves.push({ from, to: { r: nr, c: nc }, captured: target || undefined });
  }
}

export function findKing(
  board: Array<Array<ChessPiece | null>>,
  color: ChessColor
): ChessCoord | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') return { r, c };
    }
  }
  return null;
}

export function isSquareAttacked(
  board: Array<Array<ChessPiece | null>>,
  target: ChessCoord,
  byColor: ChessColor
): boolean {
  const { r, c } = target;
  // Pawns
  const pawnRow = byColor === 'w' ? r + 1 : r - 1;
  if (inBounds(pawnRow, c - 1)) {
    const p = board[pawnRow][c - 1];
    if (p && p.color === byColor && p.type === 'p') return true;
  }
  if (inBounds(pawnRow, c + 1)) {
    const p = board[pawnRow][c + 1];
    if (p && p.color === byColor && p.type === 'p') return true;
  }

  // Knights
  for (const [dr, dc] of KNIGHT_DELTAS) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p && p.color === byColor && p.type === 'n') return true;
    }
  }

  // King
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc)) {
        const p = board[nr][nc];
        if (p && p.color === byColor && p.type === 'k') return true;
      }
    }
  }

  // Rook / Queen orthogonal rays
  const ortho = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [dr, dc] of ortho) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // Bishop / Queen diagonal rays
  const diag = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [dr, dc] of diag) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

export function isInCheck(board: Array<Array<ChessPiece | null>>, color: ChessColor): boolean {
  const k = findKing(board, color);
  if (!k) return false;
  return isSquareAttacked(board, k, oppositeColor(color));
}

function generatePseudoMoves(
  state: Pick<ChessState, 'board' | 'turn' | 'castling' | 'enPassant'>,
  onlyFrom?: ChessCoord
): ChessMove[] {
  const moves: ChessMove[] = [];
  const { board, turn, castling, enPassant } = state;
  const opp = oppositeColor(turn);

  const pushPawnMove = (
    from: ChessCoord,
    to: ChessCoord,
    captured?: ChessPiece,
    isEnPassant?: boolean
  ) => {
    const promoRow = turn === 'w' ? 0 : 7;
    if (to.r === promoRow) {
      for (const promo of ['q', 'r', 'b', 'n'] as const) {
        moves.push({ from, to, promotion: promo, captured, isEnPassant });
      }
    } else {
      moves.push({ from, to, captured, isEnPassant });
    }
  };

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (onlyFrom && (onlyFrom.r !== r || onlyFrom.c !== c)) continue;
      const p = board[r][c];
      if (!p || p.color !== turn) continue;
      const from = { r, c };

      if (p.type === 'p') {
        const dir = turn === 'w' ? -1 : 1;
        const startRow = turn === 'w' ? 6 : 1;
        const nr = r + dir;
        if (inBounds(nr, c) && !board[nr][c]) {
          pushPawnMove(from, { r: nr, c });
          const nr2 = r + dir * 2;
          if (r === startRow && inBounds(nr2, c) && !board[nr2][c]) {
            moves.push({ from, to: { r: nr2, c } });
          }
        }
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (target && target.color === opp) {
            pushPawnMove(from, { r: nr, c: nc }, target);
          } else if (enPassant && enPassant.r === nr && enPassant.c === nc) {
            const epPawn = board[r][nc];
            if (epPawn && epPawn.color === opp && epPawn.type === 'p') {
              pushPawnMove(from, { r: nr, c: nc }, epPawn, true);
            }
          }
        }
      } else if (p.type === 'n') {
        for (const [dr, dc] of KNIGHT_DELTAS) {
          pushStepMove(board, from, r + dr, c + dc, opp, moves);
        }
      } else if (p.type === 'b' || p.type === 'r' || p.type === 'q') {
        const dirs: number[][] = [];
        if (p.type === 'b' || p.type === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (p.type === 'r' || p.type === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBounds(nr, nc)) {
            const target = board[nr][nc];
            if (!target) {
              moves.push({ from, to: { r: nr, c: nc } });
            } else {
              if (target.color === opp) {
                moves.push({ from, to: { r: nr, c: nc }, captured: target });
              }
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (p.type === 'k') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            pushStepMove(board, from, r + dr, c + dc, opp, moves);
          }
        }
        // Castling
        const homeRow = turn === 'w' ? 7 : 0;
        if (r === homeRow && c === 4 && !isSquareAttacked(board, from, opp)) {
          const canK = turn === 'w' ? castling.wK : castling.bK;
          const canQ = turn === 'w' ? castling.wQ : castling.bQ;
          if (
            canK &&
            !board[homeRow][5] &&
            !board[homeRow][6] &&
            board[homeRow][7]?.type === 'r' &&
            board[homeRow][7]?.color === turn &&
            !isSquareAttacked(board, { r: homeRow, c: 5 }, opp) &&
            !isSquareAttacked(board, { r: homeRow, c: 6 }, opp)
          ) {
            moves.push({ from, to: { r: homeRow, c: 6 }, isCastle: 'kingside' });
          }
          if (
            canQ &&
            !board[homeRow][3] &&
            !board[homeRow][2] &&
            !board[homeRow][1] &&
            board[homeRow][0]?.type === 'r' &&
            board[homeRow][0]?.color === turn &&
            !isSquareAttacked(board, { r: homeRow, c: 3 }, opp) &&
            !isSquareAttacked(board, { r: homeRow, c: 2 }, opp)
          ) {
            moves.push({ from, to: { r: homeRow, c: 2 }, isCastle: 'queenside' });
          }
        }
      }
    }
  }
  return moves;
}

function applyRawMove(
  board: Array<Array<ChessPiece | null>>,
  move: ChessMove
): Array<Array<ChessPiece | null>> {
  const next = cloneBoard(board);
  const piece = next[move.from.r][move.from.c];
  if (!piece) return next;
  next[move.from.r][move.from.c] = null;

  if (move.isEnPassant) {
    next[move.from.r][move.to.c] = null;
  }

  if (move.isCastle === 'kingside') {
    const row = move.from.r;
    next[row][5] = next[row][7];
    next[row][7] = null;
  } else if (move.isCastle === 'queenside') {
    const row = move.from.r;
    next[row][3] = next[row][0];
    next[row][0] = null;
  }

  next[move.to.r][move.to.c] = move.promotion
    ? { color: piece.color, type: move.promotion }
    : piece;
  return next;
}

export function getLegalMoves(
  state: Pick<ChessState, 'board' | 'turn' | 'castling' | 'enPassant'>,
  onlyFrom?: ChessCoord
): ChessMove[] {
  const pseudo = generatePseudoMoves(state, onlyFrom);
  return pseudo.filter((m) => {
    const nextBoard = applyRawMove(state.board, m);
    return !isInCheck(nextBoard, state.turn);
  });
}

function isInsufficientMaterial(board: Array<Array<ChessPiece | null>>): boolean {
  const minors: Array<{ type: PieceType; color: ChessColor; sqColor: number }> = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.type === 'k') continue;
      if (p.type === 'p' || p.type === 'r' || p.type === 'q') return false;
      minors.push({ type: p.type, color: p.color, sqColor: (r + c) % 2 });
    }
  }
  if (minors.length <= 1) return true;
  if (
    minors.length === 2 &&
    minors.every((m) => m.type === 'b') &&
    minors[0].sqColor === minors[1].sqColor
  ) {
    return true;
  }
  return false;
}

function buildSan(
  state: ChessState,
  move: ChessMove,
  allLegal: ChessMove[],
  nextStatus: ChessState['status']
): string {
  if (move.isCastle === 'kingside') {
    return `O-O${nextStatus === 'checkmate' ? '#' : nextStatus === 'check' ? '+' : ''}`;
  }
  if (move.isCastle === 'queenside') {
    return `O-O-O${nextStatus === 'checkmate' ? '#' : nextStatus === 'check' ? '+' : ''}`;
  }
  const piece = state.board[move.from.r][move.from.c]!;
  let san = '';
  if (piece.type === 'p') {
    if (move.captured) san += `${FILES[move.from.c]}x`;
  } else {
    san += piece.type.toUpperCase();
    // Disambiguation
    const rivals = allLegal.filter(
      (m) =>
        m.to.r === move.to.r &&
        m.to.c === move.to.c &&
        (m.from.r !== move.from.r || m.from.c !== move.from.c) &&
        state.board[m.from.r][m.from.c]?.type === piece.type
    );
    if (rivals.length > 0) {
      const sameFile = rivals.some((m) => m.from.c === move.from.c);
      const sameRank = rivals.some((m) => m.from.r === move.from.r);
      if (!sameFile) san += FILES[move.from.c];
      else if (!sameRank) san += String(8 - move.from.r);
      else san += coordToSquare(move.from);
    }
    if (move.captured) san += 'x';
  }
  san += coordToSquare(move.to);
  if (move.promotion) san += `=${move.promotion.toUpperCase()}`;
  if (nextStatus === 'checkmate') san += '#';
  else if (nextStatus === 'check') san += '+';
  return san;
}

export function applyChessMove(state: ChessState, move: ChessMove): ChessState {
  const allLegal = getLegalMoves(state);
  const matching = allLegal.find(
    (m) =>
      m.from.r === move.from.r &&
      m.from.c === move.from.c &&
      m.to.r === move.to.r &&
      m.to.c === move.to.c &&
      (m.promotion || undefined) === (move.promotion || (m.promotion ? 'q' : undefined))
  );
  if (!matching) return state;

  const piece = state.board[matching.from.r][matching.from.c]!;
  const nextBoard = applyRawMove(state.board, matching);
  const nextTurn = oppositeColor(state.turn);

  const castling: CastlingRights = { ...state.castling };
  if (piece.type === 'k') {
    if (piece.color === 'w') {
      castling.wK = false;
      castling.wQ = false;
    } else {
      castling.bK = false;
      castling.bQ = false;
    }
  }
  if (matching.from.r === 7 && matching.from.c === 0) castling.wQ = false;
  if (matching.from.r === 7 && matching.from.c === 7) castling.wK = false;
  if (matching.from.r === 0 && matching.from.c === 0) castling.bQ = false;
  if (matching.from.r === 0 && matching.from.c === 7) castling.bK = false;
  if (matching.to.r === 7 && matching.to.c === 0) castling.wQ = false;
  if (matching.to.r === 7 && matching.to.c === 7) castling.wK = false;
  if (matching.to.r === 0 && matching.to.c === 0) castling.bQ = false;
  if (matching.to.r === 0 && matching.to.c === 7) castling.bK = false;

  let enPassant: ChessCoord | null = null;
  if (piece.type === 'p' && Math.abs(matching.to.r - matching.from.r) === 2) {
    enPassant = { r: (matching.from.r + matching.to.r) / 2, c: matching.from.c };
  }

  const halfMoveClock = piece.type === 'p' || matching.captured ? 0 : state.halfMoveClock + 1;
  const fullMoveNumber = state.turn === 'b' ? state.fullMoveNumber + 1 : state.fullMoveNumber;

  const key = positionKey(nextBoard, nextTurn, castling, enPassant);
  const positionCounts = { ...state.positionCounts, [key]: (state.positionCounts[key] || 0) + 1 };

  const oppLegal = getLegalMoves({ board: nextBoard, turn: nextTurn, castling, enPassant });
  const oppInCheck = isInCheck(nextBoard, nextTurn);

  let status: ChessState['status'] = 'playing';
  let winner: ChessColor | null = null;
  if (oppLegal.length === 0) {
    if (oppInCheck) {
      status = 'checkmate';
      winner = state.turn;
    } else {
      status = 'stalemate';
    }
  } else if (isInsufficientMaterial(nextBoard)) {
    status = 'draw_insufficient';
  } else if (halfMoveClock >= 100) {
    status = 'draw_fifty';
  } else if (positionCounts[key] >= 3) {
    status = 'draw_repetition';
  } else if (oppInCheck) {
    status = 'check';
  }

  const san = buildSan(state, matching, allLegal, status);
  const capturedByWhite = [...state.capturedByWhite];
  const capturedByBlack = [...state.capturedByBlack];
  if (matching.captured) {
    if (state.turn === 'w') capturedByWhite.push(matching.captured.type);
    else capturedByBlack.push(matching.captured.type);
  }

  const { snapshots: prevSnapshots, ...snapshotBody } = state;

  return {
    board: nextBoard,
    turn: nextTurn,
    castling,
    enPassant,
    halfMoveClock,
    fullMoveNumber,
    lastMove: { from: matching.from, to: matching.to },
    status,
    winner,
    history: [
      ...state.history,
      {
        san,
        color: state.turn,
        move: matching,
        fromSq: coordToSquare(matching.from),
        toSq: coordToSquare(matching.to),
      },
    ],
    capturedByWhite,
    capturedByBlack,
    positionCounts,
    snapshots: [...prevSnapshots.slice(-60), snapshotBody],
  };
}

export function undoChessMove(state: ChessState, steps = 1): ChessState {
  if (state.snapshots.length === 0) return state;
  const count = Math.min(steps, state.snapshots.length);
  const idx = state.snapshots.length - count;
  const target = state.snapshots[idx];
  return {
    ...target,
    snapshots: state.snapshots.slice(0, idx),
  };
}

export const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

export function getMaterialDiff(state: ChessState): number {
  let diff = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p || p.type === 'k') continue;
      diff += (p.color === 'w' ? 1 : -1) * (PIECE_VALUES[p.type] / 100);
    }
  }
  return Math.round(diff);
}

// Piece-square tables from White's perspective (flipped vertically for Black)
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10,
  28, 28, 10, 5, 5, 0, 0, 0, 24, 24, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10,
  10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];

const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0,
  -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5,
  -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];

const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
];

const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0,
  0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5,
  5, 0, 0, 0,
];

const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5,
  0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0,
  -10, -20, -10, -10, -5, -5, -10, -10, -20,
];

const PST_KING = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40,
  -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30,
  -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0,
  10, 30, 20,
];

const PST_MAP: Record<PieceType, number[]> = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING,
};

function evaluateBoard(board: Array<Array<ChessPiece | null>>): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const idx = p.color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      const val = PIECE_VALUES[p.type] + PST_MAP[p.type][idx];
      score += p.color === 'w' ? val : -val;
    }
  }
  return score;
}

function scoreMoveOrder(m: ChessMove, board: Array<Array<ChessPiece | null>>): number {
  let s = 0;
  if (m.captured) {
    const attacker = board[m.from.r][m.from.c];
    s += 1000 + PIECE_VALUES[m.captured.type] * 10 - (attacker ? PIECE_VALUES[attacker.type] : 0);
  }
  if (m.promotion) s += 900 + PIECE_VALUES[m.promotion];
  if (m.isCastle) s += 150;
  return s;
}

function alphaBeta(
  board: Array<Array<ChessPiece | null>>,
  turn: ChessColor,
  castling: CastlingRights,
  enPassant: ChessCoord | null,
  depth: number,
  alpha: number,
  beta: number
): number {
  const moves = getLegalMoves({ board, turn, castling, enPassant });
  if (moves.length === 0) {
    if (isInCheck(board, turn)) {
      return turn === 'w' ? -100000 - depth * 100 : 100000 + depth * 100;
    }
    return 0;
  }
  if (depth <= 0) {
    return evaluateBoard(board);
  }

  moves.sort((a, b) => scoreMoveOrder(b, board) - scoreMoveOrder(a, board));

  const maximizing = turn === 'w';
  const nextTurn: ChessColor = maximizing ? 'b' : 'w';
  let best = maximizing ? -Infinity : Infinity;
  for (const m of moves) {
    const nextBoard = applyRawMove(board, m);
    const nextEp =
      board[m.from.r][m.from.c]?.type === 'p' && Math.abs(m.to.r - m.from.r) === 2
        ? { r: (m.from.r + m.to.r) / 2, c: m.from.c }
        : null;
    const val = alphaBeta(nextBoard, nextTurn, castling, nextEp, depth - 1, alpha, beta);
    if (maximizing) {
      if (val > best) best = val;
      if (best > alpha) alpha = best;
    } else {
      if (val < best) best = val;
      if (best < beta) beta = best;
    }
    if (beta <= alpha) break;
  }
  return best;
}

export function chooseChessAiMove(
  state: ChessState,
  difficulty: AiDifficulty = 'medium'
): ChessMove | null {
  const moves = getLegalMoves(state);
  if (moves.length === 0) return null;
  if (difficulty === 'easy' && Math.random() < 0.35) {
    return moves[Math.floor(Math.random() * moves.length)];
  }

  const depth = difficulty === 'easy' ? 1 : difficulty === 'medium' ? 2 : 3;
  const maximizing = state.turn === 'w';
  moves.sort((a, b) => scoreMoveOrder(b, state.board) - scoreMoveOrder(a, state.board));

  let bestMove = moves[0];
  let bestScore = maximizing ? -Infinity : Infinity;
  const noise = difficulty === 'easy' ? 40 : difficulty === 'medium' ? 8 : 0;

  for (const m of moves) {
    const nextBoard = applyRawMove(state.board, m);
    const nextEp =
      state.board[m.from.r][m.from.c]?.type === 'p' && Math.abs(m.to.r - m.from.r) === 2
        ? { r: (m.from.r + m.to.r) / 2, c: m.from.c }
        : null;
    const raw = alphaBeta(
      nextBoard,
      oppositeColor(state.turn),
      state.castling,
      nextEp,
      depth - 1,
      -Infinity,
      Infinity
    );
    const score = raw + (noise ? (Math.random() - 0.5) * noise : 0);
    if ((maximizing && score > bestScore) || (!maximizing && score < bestScore)) {
      bestScore = score;
      bestMove = m;
    }
  }
  return bestMove;
}
