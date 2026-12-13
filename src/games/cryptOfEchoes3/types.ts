/**
 * ============================================================================
 * CRYPT OF ECHOES III — SHARED DATA TYPES
 * ============================================================================
 */

import type { BiomeId, Crypt3DisplayModeId, SeaLevelPreset, WorldSizeId } from './config';

export type ScreenMode =
  | 'title'
  | 'create'
  | 'generating'
  | 'preview'
  | 'playing'
  | 'inventory'
  | 'character'
  | 'journal'
  | 'worldmap'
  | 'dialogue'
  | 'shop'
  | 'help'
  | 'pause';

export type WeatherType = 'clear' | 'rain' | 'snow' | 'sandstorm' | 'fog' | 'thunder';

export type RealmFlavor = 'farmland' | 'mining' | 'port' | 'frontier' | 'wasteland';
export type ReputationTier = 'HOSTILE' | 'NEUTRAL' | 'FRIENDLY' | 'HONORED';

export interface RealmInfo {
  id: number;
  name: string;
  phonologyIndex: number;
  bannerColor: number;
  flavor: RealmFlavor;
  capitalX: number;
  capitalY: number;
}

export type SettlementKind =
  | 'capital'
  | 'city'
  | 'town'
  | 'village'
  | 'hamlet'
  | 'farm'
  | 'port'
  | 'fort'
  | 'castle'
  | 'watchtower'
  | 'shrine'
  | 'ruin_village'
  | 'bandit_camp'
  | 'hermit_hut'
  | 'caravan_camp';

export interface SettlementInfo {
  id: string;
  name: string;
  kind: SettlementKind;
  realmId: number;
  x: number; // world tile X
  y: number; // world tile Y
  radius: number; // footprint radius in tiles
  hasPort: boolean;
  ferryTargets: string[];
  hasInn: boolean;
  hasSmith: boolean;
  hasAlchemist: boolean;
  hasGuild: boolean;
  hasTemple: boolean;
  seed: number;
}

export type DungeonTheme =
  | 'cave'
  | 'mine'
  | 'frozen_crypt'
  | 'desert_tomb'
  | 'swamp_barrow'
  | 'volcanic_forge'
  | 'sunken_ruin'
  | 'fey_grove'
  | 'castle_dungeon'
  | 'ancient_ruin';

export interface DungeonEntranceInfo {
  id: string;
  name: string;
  theme: DungeonTheme;
  x: number;
  y: number;
  floors: number;
  danger: number;
  realmId: number;
  seed: number;
}

export interface MacroWorldData {
  seed: number;
  worldName: string;
  sizeId: WorldSizeId;
  seaLevelPreset: SeaLevelPreset;
  widthTiles: number;
  heightTiles: number;
  sampleStep: number;
  mw: number;
  mh: number;
  seaLevel: number;
  landFraction: number;
  longestRiverTiles: number;
  elevation: Float32Array; // mw * mh, [0..1]
  moisture: Float32Array; // mw * mh, [0..1]
  temperature: Float32Array; // mw * mh, [0..1]
  riverFlow: Uint16Array; // mw * mh, >0 means river
  roadMask: Uint8Array; // mw * mh, 1=road, 2=bridge/ford
  biome: Uint8Array; // mw * mh, index into BIOME_ORDER
  realmGrid: Int16Array; // mw * mh, -1 for unclaimed/ocean, else realm id
  realms: RealmInfo[];
  settlements: SettlementInfo[];
  dungeons: DungeonEntranceInfo[];
  startSettlementId: string;
  startX: number;
  startY: number;
}

export type TileKind =
  | 'deep_water'
  | 'water'
  | 'shallows'
  | 'sand'
  | 'ground'
  | 'road'
  | 'bridge'
  | 'ford'
  | 'tree'
  | 'giant_trunk'
  | 'giant_canopy'
  | 'boulder'
  | 'cliff'
  | 'lava'
  | 'wall'
  | 'window'
  | 'door_closed'
  | 'door_open'
  | 'locked_door'
  | 'secret_door'
  | 'floor_wood'
  | 'floor_stone'
  | 'carpet'
  | 'fence'
  | 'crop'
  | 'hearth'
  | 'bed'
  | 'table'
  | 'chair'
  | 'barrel'
  | 'crate'
  | 'shelf'
  | 'cauldron'
  | 'plant'
  | 'anvil'
  | 'altar'
  | 'board'
  | 'counter'
  | 'well'
  | 'fountain'
  | 'signpost'
  | 'gravestone'
  | 'campfire'
  | 'stairs_up'
  | 'stairs_down'
  | 'chest_closed'
  | 'chest_open'
  | 'chasm'
  | 'trap_hidden'
  | 'trap_revealed'
  | 'lever_off'
  | 'lever_on'
  | 'gate_closed'
  | 'gate_open'
  | 'bars'
  | 'crystal'
  | 'mushroom_glow'
  | 'web'
  | 'bones'
  | 'dungeon_entrance';

export interface BuildingFootprint {
  id: string;
  kind: 'house' | 'inn' | 'shop' | 'smithy' | 'alchemist' | 'temple' | 'guild' | 'barn' | 'warehouse' | 'keep';
  name: string;
  x0: number;
  y0: number;
  w: number;
  h: number;
  doorX: number;
  doorY: number;
  roofChar: string;
  roofFg: number;
  roofBg: number;
}

export interface ChunkTileFlags {
  walkable: boolean;
  blocksSight: boolean;
  buildingId: string | null; // if non-null, roof hides interior when outside
  canopy: boolean; // giant tree canopy hides ground under it until player stands under
}

export type StructureStyleId =
  | 'village'
  | 'city'
  | 'castle'
  | 'ruins'
  | 'frozen'
  | 'desert'
  | 'swamp'
  | 'fey'
  | 'cave'
  | 'mine'
  | 'crypt';

export type StampKind =
  | 'tree_oak'
  | 'tree_pine'
  | 'tree_birch'
  | 'tree_palm'
  | 'tree_dead'
  | 'tree_magic'
  | 'tree_giant'
  | 'bush'
  | 'rock'
  | 'log'
  | 'stump'
  | 'cactus'
  | 'mushroom'
  | 'reeds'
  | 'flower_patch'
  | 'grave'
  | 'bridge_h'
  | 'bridge_v'
  | 'signpost'
  | 'campfire'
  | 'well'
  | 'fountain'
  | 'market_stall'
  | 'cart'
  | 'boat'
  | 'dock'
  | 'ruins'
  | 'monolith'
  | 'shrine'
  | 'cave_mouth'
  | 'stairs'
  | 'gate'
  | 'tower'
  | 'tent';

export interface ChunkStampInstance {
  id: string;
  kind: StampKind;
  wx: number; // anchor world tile X
  wy: number; // anchor world tile Y
  variant: number;
  style: StructureStyleId;
  label?: string;
}

export interface ChunkData {
  cx: number;
  cy: number;
  lastUsedFrame: number;
  byteSize: number;
  biome: Uint8Array; // 64*64
  kind: Uint8Array; // 64*64 index into TILE_KIND_LIST
  glyph: string[]; // 64*64
  fg: Uint8Array; // 64*64
  bg: Uint8Array; // 64*64
  flags: Uint8Array; // bit0=walkable, bit1=blocksSight, bit2=canopy, bit3=indoor, bit4=roof
  buildingMap: Map<number, string>; // localIdx -> buildingId
  buildings: BuildingFootprint[];
  signposts: Map<number, string>; // localIdx -> signpost text
  dungeonLinks: Map<number, string>; // localIdx -> dungeonId
  stamps?: ChunkStampInstance[];
}

export type EquipSlot =
  | 'head'
  | 'body'
  | 'legs'
  | 'boots'
  | 'gloves'
  | 'mainHand'
  | 'offHand'
  | 'ring'
  | 'amulet'
  | 'light';

export type ItemCategory =
  | 'weapon'
  | 'armor'
  | 'potion'
  | 'food'
  | 'ammo'
  | 'scroll'
  | 'book'
  | 'key'
  | 'gem'
  | 'tool'
  | 'light'
  | 'quest';

export type WeaponClass = 'knife' | 'sword' | 'axe' | 'mace' | 'spear' | 'bow' | 'crossbow' | 'staff';

export interface ItemDef {
  uid: string; // unique template or instance id
  templateId: string;
  name: string;
  category: ItemCategory;
  slot?: EquipSlot;
  weaponClass?: WeaponClass;
  glyph: string;
  fg: number;
  tier: number;
  atk?: number;
  def?: number;
  hpBonus?: number;
  epBonus?: number;
  strBonus?: number;
  agiBonus?: number;
  vitBonus?: number;
  engBonus?: number;
  range?: number;
  cooldown?: number; // seconds between swings
  reqStr?: number;
  reqLvl?: number;
  healHp?: number;
  restoreEp?: number;
  feedAmount?: number;
  poisonRisk?: boolean;
  identified?: boolean;
  burnSec?: number;
  maxBurnSec?: number;
  warmth?: number;
  waterCharges?: number;
  value: number;
  stackable: boolean;
  count: number;
  isUnique?: boolean;
  isQuestItem?: boolean;
  questId?: string;
  desc: string;
}

export type EntityKind = 'monster' | 'animal' | 'npc' | 'boss';

export type NpcRole =
  | 'villager'
  | 'shopkeeper'
  | 'guard'
  | 'innkeeper'
  | 'blacksmith'
  | 'alchemist'
  | 'priest'
  | 'farmer'
  | 'fisherman'
  | 'traveller'
  | 'questgiver'
  | 'ferryman'
  | 'noble'
  | 'bandit';

export interface StatusEffectState {
  poisonSec: number;
  burnSec: number;
  bleedSec: number;
  freezeSec: number;
}

export interface WorldEntity {
  id: string;
  name: string;
  kind: EntityKind;
  npcRole?: NpcRole;
  glyph: string;
  fg: number;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  speed: number; // tiles/sec
  aggroRadius: number;
  leashRadius: number;
  hostile: boolean;
  fleeLowHp: boolean;
  packFlanker: boolean;
  ranged: boolean;
  appliesStatus?: 'poison' | 'freeze' | 'burn' | 'bleed';
  dangerTier: number;
  expReward: number;
  goldDrop: number;
  meatDrop?: boolean;
  hideDrop?: boolean;
  attackCooldown: number;
  telegraphTimer: number; // 0.3s flash before strike
  hitFlashTimer: number;
  moveAccum: number;
  aiTimer: number;
  settlementId?: string;
  realmId?: number;
  bossPhase?: number;
  uniqueDropId?: string;
  status: StatusEffectState;
  alive: boolean;
}

export interface Projectile {
  x: number;
  y: number;
  dx: number;
  dy: number;
  remainingTiles: number;
  stepTimer: number;
  damage: number;
  fromPlayer: boolean;
  glyph: string;
  fg: number;
  status?: 'poison' | 'freeze' | 'burn' | 'bleed';
}

export type QuestKind = 'kill' | 'bounty' | 'fetch' | 'deliver' | 'clear' | 'escort' | 'explore';

export interface QuestState {
  id: string;
  kind: QuestKind;
  title: string;
  giverNpcName: string;
  settlementId: string;
  realmId: number;
  targetName: string;
  targetX: number;
  targetY: number;
  targetDungeonId?: string;
  targetSettlementId?: string;
  requiredCount: number;
  currentCount: number;
  rewardGold: number;
  rewardExp: number;
  rewardRep: number;
  completed: boolean;
  turnedIn: boolean;
  isMainChain?: boolean;
}

export interface PlayerState {
  name: string;
  colorVga: number;
  x: number;
  y: number;
  facingX: number;
  facingY: number;
  level: number;
  exp: number;
  expToNext: number;
  hp: number;
  maxHp: number;
  ep: number;
  maxEp: number;
  food: number; // 0..100
  gold: number;
  str: number;
  agi: number;
  vit: number;
  eng: number;
  statPoints: number;
  backpack: (ItemDef | null)[];
  equipped: Partial<Record<EquipSlot, ItemDef>>;
  questItems: ItemDef[];
  skillCooldowns: Record<string, number>;
  guardBuffSec: number;
  attackCooldown: number;
  swingAnimTimer: number;
  swingDirX: number;
  swingDirY: number;
  respawnX: number;
  respawnY: number;
  knownMushrooms: string[];
  discoveredLocations: string[];
  bountyFines: Record<number, number>; // realmId -> fine gold
  reputation: Record<number, number>; // realmId -> numeric rep
  quests: QuestState[];
  mainChainStep: number;
  status: StatusEffectState;
  posX?: number;
  posY?: number;
}

export interface GroundLoot {
  id: string;
  x: number;
  y: number;
  locationKey: string; // 'overworld' or dungeonFloorKey
  item?: ItemDef;
  gold?: number;
}

export interface DungeonFloorData {
  dungeonId: string;
  floorIndex: number; // 0..floors-1
  width: number;
  height: number;
  theme: DungeonTheme;
  isCave: boolean;
  kind: Uint8Array;
  glyph: string[];
  fg: Uint8Array;
  bg: Uint8Array;
  walkable: Uint8Array;
  blocksSight: Uint8Array;
  explored: Uint8Array;
  stairsUpX: number;
  stairsUpY: number;
  stairsDownX: number;
  stairsDownY: number;
  entities: WorldEntity[];
  groundLoot: GroundLoot[];
  bossId?: string;
}

export interface WorldDeltaState {
  killedIds: string[]; // persistent uniques, bosses, dungeon monsters
  lootedChests: string[]; // 'overworld:x,y' or 'dungeonId:floor:x,y'
  openedDoors: string[];
  flippedLevers: string[];
  solvedSecrets: string[];
  triggeredTraps: string[];
  groundLoot: GroundLoot[];
  exploredChunks: Record<string, string>; // "cx,cy" -> base64/RLE bitset of 64x64
  exploredDungeons: Record<string, number[]>; // "dungeonId:floor" -> explored indices
  npcCrimeFlags: Record<string, boolean>;
}

export interface GameOptions {
  displayMode: Crypt3DisplayModeId;
  weatherEnabled: boolean;
  damageNumbersEnabled: boolean;
  monochromeCheck: boolean;
}

export interface SaveSlotSummary {
  slotId: string;
  exists: boolean;
  playerName: string;
  level: number;
  worldName: string;
  sizeLabel: string;
  savedAtIso: string;
}

export interface SavePayload {
  version: number;
  slotId: string;
  savedAtIso: string;
  seed: number;
  worldName: string;
  sizeId: WorldSizeId;
  seaLevelPreset: SeaLevelPreset;
  simTimeSec: number;
  weather: WeatherType;
  weatherTimer: number;
  currentDungeonId: string | null;
  currentDungeonFloor: number;
  overworldX: number;
  overworldY: number;
  player: PlayerState;
  delta: WorldDeltaState;
  options: GameOptions;
}
