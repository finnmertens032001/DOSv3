import { parseVgaHexDigit } from '../../engine/cp437Fonts';
import type { TextCellBuffer, TextModeSpec } from '../../engine/textMode';
import type { AnimationManager } from './animation';
import type { NibWalker } from './hotspots';
import type { InventoryController } from './inventory';
import { ITEMS } from './items';
import { renderPictogram, renderThoughtBubble } from './pictograms';
import { evaluateConditions } from './sceneLoader';
import type {
  ExitDef,
  HotspotDef,
  LastSectorSaveData,
  SceneDef,
  SceneLayer,
} from './types';

export interface HudLayout {
  viewportH: number;
  hudY: number;
  hudH: number;
  compact: boolean;
}

export function computeHudLayout(mode: TextModeSpec): HudLayout {
  if (mode.rows >= 50) {
    // 132x50 and 80x50: 40-row scene area + 10-row HUD
    return { viewportH: 40, hudY: 40, hudH: 10, compact: mode.cols < 100 };
  }
  if (mode.cols >= 132) {
    // 132x25: 20-row scrolling viewport + 5-row HUD
    return { viewportH: 20, hudY: 20, hudH: 5, compact: false };
  }
  // 80x25: 21-row scrolling viewport + 4-row compact HUD
  return { viewportH: 21, hudY: 21, hudH: 4, compact: true };
}

interface CachedLayer {
  w: number;
  h: number;
  chars: string[];
  colors: Uint8Array;
  bgs: Uint8Array;
}

function buildCachedLayer(layer: SceneLayer, w: number, h: number): CachedLayer {
  const n = w * h;
  const chars = new Array<string>(n).fill(' ');
  const colors = new Uint8Array(n).fill(7);
  const bgs = new Uint8Array(n).fill(0);
  for (let y = 0; y < h; y++) {
    const chRow = layer.chars[y] ?? '';
    const colRow = layer.colors[y] ?? '';
    const bgRow = layer.bgs?.[y];
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      chars[idx] = chRow[x] ?? ' ';
      colors[idx] = parseVgaHexDigit(colRow[x] ?? '7', 7);
      bgs[idx] = bgRow ? parseVgaHexDigit(bgRow[x] ?? '0', 0) : 0;
    }
  }
  return { w, h, chars, colors, bgs };
}

const NIB_FRAMES_RIGHT: readonly (readonly [string, string])[] = [
  ['.o.', '/|\\'],
  ['.o.', '<|\\'],
  ['.o.', '/|>'],
];

const NIB_FRAMES_LEFT: readonly (readonly [string, string])[] = [
  ['.o.', '/|\\'],
  ['.o.', '/|>'],
  ['.o.', '<|\\'],
];

const EMBER_GLYPHS = ['*', '♦', '+', '☼'] as const;

export class SceneRenderer {
  private cachedSceneId = '';
  private bgCache: CachedLayer | null = null;
  private midCache: CachedLayer | null = null;
  private fgCache: CachedLayer | null = null;

  public camX = 0;
  public camY = 0;
  private targetCamX = 0;
  private targetCamY = 0;
  private panTimer = 0;
  private panOverrideX: number | null = null;
  private panOverrideY: number | null = null;
  private camAccumX = 0;
  private camAccumY = 0;

  public invalidateCache(): void {
    this.cachedSceneId = '';
  }

  private ensureCache(scene: SceneDef): void {
    if (this.cachedSceneId === scene.id && this.bgCache && this.midCache && this.fgCache) {
      return;
    }
    this.cachedSceneId = scene.id;
    this.bgCache = buildCachedLayer(scene.layers.bg, scene.size.w, scene.size.h);
    this.midCache = buildCachedLayer(scene.layers.mid, scene.size.w, scene.size.h);
    this.fgCache = buildCachedLayer(scene.layers.fg, scene.size.w, scene.size.h);
  }

  public snapCameraTo(x: number, y: number, scene: SceneDef, cols: number, viewportH: number): void {
    const maxX = Math.max(0, scene.size.w - cols);
    const maxY = Math.max(0, scene.size.h - viewportH);
    this.camX = Math.max(0, Math.min(maxX, Math.round(x)));
    this.camY = Math.max(0, Math.min(maxY, Math.round(y)));
    this.targetCamX = this.camX;
    this.targetCamY = this.camY;
  }

  public panTo(targetX: number, targetY: number, duration: number): void {
    this.panOverrideX = targetX;
    this.panOverrideY = targetY;
    this.panTimer = Math.max(0.2, duration);
  }

  public updateCamera(
    dt: number,
    scene: SceneDef,
    cols: number,
    viewportH: number,
    nib: NibWalker,
    cursorCol: number,
    cursorRow: number
  ): void {
    const maxX = Math.max(0, scene.size.w - cols);
    const maxY = Math.max(0, scene.size.h - viewportH);

    if (this.panTimer > 0 && this.panOverrideX !== null && this.panOverrideY !== null) {
      this.panTimer -= dt;
      this.targetCamX = Math.max(0, Math.min(maxX, Math.round(this.panOverrideX)));
      this.targetCamY = Math.max(0, Math.min(maxY, Math.round(this.panOverrideY)));
      if (this.panTimer <= 0) {
        this.panOverrideX = null;
        this.panOverrideY = null;
      }
    } else {
      // Follow Nib while walking, or pan gently when cursor approaches viewport edges
      let desiredX = this.targetCamX;
      let desiredY = this.targetCamY;

      if (maxX > 0) {
        if (nib.isWalking()) {
          desiredX = nib.x - Math.floor(cols / 2);
        } else if (cursorRow < viewportH) {
          if (cursorCol < 6) desiredX -= 2;
          else if (cursorCol >= cols - 6) desiredX += 2;
        }
      } else {
        desiredX = 0;
      }

      if (maxY > 0) {
        if (nib.isWalking()) {
          desiredY = nib.y - Math.floor(viewportH * 0.65);
        } else if (cursorRow < viewportH) {
          if (cursorRow < 3) desiredY -= 1;
          else if (cursorRow >= viewportH - 3) desiredY += 1;
        }
      } else {
        desiredY = 0;
      }

      this.targetCamX = Math.max(0, Math.min(maxX, Math.round(desiredX)));
      this.targetCamY = Math.max(0, Math.min(maxY, Math.round(desiredY)));
    }

    // Smooth cell-stepped camera pan (~28 cells/sec horizontal, ~18 cells/sec vertical)
    if (this.camX !== this.targetCamX) {
      this.camAccumX += dt * 28;
      while (this.camAccumX >= 1 && this.camX !== this.targetCamX) {
        this.camAccumX -= 1;
        this.camX += this.camX < this.targetCamX ? 1 : -1;
      }
    } else {
      this.camAccumX = 0;
    }

    if (this.camY !== this.targetCamY) {
      this.camAccumY += dt * 18;
      while (this.camAccumY >= 1 && this.camY !== this.targetCamY) {
        this.camAccumY -= 1;
        this.camY += this.camY < this.targetCamY ? 1 : -1;
      }
    } else {
      this.camAccumY = 0;
    }
  }

  public renderScene(
    buf: TextCellBuffer,
    scene: SceneDef,
    save: LastSectorSaveData,
    anim: AnimationManager,
    nib: NibWalker,
    inv: InventoryController,
    opts: {
      cursorCol: number;
      cursorRow: number;
      cursorBlinkVisible: boolean;
      hoverHotspot: HotspotDef | null;
      hoverExit: ExitDef | null;
      idleSeconds: number;
      devOverlay: boolean;
      crtAging01: number;
    }
  ): void {
    this.ensureCache(scene);
    const mode = buf.mode;
    const hud = computeHudLayout(mode);
    const cols = mode.cols;
    const vpH = hud.viewportH;
    const cx = this.camX;
    const cy = this.camY;

    buf.clear(7, 0, ' ');

    const bg = this.bgCache!;
    const mid = this.midCache!;
    const fg = this.fgCache!;

    // 1. Background + Midground layers
    for (let sy = 0; sy < vpH; sy++) {
      const wy = cy + sy;
      if (wy < 0 || wy >= scene.size.h) continue;
      for (let sx = 0; sx < cols; sx++) {
        const wx = cx + sx;
        if (wx < 0 || wx >= scene.size.w) continue;
        const idx = wy * scene.size.w + wx;
        const bgCh = bg.chars[idx]!;
        const bgCol = bg.colors[idx]!;
        const bgBg = bg.bgs[idx]!;
        buf.put(sx, sy, bgCh, bgCol, bgBg);

        const mCh = mid.chars[idx]!;
        const mBg = mid.bgs[idx]!;
        if (mCh !== ' ' || mBg !== 0) {
          buf.put(sx, sy, mCh, mid.colors[idx]!, mBg !== 0 ? mBg : bgBg);
        }
      }
    }

    // 2. Scene objects (bg/mid z-order)
    for (const obj of scene.objects) {
      const resolved = anim.getObjectFrame(obj, save);
      if (!resolved || resolved.overForeground) continue;
      this.drawObjectFrame(buf, obj.x - cx, obj.y - cy, resolved.frame, resolved.opaqueSpace, vpH, cols);
    }

    // 3. Draw NIB + flickering EMBER (occluded by fg layer!)
    if (!scene.isCutscene) {
      this.drawNib(buf, nib, cx, cy, vpH, cols, anim.tick10Hz);
    }

    // 4. Foreground layer (occludes Nib cleanly, ' ' is transparent)
    for (let sy = 0; sy < vpH; sy++) {
      const wy = cy + sy;
      if (wy < 0 || wy >= scene.size.h) continue;
      for (let sx = 0; sx < cols; sx++) {
        const wx = cx + sx;
        if (wx < 0 || wx >= scene.size.w) continue;
        const idx = wy * scene.size.w + wx;
        const fCh = fg.chars[idx]!;
        const fBg = fg.bgs[idx]!;
        if (fCh !== ' ' || fBg !== 0) {
          const cur = buf.get(sx, sy);
          buf.put(sx, sy, fCh, fg.colors[idx]!, fBg !== 0 ? fBg : (cur?.bg ?? 0));
        }
      }
    }

    // 5. Over-foreground objects (sparks, lights, dust overlays)
    for (const obj of scene.objects) {
      const resolved = anim.getObjectFrame(obj, save);
      if (!resolved || !resolved.overForeground) continue;
      this.drawObjectFrame(buf, obj.x - cx, obj.y - cy, resolved.frame, resolved.opaqueSpace, vpH, cols);
    }

    // 6. Particles (sparks, notes, dust specks)
    for (const p of anim.particles) {
      const sx = Math.round(p.x) - cx;
      const sy = Math.round(p.y) - cy;
      if (sx >= 0 && sx < cols && sy >= 0 && sy < vpH) {
        const cur = buf.get(sx, sy);
        buf.put(sx, sy, p.ch, p.color, cur?.bg ?? 0);
      }
    }

    // 7. Optional Dark-Radius flat visibility mask (NO shade chars ░▒▓!)
    if (scene.darkMask && (!scene.darkMask.disabledWhenFlag || !save.flags[scene.darkMask.disabledWhenFlag])) {
      const rx = scene.darkMask.radiusX;
      const ry = scene.darkMask.radiusY;
      const pulse = anim.tick10Hz % 6 === 0 ? 1 : 0;
      const effRx = rx + pulse;
      for (let sy = 0; sy < vpH; sy++) {
        const dy = (cy + sy - (nib.y - 1)) / Math.max(1, ry);
        for (let sx = 0; sx < cols; sx++) {
          const dx = (cx + sx - nib.x) / Math.max(1, effRx);
          if (dx * dx + dy * dy > 1.0) {
            buf.put(sx, sy, ' ', 0, 0);
          }
        }
      }
    }

    // 8. 60s Idle gentle highlight on unsolved hotspot (non-intrusive blinking corners)
    if (opts.idleSeconds >= 60 && Math.floor(anim.clock * 3) % 2 === 0) {
      const hintTarget = scene.hotspots.find(
        (h) => evaluateConditions(h.enabledWhen, save) && h.hintTiers && h.hintTiers.length > 0
      );
      if (hintTarget) {
        const hx = hintTarget.x - cx;
        const hy = hintTarget.y - cy;
        if (hx >= 0 && hx < cols && hy >= 0 && hy < vpH) {
          buf.put(hx, hy, '┌', 14, 0);
          buf.put(hx + hintTarget.w - 1, hy, '┐', 14, 0);
        }
      }
    }

    // 9. Hover outline brackets & active wordless thought bubble
    if (opts.hoverHotspot && !scene.isCutscene) {
      const hx = opts.hoverHotspot.x - cx;
      const hy = opts.hoverHotspot.y - cy;
      const hw = opts.hoverHotspot.w;
      const hh = opts.hoverHotspot.h;
      this.drawCornerHighlight(buf, hx, hy, hw, hh, cols, vpH, 14);
    } else if (opts.hoverExit && !scene.isCutscene) {
      const ex = opts.hoverExit.x - cx;
      const ey = opts.hoverExit.y - cy;
      this.drawCornerHighlight(buf, ex, ey, opts.hoverExit.w, opts.hoverExit.h, cols, vpH, 10);
    }

    if (inv.activeBubble) {
      const ax = inv.activeBubble.anchor === 'hud' ? Math.floor(cols / 2) : inv.activeBubble.anchorX - cx;
      const ay = inv.activeBubble.anchor === 'hud' ? vpH - 2 : inv.activeBubble.anchorY - cy;
      renderThoughtBubble(buf, inv.activeBubble.pictograms, ax, ay, {
        x: 1,
        y: 0,
        w: cols - 2,
        h: vpH,
      });
    }

    // 10. [F3] Dev overlay (hotspot rects, walkMask '#', cursor coords, scene.id)
    if (opts.devOverlay) {
      this.drawDevOverlay(buf, scene, save, cx, cy, cols, vpH, opts.cursorCol, opts.cursorRow, opts.crtAging01);
    }

    // 11. Mode-adaptive bottom HUD
    this.drawHud(buf, scene, save, hud, anim.tick10Hz, opts.hoverHotspot, opts.hoverExit);

    // 12. [I] Items quick overlay if toggled
    if (inv.showItemsGridOverlay) {
      this.drawItemsOverlay(buf, save, hud, cols);
    }

    // 13. Inverted CRT cursor crosshair (when inside screen bounds)
    if (!scene.isCutscene && opts.cursorBlinkVisible) {
      this.drawCursor(buf, opts.cursorCol, opts.cursorRow, Boolean(opts.hoverHotspot || opts.hoverExit));
    }
  }

  private drawObjectFrame(
    buf: TextCellBuffer,
    ox: number,
    oy: number,
    frame: { chars: readonly string[]; colors?: readonly string[]; bgs?: readonly string[]; defaultColor?: number },
    opaqueSpace: boolean,
    vpH: number,
    cols: number
  ): void {
    const defCol = frame.defaultColor ?? 7;
    for (let r = 0; r < frame.chars.length; r++) {
      const sy = oy + r;
      if (sy < 0 || sy >= vpH) continue;
      const line = frame.chars[r]!;
      const colRow = frame.colors?.[r];
      const bgRow = frame.bgs?.[r];
      for (let c = 0; c < line.length; c++) {
        const sx = ox + c;
        if (sx < 0 || sx >= cols) continue;
        const ch = line[c]!;
        const fg = colRow ? parseVgaHexDigit(colRow[c] ?? '7', defCol) : defCol;
        const bgVal = bgRow ? parseVgaHexDigit(bgRow[c] ?? '0', 0) : 0;
        if (ch === ' ' && !opaqueSpace && bgVal === 0) continue;
        const under = buf.get(sx, sy);
        buf.put(sx, sy, ch, fg, bgVal !== 0 ? bgVal : (under?.bg ?? 0));
      }
    }
  }

  private drawNib(
    buf: TextCellBuffer,
    nib: NibWalker,
    cx: number,
    cy: number,
    vpH: number,
    cols: number,
    tick10Hz: number
  ): void {
    const sprite = nib.facing >= 0 ? NIB_FRAMES_RIGHT[nib.stepFrame]! : NIB_FRAMES_LEFT[nib.stepFrame]!;
    // Nib's feet are at (nib.x, nib.y), sprite is 3 wide x 2 tall
    const sx0 = nib.x - 1 - cx;
    const sy0 = nib.y - 1 - cy;
    for (let r = 0; r < 2; r++) {
      const sy = sy0 + r;
      if (sy < 0 || sy >= vpH) continue;
      const line = sprite[r]!;
      for (let c = 0; c < 3; c++) {
        const sx = sx0 + c;
        if (sx < 0 || sx >= cols) continue;
        const ch = line[c]!;
        if (ch === ' ') continue;
        const under = buf.get(sx, sy);
        const col = r === 0 && ch === 'o' ? 15 : 11;
        buf.put(sx, sy, ch, col, under?.bg ?? 0);
      }
    }

    // Flickering Ember carried on Nib's back
    const ex = (nib.facing >= 0 ? nib.x - 2 : nib.x + 2) - cx;
    const ey = nib.y - 1 - cy;
    if (ex >= 0 && ex < cols && ey >= 0 && ey < vpH) {
      const glyph = EMBER_GLYPHS[tick10Hz % EMBER_GLYPHS.length]!;
      const color = tick10Hz % 3 === 0 ? 15 : tick10Hz % 2 === 0 ? 14 : 12;
      const under = buf.get(ex, ey);
      buf.put(ex, ey, glyph, color, under?.bg ?? 0);
    }
  }

  private drawCornerHighlight(
    buf: TextCellBuffer,
    x: number,
    y: number,
    w: number,
    h: number,
    cols: number,
    vpH: number,
    color: number
  ): void {
    const corners: [number, number, string][] = [
      [x, y, '┌'],
      [x + w - 1, y, '┐'],
      [x, y + h - 1, '└'],
      [x + w - 1, y + h - 1, '┘'],
    ];
    for (const [px, py, ch] of corners) {
      if (px >= 0 && px < cols && py >= 0 && py < vpH) {
        const under = buf.get(px, py);
        buf.put(px, py, ch, color, under?.bg ?? 0);
      }
    }
  }

  private drawCursor(buf: TextCellBuffer, col: number, row: number, activeTarget: boolean): void {
    if (col < 0 || col >= buf.mode.cols || row < 0 || row >= buf.mode.rows) return;
    if (activeTarget) {
      buf.put(col, row, '+', 14, 1);
    } else {
      buf.invertCell(col, row);
    }
  }

  private drawDevOverlay(
    buf: TextCellBuffer,
    scene: SceneDef,
    save: LastSectorSaveData,
    cx: number,
    cy: number,
    cols: number,
    vpH: number,
    cursorCol: number,
    cursorRow: number,
    crtAging01: number
  ): void {
    // Show walkMask '#' tint on floor
    for (let sy = 0; sy < vpH; sy++) {
      const wy = cy + sy;
      if (wy < 0 || wy >= scene.size.h) continue;
      for (let sx = 0; sx < cols; sx++) {
        const wx = cx + sx;
        if (wx < 0 || wx >= scene.size.w) continue;
        if (scene.walkMask[wy]?.[wx] === '#') {
          buf.put(sx, sy, '#', 2, 0);
        }
      }
    }
    // Hotspot boxes
    for (const hs of scene.hotspots) {
      const on = evaluateConditions(hs.enabledWhen, save);
      const bx = hs.x - cx;
      const by = hs.y - cy;
      this.drawCornerHighlight(buf, bx, by, hs.w, hs.h, cols, vpH, on ? 10 : 8);
      if (by >= 0 && by < vpH && bx + 1 < cols) {
        buf.text(Math.max(0, bx + 1), by, hs.id.slice(0, 14), on ? 14 : 8, 0);
      }
    }
    buf.text(
      1,
      0,
      `DEV[F3] SCENE:${scene.id} CAM:${cx},${cy} CUR:${cursorCol + cx},${cursorRow + cy} AGE:${Math.round(crtAging01 * 100)}%`,
      15,
      1
    );
  }

  private drawHud(
    buf: TextCellBuffer,
    scene: SceneDef,
    save: LastSectorSaveData,
    hud: HudLayout,
    tick10Hz: number,
    hoverHotspot: HotspotDef | null,
    hoverExit: ExitDef | null
  ): void {
    const cols = buf.mode.cols;
    const y0 = hud.hudY;
    buf.fill(0, y0, cols, hud.hudH, ' ', 7, 0);
    for (let x = 0; x < cols; x++) {
      buf.put(x, y0, '═', 8, 0);
    }

    const emberChar = EMBER_GLYPHS[tick10Hz % EMBER_GLYPHS.length]!;
    const emberCol = tick10Hz % 2 === 0 ? 14 : 12;

    if (hud.hudH >= 10) {
      // Full 10-row HUD (132x50 and 80x50)
      buf.box(1, y0 + 1, 13, 8, { fg: 6, bg: 0, title: 'EMBER', titleFg: 14 });
      renderPictogram(buf, 'ember', 5, y0 + 3, 0, emberCol);
      buf.text(3, y0 + 7, scene.name.slice(0, 9).padEnd(9, ' '), 11, 0);

      // 8 inventory slots
      const slotW = cols >= 132 ? 10 : 6;
      const invStartX = 15;
      for (let i = 0; i < 8; i++) {
        const sx = invStartX + i * slotW;
        if (sx + slotW > cols - (cols >= 132 ? 36 : 16)) break;
        const itemId = save.inventory[i];
        const isSel = itemId !== undefined && save.selectedItem === itemId;
        const borderFg = isSel ? 14 : itemId ? 11 : 8;
        buf.box(sx, y0 + 1, slotW, 6, { fg: borderFg, bg: isSel ? 1 : 0, double: isSel });
        buf.put(sx + 1, y0 + 1, String(i + 1), isSel ? 15 : 8, isSel ? 1 : 0);
        if (itemId && ITEMS[itemId]) {
          const item = ITEMS[itemId]!;
          if (slotW >= 10) {
            renderPictogram(buf, item.pictogram, sx + 2, y0 + 2, isSel ? 1 : 0, item.color);
            buf.text(sx + 2, y0 + 5, item.shortTag.slice(0, 6), isSel ? 15 : 7, isSel ? 1 : 0);
          } else {
            buf.text(sx + 1, y0 + 3, item.miniIcon, item.color, isSel ? 1 : 0);
            buf.text(sx + 1, y0 + 5, item.shortTag.slice(0, 4), 7, isSel ? 1 : 0);
          }
        }
      }

      // Hover icon box + key hints on right
      const panelX = cols >= 132 ? cols - 35 : cols - 15;
      if (panelX > invStartX + 10) {
        buf.box(panelX, y0 + 1, cols - panelX - 1, 8, { fg: 8, bg: 0 });
        const hoverPic = hoverHotspot?.hoverPictogram ?? hoverExit?.hoverPictogram ?? null;
        if (hoverPic && cols - panelX - 1 >= 10) {
          renderPictogram(buf, hoverPic, panelX + 2, y0 + 2, 0);
        } else {
          buf.text(panelX + 2, y0 + 3, `${emberChar}`, emberCol, 0);
        }
        const tag = hoverHotspot
          ? hoverHotspot.kind.toUpperCase()
          : hoverExit
            ? 'EXIT'
            : save.selectedItem && ITEMS[save.selectedItem]
              ? ITEMS[save.selectedItem]!.shortTag
              : scene.name;
        buf.text(panelX + 9, y0 + 3, tag.slice(0, Math.max(0, cols - panelX - 11)), 15, 0);
        buf.text(panelX + 2, y0 + 6, cols >= 132 ? '[H] HINT  [I] BAG  [ESC] MENU' : '[H] [I] [ESC]', 7, 0);
        buf.text(panelX + 2, y0 + 7, cols >= 132 ? '[TAB] NEXT  [1-8] USE  [C] MONO' : '[TAB] [1-8] [C]', 8, 0);
      }

      buf.text(
        15,
        y0 + 8,
        `CH.${String(scene.chapter).padStart(2, '0')}  ${scene.name}  [${buf.mode.id}]`,
        7,
        0
      );
      return;
    }

    // Compact 4 or 5-row HUD (132x25 and 80x25)
    buf.text(1, y0 + 1, `${emberChar} ${scene.name.slice(0, 14).padEnd(14, ' ')}`, 14, 0);
    const slotStep = cols >= 132 ? 11 : 7;
    const startX = 18;
    for (let i = 0; i < 8; i++) {
      const sx = startX + i * slotStep;
      if (sx + slotStep > cols - 18) break;
      const itemId = save.inventory[i];
      const isSel = itemId !== undefined && save.selectedItem === itemId;
      const label = itemId && ITEMS[itemId] ? `${i + 1}:${ITEMS[itemId]!.miniIcon}` : `${i + 1}:---`;
      buf.text(sx, y0 + 1, label.padEnd(slotStep - 1, ' '), isSel ? 14 : itemId ? 11 : 8, isSel ? 1 : 0);
      if (hud.hudH >= 5 && itemId && ITEMS[itemId]) {
        buf.text(sx + 2, y0 + 2, ITEMS[itemId]!.shortTag.slice(0, slotStep - 3), isSel ? 15 : 7, 0);
      }
    }

    const statusY = y0 + hud.hudH - 2;
    const hoverTag = hoverHotspot
      ? `[${hoverHotspot.kind.toUpperCase()}]`
      : hoverExit
        ? '[EXIT]'
        : save.selectedItem && ITEMS[save.selectedItem]
          ? `[${ITEMS[save.selectedItem]!.shortTag}]`
          : '';
    buf.text(1, statusY, hoverTag, 14, 0);
    buf.text(
      cols >= 132 ? cols - 46 : cols - 30,
      statusY,
      cols >= 132 ? '[H] HINT [I] BAG [TAB] NEXT [ESC] MENU' : '[H]HINT [I]BAG [ESC]MENU',
      7,
      0
    );
  }

  private drawItemsOverlay(
    buf: TextCellBuffer,
    save: LastSectorSaveData,
    hud: HudLayout,
    cols: number
  ): void {
    const bw = Math.min(cols - 4, 62);
    const bh = Math.min(hud.viewportH - 2, 16);
    const bx = Math.floor((cols - bw) / 2);
    const by = Math.max(1, Math.floor((hud.viewportH - bh) / 2));
    buf.box(bx, by, bw, bh, { fg: 11, bg: 0, double: true, fillChar: ' ', title: 'PACK [1-8]', titleFg: 14 });
    for (let i = 0; i < 8; i++) {
      const colIdx = i % 4;
      const rowIdx = Math.floor(i / 4);
      const sx = bx + 3 + colIdx * 14;
      const sy = by + 2 + rowIdx * 6;
      if (sx + 12 > bx + bw || sy + 5 > by + bh) continue;
      const itemId = save.inventory[i];
      const sel = itemId !== undefined && save.selectedItem === itemId;
      buf.box(sx, sy, 12, 5, { fg: sel ? 14 : 7, bg: sel ? 1 : 0, double: sel });
      buf.put(sx + 1, sy, String(i + 1), sel ? 15 : 8, sel ? 1 : 0);
      if (itemId && ITEMS[itemId]) {
        renderPictogram(buf, ITEMS[itemId]!.pictogram, sx + 3, sy + 1, sel ? 1 : 0, ITEMS[itemId]!.color);
        buf.text(sx + 2, sy + 4, ITEMS[itemId]!.shortTag, sel ? 15 : 7, sel ? 1 : 0);
      }
    }
    buf.textCentered(by + bh - 2, '[1-8] SELECT/COMBINE  [BKSP] CLEAR  [I/ESC] CLOSE', 7, 0, bx, bw);
  }
}
