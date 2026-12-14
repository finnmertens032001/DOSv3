import type { InputState } from '../../engine/input';
import { formatLootComparisonLine } from './compare';
import {
  DEFAULT_PLAYER_COLOR_ID,
  DEFAULT_PLAYER_SYMBOL,
  GAME2_CONFIG,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  RESPAWN_MONSTERS_ON_MAP_REENTRY,
  RESPAWN_TIMER_MINUTES,
  getPlayerColorSwatch,
  type LayoutMode,
} from './config';
import {
  MAPS_CONFIG,
  POTION_DEFS,
  QUESTS_CONFIG,
  SKILLS,
  STARTER_HERO_NAME,
  TOWN_BUILDINGS,
  TOWN_MAP_HEIGHT,
  TOWN_MAP_ROWS,
  TOWN_MAP_WIDTH,
  TOWN_NPCS,
  TOWN_SPAWN_POS,
  createInitialInventory,
  createPotionItem,
  createStarterArmor,
  createStarterWeapon,
  generateGear,
  generateTrinket,
  getItemSellValue,
  getTownBuildingAt,
  scaleMonsterForMap,
  type EquipSlot,
  type Facing,
  type InventoryItem,
  type MapConfig,
  type MonsterDef,
  type PotionId,
  type QuestDef,
  type StatBlock,
  type StatKey,
  type TownLocationId,
} from './data';
import {
  chooseFacingOpen,
  generateFloorState,
  type FloorState,
  type MonsterInstance,
} from './mapGen';
import {
  deserializeFloorStates,
  hasSaveData,
  loadSavedLayoutMode,
  needsProfileMigration,
  normalizePlayerColorId,
  normalizePlayerSymbol,
  readSaveData,
  saveLayoutMode,
  serializeFloorStates,
  writeSaveData,
  type QuestProgressRecord,
  type SaveDataV1,
} from './saveSystem';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — PURE GAME ENGINE
 * Turn-based 3D ASCII dungeon RPG, walkable Emberfall town, character creation
 * & save migration, Inn restyle, live gear comparison, and quest progression.
 * ============================================================================
 */

export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];

export type ScreenMode =
  | 'title'
  | 'charCreate'
  | 'intro'
  | 'town'
  | 'dungeon'
  | 'fullMap'
  | 'mapSelect'
  | 'charScreen'
  | 'invScreen'
  | 'journalScreen'
  | 'helpScreen'
  | 'deathScreen'
  | 'optionsScreen';

export type TownSubMode = 'menu' | 'blacksmith' | 'alchemist' | 'guild' | 'inn';
export type CharCreateMode = 'new' | 'migrate' | 'restyle';

export interface ShopStockEntry {
  item: InventoryItem;
  price: number;
}

export interface DungeonTransition {
  active: boolean;
  kind: 'forward' | 'back' | 'turnLeft' | 'turnRight' | 'strafeLeft' | 'strafeRight' | 'none';
  progress: number;
}

export interface DyingMonster {
  def: MonsterDef;
  x: number;
  y: number;
  isBoss: boolean;
  timer: number;
}

const TRANSITION_DURATION = 0.11;

export class CryptOfEchoes2Core {
  public screen: ScreenMode = 'title';
  public returnScreen: 'town' | 'dungeon' = 'town';

  public clock = 0;
  public titleCursor = 0;
  public saveExists = false;

  // Hero state & profile customization
  public heroName = STARTER_HERO_NAME;
  public playerSymbol = DEFAULT_PLAYER_SYMBOL;
  public playerColorId = DEFAULT_PLAYER_COLOR_ID;
  public hasProfile = false;

  // Character creation / migration / restyle draft state
  public charCreateMode: CharCreateMode = 'new';
  public charCreateField = 0; // 0: Name, 1: Symbol, 2: Color, 3: Confirm
  public charCreateNameDraft = '';
  public charCreateSymbolIdx = 0;
  public charCreateColorIdx = Math.max(
    0,
    PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === DEFAULT_PLAYER_COLOR_ID)
  );
  private pendingMigratedLocation: 'town' | 'dungeon' = 'town';
  private pendingMigratedPlayerPos: { x: number; y: number; facing: Facing } | undefined = undefined;

  public level = 1;
  public exp = 0;
  public hp = 48;
  public ep = 30;
  public gold = GAME2_CONFIG.starterGold;
  public stats: StatBlock = {
    str: GAME2_CONFIG.baseStat,
    agi: GAME2_CONFIG.baseStat,
    vit: GAME2_CONFIG.baseStat,
    ene: GAME2_CONFIG.baseStat,
  };
  public unspentPoints = 0;

  public equipped: Record<EquipSlot, Extract<InventoryItem, { kind: 'gear' }> | null> = {
    weapon: createStarterWeapon(),
    armor: createStarterArmor(),
    charm: null,
  };
  public inventory: InventoryItem[] = createInitialInventory();

  // Status effects & regen counters
  public guardTurns = 0;
  public poisonTurns = 0;
  public burnTurns = 0;
  public slowTurns = 0;
  private stepCount = 0;

  // Quests & progression
  public activeQuests: QuestProgressRecord[] = [];
  public completedQuestIds: string[] = [];
  public defeatedBossMapIds: string[] = [];
  public highestMapIndex = 0;
  public slainCount = 0;

  // Walkable Town state
  public townPos = {
    x: TOWN_SPAWN_POS.x,
    y: TOWN_SPAWN_POS.y,
    facing: TOWN_SPAWN_POS.facing,
  };
  public townLocation: TownLocationId = 'square';
  public townCursor = 0;
  public townSubMode: TownSubMode = 'menu';
  public innCursor = 0;
  public shopMode: 'buy' | 'sell' = 'buy';
  public shopCursor = 0;
  public shopStock: ShopStockEntry[] = [];
  public guildCursor = 0;
  public townNotice = 'Welcome to Emberfall. Walk to a building door or Gate!';

  // Dungeon state (persistent floorStates keyed by "<mapId>:<floorNumber>")
  public currentMapIndex = 0;
  public currentFloor = 1;
  public visitSeed = 1;
  public floorStates: Record<string, FloorState> = {};
  public mapLeftAt: Record<string, number> = {};
  public playerPos = { x: 1, y: 1, facing: 0 as Facing };
  public floorHasKey = false;
  public currentRoomName = 'Entrance Hall';
  private lastVisitedRoomId = -1;
  public portalTimer = 0; // brief ~0.45s town portal animation
  public hitFlashMonsterUid: string | null = null;
  public hitFlashTimer = 0;
  public dyingMonsters: DyingMonster[] = [];
  public skillMenuOpen = false;
  public skillCursor = 0;
  public debugView = false;
  public transition: DungeonTransition = { active: false, kind: 'none', progress: 0 };
  private transitionElapsed = 0;

  // UI subscreen cursors
  public mapCursor = 0;
  public mapConfirmLeave = false;
  public mapConfirmReset = false;
  public pendingLeaveTargetIdx = 0;

  public charCursor = 0;
  public pendingStats: StatBlock = { str: 0, agi: 0, vit: 0, ene: 0 };

  public invCursor = 0;
  public invFocus: 'bag' | 'equipped' = 'bag';
  public invEquipCursor = 0;
  public journalCursor = 0;
  public optionsCursor = 0;
  public layoutMode: LayoutMode = loadSavedLayoutMode();

  public logs: string[] = [];
  private pendingSounds: string[] = [];
  private pendingFlash: { intensity: number; rgb: [number, number, number] | null } | null = null;

  public toggleLayoutMode(): void {
    this.layoutMode = this.layoutMode === 'mapMain' ? 'viewMain' : 'mapMain';
    saveLayoutMode(this.layoutMode);
    if (this.screen !== 'title' && this.screen !== 'charCreate') {
      this.autosave();
    }
    this.queueSound('select');
    const label = this.layoutMode === 'mapMain' ? 'MAP MAIN' : 'VIEW MAIN';
    this.addLog(`LAYOUT: ${label}`);
    if (this.townLocation === 'inn' || this.screen === 'town') {
      this.townNotice = `Layout set to: ${label}`;
    }
  }

  constructor(autoStartTown = false) {
    this.saveExists = hasSaveData();
    if (autoStartTown) {
      this.startNewGame(false);
    }
  }

  public get playerColorHex(): string {
    return getPlayerColorSwatch(this.playerColorId).hex;
  }

  public get maxHp(): number {
    const gearHp =
      (this.equipped.weapon?.hpBonus ?? 0) +
      (this.equipped.armor?.hpBonus ?? 0) +
      (this.equipped.charm?.hpBonus ?? 0);
    return GAME2_CONFIG.maxHpFor(this.stats.vit, this.level) + gearHp;
  }

  public get maxEp(): number {
    const gearEp =
      (this.equipped.weapon?.epBonus ?? 0) +
      (this.equipped.armor?.epBonus ?? 0) +
      (this.equipped.charm?.epBonus ?? 0);
    return GAME2_CONFIG.maxEpFor(this.stats.ene) + gearEp;
  }

  public get totalAtk(): number {
    const wAtk = this.equipped.weapon?.atkBonus ?? 1;
    const cAtk = this.equipped.charm?.atkBonus ?? 0;
    return wAtk + cAtk + Math.floor(this.stats.str * 0.8) + Math.floor(this.level * 0.5);
  }

  public get totalDef(): number {
    const aDef = this.equipped.armor?.defBonus ?? 0;
    const cDef = this.equipped.charm?.defBonus ?? 0;
    return aDef + cDef + Math.floor(this.stats.vit * 0.35);
  }

  public get potionCount(): number {
    return this.inventory.filter((i) => i.kind === 'potion').length;
  }

  public get currentMapConfig(): MapConfig {
    return MAPS_CONFIG[Math.max(0, Math.min(MAPS_CONFIG.length - 1, this.currentMapIndex))]!;
  }

  public floorKey(mapId: string, floorNum: number): string {
    return `${mapId}:${floorNum}`;
  }

  public hasMapState(mapId: string): boolean {
    const prefix = `${mapId}:`;
    return Object.keys(this.floorStates).some((k) => k.startsWith(prefix));
  }

  public resetMapExpedition(mapId: string): void {
    const prefix = `${mapId}:`;
    for (const k of Object.keys(this.floorStates)) {
      if (k.startsWith(prefix)) {
        delete this.floorStates[k];
      }
    }
    delete this.mapLeftAt[mapId];
  }

  public get activeFloor(): FloorState | null {
    return this.floorStates[this.floorKey(this.currentMapConfig.id, this.currentFloor)] ?? null;
  }

  public addLog(msg: string): void {
    this.logs.push(msg);
    if (this.logs.length > 32) {
      this.logs.shift();
    }
  }

  private queueSound(sfx: string): void {
    this.pendingSounds.push(sfx);
  }

  private queueFlash(intensity: number, rgb: [number, number, number] | null = null): void {
    this.pendingFlash = { intensity, rgb };
  }

  public drainEffects(): {
    sounds: string[];
    flash: { intensity: number; rgb: [number, number, number] | null } | null;
  } {
    const sounds = this.pendingSounds;
    const flash = this.pendingFlash;
    this.pendingSounds = [];
    this.pendingFlash = null;
    return { sounds, flash };
  }

  public openTitle(): void {
    this.saveExists = hasSaveData();
    this.screen = 'title';
    this.titleCursor = 0;
  }

  private resetNewHeroState(): void {
    this.heroName = STARTER_HERO_NAME;
    this.playerSymbol = DEFAULT_PLAYER_SYMBOL;
    this.playerColorId = DEFAULT_PLAYER_COLOR_ID;
    this.hasProfile = true;
    this.level = 1;
    this.exp = 0;
    this.stats = {
      str: GAME2_CONFIG.baseStat,
      agi: GAME2_CONFIG.baseStat,
      vit: GAME2_CONFIG.baseStat,
      ene: GAME2_CONFIG.baseStat,
    };
    this.unspentPoints = 0;
    this.equipped = {
      weapon: createStarterWeapon(),
      armor: createStarterArmor(),
      charm: null,
    };
    this.inventory = createInitialInventory();
    this.gold = GAME2_CONFIG.starterGold;
    this.hp = this.maxHp;
    this.ep = this.maxEp;
    this.guardTurns = 0;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.stepCount = 0;
    this.activeQuests = [];
    this.completedQuestIds = [];
    this.defeatedBossMapIds = [];
    this.highestMapIndex = 0;
    this.slainCount = 0;
    this.currentMapIndex = 0;
    this.currentFloor = 1;
    this.visitSeed = Math.floor(Math.random() * 100000) + 1;
    this.floorStates = {};
    this.mapLeftAt = {};
    this.floorHasKey = false;
    this.portalTimer = 0;
    this.dyingMonsters = [];
    this.skillMenuOpen = false;
    this.placeAtTownPortal();
    this.townNotice = 'Armed with a Rusty Dagger, 1 Potion & 30 Gold.';
    this.logs = ['Arrived in Emberfall. Seek the Adventurers Guild!'];
    this.returnScreen = 'town';
  }

  private placeAtTownPortal(): void {
    this.townPos = {
      x: TOWN_SPAWN_POS.x,
      y: TOWN_SPAWN_POS.y,
      facing: TOWN_SPAWN_POS.facing,
    };
    this.townLocation = 'square';
    this.townCursor = 0;
    this.townSubMode = 'menu';
  }

  public openCharCreate(mode: CharCreateMode): void {
    this.charCreateMode = mode;
    this.charCreateField = 0;
    if (mode === 'new') {
      this.charCreateNameDraft = '';
      this.charCreateSymbolIdx = 0;
      this.charCreateColorIdx = Math.max(
        0,
        PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === DEFAULT_PLAYER_COLOR_ID)
      );
    } else {
      this.charCreateNameDraft = this.heroName === STARTER_HERO_NAME && mode === 'migrate' ? '' : this.heroName;
      const symIdx = PLAYER_SYMBOLS.indexOf(this.playerSymbol);
      this.charCreateSymbolIdx = symIdx >= 0 ? symIdx : 0;
      const colIdx = PLAYER_COLOR_SWATCHES.findIndex((c) => c.id === this.playerColorId);
      this.charCreateColorIdx = colIdx >= 0 ? colIdx : 0;
    }
    this.screen = 'charCreate';
  }

  public confirmCharCreate(): void {
    const trimmed = this.charCreateNameDraft.trim();
    this.heroName = trimmed.length > 0 ? trimmed.slice(0, 12) : 'HERO';
    this.playerSymbol = PLAYER_SYMBOLS[this.charCreateSymbolIdx] ?? DEFAULT_PLAYER_SYMBOL;
    this.playerColorId =
      PLAYER_COLOR_SWATCHES[this.charCreateColorIdx]?.id ?? DEFAULT_PLAYER_COLOR_ID;
    this.hasProfile = true;

    this.queueSound('select');

    if (this.charCreateMode === 'new') {
      this.logs = [`${this.heroName} arrives in Emberfall. Seek the Adventurers Guild!`];
      this.autosave();
      this.screen = 'intro';
      return;
    }

    if (this.charCreateMode === 'restyle') {
      this.townNotice = `Identity updated: ${this.heroName} [${this.playerSymbol}]`;
      this.addLog(`Restyled as ${this.heroName} [${this.playerSymbol}].`);
      this.autosave();
      this.returnScreen = 'town';
      this.screen = 'town';
      this.townSubMode = 'inn';
      this.townLocation = 'inn';
      return;
    }

    // Migrate old save: preserve all progress and enter saved location
    this.addLog(`Hero profile saved: ${this.heroName} [${this.playerSymbol}].`);
    this.autosave();
    if (this.pendingMigratedLocation === 'dungeon') {
      this.enterDungeonMap(
        this.currentMapIndex,
        this.currentFloor,
        false,
        this.pendingMigratedPlayerPos
      );
      this.pendingMigratedPlayerPos = undefined;
    } else {
      this.placeAtTownPortal();
      this.returnScreen = 'town';
      this.screen = 'town';
    }
  }

  public startNewGame(showIntro = true): void {
    this.resetNewHeroState();
    if (showIntro) {
      this.openCharCreate('new');
      return;
    }
    this.screen = 'town';
    this.autosave();
  }

  public loadFromSave(): boolean {
    const data = readSaveData();
    if (!data) return false;
    this.heroName = data.heroName || STARTER_HERO_NAME;
    this.playerSymbol = normalizePlayerSymbol(data.playerSymbol);
    this.playerColorId = normalizePlayerColorId(data.playerColorId);
    this.hasProfile = !needsProfileMigration(data);

    this.level = Math.max(1, Math.min(GAME2_CONFIG.maxLevel, data.level));
    this.exp = Math.max(0, data.exp);
    this.stats = { ...data.stats };
    this.unspentPoints = Math.max(0, data.unspentPoints);
    this.equipped = {
      weapon: data.equipped?.weapon ?? null,
      armor: data.equipped?.armor ?? null,
      charm: data.equipped?.charm ?? null,
    };
    this.inventory = Array.isArray(data.inventory)
      ? data.inventory.slice(0, GAME2_CONFIG.inventoryCapacity)
      : [];
    this.gold = Math.max(0, data.gold);
    this.hp = Math.max(1, Math.min(this.maxHp, data.hp));
    this.ep = Math.max(0, Math.min(this.maxEp, data.ep));
    this.activeQuests = Array.isArray(data.activeQuests)
      ? data.activeQuests.map((q) => ({
          ...q,
          questId: q.questId === 'q1_seals' ? 'q1_relics' : q.questId,
        }))
      : [];
    this.completedQuestIds = Array.isArray(data.completedQuestIds)
      ? data.completedQuestIds.map((id) => (id === 'q1_seals' ? 'q1_relics' : id))
      : [];
    this.defeatedBossMapIds = Array.isArray(data.defeatedBossMapIds) ? [...data.defeatedBossMapIds] : [];
    this.highestMapIndex = Math.max(0, data.highestMapIndex ?? 0);
    this.slainCount = data.slainCount ?? 0;
    this.currentMapIndex = Math.max(0, Math.min(MAPS_CONFIG.length - 1, data.currentMapIndex ?? 0));
    this.currentFloor = Math.max(1, Math.min(GAME2_CONFIG.floorsPerMap, data.currentFloor ?? 1));
    this.visitSeed = data.visitSeed || 1;
    this.floorStates = deserializeFloorStates(data.floorStates);
    this.mapLeftAt = data.mapLeftAt ? { ...data.mapLeftAt } : {};
    this.floorHasKey = Boolean(this.activeFloor?.hasKey);
    this.guardTurns = 0;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.portalTimer = 0;
    this.dyingMonsters = [];
    this.skillMenuOpen = false;
    if (data.layoutMode) {
      this.layoutMode = data.layoutMode;
      saveLayoutMode(this.layoutMode);
    }
    this.logs = ['Save restored.'];

    if (!this.hasProfile) {
      this.pendingMigratedLocation = data.location === 'dungeon' ? 'dungeon' : 'town';
      this.pendingMigratedPlayerPos = data.playerPos;
      this.openCharCreate('migrate');
      return true;
    }

    if (data.location === 'dungeon') {
      this.enterDungeonMap(this.currentMapIndex, this.currentFloor, false, data.playerPos);
    } else {
      this.placeAtTownPortal();
      this.returnScreen = 'town';
      this.screen = 'town';
    }
    return true;
  }

  public autosave(): void {
    const active = this.activeFloor;
    if (active) {
      active.hasKey = this.floorHasKey;
    }
    const payload: SaveDataV1 = {
      version: 1,
      heroName: this.heroName,
      playerSymbol: this.playerSymbol,
      playerColorId: this.playerColorId,
      hasProfile: this.hasProfile,
      level: this.level,
      exp: this.exp,
      hp: Math.max(1, this.hp),
      ep: this.ep,
      gold: this.gold,
      stats: { ...this.stats },
      unspentPoints: this.unspentPoints,
      equipped: {
        weapon: this.equipped.weapon ? { ...this.equipped.weapon } : null,
        armor: this.equipped.armor ? { ...this.equipped.armor } : null,
        charm: this.equipped.charm ? { ...this.equipped.charm } : null,
      },
      inventory: this.inventory.map((i) => ({ ...i })),
      activeQuests: this.activeQuests.map((q) => ({ ...q })),
      completedQuestIds: [...this.completedQuestIds],
      defeatedBossMapIds: [...this.defeatedBossMapIds],
      highestMapIndex: this.highestMapIndex,
      location: this.returnScreen,
      currentMapIndex: this.currentMapIndex,
      currentFloor: this.currentFloor,
      playerPos: { ...this.playerPos },
      floorStates: serializeFloorStates(this.floorStates),
      mapLeftAt: { ...this.mapLeftAt },
      visitSeed: this.visitSeed,
      slainCount: this.slainCount,
      layoutMode: this.layoutMode,
      savedAt: Date.now(),
    };
    writeSaveData(payload);
    this.saveExists = true;
  }

  // ==================== QUEST HELPERS ====================

  public isMapUnlocked(mapCfg: MapConfig): boolean {
    return this.level >= mapCfg.reqLevel;
  }

  public isQuestUnlocked(q: QuestDef): boolean {
    const mapCfg = MAPS_CONFIG.find((m) => m.id === q.mapId);
    if (!mapCfg || !this.isMapUnlocked(mapCfg)) return false;
    if (this.completedQuestIds.includes(q.id)) return false;
    if (this.activeQuests.some((a) => a.questId === q.id)) return false;
    if (q.requiresPriorBoss && mapCfg.index > 0) {
      const prior = MAPS_CONFIG[mapCfg.index - 1]!;
      if (!this.defeatedBossMapIds.includes(prior.id)) return false;
    }
    return true;
  }

  public getAvailableQuestsForMap(mapId: string): QuestDef[] {
    return QUESTS_CONFIG.filter((q) => q.mapId === mapId && this.isQuestUnlocked(q));
  }

  public getReadyTurnInQuestsForMap(mapId: string): QuestProgressRecord[] {
    return this.activeQuests.filter((aq) => {
      if (!aq.completed || aq.turnedIn) return false;
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      return def?.mapId === mapId;
    });
  }

  public getAllGuildQuests(): Array<{
    kind: 'turnin' | 'available' | 'active';
    def: QuestDef;
    rec?: QuestProgressRecord;
  }> {
    const list: Array<{
      kind: 'turnin' | 'available' | 'active';
      def: QuestDef;
      rec?: QuestProgressRecord;
    }> = [];

    for (const aq of this.activeQuests) {
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      if (!def) continue;
      if (aq.completed && !aq.turnedIn) {
        list.push({ kind: 'turnin', def, rec: aq });
      }
    }
    for (const def of QUESTS_CONFIG) {
      if (this.isQuestUnlocked(def)) {
        list.push({ kind: 'available', def });
      }
    }
    for (const aq of this.activeQuests) {
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      if (!def) continue;
      if (!aq.completed) {
        list.push({ kind: 'active', def, rec: aq });
      }
    }
    return list;
  }

  public acceptQuest(questId: string): boolean {
    if (this.activeQuests.length >= GAME2_CONFIG.maxActiveQuests) {
      this.townNotice = `Quest log full (max ${GAME2_CONFIG.maxActiveQuests} active)!`;
      this.queueSound('blocked');
      return false;
    }
    const def = QUESTS_CONFIG.find((q) => q.id === questId);
    if (!def || !this.isQuestUnlocked(def)) return false;
    this.activeQuests.push({
      questId: def.id,
      progress: 0,
      completed: false,
      turnedIn: false,
    });
    this.townNotice = `Accepted: ${def.title}`;
    this.addLog(`Quest accepted: ${def.title}`);
    this.queueSound('select');
    this.autosave();
    return true;
  }

  public turnInQuest(questId: string): boolean {
    const idx = this.activeQuests.findIndex((q) => q.questId === questId && q.completed && !q.turnedIn);
    if (idx < 0) return false;
    const def = QUESTS_CONFIG.find((q) => q.id === questId);
    if (!def) return false;

    this.activeQuests.splice(idx, 1);
    if (!this.completedQuestIds.includes(def.id)) {
      this.completedQuestIds.push(def.id);
    }
    this.gold += def.rewardGold;
    this.grantExp(def.rewardExp);

    let extraMsg = '';
    if (def.rewardGearSlot) {
      const mapCfg = MAPS_CONFIG.find((m) => m.id === def.mapId);
      const tier = mapCfg?.lootTier ?? 1;
      const gear = generateGear(tier, def.rewardGearSlot);
      if (this.inventory.length < GAME2_CONFIG.inventoryCapacity) {
        this.inventory.push(gear);
        extraMsg = ` & ${gear.name}`;
      } else {
        this.gold += gear.value;
        extraMsg = ` & ${gear.value}G (bag full)`;
      }
    }

    this.townNotice = `Completed! +${def.rewardGold}G +${def.rewardExp}EXP${extraMsg}`;
    this.addLog(`Quest turned in: ${def.title}!`);
    this.queueSound('victory');
    this.queueFlash(0.65);
    this.autosave();
    return true;
  }

  private recordQuestEvent(kind: QuestDef['kind'], mapId: string, targetId: string): void {
    let updated = false;
    for (const aq of this.activeQuests) {
      if (aq.completed) continue;
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      if (!def || def.mapId !== mapId || def.kind !== kind) continue;
      if (kind === 'collect' || def.targetId === targetId) {
        aq.progress = Math.min(def.targetCount, aq.progress + 1);
        if (aq.progress >= def.targetCount) {
          aq.completed = true;
          this.addLog(`Quest updated: ${def.title} READY!`);
        } else {
          this.addLog(`Quest updated: ${def.title} (${aq.progress}/${def.targetCount})`);
        }
        updated = true;
      }
    }
    if (updated) {
      this.autosave();
    }
  }

  // ==================== DUNGEON LOADING & PORTAL ====================

  public enterDungeonMap(
    mapIdx: number,
    startFloor = 1,
    reenterFromOutside = true,
    restoredPos?: { x: number; y: number; facing: Facing }
  ): void {
    if (reenterFromOutside && this.returnScreen === 'dungeon') {
      const prevFs = this.activeFloor;
      if (prevFs) prevFs.hasKey = this.floorHasKey;
      this.mapLeftAt[this.currentMapConfig.id] = Date.now();
    }

    const cfg = MAPS_CONFIG[Math.max(0, Math.min(MAPS_CONFIG.length - 1, mapIdx))]!;
    this.currentMapIndex = cfg.index;
    if (cfg.index > this.highestMapIndex) {
      this.highestMapIndex = cfg.index;
    }

    // Optional monster-only respawn upon re-entering from Town or another map (never bosses/chests/fog)
    if (reenterFromOutside && RESPAWN_MONSTERS_ON_MAP_REENTRY) {
      const leftAt = this.mapLeftAt[cfg.id] ?? 0;
      const elapsedMs = Date.now() - leftAt;
      const timerReady =
        RESPAWN_TIMER_MINUTES <= 0 || elapsedMs >= RESPAWN_TIMER_MINUTES * 60_000;
      if (timerReady) {
        const prefix = `${cfg.id}:`;
        for (const [k, fs] of Object.entries(this.floorStates)) {
          if (!k.startsWith(prefix)) continue;
          for (const m of fs.monsters) {
            if (!m.isBoss) {
              m.dead = false;
              m.hp = m.maxHp;
              m.awake = false;
              m.turnCounter = 0;
              m.poisonTurns = 0;
              m.burnTurns = 0;
              m.slowTurns = 0;
            }
          }
        }
      }
    }

    this.skillMenuOpen = false;
    this.portalTimer = 0;
    this.dyingMonsters = [];
    this.returnScreen = 'dungeon';
    this.screen = 'dungeon';
    this.enterFloor(startFloor, 'up', restoredPos);
    this.autosave();
  }

  public enterFloor(
    floorNum: number,
    arrivedFrom: 'up' | 'down',
    restoredPos?: { x: number; y: number; facing: Facing }
  ): void {
    const cfg = this.currentMapConfig;
    const clampedFloor = Math.max(1, Math.min(GAME2_CONFIG.floorsPerMap, floorNum));
    const targetKey = this.floorKey(cfg.id, clampedFloor);
    const prevFs = this.activeFloor;
    if (prevFs && prevFs !== this.floorStates[targetKey]) {
      prevFs.hasKey = this.floorHasKey;
    }

    this.currentFloor = clampedFloor;
    this.lastVisitedRoomId = -1;
    this.dyingMonsters = [];

    const hasCollectQuest =
      this.activeQuests.some((aq) => {
        if (aq.completed) return false;
        const d = QUESTS_CONFIG.find((q) => q.id === aq.questId);
        return d?.mapId === cfg.id && d.kind === 'collect';
      }) ||
      this.getAvailableQuestsForMap(cfg.id).some((d) => d.kind === 'collect');

    const key = this.floorKey(cfg.id, this.currentFloor);
    let fs = this.floorStates[key];
    if (!fs) {
      fs = generateFloorState(cfg, this.currentFloor, this.visitSeed, hasCollectQuest);
      this.floorStates[key] = fs;
    }

    this.floorHasKey = Boolean(fs.hasKey);

    if (
      restoredPos &&
      restoredPos.x >= 0 &&
      restoredPos.x < fs.width &&
      restoredPos.y >= 0 &&
      restoredPos.y < fs.height
    ) {
      this.playerPos = { ...restoredPos };
    } else if (arrivedFrom === 'down' && fs.stairsDownPos) {
      const sx = fs.stairsDownPos.x;
      const sy = fs.stairsDownPos.y;
      this.playerPos = {
        x: sx,
        y: sy,
        facing: chooseFacingOpen(fs.tiles, sx, sy),
      };
    } else if (arrivedFrom === 'up' && fs.stairsUpPos) {
      const ux = fs.stairsUpPos.x;
      const uy = fs.stairsUpPos.y;
      this.playerPos = {
        x: ux,
        y: uy,
        facing: chooseFacingOpen(fs.tiles, ux, uy),
      };
    } else {
      this.playerPos = {
        x: fs.spawnUp.x,
        y: fs.spawnUp.y,
        facing: fs.spawnUp.facing,
      };
    }

    this.addLog(`${cfg.name} FL.${this.currentFloor}: ${fs.areaName}`);
    this.revealAroundPlayer();
  }

  public teleportToTown(): void {
    if (this.screen === 'town') return;
    if (this.portalTimer > 0) return;
    this.portalTimer = 0.42;
    this.skillMenuOpen = false;
    this.addLog('Opening Town Portal to Emberfall...');
    this.queueSound('door');
    this.queueFlash(0.75);
  }

  private finishTeleportToTown(): void {
    const prevFs = this.activeFloor;
    if (prevFs) prevFs.hasKey = this.floorHasKey;
    this.mapLeftAt[this.currentMapConfig.id] = Date.now();
    this.portalTimer = 0;
    this.returnScreen = 'town';
    this.screen = 'town';
    this.placeAtTownPortal();
    this.townNotice = 'Returned safely to Emberfall Portal Pad.';
    this.addLog(`${this.heroName} teleported to Emberfall.`);
    this.autosave();
  }

  // ==================== SUBSCREEN NAVIGATION ====================

  public handleEscapePressed(): boolean {
    if (this.screen === 'charCreate') {
      if (this.charCreateMode === 'restyle') {
        this.screen = 'town';
        this.townSubMode = 'inn';
        this.townLocation = 'inn';
      } else {
        this.openTitle();
      }
      this.queueSound('menuMove');
      return true;
    }
    if (
      this.screen === 'helpScreen' ||
      this.screen === 'charScreen' ||
      this.screen === 'invScreen' ||
      this.screen === 'journalScreen' ||
      this.screen === 'fullMap' ||
      this.screen === 'optionsScreen'
    ) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'mapSelect') {
      if (this.mapConfirmLeave) {
        this.mapConfirmLeave = false;
      } else if (this.mapConfirmReset) {
        this.mapConfirmReset = false;
      } else {
        this.screen = this.returnScreen;
      }
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'town' && this.townSubMode !== 'menu') {
      this.exitTownBuildingMenu();
      this.queueSound('menuMove');
      return true;
    }
    if (this.screen === 'dungeon' && this.skillMenuOpen) {
      this.skillMenuOpen = false;
      this.queueSound('menuMove');
      return true;
    }
    // At main dungeon / town / title / intro -> autosave and exit immediately to DOS
    this.autosave();
    return false;
  }

  private exitTownBuildingMenu(): void {
    const b = TOWN_BUILDINGS.find((bld) => bld.id === this.townSubMode);
    if (b) {
      this.townPos = { ...b.exitStandPos };
    }
    this.townSubMode = 'menu';
    this.townLocation = 'square';
  }

  public openSubScreen(
    target:
      | 'mapSelect'
      | 'charScreen'
      | 'invScreen'
      | 'journalScreen'
      | 'helpScreen'
      | 'fullMap'
      | 'optionsScreen'
  ): void {
    if (this.screen === 'town' || this.screen === 'dungeon') {
      this.returnScreen = this.screen;
    }
    if (target === 'mapSelect') {
      this.mapCursor = this.returnScreen === 'dungeon' ? this.currentMapIndex + 1 : 1;
      this.mapConfirmLeave = false;
      this.mapConfirmReset = false;
    } else if (target === 'charScreen') {
      this.charCursor = 0;
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
    } else if (target === 'invScreen') {
      this.invFocus = 'bag';
      this.invCursor = Math.min(this.invCursor, Math.max(0, this.inventory.length - 1));
    } else if (target === 'journalScreen') {
      this.journalCursor = 0;
    } else if (target === 'optionsScreen') {
      this.optionsCursor = 0;
    }
    this.skillMenuOpen = false;
    this.screen = target;
    this.queueSound('menuMove');
  }

  // ==================== UPDATE LOOP ====================

  public update(input: InputState, dt: number): void {
    this.clock += dt;

    if (this.transition.active) {
      this.transitionElapsed += dt;
      this.transition.progress = Math.min(1, this.transitionElapsed / TRANSITION_DURATION);
      if (this.transition.progress >= 1) {
        this.transition.active = false;
        this.transition.kind = 'none';
      }
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      if (this.hitFlashTimer === 0) this.hitFlashMonsterUid = null;
    }

    if (this.dyingMonsters.length > 0) {
      for (const dm of this.dyingMonsters) {
        dm.timer -= dt;
      }
      this.dyingMonsters = this.dyingMonsters.filter((dm) => dm.timer > 0);
    }

    if (this.portalTimer > 0) {
      this.portalTimer = Math.max(0, this.portalTimer - dt);
      if (this.portalTimer === 0) {
        this.finishTeleportToTown();
      }
      return;
    }

    switch (this.screen) {
      case 'title':
        this.updateTitle(input);
        return;
      case 'charCreate':
        this.updateCharCreate(input);
        return;
      case 'intro':
        if (input.has('confirm') || input.anyKeyJustPressed) {
          this.screen = 'town';
          this.queueSound('select');
        }
        return;
      case 'deathScreen':
        if (input.has('confirm') || input.anyKeyJustPressed) {
          this.respawnInTown();
        }
        return;
      case 'helpScreen':
        if (
          input.has('confirm') ||
          input.wasCodeJustPressed('KeyH') ||
          input.wasCodeJustPressed('F1') ||
          input.wasCodeJustPressed('Backspace')
        ) {
          this.screen = this.returnScreen;
          this.queueSound('menuMove');
        }
        return;
      case 'fullMap':
        if (
          input.wasCodeJustPressed('Tab') ||
          input.wasCodeJustPressed('Backspace') ||
          input.wasCodeJustPressed('Enter')
        ) {
          this.screen = this.returnScreen;
          this.queueSound('menuMove');
        }
        return;
      case 'mapSelect':
        this.updateMapSelect(input);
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
      case 'town':
        this.updateTown(input);
        return;
      case 'dungeon':
        this.updateDungeon(input);
        return;
      case 'optionsScreen':
        this.updateOptionsScreen(input);
        return;
    }
  }

  private updateTitle(input: InputState): void {
    const options = this.saveExists
      ? ['continue', 'new', 'options', 'help']
      : ['new', 'options', 'help'];
    if (input.has('up')) {
      this.titleCursor = (this.titleCursor + options.length - 1) % options.length;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.titleCursor = (this.titleCursor + 1) % options.length;
      this.queueSound('menuMove');
    } else if (input.has('confirm')) {
      const choice = options[this.titleCursor];
      this.queueSound('select');
      if (choice === 'continue') {
        if (!this.loadFromSave()) this.startNewGame(true);
      } else if (choice === 'new') {
        this.startNewGame(true);
      } else if (choice === 'options') {
        this.openSubScreen('optionsScreen');
      } else {
        this.returnScreen = 'town';
        this.screen = 'helpScreen';
      }
    } else if (input.wasCodeJustPressed('KeyO')) {
      this.openSubScreen('optionsScreen');
    } else if (input.wasCodeJustPressed('KeyV')) {
      this.toggleLayoutMode();
    } else if (input.wasCodeJustPressed('KeyH') || input.wasCodeJustPressed('F1')) {
      this.returnScreen = 'town';
      this.screen = 'helpScreen';
      this.queueSound('menuMove');
    }
  }

  private updateOptionsScreen(input: InputState): void {
    if (
      input.wasCodeJustPressed('Escape') ||
      input.wasCodeJustPressed('Backspace') ||
      input.wasCodeJustPressed('KeyO')
    ) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    if (
      input.wasCodeJustPressed('KeyV') ||
      input.has('confirm') ||
      input.has('left') ||
      input.has('right') ||
      input.wasCodeJustPressed('Space')
    ) {
      this.toggleLayoutMode();
      return;
    }
  }

  // ==================== CHARACTER CREATION & RESTYLE ====================

  private updateCharCreate(input: InputState): void {
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');

    if (input.wasCodeJustPressed('Tab') || input.wasCodeJustPressed('ArrowDown')) {
      this.charCreateField = (this.charCreateField + 1) % 4;
      this.queueSound('menuMove');
      return;
    }
    if (input.wasCodeJustPressed('ArrowUp')) {
      this.charCreateField = (this.charCreateField + 3) % 4;
      this.queueSound('menuMove');
      return;
    }

    if (this.charCreateField === 0) {
      // NAME free text input (1-12 chars: A-Z, a-z, 0-9, space, -, ')
      if (input.wasCodeJustPressed('Backspace')) {
        if (this.charCreateNameDraft.length > 0) {
          this.charCreateNameDraft = this.charCreateNameDraft.slice(0, -1);
          this.queueSound('turn');
        }
        return;
      }
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('NumpadEnter')) {
        if (this.charCreateNameDraft.trim().length === 0) {
          this.charCreateNameDraft = 'HERO';
        }
        this.charCreateField = 1;
        this.queueSound('select');
        return;
      }

      // Collect typed character codes in alphabetical/numeric/symbol order
      const addChar = (ch: string): void => {
        if (this.charCreateNameDraft.length < 12) {
          this.charCreateNameDraft += ch;
          this.queueSound('turn');
        } else {
          this.queueSound('blocked');
        }
      };

      for (const code of input.justPressedCodes) {
        if (code.startsWith('Key') && code.length === 4) {
          const letter = code[3]!;
          addChar(shift ? letter.toUpperCase() : letter.toLowerCase());
        } else if (code.startsWith('Digit') && code.length === 6 && !shift) {
          addChar(code[5]!);
        } else if (code.startsWith('Numpad') && code.length === 7 && code[6]! >= '0' && code[6]! <= '9') {
          addChar(code[6]!);
        } else if (code === 'Space') {
          addChar(' ');
        } else if (code === 'Minus' || code === 'NumpadSubtract') {
          if (!shift) addChar('-');
        } else if (code === 'Quote') {
          if (!shift) addChar("'");
        }
      }
      return;
    }

    if (this.charCreateField === 1) {
      const len = PLAYER_SYMBOLS.length;
      if (input.wasCodeJustPressed('ArrowLeft') || input.wasCodeJustPressed('KeyA')) {
        this.charCreateSymbolIdx = (this.charCreateSymbolIdx + len - 1) % len;
        this.queueSound('menuMove');
      } else if (input.wasCodeJustPressed('ArrowRight') || input.wasCodeJustPressed('KeyD')) {
        this.charCreateSymbolIdx = (this.charCreateSymbolIdx + 1) % len;
        this.queueSound('menuMove');
      } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('NumpadEnter')) {
        this.charCreateField = 2;
        this.queueSound('select');
      }
      return;
    }

    if (this.charCreateField === 2) {
      const len = PLAYER_COLOR_SWATCHES.length;
      if (input.wasCodeJustPressed('ArrowLeft') || input.wasCodeJustPressed('KeyA')) {
        this.charCreateColorIdx = (this.charCreateColorIdx + len - 1) % len;
        this.queueSound('menuMove');
      } else if (input.wasCodeJustPressed('ArrowRight') || input.wasCodeJustPressed('KeyD')) {
        this.charCreateColorIdx = (this.charCreateColorIdx + 1) % len;
        this.queueSound('menuMove');
      } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('NumpadEnter')) {
        this.charCreateField = 3;
        this.queueSound('select');
      }
      return;
    }

    // Field 3: BEGIN ADVENTURE / SAVE CHANGES button
    if (
      input.wasCodeJustPressed('Enter') ||
      input.wasCodeJustPressed('NumpadEnter') ||
      input.wasCodeJustPressed('Space')
    ) {
      this.confirmCharCreate();
    }
  }

  // ==================== WALKABLE TOWN & SHOPS ====================

  private buildBlacksmithStock(): ShopStockEntry[] {
    const maxTier = Math.min(8, this.highestMapIndex + 2);
    const minTier = Math.max(1, maxTier - 2);
    const list: ShopStockEntry[] = [];
    for (let t = minTier; t <= maxTier; t++) {
      let s = t * 48271 + this.level * 97;
      const rng = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0x100000000;
      };
      const wpn = generateGear(t, 'weapon', rng);
      const arm = generateGear(t, 'armor', rng);
      list.push({ item: wpn, price: wpn.value });
      list.push({ item: arm, price: arm.value });
    }
    return list;
  }

  private buildAlchemistStock(): ShopStockEntry[] {
    const maxTier = Math.min(8, this.highestMapIndex + 2);
    const list: ShopStockEntry[] = [];
    const pots: PotionId[] = ['pot_small', 'pot_ep', 'pot_med', 'pot_large'];
    for (const pid of pots) {
      const pDef = POTION_DEFS[pid];
      if (pDef.minMapTier <= maxTier) {
        list.push({ item: createPotionItem(pid), price: pDef.price });
      }
    }
    const charmTier = Math.max(1, Math.min(8, this.highestMapIndex + 1));
    let s = charmTier * 7919 + 333;
    const rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    const charm = generateGear(charmTier, 'charm', rng);
    list.push({ item: charm, price: charm.value });
    return list;
  }

  private updateTown(input: InputState): void {
    // Subscreens accessible from town plaza
    if (this.townSubMode === 'menu') {
      if (input.wasCodeJustPressed('Tab')) {
        this.openSubScreen('fullMap');
        return;
      }
      if (input.wasCodeJustPressed('KeyM')) {
        this.openSubScreen('mapSelect');
        return;
      }
      if (input.wasCodeJustPressed('KeyC')) {
        this.openSubScreen('charScreen');
        return;
      }
      if (input.wasCodeJustPressed('KeyI')) {
        this.openSubScreen('invScreen');
        return;
      }
      if (input.wasCodeJustPressed('KeyJ')) {
        this.openSubScreen('journalScreen');
        return;
      }
      if (input.wasCodeJustPressed('KeyV')) {
        this.toggleLayoutMode();
        return;
      }
      if (input.wasCodeJustPressed('KeyO')) {
        this.openSubScreen('optionsScreen');
        return;
      }
      if (input.wasCodeJustPressed('KeyH') || input.wasCodeJustPressed('F1')) {
        this.openSubScreen('helpScreen');
        return;
      }

      // Turning
      if (input.has('left')) {
        this.townPos.facing = ((this.townPos.facing + 3) % 4) as Facing;
        this.startTransition('turnLeft');
        this.queueSound('turn');
        return;
      }
      if (input.has('right')) {
        this.townPos.facing = ((this.townPos.facing + 1) % 4) as Facing;
        this.startTransition('turnRight');
        this.queueSound('turn');
        return;
      }

      // Moving in Emberfall Town
      if (input.has('up')) {
        this.tryMoveInTown(DX[this.townPos.facing]!, DY[this.townPos.facing]!, 'forward');
      } else if (input.has('down')) {
        this.tryMoveInTown(-DX[this.townPos.facing]!, -DY[this.townPos.facing]!, 'back');
      } else if (input.has('strafeLeft')) {
        const lf = (this.townPos.facing + 3) % 4;
        this.tryMoveInTown(DX[lf]!, DY[lf]!, 'strafeLeft');
      } else if (input.has('strafeRight')) {
        const rf = (this.townPos.facing + 1) % 4;
        this.tryMoveInTown(DX[rf]!, DY[rf]!, 'strafeRight');
      } else if (input.has('confirm')) {
        // Interact with door or NPC directly in front if standing adjacent
        const fx = this.townPos.x + DX[this.townPos.facing]!;
        const fy = this.townPos.y + DY[this.townPos.facing]!;
        const npc = TOWN_NPCS.find((n) => n.x === fx && n.y === fy);
        if (npc) {
          this.townNotice = npc.line;
          this.addLog(npc.line);
          this.queueSound('select');
          return;
        }
        const fTile = TOWN_MAP_ROWS[fy]?.[fx];
        if (fTile === 'B' || fTile === 'A' || fTile === 'G' || fTile === 'I' || fTile === '^') {
          this.triggerTownDoor(fTile, fx, fy);
        }
      }
      return;
    }

    if (this.townSubMode === 'blacksmith' || this.townSubMode === 'alchemist') {
      this.updateShop(input);
      return;
    }
    if (this.townSubMode === 'guild') {
      this.updateGuild(input);
      return;
    }
    if (this.townSubMode === 'inn') {
      this.updateInn(input);
    }
  }

  private tryMoveInTown(
    dx: number,
    dy: number,
    kind: DungeonTransition['kind']
  ): boolean {
    const nx = this.townPos.x + dx;
    const ny = this.townPos.y + dy;
    if (ny < 0 || ny >= TOWN_MAP_HEIGHT || nx < 0 || nx >= TOWN_MAP_WIDTH) {
      this.queueSound('blocked');
      return false;
    }

    // Check NPC bump
    const npc = TOWN_NPCS.find((n) => n.x === nx && n.y === ny);
    if (npc) {
      this.townNotice = npc.line;
      this.addLog(npc.line);
      this.queueSound('select');
      return false;
    }

    const tile = TOWN_MAP_ROWS[ny]![nx]!;
    if (tile === '#') {
      this.queueSound('blocked');
      return false;
    }
    if (tile === '(' || tile === ')') {
      this.townNotice = 'Cool spring water ripples in the Emberfall Fountain.';
      this.addLog('The Emberfall Fountain sparkles in the daylight.');
      this.queueSound('turn');
      return false;
    }

    if (tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I' || tile === '^') {
      this.triggerTownDoor(tile, nx, ny);
      return true;
    }

    this.townPos.x = nx;
    this.townPos.y = ny;
    this.startTransition(kind);
    this.queueSound('step');

    if (tile === 'P') {
      this.townNotice = 'Portal Pad: press [M] to open Realm Gate.';
    } else {
      const bld = getTownBuildingAt(nx, ny);
      this.townLocation = bld ? bld.id : 'square';
    }
    return true;
  }

  private triggerTownDoor(tile: string, _tx: number, _ty: number): void {
    if (tile === 'B') {
      this.activateTownBuilding('blacksmith');
    } else if (tile === 'A') {
      this.activateTownBuilding('alchemist');
    } else if (tile === 'G') {
      this.activateTownBuilding('guild');
    } else if (tile === 'I') {
      this.activateTownBuilding('inn');
    } else if (tile === '^') {
      const gate = TOWN_BUILDINGS.find((b) => b.id === 'gate')!;
      this.townPos = { ...gate.exitStandPos };
      this.townLocation = 'gate';
      this.openSubScreen('mapSelect');
    }
  }

  public activateTownBuilding(id: 'blacksmith' | 'alchemist' | 'guild' | 'inn'): void {
    const bld = TOWN_BUILDINGS.find((b) => b.id === id);
    if (bld) {
      this.townPos = { ...bld.exitStandPos };
    }
    if (id === 'blacksmith') {
      this.townLocation = 'blacksmith';
      this.townSubMode = 'blacksmith';
      this.shopMode = 'buy';
      this.shopCursor = 0;
      this.shopStock = this.buildBlacksmithStock();
      this.queueSound('door');
    } else if (id === 'alchemist') {
      this.townLocation = 'alchemist';
      this.townSubMode = 'alchemist';
      this.shopMode = 'buy';
      this.shopCursor = 0;
      this.shopStock = this.buildAlchemistStock();
      this.queueSound('door');
    } else if (id === 'guild') {
      this.townLocation = 'guild';
      this.townSubMode = 'guild';
      this.guildCursor = 0;
      this.queueSound('door');
    } else if (id === 'inn') {
      this.townLocation = 'inn';
      this.townSubMode = 'inn';
      this.innCursor = 0;
      this.queueSound('door');
    }
  }

  private updateInn(input: InputState): void {
    if (input.wasCodeJustPressed('Digit0') || input.wasCodeJustPressed('Backspace')) {
      this.exitTownBuildingMenu();
      this.queueSound('menuMove');
      return;
    }
    if (input.wasCodeJustPressed('KeyV')) {
      this.toggleLayoutMode();
      return;
    }
    if (input.has('up')) {
      this.innCursor = (this.innCursor + 3) % 4;
      this.queueSound('menuMove');
      return;
    }
    if (input.has('down')) {
      this.innCursor = (this.innCursor + 1) % 4;
      this.queueSound('menuMove');
      return;
    }

    const choose = (idx: number): void => {
      if (idx === 0) {
        const fee = GAME2_CONFIG.innFeeFor(this.level);
        if (this.gold < fee) {
          this.townNotice = `Inn costs ${fee}G. Not enough gold!`;
          this.queueSound('blocked');
        } else {
          this.gold -= fee;
          this.hp = this.maxHp;
          this.ep = this.maxEp;
          this.poisonTurns = 0;
          this.burnTurns = 0;
          this.slowTurns = 0;
          this.townNotice = `Rested at The Hearth Inn (-${fee}G). HP/EP full & saved!`;
          this.addLog(`${this.heroName} rested at The Hearth Inn (-${fee}G).`);
          this.queueSound('pickup');
          this.queueFlash(0.45);
          this.autosave();
        }
      } else if (idx === 1) {
        this.queueSound('select');
        this.openCharCreate('restyle');
      } else if (idx === 2) {
        this.toggleLayoutMode();
      } else {
        this.exitTownBuildingMenu();
        this.queueSound('menuMove');
      }
    };

    if (input.has('num1')) choose(0);
    else if (input.has('num2')) choose(1);
    else if (input.has('num3')) choose(2);
    else if (input.has('num4')) choose(3);
    else if (input.has('confirm')) choose(this.innCursor);
  }

  private updateShop(input: InputState): void {
    if (input.wasCodeJustPressed('Digit0') || input.wasCodeJustPressed('Backspace')) {
      this.exitTownBuildingMenu();
      this.queueSound('menuMove');
      return;
    }
    if (input.has('left') || input.has('right') || input.wasCodeJustPressed('Tab')) {
      this.shopMode = this.shopMode === 'buy' ? 'sell' : 'buy';
      this.shopCursor = 0;
      this.queueSound('menuMove');
      return;
    }

    // [S] in Buy mode switches to Sell; [S] in Sell mode sells selected item
    if (input.wasCodeJustPressed('KeyS')) {
      if (this.shopMode === 'buy') {
        this.shopMode = 'sell';
        this.shopCursor = 0;
        this.queueSound('menuMove');
        return;
      }
      this.sellInventoryItemAt(this.shopCursor);
      return;
    }

    const listLen = this.shopMode === 'buy' ? this.shopStock.length : this.inventory.length;
    if (input.has('up') && listLen > 0) {
      this.shopCursor = (this.shopCursor + listLen - 1) % listLen;
      this.queueSound('menuMove');
    } else if (input.wasCodeJustPressed('ArrowDown') && listLen > 0) {
      this.shopCursor = (this.shopCursor + 1) % listLen;
      this.queueSound('menuMove');
    } else if (input.has('confirm')) {
      if (this.shopMode === 'buy') {
        const entry = this.shopStock[this.shopCursor];
        if (!entry) return;
        if (this.gold < entry.price) {
          this.townNotice = `Need ${entry.price}G!`;
          this.queueSound('blocked');
          return;
        }
        if (this.inventory.length >= GAME2_CONFIG.inventoryCapacity) {
          this.townNotice = 'Inventory full (20/20)!';
          this.queueSound('blocked');
          return;
        }
        this.gold -= entry.price;
        const bought: InventoryItem =
          entry.item.kind === 'potion'
            ? createPotionItem(entry.item.potionId)
            : { ...entry.item, uid: `${entry.item.uid}_${Math.floor(Math.random() * 9999)}` };
        this.inventory.push(bought);
        this.townNotice = `Bought ${bought.name} for ${entry.price}G.`;
        this.addLog(`${this.heroName} bought ${bought.name} (-${entry.price}G).`);
        this.queueSound('pickup');
        this.autosave();
      } else {
        this.sellInventoryItemAt(this.shopCursor);
      }
    }
  }

  public sellInventoryItemAt(idx: number): boolean {
    const item = this.inventory[idx];
    if (!item) return false;
    const sellVal = getItemSellValue(item);
    this.gold += sellVal;
    this.inventory.splice(idx, 1);
    this.shopCursor = Math.min(this.shopCursor, Math.max(0, this.inventory.length - 1));
    this.invCursor = Math.min(this.invCursor, Math.max(0, this.inventory.length - 1));
    this.townNotice = `Sold ${item.name} for ${sellVal}G.`;
    this.addLog(`${this.heroName} sold ${item.name} (+${sellVal}G).`);
    this.queueSound('pickup');
    this.autosave();
    return true;
  }

  private updateGuild(input: InputState): void {
    if (input.wasCodeJustPressed('Digit0') || input.wasCodeJustPressed('Backspace')) {
      this.exitTownBuildingMenu();
      this.queueSound('menuMove');
      return;
    }
    const items = this.getAllGuildQuests();
    if (items.length === 0) return;

    if (input.has('up')) {
      this.guildCursor = (this.guildCursor + items.length - 1) % items.length;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.guildCursor = (this.guildCursor + 1) % items.length;
      this.queueSound('menuMove');
    } else if (input.has('confirm')) {
      const chosen = items[this.guildCursor];
      if (!chosen) return;
      if (chosen.kind === 'turnin') {
        this.turnInQuest(chosen.def.id);
      } else if (chosen.kind === 'available') {
        this.acceptQuest(chosen.def.id);
      } else {
        this.townNotice = `${chosen.def.title}: ${chosen.rec?.progress ?? 0}/${chosen.def.targetCount}`;
        this.queueSound('menuMove');
      }
      const newLen = this.getAllGuildQuests().length;
      this.guildCursor = Math.min(this.guildCursor, Math.max(0, newLen - 1));
    }
  }

  // ==================== MAP SELECTOR ====================

  private updateMapSelect(input: InputState): void {
    if (this.mapConfirmReset) {
      const mapCfg = MAPS_CONFIG[this.mapCursor - 1];
      if (input.has('confirm') || input.wasCodeJustPressed('KeyY')) {
        this.mapConfirmReset = false;
        if (mapCfg) {
          this.resetMapExpedition(mapCfg.id);
          this.visitSeed = (this.visitSeed * 1664525 + 1013904223) >>> 0 || 7;
          this.addLog(`New expedition started in ${mapCfg.name}.`);
          this.enterDungeonMap(mapCfg.index, 1, false);
          this.queueSound('door');
        }
      } else if (input.wasCodeJustPressed('KeyN') || input.wasCodeJustPressed('Backspace')) {
        this.mapConfirmReset = false;
        this.queueSound('menuMove');
      }
      return;
    }

    if (this.mapConfirmLeave) {
      if (input.has('confirm') || input.wasCodeJustPressed('KeyY')) {
        this.mapConfirmLeave = false;
        if (this.returnScreen === 'dungeon') {
          const prevFs = this.activeFloor;
          if (prevFs) prevFs.hasKey = this.floorHasKey;
          this.mapLeftAt[this.currentMapConfig.id] = Date.now();
        }
        this.autosave();
        if (this.pendingLeaveTargetIdx === 0) {
          this.returnScreen = 'town';
          this.screen = 'town';
          this.placeAtTownPortal();
          this.townNotice = 'Returned to Emberfall.';
          this.queueSound('door');
        } else {
          const targetIdx = this.pendingLeaveTargetIdx - 1;
          this.enterDungeonMap(targetIdx, 1, targetIdx !== this.currentMapIndex);
          this.queueSound('door');
        }
      } else if (input.wasCodeJustPressed('KeyN') || input.wasCodeJustPressed('Backspace')) {
        this.mapConfirmLeave = false;
        this.queueSound('menuMove');
      }
      return;
    }

    const total = MAPS_CONFIG.length + 1; // 0 = TOWN, 1..8 = maps
    if (input.wasCodeJustPressed('KeyM') || input.wasCodeJustPressed('Backspace')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    if (input.has('up')) {
      this.mapCursor = (this.mapCursor + total - 1) % total;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.mapCursor = (this.mapCursor + 1) % total;
      this.queueSound('menuMove');
    } else if (input.wasCodeJustPressed('KeyR') && this.mapCursor > 0) {
      const mapCfg = MAPS_CONFIG[this.mapCursor - 1]!;
      if (!this.isMapUnlocked(mapCfg)) {
        this.queueSound('blocked');
        return;
      }
      this.mapConfirmReset = true;
      this.queueSound('menuMove');
    } else if (input.has('confirm')) {
      if (this.mapCursor === 0) {
        if (this.returnScreen === 'town') {
          this.screen = 'town';
          return;
        }
        this.pendingLeaveTargetIdx = 0;
        this.mapConfirmLeave = true;
        this.queueSound('menuMove');
        return;
      }

      const mapCfg = MAPS_CONFIG[this.mapCursor - 1]!;
      if (!this.isMapUnlocked(mapCfg)) {
        this.queueSound('blocked');
        return;
      }

      if (this.returnScreen === 'dungeon') {
        this.pendingLeaveTargetIdx = this.mapCursor;
        this.mapConfirmLeave = true;
        this.queueSound('menuMove');
      } else {
        this.enterDungeonMap(mapCfg.index, 1, true);
        this.queueSound('door');
      }
    }
  }

  // ==================== CHARACTER, INVENTORY, JOURNAL ====================

  private updateCharScreen(input: InputState): void {
    const statKeys: StatKey[] = ['str', 'agi', 'vit', 'ene'];
    if (input.wasCodeJustPressed('KeyC') || input.wasCodeJustPressed('Backspace')) {
      this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    if (input.has('up')) {
      this.charCursor = (this.charCursor + 3) % 4;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.charCursor = (this.charCursor + 1) % 4;
      this.queueSound('menuMove');
    } else if (
      input.has('right') ||
      input.wasCodeJustPressed('Equal') ||
      input.wasCodeJustPressed('NumpadAdd')
    ) {
      const pendingTotal =
        this.pendingStats.str + this.pendingStats.agi + this.pendingStats.vit + this.pendingStats.ene;
      if (pendingTotal < this.unspentPoints) {
        const key = statKeys[this.charCursor]!;
        this.pendingStats[key]++;
        this.queueSound('menuMove');
      } else {
        this.queueSound('blocked');
      }
    } else if (
      input.has('left') ||
      input.wasCodeJustPressed('Minus') ||
      input.wasCodeJustPressed('NumpadSubtract')
    ) {
      const key = statKeys[this.charCursor]!;
      if (this.pendingStats[key] > 0) {
        this.pendingStats[key]--;
        this.queueSound('menuMove');
      }
    } else if (input.has('confirm')) {
      const addTotal =
        this.pendingStats.str + this.pendingStats.agi + this.pendingStats.vit + this.pendingStats.ene;
      if (addTotal > 0) {
        this.stats.str += this.pendingStats.str;
        this.stats.agi += this.pendingStats.agi;
        this.stats.vit += this.pendingStats.vit;
        this.stats.ene += this.pendingStats.ene;
        this.unspentPoints -= addTotal;
        this.hp = Math.min(this.maxHp, this.hp + this.pendingStats.vit * 5);
        this.ep = Math.min(this.maxEp, this.ep + this.pendingStats.ene * 4);
        this.pendingStats = { str: 0, agi: 0, vit: 0, ene: 0 };
        this.addLog('Stat points confirmed.');
        this.queueSound('select');
        this.autosave();
      } else {
        this.screen = this.returnScreen;
        this.queueSound('menuMove');
      }
    }
  }

  private updateInvScreen(input: InputState): void {
    if (input.wasCodeJustPressed('KeyI') || input.wasCodeJustPressed('Backspace')) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    if (input.wasCodeJustPressed('Tab')) {
      this.invFocus = this.invFocus === 'bag' ? 'equipped' : 'bag';
      this.queueSound('menuMove');
      return;
    }

    if (this.invFocus === 'equipped') {
      const slots: EquipSlot[] = ['weapon', 'armor', 'charm'];
      if (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('KeyW')) {
        this.invEquipCursor = (this.invEquipCursor + 2) % 3;
        this.queueSound('menuMove');
      } else if (input.wasCodeJustPressed('ArrowDown') || input.wasCodeJustPressed('KeyS')) {
        this.invEquipCursor = (this.invEquipCursor + 1) % 3;
        this.queueSound('menuMove');
      } else if (
        input.has('confirm') ||
        input.wasCodeJustPressed('KeyU') ||
        input.wasCodeJustPressed('KeyE')
      ) {
        this.unequipSlot(slots[this.invEquipCursor]!);
      }
      return;
    }

    const len = this.inventory.length;
    if (len === 0) return;

    if (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('KeyW')) {
      this.invCursor = (this.invCursor + len - 1) % len;
      this.queueSound('menuMove');
    } else if (
      input.wasCodeJustPressed('ArrowDown') ||
      (this.returnScreen !== 'town' && input.wasCodeJustPressed('KeyS'))
    ) {
      this.invCursor = (this.invCursor + 1) % len;
      this.queueSound('menuMove');
    } else if (
      input.has('confirm') ||
      input.wasCodeJustPressed('KeyU') ||
      input.wasCodeJustPressed('KeyE')
    ) {
      this.useOrEquipInventoryItem(this.invCursor);
    } else if (
      input.wasCodeJustPressed('KeyD') ||
      input.wasCodeJustPressed('KeyX') ||
      input.wasCodeJustPressed('Delete')
    ) {
      const removed = this.inventory.splice(this.invCursor, 1)[0];
      if (removed) {
        this.addLog(`${this.heroName} dropped ${removed.name}.`);
        this.invCursor = Math.min(this.invCursor, Math.max(0, this.inventory.length - 1));
        this.queueSound('turn');
        this.autosave();
      }
    } else if (input.wasCodeJustPressed('KeyS') && this.returnScreen === 'town') {
      this.sellInventoryItemAt(this.invCursor);
    }
  }

  public unequipSlot(slot: EquipSlot): boolean {
    const cur = this.equipped[slot];
    if (!cur) {
      this.addLog(`No ${slot} equipped.`);
      this.queueSound('blocked');
      return false;
    }
    if (this.inventory.length >= GAME2_CONFIG.inventoryCapacity) {
      this.addLog('Bag full! Cannot unequip.');
      this.queueSound('blocked');
      return false;
    }
    this.equipped[slot] = null;
    this.inventory.push(cur);
    this.hp = Math.min(this.maxHp, this.hp);
    this.ep = Math.min(this.maxEp, this.ep);
    this.addLog(`${this.heroName} unequipped ${cur.name}.`);
    this.queueSound('select');
    this.autosave();
    return true;
  }

  public useOrEquipInventoryItem(idx: number): boolean {
    const item = this.inventory[idx];
    if (!item) return false;
    if (item.kind === 'potion') {
      if (item.restoresEp) {
        if (this.ep >= this.maxEp) {
          this.addLog('Energy is already full.');
          this.queueSound('blocked');
          return false;
        }
        this.ep = Math.min(this.maxEp, this.ep + item.power);
        this.addLog(`${this.heroName} drank ${item.name} (+${item.power} EP).`);
      } else {
        if (this.hp >= this.maxHp) {
          this.addLog('Health is already full.');
          this.queueSound('blocked');
          return false;
        }
        this.hp = Math.min(this.maxHp, this.hp + item.power);
        this.addLog(`${this.heroName} drank ${item.name} (+${item.power} HP).`);
      }
      this.inventory.splice(idx, 1);
      this.invCursor = Math.min(this.invCursor, Math.max(0, this.inventory.length - 1));
      this.queueSound('pickup');
      this.autosave();
      return true;
    }

    if (item.kind === 'trinket') {
      this.addLog(`${item.name} has no effect. Sell it in town for ${getItemSellValue(item)}g.`);
      this.queueSound('blocked');
      return false;
    }

    // Gear equip
    if (this.level < item.reqLevel || this.stats.str < item.reqStr) {
      this.addLog(`Cannot equip: needs LV ${item.reqLevel} & STR ${item.reqStr}.`);
      this.queueSound('blocked');
      return false;
    }
    const prev = this.equipped[item.slot];
    this.equipped[item.slot] = item;
    this.inventory.splice(idx, 1);
    if (prev) {
      this.inventory.splice(idx, 0, prev);
    }
    this.hp = Math.min(this.maxHp, this.hp);
    this.ep = Math.min(this.maxEp, this.ep);
    this.invCursor = Math.min(this.invCursor, Math.max(0, this.inventory.length - 1));
    this.addLog(`${this.heroName} equipped ${item.name}.`);
    this.queueSound('select');
    this.autosave();
    return true;
  }

  private updateJournalScreen(input: InputState): void {
    if (
      input.wasCodeJustPressed('KeyJ') ||
      input.wasCodeJustPressed('Backspace') ||
      input.has('confirm')
    ) {
      this.screen = this.returnScreen;
      this.queueSound('menuMove');
      return;
    }
    const len = Math.max(1, this.activeQuests.length);
    if (input.has('up')) {
      this.journalCursor = (this.journalCursor + len - 1) % len;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.journalCursor = (this.journalCursor + 1) % len;
      this.queueSound('menuMove');
    }
  }

  // ==================== DUNGEON EXPLORATION & TURN-BASED COMBAT ====================

  private updateDungeon(input: InputState): void {
    if (input.wasCodeJustPressed('F2')) {
      this.debugView = !this.debugView;
      this.queueSound('menuMove');
      return;
    }
    if (input.wasCodeJustPressed('Tab')) {
      this.openSubScreen('fullMap');
      return;
    }
    if (input.wasCodeJustPressed('KeyM')) {
      this.openSubScreen('mapSelect');
      return;
    }
    if (input.wasCodeJustPressed('KeyC')) {
      this.openSubScreen('charScreen');
      return;
    }
    if (input.wasCodeJustPressed('KeyI')) {
      this.openSubScreen('invScreen');
      return;
    }
    if (input.wasCodeJustPressed('KeyJ')) {
      this.openSubScreen('journalScreen');
      return;
    }
    if (input.wasCodeJustPressed('KeyH') || input.wasCodeJustPressed('F1')) {
      this.openSubScreen('helpScreen');
      return;
    }
    if (input.wasCodeJustPressed('KeyV')) {
      this.toggleLayoutMode();
      return;
    }
    if (input.wasCodeJustPressed('KeyO')) {
      this.openSubScreen('optionsScreen');
      return;
    }
    if (input.wasCodeJustPressed('KeyT')) {
      this.teleportToTown();
      return;
    }

    // Tiny Skill Menu inside Corridor View
    if (this.skillMenuOpen) {
      if (input.wasCodeJustPressed('Backspace')) {
        this.skillMenuOpen = false;
        this.queueSound('menuMove');
        return;
      }
      if (input.has('up')) {
        this.skillCursor = (this.skillCursor + 2) % 3;
        this.queueSound('menuMove');
        return;
      }
      if (input.has('down')) {
        this.skillCursor = (this.skillCursor + 1) % 3;
        this.queueSound('menuMove');
        return;
      }
      if (input.has('num1')) {
        this.castSkill(0);
        return;
      }
      if (input.has('num2')) {
        this.castSkill(1);
        return;
      }
      if (input.has('num3')) {
        this.castSkill(2);
        return;
      }
      if (input.has('confirm')) {
        this.castSkill(this.skillCursor);
        return;
      }
      return;
    }

    if (input.has('num2')) {
      this.skillMenuOpen = true;
      this.queueSound('menuMove');
      return;
    }
    if (input.has('num1')) {
      if (this.useQuickHealPotion()) {
        this.advanceTurnAfterPlayerAction();
      }
      return;
    }

    // Turning in place does NOT trigger monster turn (tactical look)
    if (input.has('left')) {
      this.playerPos.facing = ((this.playerPos.facing + 3) % 4) as Facing;
      this.startTransition('turnLeft');
      this.revealAroundPlayer();
      this.queueSound('turn');
      return;
    }
    if (input.has('right')) {
      this.playerPos.facing = ((this.playerPos.facing + 1) % 4) as Facing;
      this.startTransition('turnRight');
      this.revealAroundPlayer();
      this.queueSound('turn');
      return;
    }

    // Attack in front with SPACE (or ENTER if facing a monster / standing on stairs)
    if (input.wasCodeJustPressed('Space')) {
      if (this.tryAttackInFront(1.0, 0)) {
        this.advanceTurnAfterPlayerAction();
      } else {
        this.addLog('No monster directly ahead.');
        this.queueSound('blocked');
      }
      return;
    }

    if (input.wasCodeJustPressed('Enter')) {
      const fx = this.playerPos.x + DX[this.playerPos.facing]!;
      const fy = this.playerPos.y + DY[this.playerPos.facing]!;
      if (this.monsterAt(fx, fy)) {
        if (this.tryAttackInFront(1.0, 0)) {
          this.advanceTurnAfterPlayerAction();
        }
        return;
      }
      const floor = this.activeFloor;
      const curTile = floor?.tiles[this.playerPos.y]?.[this.playerPos.x];
      if (curTile === '>' && this.currentFloor < GAME2_CONFIG.floorsPerMap) {
        this.queueSound('door');
        this.enterFloor(this.currentFloor + 1, 'up');
        this.autosave();
      } else if (curTile === '<' && this.currentFloor > 1) {
        this.queueSound('door');
        this.enterFloor(this.currentFloor - 1, 'down');
        this.autosave();
      }
      return;
    }

    // Movement (W/UP forward bumps to attack monster!)
    if (input.has('up')) {
      const dx = DX[this.playerPos.facing]!;
      const dy = DY[this.playerPos.facing]!;
      this.tryMoveOrBump(dx, dy, 'forward', true);
    } else if (input.has('down')) {
      const dx = -DX[this.playerPos.facing]!;
      const dy = -DY[this.playerPos.facing]!;
      this.tryMoveOrBump(dx, dy, 'back', false);
    } else if (input.has('strafeLeft')) {
      const lf = (this.playerPos.facing + 3) % 4;
      this.tryMoveOrBump(DX[lf]!, DY[lf]!, 'strafeLeft', false);
    } else if (input.has('strafeRight')) {
      const rf = (this.playerPos.facing + 1) % 4;
      this.tryMoveOrBump(DX[rf]!, DY[rf]!, 'strafeRight', false);
    }
  }

  private startTransition(kind: DungeonTransition['kind']): void {
    this.transition.active = true;
    this.transition.kind = kind;
    this.transition.progress = 0;
    this.transitionElapsed = 0;
  }

  public monsterAt(x: number, y: number): MonsterInstance | null {
    const fl = this.activeFloor;
    if (!fl) return null;
    return fl.monsters.find((m) => !m.dead && m.x === x && m.y === y && m.hp > 0) ?? null;
  }

  public dyingMonsterAt(x: number, y: number): DyingMonster | null {
    return this.dyingMonsters.find((d) => d.x === x && d.y === y) ?? null;
  }

  public revealAroundPlayer(): void {
    const fl = this.activeFloor;
    if (!fl) return;
    const { x, y, facing } = this.playerPos;

    // 1. Immediate 3x3 vicinity + corridor raycast
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (ny >= 0 && ny < fl.height && nx >= 0 && nx < fl.width) {
          fl.visited[ny]![nx] = true;
        }
      }
    }
    for (let d = 1; d <= 5; d++) {
      const lx = x + DX[facing]! * d;
      const ly = y + DY[facing]! * d;
      if (ly < 0 || ly >= fl.height || lx < 0 || lx >= fl.width) break;
      fl.visited[ly]![lx] = true;
      const t = fl.tiles[ly]![lx]!;
      if (t === '#' || t === 'D' || t === '+') break;
    }

    // 2. Stepping into a room reveals the ENTIRE lit room + perimeter walls & doors!
    const rid = fl.roomIdGrid[y]?.[x] ?? -1;
    if (rid >= 0) {
      const room = fl.rooms[rid];
      if (room) {
        for (let ry = room.y - 1; ry <= room.y + room.h; ry++) {
          for (let rx = room.x - 1; rx <= room.x + room.w; rx++) {
            if (ry >= 0 && ry < fl.height && rx >= 0 && rx < fl.width) {
              fl.visited[ry]![rx] = true;
            }
          }
        }
        if (rid !== this.lastVisitedRoomId) {
          this.lastVisitedRoomId = rid;
          this.currentRoomName = room.name;
          this.addLog(`Entered ${room.name}.`);
        }
      }
    } else {
      this.lastVisitedRoomId = -1;
      this.currentRoomName = 'Corridor';
    }
  }

  private useQuickHealPotion(): boolean {
    const idx = this.inventory.findIndex((i) => i.kind === 'potion' && !i.restoresEp);
    if (idx < 0) {
      this.addLog('No healing potions left!');
      this.queueSound('blocked');
      return false;
    }
    return this.useOrEquipInventoryItem(idx);
  }

  public castSkill(skillIndex: number): boolean {
    const skill = SKILLS[skillIndex];
    if (!skill) return false;
    this.skillMenuOpen = false;

    if (this.level < skill.unlockLevel) {
      this.addLog(`${skill.name} unlocks at LV ${skill.unlockLevel}.`);
      this.queueSound('blocked');
      return false;
    }
    if (this.ep < skill.epCost) {
      this.addLog(`Need ${skill.epCost} EP for ${skill.name}.`);
      this.queueSound('blocked');
      return false;
    }

    if (skill.id === 'power_strike') {
      const fx = this.playerPos.x + DX[this.playerPos.facing]!;
      const fy = this.playerPos.y + DY[this.playerPos.facing]!;
      if (!this.monsterAt(fx, fy)) {
        this.addLog('No monster ahead for Power Strike.');
        this.queueSound('blocked');
        return false;
      }
      this.ep -= skill.epCost;
      this.tryAttackInFront(GAME2_CONFIG.powerStrikeMultiplier, GAME2_CONFIG.powerStrikeFlatBonus, true);
      this.advanceTurnAfterPlayerAction();
      return true;
    }

    if (skill.id === 'heal') {
      this.ep -= skill.epCost;
      const amt = Math.round(this.maxHp * 0.35 + this.stats.ene * 2);
      this.hp = Math.min(this.maxHp, this.hp + amt);
      this.poisonTurns = 0;
      this.burnTurns = 0;
      this.addLog(`${this.heroName} casts HEAL (+${amt} HP, cured)!`);
      this.queueSound('pickup');
      this.queueFlash(0.5);
      this.advanceTurnAfterPlayerAction();
      return true;
    }

    if (skill.id === 'guard') {
      this.ep -= skill.epCost;
      this.guardTurns = GAME2_CONFIG.guardDurationTurns;
      this.addLog(`${this.heroName} casts GUARD (${this.guardTurns} turns)!`);
      this.queueSound('select');
      this.advanceTurnAfterPlayerAction();
      return true;
    }
    return false;
  }

  private tryMoveOrBump(
    dx: number,
    dy: number,
    kind: DungeonTransition['kind'],
    allowBumpAttack: boolean
  ): boolean {
    const fl = this.activeFloor;
    if (!fl) return false;
    const nx = this.playerPos.x + dx;
    const ny = this.playerPos.y + dy;
    if (ny < 0 || ny >= fl.height || nx < 0 || nx >= fl.width) {
      this.queueSound('blocked');
      return false;
    }

    const foe = this.monsterAt(nx, ny);
    if (foe) {
      if (allowBumpAttack) {
        this.tryAttackInFront(1.0, 0);
        this.advanceTurnAfterPlayerAction();
        return true;
      }
      this.addLog(`${foe.def.name} blocks the way.`);
      this.queueSound('blocked');
      return false;
    }

    const tile = fl.tiles[ny]![nx]!;
    if (tile === '#') {
      this.queueSound('blocked');
      return false;
    }
    if (tile === 'D') {
      if (!this.floorHasKey) {
        this.addLog(`Locked! Need ${this.currentMapConfig.keyName}.`);
        this.queueSound('blocked');
        return false;
      }
      this.floorHasKey = false;
      fl.hasKey = false;
      fl.tiles[ny]![nx] = '.';
      this.addLog(`${this.heroName} unlocked door with ${this.currentMapConfig.keyName}!`);
      this.queueSound('door');
      this.queueFlash(0.55);
    } else if (tile === '+') {
      fl.tiles[ny]![nx] = '.';
      this.addLog(`${this.heroName} opened door.`);
      this.queueSound('door');
    }

    this.playerPos.x = nx;
    this.playerPos.y = ny;
    this.startTransition(kind);
    this.revealAroundPlayer();
    this.queueSound('step');

    const switchedFloor = this.handleFloorTilePickup(nx, ny, tile);
    if (!switchedFloor) {
      this.advanceTurnAfterPlayerAction();
    }
    return true;
  }

  private handleFloorTilePickup(x: number, y: number, tile: string): boolean {
    const fl = this.activeFloor;
    if (!fl) return false;
    const mapCfg = this.currentMapConfig;

    if (tile === 'K') {
      fl.tiles[y]![x] = '.';
      this.floorHasKey = true;
      fl.hasKey = true;
      this.addLog(`${this.heroName} found ${mapCfg.keyName}!`);
      this.queueSound('pickup');
      this.queueFlash(0.45);
    } else if (tile === '?') {
      fl.tiles[y]![x] = '.';
      this.addLog(`${this.heroName} found ${mapCfg.questItemName}!`);
      this.queueSound('pickup');
      this.queueFlash(0.45);
      this.recordQuestEvent('collect', mapCfg.id, 'quest_item');
    } else if (tile === 'o') {
      if (this.inventory.length >= GAME2_CONFIG.inventoryCapacity) {
        this.addLog('Found trinket, but backpack is full (20/20)!');
        this.queueSound('blocked');
      } else {
        const trinket = generateTrinket(mapCfg);
        fl.tiles[y]![x] = '.';
        this.inventory.push(trinket);
        this.addLog(`Found ${trinket.name} (worth ${trinket.value}g)`);
        this.queueSound('pickup');
        this.queueFlash(0.35);
      }
    } else if (tile === 'C') {
      fl.tiles[y]![x] = '.';
      const goldFind = Math.round((12 + Math.random() * 14) * mapCfg.tierMultiplier);
      this.gold += goldFind;
      const roll = Math.random();
      if (this.inventory.length < GAME2_CONFIG.inventoryCapacity && roll < 0.48) {
        const slots: EquipSlot[] = ['weapon', 'armor', 'charm'];
        const gear = generateGear(mapCfg.lootTier, slots[Math.floor(Math.random() * slots.length)]!);
        this.inventory.push(gear);
        this.addLog(`Chest: +${goldFind}G`);
        this.addLog(formatLootComparisonLine(gear, this.equipped, this.stats, this.level));
      } else if (this.inventory.length < GAME2_CONFIG.inventoryCapacity && roll < 0.72) {
        const pot = createPotionItem(
          mapCfg.lootTier >= 5 ? 'pot_large' : mapCfg.lootTier >= 3 ? 'pot_med' : 'pot_small'
        );
        this.inventory.push(pot);
        this.addLog(`Chest: +${goldFind}G & ${pot.name}!`);
      } else if (this.inventory.length < GAME2_CONFIG.inventoryCapacity) {
        const trinket = generateTrinket(mapCfg);
        this.inventory.push(trinket);
        this.addLog(`Chest: +${goldFind}G! Found ${trinket.name} (worth ${trinket.value}g)`);
      } else {
        this.addLog(`Chest: +${goldFind}G! (Bag full)`);
      }
      this.queueSound('pickup');
      this.queueFlash(0.55);
    } else if (tile === '>' && this.currentFloor < GAME2_CONFIG.floorsPerMap) {
      this.queueSound('door');
      this.queueFlash(0.6);
      this.enterFloor(this.currentFloor + 1, 'up');
      this.autosave();
      return true;
    } else if (tile === '<' && this.currentFloor > 1) {
      this.queueSound('door');
      this.queueFlash(0.6);
      this.enterFloor(this.currentFloor - 1, 'down');
      this.autosave();
      return true;
    }
    return false;
  }

  public tryAttackInFront(dmgMult = 1.0, flatBonus = 0, bonusHit = false): boolean {
    const fl = this.activeFloor;
    if (!fl) return false;
    const fx = this.playerPos.x + DX[this.playerPos.facing]!;
    const fy = this.playerPos.y + DY[this.playerPos.facing]!;
    const foe = this.monsterAt(fx, fy);
    if (!foe) return false;

    foe.awake = true;
    const slowPenalty = this.slowTurns > 0 ? 0.08 : 0;
    const hitChance = Math.max(
      GAME2_CONFIG.minHitChance,
      Math.min(
        GAME2_CONFIG.maxHitChance,
        GAME2_CONFIG.baseHitChance +
          (this.stats.agi - 5) * GAME2_CONFIG.agilityHitBonusPerPoint +
          (bonusHit ? 0.14 : 0) -
          slowPenalty
      )
    );
    if (Math.random() > hitChance) {
      this.addLog(`${this.heroName} swings at ${foe.def.name} and misses!`);
      this.queueSound('turn');
      return true;
    }

    const critChance = Math.min(
      0.45,
      GAME2_CONFIG.baseCritChance + (this.stats.agi - 5) * GAME2_CONFIG.agilityCritPerPoint
    );
    const isCrit = Math.random() < critChance;
    const baseDmg = Math.max(1, this.totalAtk + flatBonus - foe.def.def);
    const dmg = Math.max(1, Math.round(baseDmg * dmgMult * (isCrit ? GAME2_CONFIG.critMultiplier : 1)));
    foe.hp = Math.max(0, foe.hp - dmg);
    this.hitFlashMonsterUid = foe.uid;
    this.hitFlashTimer = 0.22;

    this.addLog(
      isCrit
        ? `CRIT! ${this.heroName} strikes ${foe.def.name} for ${dmg} DMG!`
        : `${this.heroName} hits ${foe.def.name} for ${dmg} DMG.`
    );
    this.queueSound('hit');
    this.queueFlash(isCrit ? 0.85 : 0.55);

    if (foe.hp <= 0) {
      this.handleMonsterKilled(foe);
    }
    return true;
  }

  private handleMonsterKilled(foe: MonsterInstance): void {
    const fl = this.activeFloor;
    if (!fl || foe.dead) return;
    const mapCfg = this.currentMapConfig;

    foe.dead = true;
    foe.hp = 0;

    // Brief death pose in 3D view before disappearing
    this.dyingMonsters.push({
      def: foe.def,
      x: foe.x,
      y: foe.y,
      isBoss: foe.isBoss,
      timer: 0.28,
    });

    this.slainCount++;

    const goldDrop =
      foe.def.goldMin +
      Math.floor(Math.random() * (foe.def.goldMax - foe.def.goldMin + 1));
    this.gold += goldDrop;
    this.addLog(`${foe.def.name} slain! +${foe.def.exp}EXP +${goldDrop}G`);

    const dropRoll = Math.random();
    if (this.inventory.length < GAME2_CONFIG.inventoryCapacity && (foe.isBoss || dropRoll < 0.34)) {
      if (!foe.isBoss && dropRoll < 0.14) {
        const trinket = generateTrinket(mapCfg);
        this.inventory.push(trinket);
        this.addLog(`Found ${trinket.name} (worth ${trinket.value}g)`);
      } else if (!foe.isBoss && dropRoll < 0.24) {
        const pot = createPotionItem(
          mapCfg.lootTier >= 5 ? 'pot_large' : mapCfg.lootTier >= 3 ? 'pot_med' : 'pot_small'
        );
        this.inventory.push(pot);
        this.addLog(`Looted ${pot.name}!`);
      } else {
        const slots: EquipSlot[] = ['weapon', 'armor', 'charm'];
        const gear = generateGear(mapCfg.lootTier, slots[Math.floor(Math.random() * slots.length)]!);
        this.inventory.push(gear);
        this.addLog(formatLootComparisonLine(gear, this.equipped, this.stats, this.level));
      }
    }

    if (foe.isBoss) {
      fl.bossDefeated = true;
      if (!this.defeatedBossMapIds.includes(mapCfg.id)) {
        this.defeatedBossMapIds.push(mapCfg.id);
      }
      this.queueSound('victory');
      this.queueFlash(1.0);
      this.recordQuestEvent('boss', mapCfg.id, foe.def.id);
    } else {
      this.queueSound('pickup');
      this.recordQuestEvent('kill', mapCfg.id, foe.def.id);
    }

    this.grantExp(foe.def.exp);
  }

  public grantExp(amount: number): void {
    if (this.level >= GAME2_CONFIG.maxLevel) return;
    this.exp += amount;
    let leveled = false;
    while (this.level < GAME2_CONFIG.maxLevel) {
      const need = GAME2_CONFIG.expToNextLevel(this.level);
      if (this.exp < need) break;
      this.exp -= need;
      this.level++;
      this.unspentPoints += GAME2_CONFIG.statPointsPerLevel;
      this.hp = this.maxHp;
      this.ep = this.maxEp;
      leveled = true;
      this.addLog(`LEVEL UP! ${this.heroName} LV ${this.level} (+${GAME2_CONFIG.statPointsPerLevel} PTS)`);
    }
    if (leveled) {
      this.queueSound('victory');
      this.queueFlash(0.9);
      this.autosave();
    }
  }

  private advanceTurnAfterPlayerAction(): void {
    const fl = this.activeFloor;
    if (!fl) return;

    this.stepCount++;

    if (this.poisonTurns <= 0 && this.burnTurns <= 0) {
      if (this.stepCount % GAME2_CONFIG.hpRegenInterval(this.stats.vit) === 0 && this.hp < this.maxHp) {
        this.hp = Math.min(this.maxHp, this.hp + 1);
      }
    }
    if (this.stepCount % GAME2_CONFIG.epRegenInterval(this.stats.ene) === 0 && this.ep < this.maxEp) {
      this.ep = Math.min(this.maxEp, this.ep + 1);
    }

    if (this.poisonTurns > 0) {
      this.poisonTurns--;
      const dmg = Math.max(1, Math.round(this.maxHp * 0.04));
      this.hp = Math.max(0, this.hp - dmg);
      this.addLog(`Poison deals ${dmg} DMG.`);
    }
    if (this.burnTurns > 0) {
      this.burnTurns--;
      const dmg = Math.max(2, Math.round(this.maxHp * 0.05));
      this.hp = Math.max(0, this.hp - dmg);
      this.addLog(`Burn deals ${dmg} DMG.`);
    }
    if (this.slowTurns > 0) this.slowTurns--;
    if (this.guardTurns > 0) this.guardTurns--;

    if (this.hp <= 0) {
      this.triggerDeath();
      return;
    }

    const px = this.playerPos.x;
    const py = this.playerPos.y;
    const snapshot = [...fl.monsters];
    for (const m of snapshot) {
      if (m.dead || m.hp <= 0) continue;
      const dist = Math.abs(m.x - px) + Math.abs(m.y - py);
      if (dist <= GAME2_CONFIG.aggroRange) {
        m.awake = true;
      }
      if (!m.awake) continue;

      if (dist === 1) {
        this.performMonsterAttack(m);
        if (this.hp <= 0) {
          this.triggerDeath();
          return;
        }
      } else {
        this.stepMonsterTowardPlayer(fl, m, px, py);
      }
    }
  }

  private performMonsterAttack(m: MonsterInstance): void {
    m.turnCounter++;
    const dodgePenalty = this.slowTurns > 0 ? 0.5 : 1.0;
    const dodgeChance =
      Math.max(0.02, Math.min(0.32, (this.stats.agi - 5) * GAME2_CONFIG.agilityDodgePerPoint)) *
      dodgePenalty;

    if (Math.random() < dodgeChance) {
      this.addLog(`${this.heroName} dodges ${m.def.name}'s blow!`);
      this.queueSound('turn');
      return;
    }

    if (
      m.def.special === 'summon' &&
      m.turnCounter % 4 === 0 &&
      this.activeFloor &&
      this.activeFloor.monsters.filter((x) => !x.dead && x.hp > 0).length < 10
    ) {
      const fl = this.activeFloor;
      for (let dir = 0; dir < 4; dir++) {
        const sx = m.x + DX[dir]!;
        const sy = m.y + DY[dir]!;
        if (
          sy > 0 &&
          sy < fl.height - 1 &&
          sx > 0 &&
          sx < fl.width - 1 &&
          fl.tiles[sy]![sx] === '.' &&
          !(sx === this.playerPos.x && sy === this.playerPos.y) &&
          !this.monsterAt(sx, sy)
        ) {
          const summoned = scaleMonsterForMap('skeleton', this.currentMapConfig);
          fl.monsters.push({
            uid: `sum_${Date.now()}_${Math.random()}`,
            templateId: 'skeleton',
            def: summoned,
            x: sx,
            y: sy,
            hp: summoned.hp,
            maxHp: summoned.hp,
            awake: true,
            turnCounter: 0,
            isBoss: false,
            dead: false,
          });
          this.addLog(`${m.def.name} summons a ${summoned.name}!`);
          return;
        }
      }
    }

    const isBossSpecial = m.isBoss && m.turnCounter % 3 === 0;
    const atkPower = isBossSpecial ? Math.round(m.def.atk * 1.35) : m.def.atk;
    let dmg = Math.max(1, atkPower - this.totalDef);
    if (this.guardTurns > 0) {
      dmg = Math.max(1, Math.round(dmg * GAME2_CONFIG.guardDamageFactor));
    }

    this.hp = Math.max(0, this.hp - dmg);
    this.addLog(
      isBossSpecial
        ? `${m.def.name} uses ${m.def.bossSpecialName ?? 'SPECIAL'}! -${dmg}HP`
        : `${m.def.name} hits ${this.heroName} for ${dmg} DMG!`
    );
    this.queueSound('hurt');
    this.queueFlash(isBossSpecial ? 0.9 : 0.7);

    if (m.def.special === 'poison' && Math.random() < 0.38) {
      this.poisonTurns = Math.max(this.poisonTurns, 3);
      this.addLog(`${this.heroName} is POISONED!`);
    } else if (m.def.special === 'slow' && Math.random() < 0.38) {
      this.slowTurns = Math.max(this.slowTurns, 2);
      this.addLog(`Frost SLOWS ${this.heroName}!`);
    } else if (m.def.special === 'burn' && Math.random() < 0.38) {
      this.burnTurns = Math.max(this.burnTurns, 2);
      this.addLog(`Flames BURN ${this.heroName}!`);
    } else if (m.def.special === 'drain' && Math.random() < 0.42) {
      const drained = Math.min(this.ep, Math.max(2, Math.round(this.currentMapConfig.lootTier * 1.5)));
      this.ep -= drained;
      if (drained > 0) this.addLog(`${m.def.name} drains ${drained} EP!`);
    }
  }

  private stepMonsterTowardPlayer(
    fl: FloorState,
    m: MonsterInstance,
    px: number,
    py: number
  ): void {
    const candidates: Array<{ nx: number; ny: number; d: number }> = [];
    for (let dir = 0; dir < 4; dir++) {
      const nx = m.x + DX[dir]!;
      const ny = m.y + DY[dir]!;
      if (ny <= 0 || ny >= fl.height - 1 || nx <= 0 || nx >= fl.width - 1) continue;
      if (nx === px && ny === py) continue;
      const t = fl.tiles[ny]![nx]!;
      if (t === '#' || t === 'D' || t === '+') continue;
      if (this.monsterAt(nx, ny)) continue;
      candidates.push({ nx, ny, d: Math.abs(nx - px) + Math.abs(ny - py) });
    }
    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.d - b.d);
    const curDist = Math.abs(m.x - px) + Math.abs(m.y - py);
    if (candidates[0]!.d <= curDist) {
      m.x = candidates[0]!.nx;
      m.y = candidates[0]!.ny;
    }
  }

  private triggerDeath(): void {
    const lost = Math.floor(this.gold * GAME2_CONFIG.deathGoldLossRatio);
    this.gold = Math.max(0, this.gold - lost);
    this.screen = 'deathScreen';
    this.addLog(`${this.heroName} has fallen! Lost ${lost} Gold.`);
    this.queueSound('defeat');
    this.queueFlash(1.0);
  }

  public respawnInTown(): void {
    this.hp = this.maxHp;
    this.ep = this.maxEp;
    this.poisonTurns = 0;
    this.burnTurns = 0;
    this.slowTurns = 0;
    this.guardTurns = 0;
    this.returnScreen = 'town';
    this.screen = 'town';
    this.placeAtTownPortal();
    this.townNotice = `Revived in Emberfall with full HP & EP.`;
    this.queueSound('select');
    this.autosave();
  }
}
