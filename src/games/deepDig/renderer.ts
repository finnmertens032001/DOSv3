import { drawDosTextCenteredIndexed, drawDosTextIndexed } from '../../engine/dosFont';
import { getNpcOffers } from './combat';
import {
  BlockId,
  Col,
  EGA_IDENTITY,
  EGA_PALETTE,
  GAME_TITLE,
  HUD_H,
  HUD_Y,
  SCREEN_H,
  SCREEN_W,
  TILE_SIZE,
  ToolKind,
  VIEW_TILES_X,
  VIEW_TILES_Y,
  WALL_COLOR_REMAP,
  type BiomeId,
  type WeatherKind,
} from './constants';
import { BIOMES, BLOCKS, FUELS, ITEMS, type CraftRecipe } from './data';
import { getDayNightState } from './lighting';
import { emptySlotSummary, MAX_SAVE_SLOTS, type SaveSlotSummary } from './saveDb';
import {
  countItemInSlots,
  getPlayerDefense,
  getVisibleRecipes,
  PLAYER_W,
  type DeepDigSim,
  type FurnaceEntity,
  type GameOptions,
  type ItemStack,
} from './simulation';
import {
  ACHIEVEMENTS,
  createDefaultCreationOptions,
  estimateWorldMemoryStats,
  MOB_DEFS,
  WORLD_SIZE_PRESETS,
  type WorldCreationOptions,
} from './tables';
import {
  BUBBLE_EMPTY_ART,
  BUBBLE_FULL_ART,
  CLOCK_DAY_ART,
  CLOCK_NIGHT_ART,
  CRACK_BITMAPS,
  getArmorAccentColor,
  getBlockPrimaryIcon,
  getMobBitmap,
  getTileBitmap,
  HEART_EMPTY_ART,
  HEART_FULL_ART,
  HEART_HALF_ART,
  HUNGER_EMPTY_ART,
  HUNGER_FULL_ART,
  ITEM_ICON_BITMAPS,
  MOON_SPRITE_16,
  PLAYER_FRAMES_8X16,
  SUN_SPRITE_16,
  TILE_SHEET_CATALOG,
} from './tileArt';
import { hashCoords, isExplored, type WorldGenProgress, type WorldGrid } from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — AUTHENTIC 1989 EGA 320x200 SOFTWARE RENDERER (PART C & D)
 * - Solid flat colors & hard-edged sky bands (zero Bayer sky gradients)
 * - Discrete 4-level pixel-mask lighting + EGA block/wall paint dyes
 * - Weather (rain/snow/storm lightning), mobs, bosses, projectiles, damage numbers
 * - Boss HP bar, air bubbles, minimap, achievement popups, debug CMD bar
 * - World creation form, 8-slot save browser, Creative catalog, Achievements, Map
 * ============================================================================
 */

export type DeepDigScreen =
  | 'title'
  | 'create_world'
  | 'load_world'
  | 'options'
  | 'generating'
  | 'playing'
  | 'inventory'
  | 'creative_inv'
  | 'crafting'
  | 'furnace'
  | 'chest'
  | 'tilesheet'
  | 'achievements'
  | 'map'
  | 'sign_edit'
  | 'npc_trade'
  | 'paused'
  | 'gameover';

export type CreativeTab = 'BLOCKS' | 'WALLS' | 'TOOLS' | 'FOOD' | 'MOBS' | 'SPECIAL';
export const CREATIVE_TABS: readonly CreativeTab[] = [
  'BLOCKS',
  'WALLS',
  'TOOLS',
  'FOOD',
  'MOBS',
  'SPECIAL',
];

export interface DeepDigUiState {
  screen: DeepDigScreen;
  tileSheetReturnScreen: DeepDigScreen;
  tileSheetPage: number;
  titleCursor: number;
  createOptions: WorldCreationOptions;
  createCursor: number;
  createInputField: 'none' | 'name' | 'seed' | 'width' | 'height';
  createInputBuf: string;
  loadSlotCursor: number;
  loadScroll: number;
  loadSlots: SaveSlotSummary[];
  renameSlotIdx: number;
  renameSlotBuf: string;
  optionsCursor: number;
  worldSizeIdx: number;
  pauseCursor: number;
  deathCursor: number;
  invCursor: number;
  heldMoveStack: ItemStack | null;
  creativeTab: CreativeTab;
  creativeCursor: number;
  creativeScroll: number;
  craftCursor: number;
  craftScroll: number;
  activeFurnaceIdx: number;
  furnaceCursor: number;
  activeChestIdx: number;
  chestCursor: number;
  achievementsScroll: number;
  npcTradeCursor: number;
  signEditIdx: number;
  signEditBuf: string;
  showMinimap: boolean;
  showDebug: boolean;
  debugCmdOpen: boolean;
  debugCmdBuf: string;
  debugCmdResult: string;
  fpsEstimate: number;
  genProgress: WorldGenProgress;
  genSeed: number;
  genSizeLabel: string;
  activeSlot: number;
  toastText: string;
  toastTimer: number;
  achBanner: { name: string; desc: string } | null;
  achBannerTimer: number;
  pointerPx: number;
  pointerPy: number;
  pointerActive: boolean;
  titleClock: number;
  camPx: number;
  camPy: number;
  camInitialized: boolean;
}

export function createInitialDeepDigUiState(): DeepDigUiState {
  return {
    screen: 'title',
    tileSheetReturnScreen: 'title',
    tileSheetPage: 0,
    titleCursor: 0,
    createOptions: createDefaultCreationOptions(),
    createCursor: 0,
    createInputField: 'none',
    createInputBuf: '',
    loadSlotCursor: 0,
    loadScroll: 0,
    loadSlots: Array.from({ length: MAX_SAVE_SLOTS }, (_, i) => emptySlotSummary(i)),
    renameSlotIdx: -1,
    renameSlotBuf: '',
    optionsCursor: 0,
    worldSizeIdx: 1,
    pauseCursor: 0,
    deathCursor: 0,
    invCursor: 0,
    heldMoveStack: null,
    creativeTab: 'BLOCKS',
    creativeCursor: 0,
    creativeScroll: 0,
    craftCursor: 0,
    craftScroll: 0,
    activeFurnaceIdx: -1,
    furnaceCursor: 0,
    activeChestIdx: -1,
    chestCursor: 0,
    achievementsScroll: 0,
    npcTradeCursor: 0,
    signEditIdx: -1,
    signEditBuf: '',
    showMinimap: false,
    showDebug: false,
    debugCmdOpen: false,
    debugCmdBuf: '',
    debugCmdResult: '',
    fpsEstimate: 30,
    genProgress: { progress: 0, label: 'INITIALIZING...', done: false },
    genSeed: 1989,
    genSizeLabel: '512x192',
    activeSlot: 0,
    toastText: '',
    toastTimer: 0,
    achBanner: null,
    achBannerTimer: 0,
    pointerPx: 160,
    pointerPy: 96,
    pointerActive: false,
    titleClock: 0,
    camPx: 0,
    camPy: 0,
    camInitialized: false,
  };
}

export { WORLD_SIZE_PRESETS };

export interface ClickRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const TILE_SHEET_PER_PAGE = 8;

export function getTileSheetPageCount(): number {
  return Math.max(1, Math.ceil(TILE_SHEET_CATALOG.length / TILE_SHEET_PER_PAGE));
}

export function getCreativeTabItems(tab: CreativeTab): string[] {
  const all = Object.values(ITEMS);
  return all
    .filter((it) => {
      if (tab === 'MOBS') return Boolean(it.spawnsMob);
      if (tab === 'FOOD') return Boolean(it.foodValue && it.foodValue > 0);
      if (tab === 'WALLS') return Boolean(it.wallBlock !== undefined && !it.spawnsMob);
      if (tab === 'TOOLS') {
        return (
          it.armorSlot !== undefined ||
          (it.toolKind !== undefined &&
            it.toolKind !== ToolKind.NONE &&
            it.toolKind !== ToolKind.DYE)
        );
      }
      if (tab === 'SPECIAL') {
        return (
          it.toolKind === ToolKind.DYE ||
          it.id === 'colossus_core' ||
          it.id === 'wyrm_idol' ||
          it.id === 'gold_coin' ||
          it.id === 'minecart_item' ||
          it.id === 'arrow' ||
          it.id === 'bucket' ||
          it.id === 'bucket_water' ||
          it.id === 'bucket_lava' ||
          it.id === 'lever' ||
          it.id === 'pressure_plate' ||
          it.id === 'dart_trap' ||
          it.id === 'altar' ||
          it.id === 'colossus_trophy' ||
          it.id === 'wyrm_trophy'
        );
      }
      // BLOCKS tab
      return (
        it.placesBlock !== undefined &&
        !it.spawnsMob &&
        it.id !== 'lever' &&
        it.id !== 'pressure_plate' &&
        it.id !== 'dart_trap' &&
        it.id !== 'altar'
      );
    })
    .map((it) => it.id);
}

export function updateDeadZoneCamera(sim: DeepDigSim, ui: DeepDigUiState): void {
  const maxCamPx = Math.max(0, sim.world.width * TILE_SIZE - SCREEN_W);
  const maxCamPy = Math.max(0, sim.world.height * TILE_SIZE - HUD_Y);
  const targetX = Math.max(0, Math.min(maxCamPx, sim.player.px + 3 - SCREEN_W * 0.5));
  const targetY = Math.max(0, Math.min(maxCamPy, sim.player.py + 7 - HUD_Y * 0.5));

  if (!ui.camInitialized) {
    ui.camPx = Math.round(targetX);
    ui.camPy = Math.round(targetY);
    ui.camInitialized = true;
    return;
  }

  const deadX = 16;
  const deadY = 12;
  let nextX = ui.camPx;
  let nextY = ui.camPy;

  const dx = targetX - ui.camPx;
  if (Math.abs(dx) > deadX) {
    const excess = dx - Math.sign(dx) * deadX;
    nextX += excess * 0.35;
  }
  const dy = targetY - ui.camPy;
  if (Math.abs(dy) > deadY) {
    const excess = dy - Math.sign(dy) * deadY;
    nextY += excess * 0.35;
  }

  ui.camPx = Math.max(0, Math.min(maxCamPx, Math.round(nextX)));
  ui.camPy = Math.max(0, Math.min(maxCamPy, Math.round(nextY)));
}

/**
 * Discrete 4-level pixel brightness mask (0..3):
 *   3 = full color
 *   2 = 50% black checkerboard
 *   1 = 25% sparse pixels
 *   0 = black
 */
export function maskEgaColorByLight(rawCol: number, lvl: number, px: number, py: number): number {
  if (lvl >= 3) return rawCol;
  if (lvl === 2) return ((px + py) & 1) === 0 ? rawCol : Col.BLACK;
  if (lvl === 1) return (px & 1) === 0 && (py & 1) === 0 ? rawCol : Col.BLACK;
  return Col.BLACK;
}

export class DeepDigRenderer {
  public readonly egaIdx = new Uint8Array(SCREEN_W * SCREEN_H);
  public readonly rgba = new Uint8Array(SCREEN_W * SCREEN_H * 4);
  public clickableRects: ClickRect[] = [];

  private fillRect(x: number, y: number, w: number, h: number, col: number): void {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(SCREEN_W, (x + w) | 0);
    const y1 = Math.min(SCREEN_H, (y + h) | 0);
    for (let py = y0; py < y1; py++) {
      const row = py * SCREEN_W;
      for (let px = x0; px < x1; px++) {
        this.egaIdx[row + px] = col;
      }
    }
  }

  private strokeRect(x: number, y: number, w: number, h: number, col: number): void {
    this.fillRect(x, y, w, 1, col);
    this.fillRect(x, y + h - 1, w, 1, col);
    this.fillRect(x, y, 1, h, col);
    this.fillRect(x + w - 1, y, 1, h, col);
  }

  private drawPanel(
    x: number,
    y: number,
    w: number,
    h: number,
    title?: string,
    borderCol = Col.LIGHT_GRAY,
    fillCol = Col.BLACK
  ): void {
    this.fillRect(x + 2, y + 2, w, h, Col.BLACK);
    this.fillRect(x, y, w, h, fillCol);
    this.strokeRect(x, y, w, h, borderCol);
    this.strokeRect(x + 2, y + 2, w - 4, h - 4, Col.DARK_GRAY);
    if (title) {
      const tw = title.length * 7 + 8;
      const tx = Math.floor(x + (w - tw) * 0.5);
      this.fillRect(tx, y - 1, tw, 10, Col.BLUE);
      this.strokeRect(tx, y - 1, tw, 10, borderCol);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, tx + 4, y, title, Col.YELLOW, Col.BLACK, 1, 7);
    }
  }

  private drawBitmap8Masked(
    dx: number,
    dy: number,
    bmp: Int8Array,
    lvl = 3,
    flipX = false
  ): void {
    for (let ly = 0; ly < 8; ly++) {
      const py = dy + ly;
      if (py < 0 || py >= SCREEN_H) continue;
      const row = py * SCREEN_W;
      for (let lx = 0; lx < 8; lx++) {
        const px = dx + lx;
        if (px < 0 || px >= SCREEN_W) continue;
        const sx = flipX ? 7 - lx : lx;
        const raw = bmp[ly * 8 + sx]!;
        if (raw < 0) continue;
        this.egaIdx[row + px] = maskEgaColorByLight(raw, lvl, px, py);
      }
    }
  }

  private drawBitmapScaled(
    dx: number,
    dy: number,
    w: number,
    h: number,
    bmp: Int8Array,
    scale: number
  ): void {
    for (let sy = 0; sy < h; sy++) {
      for (let sx = 0; sx < w; sx++) {
        const raw = bmp[sy * w + sx]!;
        if (raw < 0) continue;
        this.fillRect(dx + sx * scale, dy + sy * scale, scale, scale, raw);
      }
    }
  }

  private drawBitmap16Sky(dx: number, dy: number, bmp: Int8Array): void {
    for (let ly = 0; ly < 16; ly++) {
      const py = dy + ly;
      if (py < 0 || py >= HUD_Y) continue;
      const row = py * SCREEN_W;
      for (let lx = 0; lx < 16; lx++) {
        const px = dx + lx;
        if (px < 0 || px >= SCREEN_W) continue;
        const raw = bmp[ly * 16 + lx]!;
        if (raw >= 0) this.egaIdx[row + px] = raw;
      }
    }
  }

  private drawItemIcon(dx: number, dy: number, itemId: string, lvl = 3): void {
    const def = ITEMS[itemId];
    if (!def) return;
    if (def.placesBlock !== undefined && !def.iconKey.startsWith('item_') && !def.iconKey.startsWith('dye_')) {
      const bmp = getBlockPrimaryIcon(def.placesBlock);
      if (bmp) {
        this.drawBitmap8Masked(dx, dy, bmp, lvl);
        return;
      }
    }
    const icon = ITEM_ICON_BITMAPS.get(def.iconKey);
    if (icon) {
      this.drawBitmap8Masked(dx, dy, icon, lvl);
    } else if (def.placesBlock !== undefined) {
      const bmp = getBlockPrimaryIcon(def.placesBlock);
      if (bmp) this.drawBitmap8Masked(dx, dy, bmp, lvl);
    }
  }

  private renderSkyAndBackdrop(
    world: WorldGrid | null,
    camPx: number,
    camPy: number,
    worldTimeSec: number,
    showCelestial = true,
    weather: WeatherKind = 'clear',
    lightningFlash = 0
  ): void {
    const dn = getDayNightState(worldTimeSec);
    const viewYMax = HUD_Y;

    if (lightningFlash > 0) {
      this.fillRect(0, 0, SCREEN_W, viewYMax, Col.WHITE);
    } else if ((weather === 'rain' || weather === 'storm') && dn.dayFactor > 0.35) {
      const b1 = 22;
      const b2 = 54;
      this.fillRect(0, 0, SCREEN_W, b1, Col.DARK_GRAY);
      this.fillRect(0, b1, SCREEN_W, b2 - b1, Col.BLUE);
      this.fillRect(0, b2, SCREEN_W, viewYMax - b2, Col.LIGHT_GRAY);
    } else if (dn.twilightFactor > 0.35) {
      const b1 = Math.floor(viewYMax * 0.36);
      const b2 = Math.floor(viewYMax * 0.64);
      const b3 = Math.floor(viewYMax * 0.86);
      this.fillRect(0, 0, SCREEN_W, b1, Col.BLUE);
      this.fillRect(0, b1, SCREEN_W, b2 - b1, Col.MAGENTA);
      this.fillRect(0, b2, SCREEN_W, b3 - b2, Col.LIGHT_RED);
      this.fillRect(0, b3, SCREEN_W, viewYMax - b3, Col.YELLOW);
    } else if (dn.dayFactor > 0.45) {
      const b1 = 18;
      const b2 = 42;
      this.fillRect(0, 0, SCREEN_W, b1, Col.LIGHT_BLUE);
      this.fillRect(0, b1, SCREEN_W, b2 - b1, Col.CYAN);
      this.fillRect(0, b2, SCREEN_W, viewYMax - b2, Col.LIGHT_CYAN);
    } else {
      const horizonY = viewYMax - 36;
      this.fillRect(0, 0, SCREEN_W, horizonY, Col.BLACK);
      this.fillRect(0, horizonY, SCREEN_W, 36, Col.BLUE);
    }

    if (world && dn.dayFactor < 0.45 && weather === 'clear') {
      for (const s of world.stars) {
        if (s.y >= viewYMax - 38) continue;
        const twinkle = Math.sin(worldTimeSec * 2.2 + s.phase);
        if (twinkle < -0.5) continue;
        this.egaIdx[s.y * SCREEN_W + s.x] =
          s.bright && twinkle > 0.25 ? Col.YELLOW : Col.WHITE;
      }
    }

    if (showCelestial && weather !== 'storm') {
      if (dn.sunVisible) {
        this.drawBitmap16Sky(dn.celestialX - 8, dn.celestialY - 8, SUN_SPRITE_16);
      } else {
        this.drawBitmap16Sky(dn.celestialX - 8, dn.celestialY - 8, MOON_SPRITE_16);
      }
    }

    if (!world) return;

    const cloudTop = weather === 'storm' ? Col.DARK_GRAY : dn.dayFactor > 0.4 ? Col.WHITE : Col.LIGHT_GRAY;
    const cloudBase = weather === 'storm' ? Col.BLACK : dn.dayFactor > 0.4 ? Col.LIGHT_GRAY : Col.DARK_GRAY;
    for (const c of world.clouds) {
      const parallax = c.layer === 0 ? 0.12 : 0.22;
      const cx = Math.floor(((c.x + worldTimeSec * c.speed - camPx * parallax) % 360 + 360) % 360) - 24;
      const cy = Math.floor(c.y - camPy * 0.06);
      if (cy + c.h + 4 < 0 || cy >= viewYMax - 18) continue;
      const w = Math.max(12, c.w);
      const h = Math.max(4, c.h);
      this.fillRect(cx + 3, cy, w - 6, h - 1, cloudTop);
      this.fillRect(cx, cy + 2, w, h, cloudTop);
      this.fillRect(cx + 1, cy + h, w - 2, 2, cloudBase);
    }

    const mtnCol = dn.dayFactor > 0.35 ? Col.BLUE : Col.DARK_GRAY;
    const farLen = world.farMountains.length;
    const refSurfacePx = world.surfaceY[Math.floor(world.width * 0.5)]! * TILE_SIZE;
    const relCamY = camPy - (refSurfacePx - 104);

    for (let px = 0; px < SCREEN_W; px++) {
      const fx = Math.floor(px + camPx * 0.16);
      const farTop = Math.floor(world.farMountains[((fx % farLen) + farLen) % farLen]! + 16 - relCamY * 0.15);
      const wTx = Math.max(0, Math.min(world.width - 1, Math.floor((camPx + px) / TILE_SIZE)));
      const groundPy = Math.min(viewYMax, world.surfaceY[wTx]! * TILE_SIZE - camPy + 8);

      for (let py = Math.max(0, farTop); py < groundPy; py++) {
        this.egaIdx[py * SCREEN_W + px] = mtnCol;
      }
      for (let py = Math.max(0, groundPy); py < viewYMax; py++) {
        this.egaIdx[py * SCREEN_W + px] = Col.BLACK;
      }
    }
  }

  private drawWorldTile(
    sim: DeepDigSim,
    tx: number,
    ty: number,
    screenBaseX: number,
    screenBaseY: number,
    b: BlockId,
    animFrame: number
  ): void {
    const { world } = sim;
    const { width, blocks, light, paint } = world;
    const idx = ty * width + tx;
    const lvl = (light[idx] ?? 0) & 3;
    const hash = hashCoords(tx, ty, world.seed);

    const tileBmp = getTileBitmap(b, hash, animFrame);
    if (!tileBmp) return;

    let liquidSkipRows = 0;
    if (b === BlockId.WATER || b === BlockId.LAVA) {
      const aboveSame = ty > 0 && blocks[(ty - 1) * width + tx] === b;
      if (!aboveSame) {
        const mlvl = Math.max(1, Math.min(8, world.meta[idx] || 8));
        liquidSkipRows = Math.max(0, 8 - mlvl);
      }
    }

    const upSolid =
      ty > 0 && BLOCKS[blocks[(ty - 1) * width + tx] as BlockId].collisionClass === 'SOLID';
    const effLvl = BLOCKS[b].lightEmit >= 3 ? 3 : lvl;
    const paintRaw = paint[idx] ?? 0;
    const paintCol = paintRaw > 0 ? (paintRaw - 1) & 15 : -1;

    for (let ly = liquidSkipRows; ly < 8; ly++) {
      const py = screenBaseY + ly;
      if (py < 0 || py >= HUD_Y) continue;
      const sRow = py * SCREEN_W;
      for (let lx = 0; lx < 8; lx++) {
        const px = screenBaseX + lx;
        if (px < 0 || px >= SCREEN_W) continue;
        let raw = tileBmp[ly * 8 + lx]!;
        if (raw < 0) continue;

        if (b === BlockId.GRASS && upSolid && ly <= 2) {
          raw = Col.BROWN;
        }

        if (paintCol >= 0 && raw !== Col.BLACK) {
          if (b === BlockId.COLORED_GLASS) {
            if (raw === Col.LIGHT_CYAN || raw === Col.CYAN) raw = paintCol;
          } else if (b === BlockId.BANNER || b === BlockId.BED) {
            if (raw === Col.RED || raw === Col.LIGHT_RED || raw === Col.CYAN) raw = paintCol;
          } else if (raw !== Col.WHITE && raw !== Col.DARK_GRAY) {
            raw = ((lx + ly) & 1) === 0 ? paintCol : raw;
          }
        }

        this.egaIdx[sRow + px] = maskEgaColorByLight(raw, effLvl, px, py);
      }
    }
  }

  private renderWorldTilesAndEntities(sim: DeepDigSim, ui: DeepDigUiState, camPx: number, camPy: number): void {
    const { world, player } = sim;
    const { width, height, blocks, walls, wallsPaint, wire, light } = world;
    const animFrame = Math.floor(sim.tickCount / 8) % 3;

    const tx0 = Math.max(0, Math.floor(camPx / TILE_SIZE));
    const ty0 = Math.max(0, Math.floor(camPy / TILE_SIZE));
    const tx1 = Math.min(width - 1, tx0 + VIEW_TILES_X);
    const ty1 = Math.min(height - 1, ty0 + VIEW_TILES_Y);

    // PASS 1: Background Walls (remapped palette + 50% black checkerboard)
    for (let ty = ty0; ty <= ty1; ty++) {
      const row = ty * width;
      const screenBaseY = ty * TILE_SIZE - camPy;
      for (let tx = tx0; tx <= tx1; tx++) {
        const idx = row + tx;
        const b = blocks[idx] as BlockId;
        const w = walls[idx] as BlockId;
        if (w === BlockId.AIR || (b !== BlockId.AIR && !BLOCKS[b].transparent)) continue;

        const lvl = (light[idx] ?? 0) & 3;
        if (lvl === 0) continue;

        const wallBmp = getTileBitmap(w, hashCoords(tx, ty, world.seed), 0);
        if (!wallBmp) continue;

        const wpRaw = wallsPaint[idx] ?? 0;
        const wpCol = wpRaw > 0 ? WALL_COLOR_REMAP[(wpRaw - 1) & 15]! : -1;
        const screenBaseX = tx * TILE_SIZE - camPx;
        for (let ly = 0; ly < 8; ly++) {
          const py = screenBaseY + ly;
          if (py < 0 || py >= HUD_Y) continue;
          const sRow = py * SCREEN_W;
          for (let lx = 0; lx < 8; lx++) {
            const px = screenBaseX + lx;
            if (px < 0 || px >= SCREEN_W) continue;
            const raw = wallBmp[ly * 8 + lx]!;
            if (raw < 0) continue;

            let visible = ((px + py) & 1) === 0;
            if (lvl === 2) visible = (px & 1) === 0 && (py & 1) === 0;
            else if (lvl === 1) visible = (px & 3) === 0 && (py & 3) === 0;

            const remapped = wpCol >= 0 && raw !== Col.BLACK ? wpCol : WALL_COLOR_REMAP[raw]!;
            this.egaIdx[sRow + px] = visible ? remapped : Col.BLACK;
          }
        }
      }
    }

    // PASS 2: Foreground Terrain Blocks
    for (let ty = ty0; ty <= ty1; ty++) {
      const row = ty * width;
      const screenBaseY = ty * TILE_SIZE - camPy;
      for (let tx = tx0; tx <= tx1; tx++) {
        const b = blocks[row + tx] as BlockId;
        if (b === BlockId.AIR) continue;
        const cc = BLOCKS[b].collisionClass;
        if (cc === 'DECOR' || cc === 'CLIMBABLE') continue;
        this.drawWorldTile(sim, tx, ty, tx * TILE_SIZE - camPx, screenBaseY, b, animFrame);
      }
    }

    // PASS 3: Decorations & Climbables BEHIND Player
    for (let ty = ty0; ty <= ty1; ty++) {
      const row = ty * width;
      const screenBaseY = ty * TILE_SIZE - camPy;
      for (let tx = tx0; tx <= tx1; tx++) {
        const b = blocks[row + tx] as BlockId;
        if (b === BlockId.AIR) continue;
        const cc = BLOCKS[b].collisionClass;
        if (cc !== 'DECOR' && cc !== 'CLIMBABLE') continue;
        this.drawWorldTile(sim, tx, ty, tx * TILE_SIZE - camPx, screenBaseY, b, animFrame);
      }
    }

    // PASS 3.5: Red Wire Overlay when holding wire wrench or wire devices
    const heldStack = player.slots[player.selectedHotbar];
    const showWires =
      heldStack !== null &&
      heldStack !== undefined &&
      (ITEMS[heldStack.itemId]?.toolKind === ToolKind.WIRE_TOOL ||
        heldStack.itemId === 'lever' ||
        heldStack.itemId === 'pressure_plate' ||
        heldStack.itemId === 'dart_trap');
    if (showWires) {
      for (let ty = ty0; ty <= ty1; ty++) {
        const row = ty * width;
        const sy = ty * TILE_SIZE - camPy;
        for (let tx = tx0; tx <= tx1; tx++) {
          if (wire[row + tx] === 0) continue;
          const sx = tx * TILE_SIZE - camPx;
          this.fillRect(sx + 3, sy + 3, 2, 2, Col.LIGHT_RED);
          if (tx + 1 < width && wire[row + tx + 1]! > 0) this.fillRect(sx + 5, sy + 3, 3, 2, Col.RED);
          if (tx > 0 && wire[row + tx - 1]! > 0) this.fillRect(sx, sy + 3, 3, 2, Col.RED);
          if (ty + 1 < height && wire[(ty + 1) * width + tx]! > 0) this.fillRect(sx + 3, sy + 5, 2, 3, Col.RED);
          if (ty > 0 && wire[(ty - 1) * width + tx]! > 0) this.fillRect(sx + 3, sy, 2, 3, Col.RED);
        }
      }
    }

    // PASS 4: Mining 4-stage Crack Overlay
    if (sim.mining && sim.mining.total > 0) {
      const stage = Math.min(3, Math.floor((sim.mining.elapsed / sim.mining.total) * 4));
      const crackBmp = CRACK_BITMAPS[stage]!;
      const cx = sim.mining.tx * TILE_SIZE - camPx;
      const cy = sim.mining.ty * TILE_SIZE - camPy;
      for (let ly = 0; ly < 8; ly++) {
        const py = cy + ly;
        if (py < 0 || py >= HUD_Y) continue;
        for (let lx = 0; lx < 8; lx++) {
          const px = cx + lx;
          if (px < 0 || px >= SCREEN_W) continue;
          if (crackBmp[ly * 8 + lx]! >= 0) {
            this.egaIdx[py * SCREEN_W + px] = Col.BLACK;
          }
        }
      }
    }

    // PASS 4.5: Creative Selection Box
    if (sim.selection && sim.options.mode === 'creative') {
      const x0 = Math.min(sim.selection.x1, sim.selection.x2) * TILE_SIZE - camPx;
      const y0 = Math.min(sim.selection.y1, sim.selection.y2) * TILE_SIZE - camPy;
      const x1 = (Math.max(sim.selection.x1, sim.selection.x2) + 1) * TILE_SIZE - camPx;
      const y1 = (Math.max(sim.selection.y1, sim.selection.y2) + 1) * TILE_SIZE - camPy;
      const cy1 = Math.min(HUD_Y, y1);
      if (x1 > 0 && x0 < SCREEN_W && cy1 > 0 && y0 < HUD_Y) {
        const col = (sim.tickCount & 4) === 0 ? Col.YELLOW : Col.LIGHT_CYAN;
        this.strokeRect(
          Math.max(0, x0),
          Math.max(0, y0),
          Math.min(SCREEN_W, x1) - Math.max(0, x0),
          cy1 - Math.max(0, y0),
          col
        );
      }
    }

    // PASS 5: Player + Armor + Tool / Sword Swing + Minecart
    if (!player.dead) {
      let frameIdx = 0;
      if (player.onLadder) {
        frameIdx = 5 + (Math.floor(Math.abs(player.py) / 4) % 2);
      } else if (player.swingTicks > 0) {
        frameIdx = 4;
      } else if (!player.grounded && !player.inWater && !player.flying) {
        frameIdx = 3;
      } else if (Math.abs(player.vx) > 0.05) {
        frameIdx = 1 + (Math.floor(player.walkDistPx / 8) % 2);
      }

      const frameBmp = PLAYER_FRAMES_8X16[frameIdx]!;
      const flip = player.facing < 0;
      const drawX = Math.round(player.px - camPx - 1);
      const drawY = Math.round(player.py - camPy - 1);

      const ptx = Math.max(0, Math.min(width - 1, Math.floor((player.px + PLAYER_W * 0.5) / TILE_SIZE)));
      const pty = Math.max(0, Math.min(height - 1, Math.floor((player.py + 4) / TILE_SIZE)));
      const pLvl = Math.max(2, (light[pty * width + ptx] ?? 3) & 3);
      const hurtFlash = player.hurtCooldown > 10;

      const helmCol = player.armor[0] ? getArmorAccentColor(player.armor[0].itemId) : -1;
      const chestCol = player.armor[1] ? getArmorAccentColor(player.armor[1].itemId) : -1;
      const legsCol = player.armor[2] ? getArmorAccentColor(player.armor[2].itemId) : -1;
      const bootsCol = player.armor[3] ? getArmorAccentColor(player.armor[3].itemId) : -1;

      for (let ly = 0; ly < 16; ly++) {
        const py = drawY + ly;
        if (py < 0 || py >= HUD_Y) continue;
        const row = py * SCREEN_W;
        for (let lx = 0; lx < 8; lx++) {
          const px = drawX + lx;
          if (px < 0 || px >= SCREEN_W) continue;
          const sx = flip ? 7 - lx : lx;
          let raw = frameBmp[ly * 8 + sx]!;
          if (raw < 0) continue;

          if (hurtFlash) {
            this.egaIdx[row + px] = raw === Col.BLACK ? Col.BLACK : Col.LIGHT_RED;
            continue;
          }
          if (helmCol >= 0 && ly <= 2 && raw === Col.BROWN) raw = helmCol;
          else if (chestCol >= 0 && ly >= 6 && ly <= 9 && raw === Col.LIGHT_BLUE) raw = chestCol;
          else if (legsCol >= 0 && ly >= 10 && ly <= 12 && raw === Col.BLUE) raw = legsCol;
          else if (bootsCol >= 0 && ly >= 13 && raw === Col.DARK_GRAY) raw = bootsCol;

          this.egaIdx[row + px] =
            raw === Col.BLACK ? Col.BLACK : maskEgaColorByLight(raw, pLvl, px, py);
        }
      }

      // Minecart under player
      if (player.ridingCart) {
        const cartY = drawY + 11;
        if (cartY >= 0 && cartY + 4 < HUD_Y) {
          this.fillRect(drawX - 1, cartY, 10, 3, Col.DARK_GRAY);
          this.fillRect(drawX, cartY + 1, 8, 1, Col.LIGHT_GRAY);
          this.fillRect(drawX + 1, cartY + 3, 2, 2, Col.BLACK);
          this.fillRect(drawX + 5, cartY + 3, 2, 2, Col.BLACK);
        }
      }

      // Held tool / sword / bow pixel stroke
      const held = player.slots[player.selectedHotbar];
      if (held && (player.swingTicks > 0 || ITEMS[held.itemId]?.toolKind)) {
        const def = ITEMS[held.itemId];
        const handX = drawX + (player.facing > 0 ? 7 : 0);
        const handY = drawY + (player.swingTicks > 0 ? 6 + (player.swingTicks % 3) : 7);
        const toolCol =
          held.itemId.includes('wyrm')
            ? Col.LIGHT_MAGENTA
            : held.itemId.includes('colossus')
              ? Col.LIGHT_RED
              : held.itemId.startsWith('diamond')
                ? Col.LIGHT_CYAN
                : held.itemId.startsWith('gold')
                  ? Col.YELLOW
                  : held.itemId.startsWith('iron')
                    ? Col.WHITE
                    : held.itemId.startsWith('stone')
                      ? Col.LIGHT_GRAY
                      : Col.BROWN;
        const len = def?.toolKind === ToolKind.SWORD ? 6 : 4;
        for (let i = 0; i < len; i++) {
          const txp = handX + player.facing * i;
          const typ = handY - i + (player.swingTicks > 0 ? 2 : 0);
          if (txp >= 0 && txp < SCREEN_W && typ >= 0 && typ < HUD_Y) {
            this.egaIdx[typ * SCREEN_W + txp] = i < 2 ? Col.BROWN : toolCol;
          }
        }
      }
    }

    // PASS 5.5: Mobs & Multi-Phase Bosses
    for (const m of sim.mobs) {
      const def = MOB_DEFS[m.kind];
      const animF = Math.floor(m.animAccum / 5) % 2;
      const bmp = getMobBitmap(def.spriteKey, animF);
      if (!bmp) continue;

      const drawX = Math.round(m.px - camPx - Math.floor((bmp.w - def.w) * 0.5));
      const drawY = Math.round(m.py - camPy - (bmp.h - def.h));
      if (drawX + bmp.w < 0 || drawX >= SCREEN_W || drawY + bmp.h < 0 || drawY >= HUD_Y) continue;

      const mtx = Math.max(0, Math.min(width - 1, Math.floor((m.px + def.w * 0.5) / TILE_SIZE)));
      const mty = Math.max(0, Math.min(height - 1, Math.floor((m.py + def.h * 0.5) / TILE_SIZE)));
      const mLvl = def.boss ? 3 : Math.max(1, (light[mty * width + mtx] ?? 2) & 3);
      const flip = m.facing < 0;
      const hurtFlash = m.hurtTicks > 4;
      const boomerFlash = m.kind === 'boomer' && m.fuseTicks > 0 && (m.fuseTicks & 2) === 0;

      for (let ly = 0; ly < bmp.h; ly++) {
        const py = drawY + ly;
        if (py < 0 || py >= HUD_Y) continue;
        const row = py * SCREEN_W;
        for (let lx = 0; lx < bmp.w; lx++) {
          const px = drawX + lx;
          if (px < 0 || px >= SCREEN_W) continue;
          const sx = flip ? bmp.w - 1 - lx : lx;
          let raw = bmp.data[ly * bmp.w + sx]!;
          if (raw < 0) continue;

          if (boomerFlash) {
            this.egaIdx[row + px] = raw === Col.BLACK ? Col.BLACK : Col.WHITE;
            continue;
          }
          if (hurtFlash) {
            this.egaIdx[row + px] = raw === Col.BLACK ? Col.BLACK : Col.LIGHT_RED;
            continue;
          }
          if (m.kind === 'wolf' && m.tamed && ly === 3 && lx >= 4 && lx <= 6) {
            raw = Col.LIGHT_RED;
          }
          this.egaIdx[row + px] =
            raw === Col.BLACK || raw === Col.LIGHT_RED || raw === Col.YELLOW
              ? raw
              : maskEgaColorByLight(raw, mLvl, px, py);
        }
      }

      if (!def.boss && m.hp < m.maxHp) {
        const bw = Math.max(8, def.w);
        const bx = Math.round(m.px - camPx);
        const by = drawY - 3;
        if (by >= 0 && by < HUD_Y) {
          this.fillRect(bx, by, bw, 2, Col.BLACK);
          this.fillRect(bx, by, Math.max(1, Math.round((m.hp / m.maxHp) * bw)), 1, Col.LIGHT_RED);
        }
      }

      if (m.kind.startsWith('npc_') && Math.hypot(m.px - player.px, m.py - player.py) < 48) {
        const tag = `[E] ${def.name.slice(0, 6)}`;
        const tx = Math.round(m.px - camPx - tag.length * 2.5);
        const ty = drawY - 9;
        if (ty >= 2 && ty < HUD_Y - 8) {
          drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, tx, ty, tag, Col.LIGHT_CYAN, Col.BLACK, 1, 6);
        }
      }
    }

    // PASS 5.8: Projectiles
    for (const p of sim.projectiles) {
      const px = Math.round(p.px - camPx);
      const py = Math.round(p.py - camPy);
      if (px < 0 || px >= SCREEN_W || py < 0 || py >= HUD_Y) continue;
      if (p.kind === 'fireball') {
        this.fillRect(px - 1, py - 1, 3, 3, Col.LIGHT_RED);
        this.egaIdx[py * SCREEN_W + px] = Col.YELLOW;
      } else if (p.kind === 'rock') {
        this.fillRect(px - 1, py - 1, 3, 3, Col.DARK_GRAY);
        this.egaIdx[py * SCREEN_W + px] = Col.LIGHT_GRAY;
      } else {
        const col = p.kind === 'dart' ? Col.LIGHT_GREEN : p.fromPlayer ? Col.WHITE : Col.LIGHT_RED;
        this.fillRect(px - 1, py, 2, 1, col);
        this.egaIdx[py * SCREEN_W + px] = Col.YELLOW;
      }
    }

    // PASS 6: Dropped Items
    for (const d of sim.drops) {
      const bob = Math.round(Math.sin((sim.tickCount + d.id * 5) * 0.16));
      const sx = Math.round(d.px - camPx - 4);
      const sy = Math.round(d.py - camPy - 8 + bob);
      if (sx < -8 || sx >= SCREEN_W || sy < -8 || sy >= HUD_Y) continue;
      const dtx = Math.max(0, Math.min(width - 1, Math.floor(d.px / TILE_SIZE)));
      const dty = Math.max(0, Math.min(height - 1, Math.floor(d.py / TILE_SIZE)));
      const dLvl = Math.max(2, (light[dty * width + dtx] ?? 2) & 3);
      this.drawItemIcon(sx, sy, d.itemId, dLvl);
    }

    // PASS 6.5: Weather Particles (above surface only)
    if (sim.weather !== 'clear') {
      const count = sim.weather === 'storm' ? 46 : 28;
      for (let i = 0; i < count; i++) {
        const px = ((i * 53 + sim.tickCount * (sim.weather === 'snow' ? 1 : 3)) % SCREEN_W + SCREEN_W) % SCREEN_W;
        const py = ((i * 37 + sim.tickCount * (sim.weather === 'snow' ? 2 : 5)) % (HUD_Y - 4));
        const wtx = Math.max(0, Math.min(width - 1, Math.floor((camPx + px) / TILE_SIZE)));
        const wty = Math.floor((camPy + py) / TILE_SIZE);
        if (wty <= (world.surfaceY[wtx] ?? 0)) {
          if (sim.weather === 'snow') {
            this.egaIdx[py * SCREEN_W + px] = Col.WHITE;
          } else {
            this.egaIdx[py * SCREEN_W + px] = Col.LIGHT_CYAN;
            if (py + 1 < HUD_Y) this.egaIdx[(py + 1) * SCREEN_W + px] = Col.CYAN;
          }
        }
      }
    }

    // PASS 6.8: Floating Damage / Catch Numbers
    for (const ft of sim.floatingTexts) {
      const fx = Math.round(ft.px - camPx - ft.text.length * 3);
      const fy = Math.round(ft.py - camPy);
      if (fy >= 2 && fy < HUD_Y - 8) {
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, fx, fy, ft.text, ft.color, Col.BLACK, 1, 6);
      }
    }

    // PASS 7: High-Contrast White 8x8 Aim Corner Brackets
    if (ui.screen === 'playing') {
      const ax = sim.aimTx * TILE_SIZE - camPx;
      const ay = sim.aimTy * TILE_SIZE - camPy;
      if (ax >= -8 && ax < SCREEN_W && ay >= -8 && ay < HUD_Y) {
        const curCol =
          sim.options.mode === 'creative'
            ? sim.wallMode
              ? Col.LIGHT_CYAN
              : Col.YELLOW
            : !sim.aimInReach
              ? Col.LIGHT_RED
              : sim.wallMode
                ? Col.LIGHT_CYAN
                : Col.WHITE;
        const plot = (px: number, py: number) => {
          if (px >= 0 && px < SCREEN_W && py >= 0 && py < HUD_Y) {
            this.egaIdx[py * SCREEN_W + px] = curCol;
          }
        };
        plot(ax, ay); plot(ax + 1, ay); plot(ax, ay + 1);
        plot(ax + 7, ay); plot(ax + 6, ay); plot(ax + 7, ay + 1);
        plot(ax, ay + 7); plot(ax + 1, ay + 7); plot(ax, ay + 6);
        plot(ax + 7, ay + 7); plot(ax + 6, ay + 7); plot(ax + 7, ay + 6);
      }
    }
  }

  private renderMinimapOverlay(sim: DeepDigSim): void {
    const { world, player } = sim;
    const mx = SCREEN_W - 66;
    const my = 4;
    const mw = 62;
    const mh = 38;
    this.fillRect(mx, my, mw, mh, Col.BLACK);
    this.strokeRect(mx, my, mw, mh, Col.WHITE);

    const ptx = Math.floor((player.px + 3) / TILE_SIZE);
    const pty = Math.floor((player.py + 7) / TILE_SIZE);
    const scale = 2;
    const halfW = Math.floor((mw - 2) / 2) * scale;
    const halfH = Math.floor((mh - 2) / 2) * scale;

    for (let dy = 0; dy < mh - 2; dy++) {
      const wy = pty - Math.floor(halfH / 2) + dy * scale;
      if (wy < 0 || wy >= world.height) continue;
      for (let dx = 0; dx < mw - 2; dx++) {
        const wx = ptx - Math.floor(halfW / 2) + dx * scale;
        if (wx < 0 || wx >= world.width) continue;
        if (!isExplored(world, wx, wy)) continue;
        const b = world.blocks[wy * world.width + wx] as BlockId;
        const w = world.walls[wy * world.width + wx] as BlockId;
        let col = Col.BLACK;
        if (b === BlockId.WATER) col = Col.LIGHT_BLUE;
        else if (b === BlockId.LAVA) col = Col.LIGHT_RED;
        else if (b === BlockId.GRASS || b === BlockId.LEAVES) col = Col.GREEN;
        else if (b === BlockId.DIRT || b === BlockId.WOOD_LOG || b === BlockId.PLANKS) col = Col.BROWN;
        else if (b === BlockId.STONE || b === BlockId.DEEP_STONE) col = Col.DARK_GRAY;
        else if (b === BlockId.STONE_BRICKS || b === BlockId.CRACKED_BRICKS || b === BlockId.CHEST) col = Col.YELLOW;
        else if (b === BlockId.AIR) col = w !== BlockId.AIR ? Col.LIGHT_GRAY : Col.CYAN;
        else col = Col.LIGHT_GRAY;
        this.egaIdx[(my + 1 + dy) * SCREEN_W + (mx + 1 + dx)] = col;
      }
    }
    this.fillRect(mx + 30, my + 18, 2, 2, Col.WHITE);
  }

  private renderHud(sim: DeepDigSim, ui: DeepDigUiState): void {
    const { player, world } = sim;
    this.fillRect(0, HUD_Y, SCREEN_W, HUD_H, Col.BLACK);
    this.fillRect(0, HUD_Y, SCREEN_W, 1, Col.DARK_GRAY);

    const dn = getDayNightState(sim.worldTimeSec);
    const dayNum = Math.floor(sim.worldTimeSec / 720) + 1;

    if (sim.options.mode === 'creative') {
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        4,
        HUD_Y + 2,
        player.flying ? 'CREATIVE [FLY]' : 'CREATIVE MODE',
        Col.LIGHT_MAGENTA,
        null,
        1,
        7
      );
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        106,
        HUD_Y + 2,
        sim.selection ? `SEL:${Math.abs(sim.selection.x2 - sim.selection.x1) + 1}x${Math.abs(sim.selection.y2 - sim.selection.y1) + 1}` : '[G]SEL',
        Col.LIGHT_CYAN,
        null,
        1,
        7
      );
    } else {
      for (let i = 0; i < 10; i++) {
        const hpThreshold = (i + 1) * 2;
        const bmp =
          player.hp >= hpThreshold
            ? HEART_FULL_ART
            : player.hp === hpThreshold - 1
              ? HEART_HALF_ART
              : HEART_EMPTY_ART;
        this.drawBitmap8Masked(3 + i * 8, HUD_Y + 2, bmp, 3);
      }
      if (sim.options.hungerEnabled) {
        for (let i = 0; i < 10; i++) {
          const hThreshold = (i + 1) * 2;
          const bmp = player.hunger >= hThreshold ? HUNGER_FULL_ART : HUNGER_EMPTY_ART;
          this.drawBitmap8Masked(88 + i * 8, HUD_Y + 2, bmp, 3);
        }
      } else {
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 90, HUD_Y + 2, 'HUNGER:OFF', Col.DARK_GRAY);
      }
    }

    const clockBmp = dn.sunVisible ? CLOCK_DAY_ART : CLOCK_NIGHT_ART;
    this.drawBitmap8Masked(174, HUD_Y + 2, clockBmp, 3);
    drawDosTextIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      184,
      HUD_Y + 2,
      `D${dayNum} ${dn.clockText}`,
      dn.sunVisible ? Col.YELLOW : Col.LIGHT_CYAN,
      null,
      1,
      7
    );

    const def = getPlayerDefense(player);
    if (sim.wallMode) {
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 248, HUD_Y + 2, '[WALL]', Col.LIGHT_CYAN, null, 1, 7);
    } else if (sim.options.mode === 'hardcore') {
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 248, HUD_Y + 2, `HC D:${def}`, Col.LIGHT_RED, null, 1, 7);
    } else if (def > 0) {
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 248, HUD_Y + 2, `DEF:${def}`, Col.LIGHT_GREEN, null, 1, 7);
    } else {
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 248, HUD_Y + 2, `${dn.periodLabel}`, Col.LIGHT_GRAY, null, 1, 7);
    }

    // 9-slot hotbar
    for (let i = 0; i < 9; i++) {
      const sx = 3 + i * 16;
      const sy = HUD_Y + 10;
      const selected = i === player.selectedHotbar;
      this.fillRect(sx, sy, 14, 13, Col.BLACK);
      this.strokeRect(sx, sy, 14, 13, selected ? Col.YELLOW : Col.WHITE);
      if (selected) this.strokeRect(sx + 1, sy + 1, 12, 11, Col.YELLOW);
      this.clickableRects.push({ id: `hotbar:${i}`, x: sx, y: sy, w: 14, h: 13 });

      const stack = player.slots[i];
      if (stack) {
        this.drawItemIcon(sx + 3, sy + 2, stack.itemId);
        const itemDef = ITEMS[stack.itemId];
        if (itemDef?.maxDurability && stack.durability !== undefined) {
          const frac = Math.max(0, Math.min(1, stack.durability / itemDef.maxDurability));
          const barW = Math.max(1, Math.round(frac * 10));
          const barCol = frac > 0.5 ? Col.LIGHT_GREEN : frac > 0.2 ? Col.YELLOW : Col.LIGHT_RED;
          this.fillRect(sx + 2, sy + 10, 10, 1, Col.DARK_GRAY);
          this.fillRect(sx + 2, sy + 10, barW, 1, barCol);
        } else if (stack.count > 1) {
          const cnt = String(stack.count);
          drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, sx + 14 - cnt.length * 6, sy + 6, cnt, Col.WHITE, Col.BLACK, 1, 6);
        }
      }
    }

    const held = player.slots[player.selectedHotbar];
    const heldName = held ? ITEMS[held.itemId]?.shortName ?? held.itemId : 'HAND';
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 149, HUD_Y + 13, heldName.slice(0, 7), Col.YELLOW, null, 1, 6);

    // Compact clickable HUD action tabs
    const hudBtns: Array<{ id: string; lbl: string; x: number }> = [
      { id: 'hud_inv', lbl: '[I]', x: 196 },
      { id: 'hud_crf', lbl: '[C]', x: 218 },
      { id: 'hud_map', lbl: '[M]', x: 240 },
      { id: 'hud_ach', lbl: '[V]', x: 262 },
      { id: 'hud_art', lbl: '[9]', x: 284 },
    ];
    for (const b of hudBtns) {
      this.fillRect(b.x, HUD_Y + 11, 20, 11, Col.BLUE);
      this.strokeRect(b.x, HUD_Y + 11, 20, 11, Col.DARK_GRAY);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, b.x + 1, HUD_Y + 13, b.lbl, Col.WHITE, null, 1, 6);
      this.clickableRects.push({ id: b.id, x: b.x, y: HUD_Y + 11, w: 20, h: 11 });
    }

    // Air bubbles when submerged
    if (player.air < player.maxAir) {
      for (let i = 0; i < 10; i++) {
        const thresh = (i + 1) * 2;
        this.drawBitmap8Masked(
          3 + i * 8,
          HUD_Y - 10,
          player.air >= thresh ? BUBBLE_FULL_ART : BUBBLE_EMPTY_ART,
          3
        );
      }
    }

    if (player.eatTicks > 0) {
      this.fillRect(120, HUD_Y - 10, 80, 6, Col.BLACK);
      this.strokeRect(120, HUD_Y - 10, 80, 6, Col.YELLOW);
      this.fillRect(122, HUD_Y - 8, Math.round((player.eatTicks / 24) * 76), 2, Col.LIGHT_GREEN);
    }

    // Active Boss Health Bar
    const boss = sim.mobs.find((m) => MOB_DEFS[m.kind].boss);
    if (boss) {
      const bDef = MOB_DEFS[boss.kind];
      const bx = 56;
      const by = 4;
      const bw = 208;
      this.fillRect(bx, by, bw, 16, Col.BLACK);
      this.strokeRect(bx, by, bw, 16, boss.phase === 2 ? Col.LIGHT_RED : Col.YELLOW);
      const bTitle = `${bDef.name}${boss.phase > 0 ? ` PH${boss.phase + 1}` : ''} ${boss.hp}/${boss.maxHp}`;
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, by + 2, bTitle, Col.YELLOW, null, 1, 6);
      const fillW = Math.max(1, Math.round((boss.hp / boss.maxHp) * (bw - 8)));
      this.fillRect(bx + 4, by + 11, bw - 8, 3, Col.DARK_GRAY);
      this.fillRect(bx + 4, by + 11, fillW, 3, Col.LIGHT_RED);
    }

    // Achievement unlocked DOS popup
    if (ui.achBanner && ui.achBannerTimer > 0) {
      const ay = boss ? 22 : 4;
      this.fillRect(52, ay, 216, 22, Col.BLUE);
      this.strokeRect(52, ay, 216, 22, Col.YELLOW);
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, ay + 3, 'ACHIEVEMENT UNLOCKED!', Col.YELLOW, null, 1, 7);
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, ay + 12, ui.achBanner.name, Col.WHITE, null, 1, 7);
    } else if (ui.toastTimer > 0 && ui.toastText) {
      const msg = ui.toastText.slice(0, 42);
      const tw = Math.min(SCREEN_W - 8, msg.length * 7 + 8);
      const tx = Math.floor((SCREEN_W - tw) * 0.5);
      const modalOpen = ui.screen !== 'playing';
      const ty = modalOpen ? 1 : boss ? 24 : 5;
      const th = modalOpen ? 10 : 12;
      this.fillRect(tx, ty, tw, th, Col.BLUE);
      this.strokeRect(tx, ty, tw, th, Col.YELLOW);
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, ty + (modalOpen ? 1 : 2), msg, Col.YELLOW, Col.BLACK, 1, 7);
    }

    if (ui.showMinimap && ui.screen === 'playing') {
      this.renderMinimapOverlay(sim);
    }

    // Key 0 Debug Overlay + Interactive / Command Line
    if (ui.showDebug || ui.debugCmdOpen) {
      const ptx = Math.floor(player.px / TILE_SIZE);
      const pty = Math.floor(player.py / TILE_SIZE);
      const biome = BIOMES[(world.biomes[Math.max(0, Math.min(world.width - 1, ptx))] ?? 0) as BiomeId]?.name ?? '?';
      const aimInBounds =
        sim.aimTx >= 0 && sim.aimTx < world.width && sim.aimTy >= 0 && sim.aimTy < world.height;
      const aimIdx = sim.aimTy * world.width + sim.aimTx;
      const aimBlock = aimInBounds ? (world.blocks[aimIdx] as BlockId) : BlockId.AIR;
      const aimWall = aimInBounds ? (world.walls[aimIdx] as BlockId) : BlockId.AIR;
      const aimLight = aimInBounds ? world.light[aimIdx] : 0;

      this.fillRect(2, 2, 250, 42, Col.BLACK);
      this.strokeRect(2, 2, 250, 42, ui.debugCmdOpen ? Col.YELLOW : Col.DARK_GRAY);
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        5,
        4,
        `FPS:${Math.round(ui.fpsEstimate)} XY:${ptx},${pty} ${biome} MOBS:${sim.mobs.length}`,
        Col.LIGHT_GREEN,
        null,
        1,
        6
      );
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        5,
        13,
        `AIM:${BLOCKS[aimBlock].name} W:${BLOCKS[aimWall].name} L:${aimLight} ${sim.weather.toUpperCase()}`,
        Col.LIGHT_CYAN,
        null,
        1,
        6
      );
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        5,
        22,
        `SEED:${world.seed} ${world.width}x${world.height} ACH:${sim.achievementsUnlocked.size}/${ACHIEVEMENTS.length}`,
        Col.LIGHT_GRAY,
        null,
        1,
        6
      );
      const cmdStr = ui.debugCmdOpen
        ? `CMD>/${ui.debugCmdBuf}_`
        : ui.debugCmdResult
          ? `OUT:${ui.debugCmdResult}`
          : '[/] COMMAND CONSOLE';
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        5,
        32,
        cmdStr.slice(0, 38),
        ui.debugCmdOpen ? Col.YELLOW : Col.WHITE,
        null,
        1,
        6
      );
    }
  }

  private renderSlotBox(
    x: number,
    y: number,
    stack: ItemStack | null,
    selected: boolean,
    rectId: string
  ): void {
    this.fillRect(x, y, 16, 15, Col.BLACK);
    this.strokeRect(x, y, 16, 15, selected ? Col.YELLOW : Col.WHITE);
    if (selected) this.strokeRect(x + 1, y + 1, 14, 13, Col.YELLOW);
    this.clickableRects.push({ id: rectId, x, y, w: 16, h: 15 });

    if (stack) {
      this.drawItemIcon(x + 4, y + 3, stack.itemId);
      if (stack.count > 1) {
        const s = String(stack.count);
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, x + 15 - s.length * 6, y + 7, s, Col.WHITE, Col.BLACK, 1, 6);
      } else if (stack.durability !== undefined && ITEMS[stack.itemId]?.maxDurability) {
        const frac = Math.max(0, Math.min(1, stack.durability / ITEMS[stack.itemId]!.maxDurability!));
        this.fillRect(x + 2, y + 12, Math.max(1, Math.round(frac * 12)), 1, frac > 0.4 ? Col.LIGHT_GREEN : Col.LIGHT_RED);
      }
    }
  }

  private renderInventoryModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 38;
    const py = 20;
    const pw = 244;
    const ph = 144;
    this.drawPanel(px, py, pw, ph, 'INVENTORY');

    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 9; col++) {
        const slotIdx = row < 3 ? 9 + row * 9 + col : col;
        const sx = px + 10 + col * 18;
        const sy = py + 18 + row * 18 + (row === 3 ? 6 : 0);
        this.renderSlotBox(sx, sy, sim.player.slots[slotIdx] ?? null, ui.invCursor === slotIdx, `inv:${slotIdx}`);
      }
    }

    const armorLabels = ['H', 'C', 'L', 'B'];
    for (let a = 0; a < 4; a++) {
      const sx = px + 190;
      const sy = py + 18 + a * 18;
      this.renderSlotBox(sx, sy, sim.player.armor[a] ?? null, ui.invCursor === 36 + a, `inv:${36 + a}`);
      if (!sim.player.armor[a]) {
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, sx + 5, sy + 4, armorLabels[a]!, Col.DARK_GRAY);
      }
    }

    const def = getPlayerDefense(sim.player);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 180, py + 94, `DEF:${def}`, Col.LIGHT_GREEN, null, 1, 7);

    const targetStack =
      ui.invCursor < 36 ? sim.player.slots[ui.invCursor] : sim.player.armor[ui.invCursor - 36];
    const infoName = targetStack ? ITEMS[targetStack.itemId]?.name ?? targetStack.itemId : 'EMPTY SLOT';
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 10, py + 114, infoName.slice(0, 18), Col.YELLOW, null, 1, 7);
    if (ui.heldMoveStack) {
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 136,
        py + 114,
        `HOLD:${ITEMS[ui.heldMoveStack.itemId]?.shortName ?? ''}x${ui.heldMoveStack.count}`,
        Col.LIGHT_CYAN,
        null,
        1,
        6
      );
    }
    drawDosTextIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      px + 10,
      py + 128,
      'CLICK/ENT:SWAP  RMB/Q:EQUIP  [I/ESC]CLOSE',
      Col.LIGHT_GRAY,
      null,
      1,
      6
    );
  }

  private renderCreativeInventoryModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 14;
    const py = 16;
    const pw = 292;
    const ph = 158;
    this.drawPanel(px, py, pw, ph, 'CREATIVE CATALOG', Col.LIGHT_MAGENTA, Col.BLACK);

    // Tabs
    CREATIVE_TABS.forEach((tab, i) => {
      const tx = px + 8 + i * 46;
      const ty = py + 12;
      const active = ui.creativeTab === tab;
      this.fillRect(tx, ty, 44, 11, active ? Col.BLUE : Col.DARK_GRAY);
      this.strokeRect(tx, ty, 44, 11, active ? Col.YELLOW : Col.BLACK);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, tx + 3, ty + 2, tab.slice(0, 6), active ? Col.YELLOW : Col.WHITE, null, 1, 6);
      this.clickableRects.push({ id: `ctab:${i}`, x: tx, y: ty, w: 44, h: 11 });
    });

    const items = getCreativeTabItems(ui.creativeTab);
    const cols = 12;
    const rows = 4;
    const perPage = cols * rows;
    const maxScroll = Math.max(0, Math.ceil(items.length / cols) - rows);
    const scroll = Math.max(0, Math.min(maxScroll, ui.creativeScroll));
    const startIdx = scroll * cols;
    const cursor = Math.max(0, Math.min(items.length - 1, ui.creativeCursor));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = startIdx + r * cols + c;
        if (idx >= items.length) break;
        const itemId = items[idx]!;
        const sx = px + 10 + c * 18;
        const sy = py + 26 + r * 17;
        this.renderSlotBox(sx, sy, { itemId, count: 1 }, cursor === idx, `citem:${idx}`);
      }
    }

    // Scroll buttons
    this.fillRect(px + 234, py + 26, 46, 12, Col.BLUE);
    this.strokeRect(px + 234, py + 26, 46, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 240, py + 29, '^ UP', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'cscroll_up', x: px + 234, y: py + 26, w: 46, h: 12 });

    this.fillRect(px + 234, py + 42, 46, 12, Col.BLUE);
    this.strokeRect(px + 234, py + 42, 46, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 238, py + 45, 'v DN', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'cscroll_dn', x: px + 234, y: py + 42, w: 46, h: 12 });

    this.fillRect(px + 234, py + 62, 46, 12, Col.GREEN);
    this.strokeRect(px + 234, py + 62, 46, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 238, py + 65, 'SURV I', Col.WHITE, null, 1, 6);
    this.clickableRects.push({ id: 'cinv_switch', x: px + 234, y: py + 62, w: 46, h: 12 });

    const selId = items[cursor];
    const selName = selId ? ITEMS[selId]?.name ?? selId : 'NONE';
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 10, py + 96, `${selName.slice(0, 22)}  [ENT/CLK:TAKE]`, Col.YELLOW, null, 1, 6);

    // Time of day + Spawn + Blueprint actions
    const tBtns: Array<{ id: string; lbl: string; x: number; col: number }> = [
      { id: 'ctime:dawn', lbl: 'DAWN', x: px + 10, col: Col.MAGENTA },
      { id: 'ctime:day', lbl: 'DAY', x: px + 46, col: Col.CYAN },
      { id: 'ctime:dusk', lbl: 'DUSK', x: px + 76, col: Col.RED },
      { id: 'ctime:night', lbl: 'NIGHT', x: px + 112, col: Col.BLUE },
      { id: 'cspawn', lbl: 'SET SPAWN', x: px + 154, col: Col.GREEN },
      { id: 'cclear', lbl: 'CLR INV', x: px + 220, col: Col.RED },
    ];
    for (const b of tBtns) {
      const bw = b.lbl.length * 6 + 6;
      this.fillRect(b.x, py + 110, bw, 12, b.col);
      this.strokeRect(b.x, py + 110, bw, 12, Col.WHITE);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, b.x + 3, py + 113, b.lbl, Col.WHITE, null, 1, 6);
      this.clickableRects.push({ id: b.id, x: b.x, y: py + 110, w: bw, h: 12 });
    }

    const bpBtns: Array<{ id: string; lbl: string; x: number }> = [
      { id: 'ccopy', lbl: 'COPY SEL', x: px + 10 },
      { id: 'cpaste', lbl: 'PASTE AT AIM', x: px + 72 },
      { id: 'cclose', lbl: 'CLOSE [ESC]', x: px + 206 },
    ];
    for (const b of bpBtns) {
      const bw = b.lbl.length * 6 + 8;
      this.fillRect(b.x, py + 129, bw, 13, Col.BLUE);
      this.strokeRect(b.x, py + 129, bw, 13, Col.WHITE);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, b.x + 4, py + 132, b.lbl, Col.YELLOW, null, 1, 6);
      this.clickableRects.push({ id: b.id, x: b.x, y: py + 129, w: bw, h: 13 });
    }
    void perPage;
  }

  private renderCraftingModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 22;
    const py = 18;
    const pw = 276;
    const ph = 148;
    const recipes = getVisibleRecipes(sim);
    const hasBench = recipes.some((r) => r.station === 'workbench');
    this.drawPanel(px, py, pw, ph, hasBench ? 'WORKBENCH CRAFTING' : 'HAND CRAFTING');

    const visibleRows = 9;
    const maxScroll = Math.max(0, recipes.length - visibleRows);
    const scroll = Math.max(0, Math.min(maxScroll, ui.craftScroll));
    const cursor = Math.max(0, Math.min(recipes.length - 1, ui.craftCursor));

    for (let i = 0; i < visibleRows; i++) {
      const idx = scroll + i;
      if (idx >= recipes.length) break;
      const rec = recipes[idx]!;
      const ry = py + 18 + i * 13;
      const isSel = idx === cursor;
      const craftable = rec.ingredients.every((ing) => countItemInSlots(sim.player.slots, ing.itemId) >= ing.count);

      if (isSel) {
        this.fillRect(px + 8, ry - 1, 134, 12, Col.BLUE);
        this.strokeRect(px + 8, ry - 1, 134, 12, Col.YELLOW);
      }
      this.clickableRects.push({ id: `craft_row:${idx}`, x: px + 8, y: ry - 1, w: 134, h: 12 });

      this.drawItemIcon(px + 10, ry + 1, rec.outItem);
      const outDef = ITEMS[rec.outItem];
      const suffix = rec.id === 'torch_coal' ? '(C)' : rec.id === 'torch_charcoal' ? '(CH)' : '';
      const label = `${outDef?.shortName ?? rec.outItem}${suffix}${rec.outCount > 1 ? 'x' + rec.outCount : ''}`;
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 22,
        ry + 1,
        label.slice(0, 15),
        craftable ? (isSel ? Col.YELLOW : Col.WHITE) : Col.DARK_GRAY,
        null,
        1,
        7
      );
    }

    const selRecipe: CraftRecipe | undefined = recipes[cursor];
    this.fillRect(px + 148, py + 16, 118, 102, Col.BLACK);
    this.strokeRect(px + 148, py + 16, 118, 102, Col.DARK_GRAY);

    if (selRecipe) {
      const outName = ITEMS[selRecipe.outItem]?.name ?? selRecipe.outItem;
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 153, py + 20, outName.slice(0, 14), Col.YELLOW, null, 1, 7);
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 153,
        py + 31,
        `MAKES: ${selRecipe.outCount}`,
        Col.LIGHT_CYAN,
        null,
        1,
        7
      );
      let allMet = true;
      selRecipe.ingredients.forEach((ing, j) => {
        const have = countItemInSlots(sim.player.slots, ing.itemId);
        if (have < ing.count) allMet = false;
        const iy = py + 46 + j * 14;
        this.drawItemIcon(px + 153, iy, ing.itemId);
        const ingName = ITEMS[ing.itemId]?.shortName ?? ing.itemId;
        drawDosTextIndexed(
          this.egaIdx,
          SCREEN_W,
          SCREEN_H,
          px + 165,
          iy + 1,
          `${ingName.slice(0, 6)} ${have}/${ing.count}`,
          have >= ing.count ? Col.LIGHT_GREEN : Col.LIGHT_RED,
          null,
          1,
          7
        );
      });

      const btnX = px + 158;
      const btnY = py + 100;
      this.fillRect(btnX, btnY, 96, 13, allMet ? Col.GREEN : Col.DARK_GRAY);
      this.strokeRect(btnX, btnY, 96, 13, allMet ? Col.WHITE : Col.BLACK);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, btnX + 12, btnY + 3, 'CRAFT [ENT]', allMet ? Col.WHITE : Col.LIGHT_GRAY, null, 1, 7);
      this.clickableRects.push({ id: 'craft_exec', x: btnX, y: btnY, w: 96, h: 13 });
    }

    drawDosTextIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      px + 10,
      py + 132,
      hasBench ? 'WORKBENCH ACTIVE  [C/ESC]CLOSE' : 'STAND NEAR BENCH FOR TOOLS/ARMOR',
      Col.LIGHT_GRAY,
      null,
      1,
      7
    );
  }

  private renderFurnaceModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 38;
    const py = 16;
    const pw = 244;
    const ph = 152;
    this.drawPanel(px, py, pw, ph, 'FURNACE');

    const furn: FurnaceEntity | undefined = sim.furnaces.get(ui.activeFurnaceIdx);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 36, py + 16, 'IN', Col.LIGHT_GRAY, null, 1, 7);
    this.renderSlotBox(px + 34, py + 25, furn?.input ?? null, ui.furnaceCursor === 0, 'furn:0');

    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 76, py + 16, 'FUEL', Col.LIGHT_RED, null, 1, 7);
    this.renderSlotBox(px + 80, py + 25, furn?.fuel ?? null, ui.furnaceCursor === 1, 'furn:1');

    const burning = (furn?.burnLeft ?? 0) > 0;
    const burnFrac = furn && furn.burnMax > 0 ? furn.burnLeft / furn.burnMax : 0;
    const cookFrac = furn && furn.cookMax > 0 ? furn.cookProgress / furn.cookMax : 0;
    this.fillRect(px + 108, py + 28, 36, 8, Col.BLACK);
    this.strokeRect(px + 108, py + 28, 36, 8, burning ? Col.LIGHT_RED : Col.DARK_GRAY);
    this.fillRect(px + 110, py + 30, Math.round(cookFrac * 32), 4, Col.YELLOW);
    if (burning) {
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 112,
        py + 16,
        `BURN ${Math.ceil(burnFrac * 100)}%`,
        Col.LIGHT_RED,
        null,
        1,
        6
      );
    }

    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 154, py + 16, 'OUT', Col.YELLOW, null, 1, 7);
    this.renderSlotBox(px + 156, py + 25, furn?.output ?? null, ui.furnaceCursor === 2, 'furn:2');

    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 9; col++) {
        const slotIdx = row < 3 ? 9 + row * 9 + col : col;
        const fIdx = 3 + slotIdx;
        const sx = px + 40 + col * 18;
        const sy = py + 52 + row * 17 + (row === 3 ? 4 : 0);
        this.renderSlotBox(sx, sy, sim.player.slots[slotIdx] ?? null, ui.furnaceCursor === fIdx, `furn:${fIdx}`);
      }
    }

    const hint =
      ui.furnaceCursor >= 3 && sim.player.slots[ui.furnaceCursor - 3] && FUELS[sim.player.slots[ui.furnaceCursor - 3]!.itemId]
        ? 'ENT:LOAD FUEL / SMELT  [E/ESC]CLOSE'
        : 'CLICK/ENT:TRANSFER SLOT  [E/ESC]CLOSE';
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 14, py + 136, hint, Col.LIGHT_GRAY, null, 1, 6);
  }

  private renderChestModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 38;
    const py = 12;
    const pw = 244;
    const ph = 158;
    this.drawPanel(px, py, pw, ph, 'WOODEN CHEST');

    const chest = sim.chests.get(ui.activeChestIdx) ?? [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 9; col++) {
        const cIdx = row * 9 + col;
        const sx = px + 40 + col * 18;
        const sy = py + 16 + row * 16;
        this.renderSlotBox(sx, sy, chest[cIdx] ?? null, ui.chestCursor === cIdx, `chest:${cIdx}`);
      }
    }

    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 9; col++) {
        const slotIdx = row < 3 ? 9 + row * 9 + col : col;
        const cIdx = 27 + slotIdx;
        const sx = px + 40 + col * 18;
        const sy = py + 72 + row * 16 + (row === 3 ? 4 : 0);
        this.renderSlotBox(sx, sy, sim.player.slots[slotIdx] ?? null, ui.chestCursor === cIdx, `chest:${cIdx}`);
      }
    }

    drawDosTextIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      px + 22,
      py + 144,
      'CLICK/ENT:TRANSFER ITEM  [E/ESC]CLOSE',
      Col.LIGHT_GRAY,
      null,
      1,
      6
    );
  }

  private renderAchievementsModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const px = 16;
    const py = 16;
    const pw = 288;
    const ph = 158;
    const unlocked = sim.achievementsUnlocked.size;
    this.drawPanel(px, py, pw, ph, `ACHIEVEMENTS (${unlocked}/${ACHIEVEMENTS.length})`, Col.YELLOW, Col.BLACK);

    if (sim.creativeUsed) {
      this.fillRect(px + 10, py + 12, pw - 20, 10, Col.RED);
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 14, 'DISABLED: CREATIVE MODE USED', Col.WHITE, null, 1, 6);
    }

    const perPage = 6;
    const maxScroll = Math.max(0, ACHIEVEMENTS.length - perPage);
    const scroll = Math.max(0, Math.min(maxScroll, ui.achievementsScroll));
    const topY = sim.creativeUsed ? py + 25 : py + 15;
    const rowStep = sim.creativeUsed ? 19 : 20;

    for (let i = 0; i < perPage; i++) {
      const ach = ACHIEVEMENTS[scroll + i];
      if (!ach) break;
      const ry = topY + i * rowStep;
      const done = sim.achievementsUnlocked.has(ach.id);
      const val = Math.min(ach.target, sim.achievementStats[ach.statKey] ?? 0);

      this.fillRect(px + 10, ry, pw - 20, 17, done ? Col.BLUE : Col.BLACK);
      this.strokeRect(px + 10, ry, pw - 20, 17, done ? Col.YELLOW : Col.DARK_GRAY);

      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 14,
        ry + 2,
        `${done ? '[*]' : '[ ]'} ${ach.name}`,
        done ? Col.YELLOW : Col.WHITE,
        null,
        1,
        6
      );
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 14,
        ry + 9,
        ach.desc.slice(0, 32),
        done ? Col.LIGHT_CYAN : Col.LIGHT_GRAY,
        null,
        1,
        6
      );
      const progTxt = `${val}/${ach.target}`;
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + pw - 16 - progTxt.length * 6,
        ry + 2,
        progTxt,
        done ? Col.LIGHT_GREEN : Col.LIGHT_GRAY,
        null,
        1,
        6
      );
    }

    this.fillRect(px + 10, py + 141, 46, 12, Col.BLUE);
    this.strokeRect(px + 10, py + 141, 46, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 14, py + 144, '< PREV', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'ach_prev', x: px + 10, y: py + 141, w: 46, h: 12 });

    this.fillRect(px + pw - 56, py + 141, 46, 12, Col.BLUE);
    this.strokeRect(px + pw - 56, py + 141, 46, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + pw - 52, py + 144, 'NEXT >', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'ach_next', x: px + pw - 56, y: py + 141, w: 46, h: 12 });

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 144, '[UP/DN] SCROLL  [V/ESC] CLOSE', Col.LIGHT_GRAY, null, 1, 6);
  }

  private renderWorldMapModal(sim: DeepDigSim): void {
    const px = 10;
    const py = 16;
    const pw = 300;
    const ph = 158;
    this.drawPanel(px, py, pw, ph, 'WORLD MAP (EXPLORED)', Col.LIGHT_CYAN, Col.BLACK);

    const { world, player } = sim;
    const mapX = px + 10;
    const mapY = py + 14;
    const mapW = 280;
    const mapH = 126;
    this.fillRect(mapX, mapY, mapW, mapH, Col.BLACK);
    this.strokeRect(mapX, mapY, mapW, mapH, Col.DARK_GRAY);

    for (let dy = 0; dy < mapH; dy++) {
      const wy = Math.min(world.height - 1, Math.floor((dy / mapH) * world.height));
      for (let dx = 0; dx < mapW; dx++) {
        const wx = Math.min(world.width - 1, Math.floor((dx / mapW) * world.width));
        if (!isExplored(world, wx, wy)) continue;
        const b = world.blocks[wy * world.width + wx] as BlockId;
        const w = world.walls[wy * world.width + wx] as BlockId;
        let col = Col.BLACK;
        if (b === BlockId.WATER) col = Col.LIGHT_BLUE;
        else if (b === BlockId.LAVA) col = Col.LIGHT_RED;
        else if (b === BlockId.GRASS || b === BlockId.LEAVES) col = Col.GREEN;
        else if (b === BlockId.DIRT || b === BlockId.WOOD_LOG || b === BlockId.PLANKS) col = Col.BROWN;
        else if (b === BlockId.STONE || b === BlockId.DEEP_STONE) col = Col.DARK_GRAY;
        else if (b === BlockId.STONE_BRICKS || b === BlockId.CRACKED_BRICKS || b === BlockId.CHEST || b === BlockId.ALTAR) col = Col.YELLOW;
        else if (b === BlockId.AIR) col = w !== BlockId.AIR ? Col.LIGHT_GRAY : Col.BLUE;
        else col = Col.LIGHT_GRAY;
        this.egaIdx[(mapY + dy) * SCREEN_W + (mapX + dx)] = col;
      }
    }

    // Spawn marker
    const sx = mapX + Math.round((world.spawnX / world.width) * (mapW - 1));
    const sy = mapY + Math.round((world.spawnY / world.height) * (mapH - 1));
    this.fillRect(sx - 1, sy - 1, 3, 3, Col.YELLOW);

    // Player marker
    const plx = mapX + Math.round((player.px / TILE_SIZE / world.width) * (mapW - 1));
    const ply = mapY + Math.round((player.py / TILE_SIZE / world.height) * (mapH - 1));
    this.fillRect(plx - 1, ply - 1, 3, 3, (sim.tickCount & 8) === 0 ? Col.WHITE : Col.LIGHT_RED);

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 145, 'WHITE:YOU  YELLOW:SPAWN/RUINS  [TAB/ESC]CLOSE', Col.LIGHT_GRAY, null, 1, 6);
  }

  private renderSignEditModal(ui: DeepDigUiState): void {
    const px = 40;
    const py = 58;
    const pw = 240;
    const ph = 74;
    this.drawPanel(px, py, pw, ph, 'EDIT SIGN TEXT', Col.YELLOW, Col.BLACK);
    this.fillRect(px + 12, py + 24, pw - 24, 16, Col.BLUE);
    this.strokeRect(px + 12, py + 24, pw - 24, 16, Col.WHITE);
    drawDosTextIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      px + 16,
      py + 28,
      (ui.signEditBuf + '_').slice(-32),
      Col.YELLOW,
      null,
      1,
      6
    );
    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 52, '[ENTER] SAVE SIGN   [ESC] CANCEL', Col.LIGHT_GRAY, null, 1, 6);
  }

  private renderNpcTradeModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const npc = sim.mobs.find((m) => m.id === sim.activeNpcId);
    const title = npc ? `TRADING: ${MOB_DEFS[npc.kind].name}` : 'TRADER';
    const px = 34;
    const py = 26;
    const pw = 252;
    const ph = 142;
    this.drawPanel(px, py, pw, ph, title, Col.LIGHT_CYAN, Col.BLACK);

    const coins = countItemInSlots(sim.player.slots, 'gold_coin');
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 14, py + 16, `YOUR COINS: ${coins}`, Col.YELLOW, null, 1, 7);

    const offers = npc ? getNpcOffers(npc.kind) : [];
    offers.forEach((o, i) => {
      const ry = py + 32 + i * 18;
      const sel = ui.npcTradeCursor === i;
      const afford = coins >= o.costCount;
      this.fillRect(px + 12, ry, pw - 24, 15, sel ? Col.BLUE : Col.BLACK);
      this.strokeRect(px + 12, ry, pw - 24, 15, sel ? Col.YELLOW : Col.DARK_GRAY);
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 16,
        ry + 4,
        `${o.label}`,
        afford ? Col.WHITE : Col.DARK_GRAY,
        null,
        1,
        6
      );
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + pw - 68,
        ry + 4,
        `${o.costCount} COIN`,
        afford ? Col.YELLOW : Col.LIGHT_RED,
        null,
        1,
        6
      );
      this.clickableRects.push({ id: `npc_offer:${i}`, x: px + 12, y: ry, w: pw - 24, h: 15 });
    });

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 124, '[ENTER/CLICK] BUY   [ESC] CLOSE', Col.LIGHT_GRAY, null, 1, 6);
  }

  private renderTileSheetModal(ui: DeepDigUiState): void {
    this.fillRect(0, 0, SCREEN_W, SCREEN_H, Col.BLUE);
    this.drawPanel(6, 6, 308, 188, 'EGA TILE SHEET (4X)', Col.YELLOW, Col.BLACK);

    const totalPages = getTileSheetPageCount();
    const page = ((ui.tileSheetPage % totalPages) + totalPages) % totalPages;
    const startIdx = page * TILE_SHEET_PER_PAGE;

    for (let i = 0; i < TILE_SHEET_PER_PAGE; i++) {
      const entry = TILE_SHEET_CATALOG[startIdx + i];
      if (!entry) break;
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cellX = 16 + col * 74;
      const cellY = 19 + row * 77;

      this.fillRect(cellX, cellY, 68, 76, Col.DARK_GRAY);
      this.strokeRect(cellX, cellY, 68, 76, Col.LIGHT_GRAY);

      const scale = 4;
      const drawW = entry.w * scale;
      const drawH = entry.h * scale;
      const sprX = cellX + Math.floor((68 - drawW) * 0.5);
      const sprY = entry.h === 16 ? cellY + 2 : cellY + 14;

      this.fillRect(sprX - 1, sprY - 1, drawW + 2, drawH + 2, Col.BLUE);
      this.drawBitmapScaled(sprX, sprY, entry.w, entry.h, entry.bitmap, scale);

      const lbl = entry.name.slice(0, 9);
      const lblX = cellX + Math.floor((68 - lbl.length * 6) * 0.5);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, lblX, cellY + 67, lbl, Col.YELLOW, Col.BLACK, 1, 6);
    }

    this.fillRect(14, 177, 42, 12, Col.BLUE);
    this.strokeRect(14, 177, 42, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 18, 179, '<PREV', Col.YELLOW, null, 1, 7);
    this.clickableRects.push({ id: 'ts_prev', x: 14, y: 177, w: 42, h: 12 });

    this.fillRect(264, 177, 42, 12, Col.BLUE);
    this.strokeRect(264, 177, 42, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 268, 179, 'NEXT>', Col.YELLOW, null, 1, 7);
    this.clickableRects.push({ id: 'ts_next', x: 264, y: 177, w: 42, h: 12 });

    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      179,
      `PAGE ${page + 1}/${totalPages}  [9/ESC] EXIT`,
      Col.WHITE,
      Col.BLACK,
      1,
      7
    );
  }

  private renderTitleScreen(ui: DeepDigUiState): void {
    this.renderSkyAndBackdrop(null, ui.titleClock * 16, 0, 140, false);

    for (let row = 0; row < 7; row++) {
      const py = 144 + row * 8;
      const b = row === 0 ? BlockId.GRASS : row < 3 ? BlockId.DIRT : BlockId.STONE;
      for (let col = 0; col < VIEW_TILES_X; col++) {
        const bmp = getTileBitmap(b, hashCoords(col, row, 1989), 0);
        if (bmp) this.drawBitmap8Masked(col * 8, py, bmp, 3);
      }
    }

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 22, GAME_TITLE, Col.BROWN, Col.BLACK, 4, 8);
    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 20, GAME_TITLE, Col.YELLOW, null, 4, 8);
    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      60,
      '1989 EGA MINING, BOSSES & SURVIVAL',
      Col.WHITE,
      Col.BLACK,
      1,
      7
    );

    const mx = 84;
    const my = 78;
    const mw = 152;
    const mh = 76;
    this.drawPanel(mx, my, mw, mh, undefined, Col.LIGHT_CYAN, Col.BLACK);

    const items = ['NEW WORLD', 'LOAD WORLD', 'OPTIONS', 'QUIT'];
    items.forEach((label, i) => {
      const iy = my + 12 + i * 14;
      const sel = ui.titleCursor === i;
      if (sel) {
        this.fillRect(mx + 10, iy - 1, mw - 20, 11, Col.BLUE);
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, mx + 14, iy + 1, '►', Col.YELLOW);
      }
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        mx + 26,
        iy + 1,
        label,
        sel ? Col.YELLOW : Col.WHITE,
        Col.BLACK
      );
      this.clickableRects.push({ id: `title:${i}`, x: mx + 10, y: iy - 1, w: mw - 20, h: 12 });
    });

    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      184,
      '[UP/DN] RUN  [9] TILE SHEET  [ESC] DOS',
      Col.WHITE,
      Col.BLACK,
      1,
      7
    );
  }

  private renderCreateWorldModal(ui: DeepDigUiState): void {
    this.renderSkyAndBackdrop(null, ui.titleClock * 10, 0, 180);
    const px = 14;
    const py = 10;
    const pw = 292;
    const ph = 180;
    this.drawPanel(px, py, pw, ph, 'CREATE NEW WORLD', Col.LIGHT_CYAN, Col.BLACK);

    const o = ui.createOptions;
    const preset = WORLD_SIZE_PRESETS[o.sizePresetIdx] ?? WORLD_SIZE_PRESETS[1]!;
    const mem = estimateWorldMemoryStats(o.width, o.height);

    const nameDisp =
      ui.createInputField === 'name' ? `${ui.createInputBuf}_` : o.name;
    const seedDisp =
      ui.createInputField === 'seed' ? `${ui.createInputBuf}_` : String(o.seed);
    const widthDisp =
      ui.createInputField === 'width' ? `${ui.createInputBuf}_` : String(o.width);
    const heightDisp =
      ui.createInputField === 'height' ? `${ui.createInputBuf}_` : String(o.height);

    const rows: Array<{ label: string; extra?: string; col?: number }> = [
      { label: `WORLD NAME : ${nameDisp.slice(0, 16)}` },
      { label: `SEED       : ${seedDisp.slice(0, 12)}` },
      { label: `SIZE PRESET: ${preset.label}` },
      {
        label: `DIMENSIONS : ${widthDisp} x ${heightDisp}`,
        extra: mem.hugeWarning ? `HUGE! ${mem.ramMb}MB` : `${mem.ramMb}MB/${mem.saveKb}KB`,
        col: mem.hugeWarning ? Col.LIGHT_RED : Col.LIGHT_CYAN,
      },
      {
        label: `GAME MODE  : ${o.mode.toUpperCase()}`,
        col: o.mode === 'hardcore' ? Col.LIGHT_RED : o.mode === 'creative' ? Col.LIGHT_MAGENTA : Col.LIGHT_GREEN,
      },
      { label: `DIFFICULTY : ${o.difficulty.toUpperCase()}` },
      { label: `TERRAIN    : ${o.terrain.toUpperCase()}` },
      { label: `CAVES:${o.caveDensity.toUpperCase()}  ORES:${o.oreRichness.toUpperCase()}` },
      {
        label: `HNG:${o.hungerEnabled ? 'ON' : 'OFF'} KEEP:${o.keepInventoryOnDeath ? 'ON' : 'OFF'} KIT:${o.starterKit ? 'ON' : 'OFF'}`,
      },
    ];

    rows.forEach((r, i) => {
      const ry = py + 17 + i * 14;
      const sel = ui.createCursor === i;
      if (sel) this.fillRect(px + 10, ry - 1, pw - 20, 12, Col.BLUE);
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 14,
        ry + 1,
        r.label,
        sel ? Col.YELLOW : (r.col ?? Col.WHITE),
        null,
        1,
        6
      );
      if (r.extra) {
        drawDosTextIndexed(
          this.egaIdx,
          SCREEN_W,
          SCREEN_H,
          px + pw - 14 - r.extra.length * 6,
          ry + 1,
          r.extra,
          r.col ?? Col.LIGHT_CYAN,
          null,
          1,
          6
        );
      }
      this.clickableRects.push({ id: `cw_row:${i}`, x: px + 10, y: ry - 1, w: pw - 56, h: 12 });
    });

    // Randomize Seed mini-button
    this.fillRect(px + pw - 44, py + 30, 32, 12, Col.GREEN);
    this.strokeRect(px + pw - 44, py + 30, 32, 12, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + pw - 40, py + 32, 'RND', Col.WHITE, null, 1, 6);
    this.clickableRects.push({ id: 'cw_rnd', x: px + pw - 44, y: py + 30, w: 32, h: 12 });

    // Bottom Action Buttons (row 9 = Create, row 10 = Back)
    const createSel = ui.createCursor === 9;
    this.fillRect(px + 20, py + 147, 120, 16, createSel ? Col.LIGHT_GREEN : Col.GREEN);
    this.strokeRect(px + 20, py + 147, 120, 16, createSel ? Col.YELLOW : Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 36, py + 151, 'CREATE WORLD', createSel ? Col.BLACK : Col.WHITE, null, 1, 7);
    this.clickableRects.push({ id: 'cw_create', x: px + 20, y: py + 147, w: 120, h: 16 });

    const backSel = ui.createCursor === 10;
    this.fillRect(px + 164, py + 147, 100, 16, backSel ? Col.BLUE : Col.DARK_GRAY);
    this.strokeRect(px + 164, py + 147, 100, 16, backSel ? Col.YELLOW : Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 196, py + 151, 'BACK', backSel ? Col.YELLOW : Col.WHITE, null, 1, 7);
    this.clickableRects.push({ id: 'cw_back', x: px + 164, y: py + 147, w: 100, h: 16 });

    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      py + 167,
      ui.createInputField !== 'none'
        ? 'TYPE VALUE, [ENTER] ACCEPT, [ESC] CANCEL'
        : '[UP/DN] ROW  [L/R/ENT] EDIT/TOGGLE',
      Col.LIGHT_GRAY,
      null,
      1,
      6
    );
  }

  private renderLoadWorldModal(ui: DeepDigUiState): void {
    this.renderSkyAndBackdrop(null, ui.titleClock * 10, 0, 180);
    const px = 14;
    const py = 14;
    const pw = 292;
    const ph = 172;
    this.drawPanel(px, py, pw, ph, `LOAD WORLD (${MAX_SAVE_SLOTS} SLOTS)`);

    const perPage = 4;
    const maxScroll = Math.max(0, MAX_SAVE_SLOTS - perPage);
    const scroll = Math.max(0, Math.min(maxScroll, ui.loadScroll));

    for (let i = 0; i < perPage; i++) {
      const slotIdx = scroll + i;
      const slot = ui.loadSlots[slotIdx];
      const ry = py + 18 + i * 32;
      const sel = ui.loadSlotCursor === slotIdx;
      this.fillRect(px + 10, ry, pw - 20, 28, sel ? Col.BLUE : Col.BLACK);
      this.strokeRect(px + 10, ry, pw - 20, 28, sel ? Col.YELLOW : Col.DARK_GRAY);
      this.clickableRects.push({ id: `load_slot:${slotIdx}`, x: px + 10, y: ry, w: pw - 104, h: 28 });

      if (!slot || slot.empty) {
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 16, ry + 10, `SLOT ${slotIdx + 1}: [EMPTY]`, Col.LIGHT_GRAY);
      } else {
        const mins = Math.floor(slot.playTimeSec / 60);
        const secs = Math.floor(slot.playTimeSec % 60);
        const nameLabel =
          ui.renameSlotIdx === slotIdx
            ? `REN:${ui.renameSlotBuf}_`
            : `${slotIdx + 1}. ${slot.name} (${slot.width}x${slot.height})`;
        drawDosTextIndexed(
          this.egaIdx,
          SCREEN_W,
          SCREEN_H,
          px + 14,
          ry + 4,
          nameLabel.slice(0, 28),
          sel ? Col.YELLOW : Col.WHITE,
          Col.BLACK,
          1,
          6
        );
        drawDosTextIndexed(
          this.egaIdx,
          SCREEN_W,
          SCREEN_H,
          px + 14,
          ry + 16,
          `${slot.mode.toUpperCase().slice(0, 4)}/${slot.difficulty.toUpperCase().slice(0, 4)} S:${slot.seed} ${mins}M${String(secs).padStart(2, '0')}S`,
          Col.LIGHT_CYAN,
          null,
          1,
          6
        );

        const rx = px + pw - 92;
        this.fillRect(rx, ry + 6, 24, 16, Col.GREEN);
        this.strokeRect(rx, ry + 6, 24, 16, Col.WHITE);
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, rx + 3, ry + 10, 'REN', Col.WHITE, null, 1, 6);
        this.clickableRects.push({ id: `ren_slot:${slotIdx}`, x: rx, y: ry + 6, w: 24, h: 16 });

        const cx = px + pw - 64;
        this.fillRect(cx, ry + 6, 24, 16, Col.CYAN);
        this.strokeRect(cx, ry + 6, 24, 16, Col.WHITE);
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, cx + 3, ry + 10, 'DUP', Col.BLACK, null, 1, 6);
        this.clickableRects.push({ id: `dup_slot:${slotIdx}`, x: cx, y: ry + 6, w: 24, h: 16 });

        const dx = px + pw - 36;
        this.fillRect(dx, ry + 6, 24, 16, Col.RED);
        this.strokeRect(dx, ry + 6, 24, 16, Col.WHITE);
        drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, dx + 3, ry + 10, 'DEL', Col.WHITE, null, 1, 6);
        this.clickableRects.push({ id: `del_slot:${slotIdx}`, x: dx, y: ry + 6, w: 24, h: 16 });
      }
    }

    this.fillRect(px + 10, py + 150, 44, 13, Col.BLUE);
    this.strokeRect(px + 10, py + 150, 44, 13, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 14, py + 153, '<UP', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'load_prev', x: px + 10, y: py + 150, w: 44, h: 13 });

    this.fillRect(px + pw - 54, py + 150, 44, 13, Col.BLUE);
    this.strokeRect(px + pw - 54, py + 150, 44, 13, Col.WHITE);
    drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + pw - 48, py + 153, 'DN>', Col.YELLOW, null, 1, 6);
    this.clickableRects.push({ id: 'load_next', x: px + pw - 54, y: py + 150, w: 44, h: 13 });

    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      py + 153,
      ui.renameSlotIdx >= 0 ? 'TYPE NEW NAME + [ENT]' : '[ENT] PLAY  [X] DEL  [ESC] BACK',
      Col.LIGHT_GRAY,
      null,
      1,
      6
    );
  }

  private renderOptionsModal(sim: DeepDigSim | null, ui: DeepDigUiState, hungerOn: boolean, keepInvOn: boolean): void {
    if (!sim) this.renderSkyAndBackdrop(null, ui.titleClock * 10, 0, 180);
    const px = 38;
    const py = 36;
    const pw = 244;
    const ph = 122;
    this.drawPanel(px, py, pw, ph, 'OPTIONS');

    const sizePreset = WORLD_SIZE_PRESETS[ui.worldSizeIdx] ?? WORLD_SIZE_PRESETS[1]!;
    const rows = [
      `HUNGER SYSTEM : ${hungerOn ? 'ON' : 'OFF'}`,
      `KEEP INV DEATH: ${keepInvOn ? 'ON' : 'OFF'}`,
      `WORLD SIZE    : ${sizePreset.label}`,
      'BACK',
    ];

    rows.forEach((line, i) => {
      const ry = py + 24 + i * 18;
      const sel = ui.optionsCursor === i;
      if (sel) this.fillRect(px + 12, ry - 2, pw - 24, 13, Col.BLUE);
      drawDosTextIndexed(
        this.egaIdx,
        SCREEN_W,
        SCREEN_H,
        px + 18,
        ry,
        line,
        sel ? Col.YELLOW : Col.WHITE,
        null,
        1,
        7
      );
      this.clickableRects.push({ id: `opt:${i}`, x: px + 12, y: ry - 2, w: pw - 24, h: 14 });
    });

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 106, '[ENTER/CLICK] TOGGLE  [ESC] BACK', Col.LIGHT_GRAY, null, 1, 7);
  }

  private renderGeneratingScreen(ui: DeepDigUiState): void {
    this.fillRect(0, 0, SCREEN_W, SCREEN_H, Col.BLUE);
    this.drawPanel(36, 48, 248, 100, GAME_TITLE, Col.WHITE, Col.BLACK);

    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 68, 'GENERATING WORLD...', Col.YELLOW, Col.BLACK);
    drawDosTextCenteredIndexed(
      this.egaIdx,
      SCREEN_W,
      SCREEN_H,
      82,
      `SEED: ${ui.genSeed}  (${ui.genSizeLabel})`,
      Col.LIGHT_CYAN,
      null,
      1,
      7
    );

    const bx = 56;
    const by = 98;
    const bw = 208;
    this.fillRect(bx, by, bw, 14, Col.BLACK);
    this.strokeRect(bx, by, bw, 14, Col.WHITE);
    const fillW = Math.round(Math.max(0, Math.min(1, ui.genProgress.progress)) * (bw - 4));
    this.fillRect(bx + 2, by + 2, fillW, 10, Col.LIGHT_GREEN);

    const pct = `${Math.round(ui.genProgress.progress * 100)}%`;
    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, by + 3, pct, Col.WHITE, Col.BLACK);
    drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, 122, ui.genProgress.label, Col.LIGHT_GRAY, null, 1, 7);
  }

  private renderPauseOptions(ui: DeepDigUiState): void {
    const px = 76;
    const py = 28;
    const pw = 168;
    const ph = 132;
    this.drawPanel(px, py, pw, ph, 'PAUSED');
    const labels = [
      'RESUME',
      `SAVE SLOT ${ui.activeSlot + 1}`,
      'ACHIEVEMENTS',
      'OPTIONS',
      'QUIT TO TITLE',
      'QUIT TO DOS',
    ];
    labels.forEach((lbl, i) => {
      const ry = py + 18 + i * 17;
      const sel = ui.pauseCursor === i;
      if (sel) this.fillRect(px + 10, ry - 2, pw - 20, 13, Col.BLUE);
      drawDosTextIndexed(this.egaIdx, SCREEN_W, SCREEN_H, px + 18, ry, lbl, sel ? Col.YELLOW : Col.WHITE, null, 1, 7);
      this.clickableRects.push({ id: `pause:${i}`, x: px + 10, y: ry - 2, w: pw - 20, h: 14 });
    });
  }

  private renderDeathModal(sim: DeepDigSim, ui: DeepDigUiState): void {
    const isHardcore = sim.options.mode === 'hardcore';
    const px = 72;
    const py = 50;
    const pw = 176;
    const ph = 78;
    this.drawPanel(px, py, pw, ph, isHardcore ? 'HARDCORE DEATH!' : 'YOU DIED!', Col.LIGHT_RED, Col.BLACK);

    if (isHardcore) {
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 20, 'WORLD SAVE ERASED!', Col.LIGHT_RED, null, 1, 7);
      const sel = true;
      this.fillRect(px + 16, py + 42, pw - 32, 14, Col.RED);
      drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, py + 45, 'QUIT TO TITLE', sel ? Col.YELLOW : Col.WHITE);
      this.clickableRects.push({ id: 'death:1', x: px + 16, y: py + 42, w: pw - 32, h: 14 });
    } else {
      const opts = ['RESPAWN', 'QUIT TO TITLE'];
      opts.forEach((lbl, i) => {
        const ry = py + 24 + i * 18;
        const sel = ui.deathCursor === i;
        if (sel) this.fillRect(px + 14, ry - 2, pw - 28, 13, Col.RED);
        drawDosTextCenteredIndexed(this.egaIdx, SCREEN_W, SCREEN_H, ry, lbl, sel ? Col.YELLOW : Col.WHITE);
        this.clickableRects.push({ id: `death:${i}`, x: px + 14, y: ry - 2, w: pw - 28, h: 14 });
      });
    }
  }

  public renderFrame(
    sim: DeepDigSim | null,
    ui: DeepDigUiState,
    pendingOptions: GameOptions
  ): void {
    this.clickableRects = [];

    if (ui.screen === 'tilesheet') {
      this.renderTileSheetModal(ui);
    } else if (ui.screen === 'title') {
      this.renderTitleScreen(ui);
    } else if (ui.screen === 'create_world') {
      this.renderCreateWorldModal(ui);
    } else if (ui.screen === 'load_world') {
      this.renderLoadWorldModal(ui);
    } else if (ui.screen === 'generating') {
      this.renderGeneratingScreen(ui);
    } else if (ui.screen === 'options' && !sim) {
      this.renderOptionsModal(null, ui, pendingOptions.hungerEnabled, pendingOptions.keepInventoryOnDeath);
    } else if (sim) {
      if (!ui.camInitialized) {
        updateDeadZoneCamera(sim, ui);
      }
      const camPx = ui.camPx;
      const camPy = ui.camPy;

      this.renderSkyAndBackdrop(
        sim.world,
        camPx,
        camPy,
        sim.worldTimeSec,
        true,
        sim.weather,
        sim.lightningFlash
      );
      this.renderWorldTilesAndEntities(sim, ui, camPx, camPy);
      this.renderHud(sim, ui);

      if (ui.screen === 'inventory') {
        this.renderInventoryModal(sim, ui);
      } else if (ui.screen === 'creative_inv') {
        this.renderCreativeInventoryModal(sim, ui);
      } else if (ui.screen === 'crafting') {
        this.renderCraftingModal(sim, ui);
      } else if (ui.screen === 'furnace') {
        this.renderFurnaceModal(sim, ui);
      } else if (ui.screen === 'chest') {
        this.renderChestModal(sim, ui);
      } else if (ui.screen === 'achievements') {
        this.renderAchievementsModal(sim, ui);
      } else if (ui.screen === 'map') {
        this.renderWorldMapModal(sim);
      } else if (ui.screen === 'sign_edit') {
        this.renderSignEditModal(ui);
      } else if (ui.screen === 'npc_trade') {
        this.renderNpcTradeModal(sim, ui);
      } else if (ui.screen === 'paused') {
        this.renderPauseOptions(ui);
      } else if (ui.screen === 'options') {
        this.renderOptionsModal(sim, ui, sim.options.hungerEnabled, sim.options.keepInventoryOnDeath);
      } else if (ui.screen === 'gameover') {
        this.renderDeathModal(sim, ui);
      }
    }

    if (ui.pointerActive && ui.screen !== 'generating') {
      const mx = Math.max(0, Math.min(SCREEN_W - 1, Math.round(ui.pointerPx)));
      const my = Math.max(0, Math.min(SCREEN_H - 1, Math.round(ui.pointerPy)));
      const setPx = (x: number, y: number, c: number) => {
        if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) this.egaIdx[y * SCREEN_W + x] = c;
      };
      if (ui.screen === 'playing') {
        setPx(mx - 1, my, Col.BLACK); setPx(mx + 1, my, Col.BLACK);
        setPx(mx, my - 1, Col.BLACK); setPx(mx, my + 1, Col.BLACK);
        setPx(mx, my, Col.WHITE);
      } else {
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c <= r; c++) {
            setPx(mx + c, my + r, c === 0 || c === r || r === 5 ? Col.BLACK : Col.WHITE);
          }
        }
      }
    }

    const out = this.rgba;
    const total = SCREEN_W * SCREEN_H;
    for (let i = 0; i < total; i++) {
      const rgb = EGA_PALETTE[this.egaIdx[i]! & 15]!;
      const o = i * 4;
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
      out[o + 3] = 255;
    }
  }
}

export { EGA_IDENTITY };
