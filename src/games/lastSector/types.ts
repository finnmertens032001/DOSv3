import type { TextModeId } from '../../engine/textMode';

/**
 * ============================================================================
 * THE LAST SECTOR — DECLARATIVE SCENE FORMAT & ENGINE CONTRACTS
 * ============================================================================
 *
 * SCENE FORMAT SPECIFICATION
 * --------------------------
 * Every scene in `src/games/lastSector/scenes/*.scene.ts` exports a `SceneDef`
 * object describing a wordless 2D ASCII/CP437 environment.
 *
 * 1. `id` (`string`):
 *    Unique identifier (e.g. `'01_power_supply'`, `'intro'`, `'ending'`).
 * 2. `name` (`string`):
 *    Short uppercase scene label shown in the HUD/title/dev overlay only
 *    (e.g. `'POWER SUPPLY'`). Never spoken dialogue.
 * 3. `size` (`{ w: number; h: number }`):
 *    Authored canvas size in text cells. Standard screens are `{ w: 132, h: 40 }`;
 *    panning wide screens may be wider (e.g. `160x40`).
 * 4. `layers` (`{ bg: SceneLayer; mid: SceneLayer; fg: SceneLayer }`):
 *    Each layer holds `chars: string[]` (`size.h` strings, each length `size.w`)
 *    and `colors: string[]` (`size.h` hex-digit strings `'0'..'F'`, length `size.w`).
 *    - `' '` in `mid` and `fg` is transparent (does not overwrite layers beneath).
 *    - Nib and scene objects draw AFTER `bg` and `mid`, and BEFORE `fg`, so `fg`
 *      beams/cables/pillars naturally occlude Nib walking behind them!
 *    - Rule: Flat ASCII/CP437 only. Never use shade chars (`░▒▓`) for fake gradients.
 * 5. `walkMask` (`string[]`):
 *    `size.h` strings of length `size.w`. `'#'` marks walkable floor cells for Nib's
 *    grid BFS pathfinder. Any non-`#` cell is blocked.
 * 6. `entryPoints` (`Record<string, Point2D>`):
 *    Named spawn coordinates for Nib (e.g. `default`, `from_west`, `from_east`).
 * 7. `objects` (`SceneObjectDef[]`):
 *    Animated or state-driven ASCII sprites placed in the scene (fans, sparks,
 *    fuse sockets, bridges, critters, dust emitters). Each has named `states`
 *    containing multi-frame `AsciiFrame[]` looped at ~10 fps or played once.
 *    If `visibleWhen` is set, the object renders only when its condition matches.
 * 8. `hotspots` (`HotspotDef[]`):
 *    Interactive regions `{ id, x, y, w, h, cursorStyle?, walkTo?, noWalk?, ... }`.
 *    - `noWalk: true` triggers interactions immediately without walking (Samorost style).
 *    - `onClick`: Declarative `SceneAction[]` executed in sequence when clicked.
 *    - `onUseItem`: `Record<itemId, SceneAction[]>` triggered when clicking while an
 *      inventory item is selected. Any mismatched item yields a wordless `cross_x` bubble.
 *    - `hintTiers`: Up to 3 wordless pictogram-bubble tiers triggered by `[H]` or 60s idle.
 * 9. `exits` (`ExitDef[]`):
 *    Hotspot-like transitions to adjacent scenes (`targetScene`, `entryPoint`, `requiresFlag?`).
 * 10. `puzzleConfig` (`PuzzleConfig | null`):
 *     Declarative specification for the scene's primary/planned puzzle module
 *     (`rotatePipes`, `gearTrain`, `slidingSort`, `sequenceLock`, `timingCrossing`,
 *     `patternMatch`, `darkRadius`).
 *
 * AUTHORING WORKFLOW:
 *   Copy a scene template, draw ASCII layers with matching `w x h`, verify with
 *   `validateScene()`, and press `F4` in-game to hot-reload without restarting.
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AsciiFrame {
  /** Lines of CP437/ASCII glyphs; `' '` is transparent when `transparentSpace` is true. */
  chars: readonly string[];
  /** Matching hex-digit `'0'..'F'` rows for foreground VGA16 color, or single default color index. */
  colors?: readonly string[];
  /** Optional matching background hex-digit `'0'..'F'` rows ('0' = transparent/black unless bgOpaque). */
  bgs?: readonly string[];
  /** Default VGA color index (0..15) if `colors` row string is omitted. */
  defaultColor?: number;
  /** Optional override frames to hold this frame in 10fps ticks (default 1). */
  ticks?: number;
}

export type FlagCondition =
  | { flag: string; equals?: boolean | string | number }
  | { notFlag: string }
  | { hasItem: string }
  | { puzzleSolved: string };

export interface SceneObjectStateDef {
  frames: readonly AsciiFrame[];
  fps?: number;
  loop?: boolean;
  /** Render after foreground instead of mid->fg sandwich if true. */
  overForeground?: boolean;
  /** Treat spaces as opaque black cells if true. */
  opaqueSpace?: boolean;
}

export interface SceneObjectDef {
  id: string;
  x: number;
  y: number;
  initialState: string;
  states: Record<string, SceneObjectStateDef>;
  visibleWhen?: readonly FlagCondition[];
  zOrder?: 'bg' | 'mid' | 'fg';
}

export interface SceneLayer {
  chars: readonly string[];
  colors: readonly string[];
  /** Optional background color hex strings; '0' stays transparent on mid/fg. */
  bgs?: readonly string[];
}

export type PictogramId =
  | 'nib'
  | 'ember'
  | 'key'
  | 'gear'
  | 'battery'
  | 'plug'
  | 'fuse_good'
  | 'fuse_dead'
  | 'spark'
  | 'arrow_right'
  | 'arrow_left'
  | 'arrow_up'
  | 'arrow_down'
  | 'plus'
  | 'equals'
  | 'heart'
  | 'question'
  | 'exclaim'
  | 'zzz'
  | 'sun'
  | 'clock'
  | 'ear'
  | 'eye'
  | 'hand'
  | 'cross_x'
  | 'check'
  | 'fan'
  | 'wedge'
  | 'wire'
  | 'chip'
  | 'lock'
  | 'unlock'
  | 'boat'
  | 'magnet'
  | 'bell'
  | 'crt'
  | 'jumper';

export interface BubbleSpec {
  /** Ordered sequence of 1..4 pictograms, or recipe tokens [A, 'plus', B, 'equals', C]. */
  pictograms: readonly PictogramId[];
  /** Optional world anchor offset; defaults above Nib or target hotspot. */
  anchor?: 'nib' | 'hotspot' | 'hud';
  duration?: number;
}

export type SceneAction =
  | { type: 'if'; condition: FlagCondition; then: readonly SceneAction[]; else?: readonly SceneAction[] }
  | { type: 'giveItem'; itemId: string }
  | { type: 'removeItem'; itemId: string }
  | { type: 'setFlag'; flag: string; value?: boolean | string | number }
  | { type: 'playAnim'; objectId: string; state: string; duration?: number; thenState?: string }
  | { type: 'setObjectState'; objectId: string; state: string }
  | { type: 'showBubble'; pictograms: readonly PictogramId[]; anchor?: 'nib' | 'hotspot' | 'hud'; duration?: number }
  | { type: 'changeScene'; sceneId: string; entryPoint?: string }
  | { type: 'startPuzzle'; puzzleId: string }
  | { type: 'playBeep'; kind: 'pickup' | 'click' | 'spark' | 'buzz' | 'chime' | 'solve' | 'blocked' | 'fan' | 'step' }
  | { type: 'wait'; seconds: number }
  | { type: 'panCamera'; targetX: number; targetY: number; duration: number }
  | { type: 'walkTo'; x: number; y: number }
  | { type: 'spawnParticles'; x: number; y: number; kind: 'spark' | 'dust' | 'notes'; count?: number }
  | { type: 'triggerEnding' };

export type HotspotKind = 'inspect' | 'pickup' | 'use' | 'puzzle' | 'gag' | 'exit';

export interface HotspotDef {
  id: string;
  /** Short icon/category label (kept wordless or internal dev/HUD tag). */
  kind: HotspotKind;
  /** Pictogram preview shown in HUD when hovering over this hotspot. */
  hoverPictogram: PictogramId;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Target walkable cell Nib moves to before firing actions (unless noWalk). */
  walkTo?: Point2D;
  /** Samorost-style direct interaction: skip walking and trigger immediately. */
  noWalk?: boolean;
  /** Condition required for this hotspot to be active/clickable. */
  enabledWhen?: readonly FlagCondition[];
  onClick?: readonly SceneAction[];
  onUseItem?: Record<string, readonly SceneAction[]>;
  /** Wordless progressive hint pictograms [nudge, item-recipe, direct-target]. */
  hintTiers?: readonly BubbleSpec[];
}

export interface ExitDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  targetScene: string;
  entryPoint: string;
  walkTo?: Point2D;
  noWalk?: boolean;
  requiresFlag?: string;
  lockedBubble?: readonly PictogramId[];
  hoverPictogram?: PictogramId;
}

export type PuzzleType =
  | 'rotatePipes'
  | 'gearTrain'
  | 'slidingSort'
  | 'sequenceLock'
  | 'timingCrossing'
  | 'patternMatch'
  | 'darkRadius';

export interface RotatePipesConfig {
  type: 'rotatePipes';
  puzzleId: string;
  titleIcon: PictogramId;
  cols: number;
  rows: number;
  /**
   * Pipe tile shape per cell:
   *  'S' = straight (0=horizontal, 1=vertical)
   *  'L' = corner (0=N-E, 1=E-S, 2=S-W, 3=W-N)
   *  'T' = tee (0=N-E-W, 1=N-E-S, 2=E-S-W, 3=S-W-N)
   *  '+' = cross (always all 4)
   *  'X' = blocked wall
   *  'I' = source terminal (emits power/signal)
   *  'O' = drain terminal (must receive signal)
   */
  layout: readonly string[];
  /** Initial rotations (0..3) per row string of digits `'0'..'3'`. */
  initialRotations: readonly string[];
  /** Locked cells `'#'` cannot be rotated by the player. */
  lockedMask?: readonly string[];
  onSolved: readonly SceneAction[];
}

export interface GearTrainConfig {
  type: 'gearTrain';
  puzzleId: string;
  titleIcon: PictogramId;
  cols: number;
  rows: number;
  /** Axle positions: fixed drive gear, target gear, and empty sockets/obstacles. */
  sockets: readonly {
    id: string;
    x: number;
    y: number;
    role: 'drive' | 'target' | 'slot' | 'fixed';
    initialGear?: 'small' | 'medium' | 'large' | null;
  }[];
  /** Available tray gears player can place into open `'slot'` sockets. */
  trayGears: readonly ('small' | 'medium' | 'large')[];
  onSolved: readonly SceneAction[];
}

export interface SlidingSortConfig {
  type: 'slidingSort';
  puzzleId: string;
  titleIcon: PictogramId;
  cols: number;
  rows: number;
  /** Initial board row strings; '.' is empty space, 'A'..'H' are movable blocks, '#' is wall. */
  initialBoard: readonly string[];
  /** Goal condition: cell(s) matching char, e.g. Ember block 'E' reaches goal coordinates. */
  goalCells: readonly { x: number; y: number; ch: string }[];
  onSolved: readonly SceneAction[];
}

export interface SequenceLockConfig {
  type: 'sequenceLock';
  puzzleId: string;
  titleIcon: PictogramId;
  /** Number of tone/symbol pads (3..6). */
  padCount: number;
  /** Multi-round sequences of pad indices (0..padCount-1). */
  rounds: readonly (readonly number[])[];
  /** Distinct CP437 symbols for each pad so colorblind/monochrome mode works cleanly. */
  padSymbols: readonly string[];
  padColors: readonly number[];
  padFreqs: readonly number[];
  onSolved: readonly SceneAction[];
}

export interface TimingCrossingConfig {
  type: 'timingCrossing';
  puzzleId: string;
  titleIcon: PictogramId;
  width: number;
  lanes: readonly {
    id: string;
    /** Row height/type: 'safe' or 'hazard'. */
    type: 'safe' | 'hazard';
    /** Cycle length in ticks (e.g. 16), safe window [safeStart, safeEnd). */
    cycleLength: number;
    safeStart: number;
    safeEnd: number;
    phaseOffset: number;
    /** Optional flag that locks this lane permanently safe (e.g., fan jammed). */
    safeWhenFlag?: string;
    glyphSafe: string;
    glyphDanger: string;
  }[];
  onSolved: readonly SceneAction[];
}

export interface PatternMatchConfig {
  type: 'patternMatch';
  puzzleId: string;
  titleIcon: PictogramId;
  /** Number of columns/pins (4..8). */
  pins: number;
  /** Height per pin (0..maxLevel). */
  maxLevel: number;
  targetPattern: readonly number[];
  initialPattern: readonly number[];
  /** Optional coupled shifts: toggling pin i also shifts neighbors if specified. */
  coupleAdjacent?: boolean;
  onSolved: readonly SceneAction[];
}

export interface DarkRadiusConfig {
  type: 'darkRadius';
  puzzleId: string;
  titleIcon: PictogramId;
  /** Flat visibility radius in cells (Euclidean aspect-adjusted) around Nib's Ember. */
  radiusX: number;
  radiusY: number;
  /** Target beacon/exit coordinates inside the dark scene. */
  beacons: readonly { id: string; x: number; y: number; flag: string }[];
  onSolved: readonly SceneAction[];
}

export type PuzzleConfig =
  | RotatePipesConfig
  | GearTrainConfig
  | SlidingSortConfig
  | SequenceLockConfig
  | TimingCrossingConfig
  | PatternMatchConfig
  | DarkRadiusConfig;

export interface AmbientEmitterDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'dust' | 'spark' | 'drip';
  rate: number;
  color: number;
}

export interface SceneDef {
  id: string;
  name: string;
  /** Story chapter index 0..11 (0=intro, 1..10=scenes, 11=ending). */
  chapter: number;
  size: { w: number; h: number };
  /** True for non-playable intro/ending cutscenes or stub placeholders. */
  isStub?: boolean;
  isCutscene?: boolean;
  layers: {
    bg: SceneLayer;
    mid: SceneLayer;
    fg: SceneLayer;
  };
  walkMask: readonly string[];
  entryPoints: Record<string, Point2D>;
  objects: readonly SceneObjectDef[];
  hotspots: readonly HotspotDef[];
  exits: readonly ExitDef[];
  emitters?: readonly AmbientEmitterDef[];
  puzzleConfig: PuzzleConfig | null;
  /** Optional scene-wide progressive hint bubbles if player presses [H] with no hotspot focus. */
  sceneHints?: readonly BubbleSpec[];
  /** Optional actions run once when entering the scene for the first time. */
  onEnter?: readonly SceneAction[];
  /** Optional ambient dark-radius config active directly in scene space (e.g. Scene 9/10). */
  darkMask?: { radiusX: number; radiusY: number; disabledWhenFlag?: string };
}

export interface LastSectorSaveData {
  version: number;
  currentScene: string;
  entryPoint: string;
  inventory: string[];
  selectedItem: string | null;
  flags: Record<string, boolean | string | number>;
  solvedPuzzles: string[];
  objectStates: Record<string, Record<string, string>>;
  displayMode: TextModeId;
  monochromePhosphor: boolean;
  hasStarted: boolean;
}

export interface SceneValidationResult {
  valid: boolean;
  errors: string[];
}
