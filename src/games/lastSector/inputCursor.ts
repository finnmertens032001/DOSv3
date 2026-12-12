import { CRT_CONFIG } from '../../config';
import type { InputState } from '../../engine/input';
import { evaluateConditions } from './sceneLoader';
import type { LastSectorSaveData, Point2D, SceneDef } from './types';

/**
 * Inverse/forward barrel-distort projection matching crtScreen.ts line 408:
 * clientToScreenUV gives mesh-space (u, v) where u=[0..1] L->R and v=[0..1] Top->Bottom.
 * The CRT shader samples texture at barrelDistort(vUv, CRT_CONFIG.curvature), so
 * applying barrelDistort directly to (u, v) yields the exact cell under the pointer.
 */
export function screenUVToCell(
  u: number,
  v: number,
  cols: number,
  rows: number,
  curvature = CRT_CONFIG.curvature
): { col: number; row: number } {
  const cx = u * 2 - 1;
  const cy = v * 2 - 1;
  const r2 = cx * cx + cy * cy;
  const warpScale = (1 + curvature * r2) / (1 + curvature * 0.94);
  const texU = Math.max(0, Math.min(0.999999, 0.5 + cx * warpScale * 0.5));
  const texV = Math.max(0, Math.min(0.999999, 0.5 + cy * warpScale * 0.5));
  return {
    col: Math.max(0, Math.min(cols - 1, Math.floor(texU * cols))),
    row: Math.max(0, Math.min(rows - 1, Math.floor(texV * rows))),
  };
}

export class CursorController {
  public screenCol = 66;
  public screenRow = 20;
  public idleFrames = 0;
  public idleSeconds = 0;
  public blinkVisible = true;
  private tabIdx = -1;

  public clampToScreen(cols: number, rows: number): void {
    this.screenCol = Math.max(0, Math.min(cols - 1, this.screenCol));
    this.screenRow = Math.max(0, Math.min(rows - 1, this.screenRow));
  }

  public movePointerCell(col: number, row: number, cols: number, rows: number): void {
    const nextCol = Math.max(0, Math.min(cols - 1, col));
    const nextRow = Math.max(0, Math.min(rows - 1, row));
    if (nextCol !== this.screenCol || nextRow !== this.screenRow) {
      this.screenCol = nextCol;
      this.screenRow = nextRow;
      this.resetIdle();
    }
  }

  public resetIdle(): void {
    this.idleFrames = 0;
    this.idleSeconds = 0;
    this.blinkVisible = true;
  }

  /**
   * Handles keyboard cursor movement (Arrows/WASD, Shift = 5-cell jump, Tab = cycle hotspots).
   * Returns true if keyboard moved the cursor this frame.
   */
  public handleKeyboardMove(
    input: InputState,
    cols: number,
    rows: number,
    scene: SceneDef | null,
    save: LastSectorSaveData,
    camX: number,
    camY: number,
    viewportH: number
  ): { moved: boolean; snappedCam?: Point2D } {
    const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    const step = shift ? 5 : 1;
    let dx = 0;
    let dy = 0;

    if (input.has('left')) dx -= step;
    if (input.has('right')) dx += step;
    if (input.has('up')) dy -= step;
    if (input.has('down')) dy += step;

    if (dx !== 0 || dy !== 0) {
      this.screenCol = Math.max(0, Math.min(cols - 1, this.screenCol + dx));
      this.screenRow = Math.max(0, Math.min(rows - 1, this.screenRow + dy));
      this.resetIdle();
      return { moved: true };
    }

    if (input.wasCodeJustPressed('Tab') && scene) {
      const targets: { cx: number; cy: number }[] = [];
      for (const hs of scene.hotspots) {
        if (!evaluateConditions(hs.enabledWhen, save)) continue;
        targets.push({ cx: Math.floor(hs.x + hs.w / 2), cy: Math.floor(hs.y + hs.h / 2) });
      }
      for (const ex of scene.exits) {
        targets.push({ cx: Math.floor(ex.x + ex.w / 2), cy: Math.floor(ex.y + ex.h / 2) });
      }
      if (targets.length > 0) {
        this.tabIdx = (this.tabIdx + (shift ? -1 + targets.length : 1)) % targets.length;
        const t = targets[this.tabIdx]!;
        let nextCamX = camX;
        let nextCamY = camY;
        if (t.cx < nextCamX + 4 || t.cx >= nextCamX + cols - 4) {
          nextCamX = Math.max(0, Math.min(Math.max(0, scene.size.w - cols), t.cx - Math.floor(cols / 2)));
        }
        if (t.cy < nextCamY + 2 || t.cy >= nextCamY + viewportH - 2) {
          nextCamY = Math.max(0, Math.min(Math.max(0, scene.size.h - viewportH), t.cy - Math.floor(viewportH / 2)));
        }
        this.screenCol = Math.max(0, Math.min(cols - 1, t.cx - nextCamX));
        this.screenRow = Math.max(0, Math.min(viewportH - 1, t.cy - nextCamY));
        this.resetIdle();
        return { moved: true, snappedCam: { x: nextCamX, y: nextCamY } };
      }
    }

    return { moved: false };
  }

  public updateIdle(dt: number, didAction: boolean): void {
    if (didAction) {
      this.resetIdle();
      return;
    }
    this.idleFrames++;
    this.idleSeconds += dt;
    // Blink crosshair only when idle (~16 frames period after initial short stillness)
    if (this.idleFrames > 24) {
      this.blinkVisible = Math.floor(this.idleFrames / 16) % 2 === 0;
    } else {
      this.blinkVisible = true;
    }
  }
}
