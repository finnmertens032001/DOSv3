import { compareGearItem, formatMissingRequirementText } from './compare';
import { computeGoldDrop, GAME2_CONFIG, DEFAULT_LAYOUT_MODE, DEFAULT_PLAYER_COLOR_ID, DEFAULT_PLAYER_SYMBOL, OVERWORLD_MONSTER_CONFIG, PLAYER_COLOR_SWATCHES, PLAYER_SYMBOLS, RESPAWN_TIMER_MINUTES, getPlayerColorSwatch, type LayoutMode } from './config';
import {
  ALL_ABILITIES,
  MAPS_CONFIG,
  MONSTER_TEMPLATES,
  POTION_DEFS,
  QUESTS_CONFIG,
  SKILLS,
  TOWN_BUILDINGS,
  TOWN_NPCS,
  TOWN_SPAWN_POS,
  computeCharacterPath,
  computeHeroStatEffects,
  createInitialInventory,
  createPotionItem,
  createStarterArmor,
  createStarterWeapon,
  generateGear,
  generateTrinket,
  getAbilityById,
  getItemSellValue,
  getTownBuildingAt,
  getWeaponShortTag,
  type ComputedCharacterPath,
  type ComputedStatEffects,
  type EquipSlot,
  type Facing,
  type InventoryItem,
  type MapConfig,
  type MonsterDef,
  type PotionId,
  type QuestDef,
  type SkillDef,
  type SpecialEffect,
  type StatBlock,
  type StatKey,
  type TownLocationId,
} from './data';
import {
  EMBERFALL_REGION_HEIGHT,
  EMBERFALL_REGION_WIDTH,
  REGION_ENTRANCES,
  TOWN_ORIGIN_X,
  TOWN_ORIGIN_Y,
  TOWN_PORTAL_REGION_POS,
  canOverworldMonsterStepTo,
  canSpawnOverworldMonsterAt,
  generateInitialOverworldMonsterPacks,
  getEntranceAtRegionPos,
  getNearbySignpost,
  getOverworldZoneAt,
  getOverworldZoneTier,
  getQuestHabitatInfo,
  getRegionTileAt,
  getSignpostAtRegionPos,
  isForestSlowAt,
  isInsideEmberfallTown,
  isInsideTownWalls,
  isNearEmberfallCity,
  isNearTownGate,
  isWalkable,
  townToRegionCoords,
  type OverworldMonsterInstance,
  type RegionEntrance,
} from './emberfallRegion';
import {
  getQuickSlotKeyEvent,
  hasNonShiftModifierHeld,
  isActionHeld,
  isActionJustPressed,
  type InputContext,
} from './keyBindings';
import { rollMapLoot, rollZoneLoot } from './lootTables';
import {
  chooseFacingOpen,
  generateFloorState,
  type FloorState,
  type MonsterInstance,
} from './mapGen';
import {
  CURRENT_SAVE_VERSION,
  QUICK_SLOT_COUNT,
  buildMigratedQuickSlots,
  deserializeFloorStates,
  deserializeOverworldMonsters,
  hasSaveData,
  needsProfileMigration,
  normalizeLayoutMode,
  normalizePlayerColorId,
  normalizePlayerSymbol,
  normalizeQuickSlots,
  parseAndMigrateSaveJson,
  readSaveData,
  serializeFloorStates,
  serializeOverworldMonsters,
  writeSaveData,
  type QuestProgressRecord,
  type SaveData,
} from './saveSystem';
import type { InputState } from '../../engine/input';

export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];

export type Game2Screen =
  | 'title'
  | 'charCreate'
  | 'intro'
  | 'town'
  | 'dungeon'
  | 'charScreen'
  | 'invScreen'
  | 'journalScreen'
  | 'mapSelect'
  | 'fullMap'
  | 'helpScreen'
  | 'deathScreen'
  | 'saveMenu';

export type SoundCue =
  | 'step'
  | 'turn'
  | 'blocked'
  | 'door'
  | 'pickup'
  | 'hit'
  | 'hurt'
  | 'menuMove'
  | 'select'
  | 'victory'
  | 'defeat';

export interface ShopStockEntry {
  item: InventoryItem;
  price: number;
}

export interface DyingMonsterPose {
  uid: string;
  x: number;
  y: number;
  def: MonsterDef;
  timer: number;
}

export interface TransitionState {
  active: boolean;
  kind: 'forward' | 'back' | 'turnLeft' | 'turnRight' | 'strafeLeft' | 'strafeRight';
  progress: number;
}

export interface GuildQuestView {
  kind: 'turnin' | 'available' | 'active';
  def: (typeof QUESTS_CONFIG)[number];
  rec?: QuestProgressRecord;
}

export interface SkillTargetCandidate {
  kind: 'dungeon' | 'overworld';
  uid: string;
  name: string;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  facingTo: Facing;
}

export interface SkillTargetState {
  skillId: string;
  targets: SkillTargetCandidate[];
  cursor: number;
}

const AUTOSAVE_INTERVAL_SEC = 180;
const SAVED_BADGE_DURATION_SEC = 2.0;

export class CryptOfEchoes2Core {
  public screen: Game2Screen = 'title';
  public returnScreen: 'town' | 'dungeon' = 'town';
  public clock = 0;

  // Title & Layout
  public titleCursor = 0;
  public saveExists = false;
  public layoutMode: LayoutMode = DEFAULT_LAYOUT_MODE;

  // Hero Identity & Profile
  public heroName = 'HERO';
  public playerSymbol = DEFAULT_PLAYER_SYMBOL;
  public playerColorId = DEFAULT_PLAYER_COLOR_ID;
  public hasProfile = true;

  public charCreateMode: 'new' | 'restyle' | 'migrate' = 'new';
  public charCreateField: 0 | 1 | 2 | 3 = 0;
  public charCreateNameDraft = '';
  public charCreateSymbolIdx = 0;
  public charCreateColorIdx = Math.max(
    0,
    PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === DEFAULT_PLAYER_COLOR_ID)
  );

  // Progression & Stats
  public level = 1;
  public exp = 0;
  public hp = 30;
  public ep = 30;
  public gold = GAME2_CONFIG.starterGold;
  public stats: StatBlock = { str: 5, agi: 5, vit: 5, ene: 5 };
  public pendingStats: StatBlock = { str: 0, agi: 0, vit: 0, ene: 0 };
  public unspentPoints = 0;

  public equipped: Record<EquipSlot, Extract<InventoryItem, { kind: 'gear' }> | null> = {
    weapon: createStarterWeapon(),
    armor: createStarterArmor(),
    charm: null,
  };
  public inventory: InventoryItem[] = createInitialInventory();

  // Quests & Realms
  public activeQuests: QuestProgressRecord[] = [];
  public focusedQuestId: string | null = null;
  public completedQuestIds: string[] = [];
  public defeatedBossMapIds: string[] = [];
  public highestMapIndex = 0;
  public currentMapIndex = 0;
  public currentFloor = 1;
  public currentAreaName = 'EMBERFALL SQUARE';
  public floorStates: Record<string, FloorState> = {};
  public mapLeftAt: Record<string, number> = {};
  public visitSeed = 1;
  public slainCount = 0;

  // Positions & Town/Overworld State
  public playerPos: { x: number; y: number; facing: Facing } = { x: 1, y: 1, facing: 0 };
  public townPos: { x: number; y: number; facing: Facing } = { ...TOWN_SPAWN_POS };
  public townSubMode: 'menu' | 'blacksmith' | 'alchemist' | 'inn' | 'guild' = 'menu';
  public townLocation: TownLocationId = 'square';
  public townNotice = 'Welcome to Emberfall!';
  public activeSignpost = '';
  public regionEntrancePrompt: { entrance: RegionEntrance } | null = null;
  public overworldMonsters: OverworldMonsterInstance[] = [];
  public discoveredEntrances: string[] = [];
  public exploredTiles: string[] = [];
  private exploredTileSet = new Set<string>();
  public lootedChests: string[] = [];
  public visitedQuestLandmarks: string[] = [];
  public overworldExitPos: { x: number; y: number; facing: Facing } | null = null;
  private lastOverworldZone: string = 'town';

  // Combat & Dungeon State
  public floorHasKey = false;
  public currentRoomName = 'Entrance Hall';
  public guardTurns = 0;
  public poisonTurns = 0;
  public burnTurns = 0;
  public slowTurns = 0;
  private stepRegenCounter = 0;
  private walkCooldown = 0;
  private wasForwardHeld = false;
  private forwardCooldownInForest = false;

  // Sub-screen Cursors & Modes
  public innCursor = 0;
  public shopMode: 'buy' | 'sell' = 'buy';
  public shopCursor = 0;
  public shopStock: ShopStockEntry[] = [];
  public guildCategory: 'all' | 'kill' | 'collect' | 'explore' | 'boss' = 'all';
  public guildCursor = 0;
  public charCursor = 0;
  public invFocus: 'bag' | 'equipped' = 'bag';
  public invCursor = 0;
  public invEquipCursor = 0;
  public journalCursor = 0;
  public mapCursor = 0;
  public mapConfirmLeave = false;
  public mapConfirmReset = false;
  public skillMenuOpen = false;
  public skillCursor = 0;
  public skillMenuNotice = '';
  public skillTargetState: SkillTargetState | null = null;
  public quickSlots: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);
  public quickSlotLabels: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);
  public debugView = false;
  private debugHoldTimer = 0;
  private debugHoldTriggered = false;
  private debugHoldOpenedHelp = false;
  public debugOverflowWarnings = new Set<string>();

  // Save Menu & Autosave Badge
  public saveMenuCursor = 0;
  public importExportMode: 'none' | 'export' | 'import' = 'none';
  public importExportText = '';
  public saveMenuNotice = '';
  public savedBadgeTimer = 0;
  private autosaveTimer = 0;
  private respawnCheckTimer = 0;
  private onExitToDos?: () => void;

  // Visual / Audio FX
  public transition: TransitionState = { active: false, kind: 'forward', progress: 1 };
  public portalTimer = 0;
  public hitFlashTimer = 0;
  public hitFlashMonsterUid: string | null = null;
  public dyingMonsters: DyingMonsterPose[] = [];
  public logs: string[] = [];
  private pendingSounds: SoundCue[] = [];
  private pendingFlash: { intensity: number; rgb: [number, number, number] | null } | null = null;

  constructor(startImmediately = false) {
    this.overworldMonsters = generateInitialOverworldMonsterPacks();
    this.refreshSaveFlag();
    if (startImmediately) {
      this.resetHeroState();
      this.screen = 'town';
      this.returnScreen = 'town';
      this.townSubMode = 'menu';
      this.townLocation = 'square';
      this.markOverworldExploredAroundHero();
    } else {
      this.openTitle();
    }
  }

  public setExitToDosCallback(cb?: () => void): void {
    this.onExitToDos = cb;
  }

  public get playerColorHex(): string {
    return getPlayerColorSwatch(this.playerColorId).hex;
  }

  public get characterPath(): ComputedCharacterPath {
    return computeCharacterPath(this.stats);
  }

  public get statEffects(): ComputedStatEffects {
    return computeHeroStatEffects(this.stats);
  }

  public get maxInventoryCapacity(): number {
    return this.statEffects.maxBagSlots;
  }

  public get spellPower(): number {
    return this.statEffects.spellPower;
  }

  public get hitChance(): number {
    return this.statEffects.hitChance;
  }

  public get dodgeChance(): number {
    return this.statEffects.dodgeChance;
  }

  public get critChance(): number {
    return this.statEffects.critChance;
  }

  public get turnOrderChance(): number {
    return this.statEffects.turnOrderChance;
  }

  public get fleeChance(): number {
    return this.statEffects.fleeChance;
  }

  public get maxHp(): number {
    const wpnHp = this.equipped.weapon?.hpBonus ?? 0;
    const armHp = this.equipped.armor?.hpBonus ?? 0;
    const chmHp = this.equipped.charm?.hpBonus ?? 0;
    return (
      GAME2_CONFIG.maxHpFor(this.stats.vit, this.level) +
      this.characterPath.maxHpBonus +
      wpnHp +
      armHp +
      chmHp
    );
  }

  public get maxEp(): number {
    const wpnEp = this.equipped.weapon?.epBonus ?? 0;
    const armEp = this.equipped.armor?.epBonus ?? 0;
    const chmEp = this.equipped.charm?.epBonus ?? 0;
    return (
      GAME2_CONFIG.maxEpFor(this.stats.ene) +
      this.characterPath.maxEpBonus +
      wpnEp +
      armEp +
      chmEp
    );
  }

  public get totalAtk(): number {
    const wAtk = this.equipped.weapon?.atkBonus ?? 0;
    const cAtk = this.equipped.charm?.atkBonus ?? 0;
    return Math.max(1, this.statEffects.strAtk + wAtk + cAtk);
  }

  public get totalDef(): number {
    const aDef = this.equipped.armor?.defBonus ?? 0;
    const cDef = this.equipped.charm?.defBonus ?? 0;
    return Math.max(0, this.statEffects.vitDefBonus + aDef + cDef);
  }

  public get potionCount(): number {
    return this.inventory.filter((i) => i.kind === 'potion').length;
  }

  public get currentMapConfig(): MapConfig {
    return MAPS_CONFIG[Math.max(0, Math.min(MAPS_CONFIG.length - 1, this.currentMapIndex))]!;
  }

  public get activeFloor(): FloorState | null {
    const key = this.floorKey(this.currentMapConfig.id, this.currentFloor);
    return this.floorStates[key] ?? null;
  }

  public floorKey(mapId: string, floor: number): string {
    return `${mapId}:${floor}`;
  }

  public hasMapState(mapId: string): boolean {
    const prefix = `${mapId}:`;
    return Object.keys(this.floorStates).some((k) => k.startsWith(prefix));
  }

  public refreshSaveFlag(): void {
    this.saveExists = hasSaveData();
  }

  public openTitle(): void {
    this.refreshSaveFlag();
    this.screen = 'title';
    this.titleCursor = 0;
    this.saveMenuNotice = '';
    this.importExportMode = 'none';
  }

  private resetHeroState(): void {
    this.heroName = 'HERO';
    this.playerSymbol = DEFAULT_PLAYER_SYMBOL;
    this.playerColorId = DEFAULT_PLAYER_COLOR_ID;
    this.hasProfile = true;
    this.level = 1;
    this.exp = 0;
    this.stats = { str: 5, agi: 5, vit: 5, ene: 5 };
    this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
    this.unspentPoints = 0;
    this.equipped = {
      weapon: createStarterWeapon(),
      armor: createStarterArmor(),
      charm: null,
    };
    this.inventory = createInitialInventory();
    const qsInit = buildMigratedQuickSlots(this.equipped, this.inventory, this.level);
    this.quickSlots = qsInit.quickSlots;
    this.quickSlotLabels = qsInit.quickSlotLabels;
    this.skillMenuOpen = false;
    this.skillCursor = 0;
    this.skillMenuNotice = '';
    this.skillTargetState = null;
    this.gold = GAME2_CONFIG.starterGold;
    this.hp = this.maxHp;
    this.ep = this.maxEp;
    this.activeQuests = [];
    this.focusedQuestId = null;
    this.completedQuestIds = [];
    this.defeatedBossMapIds = [];
    this.highestMapIndex = 0;
    this.currentMapIndex = 0;
    this.currentFloor = 1;
    this.currentAreaName = 'EMBERFALL SQUARE';
    this.floorStates = {};
    this.mapLeftAt = {};
    this.visitSeed = 1;
    this.slainCount = 0;
    this.playerPos = { x: 1, y: 1, facing: 0 };
    this.townPos = { ...TOWN_SPAWN_POS };
    this.townSubMode = 'menu';
    this.townLocation = 'square';
    this.townNotice = 'Welcome to Emberfall!';
    this.activeSignpost = '';
    this.regionEntrancePrompt = null;
    this.overworldMonsters = generateInitialOverworldMonsterPacks();
    this.discoveredEntrances = [];
    this.exploredTiles = [];
    this.exploredTileSet.clear();
    this.lootedChests = [];
    this.visitedQuestLandmarks = [];
    this.overworldExitPos = null;
    this.lastOverworldZone = 'town';
    this.floorHasKey = false;
    this.currentRoomName = 'Entrance Hall';
    this.guardTurns = 0;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.walkCooldown = 0;
    this.wasForwardHeld = false;
    this.forwardCooldownInForest = false;
    this.dyingMonsters = [];
    this.logs = ['Arrived at Emberfall Frontier.'];
    this.portalTimer = 0;
    this.savedBadgeTimer = 0;
    this.autosaveTimer = 0;
    this.saveMenuNotice = '';
    this.importExportMode = 'none';
  }

  public startNewGame(_skipTitle = false): void {
    this.resetHeroState();
    this.charCreateMode = 'new';
    this.charCreateField = 0;
    this.charCreateNameDraft = '';
    this.charCreateSymbolIdx = 0;
    this.charCreateColorIdx = Math.max(
      0,
      PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === DEFAULT_PLAYER_COLOR_ID)
    );
    this.screen = 'charCreate';
  }

  private buildSavePayload(): SaveData {
    if (this.activeFloor) {
      this.activeFloor.hasKey = this.floorHasKey;
    }
    const { x: rx, y: ry } = townToRegionCoords(this.townPos.x, this.townPos.y);
    return {
      version: CURRENT_SAVE_VERSION,
      heroName: this.heroName,
      playerSymbol: this.playerSymbol,
      playerColorId: this.playerColorId,
      hasProfile: this.hasProfile,
      level: this.level,
      exp: this.exp,
      hp: this.hp,
      ep: this.ep,
      gold: this.gold,
      stats: { ...this.stats },
      unspentPoints: this.unspentPoints,
      equipped: {
        weapon: this.equipped.weapon ? { ...this.equipped.weapon } : null,
        armor: this.equipped.armor ? { ...this.equipped.armor } : null,
        charm: this.equipped.charm ? { ...this.equipped.charm } : null,
      },
      inventory: this.inventory.map((it) => ({ ...it })),
      quickSlots: [...this.quickSlots],
      quickSlotLabels: [...this.quickSlotLabels],
      activeQuests: this.activeQuests.map((q) => ({ ...q })),
      completedQuestIds: [...this.completedQuestIds],
      defeatedBossMapIds: [...this.defeatedBossMapIds],
      highestMapIndex: this.highestMapIndex,
      location:
        this.screen === 'dungeon' || (this.screen !== 'town' && this.returnScreen === 'dungeon')
          ? 'dungeon'
          : 'town',
      currentMapIndex: this.currentMapIndex,
      currentFloor: this.currentFloor,
      currentAreaName: this.resolveCurrentAreaName(),
      townLocation: this.townLocation,
      playerPos: { ...this.playerPos },
      townPos: { ...this.townPos },
      overworldPos: { x: rx, y: ry, facing: this.townPos.facing },
      overworldExitPos: this.overworldExitPos ? { ...this.overworldExitPos } : null,
      discoveredEntrances: [...this.discoveredEntrances],
      overworldMonsters: serializeOverworldMonsters(this.overworldMonsters),
      floorStates: serializeFloorStates(this.floorStates),
      mapLeftAt: { ...this.mapLeftAt },
      exploredTiles: [...this.exploredTiles],
      lootedChests: [...this.lootedChests],
      visitedQuestLandmarks: [...this.visitedQuestLandmarks],
      visitSeed: this.visitSeed,
      slainCount: this.slainCount,
      layoutMode: this.layoutMode,
      savedAt: Date.now(),
    };
  }

  private resolveCurrentAreaName(): string {
    if (this.screen === 'dungeon' || this.returnScreen === 'dungeon') {
      const fl = this.activeFloor;
      return `${this.currentMapConfig.name} FL.${this.currentFloor}${fl ? ` - ${fl.areaName}` : ''}`;
    }
    if (isInsideEmberfallTown(this.townPos.x, this.townPos.y)) {
      return 'EMBERFALL SQUARE';
    }
    const { x: rx, y: ry } = townToRegionCoords(this.townPos.x, this.townPos.y);
    return `EMBERFALL (${getOverworldZoneAt(rx, ry).toUpperCase()})`;
  }

  public autosave(showBadge = true): boolean {
    const ok = writeSaveData(this.buildSavePayload());
    this.saveExists = ok || hasSaveData();
    if (showBadge) {
      this.savedBadgeTimer = SAVED_BADGE_DURATION_SEC;
    }
    this.autosaveTimer = 0;
    return ok;
  }

  public loadFromSave(): boolean {
    const data = readSaveData();
    if (!data) return false;
    this.applySaveData(data);
    return true;
  }

  public applySaveData(data: SaveData): void {
    this.heroName = (data.heroName || 'HERO').slice(0, 12);
    this.playerSymbol = normalizePlayerSymbol(data.playerSymbol);
    this.playerColorId = normalizePlayerColorId(data.playerColorId);
    this.hasProfile = data.hasProfile === true;
    this.layoutMode = normalizeLayoutMode(data.layoutMode);

    this.level = Math.max(1, Math.min(GAME2_CONFIG.maxLevel, data.level));
    this.exp = Math.max(0, data.exp ?? 0);
    this.stats = {
      str: data.stats?.str ?? 5,
      agi: data.stats?.agi ?? 5,
      vit: data.stats?.vit ?? 5,
      ene: data.stats?.ene ?? 5,
    };
    this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
    this.unspentPoints = Math.max(0, data.unspentPoints ?? 0);
    this.equipped = {
      weapon: data.equipped?.weapon ? { ...data.equipped.weapon } : null,
      armor: data.equipped?.armor ? { ...data.equipped.armor } : null,
      charm: data.equipped?.charm ? { ...data.equipped.charm } : null,
    };
    this.inventory = Array.isArray(data.inventory) ? data.inventory.map((it) => ({ ...it })) : [];
    const qsNorm = normalizeQuickSlots(
      data.quickSlots,
      data.quickSlotLabels,
      this.equipped,
      this.inventory,
      this.level
    );
    this.quickSlots = qsNorm.quickSlots;
    this.quickSlotLabels = qsNorm.quickSlotLabels;
    this.skillMenuOpen = false;
    this.skillMenuNotice = '';
    this.skillTargetState = null;
    this.gold = Math.max(0, data.gold ?? 0);
    this.hp = Math.max(1, Math.min(this.maxHp, data.hp ?? this.maxHp));
    this.ep = Math.max(0, Math.min(this.maxEp, data.ep ?? this.maxEp));

    this.activeQuests = Array.isArray(data.activeQuests)
      ? data.activeQuests.map((q) => ({ ...q }))
      : [];
    this.completedQuestIds = Array.isArray(data.completedQuestIds) ? [...data.completedQuestIds] : [];
    this.defeatedBossMapIds = Array.isArray(data.defeatedBossMapIds)
      ? [...data.defeatedBossMapIds]
      : [];
    this.highestMapIndex = Math.max(0, data.highestMapIndex ?? 0);
    this.currentMapIndex = Math.max(0, Math.min(MAPS_CONFIG.length - 1, data.currentMapIndex ?? 0));
    this.currentFloor = Math.max(1, Math.min(GAME2_CONFIG.floorsPerMap, data.currentFloor ?? 1));
    this.visitSeed = Math.max(1, data.visitSeed ?? 1);
    this.slainCount = Math.max(0, data.slainCount ?? 0);
    this.mapLeftAt = data.mapLeftAt ? { ...data.mapLeftAt } : {};
    this.discoveredEntrances = Array.isArray(data.discoveredEntrances)
      ? [...data.discoveredEntrances]
      : [];
    this.exploredTiles = Array.isArray(data.exploredTiles) ? [...data.exploredTiles] : [];
    this.exploredTileSet = new Set(this.exploredTiles);
    this.lootedChests = Array.isArray(data.lootedChests) ? [...data.lootedChests] : [];
    this.visitedQuestLandmarks = Array.isArray(data.visitedQuestLandmarks)
      ? [...data.visitedQuestLandmarks]
      : [];
    this.overworldExitPos = data.overworldExitPos ? { ...data.overworldExitPos } : null;

    const restoredMonsters = deserializeOverworldMonsters(data.overworldMonsters);
    const freshOverworldMonsters = generateInitialOverworldMonsterPacks();
    if (restoredMonsters) {
      const merged = [...restoredMonsters];
      const usedUids = new Set(merged.map((m) => m.uid));
      const occupiedCoords = new Set(
        merged.filter((m) => !m.dead && m.hp > 0).map((m) => `${m.rx},${m.ry}`)
      );
      let extraIdx = 1;
      for (const fm of freshOverworldMonsters) {
        const hasNearbyExisting = restoredMonsters.some(
          (rm) => Math.hypot(rm.homeX - fm.homeX, rm.homeY - fm.homeY) <= 3
        );
        if (hasNearbyExisting || occupiedCoords.has(`${fm.rx},${fm.ry}`)) {
          continue;
        }
        let nextUid = fm.uid;
        while (usedUids.has(nextUid)) {
          nextUid = `ow_m_${extraIdx++}`;
        }
        usedUids.add(nextUid);
        occupiedCoords.add(`${fm.rx},${fm.ry}`);
        merged.push({ ...fm, uid: nextUid });
      }
      this.overworldMonsters = merged;
    } else {
      this.overworldMonsters = freshOverworldMonsters;
    }
    this.processOverworldRespawns();

    this.floorStates = deserializeFloorStates(data.floorStates);

    if (data.townPos) {
      this.townPos = { ...data.townPos };
    } else if (data.overworldPos) {
      this.townPos = {
        x: data.overworldPos.x - TOWN_ORIGIN_X,
        y: data.overworldPos.y - TOWN_ORIGIN_Y,
        facing: data.overworldPos.facing,
      };
    } else {
      this.townPos = { ...TOWN_SPAWN_POS };
    }

    this.townLocation = data.townLocation ?? 'square';
    this.townSubMode = 'menu';
    this.regionEntrancePrompt = null;
    this.focusedQuestId = this.activeQuests[0]?.questId ?? null;
    this.dyingMonsters = [];
    this.portalTimer = 0;
    this.guardTurns = 0;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.walkCooldown = 0;
    this.wasForwardHeld = false;
    this.forwardCooldownInForest = false;
    this.saveMenuNotice = '';
    this.importExportMode = 'none';
    this.autosaveTimer = 0;
    this.respawnCheckTimer = 0;
    this.savedBadgeTimer = 0;

    if (data.location === 'dungeon') {
      const fl = this.ensureFloorState(this.currentMapIndex, this.currentFloor);
      this.playerPos = data.playerPos ? { ...data.playerPos } : { ...fl.spawnUp };
      this.floorHasKey = fl.hasKey;
      this.processDungeonRespawns();
      this.revealAroundPlayer(fl);
      this.updateRoomName(fl);
      this.screen = 'dungeon';
      this.returnScreen = 'dungeon';
    } else {
      this.screen = 'town';
      this.returnScreen = 'town';
      this.markOverworldExploredAroundHero();
      const { x: rx, y: ry } = townToRegionCoords(this.townPos.x, this.townPos.y);
      this.lastOverworldZone = isInsideEmberfallTown(this.townPos.x, this.townPos.y)
        ? 'town'
        : getOverworldZoneAt(rx, ry);
    }

    this.currentAreaName = data.currentAreaName || this.resolveCurrentAreaName();
    this.logs = [`Loaded ${this.heroName} (LV.${this.level}).`];
    this.saveExists = true;

    if (needsProfileMigration(data)) {
      this.charCreateMode = 'migrate';
      this.charCreateField = 0;
      this.charCreateNameDraft = this.heroName;
      this.charCreateSymbolIdx = Math.max(0, PLAYER_SYMBOLS.indexOf(this.playerSymbol));
      this.charCreateColorIdx = Math.max(
        0,
        PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === this.playerColorId)
      );
      this.screen = 'charCreate';
    }
  }

  public drainEffects(): {
    sounds: SoundCue[];
    flash: { intensity: number; rgb: [number, number, number] | null } | null;
  } {
    const sounds = [...this.pendingSounds];
    this.pendingSounds.length = 0;
    const flash = this.pendingFlash;
    this.pendingFlash = null;
    return { sounds, flash };
  }

  private queueSound(cue: SoundCue): void {
    this.pendingSounds.push(cue);
  }

  private triggerFlash(intensity: number, rgb: [number, number, number] | null = null): void {
    const normRgb: [number, number, number] | null = rgb
      ? [
          rgb[0] > 1 ? rgb[0] / 255 : rgb[0],
          rgb[1] > 1 ? rgb[1] / 255 : rgb[1],
          rgb[2] > 1 ? rgb[2] / 255 : rgb[2],
        ]
      : null;
    this.pendingFlash = { intensity: Math.min(0.35, Math.max(0, intensity)), rgb: normRgb };
  }

  private addLog(msg: string): void {
    this.logs.push(msg);
    if (this.logs.length > 40) {
      this.logs.splice(0, this.logs.length - 40);
    }
  }

  public handleEscapePressed(): boolean {
    if (this.screen === 'title') {
      return false;
    }
    if (this.screen === 'intro') {
      this.screen = 'town';
      this.returnScreen = 'town';
      this.autosave(true);
      return true;
    }
    if (this.screen === 'charCreate') {
      if (this.charCreateMode === 'restyle') {
        this.screen = 'town';
        this.townSubMode = 'inn';
      } else {
        this.openTitle();
      }
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'saveMenu') {
      if (this.importExportMode !== 'none') {
        this.importExportMode = 'none';
        this.saveMenuNotice = '';
      } else {
        this.screen = this.returnScreen;
      }
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'helpScreen' || this.screen === 'fullMap' || this.screen === 'journalScreen') {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'charScreen') {
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'invScreen') {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'mapSelect') {
      if (this.mapConfirmReset) {
        this.mapConfirmReset = false;
      } else if (this.mapConfirmLeave) {
        this.mapConfirmLeave = false;
      } else {
        this.screen = this.returnScreen;
      }
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'deathScreen') {
      this.reviveInTown();
      return true;
    }
    if (this.screen === 'town') {
      if (this.skillTargetState) {
        this.skillTargetState = null;
        this.queueSound('menuMove');
        return true;
      }
      if (this.skillMenuOpen) {
        this.skillMenuOpen = false;
        this.skillMenuNotice = '';
        this.queueSound('menuMove');
        return true;
      }
      if (this.regionEntrancePrompt) {
        this.regionEntrancePrompt = null;
        this.queueSound('menuMove');
        return true;
      }
      if (this.townSubMode !== 'menu') {
        this.exitTownBuilding();
        return true;
      }
      this.openSaveMenu('town');
      return true;
    }
    if (this.screen === 'dungeon') {
      if (this.skillTargetState) {
        this.skillTargetState = null;
        this.queueSound('menuMove');
        return true;
      }
      if (this.skillMenuOpen) {
        this.skillMenuOpen = false;
        this.skillMenuNotice = '';
        this.queueSound('menuMove');
        return true;
      }
      this.openSaveMenu('dungeon');
      return true;
    }
    return false;
  }

  private openSaveMenu(from: 'town' | 'dungeon'): void {
    this.returnScreen = from;
    this.screen = 'saveMenu';
    this.saveMenuCursor = 0;
    this.importExportMode = 'none';
    this.importExportText = '';
    this.saveMenuNotice = '';
    this.queueSound('menuMove');
  }

  public getCurrentActiveQuest(): { record: QuestProgressRecord; def: QuestDef } | null {
    if (this.activeQuests.length === 0) return null;
    let chosen: QuestProgressRecord | undefined;
    if (this.focusedQuestId) {
      chosen = this.activeQuests.find((q) => q.questId === this.focusedQuestId);
    }
    if (!chosen) {
      chosen = this.activeQuests.find((q) => !q.completed) ?? this.activeQuests[0];
    }
    if (!chosen) return null;
    const def = QUESTS_CONFIG.find((q) => q.id === chosen!.questId);
    if (!def) return null;
    return { record: chosen, def };
  }

  public cycleFocusedQuest(delta = 1): void {
    if (this.activeQuests.length === 0) {
      this.focusedQuestId = null;
      return;
    }
    const curIdx = this.focusedQuestId
      ? this.activeQuests.findIndex((q) => q.questId === this.focusedQuestId)
      : 0;
    const base = curIdx >= 0 ? curIdx : 0;
    const nextIdx = (base + delta + this.activeQuests.length) % this.activeQuests.length;
    this.focusedQuestId = this.activeQuests[nextIdx]!.questId;
  }

  public update(input: InputState, dt: number): void {
    this.clock += dt;
    if (this.walkCooldown > 0) {
      this.walkCooldown = Math.max(0, this.walkCooldown - dt);
    }
    if (!isActionHeld(input, 'EXPLORE', 'moveForward') && !isActionJustPressed(input, 'EXPLORE', 'moveForward')) {
      this.wasForwardHeld = false;
    }

    if (input.isCodeHeld('KeyH') && !hasNonShiftModifierHeld(input)) {
      this.debugHoldTimer += dt;
      if (this.debugHoldTimer >= 2.0 && !this.debugHoldTriggered) {
        this.debugView = !this.debugView;
        this.debugHoldTriggered = true;
        if (!this.debugView) {
          this.debugOverflowWarnings.clear();
        }
        if (this.screen === 'helpScreen' && this.debugHoldOpenedHelp) {
          this.screen = this.returnScreen;
          this.debugHoldOpenedHelp = false;
        }
        this.queueSound('menuMove');
      }
    } else {
      this.debugHoldTimer = 0;
      this.debugHoldTriggered = false;
      this.debugHoldOpenedHelp = false;
    }

    if (this.savedBadgeTimer > 0) {
      this.savedBadgeTimer = Math.max(0, this.savedBadgeTimer - dt);
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      if (this.hitFlashTimer === 0) this.hitFlashMonsterUid = null;
    }

    if (this.dyingMonsters.length > 0) {
      for (const d of this.dyingMonsters) {
        d.timer -= dt;
      }
      this.dyingMonsters = this.dyingMonsters.filter((d) => d.timer > 0);
    }

    if (this.transition.active) {
      this.transition.progress = Math.min(1, this.transition.progress + dt * 7.5);
      if (this.transition.progress >= 1) {
        this.transition.active = false;
      }
    }

    if (this.portalTimer > 0) {
      this.portalTimer -= dt;
      if (this.portalTimer <= 0) {
        this.portalTimer = 0;
        this.returnToTownViaPortal();
      }
      return;
    }

    if (this.screen === 'town' || this.screen === 'dungeon') {
      this.respawnCheckTimer += dt;
      if (this.respawnCheckTimer >= 1.0) {
        this.respawnCheckTimer = 0;
        this.processOverworldRespawns();
        if (this.screen === 'dungeon') {
          this.processDungeonRespawns();
        }
      }
    }

    if (
      (this.screen === 'town' && this.townSubMode === 'menu') ||
      this.screen === 'dungeon'
    ) {
      this.autosaveTimer += dt;
      if (this.autosaveTimer >= AUTOSAVE_INTERVAL_SEC) {
        if (!this.isInActiveFight()) {
          this.autosave(true);
        } else {
          this.autosaveTimer = AUTOSAVE_INTERVAL_SEC - 10;
        }
      }
    }

    switch (this.screen) {
      case 'title':
        this.updateTitle(input);
        return;
      case 'charCreate':
        this.updateCharCreate(input);
        return;
      case 'intro':
        if (
          isActionJustPressed(input, 'DIALOGUE', 'confirm') ||
          (!hasNonShiftModifierHeld(input) && input.anyKeyJustPressed)
        ) {
          this.screen = 'town';
          this.returnScreen = 'town';
          this.markOverworldExploredAroundHero();
          this.autosave(true);
          this.queueSound('select');
        }
        return;
      case 'helpScreen':
        if (isActionJustPressed(input, 'HELP', 'closeHelp')) {
          this.screen = this.returnScreen;
          this.queueSound('menuMove');
        }
        return;
      case 'fullMap':
        if (isActionJustPressed(input, 'FULL_MAP', 'closeFullMap')) {
          this.screen = this.returnScreen;
          this.queueSound('menuMove');
        } else if (this.activeQuests.length > 1 && isActionJustPressed(input, 'FULL_MAP', 'prevQuest')) {
          this.cycleFocusedQuest(-1);
          this.queueSound('menuMove');
        } else if (this.activeQuests.length > 1 && isActionJustPressed(input, 'FULL_MAP', 'nextQuest')) {
          this.cycleFocusedQuest(1);
          this.queueSound('menuMove');
        }
        return;
      case 'charScreen':
        this.updateCharScreen(input);
        return;
      case 'invScreen':
        this.updateInvScreen(input);
        return;
      case 'journalScreen':
        this.updateJournalScreen(input);
        return;
      case 'mapSelect':
        this.updateMapSelect(input);
        return;
      case 'deathScreen':
        if (
          isActionJustPressed(input, 'DIALOGUE', 'confirm') ||
          isActionJustPressed(input, 'DIALOGUE', 'cancel')
        ) {
          this.reviveInTown();
        }
        return;
      case 'saveMenu':
        this.updateSaveMenu(input);
        return;
      case 'town':
        this.updateTown(input);
        return;
      case 'dungeon':
        this.updateDungeon(input);
        return;
    }
  }

  private updateTitle(input: InputState): void {
    if (isActionJustPressed(input, 'TITLE', 'toggleLayout')) {
      this.layoutMode = this.layoutMode === 'mapMain' ? 'viewMain' : 'mapMain';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'TITLE', 'openHelp')) {
      this.returnScreen = 'town';
      this.screen = 'helpScreen';
      this.queueSound('select');
      return;
    }

    const optCount = this.saveExists ? 3 : 2;
    if (isActionJustPressed(input, 'TITLE', 'selectPrev')) {
      this.titleCursor = (this.titleCursor + optCount - 1) % optCount;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'TITLE', 'selectNext')) {
      this.titleCursor = (this.titleCursor + 1) % optCount;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'TITLE', 'confirm')) {
      this.queueSound('select');
      if (this.saveExists) {
        if (this.titleCursor === 0) {
          if (!this.loadFromSave()) {
            this.startNewGame();
          }
        } else if (this.titleCursor === 1) {
          this.startNewGame();
        } else {
          this.returnScreen = 'town';
          this.screen = 'helpScreen';
        }
      } else {
        if (this.titleCursor === 0) {
          this.startNewGame();
        } else {
          this.returnScreen = 'town';
          this.screen = 'helpScreen';
        }
      }
    }
  }

  private updateCharCreate(input: InputState): void {
    if (isActionJustPressed(input, 'CHAR_CREATE', 'cancel')) {
      this.handleEscapePressed();
      return;
    }

    if (isActionJustPressed(input, 'CHAR_CREATE', 'nextField')) {
      this.charCreateField = ((this.charCreateField + 1) % 4) as 0 | 1 | 2 | 3;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'CHAR_CREATE', 'prevField')) {
      this.charCreateField = ((this.charCreateField + 3) % 4) as 0 | 1 | 2 | 3;
      this.queueSound('menuMove');
      return;
    }

    if (this.charCreateField === 0) {
      if (isActionJustPressed(input, 'CHAR_CREATE', 'backspace')) {
        if (this.charCreateNameDraft.length > 0) {
          this.charCreateNameDraft = this.charCreateNameDraft.slice(0, -1);
          this.queueSound('turn');
        }
        return;
      }
      if (isActionJustPressed(input, 'CHAR_CREATE', 'confirmField')) {
        if (!this.charCreateNameDraft.trim()) {
          this.charCreateNameDraft = 'HERO';
        }
        this.charCreateField = 1;
        this.queueSound('select');
        return;
      }

      if (hasNonShiftModifierHeld(input)) return;
      const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
      for (const code of input.justPressedCodes) {
        if (this.charCreateNameDraft.length >= 12) break;
        if (code.startsWith('Key') && code.length === 4) {
          const letter = code[3]!;
          this.charCreateNameDraft += shift ? letter.toUpperCase() : letter.toLowerCase();
          this.queueSound('turn');
        } else if (code.startsWith('Digit') && code.length === 6) {
          this.charCreateNameDraft += code[5]!;
          this.queueSound('turn');
        } else if (code === 'Space') {
          this.charCreateNameDraft += ' ';
          this.queueSound('turn');
        } else if (code === 'Minus') {
          this.charCreateNameDraft += '-';
          this.queueSound('turn');
        } else if (code === 'Quote') {
          this.charCreateNameDraft += "'";
          this.queueSound('turn');
        }
      }
      return;
    }

    if (this.charCreateField === 1) {
      if (isActionJustPressed(input, 'CHAR_CREATE', 'prevChoice')) {
        this.charCreateSymbolIdx =
          (this.charCreateSymbolIdx + PLAYER_SYMBOLS.length - 1) % PLAYER_SYMBOLS.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'CHAR_CREATE', 'nextChoice')) {
        this.charCreateSymbolIdx = (this.charCreateSymbolIdx + 1) % PLAYER_SYMBOLS.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'CHAR_CREATE', 'confirmField')) {
        this.charCreateField = 2;
        this.queueSound('select');
      }
      return;
    }

    if (this.charCreateField === 2) {
      if (isActionJustPressed(input, 'CHAR_CREATE', 'prevChoice')) {
        this.charCreateColorIdx =
          (this.charCreateColorIdx + PLAYER_COLOR_SWATCHES.length - 1) % PLAYER_COLOR_SWATCHES.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'CHAR_CREATE', 'nextChoice')) {
        this.charCreateColorIdx = (this.charCreateColorIdx + 1) % PLAYER_COLOR_SWATCHES.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'CHAR_CREATE', 'confirmField')) {
        this.charCreateField = 3;
        this.queueSound('select');
      }
      return;
    }

    if (isActionJustPressed(input, 'CHAR_CREATE', 'confirmField')) {
      this.heroName = (this.charCreateNameDraft.trim() || 'HERO').slice(0, 12);
      this.playerSymbol = PLAYER_SYMBOLS[this.charCreateSymbolIdx] ?? DEFAULT_PLAYER_SYMBOL;
      this.playerColorId = PLAYER_COLOR_SWATCHES[this.charCreateColorIdx]?.id ?? DEFAULT_PLAYER_COLOR_ID;
      this.hasProfile = true;
      this.queueSound('select');

      if (this.charCreateMode === 'new') {
        this.screen = 'intro';
      } else if (this.charCreateMode === 'restyle') {
        this.screen = 'town';
        this.townSubMode = 'inn';
        this.townNotice = 'Hero appearance updated!';
        this.autosave(true);
      } else {
        this.screen = this.returnScreen;
        this.autosave(true);
      }
    }
  }

  private updateCharScreen(input: InputState): void {
    if (isActionJustPressed(input, 'CHARACTER', 'closeChar')) {
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }

    const keys: StatKey[] = ['str', 'agi', 'vit', 'ene'];
    if (isActionJustPressed(input, 'CHARACTER', 'selectPrev')) {
      this.charCursor = (this.charCursor + 3) % 4;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'CHARACTER', 'selectNext')) {
      this.charCursor = (this.charCursor + 1) % 4;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'CHARACTER', 'increaseStat')) {
      const pendingTotal =
        this.pendingStats.str + this.pendingStats.agi + this.pendingStats.vit + this.pendingStats.ene;
      if (this.unspentPoints - pendingTotal > 0) {
        const k = keys[this.charCursor]!;
        this.pendingStats[k]++;
        this.queueSound('menuMove');
      } else {
        this.queueSound('blocked');
      }
    } else if (isActionJustPressed(input, 'CHARACTER', 'decreaseStat')) {
      const k = keys[this.charCursor]!;
      if (this.pendingStats[k] > 0) {
        this.pendingStats[k]--;
        this.queueSound('menuMove');
      }
    } else if (isActionJustPressed(input, 'CHARACTER', 'confirmStats')) {
      const pendingTotal =
        this.pendingStats.str + this.pendingStats.agi + this.pendingStats.vit + this.pendingStats.ene;
      if (pendingTotal > 0) {
        const prevPathTitle = this.characterPath.fullTitle;
        const prevMaxHp = this.maxHp;
        const prevMaxEp = this.maxEp;
        this.stats.str += this.pendingStats.str;
        this.stats.agi += this.pendingStats.agi;
        this.stats.vit += this.pendingStats.vit;
        this.stats.ene += this.pendingStats.ene;
        this.unspentPoints = Math.max(0, this.unspentPoints - pendingTotal);
        this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
        this.hp = Math.min(this.maxHp, this.hp + Math.max(0, this.maxHp - prevMaxHp));
        this.ep = Math.min(this.maxEp, this.ep + Math.max(0, this.maxEp - prevMaxEp));
        const nextPathTitle = this.characterPath.fullTitle;
        if (nextPathTitle !== prevPathTitle) {
          this.addLog(`Attributes updated. Path: ${nextPathTitle}!`);
        } else {
          this.addLog('Attributes updated.');
        }
        this.autosave(true);
        this.queueSound('select');
      } else {
        this.screen = this.returnScreen;
        this.queueSound('menuMove');
      }
    }
  }

  private getSelectedInventoryItem(): InventoryItem | null {
    if (this.invFocus === 'bag') {
      return this.inventory[this.invCursor] ?? null;
    }
    const slot = (['weapon', 'armor', 'charm'] as const)[this.invEquipCursor]!;
    return this.equipped[slot];
  }

  private updateInvScreen(input: InputState): void {
    if (isActionJustPressed(input, 'INVENTORY', 'closeInv')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }

    if (isActionJustPressed(input, 'INVENTORY', 'toggleFocus')) {
      this.invFocus = this.invFocus === 'bag' ? 'equipped' : 'bag';
      this.queueSound('menuMove');
      return;
    }

    const qsEvent = getQuickSlotKeyEvent(input);
    if (qsEvent && qsEvent.shift) {
      const selected = this.getSelectedInventoryItem();
      if (!selected) {
        this.queueSound('blocked');
        return;
      }
      if (selected.kind === 'gear' && selected.slot === 'weapon') {
        this.assignQuickSlotWeapon(qsEvent.slotIndex, selected);
      } else if (selected.kind === 'potion') {
        this.assignQuickSlotPotion(qsEvent.slotIndex, selected);
      } else {
        const msg =
          qsEvent.slotIndex <= 2
            ? 'SLOTS 1-3 ARE FOR WEAPONS'
            : qsEvent.slotIndex <= 4
              ? 'SLOTS 4-5 ARE FOR POTIONS'
              : 'SLOTS 6-9 ARE FOR SKILLS';
        this.addLog(msg);
        this.queueSound('blocked');
      }
      return;
    }

    if (isActionJustPressed(input, 'INVENTORY', 'clearQuickSlot')) {
      const selected = this.getSelectedInventoryItem();
      if (selected) {
        if (selected.kind === 'gear' && selected.slot === 'weapon') {
          const idx = this.quickSlots.findIndex((v, i) => i <= 2 && v === selected.uid);
          if (idx >= 0) {
            this.clearQuickSlot(idx);
            return;
          }
        } else if (selected.kind === 'potion') {
          const idx = this.quickSlots.findIndex((v, i) => i >= 3 && i <= 4 && v === selected.potionId);
          if (idx >= 0) {
            this.clearQuickSlot(idx);
            return;
          }
        }
      }
      this.queueSound('blocked');
      return;
    }

    if (this.invFocus === 'bag') {
      if (isActionJustPressed(input, 'INVENTORY', 'selectPrev') && this.inventory.length > 0) {
        this.invCursor = (this.invCursor + this.inventory.length - 1) % this.inventory.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'INVENTORY', 'selectNext') && this.inventory.length > 0) {
        this.invCursor = (this.invCursor + 1) % this.inventory.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'INVENTORY', 'useOrEquip') && this.inventory.length > 0) {
        this.useOrEquipInventoryItem(this.invCursor);
      } else if (isActionJustPressed(input, 'INVENTORY', 'dropItem') && this.inventory.length > 0) {
        const dropped = this.inventory.splice(this.invCursor, 1)[0];
        if (dropped) {
          this.addLog(`Dropped ${dropped.name}.`);
          this.queueSound('menuMove');
        }
        this.invCursor = Math.max(0, Math.min(this.invCursor, this.inventory.length - 1));
      } else if (
        isActionJustPressed(input, 'INVENTORY', 'sellItem') &&
        this.returnScreen === 'town' &&
        this.inventory.length > 0
      ) {
        const sold = this.inventory.splice(this.invCursor, 1)[0];
        if (sold) {
          const val = getItemSellValue(sold);
          this.gold += val;
          this.addLog(`Sold ${sold.name} for +${val}G.`);
          this.queueSound('pickup');
        }
        this.invCursor = Math.max(0, Math.min(this.invCursor, this.inventory.length - 1));
      }
    } else {
      if (isActionJustPressed(input, 'INVENTORY', 'selectPrev')) {
        this.invEquipCursor = (this.invEquipCursor + 2) % 3;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'INVENTORY', 'selectNext')) {
        this.invEquipCursor = (this.invEquipCursor + 1) % 3;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'INVENTORY', 'useOrEquip')) {
        const slot = (['weapon', 'armor', 'charm'] as const)[this.invEquipCursor]!;
        const cur = this.equipped[slot];
        if (cur && this.inventory.length < this.maxInventoryCapacity) {
          this.equipped[slot] = null;
          this.inventory.push(cur);
          this.hp = Math.min(this.hp, this.maxHp);
          this.ep = Math.min(this.ep, this.maxEp);
          this.addLog(`Unequipped ${cur.name}.`);
          this.queueSound('select');
        } else {
          this.queueSound('blocked');
        }
      }
    }
  }

  public useOrEquipInventoryItem(index: number): boolean {
    const item = this.inventory[index];
    if (!item) return false;

    if (item.kind === 'trinket') {
      this.queueSound('blocked');
      return false;
    }

    if (item.kind === 'potion') {
      if (item.restoresEp) {
        if (this.ep >= this.maxEp) {
          this.addLog('EP already full.');
          this.queueSound('blocked');
          return false;
        }
        this.ep = Math.min(this.maxEp, this.ep + item.power);
        this.addLog(`Drank ${item.name} (+${item.power} EP).`);
      } else {
        if (this.hp >= this.maxHp) {
          this.addLog('HP already full.');
          this.queueSound('blocked');
          return false;
        }
        this.hp = Math.min(this.maxHp, this.hp + item.power);
        this.addLog(`Drank ${item.name} (+${item.power} HP).`);
      }
      this.inventory.splice(index, 1);
      this.invCursor = Math.max(0, Math.min(this.invCursor, this.inventory.length - 1));
      this.queueSound('pickup');
      return true;
    }

    const cmp = compareGearItem(item, this.equipped, this.stats, this.level);
    if (!cmp.canEquip) {
      this.addLog(formatMissingRequirementText(cmp.missingReqs) + '.');
      this.queueSound('blocked');
      return false;
    }

    const prev = this.equipped[item.slot];
    this.equipped[item.slot] = item;
    if (prev) {
      this.inventory.splice(index, 1, prev);
    } else {
      this.inventory.splice(index, 1);
    }
    this.invCursor = Math.max(0, Math.min(this.invCursor, this.inventory.length - 1));
    this.hp = Math.min(this.hp, this.maxHp);
    this.ep = Math.min(this.ep, this.maxEp);
    this.addLog(`Equipped ${item.name}.`);
    this.queueSound('select');
    return true;
  }

  private updateJournalScreen(input: InputState): void {
    if (isActionJustPressed(input, 'JOURNAL', 'closeJournal')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    if (this.activeQuests.length > 0) {
      if (isActionJustPressed(input, 'JOURNAL', 'selectPrev')) {
        this.journalCursor =
          (this.journalCursor + this.activeQuests.length - 1) % this.activeQuests.length;
        this.focusedQuestId = this.activeQuests[this.journalCursor]?.questId ?? null;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'JOURNAL', 'selectNext')) {
        this.journalCursor = (this.journalCursor + 1) % this.activeQuests.length;
        this.focusedQuestId = this.activeQuests[this.journalCursor]?.questId ?? null;
        this.queueSound('menuMove');
      }
    }
  }

  private updateMapSelect(input: InputState): void {
    if (this.mapConfirmReset) {
      if (isActionJustPressed(input, 'DIALOGUE', 'cancel')) {
        this.mapConfirmReset = false;
        this.queueSound('menuMove');
        return;
      }
      if (isActionJustPressed(input, 'DIALOGUE', 'confirm')) {
        this.mapConfirmReset = false;
        const mapIdx = this.mapCursor - 1;
        if (mapIdx >= 0 && mapIdx < MAPS_CONFIG.length) {
          this.visitSeed++;
          this.enterDungeonMap(mapIdx, 1, false);
        }
      }
      return;
    }

    if (this.mapConfirmLeave) {
      if (isActionJustPressed(input, 'DIALOGUE', 'cancel')) {
        this.mapConfirmLeave = false;
        this.queueSound('menuMove');
        return;
      }
      if (isActionJustPressed(input, 'DIALOGUE', 'confirm')) {
        this.mapConfirmLeave = false;
        this.travelToMapCursor();
      }
      return;
    }

    if (isActionJustPressed(input, 'MAP_SELECTOR', 'closeMapSelect')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }

    const total = MAPS_CONFIG.length + 1;
    if (isActionJustPressed(input, 'MAP_SELECTOR', 'selectPrev')) {
      this.mapCursor = (this.mapCursor + total - 1) % total;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'MAP_SELECTOR', 'selectNext')) {
      this.mapCursor = (this.mapCursor + 1) % total;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'MAP_SELECTOR', 'resetRealm') && this.mapCursor > 0) {
      const m = MAPS_CONFIG[this.mapCursor - 1];
      if (m && this.isMapUnlocked(m)) {
        this.mapConfirmReset = true;
        this.queueSound('menuMove');
      } else {
        this.queueSound('blocked');
      }
    } else if (isActionJustPressed(input, 'MAP_SELECTOR', 'travel')) {
      if (this.mapCursor > 0) {
        const m = MAPS_CONFIG[this.mapCursor - 1];
        if (!m || !this.isMapUnlocked(m)) {
          this.queueSound('blocked');
          return;
        }
      }
      if (this.returnScreen === 'dungeon') {
        this.mapConfirmLeave = true;
        this.queueSound('menuMove');
      } else {
        this.travelToMapCursor();
      }
    }
  }

  private travelToMapCursor(): void {
    if (this.mapCursor === 0) {
      this.returnToTownViaPortal();
      return;
    }
    const mapIdx = this.mapCursor - 1;
    if (mapIdx >= 0 && mapIdx < MAPS_CONFIG.length) {
      this.overworldExitPos = null;
      this.enterDungeonMap(mapIdx, 1, true);
    }
  }

  private updateSaveMenu(input: InputState): void {
    if (hasNonShiftModifierHeld(input)) {
      return;
    }

    if (this.importExportMode === 'export') {
      if (isActionJustPressed(input, 'LOAD_SAVE', 'cancel') || isActionJustPressed(input, 'LOAD_SAVE', 'backOrDelete')) {
        this.importExportMode = 'none';
        this.saveMenuNotice = '';
        this.queueSound('menuMove');
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'copyExport')) {
        this.copySaveToClipboard();
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'confirm')) {
        this.triggerExportFileDownload();
        return;
      }
      return;
    }

    if (this.importExportMode === 'import') {
      if (isActionJustPressed(input, 'LOAD_SAVE', 'cancel')) {
        this.importExportMode = 'none';
        this.saveMenuNotice = '';
        this.queueSound('menuMove');
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'backOrDelete')) {
        if (this.importExportText.length > 0) {
          this.importExportText = this.importExportText.slice(0, -1);
          this.queueSound('turn');
        } else {
          this.importExportMode = 'none';
          this.saveMenuNotice = '';
          this.queueSound('menuMove');
        }
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'pickFile')) {
        this.triggerImportFilePicker();
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'pasteClipboard')) {
        this.pasteSaveFromClipboard();
        return;
      }
      if (isActionJustPressed(input, 'LOAD_SAVE', 'confirm')) {
        this.importSaveFromString(this.importExportText);
        return;
      }

      const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
      const addChar = (ch: string) => {
        this.importExportText += ch;
        this.queueSound('turn');
      };
      for (const code of input.justPressedCodes) {
        if (code.startsWith('Key') && code.length === 4) {
          const letter = code[3]!;
          addChar(shift ? letter.toUpperCase() : letter.toLowerCase());
        } else if (code.startsWith('Digit') && code.length === 6) {
          addChar(code[5]!);
        } else if (code === 'Space') {
          addChar(' ');
        } else if (code === 'BracketLeft') {
          addChar(shift ? '{' : '[');
        } else if (code === 'BracketRight') {
          addChar(shift ? '}' : ']');
        } else if (code === 'Quote') {
          addChar(shift ? '"' : "'");
        } else if (code === 'Comma') {
          addChar(shift ? '<' : ',');
        } else if (code === 'Period') {
          addChar(shift ? '>' : '.');
        } else if (code === 'Semicolon') {
          addChar(shift ? ':' : ';');
        } else if (code === 'Minus') {
          addChar(shift ? '_' : '-');
        }
      }
      return;
    }

    if (isActionJustPressed(input, 'PAUSE', 'resume')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }

    const optCount = 7;
    const execOption = (idx: number) => {
      this.queueSound('select');
      if (idx === 0) {
        this.screen = this.returnScreen;
      } else if (idx === 1) {
        this.autosave(true);
        this.addLog('Game manually saved.');
        this.townNotice = 'Game saved!';
        this.saveMenuNotice = 'Game saved!';
      } else if (idx === 2) {
        if (this.loadFromSave()) {
          this.addLog('Save reloaded.');
          this.townNotice = 'Save loaded successfully.';
          this.saveMenuNotice = 'Save loaded!';
        } else {
          this.addLog('No save found.');
          this.saveMenuNotice = 'No save found to load.';
          this.queueSound('blocked');
        }
      } else if (idx === 3) {
        this.autosave(true);
        this.importExportMode = 'export';
        this.saveMenuNotice = '';
        this.triggerExportFileDownload();
      } else if (idx === 4) {
        this.importExportMode = 'import';
        this.importExportText = '';
        this.saveMenuNotice = 'Press [F] to pick .json file, [V] to paste, or type JSON.';
      } else if (idx === 5) {
        this.autosave(false);
        this.openTitle();
      } else if (idx === 6) {
        this.autosave(false);
        this.onExitToDos?.();
      }
    };

    if (isActionJustPressed(input, 'PAUSE', 'selectPrev')) {
      this.saveMenuCursor = (this.saveMenuCursor + optCount - 1) % optCount;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'PAUSE', 'selectNext')) {
      this.saveMenuCursor = (this.saveMenuCursor + 1) % optCount;
      this.queueSound('menuMove');
    } else if (isActionJustPressed(input, 'PAUSE', 'confirm')) {
      execOption(this.saveMenuCursor);
    }
  }

  public exportSaveJsonString(): string {
    const existing = readSaveData();
    const payload = existing ?? this.buildSavePayload();
    return JSON.stringify(payload, null, 2);
  }

  public importSaveFromString(raw: string): boolean {
    const res = parseAndMigrateSaveJson(raw.trim());
    if (!res) {
      this.addLog('Invalid save JSON format.');
      this.saveMenuNotice = 'Invalid save JSON format.';
      this.queueSound('blocked');
      return false;
    }
    writeSaveData(res.data);
    this.applySaveData(res.data);
    this.savedBadgeTimer = SAVED_BADGE_DURATION_SEC;
    this.addLog('Save successfully imported!');
    this.townNotice = 'Save successfully imported!';
    this.saveMenuNotice = res.migrated
      ? 'Old save imported & migrated to Emberfall!'
      : 'Save successfully imported!';
    this.importExportMode = 'none';
    this.queueSound('select');
    return true;
  }

  private triggerExportFileDownload(): void {
    const json = this.exportSaveJsonString();
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      this.saveMenuNotice = 'Save JSON ready below (use [C] to copy).';
      return;
    }
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `crypt2_${this.heroName.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}_save.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.saveMenuNotice = 'Exported save file! ([C] to copy text)';
      this.addLog('Save exported to file.');
    } catch {
      this.saveMenuNotice = 'Download blocked; use [C] Copy Text fallback.';
    }
  }

  private copySaveToClipboard(): void {
    const json = this.exportSaveJsonString();
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(json)
        .then(() => {
          this.saveMenuNotice = 'Save JSON copied to clipboard!';
        })
        .catch(() => {
          this.saveMenuNotice = 'Clipboard blocked; copy JSON shown below.';
        });
    } else {
      this.saveMenuNotice = 'Copy JSON directly from screen.';
    }
  }

  private pasteSaveFromClipboard(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      navigator.clipboard
        .readText()
        .then((txt) => {
          if (txt && txt.trim()) {
            this.importExportText = txt.trim();
            this.saveMenuNotice = 'Pasted text! Press [ENTER] to import.';
          } else {
            this.saveMenuNotice = 'Clipboard is empty.';
          }
        })
        .catch(() => {
          this.saveMenuNotice = 'Clipboard paste blocked; use [F] file picker.';
        });
    } else {
      this.saveMenuNotice = 'Clipboard unavailable; use [F] file picker.';
    }
  }

  private triggerImportFilePicker(): void {
    if (typeof document === 'undefined') return;
    try {
      const inputEl = document.createElement('input');
      inputEl.type = 'file';
      inputEl.accept = '.json,application/json,text/plain';
      inputEl.style.display = 'none';
      inputEl.onchange = () => {
        const file = inputEl.files?.[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = () => {
            const content = typeof reader.result === 'string' ? reader.result : '';
            if (content) {
              this.importExportText = content;
              this.importSaveFromString(content);
            }
          };
          reader.readAsText(file);
        }
        if (inputEl.parentNode) inputEl.parentNode.removeChild(inputEl);
      };
      document.body.appendChild(inputEl);
      inputEl.click();
    } catch {
      this.saveMenuNotice = 'File picker failed; paste JSON text instead.';
    }
  }

  // ==================== TOWN & OVERWORLD ====================

  private updateTown(input: InputState): void {
    if (this.townSubMode === 'blacksmith' || this.townSubMode === 'alchemist') {
      this.updateShop(input);
      return;
    }
    if (this.townSubMode === 'inn') {
      this.updateInn(input);
      return;
    }
    if (this.townSubMode === 'guild') {
      this.updateGuild(input);
      return;
    }

    if (this.skillTargetState) {
      this.updateSkillTargetPicker(input);
      return;
    }

    if (this.skillMenuOpen) {
      this.updateSkillMenu(input);
      return;
    }

    if (this.regionEntrancePrompt) {
      if (isActionJustPressed(input, 'DIALOGUE', 'confirm')) {
        const ent = this.regionEntrancePrompt.entrance;
        this.regionEntrancePrompt = null;
        this.enterRegionEntrance(ent);
      } else if (isActionJustPressed(input, 'DIALOGUE', 'cancel')) {
        const ent = this.regionEntrancePrompt.entrance;
        this.regionEntrancePrompt = null;
        this.townPos = {
          x: ent.outsideRX - TOWN_ORIGIN_X,
          y: ent.outsideRY - TOWN_ORIGIN_Y,
          facing: ent.outsideFacing,
        };
        this.queueSound('menuMove');
      }
      return;
    }

    const ctx: InputContext = this.isInActiveFight() ? 'BATTLE' : 'EXPLORE';

    // Shortcuts
    if (isActionJustPressed(input, ctx, 'toggleLayout')) {
      this.layoutMode = this.layoutMode === 'mapMain' ? 'viewMain' : 'mapMain';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openFullMap')) {
      this.returnScreen = 'town';
      this.screen = 'fullMap';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openChar')) {
      this.returnScreen = 'town';
      this.charCursor = 0;
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
      this.screen = 'charScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openInv')) {
      this.returnScreen = 'town';
      this.invFocus = 'bag';
      this.invCursor = Math.max(0, Math.min(this.invCursor, Math.max(0, this.inventory.length - 1)));
      this.screen = 'invScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openJournal')) {
      this.returnScreen = 'town';
      this.journalCursor = 0;
      this.screen = 'journalScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openMapSelect')) {
      this.returnScreen = 'town';
      this.mapCursor = 0;
      this.mapConfirmLeave = false;
      this.mapConfirmReset = false;
      this.screen = 'mapSelect';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openHelp')) {
      this.returnScreen = 'town';
      this.debugHoldOpenedHelp = true;
      this.screen = 'helpScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openSkills')) {
      this.skillMenuOpen = true;
      this.skillCursor = 0;
      this.skillMenuNotice = '';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'flee')) {
      if (!isInsideEmberfallTown(this.townPos.x, this.townPos.y)) {
        this.attemptOverworldFlee();
      }
      return;
    }

    const qsEvent = getQuickSlotKeyEvent(input);
    if (qsEvent && !qsEvent.shift) {
      this.useQuickSlot(qsEvent.slotIndex);
      return;
    }

    const forwardActive =
      isActionJustPressed(input, ctx, 'moveForward') || isActionHeld(input, ctx, 'moveForward');
    if (isActionJustPressed(input, ctx, 'turnLeft')) {
      this.townPos.facing = ((this.townPos.facing + 3) % 4) as Facing;
      this.transition = { active: true, kind: 'turnLeft', progress: 0 };
      this.queueSound('turn');
      if (!forwardActive) return;
    } else if (isActionJustPressed(input, ctx, 'turnRight')) {
      this.townPos.facing = ((this.townPos.facing + 1) % 4) as Facing;
      this.transition = { active: true, kind: 'turnRight', progress: 0 };
      this.queueSound('turn');
      if (!forwardActive) return;
    }

    if (isActionJustPressed(input, ctx, 'attack')) {
      const fx = this.townPos.x + DX[this.townPos.facing]!;
      const fy = this.townPos.y + DY[this.townPos.facing]!;
      const foe = this.overworldMonsterAtTownPos(fx, fy);
      if (foe) {
        this.attackOverworldMonster(foe);
        return;
      }
    }

    if (isActionJustPressed(input, ctx, 'interact')) {
      const fx = this.townPos.x + DX[this.townPos.facing]!;
      const fy = this.townPos.y + DY[this.townPos.facing]!;
      const foe = this.overworldMonsterAtTownPos(fx, fy);
      if (foe) {
        this.attackOverworldMonster(foe);
        return;
      }
      this.interactAheadInTownOrRegion(fx, fy);
      return;
    }

    let stepDir: Facing | null = null;
    let transKind: TransitionState['kind'] = 'forward';
    const upPressed = isActionJustPressed(input, ctx, 'moveForward');
    const upHeld = isActionHeld(input, ctx, 'moveForward');
    const freshTapOutsideForest = upPressed && !this.wasForwardHeld && !this.forwardCooldownInForest;
    if (upPressed || upHeld) {
      this.wasForwardHeld = true;
      if (this.walkCooldown <= 0 || freshTapOutsideForest) {
        stepDir = this.townPos.facing;
        transKind = 'forward';
      }
    } else if (isActionJustPressed(input, ctx, 'moveBack')) {
      stepDir = ((this.townPos.facing + 2) % 4) as Facing;
      transKind = 'back';
    } else if (isActionJustPressed(input, ctx, 'strafeLeft')) {
      stepDir = ((this.townPos.facing + 3) % 4) as Facing;
      transKind = 'strafeLeft';
    } else if (isActionJustPressed(input, ctx, 'strafeRight')) {
      stepDir = ((this.townPos.facing + 1) % 4) as Facing;
      transKind = 'strafeRight';
    }

    if (stepDir !== null) {
      this.tryStepInTownOrRegion(stepDir, transKind);
    }
  }

  private tryStepInTownOrRegion(dir: Facing, transKind: TransitionState['kind']): void {
    const nx = this.townPos.x + DX[dir]!;
    const ny = this.townPos.y + DY[dir]!;
    const rx = TOWN_ORIGIN_X + nx;
    const ry = TOWN_ORIGIN_Y + ny;

    if (rx < 0 || rx >= EMBERFALL_REGION_WIDTH || ry < 0 || ry >= EMBERFALL_REGION_HEIGHT) {
      this.walkCooldown = 0.22;
      this.forwardCooldownInForest = false;
      this.queueSound('blocked');
      return;
    }

    const foe = this.overworldMonsterAt(rx, ry);
    if (foe) {
      this.walkCooldown = 0.28;
      this.forwardCooldownInForest = false;
      this.attackOverworldMonster(foe);
      return;
    }

    const npc = TOWN_NPCS.find((n) => n.x === nx && n.y === ny);
    if (npc) {
      this.townNotice = npc.line;
      this.addLog(npc.line);
      this.queueSound('select');
      return;
    }

    const tile = getRegionTileAt(rx, ry);
    if (tile === 'g') {
      const msg = 'Gate Guard: Stay safe on the roads beyond Emberfall!';
      this.townNotice = msg;
      this.addLog(msg);
      this.queueSound('select');
      return;
    }
    if (tile === 'T') {
      const sp = getSignpostAtRegionPos(rx, ry);
      if (sp) {
        this.activeSignpost = sp.text;
        this.townNotice = sp.text;
        this.addLog(`Sign: ${sp.text}`);
        this.queueSound('select');
      }
      return;
    }

    if (isInsideEmberfallTown(nx, ny)) {
      if (tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I') {
        const bld = getTownBuildingAt(nx, ny);
        if (bld) {
          this.activateTownBuilding(bld.id);
          return;
        }
      }
    }

    if (!isWalkable(tile)) {
      this.walkCooldown = 0.22;
      this.forwardCooldownInForest = false;
      this.queueSound('blocked');
      return;
    }

    const wasInTown = isInsideEmberfallTown(this.townPos.x, this.townPos.y);
    const nowInTown = isInsideEmberfallTown(nx, ny);
    const inForest = !nowInTown && isForestSlowAt(rx, ry);

    this.townPos.x = nx;
    this.townPos.y = ny;
    this.walkCooldown = inForest ? 0.36 : 0.15;
    this.forwardCooldownInForest = inForest;
    this.transition = { active: true, kind: transKind, progress: 0 };
    this.queueSound('step');

    this.markOverworldExploredAroundHero();
    this.handleOverworldTileTrigger(rx, ry, tile);
    this.processOverworldRespawns();

    const nearSign = getNearbySignpost(rx, ry);
    this.activeSignpost = nearSign ? nearSign.text : '';

    // Check area transition for autosave
    const newZone = nowInTown ? 'town' : getOverworldZoneAt(rx, ry);
    if (!wasInTown && nowInTown) {
      this.lastOverworldZone = 'town';
      this.currentAreaName = 'EMBERFALL SQUARE';
      this.townNotice = 'Entered Emberfall Town.';
      this.autosave(true);
    } else if (newZone !== this.lastOverworldZone) {
      this.lastOverworldZone = newZone;
      this.currentAreaName = this.resolveCurrentAreaName();
      if (!nowInTown) {
        this.townNotice = `Entered ${newZone.replace('_', ' ').toUpperCase()}.`;
      }
      this.autosave(true);
    }

    if (!nowInTown) {
      this.applyPlayerStepTick();
      this.stepOverworldMonsters();
    }
  }

  private interactAheadInTownOrRegion(fx: number, fy: number): void {
    const rx = TOWN_ORIGIN_X + fx;
    const ry = TOWN_ORIGIN_Y + fy;

    const npc = TOWN_NPCS.find((n) => n.x === fx && n.y === fy);
    if (npc) {
      this.townNotice = npc.line;
      this.addLog(npc.line);
      this.queueSound('select');
      return;
    }

    const tile = getRegionTileAt(rx, ry);
    if (tile === 'g') {
      const msg = 'Gate Guard: Stay safe on the roads beyond Emberfall!';
      this.townNotice = msg;
      this.addLog(msg);
      this.queueSound('select');
      return;
    }
    if (tile === 'T') {
      const sp = getSignpostAtRegionPos(rx, ry);
      if (sp) {
        this.activeSignpost = sp.text;
        this.townNotice = sp.text;
        this.addLog(`Sign: ${sp.text}`);
        this.queueSound('select');
      }
      return;
    }
    if (isInsideEmberfallTown(fx, fy) && (tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I')) {
      const bld = getTownBuildingAt(fx, fy);
      if (bld) {
        this.activateTownBuilding(bld.id);
        return;
      }
    }
    const ent = getEntranceAtRegionPos(rx, ry);
    if (ent) {
      this.discoverEntrance(ent);
      this.regionEntrancePrompt = { entrance: ent };
      this.queueSound('select');
      return;
    }
    if (tile === '^') {
      this.returnScreen = 'town';
      this.mapCursor = 0;
      this.screen = 'mapSelect';
      this.queueSound('select');
    }
  }

  private handleOverworldTileTrigger(rx: number, ry: number, tile: string): void {
    // Check nearby entrances for discovery
    for (const ent of REGION_ENTRANCES) {
      if (Math.abs(ent.rx - rx) + Math.abs(ent.ry - ry) <= 3) {
        this.discoverEntrance(ent);
      }
    }

    const exactEnt = getEntranceAtRegionPos(rx, ry);
    if (exactEnt) {
      this.discoverEntrance(exactEnt);
      this.regionEntrancePrompt = { entrance: exactEnt };
      this.queueSound('select');
      return;
    }

    // Gathering herbs in plains if sq_herbs quest is active
    if (tile === '*' && !isInsideTownWalls(rx, ry)) {
      const herbKey = `herb:${rx},${ry}`;
      const qHerbs = this.activeQuests.find((q) => q.questId === 'sq_herbs' && !q.completed);
      if (qHerbs && !this.lootedChests.includes(herbKey)) {
        this.lootedChests.push(herbKey);
        this.advanceQuestProgress('collect', 'plains_herbs', 1);
        this.addLog('Gathered Plains Herbs!');
        this.townNotice = 'Gathered Plains Herbs!';
        this.queueSound('pickup');
        this.autosave(true);
      }
    }
  }

  private discoverEntrance(ent: RegionEntrance): void {
    if (!this.discoveredEntrances.includes(ent.id)) {
      this.discoveredEntrances.push(ent.id);
      this.addLog(`Discovered ${ent.title}!`);
      this.townNotice = `Discovered ${ent.title}!`;
      if (!this.visitedQuestLandmarks.includes(ent.id)) {
        this.visitedQuestLandmarks.push(ent.id);
        this.advanceQuestProgress('explore', 'landmarks', 1);
      }
      this.autosave(true);
    }
  }

  private enterRegionEntrance(ent: RegionEntrance): void {
    const mapIdx = MAPS_CONFIG.findIndex((m) => m.id === ent.mapId);
    if (mapIdx < 0) return;
    this.overworldExitPos = {
      x: ent.outsideRX,
      y: ent.outsideRY,
      facing: ent.outsideFacing,
    };
    this.discoverEntrance(ent);
    this.enterDungeonMap(mapIdx, 1, true);
  }

  private markOverworldExploredAroundHero(): void {
    const { x: px, y: py } = townToRegionCoords(this.townPos.x, this.townPos.y);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const rx = px + dx;
        const ry = py + dy;
        if (rx < 0 || rx >= EMBERFALL_REGION_WIDTH || ry < 0 || ry >= EMBERFALL_REGION_HEIGHT) {
          continue;
        }
        const key = `${rx},${ry}`;
        if (!this.exploredTileSet.has(key)) {
          this.exploredTileSet.add(key);
          this.exploredTiles.push(key);
        }
      }
    }
  }

  public overworldMonsterAt(rx: number, ry: number): OverworldMonsterInstance | null {
    return this.overworldMonsters.find((m) => !m.dead && m.hp > 0 && m.rx === rx && m.ry === ry) ?? null;
  }

  public overworldMonsterAtTownPos(tx: number, ty: number): OverworldMonsterInstance | null {
    const { x: rx, y: ry } = townToRegionCoords(tx, ty);
    return this.overworldMonsterAt(rx, ry);
  }

  private processOverworldRespawns(): void {
    const now = Date.now();
    const respawnMs = OVERWORLD_MONSTER_CONFIG.respawnMinutes * 60_000;
    const { x: px, y: py } = townToRegionCoords(this.townPos.x, this.townPos.y);
    for (const m of this.overworldMonsters) {
      if (!m.dead) continue;
      if (m.deadAt > 0 && now - m.deadAt >= respawnMs) {
        const dist = Math.hypot(px - m.homeX, py - m.homeY);
        if (dist >= OVERWORLD_MONSTER_CONFIG.respawnMinPlayerDist) {
          let spawnRX = m.homeX;
          let spawnRY = m.homeY;
          let found = false;
          for (let rad = 0; rad <= 2 && !found; rad++) {
            for (let dy = -rad; dy <= rad && !found; dy++) {
              for (let dx = -rad; dx <= rad; dx++) {
                const cx = m.homeX + dx;
                const cy = m.homeY + dy;
                if (cx === px && cy === py) continue;
                if (!canSpawnOverworldMonsterAt(cx, cy)) continue;
                if (this.overworldMonsterAt(cx, cy)) continue;
                spawnRX = cx;
                spawnRY = cy;
                found = true;
                break;
              }
            }
          }
          if (!found) continue;
          m.dead = false;
          m.deadAt = 0;
          m.hp = m.maxHp;
          m.awake = false;
          m.rx = spawnRX;
          m.ry = spawnRY;
        }
      }
    }
  }

  private processDungeonRespawns(): void {
    if (RESPAWN_TIMER_MINUTES <= 0) return;
    const fl = this.activeFloor;
    if (!fl) return;
    const now = Date.now();
    const respawnMs = RESPAWN_TIMER_MINUTES * 60_000;
    for (let idx = 0; idx < fl.monsters.length; idx++) {
      const m = fl.monsters[idx]!;
      if (!m.dead || m.isBoss) continue;
      if (!m.deadAt || m.deadAt <= 0 || now - m.deadAt < respawnMs) continue;
      const anchor: { x: number; y: number } | undefined = fl.monsterSpawns[idx];
      const baseX: number = anchor?.x ?? m.x;
      const baseY: number = anchor?.y ?? m.y;
      const dist = Math.hypot(this.playerPos.x - baseX, this.playerPos.y - baseY);
      if (dist < 6) continue;
      let rx = baseX;
      let ry = baseY;
      let found = false;
      for (let rad = 0; rad <= 2 && !found; rad++) {
        for (let dy = -rad; dy <= rad && !found; dy++) {
          for (let dx = -rad; dx <= rad; dx++) {
            const cx = baseX + dx;
            const cy = baseY + dy;
            if (cy < 0 || cy >= fl.height || cx < 0 || cx >= fl.width) continue;
            if (cx === this.playerPos.x && cy === this.playerPos.y) continue;
            const tile = fl.tiles[cy]?.[cx];
            if (!tile || tile === '#' || tile === 'D' || tile === '<' || tile === '>') continue;
            if (this.monsterAt(cx, cy)) continue;
            rx = cx;
            ry = cy;
            found = true;
            break;
          }
        }
      }
      if (!found) continue;
      m.dead = false;
      m.deadAt = 0;
      m.hp = m.maxHp;
      m.awake = false;
      m.x = rx;
      m.y = ry;
      m.poisonTurns = 0;
      m.burnTurns = 0;
      m.slowTurns = 0;
    }
  }

  private attackOverworldMonster(
    foe: OverworldMonsterInstance,
    dmgMult = 1,
    flatBonus = 0
  ): void {
    foe.awake = true;
    if (Math.random() > this.hitChance) {
      this.addLog(`Missed ${foe.def.name}!`);
      this.queueSound('blocked');
      this.stepOverworldMonsters();
      return;
    }

    const crit = Math.random() < this.critChance;
    let dmg = Math.max(
      1,
      Math.round((this.totalAtk + flatBonus - Math.floor(foe.def.def * 0.5)) * dmgMult)
    );
    if (crit) dmg = Math.max(2, Math.round(dmg * GAME2_CONFIG.critMultiplier));

    foe.hp = Math.max(0, foe.hp - dmg);
    this.hitFlashTimer = 0.09;
    this.hitFlashMonsterUid = foe.uid;
    this.queueSound('hit');
    this.addLog(`${crit ? 'CRIT! ' : ''}Hit ${foe.def.name} for ${dmg}.`);

    let swiftTurnOrder = false;
    if (foe.hp <= 0) {
      foe.dead = true;
      foe.deadAt = Date.now();
      foe.awake = false;
      this.slainCount++;
      this.dyingMonsters.push({
        uid: foe.uid,
        x: foe.rx - TOWN_ORIGIN_X,
        y: foe.ry - TOWN_ORIGIN_Y,
        def: foe.def,
        timer: 0.35,
      });
      const zoneTier = getOverworldZoneTier(foe.zone);
      const gold = computeGoldDrop(
        Math.round((foe.def.goldMin + foe.def.goldMax) / 2),
        this.level,
        zoneTier
      );
      this.gold += gold;
      this.addLog(`Defeated ${foe.def.name}! +${foe.def.exp} EXP +${gold}G`);
      this.townNotice = `Defeated ${foe.def.name}!`;
      this.advanceQuestProgress(foe.def.isBoss ? 'boss' : 'kill', foe.def.id, 1);

      if (Math.random() < 0.45 && this.inventory.length < this.maxInventoryCapacity) {
        const drop = rollZoneLoot(foe.zone, this.level);
        this.inventory.push(drop);
        this.addLog(`Looted ${drop.name}!`);
        if (drop.kind === 'trinket') {
          this.advanceQuestProgress('collect', drop.name.toLowerCase().replace(/ /g, '_'), 1);
        }
      }

      this.grantExp(foe.def.exp);
      this.queueSound('victory');
    } else if (Math.random() < this.turnOrderChance) {
      swiftTurnOrder = true;
      this.addLog('Swift turn order!');
    }

    if (!swiftTurnOrder) {
      this.stepOverworldMonsters();
    }
  }

  private attemptOverworldFlee(): void {
    const { x: px, y: py } = townToRegionCoords(this.townPos.x, this.townPos.y);
    const nearby = this.overworldMonsters.filter(
      (m) => !m.dead && m.hp > 0 && Math.abs(m.rx - px) + Math.abs(m.ry - py) <= 2
    );
    if (nearby.length === 0) return;
    if (Math.random() < this.fleeChance) {
      for (const m of nearby) m.awake = false;
      this.addLog('Fled safely!');
      this.queueSound('step');
    } else {
      this.addLog('Failed to flee!');
      this.queueSound('blocked');
      this.stepOverworldMonsters();
    }
  }

  private stepOverworldMonsters(): void {
    const { x: px, y: py } = townToRegionCoords(this.townPos.x, this.townPos.y);
    if (isInsideTownWalls(px, py)) return;

    for (const m of this.overworldMonsters) {
      if (m.dead || m.hp <= 0) continue;
      const dist = Math.abs(m.rx - px) + Math.abs(m.ry - py);
      if (dist <= OVERWORLD_MONSTER_CONFIG.noticeRange) {
        m.awake = true;
      } else if (dist > OVERWORLD_MONSTER_CONFIG.chaseGiveUpRange) {
        m.awake = false;
      }

      if (!m.awake) continue;

      if (dist === 1) {
        // Attack player
        if (Math.random() < this.dodgeChance) {
          this.addLog(`Dodged ${m.def.name}!`);
          continue;
        }
        let incoming = Math.max(1, m.def.atk - Math.floor(this.totalDef * 0.6));
        if (this.guardTurns > 0) {
          incoming = Math.max(1, Math.round(incoming * GAME2_CONFIG.guardDamageFactor));
        }
        this.hp = Math.max(0, this.hp - incoming);
        this.triggerFlash(0.18, [0.85, 0.14, 0.14]);
        this.queueSound('hurt');
        this.addLog(`${m.def.name} hits for ${incoming} DMG!`);
        if (this.hp <= 0) {
          this.handlePlayerDeath();
          return;
        }
        this.applyIncomingStatusEffect(m.def.special);
        continue;
      }

      // Move 1 step toward player
      const stepX = m.rx < px ? 1 : m.rx > px ? -1 : 0;
      const stepY = m.ry < py ? 1 : m.ry > py ? -1 : 0;
      const tryMoves: Array<[number, number]> =
        Math.abs(px - m.rx) >= Math.abs(py - m.ry)
          ? [
              [m.rx + stepX, m.ry],
              [m.rx, m.ry + stepY],
            ]
          : [
              [m.rx, m.ry + stepY],
              [m.rx + stepX, m.ry],
            ];
      for (const [nx, ny] of tryMoves) {
        if (nx === m.rx && ny === m.ry) continue;
        if (nx === px && ny === py) continue;
        if (isNearTownGate(nx, ny) || isNearEmberfallCity(nx, ny)) continue;
        if (canOverworldMonsterStepTo(nx, ny) && !this.overworldMonsterAt(nx, ny)) {
          m.rx = nx;
          m.ry = ny;
          break;
        }
      }
    }
  }

  public activateTownBuilding(id: TownLocationId): void {
    this.townLocation = id;
    if (id === 'gate') {
      this.returnScreen = 'town';
      this.mapCursor = 0;
      this.mapConfirmLeave = false;
      this.mapConfirmReset = false;
      this.screen = 'mapSelect';
      this.queueSound('select');
      return;
    }
    if (id === 'blacksmith') {
      this.townSubMode = 'blacksmith';
      this.shopMode = 'buy';
      this.shopCursor = 0;
      this.buildBlacksmithStock();
      this.townNotice = 'Blacksmith: Gear forged for your tier.';
      this.queueSound('door');
      return;
    }
    if (id === 'alchemist') {
      this.townSubMode = 'alchemist';
      this.shopMode = 'buy';
      this.shopCursor = 0;
      this.buildAlchemistStock();
      this.townNotice = 'Alchemist: Potions & tonics ready.';
      this.queueSound('door');
      return;
    }
    if (id === 'inn') {
      this.townSubMode = 'inn';
      this.innCursor = 0;
      this.townNotice = 'Hearth Inn: Warm beds & fresh ink.';
      this.queueSound('door');
      return;
    }
    if (id === 'guild') {
      this.townSubMode = 'guild';
      this.guildCursor = 0;
      this.townNotice = 'Guild Board: Claim bounties!';
      this.queueSound('door');
      return;
    }
  }

  private exitTownBuilding(): void {
    const bld = TOWN_BUILDINGS.find((b) => b.id === this.townLocation);
    if (bld) {
      this.townPos = { ...bld.exitStandPos };
    }
    this.townSubMode = 'menu';
    this.townLocation = 'square';
    this.queueSound('door');
  }

  private buildBlacksmithStock(): void {
    const tier = Math.max(1, Math.min(8, 1 + Math.floor(this.level / 5)));
    this.shopStock = [];
    for (let t = Math.max(1, tier - 1); t <= Math.min(8, tier + 1); t++) {
      const w = generateGear(t, 'weapon', () => 0.4);
      const a = generateGear(t, 'armor', () => 0.4);
      this.shopStock.push({ item: w, price: w.value });
      this.shopStock.push({ item: a, price: a.value });
    }
  }

  private buildAlchemistStock(): void {
    this.shopStock = [
      { item: createPotionItem('pot_small'), price: POTION_DEFS.pot_small.price },
      { item: createPotionItem('pot_med'), price: POTION_DEFS.pot_med.price },
      { item: createPotionItem('pot_large'), price: POTION_DEFS.pot_large.price },
      { item: createPotionItem('pot_ep'), price: POTION_DEFS.pot_ep.price },
    ];
  }

  private updateShop(input: InputState): void {
    if (isActionJustPressed(input, 'SHOP', 'closeShop')) {
      this.exitTownBuilding();
      return;
    }

    if (isActionJustPressed(input, 'SHOP', 'toggleMode')) {
      this.shopMode = this.shopMode === 'buy' ? 'sell' : 'buy';
      this.shopCursor = 0;
      this.queueSound('menuMove');
      return;
    }

    if (isActionJustPressed(input, 'SHOP', 'sellModeOrSell')) {
      if (this.shopMode !== 'sell') {
        this.shopMode = 'sell';
        this.shopCursor = 0;
        this.queueSound('menuMove');
        return;
      }
      this.sellSelectedItem();
      return;
    }

    const listLen = this.shopMode === 'buy' ? this.shopStock.length : this.inventory.length;
    if (listLen > 0) {
      if (isActionJustPressed(input, 'SHOP', 'selectPrev')) {
        this.shopCursor = (this.shopCursor + listLen - 1) % listLen;
        this.queueSound('menuMove');
        return;
      }
      if (isActionJustPressed(input, 'SHOP', 'selectNext')) {
        this.shopCursor = (this.shopCursor + 1) % listLen;
        this.queueSound('menuMove');
        return;
      }
    }

    if (isActionJustPressed(input, 'SHOP', 'trade')) {
      if (this.shopMode === 'buy') {
        const entry = this.shopStock[this.shopCursor];
        if (!entry) return;
        if (this.gold < entry.price) {
          this.townNotice = 'Not enough Gold!';
          this.queueSound('blocked');
          return;
        }
        if (this.inventory.length >= this.maxInventoryCapacity) {
          this.townNotice = 'Pack is full!';
          this.queueSound('blocked');
          return;
        }
        this.gold -= entry.price;
        this.inventory.push({ ...entry.item });
        this.townNotice = `Bought ${entry.item.name}!`;
        this.addLog(`Bought ${entry.item.name} (-${entry.price}G).`);
        this.queueSound('pickup');
      } else {
        this.sellSelectedItem();
      }
    }
  }

  private sellSelectedItem(): void {
    const item = this.inventory[this.shopCursor];
    if (!item) return;
    this.inventory.splice(this.shopCursor, 1);
    const val = getItemSellValue(item);
    this.gold += val;
    this.townNotice = `Sold ${item.name} (+${val}G).`;
    this.addLog(`Sold ${item.name} (+${val}G).`);
    this.shopCursor = Math.max(0, Math.min(this.shopCursor, this.inventory.length - 1));
    this.queueSound('pickup');
  }

  private updateInn(input: InputState): void {
    if (isActionJustPressed(input, 'INN', 'closeInn')) {
      this.exitTownBuilding();
      return;
    }

    if (isActionJustPressed(input, 'INN', 'selectPrev')) {
      this.innCursor = (this.innCursor + 2) % 3;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'INN', 'selectNext')) {
      this.innCursor = (this.innCursor + 1) % 3;
      this.queueSound('menuMove');
      return;
    }

    if (!isActionJustPressed(input, 'INN', 'confirm')) {
      return;
    }

    const pick = this.innCursor;
    if (pick === 0) {
      const fee = GAME2_CONFIG.innFeeFor(this.level);
      if (this.gold < fee) {
        this.townNotice = `Need ${fee}G to rest.`;
        this.queueSound('blocked');
        return;
      }
      this.gold -= fee;
      this.hp = this.maxHp;
      this.ep = this.maxEp;
      this.poisonTurns = 0;
      this.burnTurns = 0;
      this.slowTurns = 0;
      this.autosave(true);
      this.townNotice = 'Rested & Saved at Hearth Inn!';
      this.addLog(`Rested at Hearth Inn (-${fee}G).`);
      this.queueSound('victory');
    } else if (pick === 1) {
      this.charCreateMode = 'restyle';
      this.charCreateField = 0;
      this.charCreateNameDraft = this.heroName;
      this.charCreateSymbolIdx = Math.max(0, PLAYER_SYMBOLS.indexOf(this.playerSymbol));
      this.charCreateColorIdx = Math.max(
        0,
        PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === this.playerColorId)
      );
      this.screen = 'charCreate';
      this.queueSound('select');
    } else if (pick === 2) {
      this.exitTownBuilding();
    }
  }

  private updateGuild(input: InputState): void {
    if (isActionJustPressed(input, 'GUILD', 'closeGuild')) {
      this.exitTownBuilding();
      return;
    }

    const cats: Array<'all' | 'kill' | 'collect' | 'explore' | 'boss'> = [
      'all',
      'kill',
      'collect',
      'explore',
      'boss',
    ];
    if (isActionJustPressed(input, 'GUILD', 'prevCategory')) {
      const idx = cats.indexOf(this.guildCategory);
      this.guildCategory = cats[(idx + cats.length - 1) % cats.length]!;
      this.guildCursor = 0;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'GUILD', 'nextCategory')) {
      const idx = cats.indexOf(this.guildCategory);
      this.guildCategory = cats[(idx + 1) % cats.length]!;
      this.guildCursor = 0;
      this.queueSound('menuMove');
      return;
    }

    const list = this.getAllGuildQuests(this.guildCategory);
    if (list.length > 0) {
      if (isActionJustPressed(input, 'GUILD', 'selectPrev')) {
        this.guildCursor = (this.guildCursor + list.length - 1) % list.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'GUILD', 'selectNext')) {
        this.guildCursor = (this.guildCursor + 1) % list.length;
        this.queueSound('menuMove');
      } else if (isActionJustPressed(input, 'GUILD', 'acceptOrClaim')) {
        const entry = list[this.guildCursor];
        if (!entry) return;
        if (entry.kind === 'turnin') {
          this.turnInQuest(entry.def.id);
        } else if (entry.kind === 'available') {
          if (this.acceptQuest(entry.def.id)) {
            const hab = getQuestHabitatInfo(this.overworldMonsters, entry.def);
            this.townNotice =
              entry.def.kind === 'kill' || entry.def.kind === 'boss'
                ? `Accepted: ${entry.def.title} (${hab.shortLabel})`
                : `Accepted: ${entry.def.title}`;
            this.queueSound('select');
          } else {
            this.townNotice = 'Quest log full!';
            this.queueSound('blocked');
          }
        }
      }
    }
  }

  public getAllGuildQuests(
    category: 'all' | 'kill' | 'collect' | 'explore' | 'boss' = 'all'
  ): GuildQuestView[] {
    const out: GuildQuestView[] = [];
    for (const def of QUESTS_CONFIG) {
      if (category !== 'all' && def.kind !== category) continue;
      if (this.completedQuestIds.includes(def.id)) continue;

      const active = this.activeQuests.find((a) => a.questId === def.id);
      if (active) {
        out.push({
          kind: active.completed ? 'turnin' : 'active',
          def,
          rec: active,
        });
        continue;
      }

      if (def.mapId !== 'emberfall_region') {
        const mapCfg = MAPS_CONFIG.find((m) => m.id === def.mapId);
        if (mapCfg && !this.isMapUnlocked(mapCfg)) continue;
      }
      if (def.requiresPriorBoss && def.mapId !== 'emberfall_region') {
        const mIdx = MAPS_CONFIG.findIndex((m) => m.id === def.mapId);
        if (mIdx > 0 && !this.defeatedBossMapIds.includes(MAPS_CONFIG[mIdx - 1]!.id)) {
          continue;
        }
      }
      out.push({ kind: 'available', def });
    }
    return out;
  }

  public acceptQuest(questId: string): boolean {
    if (this.activeQuests.length >= GAME2_CONFIG.maxActiveQuests) return false;
    if (this.activeQuests.some((q) => q.questId === questId)) return false;
    if (this.completedQuestIds.includes(questId)) return false;
    const def = QUESTS_CONFIG.find((q) => q.id === questId);
    if (!def) return false;
    this.activeQuests.push({
      questId,
      progress: 0,
      completed: false,
      turnedIn: false,
    });
    this.focusedQuestId = questId;
    if (def.kind === 'kill' || def.kind === 'boss' || (def.kind === 'collect' && def.targetId.includes('pelt'))) {
      const hab = getQuestHabitatInfo(this.overworldMonsters, def);
      this.addLog(`Accepted: ${def.title} (${hab.label})`);
    } else {
      this.addLog(`Accepted quest: ${def.title}`);
    }
    return true;
  }

  private turnInQuest(questId: string): void {
    const idx = this.activeQuests.findIndex((q) => q.questId === questId && q.completed);
    if (idx < 0) return;
    const def = QUESTS_CONFIG.find((q) => q.id === questId);
    if (!def) return;

    this.activeQuests.splice(idx, 1);
    if (this.focusedQuestId === questId) {
      this.focusedQuestId = this.activeQuests[0]?.questId ?? null;
    }
    this.completedQuestIds.push(questId);
    this.gold += def.rewardGold;
    this.addLog(`Completed ${def.title}! +${def.rewardGold}G +${def.rewardExp} EXP`);
    this.townNotice = `Reward claimed: +${def.rewardGold}G!`;

    if (def.rewardGearSlot && this.inventory.length < this.maxInventoryCapacity) {
      const mapCfg = MAPS_CONFIG.find((m) => m.id === def.mapId);
      const tier = mapCfg ? mapCfg.lootTier : 1;
      const gear = generateGear(tier, def.rewardGearSlot);
      this.inventory.push(gear);
      this.addLog(`Received reward: ${gear.name}!`);
    }

    this.grantExp(def.rewardExp);
    this.autosave(true);
    this.queueSound('victory');
    this.guildCursor = Math.max(0, this.guildCursor - 1);
  }

  private advanceQuestProgress(
    kind: 'kill' | 'collect' | 'explore' | 'boss',
    targetId: string,
    amount = 1,
    mapIdFilter?: string
  ): void {
    for (const aq of this.activeQuests) {
      if (aq.completed) continue;
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      if (!def || def.kind !== kind) continue;
      if (mapIdFilter && def.mapId !== mapIdFilter && def.mapId !== 'emberfall_region') continue;
      if (def.targetId === targetId || (kind === 'collect' && targetId === 'quest_item' && def.targetId === 'quest_item')) {
        aq.progress = Math.min(def.targetCount, aq.progress + amount);
        if (aq.progress >= def.targetCount) {
          aq.completed = true;
          this.addLog(`Quest Ready: ${def.title}!`);
        }
      }
    }
  }

  // ==================== DUNGEON & COMBAT ====================

  public isMapUnlocked(mapCfg: MapConfig): boolean {
    if (mapCfg.index === 0) return true;
    return this.level >= mapCfg.reqLevel || this.highestMapIndex >= mapCfg.index;
  }

  public getReadyTurnInQuestsForMap(mapId: string): QuestProgressRecord[] {
    return this.activeQuests.filter((aq) => {
      if (!aq.completed) return false;
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      return def?.mapId === mapId;
    });
  }

  public getAvailableQuestsForMap(mapId: string): typeof QUESTS_CONFIG[number][] {
    return QUESTS_CONFIG.filter(
      (q) =>
        q.mapId === mapId &&
        !this.completedQuestIds.includes(q.id) &&
        !this.activeQuests.some((a) => a.questId === q.id)
    );
  }

  private ensureFloorState(mapIndex: number, floor: number): FloorState {
    const mapCfg = MAPS_CONFIG[mapIndex] ?? MAPS_CONFIG[0]!;
    const key = this.floorKey(mapCfg.id, floor);
    const existing = this.floorStates[key];
    if (existing) return existing;

    const placeQuestItems = this.activeQuests.some((aq) => {
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      return def?.mapId === mapCfg.id && def.kind === 'collect';
    });
    const fl = generateFloorState(
      mapCfg,
      floor,
      this.visitSeed + mapIndex * 31 + floor,
      placeQuestItems,
      Math.max(mapCfg.reqLevel, this.level)
    );
    this.floorStates[key] = fl;
    return fl;
  }

  public enterDungeonMap(mapIndex: number, floor = 1, keepState = true): void {
    const clampedIdx = Math.max(0, Math.min(MAPS_CONFIG.length - 1, mapIndex));
    const mapCfg = MAPS_CONFIG[clampedIdx]!;
    if (!keepState) {
      const prefix = `${mapCfg.id}:`;
      for (const k of Object.keys(this.floorStates)) {
        if (k.startsWith(prefix)) delete this.floorStates[k];
      }
    }

    this.currentMapIndex = clampedIdx;
    this.currentFloor = Math.max(1, Math.min(GAME2_CONFIG.floorsPerMap, floor));
    this.highestMapIndex = Math.max(this.highestMapIndex, clampedIdx);

    const fl = this.ensureFloorState(clampedIdx, this.currentFloor);
    this.playerPos = { ...fl.spawnUp };
    this.floorHasKey = fl.hasKey;
    this.processDungeonRespawns();
    this.screen = 'dungeon';
    this.returnScreen = 'dungeon';
    this.skillMenuOpen = false;
    this.walkCooldown = 0;
    this.wasForwardHeld = false;
    this.forwardCooldownInForest = false;
    this.dyingMonsters = [];
    this.revealAroundPlayer(fl);
    this.updateRoomName(fl);
    this.currentAreaName = this.resolveCurrentAreaName();
    this.addLog(`Entered ${mapCfg.name} FL.${this.currentFloor}.`);
    this.autosave(true);
    this.queueSound('door');
  }

  public enterFloor(floor: number, dir: 'up' | 'down'): void {
    const cur = this.activeFloor;
    if (cur) {
      cur.hasKey = this.floorHasKey;
    }
    const targetFloor = Math.max(1, Math.min(GAME2_CONFIG.floorsPerMap, floor));
    this.currentFloor = targetFloor;
    const fl = this.ensureFloorState(this.currentMapIndex, targetFloor);
    const landPos = dir === 'up' ? fl.stairsUpPos ?? fl.spawnUp : fl.stairsDownPos ?? fl.spawnUp;
    this.playerPos = {
      x: landPos.x,
      y: landPos.y,
      facing: chooseFacingOpen(fl.tiles, landPos.x, landPos.y),
    };
    this.floorHasKey = fl.hasKey;
    this.processDungeonRespawns();
    this.walkCooldown = 0;
    this.wasForwardHeld = false;
    this.forwardCooldownInForest = false;
    this.dyingMonsters = [];
    this.revealAroundPlayer(fl);
    this.updateRoomName(fl);
    this.currentAreaName = this.resolveCurrentAreaName();
    this.addLog(`Reached ${this.currentMapConfig.name} FL.${targetFloor}.`);
    this.autosave(true);
    this.queueSound('door');
  }

  private returnToTownViaPortal(): void {
    if (this.activeFloor) {
      this.activeFloor.hasKey = this.floorHasKey;
    }
    this.screen = 'town';
    this.returnScreen = 'town';
    this.townSubMode = 'menu';
    this.townLocation = 'square';
    this.townPos = { ...TOWN_SPAWN_POS };
    this.lastOverworldZone = 'town';
    this.walkCooldown = 0;
    this.wasForwardHeld = false;
    this.forwardCooldownInForest = false;
    this.currentAreaName = 'EMBERFALL SQUARE';
    this.townNotice = 'Returned to Emberfall via Portal.';
    this.addLog('Returned to Emberfall Town.');
    this.processOverworldRespawns();
    this.markOverworldExploredAroundHero();
    this.autosave(true);
    this.queueSound('door');
  }

  private exitDungeonToOverworldOrTown(): void {
    if (this.activeFloor) {
      this.activeFloor.hasKey = this.floorHasKey;
    }
    if (this.overworldExitPos) {
      this.townPos = {
        x: this.overworldExitPos.x - TOWN_ORIGIN_X,
        y: this.overworldExitPos.y - TOWN_ORIGIN_Y,
        facing: this.overworldExitPos.facing,
      };
      this.screen = 'town';
      this.returnScreen = 'town';
      this.townSubMode = 'menu';
      const rx = this.overworldExitPos.x;
      const ry = this.overworldExitPos.y;
      this.lastOverworldZone = isInsideEmberfallTown(this.townPos.x, this.townPos.y)
        ? 'town'
        : getOverworldZoneAt(rx, ry);
      this.currentAreaName = this.resolveCurrentAreaName();
      this.processOverworldRespawns();
      this.markOverworldExploredAroundHero();
      this.autosave(true);
      this.queueSound('door');
    } else {
      this.returnToTownViaPortal();
    }
  }

  public monsterAt(x: number, y: number): MonsterInstance | null {
    const fl = this.activeFloor;
    if (!fl) return null;
    return fl.monsters.find((m) => !m.dead && m.hp > 0 && m.x === x && m.y === y) ?? null;
  }

  public dyingMonsterAt(x: number, y: number): DyingMonsterPose | null {
    return this.dyingMonsters.find((d) => d.x === x && d.y === y) ?? null;
  }

  private isInActiveFight(): boolean {
    if (this.screen === 'dungeon') {
      const fl = this.activeFloor;
      if (!fl) return false;
      return fl.monsters.some(
        (m) =>
          !m.dead &&
          m.hp > 0 &&
          (m.awake || Math.abs(m.x - this.playerPos.x) + Math.abs(m.y - this.playerPos.y) <= 2)
      );
    }
    if (this.screen === 'town') {
      const { x: rx, y: ry } = townToRegionCoords(this.townPos.x, this.townPos.y);
      return this.overworldMonsters.some(
        (m) =>
          !m.dead &&
          m.hp > 0 &&
          (m.awake || Math.abs(m.rx - rx) + Math.abs(m.ry - ry) <= 2)
      );
    }
    return false;
  }

  private updateDungeon(input: InputState): void {
    if (this.skillTargetState) {
      this.updateSkillTargetPicker(input);
      return;
    }

    if (this.skillMenuOpen) {
      this.updateSkillMenu(input);
      return;
    }

    const ctx: InputContext = this.isInActiveFight() ? 'BATTLE' : 'EXPLORE';

    if (isActionJustPressed(input, ctx, 'toggleLayout')) {
      this.layoutMode = this.layoutMode === 'mapMain' ? 'viewMain' : 'mapMain';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openFullMap')) {
      this.returnScreen = 'dungeon';
      this.screen = 'fullMap';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openChar')) {
      this.returnScreen = 'dungeon';
      this.charCursor = 0;
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
      this.screen = 'charScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openInv')) {
      this.returnScreen = 'dungeon';
      this.invFocus = 'bag';
      this.invCursor = Math.max(0, Math.min(this.invCursor, Math.max(0, this.inventory.length - 1)));
      this.screen = 'invScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openJournal')) {
      this.returnScreen = 'dungeon';
      this.journalCursor = 0;
      this.screen = 'journalScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openMapSelect')) {
      this.returnScreen = 'dungeon';
      this.mapCursor = this.currentMapIndex + 1;
      this.mapConfirmLeave = false;
      this.mapConfirmReset = false;
      this.screen = 'mapSelect';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openHelp')) {
      this.returnScreen = 'dungeon';
      this.debugHoldOpenedHelp = true;
      this.screen = 'helpScreen';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'townPortal')) {
      this.portalTimer = 0.45;
      this.addLog('Opening Town Portal...');
      this.queueSound('select');
      return;
    }
    if (isActionJustPressed(input, ctx, 'openSkills')) {
      this.skillMenuOpen = true;
      this.skillCursor = 0;
      this.skillMenuNotice = '';
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, ctx, 'flee')) {
      this.attemptDungeonFlee();
      return;
    }

    const qsEvent = getQuickSlotKeyEvent(input);
    if (qsEvent && !qsEvent.shift) {
      this.useQuickSlot(qsEvent.slotIndex);
      return;
    }

    const forwardActive =
      isActionJustPressed(input, ctx, 'moveForward') || isActionHeld(input, ctx, 'moveForward');
    if (isActionJustPressed(input, ctx, 'turnLeft')) {
      this.playerPos.facing = ((this.playerPos.facing + 3) % 4) as Facing;
      this.transition = { active: true, kind: 'turnLeft', progress: 0 };
      this.queueSound('turn');
      if (!forwardActive) return;
    } else if (isActionJustPressed(input, ctx, 'turnRight')) {
      this.playerPos.facing = ((this.playerPos.facing + 1) % 4) as Facing;
      this.transition = { active: true, kind: 'turnRight', progress: 0 };
      this.queueSound('turn');
      if (!forwardActive) return;
    }

    if (isActionJustPressed(input, ctx, 'attack')) {
      const fx = this.playerPos.x + DX[this.playerPos.facing]!;
      const fy = this.playerPos.y + DY[this.playerPos.facing]!;
      const foe = this.monsterAt(fx, fy);
      if (foe) {
        this.attackDungeonMonster(foe, 1);
      } else {
        this.queueSound('blocked');
      }
      return;
    }

    if (isActionJustPressed(input, ctx, 'interact')) {
      const fl = this.activeFloor;
      if (!fl) return;
      const curTile = fl.tiles[this.playerPos.y]?.[this.playerPos.x];
      if (curTile === '>') {
        if (this.currentFloor < GAME2_CONFIG.floorsPerMap) {
          this.enterFloor(this.currentFloor + 1, 'up');
        }
        return;
      }
      if (curTile === '<') {
        if (this.currentFloor > 1) {
          this.enterFloor(this.currentFloor - 1, 'down');
        } else {
          this.exitDungeonToOverworldOrTown();
        }
        return;
      }
      const fx = this.playerPos.x + DX[this.playerPos.facing]!;
      const fy = this.playerPos.y + DY[this.playerPos.facing]!;
      const foe = this.monsterAt(fx, fy);
      if (foe) {
        this.attackDungeonMonster(foe, 1);
      }
      return;
    }

    let stepDir: Facing | null = null;
    let transKind: TransitionState['kind'] = 'forward';
    const upPressed = isActionJustPressed(input, ctx, 'moveForward');
    const upHeld = isActionHeld(input, ctx, 'moveForward');
    const freshTap = upPressed && !this.wasForwardHeld;
    if (upPressed || upHeld) {
      this.wasForwardHeld = true;
      if (this.walkCooldown <= 0 || freshTap) {
        stepDir = this.playerPos.facing;
        transKind = 'forward';
      }
    } else if (isActionJustPressed(input, ctx, 'moveBack')) {
      stepDir = ((this.playerPos.facing + 2) % 4) as Facing;
      transKind = 'back';
    } else if (isActionJustPressed(input, ctx, 'strafeLeft')) {
      stepDir = ((this.playerPos.facing + 3) % 4) as Facing;
      transKind = 'strafeLeft';
    } else if (isActionJustPressed(input, ctx, 'strafeRight')) {
      stepDir = ((this.playerPos.facing + 1) % 4) as Facing;
      transKind = 'strafeRight';
    }

    if (stepDir !== null) {
      this.tryStepInDungeon(stepDir, transKind);
    }
  }

  private updateSkillMenu(input: InputState): void {
    if (isActionJustPressed(input, 'SKILL_MENU', 'closeSkills')) {
      this.skillMenuOpen = false;
      this.skillMenuNotice = '';
      this.queueSound('menuMove');
      return;
    }

    const total = ALL_ABILITIES.length;
    if (total === 0) return;

    if (isActionJustPressed(input, 'SKILL_MENU', 'selectPrev')) {
      this.skillCursor = (this.skillCursor + total - 1) % total;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'SKILL_MENU', 'selectNext')) {
      this.skillCursor = (this.skillCursor + 1) % total;
      this.queueSound('menuMove');
      return;
    }

    const selected = ALL_ABILITIES[this.skillCursor] ?? ALL_ABILITIES[0]!;

    const qsEvent = getQuickSlotKeyEvent(input);
    if (qsEvent && qsEvent.shift) {
      this.assignQuickSlotSkill(qsEvent.slotIndex, selected);
      return;
    }

    if (isActionJustPressed(input, 'SKILL_MENU', 'clearQuickSlot')) {
      const idx = this.quickSlots.findIndex((v, i) => i >= 5 && i <= 8 && v === selected.id);
      if (idx >= 0) {
        this.clearQuickSlot(idx);
      } else {
        this.skillMenuNotice = `${selected.name} is not assigned to a quick slot.`;
        this.queueSound('blocked');
      }
      return;
    }

    if (isActionJustPressed(input, 'SKILL_MENU', 'useSkill')) {
      this.triggerSkillOrSpell(selected.id, true);
    }
  }

  public assignQuickSlotWeapon(
    slotIndex: number,
    item: Extract<InventoryItem, { kind: 'gear' }>
  ): boolean {
    if (item.slot !== 'weapon') {
      this.queueSound('blocked');
      return false;
    }
    if (slotIndex < 0 || slotIndex > 2) {
      const msg = slotIndex <= 4 ? 'SLOTS 4-5 ARE FOR POTIONS' : 'SLOTS 6-9 ARE FOR SKILLS';
      this.addLog(msg);
      this.queueSound('blocked');
      return false;
    }
    for (let i = 0; i <= 2; i++) {
      if (this.quickSlots[i] === item.uid) {
        this.quickSlots[i] = null;
        this.quickSlotLabels[i] = null;
      }
    }
    this.quickSlots[slotIndex] = item.uid;
    this.quickSlotLabels[slotIndex] = getWeaponShortTag(item.name);
    this.addLog(`Assigned ${item.name} to Slot ${slotIndex + 1}.`);
    this.queueSound('select');
    this.autosave(true);
    return true;
  }

  public assignQuickSlotPotion(
    slotIndex: number,
    item: Extract<InventoryItem, { kind: 'potion' }>
  ): boolean {
    if (slotIndex < 3 || slotIndex > 4) {
      const msg = slotIndex <= 2 ? 'SLOTS 1-3 ARE FOR WEAPONS' : 'SLOTS 6-9 ARE FOR SKILLS';
      this.addLog(msg);
      this.queueSound('blocked');
      return false;
    }
    for (let i = 3; i <= 4; i++) {
      if (this.quickSlots[i] === item.potionId) {
        this.quickSlots[i] = null;
        this.quickSlotLabels[i] = null;
      }
    }
    this.quickSlots[slotIndex] = item.potionId;
    this.quickSlotLabels[slotIndex] = null;
    this.addLog(`Assigned ${item.name} to Slot ${slotIndex + 1}.`);
    this.queueSound('select');
    this.autosave(true);
    return true;
  }

  public assignQuickSlotSkill(slotIndex: number, ab: SkillDef): boolean {
    if (slotIndex < 5 || slotIndex > 8) {
      const msg = slotIndex <= 2 ? 'SLOTS 1-3 ARE FOR WEAPONS' : 'SLOTS 4-5 ARE FOR POTIONS';
      this.skillMenuNotice = msg;
      this.addLog(msg);
      this.queueSound('blocked');
      return false;
    }
    for (let i = 5; i <= 8; i++) {
      if (this.quickSlots[i] === ab.id) {
        this.quickSlots[i] = null;
        this.quickSlotLabels[i] = null;
      }
    }
    this.quickSlots[slotIndex] = ab.id;
    this.quickSlotLabels[slotIndex] = null;
    const msg = `Assigned ${ab.name} to Slot ${slotIndex + 1}.`;
    this.skillMenuNotice = msg;
    this.addLog(msg);
    this.queueSound('select');
    this.autosave(true);
    return true;
  }

  public clearQuickSlot(slotIndex: number): void {
    if (slotIndex < 0 || slotIndex >= QUICK_SLOT_COUNT) return;
    this.quickSlots[slotIndex] = null;
    this.quickSlotLabels[slotIndex] = null;
    const msg = `Cleared Quick Slot ${slotIndex + 1}.`;
    this.skillMenuNotice = msg;
    this.addLog(msg);
    this.queueSound('menuMove');
    this.autosave(true);
  }

  public getQuickSlotPotionCount(potionId: string): number {
    let count = 0;
    for (const it of this.inventory) {
      if (it.kind === 'potion' && it.potionId === potionId) {
        count++;
      }
    }
    return count;
  }

  public useQuickSlot(slotIndex: number): void {
    const id = this.quickSlots[slotIndex];
    if (!id) {
      this.addLog(`Slot ${slotIndex + 1} is empty.`);
      this.queueSound('blocked');
      return;
    }

    if (slotIndex <= 2) {
      if (this.equipped.weapon?.uid === id) {
        this.addLog(`${this.equipped.weapon.name} already equipped.`);
        return;
      }
      const bagIdx = this.inventory.findIndex(
        (it) => it.kind === 'gear' && it.slot === 'weapon' && it.uid === id
      );
      if (bagIdx < 0) {
        this.addLog('Assigned weapon not in pack.');
        this.queueSound('blocked');
        return;
      }
      const ok = this.useOrEquipInventoryItem(bagIdx);
      if (ok && this.isInActiveFight()) {
        if (this.screen === 'dungeon') {
          this.stepDungeonMonsters();
        } else if (this.screen === 'town') {
          this.stepOverworldMonsters();
        }
      }
      return;
    }

    if (slotIndex <= 4) {
      const bagIdx = this.inventory.findIndex(
        (it) => it.kind === 'potion' && it.potionId === id
      );
      if (bagIdx < 0) {
        const pName = POTION_DEFS[id as PotionId]?.name ?? 'Potion';
        this.addLog(`Out of ${pName}!`);
        this.queueSound('blocked');
        return;
      }
      const ok = this.useOrEquipInventoryItem(bagIdx);
      if (ok) {
        if (this.screen === 'dungeon') {
          this.stepDungeonMonsters();
        } else if (this.screen === 'town' && this.isInActiveFight()) {
          this.stepOverworldMonsters();
        }
      }
      return;
    }

    this.triggerSkillOrSpell(id, false);
  }

  private getAdjacentSkillTargets(): SkillTargetCandidate[] {
    const candidates: SkillTargetCandidate[] = [];
    if (this.screen === 'dungeon') {
      const fl = this.activeFloor;
      if (!fl) return candidates;
      const facing = this.playerPos.facing;
      const order: Facing[] = [
        facing,
        ((facing + 1) % 4) as Facing,
        ((facing + 3) % 4) as Facing,
        ((facing + 2) % 4) as Facing,
      ];
      for (const dir of order) {
        const nx = this.playerPos.x + DX[dir]!;
        const ny = this.playerPos.y + DY[dir]!;
        const foe = this.monsterAt(nx, ny);
        if (foe) {
          candidates.push({
            kind: 'dungeon',
            uid: foe.uid,
            name: foe.def.name,
            hp: foe.hp,
            maxHp: foe.maxHp,
            x: foe.x,
            y: foe.y,
            facingTo: dir,
          });
        }
      }
    } else if (this.screen === 'town') {
      const facing = this.townPos.facing;
      const order: Facing[] = [
        facing,
        ((facing + 1) % 4) as Facing,
        ((facing + 3) % 4) as Facing,
        ((facing + 2) % 4) as Facing,
      ];
      for (const dir of order) {
        const nx = this.townPos.x + DX[dir]!;
        const ny = this.townPos.y + DY[dir]!;
        const foe = this.overworldMonsterAtTownPos(nx, ny);
        if (foe) {
          candidates.push({
            kind: 'overworld',
            uid: foe.uid,
            name: foe.def.name,
            hp: foe.hp,
            maxHp: foe.maxHp,
            x: foe.rx,
            y: foe.ry,
            facingTo: dir,
          });
        }
      }
    }
    return candidates;
  }

  private triggerSkillOrSpell(skillId: string, fromMenu: boolean): void {
    const ab = getAbilityById(skillId);
    if (!ab) {
      this.addLog('Unknown skill.');
      this.queueSound('blocked');
      return;
    }
    if (this.level < ab.unlockLevel) {
      const msg = `${ab.name} unlocks at LV ${ab.unlockLevel}.`;
      if (fromMenu) this.skillMenuNotice = msg;
      this.addLog(msg);
      this.queueSound('blocked');
      return;
    }
    if (this.ep < ab.epCost) {
      const msg = `Not enough EP for ${ab.name}!`;
      if (fromMenu) this.skillMenuNotice = msg;
      this.addLog(msg);
      this.queueSound('blocked');
      return;
    }

    if (ab.requiresTarget) {
      const candidates = this.getAdjacentSkillTargets();
      if (candidates.length === 0) {
        const msg = 'No adjacent enemy to strike!';
        if (fromMenu) this.skillMenuNotice = msg;
        this.addLog(msg);
        this.queueSound('blocked');
        return;
      }
      if (candidates.length === 1) {
        this.skillMenuOpen = false;
        this.skillMenuNotice = '';
        this.executeSkillOnTarget(ab, candidates[0]!);
        return;
      }
      this.skillMenuOpen = false;
      this.skillMenuNotice = '';
      this.skillTargetState = {
        skillId: ab.id,
        targets: candidates,
        cursor: 0,
      };
      this.queueSound('menuMove');
      return;
    }

    this.skillMenuOpen = false;
    this.skillMenuNotice = '';
    if (ab.id === 'heal') {
      this.ep -= ab.epCost;
      const baseHeal = Math.round(this.maxHp * 0.3 + this.spellPower * 1.5);
      const healAmt = Math.max(10, Math.round(baseHeal * this.characterPath.healPowerMult));
      this.hp = Math.min(this.maxHp, this.hp + healAmt);
      this.addLog(`Cast HEAL (+${healAmt} HP).`);
      this.queueSound('pickup');
      if (this.screen === 'dungeon') {
        this.stepDungeonMonsters();
      } else if (this.screen === 'town' && this.isInActiveFight()) {
        this.stepOverworldMonsters();
      }
    } else if (ab.id === 'guard') {
      this.ep -= ab.epCost;
      this.guardTurns = GAME2_CONFIG.guardDurationTurns;
      this.addLog('Raised GUARD stance!');
      this.queueSound('select');
      if (this.screen === 'dungeon') {
        this.stepDungeonMonsters();
      } else if (this.screen === 'town' && this.isInActiveFight()) {
        this.stepOverworldMonsters();
      }
    }
  }

  private updateSkillTargetPicker(input: InputState): void {
    const state = this.skillTargetState;
    if (!state || state.targets.length === 0) {
      this.skillTargetState = null;
      return;
    }
    if (isActionJustPressed(input, 'BATTLE_TARGET', 'cancelTarget')) {
      this.skillTargetState = null;
      this.addLog('Cancelled target selection.');
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'BATTLE_TARGET', 'targetPrev')) {
      state.cursor = (state.cursor + state.targets.length - 1) % state.targets.length;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'BATTLE_TARGET', 'targetNext')) {
      state.cursor = (state.cursor + 1) % state.targets.length;
      this.queueSound('menuMove');
      return;
    }
    if (isActionJustPressed(input, 'BATTLE_TARGET', 'confirmTarget')) {
      const target = state.targets[state.cursor];
      const ab = getAbilityById(state.skillId);
      this.skillTargetState = null;
      if (ab && target) {
        this.executeSkillOnTarget(ab, target);
      }
    }
  }

  private executeSkillOnTarget(ab: SkillDef, target: SkillTargetCandidate): void {
    if (this.ep < ab.epCost) {
      this.addLog(`Not enough EP for ${ab.name}!`);
      this.queueSound('blocked');
      return;
    }
    if (this.screen === 'dungeon') {
      this.playerPos.facing = target.facingTo;
    } else if (this.screen === 'town') {
      this.townPos.facing = target.facingTo;
    }
    this.ep -= ab.epCost;
    if (ab.id === 'power_strike') {
      if (target.kind === 'dungeon') {
        const foe = this.activeFloor?.monsters.find(
          (m) => m.uid === target.uid && !m.dead && m.hp > 0
        );
        if (foe) {
          this.attackDungeonMonster(
            foe,
            GAME2_CONFIG.powerStrikeMultiplier,
            GAME2_CONFIG.powerStrikeFlatBonus
          );
          return;
        }
      } else {
        const foe = this.overworldMonsters.find(
          (m) => m.uid === target.uid && !m.dead && m.hp > 0
        );
        if (foe) {
          this.attackOverworldMonster(
            foe,
            GAME2_CONFIG.powerStrikeMultiplier,
            GAME2_CONFIG.powerStrikeFlatBonus
          );
          return;
        }
      }
    }
    this.addLog('Target is no longer in range.');
    this.queueSound('blocked');
  }

  private tryStepInDungeon(dir: Facing, transKind: TransitionState['kind']): void {
    const fl = this.activeFloor;
    if (!fl) return;
    const nx = this.playerPos.x + DX[dir]!;
    const ny = this.playerPos.y + DY[dir]!;
    if (ny < 0 || ny >= fl.height || nx < 0 || nx >= fl.width) {
      this.walkCooldown = 0.22;
      this.queueSound('blocked');
      return;
    }

    const foe = this.monsterAt(nx, ny);
    if (foe) {
      this.walkCooldown = 0.28;
      this.attackDungeonMonster(foe, 1);
      return;
    }

    const tile = fl.tiles[ny]![nx]!;
    if (tile === '#') {
      this.walkCooldown = 0.22;
      this.queueSound('blocked');
      return;
    }
    if (tile === 'D') {
      if (!this.floorHasKey) {
        this.walkCooldown = 0.22;
        this.addLog(`Locked! Need ${this.currentMapConfig.keyName}.`);
        this.queueSound('blocked');
        return;
      }
      fl.tiles[ny]![nx] = '+';
      this.addLog(`Unlocked with ${this.currentMapConfig.keyName}!`);
      this.queueSound('door');
    }

    this.playerPos.x = nx;
    this.playerPos.y = ny;
    this.walkCooldown = 0.15;
    this.forwardCooldownInForest = false;
    this.transition = { active: true, kind: transKind, progress: 0 };
    this.queueSound(tile === '+' ? 'door' : 'step');

    this.revealAroundPlayer(fl);
    this.updateRoomName(fl);
    this.handleDungeonTilePickup(fl, nx, ny);
    this.applyPlayerStepTick();
    this.stepDungeonMonsters();
  }

  private handleDungeonTilePickup(fl: FloorState, x: number, y: number): void {
    const ch = fl.tiles[y]![x]!;
    if (ch === 'K') {
      fl.tiles[y]![x] = '.';
      fl.hasKey = true;
      this.floorHasKey = true;
      this.addLog(`Picked up ${this.currentMapConfig.keyName}!`);
      this.queueSound('pickup');
    } else if (ch === 'o') {
      fl.tiles[y]![x] = '.';
      const trinket = generateTrinket(this.currentMapConfig);
      if (this.inventory.length < this.maxInventoryCapacity) {
        this.inventory.push(trinket);
      } else {
        this.gold += trinket.value;
      }
      this.addLog(`Found ${trinket.name} (worth ${trinket.value}g)`);
      this.queueSound('pickup');
    } else if (ch === '?') {
      fl.tiles[y]![x] = '.';
      this.addLog(`Collected ${this.currentMapConfig.questItemName}!`);
      this.advanceQuestProgress('collect', 'quest_item', 1, this.currentMapConfig.id);
      this.queueSound('pickup');
    } else if (ch === 'C') {
      fl.tiles[y]![x] = '.';
      const chestKey = `chest:${this.currentMapConfig.id}:${fl.floor}:${x},${y}`;
      if (!this.lootedChests.includes(chestKey)) {
        this.lootedChests.push(chestKey);
      }
      const loot = rollMapLoot(this.currentMapConfig);
      const bonusGold = computeGoldDrop(15, this.level, this.currentMapConfig.tierMultiplier);
      this.gold += bonusGold;
      if (this.inventory.length < this.maxInventoryCapacity) {
        this.inventory.push(loot);
        this.addLog(`Chest: +${bonusGold}G & ${loot.name}!`);
      } else {
        this.addLog(`Chest: +${bonusGold}G (Pack full).`);
      }
      this.queueSound('pickup');
    }
  }

  private attackDungeonMonster(foe: MonsterInstance, dmgMult: number, flatBonus = 0): void {
    const fl = this.activeFloor;
    if (!fl) return;
    foe.awake = true;

    if (Math.random() > this.hitChance) {
      this.addLog(`Missed ${foe.def.name}!`);
      this.queueSound('blocked');
      this.stepDungeonMonsters();
      return;
    }

    const crit = Math.random() < this.critChance;
    let dmg = Math.max(1, Math.round((this.totalAtk + flatBonus - Math.floor(foe.def.def * 0.5)) * dmgMult));
    if (crit) dmg = Math.max(2, Math.round(dmg * GAME2_CONFIG.critMultiplier));

    foe.hp = Math.max(0, foe.hp - dmg);
    this.hitFlashTimer = 0.09;
    this.hitFlashMonsterUid = foe.uid;
    this.queueSound('hit');
    this.addLog(`${crit ? 'CRIT! ' : ''}Hit ${foe.def.name} for ${dmg}.`);

    let swiftTurnOrder = false;
    if (foe.hp <= 0) {
      foe.dead = true;
      if (!foe.isBoss) {
        foe.deadAt = Date.now();
      }
      this.slainCount++;
      this.dyingMonsters.push({
        uid: foe.uid,
        x: foe.x,
        y: foe.y,
        def: foe.def,
        timer: 0.35,
      });
      const gold = computeGoldDrop(
        Math.round((foe.def.goldMin + foe.def.goldMax) / 2),
        this.level,
        this.currentMapConfig.tierMultiplier
      );
      this.gold += gold;
      this.addLog(`Slain ${foe.def.name}! +${foe.def.exp} EXP +${gold}G`);

      if (foe.isBoss) {
        fl.bossDefeated = true;
        if (!this.defeatedBossMapIds.includes(this.currentMapConfig.id)) {
          this.defeatedBossMapIds.push(this.currentMapConfig.id);
        }
        this.highestMapIndex = Math.max(
          this.highestMapIndex,
          Math.min(MAPS_CONFIG.length - 1, this.currentMapIndex + 1)
        );
        this.advanceQuestProgress('boss', foe.def.id, 1, this.currentMapConfig.id);
        this.autosave(true);
      } else {
        this.advanceQuestProgress('kill', foe.def.id, 1, this.currentMapConfig.id);
      }

      if (Math.random() < 0.38 && this.inventory.length < this.maxInventoryCapacity) {
        const drop = rollMapLoot(this.currentMapConfig);
        this.inventory.push(drop);
        this.addLog(`Dropped ${drop.name}!`);
      }

      this.grantExp(foe.def.exp);
      this.queueSound('victory');
    } else if (Math.random() < this.turnOrderChance) {
      swiftTurnOrder = true;
      this.addLog('Swift turn order!');
    }

    if (!swiftTurnOrder) {
      this.stepDungeonMonsters();
    }
  }

  private attemptDungeonFlee(): void {
    const fl = this.activeFloor;
    if (!fl) return;
    const nearby = fl.monsters.filter(
      (m) => !m.dead && m.hp > 0 && Math.abs(m.x - this.playerPos.x) + Math.abs(m.y - this.playerPos.y) <= 2
    );
    if (nearby.length === 0) return;
    if (Math.random() < this.fleeChance) {
      for (const m of nearby) m.awake = false;
      this.addLog('Fled safely!');
      this.queueSound('step');
    } else {
      this.addLog('Failed to flee!');
      this.queueSound('blocked');
      this.stepDungeonMonsters();
    }
  }

  private stepDungeonMonsters(): void {
    const fl = this.activeFloor;
    if (!fl) return;
    for (const m of fl.monsters) {
      if (m.dead || m.hp <= 0) continue;
      const dist = Math.abs(m.x - this.playerPos.x) + Math.abs(m.y - this.playerPos.y);
      if (dist <= GAME2_CONFIG.aggroRange) {
        m.awake = true;
      }
      if (!m.awake) continue;

      if (dist === 1) {
        if (Math.random() < this.dodgeChance) {
          this.addLog(`Dodged ${m.def.name}!`);
          continue;
        }
        let dmg = Math.max(1, m.def.atk - Math.floor(this.totalDef * 0.6));
        if (this.guardTurns > 0) {
          dmg = Math.max(1, Math.round(dmg * GAME2_CONFIG.guardDamageFactor));
        }
        this.hp = Math.max(0, this.hp - dmg);
        this.triggerFlash(0.20, [0.85, 0.12, 0.12]);
        this.queueSound('hurt');
        this.addLog(`${m.def.name} strikes for ${dmg}!`);
        if (this.hp <= 0) {
          this.handlePlayerDeath();
          return;
        }
        this.applyIncomingStatusEffect(m.def.special);
        continue;
      }

      if (this.slowTurns > 0 && m.turnCounter % 2 === 1) {
        m.turnCounter++;
        continue;
      }
      m.turnCounter++;

      const stepX = m.x < this.playerPos.x ? 1 : m.x > this.playerPos.x ? -1 : 0;
      const stepY = m.y < this.playerPos.y ? 1 : m.y > this.playerPos.y ? -1 : 0;
      const candidates: Array<[number, number]> =
        Math.abs(this.playerPos.x - m.x) >= Math.abs(this.playerPos.y - m.y)
          ? [
              [m.x + stepX, m.y],
              [m.x, m.y + stepY],
            ]
          : [
              [m.x, m.y + stepY],
              [m.x + stepX, m.y],
            ];
      for (const [nx, ny] of candidates) {
        if (nx === m.x && ny === m.y) continue;
        if (nx === this.playerPos.x && ny === this.playerPos.y) continue;
        const t = fl.tiles[ny]?.[nx];
        if (!t || t === '#' || t === 'D') continue;
        if (!this.monsterAt(nx, ny)) {
          m.x = nx;
          m.y = ny;
          break;
        }
      }
    }
  }

  private applyIncomingStatusEffect(special: SpecialEffect): void {
    if (special !== 'poison' && special !== 'burn' && special !== 'slow') return;
    if (Math.random() > 0.35) return;
    const baseTurns = 4;
    const resist = this.statEffects.statusResist;
    const reduced = Math.round(baseTurns * (1 - resist));
    if (reduced <= 0) {
      this.addLog(`Resisted ${special}!`);
      return;
    }
    if (special === 'poison') {
      this.poisonTurns = Math.max(this.poisonTurns, reduced);
      this.addLog(`Poisoned (${reduced}t)!`);
    } else if (special === 'burn') {
      this.burnTurns = Math.max(this.burnTurns, reduced);
      this.addLog(`Bleeding/Burned (${reduced}t)!`);
    } else if (special === 'slow') {
      this.slowTurns = Math.max(this.slowTurns, reduced);
      this.addLog(`Chilled (${reduced}t)!`);
    }
  }

  private applyPlayerStepTick(): void {
    this.stepRegenCounter++;
    if (this.guardTurns > 0) this.guardTurns--;
    if (this.poisonTurns > 0) {
      this.poisonTurns--;
      this.hp = Math.max(1, this.hp - 2);
    }
    if (this.burnTurns > 0) {
      this.burnTurns--;
      this.hp = Math.max(1, this.hp - 2);
    }
    if (this.slowTurns > 0) this.slowTurns--;

    const eff = this.statEffects;
    if (this.stepRegenCounter % eff.hpRegenSteps === 0) {
      this.hp = Math.min(this.maxHp, this.hp + eff.hpRegenAmount);
    }
    if (this.stepRegenCounter % eff.epRegenSteps === 0) {
      this.ep = Math.min(this.maxEp, this.ep + eff.epRegenAmount);
    }
  }

  private drinkFirstHealPotion(): boolean {
    const idx = this.inventory.findIndex((i) => i.kind === 'potion' && !i.restoresEp);
    if (idx < 0) {
      this.addLog('No heal potions!');
      this.queueSound('blocked');
      return false;
    }
    return this.useOrEquipInventoryItem(idx);
  }

  private handlePlayerDeath(): void {
    const loss = Math.floor(this.gold * GAME2_CONFIG.deathGoldLossRatio);
    this.gold = Math.max(0, this.gold - loss);
    this.screen = 'deathScreen';
    this.queueSound('defeat');
  }

  private reviveInTown(): void {
    this.hp = this.maxHp;
    this.ep = this.maxEp;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.guardTurns = 0;
    this.returnToTownViaPortal();
  }

  public grantExp(amount: number): void {
    if (amount <= 0 || this.level >= GAME2_CONFIG.maxLevel) return;
    const prevLevel = this.level;
    this.exp += Math.round(amount);
    let leveledUp = false;
    while (this.level < GAME2_CONFIG.maxLevel) {
      const need = GAME2_CONFIG.expToNextLevel(this.level);
      if (this.exp < need) break;
      this.exp -= need;
      this.level++;
      this.unspentPoints += GAME2_CONFIG.statPointsPerLevel;
      this.hp = this.maxHp;
      this.ep = this.maxEp;
      leveledUp = true;
      this.addLog(`LEVEL UP! Reached LV ${this.level}! (+${GAME2_CONFIG.statPointsPerLevel} pts)`);
    }
    if (leveledUp) {
      for (const ab of ALL_ABILITIES) {
        if (prevLevel < ab.unlockLevel && this.level >= ab.unlockLevel) {
          this.addLog(`Unlocked ${ab.name}!`);
          if (!this.quickSlots.slice(5, 9).includes(ab.id)) {
            const freeSlot = this.quickSlots.findIndex((v, i) => i >= 5 && i <= 8 && !v);
            if (freeSlot >= 5) {
              this.quickSlots[freeSlot] = ab.id;
            }
          }
        }
      }
      this.queueSound('victory');
      if (this.screen !== 'title' && this.screen !== 'charCreate') {
        this.autosave(true);
      }
    }
  }

  private revealAroundPlayer(fl: FloorState): void {
    const px = this.playerPos.x;
    const py = this.playerPos.y;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const vx = px + dx;
        const vy = py + dy;
        if (vy >= 0 && vy < fl.height && vx >= 0 && vx < fl.width) {
          fl.visited[vy]![vx] = true;
        }
      }
    }
    const rid = fl.roomIdGrid[py]?.[px] ?? -1;
    if (rid >= 0) {
      const rm = fl.rooms[rid];
      if (rm) {
        for (let y = rm.y - 1; y <= rm.y + rm.h; y++) {
          for (let x = rm.x - 1; x <= rm.x + rm.w; x++) {
            if (y >= 0 && y < fl.height && x >= 0 && x < fl.width) {
              fl.visited[y]![x] = true;
            }
          }
        }
      }
    }
  }

  private updateRoomName(fl: FloorState): void {
    const rid = fl.roomIdGrid[this.playerPos.y]?.[this.playerPos.x] ?? -1;
    if (rid >= 0 && fl.rooms[rid]) {
      this.currentRoomName = fl.rooms[rid]!.name;
    } else {
      this.currentRoomName = fl.areaName;
    }
  }
}
