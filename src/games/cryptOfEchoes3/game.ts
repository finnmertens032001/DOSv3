/**
 * ============================================================================
 * CRYPT OF ECHOES III — MAIN GAME MODULE
 * Open-world, free-roaming top-down ASCII RPG in true CP437 on the 80x50 /
 * 132x50 VGA text-mode grid. Fixed 60 Hz simulation loop.
 * ============================================================================
 */

import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { TextCellBuffer } from '../../engine/textMode';
import {
  BIOME_TABLE,
  CRYPT3_DISPLAY_MODES,
  CRYPT3_DISPLAY_MODE_ORDER,
  DISPLAY_MODE_DEFAULTS,
  KEY_BINDINGS,
  PLAYER_COLOR_SWATCHES,
  PLAYER_CONFIG,
  WORLD_GEN_PARAMS,
  WORLD_SIZE_ORDER,
  calcExpToNext,
  calcMaxEp,
  calcMaxHp,
  toTextModeSpec,
  type Crypt3DisplayModeId,
  type SeaLevelPreset,
  type WorldSizeId,
} from './config';
import {
  TILE_KINDS,
  TILE_KIND_INDEX,
  ChunkManager,
  isDungeonTileWalkable,
  isOverworldTileWalkable,
} from './chunkGen';
import {
  computeDerivedStats,
  grantPlayerExp,
  resolvePlayerMeleeHit,
  stepProjectiles,
  tryActivateSkill,
} from './combat';
import { generateDungeonFloor } from './dungeons';
import { spawnChunkEntities, stepEntitiesAi } from './entities';
import {
  anyCodeJustPressed,
  getArrowAttackJustPressed,
  getDigitJustPressed,
  getMenuNavJustPressed,
  getMoveVectorHeld,
  processTextEditInput,
} from './input';
import {
  EQUIP_SLOT_ORDER,
  createInventoryUiState,
  renderInventoryScreen,
  sortBackpack,
  type InventorySortMode,
} from './inventoryUi';
import {
  canEquipItem,
  createItemFromTemplate,
  createQuestItem,
  createStarterKnife,
  generateProceduralItem,
} from './items';
import { hash2D, mulberry32 } from './prng';
import {
  buildNpcDialogue,
  buildShopStock,
  generateLocalRumor,
  generateQuestForSettlement,
  getPriceModifier,
  type DialogueState,
} from './questsAndDialogue';
import { getCellAspect, renderGameplayScreen } from './renderer';
import {
  decodeExploredSet,
  encodeExploredSet,
  exportSaveToFile,
  loadGameFromSlot,
  loadSlotSummarySync,
  refreshAllSlotSummaries,
  saveGameToSlot,
  triggerImportSaveFile,
} from './saves';
import type {
  DungeonFloorData,
  GameOptions,
  ItemDef,
  MacroWorldData,
  PlayerState,
  Projectile,
  SavePayload,
  SaveSlotSummary,
  ScreenMode,
  WeatherType,
  WorldDeltaState,
  WorldEntity,
} from './types';
import {
  renderCharCreateScreen,
  renderCharacterSheet,
  renderDialogueWindow,
  renderGeneratingProgress,
  renderHelpWindow,
  renderJournalWindow,
  renderPauseWindow,
  renderTitleScreen,
  renderWorldMapWindow,
  renderWorldPreviewScreen,
  type CharCreateDraft,
  type PreviewLayer,
} from './uiWindows';
import {
  generateMacroWorld,
  generateRandomWorldName,
  getMacroBiomeAt,
} from './worldMacro';

const FIXED_DT = 1 / 60;

export class CryptOfEchoes3Game implements GameModule {
  public readonly id = 'crypt3';
  public readonly title = 'CRYPT OF ECHOES III';
  public readonly subtitle = 'OPEN-WORLD RPG';
  public readonly available = true;

  public screen: ScreenMode = 'title';
  public buffer: TextCellBuffer = new TextCellBuffer(
    toTextModeSpec(CRYPT3_DISPLAY_MODES[DISPLAY_MODE_DEFAULTS.defaultDisplayMode])
  );

  private ctx: GameContext | null = null;
  private clock = 0;
  private simAccum = 0;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;

  // Options & menus
  private options: GameOptions = {
    displayMode: DISPLAY_MODE_DEFAULTS.defaultDisplayMode,
    weatherEnabled: true,
    damageNumbersEnabled: true,
    monochromeCheck: false,
  };
  private titleCursor = 0;
  private slotSummaries: SaveSlotSummary[] = [];
  private pauseCursor = 0;
  private pauseOptionsMode = false;
  private pauseSaveLoadMode: 'none' | 'save' | 'load' = 'none';
  private debugTyped = '';
  private helpReturnScreen: ScreenMode = 'playing';
  private holdHTimer = 0;
  private showDebug = false;

  // Character & World creation
  private createDraft: CharCreateDraft = this.makeDefaultDraft();
  private genProgressPct = 0;
  private genProgressStage = 'INITIALIZING...';
  private worker: Worker | null = null;
  private activeWorkerReq = 0;

  // Preview state
  private previewLayer: PreviewLayer = 1;
  private previewPanX = 0;
  private previewPanY = 0;
  private previewTypingSeed = false;
  private previewSeedDraft = '';
  private previewSeedCursor = 0;

  // World & Simulation state
  private macro: MacroWorldData | null = null;
  private chunks = new ChunkManager();
  private delta: WorldDeltaState = this.makeEmptyDelta();
  private exploredChunks = new Map<string, Set<number>>();
  private dungeonFloors = new Map<string, DungeonFloorData>();
  private currentDungeonId: string | null = null;
  private currentDungeonFloor = 0;
  private overworldX = 0;
  private overworldY = 0;

  private activeChunkEntities = new Map<string, WorldEntity[]>();
  private projectiles: Projectile[] = [];
  private player: PlayerState = this.makeDefaultPlayer('HERO', 15, 0, 0);

  private simTimeSec = 8 * 60; // start at 08:00 morning
  private weather: WeatherType = 'clear';
  private weatherTimer = 180;
  private moveCooldown = 0;
  private messages: string[] = [];
  private logScrollOffset = 0;
  private bannerText = '';
  private bannerTimer = 0;
  private lastBannerPlace = '';
  private showMinimap = false;
  private flash = 0;

  // Sub-window states
  private invUi = createInventoryUiState();
  private activeShopNpcId: string | null = null;
  private charCursor = 0;
  private charPendingPoints = [0, 0, 0, 0];
  private journalScroll = 0;
  private worldMapPanX = 0;
  private worldMapPanY = 0;
  private worldMapZoom = 1;
  private dialogue: DialogueState | null = null;

  private makeDefaultDraft(): CharCreateDraft {
    const seed = Math.floor(Date.now() % 9000000) + 100000;
    return {
      field: 0,
      name: 'ALDRIC',
      nameCursor: 6,
      colorIdx: 0,
      sizeIdx: 0,
      seaIdx: 1,
      seedText: String(seed),
      seedCursor: String(seed).length,
      worldName: generateRandomWorldName(seed),
      worldNameCursor: 0,
    };
  }

  private makeEmptyDelta(): WorldDeltaState {
    return {
      killedIds: [],
      lootedChests: [],
      openedDoors: [],
      flippedLevers: [],
      solvedSecrets: [],
      triggeredTraps: [],
      groundLoot: [],
      exploredChunks: {},
      exploredDungeons: {},
      npcCrimeFlags: {},
    };
  }

  private makeDefaultPlayer(name: string, colorVga: number, x: number, y: number): PlayerState {
    const base = PLAYER_CONFIG.baseStat;
    const maxHp = calcMaxHp(base, 1);
    const maxEp = calcMaxEp(base);
    const backpack = new Array<ItemDef | null>(PLAYER_CONFIG.inventoryCapacity).fill(null);
    const p: PlayerState = {
      name,
      colorVga,
      x,
      y,
      posX: x + 0.5,
      posY: y + 0.5,
      facingX: 0,
      facingY: 1,
      level: 1,
      exp: 0,
      expToNext: calcExpToNext(1),
      hp: maxHp,
      maxHp,
      ep: maxEp,
      maxEp,
      food: 85,
      gold: PLAYER_CONFIG.startGold,
      str: base,
      agi: base,
      vit: base,
      eng: base,
      statPoints: 0,
      backpack,
      equipped: {
        mainHand: createStarterKnife(),
      },
      questItems: [],
      skillCooldowns: {},
      guardBuffSec: 0,
      attackCooldown: 0,
      swingAnimTimer: 0,
      swingDirX: 0,
      swingDirY: 1,
      respawnX: x,
      respawnY: y,
      knownMushrooms: [],
      discoveredLocations: [],
      bountyFines: {},
      reputation: {},
      quests: [],
      mainChainStep: 0,
      status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
    };
    return p;
  }

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.clock = 0;
    this.simAccum = 0;
    this.screen = 'title';
    this.titleCursor = 0;
    this.showDebug = false;
    this.applyDisplayMode(this.options.displayMode);
    this.slotSummaries = ['autosave', 'slot1', 'slot2', 'slot3'].map(loadSlotSummarySync);
    void refreshAllSlotSummaries().then((list) => {
      this.slotSummaries = list;
      if (list[0]?.exists) this.titleCursor = 0;
      else this.titleCursor = 1;
    });
  }

  public exit(): void {
    this.terminateWorker();
    if (this.macro && (this.screen === 'playing' || this.screen === 'pause')) {
      void this.performAutosave();
    }
    this.chunks.clear();
  }

  public onEscapePressed(): boolean {
    if (this.screen === 'title') {
      return false; // return to DOS shell
    }
    if (this.screen === 'create') {
      this.screen = 'title';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'generating') {
      this.terminateWorker();
      this.screen = 'create';
      return true;
    }
    if (this.screen === 'preview') {
      if (this.previewTypingSeed) {
        this.previewTypingSeed = false;
      } else {
        this.screen = 'create';
      }
      return true;
    }
    if (this.screen === 'help') {
      this.screen = this.helpReturnScreen;
      return true;
    }
    if (
      this.screen === 'inventory' ||
      this.screen === 'character' ||
      this.screen === 'journal' ||
      this.screen === 'worldmap' ||
      this.screen === 'dialogue' ||
      this.screen === 'shop'
    ) {
      this.screen = 'playing';
      this.dialogue = null;
      this.invUi.isShopMode = false;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'pause') {
      if (!this.macro) {
        this.pauseOptionsMode = false;
        this.pauseSaveLoadMode = 'none';
        this.screen = 'title';
      } else if (this.pauseOptionsMode) {
        this.pauseOptionsMode = false;
        this.pauseCursor = 0;
      } else if (this.pauseSaveLoadMode !== 'none') {
        this.pauseSaveLoadMode = 'none';
        this.pauseCursor = 0;
      } else {
        this.screen = 'playing';
      }
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'playing') {
      this.screen = 'pause';
      this.pauseCursor = 0;
      this.pauseOptionsMode = false;
      this.pauseSaveLoadMode = 'none';
      this.debugTyped = '';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    return true;
  }

  private applyDisplayMode(modeId: string): void {
    const resolved: Crypt3DisplayModeId =
      modeId in CRYPT3_DISPLAY_MODES
        ? (modeId as Crypt3DisplayModeId)
        : DISPLAY_MODE_DEFAULTS.defaultDisplayMode;
    const spec = CRYPT3_DISPLAY_MODES[resolved];
    this.options.displayMode = spec.id;
    this.ctx?.requestTextMode?.(spec.cols, spec.rows, 'vga8x8');
    this.buffer.resize(toTextModeSpec(spec), 1);
  }

  private pushMessage(msg: string): void {
    this.messages.push(msg);
    if (this.messages.length > 40) this.messages.shift();
    this.logScrollOffset = 0;
  }

  private showBanner(txt: string, dur = 3.2): void {
    this.bannerText = txt;
    this.bannerTimer = dur;
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private startMacroGeneration(
    seed: number,
    sizeId: WorldSizeId,
    seaLevel: SeaLevelPreset,
    worldName: string,
    afterDone?: (macro: MacroWorldData) => void
  ): void {
    this.screen = 'generating';
    this.genProgressPct = 2;
    this.genProgressStage = 'INITIALIZING GEOLOGY...';
    const reqId = ++this.activeWorkerReq;

    const finish = (macro: MacroWorldData) => {
      if (reqId !== this.activeWorkerReq) return;
      this.macro = macro;
      this.previewPanX = 0;
      this.previewPanY = 0;
      this.previewTypingSeed = false;
      if (afterDone) {
        afterDone(macro);
      } else {
        this.screen = 'preview';
        this.ctx?.audio.playMenuSelect();
      }
    };

    if (typeof Worker !== 'undefined') {
      try {
        this.terminateWorker();
        this.worker = new Worker(new URL('./worldWorker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent) => {
          const d = e.data;
          if (!d || d.reqId !== reqId) return;
          if (d.type === 'macro_progress') {
            this.genProgressPct = d.pct;
            this.genProgressStage = d.stage;
          } else if (d.type === 'macro_done') {
            finish(d.macro as MacroWorldData);
          }
        };
        this.worker.onerror = () => {
          this.terminateWorker();
          const m = generateMacroWorld(seed, sizeId, seaLevel, worldName, (pct, st) => {
            this.genProgressPct = pct;
            this.genProgressStage = st;
          });
          finish(m);
        };
        this.worker.postMessage({
          type: 'generate_macro',
          reqId,
          seed,
          sizeId,
          seaLevelPreset: seaLevel,
          worldName,
        });
        return;
      } catch {
        // Fallback to synchronous generation below
      }
    }

    const macro = generateMacroWorld(seed, sizeId, seaLevel, worldName, (pct, st) => {
      this.genProgressPct = pct;
      this.genProgressStage = st;
    });
    finish(macro);
  }

  private beginPlayingNewWorld(): void {
    if (!this.macro) return;
    this.chunks.clear();
    this.delta = this.makeEmptyDelta();
    this.exploredChunks.clear();
    this.dungeonFloors.clear();
    this.activeChunkEntities.clear();
    this.projectiles = [];
    this.currentDungeonId = null;
    this.currentDungeonFloor = 0;

    const swatch = PLAYER_COLOR_SWATCHES[this.createDraft.colorIdx] ?? PLAYER_COLOR_SWATCHES[0]!;
    const heroName = this.createDraft.name.trim() || 'HERO';
    const sx = this.macro.startX;
    const sy = this.macro.startY + 2; // south of well on road
    this.player = this.makeDefaultPlayer(heroName, swatch.vga, sx, sy);
    this.player.discoveredLocations.push(this.macro.startSettlementId);
    for (const r of this.macro.realms) {
      this.player.reputation[r.id] = 0;
    }

    this.overworldX = sx;
    this.overworldY = sy;
    this.simTimeSec = 8 * 60;
    this.weather = 'clear';
    this.weatherTimer = 180;
    this.logScrollOffset = 0;
    this.messages = [
      `WELCOME TO ${this.macro.worldName}! FIND FOOD, CHECK THE QUEST BOARD, AND BUY A TORCH [E].`,
      'USE [WASD] MOVE, [ARROWS]/[SPACE] ATTACK, [I] INV, [TAB] MINIMAP, [H] KEYS.',
    ];
    const startSett = this.macro.settlements.find((s) => s.id === this.macro!.startSettlementId);
    this.showBanner(`ARRIVED AT ${startSett?.name.toUpperCase() ?? 'STARTING VILLAGE'}`);
    // Pre-generate starting chunk synchronously so first playing frame renders immediately
    const S = WORLD_GEN_PARAMS.chunkSize;
    const pcx = Math.floor(sx / S);
    const pcy = Math.floor(sy / S);
    this.chunks.getChunkSync(this.macro, pcx, pcy);
    this.screen = 'playing';
    void this.performAutosave();
  }

  private buildSavePayload(slotId: string): SavePayload {
    const exploredObj: Record<string, string> = {};
    for (const [k, set] of this.exploredChunks) {
      exploredObj[k] = encodeExploredSet(set);
    }
    const exploredDung: Record<string, number[]> = {};
    for (const [k, df] of this.dungeonFloors) {
      const idxs: number[] = [];
      for (let i = 0; i < df.explored.length; i++) {
        if (df.explored[i]) idxs.push(i);
      }
      exploredDung[k] = idxs;
    }
    this.delta.exploredChunks = exploredObj;
    this.delta.exploredDungeons = exploredDung;

    return {
      version: 2,
      slotId,
      savedAtIso: new Date().toISOString(),
      seed: this.macro!.seed,
      worldName: this.macro!.worldName,
      sizeId: this.macro!.sizeId,
      seaLevelPreset: this.macro!.seaLevelPreset,
      simTimeSec: this.simTimeSec,
      weather: this.weather,
      weatherTimer: this.weatherTimer,
      currentDungeonId: this.currentDungeonId,
      currentDungeonFloor: this.currentDungeonFloor,
      overworldX: this.overworldX,
      overworldY: this.overworldY,
      player: this.player,
      delta: this.delta,
      options: this.options,
    };
  }

  private async performAutosave(): Promise<void> {
    if (!this.macro) return;
    await saveGameToSlot('autosave', this.buildSavePayload('autosave'));
    this.slotSummaries = await refreshAllSlotSummaries();
  }

  private loadFromPayload(payload: SavePayload): void {
    const rawOpts = payload.options as Partial<GameOptions> | undefined;
    const loadedMode = rawOpts?.displayMode;
    this.options = {
      displayMode:
        loadedMode && loadedMode in CRYPT3_DISPLAY_MODES
          ? loadedMode
          : DISPLAY_MODE_DEFAULTS.defaultDisplayMode,
      weatherEnabled: rawOpts?.weatherEnabled ?? true,
      damageNumbersEnabled: rawOpts?.damageNumbersEnabled ?? true,
      monochromeCheck: rawOpts?.monochromeCheck ?? false,
    };
    this.applyDisplayMode(this.options.displayMode);
    this.startMacroGeneration(
      payload.seed,
      payload.sizeId,
      payload.seaLevelPreset,
      payload.worldName,
      (macro) => {
        this.macro = macro;
        this.chunks.clear();
        this.activeChunkEntities.clear();
        this.dungeonFloors.clear();
        this.projectiles = [];
        this.player = payload.player;
        if (this.player.posX === undefined) this.player.posX = this.player.x + 0.5;
        if (this.player.posY === undefined) this.player.posY = this.player.y + 0.5;
        this.delta = payload.delta ?? this.makeEmptyDelta();
        this.exploredChunks.clear();
        for (const [k, hex] of Object.entries(this.delta.exploredChunks ?? {})) {
          this.exploredChunks.set(k, decodeExploredSet(hex));
        }
        this.simTimeSec = payload.simTimeSec;
        this.weather = payload.weather;
        this.weatherTimer = payload.weatherTimer;
        this.overworldX = payload.overworldX;
        this.overworldY = payload.overworldY;
        this.currentDungeonId = payload.currentDungeonId;
        this.currentDungeonFloor = payload.currentDungeonFloor;

        if (this.currentDungeonId) {
          this.ensureDungeonFloorLoaded(this.currentDungeonId, this.currentDungeonFloor);
        } else {
          const S = WORLD_GEN_PARAMS.chunkSize;
          const pcx = Math.floor(this.player.x / S);
          const pcy = Math.floor(this.player.y / S);
          this.chunks.getChunkSync(macro, pcx, pcy);
        }
        this.logScrollOffset = 0;
        this.messages = [
          `LOADED SAVE: ${this.player.name} (LV ${this.player.level}) IN ${macro.worldName}.`,
        ];
        this.screen = 'playing';
      }
    );
  }

  public update(input: InputState, dt: number): void {
    this.clock += dt;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 2.5);
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
      if (this.bannerTimer === 0) this.bannerText = '';
    }

    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    // Hold H for 2s toggles hidden debug overlay
    if (input.isCodeHeld('KeyH') && this.screen === 'playing') {
      this.holdHTimer += dt;
      if (this.holdHTimer >= 2.0) {
        this.holdHTimer = 0;
        this.showDebug = !this.showDebug;
        this.pushMessage(`DEBUG OVERLAY ${this.showDebug ? 'ENABLED' : 'DISABLED'}.`);
      }
    } else {
      this.holdHTimer = 0;
    }

    if (this.screen === 'title') {
      this.updateTitle(input);
      return;
    }
    if (this.screen === 'create') {
      this.updateCharCreate(input);
      return;
    }
    if (this.screen === 'generating') {
      return;
    }
    if (this.screen === 'preview') {
      this.updatePreview(input);
      return;
    }
    if (this.screen === 'help') {
      if (anyCodeJustPressed(input, KEY_BINDINGS.help)) {
        this.screen = this.helpReturnScreen;
      }
      return;
    }
    if (this.screen === 'pause') {
      this.updatePause(input);
      return;
    }
    if (this.screen === 'inventory' || this.screen === 'shop') {
      this.updateInventory(input);
      return;
    }
    if (this.screen === 'character') {
      this.updateCharacterSheet(input);
      return;
    }
    if (this.screen === 'journal') {
      if (anyCodeJustPressed(input, KEY_BINDINGS.pageUp)) {
        this.journalScroll = Math.max(0, this.journalScroll - 3);
      }
      if (anyCodeJustPressed(input, KEY_BINDINGS.pageDown)) {
        this.journalScroll += 3;
      }
      if (anyCodeJustPressed(input, KEY_BINDINGS.journal)) {
        this.screen = 'playing';
      }
      return;
    }
    if (this.screen === 'worldmap') {
      this.updateWorldMap(input);
      return;
    }
    if (this.screen === 'dialogue') {
      this.updateDialogue(input);
      return;
    }

    this.updatePlaying(input, dt);
  }

  private updateTitle(input: InputState): void {
    const nav = getMenuNavJustPressed(input);
    if (nav.dy !== 0) {
      this.titleCursor = (this.titleCursor + nav.dy + 5) % 5;
      this.ctx?.audio.playMenuMove();
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.help)) {
      this.helpReturnScreen = 'title';
      this.screen = 'help';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
      this.ctx?.audio.playMenuSelect();
      if (this.titleCursor === 0 && this.slotSummaries[0]?.exists) {
        void loadGameFromSlot('autosave').then((p) => {
          if (p) this.loadFromPayload(p);
        });
      } else if (this.titleCursor === 1) {
        this.createDraft = this.makeDefaultDraft();
        this.createDraft.worldNameCursor = this.createDraft.worldName.length;
        this.screen = 'create';
      } else if (this.titleCursor === 2) {
        this.screen = 'pause';
        this.pauseSaveLoadMode = 'load';
        this.pauseCursor = 0;
      } else if (this.titleCursor === 3) {
        this.screen = 'pause';
        this.pauseOptionsMode = true;
        this.pauseCursor = 0;
      } else if (this.titleCursor === 4) {
        this.helpReturnScreen = 'title';
        this.screen = 'help';
      }
    }
  }

  private updateCharCreate(input: InputState): void {
    const d = this.createDraft;
    if (anyCodeJustPressed(input, ['ArrowUp'])) {
      d.field = (d.field + 6) % 7;
      this.ctx?.audio.playMenuMove();
      return;
    }
    if (anyCodeJustPressed(input, ['ArrowDown', 'Tab'])) {
      d.field = (d.field + 1) % 7;
      this.ctx?.audio.playMenuMove();
      return;
    }

    if (d.field === 0) {
      const f = { value: d.name, cursor: d.nameCursor, maxLen: 12 };
      processTextEditInput(f, input);
      d.name = f.value;
      d.nameCursor = f.cursor;
    } else if (d.field === 1) {
      if (anyCodeJustPressed(input, ['ArrowLeft', 'KeyA'])) {
        d.colorIdx = (d.colorIdx - 1 + PLAYER_COLOR_SWATCHES.length) % PLAYER_COLOR_SWATCHES.length;
        this.ctx?.audio.playMenuMove();
      } else if (anyCodeJustPressed(input, ['ArrowRight', 'KeyD'])) {
        d.colorIdx = (d.colorIdx + 1) % PLAYER_COLOR_SWATCHES.length;
        this.ctx?.audio.playMenuMove();
      }
    } else if (d.field === 2) {
      if (anyCodeJustPressed(input, ['ArrowLeft', 'KeyA'])) {
        d.sizeIdx = (d.sizeIdx - 1 + WORLD_SIZE_ORDER.length) % WORLD_SIZE_ORDER.length;
        this.ctx?.audio.playMenuMove();
      } else if (anyCodeJustPressed(input, ['ArrowRight', 'KeyD'])) {
        d.sizeIdx = (d.sizeIdx + 1) % WORLD_SIZE_ORDER.length;
        this.ctx?.audio.playMenuMove();
      }
    } else if (d.field === 3) {
      if (anyCodeJustPressed(input, ['ArrowLeft', 'KeyA'])) {
        d.seaIdx = (d.seaIdx + 2) % 3;
        this.ctx?.audio.playMenuMove();
      } else if (anyCodeJustPressed(input, ['ArrowRight', 'KeyD'])) {
        d.seaIdx = (d.seaIdx + 1) % 3;
        this.ctx?.audio.playMenuMove();
      }
    } else if (d.field === 4) {
      if (anyCodeJustPressed(input, KEY_BINDINGS.rerollWorld)) {
        const s = Math.floor(Math.random() * 9000000) + 100000;
        d.seedText = String(s);
        d.seedCursor = d.seedText.length;
        d.worldName = generateRandomWorldName(s);
        d.worldNameCursor = d.worldName.length;
      } else {
        const f = { value: d.seedText, cursor: d.seedCursor, maxLen: 10, digitsOnly: true };
        processTextEditInput(f, input);
        d.seedText = f.value;
        d.seedCursor = f.cursor;
      }
    } else if (d.field === 5) {
      const f = { value: d.worldName, cursor: d.worldNameCursor, maxLen: 16 };
      processTextEditInput(f, input);
      d.worldName = f.value;
      d.worldNameCursor = f.cursor;
    }

    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
      const seedNum = parseInt(d.seedText || '12345', 10) || 12345;
      const sizeId = WORLD_SIZE_ORDER[d.sizeIdx] ?? 'island';
      const seaList: readonly SeaLevelPreset[] = ['low', 'normal', 'high'];
      const seaPreset = seaList[d.seaIdx] ?? 'normal';
      const wName = (d.worldName.trim() || generateRandomWorldName(seedNum)).toUpperCase();
      this.startMacroGeneration(seedNum, sizeId, seaPreset, wName);
    }
  }

  private updatePreview(input: InputState): void {
    if (!this.macro) return;
    if (this.previewTypingSeed) {
      const f = { value: this.previewSeedDraft, cursor: this.previewSeedCursor, maxLen: 10, digitsOnly: true };
      processTextEditInput(f, input);
      this.previewSeedDraft = f.value;
      this.previewSeedCursor = f.cursor;
      if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
        this.previewTypingSeed = false;
        const nextSeed = parseInt(this.previewSeedDraft || '12345', 10) || 12345;
        this.createDraft.seedText = String(nextSeed);
        this.startMacroGeneration(
          nextSeed,
          this.macro.sizeId,
          this.macro.seaLevelPreset,
          generateRandomWorldName(nextSeed)
        );
      }
      return;
    }

    if (anyCodeJustPressed(input, KEY_BINDINGS.rerollWorld)) {
      const nextSeed = (this.macro.seed * 1664525 + 1013904223) >>> 0;
      const clamped = (nextSeed % 9000000) + 100000;
      this.createDraft.seedText = String(clamped);
      this.startMacroGeneration(
        clamped,
        this.macro.sizeId,
        this.macro.seaLevelPreset,
        generateRandomWorldName(clamped)
      );
      return;
    }
    if (anyCodeJustPressed(input, ['KeyS'])) {
      this.previewTypingSeed = true;
      this.previewSeedDraft = '';
      this.previewSeedCursor = 0;
      return;
    }
    if (anyCodeJustPressed(input, ['Digit1', 'Numpad1'])) this.previewLayer = 1;
    if (anyCodeJustPressed(input, ['Digit2', 'Numpad2'])) this.previewLayer = 2;
    if (anyCodeJustPressed(input, ['Digit3', 'Numpad3'])) this.previewLayer = 3;
    if (anyCodeJustPressed(input, ['Digit4', 'Numpad4'])) this.previewLayer = 4;

    const nav = getMenuNavJustPressed(input);
    if (nav.dx !== 0 || nav.dy !== 0) {
      this.previewPanX = Math.max(0, Math.min(this.macro.mw - 40, this.previewPanX + nav.dx * 16));
      this.previewPanY = Math.max(0, Math.min(this.macro.mh - 30, this.previewPanY + nav.dy * 12));
    }

    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
      this.ctx?.audio.playMenuSelect();
      this.beginPlayingNewWorld();
    }
  }

  private updatePause(input: InputState): void {
    // Hidden DEBUG word detector
    for (const ch of input.typedKeys ?? []) {
      this.debugTyped = (this.debugTyped + ch.toUpperCase()).slice(-5);
      if (this.debugTyped === 'DEBUG') {
        this.showDebug = !this.showDebug;
        this.debugTyped = '';
        this.ctx?.audio.playMenuSelect();
      }
    }

    const nav = getMenuNavJustPressed(input);
    if (this.pauseOptionsMode) {
      if (nav.dy !== 0) {
        this.pauseCursor = (this.pauseCursor + nav.dy + 5) % 5;
        this.ctx?.audio.playMenuMove();
      }
      if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
        this.ctx?.audio.playMenuSelect();
        if (this.pauseCursor === 0) {
          const curIdx = CRYPT3_DISPLAY_MODE_ORDER.indexOf(this.options.displayMode);
          const nextMode = CRYPT3_DISPLAY_MODE_ORDER[(curIdx + 1) % CRYPT3_DISPLAY_MODE_ORDER.length]!;
          this.applyDisplayMode(nextMode);
        } else if (this.pauseCursor === 1) {
          this.options.weatherEnabled = !this.options.weatherEnabled;
        } else if (this.pauseCursor === 2) {
          this.options.damageNumbersEnabled = !this.options.damageNumbersEnabled;
        } else if (this.pauseCursor === 3) {
          this.options.monochromeCheck = !this.options.monochromeCheck;
        } else {
          this.pauseOptionsMode = false;
          this.pauseCursor = 0;
          if (!this.macro) this.screen = 'title';
        }
      }
      return;
    }

    if (this.pauseSaveLoadMode !== 'none') {
      const len = this.slotSummaries.length || 4;
      if (nav.dy !== 0) {
        this.pauseCursor = (this.pauseCursor + nav.dy + len) % len;
        this.ctx?.audio.playMenuMove();
      }
      if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
        const slot = this.slotSummaries[this.pauseCursor]?.slotId ?? 'slot1';
        if (this.pauseSaveLoadMode === 'save' && this.macro) {
          void saveGameToSlot(slot, this.buildSavePayload(slot)).then(async () => {
            this.slotSummaries = await refreshAllSlotSummaries();
            this.pushMessage(`SAVED TO ${slot.toUpperCase()}.`);
            this.pauseSaveLoadMode = 'none';
            this.screen = 'playing';
          });
        } else if (this.pauseSaveLoadMode === 'load') {
          void loadGameFromSlot(slot).then((p) => {
            if (p) {
              this.pauseSaveLoadMode = 'none';
              this.loadFromPayload(p);
            } else {
              this.ctx?.audio.playBlocked();
            }
          });
        }
      }
      return;
    }

    if (nav.dy !== 0) {
      this.pauseCursor = (this.pauseCursor + nav.dy + 7) % 7;
      this.ctx?.audio.playMenuMove();
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
      this.ctx?.audio.playMenuSelect();
      if (this.pauseCursor === 0) {
        this.screen = this.macro ? 'playing' : 'title';
      } else if (this.pauseCursor === 1 && this.macro) {
        this.pauseSaveLoadMode = 'save';
        this.pauseCursor = 1;
      } else if (this.pauseCursor === 2) {
        this.pauseSaveLoadMode = 'load';
        this.pauseCursor = 0;
      } else if (this.pauseCursor === 3) {
        this.pauseOptionsMode = true;
        this.pauseCursor = 0;
      } else if (this.pauseCursor === 4 && this.macro) {
        exportSaveToFile(this.buildSavePayload('export'));
      } else if (this.pauseCursor === 5) {
        triggerImportSaveFile((payload, err) => {
          if (payload) this.loadFromPayload(payload);
          else if (err) this.pushMessage(err);
        });
      } else if (this.pauseCursor === 6) {
        void this.performAutosave().then(() => {
          this.ctx?.requestExitToLauncher();
        });
      }
    }
  }

  private updateInventory(input: InputState): void {
    const ui = this.invUi;
    const colsG = PLAYER_CONFIG.inventoryCols;
    const rowsG = PLAYER_CONFIG.inventoryRows;

    if (anyCodeJustPressed(input, KEY_BINDINGS.inventory)) {
      this.screen = 'playing';
      ui.isShopMode = false;
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.minimapToggle)) {
      if (ui.isShopMode) {
        ui.pane = ui.pane === 'backpack' ? 'shop' : ui.pane === 'shop' ? 'equipped' : 'backpack';
      } else {
        ui.pane = ui.pane === 'backpack' ? 'equipped' : 'backpack';
      }
      this.ctx?.audio.playMenuMove();
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.pageUp) || anyCodeJustPressed(input, KEY_BINDINGS.pageDown)) {
      const modes: InventorySortMode[] = ['TYPE', 'VALUE', 'NAME'];
      const curIdx = modes.indexOf(ui.sortMode);
      ui.sortMode = modes[(curIdx + 1) % modes.length]!;
      sortBackpack(this.player, ui.sortMode);
      ui.notice = `SORTED BY ${ui.sortMode}`;
      return;
    }

    const nav = getMenuNavJustPressed(input);
    if (ui.pane === 'backpack') {
      if (nav.dx !== 0 || nav.dy !== 0) {
        const c = (ui.gridCursor % colsG + nav.dx + colsG) % colsG;
        const r = (Math.floor(ui.gridCursor / colsG) + nav.dy + rowsG) % rowsG;
        ui.gridCursor = r * colsG + c;
        this.ctx?.audio.playMenuMove();
      }
    } else if (ui.pane === 'equipped') {
      if (nav.dy !== 0) {
        ui.equipCursor = (ui.equipCursor + nav.dy + EQUIP_SLOT_ORDER.length) % EQUIP_SLOT_ORDER.length;
        this.ctx?.audio.playMenuMove();
      }
    } else if (ui.pane === 'shop') {
      if (nav.dy !== 0 && ui.shopStock.length > 0) {
        ui.shopCursor = (ui.shopCursor + nav.dy + ui.shopStock.length) % ui.shopStock.length;
        this.ctx?.audio.playMenuMove();
      }
    }

    // Enter = use/equip/unequip/buy
    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm)) {
      if (ui.pane === 'backpack') {
        const it = this.player.backpack[ui.gridCursor];
        if (!it) return;
        this.useOrEquipBackpackIndex(ui.gridCursor);
      } else if (ui.pane === 'equipped') {
        const sl = EQUIP_SLOT_ORDER[ui.equipCursor]?.slot;
        const eq = sl ? this.player.equipped[sl] : undefined;
        if (sl && eq) {
          if (this.addItemToBackpack(eq)) {
            delete this.player.equipped[sl];
            ui.notice = `UNEQUIPPED ${eq.name}`;
          } else {
            ui.notice = 'BACKPACK FULL';
          }
        }
      } else if (ui.pane === 'shop') {
        const it = ui.shopStock[ui.shopCursor];
        if (!it) return;
        const price = Math.max(1, Math.round(it.value * ui.priceModifier));
        if (this.player.gold < price) {
          ui.notice = 'NOT ENOUGH GOLD';
          this.ctx?.audio.playBlocked();
          return;
        }
        const clone: ItemDef = { ...it, uid: `${it.uid}_b_${Date.now()}` };
        if (this.addItemToBackpack(clone)) {
          this.player.gold -= price;
          ui.notice = `BOUGHT ${it.name} FOR ${price}g`;
          this.ctx?.audio.playPickup();
        } else {
          ui.notice = 'BACKPACK FULL';
        }
      }
      return;
    }

    // S = sell in shop
    if (ui.isShopMode && ui.pane === 'backpack' && anyCodeJustPressed(input, ['KeyS'])) {
      const it = this.player.backpack[ui.gridCursor];
      if (!it || it.isQuestItem) return;
      const sellVal = Math.max(1, Math.floor(it.value * 0.55));
      this.player.gold += sellVal;
      if (it.count > 1) it.count -= 1;
      else this.player.backpack[ui.gridCursor] = null;
      ui.notice = `SOLD ${it.name} FOR ${sellVal}g`;
      this.ctx?.audio.playPickup();
      return;
    }

    // D = drop
    if (ui.pane === 'backpack' && anyCodeJustPressed(input, ['KeyD'])) {
      const it = this.player.backpack[ui.gridCursor];
      if (!it) return;
      this.player.backpack[ui.gridCursor] = null;
      this.dropItemAtPlayer(it);
      ui.notice = `DROPPED ${it.name}`;
      return;
    }

    // X = split/throw one
    if (ui.pane === 'backpack' && anyCodeJustPressed(input, ['KeyX'])) {
      const it = this.player.backpack[ui.gridCursor];
      if (!it) return;
      if (it.count > 1) {
        const one: ItemDef = { ...it, count: 1, uid: `${it.uid}_s_${Date.now()}` };
        it.count -= 1;
        this.dropItemAtPlayer(one);
        ui.notice = `THREW 1 ${it.name}`;
      } else {
        this.player.backpack[ui.gridCursor] = null;
        this.dropItemAtPlayer(it);
        ui.notice = `THREW ${it.name}`;
      }
    }
  }

  private useOrEquipBackpackIndex(idx: number): void {
    const it = this.player.backpack[idx];
    if (!it) return;
    const ui = this.invUi;

    if (it.slot) {
      const chk = canEquipItem(it, this.player.str, this.player.level);
      if (!chk.ok) {
        ui.notice = `CANNOT EQUIP (${chk.reason})`;
        this.ctx?.audio.playBlocked();
        return;
      }
      const prev = this.player.equipped[it.slot] ?? null;
      this.player.equipped[it.slot] = it;
      this.player.backpack[idx] = prev;
      ui.notice = `EQUIPPED ${it.name}`;
      this.ctx?.audio.playMenuSelect();
      return;
    }

    if (it.category === 'potion' || it.category === 'food') {
      this.consumeConsumable(idx);
      return;
    }

    if (it.category === 'book') {
      this.player.knownMushrooms.push('all');
      this.player.backpack[idx] = null;
      ui.notice = 'READ HERBALIST CODEX: MUSHROOMS IDENTIFIED!';
      this.pushMessage(ui.notice);
      this.ctx?.audio.playPickup();
      return;
    }

    if (it.category === 'scroll' && it.templateId === 'region_map' && this.macro) {
      // Reveal 7x7 chunks around player on World Map
      const pcx = Math.floor(this.player.x / WORLD_GEN_PARAMS.chunkSize);
      const pcy = Math.floor(this.player.y / WORLD_GEN_PARAMS.chunkSize);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const key = `${pcx + dx},${pcy + dy}`;
          if (!this.exploredChunks.has(key)) {
            const full = new Set<number>();
            for (let i = 0; i < 4096; i += 17) full.add(i);
            this.exploredChunks.set(key, full);
          }
        }
      }
      // Also discover nearby settlements & dungeons
      for (const s of this.macro.settlements) {
        if (Math.hypot(s.x - this.player.x, s.y - this.player.y) < 300 && !this.player.discoveredLocations.includes(s.id)) {
          this.player.discoveredLocations.push(s.id);
        }
      }
      for (const d of this.macro.dungeons) {
        if (Math.hypot(d.x - this.player.x, d.y - this.player.y) < 300 && !this.player.discoveredLocations.includes(d.id)) {
          this.player.discoveredLocations.push(d.id);
        }
      }
      if (it.count > 1) it.count -= 1;
      else this.player.backpack[idx] = null;
      ui.notice = 'SURVEYOR CHART REVEALED NEARBY LANDS!';
      this.pushMessage(ui.notice);
      this.ctx?.audio.playPickup();
    }
  }

  private consumeConsumable(idx: number): boolean {
    const it = this.player.backpack[idx];
    if (!it) return false;
    const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);
    if (it.healHp) {
      this.player.hp = Math.min(derived.maxHp, this.player.hp + it.healHp);
    }
    if (it.restoreEp) {
      this.player.ep = Math.min(derived.maxEp, this.player.ep + it.restoreEp);
    }
    if (it.feedAmount) {
      this.player.food = Math.min(100, this.player.food + it.feedAmount);
    }
    if (it.poisonRisk) {
      this.player.status.poisonSec = 8;
      this.pushMessage(`UGH! THE MUSHROOM WAS POISONOUS!`);
    } else {
      this.pushMessage(`USED ${it.name}.`);
    }
    this.invUi.notice = `USED ${it.name}`;
    if (it.count > 1) it.count -= 1;
    else this.player.backpack[idx] = null;
    this.ctx?.audio.playPickup();
    return true;
  }

  private updateCharacterSheet(input: InputState): void {
    if (anyCodeJustPressed(input, KEY_BINDINGS.character)) {
      this.screen = 'playing';
      return;
    }
    const nav = getMenuNavJustPressed(input);
    if (nav.dy !== 0) {
      this.charCursor = (this.charCursor + nav.dy + 4) % 4;
      this.ctx?.audio.playMenuMove();
    }
    const spent = this.charPendingPoints.reduce((a, b) => a + b, 0);
    if (nav.dx > 0 && spent < this.player.statPoints) {
      this.charPendingPoints[this.charCursor]! += 1;
      this.ctx?.audio.playMenuMove();
    } else if (nav.dx < 0 && this.charPendingPoints[this.charCursor]! > 0) {
      this.charPendingPoints[this.charCursor]! -= 1;
      this.ctx?.audio.playMenuMove();
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.confirm) && spent > 0) {
      this.player.str += this.charPendingPoints[0]!;
      this.player.agi += this.charPendingPoints[1]!;
      this.player.vit += this.charPendingPoints[2]!;
      this.player.eng += this.charPendingPoints[3]!;
      this.player.statPoints -= spent;
      this.charPendingPoints = [0, 0, 0, 0];
      const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);
      this.player.maxHp = derived.maxHp;
      this.player.maxEp = derived.maxEp;
      this.ctx?.audio.playMenuSelect();
      this.pushMessage('STAT POINTS APPLIED!');
    }
  }

  private updateWorldMap(input: InputState): void {
    if (!this.macro) return;
    if (anyCodeJustPressed(input, KEY_BINDINGS.worldMap)) {
      this.screen = 'playing';
      return;
    }
    const nav = getMenuNavJustPressed(input);
    this.worldMapPanX = Math.max(0, Math.min(this.macro.mw - 20, this.worldMapPanX + nav.dx * 16));
    this.worldMapPanY = Math.max(0, Math.min(this.macro.mh - 20, this.worldMapPanY + nav.dy * 12));
    if (anyCodeJustPressed(input, KEY_BINDINGS.pageUp)) {
      this.worldMapZoom = Math.min(4, this.worldMapZoom + 1);
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.pageDown)) {
      this.worldMapZoom = Math.max(1, this.worldMapZoom - 1);
    }
  }

  private updateDialogue(input: InputState): void {
    if (!this.dialogue || !this.macro) {
      this.screen = 'playing';
      return;
    }
    const digit = getDigitJustPressed(input);
    if (!digit || digit > this.dialogue.options.length) return;
    const opt = this.dialogue.options[digit - 1]!;
    const npc = this.dialogue.npc;
    const sett = this.dialogue.settlement;
    const realmId = npc.realmId ?? sett?.realmId ?? 0;

    if (opt.action === 'close') {
      this.dialogue = null;
      this.screen = 'playing';
      return;
    }
    if (opt.action === 'rumor') {
      const rum = generateLocalRumor(
        this.macro,
        this.player.x,
        this.player.y,
        Math.floor(this.clock * 100)
      );
      this.dialogue.text = rum.text;
      if (rum.discoveredId && !this.player.discoveredLocations.includes(rum.discoveredId)) {
        this.player.discoveredLocations.push(rum.discoveredId);
        this.pushMessage('NEW LOCATION MARKED ON WORLD MAP [M].');
      }
      return;
    }
    if (opt.action === 'shop' && sett) {
      this.activeShopNpcId = npc.id;
      this.invUi.isShopMode = true;
      this.invUi.shopTitle = `${sett.name.toUpperCase()} — ${npc.name}`;
      this.invUi.shopStock = buildShopStock(sett, sett.seed);
      this.invUi.priceModifier = getPriceModifier(this.player.reputation[realmId] ?? 0);
      this.invUi.pane = 'shop';
      this.invUi.shopCursor = 0;
      this.dialogue = null;
      this.screen = 'shop';
      return;
    }
    if (opt.action === 'pay_fine') {
      const fine = opt.cost ?? 0;
      if (this.player.gold >= fine) {
        this.player.gold -= fine;
        this.player.bountyFines[realmId] = 0;
        this.pushMessage('BOUNTY PAID. GUARDS ARE NO LONGER HOSTILE.');
        this.dialogue = null;
        this.screen = 'playing';
      } else {
        this.dialogue.text = '"NOT ENOUGH GOLD! COME BACK WHEN YOUR PURSE IS FULL."';
      }
      return;
    }
    if (opt.action === 'inn_sleep') {
      const cost = opt.cost ?? 10;
      if (this.player.gold < cost) {
        this.dialogue.text = '"NO COIN, NO ROOM. COME BACK WITH 10 GOLD."';
        return;
      }
      this.player.gold -= cost;
      const d = computeDerivedStats(this.player, false, false);
      this.player.hp = d.maxHp;
      this.player.ep = d.maxEp;
      this.player.respawnX = this.player.x;
      this.player.respawnY = this.player.y;
      this.simTimeSec += 8 * 60;
      this.pushMessage('RESTED AT THE INN. HP & EP RESTORED. GAME SAVED.');
      void this.performAutosave();
      this.dialogue = null;
      this.screen = 'playing';
      return;
    }
    if (opt.action === 'inn_meal') {
      const cost = opt.cost ?? 12;
      if (this.player.gold < cost) {
        this.dialogue.text = '"STEW COSTS 12 GOLD, FRIEND."';
        return;
      }
      this.player.gold -= cost;
      this.player.food = Math.min(100, this.player.food + 65);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 14);
      this.pushMessage('ATE HOT TRAVELER STEW (+65 FOOD, +14 HP).');
      this.dialogue = null;
      this.screen = 'playing';
      return;
    }
    if (opt.action === 'heal_blessing') {
      const cost = opt.cost ?? 5;
      if (this.player.gold >= cost) {
        this.player.gold -= cost;
        this.player.hp = this.player.maxHp;
        this.player.status = { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 };
        this.pushMessage('TEMPLE BLESSING CLEANSES ALL AILMENTS!');
        this.dialogue = null;
        this.screen = 'playing';
      }
      return;
    }
    if (opt.action === 'sail_to' && opt.targetId) {
      const cost = opt.cost ?? 10;
      const dest = this.macro.settlements.find((s) => s.id === opt.targetId);
      if (!dest) return;
      if (this.player.gold < cost) {
        this.dialogue.text = `"PASSAGE COSTS ${cost} GOLD."`;
        return;
      }
      this.player.gold -= cost;
      this.player.x = dest.x;
      this.player.y = dest.y + dest.radius - 2;
      this.player.posX = this.player.x + 0.5;
      this.player.posY = this.player.y + 0.5;
      this.overworldX = this.player.x;
      this.overworldY = this.player.y;
      if (!this.player.discoveredLocations.includes(dest.id)) {
        this.player.discoveredLocations.push(dest.id);
      }
      this.flash = 0.7;
      this.showBanner(`SAILED TO ${dest.name.toUpperCase()}`);
      this.pushMessage(`FERRY ARRIVED AT ${dest.name.toUpperCase()} (-${cost}g).`);
      void this.performAutosave();
      this.dialogue = null;
      this.screen = 'playing';
      return;
    }
    if (opt.action === 'quest_offer' && sett) {
      if (this.player.quests.length >= PLAYER_CONFIG.maxActiveQuests) {
        this.dialogue.text = '"YOUR JOURNAL IS ALREADY FULL (8 QUESTS)."';
        return;
      }
      const q = generateQuestForSettlement(
        this.macro,
        sett,
        npc.name,
        this.player,
        Math.floor(this.clock * 1000) + sett.seed
      );
      this.player.quests.push(q);
      if (q.kind === 'deliver') {
        this.player.questItems.push(
          createQuestItem(q.id, `SEALED DISPATCH (${q.targetName})`, `Deliver to ${q.targetName}.`)
        );
      }
      if (q.targetDungeonId && !this.player.discoveredLocations.includes(q.targetDungeonId)) {
        this.player.discoveredLocations.push(q.targetDungeonId);
      }
      this.pushMessage(`QUEST ACCEPTED: ${q.title} [J].`);
      void this.performAutosave();
      this.dialogue = null;
      this.screen = 'playing';
      return;
    }
    if (opt.action === 'quest_turnin' && opt.targetId) {
      const qIdx = this.player.quests.findIndex((q) => q.id === opt.targetId);
      const q = qIdx >= 0 ? this.player.quests[qIdx] : undefined;
      if (q) {
        q.turnedIn = true;
        this.player.gold += q.rewardGold;
        this.player.reputation[q.realmId] = (this.player.reputation[q.realmId] ?? 0) + q.rewardRep;
        this.player.questItems = this.player.questItems.filter((qi) => qi.questId !== q.id);
        grantPlayerExp(this.player, q.rewardExp, (lv) => this.onLevelUp(lv));
        this.player.quests.splice(qIdx, 1);
        this.pushMessage(`QUEST COMPLETE! +${q.rewardGold}g, +${q.rewardExp} EXP.`);
        this.ctx?.audio.playVictory();
        void this.performAutosave();
      }
      this.dialogue = null;
      this.screen = 'playing';
    }
  }

  private updatePlaying(input: InputState, dt: number): void {
    if (!this.macro) return;

    // Hotkeys opening windows
    if (anyCodeJustPressed(input, KEY_BINDINGS.inventory)) {
      this.invUi.isShopMode = false;
      this.invUi.pane = 'backpack';
      this.invUi.notice = '';
      this.screen = 'inventory';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.character)) {
      this.charPendingPoints = [0, 0, 0, 0];
      this.screen = 'character';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.journal)) {
      this.journalScroll = 0;
      this.screen = 'journal';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.worldMap)) {
      this.worldMapPanX = Math.max(
        0,
        Math.floor(this.player.x / this.macro.sampleStep - this.buffer.mode.cols / 2)
      );
      this.worldMapPanY = Math.max(
        0,
        Math.floor(this.player.y / this.macro.sampleStep - this.buffer.mode.rows / 2)
      );
      this.screen = 'worldmap';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.help)) {
      this.helpReturnScreen = 'playing';
      this.screen = 'help';
      return;
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.minimapToggle)) {
      this.showMinimap = !this.showMinimap;
      this.ctx?.audio.playMenuMove();
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.pageUp)) {
      this.logScrollOffset = Math.min(Math.max(0, this.messages.length - 1), this.logScrollOffset + 1);
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.pageDown)) {
      this.logScrollOffset = Math.max(0, this.logScrollOffset - 1);
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.quickPotion)) {
      const idx = this.player.backpack.findIndex((it) => it && it.category === 'potion' && it.healHp);
      if (idx >= 0) this.consumeConsumable(idx);
      else this.pushMessage('NO HEALING POTIONS IN BACKPACK.');
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.quickFood)) {
      let bestIdx = -1;
      let bestFeed = -1;
      this.player.backpack.forEach((it, idx) => {
        if (it && it.category === 'food' && !it.poisonRisk && (it.feedAmount ?? 0) > bestFeed) {
          bestFeed = it.feedAmount ?? 0;
          bestIdx = idx;
        }
      });
      if (bestIdx >= 0) this.consumeConsumable(bestIdx);
      else this.pushMessage('NO SAFE FOOD IN BACKPACK.');
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.pickup)) {
      this.pickupGroundLootAtPlayer();
    }
    if (anyCodeJustPressed(input, KEY_BINDINGS.interact)) {
      this.tryInteract();
    }

    // Skills 1-4
    const skillSlot = anyCodeJustPressed(input, KEY_BINDINGS.skill1)
      ? 1
      : anyCodeJustPressed(input, KEY_BINDINGS.skill2)
        ? 2
        : anyCodeJustPressed(input, KEY_BINDINGS.skill3)
          ? 3
          : anyCodeJustPressed(input, KEY_BINDINGS.skill4)
            ? 4
            : null;
    if (skillSlot) {
      const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);
      const res = tryActivateSkill(skillSlot as 1 | 2 | 3 | 4, this.player, derived);
      this.pushMessage(res.msg);
      if (res.ok && res.damageMult) {
        if (res.aoe) {
          for (const e of this.getActiveEntities()) {
            if (e.alive && Math.abs(e.x - this.player.x) <= 1 && Math.abs(e.y - this.player.y) <= 1) {
              this.attackEntity(e, Math.sign(e.x - this.player.x), Math.sign(e.y - this.player.y), res.damageMult);
            }
          }
        } else {
          this.performDirectionalAttack(this.player.facingX, this.player.facingY, res.damageMult);
        }
      }
    }

    // Arrow attacks / Space attack
    const arrowAtk = getArrowAttackJustPressed(input);
    if (arrowAtk) {
      this.player.facingX = arrowAtk.dx;
      this.player.facingY = arrowAtk.dy;
      this.performDirectionalAttack(arrowAtk.dx, arrowAtk.dy, 1);
    } else if (anyCodeJustPressed(input, KEY_BINDINGS.attackFacing)) {
      this.performDirectionalAttack(this.player.facingX, this.player.facingY, 1);
    }

    // Fixed 60 Hz simulation step
    this.simAccum = Math.min(0.1, this.simAccum + dt);
    while (this.simAccum >= FIXED_DT) {
      this.simAccum -= FIXED_DT;
      this.stepSimulation(input, FIXED_DT);
    }
  }

  private stepSimulation(input: InputState, dt: number): void {
    if (!this.macro) return;

    this.simTimeSec += dt;
    const dayFrac = (this.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
    const simHours = Math.floor(dayFrac * 24);
    const isNight = simHours < 6 || simHours >= 20;

    // Weather state machine
    if (this.options.weatherEnabled && !this.currentDungeonId) {
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        this.weatherTimer = 140 + ((hash2D(77, this.player.x, Math.floor(this.simTimeSec)) % 120));
        const bId = getMacroBiomeAt(this.macro, this.player.x, this.player.y);
        const r = (hash2D(133, this.player.x, this.player.y) % 100) / 100;
        if (bId === 'desert') this.weather = r < 0.28 ? 'sandstorm' : 'clear';
        else if (bId === 'tundra' || bId === 'frozen_plains' || bId === 'glacier') {
          this.weather = r < 0.35 ? 'snow' : 'clear';
        } else if (bId === 'swamp') {
          this.weather = r < 0.45 ? 'fog' : r < 0.7 ? 'rain' : 'clear';
        } else {
          this.weather = r < 0.2 ? 'rain' : r < 0.27 ? 'thunder' : r < 0.35 ? 'fog' : 'clear';
        }
      }
    }

    // Cooldowns & timers
    if (this.moveCooldown > 0) this.moveCooldown = Math.max(0, this.moveCooldown - dt);
    if (this.player.attackCooldown > 0) this.player.attackCooldown = Math.max(0, this.player.attackCooldown - dt);
    if (this.player.swingAnimTimer > 0) this.player.swingAnimTimer = Math.max(0, this.player.swingAnimTimer - dt);
    if (this.player.guardBuffSec > 0) this.player.guardBuffSec = Math.max(0, this.player.guardBuffSec - dt);
    for (const k of Object.keys(this.player.skillCooldowns)) {
      this.player.skillCooldowns[k] = Math.max(0, (this.player.skillCooldowns[k] ?? 0) - dt);
    }

    // Torch / lantern burn timer
    const lightIt = this.player.equipped.light;
    if (lightIt && lightIt.burnSec !== undefined) {
      lightIt.burnSec -= dt;
      if (lightIt.burnSec <= 0) {
        this.pushMessage(`YOUR ${lightIt.name} BURNED OUT!`);
        delete this.player.equipped.light;
      }
    }

    const derived = computeDerivedStats(this.player, !!this.currentDungeonId, isNight);
    this.player.maxHp = derived.maxHp;
    this.player.maxEp = derived.maxEp;

    // Hunger & EP regen & Biome climate exposure
    const hungerDrain =
      PLAYER_CONFIG.hungerDrainPerSec +
      (this.player.attackCooldown > 0 ? PLAYER_CONFIG.hungerCombatDrainExtra : 0);
    this.player.food = Math.max(0, this.player.food - hungerDrain * dt);

    const epRegen =
      PLAYER_CONFIG.epRegenPerSec *
      (this.player.food < 15 ? PLAYER_CONFIG.lowFoodEpRegenFactor : 1);
    this.player.ep = Math.min(derived.maxEp, this.player.ep + epRegen * dt);

    if (this.player.food <= 0) {
      this.player.hp -= PLAYER_CONFIG.starvingHpDrainPerSec * dt;
    }

    if (!this.currentDungeonId) {
      const bId = getMacroBiomeAt(this.macro, this.player.x, this.player.y);
      const bDef = BIOME_TABLE[bId];
      if (bDef.coldPenalty && derived.warmth < 1) {
        this.player.hp -= PLAYER_CONFIG.coldHpDrainPerSec * dt;
      }
      if (bDef.heatPenalty) {
        const hasWater = this.player.backpack.some((it) => it && it.templateId === 'waterskin');
        if (!hasWater) {
          this.player.hp -= PLAYER_CONFIG.heatHpDrainPerSec * dt;
        }
      }
    }

    // Player status effects
    if (this.player.status.poisonSec > 0) {
      this.player.status.poisonSec = Math.max(0, this.player.status.poisonSec - dt);
      this.player.hp -= dt * 1.2;
    }
    if (this.player.status.burnSec > 0) {
      this.player.status.burnSec = Math.max(0, this.player.status.burnSec - dt);
      this.player.hp -= dt * 1.6;
    }
    if (this.player.status.bleedSec > 0) {
      this.player.status.bleedSec = Math.max(0, this.player.status.bleedSec - dt);
      this.player.hp -= dt * 1.1;
    }
    if (this.player.status.freezeSec > 0) {
      this.player.status.freezeSec = Math.max(0, this.player.status.freezeSec - dt);
    }

    if (this.player.hp <= 0) {
      this.handlePlayerDeath();
      return;
    }

    // Discrete 1x1 tile movement (WASD)
    const mv = getMoveVectorHeld(input);
    if ((mv.dx !== 0 || mv.dy !== 0) && this.moveCooldown <= 0) {
      this.tryMovePlayer(mv.dx, mv.dy);
    }

    // Recompute chunk streaming radius from visible tile count
    if (!this.currentDungeonId) {
      const S = WORLD_GEN_PARAMS.chunkSize;
      const pcx = Math.floor(this.player.x / S);
      const pcy = Math.floor(this.player.y / S);
      const visTilesW = this.buffer.mode.cols;
      const visTilesH = this.buffer.mode.rows;
      const neededChunkR = Math.max(
        WORLD_GEN_PARAMS.activeChunkRadius,
        Math.ceil((Math.max(visTilesW, visTilesH) / 2 + 8) / S)
      );
      for (let dy = -neededChunkR; dy <= neededChunkR; dy++) {
        for (let dx = -neededChunkR; dx <= neededChunkR; dx++) {
          const cx = pcx + dx;
          const cy = pcy + dy;
          if (cx < 0 || cy < 0 || cx * S >= this.macro.widthTiles || cy * S >= this.macro.heightTiles) continue;
          this.chunks.requestChunk(this.macro, cx, cy, pcx, pcy);
        }
      }
      this.chunks.stepQueue(this.macro, 4.0, pcx, pcy);
      this.ensureActiveChunkEntities();
    }

    // Step AI & Projectiles
    const ents = this.getActiveEntities();
    const aspect = getCellAspect(this.buffer.mode.cols, this.buffer.mode.rows);
    const hostileRealms = new Set<number>();
    for (const [rIdStr, fine] of Object.entries(this.player.bountyFines)) {
      if (fine > 0) hostileRealms.add(Number(rIdStr));
    }

    stepEntitiesAi(ents, dt, {
      playerX: this.player.x,
      playerY: this.player.y,
      cellAspect: aspect,
      isNight,
      playerCrimeHostileRealms: hostileRealms,
      isWalkable: (x, y) => this.isTileWalkable(x, y),
      onAttackPlayer: (attacker) => {
        const dmg = Math.max(1, attacker.atk - derived.def);
        const reduced = this.player.guardBuffSec > 0 ? Math.max(1, Math.floor(dmg * 0.5)) : dmg;
        this.player.hp -= reduced;
        this.ctx?.audio.playHurt();
        if (attacker.appliesStatus) {
          if (attacker.appliesStatus === 'poison') this.player.status.poisonSec = 6;
          if (attacker.appliesStatus === 'burn') this.player.status.burnSec = 5;
          if (attacker.appliesStatus === 'bleed') this.player.status.bleedSec = 6;
          if (attacker.appliesStatus === 'freeze') this.player.status.freezeSec = 4;
        }
        if (this.options.damageNumbersEnabled) {
          this.pushMessage(`${attacker.name} HITS YOU FOR ${reduced} DMG!`);
        }
      },
      onShootPlayer: (attacker, dx, dy) => {
        this.projectiles.push({
          x: attacker.x,
          y: attacker.y,
          dx,
          dy,
          remainingTiles: 8,
          stepTimer: 0.04,
          damage: attacker.atk,
          fromPlayer: false,
          glyph: '*',
          fg: 12,
          status: attacker.appliesStatus,
        });
      },
    });

    stepProjectiles(
      this.projectiles,
      dt,
      this.player.x,
      this.player.y,
      ents,
      (x, y) => this.isTileWalkable(x, y),
      (target, dmg) => {
        const realDmg = Math.max(1, dmg - target.def);
        target.hp -= realDmg;
        target.hitFlashTimer = 0.2;
        target.hostile = true;
        this.ctx?.audio.playHit();
        if (this.options.damageNumbersEnabled) {
          this.pushMessage(`SHOT HITS ${target.name} FOR ${realDmg} DMG!`);
        }
        if (target.hp <= 0) {
          this.onEntityKilled(target, []);
        }
      },
      (dmg, status) => {
        const reduced = Math.max(1, dmg - derived.def);
        this.player.hp -= reduced;
        this.ctx?.audio.playHurt();
        if (status === 'poison') this.player.status.poisonSec = 5;
        if (status === 'burn') this.player.status.burnSec = 4;
        if (status === 'freeze') this.player.status.freezeSec = 3;
        this.pushMessage(`PROJECTILE HITS YOU FOR ${reduced} DMG!`);
      }
    );
  }

  private tryMovePlayer(dx: number, dy: number): void {
    if (!this.macro) return;
    this.player.facingX = dx;
    this.player.facingY = dy;

    const candidates: Array<[number, number]> = [[dx, dy]];
    if (dx !== 0 && dy !== 0) {
      candidates.push([dx, 0], [0, dy]);
    }
    const ents = this.getActiveEntities();
    const baseCd =
      this.player.status.freezeSec > 0
        ? DISPLAY_MODE_DEFAULTS.stepCooldownSec * 1.6
        : DISPLAY_MODE_DEFAULTS.stepCooldownSec;

    for (const [cx, cy] of candidates) {
      if (cx === 0 && cy === 0) continue;
      const nx = this.player.x + cx;
      const ny = this.player.y + cy;

      const blocker = ents.find((e) => e.alive && e.x === nx && e.y === ny);
      if (blocker) {
        if (blocker.hostile) {
          this.attackEntity(blocker, cx, cy, 1);
          this.moveCooldown = 0.22;
          return;
        }
        continue;
      }

      if (!this.isTileWalkable(nx, ny)) continue;

      this.player.x = nx;
      this.player.y = ny;
      this.player.posX = nx + 0.5;
      this.player.posY = ny + 0.5;
      if (!this.currentDungeonId) {
        this.overworldX = nx;
        this.overworldY = ny;
      }
      this.moveCooldown = baseCd;
      this.ctx?.audio.playStep();
      this.onPlayerSteppedOnTile(nx, ny);
      return;
    }
  }

  private onPlayerSteppedOnTile(nx: number, ny: number): void {
    if (!this.macro) return;

    // Auto-collect gold on tile
    const locKey = this.currentDungeonId
      ? `${this.currentDungeonId}:${this.currentDungeonFloor}`
      : 'overworld';
    for (let i = this.delta.groundLoot.length - 1; i >= 0; i--) {
      const gl = this.delta.groundLoot[i]!;
      if (gl.locationKey === locKey && gl.x === nx && gl.y === ny && gl.gold) {
        this.player.gold += gl.gold;
        this.pushMessage(`PICKED UP ${gl.gold} GOLD.`);
        this.ctx?.audio.playPickup();
        this.delta.groundLoot.splice(i, 1);
      }
    }

    // Check dungeon traps / chasms
    if (this.currentDungeonId) {
      const df = this.dungeonFloors.get(`${this.currentDungeonId}:${this.currentDungeonFloor}`);
      if (df) {
        const kName = TILE_KINDS[df.kind[ny * df.width + nx]!] ?? 'floor_stone';
        const tKey = `${df.dungeonId}:${df.floorIndex}:${nx},${ny}`;
        if (kName === 'trap_hidden' && !this.delta.triggeredTraps.includes(tKey)) {
          this.delta.triggeredTraps.push(tKey);
          this.player.hp -= 6 + df.floorIndex * 2;
          this.ctx?.audio.playHurt();
          this.pushMessage('SPRING TRAP! YOU TAKE DAMAGE!');
        } else if (kName === 'chasm' && this.currentDungeonFloor < 4) {
          const ent = this.macro.dungeons.find((d) => d.id === this.currentDungeonId);
          if (ent && this.currentDungeonFloor + 1 < ent.floors) {
            this.player.hp -= 5;
            this.enterDungeonFloor(ent.id, this.currentDungeonFloor + 1, 'up');
            this.pushMessage('YOU FELL THROUGH A CHASM TO THE LOWER LEVEL (-5 HP)!');
          }
        }
      }
      return;
    }

    // Discovery banner for settlements
    const sett = this.macro.settlements.find((s) => Math.hypot(s.x - nx, s.y - ny) <= s.radius);
    if (sett) {
      if (this.lastBannerPlace !== sett.id) {
        this.lastBannerPlace = sett.id;
        this.showBanner(`ENTERING ${sett.name.toUpperCase()}`);
      }
      if (!this.player.discoveredLocations.includes(sett.id)) {
        this.player.discoveredLocations.push(sett.id);
        grantPlayerExp(this.player, 18, (lv) => this.onLevelUp(lv));
        this.pushMessage(`DISCOVERED ${sett.name.toUpperCase()} (+18 EXP)!`);
      }
      // Check deliver / explore quests
      for (const q of this.player.quests) {
        if (!q.completed && (q.kind === 'deliver' || q.kind === 'explore') && q.targetSettlementId === sett.id) {
          q.currentCount = q.requiredCount;
          q.completed = true;
          this.pushMessage(`QUEST UPDATED: ${q.title} READY TO TURN IN!`);
        }
      }
    } else {
      this.lastBannerPlace = '';
    }
  }

  private performDirectionalAttack(dx: number, dy: number, damageMult: number): void {
    if (this.player.attackCooldown > 0) return;
    const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);
    this.player.attackCooldown = derived.weaponCooldown;
    this.player.swingAnimTimer = 0.14;
    this.player.swingDirX = dx;
    this.player.swingDirY = dy;

    const wpn = this.player.equipped.mainHand;
    if (wpn && (wpn.weaponClass === 'bow' || wpn.weaponClass === 'crossbow')) {
      const arrowIdx = this.player.backpack.findIndex((it) => it && it.category === 'ammo');
      if (arrowIdx < 0) {
        this.pushMessage('OUT OF ARROWS!');
        this.ctx?.audio.playBlocked();
        return;
      }
      const arr = this.player.backpack[arrowIdx]!;
      if (arr.count > 1) arr.count -= 1;
      else this.player.backpack[arrowIdx] = null;
      this.projectiles.push({
        x: this.player.x,
        y: this.player.y,
        dx,
        dy,
        remainingTiles: wpn.range ?? 8,
        stepTimer: 0.01,
        damage: Math.round(derived.atk * damageMult),
        fromPlayer: true,
        glyph: dx !== 0 ? '-' : '|',
        fg: 15,
      });
      this.ctx?.audio.playTurn();
      return;
    }

    if (wpn && wpn.weaponClass === 'staff') {
      if (this.player.ep >= 3) {
        this.player.ep -= 3;
        this.projectiles.push({
          x: this.player.x,
          y: this.player.y,
          dx,
          dy,
          remainingTiles: wpn.range ?? 7,
          stepTimer: 0.01,
          damage: Math.round((derived.atk + this.player.eng) * damageMult),
          fromPlayer: true,
          glyph: '*',
          fg: 11,
        });
        this.ctx?.audio.playTurn();
        return;
      }
    }

    // Melee check (range 1, or 2 for spear)
    const range = derived.weaponRange;
    const ents = this.getActiveEntities();
    for (let r = 1; r <= range; r++) {
      const tx = this.player.x + dx * r;
      const ty = this.player.y + dy * r;
      const target = ents.find((e) => e.alive && e.x === tx && e.y === ty);
      if (target) {
        this.attackEntity(target, dx, dy, damageMult);
        return;
      }
      if (!this.isTileWalkable(tx, ty)) break;
    }
    this.ctx?.audio.playTurn();
  }

  private attackEntity(target: WorldEntity, dx: number, dy: number, damageMult: number): void {
    const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);

    // Crime check if attacking peaceful townsperson
    if (target.kind === 'npc' && !target.hostile && target.realmId !== undefined) {
      this.player.bountyFines[target.realmId] = (this.player.bountyFines[target.realmId] ?? 0) + 50;
      this.player.reputation[target.realmId] = (this.player.reputation[target.realmId] ?? 0) - 20;
      this.pushMessage(`CRIME COMMITTED! GUARDS IN THIS REALM ARE NOW HOSTILE (50g FINE).`);
    }

    const res = resolvePlayerMeleeHit(
      this.player,
      derived,
      target,
      dx,
      dy,
      (x, y) => this.isTileWalkable(x, y),
      damageMult,
      Math.floor(this.clock * 1000) + target.x
    );

    if (!res.hit) {
      this.pushMessage(`YOU SWING AT ${target.name} AND MISS.`);
      this.ctx?.audio.playTurn();
      return;
    }

    this.ctx?.audio.playHit();
    if (this.options.damageNumbersEnabled) {
      this.pushMessage(
        `${res.crit ? 'CRIT! ' : ''}HIT ${target.name} FOR ${res.damage} DMG!`
      );
    }

    if (res.killed) {
      this.onEntityKilled(target, res.loot);
    }
  }

  private onEntityKilled(target: WorldEntity, loot: ItemDef[]): void {
    target.alive = false;
    if (this.currentDungeonId || target.kind === 'boss' || target.kind === 'npc') {
      if (!this.delta.killedIds.includes(target.id)) {
        this.delta.killedIds.push(target.id);
      }
    }
    const locKey = this.currentDungeonId
      ? `${this.currentDungeonId}:${this.currentDungeonFloor}`
      : 'overworld';
    if (target.goldDrop > 0) {
      this.delta.groundLoot.push({
        id: `gl_${Date.now()}_${Math.random()}`,
        x: target.x,
        y: target.y,
        locationKey: locKey,
        gold: target.goldDrop,
      });
    }
    for (const it of loot) {
      this.delta.groundLoot.push({
        id: `gl_${Date.now()}_${Math.random()}`,
        x: target.x,
        y: target.y,
        locationKey: locKey,
        item: it,
      });
    }

    grantPlayerExp(this.player, target.expReward, (lv) => this.onLevelUp(lv));
    this.pushMessage(`DEFEATED ${target.name}! (+${target.expReward} EXP)`);

    // Update Kill / Bounty / Clear quests
    for (const q of this.player.quests) {
      if (q.completed) continue;
      if (q.kind === 'kill' && target.name.includes(q.targetName)) {
        q.currentCount = Math.min(q.requiredCount, q.currentCount + 1);
        if (q.currentCount >= q.requiredCount) {
          q.completed = true;
          this.pushMessage(`QUEST COMPLETE: ${q.title}!`);
        }
      } else if (
        (q.kind === 'bounty' || q.kind === 'clear' || q.kind === 'fetch') &&
        target.kind === 'boss' &&
        this.currentDungeonId === q.targetDungeonId
      ) {
        q.currentCount = 1;
        q.completed = true;
        if (q.kind === 'fetch') {
          this.player.questItems.push(
            createQuestItem(q.id, `ANCIENT ECHO RELIC`, `Recovered from ${q.targetName}.`)
          );
        }
        this.pushMessage(`QUEST OBJECTIVE COMPLETE: ${q.title}!`);
      }
    }
  }

  private onLevelUp(newLevel: number): void {
    this.flash = 0.85;
    this.ctx?.audio.playVictory();
    this.pushMessage(`LEVEL UP! YOU REACHED LEVEL ${newLevel}! (+5 STAT POINTS [C])`);
    void this.performAutosave();
  }

  private handlePlayerDeath(): void {
    const loss = Math.floor(this.player.gold * PLAYER_CONFIG.respawnGoldPenalty);
    this.player.gold = Math.max(0, this.player.gold - loss);
    this.currentDungeonId = null;
    this.currentDungeonFloor = 0;
    this.player.x = this.player.respawnX;
    this.player.y = this.player.respawnY;
    this.player.posX = this.player.x + 0.5;
    this.player.posY = this.player.y + 0.5;
    this.overworldX = this.player.x;
    this.overworldY = this.player.y;
    this.player.hp = Math.max(5, Math.floor(this.player.maxHp * 0.5));
    this.player.food = Math.max(40, this.player.food);
    this.player.status = { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 };
    this.flash = 1.0;
    this.ctx?.audio.playDefeat();
    this.pushMessage(`YOU FELL IN BATTLE (-${loss}g). REVIVED AT SAFE HAVEN.`);
  }

  private tryInteract(): void {
    if (!this.macro) return;
    const candidates = [
      { x: this.player.x + this.player.facingX, y: this.player.y + this.player.facingY },
      { x: this.player.x, y: this.player.y },
      { x: this.player.x + 1, y: this.player.y },
      { x: this.player.x - 1, y: this.player.y },
      { x: this.player.x, y: this.player.y + 1 },
      { x: this.player.x, y: this.player.y - 1 },
    ];

    // 1. Check NPCs first
    const ents = this.getActiveEntities();
    for (const c of candidates) {
      const npc = ents.find((e) => e.alive && e.kind === 'npc' && e.x === c.x && e.y === c.y);
      if (npc && !npc.hostile) {
        this.dialogue = buildNpcDialogue(npc, this.macro, this.player);
        this.screen = 'dialogue';
        this.ctx?.audio.playMenuSelect();
        return;
      }
    }

    // 2. Check tile interactions
    for (const c of candidates) {
      if (this.currentDungeonId) {
        const df = this.dungeonFloors.get(`${this.currentDungeonId}:${this.currentDungeonFloor}`);
        if (!df || c.x < 0 || c.x >= df.width || c.y < 0 || c.y >= df.height) continue;
        const idx = c.y * df.width + c.x;
        const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
        const dKey = `${df.dungeonId}:${df.floorIndex}:${c.x},${c.y}`;

        if (kName === 'stairs_down' && c.x === this.player.x && c.y === this.player.y) {
          this.enterDungeonFloor(df.dungeonId, df.floorIndex + 1, 'up');
          return;
        }
        if (kName === 'stairs_up' && c.x === this.player.x && c.y === this.player.y) {
          if (df.floorIndex === 0) {
            this.currentDungeonId = null;
            this.player.x = this.overworldX;
            this.player.y = this.overworldY;
            this.player.posX = this.player.x + 0.5;
            this.player.posY = this.player.y + 0.5;
            this.pushMessage('ASCENDED BACK TO THE SURFACE.');
            void this.performAutosave();
          } else {
            this.enterDungeonFloor(df.dungeonId, df.floorIndex - 1, 'down');
          }
          return;
        }
        if (kName === 'door_closed' && !this.delta.openedDoors.includes(dKey)) {
          this.delta.openedDoors.push(dKey);
          df.walkable[idx] = 1;
          df.blocksSight[idx] = 0;
          this.ctx?.audio.playDoorOpen();
          this.pushMessage('OPENED DOOR.');
          return;
        }
        if (kName === 'locked_door' && !this.delta.openedDoors.includes(dKey)) {
          const keyIdx = this.player.backpack.findIndex((it) => it && it.templateId === 'iron_key');
          if (keyIdx < 0) {
            this.ctx?.audio.playBlocked();
            this.pushMessage('LOCKED DOOR! SEARCH EARLIER ROOMS FOR AN IRON CRYPT KEY.');
            return;
          }
          const kItem = this.player.backpack[keyIdx]!;
          if (kItem.count > 1) kItem.count -= 1;
          else this.player.backpack[keyIdx] = null;
          this.delta.openedDoors.push(dKey);
          df.walkable[idx] = 1;
          df.blocksSight[idx] = 0;
          this.ctx?.audio.playDoorOpen();
          this.pushMessage('UNLOCKED DOOR WITH IRON CRYPT KEY!');
          return;
        }
        if (kName === 'lever_off' && !this.delta.flippedLevers.includes(dKey)) {
          this.delta.flippedLevers.push(dKey);
          const gateKind = TILE_KIND_INDEX['gate_closed'];
          for (let gi = 0; gi < df.kind.length; gi++) {
            if (df.kind[gi] === gateKind) {
              df.walkable[gi] = 1;
            }
          }
          this.ctx?.audio.playDoorOpen();
          this.pushMessage('PULLED IRON LEVER — A GATE SLIDES OPEN!');
          return;
        }
        if (kName === 'secret_door' && !this.delta.solvedSecrets.includes(dKey)) {
          this.delta.solvedSecrets.push(dKey);
          df.walkable[idx] = 1;
          df.blocksSight[idx] = 0;
          this.ctx?.audio.playDoorOpen();
          this.pushMessage('FOUND A SECRET PASSAGE!');
          return;
        }
        if (kName === 'chest_closed' && !this.delta.lootedChests.includes(dKey)) {
          this.delta.lootedChests.push(dKey);
          const hasLockedOnFloor = df.kind.some((k) => k === TILE_KIND_INDEX['locked_door']);
          const hasKeyInPack = this.player.backpack.some((it) => it && it.templateId === 'iron_key');
          if (hasLockedOnFloor && !hasKeyInPack) {
            const keyItem = createItemFromTemplate('iron_key', 1, hash2D(c.x, c.y, 17));
            this.addItemOrDrop(keyItem);
          }
          const item = generateProceduralItem(Math.min(5, 1 + df.floorIndex), hash2D(c.x, c.y, 99));
          this.player.gold += 18 + df.floorIndex * 10;
          this.addItemOrDrop(item);
          this.ctx?.audio.playPickup();
          this.pushMessage(
            hasLockedOnFloor && !hasKeyInPack
              ? `CHEST: IRON CRYPT KEY + ${item.name} + ${18 + df.floorIndex * 10}g!`
              : `LOOTED CHEST: ${item.name} + ${18 + df.floorIndex * 10}g!`
          );
          return;
        }
      } else {
        const S = WORLD_GEN_PARAMS.chunkSize;
        const cx = Math.floor(c.x / S);
        const cy = Math.floor(c.y / S);
        const ch = this.chunks.getChunkSync(this.macro, cx, cy);
        if (!ch) continue;
        const lx = c.x - cx * S;
        const ly = c.y - cy * S;
        const lIdx = ly * S + lx;
        const kName = TILE_KINDS[ch.kind[lIdx]!] ?? 'ground';
        const ovKey = `overworld:${c.x},${c.y}`;

        if (kName === 'dungeon_entrance') {
          const dId = ch.dungeonLinks.get(lIdx);
          if (dId) {
            this.overworldX = this.player.x;
            this.overworldY = this.player.y;
            this.enterDungeonFloor(dId, 0, 'up');
            return;
          }
        }
        if (kName === 'signpost') {
          const msg = ch.signposts.get(lIdx) ?? 'WEATHERED SIGNPOST.';
          this.pushMessage(`SIGNPOST: ${msg}`);
          return;
        }
        if (kName === 'board') {
          const sett = this.macro.settlements.find((s) => Math.hypot(s.x - c.x, s.y - c.y) <= s.radius);
          if (sett && this.player.quests.length < PLAYER_CONFIG.maxActiveQuests) {
            const q = generateQuestForSettlement(
              this.macro,
              sett,
              'GUILD BOARD',
              this.player,
              Math.floor(this.clock * 1000) + sett.seed
            );
            this.player.quests.push(q);
            this.pushMessage(`POSTED CONTRACT ACCEPTED: ${q.title}`);
            return;
          }
        }
        if (kName === 'door_closed' && !this.delta.openedDoors.includes(ovKey)) {
          this.delta.openedDoors.push(ovKey);
          this.ctx?.audio.playDoorOpen();
          this.pushMessage('OPENED DOOR.');
          return;
        }
        if (kName === 'chest_closed' && !this.delta.lootedChests.includes(ovKey)) {
          this.delta.lootedChests.push(ovKey);
          const item = generateProceduralItem(1, hash2D(c.x, c.y, 42));
          this.player.gold += 15;
          this.addItemOrDrop(item);
          this.ctx?.audio.playPickup();
          this.pushMessage(`CHEST: FOUND ${item.name} & 15g!`);
          return;
        }
        if (kName === 'bed') {
          const derived = computeDerivedStats(this.player, false, false);
          this.player.hp = derived.maxHp;
          this.player.ep = derived.maxEp;
          this.player.respawnX = this.player.x;
          this.player.respawnY = this.player.y;
          this.simTimeSec += 6 * 60;
          void this.performAutosave();
          this.pushMessage('SLEPT IN BED. FULL HP/EP & SAVED.');
          return;
        }
        if (kName === 'hearth' || kName === 'campfire') {
          const meatIdx = this.player.backpack.findIndex((it) => it && it.templateId === 'raw_meat');
          if (meatIdx >= 0) {
            const meat = this.player.backpack[meatIdx]!;
            if (meat.count > 1) meat.count -= 1;
            else this.player.backpack[meatIdx] = null;
            this.addItemOrDrop(createItemFromTemplate('cooked_meat', 1, Math.floor(this.clock * 10)));
            this.pushMessage('COOKED RAW MEAT INTO ROASTED STEAK!');
            this.ctx?.audio.playPickup();
          } else {
            this.pushMessage('WARM FIRE. CARRY RAW MEAT TO COOK HERE.');
          }
          return;
        }
        if (kName === 'water' || kName === 'shallows') {
          const hasRod = this.player.backpack.some((it) => it && it.templateId === 'fishing_rod');
          if (hasRod) {
            this.addItemOrDrop(createItemFromTemplate('fish', 1, Math.floor(this.clock * 100)));
            this.pushMessage('CAUGHT A RIVER TROUT!');
            this.ctx?.audio.playPickup();
            return;
          }
        }
      }
    }
    this.pushMessage('NOTHING TO INTERACT WITH NEARBY.');
  }

  private enterDungeonFloor(dungeonId: string, floorIdx: number, entry: 'up' | 'down'): void {
    if (!this.macro) return;
    const ent = this.macro.dungeons.find((d) => d.id === dungeonId);
    if (!ent) return;
    this.currentDungeonId = dungeonId;
    this.currentDungeonFloor = floorIdx;
    const df = this.ensureDungeonFloorLoaded(dungeonId, floorIdx);
    this.player.x = entry === 'up' ? df.stairsUpX : df.stairsDownX;
    this.player.y = entry === 'up' ? df.stairsUpY : df.stairsDownY;
    this.player.posX = this.player.x + 0.5;
    this.player.posY = this.player.y + 0.5;
    if (!this.player.discoveredLocations.includes(dungeonId)) {
      this.player.discoveredLocations.push(dungeonId);
      grantPlayerExp(this.player, 25, (lv) => this.onLevelUp(lv));
    }
    for (const q of this.player.quests) {
      if (!q.completed && q.kind === 'explore' && q.targetDungeonId === dungeonId) {
        q.currentCount = 1;
        q.completed = true;
      }
    }
    this.showBanner(`${ent.name} — FLOOR ${floorIdx + 1}`);
    this.pushMessage(`ENTERED ${ent.name} (FLOOR ${floorIdx + 1}/${ent.floors}).`);
    this.ctx?.audio.playDoorOpen();
    void this.performAutosave();
  }

  private ensureDungeonFloorLoaded(dungeonId: string, floorIdx: number): DungeonFloorData {
    const key = `${dungeonId}:${floorIdx}`;
    const existing = this.dungeonFloors.get(key);
    if (existing) return existing;
    const ent = this.macro!.dungeons.find((d) => d.id === dungeonId)!;
    const df = generateDungeonFloor(ent, floorIdx);
    const killed = new Set(this.delta.killedIds);
    for (const e of df.entities) {
      if (killed.has(e.id)) e.alive = false;
    }
    const expSaved = this.delta.exploredDungeons[key];
    if (expSaved) {
      for (const idx of expSaved) df.explored[idx] = 1;
    }
    this.dungeonFloors.set(key, df);
    return df;
  }

  private isTileWalkable(wx: number, wy: number): boolean {
    if (!this.macro) return false;
    if (this.currentDungeonId) {
      const df = this.dungeonFloors.get(`${this.currentDungeonId}:${this.currentDungeonFloor}`);
      if (!df) return false;
      return isDungeonTileWalkable(df, this.delta, wx, wy);
    }
    return isOverworldTileWalkable(this.macro, this.chunks, wx, wy);
  }

  private ensureActiveChunkEntities(): void {
    if (!this.macro) return;
    const S = WORLD_GEN_PARAMS.chunkSize;
    const pcx = Math.floor(this.player.x / S);
    const pcy = Math.floor(this.player.y / S);
    const r = WORLD_GEN_PARAMS.activeChunkRadius;
    const killed = new Set(this.delta.killedIds);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = pcx + dx;
        const cy = pcy + dy;
        const key = `${cx},${cy}`;
        if (this.activeChunkEntities.has(key)) continue;
        const ch = this.chunks.getChunkSync(this.macro, cx, cy);
        if (!ch) continue;
        this.activeChunkEntities.set(key, spawnChunkEntities(this.macro, ch, killed));
      }
    }
  }

  private getActiveEntities(): WorldEntity[] {
    if (this.currentDungeonId) {
      const df = this.dungeonFloors.get(`${this.currentDungeonId}:${this.currentDungeonFloor}`);
      return df ? df.entities : [];
    }
    const S = WORLD_GEN_PARAMS.chunkSize;
    const pcx = Math.floor(this.player.x / S);
    const pcy = Math.floor(this.player.y / S);
    const r = WORLD_GEN_PARAMS.activeChunkRadius;
    const out: WorldEntity[] = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const list = this.activeChunkEntities.get(`${pcx + dx},${pcy + dy}`);
        if (list) out.push(...list);
      }
    }
    return out;
  }

  private addItemToBackpack(item: ItemDef): boolean {
    if (item.stackable) {
      const existing = this.player.backpack.find(
        (it) => it && it.templateId === item.templateId && it.name === item.name
      );
      if (existing) {
        existing.count += item.count;
        return true;
      }
    }
    const emptyIdx = this.player.backpack.findIndex((it) => it === null);
    if (emptyIdx < 0) return false;
    this.player.backpack[emptyIdx] = item;
    return true;
  }

  private addItemOrDrop(item: ItemDef): void {
    if (!this.addItemToBackpack(item)) {
      this.dropItemAtPlayer(item);
      this.pushMessage(`BACKPACK FULL! DROPPED ${item.name} ON GROUND.`);
    }
  }

  private dropItemAtPlayer(item: ItemDef): void {
    const locKey = this.currentDungeonId
      ? `${this.currentDungeonId}:${this.currentDungeonFloor}`
      : 'overworld';
    this.delta.groundLoot.push({
      id: `drop_${Date.now()}_${Math.random()}`,
      x: this.player.x,
      y: this.player.y,
      locationKey: locKey,
      item,
    });
  }

  private pickupGroundLootAtPlayer(): void {
    const locKey = this.currentDungeonId
      ? `${this.currentDungeonId}:${this.currentDungeonFloor}`
      : 'overworld';
    let picked = false;
    for (let i = this.delta.groundLoot.length - 1; i >= 0; i--) {
      const gl = this.delta.groundLoot[i]!;
      if (gl.locationKey === locKey && gl.x === this.player.x && gl.y === this.player.y) {
        if (gl.gold) {
          this.player.gold += gl.gold;
          this.delta.groundLoot.splice(i, 1);
          picked = true;
        } else if (gl.item && this.addItemToBackpack(gl.item)) {
          this.pushMessage(`PICKED UP ${gl.item.name}.`);
          this.delta.groundLoot.splice(i, 1);
          picked = true;
        }
      }
    }
    if (picked) this.ctx?.audio.playPickup();
    else this.pushMessage('NOTHING ON THIS TILE TO PICK UP.');
  }

  public render(_grid: CharGrid): void {
    const target = this.buffer;

    if (this.screen === 'title') {
      renderTitleScreen(target, this.titleCursor, this.slotSummaries[0]?.exists ?? false, this.clock);
    } else if (this.screen === 'create') {
      renderCharCreateScreen(target, this.createDraft, this.clock);
    } else if (this.screen === 'generating') {
      const sizeId = WORLD_SIZE_ORDER[this.createDraft.sizeIdx] ?? 'island';
      renderGeneratingProgress(
        target,
        this.genProgressPct,
        this.genProgressStage,
        this.createDraft.worldName,
        sizeId.toUpperCase()
      );
    } else if (this.screen === 'preview' && this.macro) {
      renderWorldPreviewScreen(
        target,
        this.macro,
        this.previewLayer,
        this.previewPanX,
        this.previewPanY,
        this.previewTypingSeed,
        this.previewSeedDraft,
        this.clock
      );
    } else if (this.screen === 'help') {
      renderHelpWindow(target);
    } else if (this.screen === 'inventory' || this.screen === 'shop') {
      renderInventoryScreen(target, this.invUi, this.player);
    } else if (this.screen === 'character') {
      const derived = computeDerivedStats(this.player, !!this.currentDungeonId, false);
      renderCharacterSheet(target, this.player, derived, this.charCursor, this.charPendingPoints);
    } else if (this.screen === 'journal' && this.macro) {
      renderJournalWindow(target, this.player, this.macro, this.journalScroll);
    } else if (this.screen === 'worldmap' && this.macro) {
      renderWorldMapWindow(
        target,
        this.macro,
        this.player,
        this.exploredChunks,
        this.worldMapPanX,
        this.worldMapPanY,
        this.worldMapZoom
      );
    } else if (this.macro) {
      const dayFrac = (this.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
      const simHours = Math.floor(dayFrac * 24);
      const isNight = simHours < 6 || simHours >= 20;
      const derived = computeDerivedStats(this.player, !!this.currentDungeonId, isNight);
      const df = this.currentDungeonId
        ? this.dungeonFloors.get(`${this.currentDungeonId}:${this.currentDungeonFloor}`) ?? null
        : null;
      renderGameplayScreen(target, {
        macro: this.macro,
        chunks: this.chunks,
        dungeonFloor: df,
        player: this.player,
        derived,
        entities: this.getActiveEntities(),
        projectiles: this.projectiles,
        delta: this.delta,
        exploredChunks: this.exploredChunks,
        simTimeSec: this.simTimeSec,
        weather: this.weather,
        options: this.options,
        messages: this.messages,
        logOffset: this.logScrollOffset,
        showMinimap: this.showMinimap,
        showDebug: this.showDebug,
        fps: this.fps,
        bannerText: this.bannerText,
      });
      if (this.screen === 'dialogue' && this.dialogue) {
        renderDialogueWindow(target, this.dialogue);
      } else if (this.screen === 'pause') {
        renderPauseWindow(
          target,
          this.pauseCursor,
          this.pauseOptionsMode,
          this.pauseSaveLoadMode,
          this.options,
          this.slotSummaries,
          this.debugTyped
        );
      }
    } else if (this.screen === 'pause') {
      renderPauseWindow(
        target,
        this.pauseCursor,
        this.pauseOptionsMode,
        this.pauseSaveLoadMode,
        this.options,
        this.slotSummaries,
        this.debugTyped
      );
    }
  }

  public getFramebuffer(): FramebufferFrame {
    this.render(null as unknown as CharGrid);
    return this.buffer.toFramebuffer(false, this.flash, 0.72);
  }
}
