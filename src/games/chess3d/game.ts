import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { ChessAudio } from './audio';
import { ChessAiRunner, type DifficultyLevel } from './chessAi';
import {
  BISHOP,
  EMPTY,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  START_FEN,
  clonePosition,
  createPositionFromFen,
  evaluateGameStatus,
  exportFen,
  fileOf,
  formatMoveNotation,
  generateLegalMoves,
  isInCheck,
  makeMove,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  rankOf,
  runStartupPerftCheck,
  sqFromFR,
  sqToCoord,
  type ChessPosition,
  type GameResultStatus,
  type Side,
} from './chessEngine';
import {
  BOARD_THEMES,
  CAMERA_PRESETS,
  DIFFICULTY_LABELS,
  RAMPS,
  SCREEN_H,
  SCREEN_W,
  THEME_ORDER,
  UI_COL,
  type BoardThemeId,
} from './constants';
import { getChessModels } from './models';
import { Vga3dRenderer, type CameraBasis, type CameraState } from './vga3d';

/**
 * ============================================================================
 * 3D CHESS — SHAREWARE VGA EDITION (1991-1993)
 * Full 0x88 chess + Blob-Worker Alpha-Beta AI + 320x200 Software 3D Engine.
 * ============================================================================
 */

export type ChessPhase = 'title' | 'options' | 'playing' | 'promotion' | 'gameover';
export type ChessMode = 'cpu' | 'hotseat';

interface MoveAnim {
  fromFile: number;
  fromRank: number;
  toFile: number;
  toRank: number;
  piece: number;
  rookFromFile?: number;
  rookToFile?: number;
  rookRank?: number;
  rookPiece?: number;
  progress: number;
  duration: number;
}

const PROMO_CHOICES = [QUEEN, ROOK, BISHOP, KNIGHT] as const;
const PIECE_NAMES: Record<number, string> = {
  [PAWN]: 'PAWN',
  [KNIGHT]: 'KNIGHT',
  [BISHOP]: 'BISHOP',
  [ROOK]: 'ROOK',
  [QUEEN]: 'QUEEN',
  [KING]: 'KING',
};

export class Chess3dGame implements GameModule {
  public readonly id = 'chess3d';
  public readonly title = '3D CHESS';
  public readonly subtitle = 'VGA 3D CHESS 92';
  public readonly available = true;

  public phase: ChessPhase = 'title';
  private returnPhaseFromOptions: 'title' | 'playing' = 'title';

  // Game settings
  public mode: ChessMode = 'cpu';
  public humanSide: Side = 1; // In CPU mode: 1 = White, -1 = Black
  public difficulty: DifficultyLevel = 2;
  public themeId: BoardThemeId = 'olive_gray';
  public autoFollow = true;

  // Menus
  private titleMenuIdx = 0;
  private optionsMenuIdx = 0;

  // Chess state
  public pos: ChessPosition;
  public legalMoves: number[] = [];
  public status: GameResultStatus = 'playing';
  public inCheckSide: Side | null = null;
  public moveHistory: string[] = [];
  public lastMoveFrom = -1;
  public lastMoveTo = -1;
  public perftStatus: { d3: number; d4: number; ok: boolean } | null = null;

  // Selection & cursor
  public cursorFile = 4;
  public cursorRank = 1;
  public selectedSq = -1;
  private legalFromSelected: number[] = [];
  private hoveredSq = -1;

  // Promotion popup state
  private pendingPromoFrom = -1;
  private pendingPromoTo = -1;
  private promoSelectedIdx = 0; // Default Queen (index 0)

  // Animation & AI
  private activeAnim: MoveAnim | null = null;
  public aiThinking = false;
  private aiThinkTimer = 0;
  private clock = 0;
  private entryGuardTimer = 0.2;

  // Camera
  public cam: CameraState = {
    yaw: CAMERA_PRESETS.white.yaw,
    pitch: CAMERA_PRESETS.white.pitch,
    dist: CAMERA_PRESETS.white.dist,
    targetX: 0,
    targetY: 0.3,
    targetZ: 0,
  };
  private targetYaw: number = CAMERA_PRESETS.white.yaw;
  private targetPitch: number = CAMERA_PRESETS.white.pitch;
  private targetDist: number = CAMERA_PRESETS.white.dist;
  private lastCamBasis: CameraBasis | null = null;

  // Subsystems
  private ctx: GameContext | null = null;
  public renderer = new Vga3dRenderer();
  private audio = new ChessAudio();
  private ai = new ChessAiRunner();
  private models = getChessModels();

  // Pointer tracking
  private mouseScreenX = 160;
  private mouseScreenY = 100;
  private mouseActive = false;

  constructor() {
    this.pos = createPositionFromFen(START_FEN);
    this.legalMoves = generateLegalMoves(this.pos);
  }

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.audio.bind(ctx.audio);
    void ctx.audio.unlock('chess3d-enter');

    if (!this.perftStatus) {
      this.perftStatus = runStartupPerftCheck();
    }

    this.phase = 'title';
    this.titleMenuIdx = 0;
    this.entryGuardTimer = 0.2;
    this.clock = 0;
    this.aiThinking = false;
    this.activeAnim = null;

    this.attachPointerHooks();
    this.renderCurrentFrame();
  }

  public startNewMatch(): void {
    this.ai.cancelPending();
    this.aiThinking = false;
    this.aiThinkTimer = 0;
    this.activeAnim = null;

    this.pos = createPositionFromFen(START_FEN);
    this.legalMoves = generateLegalMoves(this.pos);
    this.status = 'playing';
    this.inCheckSide = null;
    this.moveHistory = [];
    this.lastMoveFrom = -1;
    this.lastMoveTo = -1;
    this.selectedSq = -1;
    this.legalFromSelected = [];
    this.phase = 'playing';

    if (this.mode === 'cpu' && this.humanSide === -1) {
      this.cursorFile = 4;
      this.cursorRank = 6;
      this.setCameraPreset('black', true);
      this.maybeTriggerAiTurn();
    } else {
      this.cursorFile = 4;
      this.cursorRank = 1;
      this.setCameraPreset('white', true);
    }

    this.renderCurrentFrame();
  }

  private setCameraPreset(preset: keyof typeof CAMERA_PRESETS, immediate = false): void {
    const p = CAMERA_PRESETS[preset];
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetDist = p.dist;
    if (immediate) {
      this.cam.yaw = p.yaw;
      this.cam.pitch = p.pitch;
      this.cam.dist = p.dist;
    }
  }

  private applyAutoFollowCamera(): void {
    if (!this.autoFollow) return;
    if (this.mode === 'cpu') {
      this.targetYaw = this.humanSide === 1 ? CAMERA_PRESETS.white.yaw : CAMERA_PRESETS.black.yaw;
    } else {
      this.targetYaw = this.pos.turn === 1 ? CAMERA_PRESETS.white.yaw : CAMERA_PRESETS.black.yaw;
    }
  }

  // --------------------------------------------------------------------------
  // POINTER HOOKS
  // --------------------------------------------------------------------------

  private attachPointerHooks(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('contextmenu', this.handleContextMenu);
  }

  private detachPointerHooks(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('contextmenu', this.handleContextMenu);
  }

  private updateMousePos(clientX: number, clientY: number): void {
    const uv = this.ctx?.clientToScreenUV?.(clientX, clientY);
    if (uv) {
      this.mouseScreenX = Math.max(0, Math.min(SCREEN_W - 1, Math.round(uv.u * SCREEN_W)));
      this.mouseScreenY = Math.max(0, Math.min(SCREEN_H - 1, Math.round(uv.v * SCREEN_H)));
    } else if (typeof window !== 'undefined') {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.mouseScreenX = Math.max(0, Math.min(SCREEN_W - 1, Math.round((clientX / w) * SCREEN_W)));
      this.mouseScreenY = Math.max(0, Math.min(SCREEN_H - 1, Math.round((clientY / h) * SCREEN_H)));
    }
    this.mouseActive = true;
  }

  private handleContextMenu = (e: MouseEvent): void => {
    if (this.phase === 'playing' && this.selectedSq >= 0) {
      e.preventDefault();
      this.selectedSq = -1;
      this.legalFromSelected = [];
      this.audio.playDeselect();
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    this.updateMousePos(e.clientX, e.clientY);
    if (this.phase === 'playing' && this.lastCamBasis) {
      const hit = this.renderer.pickBoardSquare(this.mouseScreenX, this.mouseScreenY, this.lastCamBasis);
      this.hoveredSq = hit ? sqFromFR(hit.file, hit.rank) : -1;
    } else {
      this.hoveredSq = -1;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    this.updateMousePos(e.clientX, e.clientY);

    if (e.button === 2) {
      if (this.phase === 'playing' && this.selectedSq >= 0) {
        this.selectedSq = -1;
        this.legalFromSelected = [];
        this.audio.playDeselect();
      }
      return;
    }
    if (e.button !== 0 || this.entryGuardTimer > 0) return;

    if (this.phase === 'title') {
      this.handleTitleClick(this.mouseScreenX, this.mouseScreenY);
    } else if (this.phase === 'options') {
      this.handleOptionsClick(this.mouseScreenX, this.mouseScreenY);
    } else if (this.phase === 'promotion') {
      this.handlePromotionClick(this.mouseScreenX, this.mouseScreenY);
    } else if (this.phase === 'gameover') {
      this.startNewMatch();
      this.audio.playMenuSelect();
    } else if (this.phase === 'playing' && this.lastCamBasis) {
      const hit = this.renderer.pickBoardSquare(this.mouseScreenX, this.mouseScreenY, this.lastCamBasis);
      if (hit) {
        this.cursorFile = hit.file;
        this.cursorRank = hit.rank;
        this.activateSquare(sqFromFR(hit.file, hit.rank));
      }
    }
  };

  // --------------------------------------------------------------------------
  // UPDATE LOOP
  // --------------------------------------------------------------------------

  public update(input: InputState, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    this.clock += safeDt;
    if (this.entryGuardTimer > 0) {
      this.entryGuardTimer = Math.max(0, this.entryGuardTimer - Math.min(Math.max(dt, 0.001), 0.5));
    }

    if (input.wasCodeJustPressed('KeyM')) {
      this.ctx?.audio.toggle();
    }

    if (this.phase === 'title') {
      this.updateTitleInput(input);
    } else if (this.phase === 'options') {
      this.updateOptionsInput(input);
    } else if (this.phase === 'promotion') {
      this.updatePromotionInput(input);
    } else if (this.phase === 'gameover') {
      this.updateCamera(input, safeDt);
      if (
        this.entryGuardTimer <= 0 &&
        (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space'))
      ) {
        this.audio.playMenuSelect();
        this.startNewMatch();
      }
    } else {
      this.updatePlaying(input, safeDt);
    }

    this.renderCurrentFrame();
  }

  public onEscapePressed(): boolean {
    if (this.phase === 'options') {
      this.phase = this.returnPhaseFromOptions;
      this.audio.playMenuMove();
      return true;
    }
    if (this.phase === 'promotion') {
      this.phase = 'playing';
      this.pendingPromoFrom = -1;
      this.pendingPromoTo = -1;
      this.audio.playDeselect();
      return true;
    }
    if (this.phase === 'playing' || this.phase === 'gameover') {
      this.ai.cancelPending();
      this.aiThinking = false;
      this.phase = 'title';
      this.entryGuardTimer = 0.15;
      this.audio.playMenuMove();
      return true;
    }
    // From title screen, allow Esc to exit back to the DOS launcher
    return false;
  }

  // --------------------------------------------------------------------------
  // TITLE & OPTIONS INPUT
  // --------------------------------------------------------------------------

  private updateTitleInput(input: InputState): void {
    if (this.entryGuardTimer > 0) return;

    const itemCount = 6;
    if (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('KeyW')) {
      this.titleMenuIdx = (this.titleMenuIdx - 1 + itemCount) % itemCount;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowDown') || input.wasCodeJustPressed('KeyS')) {
      this.titleMenuIdx = (this.titleMenuIdx + 1) % itemCount;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowLeft') || input.wasCodeJustPressed('KeyA')) {
      this.stepTitleItem(-1);
    } else if (
      input.wasCodeJustPressed('ArrowRight') ||
      input.wasCodeJustPressed('KeyD') ||
      input.wasCodeJustPressed('Enter') ||
      input.wasCodeJustPressed('Space')
    ) {
      this.stepTitleItem(1, input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space'));
    }
  }

  private stepTitleItem(dir: number, isEnter = false): void {
    if (this.titleMenuIdx === 0) {
      if (isEnter) {
        this.audio.playMenuSelect();
        this.startNewMatch();
        return;
      }
      this.mode = this.mode === 'cpu' ? 'hotseat' : 'cpu';
      this.audio.playMenuMove();
    } else if (this.titleMenuIdx === 1) {
      this.mode = this.mode === 'cpu' ? 'hotseat' : 'cpu';
      this.audio.playMenuMove();
    } else if (this.titleMenuIdx === 2) {
      this.humanSide = this.humanSide === 1 ? -1 : 1;
      this.audio.playMenuMove();
    } else if (this.titleMenuIdx === 3) {
      const next = ((this.difficulty - 1 + dir + 4) % 4) + 1;
      this.difficulty = next as DifficultyLevel;
      this.audio.playMenuMove();
    } else if (this.titleMenuIdx === 4) {
      const idx = (THEME_ORDER.indexOf(this.themeId) + dir + THEME_ORDER.length) % THEME_ORDER.length;
      this.themeId = THEME_ORDER[idx];
      this.audio.playMenuMove();
    } else if (this.titleMenuIdx === 5) {
      this.returnPhaseFromOptions = 'title';
      this.optionsMenuIdx = 0;
      this.phase = 'options';
      this.audio.playMenuSelect();
    }
  }

  private handleTitleClick(sx: number, sy: number): void {
    const menuY0 = 98;
    const rowH = 14;
    if (sx < 44 || sx > 276) return;
    for (let i = 0; i < 6; i++) {
      const ry = menuY0 + i * rowH;
      if (sy >= ry && sy < ry + rowH) {
        this.titleMenuIdx = i;
        this.stepTitleItem(1, i === 0 || i === 5);
        return;
      }
    }
  }

  private updateOptionsInput(input: InputState): void {
    const count = this.returnPhaseFromOptions === 'playing' ? 7 : 6;
    if (input.wasCodeJustPressed('KeyO') || input.wasCodeJustPressed('KeyP')) {
      this.phase = this.returnPhaseFromOptions;
      this.audio.playMenuMove();
      return;
    }
    if (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('KeyW')) {
      this.optionsMenuIdx = (this.optionsMenuIdx - 1 + count) % count;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowDown') || input.wasCodeJustPressed('KeyS')) {
      this.optionsMenuIdx = (this.optionsMenuIdx + 1) % count;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowLeft') || input.wasCodeJustPressed('KeyA')) {
      this.stepOptionsItem(-1);
    } else if (
      input.wasCodeJustPressed('ArrowRight') ||
      input.wasCodeJustPressed('KeyD') ||
      input.wasCodeJustPressed('Enter') ||
      input.wasCodeJustPressed('Space')
    ) {
      this.stepOptionsItem(1, input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space'));
    }
  }

  private stepOptionsItem(dir: number, isEnter = false): void {
    if (this.optionsMenuIdx === 0) {
      const idx = (THEME_ORDER.indexOf(this.themeId) + dir + THEME_ORDER.length) % THEME_ORDER.length;
      this.themeId = THEME_ORDER[idx];
      this.audio.playMenuMove();
    } else if (this.optionsMenuIdx === 1) {
      this.autoFollow = !this.autoFollow;
      this.audio.playMenuMove();
    } else if (this.optionsMenuIdx === 2) {
      this.renderer.snapVertices = !this.renderer.snapVertices;
      this.audio.playMenuMove();
    } else if (this.optionsMenuIdx === 3) {
      this.renderer.ditherLargeFaces = !this.renderer.ditherLargeFaces;
      this.audio.playMenuMove();
    } else if (this.optionsMenuIdx === 4) {
      const next = ((this.difficulty - 1 + dir + 4) % 4) + 1;
      this.difficulty = next as DifficultyLevel;
      this.audio.playMenuMove();
    } else if (this.optionsMenuIdx === 5) {
      this.phase = this.returnPhaseFromOptions;
      this.audio.playMenuSelect();
    } else if (this.optionsMenuIdx === 6 && isEnter) {
      this.phase = 'title';
      this.ai.cancelPending();
      this.aiThinking = false;
      this.audio.playMenuSelect();
    }
  }

  private handleOptionsClick(sx: number, sy: number): void {
    if (sx < 40 || sx > 280) return;
    const count = this.returnPhaseFromOptions === 'playing' ? 7 : 6;
    for (let i = 0; i < count; i++) {
      const ry = 54 + i * 16;
      if (sy >= ry && sy < ry + 14) {
        this.optionsMenuIdx = i;
        this.stepOptionsItem(1, true);
        return;
      }
    }
  }

  // --------------------------------------------------------------------------
  // PLAYING, CAMERA & PROMOTION INPUT
  // --------------------------------------------------------------------------

  private updateCamera(input: InputState, dt: number): void {
    const rotSpeed = 1.65;
    const tiltSpeed = 1.15;
    const zoomSpeed = 6.5;

    if (input.isCodeHeld('KeyQ')) this.targetYaw -= rotSpeed * dt;
    if (input.isCodeHeld('KeyE')) this.targetYaw += rotSpeed * dt;
    if (input.isCodeHeld('KeyW')) this.targetPitch = Math.min(1.46, this.targetPitch + tiltSpeed * dt);
    if (input.isCodeHeld('KeyS')) this.targetPitch = Math.max(0.24, this.targetPitch - tiltSpeed * dt);
    if (input.isCodeHeld('Equal') || input.isCodeHeld('NumpadAdd')) {
      this.targetDist = Math.max(7.4, this.targetDist - zoomSpeed * dt);
    }
    if (input.isCodeHeld('Minus') || input.isCodeHeld('NumpadSubtract')) {
      this.targetDist = Math.min(21.0, this.targetDist + zoomSpeed * dt);
    }

    if (input.wasCodeJustPressed('Digit1') || input.wasCodeJustPressed('Numpad1')) {
      this.setCameraPreset('white');
      this.audio.playCursor();
    } else if (input.wasCodeJustPressed('Digit2') || input.wasCodeJustPressed('Numpad2')) {
      this.setCameraPreset('black');
      this.audio.playCursor();
    } else if (input.wasCodeJustPressed('Digit3') || input.wasCodeJustPressed('Numpad3')) {
      this.setCameraPreset('top');
      this.audio.playCursor();
    } else if (input.wasCodeJustPressed('Digit4') || input.wasCodeJustPressed('Numpad4')) {
      this.setCameraPreset('side');
      this.audio.playCursor();
    }

    if (input.wasCodeJustPressed('KeyV')) {
      this.autoFollow = !this.autoFollow;
      this.audio.playMenuMove();
      if (this.autoFollow) this.applyAutoFollowCamera();
    }

    // Smoothly interpolate spherical coordinates (shortest angular wrap for yaw)
    const lerpT = Math.min(1, dt * 8.5);
    let dy = (this.targetYaw - this.cam.yaw) % (Math.PI * 2);
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    this.cam.yaw += dy * lerpT;
    this.cam.pitch += (this.targetPitch - this.cam.pitch) * lerpT;
    this.cam.dist += (this.targetDist - this.cam.dist) * lerpT;
  }

  private updatePlaying(input: InputState, dt: number): void {
    this.updateCamera(input, dt);

    if (input.wasCodeJustPressed('KeyO') || input.wasCodeJustPressed('KeyP')) {
      this.returnPhaseFromOptions = 'playing';
      this.optionsMenuIdx = 0;
      this.phase = 'options';
      this.audio.playMenuSelect();
      return;
    }

    if (this.aiThinking) {
      this.aiThinkTimer += dt;
    }

    // Advance active piece movement animation
    if (this.activeAnim) {
      this.activeAnim.progress += dt / this.activeAnim.duration;
      if (this.activeAnim.progress >= 1) {
        this.activeAnim = null;
        this.afterMoveAnimationFinished();
      }
      return;
    }

    // Wait while CPU searches
    if (this.isCpuTurn()) {
      return;
    }

    // Keyboard cursor navigation aligned with camera view direction
    let dRight = 0;
    let dUp = 0;
    if (input.wasCodeJustPressed('ArrowLeft')) dRight = -1;
    else if (input.wasCodeJustPressed('ArrowRight')) dRight = 1;
    else if (input.wasCodeJustPressed('ArrowUp')) dUp = 1;
    else if (input.wasCodeJustPressed('ArrowDown')) dUp = -1;

    if (dRight !== 0 || dUp !== 0) {
      const { df, dr } = this.screenStepToBoardDelta(dRight, dUp);
      this.cursorFile = Math.max(0, Math.min(7, this.cursorFile + df));
      this.cursorRank = Math.max(0, Math.min(7, this.cursorRank + dr));
      this.audio.playCursor();
    }

    if (input.wasCodeJustPressed('Backspace') && this.selectedSq >= 0) {
      this.selectedSq = -1;
      this.legalFromSelected = [];
      this.audio.playDeselect();
      return;
    }

    if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
      this.activateSquare(sqFromFR(this.cursorFile, this.cursorRank));
    }
  }

  private screenStepToBoardDelta(dRight: number, dUp: number): { df: number; dr: number } {
    // Camera forward projected onto XZ plane: (-sin(yaw), -cos(yaw))
    const sinY = Math.sin(this.cam.yaw);
    const cosY = Math.cos(this.cam.yaw);
    // Screen Up on board = toward camera forward; Screen Right = camera right (+cosY, -sinY)
    const wx = dRight * cosY - dUp * sinY;
    const wz = -dRight * sinY - dUp * cosY;
    // file increases along +X, rank increases along -Z
    const df = Math.abs(wx) >= Math.abs(wz) ? Math.sign(wx) : 0;
    const dr = Math.abs(wz) > Math.abs(wx) ? Math.sign(-wz) : 0;
    return { df, dr };
  }

  private isCpuTurn(): boolean {
    return this.mode === 'cpu' && this.status === 'playing' && this.pos.turn !== this.humanSide;
  }

  public activateSquare(sq: number): void {
    if (this.phase !== 'playing' || this.activeAnim || this.isCpuTurn()) return;

    // 1. If a piece is already selected, see if clicking/confirming a legal destination
    if (this.selectedSq >= 0) {
      if (sq === this.selectedSq) {
        this.selectedSq = -1;
        this.legalFromSelected = [];
        this.audio.playDeselect();
        return;
      }

      const matching = this.legalFromSelected.filter((m) => moveTo(m) === sq);
      if (matching.length > 0) {
        if (matching.length > 1 && movePromo(matching[0]) !== 0) {
          // Pawn promotion popup!
          this.pendingPromoFrom = this.selectedSq;
          this.pendingPromoTo = sq;
          this.promoSelectedIdx = 0; // Default Queen
          this.phase = 'promotion';
          this.audio.playSelect();
          return;
        }
        this.commitMove(matching[0]);
        return;
      }
    }

    // 2. Otherwise select friendly piece on `sq`
    const pc = this.pos.board[sq];
    if (pc !== EMPTY && (pc > 0 ? 1 : -1) === this.pos.turn) {
      const moves = this.legalMoves.filter((m) => moveFrom(m) === sq);
      if (moves.length > 0) {
        this.selectedSq = sq;
        this.legalFromSelected = moves;
        this.audio.playSelect();
      } else {
        this.audio.playBlocked();
      }
    } else if (this.selectedSq >= 0) {
      this.selectedSq = -1;
      this.legalFromSelected = [];
      this.audio.playDeselect();
    }
  }

  private updatePromotionInput(input: InputState): void {
    if (input.wasCodeJustPressed('KeyQ')) {
      this.confirmPromotion(QUEEN);
    } else if (input.wasCodeJustPressed('KeyR')) {
      this.confirmPromotion(ROOK);
    } else if (input.wasCodeJustPressed('KeyB')) {
      this.confirmPromotion(BISHOP);
    } else if (input.wasCodeJustPressed('KeyN')) {
      this.confirmPromotion(KNIGHT);
    } else if (input.wasCodeJustPressed('ArrowLeft') || input.wasCodeJustPressed('KeyA')) {
      this.promoSelectedIdx = (this.promoSelectedIdx + 3) % 4;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowRight') || input.wasCodeJustPressed('KeyD')) {
      this.promoSelectedIdx = (this.promoSelectedIdx + 1) % 4;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
      this.confirmPromotion(PROMO_CHOICES[this.promoSelectedIdx]);
    }
  }

  private handlePromotionClick(sx: number, sy: number): void {
    // Box sits at x=64..256, y=72..126; 4 button slots at x=76+i*44, width 38
    if (sy < 92 || sy > 118) return;
    for (let i = 0; i < 4; i++) {
      const bx = 76 + i * 44;
      if (sx >= bx && sx < bx + 38) {
        this.confirmPromotion(PROMO_CHOICES[i]);
        return;
      }
    }
  }

  private confirmPromotion(promoPiece: number): void {
    const move = this.legalMoves.find(
      (m) =>
        moveFrom(m) === this.pendingPromoFrom &&
        moveTo(m) === this.pendingPromoTo &&
        movePromo(m) === promoPiece
    );
    this.phase = 'playing';
    this.pendingPromoFrom = -1;
    this.pendingPromoTo = -1;
    if (move !== undefined) {
      this.audio.playPromote();
      this.commitMove(move);
    }
  }

  public commitMove(move: number): void {
    const before = clonePosition(this.pos);
    const notation = formatMoveNotation(before, move);

    const from = moveFrom(move);
    const to = moveTo(move);
    const flags = moveFlags(move);
    const movedPc = this.pos.board[from];

    makeMove(this.pos, move, true);
    this.moveHistory.push(notation);
    this.lastMoveFrom = from;
    this.lastMoveTo = to;
    this.selectedSq = -1;
    this.legalFromSelected = [];

    // Audio cue
    if (flags & FLAG_CASTLE) {
      this.audio.playCastle();
    } else if (flags & FLAG_CAPTURE) {
      this.audio.playCapture();
    } else {
      this.audio.playMoveLand();
    }

    // Build smooth 3D piece slide animation
    const anim: MoveAnim = {
      fromFile: fileOf(from),
      fromRank: rankOf(from),
      toFile: fileOf(to),
      toRank: rankOf(to),
      piece: movedPc,
      progress: 0,
      duration: 0.22,
    };
    if (flags & FLAG_CASTLE) {
      const rk = rankOf(to);
      const isKingSide = fileOf(to) === 6;
      anim.rookFromFile = isKingSide ? 7 : 0;
      anim.rookToFile = isKingSide ? 5 : 3;
      anim.rookRank = rk;
      anim.rookPiece = this.pos.board[sqFromFR(anim.rookToFile, rk)];
    }
    this.activeAnim = anim;

    this.legalMoves = generateLegalMoves(this.pos);
    this.status = evaluateGameStatus(this.pos, this.legalMoves);
    this.inCheckSide = isInCheck(this.pos, this.pos.turn) ? this.pos.turn : null;

    if (this.status !== 'playing') {
      if (this.status === 'checkmate_white') {
        if (this.mode === 'cpu' && this.humanSide === -1) this.audio.playDefeat();
        else this.audio.playVictory();
      } else if (this.status === 'checkmate_black') {
        if (this.mode === 'cpu' && this.humanSide === 1) this.audio.playDefeat();
        else this.audio.playVictory();
      } else {
        this.audio.playCheck();
      }
    } else if (this.inCheckSide !== null) {
      this.audio.playCheck();
    }
  }

  private afterMoveAnimationFinished(): void {
    if (this.status !== 'playing') {
      this.phase = 'gameover';
      this.entryGuardTimer = 0.25;
      return;
    }
    this.applyAutoFollowCamera();
    this.maybeTriggerAiTurn();
  }

  private maybeTriggerAiTurn(): void {
    if (!this.isCpuTurn() || this.aiThinking || this.phase !== 'playing') return;
    this.aiThinking = true;
    this.aiThinkTimer = 0;

    const fen = exportFen(this.pos);
    const history = [...this.pos.hashHistory];
    this.ai.requestMove(fen, history, this.difficulty, (res) => {
      this.aiThinking = false;
      if (this.phase !== 'playing' || !this.isCpuTurn()) return;
      if (res.move !== 0) {
        this.commitMove(res.move);
      }
    });
  }

  // --------------------------------------------------------------------------
  // RENDERING (320x200 SOFTWARE 3D VGA)
  // --------------------------------------------------------------------------

  private renderCurrentFrame(): void {
    const r = this.renderer;
    r.clear(UI_COL.BLACK);

    if (this.phase === 'title') {
      this.renderTitleScreen();
      return;
    }

    this.renderBoardScene();
    this.renderInGameHud();

    if (this.phase === 'promotion') {
      this.renderPromotionPopup();
    } else if (this.phase === 'options') {
      this.renderOptionsPopup();
    } else if (this.phase === 'gameover') {
      this.renderGameOverPopup();
    }
  }

  private renderTitleScreen(): void {
    const r = this.renderer;
    const theme = BOARD_THEMES[this.themeId];

    // Live 3D showcase camera overlooking spinning Knight & King + Extruded 3D "3D CHESS" title
    const titleCam: CameraState = {
      yaw: 0,
      pitch: 0.26,
      dist: 8.6,
      targetX: 0,
      targetY: 0.3,
      targetZ: 0,
    };
    const basis = r.buildCameraBasis(titleCam);

    // Extruded metallic 3D "3D CHESS" title letters floating cleanly at the top
    const wobY = Math.sin(this.clock * 0.8) * 0.22;
    const wobX = Math.sin(this.clock * 1.15) * 0.08;
    r.drawMesh(this.models.titleLogo, basis, RAMPS.METALLIC, 0, 1.88, 0.4, wobY, 0.78, wobX, 0.08);

    // Two rotating showcase pieces flanking behind/beside menu
    const spin = this.clock * 0.9;
    r.drawMesh(
      this.models.pieces[KNIGHT],
      basis,
      theme.whitePieceRamp,
      -2.65,
      -0.35,
      0.5,
      spin,
      1.15
    );
    r.drawMesh(
      this.models.pieces[KING],
      basis,
      theme.blackPieceRamp,
      2.65,
      -0.45,
      0.5,
      -spin * 0.85,
      1.1
    );

    // Classic early-90s VGA menu box
    r.drawBox(40, 86, 240, 104, UI_COL.BLUE, UI_COL.CYAN, UI_COL.BLUE_LIGHT);
    r.drawText8Centered(90, 'SHAREWARE VGA EDITION (1992)', UI_COL.YELLOW, UI_COL.BLACK);

    const rows = [
      'START NEW GAME',
      `MODE: ${this.mode === 'cpu' ? 'VS COMPUTER' : '2 PLAYERS HOTSEAT'}`,
      `SIDE: ${this.mode === 'cpu' ? (this.humanSide === 1 ? 'WHITE' : 'BLACK') : 'WHITE/BLACK'}`,
      `DIFFICULTY: ${DIFFICULTY_LABELS[this.difficulty]}`,
      `THEME: ${theme.label}`,
      'OPTIONS & DISPLAY...',
    ];

    for (let i = 0; i < rows.length; i++) {
      const y = 102 + i * 13;
      const sel = i === this.titleMenuIdx;
      if (sel) {
        r.fillRect(46, y - 1, 228, 11, UI_COL.CYAN);
        r.drawText8(54, y + 1, `> ${rows[i]}`, UI_COL.BLACK);
      } else {
        r.drawText8(54, y + 1, `  ${rows[i]}`, UI_COL.WHITE, UI_COL.BLACK);
      }
    }

    r.drawText8Centered(191, '[UP/DN] SEL  [L/R/ENT] SET  [ESC] DOS', UI_COL.GRAY);
  }

  private renderBoardScene(): void {
    const r = this.renderer;
    const theme = BOARD_THEMES[this.themeId];
    const basis = r.buildCameraBasis(this.cam);
    this.lastCamBasis = basis;

    // 1. Raised board border slab + underside
    r.drawMesh(this.models.boardFrame, basis, theme.borderRamp, 0, 0, 0);

    // 2. 64 checkerboard squares
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const isLight = ((file + rank) & 1) === 1;
        const ramp = isLight ? theme.lightSquareRamp : theme.darkSquareRamp;
        const wx = file - 3.5;
        const wz = 3.5 - rank;
        r.drawMesh(this.models.boardTile, basis, ramp, wx, 0, wz);
      }
    }

    // 3. Last move, check, legal target, selected & cursor square highlights
    if (this.lastMoveFrom >= 0 && this.lastMoveTo >= 0) {
      r.drawBoardSquareHighlight(
        fileOf(this.lastMoveFrom),
        rankOf(this.lastMoveFrom),
        basis,
        UI_COL.AMBER,
        0.04
      );
      r.drawBoardSquareHighlight(
        fileOf(this.lastMoveTo),
        rankOf(this.lastMoveTo),
        basis,
        UI_COL.AMBER,
        0.04
      );
    }

    if (this.inCheckSide !== null) {
      const kSq = this.inCheckSide === 1 ? this.pos.wKingSq : this.pos.bKingSq;
      if (kSq >= 0 && Math.floor(this.clock * 4) % 2 === 0) {
        r.drawBoardSquareHighlight(fileOf(kSq), rankOf(kSq), basis, UI_COL.RED, 0.05);
      }
    }

    for (let i = 0; i < this.legalFromSelected.length; i++) {
      const m = this.legalFromSelected[i];
      const to = moveTo(m);
      const isCap = (moveFlags(m) & FLAG_CAPTURE) !== 0;
      r.drawBoardSquareHighlight(
        fileOf(to),
        rankOf(to),
        basis,
        isCap ? UI_COL.RED : UI_COL.GREEN,
        0.14,
        true
      );
    }

    if (this.selectedSq >= 0) {
      r.drawBoardSquareHighlight(
        fileOf(this.selectedSq),
        rankOf(this.selectedSq),
        basis,
        UI_COL.YELLOW,
        0.05
      );
    }

    if (this.hoveredSq >= 0 && this.mouseActive) {
      r.drawBoardSquareHighlight(
        fileOf(this.hoveredSq),
        rankOf(this.hoveredSq),
        basis,
        UI_COL.WHITE,
        0.10
      );
    }

    r.drawBoardSquareHighlight(this.cursorFile, this.cursorRank, basis, UI_COL.CYAN, 0.07);

    // 4. Collect pieces (accounting for active slide animation)
    interface RenderPiece {
      wx: number;
      wy: number;
      wz: number;
      piece: number;
    }
    const drawList: RenderPiece[] = [];
    const anim = this.activeAnim;
    const animDestSq = anim ? sqFromFR(anim.toFile, anim.toRank) : -1;
    const animRookDestSq =
      anim && anim.rookToFile !== undefined && anim.rookRank !== undefined
        ? sqFromFR(anim.rookToFile, anim.rookRank)
        : -1;

    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const sq = sqFromFR(file, rank);
        const pc = this.pos.board[sq];
        if (pc === EMPTY) continue;

        if (anim && sq === animDestSq) {
          const t = Math.min(1, Math.max(0, anim.progress));
          const smooth = t * t * (3 - 2 * t);
          const fPos = anim.fromFile + (anim.toFile - anim.fromFile) * smooth;
          const rPos = anim.fromRank + (anim.toRank - anim.fromRank) * smooth;
          const hop = Math.sin(t * Math.PI) * 0.42;
          drawList.push({
            wx: fPos - 3.5,
            wy: hop,
            wz: 3.5 - rPos,
            piece: pc,
          });
        } else if (
          anim &&
          sq === animRookDestSq &&
          anim.rookFromFile !== undefined &&
          anim.rookToFile !== undefined &&
          anim.rookRank !== undefined
        ) {
          const t = Math.min(1, Math.max(0, anim.progress));
          const smooth = t * t * (3 - 2 * t);
          const fPos = anim.rookFromFile + (anim.rookToFile - anim.rookFromFile) * smooth;
          drawList.push({
            wx: fPos - 3.5,
            wy: 0,
            wz: 3.5 - anim.rookRank,
            piece: pc,
          });
        } else {
          drawList.push({
            wx: file - 3.5,
            wy: 0,
            wz: 3.5 - rank,
            piece: pc,
          });
        }
      }
    }

    // 5. Stippled 50% checkerboard elliptical shadows under every piece
    for (let i = 0; i < drawList.length; i++) {
      const p = drawList[i];
      const absPc = Math.abs(p.piece);
      const rad = absPc === PAWN ? 0.31 : absPc >= QUEEN ? 0.39 : 0.35;
      r.drawEllipticalShadow(p.wx + 0.08, p.wz - 0.05, rad, rad * 0.88, basis);
    }

    // 6. Low-poly chess pieces
    for (let i = 0; i < drawList.length; i++) {
      const p = drawList[i];
      const absPc = Math.abs(p.piece);
      const mesh = this.models.pieces[absPc];
      if (!mesh) continue;
      const ramp = p.piece > 0 ? theme.whitePieceRamp : theme.blackPieceRamp;
      // White knights face -Z (rotY=0), Black knights face +Z (rotY=Math.PI)
      const rotY = p.piece > 0 ? 0 : Math.PI;
      r.drawMesh(mesh, basis, ramp, p.wx, p.wy, p.wz, rotY, 1.0);
    }
  }

  private renderInGameHud(): void {
    const r = this.renderer;

    // Top bar (14 px)
    r.fillRect(0, 0, SCREEN_W, 13, UI_COL.DARK_GRAY);
    for (let x = 0; x < SCREEN_W; x++) r.plotPixel(x, 13, UI_COL.BORDER);

    const turnStr = this.pos.turn === 1 ? 'WHITE' : 'BLACK';
    let statusStr = `${turnStr} TURN`;
    let statusCol: number = this.pos.turn === 1 ? UI_COL.WHITE : UI_COL.CYAN;

    if (this.aiThinking) {
      const dots = '.'.repeat((Math.floor(this.clock * 4) % 3) + 1);
      statusStr = `CPU THINK${dots}`;
      statusCol = UI_COL.YELLOW;
    } else if (this.inCheckSide !== null && this.status === 'playing') {
      statusStr = `${turnStr} CHECK!`;
      statusCol = UI_COL.RED;
    }

    r.drawText8(4, 3, statusStr, statusCol);

    const lastMove = this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1] : '--';
    const moveNum = Math.ceil(this.moveHistory.length / 2);
    const moveText = this.moveHistory.length > 0 ? `#${moveNum}:${lastMove}` : 'START';
    r.drawText8(136, 3, moveText.slice(0, 11), UI_COL.GRAY);

    const mat = this.computeMaterialDiff();
    const matStr = mat === 0 ? 'EVEN' : mat > 0 ? `W+${mat}` : `B+${-mat}`;
    const muteStr = this.ctx && !this.ctx.audio.enabled ? 'MUTE' : 'SND';
    r.drawText8(232, 3, `${matStr} ${muteStr}`, UI_COL.AMBER);

    // Bottom bar (20 px)
    r.fillRect(0, SCREEN_H - 20, SCREEN_W, 20, UI_COL.DARK_GRAY);
    for (let x = 0; x < SCREEN_W; x++) r.plotPixel(x, SCREEN_H - 20, UI_COL.BORDER);

    const curSq = sqFromFR(this.cursorFile, this.cursorRank);
    const curPc = this.pos.board[curSq];
    const pcLabel = curPc === 0 ? 'EMPTY' : `${curPc > 0 ? 'W' : 'B'}-${PIECE_NAMES[Math.abs(curPc)]}`;
    const selStr = this.selectedSq >= 0 ? `SEL:${sqToCoord(this.selectedSq)}` : 'SEL:--';
    r.drawText8(4, SCREEN_H - 18, `SQ:${sqToCoord(curSq)} ${pcLabel}`.slice(0, 21), UI_COL.CYAN);
    r.drawText8(184, SCREEN_H - 18, `${selStr} [O]OPT`, UI_COL.YELLOW);

    const camHint = `Q/E:ROT W/S:TILT +-:ZM V:${this.autoFollow ? 'ON' : 'OFF'}`;
    r.drawText8(4, SCREEN_H - 9, camHint, UI_COL.GRAY);
  }

  private computeMaterialDiff(): number {
    const vals = [0, 1, 3, 3, 5, 9, 0];
    let diff = 0;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const pc = this.pos.board[(r << 4) | f];
        if (pc !== 0) {
          diff += (pc > 0 ? 1 : -1) * vals[Math.abs(pc)];
        }
      }
    }
    return diff;
  }

  private renderPromotionPopup(): void {
    const r = this.renderer;
    r.drawBox(60, 68, 200, 60, UI_COL.BLUE, UI_COL.YELLOW, UI_COL.BLUE_LIGHT);
    r.drawText8Centered(74, 'PAWN PROMOTION!', UI_COL.YELLOW, UI_COL.BLACK);
    r.drawText8Centered(84, 'CHOOSE PIECE:', UI_COL.WHITE);

    const labels = ['Q', 'R', 'B', 'N'];
    for (let i = 0; i < 4; i++) {
      const bx = 76 + i * 44;
      const sel = i === this.promoSelectedIdx;
      r.drawBox(
        bx,
        96,
        38,
        18,
        sel ? UI_COL.CYAN : UI_COL.DARK_GRAY,
        UI_COL.WHITE,
        UI_COL.BLACK
      );
      r.drawText8(bx + 15, 101, labels[i], sel ? UI_COL.BLACK : UI_COL.WHITE);
    }
  }

  private renderOptionsPopup(): void {
    const r = this.renderer;
    const theme = BOARD_THEMES[this.themeId];
    const inGame = this.returnPhaseFromOptions === 'playing';
    const boxH = inGame ? 142 : 126;

    r.drawBox(32, 32, 256, boxH, UI_COL.BLUE, UI_COL.CYAN, UI_COL.BLUE_LIGHT);
    r.drawText8Centered(38, '3D CHESS - OPTIONS', UI_COL.YELLOW, UI_COL.BLACK);

    const rows = [
      `THEME: ${theme.label}`,
      `AUTO-FOLLOW CAM: ${this.autoFollow ? 'ON' : 'OFF'}`,
      `VERTEX SNAP WOBBLE: ${this.renderer.snapVertices ? 'ON' : 'OFF'}`,
      `LARGE FACE DITHER: ${this.renderer.ditherLargeFaces ? 'ON' : 'OFF'}`,
      `CPU DIFFICULTY: ${DIFFICULTY_LABELS[this.difficulty]}`,
      inGame ? 'RESUME MATCH' : 'BACK TO TITLE',
    ];
    if (inGame) rows.push('QUIT TO TITLE');

    for (let i = 0; i < rows.length; i++) {
      const y = 54 + i * 16;
      const sel = i === this.optionsMenuIdx;
      if (sel) {
        r.fillRect(38, y - 1, 244, 12, UI_COL.CYAN);
        r.drawText8(42, y + 1, `>${rows[i]}`.slice(0, 30), UI_COL.BLACK);
      } else {
        r.drawText8(42, y + 1, ` ${rows[i]}`.slice(0, 30), UI_COL.WHITE);
      }
    }
  }

  private renderGameOverPopup(): void {
    const r = this.renderer;
    r.drawBox(44, 62, 232, 74, UI_COL.BLUE, UI_COL.YELLOW, UI_COL.BLUE_LIGHT);

    let title = 'GAME OVER';
    let sub = 'DRAW';
    let col: number = UI_COL.YELLOW;

    if (this.status === 'checkmate_white') {
      title = 'CHECKMATE!';
      sub = 'WHITE WINS THE MATCH';
      col = UI_COL.GREEN;
    } else if (this.status === 'checkmate_black') {
      title = 'CHECKMATE!';
      sub = 'BLACK WINS THE MATCH';
      col = UI_COL.CYAN;
    } else if (this.status === 'stalemate') {
      title = 'STALEMATE';
      sub = 'NO LEGAL MOVES - DRAW';
    } else if (this.status === 'draw_repetition') {
      title = 'DRAW';
      sub = 'THREEFOLD REPETITION';
    } else if (this.status === 'draw_fifty') {
      title = 'DRAW';
      sub = '50-MOVE RULE REACHED';
    } else if (this.status === 'draw_material') {
      title = 'DRAW';
      sub = 'INSUFFICIENT MATERIAL';
    }

    r.drawText8Centered(72, title, col, UI_COL.BLACK);
    r.drawText8Centered(88, sub, UI_COL.WHITE, UI_COL.BLACK);
    r.drawText8Centered(108, '[ENTER] NEW GAME', UI_COL.YELLOW);
    r.drawText8Centered(120, '[ESC] TITLE MENU', UI_COL.GRAY);
  }

  public getFramebuffer(): FramebufferFrame {
    return {
      width: SCREEN_W,
      height: SCREEN_H,
      data: this.renderer.flushToRgba(),
      phosphorTint: false,
    };
  }

  public render(_grid: CharGrid): void {
    // Framebuffer-mode module: renders exclusively via getFramebuffer()
  }

  public exit(): void {
    this.detachPointerHooks();
    this.ai.dispose();
    this.audio.dispose();
    this.ctx = null;
  }
}
