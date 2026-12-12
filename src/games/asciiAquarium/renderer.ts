import {
  VGA16_PALETTE,
  VGA_FB_HEIGHT_400,
  VGA_FB_WIDTH_640,
  VGA_TEXT_COLS,
  VGA_TEXT_ROWS,
  drawVga8x16Cell,
} from '../../engine/dosFont';
import type { CharGrid } from '../../engine/grid';
import {
  AQUARIUM_CONFIG,
  ASCII_AQUARIUM_TITLE,
  BUYABLE_SPECIES_IDS,
  DECORATION_DEFS,
  FOOD_TIERS,
  MEDICINE_DEF,
  SPECIES_DEFS,
  TANK_BOUNDS,
  TANK_UPGRADES,
  TOMBSTONE_SPRITE,
  VGA_COLOR_NAMES,
  WATER_THEMES,
} from './data';
import { AquariumCore, SHOP_CATEGORIES } from './engine';
import { getTankDayNumber } from './saveSystem';
import type { FishEntity, SpriteFrame, WaterThemeDef } from './types';

/**
 * ============================================================================
 * ASCII AQUARIUM — 80x25 VGA CP437 TEXT MODE RENDERER
 * Draws into an 80x25 cell buffer (fg/bg in 16 VGA colors ONLY), rasterizes
 * via the shared IBM VGA 8x16 DOS font to a 640x400 RGBA buffer (feeding the
 * CRT shaders & bezel brightness sampler), and mirrors onto CharGrid.
 * ============================================================================
 */

export interface VgaTextCell {
  ch: string;
  fg: number;
  bg: number;
}

const BUBBLE_CHARS = ['·', '∙', '°', 'o', 'O', '○'] as const;

function vgaHex(idx: number): string {
  const [r, g, b] = VGA16_PALETTE[idx & 15]!;
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function mapMonoColor(color: number, mode: 'amber' | 'phosphor', isBg = false): number {
  const [r, g, b] = VGA16_PALETTE[color & 15]!;
  const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  if (isBg) {
    if (lum < 0.08) return 0;
    return mode === 'amber' ? 6 : 2;
  }
  if (mode === 'amber') {
    if (lum < 0.1) return 0;
    if (lum < 0.36) return 8;
    if (lum < 0.72) return 6;
    return 14;
  }
  if (lum < 0.1) return 0;
  if (lum < 0.36) return 8;
  if (lum < 0.72) return 2;
  return 10;
}

export class AquariumVgaBuffer {
  public readonly cells: VgaTextCell[];
  public readonly pixels = new Uint8Array(VGA_FB_WIDTH_640 * VGA_FB_HEIGHT_400 * 4);

  constructor() {
    this.cells = new Array<VgaTextCell>(VGA_TEXT_COLS * VGA_TEXT_ROWS);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = { ch: ' ', fg: 7, bg: 0 };
    }
  }

  public clear(fg = 7, bg = 0, ch = ' '): void {
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i]!;
      c.ch = ch;
      c.fg = fg & 15;
      c.bg = bg & 15;
    }
  }

  public put(x: number, y: number, ch: string, fg: number, bg?: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= VGA_TEXT_COLS || iy < 0 || iy >= VGA_TEXT_ROWS) return;
    const cell = this.cells[iy * VGA_TEXT_COLS + ix]!;
    cell.ch = ch.length > 0 ? ch[0]! : ' ';
    cell.fg = fg & 15;
    if (bg !== undefined) {
      cell.bg = bg & 15;
    }
  }

  public text(x: number, y: number, str: string, fg: number, bg?: number): void {
    const iy = Math.floor(y);
    if (iy < 0 || iy >= VGA_TEXT_ROWS) return;
    const sx = Math.floor(x);
    for (let i = 0; i < str.length; i++) {
      const cx = sx + i;
      if (cx >= VGA_TEXT_COLS) break;
      if (cx >= 0) {
        this.put(cx, iy, str[i]!, fg, bg);
      }
    }
  }

  public textCentered(y: number, str: string, fg: number, bg?: number, x0 = 0, w = VGA_TEXT_COLS): void {
    const x = x0 + Math.floor((w - str.length) / 2);
    this.text(x, y, str, fg, bg);
  }

  public fill(x: number, y: number, w: number, h: number, ch: string, fg: number, bg: number): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(VGA_TEXT_COLS, Math.floor(x + w));
    const y1 = Math.min(VGA_TEXT_ROWS, Math.floor(y + h));
    for (let r = y0; r < y1; r++) {
      for (let c = x0; c < x1; c++) {
        this.put(c, r, ch, fg, bg);
      }
    }
  }

  public box(
    x: number,
    y: number,
    w: number,
    h: number,
    fg: number,
    bg: number,
    title?: string,
    dbl = true,
    shadow = true
  ): void {
    if (w < 2 || h < 2) return;
    if (shadow) {
      for (let r = y + 1; r <= y + h; r++) {
        for (let c = x + 2; c < x + w + 2; c++) {
          if (c < VGA_TEXT_COLS && r < VGA_TEXT_ROWS) {
            const cell = this.cells[r * VGA_TEXT_COLS + c]!;
            cell.fg = 8;
            cell.bg = 0;
          }
        }
      }
    }
    this.fill(x, y, w, h, ' ', fg, bg);
    const tl = dbl ? '╔' : '┌';
    const tr = dbl ? '╗' : '┐';
    const bl = dbl ? '╚' : '└';
    const br = dbl ? '╝' : '┘';
    const hz = dbl ? '═' : '─';
    const vt = dbl ? '║' : '│';

    this.put(x, y, tl, fg, bg);
    this.put(x + w - 1, y, tr, fg, bg);
    this.put(x, y + h - 1, bl, fg, bg);
    this.put(x + w - 1, y + h - 1, br, fg, bg);

    for (let cx = x + 1; cx < x + w - 1; cx++) {
      this.put(cx, y, hz, fg, bg);
      this.put(cx, y + h - 1, hz, fg, bg);
    }
    for (let cy = y + 1; cy < y + h - 1; cy++) {
      this.put(x, cy, vt, fg, bg);
      this.put(x + w - 1, cy, vt, fg, bg);
    }

    if (title && w > 6) {
      const label = ` ${title} `.slice(0, w - 4);
      this.text(x + Math.floor((w - label.length) / 2), y, label, 14, bg);
    }
  }

  public drawHotkeyToken(x: number, y: number, keyChar: string, rest: string, fg: number, keyFg: number, bg: number): number {
    this.text(x, y, '[', fg, bg);
    this.put(x + 1, y, keyChar, keyFg, bg);
    this.text(x + 2, y, `]${rest}`, fg, bg);
    return x + 3 + rest.length;
  }

  public flushToFramebufferAndGrid(grid?: CharGrid): void {
    for (let row = 0; row < VGA_TEXT_ROWS; row++) {
      for (let col = 0; col < VGA_TEXT_COLS; col++) {
        const cell = this.cells[row * VGA_TEXT_COLS + col]!;
        drawVga8x16Cell(this.pixels, col, row, cell.ch, cell.fg, cell.bg);
        if (grid) {
          grid.put(col, row, cell.ch, cell.fg === cell.bg ? 'dim' : vgaHex(cell.fg));
        }
      }
    }
  }
}

// ============================================================================
// MAIN AQUARIUM RENDER PIPELINE
// ============================================================================

export function renderAquarium(
  buf: AquariumVgaBuffer,
  grid: CharGrid | undefined,
  core: AquariumCore,
  soundMuted: boolean
): void {
  const theme = WATER_THEMES.find((t) => t.id === core.save.activeTheme) ?? WATER_THEMES[0]!;
  const lampOn = core.isLampOn();

  const resolveColor = (c: number, isBg = false): number => {
    if (theme.monoPalette) {
      return mapMonoColor(c, theme.monoPalette, isBg);
    }
    return c & 15;
  };

  if (core.screen === 'setup') {
    buf.clear(15, resolveColor(1, true));
    renderSetupModal(buf, core, theme, resolveColor);
    buf.flushToFramebufferAndGrid(grid);
    return;
  }

  // 1. Render Tank Scene (rows 1..22)
  renderTankScene(buf, core, theme, lampOn, resolveColor);

  // 2. Render Top Inverse Status Bar (row 0) & Bottom Hotkey Bar (rows 23..24)
  renderTopStatusBar(buf, core, theme, lampOn, resolveColor);
  renderBottomBars(buf, core, theme, soundMuted, resolveColor);

  // 3. Render Overlays / Modals
  switch (core.screen) {
    case 'away':
      renderAwayModal(buf, core, theme, resolveColor);
      break;
    case 'tombstoneEnd':
      renderTombstoneEndModal(buf, core, theme, resolveColor);
      break;
    case 'shop':
      renderShopModal(buf, core, theme, resolveColor);
      break;
    case 'info':
      renderInfoModal(buf, core, theme, resolveColor);
      break;
    case 'menu':
      renderMenuModal(buf, core, theme, resolveColor);
      break;
    case 'options':
      renderOptionsModal(buf, core, theme, resolveColor);
      break;
    case 'exportSave':
      renderExportModal(buf, core, theme, resolveColor);
      break;
    case 'importSave':
      renderImportModal(buf, core, theme, resolveColor);
      break;
    case 'renameTank':
      renderRenameTankModal(buf, core, theme, resolveColor);
      break;
    case 'confirmReset':
      renderConfirmResetModal(buf, core, theme, resolveColor);
      break;
  }

  buf.flushToFramebufferAndGrid(grid);
}

function renderTopStatusBar(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  lampOn: boolean,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const barBg = lampOn ? resolveColor(theme.barBg, true) : 0;
  const barFg = lampOn ? resolveColor(theme.barFg) : 8;
  buf.fill(0, TANK_BOUNDS.topBarRow, VGA_TEXT_COLS, 1, ' ', barFg, barBg);

  const now = new Date(core.nowProvider());
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const clockStr = `${hh}:${mm}:${ss}`;

  const dayNum = getTankDayNumber(core.save, now.getTime());
  const streakStr = core.save.streakDays > 1 ? ` STRK:${core.save.streakDays}D` : '';
  const dirtPct = Math.round(core.save.dirtiness);
  const lampTag = lampOn ? 'LMP:ON' : 'LMP:OFF';

  const left = ` ${core.save.tankName} | DAY ${dayNum}${streakStr} | $${core.save.coins} | FISH ${core.save.fish.length}/${core.save.capacity} | ALGAE ${dirtPct}%`;
  const right = `${lampTag} | ${clockStr} `;

  buf.text(0, 0, left.slice(0, VGA_TEXT_COLS - right.length - 1), barFg, barBg);
  buf.text(VGA_TEXT_COLS - right.length, 0, right, barFg, barBg);
}

function renderBottomBars(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  soundMuted: boolean,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(0, true);
  const fg = resolveColor(7);
  const keyFg = resolveColor(14);
  const msgFg = resolveColor(11);

  buf.fill(0, TANK_BOUNDS.hotkeyRow1, VGA_TEXT_COLS, 2, ' ', fg, bg);

  if (core.screen === 'place') {
    const dec = core.save.decorations[core.placeDecoIdx];
    const decName = dec ? DECORATION_DEFS[dec.type]!.name.toUpperCase() : 'NONE';
    buf.text(1, 23, `PLACEMENT MODE: ${decName} (${core.placeDecoIdx + 1}/${core.save.decorations.length})`, keyFg, bg);
    let x = 1;
    buf.text(x, 24, 'ARROWS:Move  ', fg, bg);
    x += 13;
    x = buf.drawHotkeyToken(x, 24, 'N', 'ext  ', fg, keyFg, bg);
    buf.text(x, 24, '[', fg, bg);
    buf.text(x + 1, 24, 'Enter', keyFg, bg);
    buf.text(x + 6, 24, '] Place  ', fg, bg);
    x += 15;
    x = buf.drawHotkeyToken(x, 24, 'X', ' Remove  ', fg, keyFg, bg);
    buf.text(x, 24, '[', fg, bg);
    buf.text(x + 1, 24, 'Esc', keyFg, bg);
    buf.text(x + 4, 24, '] Done', fg, bg);
    return;
  }

  // Row 23: Live notice or tank mood summary
  if (core.notice) {
    buf.text(1, 23, `► ${core.notice}`, resolveColor(14), bg);
  } else if (core.activeEvent) {
    buf.text(1, 23, `☼ ${core.activeEvent.title}`, resolveColor(11), bg);
  } else {
    const hungryCnt = core.save.fish.filter((f) => f.hungerHours >= AQUARIUM_CONFIG.hungryHours).length;
    const sickCnt = core.save.fish.filter((f) => f.sick).length;
    const foodDef = FOOD_TIERS.find((f) => f.id === core.save.activeFoodTier) ?? FOOD_TIERS[0]!;
    let statusMsg = `MODE:${core.save.careMode.toUpperCase()}  FOOD:${foodDef.name.toUpperCase()}`;
    if (sickCnt > 0) statusMsg += `  ALERT:${sickCnt} SICK (BUY MEDICINE!)`;
    else if (hungryCnt > 0) statusMsg += `  ${hungryCnt} FISH HUNGRY!`;
    else statusMsg += '  TANK PEACEFUL';
    buf.text(1, 23, statusMsg.slice(0, 78), sickCnt > 0 ? resolveColor(12) : msgFg, bg);
  }

  // Row 24: Required Hotkey bar with highlighted letters
  let x = 1;
  x = buf.drawHotkeyToken(x, 24, 'F', 'eed ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'S', 'hop ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'C', 'lean ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'L', 'ight ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'T', 'ap ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'I', 'nfo ', fg, keyFg, bg);
  x = buf.drawHotkeyToken(x, 24, 'P', 'lace ', fg, keyFg, bg);
  buf.text(x, 24, '[', fg, bg);
  buf.text(x + 1, 24, 'Esc', keyFg, bg);
  buf.text(x + 4, 24, '] menu', fg, bg);
  const muteTag = soundMuted ? '[M]ute:OFF' : '[M]ute:ON';
  buf.text(VGA_TEXT_COLS - muteTag.length - 1, 24, muteTag, soundMuted ? resolveColor(8) : resolveColor(10), bg);
}

function renderTankScene(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  lampOn: boolean,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const waterBg = lampOn ? resolveColor(theme.waterBg, true) : 0;
  const surfaceFg = lampOn ? resolveColor(theme.surfaceFg) : 1;
  const sandFg = lampOn ? resolveColor(theme.sandFg) : 8;
  const sandShadeFg = lampOn ? resolveColor(theme.sandShadeFg) : 1;
  const shaftFg = resolveColor(theme.shaftFg);
  const bubbleFg = lampOn ? resolveColor(theme.bubbleFg) : 1;

  // Fill water body
  buf.fill(0, TANK_BOUNDS.waterTopRow, VGA_TEXT_COLS, 22, ' ', surfaceFg, waterBg);

  // Light shafts from surface using ░ and ▒ (only when lamp ON and not night)
  if (lampOn) {
    const shaftCols = [10, 28, 49, 66];
    const phaseShift = Math.floor(core.biosTick / 18) % 2;
    for (const sc of shaftCols) {
      for (let r = 2; r <= 17; r++) {
        const shift = Math.floor((r - 2) / 3);
        const col = sc + shift + phaseShift;
        if (col >= 1 && col < VGA_TEXT_COLS - 1) {
          const glyph = r < 7 ? '▒' : '░';
          buf.put(col, r, glyph, shaftFg, waterBg);
          if (r < 11 && col + 1 < VGA_TEXT_COLS - 1) {
            buf.put(col + 1, r, '░', shaftFg, waterBg);
          }
        }
      }
    }
  }

  // Animated water surface (~ and ≈) on row 1
  const wavePhase = Math.floor(core.biosTick / 5);
  const tapShake = core.tapFlashTicks > 0 ? 1 : 0;
  for (let c = 0; c < VGA_TEXT_COLS; c++) {
    const w = (c + wavePhase + tapShake * (c % 2)) % 6;
    const ch = w === 0 || w === 3 ? '≈' : '~';
    buf.put(c, TANK_BOUNDS.waterTopRow, ch, surfaceFg, waterBg);
  }

  // Layered sand & ripples at rows 20..22 using ░ ▒ ▓ █ ▀ ▄
  for (let c = 0; c < VGA_TEXT_COLS; c++) {
    const topRow = core.getSandTopRowAt(c);
    for (let r = topRow; r <= TANK_BOUNDS.tankBottomRow; r++) {
      let ch = '▒';
      let fg = sandFg;
      if (r === topRow) {
        ch = c % 5 === 0 ? '~' : c % 3 === 0 ? '▄' : '░';
        fg = sandFg;
      } else if (r === TANK_BOUNDS.tankBottomRow) {
        ch = c % 4 === 0 ? '▓' : '█';
        fg = sandShadeFg;
      } else {
        ch = c % 3 === 0 ? '▒' : '░';
        fg = sandFg;
      }
      buf.put(c, r, ch, fg, waterBg);
    }
  }

  // Render Decorations (animated where possible)
  for (let i = 0; i < core.save.decorations.length; i++) {
    const dec = core.save.decorations[i]!;
    const def = DECORATION_DEFS[dec.type];
    if (!def) continue;

    let frameIdx = 0;
    if (dec.type === 'chest' && core.activeEvent?.kind === 'chest') {
      frameIdx = 1;
    } else if (def.animTicks > 0 && def.frames.length > 1) {
      frameIdx = Math.floor(core.biosTick / def.animTicks) % def.frames.length;
    }
    const frame = def.frames[frameIdx] ?? def.frames[0]!;

    for (let ry = 0; ry < frame.rows.length; ry++) {
      const rowStr = frame.rows[ry]!;
      const maskStr = frame.mask[ry]!;
      for (let rx = 0; rx < rowStr.length; rx++) {
        const ch = rowStr[rx]!;
        if (ch === ' ') continue;
        const code = maskStr[rx] ?? ' ';
        const baseC = def.colorMap[code] ?? 7;
        const finalC = lampOn ? resolveColor(baseC) : (dec.type === 'crtmonitor' && code === 'G' ? 2 : 1);
        buf.put(dec.x + rx, dec.y + ry, ch, finalC, waterBg);
      }
    }

    // Placement cursor bracket around selected decoration
    if (core.screen === 'place' && i === core.placeDecoIdx) {
      const blink = Math.floor(core.biosTick / 4) % 2 === 0 ? 14 : 15;
      buf.put(dec.x - 1, dec.y, '►', resolveColor(blink), waterBg);
      buf.put(dec.x + def.width, dec.y, '◄', resolveColor(blink), waterBg);
    }
  }

  // Render Tombstones (Normal mode neglect deaths)
  for (const tomb of core.save.tombstones) {
    const ty = TANK_BOUNDS.tankBottomRow - 3;
    for (let ry = 0; ry < TOMBSTONE_SPRITE.rows.length; ry++) {
      const rStr = TOMBSTONE_SPRITE.rows[ry]!;
      const mStr = TOMBSTONE_SPRITE.mask[ry]!;
      for (let rx = 0; rx < rStr.length; rx++) {
        const ch = rStr[rx]!;
        if (ch === ' ') continue;
        const col = mStr[rx] === 'A' ? 15 : 8;
        buf.put(tomb.x + rx, ty + ry, ch, resolveColor(lampOn ? col : 8), waterBg);
      }
    }
    const tag = tomb.fishName.slice(0, 6);
    buf.text(Math.max(1, tomb.x - 1), TANK_BOUNDS.tankBottomRow, tag, resolveColor(7), waterBg);
  }

  // Render Bubbles (° ∙ · o O ○)
  for (const b of core.bubbles) {
    const ch = BUBBLE_CHARS[b.charIndex % BUBBLE_CHARS.length] ?? 'o';
    buf.put(b.x, b.y, ch, bubbleFg, waterBg);
  }

  // Render Food Pellets
  for (const p of core.pellets) {
    const fDef = FOOD_TIERS.find((t) => t.id === p.tier) ?? FOOD_TIERS[0]!;
    buf.put(p.x, p.y, fDef.glyph, lampOn ? resolveColor(fDef.color) : 8, waterBg);
  }

  // Render Daily Event Transient Visitors (Shark or School of Strangers)
  if (core.activeEvent?.kind === 'visitor' && core.activeEvent.visitorX !== undefined) {
    const shark = SPECIES_DEFS.shark;
    const frames = (core.activeEvent.visitorDir ?? 1) >= 0 ? shark.framesRight : shark.framesLeft;
    const frame = frames[(core.activeEvent.visitorFrame ?? 0) % frames.length]!;
    drawSpriteAt(
      buf,
      frame,
      core.activeEvent.visitorX,
      core.activeEvent.visitorY ?? 7,
      shark.defaultColor,
      shark.finColor,
      shark.accentColor,
      shark.eyeColor,
      waterBg,
      lampOn,
      theme,
      false,
      false,
      core.biosTick,
      resolveColor
    );
  } else if (core.activeEvent?.kind === 'school' && core.activeEvent.schoolFish) {
    const dir = core.activeEvent.visitorDir ?? 1;
    const sp = SPECIES_DEFS.tetra;
    const frame = (dir >= 0 ? sp.framesRight : sp.framesLeft)[Math.floor(core.biosTick / 3) % 2]!;
    for (const sf of core.activeEvent.schoolFish) {
      drawSpriteAt(
        buf,
        frame,
        sf.x,
        sf.y,
        sf.color,
        14,
        15,
        15,
        waterBg,
        lampOn,
        theme,
        false,
        false,
        core.biosTick,
        resolveColor
      );
    }
  }

  // Render Owned Fish
  for (const fish of core.save.fish) {
    renderFishEntity(buf, fish, waterBg, lampOn, theme, core.biosTick, resolveColor);
  }

  // Render Algae patches (░) on glass
  const algaeFg = lampOn ? resolveColor(2) : 8;
  for (const patch of core.algaePatches) {
    if (core.cleanSweepCol >= 0 && patch.x <= core.cleanSweepCol) continue;
    buf.put(patch.x, patch.y, patch.char, algaeFg, waterBg);
  }

  // Clean scrub sweep bar
  if (core.cleanSweepCol >= 0 && core.cleanSweepCol < VGA_TEXT_COLS) {
    for (let r = 1; r <= TANK_BOUNDS.tankBottomRow; r++) {
      buf.put(core.cleanSweepCol, r, '║', resolveColor(15), waterBg);
      if (core.cleanSweepCol > 0) {
        buf.put(core.cleanSweepCol - 1, r, '░', resolveColor(11), waterBg);
      }
    }
  }
}

function renderFishEntity(
  buf: AquariumVgaBuffer,
  fish: FishEntity,
  waterBg: number,
  lampOn: boolean,
  theme: WaterThemeDef,
  biosTick: number,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const def = SPECIES_DEFS[fish.species];

  // Brief turn/flip animation only for 1-row slim fish so tall silhouettes stay crisp
  if (fish.turnTicks > 0 && def.height === 1 && def.behavior !== 'drift' && def.behavior !== 'bottom') {
    const bodyCol = lampOn ? resolveColor(fish.color) : 1;
    const midX = fish.x + Math.floor(def.width / 2);
    buf.put(midX, fish.y, fish.turnTicks === 2 ? '(' : ')', bodyCol, waterBg);
    return;
  }

  const adultHours = def.adultDays * 24;
  const isFry = fish.ageHours < adultHours * 0.45;
  const isPuffed = fish.puffedTicks > 0 && Boolean(def.puffedRight);
  const facingRight = fish.vx >= 0;

  let frames = facingRight ? def.framesRight : def.framesLeft;
  if (isPuffed) {
    frames = facingRight ? def.puffedRight! : def.puffedLeft!;
  } else if (isFry && def.fryRight && def.fryLeft) {
    frames = facingRight ? def.fryRight : def.fryLeft;
  }

  const frame = frames[fish.animFrame % frames.length] ?? frames[0]!;
  const isHungry = fish.hungerHours >= AQUARIUM_CONFIG.hungryHours;

  drawSpriteAt(
    buf,
    frame,
    fish.x,
    fish.y,
    fish.color,
    def.finColor,
    def.accentColor,
    def.eyeColor,
    waterBg,
    lampOn,
    theme,
    isHungry,
    fish.sick,
    biosTick,
    resolveColor
  );
}

function drawSpriteAt(
  buf: AquariumVgaBuffer,
  frame: SpriteFrame,
  x: number,
  y: number,
  bodyColor: number,
  finColor: number,
  accentColor: number,
  eyeColor: number,
  waterBg: number,
  lampOn: boolean,
  theme: WaterThemeDef,
  isHungry: boolean,
  isSick: boolean,
  biosTick: number,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const glowNight = !lampOn;
  const deepGlow = Boolean(theme.glowingFish);

  for (let ry = 0; ry < frame.rows.length; ry++) {
    const rowStr = frame.rows[ry]!;
    const maskStr = frame.mask[ry]!;
    for (let rx = 0; rx < rowStr.length; rx++) {
      const ch = rowStr[rx]!;
      if (ch === ' ') continue;
      const role = maskStr[rx] ?? 'B';

      let fg = bodyColor;
      if (role === 'F') fg = finColor;
      else if (role === 'A') fg = accentColor;
      else if (role === 'E') fg = eyeColor;
      else if (role === 'S') fg = 7;
      else if (role === 'G') fg = 11;

      if (glowNight) {
        // At night with lamp OFF, only dark colors + glowing eyes!
        if (role === 'E' || role === 'G') {
          fg = 11;
        } else {
          fg = role === 'F' ? 8 : 1;
        }
      } else if (isSick) {
        // Sick fish show pale grey + occasional red ich spots on body without erasing eyes/fins
        if ((role === 'B' || role === 'A') && (rx + ry + Math.floor(biosTick / 6)) % 4 === 0) {
          buf.put(ix + rx, iy + ry, '•', resolveColor(12), waterBg);
          continue;
        }
        fg = role === 'E' ? 15 : 8;
      } else if (isHungry) {
        // Hungry fish turn pale gray
        fg = role === 'E' ? 15 : role === 'F' ? 8 : 7;
      } else if (deepGlow && (role === 'E' || role === 'G' || role === 'A')) {
        fg = role === 'E' ? 14 : 11;
      }

      buf.put(ix + rx, iy + ry, ch, resolveColor(fg), waterBg);
    }
  }
}

// ============================================================================
// DOS DIALOG MODALS (SETUP, AWAY, SHOP, PLACE, INFO, MENU, OPTIONS, EXPORT/IMPORT)
// ============================================================================

function renderSetupModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const hiBg = resolveColor(theme.uiHighlightBg, true);
  const hiFg = resolveColor(theme.uiHighlightFg);
  const acc = resolveColor(14);

  buf.box(10, 3, 60, 18, fg, bg, ASCII_AQUARIUM_TITLE, true, true);
  buf.textCentered(5, 'WELCOME TO YOUR NEW MS-DOS VIRTUAL PET AQUARIUM', acc, bg, 10, 60);
  buf.textCentered(6, '80x25 TEXT MODE * IBM VGA 8x16 * CODE PAGE 437', resolveColor(11), bg, 10, 60);

  // Tank name field
  const nameSel = core.setupFocus === 'name';
  buf.text(14, 9, 'TANK NAME:', fg, bg);
  const cursor = nameSel && Math.floor(core.biosTick / 6) % 2 === 0 ? '_' : ' ';
  const nameBox = ` ${(core.setupName + cursor).padEnd(20, ' ')} `;
  buf.text(27, 9, nameBox, nameSel ? hiFg : acc, nameSel ? hiBg : 0);

  // Care mode toggle
  const modeSel = core.setupFocus === 'mode';
  buf.text(14, 12, 'CARE MODE:', fg, bg);
  const modeStr =
    core.setupMode === 'peaceful'
      ? '◄ PEACEFUL (Fish never die)        ►'
      : '◄ NORMAL (7 days neglect = death)  ►';
  buf.text(27, 12, modeStr, modeSel ? hiFg : fg, modeSel ? hiBg : bg);

  buf.text(14, 15, 'STARTER KIT: 100 COINS * 2 GUPPIES * 4 CAPACITY', resolveColor(10), bg);

  const startSel = core.setupFocus === 'start';
  buf.textCentered(
    17,
    startSel ? '► [ ENTER: LAUNCH AQUARIUM ] ◄' : '  [ ENTER: LAUNCH AQUARIUM ]  ',
    startSel ? hiFg : acc,
    startSel ? hiBg : bg,
    10,
    60
  );
  buf.textCentered(19, 'UP/DN: Field  LEFT/RIGHT: Mode  LETTERS/DIGITS: Name', resolveColor(7), bg, 10, 60);
}

function renderAwayModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const s = core.awaySummary;
  if (!s) return;
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const acc = resolveColor(14);

  buf.box(12, 4, 56, 16, fg, bg, 'WHILE YOU WERE AWAY', true, true);
  const days = Math.floor(s.elapsedHours / 24);
  const hrs = Math.round(s.elapsedHours % 24);
  const timeText = days > 0 ? `${days} DAY(S), ${hrs} HOUR(S)` : `${s.elapsedHours.toFixed(1)} HOUR(S)`;

  buf.text(15, 6, `ELAPSED REAL TIME : ${timeText}`, acc, bg);
  buf.text(15, 8, `LAST MEAL         : ${s.fedHoursAgo.toFixed(1)} HOURS AGO`, fg, bg);
  buf.text(15, 9, `ALGAE BUILDUP     : +${s.algaeDelta}% (TOTAL ${Math.round(core.save.dirtiness)}%)`, fg, bg);
  buf.text(15, 10, `FISH GROWTH       : ${s.growthCount} FISH GREW LARGER`, resolveColor(10), bg);

  let row = 12;
  if (s.becameHungry) {
    buf.text(15, row++, '! YOUR FISH GREW HUNGRY - PRESS [F] TO FEED', acc, bg);
  }
  if (s.becameSickCount > 0) {
    buf.text(15, row++, `! ${s.becameSickCount} FISH BECAME SICK - BUY MEDICINE!`, resolveColor(12), bg);
  }
  if (s.diedNames.length > 0) {
    buf.text(15, row++, `! LOST IN ABSENCE: ${s.diedNames.join(', ').slice(0, 32)}`, resolveColor(12), bg);
  }
  if (s.dailyEventText && row <= 16) {
    buf.text(15, row++, `☼ ${s.dailyEventText.slice(0, 48)}`, resolveColor(11), bg);
  }

  buf.textCentered(18, '[ ENTER / ESC : VIEW TANK ]', acc, bg, 12, 56);
}

function renderTombstoneEndModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(0, true);
  const fg = resolveColor(7);
  buf.box(13, 5, 54, 14, fg, bg, 'IN LOVING MEMORY', true, true);
  buf.textCentered(7, '┌─┐   ALL FISH IN THIS TANK HAVE PASSED AWAY   ┌─┐', fg, bg, 13, 54);
  buf.textCentered(8, '│+│   AFTER PROLONGED NEGLECT IN NORMAL MODE   │+│', resolveColor(8), bg, 13, 54);
  buf.textCentered(9, '┴─┴                                            ┴─┴', resolveColor(8), bg, 13, 54);
  buf.textCentered(11, `TOMBSTONES IN SAND: ${core.save.tombstones.length}   COINS: $${core.save.coins}`, resolveColor(14), bg, 13, 54);
  buf.textCentered(14, '[S] OPEN SHOP TO ADOPT NEW FISH', resolveColor(11), bg, 13, 54);
  buf.textCentered(16, '[N] / [ENTER] START A FRESH TANK', resolveColor(10), bg, 13, 54);
}

function renderShopModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const hiBg = resolveColor(theme.uiHighlightBg, true);
  const hiFg = resolveColor(theme.uiHighlightFg);
  const acc = resolveColor(14);

  buf.box(3, 2, 74, 20, fg, bg, `AQUARIUM SHOP  ($${core.save.coins} COINS)`, true, true);

  // Category Tabs on row 3
  let tx = 5;
  for (let i = 0; i < SHOP_CATEGORIES.length; i++) {
    const cat = SHOP_CATEGORIES[i]!;
    const active = i === core.shopCatIdx;
    const tag = `${i + 1}:${cat.label}`;
    buf.text(tx, 3, tag, active ? hiFg : fg, active ? hiBg : bg);
    tx += tag.length + 1;
  }
  buf.text(4, 4, '─'.repeat(72), fg, bg);

  const cat = SHOP_CATEGORIES[core.shopCatIdx]!.id;
  const listX = 5;
  const listW = 36;
  const prevX = 43;
  const prevW = 32;

  // Vertical divider
  for (let r = 5; r <= 19; r++) {
    buf.put(41, r, '│', fg, bg);
  }

  let previewTitle = '';
  let previewDesc = '';
  let previewPrice = '';
  let previewSprite: SpriteFrame | null = null;
  let previewColors: { b: number; f: number; a: number; e: number } = { b: 14, f: 12, a: 15, e: 15 };
  let previewDecoColors: Readonly<Record<string, number>> | null = null;
  let previewTheme: WaterThemeDef | null = null;

  if (cat === 'fish') {
    BUYABLE_SPECIES_IDS.forEach((spId, idx) => {
      if (idx >= 14) return;
      const sp = SPECIES_DEFS[spId];
      const sel = idx === core.shopItemIdx;
      const line = `${sp.name.padEnd(18, ' ')} $${String(sp.price).padStart(4, ' ')}`.padEnd(listW, ' ');
      buf.text(listX, 5 + idx, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
      if (sel) {
        previewTitle = sp.name.toUpperCase();
        previewDesc = sp.description;
        previewPrice = `PRICE: $${sp.price}  CAP: ${core.save.fish.length}/${core.save.capacity}`;
        previewSprite = sp.framesRight[Math.floor(core.biosTick / 5) % sp.framesRight.length]!;
        previewColors = { b: sp.defaultColor, f: sp.finColor, a: sp.accentColor, e: sp.eyeColor };
      }
    });
  } else if (cat === 'decorations' || cat === 'plants') {
    const list = Object.values(DECORATION_DEFS).filter((d) => d.category === cat);
    list.forEach((d, idx) => {
      const sel = idx === core.shopItemIdx;
      const line = `${d.name.padEnd(20, ' ')} $${String(d.price).padStart(4, ' ')}`.padEnd(listW, ' ');
      buf.text(listX, 5 + idx, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
      if (sel) {
        previewTitle = d.name.toUpperCase();
        previewDesc = d.description;
        previewPrice = `PRICE: $${d.price}  (${d.width}x${d.height})`;
        previewSprite = d.frames[Math.floor(core.biosTick / Math.max(6, d.animTicks || 10)) % d.frames.length]!;
        previewDecoColors = d.colorMap;
      }
    });
  } else if (cat === 'food') {
    FOOD_TIERS.forEach((fd, idx) => {
      const sel = idx === core.shopItemIdx;
      const owned = core.save.unlockedFoodTiers.includes(fd.id);
      const eq = core.save.activeFoodTier === fd.id;
      const rightTag = eq ? 'ACTIVE' : owned ? 'OWNED' : `$${fd.price}`;
      const line = `${fd.name.padEnd(22, ' ')} ${rightTag.padStart(7, ' ')}`.padEnd(listW, ' ');
      buf.text(listX, 5 + idx * 2, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
      if (sel) {
        previewTitle = fd.name.toUpperCase();
        previewDesc = fd.description;
        previewPrice = eq ? 'CURRENTLY EQUIPPED' : owned ? 'PRESS ENTER TO EQUIP' : `PRICE: $${fd.price}`;
        buf.put(prevX + 15, 10, fd.glyph, resolveColor(fd.color), bg);
      }
    });
  } else if (cat === 'recolor') {
    if (core.save.fish.length === 0) {
      buf.text(listX, 6, 'NO FISH IN TANK TO RECOLOR.', resolveColor(8), bg);
    } else if (core.recolorStep === 'fish') {
      buf.text(listX, 5, 'STEP 1: PICK A FISH TO RECOLOR', acc, bg);
      core.save.fish.slice(0, 12).forEach((f, idx) => {
        const sel = idx === core.shopItemIdx;
        const line = `${f.name.padEnd(15, ' ')} (${SPECIES_DEFS[f.species].name})`.padEnd(listW, ' ');
        buf.text(listX, 7 + idx, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
        if (sel) {
          const sp = SPECIES_DEFS[f.species];
          previewTitle = `${f.name} (${sp.name.toUpperCase()})`;
          previewDesc = 'Select a fish, then choose any of the 16 VGA colors!';
          previewPrice = `RECOLOR COST: $${AQUARIUM_CONFIG.recolorPrice}`;
          previewSprite = sp.framesRight[0]!;
          previewColors = { b: f.color, f: sp.finColor, a: sp.accentColor, e: sp.eyeColor };
        }
      });
    } else {
      const target = core.save.fish[core.recolorFishIdx] ?? core.save.fish[0]!;
      const sp = SPECIES_DEFS[target.species];
      buf.text(listX, 5, `STEP 2: COLOR FOR ${target.name}`, acc, bg);
      for (let c = 0; c < 16; c++) {
        const col = listX + (c % 4) * 9;
        const row = 7 + Math.floor(c / 4) * 2;
        const sel = c === core.recolorColorIdx;
        buf.text(col, row, sel ? `►${String(c).padStart(2, '0')}◄` : ` ${String(c).padStart(2, '0')} `, sel ? 15 : 7, sel ? 1 : bg);
        buf.text(col + 4, row, '██', c, bg);
      }
      buf.text(listX, 16, `SELECTED: ${VGA_COLOR_NAMES[core.recolorColorIdx]}`, acc, bg);
      buf.text(listX, 18, '[B] BACK TO FISH LIST', resolveColor(7), bg);
      previewTitle = `${target.name} PREVIEW`;
      previewDesc = `New Body Color: ${VGA_COLOR_NAMES[core.recolorColorIdx]}`;
      previewPrice = `ENTER TO APPLY: $${AQUARIUM_CONFIG.recolorPrice}`;
      previewSprite = sp.framesRight[Math.floor(core.biosTick / 5) % sp.framesRight.length]!;
      previewColors = { b: core.recolorColorIdx, f: sp.finColor, a: sp.accentColor, e: sp.eyeColor };
    }
  } else if (cat === 'themes') {
    for (let idx = 0; idx < WATER_THEMES.length; idx++) {
      const th = WATER_THEMES[idx]!;
      const sel = idx === core.shopItemIdx;
      const owned = core.save.unlockedThemes.includes(th.id);
      const eq = core.save.activeTheme === th.id;
      const tag = eq ? 'ACTIVE' : owned ? 'OWNED' : `$${th.price}`;
      const line = `${th.name.padEnd(22, ' ')} ${tag.padStart(7, ' ')}`.padEnd(listW, ' ');
      buf.text(listX, 5 + idx * 2, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
      if (sel) {
        previewTitle = th.name.toUpperCase();
        previewDesc = th.description;
        previewPrice = eq ? 'ACTIVE THEME' : owned ? 'ENTER TO APPLY' : `PRICE: $${th.price}`;
        previewTheme = th;
      }
    }
  } else if (cat === 'upgrades') {
    TANK_UPGRADES.forEach((u, idx) => {
      const sel = idx === core.shopItemIdx;
      const owned = core.save.capacity >= u.capacity;
      const tag = owned ? 'OWNED' : `$${u.price}`;
      const line = `${u.name.padEnd(24, ' ')} ${tag.padStart(6, ' ')}`.padEnd(listW, ' ');
      buf.text(listX, 5 + idx * 2, line.slice(0, listW), sel ? hiFg : fg, sel ? hiBg : bg);
      if (sel) {
        previewTitle = u.name.toUpperCase();
        previewDesc = u.description;
        previewPrice = owned ? 'CAPACITY ALREADY UNLOCKED' : `PRICE: $${u.price}`;
      }
    });
  } else if (cat === 'medicine') {
    buf.text(listX, 6, `${MEDICINE_DEF.name}  $${MEDICINE_DEF.price}`, hiFg, hiBg);
    const sickCnt = core.save.fish.filter((f) => f.sick).length;
    buf.text(listX, 9, `SICK FISH IN TANK: ${sickCnt}`, sickCnt > 0 ? resolveColor(12) : resolveColor(10), bg);
    previewTitle = MEDICINE_DEF.name.toUpperCase();
    previewDesc = MEDICINE_DEF.description;
    previewPrice = `PRICE: $${MEDICINE_DEF.price}`;
    buf.text(prevX + 10, 10, '[ + TONIC + ]', resolveColor(10), bg);
  }

  // Right Preview Pane
  buf.text(prevX, 5, 'PREVIEW', acc, bg);
  buf.text(prevX, 6, previewTitle.slice(0, prevW), resolveColor(15), bg);

  if (previewTheme) {
    const tBg = previewTheme.waterBg;
    buf.fill(prevX + 2, 8, 26, 5, ' ', previewTheme.surfaceFg, tBg);
    buf.text(prevX + 2, 8, '~≈~~≈~~≈~~≈~~≈~~≈~~≈~~≈~~≈', previewTheme.surfaceFg, tBg);
    buf.text(prevX + 8, 10, '>=-o>   °   o', previewTheme.bubbleFg, tBg);
    buf.text(prevX + 2, 12, '░▒▓░▒▓░▒▓░▒▓░▒▓░▒▓░▒▓░▒▓░▒', previewTheme.sandFg, tBg);
  } else if (previewSprite) {
    const sx = prevX + Math.floor((prevW - previewSprite.rows[0]!.length) / 2);
    const sy = 10 - Math.floor(previewSprite.rows.length / 2);
    for (let ry = 0; ry < previewSprite.rows.length; ry++) {
      const rStr = previewSprite.rows[ry]!;
      const mStr = previewSprite.mask[ry]!;
      for (let rx = 0; rx < rStr.length; rx++) {
        const ch = rStr[rx]!;
        if (ch === ' ') continue;
        const role = mStr[rx] ?? ' ';
        let col = 15;
        if (previewDecoColors) {
          col = previewDecoColors[role] ?? 7;
        } else {
          col =
            role === 'F'
              ? previewColors.f
              : role === 'A'
                ? previewColors.a
                : role === 'E'
                  ? previewColors.e
                  : previewColors.b;
        }
        buf.put(sx + rx, sy + ry, ch, resolveColor(col), bg);
      }
    }
  }

  // Wrap description cleanly into 2 lines
  const words = previewDesc.split(' ');
  let line1 = '';
  let line2 = '';
  for (const w of words) {
    if (line1.length + w.length + 1 <= prevW) line1 += (line1 ? ' ' : '') + w;
    else if (line2.length + w.length + 1 <= prevW) line2 += (line2 ? ' ' : '') + w;
  }
  buf.text(prevX, 15, line1, fg, bg);
  buf.text(prevX, 16, line2, fg, bg);
  buf.text(prevX, 18, previewPrice.slice(0, prevW), acc, bg);

  buf.textCentered(20, 'LEFT/RIGHT: Category  UP/DN: Item  ENTER: Buy  ESC: Back', resolveColor(7), bg, 3, 74);
}

function renderInfoModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const hiBg = resolveColor(theme.uiHighlightBg, true);
  const hiFg = resolveColor(theme.uiHighlightFg);
  const acc = resolveColor(14);

  buf.box(5, 3, 70, 18, fg, bg, 'FISH INSPECTOR & CARE LOG', true, true);

  if (core.save.fish.length === 0) {
    buf.textCentered(11, 'YOUR TANK IS CURRENTLY EMPTY - ADOPT FISH IN [S]HOP!', acc, bg, 5, 70);
    buf.textCentered(19, '[ESC / ENTER] RETURN TO TANK', resolveColor(7), bg, 5, 70);
    return;
  }

  for (let r = 5; r <= 18; r++) {
    buf.put(31, r, '│', fg, bg);
  }

  core.save.fish.slice(0, 13).forEach((f, idx) => {
    const sel = idx === core.infoFishIdx;
    const tag = f.sick ? 'SICK' : f.hungerHours >= AQUARIUM_CONFIG.hungryHours ? 'HUNG' : 'OK';
    const line = `${f.name.padEnd(14, ' ')} ${tag.padStart(4, ' ')}`.padEnd(23, ' ');
    buf.text(7, 5 + idx, line.slice(0, 23), sel ? hiFg : fg, sel ? hiBg : bg);
  });

  const fish = core.save.fish[core.infoFishIdx] ?? core.save.fish[0]!;
  const sp = SPECIES_DEFS[fish.species];
  const ageDays = fish.ageHours / 24;
  const stage = ageDays < sp.adultDays * 0.45 ? 'FRY' : ageDays < sp.adultDays ? 'JUVENILE' : 'ADULT';

  const px = 33;
  if (core.renamingFish) {
    const cur = Math.floor(core.biosTick / 6) % 2 === 0 ? '_' : ' ';
    buf.text(px, 5, `RENAME: ${(core.renameBuffer + cur).padEnd(16, ' ')}`, hiFg, hiBg);
  } else {
    buf.text(px, 5, `NAME    : ${fish.name}`, acc, bg);
  }
  buf.text(px, 7, `SPECIES : ${sp.name.toUpperCase()} (${stage})`, fg, bg);
  buf.text(px, 8, `AGE     : ${ageDays.toFixed(1)} DAYS`, fg, bg);
  buf.text(px, 9, `COLOR   : ${VGA_COLOR_NAMES[fish.color]}`, fish.color, bg);

  const hungerPct = Math.min(100, Math.round((fish.hungerHours / 48) * 100));
  const healthPct = Math.round(fish.health);
  buf.text(px, 11, `HUNGER  : ${fish.hungerHours.toFixed(1)}h (${hungerPct}%)`, hungerPct > 60 ? resolveColor(12) : fg, bg);
  buf.text(px, 12, `HEALTH  : ${healthPct}% ${fish.sick ? '[SICK - NEEDS TONIC!]' : '[HEALTHY]'}`, fish.sick ? resolveColor(12) : resolveColor(10), bg);

  // Live multicolor sprite preview inside info box
  const frame = sp.framesRight[Math.floor(core.biosTick / 5) % sp.framesRight.length]!;
  drawSpriteAt(
    buf,
    frame,
    px + 11,
    14,
    fish.color,
    sp.finColor,
    sp.accentColor,
    sp.eyeColor,
    bg,
    true,
    theme,
    false,
    fish.sick,
    core.biosTick,
    resolveColor
  );

  buf.textCentered(19, 'UP/DN: Select  [R]ename  [X] Sell ($' + sp.sellValue + ')  [ESC] Back', resolveColor(7), bg, 5, 70);
}

function renderMenuModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const hiBg = resolveColor(theme.uiHighlightBg, true);
  const hiFg = resolveColor(theme.uiHighlightFg);

  buf.box(22, 5, 36, 13, fg, bg, 'AQUARIUM MENU', true, true);
  const items = [
    'Resume Tank',
    'Options',
    'Export Save Code',
    'Import Save Code',
    'Rename Tank',
    'New Tank (Reset)',
    'Exit to DOS Launcher',
  ];
  items.forEach((label, idx) => {
    const sel = idx === core.menuIdx;
    const text = `  ${label.padEnd(28, ' ')}  `;
    buf.text(24, 7 + idx, text, sel ? hiFg : fg, sel ? hiBg : bg);
  });
  buf.textCentered(16, 'UP/DN: Move  ENTER: Select  ESC: Tank', resolveColor(7), bg, 22, 36);
}

function renderOptionsModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const hiBg = resolveColor(theme.uiHighlightBg, true);
  const hiFg = resolveColor(theme.uiHighlightFg);

  const h = core.save.timeMachineUnlocked ? 15 : 13;
  buf.box(16, 5, 48, h, fg, bg, 'OPTIONS', true, true);

  const rows: string[] = [
    `Sound Effects     : ${core.save.soundEnabled ? 'ON' : 'OFF'}`,
    `Bubble Audio      : ${core.save.bubblesAudioEnabled ? 'ON' : 'OFF'}`,
    `Care Mode         : ${core.save.careMode.toUpperCase()}`,
    `Tank Light        : ${core.save.lightSetting.toUpperCase()}`,
  ];
  if (core.save.timeMachineUnlocked) {
    rows.push('Time Machine      : ADVANCE +6 HOURS');
    rows.push('Time Machine      : ADVANCE +1 DAY');
  }

  rows.forEach((line, idx) => {
    const sel = idx === core.optionsIdx;
    buf.text(19, 7 + idx, ` ${line.padEnd(40, ' ')} `, sel ? hiFg : fg, sel ? hiBg : bg);
  });

  const footerY = 5 + h - 2;
  buf.textCentered(
    footerY,
    core.save.timeMachineUnlocked ? 'TIME MACHINE ACTIVE ([T] HIDE)  [ESC] BACK' : 'ARROWS/ENTER: Change  [ESC] Back',
    resolveColor(7),
    bg,
    16,
    48
  );
}

function renderExportModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const acc = resolveColor(14);
  const pageSize = 260;
  const totalPages = Math.max(1, Math.ceil(core.exportCode.length / pageSize));
  const slice = core.exportCode.slice(core.exportPage * pageSize, (core.exportPage + 1) * pageSize);

  buf.box(8, 4, 64, 16, fg, bg, `EXPORT SAVE CODE (PAGE ${core.exportPage + 1}/${totalPages})`, true, true);
  buf.textCentered(6, 'PURE ALPHANUMERIC BACKUP CODE (A-Z, 0-9):', acc, bg, 8, 64);

  for (let row = 0; row < 6; row++) {
    const chunk = slice.slice(row * 52, (row + 1) * 52);
    buf.text(13, 8 + row, chunk, resolveColor(15), 0);
  }

  buf.textCentered(15, `FULL CODE (${core.exportCode.length} CHARS) - COPY/SAVE SAFELY`, resolveColor(10), bg, 8, 64);
  buf.textCentered(17, 'LEFT/RIGHT: Page  [ENTER / ESC]: Back to Menu', resolveColor(7), bg, 8, 64);
}

function renderImportModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const acc = resolveColor(14);

  buf.box(8, 5, 64, 14, fg, bg, 'IMPORT SAVE CODE', true, true);
  buf.textCentered(7, 'PASTE OR TYPE BACKUP CODE (LETTERS & DIGITS ONLY):', acc, bg, 8, 64);

  const cur = Math.floor(core.biosTick / 6) % 2 === 0 ? '_' : ' ';
  const tail = (core.importBuffer + cur).slice(-156);
  for (let r = 0; r < 3; r++) {
    const line = tail.slice(r * 52, (r + 1) * 52).padEnd(52, ' ');
    buf.text(14, 9 + r, line, resolveColor(15), 0);
  }

  if (core.importError) {
    buf.textCentered(14, core.importError, resolveColor(12), bg, 8, 64);
  } else {
    buf.textCentered(14, `LENGTH: ${core.importBuffer.length} CHARS`, resolveColor(11), bg, 8, 64);
  }

  buf.textCentered(17, 'ENTER: Load Save  BACKSPACE: Erase  ESC: Cancel', resolveColor(7), bg, 8, 64);
}

function renderRenameTankModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(theme.uiBg, true);
  const fg = resolveColor(theme.uiFg);
  const cur = Math.floor(core.biosTick / 6) % 2 === 0 ? '_' : ' ';

  buf.box(18, 8, 44, 8, fg, bg, 'RENAME TANK', true, true);
  buf.textCentered(10, 'ENTER NEW NAME (LETTERS/DIGITS):', resolveColor(14), bg, 18, 44);
  buf.textCentered(12, ` ${(core.renameTankBuffer + cur).padEnd(20, ' ')} `, resolveColor(15), 0, 18, 44);
  buf.textCentered(14, 'ENTER: Save  ESC: Cancel', resolveColor(7), bg, 18, 44);
}

function renderConfirmResetModal(
  buf: AquariumVgaBuffer,
  core: AquariumCore,
  theme: WaterThemeDef,
  resolveColor: (c: number, isBg?: boolean) => number
): void {
  const bg = resolveColor(4, true);
  const fg = resolveColor(15);
  const hiBg = resolveColor(14, true);
  const hiFg = resolveColor(0);

  buf.box(18, 8, 44, 9, fg, bg, 'START NEW TANK?', true, true);
  buf.textCentered(10, 'THIS WILL ERASE YOUR CURRENT TANK!', resolveColor(14), bg, 18, 44);
  buf.text(28, 12, '  NO  ', !core.confirmResetYes ? hiFg : fg, !core.confirmResetYes ? hiBg : bg);
  buf.text(42, 12, '  YES  ', core.confirmResetYes ? hiFg : fg, core.confirmResetYes ? hiBg : bg);
  buf.textCentered(15, 'LEFT/RIGHT + ENTER  OR  [Y]/[N]', resolveColor(7), bg, 18, 44);
}
