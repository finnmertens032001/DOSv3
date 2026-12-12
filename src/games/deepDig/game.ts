import type { RetroAudio } from '../../engine/audio';
import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { getNpcOffers } from './combat';
import {
  ArmorSlotKind,
  DAY_LENGTH,
  DEFAULT_WORLD_H,
  DEFAULT_WORLD_W,
  GAME_TITLE,
  HUD_Y,
  LOGIC_DT,
  MAX_WORLD_H,
  MAX_WORLD_W,
  MIN_WORLD_H,
  MIN_WORLD_W,
  SCREEN_H,
  SCREEN_W,
  TILE_SIZE,
  type DensityLevel,
  type DifficultyLevel,
  type GameMode,
  type TerrainType,
} from './constants';
import { FUELS, ITEMS, SMELTING_RECIPES } from './data';
import { computeBrightnessFeed, getDayNightState } from './lighting';
import {
  CREATIVE_TABS,
  createInitialDeepDigUiState,
  DeepDigRenderer,
  getCreativeTabItems,
  getTileSheetPageCount,
  updateDeadZoneCamera,
  type DeepDigScreen,
  type DeepDigUiState,
} from './renderer';
import {
  copySaveSlot,
  deleteSaveSlot,
  listSaveSlots,
  loadWorldFromSlot,
  MAX_SAVE_SLOTS,
  renameSaveSlot,
  saveWorldToSlot,
} from './saveDb';
import {
  addItemToSlots,
  consumeItemFromSlots,
  copySelectionToClipboard,
  craftRecipe,
  createEmptyChest,
  createEmptyFurnace,
  createSimulation,
  execDebugCommand,
  getVisibleRecipes,
  pasteBlueprintAt,
  PLAYER_H,
  PLAYER_W,
  recordCollectedItem,
  respawnPlayer,
  setSignText,
  spawnDrop,
  stepSimulationTick,
  type DeepDigSim,
  type GameOptions,
  type ItemStack,
  type SimSoundEvent,
} from './simulation';
import {
  ACHIEVEMENTS,
  createDefaultCreationOptions,
  MOB_DEFS,
  WORLD_SIZE_PRESETS,
  type WorldCreationOptions,
} from './tables';
import { generateWorldSync, WorldGeneratorTask } from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — MAIN GAME MODULE (1989 EGA SURVIVAL, BOSSES & CREATIVE)
 * Integrates 320x200 framebuffer rendering, fixed 30 FPS physics/combat/sim,
 * mouse + keyboard controls with key-repeat, auto-pause on blur/hidden,
 * Tile Sheet Viewer (key 9), PC-speaker audio, and IndexedDB 8-slot saves.
 * ============================================================================
 */

const TITLE_MELODY_HZ = [262, 330, 392, 523, 392, 330, 294, 392];

const MODES_CYCLE: readonly GameMode[] = ['survival', 'hardcore', 'creative'];
const DIFF_CYCLE: readonly DifficultyLevel[] = ['peaceful', 'easy', 'normal', 'hard'];
const TERRAIN_CYCLE: readonly TerrainType[] = ['normal', 'flat', 'mountainous', 'islands'];
const DENSITY_CYCLE: readonly DensityLevel[] = ['low', 'normal', 'high'];

interface QueuedTypedKey {
  key: string;
  code: string;
}

function applyTypedInput(
  buf: string,
  input: InputState,
  maxLen: number,
  numericOnly = false,
  typedQueue?: QueuedTypedKey[]
): { buf: string; submitted: boolean; cancelled: boolean } {
  let next = buf;

  if (typedQueue && typedQueue.length > 0) {
    const items = typedQueue.splice(0, typedQueue.length);
    for (const ev of items) {
      if (ev.code === 'Escape' || ev.key === 'Escape') {
        return { buf: next, submitted: false, cancelled: true };
      }
      if (ev.code === 'Enter' || ev.code === 'NumpadEnter' || ev.key === 'Enter') {
        return { buf: next, submitted: true, cancelled: false };
      }
      if (ev.code === 'Backspace' || ev.key === 'Backspace') {
        next = next.slice(0, -1);
        continue;
      }
      if (next.length >= maxLen) continue;
      if (ev.key.length === 1) {
        const ch = ev.key;
        if (numericOnly) {
          if (ch >= '0' && ch <= '9') next += ch;
        } else {
          const codePt = ch.charCodeAt(0);
          if (codePt >= 32 && codePt <= 126) {
            next += ch;
          }
        }
      }
    }
    return { buf: next, submitted: false, cancelled: false };
  }

  const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');

  if (input.wasCodeJustPressed('Escape')) {
    return { buf: next, submitted: false, cancelled: true };
  }
  if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('NumpadEnter')) {
    return { buf: next, submitted: true, cancelled: false };
  }
  if (input.wasCodeJustPressed('Backspace')) {
    next = next.slice(0, -1);
  }

  for (const code of input.justPressedCodes) {
    if (next.length >= maxLen) break;
    if (code.startsWith('Digit') && code.length === 6) {
      next += code[5]!;
    } else if (code.startsWith('Numpad') && code.length === 7 && code[6]! >= '0' && code[6]! <= '9') {
      next += code[6]!;
    } else if (!numericOnly) {
      if (code.startsWith('Key') && code.length === 4) {
        next += code[3]!;
      } else if (code === 'Space') {
        next += ' ';
      } else if (code === 'Minus') {
        next += shift ? '_' : '-';
      } else if (code === 'Period') {
        next += '.';
      } else if (code === 'Comma') {
        next += ',';
      } else if (code === 'Slash') {
        next += '/';
      }
    }
  }
  return { buf: next, submitted: false, cancelled: false };
}

export class DeepDigGame implements GameModule {
  public readonly id = 'deepdig';
  public readonly title = GAME_TITLE;
  public readonly subtitle = '89 EGA SURVIVAL';
  public readonly available = true;

  public sim: DeepDigSim | null = null;
  public readonly renderer = new DeepDigRenderer();
  public ui: DeepDigUiState;

  private ctx: GameContext | null = null;
  private accumulator = 0;
  private genTask: WorldGeneratorTask | null = null;
  private pendingOptions: GameOptions = {
    hungerEnabled: true,
    keepInventoryOnDeath: false,
    mode: 'survival',
    difficulty: 'normal',
  };
  private optionsReturnScreen: DeepDigScreen = 'title';
  private autosaveTimer = 0;
  private titleMusicTimer = 0;
  private titleNoteIdx = 0;
  private brightnessFeed = 0.25;
  private feetToastCooldown = 0;
  private selCorner2Next = false;

  private aimMode: 'mouse' | 'keyboard' = 'keyboard';
  private kbAimDx = 1;
  private kbAimDy = 0;

  private mouseLeftHeld = false;
  private mouseRightHeld = false;
  private mouseLeftJustPressed = false;
  private mouseRightJustPressed = false;
  private wheelSteps = 0;
  private listenersAttached = false;
  private keyRepeatTimers = new Map<string, number>();
  private typedKeyQueue: QueuedTypedKey[] = [];
  private pendingSlashCapture = false;

  constructor() {
    this.ui = createInitialDeepDigUiState();
  }

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.accumulator = 0;
    this.autosaveTimer = 0;
    this.titleMusicTimer = 0;
    this.titleNoteIdx = 0;
    this.feetToastCooldown = 0;
    this.selCorner2Next = false;
    this.keyRepeatTimers.clear();
    this.typedKeyQueue.length = 0;
    this.pendingSlashCapture = false;
    this.sim = null;
    this.genTask = null;
    this.ui = createInitialDeepDigUiState();
    this.attachPointerListeners();
    void this.refreshSaveSlots();

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('play') === '1') {
        const seed = Number(params.get('seed')) || 1989;
        const modeParam = params.get('mode') as GameMode | null;
        const opts = createDefaultCreationOptions();
        opts.seed = seed;
        opts.width = DEFAULT_WORLD_W;
        opts.height = DEFAULT_WORLD_H;
        if (modeParam === 'creative' || modeParam === 'hardcore' || modeParam === 'survival') {
          opts.mode = modeParam;
        }
        const world = generateWorldSync(opts);
        this.sim = createSimulation(world, {
          hungerEnabled: opts.hungerEnabled,
          keepInventoryOnDeath: opts.keepInventoryOnDeath,
          mode: opts.mode,
          difficulty: opts.difficulty,
        });
        updateDeadZoneCamera(this.sim, this.ui);
        this.ui.screen = 'playing';
      }
    }
  }

  public exit(): void {
    if (this.sim && this.ui.screen !== 'title' && this.sim.options.mode !== 'hardcore') {
      this.returnHeldMoveStack();
      const slotName = this.sim.world.creationOptions?.name || `WORLD ${this.ui.activeSlot + 1}`;
      void saveWorldToSlot(this.ui.activeSlot, this.sim, slotName);
    }
    this.detachPointerListeners();
    this.keyRepeatTimers.clear();
    this.typedKeyQueue.length = 0;
    this.pendingSlashCapture = false;
    this.sim = null;
    this.genTask = null;
    this.ctx = null;
  }

  public getDatasetState(): 'title' | 'playing' | 'paused' | 'gameover' {
    if (
      this.ui.screen === 'title' ||
      this.ui.screen === 'create_world' ||
      this.ui.screen === 'load_world' ||
      this.ui.screen === 'generating'
    ) {
      return 'title';
    }
    if (this.ui.screen === 'paused' || (this.ui.screen === 'options' && this.sim)) {
      return 'paused';
    }
    if (this.ui.screen === 'gameover') return 'gameover';
    return this.sim ? 'playing' : 'title';
  }

  public getScreenPhase(): string {
    return this.ui.screen;
  }

  public onEscapePressed(): boolean {
    const scr = this.ui.screen;
    if (scr === 'title') {
      return false;
    }
    if (scr === 'create_world') {
      if (this.ui.createInputField !== 'none') {
        this.ui.createInputField = 'none';
        return true;
      }
      this.ui.screen = 'title';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'tilesheet') {
      this.ui.screen = this.ui.tileSheetReturnScreen;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'load_world') {
      if (this.ui.renameSlotIdx >= 0) {
        this.ui.renameSlotIdx = -1;
        return true;
      }
      this.ui.screen = 'title';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'options') {
      this.ui.screen = this.optionsReturnScreen;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'generating') {
      return true;
    }
    if (
      scr === 'inventory' ||
      scr === 'creative_inv' ||
      scr === 'crafting' ||
      scr === 'furnace' ||
      scr === 'chest' ||
      scr === 'achievements' ||
      scr === 'map' ||
      scr === 'sign_edit' ||
      scr === 'npc_trade'
    ) {
      this.returnHeldMoveStack();
      this.ui.screen = 'playing';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'playing') {
      if (this.ui.debugCmdOpen) {
        this.ui.debugCmdOpen = false;
        return true;
      }
      this.ui.screen = 'paused';
      this.ui.pauseCursor = 0;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'paused') {
      this.ui.screen = 'playing';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (scr === 'gameover') {
      this.ui.screen = 'title';
      this.sim = null;
      return true;
    }
    return true;
  }

  private isKeyPressedOrRepeated(input: InputState, code: string, dt: number): boolean {
    if (input.wasCodeJustPressed(code)) {
      this.keyRepeatTimers.set(code, 0.28);
      return true;
    }
    if (input.isCodeHeld(code)) {
      const next = (this.keyRepeatTimers.get(code) ?? 0.28) - dt;
      if (next <= 0) {
        this.keyRepeatTimers.set(code, 0.075);
        return true;
      }
      this.keyRepeatTimers.set(code, next);
      return false;
    }
    this.keyRepeatTimers.delete(code);
    return false;
  }

  private async refreshSaveSlots(): Promise<void> {
    this.ui.loadSlots = await listSaveSlots();
  }

  private showToast(msg: string, sec = 2.0): void {
    this.ui.toastText = msg;
    this.ui.toastTimer = sec;
  }

  private updatePointerFromClient(clientX: number, clientY: number): void {
    const uv = this.ctx?.clientToScreenUV?.(clientX, clientY);
    if (!uv) return;
    this.ui.pointerPx = Math.max(0, Math.min(SCREEN_W - 1, uv.u * SCREEN_W));
    this.ui.pointerPy = Math.max(0, Math.min(SCREEN_H - 1, uv.v * SCREEN_H));
    this.ui.pointerActive = true;
    if (this.ui.screen === 'playing' && this.ui.pointerPy < HUD_Y) {
      this.aimMode = 'mouse';
    }
  }

  private onMouseMove = (e: MouseEvent): void => {
    this.updatePointerFromClient(e.clientX, e.clientY);
  };

  private onMouseDown = (e: MouseEvent): void => {
    this.updatePointerFromClient(e.clientX, e.clientY);
    if (e.button === 0) {
      this.mouseLeftHeld = true;
      this.mouseLeftJustPressed = true;
    } else if (e.button === 2) {
      this.mouseRightHeld = true;
      this.mouseRightJustPressed = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseLeftHeld = false;
    else if (e.button === 2) this.mouseRightHeld = false;
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onTabPrevent = (e: KeyboardEvent): void => {
    if (e.code === 'Tab' && (this.ui.screen === 'playing' || this.ui.screen === 'map')) {
      e.preventDefault();
    }
    const isTyping =
      (this.ui.screen === 'create_world' && this.ui.createInputField !== 'none') ||
      (this.ui.screen === 'load_world' && this.ui.renameSlotIdx >= 0) ||
      this.ui.screen === 'sign_edit' ||
      this.ui.debugCmdOpen;

    if (this.ui.screen === 'playing' && !this.ui.debugCmdOpen && !this.pendingSlashCapture && e.code === 'Slash') {
      this.pendingSlashCapture = true;
      this.typedKeyQueue.length = 0;
      return;
    }

    if (isTyping || this.pendingSlashCapture) {
      if (e.code === 'Slash' || e.code === 'Space' || e.code === 'Backspace') {
        e.preventDefault();
      }
      if (this.typedKeyQueue.length < 64 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.typedKeyQueue.push({ key: e.key, code: e.code });
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.ui.screen === 'playing') {
      this.wheelSteps += Math.sign(e.deltaY);
    } else if (this.ui.screen === 'crafting' && this.sim) {
      const maxLen = getVisibleRecipes(this.sim).length;
      if (e.deltaY > 0) this.ui.craftCursor = Math.min(maxLen - 1, this.ui.craftCursor + 1);
      else if (e.deltaY < 0) this.ui.craftCursor = Math.max(0, this.ui.craftCursor - 1);
    } else if (this.ui.screen === 'tilesheet') {
      const pages = getTileSheetPageCount();
      this.ui.tileSheetPage = ((this.ui.tileSheetPage + Math.sign(e.deltaY)) % pages + pages) % pages;
    } else if (this.ui.screen === 'achievements') {
      const maxScroll = Math.max(0, ACHIEVEMENTS.length - 6);
      this.ui.achievementsScroll = Math.max(
        0,
        Math.min(maxScroll, this.ui.achievementsScroll + Math.sign(e.deltaY))
      );
    }
  };

  private onWindowBlur = (): void => {
    this.mouseLeftHeld = false;
    this.mouseRightHeld = false;
    this.keyRepeatTimers.clear();
    if (this.ui.screen === 'playing') {
      this.ui.screen = 'paused';
      this.ui.pauseCursor = 0;
    }
  };

  private onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.onWindowBlur();
    }
  };

  private attachPointerListeners(): void {
    if (typeof window === 'undefined' || this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('keydown', this.onTabPrevent);
    window.addEventListener('blur', this.onWindowBlur);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private detachPointerListeners(): void {
    if (typeof window === 'undefined' || !this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onTabPrevent);
    window.removeEventListener('blur', this.onWindowBlur);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  public startNewWorld(seedOrOpts?: number | WorldCreationOptions): void {
    const opts: WorldCreationOptions =
      typeof seedOrOpts === 'object' && seedOrOpts !== null
        ? { ...seedOrOpts }
        : {
            ...this.ui.createOptions,
            seed: seedOrOpts ?? (((Date.now() ^ (Math.random() * 0xffff)) & 0x7fffffff) || 1989),
          };
    opts.width = Math.max(MIN_WORLD_W, Math.min(MAX_WORLD_W, opts.width));
    opts.height = Math.max(MIN_WORLD_H, Math.min(MAX_WORLD_H, opts.height));
    this.pendingOptions = {
      hungerEnabled: opts.hungerEnabled,
      keepInventoryOnDeath: opts.keepInventoryOnDeath,
      mode: opts.mode,
      difficulty: opts.difficulty,
    };
    this.ui.genSeed = opts.seed;
    this.ui.genSizeLabel = `${opts.width}x${opts.height}`;
    this.ui.genProgress = { progress: 0.02, label: 'ALLOCATING WORLD...', done: false };
    this.genTask = new WorldGeneratorTask(opts);
    this.ui.screen = 'generating';
    this.ui.camInitialized = false;
    this.sim = null;
    const freeIdx = this.ui.loadSlots.findIndex((s) => s.empty);
    this.ui.activeSlot = freeIdx >= 0 ? freeIdx : 0;
  }

  private async startLoadSlot(slotIdx: number): Promise<void> {
    const summary = this.ui.loadSlots[slotIdx];
    if (!summary || summary.empty) {
      this.ctx?.audio.playBlocked();
      this.showToast('SLOT IS EMPTY');
      return;
    }
    const loaded = await loadWorldFromSlot(slotIdx);
    if (!loaded) {
      this.ctx?.audio.playBlocked();
      this.showToast('FAILED TO LOAD SAVE');
      return;
    }
    const sim = createSimulation(loaded.world, loaded.options);
    sim.player = loaded.player;
    sim.worldTimeSec = loaded.worldTimeSec;
    sim.playTimeSec = loaded.playTimeSec;
    sim.chests = loaded.chests;
    sim.furnaces = loaded.furnaces;
    sim.weather = loaded.weather;
    sim.weatherTimer = loaded.weatherTimer;
    sim.achievementsUnlocked = new Set(loaded.achievementsUnlocked);
    sim.achievementStats = { ...loaded.achievementStats };
    sim.collectedItems = new Set(loaded.collectedItems);
    sim.creativeUsed = loaded.creativeUsed;
    sim.visitedStructures = new Set(loaded.visitedStructures);
    sim.blueprints = loaded.blueprints;
    sim.lighting.recomputeFullWorld(sim.world, getDayNightState(sim.worldTimeSec).sunLight);
    this.sim = sim;
    this.ui.activeSlot = slotIdx;
    this.ui.camInitialized = false;
    updateDeadZoneCamera(sim, this.ui);
    this.ui.screen = 'playing';
    this.ctx?.audio.playMenuSelect();
    this.showToast(`LOADED ${summary.name}`);
  }

  private returnHeldMoveStack(): void {
    if (!this.sim || !this.ui.heldMoveStack) return;
    const rem = addItemToSlots(
      this.sim.player.slots,
      this.ui.heldMoveStack.itemId,
      this.ui.heldMoveStack.count,
      this.ui.heldMoveStack.durability
    );
    if (rem > 0) {
      const tx = Math.floor(this.sim.player.px / TILE_SIZE);
      const ty = Math.floor(this.sim.player.py / TILE_SIZE);
      spawnDrop(this.sim, this.ui.heldMoveStack.itemId, rem, tx, ty, this.ui.heldMoveStack.durability);
    }
    this.ui.heldMoveStack = null;
  }

  private findHitRect(): string | null {
    const mx = this.ui.pointerPx;
    const my = this.ui.pointerPy;
    for (let i = this.renderer.clickableRects.length - 1; i >= 0; i--) {
      const r = this.renderer.clickableRects[i]!;
      if (mx >= r.x && mx < r.x + r.w && my >= r.y && my < r.y + r.h) {
        return r.id;
      }
    }
    return null;
  }

  private toggleTileSheetViewer(): void {
    if (this.ui.screen === 'tilesheet') {
      this.ui.screen = this.ui.tileSheetReturnScreen;
      this.ctx?.audio.playMenuMove();
    } else if (this.ui.screen === 'title' || this.ui.screen === 'playing' || this.ui.screen === 'paused') {
      this.ui.tileSheetReturnScreen = this.ui.screen;
      this.ui.screen = 'tilesheet';
      this.ctx?.audio.playKeyClick();
    }
  }

  public update(input: InputState, rawDt: number): void {
    const dt = Math.min(0.1, Math.max(0.001, rawDt));
    if (dt > 0) {
      this.ui.fpsEstimate = this.ui.fpsEstimate * 0.9 + (1 / dt) * 0.1;
    }
    if (this.ui.toastTimer > 0) {
      this.ui.toastTimer = Math.max(0, this.ui.toastTimer - dt);
    }
    if (this.ui.achBannerTimer > 0) {
      this.ui.achBannerTimer = Math.max(0, this.ui.achBannerTimer - dt);
      if (this.ui.achBannerTimer <= 0) this.ui.achBanner = null;
    }
    if (this.feetToastCooldown > 0) {
      this.feetToastCooldown = Math.max(0, this.feetToastCooldown - dt);
    }

    const leftClicked = this.mouseLeftJustPressed;
    const rightClicked = this.mouseRightJustPressed;
    this.mouseLeftJustPressed = false;
    this.mouseRightJustPressed = false;

    const hitId = leftClicked || rightClicked ? this.findHitRect() : null;

    // Key 9 toggles Tile Sheet Viewer (only when not actively typing into a text input!)
    const isTypingField =
      (this.ui.screen === 'create_world' && this.ui.createInputField !== 'none') ||
      (this.ui.screen === 'load_world' && this.ui.renameSlotIdx >= 0) ||
      this.ui.screen === 'sign_edit' ||
      this.ui.debugCmdOpen;

    if (!isTypingField && (input.wasCodeJustPressed('Digit9') || input.wasCodeJustPressed('Numpad9'))) {
      if (
        this.ui.screen === 'tilesheet' ||
        this.ui.screen === 'title' ||
        this.ui.screen === 'playing' ||
        this.ui.screen === 'paused'
      ) {
        this.toggleTileSheetViewer();
        return;
      }
    }

    if (this.ui.screen === 'tilesheet') {
      const pages = getTileSheetPageCount();
      if (
        this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) ||
        this.isKeyPressedOrRepeated(input, 'KeyD', dt) ||
        (leftClicked && hitId === 'ts_next')
      ) {
        this.ui.tileSheetPage = (this.ui.tileSheetPage + 1) % pages;
        this.ctx?.audio.playMenuMove();
      } else if (
        this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) ||
        this.isKeyPressedOrRepeated(input, 'KeyA', dt) ||
        (leftClicked && hitId === 'ts_prev')
      ) {
        this.ui.tileSheetPage = (this.ui.tileSheetPage - 1 + pages) % pages;
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    // ------------------------------------------------------------------------
    // TITLE / CREATE WORLD / LOAD WORLD / OPTIONS / GENERATING
    // ------------------------------------------------------------------------
    if (this.ui.screen === 'title') {
      this.ui.titleClock += dt;
      this.stepTitleMusic(dt);

      if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
        this.ui.titleCursor = (this.ui.titleCursor + 3) % 4;
        this.ctx?.audio.playMenuMove();
      } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
        this.ui.titleCursor = (this.ui.titleCursor + 1) % 4;
        this.ctx?.audio.playMenuMove();
      }

      let activated = -1;
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
        activated = this.ui.titleCursor;
      } else if (leftClicked && hitId?.startsWith('title:')) {
        activated = Number(hitId.split(':')[1]);
        this.ui.titleCursor = activated;
      }

      if (activated === 0) {
        this.ctx?.audio.playMenuSelect();
        this.ui.createOptions = createDefaultCreationOptions();
        this.ui.createCursor = 9; // Default focus ready on CREATE WORLD or first row
        this.ui.createInputField = 'none';
        this.ui.screen = 'create_world';
      } else if (activated === 1) {
        this.ctx?.audio.playMenuSelect();
        void this.refreshSaveSlots();
        this.ui.loadSlotCursor = 0;
        this.ui.loadScroll = 0;
        this.ui.renameSlotIdx = -1;
        this.ui.screen = 'load_world';
      } else if (activated === 2) {
        this.ctx?.audio.playMenuSelect();
        this.optionsReturnScreen = 'title';
        this.ui.optionsCursor = 0;
        this.ui.screen = 'options';
      } else if (activated === 3) {
        this.ctx?.requestExitToLauncher();
      }
      return;
    }

    if (this.ui.screen === 'create_world') {
      this.ui.titleClock += dt;
      this.handleCreateWorldInput(input, dt, leftClicked, hitId);
      return;
    }

    if (this.ui.screen === 'load_world') {
      this.ui.titleClock += dt;
      this.handleLoadWorldInput(input, dt, leftClicked, hitId);
      return;
    }

    if (this.ui.screen === 'options') {
      if (!this.sim) this.ui.titleClock += dt;
      if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
        this.ui.optionsCursor = (this.ui.optionsCursor + 3) % 4;
        this.ctx?.audio.playMenuMove();
      } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
        this.ui.optionsCursor = (this.ui.optionsCursor + 1) % 4;
        this.ctx?.audio.playMenuMove();
      }

      let optAct = -1;
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
        optAct = this.ui.optionsCursor;
      } else if (leftClicked && hitId?.startsWith('opt:')) {
        optAct = Number(hitId.split(':')[1]);
        this.ui.optionsCursor = optAct;
      }

      const targetOpts = this.sim ? this.sim.options : this.pendingOptions;
      if (optAct === 0) {
        targetOpts.hungerEnabled = !targetOpts.hungerEnabled;
        this.ctx?.audio.playMenuSelect();
      } else if (optAct === 1) {
        targetOpts.keepInventoryOnDeath = !targetOpts.keepInventoryOnDeath;
        this.ctx?.audio.playMenuSelect();
      } else if (optAct === 2) {
        if (!this.sim) {
          this.ui.worldSizeIdx = (this.ui.worldSizeIdx + 1) % WORLD_SIZE_PRESETS.length;
          const p = WORLD_SIZE_PRESETS[this.ui.worldSizeIdx]!;
          this.ui.createOptions.sizePresetIdx = this.ui.worldSizeIdx;
          this.ui.createOptions.width = p.width;
          this.ui.createOptions.height = p.height;
          this.ctx?.audio.playMenuSelect();
        } else {
          this.ctx?.audio.playBlocked();
        }
      } else if (optAct === 3) {
        this.ui.screen = this.optionsReturnScreen;
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    if (this.ui.screen === 'generating' && this.genTask) {
      const prog = this.genTask.step(12);
      this.ui.genProgress = prog;
      if (prog.done) {
        this.sim = createSimulation(this.genTask.world, this.pendingOptions);
        this.genTask = null;
        this.ui.camInitialized = false;
        updateDeadZoneCamera(this.sim, this.ui);
        this.ui.screen = 'playing';
        this.autosaveTimer = 0;
        this.ctx?.audio.playPickup();
        this.showToast('READY! [I]NV [C]RF [M]AP [V]ACH [9]ART', 3.0);
      }
      return;
    }

    if (!this.sim) return;
    const sim = this.sim;

    if (!this.ui.debugCmdOpen && input.wasCodeJustPressed('Digit0')) {
      this.ui.showDebug = !this.ui.showDebug;
      this.ctx?.audio.playKeyClick();
    }

    if (this.ui.screen === 'paused') {
      if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
        this.ui.pauseCursor = (this.ui.pauseCursor + 5) % 6;
        this.ctx?.audio.playMenuMove();
      } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
        this.ui.pauseCursor = (this.ui.pauseCursor + 1) % 6;
        this.ctx?.audio.playMenuMove();
      }

      let pAct = -1;
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
        pAct = this.ui.pauseCursor;
      } else if (leftClicked && hitId?.startsWith('pause:')) {
        pAct = Number(hitId.split(':')[1]);
        this.ui.pauseCursor = pAct;
      }

      if (pAct === 0) {
        this.ui.screen = 'playing';
        this.ctx?.audio.playMenuSelect();
      } else if (pAct === 1) {
        const sName = sim.world.creationOptions?.name || `WORLD ${this.ui.activeSlot + 1}`;
        void saveWorldToSlot(this.ui.activeSlot, sim, sName).then(() => this.refreshSaveSlots());
        this.ctx?.audio.playPickup();
        this.showToast(`SAVED SLOT ${this.ui.activeSlot + 1}`);
        this.ui.screen = 'playing';
      } else if (pAct === 2) {
        this.ui.achievementsScroll = 0;
        this.ui.screen = 'achievements';
        this.ctx?.audio.playMenuSelect();
      } else if (pAct === 3) {
        this.optionsReturnScreen = 'paused';
        this.ui.optionsCursor = 0;
        this.ui.screen = 'options';
        this.ctx?.audio.playMenuSelect();
      } else if (pAct === 4) {
        if (sim.options.mode !== 'hardcore') {
          const sName = sim.world.creationOptions?.name || `WORLD ${this.ui.activeSlot + 1}`;
          void saveWorldToSlot(this.ui.activeSlot, sim, sName);
        }
        this.sim = null;
        this.ui.screen = 'title';
        this.ctx?.audio.playMenuMove();
      } else if (pAct === 5) {
        this.ctx?.requestExitToLauncher();
      }
      return;
    }

    if (this.ui.screen === 'gameover') {
      const isHardcore = sim.options.mode === 'hardcore';
      if (
        !isHardcore &&
        (input.wasCodeJustPressed('ArrowUp') ||
          input.wasCodeJustPressed('ArrowDown') ||
          input.wasCodeJustPressed('KeyW') ||
          input.wasCodeJustPressed('KeyS'))
      ) {
        this.ui.deathCursor = (this.ui.deathCursor + 1) % 2;
        this.ctx?.audio.playMenuMove();
      }
      let dAct = -1;
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
        dAct = isHardcore ? 1 : this.ui.deathCursor;
      } else if (leftClicked && hitId?.startsWith('death:')) {
        dAct = Number(hitId.split(':')[1]);
      }
      if (dAct === 0 && !isHardcore) {
        respawnPlayer(sim);
        this.ui.camInitialized = false;
        updateDeadZoneCamera(sim, this.ui);
        this.ui.screen = 'playing';
        this.ctx?.audio.playMenuSelect();
      } else if (dAct === 1) {
        this.sim = null;
        this.ui.screen = 'title';
      }
      return;
    }

    // ------------------------------------------------------------------------
    // IN-GAME MODALS
    // ------------------------------------------------------------------------
    if (this.ui.screen === 'inventory') {
      if (input.wasCodeJustPressed('KeyI')) {
        this.returnHeldMoveStack();
        this.ui.screen = 'playing';
        return;
      }
      this.handleInventoryInput(input, dt, leftClicked, rightClicked, hitId);
      return;
    }

    if (this.ui.screen === 'creative_inv') {
      if (input.wasCodeJustPressed('KeyI')) {
        this.ui.screen = 'playing';
        return;
      }
      this.handleCreativeInvInput(input, dt, leftClicked, hitId);
      return;
    }

    if (this.ui.screen === 'crafting') {
      if (input.wasCodeJustPressed('KeyC')) {
        this.ui.screen = 'playing';
        return;
      }
      this.handleCraftingInput(input, dt, leftClicked, hitId);
      return;
    }

    if (this.ui.screen === 'furnace') {
      if (input.wasCodeJustPressed('KeyE')) {
        this.ui.screen = 'playing';
        return;
      }
      this.handleFurnaceInput(input, dt, leftClicked, hitId);
      stepSimulationTick(sim, {
        moveX: 0,
        jumpHeld: false,
        jumpPressed: false,
        downHeld: false,
        upHeld: false,
        mineHeld: false,
        placePressed: false,
        placeHeld: false,
        interactPressed: false,
      });
      this.drainSoundEvents(sim.soundQueue);
      return;
    }

    if (this.ui.screen === 'chest') {
      if (input.wasCodeJustPressed('KeyE')) {
        this.ui.screen = 'playing';
        return;
      }
      this.handleChestInput(input, dt, leftClicked, hitId);
      return;
    }

    if (this.ui.screen === 'achievements') {
      const maxScroll = Math.max(0, ACHIEVEMENTS.length - 6);
      if (input.wasCodeJustPressed('KeyV')) {
        this.ui.screen = 'playing';
        return;
      }
      if (
        this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) ||
        this.isKeyPressedOrRepeated(input, 'KeyW', dt) ||
        (leftClicked && hitId === 'ach_prev')
      ) {
        this.ui.achievementsScroll = Math.max(0, this.ui.achievementsScroll - 1);
        this.ctx?.audio.playMenuMove();
      } else if (
        this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) ||
        this.isKeyPressedOrRepeated(input, 'KeyS', dt) ||
        (leftClicked && hitId === 'ach_next')
      ) {
        this.ui.achievementsScroll = Math.min(maxScroll, this.ui.achievementsScroll + 1);
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    if (this.ui.screen === 'map') {
      if (input.wasCodeJustPressed('Tab') || input.wasCodeJustPressed('Enter')) {
        this.ui.screen = 'playing';
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    if (this.ui.screen === 'sign_edit') {
      const typed = applyTypedInput(this.ui.signEditBuf, input, 48, false, this.typedKeyQueue);
      this.ui.signEditBuf = typed.buf;
      if (typed.submitted) {
        setSignText(sim, this.ui.signEditIdx, this.ui.signEditBuf);
        this.ui.screen = 'playing';
        this.ctx?.audio.playMenuSelect();
        this.showToast('SIGN SAVED');
      } else if (typed.cancelled) {
        this.ui.screen = 'playing';
      }
      return;
    }

    if (this.ui.screen === 'npc_trade') {
      const npc = sim.mobs.find((m) => m.id === sim.activeNpcId);
      const offers = npc ? getNpcOffers(npc.kind) : [];
      if (offers.length === 0) {
        this.ui.screen = 'playing';
        return;
      }
      if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
        this.ui.npcTradeCursor = (this.ui.npcTradeCursor - 1 + offers.length) % offers.length;
        this.ctx?.audio.playMenuMove();
      } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
        this.ui.npcTradeCursor = (this.ui.npcTradeCursor + 1) % offers.length;
        this.ctx?.audio.playMenuMove();
      }
      let buy = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
      if (leftClicked && hitId?.startsWith('npc_offer:')) {
        this.ui.npcTradeCursor = Number(hitId.split(':')[1]);
        buy = true;
      }
      if (buy) {
        const offer = offers[this.ui.npcTradeCursor];
        if (offer && consumeItemFromSlots(sim.player.slots, offer.costItem, offer.costCount)) {
          if (offer.healFull) {
            sim.player.hp = sim.player.maxHp;
            sim.player.hunger = sim.player.maxHunger;
          } else if (offer.outItem) {
            addItemToSlots(sim.player.slots, offer.outItem, offer.outCount ?? 1);
            recordCollectedItem(sim, offer.outItem);
          }
          this.ctx?.audio.playPickup();
          this.showToast(`BOUGHT ${offer.label}`);
        } else {
          this.ctx?.audio.playBlocked();
          this.showToast('NOT ENOUGH GOLD COINS');
        }
      }
      return;
    }

    // ------------------------------------------------------------------------
    // DEBUG CONSOLE COMMAND BAR (/ IN PLAYING)
    // ------------------------------------------------------------------------
    if (this.ui.debugCmdOpen) {
      const typed = applyTypedInput(this.ui.debugCmdBuf, input, 36, false, this.typedKeyQueue);
      this.ui.debugCmdBuf = typed.buf;
      if (typed.submitted) {
        const res = execDebugCommand(sim, this.ui.debugCmdBuf);
        this.ui.debugCmdResult = res;
        this.ui.debugCmdOpen = false;
        this.pendingSlashCapture = false;
        this.typedKeyQueue.length = 0;
        this.showToast(res, 2.2);
        this.ctx?.audio.playMenuSelect();
      } else if (typed.cancelled) {
        this.ui.debugCmdOpen = false;
        this.pendingSlashCapture = false;
        this.typedKeyQueue.length = 0;
      }
      return;
    }

    if (input.wasCodeJustPressed('Slash')) {
      this.ui.debugCmdOpen = true;
      this.ui.debugCmdBuf = '';
      this.pendingSlashCapture = false;
      this.ctx?.audio.playKeyClick();
      return;
    }

    // ------------------------------------------------------------------------
    // ACTIVE GAMEPLAY CONTROLS
    // ------------------------------------------------------------------------
    for (let d = 1; d <= 8; d++) {
      if (input.wasCodeJustPressed(`Digit${d}`) || input.wasCodeJustPressed(`Numpad${d}`)) {
        sim.player.selectedHotbar = d - 1;
        this.ctx?.audio.playKeyClick();
      }
    }
    if (input.wasCodeJustPressed('KeyZ')) {
      sim.player.selectedHotbar = (sim.player.selectedHotbar + 8) % 9;
      this.ctx?.audio.playKeyClick();
    } else if (input.wasCodeJustPressed('KeyX')) {
      sim.player.selectedHotbar = (sim.player.selectedHotbar + 1) % 9;
      this.ctx?.audio.playKeyClick();
    }
    if (this.wheelSteps !== 0) {
      sim.player.selectedHotbar =
        ((sim.player.selectedHotbar + (this.wheelSteps > 0 ? 1 : -1)) % 9 + 9) % 9;
      this.wheelSteps = 0;
    }

    if (leftClicked && hitId) {
      if (hitId.startsWith('hotbar:')) {
        sim.player.selectedHotbar = Number(hitId.split(':')[1]);
        this.ctx?.audio.playKeyClick();
        return;
      }
      if (hitId === 'hud_inv') {
        this.ui.screen = sim.options.mode === 'creative' ? 'creative_inv' : 'inventory';
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (hitId === 'hud_crf') {
        this.ui.craftCursor = 0;
        this.ui.craftScroll = 0;
        this.ui.screen = 'crafting';
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (hitId === 'hud_map') {
        this.ui.screen = 'map';
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (hitId === 'hud_ach') {
        this.ui.achievementsScroll = 0;
        this.ui.screen = 'achievements';
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (hitId === 'hud_art') {
        this.toggleTileSheetViewer();
        return;
      }
    }

    if (input.wasCodeJustPressed('KeyB')) {
      sim.wallMode = !sim.wallMode;
      this.ctx?.audio.playKeyClick();
      this.showToast(sim.wallMode ? 'WALL MODE: ON' : 'WALL MODE: OFF', 1.4);
    }

    if (input.wasCodeJustPressed('KeyM')) {
      this.ui.showMinimap = !this.ui.showMinimap;
      this.ctx?.audio.playKeyClick();
    }

    if (input.wasCodeJustPressed('Tab')) {
      this.ui.screen = 'map';
      this.ctx?.audio.playMenuMove();
      return;
    }

    const shiftHeld = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    if (input.wasCodeJustPressed('KeyV') || (shiftHeld && input.wasCodeJustPressed('KeyA'))) {
      this.ui.achievementsScroll = 0;
      this.ui.screen = 'achievements';
      this.ctx?.audio.playMenuMove();
      return;
    }

    if (input.wasCodeJustPressed('KeyI')) {
      if (sim.options.mode === 'creative') {
        this.ui.creativeCursor = 0;
        this.ui.creativeScroll = 0;
        this.ui.screen = 'creative_inv';
      } else {
        this.ui.invCursor = sim.player.selectedHotbar;
        this.ui.screen = 'inventory';
      }
      this.ctx?.audio.playMenuMove();
      return;
    }

    if (input.wasCodeJustPressed('KeyC')) {
      this.ui.craftCursor = 0;
      this.ui.craftScroll = 0;
      this.ui.screen = 'crafting';
      this.ctx?.audio.playMenuMove();
      return;
    }

    if (input.wasCodeJustPressed('KeyG') && sim.options.mode === 'creative') {
      if (!sim.selection || !this.selCorner2Next) {
        sim.selection = { x1: sim.aimTx, y1: sim.aimTy, x2: sim.aimTx, y2: sim.aimTy };
        this.selCorner2Next = true;
        this.showToast(`SEL CORNER 1: ${sim.aimTx},${sim.aimTy}`, 1.2);
      } else {
        sim.selection.x2 = sim.aimTx;
        sim.selection.y2 = sim.aimTy;
        this.selCorner2Next = false;
        this.showToast(
          `SEL: ${Math.abs(sim.selection.x2 - sim.selection.x1) + 1}x${Math.abs(sim.selection.y2 - sim.selection.y1) + 1}`,
          1.4
        );
      }
      this.ctx?.audio.playKeyClick();
    }

    if (input.wasCodeJustPressed('KeyQ')) {
      const held = sim.player.slots[sim.player.selectedHotbar];
      if (held) {
        const dropTx = Math.floor((sim.player.px + PLAYER_W * 0.5) / TILE_SIZE) + sim.player.facing;
        const dropTy = Math.floor(sim.player.py / TILE_SIZE);
        spawnDrop(sim, held.itemId, 1, dropTx, dropTy, held.durability);
        held.count--;
        if (held.count <= 0) sim.player.slots[sim.player.selectedHotbar] = null;
        this.ctx?.audio.playKeyClick();
      }
    }

    if (this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt)) {
      this.aimMode = 'keyboard';
      this.kbAimDx = Math.max(-5, this.kbAimDx - 1);
    }
    if (this.isKeyPressedOrRepeated(input, 'ArrowRight', dt)) {
      this.aimMode = 'keyboard';
      this.kbAimDx = Math.min(5, this.kbAimDx + 1);
    }
    if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt)) {
      this.aimMode = 'keyboard';
      this.kbAimDy = Math.max(-5, this.kbAimDy - 1);
    }
    if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt)) {
      this.aimMode = 'keyboard';
      this.kbAimDy = Math.min(5, this.kbAimDy + 1);
    }

    const camPx = this.ui.camPx;
    const camPy = this.ui.camPy;

    if (this.aimMode === 'mouse' && this.ui.pointerPy < HUD_Y) {
      sim.aimTx = Math.max(0, Math.min(sim.world.width - 1, Math.floor((camPx + this.ui.pointerPx) / TILE_SIZE)));
      sim.aimTy = Math.max(0, Math.min(sim.world.height - 1, Math.floor((camPy + this.ui.pointerPy) / TILE_SIZE)));
    } else {
      const ptx = Math.floor((sim.player.px + PLAYER_W * 0.5) / TILE_SIZE);
      const pty = Math.floor((sim.player.py + PLAYER_H * 0.5) / TILE_SIZE);
      sim.aimTx = Math.max(0, Math.min(sim.world.width - 1, ptx + this.kbAimDx));
      sim.aimTy = Math.max(0, Math.min(sim.world.height - 1, pty + this.kbAimDy));
    }

    this.accumulator += dt;
    let steps = 0;
    const moveX: -1 | 0 | 1 =
      !shiftHeld && input.isCodeHeld('KeyA') && !input.isCodeHeld('KeyD')
        ? -1
        : input.isCodeHeld('KeyD') && !input.isCodeHeld('KeyA')
          ? 1
          : 0;
    const jumpHeld = input.isCodeHeld('KeyW') || input.isCodeHeld('Space');
    const jumpPressed = input.wasCodeJustPressed('KeyW') || input.wasCodeJustPressed('Space');
    const downHeld = input.isCodeHeld('KeyS');
    const upHeld = input.isCodeHeld('KeyW') || input.isCodeHeld('Space');
    const mineHeld = (this.mouseLeftHeld && this.ui.pointerPy < HUD_Y) || input.isCodeHeld('KeyJ');
    const attackPressed = input.wasCodeJustPressed('KeyF') || (leftClicked && this.ui.pointerPy < HUD_Y);
    const placePressed =
      (rightClicked && this.ui.pointerPy < HUD_Y) || input.wasCodeJustPressed('KeyK');
    const placeHeld = (this.mouseRightHeld && this.ui.pointerPy < HUD_Y) || input.isCodeHeld('KeyK');
    const interactPressed = input.wasCodeJustPressed('KeyE');

    while (this.accumulator >= LOGIC_DT && steps < 4) {
      this.accumulator -= LOGIC_DT;
      const res = stepSimulationTick(sim, {
        moveX,
        jumpHeld,
        jumpPressed: steps === 0 ? jumpPressed : false,
        downHeld,
        upHeld,
        mineHeld,
        attackPressed: steps === 0 ? attackPressed : false,
        placePressed: steps === 0 ? placePressed : false,
        placeHeld,
        interactPressed: steps === 0 ? interactPressed : false,
      });

      updateDeadZoneCamera(sim, this.ui);

      if (sim.blockedMineFeet && this.feetToastCooldown <= 0) {
        this.showToast('STEP OFF TILE TO MINE IT', 1.2);
        this.ctx?.audio.playBlocked();
        this.feetToastCooldown = 1.0;
      }

      if (res.action === 'open_workbench') {
        this.ui.craftCursor = 0;
        this.ui.craftScroll = 0;
        this.ui.screen = 'crafting';
        break;
      } else if (res.action === 'open_furnace') {
        if (!sim.furnaces.has(res.idx)) sim.furnaces.set(res.idx, createEmptyFurnace());
        this.ui.activeFurnaceIdx = res.idx;
        this.ui.furnaceCursor = 3;
        this.ui.screen = 'furnace';
        break;
      } else if (res.action === 'open_chest') {
        if (!sim.chests.has(res.idx)) sim.chests.set(res.idx, createEmptyChest());
        this.ui.activeChestIdx = res.idx;
        this.ui.chestCursor = 0;
        this.ui.screen = 'chest';
        break;
      } else if (res.action === 'open_npc') {
        this.ui.npcTradeCursor = 0;
        this.ui.screen = 'npc_trade';
        break;
      } else if (res.action === 'edit_sign') {
        this.ui.signEditIdx = res.idx;
        this.ui.signEditBuf = sim.world.signs.get(res.idx) ?? '';
        this.typedKeyQueue.length = 0;
        this.ui.screen = 'sign_edit';
        break;
      } else if (res.action === 'read_sign' || res.action === 'toast') {
        this.showToast(res.message, 2.5);
      } else if (res.action === 'slept') {
        this.showToast('GOOD MORNING!', 2.0);
      } else if (res.action === 'summoned') {
        this.showToast(
          res.text === 'colossus_core' ? 'STONE COLOSSUS AWAKENED!' : 'NIGHT WYRM DESCENDS!',
          2.8
        );
      }

      if (sim.player.dead) {
        if (sim.hardcoreDeletePending) {
          sim.hardcoreDeletePending = false;
          void deleteSaveSlot(this.ui.activeSlot).then(() => this.refreshSaveSlots());
        }
        this.ui.screen = 'gameover';
        this.ui.deathCursor = 0;
        break;
      }
      steps++;
    }

    // Pop unlocked achievements banner queue
    if (this.ui.achBannerTimer <= 0 && sim.unlockedQueue.length > 0) {
      const next = sim.unlockedQueue.shift()!;
      this.ui.achBanner = { name: next.name, desc: next.desc };
      this.ui.achBannerTimer = 3.5;
    }

    this.drainSoundEvents(sim.soundQueue);

    this.autosaveTimer += dt;
    if (this.autosaveTimer >= 60 && sim.options.mode !== 'hardcore') {
      this.autosaveTimer = 0;
      const sName = sim.world.creationOptions?.name || `WORLD ${this.ui.activeSlot + 1}`;
      void saveWorldToSlot(this.ui.activeSlot, sim, sName);
    }

    const dn = getDayNightState(sim.worldTimeSec);
    this.brightnessFeed = computeBrightnessFeed(
      sim.world,
      Math.floor(this.ui.camPx / TILE_SIZE),
      Math.floor(this.ui.camPy / TILE_SIZE),
      dn
    );
  }

  private handleCreateWorldInput(
    input: InputState,
    dt: number,
    leftClicked: boolean,
    hitId: string | null
  ): void {
    const o = this.ui.createOptions;

    if (this.ui.createInputField !== 'none') {
      const numeric = this.ui.createInputField !== 'name';
      const maxLen = this.ui.createInputField === 'name' ? 16 : 10;
      const typed = applyTypedInput(this.ui.createInputBuf, input, maxLen, numeric, this.typedKeyQueue);
      this.ui.createInputBuf = typed.buf;
      if (typed.submitted) {
        if (this.ui.createInputField === 'name') {
          o.name = this.ui.createInputBuf.trim() || 'NEW WORLD';
        } else if (this.ui.createInputField === 'seed') {
          o.seed = Math.max(1, Number(this.ui.createInputBuf) || 1989);
        } else if (this.ui.createInputField === 'width') {
          o.width = Math.max(MIN_WORLD_W, Math.min(MAX_WORLD_W, Number(this.ui.createInputBuf) || 512));
          o.sizePresetIdx = WORLD_SIZE_PRESETS.length - 1;
        } else if (this.ui.createInputField === 'height') {
          o.height = Math.max(MIN_WORLD_H, Math.min(MAX_WORLD_H, Number(this.ui.createInputBuf) || 192));
          o.sizePresetIdx = WORLD_SIZE_PRESETS.length - 1;
        }
        this.ui.createInputField = 'none';
        this.ctx?.audio.playMenuSelect();
      } else if (typed.cancelled) {
        this.ui.createInputField = 'none';
      }
      return;
    }

    if (leftClicked && hitId === 'cw_rnd') {
      o.seed = ((Date.now() ^ Math.floor(Math.random() * 0xfffff)) & 0x7fffffff) || 1989;
      this.ctx?.audio.playKeyClick();
      return;
    }
    if (leftClicked && hitId === 'cw_create') {
      this.ctx?.audio.playMenuSelect();
      this.startNewWorld(o);
      return;
    }
    if (leftClicked && hitId === 'cw_back') {
      this.ctx?.audio.playMenuMove();
      this.ui.screen = 'title';
      return;
    }

    if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.createCursor = (this.ui.createCursor + 10) % 11;
      this.ctx?.audio.playMenuMove();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.createCursor = (this.ui.createCursor + 1) % 11;
      this.ctx?.audio.playMenuMove();
    }

    const leftDir = this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) || this.isKeyPressedOrRepeated(input, 'KeyA', dt);
    const rightDir = this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) || this.isKeyPressedOrRepeated(input, 'KeyD', dt);
    let act = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');

    if (leftClicked && hitId?.startsWith('cw_row:')) {
      this.ui.createCursor = Number(hitId.split(':')[1]);
      act = true;
    }

    const row = this.ui.createCursor;
    if (row === 0 && act) {
      this.typedKeyQueue.length = 0;
      this.ui.createInputField = 'name';
      this.ui.createInputBuf = o.name;
      this.ctx?.audio.playKeyClick();
    } else if (row === 1 && act) {
      this.typedKeyQueue.length = 0;
      this.ui.createInputField = 'seed';
      this.ui.createInputBuf = String(o.seed);
      this.ctx?.audio.playKeyClick();
    } else if (row === 2 && (act || leftDir || rightDir)) {
      const dir = leftDir ? -1 : 1;
      o.sizePresetIdx = (o.sizePresetIdx + dir + WORLD_SIZE_PRESETS.length) % WORLD_SIZE_PRESETS.length;
      const p = WORLD_SIZE_PRESETS[o.sizePresetIdx]!;
      if (!p.custom) {
        o.width = p.width;
        o.height = p.height;
      }
      this.ctx?.audio.playMenuSelect();
    } else if (row === 3) {
      if (leftDir) {
        o.width = Math.max(MIN_WORLD_W, o.width - 128);
        o.sizePresetIdx = WORLD_SIZE_PRESETS.length - 1;
        this.ctx?.audio.playKeyClick();
      } else if (rightDir) {
        o.width = Math.min(MAX_WORLD_W, o.width + 128);
        o.sizePresetIdx = WORLD_SIZE_PRESETS.length - 1;
        this.ctx?.audio.playKeyClick();
      } else if (act) {
        this.typedKeyQueue.length = 0;
        this.ui.createInputField = 'width';
        this.ui.createInputBuf = String(o.width);
        this.ctx?.audio.playKeyClick();
      }
    } else if (row === 4 && (act || leftDir || rightDir)) {
      const idx = MODES_CYCLE.indexOf(o.mode);
      o.mode = MODES_CYCLE[(idx + (leftDir ? 2 : 1)) % MODES_CYCLE.length]!;
      if (o.mode === 'hardcore') o.keepInventoryOnDeath = false;
      this.ctx?.audio.playMenuSelect();
    } else if (row === 5 && (act || leftDir || rightDir)) {
      const idx = DIFF_CYCLE.indexOf(o.difficulty);
      o.difficulty = DIFF_CYCLE[(idx + (leftDir ? 3 : 1)) % DIFF_CYCLE.length]!;
      this.ctx?.audio.playMenuSelect();
    } else if (row === 6 && (act || leftDir || rightDir)) {
      const idx = TERRAIN_CYCLE.indexOf(o.terrain);
      o.terrain = TERRAIN_CYCLE[(idx + (leftDir ? 3 : 1)) % TERRAIN_CYCLE.length]!;
      this.ctx?.audio.playMenuSelect();
    } else if (row === 7) {
      if (leftDir) {
        const idx = DENSITY_CYCLE.indexOf(o.caveDensity);
        o.caveDensity = DENSITY_CYCLE[(idx + 1) % DENSITY_CYCLE.length]!;
        this.ctx?.audio.playMenuSelect();
      } else if (rightDir || act) {
        const idx = DENSITY_CYCLE.indexOf(o.oreRichness);
        o.oreRichness = DENSITY_CYCLE[(idx + 1) % DENSITY_CYCLE.length]!;
        this.ctx?.audio.playMenuSelect();
      }
    } else if (row === 8) {
      if (leftDir) {
        o.hungerEnabled = !o.hungerEnabled;
        this.ctx?.audio.playMenuSelect();
      } else if (rightDir) {
        o.keepInventoryOnDeath = !o.keepInventoryOnDeath;
        this.ctx?.audio.playMenuSelect();
      } else if (act) {
        o.starterKit = !o.starterKit;
        this.ctx?.audio.playMenuSelect();
      }
    } else if (row === 9 && act) {
      this.ctx?.audio.playMenuSelect();
      this.startNewWorld(o);
    } else if (row === 10 && act) {
      this.ctx?.audio.playMenuMove();
      this.ui.screen = 'title';
    }
  }

  private handleLoadWorldInput(
    input: InputState,
    dt: number,
    leftClicked: boolean,
    hitId: string | null
  ): void {
    if (this.ui.renameSlotIdx >= 0) {
      const typed = applyTypedInput(this.ui.renameSlotBuf, input, 16, false, this.typedKeyQueue);
      this.ui.renameSlotBuf = typed.buf;
      if (typed.submitted) {
        const sIdx = this.ui.renameSlotIdx;
        this.ui.renameSlotIdx = -1;
        void renameSaveSlot(sIdx, this.ui.renameSlotBuf).then(() => this.refreshSaveSlots());
        this.ctx?.audio.playMenuSelect();
      } else if (typed.cancelled) {
        this.ui.renameSlotIdx = -1;
      }
      return;
    }

    if (leftClicked && hitId === 'load_prev') {
      this.ui.loadScroll = Math.max(0, this.ui.loadScroll - 4);
      this.ui.loadSlotCursor = this.ui.loadScroll;
      this.ctx?.audio.playMenuMove();
      return;
    }
    if (leftClicked && hitId === 'load_next') {
      this.ui.loadScroll = Math.min(MAX_SAVE_SLOTS - 4, this.ui.loadScroll + 4);
      this.ui.loadSlotCursor = this.ui.loadScroll;
      this.ctx?.audio.playMenuMove();
      return;
    }

    if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.loadSlotCursor = (this.ui.loadSlotCursor + MAX_SAVE_SLOTS - 1) % MAX_SAVE_SLOTS;
      this.ctx?.audio.playMenuMove();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.loadSlotCursor = (this.ui.loadSlotCursor + 1) % MAX_SAVE_SLOTS;
      this.ctx?.audio.playMenuMove();
    }

    if (this.ui.loadSlotCursor < this.ui.loadScroll) {
      this.ui.loadScroll = this.ui.loadSlotCursor;
    } else if (this.ui.loadSlotCursor >= this.ui.loadScroll + 4) {
      this.ui.loadScroll = this.ui.loadSlotCursor - 3;
    }

    if (leftClicked && hitId?.startsWith('ren_slot:')) {
      const idx = Number(hitId.split(':')[1]);
      const sl = this.ui.loadSlots[idx];
      if (sl && !sl.empty) {
        this.typedKeyQueue.length = 0;
        this.ui.renameSlotIdx = idx;
        this.ui.renameSlotBuf = sl.name;
        this.ctx?.audio.playKeyClick();
      }
      return;
    }
    if (leftClicked && hitId?.startsWith('dup_slot:')) {
      const srcIdx = Number(hitId.split(':')[1]);
      const freeIdx = this.ui.loadSlots.findIndex((s) => s.empty);
      if (freeIdx < 0) {
        this.ctx?.audio.playBlocked();
        this.showToast('NO FREE SLOT TO COPY');
      } else {
        void copySaveSlot(srcIdx, freeIdx).then(() => this.refreshSaveSlots());
        this.ctx?.audio.playPickup();
      }
      return;
    }

    if (input.wasCodeJustPressed('KeyX') || (leftClicked && hitId?.startsWith('del_slot:'))) {
      const idx = hitId?.startsWith('del_slot:') ? Number(hitId.split(':')[1]) : this.ui.loadSlotCursor;
      void deleteSaveSlot(idx).then(() => this.refreshSaveSlots());
      this.ctx?.audio.playHit();
    } else if (
      input.wasCodeJustPressed('Enter') ||
      input.wasCodeJustPressed('Space') ||
      (leftClicked && hitId?.startsWith('load_slot:'))
    ) {
      const idx = hitId?.startsWith('load_slot:') ? Number(hitId.split(':')[1]) : this.ui.loadSlotCursor;
      this.ui.loadSlotCursor = idx;
      void this.startLoadSlot(idx);
    }
  }

  private handleCreativeInvInput(
    input: InputState,
    dt: number,
    leftClicked: boolean,
    hitId: string | null
  ): void {
    const sim = this.sim!;
    const items = getCreativeTabItems(this.ui.creativeTab);
    const cols = 12;

    if (leftClicked && hitId) {
      if (hitId.startsWith('ctab:')) {
        this.ui.creativeTab = CREATIVE_TABS[Number(hitId.split(':')[1])] ?? 'BLOCKS';
        this.ui.creativeCursor = 0;
        this.ui.creativeScroll = 0;
        this.ctx?.audio.playMenuMove();
        return;
      }
      if (hitId === 'cscroll_up') {
        this.ui.creativeScroll = Math.max(0, this.ui.creativeScroll - 1);
        this.ctx?.audio.playKeyClick();
        return;
      }
      if (hitId === 'cscroll_dn') {
        const maxS = Math.max(0, Math.ceil(items.length / cols) - 4);
        this.ui.creativeScroll = Math.min(maxS, this.ui.creativeScroll + 1);
        this.ctx?.audio.playKeyClick();
        return;
      }
      if (hitId === 'cinv_switch') {
        this.ui.invCursor = sim.player.selectedHotbar;
        this.ui.screen = 'inventory';
        this.ctx?.audio.playMenuSelect();
        return;
      }
      if (hitId.startsWith('ctime:')) {
        const res = execDebugCommand(sim, `time ${hitId.split(':')[1]}`);
        this.showToast(res, 1.5);
        this.ctx?.audio.playMenuSelect();
        return;
      }
      if (hitId === 'cspawn') {
        sim.player.respawnX = Math.floor(sim.player.px / TILE_SIZE);
        sim.player.respawnY = Math.floor(sim.player.py / TILE_SIZE);
        this.showToast('SPAWN POINT SET!');
        this.ctx?.audio.playPickup();
        return;
      }
      if (hitId === 'cclear') {
        sim.player.slots.fill(null);
        this.showToast('INVENTORY CLEARED');
        this.ctx?.audio.playHit();
        return;
      }
      if (hitId === 'ccopy') {
        if (copySelectionToClipboard(sim)) {
          this.showToast(`COPIED ${sim.clipboard?.name}`);
          this.ctx?.audio.playPickup();
        } else {
          this.showToast('MARK SEL WITH [G] FIRST');
          this.ctx?.audio.playBlocked();
        }
        return;
      }
      if (hitId === 'cpaste') {
        if (sim.clipboard) {
          pasteBlueprintAt(sim, sim.clipboard, sim.aimTx, sim.aimTy);
          this.showToast('BLUEPRINT PASTED!');
        } else {
          this.showToast('NO CLIPBOARD TO PASTE');
          this.ctx?.audio.playBlocked();
        }
        return;
      }
      if (hitId === 'cclose') {
        this.ui.screen = 'playing';
        return;
      }
    }

    if (items.length === 0) return;

    if (this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) || this.isKeyPressedOrRepeated(input, 'KeyD', dt)) {
      this.ui.creativeCursor = (this.ui.creativeCursor + 1) % items.length;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) || this.isKeyPressedOrRepeated(input, 'KeyA', dt)) {
      this.ui.creativeCursor = (this.ui.creativeCursor - 1 + items.length) % items.length;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.creativeCursor = Math.min(items.length - 1, this.ui.creativeCursor + cols);
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.creativeCursor = Math.max(0, this.ui.creativeCursor - cols);
      this.ctx?.audio.playKeyClick();
    }

    const cursorRow = Math.floor(this.ui.creativeCursor / cols);
    if (cursorRow < this.ui.creativeScroll) this.ui.creativeScroll = cursorRow;
    else if (cursorRow >= this.ui.creativeScroll + 4) this.ui.creativeScroll = cursorRow - 3;

    let take = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
    if (leftClicked && hitId?.startsWith('citem:')) {
      this.ui.creativeCursor = Number(hitId.split(':')[1]);
      take = true;
    }

    if (take) {
      const itemId = items[this.ui.creativeCursor];
      const def = itemId ? ITEMS[itemId] : undefined;
      if (def) {
        addItemToSlots(sim.player.slots, def.id, def.maxStack);
        this.ctx?.audio.playPickup();
        this.showToast(`ADDED ${def.shortName}`, 1.0);
      }
    }
  }

  private handleInventoryInput(
    input: InputState,
    dt: number,
    leftClicked: boolean,
    rightClicked: boolean,
    hitId: string | null
  ): void {
    const sim = this.sim!;
    const { player } = sim;

    if (this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) || this.isKeyPressedOrRepeated(input, 'KeyD', dt)) {
      this.ui.invCursor = (this.ui.invCursor + 1) % 40;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) || this.isKeyPressedOrRepeated(input, 'KeyA', dt)) {
      this.ui.invCursor = (this.ui.invCursor + 39) % 40;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      if (this.ui.invCursor < 36) this.ui.invCursor = (this.ui.invCursor + 9) % 36;
      else this.ui.invCursor = 36 + ((this.ui.invCursor - 36 + 1) % 4);
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      if (this.ui.invCursor < 36) this.ui.invCursor = (this.ui.invCursor + 27) % 36;
      else this.ui.invCursor = 36 + ((this.ui.invCursor - 36 + 3) % 4);
      this.ctx?.audio.playKeyClick();
    }

    let activateLeft = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
    let activateRight = input.wasCodeJustPressed('KeyQ');
    if ((leftClicked || rightClicked) && hitId?.startsWith('inv:')) {
      this.ui.invCursor = Number(hitId.split(':')[1]);
      if (leftClicked) activateLeft = true;
      if (rightClicked) activateRight = true;
    }

    const getAt = (idx: number): ItemStack | null =>
      idx < 36 ? player.slots[idx] ?? null : player.armor[idx - 36] ?? null;
    const setAt = (idx: number, val: ItemStack | null): void => {
      if (idx < 36) player.slots[idx] = val;
      else player.armor[idx - 36] = val;
    };

    if (activateRight && !this.ui.heldMoveStack) {
      const cur = getAt(this.ui.invCursor);
      if (cur && this.ui.invCursor < 36) {
        const def = ITEMS[cur.itemId];
        if (def?.armorSlot) {
          const armorIdx = def.armorSlot - 1;
          const prevArmor = player.armor[armorIdx] ?? null;
          player.armor[armorIdx] = cur;
          player.slots[this.ui.invCursor] = prevArmor;
          this.ctx?.audio.playMenuSelect();
          return;
        }
        if (cur.count > 1) {
          const half = Math.ceil(cur.count / 2);
          cur.count -= half;
          this.ui.heldMoveStack = { itemId: cur.itemId, count: half };
          this.ctx?.audio.playKeyClick();
        }
      }
      return;
    }

    if (activateLeft) {
      const cur = getAt(this.ui.invCursor);
      if (!this.ui.heldMoveStack) {
        if (cur) {
          this.ui.heldMoveStack = cur;
          setAt(this.ui.invCursor, null);
          this.ctx?.audio.playKeyClick();
        }
      } else {
        if (this.ui.invCursor >= 36) {
          const reqSlot = (this.ui.invCursor - 35) as ArmorSlotKind;
          if (ITEMS[this.ui.heldMoveStack.itemId]?.armorSlot !== reqSlot) {
            this.ctx?.audio.playBlocked();
            return;
          }
        }
        if (!cur) {
          setAt(this.ui.invCursor, this.ui.heldMoveStack);
          this.ui.heldMoveStack = null;
          this.ctx?.audio.playKeyClick();
        } else if (cur.itemId === this.ui.heldMoveStack.itemId && (ITEMS[cur.itemId]?.maxStack ?? 1) > 1) {
          const maxSt = ITEMS[cur.itemId]!.maxStack;
          const add = Math.min(this.ui.heldMoveStack.count, maxSt - cur.count);
          cur.count += add;
          this.ui.heldMoveStack.count -= add;
          if (this.ui.heldMoveStack.count <= 0) this.ui.heldMoveStack = null;
          this.ctx?.audio.playKeyClick();
        } else {
          setAt(this.ui.invCursor, this.ui.heldMoveStack);
          this.ui.heldMoveStack = cur;
          this.ctx?.audio.playKeyClick();
        }
      }
    }
  }

  private handleCraftingInput(input: InputState, dt: number, leftClicked: boolean, hitId: string | null): void {
    const sim = this.sim!;
    const recipes = getVisibleRecipes(sim);
    if (recipes.length === 0) return;

    if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.craftCursor = (this.ui.craftCursor - 1 + recipes.length) % recipes.length;
      this.ctx?.audio.playMenuMove();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.craftCursor = (this.ui.craftCursor + 1) % recipes.length;
      this.ctx?.audio.playMenuMove();
    }

    if (this.ui.craftCursor < this.ui.craftScroll) {
      this.ui.craftScroll = this.ui.craftCursor;
    } else if (this.ui.craftCursor >= this.ui.craftScroll + 9) {
      this.ui.craftScroll = this.ui.craftCursor - 8;
    }

    let doCraft = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
    if (leftClicked && hitId?.startsWith('craft_row:')) {
      const idx = Number(hitId.split(':')[1]);
      if (this.ui.craftCursor === idx) doCraft = true;
      else {
        this.ui.craftCursor = idx;
        this.ctx?.audio.playMenuMove();
      }
    } else if (leftClicked && hitId === 'craft_exec') {
      doCraft = true;
    }

    if (doCraft) {
      const rec = recipes[this.ui.craftCursor];
      if (rec && craftRecipe(sim, rec)) {
        this.drainSoundEvents(sim.soundQueue);
      } else {
        this.ctx?.audio.playBlocked();
      }
    }
  }

  private handleFurnaceInput(input: InputState, dt: number, leftClicked: boolean, hitId: string | null): void {
    const sim = this.sim!;
    const furn = sim.furnaces.get(this.ui.activeFurnaceIdx);
    if (!furn) return;

    if (this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) || this.isKeyPressedOrRepeated(input, 'KeyD', dt)) {
      this.ui.furnaceCursor = (this.ui.furnaceCursor + 1) % 39;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) || this.isKeyPressedOrRepeated(input, 'KeyA', dt)) {
      this.ui.furnaceCursor = (this.ui.furnaceCursor + 38) % 39;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.furnaceCursor = this.ui.furnaceCursor < 3 ? 12 : (this.ui.furnaceCursor + 9) % 39;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.furnaceCursor = this.ui.furnaceCursor >= 12 ? this.ui.furnaceCursor - 9 : 0;
      this.ctx?.audio.playKeyClick();
    }

    let activate = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
    if (leftClicked && hitId?.startsWith('furn:')) {
      this.ui.furnaceCursor = Number(hitId.split(':')[1]);
      activate = true;
    }
    if (!activate) return;

    const c = this.ui.furnaceCursor;
    if (c === 0 || c === 1 || c === 2) {
      const st = c === 0 ? furn.input : c === 1 ? furn.fuel : furn.output;
      if (!st) return;
      const rem = addItemToSlots(sim.player.slots, st.itemId, st.count, st.durability);
      if (rem === 0) {
        if (c === 0) furn.input = null;
        else if (c === 1) furn.fuel = null;
        else furn.output = null;
        this.ctx?.audio.playPickup();
      } else {
        st.count = rem;
      }
      return;
    }

    const pIdx = c - 3;
    const pStack = sim.player.slots[pIdx];
    if (!pStack) return;

    const tryMergeInto = (target: ItemStack | null): ItemStack | null => {
      const maxSt = ITEMS[pStack.itemId]?.maxStack ?? 64;
      if (!target) {
        const moved = { ...pStack };
        sim.player.slots[pIdx] = null;
        return moved;
      }
      if (target.itemId === pStack.itemId && target.count < maxSt) {
        const take = Math.min(pStack.count, maxSt - target.count);
        target.count += take;
        pStack.count -= take;
        if (pStack.count <= 0) sim.player.slots[pIdx] = null;
        return target;
      }
      return target;
    };

    if (SMELTING_RECIPES[pStack.itemId]) {
      const before = furn.input?.count ?? 0;
      furn.input = tryMergeInto(furn.input);
      if ((furn.input?.count ?? 0) !== before || !sim.player.slots[pIdx]) {
        this.ctx?.audio.playKeyClick();
        return;
      }
    }
    if (FUELS[pStack.itemId]) {
      const before = furn.fuel?.count ?? 0;
      furn.fuel = tryMergeInto(furn.fuel);
      if ((furn.fuel?.count ?? 0) !== before || !sim.player.slots[pIdx]) {
        this.ctx?.audio.playKeyClick();
        return;
      }
    }
    this.ctx?.audio.playBlocked();
  }

  private handleChestInput(input: InputState, dt: number, leftClicked: boolean, hitId: string | null): void {
    const sim = this.sim!;
    const chest = sim.chests.get(this.ui.activeChestIdx);
    if (!chest) return;

    if (this.isKeyPressedOrRepeated(input, 'ArrowRight', dt) || this.isKeyPressedOrRepeated(input, 'KeyD', dt)) {
      this.ui.chestCursor = (this.ui.chestCursor + 1) % 63;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowLeft', dt) || this.isKeyPressedOrRepeated(input, 'KeyA', dt)) {
      this.ui.chestCursor = (this.ui.chestCursor + 62) % 63;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowDown', dt) || this.isKeyPressedOrRepeated(input, 'KeyS', dt)) {
      this.ui.chestCursor = (this.ui.chestCursor + 9) % 63;
      this.ctx?.audio.playKeyClick();
    } else if (this.isKeyPressedOrRepeated(input, 'ArrowUp', dt) || this.isKeyPressedOrRepeated(input, 'KeyW', dt)) {
      this.ui.chestCursor = (this.ui.chestCursor + 54) % 63;
      this.ctx?.audio.playKeyClick();
    }

    let activate = input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space');
    if (leftClicked && hitId?.startsWith('chest:')) {
      this.ui.chestCursor = Number(hitId.split(':')[1]);
      activate = true;
    }
    if (!activate) return;

    const c = this.ui.chestCursor;
    if (c < 27) {
      const st = chest[c];
      if (!st) return;
      const rem = addItemToSlots(sim.player.slots, st.itemId, st.count, st.durability);
      if (rem === 0) chest[c] = null;
      else st.count = rem;
      this.ctx?.audio.playKeyClick();
    } else {
      const pIdx = c - 27;
      const st = sim.player.slots[pIdx];
      if (!st) return;
      const rem = addItemToSlots(chest, st.itemId, st.count, st.durability);
      if (rem === 0) sim.player.slots[pIdx] = null;
      else st.count = rem;
      this.ctx?.audio.playKeyClick();
    }
  }

  private stepTitleMusic(dt: number): void {
    const audio = this.ctx?.audio;
    if (!audio || !audio.enabled) return;
    this.titleMusicTimer += dt;
    if (this.titleMusicTimer >= 0.34) {
      this.titleMusicTimer = 0;
      const freq = TITLE_MELODY_HZ[this.titleNoteIdx % TITLE_MELODY_HZ.length]!;
      this.titleNoteIdx++;
      audio.playTone(freq, 0.14, 'square', 0.035);
    }
  }

  private drainSoundEvents(queue: SimSoundEvent[]): void {
    const audio: RetroAudio | undefined = this.ctx?.audio;
    if (!queue.length) return;
    for (const ev of queue) {
      if (!audio || !audio.enabled) continue;
      switch (ev.type) {
        case 'mine_tick':
          audio.playTone(ev.pitch ?? 240, 0.025, 'square', 0.06, (ev.pitch ?? 240) * 0.7);
          break;
        case 'break':
          audio.playTone(ev.pitch ?? 260, 0.06, 'sawtooth', 0.11, (ev.pitch ?? 260) * 0.45);
          break;
        case 'place':
          audio.playTone(ev.pitch ?? 220, 0.035, 'square', 0.08, (ev.pitch ?? 220) * 1.2);
          break;
        case 'pickup':
          audio.playPickup();
          break;
        case 'craft':
          audio.playMenuSelect();
          break;
        case 'door':
          audio.playDoorOpen();
          break;
        case 'hurt':
          audio.playHurt();
          break;
        case 'tool_break':
          audio.playBlocked();
          break;
        case 'crackle':
          audio.playTone(130 + (this.titleNoteIdx % 5) * 20, 0.03, 'triangle', 0.035, 90);
          break;
        case 'sizzle':
          audio.playTone(620, 0.12, 'sawtooth', 0.08, 190);
          break;
        case 'eat':
          audio.playTone(340, 0.05, 'triangle', 0.09, 510);
          break;
        case 'day_chime':
          audio.playTone(523, 0.1, 'square', 0.07);
          audio.playTone(659, 0.12, 'square', 0.07, undefined, 0.1);
          break;
        case 'achievement':
          audio.playTone(523, 0.08, 'square', 0.08);
          audio.playTone(659, 0.08, 'square', 0.08, undefined, 0.08);
          audio.playTone(784, 0.14, 'square', 0.09, undefined, 0.16);
          break;
        case 'death':
          audio.playDefeat();
          break;
      }
    }
    queue.length = 0;
  }

  public render(_grid: CharGrid): void {
    // Framebuffer-only module; rendering runs in getFramebuffer().
  }

  public getFramebuffer(): FramebufferFrame {
    this.renderer.renderFrame(this.sim, this.ui, this.pendingOptions);
    return {
      width: SCREEN_W,
      height: SCREEN_H,
      data: this.renderer.rgba,
      phosphorTint: false,
      flash: this.brightnessFeed,
      bloomScale: 0.5,
      crispPixels: true,
    };
  }
}

void DAY_LENGTH;
void MOB_DEFS;
