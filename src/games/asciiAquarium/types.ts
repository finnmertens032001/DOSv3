/**
 * ============================================================================
 * ASCII AQUARIUM — DOMAIN TYPES & SAVE SCHEMA
 * ============================================================================
 */

export type CareMode = 'peaceful' | 'normal';
export type LightSetting = 'auto' | 'on' | 'off';

export type SpeciesId =
  | 'guppy'
  | 'tetra'
  | 'goldfish'
  | 'clownfish'
  | 'angelfish'
  | 'pufferfish'
  | 'jellyfish'
  | 'seahorse'
  | 'eel'
  | 'crab'
  | 'snail'
  | 'shark';

export type DecorationId =
  | 'kelp'
  | 'swordplant'
  | 'coral'
  | 'rocks'
  | 'castle'
  | 'shipwreck'
  | 'chest'
  | 'anchor'
  | 'skull'
  | 'bubbler'
  | 'crtmonitor';

export type WaterThemeId =
  | 'reef'
  | 'deepsea'
  | 'pond'
  | 'tropical'
  | 'amber'
  | 'phosphor';

export type FoodTierId = 'flakes' | 'pellets' | 'shrimp' | 'royal';

export interface SpriteFrame {
  readonly rows: readonly string[];
  /**
   * Per-character color role mask (same dimensions as rows):
   * ' ' = transparent, 'B' = body/primary, 'F' = fin/secondary,
   * 'E' = eye, 'A' = accent/stripe, 'S' = spot/shade, 'G' = glow/highlight
   */
  readonly mask: readonly string[];
}

export interface SpeciesDef {
  readonly id: SpeciesId;
  readonly name: string;
  readonly price: number;
  readonly sellValue: number;
  readonly minCapacity: number;
  readonly width: number;
  readonly height: number;
  readonly moveEveryTicks: number;
  readonly behavior: 'school' | 'wander' | 'drift' | 'vertical' | 'bottom' | 'crawler' | 'predator';
  readonly defaultColor: number;
  readonly finColor: number;
  readonly accentColor: number;
  readonly eyeColor: number;
  readonly adultDays: number;
  readonly purchasable: boolean;
  readonly description: string;
  readonly framesRight: readonly SpriteFrame[];
  readonly framesLeft: readonly SpriteFrame[];
  readonly fryRight?: readonly SpriteFrame[];
  readonly fryLeft?: readonly SpriteFrame[];
  readonly puffedRight?: readonly SpriteFrame[];
  readonly puffedLeft?: readonly SpriteFrame[];
}

export interface DecorationDef {
  readonly id: DecorationId;
  readonly name: string;
  readonly category: 'plants' | 'decorations';
  readonly price: number;
  readonly width: number;
  readonly height: number;
  readonly animTicks: number;
  readonly emitsBubbles?: boolean;
  readonly isHidingSpot?: boolean;
  readonly colorMap: Readonly<Record<string, number>>;
  readonly description: string;
  readonly frames: readonly SpriteFrame[];
}

export interface WaterThemeDef {
  readonly id: WaterThemeId;
  readonly name: string;
  readonly price: number;
  readonly waterBg: number;
  readonly surfaceFg: number;
  readonly shaftFg: number;
  readonly sandFg: number;
  readonly sandShadeFg: number;
  readonly bubbleFg: number;
  readonly barBg: number;
  readonly barFg: number;
  readonly uiBg: number;
  readonly uiFg: number;
  readonly uiHighlightBg: number;
  readonly uiHighlightFg: number;
  readonly monoPalette?: 'amber' | 'phosphor';
  readonly glowingFish?: boolean;
  readonly description: string;
}

export interface FoodTierDef {
  readonly id: FoodTierId;
  readonly name: string;
  readonly price: number;
  readonly glyph: string;
  readonly color: number;
  readonly growthMult: number;
  readonly healthHeal: number;
  readonly description: string;
}

export interface FishEntity {
  id: string;
  species: SpeciesId;
  name: string;
  x: number; // integer cell col
  y: number; // integer cell row
  vx: number; // -1 | 1 (or 0 for vertical/drift)
  vy: number; // -1 | 0 | 1
  color: number; // 0..15 VGA palette index
  hungerHours: number; // 0..200+ hours since last meal
  health: number; // 0..100
  ageHours: number; // total age in hours (determines fry -> juvenile -> adult)
  sick: boolean;
  puffedTicks: number;
  scaredTicks: number;
  turnTicks: number;
  tickAccum: number;
  animFrame: number;
  wallCrawlSide?: 'bottom' | 'left' | 'right';
}

export interface DecorationInstance {
  id: string;
  type: DecorationId;
  x: number;
  y: number;
}

export interface TombstoneRecord {
  id: string;
  fishName: string;
  species: SpeciesId;
  x: number;
  ageDays: number;
  diedAtMs: number;
}

export interface FoodPellet {
  x: number;
  y: number;
  tier: FoodTierId;
  tickAccum: number;
  settledTicks: number;
}

export interface BubbleParticle {
  x: number;
  y: number;
  charIndex: number;
  tickAccum: number;
  speedTicks: number;
}

export interface AlgaePatch {
  x: number;
  y: number;
  char: string;
}

export interface ActiveEvent {
  kind: 'visitor' | 'chest' | 'bubbles' | 'school';
  ticksLeft: number;
  title: string;
  visitorX?: number;
  visitorY?: number;
  visitorDir?: number;
  visitorFrame?: number;
  schoolFish?: { x: number; y: number; color: number }[];
}

export interface AwaySummary {
  elapsedHours: number;
  fedHoursAgo: number;
  algaeDelta: number;
  growthCount: number;
  becameHungry: boolean;
  becameSickCount: number;
  diedNames: string[];
  dailyEventText: string | null;
}

export interface SaveDataV1 {
  schemaVersion: 1;
  tankName: string;
  createdAtMs: number;
  lastUpdateMs: number;
  lastFedMs: number;
  lastStreakDayKey: string;
  lastEventDayKey: string;
  streakDays: number;
  coins: number;
  capacity: number;
  dirtiness: number; // 0..100
  careMode: CareMode;
  lightSetting: LightSetting;
  soundEnabled: boolean;
  bubblesAudioEnabled: boolean;
  timeMachineUnlocked: boolean;
  activeTheme: WaterThemeId;
  unlockedThemes: WaterThemeId[];
  activeFoodTier: FoodTierId;
  unlockedFoodTiers: FoodTierId[];
  medicineCharges: number;
  fish: FishEntity[];
  decorations: DecorationInstance[];
  tombstones: TombstoneRecord[];
}
