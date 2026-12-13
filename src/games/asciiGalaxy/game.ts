import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { TEXT_MODES, TextCellBuffer } from '../../engine/textMode';
import { screenUVToCell } from '../lastSector/inputCursor';
import { BlackHoleRenderCache, renderBlackHole } from './blackHoleRenderer';
import { RealStarCatalog } from './catalogs';
import {
  applyDepthDimming,
  AsciiDepthBuffer,
  type Camera3DState,
  clampPitchDeg,
  createCamera3D,
  dimVgaColor,
  projectRelative3D,
  renderAxisGizmo3D,
  renderDropLine3D,
  renderGalacticRings3D,
  renderGridBoundingBox3D,
  renderGroundGrid3D,
  renderSlabBox3D,
  wrapDeg360,
} from './camera3d';
import { AsciiCellBuffer, presentToTextCellBuffer } from './cellRenderer';
import {
  BLACK_HOLE_CONFIG,
  DENSITY_RAMP,
  DETAIL_CONFIG,
  GALAXY_CONFIG,
  type GalaxyDisplayMode,
  type MapDetailMode,
  type TerminatorMode,
  TIME_SPEED_STEPS,
  VGA,
  type VgaColor,
} from './config';
import {
  addMetersToSector,
  AU_M,
  C_LIGHT,
  DAY_SEC,
  formatDistanceMeters,
  formatSci,
  formatUtcFromJ2000Days,
  G_CONST,
  type GalacticSectorCoord,
  LY_M,
  nowJ2000Days,
  sectorDeltaMeters,
  sectorFromLy,
  sectorToLy,
  SOL_X_LY,
  SOL_Y_LY,
  SOL_Z_LY,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  toGalacticLB,
  utcStringToJ2000Days,
} from './coordinates';
import { lookupSubSample3x2Glyph, placeMapLabelWithMargin, solveBlockCell3x2 } from './detailRenderer';
import {
  evaluateGalaxyVisualField,
  generateProceduralPlanets,
  getGlobularClusterIMBHs,
  getStaticRegionFeatures,
} from './galaxyModel';
import {
  GalaxyDensityGridCache,
  GRID_HALF_XY_LY,
  GRID_HALF_Z_LY,
  raymarchGalaxy3D,
  type RaymarchStats,
} from './galaxyDensityGrid';
import { type HorizonCameraMode, type HorizonFrameStats, renderHorizonView } from './horizonRenderer';
import { type LiveDataCtx, MoreInfoWindow } from './infoWindow';
import {
  classifyTargetLandability,
  getRealSitesForBody,
  getTerrainConfigForBody,
  LANDER_CONFIG,
} from './landingConfig';
import {
  createInitialLanderState,
  type LanderControlsInput,
  type LanderState,
  stepLanderPhysics,
  triggerLiftoff,
} from './landerPhysics';
import {
  type LandingHudActionRows,
  renderLandingHudPanel,
  renderSitePickerPanel,
  type SitePickerCursorReadout,
  type SitePickerRenderResult,
} from './landingUI';
import {
  computeOrbitalState,
  evolveGalacticStarPosition,
  initNBodySimulation,
  planetColor,
  sampleOrbitPoints,
  stepNBodySimulation,
} from './physics';
import {
  buildBodySpinBasis,
  buildCameraBasis,
  buildPlanetMoonShadowSpheres,
  classifyTerminatorParams,
  computeBodyEclipseStatus,
  descriptorFromMoon,
  descriptorFromPlanet,
  descriptorFromStar,
  dot3,
  norm3,
  renderBodyDiscAndRings,
  SurfaceMapCache,
} from './planetRenderer';
import type { SurfaceBodyDescriptor } from './planetSurface';
import { StarCellCache } from './starCache';
import {
  computeLocalSurvey,
  createSurfaceExplorer,
  getLandingLogForBody,
  plantSurfaceFlag,
  stepSurfaceExplorer,
  type SurfaceExplorerState,
} from './surfaceMode';
import {
  buildEnuFrame,
  enuOffsetToUnitVec,
  evalTerrainAtEnu,
  latLonFromUnitVec,
  unitVecFromLatLon,
} from './terrainFunction';
import {
  getTerrainMapCursorInfo,
  renderTerrainMapView,
  screenCellToTerrainEnu,
  type TerrainMapOptions,
} from './terrainMap';
import { TerrainTileCache } from './terrainTiles';
import {
  computeLayout,
  type NearbyEntry,
  renderBottomStatusBar,
  renderDebugOverlay,
  renderDisplayOptionsModal,
  renderEdgeOnGauge,
  renderLegendOverlay,
  renderMinimap,
  renderPromptModal,
  renderRightDataPanel,
  scaleHeaderStyle,
  spectralColor,
  type View3DPanelInfo,
} from './uiPanels';
import {
  isBlackHoleAccreting,
  isBlackHoleRecord,
  type LayerMode,
  type MoonRecord,
  type NBodySimState,
  type PlanetRecord,
  type RegionFeature,
  type SavedSettings,
  type ScaleLevel,
  type SelectionTarget,
  type StarRecord,
} from './types';

/**
 * ============================================================================
 * ASCII GALAXY — MAIN SIMULATION & GAME MODULE (LAYER 3 / STANDALONE-READY)
 * ============================================================================
 */

interface PickableItem {
  target: SelectionTarget;
  col: number;
  row: number;
  radiusCols: number;
  priority: number;
  depth?: number;
}

interface SearchHit {
  label: string;
  sub: string;
  fg: VgaColor;
  target: SelectionTarget;
}

interface CameraRecoverySnapshot {
  camSector: GalacticSectorCoord;
  systemStar: StarRecord | null;
  systemLocalM: { x: number; y: number; z: number };
  metersPerCell: number;
  targetMetersPerCell: number;
  slabCenterZLy: number;
  slabHalfThickLy: number;
  camYawDeg: number;
  camPitchDeg: number;
}

interface MapInnerSnapshot {
  cols: number;
  rows: number;
  innerX: number;
  innerY: number;
  innerW: number;
  innerH: number;
  chars: string[];
  fgs: number[];
  bgs: number[];
}

type ActiveModal = 'none' | 'legend' | 'search' | 'dateJump' | 'displayOptions';

const KEY_CODE_CHAR_MAP: Record<string, [string, string]> = {
  KeyA: ['a', 'A'], KeyB: ['b', 'B'], KeyC: ['c', 'C'], KeyD: ['d', 'D'],
  KeyE: ['e', 'E'], KeyF: ['f', 'F'], KeyG: ['g', 'G'], KeyH: ['h', 'H'],
  KeyI: ['i', 'I'], KeyJ: ['j', 'J'], KeyK: ['k', 'K'], KeyL: ['l', 'L'],
  KeyM: ['m', 'M'], KeyN: ['n', 'N'], KeyO: ['o', 'O'], KeyP: ['p', 'P'],
  KeyQ: ['q', 'Q'], KeyR: ['r', 'R'], KeyS: ['s', 'S'], KeyT: ['t', 'T'],
  KeyU: ['u', 'U'], KeyV: ['v', 'V'], KeyW: ['w', 'W'], KeyX: ['x', 'X'],
  KeyY: ['y', 'Y'], KeyZ: ['z', 'Z'],
  Digit0: ['0', ')'], Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'],
  Digit4: ['4', '$'], Digit5: ['5', '%'], Digit6: ['6', '^'], Digit7: ['7', '&'],
  Digit8: ['8', '*'], Digit9: ['9', '('],
  Minus: ['-', '_'], Equal: ['=', '+'], Space: [' ', ' '],
  Period: ['.', '>'], Comma: [',', '<'], Slash: ['/', '?'],
  Semicolon: [';', ':'],
};

const GALAXY_BLOCK_RAMP_2D: readonly VgaColor[] = [
  VGA.WHITE,
  VGA.YELLOW,
  VGA.BROWN,
  VGA.BRIGHT_CYAN,
  VGA.CYAN,
  VGA.BRIGHT_BLUE,
  VGA.BLUE,
  VGA.BRIGHT_MAGENTA,
  VGA.MAGENTA,
  VGA.DARK_GRAY,
];

let gal2dGridW = 0;
let gal2dGridH = 0;
let gal2dBrt = new Float32Array(0);
let gal2dFg = new Uint8Array(0);
const gal2dSubL = new Float32Array(6);
const gal2dSubC: VgaColor[] = [0, 0, 0, 0, 0, 0];

let memorySettingsFallback: SavedSettings | null = null;
let memoryDisplayModeFallback: GalaxyDisplayMode = DETAIL_CONFIG.defaultDisplayMode;

function loadDisplayModePref(): GalaxyDisplayMode {
  try {
    const raw = window.localStorage.getItem(DETAIL_CONFIG.displayStorageKey);
    if (raw === '132x60' || raw === '132x50') return raw;
  } catch {
    // Ignore storage error
  }
  return memoryDisplayModeFallback;
}

function saveDisplayModePref(mode: GalaxyDisplayMode): void {
  memoryDisplayModeFallback = mode;
  try {
    window.localStorage.setItem(DETAIL_CONFIG.displayStorageKey, mode);
  } catch {
    // Ignore storage error
  }
}

function loadSettings(): SavedSettings | null {
  try {
    const raw = window.localStorage.getItem(GALAXY_CONFIG.storageKey);
    if (!raw) return memorySettingsFallback;
    return JSON.parse(raw) as SavedSettings;
  } catch {
    return memorySettingsFallback;
  }
}

function saveSettings(s: SavedSettings): void {
  memorySettingsFallback = { ...s };
  try {
    window.localStorage.setItem(GALAXY_CONFIG.storageKey, JSON.stringify(s));
  } catch {
    // Ignore storage quota/security errors; in-memory fallback retained
  }
}

export class AsciiGalaxyGame implements GameModule {
  public readonly id = 'asciigalaxy';
  public readonly title = 'ASCII GALAXY';
  public readonly subtitle = '1:1 MILKY WAY SIM';
  public readonly available = true;

  public cellBuffer = new AsciiCellBuffer(GALAXY_CONFIG.defaultCols, GALAXY_CONFIG.defaultRows);
  public textBuffer = new TextCellBuffer(TEXT_MODES['132x50']);

  public catalog = new RealStarCatalog();
  public starCache = new StarCellCache();
  public surfaceCache = new SurfaceMapCache();
  public galaxyGridCache = new GalaxyDensityGridCache();
  public blackHoleCache = new BlackHoleRenderCache();
  public terrainTiles = new TerrainTileCache();
  private depthBuffer: AsciiDepthBuffer | null = null;
  public regions: RegionFeature[] = [];
  public clusterImbhs: StarRecord[] = [];

  // Black hole visual & animation state
  private showBhJets = false;
  private bhJetsTargetId = '';
  private discPhaseRad = 0;
  private discAnimAccumSec = 0;
  private discSteadyBlend = 0;

  // Simulation settings
  public totalStarsBillion: number = GALAXY_CONFIG.defaultStarsBillion;
  public seed: number = GALAXY_CONFIG.defaultSeed;
  public monochrome = false;
  public flatColorMode = false;
  public showSurfaceFeatures = true;
  public showCityLights = true;
  public mapDetailMode: MapDetailMode = DETAIL_CONFIG.defaultDetailMode;
  public terminatorMode: TerminatorMode = DETAIL_CONFIG.defaultTerminatorMode;
  public displayMode: GalaxyDisplayMode = DETAIL_CONFIG.defaultDisplayMode;
  public terminatorWidthOverride: number | null = null;
  private displayModalCursor = 0;

  // 3D Orbit Camera state (default OFF -> exact 2D mode)
  public view3d = false;
  public camYawDeg = 0;
  public camPitchDeg = 90;
  public perspective3d = false;
  public showDropLines = true;
  public showLightShadowGuides = false;
  public showGridBox3D = false;
  private view3dAnimating = false;
  private view3dAnimElapsed = 0;
  private view3dAnimStartYaw = 0;
  private view3dAnimStartPitch = 90;
  private view3dAnimTargetYaw = 0;
  private view3dAnimTargetPitch = 90;
  private view3dDisableAfterAnim = false;
  private yawVelDeg = 0;
  private pitchVelDeg = 0;
  private raymarchHalfResTimer = 0;

  // 3D telemetry & recovery snapshots
  public frameNaNInfCount = 0;
  private lastCamNearCells = 0.05;
  private lastCamFarCells = 1e6;
  private lastCamDistText = '-';
  private lastVisibleMapCells = 0;
  private lastRaymarchStats: RaymarchStats = {
    rayEntryMin: null,
    rayExitMax: null,
    marchedRays: 0,
    drawnCells: 0,
    nanGuards: 0,
  };
  private activeRendererPath = '2D';
  public recoveryBannerText: string | null = null;
  private recoveryBannerTimer = 0;
  private lastValidCamState: CameraRecoverySnapshot | null = null;
  private prevMapSnapshot: MapInnerSnapshot | null = null;

  // Camera hierarchical state
  public camSector: GalacticSectorCoord = sectorFromLy(0, 0, 0);
  public systemStar: StarRecord | null = null;
  public systemLocalM = { x: 0, y: 0, z: 0 };
  public metersPerCell: number = GALAXY_CONFIG.initialMetersPerCell;
  public targetMetersPerCell: number = GALAXY_CONFIG.initialMetersPerCell;

  // Layer slab state (Z in light years)
  public slabCenterZLy = 0;
  public slabHalfThickLy = 1200;
  public layerMode: LayerMode = 'SLICE_GHOST';
  public autoSnapZ = true;

  // Time state
  public daysSinceJ2000 = nowJ2000Days();
  public speedIndex = 0;
  public speedDir: 1 | -1 = 1;
  public paused = false;

  // Selection & Follow
  public selected: SelectionTarget | null = null;
  public following = false;
  public nbody: NBodySimState | null = null;

  // Map toggles
  public showMinimap = true;
  public showOrbits = true;
  public showHabitableZone = true;
  public showLabels = true;
  public showDebug = false;
  public modal: ActiveModal = 'none';

  // Panel & Nearby Catalog state
  public panelScroll = 0;
  private maxPanelScroll = 0;
  public nearbyMode: 'selection' | 'view' = 'view';
  public nearbyFocused = false;
  public nearbyCursor = 0;
  public nearbyHoverIdx = -1;
  public nearbyEntries: NearbyEntry[] = [];
  private nearbyTimer = 0;
  private childRowMap = new Map<number, number>();
  private nearbyRowMap = new Map<number, number>();
  private moreInfoRow: number | null = null;
  private moreInfoHover = false;
  private landButtonRow: number | null = null;
  private landButtonHover = false;

  // Landing & Surface exploration state
  public landingPhase: 'NONE' | 'SITE_PICK' | 'ACTIVE' = 'NONE';
  public landingView: 'HORIZON' | 'TERRAIN_MAP' = 'HORIZON';
  public horizonCameraMode: HorizonCameraMode = 'SITE';
  public pickerView: 'GLOBE' | 'TERRAIN_MAP' = 'GLOBE';
  public landingTarget: { star: StarRecord; planet: PlanetRecord; moon: MoonRecord | null } | null = null;
  private savedBeforeLanding: {
    cam: CameraRecoverySnapshot;
    view3d: boolean;
    speedIndex: number;
    speedDir: 1 | -1;
    paused: boolean;
    following: boolean;
    selected: SelectionTarget | null;
  } | null = null;
  public siteLatDeg = 0;
  public siteLonDeg = 0;
  public siteName: string | null = null;
  private realSiteIdx = -1;
  private terrainMapMetersPerCell = 80;
  private terrainMapPanE = 0;
  private terrainMapPanN = 0;
  public landerState: LanderState | null = null;
  public surfaceExplorer: SurfaceExplorerState | null = null;
  private horizonStats: HorizonFrameStats | null = null;
  private landingHudRows: LandingHudActionRows | null = null;
  private sitePickerRows: SitePickerRenderResult | null = null;
  private pickerDiscGeom: {
    cx: number;
    cy: number;
    radCols: number;
    desc: SurfaceBodyDescriptor;
    parentDirWorld?: { x: number; y: number; z: number };
  } | null = null;
  public infoWindow = new MoreInfoWindow({
    onJumpToTarget: (target) => {
      this.flyToTarget(target, true);
      this.panelScroll = 0;
    },
    onAudioMove: () => this.ctx?.audio.playMenuMove(),
    onAudioSelect: () => this.ctx?.audio.playMenuSelect(),
  });

  // Search / Date modal state
  private modalInput = '';
  private searchHits: SearchHit[] = [];
  private searchSelectedIdx = 0;

  // Picking & hover
  private pickables: PickableItem[] = [];
  private hoveredPickable: PickableItem | null = null;
  private pointerCell = { col: 45, row: 24 };
  private zoomAnchorCell: { col: number; row: number } | null = null;

  // Diagnostics & clock
  private clock = 0;
  private fps = 60;
  private starsDrawn = 0;
  private starsHidden = 0;
  private blurWarning = false;
  private statusToast = '';
  private statusToastTimer = 0;
  private saveTimer = 0;

  // Mouse event queue (processed in update())
  private ctx: GameContext | null = null;
  private listenersAttached = false;
  private dragActive = false;
  private dragMoved = false;
  private dragStartClient = { x: 0, y: 0 };
  private lastDragCell = { col: 0, row: 0 };
  private rightDragActive = false;
  private rightDragMoved = false;
  private rightDragStartClient = { x: 0, y: 0 };
  private rightDragLastClient = { x: 0, y: 0 };
  private rightDragLastTimeMs = 0;
  private pendingWheelTicks: { deltaY: number; shift: boolean; col: number; row: number }[] = [];
  private pendingClicks: { button: number; col: number; row: number; dbl: boolean }[] = [];
  private fileInputEl: HTMLInputElement | null = null;
  private standaloneCanvas: HTMLCanvasElement | null = null;
  private frameDirty = true;

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.starCache.ensureWorker();
    this.surfaceCache.ensureWorker();
    this.galaxyGridCache.ensureWorker();
    this.blackHoleCache.ensureWorker();

    // Restore saved settings & display mode
    const saved = loadSettings();
    const prefDisp = loadDisplayModePref();
    this.displayMode =
      saved?.displayMode === '132x60' || saved?.displayMode === '132x50'
        ? saved.displayMode
        : prefDisp;
    const reqRows = this.displayMode === '132x60' ? 60 : 50;
    const applied = ctx.requestTextMode?.(132, reqRows, 'vga8x8') ?? TEXT_MODES[this.displayMode];
    this.textBuffer.resize(applied);
    this.cellBuffer.resize(applied.cols, applied.rows);
    this.depthBuffer = null;
    this.prevMapSnapshot = null;

    this.regions = getStaticRegionFeatures(this.seed);
    this.clusterImbhs = getGlobularClusterIMBHs(this.seed);
    this.showBhJets = false;
    this.bhJetsTargetId = '';
    this.discPhaseRad = 0;
    this.discAnimAccumSec = 0;
    this.discSteadyBlend = 0;
    this.daysSinceJ2000 = nowJ2000Days();
    this.paused = false;
    this.modal = 'none';
    this.nearbyFocused = false;
    this.panelScroll = 0;
    this.moreInfoRow = null;
    this.moreInfoHover = false;
    this.landButtonRow = null;
    this.landButtonHover = false;
    this.landingPhase = 'NONE';
    this.landingTarget = null;
    this.landerState = null;
    this.surfaceExplorer = null;
    this.savedBeforeLanding = null;
    this.infoWindow.close();
    this.nbody = null;
    this.recoveryBannerText = null;
    this.recoveryBannerTimer = 0;
    this.terminatorWidthOverride = null;

    if (saved) {
      this.totalStarsBillion = Math.max(
        GALAXY_CONFIG.minStarsBillion,
        Math.min(GALAXY_CONFIG.maxStarsBillion, saved.totalStarsBillion || GALAXY_CONFIG.defaultStarsBillion)
      );
      this.seed = saved.seed || GALAXY_CONFIG.defaultSeed;
      this.clusterImbhs = getGlobularClusterIMBHs(this.seed);
      this.monochrome = Boolean(saved.monochrome);
      this.camSector = sectorFromLy(saved.cameraXLy || 0, saved.cameraYLy || 0, saved.cameraZLy || 0);
      this.slabCenterZLy = saved.slabCenterZLy || 0;
      this.slabHalfThickLy = Math.max(2, saved.slabThicknessLy || 1200);
      this.layerMode = saved.layerMode || 'SLICE_GHOST';
      this.metersPerCell = Math.max(
        GALAXY_CONFIG.minMetersPerCell,
        Math.min(GALAXY_CONFIG.maxMetersPerCell, saved.metersPerCell || GALAXY_CONFIG.initialMetersPerCell)
      );
      this.targetMetersPerCell = this.metersPerCell;
      this.speedIndex = Math.max(0, Math.min(TIME_SPEED_STEPS.length - 1, saved.speedIndex || 0));
      this.speedDir = saved.speedDir === -1 ? -1 : 1;
      this.mapDetailMode =
        saved.mapDetailMode === 'STANDARD' || saved.mapDetailMode === 'HIGH' || saved.mapDetailMode === 'BLOCK'
          ? saved.mapDetailMode
          : DETAIL_CONFIG.defaultDetailMode;
      this.terminatorMode =
        saved.terminatorMode === 'SOFT' || saved.terminatorMode === 'SHARP'
          ? saved.terminatorMode
          : DETAIL_CONFIG.defaultTerminatorMode;
    } else {
      this.camSector = sectorFromLy(0, 0, 0);
      this.metersPerCell = GALAXY_CONFIG.initialMetersPerCell;
      this.targetMetersPerCell = this.metersPerCell;
      this.mapDetailMode = DETAIL_CONFIG.defaultDetailMode;
      this.terminatorMode = DETAIL_CONFIG.defaultTerminatorMode;
    }
    this.cellBuffer.monochrome = this.monochrome;
    this.lastValidCamState = this.captureCameraSnapshot();

    // Keep clean galaxy overview on launch
    this.selected = null;
    this.following = false;
    this.refreshNearbyCatalog();
    this.attachListeners();
    this.frameDirty = true;
    this.renderFrame();
  }

  public exit(): void {
    this.infoWindow.close();
    this.persistNow();
    this.detachListeners();
    this.starCache.dispose();
    this.surfaceCache.dispose();
    this.galaxyGridCache.dispose();
    this.blackHoleCache.dispose();
    this.terrainTiles.dispose();
    this.depthBuffer = null;
    if (this.fileInputEl && this.fileInputEl.parentElement) {
      this.fileInputEl.parentElement.removeChild(this.fileInputEl);
      this.fileInputEl = null;
    }
  }

  public onEscapePressed(): boolean {
    if (this.infoWindow.isOpen) {
      if (this.infoWindow.showHelp) {
        this.infoWindow.showHelp = false;
      } else {
        this.infoWindow.close();
      }
      this.ctx?.audio.playMenuMove();
      this.frameDirty = true;
      return true;
    }
    if (this.modal !== 'none') {
      this.modal = 'none';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    if (this.landingPhase !== 'NONE') {
      this.abortLandingMode();
      this.ctx?.audio.playMenuMove();
      this.frameDirty = true;
      return true;
    }
    if (this.nearbyFocused) {
      this.nearbyFocused = false;
      this.ctx?.audio.playMenuMove();
      return true;
    }
    return false; // Let DosLauncher return to DOS shell
  }

  public getFramebuffer(): FramebufferFrame {
    if (this.frameDirty) {
      this.renderFrame();
    }
    return this.textBuffer.toFramebuffer(false, 0, 0.45);
  }

  public getCellAspectRatio(): number {
    return this.displayMode === '132x60' ? DETAIL_CONFIG.aspect132x60 : DETAIL_CONFIG.aspect132x50;
  }

  public applyDisplayMode(mode: GalaxyDisplayMode): void {
    this.displayMode = mode;
    saveDisplayModePref(mode);
    const rows = mode === '132x60' ? 60 : 50;
    const applied = this.ctx?.requestTextMode?.(132, rows, 'vga8x8') ?? TEXT_MODES[mode];
    this.textBuffer.resize(applied);
    this.cellBuffer.resize(applied.cols, applied.rows);
    this.depthBuffer = null;
    this.prevMapSnapshot = null;
    this.frameDirty = true;
    this.persistNow();
    this.toast(`DISPLAY MODE: ${mode} (${applied.cols}x${applied.rows})`);
  }

  public setMapDetailMode(mode: MapDetailMode): void {
    this.mapDetailMode = mode;
    this.persistNow();
    const desc = mode === 'BLOCK' ? 'BLOCK (CP437 2-color)' : mode === 'HIGH' ? 'HIGH (3x2 LUT)' : 'STANDARD (1x1)';
    this.toast(`MAP DETAIL: ${desc}`);
  }

  public setTerminatorMode(mode: TerminatorMode): void {
    this.terminatorMode = mode;
    this.terminatorWidthOverride = null;
    this.persistNow();
    this.toast(`TERMINATOR: ${mode}`);
  }

  private persistNow(): void {
    const camLy = this.getCameraGalacticLy();
    saveDisplayModePref(this.displayMode);
    saveSettings({
      totalStarsBillion: this.totalStarsBillion,
      seed: this.seed,
      monochrome: this.monochrome,
      cameraXLy: camLy.xLy,
      cameraYLy: camLy.yLy,
      cameraZLy: camLy.zLy,
      slabCenterZLy: this.slabCenterZLy,
      slabThicknessLy: this.slabHalfThickLy,
      layerMode: this.layerMode,
      metersPerCell: this.targetMetersPerCell,
      speedIndex: this.speedIndex,
      speedDir: this.speedDir,
      mapDetailMode: this.mapDetailMode,
      terminatorMode: this.terminatorMode,
      displayMode: this.displayMode,
    });
  }

  private getSchwarzschildRadiusM(star: StarRecord): number {
    if (star.radiusM != null && star.radiusM > 0) return star.radiusM;
    const massKg = star.massKg ?? SOLAR_MASS_KG;
    return (2 * G_CONST * massKg) / (C_LIGHT * C_LIGHT);
  }

  private getSystemEnterSpanLy(starHint?: StarRecord | null): number {
    const selStar =
      this.selected &&
      (this.selected.type === 'star' ||
        this.selected.type === 'planet' ||
        this.selected.type === 'moon' ||
        this.selected.type === 'companion')
        ? this.selected.star
        : null;
    const s = starHint ?? this.systemStar ?? selStar;
    if (s && isBlackHoleRecord(s)) {
      const rsM = this.getSchwarzschildRadiusM(s);
      return Math.max(0.08, (2200 * rsM) / LY_M);
    }
    return 0.08;
  }

  public isBhJetsEnabledFor(s: StarRecord): boolean {
    if (s.id !== this.bhJetsTargetId) {
      this.bhJetsTargetId = s.id;
      this.showBhJets = Boolean(s.jetsDefaultOn);
    }
    return this.showBhJets;
  }

  public getScaleLevel(): ScaleLevel {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const viewSpanM = this.metersPerCell * rects.innerW;
    const viewSpanLy = viewSpanM / LY_M;
    const enterSpanLy = this.getSystemEnterSpanLy();
    if (this.systemStar && isBlackHoleRecord(this.systemStar) && viewSpanLy < enterSpanLy) {
      return 'SYSTEM';
    }
    if (viewSpanLy >= 22_000) return 'GALAXY';
    if (viewSpanLy >= 2_200) return 'ARM';
    if (viewSpanLy >= enterSpanLy || !this.systemStar) return 'NEIGHBOURHOOD';
    if (viewSpanM >= 4.0e9) return 'SYSTEM';
    return 'PLANET';
  }

  public getCameraGalacticLy(): { xLy: number; yLy: number; zLy: number } {
    if (this.systemStar) {
      const evolved = evolveGalacticStarPosition(this.systemStar, this.daysSinceJ2000);
      return {
        xLy: evolved.xLy + this.systemLocalM.x / LY_M,
        yLy: evolved.yLy + this.systemLocalM.y / LY_M,
        zLy: evolved.zLy + this.systemLocalM.z / LY_M,
      };
    }
    return sectorToLy(this.camSector);
  }

  private ensureStarPlanets(star: StarRecord): PlanetRecord[] {
    if (!star.planetsGenerated) {
      star.planets = generateProceduralPlanets(star, this.seed);
      star.planetsGenerated = true;
    }
    return star.planets ?? [];
  }

  public setStandaloneCanvas(canvas: HTMLCanvasElement | null): void {
    this.standaloneCanvas = canvas;
  }

  public setViewportGridSize(cols: number, rows: number): void {
    const safeCols = Math.max(80, Math.min(240, Math.floor(cols)));
    const safeRows = Math.max(30, Math.min(100, Math.floor(rows)));
    this.cellBuffer.resize(safeCols, safeRows);
  }

  private isOsdBlocking(): boolean {
    if (typeof document === 'undefined') return false;
    return (
      document.body?.dataset?.osd === 'open' ||
      document.body?.dataset?.dosOptions === 'open'
    );
  }

  private pointerToCell(clientX: number, clientY: number): { col: number; row: number } | null {
    if (this.standaloneCanvas) {
      const rect = this.standaloneCanvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;
      return screenUVToCell(u, v, this.cellBuffer.cols, this.cellBuffer.rows);
    }
    const uv = this.ctx?.clientToScreenUV?.(clientX, clientY);
    if (!uv) return null;
    return screenUVToCell(uv.u, uv.v, this.cellBuffer.cols, this.cellBuffer.rows);
  }

  private attachListeners(): void {
    if (typeof window === 'undefined' || this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('keydown', this.onKeyDownPreventBrowser);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('dblclick', this.onDblClick);
    window.addEventListener('contextmenu', this.onContextMenu);
  }

  private detachListeners(): void {
    if (typeof window === 'undefined' || !this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('keydown', this.onKeyDownPreventBrowser);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('dblclick', this.onDblClick);
    window.removeEventListener('contextmenu', this.onContextMenu);
  }

  private onKeyDownPreventBrowser = (e: KeyboardEvent): void => {
    if (this.isOsdBlocking()) return;
    if (
      e.code === 'F1' ||
      e.code === 'F2' ||
      e.code === 'F3' ||
      e.code === 'F4' ||
      e.code === 'F5' ||
      e.code === 'F6' ||
      e.code === 'F7' ||
      e.code === 'F8' ||
      e.code === 'F9' ||
      e.code === 'Slash'
    ) {
      e.preventDefault();
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) return;
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (cell) this.pointerCell = cell;

    if (this.infoWindow.isOpen) {
      if (cell) {
        this.infoWindow.handlePointerMove(cell.col, cell.row);
        this.frameDirty = true;
      }
      return;
    }

    if (this.rightDragActive && this.view3d) {
      const totalMoved = Math.hypot(
        e.clientX - this.rightDragStartClient.x,
        e.clientY - this.rightDragStartClient.y
      );
      if (totalMoved >= 4) {
        this.rightDragMoved = true;
      }
      const dClientX = e.clientX - this.rightDragLastClient.x;
      const dClientY = e.clientY - this.rightDragLastClient.y;
      const nowMs = performance.now();
      const dtSec = Math.max(0.004, (nowMs - this.rightDragLastTimeMs) / 1000);
      this.rightDragLastClient = { x: e.clientX, y: e.clientY };
      this.rightDragLastTimeMs = nowMs;

      if (this.rightDragMoved && (dClientX !== 0 || dClientY !== 0)) {
        const dYaw = dClientX * 0.36;
        const dPitch = dClientY * 0.32;
        this.camYawDeg = wrapDeg360(this.camYawDeg + dYaw);
        this.camPitchDeg = clampPitchDeg(this.camPitchDeg + dPitch);
        this.yawVelDeg = Math.max(-260, Math.min(260, dYaw / dtSec));
        this.pitchVelDeg = Math.max(-200, Math.min(200, dPitch / dtSec));
        this.raymarchHalfResTimer = 0.15;
        this.frameDirty = true;
      }
      return;
    }

    if (!cell) return;
    if (this.dragActive) {
      if (Math.hypot(e.clientX - this.dragStartClient.x, e.clientY - this.dragStartClient.y) > 4) {
        this.dragMoved = true;
      }
      const dc = cell.col - this.lastDragCell.col;
      const dr = cell.row - this.lastDragCell.row;
      if (dc !== 0 || dr !== 0) {
        this.panByCells(-dc, -dr);
        this.lastDragCell = cell;
      }
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) return;
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    this.pointerCell = cell;

    if (this.infoWindow.isOpen) {
      this.infoWindow.handlePointerDown(cell.col, cell.row, e.button);
      this.frameDirty = true;
      return;
    }
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const inMap = cell.col < rects.panelX && cell.row < rects.bottomY;

    if (e.button === 2 && this.view3d && inMap) {
      this.rightDragActive = true;
      this.rightDragMoved = false;
      this.rightDragStartClient = { x: e.clientX, y: e.clientY };
      this.rightDragLastClient = { x: e.clientX, y: e.clientY };
      this.rightDragLastTimeMs = performance.now();
      this.yawVelDeg = 0;
      this.pitchVelDeg = 0;
      this.view3dAnimating = false;
      return;
    }

    if (e.button === 0 || e.button === 1) {
      if (inMap) {
        this.dragActive = true;
        this.dragMoved = false;
        this.dragStartClient = { x: e.clientX, y: e.clientY };
        this.lastDragCell = cell;
      }
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) {
      this.dragActive = false;
      this.rightDragActive = false;
      return;
    }
    const cell = this.pointerToCell(e.clientX, e.clientY) ?? this.pointerCell;

    if (this.infoWindow.isOpen) {
      this.dragActive = false;
      this.rightDragActive = false;
      this.infoWindow.handlePointerUp();
      if (e.button === 0 || e.button === 2) {
        this.pendingClicks.push({ button: e.button, col: cell.col, row: cell.row, dbl: false });
      }
      this.frameDirty = true;
      return;
    }

    if (e.button === 2 && this.rightDragActive) {
      const moved = this.rightDragMoved;
      this.rightDragActive = false;
      this.rightDragMoved = false;
      if (moved) {
        this.raymarchHalfResTimer = 0.15;
        return; // Right-drag rotated camera; suppress deselect click
      }
      // < 4 px right-click preserves existing deselect / go-to-parent action
      this.pendingClicks.push({ button: 2, col: cell.col, row: cell.row, dbl: false });
      return;
    }

    const wasDrag = this.dragActive && this.dragMoved;
    this.dragActive = false;
    this.dragMoved = false;
    if (wasDrag) return;
    if (e.button === 0 || e.button === 2) {
      this.pendingClicks.push({ button: e.button, col: cell.col, row: cell.row, dbl: false });
    }
  };

  private onDblClick = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) return;
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    this.pendingClicks.push({ button: 0, col: cell.col, row: cell.row, dbl: true });
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) return;
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.isOsdBlocking()) return;
    e.preventDefault();
    const cell = this.pointerToCell(e.clientX, e.clientY) ?? this.pointerCell;
    this.pointerCell = cell;
    this.pendingWheelTicks.push({
      deltaY: e.deltaY,
      shift: e.shiftKey,
      col: cell.col,
      row: cell.row,
    });
  };

  private triggerCatalogFilePicker(): void {
    if (typeof document === 'undefined') return;
    if (!this.fileInputEl) {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.csv,.txt';
      inp.style.display = 'none';
      inp.onchange = () => {
        const file = inp.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result ?? '');
          const res = this.catalog.importCsv(text, file.name);
          this.starCache.clear();
          this.refreshNearbyCatalog();
          this.toast(
            `CSV (${res.format}): +${res.starsAdded} stars, +${res.planetsAdded} planets`
          );
        };
        reader.readAsText(file);
        inp.value = '';
      };
      document.body.appendChild(inp);
      this.fileInputEl = inp;
    }
    this.fileInputEl.click();
  }

  private toast(msg: string): void {
    this.statusToast = msg;
    this.statusToastTimer = 4.0;
  }

  private captureCameraSnapshot(): CameraRecoverySnapshot {
    return {
      camSector: { ...this.camSector },
      systemStar: this.systemStar,
      systemLocalM: { ...this.systemLocalM },
      metersPerCell: this.metersPerCell,
      targetMetersPerCell: this.targetMetersPerCell,
      slabCenterZLy: this.slabCenterZLy,
      slabHalfThickLy: this.slabHalfThickLy,
      camYawDeg: this.camYawDeg,
      camPitchDeg: this.camPitchDeg,
    };
  }

  private restoreCameraSnapshot(snap: CameraRecoverySnapshot): void {
    this.camSector = { ...snap.camSector };
    this.systemStar = snap.systemStar;
    this.systemLocalM = { ...snap.systemLocalM };
    this.metersPerCell = snap.metersPerCell;
    this.targetMetersPerCell = snap.targetMetersPerCell;
    this.slabCenterZLy = snap.slabCenterZLy;
    this.slabHalfThickLy = snap.slabHalfThickLy;
    this.camYawDeg = snap.camYawDeg;
    this.camPitchDeg = snap.camPitchDeg;
    this.yawVelDeg = 0;
    this.pitchVelDeg = 0;
  }

  private sanitizeCameraState(): boolean {
    const camBad =
      !Number.isFinite(this.metersPerCell) ||
      this.metersPerCell <= 0 ||
      !Number.isFinite(this.targetMetersPerCell) ||
      this.targetMetersPerCell <= 0 ||
      !Number.isFinite(this.camYawDeg) ||
      !Number.isFinite(this.camPitchDeg) ||
      !Number.isFinite(this.slabCenterZLy) ||
      !Number.isFinite(this.slabHalfThickLy) ||
      !Number.isFinite(this.systemLocalM.x) ||
      !Number.isFinite(this.systemLocalM.y) ||
      !Number.isFinite(this.systemLocalM.z) ||
      !Number.isFinite(this.camSector.sx) ||
      !Number.isFinite(this.camSector.sy) ||
      !Number.isFinite(this.camSector.sz) ||
      !Number.isFinite(this.camSector.lxM) ||
      !Number.isFinite(this.camSector.lyM) ||
      !Number.isFinite(this.camSector.lzM);

    if (!camBad) return true;

    this.frameNaNInfCount++;
    console.warn('ASCII Galaxy: invalid camera state (NaN/Infinity) detected — recovering previous state');
    if (this.lastValidCamState) {
      this.restoreCameraSnapshot(this.lastValidCamState);
    } else {
      this.camSector = sectorFromLy(0, 0, 0);
      this.systemStar = null;
      this.systemLocalM = { x: 0, y: 0, z: 0 };
      this.metersPerCell = GALAXY_CONFIG.initialMetersPerCell;
      this.targetMetersPerCell = this.metersPerCell;
      this.slabCenterZLy = 0;
      this.slabHalfThickLy = 1200;
      this.camYawDeg = 0;
      this.camPitchDeg = 90;
    }
    this.recoveryBannerText = '3D view recovered';
    this.recoveryBannerTimer = 5.0;
    return false;
  }

  private getMinAllowedMetersPerCell(): number {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    let minAllowed: number = GALAXY_CONFIG.minMetersPerCell;

    if (
      this.systemStar &&
      isBlackHoleRecord(this.systemStar) &&
      (!this.selected || (this.selected.type === 'star' && this.selected.star.id === this.systemStar.id))
    ) {
      const rsM = this.getSchwarzschildRadiusM(this.systemStar);
      minAllowed = Math.max(
        minAllowed,
        (BLACK_HOLE_CONFIG.minZoomViewportRs * rsM) / Math.max(1, rects.innerW)
      );
    } else if (this.selected?.type === 'star' && !isBlackHoleRecord(this.selected.star)) {
      const sRad = this.selected.star.radiusM ?? 6.957e8;
      minAllowed = Math.max(minAllowed, (sRad * 0.015) / Math.max(1, rects.innerW));
    } else if (!this.systemStar) {
      // Outside a resolved star system (empty galaxy space), prevent zooming sub-meter with zero objects
      minAllowed = Math.max(minAllowed, 1e8);
    }
    return minAllowed;
  }

  private getFocusSpanCells(scale: ScaleLevel): number {
    const aspect = this.getCellAspectRatio();
    if (scale === 'PLANET' || scale === 'SYSTEM') {
      if (this.selected?.type === 'planet') {
        const r = this.selected.planet.radiusM ?? 6.371e6;
        return Math.max(0, (r * 2) / Math.max(1, this.metersPerCell * Math.min(1, aspect)));
      }
      if (this.selected?.type === 'moon') {
        const r = this.selected.moon.radiusM ?? 1e6;
        return Math.max(0, (r * 2) / Math.max(1, this.metersPerCell * Math.min(1, aspect)));
      }
      if (this.selected?.type === 'star') {
        const r = isBlackHoleRecord(this.selected.star)
          ? this.getSchwarzschildRadiusM(this.selected.star) * 5
          : (this.selected.star.radiusM ?? 6.957e8);
        return Math.max(0, (r * 2) / Math.max(1, this.metersPerCell));
      }
      if (this.systemStar) {
        const r = isBlackHoleRecord(this.systemStar)
          ? this.getSchwarzschildRadiusM(this.systemStar) * 5
          : (this.systemStar.radiusM ?? 6.957e8);
        return Math.max(0, (r * 2) / Math.max(1, this.metersPerCell));
      }
    }
    return 0;
  }

  private panByCells(dxCols: number, dyRows: number): void {
    if (dxCols === 0 && dyRows === 0) return;
    // Manual pan releases follow mode
    this.following = false;
    const aspect = this.getCellAspectRatio();
    const stepX = dxCols * this.metersPerCell;
    const stepY = dyRows * this.metersPerCell * aspect;
    let dxM = stepX;
    let dyM = stepY;
    let dzM = 0;

    if (this.view3d || this.view3dAnimating) {
      const basis = createCamera3D(this.camYawDeg, this.camPitchDeg, this.perspective3d, 1, 0, 0, 80, aspect).basis;
      dxM = stepX * basis.R.x - stepY * basis.U.x;
      dyM = stepX * basis.R.y - stepY * basis.U.y;
      dzM = stepX * basis.R.z - stepY * basis.U.z;
    }

    if (this.systemStar) {
      this.systemLocalM.x += dxM;
      this.systemLocalM.y += dyM;
      this.systemLocalM.z += dzM;
      const dropRadiusM = isBlackHoleRecord(this.systemStar)
        ? Math.max(0.25 * LY_M, this.getSchwarzschildRadiusM(this.systemStar) * 3500)
        : 0.25 * LY_M;
      // If panned outside local system horizon, drop back to galactic sector frame
      if (Math.hypot(this.systemLocalM.x, this.systemLocalM.y, this.systemLocalM.z) > dropRadiusM) {
        const g = this.getCameraGalacticLy();
        this.camSector = sectorFromLy(g.xLy, g.yLy, g.zLy);
        this.systemStar = null;
        this.systemLocalM = { x: 0, y: 0, z: 0 };
      }
    } else {
      this.camSector = addMetersToSector(this.camSector, dxM, dyM, dzM);
    }
  }

  private applyZoomStep(factor: number, anchorCol: number, anchorRow: number): void {
    const minAllowed = this.getMinAllowedMetersPerCell();
    const next = Math.max(
      minAllowed,
      Math.min(GALAXY_CONFIG.maxMetersPerCell, this.targetMetersPerCell * factor)
    );
    this.targetMetersPerCell = next;
    this.zoomAnchorCell = { col: anchorCol, row: anchorRow };
  }

  private enterSystemContextIfClose(): void {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const viewSpanLy = (this.metersPerCell * rects.innerW) / LY_M;
    const enterSpanLy = this.getSystemEnterSpanLy();
    if (viewSpanLy >= enterSpanLy) {
      // Back out to galactic sector frame cleanly
      if (this.systemStar) {
        const g = this.getCameraGalacticLy();
        this.camSector = sectorFromLy(g.xLy, g.yLy, g.zLy);
        this.systemStar = null;
        this.systemLocalM = { x: 0, y: 0, z: 0 };
      }
      return;
    }

    if (this.systemStar) return;

    // Pick selected star if close (using 3D distance so Z-offset in 3D view never breaks entry),
    // otherwise nearest star within 0.2 ly (or BH enter span)
    const camLy = sectorToLy(this.camSector);
    let candidate: StarRecord | null = null;
    if (
      this.selected &&
      (this.selected.type === 'star' ||
        this.selected.type === 'planet' ||
        this.selected.type === 'moon' ||
        this.selected.type === 'companion')
    ) {
      const s = this.selected.star;
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      const maxCandLy = Math.max(0.25, this.getSystemEnterSpanLy(s));
      const d3d = Math.hypot(ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy);
      if (d3d < maxCandLy) {
        candidate = s;
      }
    }

    if (!candidate) {
      let bestDist = 0.2;
      for (const s of this.catalog.stars) {
        const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
        const d = Math.hypot(ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy);
        const thresh = isBlackHoleRecord(s) ? Math.max(bestDist, this.getSystemEnterSpanLy(s)) : bestDist;
        if (d < thresh) {
          bestDist = d;
          candidate = s;
        }
      }
      for (const s of this.clusterImbhs) {
        const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
        const d = Math.hypot(ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy);
        if (d < bestDist) {
          bestDist = d;
          candidate = s;
        }
      }
    }

    if (candidate) {
      this.ensureStarPlanets(candidate);
      if (isBlackHoleRecord(candidate)) {
        this.isBhJetsEnabledFor(candidate);
      }
      const ev = evolveGalacticStarPosition(candidate, this.daysSinceJ2000);
      const starSec = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
      const delta = sectorDeltaMeters(this.camSector, starSec);
      this.systemStar = candidate;
      this.systemLocalM = { x: delta.dxM, y: delta.dyM, z: delta.dzM };
      // Prevent stale selection from a different star system mismatching the rendered body
      if (
        this.selected &&
        (this.selected.type === 'planet' ||
          this.selected.type === 'moon' ||
          this.selected.type === 'companion') &&
        this.selected.star.id !== candidate.id
      ) {
        this.selected = { type: 'star', star: candidate };
        this.refreshNearbyCatalog();
      }
    }
  }

  public selectTarget(target: SelectionTarget, snapZ = true): void {
    this.selected = target;
    this.panelScroll = 0;

    if (target.type === 'star') {
      this.ensureStarPlanets(target.star);
      if (isBlackHoleRecord(target.star)) {
        this.isBhJetsEnabledFor(target.star);
      }
      if (this.nbody && this.nbody.starId !== target.star.id) {
        this.nbody = null;
      }
      if (snapZ && this.autoSnapZ && !target.star.isExtragalactic) {
        const ev = evolveGalacticStarPosition(target.star, this.daysSinceJ2000);
        this.slabCenterZLy = Math.max(-15_000, Math.min(15_000, ev.zLy));
      }
    } else if (target.type === 'planet' || target.type === 'moon' || target.type === 'companion') {
      this.ensureStarPlanets(target.star);
      if (snapZ && this.autoSnapZ && !target.star.isExtragalactic) {
        const ev = evolveGalacticStarPosition(target.star, this.daysSinceJ2000);
        this.slabCenterZLy = Math.max(-15_000, Math.min(15_000, ev.zLy));
      }
    } else if (target.type === 'region') {
      if (snapZ && this.autoSnapZ) {
        this.slabCenterZLy = Math.max(-15_000, Math.min(15_000, target.region.zLy));
      }
    }

    this.refreshNearbyCatalog();
  }

  public flyToTarget(target: SelectionTarget, diveZoom = false): void {
    this.selectTarget(target, true);
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);

    if (target.type === 'region') {
      this.systemStar = null;
      this.systemLocalM = { x: 0, y: 0, z: 0 };
      this.camSector = sectorFromLy(target.region.xLy, target.region.yLy, target.region.zLy);
      this.following = false;
      const spanLy = Math.max(80, target.region.radiusLy * 4.5);
      this.targetMetersPerCell = Math.max(
        GALAXY_CONFIG.minMetersPerCell,
        Math.min(GALAXY_CONFIG.maxMetersPerCell, (spanLy * LY_M) / rects.innerW)
      );
      return;
    }

    if (target.type === 'star') {
      const s = target.star;
      this.ensureStarPlanets(s);
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      this.following = true;

      if (isBlackHoleRecord(s)) {
        this.isBhJetsEnabledFor(s);
        const rsM = this.getSchwarzschildRadiusM(s);
        if (diveZoom) {
          this.systemStar = s;
          this.systemLocalM = { x: 0, y: 0, z: 0 };
          // Frame shadow + accretion disc cleanly (~38 Rs across shorter axis)
          const spanM = 38 * rsM;
          this.targetMetersPerCell = Math.max(
            GALAXY_CONFIG.minMetersPerCell,
            spanM / Math.min(rects.innerW, rects.innerH * this.getCellAspectRatio())
          );
        } else {
          this.systemStar = null;
          this.systemLocalM = { x: 0, y: 0, z: 0 };
          this.camSector = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
          const curSpanLy = (this.metersPerCell * rects.innerW) / LY_M;
          const minHoodLy = Math.max(0.08, this.getSystemEnterSpanLy(s));
          if (curSpanLy > 120 || curSpanLy < minHoodLy) {
            this.targetMetersPerCell = (Math.max(30, minHoodLy * 2.5) * LY_M) / rects.innerW;
          }
        }
        return;
      }

      if (diveZoom) {
        this.systemStar = s;
        this.systemLocalM = { x: 0, y: 0, z: 0 };
        const planets = s.planets ?? [];
        const maxOrbitM = planets.reduce(
          (mx, p) => Math.max(mx, p.orbit.aM * (p.kind === 'comet' ? 0.2 : 1.0)),
          3 * AU_M
        );
        const spanM = Math.min(45 * AU_M, Math.max(1.2 * AU_M, maxOrbitM * 2.4));
        this.targetMetersPerCell = Math.max(
          GALAXY_CONFIG.minMetersPerCell,
          spanM / Math.min(rects.innerW, rects.innerH * this.getCellAspectRatio())
        );
      } else {
        // Neighbourhood or keep closer zoom
        this.systemStar = null;
        this.systemLocalM = { x: 0, y: 0, z: 0 };
        this.camSector = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
        const curSpanLy = (this.metersPerCell * rects.innerW) / LY_M;
        if (curSpanLy > 120 || curSpanLy < 0.08) {
          this.targetMetersPerCell = (30 * LY_M) / rects.innerW;
        }
      }
      return;
    }

    if (target.type === 'companion') {
      const { star, companion } = target;
      this.systemStar = star;
      const csv = computeOrbitalState(
        companion.orbit,
        (star.massKg ?? SOLAR_MASS_KG) + (companion.massKg ?? 0),
        this.daysSinceJ2000
      );
      this.systemLocalM = { x: csv.x, y: csv.y, z: csv.z };
      this.following = true;
      const radM = companion.radiusM ?? 6.957e8;
      const spanM = diveZoom
        ? Math.max(radM * 18, Math.min(companion.orbit.aM * 2.3, Math.max(radM * 30, companion.orbit.aM * 0.55)))
        : Math.max(radM * 18, companion.orbit.aM * 2.4);
      this.targetMetersPerCell = Math.max(
        GALAXY_CONFIG.minMetersPerCell,
        spanM / Math.min(rects.innerW, rects.innerH * this.getCellAspectRatio())
      );
      return;
    }

    if (target.type === 'planet') {
      const { star, planet } = target;
      this.systemStar = star;
      const sv = this.getPlanetPosMeters(star, planet);
      this.systemLocalM = { x: sv.x, y: sv.y, z: sv.z };
      this.following = true;
      const maxMoonM = planet.moons.reduce((mx, m) => Math.max(mx, m.orbit.aM), 0);
      const radM = planet.radiusM ?? 6.4e6;
      const spanM = Math.max(radM * 18, maxMoonM * 2.6, 5e7);
      this.targetMetersPerCell = Math.max(
        GALAXY_CONFIG.minMetersPerCell,
        spanM / Math.min(rects.innerW, rects.innerH * this.getCellAspectRatio())
      );
      return;
    }

    // Moon
    const { star, planet, moon } = target;
    this.systemStar = star;
    const pSv = this.getPlanetPosMeters(star, planet);
    const mSv = computeOrbitalState(moon.orbit, planet.massKg ?? 1e24, this.daysSinceJ2000);
    this.systemLocalM = { x: pSv.x + mSv.x, y: pSv.y + mSv.y, z: pSv.z + mSv.z };
    this.following = true;
    const radM = moon.radiusM ?? 1e6;
    this.targetMetersPerCell = Math.max(
      GALAXY_CONFIG.minMetersPerCell,
      (radM * 14) / Math.min(rects.innerW, rects.innerH * this.getCellAspectRatio())
    );
  }

  private diveIntoSelection(): void {
    if (!this.selected) {
      // Zoom into center
      this.applyZoomStep(0.35, this.pointerCell.col, this.pointerCell.row);
      return;
    }
    if (this.selected.type === 'star') {
      const scale = this.getScaleLevel();
      if (scale === 'SYSTEM' || scale === 'PLANET') {
        if (isBlackHoleRecord(this.selected.star)) {
          this.applyZoomStep(0.45, Math.floor(this.cellBuffer.cols * 0.35), Math.floor(this.cellBuffer.rows / 2));
          return;
        }
        const planets = this.ensureStarPlanets(this.selected.star);
        if (planets.length > 0) {
          this.flyToTarget({ type: 'planet', star: this.selected.star, planet: planets[0]! }, true);
        }
      } else {
        this.flyToTarget(this.selected, true);
      }
      return;
    }
    this.flyToTarget(this.selected, true);
  }

  private goUpOneLevel(): void {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    if (this.selected?.type === 'moon') {
      this.flyToTarget({ type: 'planet', star: this.selected.star, planet: this.selected.planet }, true);
      return;
    }
    if (this.selected?.type === 'planet' || this.selected?.type === 'companion') {
      this.flyToTarget({ type: 'star', star: this.selected.star }, true);
      return;
    }
    const scale = this.getScaleLevel();
    if (scale === 'SYSTEM' || scale === 'PLANET') {
      const s = this.systemStar ?? (this.selected?.type === 'star' ? this.selected.star : null);
      this.systemStar = null;
      this.systemLocalM = { x: 0, y: 0, z: 0 };
      if (s) {
        const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
        this.camSector = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
        this.selected = { type: 'star', star: s };
      }
      const backSpanLy = s && isBlackHoleRecord(s) ? Math.max(40, this.getSystemEnterSpanLy(s) * 2.5) : 40;
      this.targetMetersPerCell = (backSpanLy * LY_M) / rects.innerW;
      return;
    }
    if (scale === 'NEIGHBOURHOOD') {
      this.targetMetersPerCell = (6000 * LY_M) / rects.innerW;
      return;
    }
    // Galaxy overview
    this.selected = null;
    this.following = false;
    this.camSector = sectorFromLy(0, 0, 0);
    this.targetMetersPerCell = GALAXY_CONFIG.initialMetersPerCell;
  }

  private getPlanetPosMeters(star: StarRecord, planet: PlanetRecord): {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
  } {
    if (this.nbody && this.nbody.active && this.nbody.starId === star.id) {
      const b = this.nbody.bodies.find((nb) => nb.id === planet.id);
      if (b) {
        return { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz };
      }
    }
    return computeOrbitalState(planet.orbit, star.massKg ?? SOLAR_MASS_KG, this.daysSinceJ2000);
  }

  private refreshNearbyCatalog(): void {
    let refX = 0;
    let refY = 0;
    let refZ = 0;
    let excludeId: string | null = null;

    if (
      this.nearbyMode === 'selection' &&
      this.selected &&
      (this.selected.type === 'star' ||
        this.selected.type === 'planet' ||
        this.selected.type === 'moon' ||
        this.selected.type === 'companion')
    ) {
      const ev = evolveGalacticStarPosition(this.selected.star, this.daysSinceJ2000);
      refX = ev.xLy;
      refY = ev.yLy;
      refZ = ev.zLy;
      excludeId = this.selected.star.id;
    } else if (this.nearbyMode === 'selection' && this.selected?.type === 'region') {
      refX = this.selected.region.xLy;
      refY = this.selected.region.yLy;
      refZ = this.selected.region.zLy;
    } else {
      const cam = this.getCameraGalacticLy();
      refX = cam.xLy;
      refY = cam.yLy;
      refZ = cam.zLy;
    }

    const candidates: { star: StarRecord; distLy: number }[] = [];
    for (const s of this.catalog.stars) {
      if (s.id === excludeId) continue;
      if (s.isExtragalactic) continue;
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      const d = Math.hypot(ev.xLy - refX, ev.yLy - refY, ev.zLy - refZ);
      candidates.push({ star: s, distLy: d });
    }
    for (const s of this.clusterImbhs) {
      if (s.id === excludeId) continue;
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      const d = Math.hypot(ev.xLy - refX, ev.yLy - refY, ev.zLy - refZ);
      candidates.push({ star: s, distLy: d });
    }

    // Also include procedural stars in the immediate 4-ly neighborhood when zoomed close
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const viewWidthLy = (this.metersPerCell * rects.innerW) / LY_M;
    if (viewWidthLy < 600) {
      const tier = 4;
      const cx0 = Math.floor(refX / tier);
      const cy0 = Math.floor(refY / tier);
      const cz0 = Math.floor(refZ / tier);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const realCount = this.catalog.countRealStarsInCell(tier, cx0 + dx, cy0 + dy, cz0);
          const res = this.starCache.getProgressive(
            this.seed,
            this.totalStarsBillion,
            tier,
            cx0 + dx,
            cy0 + dy,
            cz0,
            realCount
          );
          for (const ps of res.stars) {
            if (ps.id === excludeId) continue;
            const ev = evolveGalacticStarPosition(ps, this.daysSinceJ2000);
            const d = Math.hypot(ev.xLy - refX, ev.yLy - refY, ev.zLy - refZ);
            candidates.push({ star: ps, distLy: d });
          }
        }
      }
    }

    candidates.sort((a, b) => a.distLy - b.distLy);
    this.nearbyEntries = candidates
      .slice(0, Math.max(GALAXY_CONFIG.nearbyCount, 42))
      .map((c, idx) => ({
        rank: idx + 1,
        star: c.star,
        distLy: c.distLy,
      }));
    if (this.nearbyCursor >= this.nearbyEntries.length) {
      this.nearbyCursor = Math.max(0, this.nearbyEntries.length - 1);
    }
  }

  private updateSearchHits(): void {
    const q = this.modalInput.trim().toLowerCase();
    const hits: SearchHit[] = [];

    if (!q) {
      // Quick suggestions
      const quickIds = ['star_sol', 'star_proxima', 'star_alpha_cen_a', 'star_sirius_a', 'star_trappist1', 'star_sgra', 'star_m87'];
      for (const id of quickIds) {
        const s = this.catalog.byId.get(id);
        if (s) {
          hits.push({
            label: s.name,
            sub: `${s.spectralType} [REAL]`,
            fg: spectralColor(s.spectralLetter),
            target: { type: 'star', star: s },
          });
        }
      }
      this.searchHits = hits;
      this.searchSelectedIdx = 0;
      return;
    }

    // Match Solar System planets/moons
    const sol = this.catalog.byId.get('star_sol');
    if (sol) {
      for (const p of sol.planets ?? []) {
        if (p.name.toLowerCase().includes(q) || p.designation.toLowerCase().includes(q)) {
          hits.push({
            label: p.name,
            sub: `${p.kind} (Sol) [REAL]`,
            fg: planetColor(p.kind),
            target: { type: 'planet', star: sol, planet: p },
          });
        }
        for (const m of p.moons) {
          if (m.name.toLowerCase().includes(q)) {
            hits.push({
              label: m.name,
              sub: `Moon of ${p.name} [REAL]`,
              fg: VGA.LIGHT_GRAY,
              target: { type: 'moon', star: sol, planet: p, moon: m },
            });
          }
        }
      }
    }

    // Match stars & black holes
    for (const s of this.catalog.findByName(q).slice(0, 14)) {
      hits.push({
        label: s.name,
        sub: `${s.spectralType} [REAL]`,
        fg: spectralColor(s.spectralLetter),
        target: { type: 'star', star: s },
      });
    }

    // Match named companion stars (e.g. S2, S14, HDE 226868)
    for (const s of this.catalog.stars) {
      if (!s.companions) continue;
      for (const comp of s.companions) {
        if (comp.name.toLowerCase().includes(q) || comp.id.toLowerCase().includes(q)) {
          hits.push({
            label: comp.name,
            sub: `${comp.spectralType} (orbiting ${s.name}) [${s.provenance}]`,
            fg: spectralColor(comp.spectralLetter),
            target: { type: 'companion', star: s, companion: comp },
          });
        }
      }
    }

    // Match globular cluster IMBHs
    for (const imbh of this.clusterImbhs) {
      if (imbh.name.toLowerCase().includes(q) || 'imbh'.includes(q)) {
        hits.push({
          label: imbh.name,
          sub: `${imbh.spectralType} [PROC]`,
          fg: VGA.BRIGHT_MAGENTA,
          target: { type: 'star', star: imbh },
        });
      }
    }

    // Match regions / clusters / nebulae
    for (const r of this.regions) {
      if (r.name.toLowerCase().includes(q)) {
        hits.push({
          label: r.name,
          sub: `${r.kind} [${r.provenance}]`,
          fg: r.color,
          target: { type: 'region', region: r },
        });
      }
    }

    // Match procedural designation format e.g. PROC-4L-P1.M2.P0-1
    if (q.startsWith('proc-')) {
      const m = q.match(/^proc-(\d+)l-([pm]\d+)\.([pm]\d+)\.([pm]\d+)-(\d+)$/);
      if (m) {
        const tier = parseInt(m[1]!, 10);
        const parsePart = (p: string): number =>
          (p[0] === 'm' ? -1 : 1) * parseInt(p.slice(1), 10);
        const cx = parsePart(m[2]!);
        const cy = parsePart(m[3]!);
        const cz = parsePart(m[4]!);
        const idx = parseInt(m[5]!, 10) - 1;
        if (GALAXY_CONFIG.starCellTiersLy.includes(tier)) {
          const stars = this.starCache.getSync(
            this.seed,
            this.totalStarsBillion,
            tier,
            cx,
            cy,
            cz,
            this.catalog.countRealStarsInCell(tier, cx, cy, cz)
          );
          const found = stars[idx];
          if (found) {
            hits.unshift({
              label: found.name,
              sub: `${found.spectralType} [PROC]`,
              fg: spectralColor(found.spectralLetter),
              target: { type: 'star', star: found },
            });
          }
        }
      }
    }

    this.searchHits = hits.slice(0, 12);
    this.searchSelectedIdx = Math.max(0, Math.min(this.searchSelectedIdx, this.searchHits.length - 1));
  }

  private getTargetDescriptor(t: {
    star: StarRecord;
    planet: PlanetRecord;
    moon: MoonRecord | null;
  }): SurfaceBodyDescriptor {
    const lumW = t.star.luminosityW ?? SOLAR_LUM_W;
    return t.moon ? descriptorFromMoon(t.moon, t.planet, lumW) : descriptorFromPlanet(t.planet, lumW);
  }

  private getTargetBodyId(t: { planet: PlanetRecord; moon: MoonRecord | null }): string {
    return t.moon ? t.moon.id : t.planet.id;
  }

  private getTargetBodyName(t: { planet: PlanetRecord; moon: MoonRecord | null }): string {
    return t.moon ? t.moon.name : t.planet.name;
  }

  private getTargetSunDirWorld(t: {
    star: StarRecord;
    planet: PlanetRecord;
    moon: MoonRecord | null;
  }): { x: number; y: number; z: number } {
    const pSv = this.getPlanetPosMeters(t.star, t.planet);
    if (t.moon) {
      const mSv = computeOrbitalState(t.moon.orbit, t.planet.massKg ?? 1e24, this.daysSinceJ2000);
      return norm3({ x: -(pSv.x + mSv.x), y: -(pSv.y + mSv.y), z: -(pSv.z + mSv.z) });
    }
    return norm3({ x: -pSv.x, y: -pSv.y, z: -pSv.z });
  }

  private getTargetParentDirWorld(t: {
    star: StarRecord;
    planet: PlanetRecord;
    moon: MoonRecord | null;
  }): { x: number; y: number; z: number } | undefined {
    if (!t.moon) return undefined;
    const mSv = computeOrbitalState(t.moon.orbit, t.planet.massKg ?? 1e24, this.daysSinceJ2000);
    return norm3({ x: -mSv.x, y: -mSv.y, z: -mSv.z });
  }

  private getDiscSiteMarkers(
    bodyId: string,
    includePickerTarget: boolean
  ): { latDeg: number; lonDeg: number; label?: string; fg?: VgaColor; glyph?: string }[] {
    const markers: { latDeg: number; lonDeg: number; label?: string; fg?: VgaColor; glyph?: string }[] = [];
    const logs = getLandingLogForBody(bodyId);
    for (const lg of logs) {
      markers.push({
        latDeg: lg.latDeg,
        lonDeg: lg.lonDeg,
        label: lg.siteName ?? undefined,
        fg: VGA.BRIGHT_GREEN,
        glyph: 'P',
      });
    }
    if (includePickerTarget) {
      const realSites = getRealSitesForBody(bodyId);
      for (const rs of realSites) {
        markers.push({
          latDeg: rs.latDeg,
          lonDeg: rs.lonDeg,
          label: rs.name.split(' ')[0],
          fg: VGA.YELLOW,
          glyph: '*',
        });
      }
      markers.push({
        latDeg: this.siteLatDeg,
        lonDeg: this.siteLonDeg,
        label: this.siteName ? this.siteName.split(' ')[0] : 'SITE',
        fg: VGA.BRIGHT_GREEN,
        glyph: 'P',
      });
    }
    return markers;
  }

  public tryEnterLandingFromSelection(): boolean {
    if (!this.selected) {
      this.toast('Select a planet, moon, dwarf planet, asteroid, or comet first [Shift+L]');
      return false;
    }
    const land = classifyTargetLandability(this.selected);
    if (!land.landable) {
      this.toast(land.reason);
      return false;
    }
    if (this.selected.type !== 'planet' && this.selected.type !== 'moon') {
      this.toast(land.reason);
      return false;
    }

    const target =
      this.selected.type === 'moon'
        ? { star: this.selected.star, planet: this.selected.planet, moon: this.selected.moon }
        : { star: this.selected.star, planet: this.selected.planet, moon: null };

    // Snapshot previous orbital/galaxy view so ESC / Backspace restores it verbatim
    this.savedBeforeLanding = {
      cam: this.captureCameraSnapshot(),
      view3d: this.view3d,
      speedIndex: this.speedIndex,
      speedDir: this.speedDir,
      paused: this.paused,
      following: this.following,
      selected: this.selected,
    };

    this.landingTarget = target;
    const desc = this.getTargetDescriptor(target);
    const bodyId = desc.id;
    const realSites = getRealSitesForBody(bodyId);
    if (realSites.length > 0) {
      const first = realSites[0]!;
      this.siteLatDeg = first.latDeg;
      this.siteLonDeg = first.lonDeg;
      this.siteName = first.name;
      this.realSiteIdx = 0;
    } else {
      // Default sunlit near-equatorial site
      const sunDir = this.getTargetSunDirWorld(target);
      const parentDir = this.getTargetParentDirWorld(target);
      const { Bx, By } = buildBodySpinBasis(desc, this.daysSinceJ2000, parentDir);
      const subSolarLon = (Math.atan2(dot3(sunDir, By), dot3(sunDir, Bx)) * 180) / Math.PI;
      this.siteLatDeg = 8;
      this.siteLonDeg = subSolarLon;
      this.siteName = null;
      this.realSiteIdx = -1;
    }

    this.terrainMapMetersPerCell = Math.max(12, Math.min(1800, desc.radiusM / 2200));
    this.terrainMapPanE = 0;
    this.terrainMapPanN = 0;
    this.pickerView = 'GLOBE';
    this.landingPhase = 'SITE_PICK';
    this.landerState = null;
    this.surfaceExplorer = null;
    this.pickerDiscGeom = null;

    if (land.isAtmosphericProbe) {
      this.toast(`${desc.name}: Atmospheric probe ready [ENTER]`);
    } else {
      this.toast(`Site Selection: click disc or [TAB] Terrain Map -> [ENTER] Land`);
    }
    this.ctx?.audio.playMenuSelect();
    return true;
  }

  public confirmSiteAndLaunch(): void {
    if (!this.landingTarget) return;
    const desc = this.getTargetDescriptor(this.landingTarget);
    const bodyMassKg = this.landingTarget.moon
      ? (this.landingTarget.moon.massKg ?? 1e20)
      : (this.landingTarget.planet.massKg ?? 5.9722e24);
    this.landerState = createInitialLanderState(
      desc,
      bodyMassKg,
      this.siteLatDeg,
      this.siteLonDeg,
      this.terrainTiles,
      true
    );
    this.surfaceExplorer = null;
    this.landingPhase = 'ACTIVE';
    this.landingView = 'HORIZON';
    this.horizonCameraMode = 'SITE';
    this.speedDir = 1;
    this.paused = false;
    // Start coast in 1x (or user may speed up to 3600x during coast, auto-slowing before entry)
    this.speedIndex = 0;
    this.terrainMapMetersPerCell = Math.max(8, Math.min(450, this.landerState.parkingOrbitAltM / 45));
    this.terrainMapPanE = 0;
    this.terrainMapPanN = 0;
    this.ctx?.audio.playMenuSelect();
    this.toast(
      this.landerState.atmo.isGasGiant
        ? `Probe atmospheric entry started on ${desc.name}`
        : `Parking orbit above ${this.siteName ?? `${this.siteLatDeg.toFixed(1)}°, ${this.siteLonDeg.toFixed(1)}°`}`
    );
  }

  public abortLandingMode(): void {
    this.landingPhase = 'NONE';
    this.landerState = null;
    this.surfaceExplorer = null;
    this.landingTarget = null;
    this.pickerDiscGeom = null;
    this.horizonCameraMode = 'SITE';
    if (this.savedBeforeLanding) {
      this.restoreCameraSnapshot(this.savedBeforeLanding.cam);
      this.view3d = this.savedBeforeLanding.view3d;
      this.speedIndex = this.savedBeforeLanding.speedIndex;
      this.speedDir = this.savedBeforeLanding.speedDir;
      this.paused = this.savedBeforeLanding.paused;
      this.following = this.savedBeforeLanding.following;
      this.selected = this.savedBeforeLanding.selected;
      this.savedBeforeLanding = null;
    }
    this.toast('Returned to orbital map view');
  }

  private computeCursorOnPickerDisc(col: number, row: number): SitePickerCursorReadout | null {
    const geom = this.pickerDiscGeom;
    const target = this.landingTarget;
    if (!geom || !target) return null;
    const aspect = this.getCellAspectRatio();
    const px = (col + 0.5 - geom.cx) / geom.radCols;
    const pyUp = -((row + 0.5 - geom.cy) * aspect) / geom.radCols;
    const r2 = px * px + pyUp * pyUp;
    if (r2 > 1.0) return null;
    const pz = Math.sqrt(Math.max(0, 1.0 - r2));

    const { R, U, C } = buildCameraBasis(target.moon !== null, geom.parentDirWorld);
    const { Bz, Bx, By } = buildBodySpinBasis(geom.desc, this.daysSinceJ2000, geom.parentDirWorld);
    const w = {
      x: px * R.x + pyUp * U.x + pz * C.x,
      y: px * R.y + pyUp * U.y + pz * C.y,
      z: px * R.z + pyUp * U.z + pz * C.z,
    };
    const bx = dot3(w, Bx);
    const by = dot3(w, By);
    const bz = dot3(w, Bz);
    const ll = latLonFromUnitVec(bx, by, bz);

    const frame = buildEnuFrame(ll.latDeg, ll.lonDeg);
    const sample = evalTerrainAtEnu(geom.desc, frame, 0, 0, Math.max(80, geom.desc.radiusM * 0.002), 6);

    const sunDir = this.getTargetSunDirWorld(target);
    const subSolarLonDeg = (Math.atan2(dot3(sunDir, By), dot3(sunDir, Bx)) * 180) / Math.PI;
    const hourAngle = (((ll.lonDeg - subSolarLonDeg) % 360) + 360) % 360;
    const localHours = ((12 + hourAngle / 15) % 24 + 24) % 24;
    const hh = Math.floor(localHours);
    const mm = Math.floor((localHours - hh) * 60);

    return {
      valid: true,
      latDeg: ll.latDeg,
      lonDeg: ll.lonDeg,
      elevationM: sample.heightM,
      slopeDeg: sample.slopeDeg,
      localTimeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} LT`,
      isLiquid: sample.isLiquid,
    };
  }

  private clampLandingTimeSpeed(): void {
    this.speedDir = 1;
    if (!this.landerState) {
      this.speedIndex = Math.min(2, Math.max(0, this.speedIndex));
      return;
    }
    const st = this.landerState;
    if (st.stage === 'LANDED' || st.stage === 'HARD_LANDING') {
      // Surface mode allows pause, 1x..600x
      this.speedIndex = Math.min(3, Math.max(0, this.speedIndex));
    } else if (st.stage === 'COAST' && st.isCoastPhase && st.assistMode === 'AUTO' && st.altRadarM > Math.max(800, st.parkingOrbitAltM * 0.42)) {
      // Autopilot coast may use up to 3600x (index 4), auto-slowing before entry
      this.speedIndex = Math.min(4, Math.max(0, this.speedIndex));
    } else {
      // Powered descent & final approach limited to pause, 1x (0), 10x (1)
      this.speedIndex = Math.min(1, Math.max(0, this.speedIndex));
    }
  }

  private updateLandingMode(input: InputState, dt: number): void {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    const ctrl = input.isCodeHeld('ControlLeft') || input.isCodeHeld('ControlRight');

    // Global overlays allowed inside landing mode
    if (input.wasCodeJustPressed('Escape') || input.wasCodeJustPressed('Backspace')) {
      this.abortLandingMode();
      this.ctx?.audio.playMenuMove();
      return;
    }
    if (input.wasCodeJustPressed('F2')) {
      this.modal = 'displayOptions';
      this.ctx?.audio.playMenuMove();
      return;
    }
    if (input.wasCodeJustPressed('F3')) {
      this.showDebug = !this.showDebug;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F6')) {
      this.toggleMonochrome();
    } else if (input.wasCodeJustPressed('F7')) {
      this.flatColorMode = !this.flatColorMode;
      this.toast(`Flat color mode [F7]: ${this.flatColorMode ? 'ON' : 'OFF'}`);
    } else if (input.wasCodeJustPressed('F8')) {
      this.showSurfaceFeatures = !this.showSurfaceFeatures;
      this.toast(`Surface features [F8]: ${this.showSurfaceFeatures ? 'ON' : 'OFF'}`);
    } else if (input.wasCodeJustPressed('Slash') && (shift || input.wasCodeShifted?.('Slash'))) {
      this.modal = 'legend';
      this.ctx?.audio.playMenuMove();
      return;
    } else if (input.wasCodeJustPressed('KeyI') && this.landingTarget) {
      const selTarget: SelectionTarget = this.landingTarget.moon
        ? { type: 'moon', star: this.landingTarget.star, planet: this.landingTarget.planet, moon: this.landingTarget.moon }
        : { type: 'planet', star: this.landingTarget.star, planet: this.landingTarget.planet };
      this.infoWindow.open(selTarget, this.buildLiveDataCtx());
      this.ctx?.audio.playMenuSelect();
      return;
    }

    // Time speed controls (restricted appropriately for descent/coast/surface)
    this.clampLandingTimeSpeed();
    if (input.wasCodeJustPressed('Space')) {
      this.paused = !this.paused;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Period')) {
      this.speedIndex = this.speedIndex + 1;
      this.paused = false;
      this.clampLandingTimeSpeed();
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Comma')) {
      this.speedIndex = Math.max(0, this.speedIndex - 1);
      this.ctx?.audio.playMenuMove();
    }

    const simScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    const simDt = Math.min(4.0, dt * simScale);
    if (!this.paused) {
      this.daysSinceJ2000 += (dt * simScale) / DAY_SEC;
    }

    if (!this.landingTarget) {
      this.abortLandingMode();
      return;
    }
    const desc = this.getTargetDescriptor(this.landingTarget);

    // Phase 1: Site picking
    if (this.landingPhase === 'SITE_PICK') {
      const landInfo = classifyTargetLandability(
        this.landingTarget.moon
          ? { type: 'moon', star: this.landingTarget.star, planet: this.landingTarget.planet, moon: this.landingTarget.moon }
          : { type: 'planet', star: this.landingTarget.star, planet: this.landingTarget.planet }
      );
      if (input.wasCodeJustPressed('Tab') && !landInfo.isAtmosphericProbe) {
        this.pickerView = this.pickerView === 'GLOBE' ? 'TERRAIN_MAP' : 'GLOBE';
        this.terrainMapPanE = 0;
        this.terrainMapPanN = 0;
        this.ctx?.audio.playMenuMove();
      }
      if (input.wasCodeJustPressed('Enter')) {
        this.confirmSiteAndLaunch();
        return;
      }

      const realSites = getRealSitesForBody(desc.id);
      if (realSites.length > 0 && (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('ArrowDown'))) {
        const dir = input.wasCodeJustPressed('ArrowUp') ? -1 : 1;
        this.realSiteIdx = ((this.realSiteIdx < 0 ? 0 : this.realSiteIdx) + dir + realSites.length) % realSites.length;
        const rs = realSites[this.realSiteIdx]!;
        this.siteLatDeg = rs.latDeg;
        this.siteLonDeg = rs.lonDeg;
        this.siteName = rs.name;
        this.ctx?.audio.playMenuMove();
      }

      if (this.pickerView === 'TERRAIN_MAP') {
        if (input.wasCodeJustPressed('NumpadAdd') || (input.wasCodeJustPressed('Equal') && shift)) {
          this.terrainMapMetersPerCell = Math.max(2, this.terrainMapMetersPerCell * 0.72);
        } else if (input.wasCodeJustPressed('Minus') || input.wasCodeJustPressed('NumpadSubtract')) {
          this.terrainMapMetersPerCell = Math.min(8000, this.terrainMapMetersPerCell * 1.38);
        }
      }

      while (this.pendingWheelTicks.length > 0) {
        const w = this.pendingWheelTicks.shift()!;
        if (this.pickerView === 'TERRAIN_MAP' && w.col < rects.panelX) {
          this.terrainMapMetersPerCell = Math.max(
            2,
            Math.min(8000, this.terrainMapMetersPerCell * (w.deltaY > 0 ? 1.25 : 0.8))
          );
        }
      }

      while (this.pendingClicks.length > 0) {
        const click = this.pendingClicks.shift()!;
        if (click.button === 2) {
          this.abortLandingMode();
          return;
        }
        if (click.col >= rects.panelX && this.sitePickerRows) {
          if (this.sitePickerRows.launchButtonRow === click.row) {
            this.confirmSiteAndLaunch();
            return;
          }
          if (this.sitePickerRows.toggleViewButtonRow === click.row && !landInfo.isAtmosphericProbe) {
            this.pickerView = this.pickerView === 'GLOBE' ? 'TERRAIN_MAP' : 'GLOBE';
            this.ctx?.audio.playMenuMove();
            continue;
          }
          if (this.sitePickerRows.abortButtonRow === click.row) {
            this.abortLandingMode();
            return;
          }
          const rsIdx = this.sitePickerRows.realSiteRowMap.get(click.row);
          if (rsIdx !== undefined && realSites[rsIdx]) {
            this.realSiteIdx = rsIdx;
            this.siteLatDeg = realSites[rsIdx]!.latDeg;
            this.siteLonDeg = realSites[rsIdx]!.lonDeg;
            this.siteName = realSites[rsIdx]!.name;
            this.ctx?.audio.playMenuSelect();
          }
        } else if (click.col < rects.panelX && click.row < rects.bottomY) {
          if (this.pickerView === 'GLOBE') {
            const c = this.computeCursorOnPickerDisc(click.col, click.row);
            if (c && c.valid) {
              this.siteLatDeg = c.latDeg;
              this.siteLonDeg = c.lonDeg;
              this.siteName = null;
              this.realSiteIdx = -1;
              this.ctx?.audio.playMenuSelect();
            }
          } else {
            const mapOpts: TerrainMapOptions = {
              x: rects.innerX,
              y: rects.innerY,
              w: rects.innerW,
              h: rects.innerH,
              cellAspectRatio: this.getCellAspectRatio(),
              metersPerCell: this.terrainMapMetersPerCell,
              centerEastM: this.terrainMapPanE,
              centerNorthM: this.terrainMapPanN,
              siteLatDeg: this.siteLatDeg,
              siteLonDeg: this.siteLonDeg,
              flatColorMode: this.flatColorMode,
            };
            const { eastM, northM } = screenCellToTerrainEnu(click.col, click.row, mapOpts);
            const frame = buildEnuFrame(this.siteLatDeg, this.siteLonDeg);
            const u = enuOffsetToUnitVec(frame, desc.radiusM, eastM, northM);
            const ll = latLonFromUnitVec(u.x, u.y, u.z);
            this.siteLatDeg = ll.latDeg;
            this.siteLonDeg = ll.lonDeg;
            this.siteName = null;
            this.realSiteIdx = -1;
            this.terrainMapPanE = 0;
            this.terrainMapPanN = 0;
            this.ctx?.audio.playMenuSelect();
          }
        }
      }
      return;
    }

    // Phase 2: Active Descent & Surface Exploration
    const lander = this.landerState;
    if (!lander) {
      this.abortLandingMode();
      return;
    }

    if (input.wasCodeJustPressed('Tab') && !lander.atmo.isGasGiant) {
      this.landingView = this.landingView === 'HORIZON' ? 'TERRAIN_MAP' : 'HORIZON';
      this.ctx?.audio.playMenuMove();
    }
    if (input.wasCodeJustPressed('KeyC') && !lander.atmo.isGasGiant && this.landingView === 'HORIZON') {
      const order: HorizonCameraMode[] = ['SITE', 'PROGRADE', 'NADIR', 'HORIZON'];
      const curIdx = order.indexOf(this.horizonCameraMode);
      this.horizonCameraMode = order[(curIdx + 1) % order.length]!;
      this.toast(`Camera mode: ${this.horizonCameraMode}`);
      this.ctx?.audio.playMenuMove();
    }

    if (this.landingView === 'TERRAIN_MAP') {
      if (input.wasCodeJustPressed('NumpadAdd') || (input.wasCodeJustPressed('Equal') && shift)) {
        this.terrainMapMetersPerCell = Math.max(2, this.terrainMapMetersPerCell * 0.72);
      } else if (input.wasCodeJustPressed('Minus') || input.wasCodeJustPressed('NumpadSubtract')) {
        this.terrainMapMetersPerCell = Math.min(8000, this.terrainMapMetersPerCell * 1.38);
      }
    }
    while (this.pendingWheelTicks.length > 0) {
      const w = this.pendingWheelTicks.shift()!;
      if (this.landingView === 'TERRAIN_MAP' && w.col < rects.panelX) {
        this.terrainMapMetersPerCell = Math.max(
          2,
          Math.min(8000, this.terrainMapMetersPerCell * (w.deltaY > 0 ? 1.25 : 0.8))
        );
      }
    }

    while (this.pendingClicks.length > 0) {
      const click = this.pendingClicks.shift()!;
      if (click.button === 2) {
        this.abortLandingMode();
        return;
      }
      if (click.col >= rects.panelX && this.landingHudRows) {
        if (this.landingHudRows.tabViewButtonRow === click.row && !lander.atmo.isGasGiant) {
          this.landingView = this.landingView === 'HORIZON' ? 'TERRAIN_MAP' : 'HORIZON';
          this.ctx?.audio.playMenuMove();
        } else if (this.landingHudRows.assistButtonRow === click.row) {
          lander.assistMode =
            lander.assistMode === 'AUTO' ? 'ASSISTED' : lander.assistMode === 'ASSISTED' ? 'MANUAL' : 'AUTO';
          this.ctx?.audio.playMenuMove();
        } else if (this.landingHudRows.retryButtonRow === click.row) {
          this.confirmSiteAndLaunch();
          return;
        } else if (this.landingHudRows.abortButtonRow === click.row) {
          this.abortLandingMode();
          return;
        } else if (this.landingHudRows.plantFlagButtonRow === click.row && this.surfaceExplorer) {
          plantSurfaceFlag(this.surfaceExplorer, lander, this.daysSinceJ2000, this.siteName ?? undefined);
          this.toast('FLAG PLANTED & RECORDED IN LANDING LOG');
          this.ctx?.audio.playMenuSelect();
        } else if (this.landingHudRows.liftoffButtonRow === click.row) {
          if (triggerLiftoff(lander)) {
            this.surfaceExplorer = null;
            this.toast('ASCENT BURN TO ORBIT!');
            this.ctx?.audio.playMenuSelect();
          }
        }
      }
    }

    // Retry from crash / signal lost
    if (lander.stage === 'CRASH' || lander.stage === 'SIGNAL_LOST') {
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('KeyR')) {
        this.confirmSiteAndLaunch();
        return;
      }
      stepLanderPhysics(lander, desc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, this.terrainTiles, dt);
      return;
    }

    // Surface mode active
    if (lander.stage === 'LANDED' || lander.stage === 'HARD_LANDING') {
      if (!this.surfaceExplorer) {
        this.surfaceExplorer = createSurfaceExplorer(lander);
      }
      if (input.wasCodeJustPressed('KeyR')) {
        this.surfaceExplorer.mode = this.surfaceExplorer.mode === 'ROVER' ? 'WALK' : 'ROVER';
        this.toast(`Surface locomotion: ${this.surfaceExplorer.mode}`);
        this.ctx?.audio.playMenuMove();
      }
      if (input.wasCodeJustPressed('KeyF')) {
        plantSurfaceFlag(this.surfaceExplorer, lander, this.daysSinceJ2000, this.siteName ?? undefined);
        this.toast('FLAG PLANTED & RECORDED IN LANDING LOG');
        this.ctx?.audio.playMenuSelect();
      }
      if (input.wasCodeJustPressed('KeyU')) {
        if (triggerLiftoff(lander)) {
          this.surfaceExplorer = null;
          this.speedIndex = 0;
          this.toast('IGNITION: ASCENT TO PARKING ORBIT!');
          this.ctx?.audio.playMenuSelect();
          return;
        }
      }

      const fwd =
        (input.isCodeHeld('KeyW') || input.isCodeHeld('ArrowUp') ? 1 : 0) -
        (input.isCodeHeld('KeyS') || input.isCodeHeld('ArrowDown') ? 1 : 0);
      const strafe = (input.isCodeHeld('KeyE') ? 1 : 0) - (input.isCodeHeld('KeyQ') ? 1 : 0);
      const turn =
        (input.isCodeHeld('KeyD') || input.isCodeHeld('ArrowRight') ? 1 : 0) -
        (input.isCodeHeld('KeyA') || input.isCodeHeld('ArrowLeft') ? 1 : 0);
      const pitchLook = (input.isCodeHeld('PageUp') ? 1 : 0) - (input.isCodeHeld('PageDown') ? 1 : 0);

      stepSurfaceExplorer(
        this.surfaceExplorer,
        lander,
        desc,
        this.terrainTiles,
        fwd,
        strafe,
        turn * 75,
        pitchLook * 35,
        shift,
        dt
      );
      stepLanderPhysics(
        lander,
        desc,
        { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 },
        this.terrainTiles,
        simDt
      );
      return;
    }

    // In-flight / Descent / Ascent controls
    const controls: LanderControlsInput = {
      pitchCmd: (input.isCodeHeld('KeyW') ? 1 : 0) - (input.isCodeHeld('KeyS') ? 1 : 0),
      rollCmd: (input.isCodeHeld('KeyD') ? 1 : 0) - (input.isCodeHeld('KeyA') ? 1 : 0),
      yawCmd: (input.isCodeHeld('KeyE') ? 1 : 0) - (input.isCodeHeld('KeyQ') ? 1 : 0),
      throttleDelta: (shift ? 1 : 0) - (ctrl ? 1 : 0),
      fullThrottle: input.wasCodeJustPressed('KeyZ'),
      cutEngine: input.wasCodeJustPressed('KeyX'),
      rcsEast: (input.isCodeHeld('ArrowRight') ? 1 : 0) - (input.isCodeHeld('ArrowLeft') ? 1 : 0),
      rcsNorth: (input.isCodeHeld('ArrowUp') ? 1 : 0) - (input.isCodeHeld('ArrowDown') ? 1 : 0),
      toggleGear: input.wasCodeJustPressed('KeyG'),
      deployChute: input.wasCodeJustPressed('KeyP'),
      cycleAssist: input.wasCodeJustPressed('KeyT'),
    };

    const wasCoast = lander.isCoastPhase;
    // Allow faster coast simulation step when time warp is active
    const subCount = simDt > 1.5 ? Math.min(24, Math.ceil(simDt / 1.5)) : 1;
    const subStepDt = simDt / subCount;
    for (let i = 0; i < subCount; i++) {
      stepLanderPhysics(lander, desc, i === 0 ? controls : { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, this.terrainTiles, subStepDt);
      if (wasCoast && !lander.isCoastPhase) {
        this.speedIndex = Math.min(1, this.speedIndex);
        break;
      }
      const stNow: string = lander.stage;
      if (stNow === 'LANDED' || stNow === 'HARD_LANDING' || stNow === 'CRASH' || stNow === 'SIGNAL_LOST' || stNow === 'ORBIT_RETURN') {
        break;
      }
    }

    if ((lander.stage as string) === 'LANDED' || (lander.stage as string) === 'HARD_LANDING') {
      this.surfaceExplorer = createSurfaceExplorer(lander);
      this.speedIndex = 0;
      this.toast(`${lander.outcomeReason} — [F] Plant Flag & Log`);
      this.ctx?.audio.playMenuSelect();
    } else if (lander.stage === 'ORBIT_RETURN') {
      this.toast('Parking orbit achieved — returning to orbital map');
      this.abortLandingMode();
    }
  }

  public update(input: InputState, dt: number): void {
    this.frameDirty = true;
    this.clock += dt;
    if (dt > 0) {
      const instFps = 1 / Math.max(0.001, dt);
      this.fps = this.fps * 0.9 + instFps * 0.1;
    }
    if (this.blackHoleCache.consumeReady() || this.terrainTiles.consumeReady()) {
      this.frameDirty = true;
    }

    if (this.statusToastTimer > 0) {
      this.statusToastTimer = Math.max(0, this.statusToastTimer - dt);
      if (this.statusToastTimer === 0) this.statusToast = '';
    }
    if (this.recoveryBannerTimer > 0) {
      this.recoveryBannerTimer = Math.max(0, this.recoveryBannerTimer - dt);
      if (this.recoveryBannerTimer === 0) this.recoveryBannerText = null;
    }
    this.sanitizeCameraState();

    // Full-screen Scientific Data MORE INFO window intercepts inputs while simulation keeps running underneath
    if (this.infoWindow.isOpen) {
      if (input.wasCodeJustPressed('F6')) {
        this.toggleMonochrome();
      }
      while (this.pendingWheelTicks.length > 0) {
        const w = this.pendingWheelTicks.shift()!;
        this.infoWindow.handleWheel(w.deltaY);
      }
      while (this.pendingClicks.length > 0) {
        const c = this.pendingClicks.shift()!;
        this.infoWindow.handlePointerClick(c.col, c.row, c.button, c.dbl, this.daysSinceJ2000);
      }
      this.infoWindow.handleKeyInput(input, this.daysSinceJ2000);
      this.stepSimulation(dt);
      if (this.following && this.selected) {
        this.trackFollowedObject();
      }
      this.nearbyTimer += dt;
      if (this.nearbyTimer >= GALAXY_CONFIG.nearbyRefreshIntervalSec) {
        this.nearbyTimer = 0;
        this.refreshNearbyCatalog();
      }
      this.infoWindow.tick(dt, this.buildLiveDataCtx());
      return;
    }

    // Handle active modal text input first
    if (this.modal === 'legend') {
      if (input.wasCodeJustPressed('KeyF4') || input.wasCodeJustPressed('F4')) {
        this.cycleStarCountSetting();
      } else if (input.wasCodeJustPressed('F2')) {
        this.modal = 'displayOptions';
      } else if (input.wasCodeJustPressed('F6')) {
        this.toggleMonochrome();
      } else if (input.wasCodeJustPressed('F7')) {
        this.flatColorMode = !this.flatColorMode;
        this.toast(`Flat color mode [F7]: ${this.flatColorMode ? 'ON' : 'OFF'}`);
        this.ctx?.audio.playMenuMove();
      } else if (input.wasCodeJustPressed('F8')) {
        this.showSurfaceFeatures = !this.showSurfaceFeatures;
        this.toast(`Surface features [F8]: ${this.showSurfaceFeatures ? 'ON' : 'OFF'}`);
        this.ctx?.audio.playMenuMove();
      } else if (input.wasCodeJustPressed('Slash')) {
        this.modal = 'none';
      }
      this.stepSimulation(dt);
      return;
    }

    if (this.modal === 'displayOptions') {
      if (input.wasCodeJustPressed('F2')) {
        this.modal = 'none';
        this.ctx?.audio.playMenuMove();
      } else if (input.wasCodeJustPressed('ArrowUp') || input.has('up')) {
        this.displayModalCursor = (this.displayModalCursor + 2) % 3;
        this.ctx?.audio.playMenuMove();
      } else if (input.wasCodeJustPressed('ArrowDown') || input.has('down')) {
        this.displayModalCursor = (this.displayModalCursor + 1) % 3;
        this.ctx?.audio.playMenuMove();
      } else if (
        input.wasCodeJustPressed('ArrowLeft') ||
        input.wasCodeJustPressed('ArrowRight') ||
        input.wasCodeJustPressed('Enter') ||
        input.wasCodeJustPressed('Space')
      ) {
        const dir = input.wasCodeJustPressed('ArrowLeft') ? -1 : 1;
        if (this.displayModalCursor === 0) {
          this.applyDisplayMode(this.displayMode === '132x50' ? '132x60' : '132x50');
        } else if (this.displayModalCursor === 1) {
          const modes: MapDetailMode[] = ['STANDARD', 'HIGH', 'BLOCK'];
          const idx = modes.indexOf(this.mapDetailMode);
          this.setMapDetailMode(modes[(idx + (dir < 0 ? 2 : 1)) % 3]!);
        } else {
          this.setTerminatorMode(this.terminatorMode === 'SOFT' ? 'SHARP' : 'SOFT');
        }
        this.ctx?.audio.playMenuSelect();
      }
      this.stepSimulation(dt);
      return;
    }

    if (this.modal === 'search' || this.modal === 'dateJump') {
      this.handleModalTyping(input);
      this.stepSimulation(dt);
      return;
    }

    if (this.landingPhase !== 'NONE') {
      this.updateLandingMode(input, dt);
      return;
    }

    // Global function/toggle keys
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    const ctrl = input.isCodeHeld('ControlLeft') || input.isCodeHeld('ControlRight');

    if (input.wasCodeJustPressed('F2')) {
      this.modal = 'displayOptions';
      this.ctx?.audio.playMenuMove();
      return;
    } else if (input.wasCodeJustPressed('F6')) {
      this.toggleMonochrome();
    } else if (input.wasCodeJustPressed('F7')) {
      this.flatColorMode = !this.flatColorMode;
      this.toast(`Flat color mode [F7]: ${this.flatColorMode ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F8')) {
      this.showSurfaceFeatures = !this.showSurfaceFeatures;
      this.toast(`Surface feature labels [F8]: ${this.showSurfaceFeatures ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F9')) {
      this.showGridBox3D = !this.showGridBox3D;
      this.toast(`3D density grid box [F9]: ${this.showGridBox3D ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyV')) {
      this.toggle3DView();
    } else if (input.wasCodeJustPressed('KeyP')) {
      this.perspective3d = !this.perspective3d;
      this.toast(`3D projection [P]: ${this.perspective3d ? 'PERSPECTIVE' : 'ORTHOGRAPHIC'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyD')) {
      if (shift || input.wasCodeShifted?.('KeyD')) {
        const next: MapDetailMode =
          this.mapDetailMode === 'STANDARD'
            ? 'HIGH'
            : this.mapDetailMode === 'HIGH'
              ? 'BLOCK'
              : 'STANDARD';
        this.setMapDetailMode(next);
      } else {
        this.showDropLines = !this.showDropLines;
        this.toast(`3D drop lines [D]: ${this.showDropLines ? 'ON' : 'OFF'}`);
        this.ctx?.audio.playMenuMove();
      }
    } else if (input.wasCodeJustPressed('KeyJ')) {
      this.showLightShadowGuides = !this.showLightShadowGuides;
      this.toast(`Light/shadow cone guides [J]: ${this.showLightShadowGuides ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyX')) {
      this.yawVelDeg = 0;
      this.pitchVelDeg = 0;
      this.view3dAnimating = false;
      this.view3dDisableAfterAnim = false;
      if (shift || input.wasCodeShifted?.('KeyX')) {
        this.view3d = true;
        this.camPitchDeg = 0;
        this.toast(`3D side view [Shift+X] (Yaw:${Math.round(this.camYawDeg)}° Pitch:0°)`);
      } else {
        this.camYawDeg = 0;
        this.camPitchDeg = 90;
        this.toast(`3D top-down snap [X] (Yaw:0° Pitch:90°)`);
      }
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyB')) {
      this.showCityLights = !this.showCityLights;
      this.toast(`Earth night city lights [B]: ${this.showCityLights ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F5')) {
      this.triggerCatalogFilePicker();
    } else if (input.wasCodeJustPressed('F3')) {
      this.showDebug = !this.showDebug;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F4')) {
      this.cycleStarCountSetting();
    } else if (input.wasCodeJustPressed('F1')) {
      this.flyToGalaxyOverview();
    } else if (input.wasCodeJustPressed('Slash')) {
      if (shift || input.wasCodeShifted?.('Slash')) {
        this.modal = 'legend';
      } else {
        this.modal = 'search';
        this.modalInput = '';
        this.updateSearchHits();
      }
      this.ctx?.audio.playMenuMove();
      return;
    } else if (input.wasCodeJustPressed('KeyT')) {
      if (shift || input.wasCodeShifted?.('KeyT')) {
        this.setTerminatorMode(this.terminatorMode === 'SOFT' ? 'SHARP' : 'SOFT');
        this.ctx?.audio.playMenuMove();
      } else {
        this.modal = 'dateJump';
        this.modalInput = '';
        this.ctx?.audio.playMenuMove();
        return;
      }
    } else if (input.wasCodeJustPressed('KeyM')) {
      this.showMinimap = !this.showMinimap;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyO')) {
      this.showOrbits = !this.showOrbits;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyH')) {
      this.showHabitableZone = !this.showHabitableZone;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyG')) {
      this.showLabels = !this.showLabels;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyL')) {
      if (shift || input.wasCodeShifted?.('KeyL')) {
        this.tryEnterLandingFromSelection();
      } else {
        this.layerMode =
          this.layerMode === 'SLICE'
            ? 'SLICE_GHOST'
            : this.layerMode === 'SLICE_GHOST'
              ? 'PROJECTION'
              : 'SLICE';
        this.ctx?.audio.playMenuMove();
      }
    } else if (input.wasCodeJustPressed('KeyZ')) {
      this.autoSnapZ = !this.autoSnapZ;
      this.toast(`Auto-snap Z: ${this.autoSnapZ ? 'ON' : 'OFF'}`);
    } else if (input.wasCodeJustPressed('KeyC')) {
      this.nearbyMode = this.nearbyMode === 'view' ? 'selection' : 'view';
      this.refreshNearbyCatalog();
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyF')) {
      if (this.selected && this.selected.type !== 'region') {
        this.following = !this.following;
        if (this.following) this.flyToTarget(this.selected, false);
        this.ctx?.audio.playMenuMove();
      }
    } else if (input.wasCodeJustPressed('KeyN')) {
      this.toggleNBodyMode();
    } else if (input.wasCodeJustPressed('KeyK')) {
      const bh =
        this.systemStar && isBlackHoleRecord(this.systemStar)
          ? this.systemStar
          : this.selected &&
              'star' in this.selected &&
              isBlackHoleRecord(this.selected.star)
            ? this.selected.star
            : null;
      if (bh) {
        this.isBhJetsEnabledFor(bh);
        this.showBhJets = !this.showBhJets;
        this.toast(`Black hole jets [K] (${bh.name}): ${this.showBhJets ? 'ON' : 'OFF'}`);
      } else {
        this.showBhJets = !this.showBhJets;
        this.toast(`Black hole jets [K]: ${this.showBhJets ? 'ON' : 'OFF'}`);
      }
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Home')) {
      const sol = this.catalog.byId.get('star_sol');
      if (sol) this.flyToTarget({ type: 'star', star: sol }, false);
      this.ctx?.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('Tab')) {
      this.nearbyFocused = !this.nearbyFocused;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyI')) {
      if (this.selected) {
        this.infoWindow.open(this.selected, this.buildLiveDataCtx());
        this.ctx?.audio.playMenuSelect();
        return;
      }
      this.toast('Select a star, planet, moon, or region first [I]');
    }

    // Time controls
    if (input.wasCodeJustPressed('Space')) {
      this.paused = !this.paused;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Period')) {
      this.speedIndex = Math.min(TIME_SPEED_STEPS.length - 1, this.speedIndex + 1);
      this.paused = false;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Comma')) {
      this.speedIndex = Math.max(0, this.speedIndex - 1);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyR')) {
      this.speedDir = this.speedDir === 1 ? -1 : 1;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Equal')) {
      if (shift || input.wasCodeShifted?.('Equal')) {
        this.applyZoomStep(0.6, Math.floor(this.cellBuffer.cols * 0.35), Math.floor(this.cellBuffer.rows / 2));
      } else {
        this.speedIndex = 0;
        this.speedDir = 1;
        this.paused = false;
        this.ctx?.audio.playMenuSelect();
      }
    }

    // Layer slab controls (or live terminator width w tuning when Debug [F3] overlay is open)
    const slabStep = Math.max(2, Math.min(1000, ((this.metersPerCell * 40) / LY_M) * 0.12));
    if (input.wasCodeJustPressed('PageUp')) {
      this.slabCenterZLy += slabStep;
    } else if (input.wasCodeJustPressed('PageDown')) {
      this.slabCenterZLy -= slabStep;
    } else if (input.wasCodeJustPressed('BracketLeft')) {
      if (this.showDebug) {
        const curW = this.getActiveTerminatorDiag()?.halfWidthW ?? 0.25;
        this.terminatorWidthOverride = Math.max(0.02, Number((curW - 0.03).toFixed(2)));
        this.toast(`Terminator width w = ${this.terminatorWidthOverride.toFixed(2)}`);
      } else {
        this.slabHalfThickLy = Math.max(2, this.slabHalfThickLy * 0.72);
      }
    } else if (input.wasCodeJustPressed('BracketRight')) {
      if (this.showDebug) {
        const curW = this.getActiveTerminatorDiag()?.halfWidthW ?? 0.25;
        this.terminatorWidthOverride = Math.min(0.85, Number((curW + 0.03).toFixed(2)));
        this.toast(`Terminator width w = ${this.terminatorWidthOverride.toFixed(2)}`);
      } else {
        this.slabHalfThickLy = Math.min(25_000, this.slabHalfThickLy * 1.38);
      }
    }

    // Zoom keys (+ / -)
    if (input.wasCodeJustPressed('NumpadAdd')) {
      this.applyZoomStep(0.6, Math.floor(this.cellBuffer.cols * 0.35), Math.floor(this.cellBuffer.rows / 2));
    } else if (input.wasCodeJustPressed('Minus') || input.wasCodeJustPressed('NumpadSubtract')) {
      this.applyZoomStep(1.65, Math.floor(this.cellBuffer.cols * 0.35), Math.floor(this.cellBuffer.rows / 2));
    }

    // Navigation: Nearby Catalog focus vs Map Panning
    if (this.nearbyFocused) {
      if (input.has('up')) {
        this.nearbyCursor = Math.max(0, this.nearbyCursor - 1);
        this.ctx?.audio.playMenuMove();
      } else if (input.has('down')) {
        this.nearbyCursor = Math.min(
          Math.max(0, this.nearbyEntries.length - 1),
          this.nearbyCursor + 1
        );
        this.ctx?.audio.playMenuMove();
      } else if (input.wasCodeJustPressed('Enter')) {
        const entry = this.nearbyEntries[this.nearbyCursor];
        if (entry) {
          this.flyToTarget({ type: 'star', star: entry.star }, true);
          this.nearbyFocused = false;
          this.ctx?.audio.playMenuSelect();
        }
      }
    } else if (ctrl) {
      const rotSpeed = 75 * dt;
      let rotY = 0;
      let rotP = 0;
      if (input.isCodeHeld('ArrowLeft')) rotY -= rotSpeed;
      if (input.isCodeHeld('ArrowRight')) rotY += rotSpeed;
      if (input.isCodeHeld('ArrowUp')) rotP += rotSpeed;
      if (input.isCodeHeld('ArrowDown')) rotP -= rotSpeed;
      if (rotY !== 0 || rotP !== 0) {
        if (!this.view3d) this.view3d = true;
        this.view3dAnimating = false;
        this.view3dDisableAfterAnim = false;
        this.yawVelDeg = 0;
        this.pitchVelDeg = 0;
        this.camYawDeg = wrapDeg360(this.camYawDeg + rotY);
        this.camPitchDeg = clampPitchDeg(this.camPitchDeg + rotP);
        this.raymarchHalfResTimer = 0.15;
      }
    } else {
      const panRate = (shift ? 95 : 42) * dt;
      let panX = 0;
      let panY = 0;
      if (input.isCodeHeld('ArrowLeft')) panX -= panRate;
      if (input.isCodeHeld('ArrowRight')) panX += panRate;
      if (input.isCodeHeld('ArrowUp')) panY -= panRate;
      if (input.isCodeHeld('ArrowDown')) panY += panRate;
      if (panX !== 0 || panY !== 0) {
        this.panByCells(panX, panY);
      }

      if (input.wasCodeJustPressed('Enter')) {
        this.diveIntoSelection();
        this.ctx?.audio.playMenuSelect();
      } else if (input.wasCodeJustPressed('Backspace')) {
        this.goUpOneLevel();
        this.ctx?.audio.playMenuMove();
      }
    }

    // Process mouse wheel events
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    while (this.pendingWheelTicks.length > 0) {
      const w = this.pendingWheelTicks.shift()!;
      if (w.col >= rects.panelX && w.row < rects.bottomY) {
        // Scroll Data Panel
        const delta = w.deltaY > 0 ? 3 : -3;
        this.panelScroll = Math.max(0, Math.min(this.maxPanelScroll, this.panelScroll + delta));
      } else if (w.shift) {
        const dir = w.deltaY > 0 ? -1 : 1;
        this.slabCenterZLy += dir * slabStep;
      } else {
        const factor = w.deltaY > 0 ? 1.26 : 0.79;
        this.applyZoomStep(factor, w.col, w.row);
      }
    }

    // Hover state for nearby catalog rows, [I] MORE INFO / [Sh+L] LAND buttons, and map pickables
    this.nearbyHoverIdx = -1;
    this.moreInfoHover = false;
    this.landButtonHover = false;
    if (this.pointerCell.col >= rects.panelX && this.pointerCell.col < rects.panelX + rects.panelW) {
      const idx = this.nearbyRowMap.get(this.pointerCell.row);
      if (idx !== undefined) this.nearbyHoverIdx = idx;
      if (this.moreInfoRow !== null && this.pointerCell.row === this.moreInfoRow) {
        this.moreInfoHover = true;
      }
      if (this.landButtonRow !== null && this.pointerCell.row === this.landButtonRow) {
        this.landButtonHover = true;
      }
    }
    this.hoveredPickable = this.findNearestPickable(this.pointerCell.col, this.pointerCell.row);

    // Process mouse clicks
    while (this.pendingClicks.length > 0) {
      const click = this.pendingClicks.shift()!;
      if (click.button === 2) {
        if (this.selected) {
          this.goUpOneLevel();
          this.ctx?.audio.playMenuMove();
        }
        continue;
      }

      // Click inside right Data Panel
      if (click.col >= rects.panelX && click.row < rects.bottomY) {
        if (this.moreInfoRow !== null && click.row === this.moreInfoRow && this.selected) {
          this.infoWindow.open(this.selected, this.buildLiveDataCtx());
          this.ctx?.audio.playMenuSelect();
          continue;
        }
        if (this.landButtonRow !== null && click.row === this.landButtonRow && this.selected) {
          this.tryEnterLandingFromSelection();
          continue;
        }
        if (
          click.dbl &&
          click.row >= rects.panelY + 1 &&
          click.row <= rects.panelY + 2 &&
          this.selected
        ) {
          this.infoWindow.open(this.selected, this.buildLiveDataCtx());
          this.ctx?.audio.playMenuSelect();
          continue;
        }
        const childIdx = this.childRowMap.get(click.row);
        if (childIdx !== undefined && this.selected) {
          if (this.selected.type === 'star') {
            if (isBlackHoleRecord(this.selected.star)) {
              const comp = (this.selected.star.companions ?? [])[childIdx];
              if (comp) {
                this.flyToTarget({ type: 'companion', star: this.selected.star, companion: comp }, click.dbl);
                this.ctx?.audio.playMenuSelect();
              }
            } else {
              const p = (this.selected.star.planets ?? [])[childIdx];
              if (p) {
                this.flyToTarget({ type: 'planet', star: this.selected.star, planet: p }, click.dbl);
                this.ctx?.audio.playMenuSelect();
              }
            }
          } else if (this.selected.type === 'planet') {
            const m = this.selected.planet.moons[childIdx];
            if (m) {
              this.flyToTarget({ type: 'moon', star: this.selected.star, planet: this.selected.planet, moon: m }, click.dbl);
              this.ctx?.audio.playMenuSelect();
            }
          }
          continue;
        }
        const nbIdx = this.nearbyRowMap.get(click.row);
        if (nbIdx !== undefined && this.nearbyEntries[nbIdx]) {
          this.flyToTarget({ type: 'star', star: this.nearbyEntries[nbIdx]!.star }, true);
          this.ctx?.audio.playMenuSelect();
        }
        continue;
      }

      // Click inside Map View
      const hit = this.findNearestPickable(click.col, click.row);
      if (hit) {
        if (click.dbl) {
          this.flyToTarget(hit.target, true);
        } else {
          this.selectTarget(hit.target, true);
        }
        this.ctx?.audio.playMenuSelect();
      } else if (click.dbl) {
        this.applyZoomStep(0.45, click.col, click.row);
      }
    }

    // Smooth logarithmic zoom interpolation (preserving cursor anchor)
    if (Math.abs(Math.log(this.targetMetersPerCell / this.metersPerCell)) > 1e-4) {
      const oldM = this.metersPerCell;
      const blend = 1 - Math.exp(-14 * dt);
      const logCur = Math.log(oldM);
      const logTgt = Math.log(this.targetMetersPerCell);
      const nextM = Math.exp(logCur + (logTgt - logCur) * blend);

      if (this.zoomAnchorCell && !this.following) {
        const aspect = this.getCellAspectRatio();
        const centerCol = rects.innerX + rects.innerW / 2;
        const centerRow = rects.innerY + rects.innerH / 2;
        const offC = this.zoomAnchorCell.col - centerCol;
        const offR = (this.zoomAnchorCell.row - centerRow) * aspect;
        let shiftXM = offC * (oldM - nextM);
        let shiftYM = offR * (oldM - nextM);
        let shiftZM = 0;
        if (this.view3d || this.view3dAnimating) {
          const basis = createCamera3D(this.camYawDeg, this.camPitchDeg, this.perspective3d, 1, 0, 0, 80, aspect).basis;
          shiftXM = offC * (oldM - nextM) * basis.R.x - offR * (oldM - nextM) * basis.U.x;
          shiftYM = offC * (oldM - nextM) * basis.R.y - offR * (oldM - nextM) * basis.U.y;
          shiftZM = offC * (oldM - nextM) * basis.R.z - offR * (oldM - nextM) * basis.U.z;
        }
        if (this.systemStar) {
          this.systemLocalM.x += shiftXM;
          this.systemLocalM.y += shiftYM;
          this.systemLocalM.z += shiftZM;
        } else {
          this.camSector = addMetersToSector(this.camSector, shiftXM, shiftYM, shiftZM);
        }
      }
      this.metersPerCell = nextM;
    } else {
      this.metersPerCell = this.targetMetersPerCell;
      this.zoomAnchorCell = null;
    }

    // 3D camera transition animation (~0.5s smooth cubic ease) & right-drag inertia
    if (this.view3dAnimating) {
      this.view3dAnimElapsed += dt;
      const rawT = Math.min(1, this.view3dAnimElapsed / 0.5);
      const ease = 1 - Math.pow(1 - rawT, 3);
      const yawDelta =
        (((this.view3dAnimTargetYaw - this.view3dAnimStartYaw + 540) % 360) + 360) % 360 - 180;
      this.camYawDeg = wrapDeg360(this.view3dAnimStartYaw + yawDelta * ease);
      this.camPitchDeg = clampPitchDeg(
        this.view3dAnimStartPitch + (this.view3dAnimTargetPitch - this.view3dAnimStartPitch) * ease
      );
      this.raymarchHalfResTimer = 0.08;
      if (rawT >= 1) {
        this.camYawDeg = wrapDeg360(this.view3dAnimTargetYaw);
        this.camPitchDeg = clampPitchDeg(this.view3dAnimTargetPitch);
        this.view3dAnimating = false;
        if (this.view3dDisableAfterAnim) {
          this.view3d = false;
          this.view3dDisableAfterAnim = false;
        }
      }
    } else if (!this.rightDragActive && (Math.abs(this.yawVelDeg) > 0.4 || Math.abs(this.pitchVelDeg) > 0.4)) {
      this.camYawDeg = wrapDeg360(this.camYawDeg + this.yawVelDeg * dt);
      this.camPitchDeg = clampPitchDeg(this.camPitchDeg + this.pitchVelDeg * dt);
      const damp = Math.exp(-7.5 * dt);
      this.yawVelDeg *= damp;
      this.pitchVelDeg *= damp;
      this.raymarchHalfResTimer = Math.max(this.raymarchHalfResTimer, 0.15);
      if (this.camPitchDeg <= -90 || this.camPitchDeg >= 90) this.pitchVelDeg = 0;
    }

    if (this.raymarchHalfResTimer > 0) {
      this.raymarchHalfResTimer = Math.max(0, this.raymarchHalfResTimer - dt);
    }

    this.enterSystemContextIfClose();
    this.stepSimulation(dt);

    // Follow camera tracking
    if (this.following && this.selected) {
      this.trackFollowedObject();
    }

    // Refresh Nearby Catalog at ~5 Hz
    this.nearbyTimer += dt;
    if (this.nearbyTimer >= GALAXY_CONFIG.nearbyRefreshIntervalSec) {
      this.nearbyTimer = 0;
      this.refreshNearbyCatalog();
    }

    // Periodic settings persistence
    this.saveTimer += dt;
    if (this.saveTimer >= 3.0) {
      this.saveTimer = 0;
      this.persistNow();
    }
  }

  private handleModalTyping(input: InputState): void {
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');

    if (this.modal === 'search') {
      if (input.wasCodeJustPressed('ArrowUp')) {
        this.searchSelectedIdx = Math.max(0, this.searchSelectedIdx - 1);
        return;
      }
      if (input.wasCodeJustPressed('ArrowDown')) {
        this.searchSelectedIdx = Math.min(
          Math.max(0, this.searchHits.length - 1),
          this.searchSelectedIdx + 1
        );
        return;
      }
      if (input.wasCodeJustPressed('Enter')) {
        const hit = this.searchHits[this.searchSelectedIdx];
        if (hit) {
          this.flyToTarget(hit.target, true);
          this.modal = 'none';
          this.ctx?.audio.playMenuSelect();
        }
        return;
      }
    } else if (this.modal === 'dateJump') {
      if (input.wasCodeJustPressed('Enter')) {
        const parsed = utcStringToJ2000Days(this.modalInput);
        if (parsed !== null) {
          this.daysSinceJ2000 = parsed;
          this.nbody = null;
          if (this.following && this.selected) {
            this.trackFollowedObject();
          }
          this.toast(`Jumped to ${this.modalInput}`);
          this.modal = 'none';
          this.ctx?.audio.playMenuSelect();
        } else {
          this.toast('Invalid date format (use YYYY-MM-DD HH:MM)');
        }
        return;
      }
    }

    if (input.wasCodeJustPressed('Backspace')) {
      this.modalInput = this.modalInput.slice(0, -1);
      if (this.modal === 'search') this.updateSearchHits();
      return;
    }

    let changed = false;
    for (const code of input.justPressedCodes) {
      const pair = KEY_CODE_CHAR_MAP[code];
      if (pair) {
        const shifted = shift || Boolean(input.wasCodeShifted?.(code));
        this.modalInput += shifted ? pair[1] : pair[0];
        changed = true;
      }
    }
    if (changed && this.modal === 'search') {
      this.updateSearchHits();
    }
  }

  private stepSimulation(dt: number): void {
    if (this.paused) return;
    const rawSpeed = TIME_SPEED_STEPS[this.speedIndex]!.scale;
    const speedScale = rawSpeed * this.speedDir;
    const simDtSec = dt * speedScale;
    this.daysSinceJ2000 += simDtSec / DAY_SEC;

    if (this.nbody && this.nbody.active && this.systemStar) {
      stepNBodySimulation(this.nbody, simDtSec);
    }

    // Accretion disc smooth 10 Hz azimuthal turbulence update with time-warp speed cap
    const absRawOmega = 0.45 * Math.pow(Math.max(1, Math.abs(rawSpeed)), 0.25);
    const capOmega = BLACK_HOLE_CONFIG.maxAnimOmegaRadPerSec;
    const clampedOmega = Math.min(capOmega, absRawOmega) * this.speedDir;
    const targetSteady =
      absRawOmega <= capOmega ? 0 : Math.min(1, (absRawOmega - capOmega) / (capOmega * 2.0));
    this.discSteadyBlend += (targetSteady - this.discSteadyBlend) * Math.min(1, dt * 6);
    this.discAnimAccumSec += dt;
    const stepSec = 1 / BLACK_HOLE_CONFIG.discNoiseUpdateHz;
    if (this.discAnimAccumSec >= stepSec) {
      const ticks = Math.floor(this.discAnimAccumSec / stepSec);
      this.discAnimAccumSec -= ticks * stepSec;
      this.discPhaseRad += clampedOmega * ticks * stepSec;
    }
  }

  private trackFollowedObject(): void {
    if (!this.selected) return;
    if (this.selected.type === 'star') {
      const ev = evolveGalacticStarPosition(this.selected.star, this.daysSinceJ2000);
      if (this.systemStar && this.systemStar.id === this.selected.star.id) {
        this.systemLocalM = { x: 0, y: 0, z: 0 };
      } else {
        this.camSector = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
      }
    } else if (this.selected.type === 'companion') {
      if (this.systemStar) {
        const csv = computeOrbitalState(
          this.selected.companion.orbit,
          (this.selected.star.massKg ?? SOLAR_MASS_KG) + (this.selected.companion.massKg ?? 0),
          this.daysSinceJ2000
        );
        this.systemLocalM = { x: csv.x, y: csv.y, z: csv.z };
      }
    } else if (this.selected.type === 'planet') {
      if (this.systemStar) {
        const sv = this.getPlanetPosMeters(this.selected.star, this.selected.planet);
        this.systemLocalM = { x: sv.x, y: sv.y, z: sv.z };
      }
    } else if (this.selected.type === 'moon') {
      if (this.systemStar) {
        const pSv = this.getPlanetPosMeters(this.selected.star, this.selected.planet);
        const mSv = computeOrbitalState(
          this.selected.moon.orbit,
          this.selected.planet.massKg ?? 1e24,
          this.daysSinceJ2000
        );
        this.systemLocalM = { x: pSv.x + mSv.x, y: pSv.y + mSv.y, z: pSv.z + mSv.z };
      }
    }
  }

  public toggle3DView(): void {
    this.yawVelDeg = 0;
    this.pitchVelDeg = 0;
    this.view3dAnimElapsed = 0;
    this.view3dAnimStartYaw = this.camYawDeg;
    this.view3dAnimStartPitch = this.camPitchDeg;

    if (this.view3d && !this.view3dDisableAfterAnim) {
      // Animate smoothly back to yaw 0, pitch 90, then hand back to 2D renderer
      this.view3dAnimating = true;
      this.view3dDisableAfterAnim = true;
      this.view3dAnimTargetYaw = 0;
      this.view3dAnimTargetPitch = 90;
      this.toast('3D View [V]: returning to 2D top-down');
    } else {
      this.view3d = true;
      this.view3dAnimating = true;
      this.view3dDisableAfterAnim = false;
      this.view3dAnimTargetYaw = this.camYawDeg;
      this.view3dAnimTargetPitch = 50;
      this.raymarchHalfResTimer = 0.15;
      this.toast('3D View [V]: ON (Right-drag / Ctrl+Arrows to orbit)');
    }
    this.ctx?.audio.playMenuSelect();
  }

  private toggleMonochrome(): void {
    this.monochrome = !this.monochrome;
    this.cellBuffer.monochrome = this.monochrome;
    this.toast(`Monochrome mode: ${this.monochrome ? 'ON' : 'OFF'}`);
    this.ctx?.audio.playMenuMove();
  }

  private cycleStarCountSetting(): void {
    const options = [100, 150, 200, 250, 300, 350, 400];
    const idx = options.indexOf(this.totalStarsBillion);
    this.totalStarsBillion = options[(idx + 1) % options.length]!;
    this.starCache.clear();
    this.toast(`Milky Way star count: ${this.totalStarsBillion} Billion`);
    this.ctx?.audio.playMenuSelect();
  }

  private flyToGalaxyOverview(): void {
    this.systemStar = null;
    this.systemLocalM = { x: 0, y: 0, z: 0 };
    this.following = false;
    this.selected = null;
    this.camSector = sectorFromLy(0, 0, 0);
    this.targetMetersPerCell = GALAXY_CONFIG.initialMetersPerCell;
    this.refreshNearbyCatalog();
    this.ctx?.audio.playMenuMove();
  }

  private toggleNBodyMode(): void {
    const s =
      this.systemStar ??
      (this.selected &&
      (this.selected.type === 'star' || this.selected.type === 'planet' || this.selected.type === 'moon')
        ? this.selected.star
        : null);
    if (!s) {
      this.toast('Select or enter a star system first for N-Body mode');
      return;
    }
    if (this.nbody && this.nbody.active && this.nbody.starId === s.id) {
      this.nbody = null;
      this.toast('N-Body mode OFF (snapped to Keplerian rails)');
      this.ctx?.audio.playMenuMove();
      return;
    }
    const planets = this.ensureStarPlanets(s);
    if (planets.length === 0) {
      this.toast('No orbiting bodies for N-Body integration');
      return;
    }
    this.nbody = initNBodySimulation(s, planets, this.daysSinceJ2000);
    this.toast(`N-Body Verlet active for ${s.name} (${this.nbody.bodies.length} bodies)`);
    this.ctx?.audio.playMenuSelect();
  }

  private findNearestPickable(col: number, row: number): PickableItem | null {
    const is3D = this.view3d || this.view3dAnimating;
    const aspect = this.getCellAspectRatio();
    let best: PickableItem | null = null;
    let bestDist = Infinity;
    let bestScore = Infinity;
    for (const p of this.pickables) {
      const dx = p.col - col;
      const dy = (p.row - row) * aspect;
      const d = Math.hypot(dx, dy);
      const hitRadius = Math.max(2.2, p.radiusCols + 1.2);
      if (d <= hitRadius) {
        if (is3D && best && p.depth !== undefined && best.depth !== undefined) {
          // Depth-aware picking: nearest overlapping object to camera wins
          if (Math.abs(d - bestDist) <= Math.max(1.6, p.radiusCols * 0.6)) {
            if (p.depth > best.depth + 0.05) {
              best = p;
              bestDist = d;
              bestScore = d - p.priority * 0.25;
              continue;
            }
            if (best.depth > p.depth + 0.05) {
              continue;
            }
          }
        }
        const score = d - p.priority * 0.25;
        if (score < bestScore) {
          bestScore = score;
          bestDist = d;
          best = p;
        }
      }
    }
    return best;
  }

  public render(grid: CharGrid): void {
    void grid; // Unused: AsciiGalaxy renders via AsciiCellBuffer + swappable presenter
    this.renderFrame();
  }

  private getActiveTerminatorDiag(): { halfWidthW: number; ambientBase: number } | null {
    if (this.selected?.type === 'planet') {
      const lumW = this.selected.star.luminosityW ?? SOLAR_LUM_W;
      return classifyTerminatorParams(
        descriptorFromPlanet(this.selected.planet, lumW),
        this.terminatorMode,
        this.terminatorWidthOverride
      );
    }
    if (this.selected?.type === 'moon') {
      const lumW = this.selected.star.luminosityW ?? SOLAR_LUM_W;
      return classifyTerminatorParams(
        descriptorFromMoon(this.selected.moon, this.selected.planet, lumW),
        this.terminatorMode,
        this.terminatorWidthOverride
      );
    }
    if (this.selected?.type === 'star') {
      return classifyTerminatorParams(
        descriptorFromStar(this.selected.star),
        this.terminatorMode,
        this.terminatorWidthOverride
      );
    }
    return null;
  }

  private countVisibleMapCells(
    buf: AsciiCellBuffer,
    x0: number,
    y0: number,
    w: number,
    h: number
  ): number {
    let count = 0;
    const x1 = Math.min(buf.cols, x0 + w);
    const y1 = Math.min(buf.rows, y0 + h);
    for (let r = y0; r < y1; r++) {
      const base = r * buf.cols;
      for (let c = x0; c < x1; c++) {
        const i = base + c;
        if (buf.chars[i] !== ' ' || (buf.bgs[i] ?? 0) !== VGA.BLACK) {
          count++;
        }
      }
    }
    return count;
  }

  private saveMapInnerSnapshot(buf: AsciiCellBuffer, x0: number, y0: number, w: number, h: number): void {
    const n = w * h;
    const chars = new Array<string>(n);
    const fgs = new Array<number>(n);
    const bgs = new Array<number>(n);
    for (let r = 0; r < h; r++) {
      const srcBase = (y0 + r) * buf.cols + x0;
      const dstBase = r * w;
      for (let c = 0; c < w; c++) {
        chars[dstBase + c] = buf.chars[srcBase + c] ?? ' ';
        fgs[dstBase + c] = buf.fgs[srcBase + c] ?? VGA.LIGHT_GRAY;
        bgs[dstBase + c] = buf.bgs[srcBase + c] ?? VGA.BLACK;
      }
    }
    this.prevMapSnapshot = { cols: buf.cols, rows: buf.rows, innerX: x0, innerY: y0, innerW: w, innerH: h, chars, fgs, bgs };
  }

  private restoreMapInnerSnapshot(buf: AsciiCellBuffer): boolean {
    const snap = this.prevMapSnapshot;
    if (!snap || snap.cols !== buf.cols || snap.rows !== buf.rows) return false;
    for (let r = 0; r < snap.innerH; r++) {
      const srcBase = r * snap.innerW;
      for (let c = 0; c < snap.innerW; c++) {
        const k = srcBase + c;
        buf.put(snap.innerX + c, snap.innerY + r, snap.chars[k]!, snap.fgs[k]! as VgaColor, snap.bgs[k]! as VgaColor);
      }
    }
    return true;
  }

  private ensureDepthBuffer(buf: AsciiCellBuffer): AsciiDepthBuffer {
    if (
      !this.depthBuffer ||
      this.depthBuffer.buf !== buf ||
      this.depthBuffer.zBuf.length !== buf.cols * buf.rows
    ) {
      this.depthBuffer = new AsciiDepthBuffer(buf);
    } else {
      this.depthBuffer.clearDepth();
    }
    return this.depthBuffer;
  }

  private buildView3DPanelInfo(
    scale: ScaleLevel,
    camLy: { xLy: number; yLy: number; zLy: number },
    innerW: number
  ): View3DPanelInfo {
    const cam = createCamera3D(
      this.camYawDeg,
      this.camPitchDeg,
      this.perspective3d,
      this.metersPerCell,
      0,
      0,
      innerW,
      this.getCellAspectRatio(),
      this.getFocusSpanCells(scale)
    );
    const { R, U, E } = cam.basis;
    const focalM = cam.focalCells * this.metersPerCell;
    let camDistM = focalM;

    if (this.selected) {
      if (this.selected.type === 'region') {
        const rx = this.selected.region.xLy - camLy.xLy;
        const ry = this.selected.region.yLy - camLy.yLy;
        const rz = this.selected.region.zLy - camLy.zLy;
        camDistM = Math.hypot(
          rx * LY_M - E.x * focalM,
          ry * LY_M - E.y * focalM,
          rz * LY_M - E.z * focalM
        );
      } else if (scale === 'SYSTEM' || scale === 'PLANET') {
        let tx = 0;
        let ty = 0;
        let tz = 0;
        if (this.selected.type === 'planet') {
          const sv = this.getPlanetPosMeters(this.selected.star, this.selected.planet);
          tx = sv.x;
          ty = sv.y;
          tz = sv.z;
        } else if (this.selected.type === 'companion') {
          const csv = computeOrbitalState(
            this.selected.companion.orbit,
            (this.selected.star.massKg ?? SOLAR_MASS_KG) + (this.selected.companion.massKg ?? 0),
            this.daysSinceJ2000
          );
          tx = csv.x;
          ty = csv.y;
          tz = csv.z;
        } else if (this.selected.type === 'moon') {
          const pSv = this.getPlanetPosMeters(this.selected.star, this.selected.planet);
          const mSv = computeOrbitalState(
            this.selected.moon.orbit,
            this.selected.planet.massKg ?? 1e24,
            this.daysSinceJ2000
          );
          tx = pSv.x + mSv.x;
          ty = pSv.y + mSv.y;
          tz = pSv.z + mSv.z;
        }
        camDistM = Math.hypot(
          tx - (this.systemLocalM.x + E.x * focalM),
          ty - (this.systemLocalM.y + E.y * focalM),
          tz - (this.systemLocalM.z + E.z * focalM)
        );
      } else {
        const ev = evolveGalacticStarPosition(this.selected.star, this.daysSinceJ2000);
        camDistM = Math.hypot(
          (ev.xLy - camLy.xLy) * LY_M - E.x * focalM,
          (ev.yLy - camLy.yLy) * LY_M - E.y * focalM,
          (ev.zLy - camLy.zLy) * LY_M - E.z * focalM
        );
      }
    }

    return {
      enabled: true,
      yawDeg: this.camYawDeg,
      pitchDeg: this.camPitchDeg,
      perspective: this.perspective3d,
      camDistanceText: formatDistanceMeters(camDistM),
      cameraBasis: { R, U, C: E },
    };
  }

  private buildLiveDataCtx(): LiveDataCtx {
    const is3DActive = this.view3d || this.view3dAnimating;
    const scale = this.getScaleLevel();
    const camLy = this.getCameraGalacticLy();
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const view3dInfo = is3DActive ? this.buildView3DPanelInfo(scale, camLy, rects.innerW) : null;
    const eclipseStatus = is3DActive ? computeBodyEclipseStatus(this.selected, this.daysSinceJ2000) : null;
    return {
      daysSinceJ2000: this.daysSinceJ2000,
      nbody: this.nbody,
      view3dInfo,
      eclipseStatus,
    };
  }

  private renderFrame(): void {
    this.frameDirty = false;
    this.frameNaNInfCount = 0;
    this.sanitizeCameraState();

    const buf = this.cellBuffer;
    buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
    this.starCache.beginFrame();
    this.terrainTiles.beginFrame();
    this.pickables = [];
    this.starsDrawn = 0;
    this.starsHidden = 0;
    this.blurWarning = false;
    this.lastRaymarchStats = { rayEntryMin: null, rayExitMax: null, marchedRays: 0, drawnCells: 0, nanGuards: 0 };

    const rects = computeLayout(buf.cols, buf.rows);
    const scale = this.getScaleLevel();
    const is3DActive = this.view3d || this.view3dAnimating;
    const camLy = this.getCameraGalacticLy();
    const aspect = this.getCellAspectRatio();
    const focusSpan = this.getFocusSpanCells(scale);

    if (this.infoWindow.isOpen) {
      const view3dInfo = is3DActive ? this.buildView3DPanelInfo(scale, camLy, rects.innerW) : null;
      const eclipseStatus = is3DActive ? computeBodyEclipseStatus(this.selected, this.daysSinceJ2000) : null;
      this.infoWindow.setTarget(this.selected, {
        daysSinceJ2000: this.daysSinceJ2000,
        nbody: this.nbody,
        view3dInfo,
        eclipseStatus,
      });
      this.infoWindow.render(buf);
      presentToTextCellBuffer(buf, this.textBuffer);
      return;
    }

    if (this.landingPhase !== 'NONE' && this.landingTarget) {
      this.renderLandingView(buf, rects);
      presentToTextCellBuffer(buf, this.textBuffer);
      return;
    }

    // Reserve minimap rectangle before placing map/surface labels
    if (this.showMinimap) {
      buf.reserveLabelRect(rects.innerX + 1, rects.innerY + 1, 16, 9);
    }
    if (is3DActive) {
      const gx = rects.innerX + 1;
      const gy = Math.max(rects.innerY + 10, rects.innerY + rects.innerH - 8);
      buf.reserveLabelRect(gx, gy, 13, 7);
    }

    // Render MAP VIEW contents clipped to inner area
    if (is3DActive) {
      const db = this.ensureDepthBuffer(buf);
      const centerCol = rects.innerX + rects.innerW / 2;
      const centerRow = rects.innerY + rects.innerH / 2;
      if (scale === 'GALAXY' || scale === 'ARM') {
        const cam = createCamera3D(
          this.camYawDeg,
          this.camPitchDeg,
          this.perspective3d,
          this.metersPerCell / LY_M,
          centerCol,
          centerRow,
          rects.innerW,
          aspect
        );
        this.lastCamNearCells = cam.nearCells;
        this.lastCamFarCells = cam.farCells;
        this.activeRendererPath = '3D-Ray+Geo';
        this.renderGalaxyField3DView(buf, db, rects, scale, cam);
        this.frameNaNInfCount += cam.nanInfCount + this.lastRaymarchStats.nanGuards;
      } else if (scale === 'NEIGHBOURHOOD') {
        const cam = createCamera3D(
          this.camYawDeg,
          this.camPitchDeg,
          this.perspective3d,
          this.metersPerCell / LY_M,
          centerCol,
          centerRow,
          rects.innerW,
          aspect
        );
        this.lastCamNearCells = cam.nearCells;
        this.lastCamFarCells = cam.farCells;
        this.activeRendererPath = '3D-Neighbourhood';
        this.renderNeighbourhood3DView(buf, db, rects, cam);
        this.frameNaNInfCount += cam.nanInfCount;
      } else {
        const cam = createCamera3D(
          this.camYawDeg,
          this.camPitchDeg,
          this.perspective3d,
          this.metersPerCell,
          centerCol,
          centerRow,
          rects.innerW,
          aspect,
          focusSpan
        );
        this.lastCamNearCells = cam.nearCells;
        this.lastCamFarCells = cam.farCells;
        const isBhSys = this.systemStar && isBlackHoleRecord(this.systemStar);
        this.activeRendererPath = isBhSys
          ? this.blackHoleCache.lastTemplateCacheHit
            ? '3D-BH-Tpl64'
            : '3D-BH-Geo'
          : '3D-System';
        this.renderSystemOrPlanet3DView(buf, db, rects, scale, cam);
        this.frameNaNInfCount += cam.nanInfCount;
      }
    } else {
      // 2D mode
      const focal2D = Math.max(80, rects.innerW * 1.45);
      this.lastCamNearCells = 0.05;
      this.lastCamFarCells = focal2D * 250;
      if (scale === 'GALAXY' || scale === 'ARM') {
        this.activeRendererPath = '2D-Galaxy';
        this.renderGalaxyFieldView(buf, rects, scale);
      } else if (scale === 'NEIGHBOURHOOD') {
        this.activeRendererPath = '2D-Neighbourhood';
        this.renderNeighbourhoodView(buf, rects);
      } else {
        const isBhSys = this.systemStar && isBlackHoleRecord(this.systemStar);
        this.activeRendererPath = isBhSys
          ? this.blackHoleCache.lastTemplateCacheHit
            ? '2D-BH-Tpl64'
            : '2D-BH-Geo'
          : '2D-System';
        this.renderSystemOrPlanetView(buf, rects, scale);
      }
    }

    // Zero-visible-cell safety net in 3D view (guards against black screen at extreme zoom/clipping)
    let visibleCells = this.countVisibleMapCells(buf, rects.innerX, rects.innerY, rects.innerW, rects.innerH);
    if (is3DActive && visibleCells === 0) {
      console.warn('ASCII Galaxy: 3D frame produced 0 visible map cells — recovering previous camera state');
      const restoredSnap = this.restoreMapInnerSnapshot(buf);
      if (this.lastValidCamState) {
        this.restoreCameraSnapshot(this.lastValidCamState);
      }
      this.recoveryBannerText = '3D view recovered';
      this.recoveryBannerTimer = 5.0;
      if (restoredSnap) {
        visibleCells = this.countVisibleMapCells(buf, rects.innerX, rects.innerY, rects.innerW, rects.innerH);
      }
    } else if (visibleCells > 0) {
      this.lastValidCamState = this.captureCameraSnapshot();
      this.saveMapInnerSnapshot(buf, rects.innerX, rects.innerY, rects.innerW, rects.innerH);
    }
    this.lastVisibleMapCells = visibleCells;

    if (is3DActive) {
      renderAxisGizmo3D(buf, createCamera3D(this.camYawDeg, this.camPitchDeg, this.perspective3d, 1, 0, 0, rects.innerW, aspect), rects.innerX + 1, Math.max(rects.innerY + 10, rects.innerY + rects.innerH - 8));
    }
    this.hoveredPickable = this.findNearestPickable(this.pointerCell.col, this.pointerCell.row);

    // Draw Minimap (top-left of map)
    if (this.showMinimap) {
      renderMinimap(
        buf,
        rects.innerX + 1,
        rects.innerY + 1,
        camLy.xLy,
        camLy.yLy,
        this.metersPerCell,
        rects.innerW,
        rects.innerH,
        is3DActive,
        this.camYawDeg
      );
    }

    // Draw Edge-on Gauge (right edge of map)
    const selZ =
      this.selected?.type === 'region'
        ? this.selected.region.zLy
        : this.selected &&
            (this.selected.type === 'star' ||
              this.selected.type === 'planet' ||
              this.selected.type === 'moon' ||
              this.selected.type === 'companion')
          ? evolveGalacticStarPosition(this.selected.star, this.daysSinceJ2000).zLy
          : null;
    renderEdgeOnGauge(
      buf,
      rects.gaugeX,
      rects.gaugeY,
      rects.gaugeW,
      rects.gaugeH,
      this.slabCenterZLy,
      this.slabHalfThickLy,
      this.layerMode,
      selZ,
      is3DActive,
      this.camPitchDeg
    );

    // Draw Map Frame & Scale Title
    const frameStyle = scaleHeaderStyle(scale);
    const objTitle =
      (scale === 'SYSTEM' || scale === 'PLANET') && this.selected
        ? ` - ${
            this.selected.type === 'star'
              ? this.selected.star.name
              : this.selected.type === 'planet'
                ? this.selected.planet.name
                : this.selected.type === 'moon'
                  ? this.selected.moon.name
                  : this.selected.type === 'companion'
                    ? this.selected.companion.name
                    : this.selected.region.name
          }`
        : '';
    const titlePrefix = is3DActive ? `${frameStyle.titlePrefix} (3D)` : frameStyle.titlePrefix;
    buf.box(rects.mapX, rects.mapY, rects.mapW, rects.mapH, {
      fg: frameStyle.frameColor,
      bg: VGA.BLACK,
      double: frameStyle.double,
      title: `${titlePrefix}${objTitle}`,
      titleFg: frameStyle.titleFg,
    });

    // Map scale bar, zoom readout, cursor galactic coords, and compass
    this.renderMapChrome(buf, rects, is3DActive);

    // Right Data Panel + Nearby Catalog
    const view3dInfo = is3DActive ? this.buildView3DPanelInfo(scale, camLy, rects.innerW) : null;
    this.lastCamDistText = view3dInfo ? view3dInfo.camDistanceText : formatDistanceMeters(Math.max(80, rects.innerW * 1.45) * this.metersPerCell);
    const eclipseStatus = is3DActive ? computeBodyEclipseStatus(this.selected, this.daysSinceJ2000) : null;
    const activeBhForJets =
      this.systemStar && isBlackHoleRecord(this.systemStar)
        ? this.systemStar
        : this.selected && 'star' in this.selected && isBlackHoleRecord(this.selected.star)
          ? this.selected.star
          : null;
    const bhJetsActive = activeBhForJets ? this.isBhJetsEnabledFor(activeBhForJets) : undefined;
    const panelRes = renderRightDataPanel(
      buf,
      rects,
      this.selected,
      this.daysSinceJ2000,
      this.nbody,
      this.panelScroll,
      this.nearbyEntries,
      this.nearbyMode,
      this.nearbyFocused,
      this.nearbyCursor,
      this.nearbyHoverIdx,
      view3dInfo,
      eclipseStatus,
      this.moreInfoHover,
      bhJetsActive,
      this.landButtonHover
    );
    this.childRowMap = panelRes.childRowMap;
    this.nearbyRowMap = panelRes.nearbyRowMap;
    this.moreInfoRow = panelRes.moreInfoRow;
    this.landButtonRow = panelRes.landButtonRow;
    this.maxPanelScroll = panelRes.maxScroll;

    // Bottom status bar
    renderBottomStatusBar(
      buf,
      rects.bottomY,
      this.daysSinceJ2000,
      this.speedIndex,
      this.speedDir,
      this.paused,
      this.layerMode,
      this.slabCenterZLy,
      selZ,
      this.blurWarning,
      is3DActive,
      this.recoveryBannerText
    );

    // Toast banner if any
    if (this.statusToast) {
      const tx = is3DActive ? rects.innerX + 16 : rects.innerX + 2;
      const ty = rects.innerY + rects.innerH - 3;
      const maxW = Math.max(12, rects.innerX + rects.innerW - tx - 2);
      buf.text(tx, ty, ` ${this.statusToast} `, VGA.BLACK, VGA.YELLOW, maxW);
    }

    // Overlays
    if (this.modal === 'legend') {
      renderLegendOverlay(
        buf,
        this.totalStarsBillion,
        this.seed,
        this.monochrome,
        this.flatColorMode,
        this.showSurfaceFeatures,
        this.view3d,
        this.perspective3d,
        this.showDropLines,
        this.showLightShadowGuides,
        this.showGridBox3D,
        this.mapDetailMode,
        this.terminatorMode,
        this.displayMode
      );
    } else if (this.modal === 'displayOptions') {
      renderDisplayOptionsModal(
        buf,
        this.displayMode,
        this.mapDetailMode,
        this.terminatorMode,
        this.displayModalCursor
      );
    } else if (this.modal === 'search') {
      renderPromptModal(
        buf,
        'SEARCH CATALOG / DESIGNATION [ESC to close]',
        'Type name (Sol, Earth, TRAPPIST-1, Sgr A*, M87*, PROC-) then [ENTER]:',
        this.modalInput,
        this.searchHits.map((h) => ({ label: h.label, sub: h.sub, fg: h.fg })),
        this.searchSelectedIdx
      );
    } else if (this.modal === 'dateJump') {
      renderPromptModal(
        buf,
        'JUMP TO UTC DATE/TIME [ESC to close]',
        'Enter YYYY-MM-DD HH:MM (e.g. 2061-07-28 12:00 for Halley perihelion):',
        this.modalInput,
        [],
        0
      );
    }

    if (this.showDebug) {
      const spdScale = this.paused
        ? 0
        : TIME_SPEED_STEPS[this.speedIndex]!.scale * this.speedDir;
      const termDiag = this.getActiveTerminatorDiag();
      renderDebugOverlay(
        buf,
        rects.innerX + 2,
        rects.innerY + 10,
        this.fps,
        this.starsDrawn,
        this.starsHidden,
        this.starCache.totalCellsGenerated,
        this.starCache.size,
        this.starCache.inFlightCount,
        scale,
        this.metersPerCell,
        camLy.xLy,
        camLy.yLy,
        camLy.zLy,
        this.daysSinceJ2000,
        spdScale,
        {
          detailMode: this.mapDetailMode,
          displayMode: this.displayMode,
          activeRendererPath: this.activeRendererPath,
          camDistanceText: this.lastCamDistText,
          nearCells: this.lastCamNearCells,
          farCells: this.lastCamFarCells,
          visibleCount: this.lastVisibleMapCells,
          nanInfCount: this.frameNaNInfCount,
          rayEntryMin: this.lastRaymarchStats.rayEntryMin,
          rayExitMax: this.lastRaymarchStats.rayExitMax,
          marchedRays: this.lastRaymarchStats.marchedRays,
          galWorkerBusy: this.galaxyGridCache.isBusy,
          galWorkerAgeSec: this.galaxyGridCache.lastResultAgeSec,
          starWorkerAgeSec: this.starCache.lastResultAgeSec,
          bhWorkerInFlight: this.blackHoleCache.inFlightCount,
          bhWorkerAgeSec: this.blackHoleCache.lastResultAgeSec,
          surfWorkerInFlight: this.surfaceCache.inFlightCount,
          terminatorMode: this.terminatorMode,
          terminatorHalfWidth: termDiag ? termDiag.halfWidthW : null,
          terminatorAmbient: termDiag ? termDiag.ambientBase : null,
        }
      );
    }

    presentToTextCellBuffer(buf, this.textBuffer);
  }

  private renderLandingView(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>
  ): void {
    const target = this.landingTarget!;
    const desc = this.getTargetDescriptor(target);
    const aspect = this.getCellAspectRatio();
    const bodyName = this.getTargetBodyName(target);
    const tcfg = getTerrainConfigForBody(desc);
    const landInfo = classifyTargetLandability(
      target.moon
        ? { type: 'moon', star: target.star, planet: target.planet, moon: target.moon }
        : { type: 'planet', star: target.star, planet: target.planet }
    );

    let titleStr = '';
    let frameColor: VgaColor = VGA.BRIGHT_CYAN;

    if (this.landingPhase === 'SITE_PICK') {
      if (this.pickerView === 'TERRAIN_MAP' && !landInfo.isAtmosphericProbe) {
        const mapOpts: TerrainMapOptions = {
          x: rects.innerX,
          y: rects.innerY,
          w: rects.innerW,
          h: rects.innerH,
          cellAspectRatio: aspect,
          metersPerCell: this.terrainMapMetersPerCell,
          centerEastM: this.terrainMapPanE,
          centerNorthM: this.terrainMapPanN,
          siteLatDeg: this.siteLatDeg,
          siteLonDeg: this.siteLonDeg,
          cursorCol: this.pointerCell.col,
          cursorRow: this.pointerCell.row,
          flatColorMode: this.flatColorMode,
          siteName: this.siteName ?? undefined,
        };
        renderTerrainMapView(buf, desc, null, null, this.terrainTiles, mapOpts);
        const curInfo = getTerrainMapCursorInfo(desc, mapOpts);
        const siteFrame = buildEnuFrame(this.siteLatDeg, this.siteLonDeg);
        const siteSample = evalTerrainAtEnu(desc, siteFrame, 0, 0, 8, 6);
        this.sitePickerRows = renderSitePickerPanel(
          buf,
          rects,
          bodyName,
          this.pickerView,
          curInfo,
          this.siteLatDeg,
          this.siteLonDeg,
          siteSample.heightM,
          siteSample.slopeDeg,
          this.siteName,
          getRealSitesForBody(desc.id),
          this.realSiteIdx,
          landInfo.isAtmosphericProbe
        );
        titleStr = `SITE PICKER (CONTOUR MAP) - ${bodyName.toUpperCase()}`;
      } else {
        // Zoomed planetary globe disc with cursor picking
        const cx = rects.innerX + rects.innerW * 0.5;
        const cy = rects.innerY + rects.innerH * 0.5;
        const radCols = Math.max(8, Math.min(rects.innerW * 0.42, rects.innerH * aspect * 0.43));
        const sunDirWorld = this.getTargetSunDirWorld(target);
        const parentDirWorld = this.getTargetParentDirWorld(target);
        this.pickerDiscGeom = { cx, cy, radCols, desc, parentDirWorld };

        renderBodyDiscAndRings(buf, this.surfaceCache, desc, {
          cx,
          cy,
          radCols,
          sunDirWorld,
          daysSinceJ2000: this.daysSinceJ2000,
          clipX0: rects.innerX,
          clipY0: rects.innerY,
          clipX1: rects.innerX + rects.innerW,
          clipY1: rects.innerY + rects.innerH,
          flatColorMode: this.flatColorMode,
          showFeatures: this.showSurfaceFeatures,
          showCityLights: this.showCityLights,
          isFocusedMoon: target.moon !== null,
          parentDirWorld,
          detailMode: this.mapDetailMode,
          terminatorMode: this.terminatorMode,
          terminatorWidthOverride: this.terminatorWidthOverride,
          cellAspectRatio: aspect,
          siteMarkers: this.getDiscSiteMarkers(desc.id, true),
        });

        const curInfo = this.computeCursorOnPickerDisc(this.pointerCell.col, this.pointerCell.row);
        if (curInfo?.valid && this.pointerCell.col >= rects.innerX && this.pointerCell.col < rects.innerX + rects.innerW) {
          buf.putClipped(
            this.pointerCell.col,
            this.pointerCell.row,
            '+',
            VGA.BRIGHT_CYAN,
            VGA.BLACK,
            rects.innerX,
            rects.innerY,
            rects.innerX + rects.innerW,
            rects.innerY + rects.innerH
          );
        }
        const siteFrame = buildEnuFrame(this.siteLatDeg, this.siteLonDeg);
        const siteSample = evalTerrainAtEnu(desc, siteFrame, 0, 0, 12, 6);
        this.sitePickerRows = renderSitePickerPanel(
          buf,
          rects,
          bodyName,
          this.pickerView,
          curInfo,
          this.siteLatDeg,
          this.siteLonDeg,
          siteSample.heightM,
          siteSample.slopeDeg,
          this.siteName,
          getRealSitesForBody(desc.id),
          this.realSiteIdx,
          landInfo.isAtmosphericProbe
        );
        titleStr = landInfo.isAtmosphericProbe
          ? `ATMOSPHERIC PROBE TARGETING - ${bodyName.toUpperCase()}`
          : `LANDING SITE PICKER - ${bodyName.toUpperCase()} (${tcfg.recipe.replace(/_/g, ' ').toUpperCase()})`;
      }
      this.activeRendererPath = `Landing-SitePick(${this.pickerView})`;
    } else if (this.landerState) {
      const lander = this.landerState;
      const obsE = this.surfaceExplorer ? this.surfaceExplorer.eastM : lander.eastM;
      const obsN = this.surfaceExplorer ? this.surfaceExplorer.northM : lander.northM;
      const obsAlt = this.surfaceExplorer ? this.surfaceExplorer.altAslM : lander.altAslM;
      const survey = computeLocalSurvey(
        desc,
        target.star,
        target.planet,
        target.moon,
        lander,
        obsE,
        obsN,
        obsAlt,
        this.daysSinceJ2000
      );

      if (this.landingView === 'TERRAIN_MAP' && !lander.atmo.isGasGiant) {
        const mapOpts: TerrainMapOptions = {
          x: rects.innerX,
          y: rects.innerY,
          w: rects.innerW,
          h: rects.innerH,
          cellAspectRatio: aspect,
          metersPerCell: this.terrainMapMetersPerCell,
          centerEastM: obsE,
          centerNorthM: obsN,
          siteLatDeg: lander.targetLatDeg,
          siteLonDeg: lander.targetLonDeg,
          cursorCol: this.pointerCell.col,
          cursorRow: this.pointerCell.row,
          flatColorMode: this.flatColorMode,
          siteName: this.siteName ?? undefined,
        };
        renderTerrainMapView(buf, desc, lander, this.surfaceExplorer, this.terrainTiles, mapOpts);
        this.activeRendererPath = 'Landing-TerrainMap';
        titleStr = `TERRAIN MAP - ${bodyName.toUpperCase()} [${lander.stage}]`;
      } else {
        this.horizonStats = renderHorizonView(
          buf,
          desc,
          lander,
          this.surfaceExplorer,
          survey,
          this.terrainTiles,
          {
            x: rects.innerX,
            y: rects.innerY,
            w: rects.innerW,
            h: rects.innerH,
            cellAspectRatio: aspect,
            highDetail: this.mapDetailMode !== 'STANDARD',
            flatColorMode: this.flatColorMode,
            simTimeSec: lander.elapsedSec,
            siteName: this.siteName ?? undefined,
            cameraMode: this.horizonCameraMode,
            daysSinceJ2000: this.daysSinceJ2000,
          }
        );
        this.activeRendererPath = lander.atmo.isGasGiant ? 'Probe-AtmoCloud' : 'Landing-HorizonRay';
        titleStr = lander.atmo.isGasGiant
          ? `ATMOSPHERIC DESCENT - ${bodyName.toUpperCase()}`
          : this.surfaceExplorer
            ? `SURFACE HORIZON VIEW - ${bodyName.toUpperCase()} [CAM:${this.horizonCameraMode}]`
            : `HORIZON VIEW - ${bodyName.toUpperCase()} [${lander.stage}] [CAM:${this.horizonCameraMode}]`;
      }

      frameColor =
        lander.stage === 'CRASH' || lander.stage === 'SIGNAL_LOST'
          ? VGA.BRIGHT_RED
          : lander.stage === 'LANDED'
            ? VGA.BRIGHT_GREEN
            : VGA.BRIGHT_CYAN;

      this.landingHudRows = renderLandingHudPanel(
        buf,
        rects,
        lander,
        this.surfaceExplorer,
        survey,
        this.landingView,
        this.siteName
      );
    }

    // Frame around left viewport
    buf.box(rects.mapX, rects.mapY, rects.mapW, rects.mapH, {
      fg: frameColor,
      bg: VGA.BLACK,
      double: true,
      title: titleStr,
      titleFg: VGA.WHITE,
    });

    // Bottom status bar with landing/surface hints
    const dateStr = formatUtcFromJ2000Days(this.daysSinceJ2000);
    const spd = TIME_SPEED_STEPS[this.speedIndex]!;
    const spdText = this.paused ? 'PAUSED' : spd.shortLabel;
    const isSurface = Boolean(this.surfaceExplorer);
    const barHints =
      this.landingPhase === 'SITE_PICK'
        ? '[LClick] Pick Site  [TAB] Map/Disc  [ENTER] Begin Descent  [ESC/BKSP] Orbit'
        : isSurface
          ? '[WASD] Move [Shift]Fast [R]Walk/Rover [F]Plant Flag [U]Liftoff [TAB]Map [ESC]Orbit'
          : '[W/S/A/D/Q/E]Att [Sh/Ct]Thr [Z/X]Max/Cut [C]Cam [P]Chute [G]Gear [T]Ast [TAB]Map [ESC]Orb';
    buf.fill(0, rects.bottomY, buf.cols, 1, ' ', VGA.LIGHT_GRAY, VGA.BLACK);
    const barLeft = ` ${dateStr} | ${spdText} | `;
    buf.text(0, rects.bottomY, barLeft, VGA.BRIGHT_CYAN, VGA.BLACK);
    buf.text(barLeft.length, rects.bottomY, barHints, VGA.DARK_GRAY, VGA.BLACK, Math.max(0, buf.cols - barLeft.length));

    if (this.statusToast) {
      const tx = rects.innerX + 2;
      const ty = rects.innerY + rects.innerH - 2;
      buf.text(tx, ty, ` ${this.statusToast} `, VGA.BLACK, VGA.YELLOW, Math.max(12, rects.innerW - 4));
    }

    if (this.modal === 'legend') {
      renderLegendOverlay(
        buf,
        this.totalStarsBillion,
        this.seed,
        this.monochrome,
        this.flatColorMode,
        this.showSurfaceFeatures,
        this.view3d,
        this.perspective3d,
        this.showDropLines,
        this.showLightShadowGuides,
        this.showGridBox3D,
        this.mapDetailMode,
        this.terminatorMode,
        this.displayMode
      );
    } else if (this.modal === 'displayOptions') {
      renderDisplayOptionsModal(
        buf,
        this.displayMode,
        this.mapDetailMode,
        this.terminatorMode,
        this.displayModalCursor
      );
    }

    if (this.showDebug) {
      const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
      renderDebugOverlay(
        buf,
        rects.innerX + 2,
        rects.innerY + 2,
        this.fps,
        this.starsDrawn,
        this.starsHidden,
        this.starCache.totalCellsGenerated,
        this.starCache.size,
        this.terrainTiles.inFlightCount,
        'PLANET',
        this.terrainMapMetersPerCell,
        0,
        0,
        0,
        this.daysSinceJ2000,
        spdScale,
        {
          detailMode: this.mapDetailMode,
          displayMode: this.displayMode,
          activeRendererPath: this.activeRendererPath,
          camDistanceText: this.landerState ? `${Math.round(this.landerState.altRadarM)}m` : '-',
          nearCells: 1,
          farCells: 240,
          visibleCount: rects.innerW * rects.innerH,
          nanInfCount: this.frameNaNInfCount,
          rayEntryMin: null,
          rayExitMax: null,
          marchedRays: this.horizonStats?.raysCast ?? 0,
          galWorkerBusy: false,
          galWorkerAgeSec: null,
          starWorkerAgeSec: null,
          bhWorkerInFlight: 0,
          bhWorkerAgeSec: null,
          surfWorkerInFlight: this.terrainTiles.inFlightCount,
          terminatorMode: this.terminatorMode,
          terminatorHalfWidth: null,
          terminatorAmbient: null,
          landingDiag: {
            stateLabel: this.landerState ? this.landerState.stage : 'SITE_PICK',
            altM: this.landerState ? this.landerState.altRadarM : 0,
            vzMs: this.landerState ? this.landerState.vz : 0,
            vhMs: this.landerState ? Math.hypot(this.landerState.ve, this.landerState.vn) : 0,
            tilesLoaded: this.terrainTiles.tileCount,
            cacheMb: this.terrainTiles.cacheBytes / (1024 * 1024),
            raycasterMs: this.horizonStats?.lastRenderMs ?? 0,
            activeRamp: this.horizonStats?.activeRamp ?? tcfg.primaryRamp,
            bodyName,
          },
        }
      );
    }
  }

  private renderMapChrome(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>,
    is3DActive = false
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;

    // Auto-selected scale bar in bottom-left of map
    const targetMeters = this.metersPerCell * 10;
    const units: { name: string; unitM: number }[] = [
      { name: 'kly', unitM: LY_M * 1000 },
      { name: 'ly', unitM: LY_M },
      { name: 'AU', unitM: AU_M },
      { name: 'km', unitM: 1000 },
      { name: 'm', unitM: 1 },
    ];
    let chosenUnit = units[units.length - 1]!;
    for (const u of units) {
      if (targetMeters >= u.unitM * 0.5) {
        chosenUnit = u;
        break;
      }
    }
    const rawVal = targetMeters / chosenUnit.unitM;
    const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, rawVal))));
    const norm = rawVal / pow10;
    const nice = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
    const barVal = nice * pow10;
    const barCols = Math.max(3, Math.min(20, Math.round((barVal * chosenUnit.unitM) / this.metersPerCell)));
    const barStr = `├${'─'.repeat(Math.max(1, barCols - 2))}┤ ${barVal < 10 ? barVal.toFixed(1) : Math.round(barVal)} ${chosenUnit.name}`;
    const zoomStr = `Zoom:${formatDistanceMeters(this.metersPerCell * innerW)} wide`;

    const bottomRow = innerY + innerH - 1;
    buf.text(innerX + 1, bottomRow, `${barStr}  ${zoomStr}`, VGA.WHITE, VGA.BLACK, innerW - 22);

    // Compass / axis indicator in bottom-right
    if (is3DActive) {
      const comp = `Yaw:${Math.round(this.camYawDeg)}° Pit:${Math.round(this.camPitchDeg)}°`;
      buf.text(innerX + innerW - Math.min(19, comp.length), bottomRow, comp, VGA.DARK_GRAY, VGA.BLACK);
    } else {
      buf.text(innerX + innerW - 19, bottomRow, '+X:GC→ +Y:ROT↓', VGA.DARK_GRAY, VGA.BLACK);
    }

    // 3D Camera Yaw/Pitch header & Display Boost / Loading badges in top-left of map
    let hdrRight = innerX + 1;
    if (is3DActive) {
      const hdr3d = `3D Yaw:${Math.round(this.camYawDeg)}° Pitch:${Math.round(this.camPitchDeg)}° [${this.perspective3d ? 'PERSP' : 'ORTHO'}]`;
      buf.text(hdrRight, innerY, hdr3d, VGA.BRIGHT_MAGENTA, VGA.BLACK, Math.max(12, innerW - 40));
      hdrRight += hdr3d.length + 1;
    }

    const activeBhSys = this.systemStar && isBlackHoleRecord(this.systemStar);
    if (activeBhSys && BLACK_HOLE_CONFIG.visibilityBoost !== 1.0) {
      const boostTag = `DISPLAY BOOST x${BLACK_HOLE_CONFIG.visibilityBoost}`;
      buf.text(hdrRight, innerY, boostTag, VGA.YELLOW, VGA.BLACK, Math.max(0, innerX + innerW - hdrRight - 28));
      hdrRight += boostTag.length + 1;
    }

    const anyWorkerBusy =
      this.galaxyGridCache.isBusy ||
      this.blackHoleCache.inFlightCount > 0 ||
      this.starCache.inFlightCount > 0 ||
      this.surfaceCache.inFlightCount > 0;
    if (anyWorkerBusy && hdrRight + 8 < innerX + innerW - 28) {
      buf.text(hdrRight, innerY, 'LOADING', VGA.DARK_GRAY, VGA.BLACK);
    }

    // Cursor galactic coordinates in top-right of map
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;
    const cursorGal = this.screenCellToGalacticLy(
      this.pointerCell.col,
      this.pointerCell.row,
      centerCol,
      centerRow
    );
    const lb = toGalacticLB(cursorGal.xLy, cursorGal.yLy, cursorGal.zLy);
    const coordStr = `l:${lb.lDeg.toFixed(1)}° b:${lb.bDeg.toFixed(1)}° (${formatSci(cursorGal.xLy, '', 2)},${formatSci(cursorGal.yLy, '', 2)}ly)`;
    buf.text(
      Math.max(innerX + 18, innerX + innerW - coordStr.length - 1),
      innerY,
      coordStr,
      VGA.CYAN,
      VGA.BLACK
    );

    // Hover hint or sub-cell / hidden notice
    if (this.hoveredPickable) {
      const t = this.hoveredPickable.target;
      const name =
        t.type === 'star'
          ? t.star.name
          : t.type === 'planet'
            ? t.planet.name
            : t.type === 'moon'
              ? t.moon.name
              : t.type === 'companion'
                ? t.companion.name
                : t.region.name;
      const clickX = this.showMinimap ? innerX + 19 : innerX + 1;
      buf.text(clickX, innerY + 1, `[CLICK] ${name}`, VGA.BRIGHT_GREEN, VGA.BLACK, Math.max(0, innerX + innerW - clickX - 1));
    } else if (this.getScaleLevel() === 'GALAXY' && this.pointerCell.col < rects.gaugeX) {
      buf.text(innerX + innerW - 36, innerY + 1, 'Scroll wheel to zoom closer', VGA.DARK_GRAY, VGA.BLACK);
    }
  }

  private screenCellToGalacticLy(
    col: number,
    row: number,
    centerCol: number,
    centerRow: number
  ): { xLy: number; yLy: number; zLy: number } {
    const cam = this.getCameraGalacticLy();
    const dxLy = ((col - centerCol) * this.metersPerCell) / LY_M;
    const dyLy = ((row - centerRow) * this.metersPerCell * this.getCellAspectRatio()) / LY_M;
    return {
      xLy: cam.xLy + dxLy,
      yLy: cam.yLy + dyLy,
      zLy: this.slabCenterZLy,
    };
  }

  private renderGalaxyFieldView(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>,
    scale: ScaleLevel
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;
    const camLy = this.getCameraGalacticLy();
    const lyPerCol = this.metersPerCell / LY_M;
    const lyPerRow = (this.metersPerCell * this.getCellAspectRatio()) / LY_M;
    const isProj = this.layerMode === 'PROJECTION';

    // Real galactic rotation angle over time!
    // At t=0 (J2000), angle=0. As daysSinceJ2000 grows by Myr, rotate field clockwise
    const dtSec = this.daysSinceJ2000 * DAY_SEC;
    const omegaSun = -(GALAXY_CONFIG.sunOrbitalSpeedKms * 1000) / (GALAXY_CONFIG.sunDistanceFromCoreLy * LY_M);
    const galRot = omegaSun * dtSec;
    const cosR = Math.cos(-galRot);
    const sinR = Math.sin(-galRot);
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    if (Math.abs((omegaSun * spdScale * GALAXY_CONFIG.sunDistanceFromCoreLy * LY_M) / this.metersPerCell) > 6) {
      this.blurWarning = true;
    }

    if (this.mapDetailMode === 'STANDARD') {
      for (let r = 0; r < innerH; r++) {
        const wy = camLy.yLy + (r - centerRow + innerY) * lyPerRow;
        for (let c = 0; c < innerW; c++) {
          const wx = camLy.xLy + (c - centerCol + innerX) * lyPerCol;
          // Rotate into galaxy pattern frame
          const gx = wx * cosR - wy * sinR;
          const gy = wx * sinR + wy * cosR;
          const field = evaluateGalaxyVisualField(
            gx,
            gy,
            this.slabCenterZLy,
            this.slabHalfThickLy,
            isProj,
            this.totalStarsBillion
          );
          if (field.brightness > 0.03) {
            const rampIdx = Math.min(
              DENSITY_RAMP.length - 1,
              Math.max(1, Math.floor(field.brightness * (DENSITY_RAMP.length - 1)))
            );
            buf.put(innerX + c, innerY + r, DENSITY_RAMP[rampIdx]!, field.color, VGA.BLACK);
          }
        }
      }
    } else {
      const nCells = innerW * innerH;
      if (gal2dGridW !== innerW || gal2dGridH !== innerH || gal2dBrt.length < nCells) {
        gal2dGridW = innerW;
        gal2dGridH = innerH;
        gal2dBrt = new Float32Array(nCells);
        gal2dFg = new Uint8Array(nCells);
      }
      for (let r = 0; r < innerH; r++) {
        const wy = camLy.yLy + (r - centerRow + innerY) * lyPerRow;
        const rowBase = r * innerW;
        for (let c = 0; c < innerW; c++) {
          const wx = camLy.xLy + (c - centerCol + innerX) * lyPerCol;
          const gx = wx * cosR - wy * sinR;
          const gy = wx * sinR + wy * cosR;
          const field = evaluateGalaxyVisualField(
            gx,
            gy,
            this.slabCenterZLy,
            this.slabHalfThickLy,
            isProj,
            this.totalStarsBillion
          );
          gal2dBrt[rowBase + c] = field.brightness > 0.025 ? field.brightness : 0;
          gal2dFg[rowBase + c] = field.color;
        }
      }

      for (let lr = 0; lr < innerH; lr++) {
        const row = innerY + lr;
        const upIdx = Math.max(0, lr - 1) * innerW;
        const midIdx = lr * innerW;
        const dnIdx = Math.min(innerH - 1, lr + 1) * innerW;
        for (let lc = 0; lc < innerW; lc++) {
          const idx = midIdx + lc;
          const cCenter = gal2dBrt[idx]!;
          const cLeft = lc > 0 ? gal2dBrt[midIdx + lc - 1]! : cCenter;
          const cRight = lc + 1 < innerW ? gal2dBrt[midIdx + lc + 1]! : cCenter;
          const cUp = gal2dBrt[upIdx + lc]!;
          const cDn = gal2dBrt[dnIdx + lc]!;
          if (cCenter <= 0.01 && cLeft <= 0.01 && cRight <= 0.01 && cUp <= 0.01 && cDn <= 0.01) {
            continue;
          }

          const cFg = gal2dFg[idx]! as VgaColor;
          const fgL = (lc > 0 && gal2dBrt[midIdx + lc - 1]! > 0.01 ? gal2dFg[midIdx + lc - 1]! : cFg) as VgaColor;
          const fgR = (lc + 1 < innerW && gal2dBrt[midIdx + lc + 1]! > 0.01 ? gal2dFg[midIdx + lc + 1]! : cFg) as VgaColor;
          const fgU = (gal2dBrt[upIdx + lc]! > 0.01 ? gal2dFg[upIdx + lc]! : cFg) as VgaColor;
          const fgD = (gal2dBrt[dnIdx + lc]! > 0.01 ? gal2dFg[dnIdx + lc]! : cFg) as VgaColor;

          gal2dSubL[0] = (cCenter * 2 + cLeft + cUp) * 0.25;
          gal2dSubL[1] = (cCenter * 3 + cUp) * 0.25;
          gal2dSubL[2] = (cCenter * 2 + cRight + cUp) * 0.25;
          gal2dSubL[3] = (cCenter * 2 + cLeft + cDn) * 0.25;
          gal2dSubL[4] = (cCenter * 3 + cDn) * 0.25;
          gal2dSubL[5] = (cCenter * 2 + cRight + cDn) * 0.25;

          if (this.mapDetailMode === 'BLOCK') {
            gal2dSubC[0] = gal2dSubL[0]! > 0.04 ? (cLeft > cCenter ? fgL : cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
            gal2dSubC[1] = gal2dSubL[1]! > 0.04 ? (cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
            gal2dSubC[2] = gal2dSubL[2]! > 0.04 ? (cRight > cCenter ? fgR : cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
            gal2dSubC[3] = gal2dSubL[3]! > 0.04 ? (cLeft > cCenter ? fgL : cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;
            gal2dSubC[4] = gal2dSubL[4]! > 0.04 ? (cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;
            gal2dSubC[5] = gal2dSubL[5]! > 0.04 ? (cRight > cCenter ? fgR : cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;
            const blk = solveBlockCell3x2(gal2dSubC, gal2dSubL, GALAXY_BLOCK_RAMP_2D, true);
            if (blk.ch !== ' ' || blk.fg !== VGA.BLACK || blk.bg !== VGA.BLACK) {
              buf.put(innerX + lc, row, blk.ch, blk.fg, blk.bg);
            }
          } else {
            const ch = lookupSubSample3x2Glyph(
              gal2dSubL[0]!,
              gal2dSubL[1]!,
              gal2dSubL[2]!,
              gal2dSubL[3]!,
              gal2dSubL[4]!,
              gal2dSubL[5]!
            );
            if (ch !== ' ') {
              const fg = cCenter > 0.01 ? cFg : fgL || fgR || fgU || fgD || VGA.DARK_GRAY;
              buf.put(innerX + lc, row, ch, fg, VGA.BLACK);
            }
          }
        }
      }
    }

    const deferredLabels: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];

    // Draw Regions (Arms, Core, Nebulae, Globular Clusters)
    for (const reg of this.regions) {
      if (reg.kind === 'arm' && scale !== 'GALAXY') continue;
      if (
        !isProj &&
        reg.kind !== 'arm' &&
        Math.abs(reg.zLy - this.slabCenterZLy) > this.slabHalfThickLy + reg.radiusLy
      ) {
        if (this.layerMode === 'SLICE') continue;
      }

      const rx = reg.xLy * Math.cos(galRot) - reg.yLy * Math.sin(galRot);
      const ry = reg.xLy * Math.sin(galRot) + reg.yLy * Math.cos(galRot);
      const col = Math.round(centerCol + (rx - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (ry - camLy.yLy) / lyPerRow);
      if (col < innerX || col >= innerX + innerW || row < innerY || row >= innerY + innerH) continue;

      if (reg.kind === 'cluster' || reg.kind === 'nebula') {
        const glyph = reg.kind === 'cluster' ? '☼' : '▒';
        buf.put(col, row, glyph, reg.color, VGA.BLACK);
      }

      if (this.showLabels && (reg.kind === 'core' || reg.kind === 'arm' || scale === 'ARM')) {
        deferredLabels.push({
          col: col + 2,
          row,
          text: reg.name,
          fg: reg.color,
          prio: reg.kind === 'core' ? 100 : 40,
        });
      }

      this.pickables.push({
        target: { type: 'region', region: reg },
        col,
        row,
        radiusCols: 2.5,
        priority: reg.kind === 'core' ? 5 : 2,
      });
    }

    // Mark Sgr A* and Sol prominently
    const sgrA = this.catalog.byId.get('star_sgra');
    if (sgrA) {
      const col = Math.round(centerCol + (0 - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (0 - camLy.yLy) / lyPerRow);
      if (col >= innerX && col < innerX + innerW && row >= innerY && row < innerY + innerH) {
        buf.put(col, row, '@', VGA.BRIGHT_MAGENTA, VGA.BLACK);
        this.pickables.push({ target: { type: 'star', star: sgrA }, col, row, radiusCols: 2, priority: 6 });
      }
    }

    const sol = this.catalog.byId.get('star_sol');
    if (sol) {
      const ev = evolveGalacticStarPosition(sol, this.daysSinceJ2000);
      const col = Math.round(centerCol + (ev.xLy - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (ev.yLy - camLy.yLy) / lyPerRow);
      if (col >= innerX + 1 && col < innerX + innerW - 1 && row >= innerY && row < innerY + innerH) {
        buf.text(col - 1, row, '[+]', VGA.BRIGHT_GREEN, VGA.BLACK);
        if (this.showLabels) {
          deferredLabels.push({ col: col + 3, row, text: 'SOL', fg: VGA.BRIGHT_GREEN, prio: 500 });
        }
        this.pickables.push({ target: { type: 'star', star: sol }, col, row, radiusCols: 2.5, priority: 10 });
      }
    }

    // In ARM scale, also overlay brightest real catalog stars & nearby catalog markers
    if (scale === 'ARM') {
      this.overlayBrightRealStars(buf, rects, camLy, lyPerCol, lyPerRow);
    }

    // Deferred whole-cell labels with 1-cell blank halo margin after map pass
    deferredLabels.sort((a, b) => b.prio - a.prio);
    for (const lb of deferredLabels) {
      placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, innerX + innerW, innerY + innerH);
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private overlayBrightRealStars(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>,
    camLy: { xLy: number; yLy: number; zLy: number },
    lyPerCol: number,
    lyPerRow: number
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;

    const nearbyRankById = new Map<string, number>();
    for (const ne of this.nearbyEntries) {
      nearbyRankById.set(ne.star.id, ne.rank);
    }

    for (const s of this.catalog.stars) {
      if (s.isExtragalactic) continue;
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      const inSlab =
        this.layerMode === 'PROJECTION' ||
        Math.abs(ev.zLy - this.slabCenterZLy) <= this.slabHalfThickLy;
      if (!inSlab && this.layerMode === 'SLICE') continue;

      const col = Math.round(centerCol + (ev.xLy - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (ev.yLy - camLy.yLy) / lyPerRow);
      if (col < innerX || col >= innerX + innerW || row < innerY || row >= innerY + innerH) continue;

      const isBh = isBlackHoleRecord(s);
      const fg = !inSlab ? VGA.DARK_GRAY : isBh ? VGA.WHITE : spectralColor(s.spectralLetter);
      const glyph = !inSlab ? '·' : isBh ? '@' : s.absMag != null && s.absMag < -2 ? 'O' : '*';
      buf.put(col, row, glyph, fg, VGA.BLACK);
      if (inSlab && isBh) {
        buf.putClipped(col - 1, row, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.putClipped(col + 1, row, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      }
      this.starsDrawn++;
      if (inSlab) {
        this.pickables.push({ target: { type: 'star', star: s }, col, row, radiusCols: 1.8, priority: 4 });
      }
      const rank = nearbyRankById.get(s.id);
      if (rank !== undefined && this.nearbyHoverIdx >= 0 && this.nearbyEntries[this.nearbyHoverIdx]?.star.id === s.id) {
        buf.putClipped(col - 1, row, '<', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.putClipped(col + 1, row, '>', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      }
    }
  }

  private renderNeighbourhoodView(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;
    const camLy = this.getCameraGalacticLy();
    const lyPerCol = this.metersPerCell / LY_M;
    const lyPerRow = (this.metersPerCell * this.getCellAspectRatio()) / LY_M;
    const viewWidthLy = innerW * lyPerCol;
    const viewHeightLy = innerH * lyPerRow;

    // Pick procedural cell tier so a full screen stays well under ~700 XY cells per Z-slice
    const tierLy = viewWidthLy <= 85 ? 4 : viewWidthLy <= 420 ? 16 : 64;
    const minX = camLy.xLy - viewWidthLy * 0.55;
    const maxX = camLy.xLy + viewWidthLy * 0.55;
    const minY = camLy.yLy - viewHeightLy * 0.55;
    const maxY = camLy.yLy + viewHeightLy * 0.55;

    const zSpan =
      this.layerMode === 'PROJECTION'
        ? 4500
        : this.layerMode === 'SLICE_GHOST'
          ? Math.min(4000, this.slabHalfThickLy * 2.5 + 150)
          : this.slabHalfThickLy;
    const minZ = this.slabCenterZLy - zSpan;
    const maxZ = this.slabCenterZLy + zSpan;

    const cx0 = Math.floor(minX / tierLy);
    const cx1 = Math.floor(maxX / tierLy);
    const cy0 = Math.floor(minY / tierLy);
    const cy1 = Math.floor(maxY / tierLy);
    const midCz = Math.floor(this.slabCenterZLy / tierLy);
    const maxZSliceRadius = this.layerMode === 'SLICE' ? 1 : tierLy >= 64 ? 2 : 1;
    const cz0 = Math.max(Math.floor(minZ / tierLy), midCz - maxZSliceRadius);
    const cz1 = Math.min(Math.floor(maxZ / tierLy), midCz + maxZSliceRadius);

    interface CellWinner {
      star: StarRecord;
      col: number;
      row: number;
      inSlab: boolean;
      scoreBright: number;
      speedCellsPerSec: number;
    }

    const winners: (CellWinner | null)[] = new Array(innerW * innerH).fill(null);
    const seenIds = new Set<string>();
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    const days = this.daysSinceJ2000;
    const nearEpoch = Math.abs(days) < 1e-4;
    const linearEpoch = !nearEpoch && Math.abs(days) < 365250; // < 1000 yr: linear motion is exact to <1e-5 ly
    const dtLyPerKms = linearEpoch ? (days * DAY_SEC * 1000) / LY_M : 0;
    let totalInSlabSeen = 0;

    const recordStar = (
      s: StarRecord,
      xLy: number,
      yLy: number,
      zLy: number,
      vxKms: number,
      vyKms: number,
      isReal: boolean
    ): void => {
      if (xLy < minX || xLy > maxX || yLy < minY || yLy > maxY) return;
      const dz = Math.abs(zLy - this.slabCenterZLy);
      const inSlab = this.layerMode === 'PROJECTION' || dz <= this.slabHalfThickLy;
      if (!inSlab && this.layerMode === 'SLICE') return;
      if (!inSlab && dz > zSpan) return;

      const col = Math.round(centerCol + (xLy - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (yLy - camLy.yLy) / lyPerRow);
      if (col < innerX || col >= innerX + innerW || row < innerY || row >= innerY + innerH) return;

      const spdCells = spdScale === 0 ? 0 : (Math.hypot(vxKms, vyKms) * 1000 * spdScale) / this.metersPerCell;
      if (spdCells > 6) this.blurWarning = true;
      if (inSlab) totalInSlabSeen++;

      const lum = (s.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
      const scoreBright = isReal
        ? (inSlab ? 1e6 : 1) * (lum + 100)
        : (inSlab ? 10 : 0.01) * lum;

      const slot = (row - innerY) * innerW + (col - innerX);
      const cur = winners[slot];
      if (!cur) {
        winners[slot] = { star: s, col, row, inSlab, scoreBright, speedCellsPerSec: spdCells };
      } else if (scoreBright > cur.scoreBright) {
        cur.star = s;
        cur.inSlab = inSlab;
        cur.scoreBright = scoreBright;
        cur.speedCellsPerSec = spdCells;
      }
    };

    // Collect real catalog stars & globular cluster IMBHs first (full Z span)
    for (const s of this.catalog.stars) {
      if (s.isExtragalactic) continue;
      let xLy = s.xLy;
      let yLy = s.yLy;
      let zLy = s.zLy;
      let vxKms = s.vxKms;
      let vyKms = s.vyKms;
      if (linearEpoch && !s.isSgrAStar) {
        xLy += vxKms * dtLyPerKms;
        yLy += vyKms * dtLyPerKms;
        zLy += s.vzKms * dtLyPerKms;
      } else if (!nearEpoch) {
        const ev = evolveGalacticStarPosition(s, days);
        xLy = ev.xLy;
        yLy = ev.yLy;
        zLy = ev.zLy;
        vxKms = ev.vxKms;
        vyKms = ev.vyKms;
      }
      seenIds.add(s.id);
      recordStar(s, xLy, yLy, zLy, vxKms, vyKms, true);
    }
    for (const s of this.clusterImbhs) {
      let xLy = s.xLy;
      let yLy = s.yLy;
      let zLy = s.zLy;
      let vxKms = s.vxKms;
      let vyKms = s.vyKms;
      if (!nearEpoch) {
        const ev = evolveGalacticStarPosition(s, days);
        xLy = ev.xLy;
        yLy = ev.yLy;
        zLy = ev.zLy;
        vxKms = ev.vxKms;
        vyKms = ev.vyKms;
      }
      seenIds.add(s.id);
      recordStar(s, xLy, yLy, zLy, vxKms, vyKms, true);
    }

    // Collect bounded procedural cells prioritized by central Z plane first, then XY radial distance
    const cells: { cx: number; cy: number; cz: number; dist: number }[] = [];
    const midCx = Math.floor(camLy.xLy / tierLy);
    const midCy = Math.floor(camLy.yLy / tierLy);
    for (let cz = cz0; cz <= cz1; cz++) {
      const zPen = (cz - midCz) * 16;
      const zPenSq = zPen * zPen;
      for (let cy = cy0; cy <= cy1; cy++) {
        const dy = cy - midCy;
        const dySq = dy * dy;
        for (let cx = cx0; cx <= cx1; cx++) {
          const dx = cx - midCx;
          cells.push({ cx, cy, cz, dist: dx * dx + dySq + zPenSq });
        }
      }
    }
    cells.sort((a, b) => a.dist - b.dist);

    let pendingCells = 0;
    const maxCellsToQuery = 700;
    const queryLimit = Math.min(cells.length, maxCellsToQuery);
    for (let i = 0; i < queryLimit; i++) {
      const cell = cells[i]!;
      const realCount = this.catalog.countRealStarsInCell(tierLy, cell.cx, cell.cy, cell.cz);
      const res = this.starCache.getProgressive(
        this.seed,
        this.totalStarsBillion,
        tierLy,
        cell.cx,
        cell.cy,
        cell.cz,
        realCount
      );
      if (res.pending) pendingCells++;
      const procStars = res.stars;
      for (let j = 0; j < procStars.length; j++) {
        const s = procStars[j]!;
        if (seenIds.has(s.id)) continue;
        let xLy = s.xLy;
        let yLy = s.yLy;
        let zLy = s.zLy;
        let vxKms = s.vxKms;
        let vyKms = s.vyKms;
        if (linearEpoch && !s.isSgrAStar) {
          xLy += vxKms * dtLyPerKms;
          yLy += vyKms * dtLyPerKms;
          zLy += s.vzKms * dtLyPerKms;
        } else if (!nearEpoch) {
          const ev = evolveGalacticStarPosition(s, days);
          xLy = ev.xLy;
          yLy = ev.yLy;
          zLy = ev.zLy;
          vxKms = ev.vxKms;
          vyKms = ev.vyKms;
        }
        recordStar(s, xLy, yLy, zLy, vxKms, vyKms, false);
      }
    }

    if (totalInSlabSeen > GALAXY_CONFIG.maxDrawnStarsPerFrame) {
      this.starsHidden = totalInSlabSeen - GALAXY_CONFIG.maxDrawnStarsPerFrame;
    }

    const nearbyRankById = new Map<string, number>();
    for (const ne of this.nearbyEntries) {
      nearbyRankById.set(ne.star.id, ne.rank);
    }

    const labelList: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];
    const brightScale = Math.max(0.01, Math.pow(viewWidthLy / 40, 1.5));

    for (let slot = 0; slot < winners.length; slot++) {
      const c = winners[slot];
      if (!c) continue;

      if (!c.inSlab) {
        buf.put(c.col, c.row, '·', VGA.DARK_GRAY, VGA.BLACK);
        this.starsDrawn++;
        continue;
      }

      const isBh = isBlackHoleRecord(c.star);
      const lumSol = (c.star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
      const appBrightness = lumSol / brightScale;
      let glyph = '.';
      if (isBh) glyph = '@';
      else if (c.star.spectralLetter === 'D') glyph = 'o';
      else if (c.star.spectralLetter === 'RG' || appBrightness > 18) glyph = 'O';
      else if (appBrightness > 2.2 || c.star.provenance === 'REAL') glyph = '*';
      else if (appBrightness > 0.25) glyph = '+';

      const fg = isBh ? VGA.WHITE : spectralColor(c.star.spectralLetter);
      buf.put(c.col, c.row, glyph, fg, VGA.BLACK);
      if (isBh) {
        buf.putClipped(c.col - 1, c.row, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.putClipped(c.col + 1, c.row, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      }
      this.starsDrawn++;

      // Binary pair visual when resolvable at close zoom
      if (!isBh && c.star.multiplicity > 1 && viewWidthLy < 25) {
        buf.putClipped(c.col + 1, c.row, '.', fg, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      }

      // Nearby catalog rank marker & hover highlight
      const rank = nearbyRankById.get(c.star.id);
      if (rank !== undefined) {
        const isHoveredNb =
          this.nearbyHoverIdx >= 0 && this.nearbyEntries[this.nearbyHoverIdx]?.star.id === c.star.id;
        if (isHoveredNb) {
          buf.putClipped(c.col - 1, c.row, '<', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
          buf.putClipped(c.col + 1, c.row, '>', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        } else if (!this.showLabels) {
          const rankBadge = rank <= 9 ? String(rank) : String.fromCharCode(65 + rank - 10);
          buf.putClipped(c.col + 1, c.row, rankBadge, VGA.BRIGHT_CYAN, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        }
      }

      this.pickables.push({
        target: { type: 'star', star: c.star },
        col: c.col,
        row: c.row,
        radiusCols: isBh ? 2.0 : 1.5,
        priority: c.star.provenance === 'REAL' ? 5 : 1,
      });

      const isSel =
        this.selected &&
        (this.selected.type === 'star' ||
          this.selected.type === 'planet' ||
          this.selected.type === 'moon' ||
          this.selected.type === 'companion') &&
        this.selected.star.id === c.star.id;

      if (this.showLabels && (isSel || isBh || c.star.provenance === 'REAL' || rank !== undefined)) {
        const tag = rank !== undefined ? `${rank}:${c.star.name}` : c.star.name;
        labelList.push({
          col: c.col + (isBh ? 3 : 2),
          row: c.row,
          text: tag.slice(0, 16),
          fg: isSel ? VGA.WHITE : rank !== undefined ? VGA.BRIGHT_CYAN : fg,
          prio: isSel ? 100 : rank !== undefined ? 60 - rank : isBh ? 25 : 10,
        });
      }
    }

    // Place up to ~15 non-overlapping labels
    labelList.sort((a, b) => b.prio - a.prio);
    let placedLabels = 0;
    for (const lb of labelList) {
      if (placedLabels >= GALAXY_CONFIG.maxLabelsOnMap) break;
      if (placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, innerX + innerW, innerY + innerH)) {
        placedLabels++;
      }
    }

    if (this.starsHidden > 0) {
      buf.text(
        innerX + 2,
        innerY + innerH - 2,
        `${this.starsHidden.toLocaleString()} fainter stars hidden, zoom in`,
        VGA.YELLOW,
        VGA.BLACK
      );
    } else if (pendingCells > 0) {
      buf.text(innerX + 2, innerY + innerH - 2, `Streaming ${pendingCells} cells...`, VGA.DARK_GRAY, VGA.BLACK);
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private renderSystemOrPlanetView(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>,
    scale: ScaleLevel
  ): void {
    const star = this.systemStar;
    if (!star) return;

    const { innerX, innerY, innerW, innerH } = rects;
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;
    const cellAspect = this.getCellAspectRatio();
    const planets = this.ensureStarPlanets(star);
    const starMass = star.massKg ?? SOLAR_MASS_KG;
    const lumSol = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;

    const worldToScreen = (wxM: number, wyM: number): { col: number; row: number } => ({
      col: centerCol + (wxM - this.systemLocalM.x) / this.metersPerCell,
      row: centerRow + (wyM - this.systemLocalM.y) / (this.metersPerCell * cellAspect),
    });

    // 1. Belts (Asteroid belt, Kuiper belt, Oort cloud)
    if (star.belts && scale === 'SYSTEM') {
      for (const belt of star.belts) {
        const midAu = (belt.innerAu + belt.outerAu) * 0.5;
        const rCols = (midAu * AU_M) / this.metersPerCell;
        if (rCols >= 4 && rCols < 450) {
          const centerSc = worldToScreen(0, 0);
          for (let i = 0; i < belt.countDots; i++) {
            const ang = (i * 2.399963) % (Math.PI * 2);
            const frac = ((i * 37) % 100) / 100;
            const rAu = belt.innerAu + frac * (belt.outerAu - belt.innerAu);
            const radC = (rAu * AU_M) / this.metersPerCell;
            const dc = Math.round(centerSc.col + Math.cos(ang) * radC);
            const dr = Math.round(centerSc.row + (Math.sin(ang) * radC) / cellAspect);
            buf.putClipped(dc, dr, '.', belt.color, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
          }
        }
      }
    }

    const starSc = worldToScreen(0, 0);

    const isCentralBh = isBlackHoleRecord(star);

    // 2. Habitable Zone & Frost Line rings (never shown around black holes)
    if (this.showHabitableZone && !isCentralBh && !star.isSgrAStar && scale === 'SYSTEM') {
      const hzInCols = (0.95 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      const hzOutCols = (1.37 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      const frostCols = (2.7 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      buf.drawOrbitCircle(starSc.col, starSc.row, hzInCols, '.', VGA.GREEN, innerX, innerY, innerX + innerW, innerY + innerH, 2);
      buf.drawOrbitCircle(starSc.col, starSc.row, hzOutCols, '.', VGA.GREEN, innerX, innerY, innerX + innerW, innerY + innerH, 2);
      buf.drawOrbitCircle(starSc.col, starSc.row, frostCols, ':', VGA.CYAN, innerX, innerY, innerX + innerW, innerY + innerH, 3);
    }

    // 3. Planet orbits & companion star orbits (including S2..S55 around Sgr A*)
    if (this.showOrbits) {
      for (const p of planets) {
        const isSelPlanet =
          (this.selected?.type === 'planet' && this.selected.planet.id === p.id) ||
          (this.selected?.type === 'moon' && this.selected.planet.id === p.id);
        const orbitCols = p.orbit.aM / this.metersPerCell;
        if (orbitCols < 2 || orbitCols > 4000) continue;

        const pts = sampleOrbitPoints(p.orbit, starMass, this.daysSinceJ2000, 96);
        const orbFg = isSelPlanet ? VGA.BRIGHT_CYAN : VGA.DARK_GRAY;
        for (let i = 0; i < pts.length; i += isSelPlanet ? 1 : 2) {
          const pt = pts[i]!;
          const sc = worldToScreen(pt.x, pt.y);
          buf.putClipped(
            Math.round(sc.col),
            Math.round(sc.row),
            isSelPlanet ? '·' : '.',
            orbFg,
            VGA.BLACK,
            innerX,
            innerY,
            innerX + innerW,
            innerY + innerH
          );
        }
      }
      if (star.companions) {
        for (const comp of star.companions) {
          const isSelComp = this.selected?.type === 'companion' && this.selected.companion.id === comp.id;
          const orbitCols = comp.orbit.aM / this.metersPerCell;
          if (orbitCols < 2 || orbitCols > 4000) continue;
          const pts = sampleOrbitPoints(comp.orbit, starMass + (comp.massKg ?? 0), this.daysSinceJ2000, 96);
          const orbFg = isSelComp ? VGA.BRIGHT_CYAN : VGA.DARK_GRAY;
          for (let i = 0; i < pts.length; i += isSelComp ? 1 : 2) {
            const pt = pts[i]!;
            const sc = worldToScreen(pt.x, pt.y);
            buf.putClipped(
              Math.round(sc.col),
              Math.round(sc.row),
              isSelComp ? '·' : '.',
              orbFg,
              VGA.BLACK,
              innerX,
              innerY,
              innerX + innerW,
              innerY + innerH
            );
          }
        }
      }
    }

    const intersectsViewport = (col: number, row: number, radCols: number): boolean => {
      const radRows = radCols / cellAspect;
      return (
        col + radCols >= innerX &&
        col - radCols < innerX + innerW &&
        row + radRows >= innerY &&
        row - radRows < innerY + innerH
      );
    };

    const centerInViewport = (col: number, row: number): boolean =>
      col >= innerX && col < innerX + innerW && row >= innerY && row < innerY + innerH;

    const deferredLabels: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];

    // 4. Central Body: Black Hole (Schwarzschild geodesic ray-tracer) or Star (orthographic disc / '*')
    const isSelectedStar = this.selected?.type === 'star' && this.selected.star.id === star.id;
    const starFg = isCentralBh ? VGA.WHITE : spectralColor(star.spectralLetter);

    if (isCentralBh) {
      const rsM = this.getSchwarzschildRadiusM(star);
      const viewSpanRs = (innerW * this.metersPerCell) / rsM;
      const shadowDiamCells = (5.2 * rsM) / this.metersPerCell;
      const starOnScreen = intersectsViewport(starSc.col, starSc.row, Math.max(2, shadowDiamCells * 1.6));

      if (
        shadowDiamCells >= BLACK_HOLE_CONFIG.subCellDiameterThresholdCells &&
        viewSpanRs <= BLACK_HOLE_CONFIG.maxRenderViewportRs &&
        starOnScreen
      ) {
        const isInteracting = this.rightDragActive || this.dragActive || this.view3dAnimating;
        const timeSinceInt =
          this.raymarchHalfResTimer > 0
            ? Math.max(0, BLACK_HOLE_CONFIG.halfResHoldSec - this.raymarchHalfResTimer)
            : BLACK_HOLE_CONFIG.halfResHoldSec;

        renderBlackHole(buf, this.blackHoleCache, {
          bhId: star.id,
          cols: innerW,
          rows: innerH,
          originCol: innerX,
          originRow: innerY,
          centerCol: starSc.col - innerX,
          centerRow: starSc.row - innerY,
          viewSpanRs,
          cellAspect,
          is3D: false,
          perspective: false,
          focalCells: Math.max(60, innerW * 1.45),
          yawDeg: 0,
          pitchDeg: 90,
          basisR: { x: 1, y: 0, z: 0 },
          basisU: { x: 0, y: -1, z: 0 },
          basisE: { x: 0, y: 0, z: 1 },
          inclinationDeg: star.discInclinationDeg ?? BLACK_HOLE_CONFIG.defaultInclinationDeg,
          hasAccretionDisc: isBlackHoleAccreting(star),
          showJets: this.isBhJetsEnabledFor(star),
          flatColorMode: this.flatColorMode,
          discPhaseRad: this.discPhaseRad,
          discSteadyBlend: this.discSteadyBlend,
          isInteracting,
          timeSinceInteractionSec: timeSinceInt,
          detailMode: this.mapDetailMode,
          visibilityBoost: BLACK_HOLE_CONFIG.visibilityBoost,
        });

        const pickRad = Math.max(2, Math.min(20, shadowDiamCells * 0.5));
        this.pickables.push({
          target: { type: 'star', star },
          col: Math.round(starSc.col),
          row: Math.round(starSc.row),
          radiusCols: pickRad,
          priority: isSelectedStar ? 10 : 8,
        });
        if (this.showLabels && centerInViewport(starSc.col, starSc.row)) {
          deferredLabels.push({
            col: Math.round(starSc.col + pickRad + 2),
            row: Math.round(starSc.row),
            text: star.name,
            fg: isSelectedStar ? VGA.WHITE : VGA.BRIGHT_MAGENTA,
            prio: isSelectedStar ? 1000 : 50,
          });
        }
      } else if (starOnScreen) {
        const cx = Math.round(starSc.col);
        const cy = Math.round(starSc.row);
        buf.putClipped(cx - 1, cy, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.putClipped(cx, cy, '@', VGA.WHITE, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.putClipped(cx + 1, cy, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        this.pickables.push({
          target: { type: 'star', star },
          col: cx,
          row: cy,
          radiusCols: 2.0,
          priority: isSelectedStar ? 10 : 8,
        });
        if (this.showLabels && centerInViewport(cx, cy)) {
          deferredLabels.push({
            col: cx + 3,
            row: cy,
            text: star.name,
            fg: isSelectedStar ? VGA.WHITE : VGA.BRIGHT_MAGENTA,
            prio: isSelectedStar ? 1000 : 50,
          });
        }
      }
    } else {
      const starRadCols = (star.radiusM ?? 6.957e8) / this.metersPerCell;
      const starOnScreen = intersectsViewport(starSc.col, starSc.row, Math.max(1.5, starRadCols));

      if (starOnScreen) {
        if (starRadCols >= 1.2) {
          renderBodyDiscAndRings(buf, this.surfaceCache, descriptorFromStar(star), {
            cx: starSc.col,
            cy: starSc.row,
            radCols: starRadCols,
            sunDirWorld: { x: 0, y: 0, z: 1 },
            daysSinceJ2000: this.daysSinceJ2000,
            clipX0: innerX,
            clipY0: innerY,
            clipX1: innerX + innerW,
            clipY1: innerY + innerH,
            flatColorMode: this.flatColorMode,
            showFeatures: false,
            showCityLights: false,
            isFocusedMoon: false,
            detailMode: this.mapDetailMode,
            terminatorMode: this.terminatorMode,
            terminatorWidthOverride: this.terminatorWidthOverride,
            cellAspectRatio: cellAspect,
          });
        } else {
          buf.putClipped(
            Math.round(starSc.col),
            Math.round(starSc.row),
            '*',
            starFg,
            VGA.BLACK,
            innerX,
            innerY,
            innerX + innerW,
            innerY + innerH
          );
        }

        this.pickables.push({
          target: { type: 'star', star },
          col: Math.round(starSc.col),
          row: Math.round(starSc.row),
          radiusCols: Math.max(1.5, starRadCols),
          priority: isSelectedStar ? 10 : 8,
        });

        if (this.showLabels && centerInViewport(starSc.col, starSc.row)) {
          deferredLabels.push({
            col: Math.round(starSc.col) + Math.max(2, Math.round(starRadCols) + 1),
            row: Math.round(starSc.row),
            text: star.name,
            fg: isSelectedStar ? VGA.WHITE : starFg,
            prio: isSelectedStar ? 1000 : 50,
          });
        }
      }
    }

    // Companion stars in binary/multiple systems & S-stars around black holes
    if (star.companions) {
      for (const comp of star.companions) {
        const csv = computeOrbitalState(comp.orbit, starMass + (comp.massKg ?? 0), this.daysSinceJ2000);
        const csc = worldToScreen(csv.x, csv.y);
        const cr = (comp.radiusM ?? 3e8) / this.metersPerCell;
        if (!intersectsViewport(csc.col, csc.row, Math.max(1.5, cr))) continue;
        const cfg = spectralColor(comp.spectralLetter);
        const isSelComp = this.selected?.type === 'companion' && this.selected.companion.id === comp.id;
        if (cr >= 1.2) {
          renderBodyDiscAndRings(
            buf,
            this.surfaceCache,
            {
              id: comp.id,
              name: comp.name,
              kind: 'star',
              provenance: star.provenance,
              radiusM: comp.radiusM ?? 3e8,
              rotationPeriodHr: 600,
              axialTiltDeg: 5,
              tidalLocked: false,
              albedo: 1,
              teqK: comp.teffK ?? 5000,
              hasAtmosphere: false,
              atmospherePressureAtm: 0,
              rings: null,
              isIrregular: false,
              spectralLetter: comp.spectralLetter,
            },
            {
              cx: csc.col,
              cy: csc.row,
              radCols: cr,
              sunDirWorld: { x: 0, y: 0, z: 1 },
              daysSinceJ2000: this.daysSinceJ2000,
              clipX0: innerX,
              clipY0: innerY,
              clipX1: innerX + innerW,
              clipY1: innerY + innerH,
              flatColorMode: this.flatColorMode,
              showFeatures: false,
              showCityLights: false,
              isFocusedMoon: false,
              detailMode: this.mapDetailMode,
              terminatorMode: this.terminatorMode,
              terminatorWidthOverride: this.terminatorWidthOverride,
              cellAspectRatio: cellAspect,
            }
          );
        } else {
          buf.putClipped(Math.round(csc.col), Math.round(csc.row), '*', cfg, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        }
        this.pickables.push({
          target: { type: 'companion', star, companion: comp },
          col: Math.round(csc.col),
          row: Math.round(csc.row),
          radiusCols: Math.max(1.5, cr),
          priority: isSelComp ? 10 : 7,
        });
        if (this.showLabels && centerInViewport(csc.col, csc.row)) {
          deferredLabels.push({
            col: Math.round(csc.col) + Math.max(2, Math.round(cr) + 1),
            row: Math.round(csc.row),
            text: comp.name,
            fg: isSelComp ? VGA.WHITE : cfg,
            prio: isSelComp ? 1000 : 35,
          });
        }
      }
    }

    // 5. Planets & Moons
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    for (const p of planets) {
      const sv = this.getPlanetPosMeters(star, p);
      const sc = worldToScreen(sv.x, sv.y);
      const speedCells = (Math.hypot(sv.vx, sv.vy) * spdScale) / this.metersPerCell;
      if (speedCells > 6 && Math.hypot(sc.col - centerCol, sc.row - centerRow) < innerW) {
        this.blurWarning = true;
      }

      const pRadCols = (p.radiusM ?? 6.371e6) / this.metersPerCell;
      const ringOuterCols = p.rings ? p.rings.outerRadiusM / this.metersPerCell : 0;
      const maxVisualCols = Math.max(1.5, pRadCols, ringOuterCols);
      const pOnScreen = intersectsViewport(sc.col, sc.row, maxVisualCols);
      const pFg = planetColor(p.kind);
      const isSelectedP = this.selected?.type === 'planet' && this.selected.planet.id === p.id;
      const isParentOfSelectedMoon = this.selected?.type === 'moon' && this.selected.planet.id === p.id;

      const sunDistM = Math.hypot(sv.x, sv.y, sv.z);
      const sunDirWorld =
        sunDistM > 1
          ? { x: -sv.x / sunDistM, y: -sv.y / sunDistM, z: -sv.z / sunDistM }
          : { x: 1, y: 0, z: 0 };

      if (pOnScreen) {
        if (pRadCols >= 1.2 || (p.rings !== null && ringOuterCols >= 1.6 && pRadCols >= 0.7)) {
          const pDesc = descriptorFromPlanet(p, star.luminosityW ?? SOLAR_LUM_W);
          const moonShadows =
            pRadCols >= 4.0 && p.moons.length > 0
              ? buildPlanetMoonShadowSpheres(p, sv, this.daysSinceJ2000)
              : undefined;
          renderBodyDiscAndRings(buf, this.surfaceCache, pDesc, {
            cx: sc.col,
            cy: sc.row,
            radCols: Math.max(0.85, pRadCols),
            sunDirWorld,
            daysSinceJ2000: this.daysSinceJ2000,
            clipX0: innerX,
            clipY0: innerY,
            clipX1: innerX + innerW,
            clipY1: innerY + innerH,
            flatColorMode: this.flatColorMode,
            showFeatures: this.showSurfaceFeatures && (isSelectedP || pRadCols >= 12),
            showCityLights: this.showCityLights,
            isFocusedMoon: false,
            moonShadows,
            detailMode: this.mapDetailMode,
            terminatorMode: this.terminatorMode,
            terminatorWidthOverride: this.terminatorWidthOverride,
            cellAspectRatio: cellAspect,
            siteMarkers: pRadCols >= 3.0 ? this.getDiscSiteMarkers(p.id, false) : undefined,
          });
        } else {
          const glyph =
            p.kind === 'gas giant' || p.kind === 'hot Jupiter'
              ? 'O'
              : p.kind === 'ice giant' || p.kind === 'mini-Neptune'
                ? '0'
                : p.kind === 'comet'
                  ? '*'
                  : p.kind === 'dwarf planet' || p.kind === 'asteroid'
                    ? '.'
                    : 'o';
          buf.putClipped(
            Math.round(sc.col),
            Math.round(sc.row),
            glyph,
            this.flatColorMode ? pFg : pFg,
            VGA.BLACK,
            innerX,
            innerY,
            innerX + innerW,
            innerY + innerH
          );
        }

        this.pickables.push({
          target: { type: 'planet', star, planet: p },
          col: Math.round(sc.col),
          row: Math.round(sc.row),
          radiusCols: Math.max(1.5, pRadCols),
          priority: isSelectedP ? 10 : 6,
        });

        if (this.showLabels && centerInViewport(sc.col, sc.row)) {
          deferredLabels.push({
            col: Math.round(sc.col) + Math.max(2, Math.round(maxVisualCols) + 1),
            row: Math.round(sc.row),
            text: p.name,
            fg: isSelectedP ? VGA.WHITE : pFg,
            prio: isSelectedP ? 1000 : isParentOfSelectedMoon ? 200 : 20,
          });
        }
      }

      // Moons (drawn when planet's Hill/moon orbits >= 1.3 cells, in PLANET scale, or when selected)
      const pMass = p.massKg ?? 1e24;
      const checkMoonParent = pOnScreen || isParentOfSelectedMoon || scale === 'PLANET';
      if (!checkMoonParent) continue;

      for (const m of p.moons) {
        const isSelMoon = this.selected?.type === 'moon' && this.selected.moon.id === m.id;
        const mOrbitCols = m.orbit.aM / this.metersPerCell;
        if (mOrbitCols < 1.3 && scale !== 'PLANET' && !isSelMoon) continue;

        if (this.showOrbits && mOrbitCols >= 2.0 && mOrbitCols < 600) {
          buf.drawOrbitCircle(
            sc.col,
            sc.row,
            mOrbitCols,
            '.',
            isSelMoon ? VGA.BRIGHT_CYAN : VGA.DARK_GRAY,
            innerX,
            innerY,
            innerX + innerW,
            innerY + innerH,
            isSelMoon ? 1 : 2
          );
        }

        const msv = computeOrbitalState(m.orbit, pMass, this.daysSinceJ2000);
        const msc = worldToScreen(sv.x + msv.x, sv.y + msv.y);
        const mRadCols = (m.radiusM ?? 1e6) / this.metersPerCell;
        if (!intersectsViewport(msc.col, msc.row, Math.max(1.5, mRadCols))) continue;

        // Simple 3D occlusion check: skip moon marker/disc when behind parent planet disc
        if (pRadCols >= 2.0 && mRadCols < pRadCols) {
          const camDepthM = -0.954 * msv.y + 0.30 * msv.z;
          const distFromParentCols = Math.hypot(msc.col - sc.col, (msc.row - sc.row) * cellAspect);
          if (camDepthM < 0 && distFromParentCols + mRadCols < pRadCols * 0.96) {
            continue;
          }
        }

        if (mRadCols >= 1.2) {
          const mDesc = descriptorFromMoon(m, p, star.luminosityW ?? SOLAR_LUM_W);
          const msx = -(sv.x + msv.x);
          const msy = -(sv.y + msv.y);
          const msz = -(sv.z + msv.z);
          const msLen = Math.hypot(msx, msy, msz) || 1;
          const mSunDir = { x: msx / msLen, y: msy / msLen, z: msz / msLen };
          const pDistLen = Math.hypot(msv.x, msv.y, msv.z) || 1;
          const parentDirWorld = {
            x: -msv.x / pDistLen,
            y: -msv.y / pDistLen,
            z: -msv.z / pDistLen,
          };
          const isFocusedMoon =
            isSelMoon && Math.hypot(msc.col - centerCol, msc.row - centerRow) < innerW * 0.45;
          const mRadM = Math.max(1, m.radiusM ?? 1e6);
          const parentShadow =
            mRadCols >= 2.5
              ? {
                  x: -msv.x / mRadM,
                  y: -msv.y / mRadM,
                  z: -msv.z / mRadM,
                  radiusNorm: (p.radiusM ?? 6.371e6) / mRadM,
                }
              : null;

          renderBodyDiscAndRings(buf, this.surfaceCache, mDesc, {
            cx: msc.col,
            cy: msc.row,
            radCols: mRadCols,
            sunDirWorld: mSunDir,
            daysSinceJ2000: this.daysSinceJ2000,
            clipX0: innerX,
            clipY0: innerY,
            clipX1: innerX + innerW,
            clipY1: innerY + innerH,
            flatColorMode: this.flatColorMode,
            showFeatures: this.showSurfaceFeatures && (isSelMoon || mRadCols >= 10),
            showCityLights: false,
            isFocusedMoon,
            parentDirWorld,
            parentShadow,
            detailMode: this.mapDetailMode,
            terminatorMode: this.terminatorMode,
            terminatorWidthOverride: this.terminatorWidthOverride,
            cellAspectRatio: cellAspect,
            siteMarkers: mRadCols >= 3.0 ? this.getDiscSiteMarkers(m.id, false) : undefined,
          });
        } else {
          buf.putClipped(
            Math.round(msc.col),
            Math.round(msc.row),
            '·',
            VGA.WHITE,
            VGA.BLACK,
            innerX,
            innerY,
            innerX + innerW,
            innerY + innerH
          );
        }

        this.pickables.push({
          target: { type: 'moon', star, planet: p, moon: m },
          col: Math.round(msc.col),
          row: Math.round(msc.row),
          radiusCols: Math.max(1.4, mRadCols),
          priority: isSelMoon ? 11 : 7,
        });

        if (
          this.showLabels &&
          (scale === 'PLANET' || mOrbitCols >= 5 || isSelMoon) &&
          centerInViewport(msc.col, msc.row)
        ) {
          deferredLabels.push({
            col: Math.round(msc.col) + Math.max(2, Math.round(mRadCols) + 1),
            row: Math.round(msc.row),
            text: m.name,
            fg: isSelMoon ? VGA.WHITE : VGA.LIGHT_GRAY,
            prio: isSelMoon ? 1100 : 15,
          });
        }
      }
    }

    // Place labels in strict priority order (selected body first!) with 1-cell halo margin
    deferredLabels.sort((a, b) => b.prio - a.prio);
    for (const lb of deferredLabels) {
      placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, innerX + innerW, innerY + innerH);
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private drawSelectionBracketsOnMap(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>
  ): void {
    if (!this.selected) return;
    const { innerX, innerY, innerW, innerH } = rects;

    // Locate selected pickable
    let scCol: number | null = null;
    let scRow: number | null = null;
    let labelText = '';
    let rad = 1;

    for (const p of this.pickables) {
      if (
        (this.selected.type === 'star' && p.target.type === 'star' && p.target.star.id === this.selected.star.id) ||
        (this.selected.type === 'planet' && p.target.type === 'planet' && p.target.planet.id === this.selected.planet.id) ||
        (this.selected.type === 'moon' && p.target.type === 'moon' && p.target.moon.id === this.selected.moon.id) ||
        (this.selected.type === 'companion' &&
          p.target.type === 'companion' &&
          p.target.companion.id === this.selected.companion.id) ||
        (this.selected.type === 'region' && p.target.type === 'region' && p.target.region.id === this.selected.region.id)
      ) {
        scCol = p.col;
        scRow = p.row;
        rad = Math.max(1, Math.round(p.radiusCols));
        break;
      }
    }

    if (scCol === null || scRow === null) return;

    if (this.selected.type === 'star') labelText = this.selected.star.name;
    else if (this.selected.type === 'planet') labelText = this.selected.planet.name;
    else if (this.selected.type === 'moon') labelText = this.selected.moon.name;
    else if (this.selected.type === 'companion') labelText = this.selected.companion.name;
    else labelText = this.selected.region.name;

    const blink = Math.floor(this.clock * 3.0) % 2 === 0;
    const brkFg = blink ? VGA.BRIGHT_GREEN : VGA.GREEN;

    const bracketsFit =
      rad <= 22 &&
      scCol - rad >= innerX &&
      scCol + rad < innerX + innerW &&
      scRow >= innerY &&
      scRow < innerY + innerH;

    if (bracketsFit) {
      buf.putClipped(scCol - rad, scRow, '[', brkFg, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      buf.putClipped(scCol + rad, scRow, ']', brkFg, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);

      if (this.following) {
        buf.putClipped(scCol + rad + 1, scRow - 1, 'F', VGA.YELLOW, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
      }

      if (scRow - 2 >= innerY && scCol + rad + 3 + labelText.length < innerX + innerW) {
        buf.drawLine(scCol + rad, scRow - 1, scCol + rad + 2, scRow - 2, '/', VGA.BRIGHT_GREEN, innerX, innerY, innerX + innerW, innerY + innerH);
        buf.text(scCol + rad + 3, scRow - 2, labelText, VGA.WHITE, VGA.BLACK, innerX + innerW - (scCol + rad + 3));
      }
    } else {
      // Deep-zoom HUD badge (below minimap if open) so brackets never cut across a giant disc
      const badgeY = this.showMinimap ? innerY + 10 : innerY + 1;
      const badge = `[SEL: ${labelText}${this.following ? ' (F)' : ''}]`;
      if (badgeY < innerY + innerH - 2) {
        buf.text(innerX + 1, badgeY, badge, brkFg, VGA.BLACK, innerW - 2);
      }
    }
  }

  // ============================================================================
  // 3D VIEW RENDERERS (ONLY ACTIVE WHEN [V] 3D VIEW IS ON OR ANIMATING)
  // ============================================================================

  private renderGalaxyField3DView(
    buf: AsciiCellBuffer,
    db: AsciiDepthBuffer,
    rects: ReturnType<typeof computeLayout>,
    scale: ScaleLevel,
    cam: Camera3DState
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;
    const x1 = innerX + innerW;
    const y1 = innerY + innerH;
    const camLy = this.getCameraGalacticLy();
    const isProj = this.layerMode === 'PROJECTION';

    const dtSec = this.daysSinceJ2000 * DAY_SEC;
    const omegaSun = -(GALAXY_CONFIG.sunOrbitalSpeedKms * 1000) / (GALAXY_CONFIG.sunDistanceFromCoreLy * LY_M);
    const galRot = omegaSun * dtSec;
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    if (Math.abs((omegaSun * spdScale * GALAXY_CONFIG.sunDistanceFromCoreLy * LY_M) / this.metersPerCell) > 6) {
      this.blurWarning = true;
    }

    // 1. Ray-march cached 64x64x32 Milky Way 3D density grid
    const grid = this.galaxyGridCache.getGrid(this.seed, this.totalStarsBillion);
    const halfRes = this.rightDragActive || this.raymarchHalfResTimer > 0;
    this.lastRaymarchStats = raymarchGalaxy3D(
      db,
      grid,
      cam,
      { x: camLy.xLy, y: camLy.yLy, z: camLy.zLy },
      galRot,
      this.layerMode,
      this.slabCenterZLy,
      this.slabHalfThickLy,
      halfRes,
      innerX,
      innerY,
      x1,
      y1,
      this.mapDetailMode
    );

    // 2. Faint ROUND dotted concentric reference rings on galactic midplane z = 0 (every 10,000 ly)
    renderGalacticRings3D(
      db,
      cam,
      [10_000, 20_000, 30_000, 40_000, 50_000],
      -camLy.zLy,
      camLy.xLy,
      camLy.yLy,
      innerX,
      innerY,
      x1,
      y1
    );

    // 3. Debug [F9] 3D density grid bounding box (default OFF; proves box is outside visible galaxy)
    if (this.showGridBox3D) {
      renderGridBoundingBox3D(
        db,
        cam,
        -camLy.xLy,
        -camLy.yLy,
        -camLy.zLy,
        GRID_HALF_XY_LY,
        GRID_HALF_Z_LY,
        innerX,
        innerY,
        x1,
        y1
      );
    }

    const labels: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];

    // 4. Projected galactic regions (Core, Arms, Nebulae, Clusters)
    for (const reg of this.regions) {
      if (reg.kind === 'arm' && scale !== 'GALAXY') continue;
      const inRegSlab =
        isProj ||
        reg.kind === 'arm' ||
        Math.abs(reg.zLy - this.slabCenterZLy) <= this.slabHalfThickLy + reg.radiusLy;
      if (!inRegSlab && this.layerMode === 'SLICE') continue;

      const rx = reg.xLy * Math.cos(galRot) - reg.yLy * Math.sin(galRot);
      const ry = reg.xLy * Math.sin(galRot) + reg.yLy * Math.cos(galRot);
      const proj = projectRelative3D(cam, rx - camLy.xLy, ry - camLy.yLy, reg.zLy - camLy.zLy);
      if (!proj.visible) continue;
      const col = Math.round(proj.col);
      const row = Math.round(proj.row);
      if (col < innerX || col >= x1 || row < innerY || row >= y1) continue;

      if (this.showDropLines && inRegSlab && Math.abs(reg.zLy) > 120) {
        renderDropLine3D(db, cam, rx - camLy.xLy, ry - camLy.yLy, reg.zLy - camLy.zLy, -camLy.zLy, reg.color, innerX, innerY, x1, y1);
      }

      if (reg.kind === 'cluster' || reg.kind === 'nebula') {
        const glyph = !inRegSlab ? '·' : reg.kind === 'cluster' ? '☼' : '▒';
        const fg = !inRegSlab ? VGA.DARK_GRAY : reg.zLy < 0 ? dimVgaColor(reg.color, 1) : reg.color;
        db.put3D(col, row, proj.depth + 2.0, glyph, fg, VGA.BLACK, innerX, innerY, x1, y1);
      }

      if (this.showLabels && (reg.kind === 'core' || reg.kind === 'arm' || scale === 'ARM')) {
        labels.push({
          col: col + 2,
          row,
          text: reg.name,
          fg: reg.color,
          prio: (reg.kind === 'core' ? 100 : 40) + proj.depth * 0.05,
        });
      }

      this.pickables.push({
        target: { type: 'region', region: reg },
        col,
        row,
        radiusCols: 2.5,
        priority: reg.kind === 'core' ? 5 : 2,
        depth: proj.depth,
      });
    }

    // 5. Mark Sgr A* and Sol [+] in 3D
    const sgrA = this.catalog.byId.get('star_sgra');
    if (sgrA) {
      const p = projectRelative3D(cam, -camLy.xLy, -camLy.yLy, -camLy.zLy);
      if (p.visible) {
        const col = Math.round(p.col);
        const row = Math.round(p.row);
        if (col >= innerX && col < x1 && row >= innerY && row < y1) {
          db.put3D(col, row, p.depth + 3.0, '@', VGA.BRIGHT_MAGENTA, VGA.BLACK, innerX, innerY, x1, y1);
          this.pickables.push({ target: { type: 'star', star: sgrA }, col, row, radiusCols: 2, priority: 6, depth: p.depth });
        }
      }
    }

    const sol = this.catalog.byId.get('star_sol');
    if (sol) {
      const ev = evolveGalacticStarPosition(sol, this.daysSinceJ2000);
      const p = projectRelative3D(cam, ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy);
      if (p.visible) {
        const col = Math.round(p.col);
        const row = Math.round(p.row);
        if (col >= innerX + 1 && col < x1 - 1 && row >= innerY && row < y1) {
          if (this.showDropLines && Math.abs(ev.zLy) > 20) {
            renderDropLine3D(db, cam, ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy, -camLy.zLy, VGA.BRIGHT_GREEN, innerX, innerY, x1, y1);
          }
          db.put3D(col - 1, row, p.depth + 4.0, '[', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
          db.put3D(col, row, p.depth + 4.0, '+', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
          db.put3D(col + 1, row, p.depth + 4.0, ']', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
          if (this.showLabels) {
            labels.push({ col: col + 3, row, text: 'SOL', fg: VGA.BRIGHT_GREEN, prio: 500 });
          }
          this.pickables.push({ target: { type: 'star', star: sol }, col, row, radiusCols: 2.5, priority: 10, depth: p.depth });
        }
      }
    }

    // 6. Bright real stars overlay in ARM scale
    if (scale === 'ARM') {
      const nearbyRankById = new Map<string, number>();
      for (const ne of this.nearbyEntries) nearbyRankById.set(ne.star.id, ne.rank);

      for (const s of this.catalog.stars) {
        if (s.isExtragalactic) continue;
        const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
        const inSlab = isProj || Math.abs(ev.zLy - this.slabCenterZLy) <= this.slabHalfThickLy;
        if (!inSlab && this.layerMode === 'SLICE') continue;

        const proj = projectRelative3D(cam, ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy);
        if (!proj.visible) continue;
        const col = Math.round(proj.col);
        const row = Math.round(proj.row);
        if (col < innerX || col >= x1 || row < innerY || row >= y1) continue;

        const isBh = isBlackHoleRecord(s);
        const baseFg = !inSlab ? VGA.DARK_GRAY : isBh ? VGA.WHITE : spectralColor(s.spectralLetter);
        const baseGlyph = !inSlab ? '·' : isBh ? '@' : s.absMag != null && s.absMag < -2 ? 'O' : '*';
        const dimmed = applyDepthDimming(baseFg, baseGlyph, proj.depth, innerW * 0.55);
        const fg = ev.zLy < 0 && dimmed.fg !== VGA.DARK_GRAY ? dimVgaColor(dimmed.fg, 1) : dimmed.fg;

        db.put3D(col, row, proj.depth + 2.5, dimmed.glyph, fg, VGA.BLACK, innerX, innerY, x1, y1);
        if (inSlab && isBh) {
          db.put3D(col - 1, row, proj.depth + 2.4, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
          db.put3D(col + 1, row, proj.depth + 2.4, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
        }
        this.starsDrawn++;
        if (inSlab) {
          this.pickables.push({ target: { type: 'star', star: s }, col, row, radiusCols: 1.8, priority: 4, depth: proj.depth });
          if (this.showDropLines && Math.abs(ev.zLy) > 60) {
            renderDropLine3D(db, cam, ev.xLy - camLy.xLy, ev.yLy - camLy.yLy, ev.zLy - camLy.zLy, -camLy.zLy, fg, innerX, innerY, x1, y1);
          }
        }
        const rank = nearbyRankById.get(s.id);
        if (rank !== undefined && this.nearbyHoverIdx >= 0 && this.nearbyEntries[this.nearbyHoverIdx]?.star.id === s.id) {
          buf.putClipped(col - 1, row, '<', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
          buf.putClipped(col + 1, row, '>', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
        }
      }
    }

    labels.sort((a, b) => b.prio - a.prio);
    let placedLabels = 0;
    for (const lb of labels) {
      if (placedLabels >= GALAXY_CONFIG.maxLabelsOnMap) break;
      if (placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, x1, y1)) {
        placedLabels++;
      }
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private renderNeighbourhood3DView(
    buf: AsciiCellBuffer,
    db: AsciiDepthBuffer,
    rects: ReturnType<typeof computeLayout>,
    cam: Camera3DState
  ): void {
    const { innerX, innerY, innerW, innerH } = rects;
    const x1 = innerX + innerW;
    const y1 = innerY + innerH;
    const camLy = this.getCameraGalacticLy();
    const lyPerCol = this.metersPerCell / LY_M;
    const viewWidthLy = innerW * lyPerCol;

    const groundZLy = Math.abs(camLy.zLy) <= viewWidthLy * 0.65 ? 0 : this.slabCenterZLy;
    const gridStepLy = viewWidthLy > 400 ? 100 : viewWidthLy > 80 ? 20 : viewWidthLy > 20 ? 5 : 1;
    renderGroundGrid3D(db, cam, gridStepLy, 3, groundZLy - camLy.zLy, camLy.xLy, camLy.yLy, innerX, innerY, x1, y1);

    if (this.layerMode === 'SLICE' || this.layerMode === 'SLICE_GHOST') {
      renderSlabBox3D(
        db,
        cam,
        viewWidthLy * 0.42,
        this.slabCenterZLy - this.slabHalfThickLy - camLy.zLy,
        this.slabCenterZLy + this.slabHalfThickLy - camLy.zLy,
        innerX,
        innerY,
        x1,
        y1
      );
    }

    const tierLy = viewWidthLy <= 85 ? 4 : viewWidthLy <= 420 ? 16 : 64;
    const halfVolLy = viewWidthLy * 0.72;
    const zSpan =
      this.layerMode === 'PROJECTION'
        ? Math.max(halfVolLy, 4500)
        : this.layerMode === 'SLICE_GHOST'
          ? Math.max(halfVolLy, Math.min(4000, this.slabHalfThickLy * 2.5 + 150))
          : Math.min(halfVolLy + this.slabHalfThickLy, this.slabHalfThickLy);

    const cx0 = Math.floor((camLy.xLy - halfVolLy) / tierLy);
    const cx1 = Math.floor((camLy.xLy + halfVolLy) / tierLy);
    const cy0 = Math.floor((camLy.yLy - halfVolLy) / tierLy);
    const cy1 = Math.floor((camLy.yLy + halfVolLy) / tierLy);
    const midCz = Math.floor((this.layerMode === 'SLICE' ? this.slabCenterZLy : camLy.zLy) / tierLy);
    const czSpanCells = this.layerMode === 'SLICE' ? Math.max(1, Math.ceil(this.slabHalfThickLy / tierLy)) : 2;
    let cz0 = Math.max(Math.floor((this.slabCenterZLy - zSpan) / tierLy), midCz - czSpanCells);
    let cz1 = Math.min(Math.floor((this.slabCenterZLy + zSpan) / tierLy), midCz + czSpanCells);
    if (cz0 > cz1) {
      cz0 = midCz - 1;
      cz1 = midCz + 1;
    }

    interface StarCand {
      star: StarRecord;
      dx: number;
      dy: number;
      dz: number;
      zLy: number;
      col: number;
      row: number;
      depth: number;
      inSlab: boolean;
      isReal: boolean;
      speedCells: number;
    }

    const seenIds = new Set<string>();
    const drawnStars: StarCand[] = [];
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    const days = this.daysSinceJ2000;
    const nearEpoch = Math.abs(days) < 1e-4;
    const linearEpoch = !nearEpoch && Math.abs(days) < 365250;
    const dtLyPerKms = linearEpoch ? (days * DAY_SEC * 1000) / LY_M : 0;
    let totalInSlabSeen = 0;

    const considerStar = (
      s: StarRecord,
      xLy: number,
      yLy: number,
      zLy: number,
      vxKms: number,
      vyKms: number,
      isReal: boolean
    ): void => {
      const dzSlab = Math.abs(zLy - this.slabCenterZLy);
      const inSlab = this.layerMode === 'PROJECTION' || dzSlab <= this.slabHalfThickLy;
      if (!inSlab && this.layerMode === 'SLICE') return;
      if (!inSlab && dzSlab > zSpan) return;

      const dx = xLy - camLy.xLy;
      const dy = yLy - camLy.yLy;
      const dz = zLy - camLy.zLy;
      const proj = projectRelative3D(cam, dx, dy, dz);
      if (!proj.visible) return;
      const col = Math.round(proj.col);
      const row = Math.round(proj.row);
      if (col < innerX || col >= x1 || row < innerY || row >= y1) return;

      const spdCells = spdScale === 0 ? 0 : (Math.hypot(vxKms, vyKms) * 1000 * spdScale) / this.metersPerCell;
      if (spdCells > 6) this.blurWarning = true;
      if (inSlab) totalInSlabSeen++;

      if (drawnStars.length < GALAXY_CONFIG.maxDrawnStarsPerFrame || isReal) {
        drawnStars.push({
          star: s,
          dx,
          dy,
          dz,
          zLy,
          col,
          row,
          depth: proj.depth,
          inSlab,
          isReal,
          speedCells: spdCells,
        });
      }
    };

    for (const s of this.catalog.stars) {
      if (s.isExtragalactic) continue;
      let xLy = s.xLy;
      let yLy = s.yLy;
      let zLy = s.zLy;
      let vxKms = s.vxKms;
      let vyKms = s.vyKms;
      if (linearEpoch && !s.isSgrAStar) {
        xLy += vxKms * dtLyPerKms;
        yLy += vyKms * dtLyPerKms;
        zLy += s.vzKms * dtLyPerKms;
      } else if (!nearEpoch) {
        const ev = evolveGalacticStarPosition(s, days);
        xLy = ev.xLy;
        yLy = ev.yLy;
        zLy = ev.zLy;
        vxKms = ev.vxKms;
        vyKms = ev.vyKms;
      }
      seenIds.add(s.id);
      considerStar(s, xLy, yLy, zLy, vxKms, vyKms, true);
    }
    for (const s of this.clusterImbhs) {
      let xLy = s.xLy;
      let yLy = s.yLy;
      let zLy = s.zLy;
      let vxKms = s.vxKms;
      let vyKms = s.vyKms;
      if (!nearEpoch) {
        const ev = evolveGalacticStarPosition(s, days);
        xLy = ev.xLy;
        yLy = ev.yLy;
        zLy = ev.zLy;
        vxKms = ev.vxKms;
        vyKms = ev.vyKms;
      }
      seenIds.add(s.id);
      considerStar(s, xLy, yLy, zLy, vxKms, vyKms, true);
    }

    const cells: { cx: number; cy: number; cz: number; dist: number }[] = [];
    const midCx = Math.floor(camLy.xLy / tierLy);
    const midCy = Math.floor(camLy.yLy / tierLy);
    for (let cz = cz0; cz <= cz1; cz++) {
      const dzc = cz - midCz;
      for (let cy = cy0; cy <= cy1; cy++) {
        const dyc = cy - midCy;
        for (let cx = cx0; cx <= cx1; cx++) {
          const dxc = cx - midCx;
          cells.push({ cx, cy, cz, dist: dxc * dxc + dyc * dyc + dzc * dzc * 4 });
        }
      }
    }
    cells.sort((a, b) => a.dist - b.dist);

    let pendingCells = 0;
    const queryLimit = Math.min(cells.length, 700);
    for (let i = 0; i < queryLimit; i++) {
      const cell = cells[i]!;
      const realCount = this.catalog.countRealStarsInCell(tierLy, cell.cx, cell.cy, cell.cz);
      const res = this.starCache.getProgressive(
        this.seed,
        this.totalStarsBillion,
        tierLy,
        cell.cx,
        cell.cy,
        cell.cz,
        realCount
      );
      if (res.pending) pendingCells++;
      for (let j = 0; j < res.stars.length; j++) {
        const s = res.stars[j]!;
        if (seenIds.has(s.id)) continue;
        let xLy = s.xLy;
        let yLy = s.yLy;
        let zLy = s.zLy;
        let vxKms = s.vxKms;
        let vyKms = s.vyKms;
        if (linearEpoch && !s.isSgrAStar) {
          xLy += vxKms * dtLyPerKms;
          yLy += vyKms * dtLyPerKms;
          zLy += s.vzKms * dtLyPerKms;
        } else if (!nearEpoch) {
          const ev = evolveGalacticStarPosition(s, days);
          xLy = ev.xLy;
          yLy = ev.yLy;
          zLy = ev.zLy;
          vxKms = ev.vxKms;
          vyKms = ev.vyKms;
        }
        considerStar(s, xLy, yLy, zLy, vxKms, vyKms, false);
      }
    }

    if (totalInSlabSeen > GALAXY_CONFIG.maxDrawnStarsPerFrame) {
      this.starsHidden = totalInSlabSeen - GALAXY_CONFIG.maxDrawnStarsPerFrame;
    }

    const nearbyRankById = new Map<string, number>();
    for (const ne of this.nearbyEntries) nearbyRankById.set(ne.star.id, ne.rank);

    const labelList: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];
    const brightScale = Math.max(0.01, Math.pow(viewWidthLy / 40, 1.5));
    let dropLinesDrawn = 0;

    for (const c of drawnStars) {
      if (!c.inSlab) {
        if (db.put3D(c.col, c.row, c.depth, '·', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1)) {
          this.starsDrawn++;
        }
        continue;
      }

      const isBh = isBlackHoleRecord(c.star);
      const lumSol = (c.star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
      const appBrightness = lumSol / brightScale;
      let glyph = '.';
      if (isBh) glyph = '@';
      else if (c.star.spectralLetter === 'D') glyph = 'o';
      else if (c.star.spectralLetter === 'RG' || appBrightness > 18) glyph = 'O';
      else if (appBrightness > 2.2 || c.star.provenance === 'REAL') glyph = '*';
      else if (appBrightness > 0.25) glyph = '+';

      const baseFg = isBh ? VGA.WHITE : spectralColor(c.star.spectralLetter);
      const dimmed = isBh
        ? { fg: VGA.WHITE, glyph: '@' }
        : applyDepthDimming(baseFg, glyph, c.depth, innerW * 0.55);
      const fg =
        !isBh && c.zLy < groundZLy - 0.5 && dimmed.fg !== VGA.DARK_GRAY ? dimVgaColor(dimmed.fg, 1) : dimmed.fg;

      if (db.put3D(c.col, c.row, c.depth, dimmed.glyph, fg, VGA.BLACK, innerX, innerY, x1, y1)) {
        this.starsDrawn++;
      }
      if (isBh) {
        db.put3D(c.col - 1, c.row, c.depth - 0.02, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
        db.put3D(c.col + 1, c.row, c.depth - 0.02, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
      }

      const rank = nearbyRankById.get(c.star.id);
      const isSel =
        this.selected &&
        (this.selected.type === 'star' ||
          this.selected.type === 'planet' ||
          this.selected.type === 'moon' ||
          this.selected.type === 'companion') &&
        this.selected.star.id === c.star.id;

      if (this.showDropLines && (isSel || isBh || c.isReal || rank !== undefined || dropLinesDrawn < 24)) {
        renderDropLine3D(db, cam, c.dx, c.dy, c.dz, groundZLy - camLy.zLy, baseFg, innerX, innerY, x1, y1);
        dropLinesDrawn++;
      }

      if (!isBh && c.star.multiplicity > 1 && viewWidthLy < 25) {
        db.put3D(c.col + 1, c.row, c.depth - 0.05, '.', fg, VGA.BLACK, innerX, innerY, x1, y1);
      }

      if (rank !== undefined) {
        const isHoveredNb =
          this.nearbyHoverIdx >= 0 && this.nearbyEntries[this.nearbyHoverIdx]?.star.id === c.star.id;
        if (isHoveredNb) {
          buf.putClipped(c.col - 1, c.row, '<', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
          buf.putClipped(c.col + 1, c.row, '>', VGA.BRIGHT_GREEN, VGA.BLACK, innerX, innerY, x1, y1);
        } else if (!this.showLabels) {
          const rankBadge = rank <= 9 ? String(rank) : String.fromCharCode(65 + rank - 10);
          buf.putClipped(c.col + 1, c.row, rankBadge, VGA.BRIGHT_CYAN, VGA.BLACK, innerX, innerY, x1, y1);
        }
      }

      this.pickables.push({
        target: { type: 'star', star: c.star },
        col: c.col,
        row: c.row,
        radiusCols: isBh ? 2.0 : 1.5,
        priority: c.isReal ? 5 : 1,
        depth: c.depth,
      });

      if (this.showLabels && (isSel || isBh || c.isReal || rank !== undefined)) {
        const tag = rank !== undefined ? `${rank}:${c.star.name}` : c.star.name;
        labelList.push({
          col: c.col + (isBh ? 3 : 2),
          row: c.row,
          text: tag.slice(0, 16),
          fg: isSel ? VGA.WHITE : rank !== undefined ? VGA.BRIGHT_CYAN : fg,
          prio: (isSel ? 1000 : rank !== undefined ? 60 - rank : isBh ? 25 : 10) + c.depth * 0.05,
        });
      }
    }

    labelList.sort((a, b) => b.prio - a.prio);
    let placedLabels = 0;
    for (const lb of labelList) {
      if (placedLabels >= GALAXY_CONFIG.maxLabelsOnMap) break;
      if (placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, x1, y1)) {
        placedLabels++;
      }
    }

    if (this.starsHidden > 0) {
      buf.text(innerX + 2, y1 - 2, `${this.starsHidden.toLocaleString()} fainter stars hidden, zoom in`, VGA.YELLOW, VGA.BLACK);
    } else if (pendingCells > 0) {
      buf.text(innerX + 2, y1 - 2, `Streaming ${pendingCells} cells...`, VGA.DARK_GRAY, VGA.BLACK);
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private renderSystemOrPlanet3DView(
    buf: AsciiCellBuffer,
    db: AsciiDepthBuffer,
    rects: ReturnType<typeof computeLayout>,
    scale: ScaleLevel,
    cam: Camera3DState
  ): void {
    const star = this.systemStar;
    if (!star) return;

    const { innerX, innerY, innerW, innerH } = rects;
    const x1 = innerX + innerW;
    const y1 = innerY + innerH;
    const centerCol = innerX + innerW / 2;
    const centerRow = innerY + innerH / 2;
    const cellAspect = this.getCellAspectRatio();
    const planets = this.ensureStarPlanets(star);
    const starMass = star.massKg ?? SOLAR_MASS_KG;
    const lumSol = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;

    const camBasisForDisc = {
      R: cam.basis.R,
      U: cam.basis.U,
      C: cam.basis.E,
    };

    const starRel = { x: -this.systemLocalM.x, y: -this.systemLocalM.y, z: -this.systemLocalM.z };
    const starProj = projectRelative3D(cam, starRel.x, starRel.y, starRel.z);

    const isCentralBh = isBlackHoleRecord(star);
    const bhRsM = isCentralBh ? this.getSchwarzschildRadiusM(star) : 0;
    const bhShadowDiamCells = isCentralBh ? (5.2 * bhRsM) * starProj.scale : 0;
    const bhViewSpanRs = isCentralBh ? (innerW / Math.max(1e-30, starProj.scale)) / bhRsM : Infinity;
    const renderResolvedBh3D =
      isCentralBh &&
      starProj.visible &&
      bhShadowDiamCells >= BLACK_HOLE_CONFIG.subCellDiameterThresholdCells &&
      bhViewSpanRs <= BLACK_HOLE_CONFIG.maxRenderViewportRs;

    // 1. Ecliptic ground reference grid at SYSTEM scale (skip when viewing resolved geodesic BH so it stays razor-sharp against space)
    if (scale === 'SYSTEM' && !renderResolvedBh3D) {
      const spanAu = Math.max(0.2, (this.metersPerCell * innerW) / AU_M);
      const rawStepAu = spanAu / 5;
      const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(1e-4, rawStepAu))));
      const niceAu = rawStepAu / pow10 < 1.5 ? pow10 : rawStepAu / pow10 < 3.5 ? 2 * pow10 : 5 * pow10;
      renderGroundGrid3D(
        db,
        cam,
        niceAu * AU_M,
        3,
        -this.systemLocalM.z,
        this.systemLocalM.x,
        this.systemLocalM.y,
        innerX,
        innerY,
        x1,
        y1
      );
    }

    // 2. Belts (Asteroid belt, Kuiper belt, Oort cloud in true 3D)
    if (star.belts && scale === 'SYSTEM') {
      for (const belt of star.belts) {
        const midAu = (belt.innerAu + belt.outerAu) * 0.5;
        const rCols = (midAu * AU_M) / this.metersPerCell;
        if (rCols >= 4 && rCols < 450) {
          const isOort = belt.name.toLowerCase().includes('oort') || midAu > 500;
          for (let i = 0; i < belt.countDots; i++) {
            const ang = (i * 2.399963) % (Math.PI * 2);
            const frac = ((i * 37) % 100) / 100;
            const rAu = belt.innerAu + frac * (belt.outerAu - belt.innerAu);
            const rM = rAu * AU_M;
            const zFrac = (((i * 53) % 100) / 50 - 1);
            const zM = isOort ? zFrac * rM * 0.75 : zFrac * rM * 0.06;
            const xyScale = isOort ? Math.sqrt(Math.max(0.05, 1 - zFrac * zFrac * 0.56)) : 1;
            const pt = projectRelative3D(
              cam,
              starRel.x + Math.cos(ang) * rM * xyScale,
              starRel.y + Math.sin(ang) * rM * xyScale,
              starRel.z + zM
            );
            if (!pt.visible) continue;
            const fg = pt.depth < starProj.depth - 2 ? dimVgaColor(belt.color, 1) : belt.color;
            db.put3D(pt.col, pt.row, pt.depth - 0.1, '.', fg, VGA.BLACK, innerX, innerY, x1, y1);
          }
        }
      }
    }

    // 3. Habitable Zone & Frost Line rings in 3D on z = 0 (never on black holes)
    if (this.showHabitableZone && !isCentralBh && !star.isSgrAStar && scale === 'SYSTEM') {
      const rings3d = [
        { rM: 0.95 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M, fg: VGA.GREEN, ch: '.', step: 2 },
        { rM: 1.37 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M, fg: VGA.GREEN, ch: '.', step: 2 },
        { rM: 2.7 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M, fg: VGA.CYAN, ch: ':', step: 3 },
      ];
      for (const rg of rings3d) {
        const rCols = rg.rM / this.metersPerCell;
        if (rCols < 3 || rCols > 3000) continue;
        const ptsCount = 72;
        for (let i = 0; i < ptsCount; i += rg.step) {
          const ang = (i / ptsCount) * Math.PI * 2;
          const pt = projectRelative3D(
            cam,
            starRel.x + Math.cos(ang) * rg.rM,
            starRel.y + Math.sin(ang) * rg.rM,
            starRel.z
          );
          if (!pt.visible) continue;
          const fg = pt.depth < starProj.depth ? dimVgaColor(rg.fg, 2) : rg.fg;
          db.put3D(pt.col, pt.row, pt.depth - 0.3, rg.ch, fg, VGA.BLACK, innerX, innerY, x1, y1);
        }
      }
    }

    // 4. Planet & Companion Star 3D Keplerian Orbits
    if (this.showOrbits) {
      for (const p of planets) {
        const isSelPlanet =
          (this.selected?.type === 'planet' && this.selected.planet.id === p.id) ||
          (this.selected?.type === 'moon' && this.selected.planet.id === p.id);
        const orbitCols = p.orbit.aM / this.metersPerCell;
        if (orbitCols < 2 || orbitCols > 4000) continue;

        const pts = sampleOrbitPoints(p.orbit, starMass, this.daysSinceJ2000, 96);
        const step = isSelPlanet ? 1 : 2;
        for (let i = 0; i < pts.length; i += step) {
          const pt0 = pts[i]!;
          const pt1 = pts[(i + step) % pts.length]!;
          const p0 = projectRelative3D(cam, starRel.x + pt0.x, starRel.y + pt0.y, starRel.z + pt0.z);
          const p1 = projectRelative3D(cam, starRel.x + pt1.x, starRel.y + pt1.y, starRel.z + pt1.z);
          if (!p0.visible || !p1.visible) continue;
          const midDepth = (p0.depth + p1.depth) * 0.5;
          const isBackHalf = midDepth < starProj.depth;
          const fg = isSelPlanet
            ? isBackHalf
              ? VGA.CYAN
              : VGA.BRIGHT_CYAN
            : isBackHalf
              ? VGA.DARK_GRAY
              : VGA.LIGHT_GRAY;
          const ch = isSelPlanet ? (isBackHalf ? '.' : '·') : '.';
          db.drawLine3D(p0, p1, ch, fg, innerX, innerY, x1, y1, isSelPlanet ? 1 : 2);
        }
      }
      if (star.companions) {
        for (const comp of star.companions) {
          const isSelComp = this.selected?.type === 'companion' && this.selected.companion.id === comp.id;
          const orbitCols = comp.orbit.aM / this.metersPerCell;
          if (orbitCols < 2 || orbitCols > 4000) continue;

          const pts = sampleOrbitPoints(comp.orbit, starMass + (comp.massKg ?? 0), this.daysSinceJ2000, 96);
          const step = isSelComp ? 1 : 2;
          for (let i = 0; i < pts.length; i += step) {
            const pt0 = pts[i]!;
            const pt1 = pts[(i + step) % pts.length]!;
            const p0 = projectRelative3D(cam, starRel.x + pt0.x, starRel.y + pt0.y, starRel.z + pt0.z);
            const p1 = projectRelative3D(cam, starRel.x + pt1.x, starRel.y + pt1.y, starRel.z + pt1.z);
            if (!p0.visible || !p1.visible) continue;
            const midDepth = (p0.depth + p1.depth) * 0.5;
            const isBackHalf = midDepth < starProj.depth;
            const fg = isSelComp
              ? isBackHalf
                ? VGA.CYAN
                : VGA.BRIGHT_CYAN
              : isBackHalf
                ? VGA.DARK_GRAY
                : VGA.LIGHT_GRAY;
            const ch = isSelComp ? (isBackHalf ? '.' : '·') : '.';
            db.drawLine3D(p0, p1, ch, fg, innerX, innerY, x1, y1, isSelComp ? 1 : 2);
          }
        }
      }
    }

    const intersectsViewport = (col: number, row: number, radCols: number): boolean => {
      const radRows = radCols / cellAspect;
      return col + radCols >= innerX && col - radCols < x1 && row + radRows >= innerY && row - radRows < y1;
    };
    const centerInViewport = (col: number, row: number): boolean =>
      col >= innerX && col < x1 && row >= innerY && row < y1;

    const deferredLabels: { col: number; row: number; text: string; fg: VgaColor; prio: number }[] = [];

    // 5. Central Body: Black Hole (3D Schwarzschild geodesic ray-tracer) or Star
    if (starProj.visible) {
      const isSelectedStar = this.selected?.type === 'star' && this.selected.star.id === star.id;
      const starFg = isCentralBh ? VGA.WHITE : spectralColor(star.spectralLetter);

      if (isCentralBh) {
        if (renderResolvedBh3D && intersectsViewport(starProj.col, starProj.row, Math.max(2, bhShadowDiamCells * 1.6))) {
          const isInteracting = this.rightDragActive || this.dragActive || this.view3dAnimating;
          const timeSinceInt =
            this.raymarchHalfResTimer > 0
              ? Math.max(0, BLACK_HOLE_CONFIG.halfResHoldSec - this.raymarchHalfResTimer)
              : BLACK_HOLE_CONFIG.halfResHoldSec;

          renderBlackHole(buf, this.blackHoleCache, {
            bhId: star.id,
            cols: innerW,
            rows: innerH,
            originCol: innerX,
            originRow: innerY,
            centerCol: starProj.col - innerX,
            centerRow: starProj.row - innerY,
            viewSpanRs: bhViewSpanRs,
            cellAspect,
            is3D: true,
            perspective: cam.perspective,
            focalCells: cam.focalCells,
            yawDeg: cam.yawDeg,
            pitchDeg: cam.pitchDeg,
            basisR: cam.basis.R,
            basisU: cam.basis.U,
            basisE: cam.basis.E,
            inclinationDeg: star.discInclinationDeg ?? BLACK_HOLE_CONFIG.defaultInclinationDeg,
            hasAccretionDisc: isBlackHoleAccreting(star),
            showJets: this.isBhJetsEnabledFor(star),
            flatColorMode: this.flatColorMode,
            discPhaseRad: this.discPhaseRad,
            discSteadyBlend: this.discSteadyBlend,
            isInteracting,
            timeSinceInteractionSec: timeSinceInt,
            depthBuf: { db, baseDepth: starProj.depth, unitsPerRs: bhRsM / this.metersPerCell },
            detailMode: this.mapDetailMode,
            visibilityBoost: BLACK_HOLE_CONFIG.visibilityBoost,
          });

          const pickRad = Math.max(2, Math.min(20, bhShadowDiamCells * 0.5));
          this.pickables.push({
            target: { type: 'star', star },
            col: Math.round(starProj.col),
            row: Math.round(starProj.row),
            radiusCols: pickRad,
            priority: isSelectedStar ? 10 : 8,
            depth: starProj.depth,
          });
          if (this.showLabels && centerInViewport(starProj.col, starProj.row)) {
            deferredLabels.push({
              col: Math.round(starProj.col + pickRad + 2),
              row: Math.round(starProj.row),
              text: star.name,
              fg: isSelectedStar ? VGA.WHITE : VGA.BRIGHT_MAGENTA,
              prio: isSelectedStar ? 1000 : 50,
            });
          }
        } else if (intersectsViewport(starProj.col, starProj.row, 2)) {
          const cx = Math.round(starProj.col);
          const cy = Math.round(starProj.row);
          db.put3D(cx - 1, cy, starProj.depth - 0.02, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
          db.put3D(cx, cy, starProj.depth, '@', VGA.WHITE, VGA.BLACK, innerX, innerY, x1, y1);
          db.put3D(cx + 1, cy, starProj.depth - 0.02, 'o', VGA.DARK_GRAY, VGA.BLACK, innerX, innerY, x1, y1);
          this.pickables.push({
            target: { type: 'star', star },
            col: cx,
            row: cy,
            radiusCols: 2.0,
            priority: isSelectedStar ? 10 : 8,
            depth: starProj.depth,
          });
          if (this.showLabels && centerInViewport(cx, cy)) {
            deferredLabels.push({
              col: cx + 3,
              row: cy,
              text: star.name,
              fg: isSelectedStar ? VGA.WHITE : VGA.BRIGHT_MAGENTA,
              prio: isSelectedStar ? 1000 : 50,
            });
          }
        }
      } else {
        const starRadCols = (star.radiusM ?? 6.957e8) * starProj.scale;
        if (intersectsViewport(starProj.col, starProj.row, Math.max(1.5, starRadCols))) {
          if (starRadCols >= 1.2) {
            renderBodyDiscAndRings(buf, this.surfaceCache, descriptorFromStar(star), {
              cx: starProj.col,
              cy: starProj.row,
              radCols: starRadCols,
              sunDirWorld: { x: 0, y: 0, z: 1 },
              daysSinceJ2000: this.daysSinceJ2000,
              clipX0: innerX,
              clipY0: innerY,
              clipX1: x1,
              clipY1: y1,
              flatColorMode: this.flatColorMode,
              showFeatures: false,
              showCityLights: false,
              isFocusedMoon: false,
              cameraBasis: camBasisForDisc,
              depthBuf: { db, baseDepth: starProj.depth },
              detailMode: this.mapDetailMode,
              terminatorMode: this.terminatorMode,
              terminatorWidthOverride: this.terminatorWidthOverride,
              cellAspectRatio: cellAspect,
            });
          } else {
            db.put3D(starProj.col, starProj.row, starProj.depth, '*', starFg, VGA.BLACK, innerX, innerY, x1, y1);
          }

          this.pickables.push({
            target: { type: 'star', star },
            col: Math.round(starProj.col),
            row: Math.round(starProj.row),
            radiusCols: Math.max(1.5, starRadCols),
            priority: isSelectedStar ? 10 : 8,
            depth: starProj.depth,
          });

          if (this.showLabels && centerInViewport(starProj.col, starProj.row)) {
            deferredLabels.push({
              col: Math.round(starProj.col) + Math.max(2, Math.round(starRadCols) + 1),
              row: Math.round(starProj.row),
              text: star.name,
              fg: isSelectedStar ? VGA.WHITE : starFg,
              prio: isSelectedStar ? 1000 : 50,
            });
          }
        }
      }
    }

    // Companion stars (including S2..S55 around Sgr A* and HDE 226868 around Cyg X-1)
    if (star.companions) {
      for (const comp of star.companions) {
        const csv = computeOrbitalState(comp.orbit, starMass + (comp.massKg ?? 0), this.daysSinceJ2000);
        const cProj = projectRelative3D(cam, starRel.x + csv.x, starRel.y + csv.y, starRel.z + csv.z);
        if (!cProj.visible) continue;
        const cr = (comp.radiusM ?? 3e8) * cProj.scale;
        if (!intersectsViewport(cProj.col, cProj.row, Math.max(1.5, cr))) continue;
        const cfg = spectralColor(comp.spectralLetter);
        const isSelComp = this.selected?.type === 'companion' && this.selected.companion.id === comp.id;
        if (this.showDropLines && scale === 'SYSTEM') {
          renderDropLine3D(db, cam, starRel.x + csv.x, starRel.y + csv.y, starRel.z + csv.z, starRel.z, cfg, innerX, innerY, x1, y1);
        }
        if (cr >= 1.2) {
          renderBodyDiscAndRings(
            buf,
            this.surfaceCache,
            {
              id: comp.id,
              name: comp.name,
              kind: 'star',
              provenance: star.provenance,
              radiusM: comp.radiusM ?? 3e8,
              rotationPeriodHr: 600,
              axialTiltDeg: 5,
              tidalLocked: false,
              albedo: 1,
              teqK: comp.teffK ?? 5000,
              hasAtmosphere: false,
              atmospherePressureAtm: 0,
              rings: null,
              isIrregular: false,
              spectralLetter: comp.spectralLetter,
            },
            {
              cx: cProj.col,
              cy: cProj.row,
              radCols: cr,
              sunDirWorld: { x: 0, y: 0, z: 1 },
              daysSinceJ2000: this.daysSinceJ2000,
              clipX0: innerX,
              clipY0: innerY,
              clipX1: x1,
              clipY1: y1,
              flatColorMode: this.flatColorMode,
              showFeatures: false,
              showCityLights: false,
              isFocusedMoon: false,
              cameraBasis: camBasisForDisc,
              depthBuf: { db, baseDepth: cProj.depth },
              detailMode: this.mapDetailMode,
              terminatorMode: this.terminatorMode,
              terminatorWidthOverride: this.terminatorWidthOverride,
              cellAspectRatio: cellAspect,
            }
          );
        } else {
          db.put3D(cProj.col, cProj.row, cProj.depth, '*', cfg, VGA.BLACK, innerX, innerY, x1, y1);
        }
        this.pickables.push({
          target: { type: 'companion', star, companion: comp },
          col: Math.round(cProj.col),
          row: Math.round(cProj.row),
          radiusCols: Math.max(1.5, cr),
          priority: isSelComp ? 10 : 7,
          depth: cProj.depth,
        });
        if (this.showLabels && centerInViewport(cProj.col, cProj.row)) {
          deferredLabels.push({
            col: Math.round(cProj.col) + Math.max(2, Math.round(cr) + 1),
            row: Math.round(cProj.row),
            text: comp.name,
            fg: isSelComp ? VGA.WHITE : cfg,
            prio: (isSelComp ? 1000 : 35) + cProj.depth * 0.05,
          });
        }
      }
    }

    // 6. Planets & Moons
    const spdScale = this.paused ? 0 : TIME_SPEED_STEPS[this.speedIndex]!.scale;
    for (const p of planets) {
      const sv = this.getPlanetPosMeters(star, p);
      const pRelX = starRel.x + sv.x;
      const pRelY = starRel.y + sv.y;
      const pRelZ = starRel.z + sv.z;
      const pProj = projectRelative3D(cam, pRelX, pRelY, pRelZ);
      if (!pProj.visible) continue;

      const speedCells = (Math.hypot(sv.vx, sv.vy, sv.vz) * spdScale) / this.metersPerCell;
      if (speedCells > 6 && Math.hypot(pProj.col - centerCol, pProj.row - centerRow) < innerW) {
        this.blurWarning = true;
      }

      const pRadCols = (p.radiusM ?? 6.371e6) * pProj.scale;
      const ringOuterCols = p.rings ? p.rings.outerRadiusM * pProj.scale : 0;
      const maxVisualCols = Math.max(1.5, pRadCols, ringOuterCols);
      const pOnScreen = intersectsViewport(pProj.col, pProj.row, maxVisualCols);
      const pFg = planetColor(p.kind);
      const isSelectedP = this.selected?.type === 'planet' && this.selected.planet.id === p.id;
      const isParentOfSelectedMoon = this.selected?.type === 'moon' && this.selected.planet.id === p.id;

      const sunDistM = Math.hypot(sv.x, sv.y, sv.z);
      const sunDirWorld =
        sunDistM > 1
          ? { x: -sv.x / sunDistM, y: -sv.y / sunDistM, z: -sv.z / sunDistM }
          : { x: 1, y: 0, z: 0 };

      if (pOnScreen) {
        if (this.showDropLines && scale === 'SYSTEM') {
          renderDropLine3D(db, cam, pRelX, pRelY, pRelZ, starRel.z, pFg, innerX, innerY, x1, y1);
        }

        if (pRadCols >= 1.2 || (p.rings !== null && ringOuterCols >= 1.6 && pRadCols >= 0.7)) {
          const pDesc = descriptorFromPlanet(p, star.luminosityW ?? SOLAR_LUM_W);
          const moonShadows =
            pRadCols >= 3.0 && p.moons.length > 0
              ? buildPlanetMoonShadowSpheres(p, sv, this.daysSinceJ2000)
              : undefined;
          renderBodyDiscAndRings(buf, this.surfaceCache, pDesc, {
            cx: pProj.col,
            cy: pProj.row,
            radCols: Math.max(0.85, pRadCols),
            sunDirWorld,
            daysSinceJ2000: this.daysSinceJ2000,
            clipX0: innerX,
            clipY0: innerY,
            clipX1: x1,
            clipY1: y1,
            flatColorMode: this.flatColorMode,
            showFeatures: this.showSurfaceFeatures && (isSelectedP || pRadCols >= 12),
            showCityLights: this.showCityLights,
            isFocusedMoon: false,
            moonShadows,
            cameraBasis: camBasisForDisc,
            depthBuf: { db, baseDepth: pProj.depth },
            detailMode: this.mapDetailMode,
            terminatorMode: this.terminatorMode,
            terminatorWidthOverride: this.terminatorWidthOverride,
            cellAspectRatio: cellAspect,
            siteMarkers: pRadCols >= 3.0 ? this.getDiscSiteMarkers(p.id, false) : undefined,
          });
        } else {
          const glyph =
            p.kind === 'gas giant' || p.kind === 'hot Jupiter'
              ? 'O'
              : p.kind === 'ice giant' || p.kind === 'mini-Neptune'
                ? '0'
                : p.kind === 'comet'
                  ? '*'
                  : p.kind === 'dwarf planet' || p.kind === 'asteroid'
                    ? '.'
                    : 'o';
          const markerFg = sv.z < 0 && scale === 'SYSTEM' ? dimVgaColor(pFg, 1) : pFg;
          db.put3D(pProj.col, pProj.row, pProj.depth, glyph, markerFg, VGA.BLACK, innerX, innerY, x1, y1);
        }

        this.pickables.push({
          target: { type: 'planet', star, planet: p },
          col: Math.round(pProj.col),
          row: Math.round(pProj.row),
          radiusCols: Math.max(1.5, pRadCols),
          priority: isSelectedP ? 10 : 6,
          depth: pProj.depth,
        });

        if (this.showLabels && centerInViewport(pProj.col, pProj.row)) {
          deferredLabels.push({
            col: Math.round(pProj.col) + Math.max(2, Math.round(maxVisualCols) + 1),
            row: Math.round(pProj.row),
            text: p.name,
            fg: isSelectedP ? VGA.WHITE : pFg,
            prio: (isSelectedP ? 1000 : isParentOfSelectedMoon ? 200 : 20) + pProj.depth * 0.05,
          });
        }
      }

      const pMass = p.massKg ?? 1e24;
      const checkMoonParent = pOnScreen || isParentOfSelectedMoon || scale === 'PLANET';
      if (!checkMoonParent) continue;

      for (const m of p.moons) {
        const isSelMoon = this.selected?.type === 'moon' && this.selected.moon.id === m.id;
        const mOrbitCols = m.orbit.aM * pProj.scale;
        if (mOrbitCols < 1.3 && scale !== 'PLANET' && !isSelMoon) continue;

        if (this.showOrbits && mOrbitCols >= 2.0 && mOrbitCols < 600) {
          const mPts = sampleOrbitPoints(m.orbit, pMass, this.daysSinceJ2000, 64);
          const step = isSelMoon ? 1 : 2;
          for (let i = 0; i < mPts.length; i += step) {
            const mp0 = mPts[i]!;
            const mp1 = mPts[(i + step) % mPts.length]!;
            const sc0 = projectRelative3D(cam, pRelX + mp0.x, pRelY + mp0.y, pRelZ + mp0.z);
            const sc1 = projectRelative3D(cam, pRelX + mp1.x, pRelY + mp1.y, pRelZ + mp1.z);
            if (!sc0.visible || !sc1.visible) continue;
            const isBack = (sc0.depth + sc1.depth) * 0.5 < pProj.depth;
            const orbFg = isSelMoon
              ? isBack
                ? VGA.CYAN
                : VGA.BRIGHT_CYAN
              : isBack
                ? VGA.DARK_GRAY
                : VGA.LIGHT_GRAY;
            db.drawLine3D(sc0, sc1, '.', orbFg, innerX, innerY, x1, y1, isSelMoon ? 1 : 2);
          }
        }

        const msv = computeOrbitalState(m.orbit, pMass, this.daysSinceJ2000);
        const mRelX = pRelX + msv.x;
        const mRelY = pRelY + msv.y;
        const mRelZ = pRelZ + msv.z;
        const mProj = projectRelative3D(cam, mRelX, mRelY, mRelZ);
        if (!mProj.visible) continue;
        const mRadCols = (m.radiusM ?? 1e6) * mProj.scale;
        if (!intersectsViewport(mProj.col, mProj.row, Math.max(1.5, mRadCols))) continue;

        if (this.showDropLines && scale === 'PLANET' && (isSelMoon || mOrbitCols >= 4)) {
          renderDropLine3D(db, cam, mRelX, mRelY, mRelZ, pRelZ, VGA.LIGHT_GRAY, innerX, innerY, x1, y1);
        }

        if (mRadCols >= 1.2) {
          const mDesc = descriptorFromMoon(m, p, star.luminosityW ?? SOLAR_LUM_W);
          const msx = -(sv.x + msv.x);
          const msy = -(sv.y + msv.y);
          const msz = -(sv.z + msv.z);
          const msLen = Math.hypot(msx, msy, msz) || 1;
          const mSunDir = { x: msx / msLen, y: msy / msLen, z: msz / msLen };
          const pDistLen = Math.hypot(msv.x, msv.y, msv.z) || 1;
          const parentDirWorld = {
            x: -msv.x / pDistLen,
            y: -msv.y / pDistLen,
            z: -msv.z / pDistLen,
          };
          const mRadM = Math.max(1, m.radiusM ?? 1e6);
          const parentShadow =
            mRadCols >= 1.6
              ? {
                  x: -msv.x / mRadM,
                  y: -msv.y / mRadM,
                  z: -msv.z / mRadM,
                  radiusNorm: (p.radiusM ?? 6.371e6) / mRadM,
                }
              : null;

          renderBodyDiscAndRings(buf, this.surfaceCache, mDesc, {
            cx: mProj.col,
            cy: mProj.row,
            radCols: mRadCols,
            sunDirWorld: mSunDir,
            daysSinceJ2000: this.daysSinceJ2000,
            clipX0: innerX,
            clipY0: innerY,
            clipX1: x1,
            clipY1: y1,
            flatColorMode: this.flatColorMode,
            showFeatures: this.showSurfaceFeatures && (isSelMoon || mRadCols >= 10),
            showCityLights: false,
            isFocusedMoon: false,
            parentDirWorld,
            parentShadow,
            cameraBasis: camBasisForDisc,
            depthBuf: { db, baseDepth: mProj.depth },
            detailMode: this.mapDetailMode,
            terminatorMode: this.terminatorMode,
            terminatorWidthOverride: this.terminatorWidthOverride,
            cellAspectRatio: cellAspect,
            siteMarkers: mRadCols >= 3.0 ? this.getDiscSiteMarkers(m.id, false) : undefined,
          });
        } else {
          db.put3D(mProj.col, mProj.row, mProj.depth, '·', VGA.WHITE, VGA.BLACK, innerX, innerY, x1, y1);
        }

        this.pickables.push({
          target: { type: 'moon', star, planet: p, moon: m },
          col: Math.round(mProj.col),
          row: Math.round(mProj.row),
          radiusCols: Math.max(1.4, mRadCols),
          priority: isSelMoon ? 11 : 7,
          depth: mProj.depth,
        });

        if (
          this.showLabels &&
          (scale === 'PLANET' || mOrbitCols >= 5 || isSelMoon) &&
          centerInViewport(mProj.col, mProj.row)
        ) {
          deferredLabels.push({
            col: Math.round(mProj.col) + Math.max(2, Math.round(mRadCols) + 1),
            row: Math.round(mProj.row),
            text: m.name,
            fg: isSelMoon ? VGA.WHITE : VGA.LIGHT_GRAY,
            prio: (isSelMoon ? 1100 : 15) + mProj.depth * 0.05,
          });
        }
      }
    }

    // 7. [J] Light ray & shadow cone guides for selected body
    if (this.showLightShadowGuides && this.selected && (this.selected.type === 'planet' || this.selected.type === 'moon')) {
      this.renderLightShadowGuide3D(db, cam, starRel, rects);
    }

    // 8. Place up to 15 de-cluttered labels with 1-cell halo margin
    deferredLabels.sort((a, b) => b.prio - a.prio);
    let placedLabels = 0;
    for (const lb of deferredLabels) {
      if (placedLabels >= GALAXY_CONFIG.maxLabelsOnMap) break;
      if (placeMapLabelWithMargin(buf, lb.col, lb.row, lb.text, lb.fg, innerX, innerY, x1, y1)) {
        placedLabels++;
      }
    }

    this.drawSelectionBracketsOnMap(buf, rects);
  }

  private renderLightShadowGuide3D(
    db: AsciiDepthBuffer,
    cam: Camera3DState,
    starRel: { x: number; y: number; z: number },
    rects: ReturnType<typeof computeLayout>
  ): void {
    if (!this.selected || (this.selected.type !== 'planet' && this.selected.type !== 'moon')) return;
    const { innerX, innerY, innerW, innerH } = rects;
    const x1 = innerX + innerW;
    const y1 = innerY + innerH;

    const star = this.selected.star;
    const p = this.selected.planet;
    const pSv = this.getPlanetPosMeters(star, p);
    let bx = pSv.x;
    let by = pSv.y;
    let bz = pSv.z;
    let bodyRadM = p.radiusM ?? 6.371e6;

    if (this.selected.type === 'moon') {
      const mSv = computeOrbitalState(this.selected.moon.orbit, p.massKg ?? 1e24, this.daysSinceJ2000);
      bx += mSv.x;
      by += mSv.y;
      bz += mSv.z;
      bodyRadM = this.selected.moon.radiusM ?? 1e6;
    }

    const dist = Math.hypot(bx, by, bz) || 1;
    const ux = bx / dist;
    const uy = by / dist;
    const uz = bz / dist;

    // Incoming starlight ray from Star toward body
    const rayStartLen = Math.min(dist, this.metersPerCell * 45);
    const pRayStart = projectRelative3D(
      cam,
      starRel.x + bx - ux * rayStartLen,
      starRel.y + by - uy * rayStartLen,
      starRel.z + bz - uz * rayStartLen
    );
    const pBody = projectRelative3D(cam, starRel.x + bx, starRel.y + by, starRel.z + bz);
    db.drawLine3D(pRayStart, pBody, '·', VGA.YELLOW, innerX, innerY, x1, y1, 2);

    // Shadow cone edges behind body away from Star
    const perp = Math.abs(uz) < 0.9 ? { x: -uy, y: ux, z: 0 } : { x: 1, y: 0, z: 0 };
    const plen = Math.hypot(perp.x, perp.y, perp.z) || 1;
    const px = perp.x / plen;
    const py = perp.y / plen;
    const pz = perp.z / plen;

    const coneLenM = Math.max(bodyRadM * 18, this.metersPerCell * 35);
    for (const sign of [-1, 1]) {
      const edge0 = projectRelative3D(
        cam,
        starRel.x + bx + sign * px * bodyRadM,
        starRel.y + by + sign * py * bodyRadM,
        starRel.z + bz + sign * pz * bodyRadM
      );
      const edge1 = projectRelative3D(
        cam,
        starRel.x + bx + ux * coneLenM + sign * px * bodyRadM * 0.65,
        starRel.y + by + uy * coneLenM + sign * py * bodyRadM * 0.65,
        starRel.z + bz + uz * coneLenM + sign * pz * bodyRadM * 0.65
      );
      db.drawLine3D(edge0, edge1, '.', VGA.DARK_GRAY, innerX, innerY, x1, y1, 2);
    }
  }
}
