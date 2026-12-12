import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { TEXT_MODES, TextCellBuffer } from '../../engine/textMode';
import { screenUVToCell } from '../lastSector/inputCursor';
import { RealStarCatalog } from './catalogs';
import { AsciiCellBuffer, presentToTextCellBuffer } from './cellRenderer';
import {
  DENSITY_RAMP,
  GALAXY_CONFIG,
  TIME_SPEED_STEPS,
  VGA,
  type VgaColor,
} from './config';
import {
  addMetersToSector,
  AU_M,
  DAY_SEC,
  formatDistanceMeters,
  formatSci,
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
import {
  evaluateGalaxyVisualField,
  generateProceduralPlanets,
  getStaticRegionFeatures,
} from './galaxyModel';
import {
  computeOrbitalState,
  evolveGalacticStarPosition,
  initNBodySimulation,
  planetColor,
  sampleOrbitPoints,
  stepNBodySimulation,
} from './physics';
import {
  buildPlanetMoonShadowSpheres,
  descriptorFromMoon,
  descriptorFromPlanet,
  descriptorFromStar,
  renderBodyDiscAndRings,
  SurfaceMapCache,
} from './planetRenderer';
import { StarCellCache } from './starCache';
import {
  computeLayout,
  type NearbyEntry,
  renderBottomStatusBar,
  renderDebugOverlay,
  renderEdgeOnGauge,
  renderLegendOverlay,
  renderMinimap,
  renderPromptModal,
  renderRightDataPanel,
  scaleHeaderStyle,
  spectralColor,
} from './uiPanels';
import type {
  LayerMode,
  NBodySimState,
  PlanetRecord,
  RegionFeature,
  SavedSettings,
  ScaleLevel,
  SelectionTarget,
  StarRecord,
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
}

interface SearchHit {
  label: string;
  sub: string;
  fg: VgaColor;
  target: SelectionTarget;
}

type ActiveModal = 'none' | 'legend' | 'search' | 'dateJump';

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

let memorySettingsFallback: SavedSettings | null = null;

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
  public regions: RegionFeature[] = [];

  // Simulation settings
  public totalStarsBillion: number = GALAXY_CONFIG.defaultStarsBillion;
  public seed: number = GALAXY_CONFIG.defaultSeed;
  public monochrome = false;
  public flatColorMode = false;
  public showSurfaceFeatures = true;
  public showCityLights = true;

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
  private pendingWheelTicks: { deltaY: number; shift: boolean; col: number; row: number }[] = [];
  private pendingClicks: { button: number; col: number; row: number; dbl: boolean }[] = [];
  private fileInputEl: HTMLInputElement | null = null;
  private standaloneCanvas: HTMLCanvasElement | null = null;
  private frameDirty = true;

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.starCache.ensureWorker();
    this.surfaceCache.ensureWorker();
    const applied = ctx.requestTextMode?.(132, 50, 'vga8x8') ?? TEXT_MODES['132x50'];
    this.textBuffer.resize(applied);
    this.cellBuffer.resize(applied.cols, applied.rows);

    this.regions = getStaticRegionFeatures(this.seed);
    this.daysSinceJ2000 = nowJ2000Days();
    this.paused = false;
    this.modal = 'none';
    this.nearbyFocused = false;
    this.panelScroll = 0;
    this.nbody = null;

    // Restore saved settings if present
    const saved = loadSettings();
    if (saved) {
      this.totalStarsBillion = Math.max(
        GALAXY_CONFIG.minStarsBillion,
        Math.min(GALAXY_CONFIG.maxStarsBillion, saved.totalStarsBillion || GALAXY_CONFIG.defaultStarsBillion)
      );
      this.seed = saved.seed || GALAXY_CONFIG.defaultSeed;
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
    } else {
      this.camSector = sectorFromLy(0, 0, 0);
      this.metersPerCell = GALAXY_CONFIG.initialMetersPerCell;
      this.targetMetersPerCell = this.metersPerCell;
    }
    this.cellBuffer.monochrome = this.monochrome;

    // Select Sol initially only if not zoomed at galaxy overview? Keep clean galaxy overview with Sol easy to click or [HOME]
    this.selected = null;
    this.following = false;
    this.refreshNearbyCatalog();
    this.attachListeners();
    this.frameDirty = true;
    this.renderFrame();
  }

  public exit(): void {
    this.persistNow();
    this.detachListeners();
    this.starCache.dispose();
    this.surfaceCache.dispose();
    if (this.fileInputEl && this.fileInputEl.parentElement) {
      this.fileInputEl.parentElement.removeChild(this.fileInputEl);
      this.fileInputEl = null;
    }
  }

  public onEscapePressed(): boolean {
    if (this.modal !== 'none') {
      this.modal = 'none';
      this.ctx?.audio.playMenuMove();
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

  private persistNow(): void {
    const camLy = this.getCameraGalacticLy();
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
    });
  }

  public getScaleLevel(): ScaleLevel {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const viewSpanM = this.metersPerCell * rects.innerW;
    const viewSpanLy = viewSpanM / LY_M;
    if (viewSpanLy >= 22_000) return 'GALAXY';
    if (viewSpanLy >= 2_200) return 'ARM';
    if (viewSpanLy >= 0.08 || !this.systemStar) return 'NEIGHBOURHOOD';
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
      e.code === 'F3' ||
      e.code === 'F4' ||
      e.code === 'F5' ||
      e.code === 'F6' ||
      e.code === 'F7' ||
      e.code === 'F8' ||
      e.code === 'Slash'
    ) {
      e.preventDefault();
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isOsdBlocking()) return;
    const cell = this.pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    this.pointerCell = cell;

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
    if (e.button === 0 || e.button === 1) {
      const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
      if (cell.col < rects.panelX && cell.row < rects.bottomY) {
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
      return;
    }
    const cell = this.pointerToCell(e.clientX, e.clientY) ?? this.pointerCell;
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

  private panByCells(dxCols: number, dyRows: number): void {
    if (dxCols === 0 && dyRows === 0) return;
    // Manual pan releases follow mode
    this.following = false;
    const dxM = dxCols * this.metersPerCell;
    const dyM = dyRows * this.metersPerCell * GALAXY_CONFIG.cellAspectRatio;
    if (this.systemStar) {
      this.systemLocalM.x += dxM;
      this.systemLocalM.y += dyM;
      // If panned outside ~0.25 ly from system star, drop back to galactic sector frame
      if (Math.hypot(this.systemLocalM.x, this.systemLocalM.y) > 0.25 * LY_M) {
        const g = this.getCameraGalacticLy();
        this.camSector = sectorFromLy(g.xLy, g.yLy, g.zLy);
        this.systemStar = null;
        this.systemLocalM = { x: 0, y: 0, z: 0 };
      }
    } else {
      this.camSector = addMetersToSector(this.camSector, dxM, dyM, 0);
    }
  }

  private applyZoomStep(factor: number, anchorCol: number, anchorRow: number): void {
    const next = Math.max(
      GALAXY_CONFIG.minMetersPerCell,
      Math.min(GALAXY_CONFIG.maxMetersPerCell, this.targetMetersPerCell * factor)
    );
    this.targetMetersPerCell = next;
    this.zoomAnchorCell = { col: anchorCol, row: anchorRow };
  }

  private enterSystemContextIfClose(): void {
    const rects = computeLayout(this.cellBuffer.cols, this.cellBuffer.rows);
    const viewSpanLy = (this.metersPerCell * rects.innerW) / LY_M;
    if (viewSpanLy >= 0.08) {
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

    // Pick selected star if close, otherwise nearest star within 0.15 ly
    const camLy = sectorToLy(this.camSector);
    let candidate: StarRecord | null = null;
    if (
      this.selected &&
      (this.selected.type === 'star' ||
        this.selected.type === 'planet' ||
        this.selected.type === 'moon')
    ) {
      const s = this.selected.star;
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      if (Math.hypot(ev.xLy - camLy.xLy, ev.yLy - camLy.yLy) < 0.2) {
        candidate = s;
      }
    }

    if (!candidate) {
      let bestDist = 0.15;
      for (const s of this.catalog.stars) {
        const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
        const d = Math.hypot(ev.xLy - camLy.xLy, ev.yLy - camLy.yLy);
        if (d < bestDist) {
          bestDist = d;
          candidate = s;
        }
      }
    }

    if (candidate) {
      this.ensureStarPlanets(candidate);
      const ev = evolveGalacticStarPosition(candidate, this.daysSinceJ2000);
      const starSec = sectorFromLy(ev.xLy, ev.yLy, ev.zLy);
      const delta = sectorDeltaMeters(this.camSector, starSec);
      this.systemStar = candidate;
      this.systemLocalM = { x: delta.dxM, y: delta.dyM, z: delta.dzM };
      // Prevent stale selection from a different star system mismatching the rendered body
      if (
        this.selected &&
        (this.selected.type === 'planet' || this.selected.type === 'moon') &&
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
      if (this.nbody && this.nbody.starId !== target.star.id) {
        this.nbody = null;
      }
      if (snapZ && this.autoSnapZ) {
        const ev = evolveGalacticStarPosition(target.star, this.daysSinceJ2000);
        this.slabCenterZLy = ev.zLy;
      }
    } else if (target.type === 'planet' || target.type === 'moon') {
      this.ensureStarPlanets(target.star);
      if (snapZ && this.autoSnapZ) {
        const ev = evolveGalacticStarPosition(target.star, this.daysSinceJ2000);
        this.slabCenterZLy = ev.zLy;
      }
    } else if (target.type === 'region') {
      if (snapZ && this.autoSnapZ) {
        this.slabCenterZLy = target.region.zLy;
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
          spanM / Math.min(rects.innerW, rects.innerH * GALAXY_CONFIG.cellAspectRatio)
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
        spanM / Math.min(rects.innerW, rects.innerH * GALAXY_CONFIG.cellAspectRatio)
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
      (radM * 14) / Math.min(rects.innerW, rects.innerH * GALAXY_CONFIG.cellAspectRatio)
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
    if (this.selected?.type === 'planet') {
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
      this.targetMetersPerCell = (40 * LY_M) / rects.innerW;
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
      (this.selected.type === 'star' || this.selected.type === 'planet' || this.selected.type === 'moon')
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
      .slice(0, GALAXY_CONFIG.nearbyCount)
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
      const quickIds = ['star_sol', 'star_proxima', 'star_alpha_cen_a', 'star_sirius_a', 'star_trappist1', 'star_sgra'];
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

    // Match stars
    for (const s of this.catalog.findByName(q).slice(0, 14)) {
      hits.push({
        label: s.name,
        sub: `${s.spectralType} [REAL]`,
        fg: spectralColor(s.spectralLetter),
        target: { type: 'star', star: s },
      });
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

  public update(input: InputState, dt: number): void {
    this.frameDirty = true;
    this.clock += dt;
    if (dt > 0) {
      const instFps = 1 / Math.max(0.001, dt);
      this.fps = this.fps * 0.9 + instFps * 0.1;
    }

    if (this.statusToastTimer > 0) {
      this.statusToastTimer = Math.max(0, this.statusToastTimer - dt);
      if (this.statusToastTimer === 0) this.statusToast = '';
    }

    // Handle active modal text input first
    if (this.modal === 'legend') {
      if (input.wasCodeJustPressed('KeyF4') || input.wasCodeJustPressed('F4')) {
        this.cycleStarCountSetting();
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

    if (this.modal === 'search' || this.modal === 'dateJump') {
      this.handleModalTyping(input);
      this.stepSimulation(dt);
      return;
    }

    // Global function/toggle keys
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');

    if (input.wasCodeJustPressed('F6')) {
      this.toggleMonochrome();
    } else if (input.wasCodeJustPressed('F7')) {
      this.flatColorMode = !this.flatColorMode;
      this.toast(`Flat color mode [F7]: ${this.flatColorMode ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('F8')) {
      this.showSurfaceFeatures = !this.showSurfaceFeatures;
      this.toast(`Surface feature labels [F8]: ${this.showSurfaceFeatures ? 'ON' : 'OFF'}`);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyV')) {
      this.showCityLights = !this.showCityLights;
      this.toast(`Earth night city lights [V]: ${this.showCityLights ? 'ON' : 'OFF'}`);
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
      if (shift) {
        this.modal = 'legend';
      } else {
        this.modal = 'search';
        this.modalInput = '';
        this.updateSearchHits();
      }
      this.ctx?.audio.playMenuMove();
      return;
    } else if (input.wasCodeJustPressed('KeyT')) {
      this.modal = 'dateJump';
      this.modalInput = '';
      this.ctx?.audio.playMenuMove();
      return;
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
      this.layerMode =
        this.layerMode === 'SLICE'
          ? 'SLICE_GHOST'
          : this.layerMode === 'SLICE_GHOST'
            ? 'PROJECTION'
            : 'SLICE';
      this.ctx?.audio.playMenuMove();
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
    } else if (input.wasCodeJustPressed('Home')) {
      const sol = this.catalog.byId.get('star_sol');
      if (sol) this.flyToTarget({ type: 'star', star: sol }, false);
      this.ctx?.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('Tab')) {
      this.nearbyFocused = !this.nearbyFocused;
      this.ctx?.audio.playMenuMove();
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
      if (shift) {
        this.applyZoomStep(0.6, Math.floor(this.cellBuffer.cols * 0.35), Math.floor(this.cellBuffer.rows / 2));
      } else {
        this.speedIndex = 0;
        this.speedDir = 1;
        this.paused = false;
        this.ctx?.audio.playMenuSelect();
      }
    }

    // Layer slab controls
    const slabStep = Math.max(2, Math.min(1000, ((this.metersPerCell * 40) / LY_M) * 0.12));
    if (input.wasCodeJustPressed('PageUp')) {
      this.slabCenterZLy += slabStep;
    } else if (input.wasCodeJustPressed('PageDown')) {
      this.slabCenterZLy -= slabStep;
    } else if (input.wasCodeJustPressed('BracketLeft')) {
      this.slabHalfThickLy = Math.max(2, this.slabHalfThickLy * 0.72);
    } else if (input.wasCodeJustPressed('BracketRight')) {
      this.slabHalfThickLy = Math.min(25_000, this.slabHalfThickLy * 1.38);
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

    // Hover state for nearby catalog rows and map pickables
    this.nearbyHoverIdx = -1;
    if (this.pointerCell.col >= rects.panelX) {
      const idx = this.nearbyRowMap.get(this.pointerCell.row);
      if (idx !== undefined) this.nearbyHoverIdx = idx;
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
        const childIdx = this.childRowMap.get(click.row);
        if (childIdx !== undefined && this.selected) {
          if (this.selected.type === 'star') {
            const p = (this.selected.star.planets ?? [])[childIdx];
            if (p) {
              this.flyToTarget({ type: 'planet', star: this.selected.star, planet: p }, click.dbl);
              this.ctx?.audio.playMenuSelect();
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
        const centerCol = rects.innerX + rects.innerW / 2;
        const centerRow = rects.innerY + rects.innerH / 2;
        const offC = this.zoomAnchorCell.col - centerCol;
        const offR = (this.zoomAnchorCell.row - centerRow) * GALAXY_CONFIG.cellAspectRatio;
        const shiftXM = offC * (oldM - nextM);
        const shiftYM = offR * (oldM - nextM);
        if (this.systemStar) {
          this.systemLocalM.x += shiftXM;
          this.systemLocalM.y += shiftYM;
        } else {
          this.camSector = addMetersToSector(this.camSector, shiftXM, shiftYM, 0);
        }
      }
      this.metersPerCell = nextM;
    } else {
      this.metersPerCell = this.targetMetersPerCell;
      this.zoomAnchorCell = null;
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
        this.modalInput += shift ? pair[1] : pair[0];
        changed = true;
      }
    }
    if (changed && this.modal === 'search') {
      this.updateSearchHits();
    }
  }

  private stepSimulation(dt: number): void {
    if (this.paused) return;
    const speedScale = TIME_SPEED_STEPS[this.speedIndex]!.scale * this.speedDir;
    const simDtSec = dt * speedScale;
    this.daysSinceJ2000 += simDtSec / DAY_SEC;

    if (this.nbody && this.nbody.active && this.systemStar) {
      stepNBodySimulation(this.nbody, simDtSec);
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
    let best: PickableItem | null = null;
    let bestScore = Infinity;
    for (const p of this.pickables) {
      const dx = p.col - col;
      const dy = (p.row - row) * GALAXY_CONFIG.cellAspectRatio;
      const d = Math.hypot(dx, dy);
      const hitRadius = Math.max(2.2, p.radiusCols + 1.2);
      if (d <= hitRadius) {
        const score = d - p.priority * 0.25;
        if (score < bestScore) {
          bestScore = score;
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

  private renderFrame(): void {
    this.frameDirty = false;
    const buf = this.cellBuffer;
    buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
    this.starCache.beginFrame();
    this.pickables = [];
    this.starsDrawn = 0;
    this.starsHidden = 0;
    this.blurWarning = false;

    const rects = computeLayout(buf.cols, buf.rows);
    const scale = this.getScaleLevel();

    // Reserve minimap rectangle before placing map/surface labels
    if (this.showMinimap) {
      buf.reserveLabelRect(rects.innerX + 1, rects.innerY + 1, 16, 9);
    }

    // Render MAP VIEW contents clipped to inner area
    if (scale === 'GALAXY' || scale === 'ARM') {
      this.renderGalaxyFieldView(buf, rects, scale);
    } else if (scale === 'NEIGHBOURHOOD') {
      this.renderNeighbourhoodView(buf, rects);
    } else {
      this.renderSystemOrPlanetView(buf, rects, scale);
    }

    // Draw Minimap (top-left of map)
    const camLy = this.getCameraGalacticLy();
    if (this.showMinimap) {
      renderMinimap(
        buf,
        rects.innerX + 1,
        rects.innerY + 1,
        camLy.xLy,
        camLy.yLy,
        this.metersPerCell,
        rects.innerW,
        rects.innerH
      );
    }

    // Draw Edge-on Gauge (right edge of map)
    const selZ =
      this.selected?.type === 'region'
        ? this.selected.region.zLy
        : this.selected &&
            (this.selected.type === 'star' ||
              this.selected.type === 'planet' ||
              this.selected.type === 'moon')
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
      selZ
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
                  : this.selected.region.name
          }`
        : '';
    buf.box(rects.mapX, rects.mapY, rects.mapW, rects.mapH, {
      fg: frameStyle.frameColor,
      bg: VGA.BLACK,
      double: frameStyle.double,
      title: `${frameStyle.titlePrefix}${objTitle}`,
      titleFg: frameStyle.titleFg,
    });

    // Map scale bar, zoom readout, cursor galactic coords, and compass
    this.renderMapChrome(buf, rects);

    // Right Data Panel + Nearby Catalog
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
      this.nearbyHoverIdx
    );
    this.childRowMap = panelRes.childRowMap;
    this.nearbyRowMap = panelRes.nearbyRowMap;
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
      this.blurWarning
    );

    // Toast banner if any
    if (this.statusToast) {
      const tx = rects.innerX + 2;
      const ty = rects.innerY + rects.innerH - 3;
      buf.text(tx, ty, ` ${this.statusToast} `, VGA.BLACK, VGA.YELLOW, rects.innerW - 4);
    }

    // Overlays
    if (this.modal === 'legend') {
      renderLegendOverlay(
        buf,
        this.totalStarsBillion,
        this.seed,
        this.monochrome,
        this.flatColorMode,
        this.showSurfaceFeatures
      );
    } else if (this.modal === 'search') {
      renderPromptModal(
        buf,
        'SEARCH CATALOG / DESIGNATION [ESC to close]',
        'Type name (Sol, Sirius, Earth, TRAPPIST-1, Sgr A*, PROC-...) then [ENTER]:',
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
        spdScale
      );
    }

    presentToTextCellBuffer(buf, this.textBuffer);
  }

  private renderMapChrome(
    buf: AsciiCellBuffer,
    rects: ReturnType<typeof computeLayout>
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
    buf.text(innerX + innerW - 19, bottomRow, '+X:GC→ +Y:ROT↓', VGA.DARK_GRAY, VGA.BLACK);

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
              : t.region.name;
      buf.text(innerX + 1, innerY + 1, `[CLICK] ${name}`, VGA.BRIGHT_GREEN, VGA.BLACK);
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
    const dyLy = ((row - centerRow) * this.metersPerCell * GALAXY_CONFIG.cellAspectRatio) / LY_M;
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
    const lyPerRow = (this.metersPerCell * GALAXY_CONFIG.cellAspectRatio) / LY_M;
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
        buf.tryPlaceLabel(col + 2, row, reg.name, reg.color, innerX, innerY, innerX + innerW, innerY + innerH);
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
          buf.tryPlaceLabel(col + 3, row, 'SOL', VGA.BRIGHT_GREEN, innerX, innerY, innerX + innerW, innerY + innerH);
        }
        this.pickables.push({ target: { type: 'star', star: sol }, col, row, radiusCols: 2.5, priority: 10 });
      }
    }

    // In ARM scale, also overlay brightest real catalog stars & nearby catalog markers
    if (scale === 'ARM') {
      this.overlayBrightRealStars(buf, rects, camLy, lyPerCol, lyPerRow);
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
      const ev = evolveGalacticStarPosition(s, this.daysSinceJ2000);
      const inSlab =
        this.layerMode === 'PROJECTION' ||
        Math.abs(ev.zLy - this.slabCenterZLy) <= this.slabHalfThickLy;
      if (!inSlab && this.layerMode === 'SLICE') continue;

      const col = Math.round(centerCol + (ev.xLy - camLy.xLy) / lyPerCol);
      const row = Math.round(centerRow + (ev.yLy - camLy.yLy) / lyPerRow);
      if (col < innerX || col >= innerX + innerW || row < innerY || row >= innerY + innerH) continue;

      const fg = inSlab ? spectralColor(s.spectralLetter) : VGA.DARK_GRAY;
      const glyph = !inSlab ? '·' : s.absMag != null && s.absMag < -2 ? 'O' : '*';
      buf.put(col, row, glyph, fg, VGA.BLACK);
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
    const lyPerRow = (this.metersPerCell * GALAXY_CONFIG.cellAspectRatio) / LY_M;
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

    // Collect real catalog stars first (full Z span)
    for (const s of this.catalog.stars) {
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

      const lumSol = (c.star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
      const appBrightness = lumSol / brightScale;
      let glyph = '.';
      if (c.star.spectralLetter === 'D') glyph = 'o';
      else if (c.star.spectralLetter === 'RG' || appBrightness > 18) glyph = 'O';
      else if (appBrightness > 2.2 || c.star.provenance === 'REAL') glyph = '*';
      else if (appBrightness > 0.25) glyph = '+';

      const fg = spectralColor(c.star.spectralLetter);
      buf.put(c.col, c.row, glyph, fg, VGA.BLACK);
      this.starsDrawn++;

      // Binary pair visual when resolvable at close zoom
      if (c.star.multiplicity > 1 && viewWidthLy < 25) {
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
        radiusCols: 1.5,
        priority: c.star.provenance === 'REAL' ? 5 : 1,
      });

      const isSel =
        this.selected &&
        (this.selected.type === 'star' || this.selected.type === 'planet' || this.selected.type === 'moon') &&
        this.selected.star.id === c.star.id;

      if (this.showLabels && (isSel || c.star.provenance === 'REAL' || rank !== undefined)) {
        const tag = rank !== undefined ? `${rank}:${c.star.name}` : c.star.name;
        labelList.push({
          col: c.col + 2,
          row: c.row,
          text: tag.slice(0, 16),
          fg: isSel ? VGA.WHITE : rank !== undefined ? VGA.BRIGHT_CYAN : fg,
          prio: isSel ? 100 : rank !== undefined ? 60 - rank : 10,
        });
      }
    }

    // Place up to ~15 non-overlapping labels
    labelList.sort((a, b) => b.prio - a.prio);
    let placedLabels = 0;
    for (const lb of labelList) {
      if (placedLabels >= GALAXY_CONFIG.maxLabelsOnMap) break;
      if (buf.tryPlaceLabel(lb.col, lb.row, lb.text, lb.fg, innerX, innerY, innerX + innerW, innerY + innerH)) {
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
    const cellAspect = GALAXY_CONFIG.cellAspectRatio;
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

    // 2. Habitable Zone & Frost Line rings
    if (this.showHabitableZone && !star.isSgrAStar && scale === 'SYSTEM') {
      const hzInCols = (0.95 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      const hzOutCols = (1.37 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      const frostCols = (2.7 * Math.sqrt(Math.max(1e-6, lumSol)) * AU_M) / this.metersPerCell;
      buf.drawOrbitCircle(starSc.col, starSc.row, hzInCols, '.', VGA.GREEN, innerX, innerY, innerX + innerW, innerY + innerH, 2);
      buf.drawOrbitCircle(starSc.col, starSc.row, hzOutCols, '.', VGA.GREEN, innerX, innerY, innerX + innerW, innerY + innerH, 2);
      buf.drawOrbitCircle(starSc.col, starSc.row, frostCols, ':', VGA.CYAN, innerX, innerY, innerX + innerW, innerY + innerH, 3);
    }

    // 3. Planet orbits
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

    // 4. Central Star (scaled orthographic disc if >= 1.2 cells, otherwise marker '*')
    const starRadCols = (star.radiusM ?? 6.957e8) / this.metersPerCell;
    const starFg = spectralColor(star.spectralLetter);
    const starOnScreen = intersectsViewport(starSc.col, starSc.row, Math.max(1.5, starRadCols));
    const isSelectedStar = this.selected?.type === 'star' && this.selected.star.id === star.id;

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
        });
      } else {
        buf.putClipped(
          Math.round(starSc.col),
          Math.round(starSc.row),
          star.isSgrAStar ? '@' : '*',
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

    // Companion stars in binary/multiple systems
    if (star.companions) {
      for (const comp of star.companions) {
        const csv = computeOrbitalState(comp.orbit, starMass, this.daysSinceJ2000);
        const csc = worldToScreen(csv.x, csv.y);
        const cr = (comp.radiusM ?? 3e8) / this.metersPerCell;
        if (!intersectsViewport(csc.col, csc.row, Math.max(1.5, cr))) continue;
        const cfg = spectralColor(comp.spectralLetter);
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
              teqK: 5000,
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
            }
          );
        } else {
          buf.putClipped(Math.round(csc.col), Math.round(csc.row), '*', cfg, VGA.BLACK, innerX, innerY, innerX + innerW, innerY + innerH);
        }
        if (this.showLabels && centerInViewport(csc.col, csc.row)) {
          deferredLabels.push({
            col: Math.round(csc.col) + Math.max(2, Math.round(cr) + 1),
            row: Math.round(csc.row),
            text: comp.name,
            fg: cfg,
            prio: 30,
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

    // Place labels in strict priority order (selected body first!) so off-screen/neighbor labels never win
    deferredLabels.sort((a, b) => b.prio - a.prio);
    for (const lb of deferredLabels) {
      buf.tryPlaceLabel(lb.col, lb.row, lb.text, lb.fg, innerX, innerY, innerX + innerW, innerY + innerH);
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
}
