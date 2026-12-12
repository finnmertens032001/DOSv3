/**
 * ============================================================================
 * 3D CHESS — FAST 0x88 LEGAL CHESS ENGINE & PERFT VERIFIER
 * Supports full chess rules: castling, en passant, promotion, check/mate,
 * stalemate, 50-move rule, threefold repetition, and insufficient material.
 * ============================================================================
 */

export type Side = 1 | -1; // 1 = White, -1 = Black

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const W_PAWN = 1;
export const W_KNIGHT = 2;
export const W_BISHOP = 3;
export const W_ROOK = 4;
export const W_QUEEN = 5;
export const W_KING = 6;

export const B_PAWN = -1;
export const B_KNIGHT = -2;
export const B_BISHOP = -3;
export const B_ROOK = -4;
export const B_QUEEN = -5;
export const B_KING = -6;

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

export const FLAG_CAPTURE = 1;
export const FLAG_DOUBLE_PUSH = 2;
export const FLAG_EP = 4;
export const FLAG_CASTLE = 8;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Pack move into a single 32-bit signed integer for zero-GC search & perft
// bits 0..7: from, 8..15: to, 16..19: promo (0,2,3,4,5), 20..23: flags
export function encodeMove(from: number, to: number, promo = 0, flags = 0): number {
  return (from & 0xff) | ((to & 0xff) << 8) | ((promo & 0xf) << 16) | ((flags & 0xf) << 20);
}

export function moveFrom(m: number): number {
  return m & 0xff;
}
export function moveTo(m: number): number {
  return (m >> 8) & 0xff;
}
export function movePromo(m: number): number {
  return (m >> 16) & 0xf;
}
export function moveFlags(m: number): number {
  return (m >> 20) & 0xf;
}

export function sqFromFR(file: number, rank: number): number {
  return (rank << 4) | file;
}
export function fileOf(sq: number): number {
  return sq & 7;
}
export function rankOf(sq: number): number {
  return sq >> 4;
}
export function sqToCoord(sq: number): string {
  return String.fromCharCode(97 + (sq & 7)) + String((sq >> 4) + 1);
}
export function coordToSq(coord: string): number {
  const f = coord.charCodeAt(0) - 97;
  const r = coord.charCodeAt(1) - 49;
  return (r << 4) | f;
}

const KNIGHT_OFFSETS = [-33, -31, -18, -14, 14, 18, 31, 33];
const BISHOP_OFFSETS = [-17, -15, 15, 17];
const ROOK_OFFSETS = [-16, -1, 1, 16];
const QUEEN_OFFSETS = [-17, -16, -15, -1, 1, 15, 16, 17];

// Castling mask indexed by 0x88 square: clearing flags when king/rook moves or rook is captured
const CASTLE_MASK = new Uint8Array(128);
CASTLE_MASK.fill(0xf);
CASTLE_MASK[0x00] = 0xf ^ CASTLE_WQ; // a1
CASTLE_MASK[0x04] = 0xf ^ (CASTLE_WK | CASTLE_WQ); // e1
CASTLE_MASK[0x07] = 0xf ^ CASTLE_WK; // h1
CASTLE_MASK[0x70] = 0xf ^ CASTLE_BQ; // a8
CASTLE_MASK[0x74] = 0xf ^ (CASTLE_BK | CASTLE_BQ); // e8
CASTLE_MASK[0x77] = 0xf ^ CASTLE_BK; // h8

// Deterministic PRNG for Zobrist keys (64-bit split into two 32-bit hashes)
function makeZobristTable(): {
  pieceLo: Uint32Array;
  pieceHi: Uint32Array;
  turnLo: number;
  turnHi: number;
  castleLo: Uint32Array;
  castleHi: Uint32Array;
  epLo: Uint32Array;
  epHi: Uint32Array;
} {
  let seed = 0x9e3779b9;
  const next32 = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };

  // 13 piece slots (-6..+6 mapped to 0..12) * 128 squares
  const pieceLo = new Uint32Array(13 * 128);
  const pieceHi = new Uint32Array(13 * 128);
  for (let i = 0; i < pieceLo.length; i++) {
    pieceLo[i] = next32();
    pieceHi[i] = next32();
  }
  const turnLo = next32();
  const turnHi = next32();
  const castleLo = new Uint32Array(16);
  const castleHi = new Uint32Array(16);
  for (let i = 0; i < 16; i++) {
    castleLo[i] = next32();
    castleHi[i] = next32();
  }
  const epLo = new Uint32Array(8);
  const epHi = new Uint32Array(8);
  for (let i = 0; i < 8; i++) {
    epLo[i] = next32();
    epHi[i] = next32();
  }
  return { pieceLo, pieceHi, turnLo, turnHi, castleLo, castleHi, epLo, epHi };
}

export const ZOBRIST = makeZobristTable();

interface UndoEntry {
  from: number;
  to: number;
  movedPiece: number;
  capturedPiece: number;
  promo: number;
  flags: number;
  castling: number;
  epSquare: number;
  halfmoveClock: number;
  hashLo: number;
  hashHi: number;
}

export interface ChessPosition {
  board: Int8Array; // 128 (0x88)
  turn: Side;
  castling: number;
  epSquare: number; // -1 or 0x88 square
  halfmoveClock: number;
  fullmoveNumber: number;
  wKingSq: number;
  bKingSq: number;
  hashLo: number;
  hashHi: number;
  hashHistory: string[]; // For threefold repetition check
  undoStack: UndoEntry[];
}

export type GameResultStatus =
  | 'playing'
  | 'checkmate_white'
  | 'checkmate_black'
  | 'stalemate'
  | 'draw_repetition'
  | 'draw_fifty'
  | 'draw_material';

export function computeHash(pos: ChessPosition): [number, number] {
  let lo = 0;
  let hi = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const pc = pos.board[sq];
      if (pc !== 0) {
        const idx = (pc + 6) * 128 + sq;
        lo ^= ZOBRIST.pieceLo[idx];
        hi ^= ZOBRIST.pieceHi[idx];
      }
    }
  }
  if (pos.turn === -1) {
    lo ^= ZOBRIST.turnLo;
    hi ^= ZOBRIST.turnHi;
  }
  lo ^= ZOBRIST.castleLo[pos.castling & 0xf];
  hi ^= ZOBRIST.castleHi[pos.castling & 0xf];
  if (pos.epSquare >= 0) {
    const f = pos.epSquare & 7;
    lo ^= ZOBRIST.epLo[f];
    hi ^= ZOBRIST.epHi[f];
  }
  return [lo >>> 0, hi >>> 0];
}

export function hashKey(lo: number, hi: number): string {
  return `${lo >>> 0}:${hi >>> 0}`;
}

export function createPositionFromFen(fen = START_FEN): ChessPosition {
  const parts = fen.trim().split(/\s+/);
  const board = new Int8Array(128);
  const rows = parts[0].split('/');
  let wKingSq = -1;
  let bKingSq = -1;

  for (let r = 0; r < 8; r++) {
    const rank = 7 - r;
    const rowStr = rows[r] ?? '';
    let file = 0;
    for (let i = 0; i < rowStr.length; i++) {
      const ch = rowStr[i];
      if (ch >= '1' && ch <= '8') {
        file += Number(ch);
      } else {
        const sq = (rank << 4) | file;
        let pc = 0;
        switch (ch) {
          case 'P': pc = W_PAWN; break;
          case 'N': pc = W_KNIGHT; break;
          case 'B': pc = W_BISHOP; break;
          case 'R': pc = W_ROOK; break;
          case 'Q': pc = W_QUEEN; break;
          case 'K': pc = W_KING; wKingSq = sq; break;
          case 'p': pc = B_PAWN; break;
          case 'n': pc = B_KNIGHT; break;
          case 'b': pc = B_BISHOP; break;
          case 'r': pc = B_ROOK; break;
          case 'q': pc = B_QUEEN; break;
          case 'k': pc = B_KING; bKingSq = sq; break;
        }
        board[sq] = pc;
        file++;
      }
    }
  }

  const turn: Side = parts[1] === 'b' ? -1 : 1;
  const castleStr = parts[2] ?? '-';
  let castling = 0;
  if (castleStr.includes('K')) castling |= CASTLE_WK;
  if (castleStr.includes('Q')) castling |= CASTLE_WQ;
  if (castleStr.includes('k')) castling |= CASTLE_BK;
  if (castleStr.includes('q')) castling |= CASTLE_BQ;

  const epStr = parts[3] ?? '-';
  const epSquare = epStr !== '-' && epStr.length === 2 ? coordToSq(epStr) : -1;
  const halfmoveClock = Number(parts[4] ?? 0) || 0;
  const fullmoveNumber = Number(parts[5] ?? 1) || 1;

  const pos: ChessPosition = {
    board,
    turn,
    castling,
    epSquare,
    halfmoveClock,
    fullmoveNumber,
    wKingSq,
    bKingSq,
    hashLo: 0,
    hashHi: 0,
    hashHistory: [],
    undoStack: [],
  };
  const [lo, hi] = computeHash(pos);
  pos.hashLo = lo;
  pos.hashHi = hi;
  pos.hashHistory.push(hashKey(lo, hi));
  return pos;
}

export function clonePosition(pos: ChessPosition): ChessPosition {
  return {
    board: new Int8Array(pos.board),
    turn: pos.turn,
    castling: pos.castling,
    epSquare: pos.epSquare,
    halfmoveClock: pos.halfmoveClock,
    fullmoveNumber: pos.fullmoveNumber,
    wKingSq: pos.wKingSq,
    bKingSq: pos.bKingSq,
    hashLo: pos.hashLo,
    hashHi: pos.hashHi,
    hashHistory: [...pos.hashHistory],
    undoStack: [],
  };
}

export function exportFen(pos: ChessPosition): string {
  const map: Record<number, string> = {
    [W_PAWN]: 'P',
    [W_KNIGHT]: 'N',
    [W_BISHOP]: 'B',
    [W_ROOK]: 'R',
    [W_QUEEN]: 'Q',
    [W_KING]: 'K',
    [B_PAWN]: 'p',
    [B_KNIGHT]: 'n',
    [B_BISHOP]: 'b',
    [B_ROOK]: 'r',
    [B_QUEEN]: 'q',
    [B_KING]: 'k',
  };
  const rows: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let empty = 0;
    let row = '';
    for (let file = 0; file < 8; file++) {
      const pc = pos.board[(rank << 4) | file];
      if (pc === 0) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        row += map[pc];
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  let castle = '';
  if (pos.castling & CASTLE_WK) castle += 'K';
  if (pos.castling & CASTLE_WQ) castle += 'Q';
  if (pos.castling & CASTLE_BK) castle += 'k';
  if (pos.castling & CASTLE_BQ) castle += 'q';
  if (!castle) castle = '-';
  const ep = pos.epSquare >= 0 ? sqToCoord(pos.epSquare) : '-';
  return `${rows.join('/')} ${pos.turn === 1 ? 'w' : 'b'} ${castle} ${ep} ${pos.halfmoveClock} ${pos.fullmoveNumber}`;
}

export function isSquareAttacked(pos: ChessPosition, sq: number, bySide: Side): boolean {
  const b = pos.board;

  // Pawn attacks
  const pPiece = bySide * PAWN;
  if (bySide === 1) {
    const s1 = sq - 15;
    const s2 = sq - 17;
    if ((s1 & 0x88) === 0 && b[s1] === pPiece) return true;
    if ((s2 & 0x88) === 0 && b[s2] === pPiece) return true;
  } else {
    const s1 = sq + 15;
    const s2 = sq + 17;
    if ((s1 & 0x88) === 0 && b[s1] === pPiece) return true;
    if ((s2 & 0x88) === 0 && b[s2] === pPiece) return true;
  }

  // Knight attacks
  const nPiece = bySide * KNIGHT;
  for (let i = 0; i < 8; i++) {
    const target = sq + KNIGHT_OFFSETS[i];
    if ((target & 0x88) === 0 && b[target] === nPiece) return true;
  }

  // King attacks
  const kPiece = bySide * KING;
  for (let i = 0; i < 8; i++) {
    const target = sq + QUEEN_OFFSETS[i];
    if ((target & 0x88) === 0 && b[target] === kPiece) return true;
  }

  // Orthogonal rays (Rook / Queen)
  const rPiece = bySide * ROOK;
  const qPiece = bySide * QUEEN;
  for (let i = 0; i < 4; i++) {
    const dir = ROOK_OFFSETS[i];
    let cur = sq + dir;
    while ((cur & 0x88) === 0) {
      const pc = b[cur];
      if (pc !== 0) {
        if (pc === rPiece || pc === qPiece) return true;
        break;
      }
      cur += dir;
    }
  }

  // Diagonal rays (Bishop / Queen)
  const bPiece = bySide * BISHOP;
  for (let i = 0; i < 4; i++) {
    const dir = BISHOP_OFFSETS[i];
    let cur = sq + dir;
    while ((cur & 0x88) === 0) {
      const pc = b[cur];
      if (pc !== 0) {
        if (pc === bPiece || pc === qPiece) return true;
        break;
      }
      cur += dir;
    }
  }

  return false;
}

export function isInCheck(pos: ChessPosition, side: Side = pos.turn): boolean {
  const kSq = side === 1 ? pos.wKingSq : pos.bKingSq;
  if (kSq < 0) return false;
  return isSquareAttacked(pos, kSq, (side === 1 ? -1 : 1) as Side);
}

/**
 * Generates pseudo-legal moves into a preallocated Int32Array starting at `offset`.
 * Returns the number of moves written.
 */
export function generatePseudoLegalMoves(
  pos: ChessPosition,
  out: Int32Array,
  offset = 0
): number {
  let count = 0;
  const b = pos.board;
  const turn = pos.turn;
  const opp = -turn;
  const forward = turn === 1 ? 16 : -16;
  const startRank = turn === 1 ? 1 : 6;
  const promoRank = turn === 1 ? 7 : 0;

  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const sq = (rank << 4) | file;
      const pc = b[sq];
      if (pc === 0 || (pc > 0 ? 1 : -1) !== turn) continue;
      const absPc = pc > 0 ? pc : -pc;

      if (absPc === PAWN) {
        const one = sq + forward;
        if ((one & 0x88) === 0 && b[one] === 0) {
          if ((one >> 4) === promoRank) {
            out[offset + count++] = encodeMove(sq, one, QUEEN, 0);
            out[offset + count++] = encodeMove(sq, one, ROOK, 0);
            out[offset + count++] = encodeMove(sq, one, BISHOP, 0);
            out[offset + count++] = encodeMove(sq, one, KNIGHT, 0);
          } else {
            out[offset + count++] = encodeMove(sq, one, 0, 0);
            if (rank === startRank) {
              const two = one + forward;
              if (b[two] === 0) {
                out[offset + count++] = encodeMove(sq, two, 0, FLAG_DOUBLE_PUSH);
              }
            }
          }
        }

        // Captures + En Passant
        for (let dc = -1; dc <= 1; dc += 2) {
          const cap = sq + forward + dc;
          if ((cap & 0x88) !== 0) continue;
          const target = b[cap];
          if (target !== 0 && (target > 0 ? 1 : -1) === opp) {
            if ((cap >> 4) === promoRank) {
              out[offset + count++] = encodeMove(sq, cap, QUEEN, FLAG_CAPTURE);
              out[offset + count++] = encodeMove(sq, cap, ROOK, FLAG_CAPTURE);
              out[offset + count++] = encodeMove(sq, cap, BISHOP, FLAG_CAPTURE);
              out[offset + count++] = encodeMove(sq, cap, KNIGHT, FLAG_CAPTURE);
            } else {
              out[offset + count++] = encodeMove(sq, cap, 0, FLAG_CAPTURE);
            }
          } else if (cap === pos.epSquare) {
            out[offset + count++] = encodeMove(sq, cap, 0, FLAG_CAPTURE | FLAG_EP);
          }
        }
      } else if (absPc === KNIGHT) {
        for (let i = 0; i < 8; i++) {
          const to = sq + KNIGHT_OFFSETS[i];
          if ((to & 0x88) !== 0) continue;
          const target = b[to];
          if (target === 0) {
            out[offset + count++] = encodeMove(sq, to, 0, 0);
          } else if ((target > 0 ? 1 : -1) === opp) {
            out[offset + count++] = encodeMove(sq, to, 0, FLAG_CAPTURE);
          }
        }
      } else if (absPc === BISHOP || absPc === ROOK || absPc === QUEEN) {
        const dirs =
          absPc === BISHOP ? BISHOP_OFFSETS : absPc === ROOK ? ROOK_OFFSETS : QUEEN_OFFSETS;
        for (let i = 0; i < dirs.length; i++) {
          const d = dirs[i];
          let to = sq + d;
          while ((to & 0x88) === 0) {
            const target = b[to];
            if (target === 0) {
              out[offset + count++] = encodeMove(sq, to, 0, 0);
            } else {
              if ((target > 0 ? 1 : -1) === opp) {
                out[offset + count++] = encodeMove(sq, to, 0, FLAG_CAPTURE);
              }
              break;
            }
            to += d;
          }
        }
      } else if (absPc === KING) {
        for (let i = 0; i < 8; i++) {
          const to = sq + QUEEN_OFFSETS[i];
          if ((to & 0x88) !== 0) continue;
          const target = b[to];
          if (target === 0) {
            out[offset + count++] = encodeMove(sq, to, 0, 0);
          } else if ((target > 0 ? 1 : -1) === opp) {
            out[offset + count++] = encodeMove(sq, to, 0, FLAG_CAPTURE);
          }
        }

        // Castling (check empty squares AND attack status cleanly)
        if (turn === 1 && sq === 0x04) {
          if (
            (pos.castling & CASTLE_WK) !== 0 &&
            b[0x05] === 0 &&
            b[0x06] === 0 &&
            b[0x07] === W_ROOK &&
            !isSquareAttacked(pos, 0x04, -1) &&
            !isSquareAttacked(pos, 0x05, -1) &&
            !isSquareAttacked(pos, 0x06, -1)
          ) {
            out[offset + count++] = encodeMove(0x04, 0x06, 0, FLAG_CASTLE);
          }
          if (
            (pos.castling & CASTLE_WQ) !== 0 &&
            b[0x03] === 0 &&
            b[0x02] === 0 &&
            b[0x01] === 0 &&
            b[0x00] === W_ROOK &&
            !isSquareAttacked(pos, 0x04, -1) &&
            !isSquareAttacked(pos, 0x03, -1) &&
            !isSquareAttacked(pos, 0x02, -1)
          ) {
            out[offset + count++] = encodeMove(0x04, 0x02, 0, FLAG_CASTLE);
          }
        } else if (turn === -1 && sq === 0x74) {
          if (
            (pos.castling & CASTLE_BK) !== 0 &&
            b[0x75] === 0 &&
            b[0x76] === 0 &&
            b[0x77] === B_ROOK &&
            !isSquareAttacked(pos, 0x74, 1) &&
            !isSquareAttacked(pos, 0x75, 1) &&
            !isSquareAttacked(pos, 0x76, 1)
          ) {
            out[offset + count++] = encodeMove(0x74, 0x76, 0, FLAG_CASTLE);
          }
          if (
            (pos.castling & CASTLE_BQ) !== 0 &&
            b[0x73] === 0 &&
            b[0x72] === 0 &&
            b[0x71] === 0 &&
            b[0x70] === B_ROOK &&
            !isSquareAttacked(pos, 0x74, 1) &&
            !isSquareAttacked(pos, 0x73, 1) &&
            !isSquareAttacked(pos, 0x72, 1)
          ) {
            out[offset + count++] = encodeMove(0x74, 0x72, 0, FLAG_CASTLE);
          }
        }
      }
    }
  }

  return count;
}

/**
 * Applies a pseudo-legal move and returns false if it leaves the mover's king in check
 * (automatically unmaking it before returning false).
 */
export function makeMove(pos: ChessPosition, move: number, recordHistory = false): boolean {
  const from = move & 0xff;
  const to = (move >> 8) & 0xff;
  const promo = (move >> 16) & 0xf;
  const flags = (move >> 20) & 0xf;
  const b = pos.board;

  const movedPiece = b[from];
  const capturedPiece =
    flags & FLAG_EP
      ? b[to + (pos.turn === 1 ? -16 : 16)]
      : b[to];

  const undo: UndoEntry = {
    from,
    to,
    movedPiece,
    capturedPiece,
    promo,
    flags,
    castling: pos.castling,
    epSquare: pos.epSquare,
    halfmoveClock: pos.halfmoveClock,
    hashLo: pos.hashLo,
    hashHi: pos.hashHi,
  };
  pos.undoStack.push(undo);

  let lo = pos.hashLo;
  let hi = pos.hashHi;

  // Remove old castling & ep from hash
  lo ^= ZOBRIST.castleLo[pos.castling & 0xf];
  hi ^= ZOBRIST.castleHi[pos.castling & 0xf];
  if (pos.epSquare >= 0) {
    const ef = pos.epSquare & 7;
    lo ^= ZOBRIST.epLo[ef];
    hi ^= ZOBRIST.epHi[ef];
  }

  // Remove moved piece from `from`
  const mIdxFrom = (movedPiece + 6) * 128 + from;
  lo ^= ZOBRIST.pieceLo[mIdxFrom];
  hi ^= ZOBRIST.pieceHi[mIdxFrom];
  b[from] = 0;

  // Remove captured piece if any
  if (flags & FLAG_EP) {
    const capSq = to + (pos.turn === 1 ? -16 : 16);
    const capPc = b[capSq];
    const cIdx = (capPc + 6) * 128 + capSq;
    lo ^= ZOBRIST.pieceLo[cIdx];
    hi ^= ZOBRIST.pieceHi[cIdx];
    b[capSq] = 0;
  } else if (capturedPiece !== 0) {
    const cIdx = (capturedPiece + 6) * 128 + to;
    lo ^= ZOBRIST.pieceLo[cIdx];
    hi ^= ZOBRIST.pieceHi[cIdx];
  }

  // Place moved/promoted piece on `to`
  const finalPiece = promo !== 0 ? pos.turn * promo : movedPiece;
  const mIdxTo = (finalPiece + 6) * 128 + to;
  lo ^= ZOBRIST.pieceLo[mIdxTo];
  hi ^= ZOBRIST.pieceHi[mIdxTo];
  b[to] = finalPiece;

  // Update king square cache
  if (movedPiece === W_KING) pos.wKingSq = to;
  else if (movedPiece === B_KING) pos.bKingSq = to;

  // Castling rook move
  if (flags & FLAG_CASTLE) {
    let rFrom = 0;
    let rTo = 0;
    if (to === 0x06) { rFrom = 0x07; rTo = 0x05; }
    else if (to === 0x02) { rFrom = 0x00; rTo = 0x03; }
    else if (to === 0x76) { rFrom = 0x77; rTo = 0x75; }
    else if (to === 0x72) { rFrom = 0x70; rTo = 0x73; }
    const rPc = b[rFrom];
    const rfIdx = (rPc + 6) * 128 + rFrom;
    const rtIdx = (rPc + 6) * 128 + rTo;
    lo ^= ZOBRIST.pieceLo[rfIdx] ^ ZOBRIST.pieceLo[rtIdx];
    hi ^= ZOBRIST.pieceHi[rfIdx] ^ ZOBRIST.pieceHi[rtIdx];
    b[rFrom] = 0;
    b[rTo] = rPc;
  }

  // Update castling rights
  pos.castling = pos.castling & CASTLE_MASK[from] & CASTLE_MASK[to];
  lo ^= ZOBRIST.castleLo[pos.castling & 0xf];
  hi ^= ZOBRIST.castleHi[pos.castling & 0xf];

  // Update EP square
  if (flags & FLAG_DOUBLE_PUSH) {
    pos.epSquare = (from + to) >> 1;
    const ef = pos.epSquare & 7;
    lo ^= ZOBRIST.epLo[ef];
    hi ^= ZOBRIST.epHi[ef];
  } else {
    pos.epSquare = -1;
  }

  // Clocks & Turn
  const absMoved = movedPiece > 0 ? movedPiece : -movedPiece;
  if (absMoved === PAWN || capturedPiece !== 0) {
    pos.halfmoveClock = 0;
  } else {
    pos.halfmoveClock++;
  }
  if (pos.turn === -1) pos.fullmoveNumber++;

  const mover = pos.turn;
  pos.turn = (mover === 1 ? -1 : 1) as Side;
  lo ^= ZOBRIST.turnLo;
  hi ^= ZOBRIST.turnHi;
  pos.hashLo = lo >>> 0;
  pos.hashHi = hi >>> 0;

  // Verify mover didn't leave own king in check
  const moverKingSq = mover === 1 ? pos.wKingSq : pos.bKingSq;
  if (isSquareAttacked(pos, moverKingSq, pos.turn)) {
    unmakeMove(pos, false);
    return false;
  }

  if (recordHistory) {
    pos.hashHistory.push(hashKey(pos.hashLo, pos.hashHi));
  }
  return true;
}

export function unmakeMove(pos: ChessPosition, popHistory = false): void {
  const undo = pos.undoStack.pop();
  if (!undo) return;

  if (popHistory && pos.hashHistory.length > 1) {
    pos.hashHistory.pop();
  }

  const prevTurn = (pos.turn === 1 ? -1 : 1) as Side;
  if (prevTurn === -1) pos.fullmoveNumber--;
  pos.turn = prevTurn;
  pos.castling = undo.castling;
  pos.epSquare = undo.epSquare;
  pos.halfmoveClock = undo.halfmoveClock;
  pos.hashLo = undo.hashLo;
  pos.hashHi = undo.hashHi;

  const b = pos.board;
  b[undo.from] = undo.movedPiece;

  if (undo.movedPiece === W_KING) pos.wKingSq = undo.from;
  else if (undo.movedPiece === B_KING) pos.bKingSq = undo.from;

  if (undo.flags & FLAG_EP) {
    b[undo.to] = 0;
    const capSq = undo.to + (prevTurn === 1 ? -16 : 16);
    b[capSq] = undo.capturedPiece;
  } else {
    b[undo.to] = undo.capturedPiece;
  }

  if (undo.flags & FLAG_CASTLE) {
    let rFrom = 0;
    let rTo = 0;
    if (undo.to === 0x06) { rFrom = 0x07; rTo = 0x05; }
    else if (undo.to === 0x02) { rFrom = 0x00; rTo = 0x03; }
    else if (undo.to === 0x76) { rFrom = 0x77; rTo = 0x75; }
    else if (undo.to === 0x72) { rFrom = 0x70; rTo = 0x73; }
    b[rFrom] = b[rTo];
    b[rTo] = 0;
  }
}

export function generateLegalMoves(pos: ChessPosition): number[] {
  const buf = new Int32Array(256);
  const n = generatePseudoLegalMoves(pos, buf, 0);
  const legal: number[] = [];
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    if (makeMove(pos, m, false)) {
      legal.push(m);
      unmakeMove(pos, false);
    }
  }
  return legal;
}

export function isInsufficientMaterial(pos: ChessPosition): boolean {
  let wMinors = 0;
  let bMinors = 0;
  let wBishopColor = -1;
  let bBishopColor = -1;
  let wBishopCount = 0;
  let bBishopCount = 0;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const pc = pos.board[sq];
      if (pc === 0) continue;
      const absPc = pc > 0 ? pc : -pc;
      if (absPc === PAWN || absPc === ROOK || absPc === QUEEN) return false;
      if (absPc === KNIGHT) {
        if (pc > 0) wMinors++;
        else bMinors++;
      } else if (absPc === BISHOP) {
        const sqCol = (r + f) & 1;
        if (pc > 0) {
          wMinors++;
          wBishopCount++;
          wBishopColor = sqCol;
        } else {
          bMinors++;
          bBishopCount++;
          bBishopColor = sqCol;
        }
      }
    }
  }

  if (wMinors === 0 && bMinors === 0) return true; // K vs K
  if ((wMinors === 1 && bMinors === 0) || (bMinors === 1 && wMinors === 0)) return true; // K+B/N vs K
  if (wMinors === 1 && bMinors === 1 && wBishopCount === 1 && bBishopCount === 1) {
    return wBishopColor === bBishopColor; // K+B vs K+B same color
  }
  return false;
}

export function isThreefoldRepetition(pos: ChessPosition): boolean {
  const cur = hashKey(pos.hashLo, pos.hashHi);
  let count = 0;
  for (let i = pos.hashHistory.length - 1; i >= 0; i--) {
    if (pos.hashHistory[i] === cur) {
      count++;
      if (count >= 3) return true;
    }
  }
  return false;
}

export function evaluateGameStatus(pos: ChessPosition, legalMoves?: number[]): GameResultStatus {
  const moves = legalMoves ?? generateLegalMoves(pos);
  if (moves.length === 0) {
    if (isInCheck(pos, pos.turn)) {
      return pos.turn === 1 ? 'checkmate_black' : 'checkmate_white';
    }
    return 'stalemate';
  }
  if (pos.halfmoveClock >= 100) return 'draw_fifty';
  if (isThreefoldRepetition(pos)) return 'draw_repetition';
  if (isInsufficientMaterial(pos)) return 'draw_material';
  return 'playing';
}

export function formatMoveNotation(posBefore: ChessPosition, move: number): string {
  const from = moveFrom(move);
  const to = moveTo(move);
  const promo = movePromo(move);
  const flags = moveFlags(move);

  if (flags & FLAG_CASTLE) {
    const base = (to & 7) === 6 ? 'O-O' : 'O-O-O';
    const tmp = clonePosition(posBefore);
    makeMove(tmp, move, false);
    const legalAfter = generateLegalMoves(tmp);
    const suffix = isInCheck(tmp, tmp.turn) ? (legalAfter.length === 0 ? '#' : '+') : '';
    return base + suffix;
  }

  const pc = posBefore.board[from];
  const absPc = pc > 0 ? pc : -pc;
  const pieceLetter =
    absPc === KNIGHT
      ? 'N'
      : absPc === BISHOP
        ? 'B'
        : absPc === ROOK
          ? 'R'
          : absPc === QUEEN
            ? 'Q'
            : absPc === KING
              ? 'K'
              : '';
  const sep = flags & FLAG_CAPTURE ? 'x' : '-';
  const promoChar =
    promo === QUEEN ? '=Q' : promo === ROOK ? '=R' : promo === BISHOP ? '=B' : promo === KNIGHT ? '=N' : '';

  const tmp = clonePosition(posBefore);
  makeMove(tmp, move, false);
  const legalAfter = generateLegalMoves(tmp);
  const suffix = isInCheck(tmp, tmp.turn) ? (legalAfter.length === 0 ? '#' : '+') : '';

  return `${pieceLetter}${sqToCoord(from)}${sep}${sqToCoord(to)}${promoChar}${suffix}`;
}

// ============================================================================
// PERFT VERIFICATION
// ============================================================================

const PERFT_BUF = new Int32Array(256 * 16);

export function perft(pos: ChessPosition, depth: number): number {
  if (depth <= 0) return 1;
  const offset = depth * 256;
  const n = generatePseudoLegalMoves(pos, PERFT_BUF, offset);

  if (depth === 1) {
    let legal = 0;
    for (let i = 0; i < n; i++) {
      if (makeMove(pos, PERFT_BUF[offset + i], false)) {
        legal++;
        unmakeMove(pos, false);
      }
    }
    return legal;
  }

  let nodes = 0;
  for (let i = 0; i < n; i++) {
    if (makeMove(pos, PERFT_BUF[offset + i], false)) {
      nodes += perft(pos, depth - 1);
      unmakeMove(pos, false);
    }
  }
  return nodes;
}

let startupPerftDone = false;

export function runStartupPerftCheck(): { d3: number; d4: number; ok: boolean } {
  const pos = createPositionFromFen(START_FEN);
  const d3 = perft(pos, 3);
  const d4 = perft(pos, 4);
  const ok = d3 === 8902 && d4 === 197281;
  if (!startupPerftDone) {
    startupPerftDone = true;
    console.log(
      `[3D CHESS PERFT] startpos depth 3 = ${d3} (expected 8902: ${d3 === 8902 ? 'OK' : 'FAIL'}), depth 4 = ${d4} (expected 197281: ${d4 === 197281 ? 'OK' : 'FAIL'})`
    );
  }
  return { d3, d4, ok };
}
