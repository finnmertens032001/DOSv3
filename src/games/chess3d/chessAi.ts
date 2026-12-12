import {
  BISHOP,
  EMPTY,
  FLAG_CAPTURE,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  clonePosition,
  createPositionFromFen,
  evaluateGameStatus,
  generateLegalMoves,
  generatePseudoLegalMoves,
  hashKey,
  isInCheck,
  makeMove,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  unmakeMove,
  type ChessPosition,
} from './chessEngine';

/**
 * ============================================================================
 * 3D CHESS — ALPHA-BETA MINIMAX + QUIESCENCE AI & BLOB WEB WORKER
 * Features iterative deepening, MVV-LVA & PV move ordering, piece-square
 * tables, quiescence search, and non-blocking Web Worker execution via Blob.
 * ============================================================================
 */

export type DifficultyLevel = 1 | 2 | 3 | 4;

const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
const MATE_SCORE = 100000;

// Midgame Piece-Square Tables from White's perspective (index 0 = a8 .. 63 = h1 for standard table readability)
const PST_PAWN = [
   0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
   5,  5, 10, 25, 25, 10,  5,  5,
   0,  0,  0, 20, 20,  0,  0,  0,
   5, -5,-10,  0,  0,-10, -5,  5,
   5, 10, 10,-20,-20, 10, 10,  5,
   0,  0,  0,  0,  0,  0,  0,  0,
];

const PST_KNIGHT = [
 -50,-40,-30,-30,-30,-30,-40,-50,
 -40,-20,  0,  0,  0,  0,-20,-40,
 -30,  0, 10, 15, 15, 10,  0,-30,
 -30,  5, 15, 20, 20, 15,  5,-30,
 -30,  0, 15, 20, 20, 15,  0,-30,
 -30,  5, 10, 15, 15, 10,  5,-30,
 -40,-20,  0,  5,  5,  0,-20,-40,
 -50,-40,-30,-30,-30,-30,-40,-50,
];

const PST_BISHOP = [
 -20,-10,-10,-10,-10,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5, 10, 10,  5,  0,-10,
 -10,  5,  5, 10, 10,  5,  5,-10,
 -10,  0, 10, 10, 10, 10,  0,-10,
 -10, 10, 10, 10, 10, 10, 10,-10,
 -10,  5,  0,  0,  0,  0,  5,-10,
 -20,-10,-10,-10,-10,-10,-10,-20,
];

const PST_ROOK = [
   0,  0,  0,  0,  0,  0,  0,  0,
   5, 10, 10, 10, 10, 10, 10,  5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
   0,  0,  0,  5,  5,  0,  0,  0,
];

const PST_QUEEN = [
 -20,-10,-10, -5, -5,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5,  5,  5,  5,  0,-10,
  -5,  0,  5,  5,  5,  5,  0, -5,
   0,  0,  5,  5,  5,  5,  0, -5,
 -10,  5,  5,  5,  5,  5,  0,-10,
 -10,  0,  5,  0,  0,  0,  0,-10,
 -20,-10,-10, -5, -5,-10,-10,-20,
];

const PST_KING = [
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -20,-30,-30,-40,-40,-30,-30,-20,
 -10,-20,-20,-20,-20,-20,-20,-10,
  20, 20,  0,  0,  0,  0, 20, 20,
  20, 30, 10,  0,  0, 10, 30, 20,
];

const PST_ALL = [null, PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING];

export function evaluatePosition(pos: ChessPosition): number {
  let score = 0;
  const b = pos.board;
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const sq = (rank << 4) | file;
      const pc = b[sq];
      if (pc === EMPTY) continue;
      const absPc = pc > 0 ? pc : -pc;
      const pst = PST_ALL[absPc];
      const whiteIdx = (7 - rank) * 8 + file;
      const blackIdx = rank * 8 + file;
      if (pc > 0) {
        score += PIECE_VALUES[absPc] + (pst ? pst[whiteIdx] : 0);
      } else {
        score -= PIECE_VALUES[absPc] + (pst ? pst[blackIdx] : 0);
      }
    }
  }
  return pos.turn === 1 ? score : -score;
}

const SEARCH_BUF = new Int32Array(256 * 32);
const SCORE_BUF = new Int32Array(256 * 32);

function scoreMoveOrder(pos: ChessPosition, move: number, pvMove: number): number {
  if (move === pvMove && pvMove !== 0) return 1_000_000;
  const flags = moveFlags(move);
  const promo = movePromo(move);
  let s = 0;
  if (promo !== 0) s += 80000 + PIECE_VALUES[promo];
  if (flags & FLAG_CAPTURE) {
    const to = moveTo(move);
    const from = moveFrom(move);
    const victim = pos.board[to] === EMPTY ? PAWN : Math.abs(pos.board[to]);
    const attacker = Math.abs(pos.board[from]);
    s += 50000 + PIECE_VALUES[victim] * 10 - PIECE_VALUES[attacker];
  }
  return s;
}

function pickBestMoveAt(offset: number, startIdx: number, count: number): number {
  let bestIdx = startIdx;
  let bestScore = SCORE_BUF[offset + startIdx];
  for (let i = startIdx + 1; i < count; i++) {
    if (SCORE_BUF[offset + i] > bestScore) {
      bestScore = SCORE_BUF[offset + i];
      bestIdx = i;
    }
  }
  if (bestIdx !== startIdx) {
    const tmpM = SEARCH_BUF[offset + startIdx];
    SEARCH_BUF[offset + startIdx] = SEARCH_BUF[offset + bestIdx];
    SEARCH_BUF[offset + bestIdx] = tmpM;

    const tmpS = SCORE_BUF[offset + startIdx];
    SCORE_BUF[offset + startIdx] = SCORE_BUF[offset + bestIdx];
    SCORE_BUF[offset + bestIdx] = tmpS;
  }
  return SEARCH_BUF[offset + startIdx];
}

interface SearchCtx {
  nodes: number;
  deadlineMs: number;
  aborted: boolean;
  qMaxPly: number;
}

function quiescence(
  pos: ChessPosition,
  alpha: number,
  beta: number,
  ply: number,
  qPly: number,
  ctx: SearchCtx
): number {
  ctx.nodes++;
  if ((ctx.nodes & 2047) === 0 && Date.now() > ctx.deadlineMs) {
    ctx.aborted = true;
    return alpha;
  }

  const standPat = evaluatePosition(pos);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qPly >= ctx.qMaxPly || ply >= 24) return alpha;

  const offset = ply * 256;
  const n = generatePseudoLegalMoves(pos, SEARCH_BUF, offset);
  let capCount = 0;

  for (let i = 0; i < n; i++) {
    const m = SEARCH_BUF[offset + i];
    if ((moveFlags(m) & FLAG_CAPTURE) === 0 && movePromo(m) === 0) continue;
    SEARCH_BUF[offset + capCount] = m;
    SCORE_BUF[offset + capCount] = scoreMoveOrder(pos, m, 0);
    capCount++;
  }

  for (let i = 0; i < capCount; i++) {
    const m = pickBestMoveAt(offset, i, capCount);
    if (!makeMove(pos, m, false)) continue;
    const score = -quiescence(pos, -beta, -alpha, ply + 1, qPly + 1, ctx);
    unmakeMove(pos, false);
    if (ctx.aborted) return alpha;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function alphaBeta(
  pos: ChessPosition,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  pvMove: number,
  ctx: SearchCtx
): number {
  ctx.nodes++;
  if ((ctx.nodes & 2047) === 0 && Date.now() > ctx.deadlineMs) {
    ctx.aborted = true;
    return alpha;
  }

  // Draw checks inside search
  if (ply > 0) {
    if (pos.halfmoveClock >= 100) return 0;
    const key = hashKey(pos.hashLo, pos.hashHi);
    let reps = 0;
    for (let i = pos.hashHistory.length - 1; i >= 0; i--) {
      if (pos.hashHistory[i] === key) {
        reps++;
        if (reps >= 2) return 0; // Treating 2-fold inside search tree as draw discourages pointless repetition
      }
    }
  }

  if (depth <= 0) {
    return quiescence(pos, alpha, beta, ply, 0, ctx);
  }

  const offset = ply * 256;
  const n = generatePseudoLegalMoves(pos, SEARCH_BUF, offset);
  for (let i = 0; i < n; i++) {
    SCORE_BUF[offset + i] = scoreMoveOrder(pos, SEARCH_BUF[offset + i], ply === 0 ? pvMove : 0);
  }

  let legalCount = 0;
  let best = -MATE_SCORE * 2;

  for (let i = 0; i < n; i++) {
    const m = pickBestMoveAt(offset, i, n);
    if (!makeMove(pos, m, true)) continue;
    legalCount++;
    const score = -alphaBeta(pos, depth - 1, -beta, -alpha, ply + 1, 0, ctx);
    unmakeMove(pos, true);
    if (ctx.aborted) return alpha;
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) return beta;
  }

  if (legalCount === 0) {
    return isInCheck(pos, pos.turn) ? -MATE_SCORE + ply : 0;
  }
  return best;
}

export interface SearchResult {
  move: number;
  score: number;
  depthReached: number;
  nodes: number;
}

export function findBestMoveSync(
  inputPos: ChessPosition,
  difficulty: DifficultyLevel,
  timeBudgetMs = 1500
): SearchResult {
  const pos = clonePosition(inputPos);
  const legal = generateLegalMoves(pos);
  if (legal.length === 0) {
    return { move: 0, score: 0, depthReached: 0, nodes: 0 };
  }
  if (legal.length === 1) {
    return { move: legal[0], score: 0, depthReached: 1, nodes: 1 };
  }

  const maxDepth = difficulty; // 1..4
  const qMaxPly = difficulty === 1 ? 2 : difficulty === 2 ? 3 : difficulty === 3 ? 4 : 5;
  const noiseRange = difficulty === 1 ? 75 : difficulty === 2 ? 26 : difficulty === 3 ? 7 : 0;

  const ctx: SearchCtx = {
    nodes: 0,
    deadlineMs: Date.now() + timeBudgetMs,
    aborted: false,
    qMaxPly,
  };

  let bestMove = legal[0];
  let bestScore = -MATE_SCORE * 2;
  let depthReached = 0;

  // Iterative deepening 1..maxDepth
  for (let d = 1; d <= maxDepth; d++) {
    const scoredMoves: Array<{ move: number; score: number }> = [];
    let iterBestMove = bestMove;
    let iterBestScore = -MATE_SCORE * 2;

    // Order root moves with PV first + capture score
    const ordered = [...legal].sort(
      (a, b) => scoreMoveOrder(pos, b, bestMove) - scoreMoveOrder(pos, a, bestMove)
    );

    let alpha = -MATE_SCORE * 2;
    const beta = MATE_SCORE * 2;

    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      makeMove(pos, m, true);
      const status = evaluateGameStatus(pos);
      let sc: number;
      if (status !== 'playing') {
        sc = status === 'checkmate_white' || status === 'checkmate_black' ? MATE_SCORE - 1 : 0;
      } else {
        sc = -alphaBeta(pos, d - 1, -beta, -alpha, 1, 0, ctx);
      }
      unmakeMove(pos, true);

      if (ctx.aborted) break;

      const jitter = noiseRange > 0 ? (Math.random() * 2 - 1) * noiseRange : 0;
      scoredMoves.push({ move: m, score: sc + jitter });
      if (sc > iterBestScore) {
        iterBestScore = sc;
        iterBestMove = m;
      }
      if (sc > alpha) alpha = sc;
    }

    if (ctx.aborted) break;
    depthReached = d;

    if (noiseRange > 0 && scoredMoves.length > 0 && d === maxDepth) {
      scoredMoves.sort((a, b) => b.score - a.score);
      bestMove = scoredMoves[0].move;
      bestScore = scoredMoves[0].score;
    } else {
      bestMove = iterBestMove;
      bestScore = iterBestScore;
    }

    if (iterBestScore > MATE_SCORE - 50) break; // Found forced mate
  }

  return {
    move: bestMove,
    score: bestScore,
    depthReached,
    nodes: ctx.nodes,
  };
}

// ============================================================================
// BLOB WEB WORKER RUNNER (Non-blocking AI search for browser)
// ============================================================================

const WORKER_SCRIPT = `
'use strict';
var EMPTY=0,PAWN=1,KNIGHT=2,BISHOP=3,ROOK=4,QUEEN=5,KING=6;
var W_ROOK=4,W_KING=6,B_ROOK=-4,B_KING=-6;
var CWK=1,CWQ=2,CBK=4,CBQ=8;
var FCAP=1,FDBL=2,FEP=4,FCAS=8;
var KNIGHT_OFF=[-33,-31,-18,-14,14,18,31,33];
var BISHOP_OFF=[-17,-15,15,17];
var ROOK_OFF=[-16,-1,1,16];
var QUEEN_OFF=[-17,-16,-15,-1,1,15,16,17];
var CMASK=new Uint8Array(128);CMASK.fill(15);
CMASK[0]=15^CWQ;CMASK[4]=15^(CWK|CWQ);CMASK[7]=15^CWK;
CMASK[0x70]=15^CBQ;CMASK[0x74]=15^(CBK|CBQ);CMASK[0x77]=15^CBK;
var PVAL=[0,100,320,330,500,900,20000];
var MATE=100000;
var PST=[null,
 [0,0,0,0,0,0,0,0,50,50,50,50,50,50,50,50,10,10,20,30,30,20,10,10,5,5,10,25,25,10,5,5,0,0,0,20,20,0,0,0,5,-5,-10,0,0,-10,-5,5,5,10,10,-20,-20,10,10,5,0,0,0,0,0,0,0,0],
 [-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,0,0,0,-20,-40,-30,0,10,15,15,10,0,-30,-30,5,15,20,20,15,5,-30,-30,0,15,20,20,15,0,-30,-30,5,10,15,15,10,5,-30,-40,-20,0,5,5,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50],
 [-20,-10,-10,-10,-10,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,10,10,5,0,-10,-10,5,5,10,10,5,5,-10,-10,0,10,10,10,10,0,-10,-10,10,10,10,10,10,10,-10,-10,5,0,0,0,0,5,-10,-20,-10,-10,-10,-10,-10,-10,-20],
 [0,0,0,0,0,0,0,0,5,10,10,10,10,10,10,5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,0,0,0,5,5,0,0,0],
 [-20,-10,-10,-5,-5,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,5,5,5,0,-10,-5,0,5,5,5,5,0,-5,0,0,5,5,5,5,0,-5,-10,5,5,5,5,5,0,-10,-10,0,5,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20],
 [-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-20,-30,-30,-40,-40,-30,-30,-20,-10,-20,-20,-20,-20,-20,-20,-10,20,20,0,0,0,0,20,20,20,30,10,0,0,10,30,20]
];

var seed=0x9e3779b9;
function n32(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;}
var ZP_L=new Uint32Array(13*128),ZP_H=new Uint32Array(13*128);
for(var zi=0;zi<ZP_L.length;zi++){ZP_L[zi]=n32();ZP_H[zi]=n32();}
var ZT_L=n32(),ZT_H=n32();
var ZC_L=new Uint32Array(16),ZC_H=new Uint32Array(16);
for(var zi=0;zi<16;zi++){ZC_L[zi]=n32();ZC_H[zi]=n32();}
var ZE_L=new Uint32Array(8),ZE_H=new Uint32Array(8);
for(var zi=0;zi<8;zi++){ZE_L[zi]=n32();ZE_H[zi]=n32();}

function enc(f,t,p,fl){return (f&255)|((t&255)<<8)|((p&15)<<16)|((fl&15)<<20);}

function fromFen(fen, hist){
  var pts=fen.trim().split(/\\s+/),b=new Int8Array(128),rows=pts[0].split('/'),wk=-1,bk=-1;
  for(var r=0;r<8;r++){var rk=7-r,rs=rows[r]||'',fl=0;for(var i=0;i<rs.length;i++){var ch=rs[i];if(ch>='1'&&ch<='8'){fl+=Number(ch);}else{var sq=(rk<<4)|fl,pc=0;
    if(ch==='P')pc=1;else if(ch==='N')pc=2;else if(ch==='B')pc=3;else if(ch==='R')pc=4;else if(ch==='Q')pc=5;else if(ch==='K'){pc=6;wk=sq;}
    else if(ch==='p')pc=-1;else if(ch==='n')pc=-2;else if(ch==='b')pc=-3;else if(ch==='r')pc=-4;else if(ch==='q')pc=-5;else if(ch==='k'){pc=-6;bk=sq;}
    b[sq]=pc;fl++;}}}
  var turn=pts[1]==='b'?-1:1,cs=pts[2]||'-',cas=0;
  if(cs.indexOf('K')>=0)cas|=CWK;if(cs.indexOf('Q')>=0)cas|=CWQ;if(cs.indexOf('k')>=0)cas|=CBK;if(cs.indexOf('q')>=0)cas|=CBQ;
  var epS=pts[3]||'-',ep=(epS!=='-'&&epS.length===2)?(((epS.charCodeAt(1)-49)<<4)|(epS.charCodeAt(0)-97)):-1;
  var hm=Number(pts[4]||0)||0;
  var lo=0,hi=0;
  for(var r=0;r<8;r++)for(var f=0;f<8;f++){var sq=(r<<4)|f,pc=b[sq];if(pc!==0){var ix=(pc+6)*128+sq;lo^=ZP_L[ix];hi^=ZP_H[ix];}}
  if(turn===-1){lo^=ZT_L;hi^=ZT_H;}lo^=ZC_L[cas&15];hi^=ZC_H[cas&15];if(ep>=0){lo^=ZE_L[ep&7];hi^=ZE_H[ep&7];}
  return {board:b,turn:turn,castling:cas,ep:ep,hm:hm,wk:wk,bk:bk,hL:lo>>>0,hH:hi>>>0,hist:hist?hist.slice():[((lo>>>0)+':'+(hi>>>0))],undo:[]};
}

function attacked(pos,sq,by){
  var b=pos.board,pp=by*PAWN;
  if(by===1){if(((sq-15)&0x88)===0&&b[sq-15]===pp)return true;if(((sq-17)&0x88)===0&&b[sq-17]===pp)return true;}
  else{if(((sq+15)&0x88)===0&&b[sq+15]===pp)return true;if(((sq+17)&0x88)===0&&b[sq+17]===pp)return true;}
  var np=by*KNIGHT;for(var i=0;i<8;i++){var t=sq+KNIGHT_OFF[i];if((t&0x88)===0&&b[t]===np)return true;}
  var kp=by*KING;for(var i=0;i<8;i++){var t=sq+QUEEN_OFF[i];if((t&0x88)===0&&b[t]===kp)return true;}
  var rp=by*ROOK,qp=by*QUEEN;
  for(var i=0;i<4;i++){var d=ROOK_OFF[i],c=sq+d;while((c&0x88)===0){var pc=b[c];if(pc!==0){if(pc===rp||pc===qp)return true;break;}c+=d;}}
  var bp=by*BISHOP;
  for(var i=0;i<4;i++){var d=BISHOP_OFF[i],c=sq+d;while((c&0x88)===0){var pc=b[c];if(pc!==0){if(pc===bp||pc===qp)return true;break;}c+=d;}}
  return false;
}

function genMoves(pos,out,off){
  var c=0,b=pos.board,tr=pos.turn,opp=-tr,fwd=tr===1?16:-16,sr=tr===1?1:6,pr=tr===1?7:0;
  for(var rk=0;rk<8;rk++)for(var fl=0;fl<8;fl++){
    var sq=(rk<<4)|fl,pc=b[sq];if(pc===0||(pc>0?1:-1)!==tr)continue;var ap=pc>0?pc:-pc;
    if(ap===1){
      var one=sq+fwd;
      if((one&0x88)===0&&b[one]===0){
        if((one>>4)===pr){out[off+c++]=enc(sq,one,5,0);out[off+c++]=enc(sq,one,4,0);out[off+c++]=enc(sq,one,3,0);out[off+c++]=enc(sq,one,2,0);}
        else{out[off+c++]=enc(sq,one,0,0);if(rk===sr){var two=one+fwd;if(b[two]===0)out[off+c++]=enc(sq,two,0,FDBL);}}
      }
      for(var dc=-1;dc<=1;dc+=2){var cap=sq+fwd+dc;if((cap&0x88)!==0)continue;var tg=b[cap];
        if(tg!==0&&(tg>0?1:-1)===opp){if((cap>>4)===pr){out[off+c++]=enc(sq,cap,5,FCAP);out[off+c++]=enc(sq,cap,4,FCAP);out[off+c++]=enc(sq,cap,3,FCAP);out[off+c++]=enc(sq,cap,2,FCAP);}else out[off+c++]=enc(sq,cap,0,FCAP);}
        else if(cap===pos.ep)out[off+c++]=enc(sq,cap,0,FCAP|FEP);
      }
    }else if(ap===2){for(var i=0;i<8;i++){var t=sq+KNIGHT_OFF[i];if((t&0x88)!==0)continue;var tg=b[t];if(tg===0)out[off+c++]=enc(sq,t,0,0);else if((tg>0?1:-1)===opp)out[off+c++]=enc(sq,t,0,FCAP);}
    }else if(ap===3||ap===4||ap===5){var ds=ap===3?BISHOP_OFF:ap===4?ROOK_OFF:QUEEN_OFF;
      for(var i=0;i<ds.length;i++){var d=ds[i],t=sq+d;while((t&0x88)===0){var tg=b[t];if(tg===0)out[off+c++]=enc(sq,t,0,0);else{if((tg>0?1:-1)===opp)out[off+c++]=enc(sq,t,0,FCAP);break;}t+=d;}}
    }else{for(var i=0;i<8;i++){var t=sq+QUEEN_OFF[i];if((t&0x88)!==0)continue;var tg=b[t];if(tg===0)out[off+c++]=enc(sq,t,0,0);else if((tg>0?1:-1)===opp)out[off+c++]=enc(sq,t,0,FCAP);}
      if(tr===1&&sq===0x04){
        if((pos.castling&CWK)&&b[0x05]===0&&b[0x06]===0&&b[0x07]===W_ROOK&&!attacked(pos,0x04,-1)&&!attacked(pos,0x05,-1)&&!attacked(pos,0x06,-1))out[off+c++]=enc(0x04,0x06,0,FCAS);
        if((pos.castling&CWQ)&&b[0x03]===0&&b[0x02]===0&&b[0x01]===0&&b[0x00]===W_ROOK&&!attacked(pos,0x04,-1)&&!attacked(pos,0x03,-1)&&!attacked(pos,0x02,-1))out[off+c++]=enc(0x04,0x02,0,FCAS);
      }else if(tr===-1&&sq===0x74){
        if((pos.castling&CBK)&&b[0x75]===0&&b[0x76]===0&&b[0x77]===B_ROOK&&!attacked(pos,0x74,1)&&!attacked(pos,0x75,1)&&!attacked(pos,0x76,1))out[off+c++]=enc(0x74,0x76,0,FCAS);
        if((pos.castling&CBQ)&&b[0x73]===0&&b[0x72]===0&&b[0x71]===0&&b[0x70]===B_ROOK&&!attacked(pos,0x74,1)&&!attacked(pos,0x73,1)&&!attacked(pos,0x72,1))out[off+c++]=enc(0x74,0x72,0,FCAS);
      }
    }
  }
  return c;
}

function makeM(pos,m,rec){
  var f=m&255,t=(m>>8)&255,pr=(m>>16)&15,fl=(m>>20)&15,b=pos.board,mp=b[f];
  var cp=(fl&FEP)?b[t+(pos.turn===1?-16:16)]:b[t];
  pos.undo.push({f:f,t:t,mp:mp,cp:cp,pr:pr,fl:fl,cas:pos.castling,ep:pos.ep,hm:pos.hm,hL:pos.hL,hH:pos.hH});
  var lo=pos.hL,hi=pos.hH;
  lo^=ZC_L[pos.castling&15];hi^=ZC_H[pos.castling&15];
  if(pos.ep>=0){lo^=ZE_L[pos.ep&7];hi^=ZE_H[pos.ep&7];}
  var mif=(mp+6)*128+f;lo^=ZP_L[mif];hi^=ZP_H[mif];b[f]=0;
  if(fl&FEP){var cs=t+(pos.turn===1?-16:16),cpc=b[cs],ci=(cpc+6)*128+cs;lo^=ZP_L[ci];hi^=ZP_H[ci];b[cs]=0;}
  else if(cp!==0){var ci=(cp+6)*128+t;lo^=ZP_L[ci];hi^=ZP_H[ci];}
  var fp=pr!==0?pos.turn*pr:mp,mit=(fp+6)*128+t;lo^=ZP_L[mit];hi^=ZP_H[mit];b[t]=fp;
  if(mp===W_KING)pos.wk=t;else if(mp===B_KING)pos.bk=t;
  if(fl&FCAS){var rf=0,rt=0;if(t===0x06){rf=0x07;rt=0x05;}else if(t===0x02){rf=0x00;rt=0x03;}else if(t===0x76){rf=0x77;rt=0x75;}else{rf=0x70;rt=0x73;}
    var rp=b[rf],rfi=(rp+6)*128+rf,rti=(rp+6)*128+rt;lo^=ZP_L[rfi]^ZP_L[rti];hi^=ZP_H[rfi]^ZP_H[rti];b[rf]=0;b[rt]=rp;}
  pos.castling=pos.castling&CMASK[f]&CMASK[t];lo^=ZC_L[pos.castling&15];hi^=ZC_H[pos.castling&15];
  if(fl&FDBL){pos.ep=(f+t)>>1;lo^=ZE_L[pos.ep&7];hi^=ZE_H[pos.ep&7];}else pos.ep=-1;
  var amp=mp>0?mp:-mp;pos.hm=(amp===1||cp!==0)?0:pos.hm+1;
  var mv=pos.turn;pos.turn=-mv;lo^=ZT_L;hi^=ZT_H;pos.hL=lo>>>0;pos.hH=hi>>>0;
  var ks=mv===1?pos.wk:pos.bk;
  if(attacked(pos,ks,pos.turn)){unmakeM(pos,false);return false;}
  if(rec)pos.hist.push((pos.hL>>>0)+':'+(pos.hH>>>0));
  return true;
}

function unmakeM(pos,pop){
  var u=pos.undo.pop();if(pop&&pos.hist.length>1)pos.hist.pop();
  var pt=-pos.turn;pos.turn=pt;pos.castling=u.cas;pos.ep=u.ep;pos.hm=u.hm;pos.hL=u.hL;pos.hH=u.hH;
  var b=pos.board;b[u.f]=u.mp;if(u.mp===W_KING)pos.wk=u.f;else if(u.mp===B_KING)pos.bk=u.f;
  if(u.fl&FEP){b[u.t]=0;b[u.t+(pt===1?-16:16)]=u.cp;}else b[u.t]=u.cp;
  if(u.fl&FCAS){var rf=0,rt=0;if(u.t===0x06){rf=0x07;rt=0x05;}else if(u.t===0x02){rf=0x00;rt=0x03;}else if(u.t===0x76){rf=0x77;rt=0x75;}else{rf=0x70;rt=0x73;}
    b[rf]=b[rt];b[rt]=0;}
}

function evalPos(pos){
  var s=0,b=pos.board;
  for(var r=0;r<8;r++)for(var f=0;f<8;f++){var pc=b[(r<<4)|f];if(pc===0)continue;var ap=pc>0?pc:-pc,t=PST[ap];
    if(pc>0)s+=PVAL[ap]+t[(7-r)*8+f];else s-=PVAL[ap]+t[r*8+f];}
  return pos.turn===1?s:-s;
}

var MB=new Int32Array(256*32),SB=new Int32Array(256*32);
function ord(pos,m,pv){
  if(m===pv&&pv!==0)return 1000000;
  var fl=(m>>20)&15,pr=(m>>16)&15,s=0;
  if(pr!==0)s+=80000+PVAL[pr];
  if(fl&FCAP){var t=(m>>8)&255,f=m&255,v=pos.board[t]===0?1:Math.abs(pos.board[t]),a=Math.abs(pos.board[f]);s+=50000+PVAL[v]*10-PVAL[a];}
  return s;
}
function pick(off,si,cnt){
  var bi=si,bs=SB[off+si];
  for(var i=si+1;i<cnt;i++)if(SB[off+i]>bs){bs=SB[off+i];bi=i;}
  if(bi!==si){var tm=MB[off+si];MB[off+si]=MB[off+bi];MB[off+bi]=tm;var ts=SB[off+si];SB[off+si]=SB[off+bi];SB[off+bi]=ts;}
  return MB[off+si];
}
function qsearch(pos,a,b,ply,qp,ctx){
  ctx.nodes++;if((ctx.nodes&2047)===0&&Date.now()>ctx.deadline){ctx.aborted=true;return a;}
  var sp=evalPos(pos);if(sp>=b)return b;if(sp>a)a=sp;if(qp>=ctx.qMax||ply>=24)return a;
  var off=ply*256,n=genMoves(pos,MB,off),cc=0;
  for(var i=0;i<n;i++){var m=MB[off+i];if(((m>>20)&FCAP)===0&&((m>>16)&15)===0)continue;MB[off+cc]=m;SB[off+cc]=ord(pos,m,0);cc++;}
  for(var i=0;i<cc;i++){var m=pick(off,i,cc);if(!makeM(pos,m,false))continue;var sc=-qsearch(pos,-b,-a,ply+1,qp+1,ctx);unmakeM(pos,false);
    if(ctx.aborted)return a;if(sc>=b)return b;if(sc>a)a=sc;}
  return a;
}
function ab(pos,d,a,b,ply,pv,ctx){
  ctx.nodes++;if((ctx.nodes&2047)===0&&Date.now()>ctx.deadline){ctx.aborted=true;return a;}
  if(ply>0){if(pos.hm>=100)return 0;var k=(pos.hL>>>0)+':'+(pos.hH>>>0),rp=0;
    for(var i=pos.hist.length-1;i>=0;i--)if(pos.hist[i]===k){rp++;if(rp>=2)return 0;}}
  if(d<=0)return qsearch(pos,a,b,ply,0,ctx);
  var off=ply*256,n=genMoves(pos,MB,off);
  for(var i=0;i<n;i++)SB[off+i]=ord(pos,MB[off+i],ply===0?pv:0);
  var lc=0,best=-MATE*2;
  for(var i=0;i<n;i++){var m=pick(off,i,n);if(!makeM(pos,m,true))continue;lc++;var sc=-ab(pos,d-1,-b,-a,ply+1,0,ctx);unmakeM(pos,true);
    if(ctx.aborted)return a;if(sc>best)best=sc;if(sc>a)a=sc;if(a>=b)return b;}
  if(lc===0){var ks=pos.turn===1?pos.wk:pos.bk;return attacked(pos,ks,-pos.turn)?-MATE+ply:0;}
  return best;
}

self.onmessage=function(e){
  var msg=e.data;
  var pos=fromFen(msg.fen,msg.hashHistory);
  var tmp=new Int32Array(256),pn=genMoves(pos,tmp,0),legal=[];
  for(var i=0;i<pn;i++)if(makeM(pos,tmp[i],false)){legal.push(tmp[i]);unmakeM(pos,false);}
  if(legal.length===0){self.postMessage({id:msg.id,move:0,score:0,depthReached:0,nodes:0});return;}
  if(legal.length===1){self.postMessage({id:msg.id,move:legal[0],score:0,depthReached:1,nodes:1});return;}
  var diff=msg.difficulty||2;
  var qMax=diff===1?2:diff===2?3:diff===3?4:5;
  var noise=diff===1?75:diff===2?26:diff===3?7:0;
  var ctx={nodes:0,deadline:Date.now()+(msg.timeBudgetMs||1500),aborted:false,qMax:qMax};
  var bestM=legal[0],bestS=-MATE*2,dr=0;
  for(var d=1;d<=diff;d++){
    var sm=[],ibm=bestM,ibs=-MATE*2;
    var ordered=legal.slice().sort(function(x,y){return ord(pos,y,bestM)-ord(pos,x,bestM);});
    var a=-MATE*2,b=MATE*2;
    for(var i=0;i<ordered.length;i++){
      var m=ordered[i];makeM(pos,m,true);
      var sc=-ab(pos,d-1,-b,-a,1,0,ctx);
      unmakeM(pos,true);if(ctx.aborted)break;
      var jit=noise>0?(Math.random()*2-1)*noise:0;
      sm.push({m:m,s:sc+jit});
      if(sc>ibs){ibs=sc;ibm=m;}
      if(sc>a)a=sc;
    }
    if(ctx.aborted)break;
    dr=d;
    if(noise>0&&sm.length>0&&d===diff){sm.sort(function(x,y){return y.s-x.s;});bestM=sm[0].m;bestS=sm[0].s;}
    else{bestM=ibm;bestS=ibs;}
    if(ibs>MATE-50)break;
  }
  self.postMessage({id:msg.id,move:bestM,score:bestS,depthReached:dr,nodes:ctx.nodes});
};
`;

export class ChessAiRunner {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private reqId = 0;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (
      typeof Worker === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return null;
    }
    try {
      const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
      this.workerUrl = URL.createObjectURL(blob);
      this.worker = new Worker(this.workerUrl);
      return this.worker;
    } catch {
      return null;
    }
  }

  public requestMove(
    fen: string,
    hashHistory: string[],
    difficulty: DifficultyLevel,
    onResult: (res: SearchResult) => void
  ): void {
    this.cancelPending();
    const id = ++this.reqId;
    const worker = this.ensureWorker();

    if (worker) {
      worker.onmessage = (ev: MessageEvent<SearchResult & { id: number }>) => {
        if (ev.data?.id !== this.reqId) return;
        onResult({
          move: ev.data.move,
          score: ev.data.score,
          depthReached: ev.data.depthReached,
          nodes: ev.data.nodes,
        });
      };
      worker.onerror = () => {
        if (id !== this.reqId) return;
        const pos = createPositionFromFen(fen);
        pos.hashHistory = [...hashHistory];
        onResult(findBestMoveSync(pos, difficulty, 1200));
      };
      worker.postMessage({
        id,
        fen,
        hashHistory,
        difficulty,
        timeBudgetMs: 1500,
      });
      return;
    }

    // Time-sliced fallback via setTimeout so render frame completes smoothly
    this.activeTimer = setTimeout(() => {
      this.activeTimer = null;
      if (id !== this.reqId) return;
      const pos = createPositionFromFen(fen);
      pos.hashHistory = [...hashHistory];
      onResult(findBestMoveSync(pos, difficulty, 1200));
    }, 35);
  }

  public cancelPending(): void {
    this.reqId++;
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
  }

  public dispose(): void {
    this.cancelPending();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
  }
}
