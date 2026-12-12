import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { InputState } from '../../engine/input';
import {
  TEXT_MODE_ORDER,
  TEXT_MODES,
  TextCellBuffer,
  type TextModeId,
} from '../../engine/textMode';
import { AnimationManager } from './animation';
import {
  ActionRunner,
  findExitAt,
  findHotspotAt,
  findNearestWalkable,
  NibWalker,
  playEffectBeep,
  resolveHotspotTrigger,
} from './hotspots';
import { CursorController, screenUVToCell } from './inputCursor';
import { InventoryController } from './inventory';
import { renderPictogram } from './pictograms';
import { PuzzleModalController } from './puzzles/puzzleModal';
import { computeHudLayout, SceneRenderer } from './renderer';
import { SceneRegistry } from './sceneLoader';
import { createLastSectorRegistry } from './scenes';
import {
  clearLastSectorSave,
  loadLastSectorSave,
  saveLastSectorData,
} from './saveSystem';
import type { LastSectorSaveData, PuzzleConfig, SceneDef } from './types';

type ScreenState = 'title' | 'help' | 'playing';

export class LastSectorGame implements GameModule {
  public readonly id = 'lastsector';
  public readonly title = 'THE LAST SECTOR';
  public readonly subtitle = 'ASCII ADVENTURE';
  public readonly available = true;

  public screen: ScreenState = 'title';
  public save: LastSectorSaveData = loadLastSectorSave();
  public registry: SceneRegistry = createLastSectorRegistry();
  public buffer: TextCellBuffer = new TextCellBuffer(TEXT_MODES['132x50']);

  private ctx: GameContext | null = null;
  private anim = new AnimationManager();
  private nib = new NibWalker();
  private inv = new InventoryController();
  private runner = new ActionRunner();
  private cursor = new CursorController();
  private renderer = new SceneRenderer();
  private puzzleModal = new PuzzleModalController();

  private titleIdx = 0;
  private pauseOpen = false;
  private pauseIdx = 0;
  private devOverlay = false;
  private hintTierCursor = 0;
  private flash = 0;
  private clock = 0;

  private pendingClickCell: { col: number; row: number } | null = null;
  private listenersAttached = false;

  public getCurrentScene(): SceneDef {
    return (
      this.registry.get(this.save.currentScene) ??
      this.registry.get('01_power_supply')!
    );
  }

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.save = loadLastSectorSave();
    this.registry = createLastSectorRegistry();
    this.registry.validateAll();

    this.screen = 'title';
    this.pauseOpen = false;
    this.pauseIdx = 0;
    this.titleIdx = this.save.hasStarted ? 0 : 1;
    this.devOverlay = false;
    this.flash = 0;
    this.clock = 0;
    this.puzzleModal.close();
    this.inv.clearBubble();
    this.inv.showItemsGridOverlay = false;
    this.runner.clear();

    this.applyDisplayMode(this.save.displayMode);
    this.attachPointerListeners();
  }

  public exit(): void {
    this.detachPointerListeners();
    this.puzzleModal.close();
    this.runner.clear();
    saveLastSectorData(this.save);
  }

  public onEscapePressed(): boolean {
    if (this.screen === 'help') {
      this.screen = 'title';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'title') {
      return false; // Let DosLauncher exit back to DOS & restore 80x25
    }
    if (this.puzzleModal.isOpen()) {
      this.puzzleModal.close();
      this.ctx?.audio.playTurn();
      return true;
    }
    if (this.inv.showItemsGridOverlay) {
      this.inv.showItemsGridOverlay = false;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    this.pauseOpen = !this.pauseOpen;
    this.pauseIdx = 0;
    this.ctx?.audio.playMenuMove();
    return true;
  }

  private applyDisplayMode(modeId: TextModeId): void {
    const spec = TEXT_MODES[modeId] ?? TEXT_MODES['132x50'];
    this.save.displayMode = spec.id;
    const applied = this.ctx?.requestTextMode?.(spec.cols, spec.rows, spec.fontKey) ?? spec;
    this.buffer.resize(applied);
    this.cursor.clampToScreen(applied.cols, applied.rows);
  }

  private cycleDisplayMode(delta: number): void {
    const idx = TEXT_MODE_ORDER.indexOf(this.save.displayMode);
    const nextIdx = (idx + delta + TEXT_MODE_ORDER.length) % TEXT_MODE_ORDER.length;
    const nextId = TEXT_MODE_ORDER[nextIdx]!;
    this.applyDisplayMode(nextId);
    saveLastSectorData(this.save);
    this.ctx?.audio.playMenuMove();
  }

  private attachPointerListeners(): void {
    if (typeof window === 'undefined' || this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('click', this.handleMouseClick);
  }

  private detachPointerListeners(): void {
    if (typeof window === 'undefined' || !this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('click', this.handleMouseClick);
  }

  private pointerToCell(clientX: number, clientY: number): { col: number; row: number } | null {
    const uv = this.ctx?.clientToScreenUV?.(clientX, clientY);
    if (!uv) return null;
    return screenUVToCell(uv.u, uv.v, this.buffer.mode.cols, this.buffer.mode.rows);
  }

  private handleMouseMove = (e: MouseEvent): void => {
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    this.cursor.movePointerCell(cell.col, cell.row, this.buffer.mode.cols, this.buffer.mode.rows);
  };

  private handleMouseClick = (e: MouseEvent): void => {
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    this.cursor.movePointerCell(cell.col, cell.row, this.buffer.mode.cols, this.buffer.mode.rows);
    this.pendingClickCell = cell;
  };

  private enterScene(sceneId: string, entryPoint = 'default'): void {
    const scene = this.registry.get(sceneId) ?? this.registry.get('01_power_supply')!;
    this.save.currentScene = scene.id;
    this.save.entryPoint = entryPoint;
    this.save.hasStarted = true;
    this.puzzleModal.close();
    this.inv.clearBubble();
    this.inv.showItemsGridOverlay = false;
    this.runner.clear();
    this.hintTierCursor = 0;

    this.anim.resetForScene(scene, this.save);
    this.renderer.invalidateCache();

    const spawn = scene.entryPoints[entryPoint] ?? scene.entryPoints.default ?? { x: 16, y: 30 };
    const walkableSpawn = scene.isCutscene
      ? spawn
      : findNearestWalkable(scene, spawn, 10) ?? spawn;
    this.nib.placeAt(walkableSpawn);

    const hud = computeHudLayout(this.buffer.mode);
    const camX = Math.max(0, walkableSpawn.x - Math.floor(this.buffer.mode.cols / 2));
    const camY = Math.max(0, walkableSpawn.y - Math.floor(hud.viewportH * 0.65));
    this.renderer.snapCameraTo(camX, camY, scene, this.buffer.mode.cols, hud.viewportH);

    saveLastSectorData(this.save);

    if (scene.onEnter && scene.onEnter.length > 0) {
      this.runner.enqueue(scene.onEnter, this.buildActionCallbacks(scene));
    }
  }

  private buildActionCallbacks(scene: SceneDef, hotspotAnchor?: { x: number; y: number }) {
    return {
      scene,
      save: this.save,
      audio: this.ctx!.audio,
      anim: this.anim,
      inventory: this.inv,
      nib: this.nib,
      hotspotAnchor,
      changeScene: (targetId: string, ep?: string) => this.enterScene(targetId, ep ?? 'default'),
      startPuzzle: (puzzleId: string) => this.openPuzzleById(scene, puzzleId),
      panCamera: (tx: number, ty: number, dur: number) => this.renderer.panTo(tx, ty, dur),
      triggerEnding: () => this.enterScene('ending', 'default'),
      autosave: () => saveLastSectorData(this.save),
    };
  }

  private openPuzzleById(scene: SceneDef, puzzleId: string): void {
    const cfg = scene.puzzleConfig;
    if (!cfg || cfg.puzzleId !== puzzleId) return;
    this.puzzleModal.open(cfg, this.save);
    this.ctx?.audio.playMenuSelect();
  }

  private handlePuzzleSolved(scene: SceneDef, cfg: PuzzleConfig): void {
    if (!this.save.solvedPuzzles.includes(cfg.puzzleId)) {
      this.save.solvedPuzzles.push(cfg.puzzleId);
    }
    this.flash = 0.5;
    this.runner.enqueue(cfg.onSolved, this.buildActionCallbacks(scene));
    saveLastSectorData(this.save);
  }

  public update(input: InputState, dt: number): void {
    this.clock += dt;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 1.8);

    const clickCell = this.pendingClickCell;
    this.pendingClickCell = null;

    // Global monochrome phosphor toggle inside Last Sector
    if (input.wasCodeJustPressed('KeyC')) {
      this.save.monochromePhosphor = !this.save.monochromePhosphor;
      saveLastSectorData(this.save);
      this.ctx?.audio.playKeyClick();
    }

    if (this.screen === 'help') {
      if (input.has('confirm') || input.has('cancel') || clickCell) {
        this.screen = 'title';
        this.ctx?.audio.playMenuMove();
      }
      this.renderHelp();
      return;
    }

    if (this.screen === 'title') {
      this.updateTitle(input, clickCell);
      this.renderTitle();
      return;
    }

    // In-game update
    const scene = this.getCurrentScene();
    const crtAge = this.ctx?.getAgingValue?.() ?? 0;

    if (this.pauseOpen) {
      this.updatePauseMenu(input, clickCell);
      this.renderInGame(scene, crtAge);
      this.renderPauseOverlay();
      return;
    }

    if (input.wasCodeJustPressed('F3')) {
      this.devOverlay = !this.devOverlay;
      this.ctx?.audio.playKeyClick();
    }
    if (input.wasCodeJustPressed('F4')) {
      this.registry = createLastSectorRegistry();
      this.registry.validateAll();
      this.renderer.invalidateCache();
      this.enterScene(scene.id, this.save.entryPoint);
      this.ctx?.audio.playPickup();
      return;
    }

    // Cutscenes (intro / ending)
    if (scene.isCutscene) {
      this.anim.update(dt, scene, this.save, crtAge);
      this.inv.update(dt);
      this.runner.update(dt);
      if (input.has('confirm') || clickCell) {
        if (scene.id === 'intro') {
          this.runner.clear();
          this.enterScene('01_power_supply', 'default');
        } else if (scene.id === 'ending') {
          this.screen = 'title';
          this.ctx?.audio.playMenuSelect();
        }
      }
      this.renderInGame(scene, crtAge);
      return;
    }

    // Active puzzle modal intercepts game inputs
    if (this.puzzleModal.isOpen()) {
      this.anim.update(dt, scene, this.save, crtAge);
      this.puzzleModal.update(dt, this.ctx!.audio, this.save, (cfg) =>
        this.handlePuzzleSolved(scene, cfg)
      );
      this.puzzleModal.handleInput(input, clickCell, this.buffer.mode, this.ctx!.audio, this.save);
      this.renderInGame(scene, crtAge);
      this.puzzleModal.render(this.buffer, this.save);
      return;
    }

    // Inventory quick overlay [I]
    if (input.wasCodeJustPressed('KeyI')) {
      this.inv.showItemsGridOverlay = !this.inv.showItemsGridOverlay;
      this.ctx?.audio.playMenuMove();
    }

    // Number keys 1..8 select/combine inventory slots
    const numActions = ['num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8'] as const;
    for (let i = 0; i < numActions.length; i++) {
      if (input.has(numActions[i]!)) {
        const res = this.inv.activateSlot(this.save, i, this.nib.x + 2, this.nib.y - 1);
        if (res === 'combined') {
          this.ctx?.audio.playPickup();
          saveLastSectorData(this.save);
        } else if (res === 'mismatch' || res === 'empty') {
          this.ctx?.audio.playBlocked();
        } else {
          this.ctx?.audio.playKeyClick();
        }
      }
    }

    if (input.wasCodeJustPressed('Backspace')) {
      this.inv.deselect(this.save);
      this.ctx?.audio.playTurn();
    }

    const mode = this.buffer.mode;
    const hud = computeHudLayout(mode);

    // Keyboard cursor move & camera snap
    const kbMove = this.cursor.handleKeyboardMove(
      input,
      mode.cols,
      mode.rows,
      scene,
      this.save,
      this.renderer.camX,
      this.renderer.camY,
      hud.viewportH
    );
    if (kbMove.snappedCam) {
      this.renderer.snapCameraTo(kbMove.snappedCam.x, kbMove.snappedCam.y, scene, mode.cols, hud.viewportH);
    }

    // Hint hotkey [H]
    if (input.wasCodeJustPressed('KeyH')) {
      this.triggerHint(scene, hud.viewportH);
    }

    let didAction = kbMove.moved || input.anyKeyJustPressed;
    const activateAtCell = clickCell ?? (input.has('confirm') ? { col: this.cursor.screenCol, row: this.cursor.screenRow } : null);
    if (activateAtCell) {
      didAction = true;
      if (this.inv.showItemsGridOverlay) {
        this.handleOverlayClick(activateAtCell, hud);
      } else if (activateAtCell.row >= hud.hudY) {
        this.handleHudClick(activateAtCell, hud, scene);
      } else {
        this.handleSceneClick(scene, activateAtCell.col + this.renderer.camX, activateAtCell.row + this.renderer.camY);
      }
    }

    this.cursor.updateIdle(dt, didAction);
    this.nib.update(dt, this.ctx?.audio);
    this.anim.update(dt, scene, this.save, crtAge);
    this.inv.update(dt);
    this.runner.update(dt);
    this.renderer.updateCamera(
      dt,
      scene,
      mode.cols,
      hud.viewportH,
      this.nib,
      this.cursor.screenCol,
      this.cursor.screenRow
    );

    this.renderInGame(scene, crtAge);
  }

  private updateTitle(input: InputState, clickCell: { col: number; row: number } | null): void {
    if (clickCell) {
      const cols = this.buffer.mode.cols;
      const rows = this.buffer.mode.rows;
      const menuTop = rows >= 40 ? 22 : 12;
      const hitRow = clickCell.row - menuTop;
      if (hitRow >= 0 && hitRow < 4 && Math.abs(clickCell.col - Math.floor(cols / 2)) <= 24) {
        this.titleIdx = hitRow;
        if (hitRow === 2) {
          this.cycleDisplayMode(1);
          return;
        }
        this.activateTitleOption(hitRow);
        return;
      }
    }

    if (input.has('up')) {
      this.titleIdx = (this.titleIdx + 3) % 4;
      this.ctx?.audio.playMenuMove();
    } else if (input.has('down')) {
      this.titleIdx = (this.titleIdx + 1) % 4;
      this.ctx?.audio.playMenuMove();
    } else if (this.titleIdx === 2 && input.has('left')) {
      this.cycleDisplayMode(-1);
    } else if (this.titleIdx === 2 && input.has('right')) {
      this.cycleDisplayMode(1);
    } else if (input.has('confirm')) {
      this.activateTitleOption(this.titleIdx);
    }
  }

  private activateTitleOption(idx: number): void {
    if (idx === 0) {
      if (!this.save.hasStarted) {
        this.ctx?.audio.playBlocked();
        return;
      }
      this.ctx?.audio.playMenuSelect();
      this.screen = 'playing';
      const resumeScene = this.save.currentScene === 'ending' ? '01_power_supply' : this.save.currentScene;
      this.enterScene(resumeScene, this.save.entryPoint);
    } else if (idx === 1) {
      this.ctx?.audio.playMenuSelect();
      const mode = this.save.displayMode;
      const mono = this.save.monochromePhosphor;
      this.save = clearLastSectorSave(mode, mono);
      this.screen = 'playing';
      this.enterScene('intro', 'default');
    } else if (idx === 2) {
      this.cycleDisplayMode(1);
    } else if (idx === 3) {
      this.screen = 'help';
      this.ctx?.audio.playMenuMove();
    }
  }

  private updatePauseMenu(input: InputState, clickCell: { col: number; row: number } | null): void {
    const cols = this.buffer.mode.cols;
    const rows = this.buffer.mode.rows;
    const bx = Math.floor((cols - 34) / 2);
    const by = Math.floor((rows - 9) / 2);

    if (clickCell && clickCell.col >= bx && clickCell.col < bx + 34) {
      if (clickCell.row === by + 3) {
        this.pauseOpen = false;
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (clickCell.row === by + 5) {
        this.saveAndExitToDos();
        return;
      }
    }

    if (input.has('up') || input.has('down')) {
      this.pauseIdx = this.pauseIdx === 0 ? 1 : 0;
      this.ctx?.audio.playMenuMove();
    } else if (input.has('confirm')) {
      if (this.pauseIdx === 0) {
        this.pauseOpen = false;
        this.ctx?.audio.playMenuMove();
      } else {
        this.saveAndExitToDos();
      }
    }
  }

  private saveAndExitToDos(): void {
    this.pauseOpen = false;
    saveLastSectorData(this.save);
    this.ctx?.requestExitToLauncher();
  }

  private triggerHint(scene: SceneDef, viewportH: number): void {
    const worldX = this.cursor.screenCol + this.renderer.camX;
    const worldY = this.cursor.screenRow + this.renderer.camY;
    const hoverHs = this.cursor.screenRow < viewportH ? findHotspotAt(scene, worldX, worldY, this.save) : null;

    const pool = hoverHs?.hintTiers && hoverHs.hintTiers.length > 0 ? hoverHs.hintTiers : scene.sceneHints;
    if (!pool || pool.length === 0) {
      this.inv.showBubble(['ember', 'arrow_right'], 'nib', this.nib.x + 2, this.nib.y - 1, 2.2);
      this.ctx?.audio.playMenuMove();
      return;
    }

    const tier = pool[this.hintTierCursor % pool.length]!;
    this.hintTierCursor++;
    this.inv.showBubble(tier.pictograms, 'nib', this.nib.x + 2, this.nib.y - 1, 2.8);
    this.ctx?.audio.playMenuMove();
  }

  private handleOverlayClick(cell: { col: number; row: number }, hud: { viewportH: number }): void {
    const cols = this.buffer.mode.cols;
    const bw = Math.min(cols - 4, 62);
    const bh = Math.min(hud.viewportH - 2, 16);
    const bx = Math.floor((cols - bw) / 2);
    const by = Math.max(1, Math.floor((hud.viewportH - bh) / 2));

    if (cell.col < bx || cell.col >= bx + bw || cell.row < by || cell.row >= by + bh) {
      this.inv.showItemsGridOverlay = false;
      this.ctx?.audio.playMenuMove();
      return;
    }

    for (let i = 0; i < 8; i++) {
      const colIdx = i % 4;
      const rowIdx = Math.floor(i / 4);
      const sx = bx + 3 + colIdx * 14;
      const sy = by + 2 + rowIdx * 6;
      if (cell.col >= sx && cell.col < sx + 12 && cell.row >= sy && cell.row < sy + 5) {
        const res = this.inv.activateSlot(this.save, i, this.nib.x + 2, this.nib.y - 1);
        if (res === 'combined') {
          this.ctx?.audio.playPickup();
          saveLastSectorData(this.save);
        } else if (res === 'mismatch' || res === 'empty') {
          this.ctx?.audio.playBlocked();
        } else {
          this.ctx?.audio.playKeyClick();
        }
        return;
      }
    }
  }

  private handleHudClick(
    cell: { col: number; row: number },
    hud: { hudY: number; hudH: number; viewportH: number },
    scene: SceneDef
  ): void {
    const cols = this.buffer.mode.cols;
    if (hud.hudH >= 10) {
      const slotW = cols >= 132 ? 10 : 6;
      const invStartX = 15;
      for (let i = 0; i < 8; i++) {
        const sx = invStartX + i * slotW;
        if (cell.col >= sx && cell.col < sx + slotW && cell.row >= hud.hudY + 1 && cell.row <= hud.hudY + 6) {
          const res = this.inv.activateSlot(this.save, i, this.nib.x + 2, this.nib.y - 1);
          if (res === 'combined') {
            this.ctx?.audio.playPickup();
            saveLastSectorData(this.save);
          } else if (res === 'mismatch' || res === 'empty') {
            this.ctx?.audio.playBlocked();
          } else {
            this.ctx?.audio.playKeyClick();
          }
          return;
        }
      }
      const panelX = cols >= 132 ? cols - 35 : cols - 15;
      if (cell.col >= panelX) {
        this.triggerHint(scene, hud.viewportH);
      }
    } else {
      const slotStep = cols >= 132 ? 11 : 7;
      for (let i = 0; i < 8; i++) {
        const sx = 18 + i * slotStep;
        if (cell.col >= sx && cell.col < sx + slotStep - 1) {
          const res = this.inv.activateSlot(this.save, i, this.nib.x + 2, this.nib.y - 1);
          if (res === 'combined') this.ctx?.audio.playPickup();
          else if (res === 'mismatch' || res === 'empty') this.ctx?.audio.playBlocked();
          else this.ctx?.audio.playKeyClick();
          return;
        }
      }
    }
  }

  private handleSceneClick(scene: SceneDef, worldX: number, worldY: number): void {
    // 1. Check exits first
    const ex = findExitAt(scene, worldX, worldY);
    if (ex) {
      const fireExit = (): void => {
        if (ex.requiresFlag && !this.save.flags[ex.requiresFlag]) {
          this.ctx?.audio.playBlocked();
          this.inv.showBubble(ex.lockedBubble ?? ['lock'], 'hotspot', ex.x + Math.floor(ex.w / 2), ex.y, 2.2);
          return;
        }
        this.ctx?.audio.playDoorOpen();
        this.enterScene(ex.targetScene, ex.entryPoint);
      };
      if (ex.noWalk || !ex.walkTo) {
        fireExit();
      } else {
        this.nib.walkTo(scene, ex.walkTo, fireExit);
      }
      return;
    }

    // 2. Check hotspots
    const hs = findHotspotAt(scene, worldX, worldY, this.save);
    if (hs) {
      const triggerHs = (): void => {
        const { actions, mismatchBubble } = resolveHotspotTrigger(hs, this.save);
        if (mismatchBubble) {
          playEffectBeep(this.ctx!.audio, 'blocked');
          this.inv.showBubble(mismatchBubble, 'nib', this.nib.x + 2, this.nib.y - 1, 2.2);
          this.inv.deselect(this.save);
          return;
        }
        this.runner.enqueue(
          actions,
          this.buildActionCallbacks(scene, { x: hs.x + Math.floor(hs.w / 2), y: hs.y })
        );
      };

      if (hs.noWalk || !hs.walkTo) {
        triggerHs();
      } else {
        this.nib.walkTo(scene, hs.walkTo, triggerHs);
      }
      return;
    }

    // 3. Walk to clicked point on walkMask
    this.nib.walkTo(scene, { x: worldX, y: worldY });
  }

  private renderInGame(scene: SceneDef, crtAging01: number): void {
    const hud = computeHudLayout(this.buffer.mode);
    const inVp = this.cursor.screenRow < hud.viewportH;
    const worldX = this.cursor.screenCol + this.renderer.camX;
    const worldY = this.cursor.screenRow + this.renderer.camY;
    const hoverHs = inVp ? findHotspotAt(scene, worldX, worldY, this.save) : null;
    const hoverEx = inVp && !hoverHs ? findExitAt(scene, worldX, worldY) : null;

    this.renderer.renderScene(this.buffer, scene, this.save, this.anim, this.nib, this.inv, {
      cursorCol: this.cursor.screenCol,
      cursorRow: this.cursor.screenRow,
      cursorBlinkVisible: this.cursor.blinkVisible && !this.pauseOpen && !this.puzzleModal.isOpen(),
      hoverHotspot: hoverHs,
      hoverExit: hoverEx,
      idleSeconds: this.cursor.idleSeconds,
      devOverlay: this.devOverlay,
      crtAging01,
    });
  }

  private renderTitle(): void {
    const buf = this.buffer;
    const { cols, rows } = buf.mode;
    buf.clear(7, 0, ' ');
    buf.box(1, 0, cols - 2, rows, { fg: 6, bg: 0, double: true });

    const bannerTop = rows >= 40 ? 4 : 2;
    buf.textCentered(bannerTop, '╔╦╗╦ ╦╔═╗  ╦  ╔═╗╔═╗╔╦╗  ╔═╗╔═╗╔═╗╔╦╗╔═╗╦═╗', 14, 0);
    buf.textCentered(bannerTop + 1, ' ║ ╠═╣║╣   ║  ╠═╣╚═╗ ║   ╚═╗║╣ ║   ║ ║ ║╠╦╝', 14, 0);
    buf.textCentered(bannerTop + 2, ' ╩ ╩ ╩╚═╝  ╩═╝╩ ╩╚═╝ ╩   ╚═╝╚═╝╚═╝ ╩ ╚═╝╩╚═', 6, 0);

    // Nib + Ember vignette
    const vignetteY = bannerTop + 5;
    if (rows >= 40) {
      const cx = Math.floor(cols / 2);
      buf.box(cx - 18, vignetteY, 36, 9, { fg: 8, bg: 0 });
      renderPictogram(buf, 'nib', cx - 10, vignetteY + 3, 0, 11);
      renderPictogram(buf, 'ember', cx - 1, vignetteY + 3, 0, Math.floor(this.clock * 4) % 2 === 0 ? 14 : 12);
      renderPictogram(buf, 'crt', cx + 7, vignetteY + 3, 0, 10);
    }

    const menuTop = rows >= 40 ? 22 : 12;
    const modeLabel = TEXT_MODES[this.save.displayMode].label;
    const items = [
      { label: 'CONTINUE', disabled: !this.save.hasStarted },
      { label: 'NEW GAME', disabled: false },
      { label: `DISPLAY MODE: < ${modeLabel} >`, disabled: false },
      { label: 'HELP', disabled: false },
    ];

    items.forEach((it, idx) => {
      const sel = idx === this.titleIdx;
      const fg = it.disabled ? 8 : sel ? 15 : 7;
      const bg = sel ? 1 : 0;
      const text = sel ? `► ${it.label} ◄` : `  ${it.label}  `;
      buf.textCentered(menuTop + idx * 2, text, fg, bg);
    });

    buf.textCentered(
      rows - 3,
      `MODE ${buf.mode.cols}x${buf.mode.rows}  [UP/DN] SELECT  [LEFT/RT] MODE  [C] MONO:${this.save.monochromePhosphor ? 'ON' : 'OFF'}  [ESC] DOS`,
      7,
      0
    );
  }

  private renderHelp(): void {
    const buf = this.buffer;
    const { cols, rows } = buf.mode;
    buf.clear(7, 0, ' ');
    const bw = Math.min(cols - 4, 72);
    const bh = Math.min(rows - 2, 22);
    const bx = Math.floor((cols - bw) / 2);
    const by = Math.floor((rows - bh) / 2);

    buf.box(bx, by, bw, bh, { fg: 11, bg: 0, double: true, title: 'HOW TO PLAY', titleFg: 14 });
    buf.text(bx + 3, by + 2, 'MOUSE / ARROWS : MOVE CURSOR  (SHIFT = 5 CELLS)', 15, 0);
    buf.text(bx + 3, by + 4, 'CLICK / ENTER  : WALK / ACT / USE SELECTED ITEM', 7, 0);
    buf.text(bx + 3, by + 6, 'TAB            : JUMP TO NEXT INTERACTIVE SPOT', 7, 0);
    buf.text(bx + 3, by + 8, '1-8 / [I]      : SELECT OR COMBINE ITEMS', 7, 0);
    buf.text(bx + 3, by + 10, 'BACKSPACE      : DESELECT HELD ITEM', 7, 0);
    buf.text(bx + 3, by + 12, '[H]            : WORDLESS PICTOGRAM HINT BUBBLE', 14, 0);
    buf.text(bx + 3, by + 14, '[C] / [F10]    : MONOCHROME TOGGLE / CRT OSD', 10, 0);
    buf.text(bx + 3, by + 16, '[F3] / [F4]    : DEV OVERLAY / HOT-RELOAD SCENE', 8, 0);
    buf.textCentered(by + bh - 2, '[ENTER / ESC] BACK', 14, 0, bx, bw);
  }

  private renderPauseOverlay(): void {
    const buf = this.buffer;
    const { cols, rows } = buf.mode;
    const bw = 34;
    const bh = 9;
    const bx = Math.floor((cols - bw) / 2);
    const by = Math.floor((rows - bh) / 2);

    buf.box(bx, by, bw, bh, { fg: 14, bg: 0, double: true, fillChar: ' ', title: 'PAUSED', titleFg: 15 });
    buf.textCentered(by + 3, this.pauseIdx === 0 ? '► RESUME ◄' : '  RESUME  ', this.pauseIdx === 0 ? 15 : 7, this.pauseIdx === 0 ? 1 : 0, bx, bw);
    buf.textCentered(
      by + 5,
      this.pauseIdx === 1 ? '► SAVE & EXIT TO DOS ◄' : '  SAVE & EXIT TO DOS  ',
      this.pauseIdx === 1 ? 15 : 7,
      this.pauseIdx === 1 ? 1 : 0,
      bx,
      bw
    );
  }

  public render(): void {
    // Framebuffer-driven game; getFramebuffer() feeds the CRT screen directly.
  }

  public getFramebuffer(): FramebufferFrame {
    return this.buffer.toFramebuffer(this.save.monochromePhosphor, this.flash, 0.72);
  }
}
