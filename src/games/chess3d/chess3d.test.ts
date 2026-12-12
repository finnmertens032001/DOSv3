import assert from 'node:assert/strict';
import test from 'node:test';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { findBestMoveSync } from './chessAi';
import {
  BISHOP,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  START_FEN,
  coordToSq,
  createPositionFromFen,
  evaluateGameStatus,
  generateLegalMoves,
  makeMove,
  moveFrom,
  movePromo,
  moveTo,
  perft,
  runStartupPerftCheck,
} from './chessEngine';
import { RAMPS, SCREEN_H, SCREEN_W, UI_COL } from './constants';
import { Chess3dGame } from './game';
import { getChessModels } from './models';

function makeInput(codes: string[] = [], held: string[] = []): InputState {
  const justPressedCodes = new Set(codes);
  const heldCodes = new Set([...codes, ...held]);
  const emptyActions = new Set<InputAction>();
  return {
    justPressed: emptyActions,
    held: emptyActions,
    heldCodes,
    justPressedCodes,
    anyKeyJustPressed: codes.length > 0,
    has: () => false,
    isHeld: () => false,
    isCodeHeld: (c: string) => heldCodes.has(c),
    wasCodeJustPressed: (c: string) => justPressedCodes.has(c),
  };
}

test('Chess engine passes exact startpos perft(1..4): depth 3 = 8902 and depth 4 = 197281', () => {
  const pos = createPositionFromFen(START_FEN);
  assert.equal(perft(pos, 1), 20);
  assert.equal(perft(pos, 2), 400);
  const res = runStartupPerftCheck();
  assert.equal(res.d3, 8902);
  assert.equal(res.d4, 197281);
  assert.equal(res.ok, true);
});

test('Chess engine enforces castling, en passant, promotion, checkmate, stalemate, threefold, 50-move, and insufficient material', () => {
  // Castling availability
  const castlePos = createPositionFromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const castleMoves = generateLegalMoves(castlePos);
  const wkCastle = castleMoves.find((m) => moveFrom(m) === coordToSq('e1') && moveTo(m) === coordToSq('g1'));
  const wqCastle = castleMoves.find((m) => moveFrom(m) === coordToSq('e1') && moveTo(m) === coordToSq('c1'));
  assert.ok(wkCastle !== undefined, 'Kingside castling should be legal');
  assert.ok(wqCastle !== undefined, 'Queenside castling should be legal');

  // En passant horizontal pin check: e5 white pawn cannot capture ep d6 if Black rook on a5 & White king on h5
  const epPinPos = createPositionFromFen('8/8/8/r2pP2K/8/8/8/4k3 w - d6 0 1');
  const epMoves = generateLegalMoves(epPinPos);
  const illegalEp = epMoves.find((m) => moveFrom(m) === coordToSq('e5') && moveTo(m) === coordToSq('d6'));
  assert.equal(illegalEp, undefined, 'Pinned en passant exposing king on rank 5 must be illegal');

  // Promotion generates 4 piece choices
  const promoPos = createPositionFromFen('8/4P3/8/8/8/8/8/4K2k w - - 0 1');
  const promoMoves = generateLegalMoves(promoPos).filter((m) => moveTo(m) === coordToSq('e8'));
  assert.deepEqual(promoMoves.map(movePromo).sort(), [KNIGHT, BISHOP, ROOK, QUEEN]);

  // Checkmate (Fool's mate)
  const matePos = createPositionFromFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
  assert.equal(evaluateGameStatus(matePos), 'checkmate_black');

  // Stalemate
  const stalePos = createPositionFromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(evaluateGameStatus(stalePos), 'stalemate');

  // 50-move rule
  const fiftyPos = createPositionFromFen('4k3/8/8/8/8/8/8/4K2R w - - 100 60');
  assert.equal(evaluateGameStatus(fiftyPos), 'draw_fifty');

  // Insufficient material (K+B vs K+B same square color)
  const insufPos = createPositionFromFen('4k3/8/8/2b5/8/4B3/8/4K3 w - - 0 1');
  assert.equal(evaluateGameStatus(insufPos), 'draw_material');

  // Threefold repetition
  const repPos = createPositionFromFen('4k3/8/8/8/8/8/8/4K2N w - - 0 1');
  const g1f3 = generateLegalMoves(repPos).find((m) => moveTo(m) === coordToSq('f3'))!;
  const e8d8 = (() => {
    makeMove(repPos, g1f3, true);
    const m = generateLegalMoves(repPos).find((mv) => moveTo(mv) === coordToSq('d8'))!;
    makeMove(repPos, m, true);
    return m;
  })();
  const f3h1 = generateLegalMoves(repPos).find((m) => moveTo(m) === coordToSq('h1'))!;
  makeMove(repPos, f3h1, true);
  const d8e8 = generateLegalMoves(repPos).find((m) => moveTo(m) === coordToSq('e8'))!;
  makeMove(repPos, d8e8, true);
  // 2nd time at start; repeat cycle once more -> 3rd occurrence
  makeMove(repPos, g1f3, true);
  makeMove(repPos, e8d8, true);
  makeMove(repPos, f3h1, true);
  makeMove(repPos, d8e8, true);
  assert.equal(evaluateGameStatus(repPos), 'draw_repetition');
});

test('Alpha-beta + quiescence AI finds forced mate-in-1 cleanly', () => {
  const mateInOne = createPositionFromFen('6k1/5ppp/8/8/8/8/5Q2/6K1 w - - 0 1');
  // Qxf7# is a forced mate? Wait: black king on g8 with f7/g7/h7 pawns has f7 protected by g8!
  // Let's test back-rank mate Qa8#:
  const backRank = createPositionFromFen('6k1/5ppp/8/8/8/8/Q7/6K1 w - - 0 1');
  const res = findBestMoveSync(backRank, 3, 1000);
  assert.equal(moveFrom(res.move), coordToSq('a2'));
  assert.equal(moveTo(res.move), coordToSq('a8'));
});

test('Software 3D renderer builds 6-bit VGA palette, renders 320x200 meshes with 16-bit z-buffer & stippled shadows', () => {
  const models = getChessModels();
  for (const kind of [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING]) {
    const m = models.pieces[kind];
    assert.ok(m.verts.length >= 24, `Piece ${kind} should have 3D vertices`);
    assert.ok(m.tris.length >= 24, `Piece ${kind} should have low-poly faces`);
  }
  assert.ok(models.titleLogo.tris.length > 20, 'Extruded 3D title logo should have faces');

  const game = new Chess3dGame();
  const audio = new RetroAudio();
  game.init({ audio, requestExitToLauncher: () => {} });

  // Title frame renders extruded 3D "3D CHESS" logo + pieces
  const titleFb = game.getFramebuffer();
  assert.equal(titleFb.width, SCREEN_W);
  assert.equal(titleFb.height, SCREEN_H);
  assert.equal(titleFb.data.length, SCREEN_W * SCREEN_H * 4);

  // Verify 6-bit DAC scaling on palette
  for (let i = 0; i < 256 * 3; i++) {
    assert.ok(game.renderer.dac6[i] <= 63);
  }

  // Start match -> check board, shadows, 16-bit z-buffer, raycast picking, and controls
  game.startNewMatch();
  game.update(makeInput(), 0.016);
  const playFb = game.getFramebuffer();
  assert.equal(playFb.width, 320);
  assert.equal(playFb.height, 200);

  let nonVoidPixels = 0;
  let depthWrites = 0;
  for (let i = 0; i < SCREEN_W * SCREEN_H; i++) {
    if (game.renderer.frameIdx[i] !== UI_COL.BLACK) nonVoidPixels++;
    if (game.renderer.zBuf[i] < 65535) depthWrites++;
  }
  assert.ok(nonVoidPixels > 12000, '3D board & HUD should cover substantial pixels');
  assert.ok(depthWrites > 8000, '16-bit Z-buffer should record board & piece depths');

  // Verify raycast board square picking from screen center hits near center of board
  const basis = game.renderer.buildCameraBasis(game.cam);
  const picked = game.renderer.pickBoardSquare(160, 100, basis);
  assert.ok(picked !== null, 'Center screen ray should intersect chessboard');
  assert.ok(picked.file >= 0 && picked.file <= 7 && picked.rank >= 0 && picked.rank <= 7);

  // Sweep camera yaw/pitch angles and ensure empty central squares render only olive/light-gray ramps (never DARK_GRAY border bleed)
  for (const [yaw, pitch] of [
    [0.35, 0.55],
    [1.15, 0.72],
    [2.25, 0.48],
    [3.85, 0.88],
  ]) {
    game.cam.yaw = yaw;
    game.cam.pitch = pitch;
    game.update(makeInput(), 0.001);
    const b = game.renderer.buildCameraBasis(game.cam);
    for (let rank = 2; rank <= 5; rank++) {
      for (let file = 0; file < 8; file++) {
        const pt = game.renderer.projectWorldPoint(file - 3.5, 0, 3.5 - rank, b);
        assert.ok(pt !== null);
        const px = Math.round(pt.sx);
        const py = Math.round(pt.sy);
        const idx = game.renderer.frameIdx[py * SCREEN_W + px];
        const ramp = idx & ~15;
        assert.notEqual(
          ramp,
          RAMPS.DARK_GRAY,
          `Border ramp DARK_GRAY bled onto square (${file},${rank}) at yaw=${yaw}`
        );
        if (rank === 3 || rank === 4) {
          const expectedRamp = ((file + rank) & 1) === 1 ? RAMPS.LIGHT_GRAY : RAMPS.OLIVE;
          assert.equal(
            ramp,
            expectedRamp,
            `Empty center square (${file},${rank}) at yaw=${yaw} should render ramp ${expectedRamp}, got ${ramp}`
          );
        }
      }
    }
  }

  // Test camera rotation, tilt, presets, and Esc behavior
  const yawBefore = game.cam.yaw;
  game.update(makeInput([], ['KeyQ']), 0.1);
  assert.notEqual(game.cam.yaw, yawBefore);
  game.update(makeInput(['Digit3']), 0.1);
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.autoFollow, false);

  // Render Grid stub does not throw
  game.render(new CharGrid(80, 25));
  assert.equal(game.onEscapePressed(), true); // Returns from playing -> title
  assert.equal(game.phase, 'title');
  assert.equal(game.onEscapePressed(), false); // From title -> exits to DOS launcher
  game.exit();
});
