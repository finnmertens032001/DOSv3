import { CRT_CONFIG } from '../../config';
import { computeContentBounds } from '../../crt/crtScreen';
import type { DynamicFitMode } from '../../engine/gameInterface';

/**
 * ============================================================================
 * FLASH PLAYER — CRT-TO-STAGE INPUT BRIDGE & CUSTOM CURSOR RENDERER
 * Inverts CRT barrel distortion + 4:3 fit/stretch letterboxing so mouse
 * coordinates map accurately onto the SWF stage, forwards keyboard events
 * into Ruffle's shadowRoot without leaking reserved keys, and draws an arrow
 * cursor onto the CRT canvas.
 * ============================================================================
 */

export interface StageMouseMapping {
  x: number;
  y: number;
  normX: number;
  normY: number;
  texU: number;
  texV: number;
  inBounds: boolean;
}

/**
 * Maps normalized CRT glass UV (u: 0..1 left->right, v: 0..1 top->bottom)
 * through barrel distortion and fit/stretch letterboxing to stage pixels.
 */
export function mapScreenUvToStage(
  u: number,
  v: number,
  stageWidth: number,
  stageHeight: number,
  fitMode: DynamicFitMode,
  curvature = CRT_CONFIG.curvature
): StageMouseMapping {
  const safeW = Math.max(1, stageWidth);
  const safeH = Math.max(1, stageHeight);

  // Match crtScreen.ts barrelDistort(vUv, k) where vUv.y = 1 - v
  const cx = u * 2 - 1;
  const cy = (1 - v) * 2 - 1;
  const r2 = cx * cx + cy * cy;
  const warpFactor = (1 + curvature * r2) / (1 + curvature * 0.94);

  const texU = cx * warpFactor * 0.5 + 0.5;
  const texVBottomUp = cy * warpFactor * 0.5 + 0.5;
  const texVTopDown = 1 - texVBottomUp;

  const [bx0, by0, bx1, by1] = computeContentBounds(safeW, safeH, fitMode);
  const spanX = Math.max(0.0001, bx1 - bx0);
  const spanY = Math.max(0.0001, by1 - by0);

  // Note: by0/by1 are symmetric around 0.5, so top-down bounds match bottom-up
  const rawNormX = (texU - bx0) / spanX;
  const rawNormY = (texVTopDown - by0) / spanY;

  const inBounds =
    texU >= 0 &&
    texU <= 1 &&
    texVTopDown >= 0 &&
    texVTopDown <= 1 &&
    rawNormX >= 0 &&
    rawNormX <= 1 &&
    rawNormY >= 0 &&
    rawNormY <= 1;

  const normX = Math.max(0, Math.min(1, rawNormX));
  const normY = Math.max(0, Math.min(1, rawNormY));

  return {
    x: normX * safeW,
    y: normY * safeH,
    normX,
    normY,
    texU,
    texV: texVTopDown,
    inBounds,
  };
}

/**
 * Draws a crisp classic arrow cursor onto a 2D canvas context at (x, y).
 */
export function drawCustomArrowCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number
): void {
  const px = Math.round(x);
  const py = Math.round(y);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px, py + 15);
  ctx.lineTo(px + 4, py + 11);
  ctx.lineTo(px + 7, py + 17);
  ctx.lineTo(px + 10, py + 16);
  ctx.lineTo(px + 7, py + 10);
  ctx.lineTo(px + 12, py + 10);
  ctx.closePath();

  ctx.lineWidth = 2;
  ctx.strokeStyle = '#000000';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

export type ForwardedMouseKind = 'move' | 'down' | 'up';

const bridgedEvents = new WeakSet<Event>();

export function isSyntheticBridgedEvent(e: Event): boolean {
  return bridgedEvents.has(e);
}

/**
 * Ruffle's WebAssembly pointerdown/pointerup handlers call setPointerCapture /
 * releasePointerCapture on the target element. Synthetic PointerEvents do not
 * register in the browser's active pointer table and throw NotFoundError unless
 * pointer-capture methods track synthetic IDs safely.
 */
export function patchSyntheticPointerCapture(el: Element | null | undefined): void {
  if (!el) return;
  const target = el as Element & { __crtPointerCapturePatched?: boolean };
  if (target.__crtPointerCapturePatched) return;
  target.__crtPointerCapturePatched = true;

  const captured = new Set<number>();
  const origSet = typeof el.setPointerCapture === 'function' ? el.setPointerCapture.bind(el) : null;
  const origRelease =
    typeof el.releasePointerCapture === 'function' ? el.releasePointerCapture.bind(el) : null;
  const origHas = typeof el.hasPointerCapture === 'function' ? el.hasPointerCapture.bind(el) : null;

  el.setPointerCapture = (pointerId: number): void => {
    captured.add(pointerId);
    try {
      origSet?.(pointerId);
    } catch {
      // Ignore NotFoundError for synthetic pointerIds
    }
  };

  el.releasePointerCapture = (pointerId: number): void => {
    captured.delete(pointerId);
    try {
      origRelease?.(pointerId);
    } catch {
      // Ignore NotFoundError for synthetic pointerIds
    }
  };

  el.hasPointerCapture = (pointerId: number): boolean => {
    if (captured.has(pointerId)) return true;
    try {
      return origHas ? origHas(pointerId) : false;
    } catch {
      return false;
    }
  };
}

function attachExplicitEventCoords(
  evt: Event,
  offsetX: number,
  offsetY: number,
  clientX: number,
  clientY: number
): void {
  try {
    Object.defineProperties(evt, {
      offsetX: { value: offsetX, configurable: true },
      offsetY: { value: offsetY, configurable: true },
      pageX: { value: clientX, configurable: true },
      pageY: { value: clientY, configurable: true },
      x: { value: clientX, configurable: true },
      y: { value: clientY, configurable: true },
    });
  } catch {
    // Fallback if runtime locks MouseEvent properties
  }
  bridgedEvents.add(evt);
}

/**
 * Dispatches synthetic PointerEvent + MouseEvent (and click on release)
 * to Ruffle's inner canvas with accurate offsetX/offsetY and pointer capture support.
 */
export function dispatchMouseToRuffle(
  target: HTMLElement,
  kind: ForwardedMouseKind,
  stageX: number,
  stageY: number,
  stageW: number,
  stageH: number,
  button = 0,
  buttons = 0
): void {
  patchSyntheticPointerCapture(target);

  const rect = target.getBoundingClientRect();
  const w = rect.width > 0 ? rect.width : stageW;
  const h = rect.height > 0 ? rect.height : stageH;
  const cssX = (stageX / Math.max(1, stageW)) * w;
  const cssY = (stageY / Math.max(1, stageH)) * h;
  const clientX = rect.left + cssX;
  const clientY = rect.top + cssY;

  const effectiveButton = kind === 'move' ? -1 : button;
  const effectiveButtons = kind === 'down' ? buttons || 1 : kind === 'up' ? 0 : buttons;

  const commonInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: typeof window !== 'undefined' ? window : undefined,
    clientX,
    clientY,
    screenX: clientX,
    screenY: clientY,
    button: effectiveButton,
    buttons: effectiveButtons,
  };

  const ptrType = kind === 'move' ? 'pointermove' : kind === 'down' ? 'pointerdown' : 'pointerup';
  const mouseType = kind === 'move' ? 'mousemove' : kind === 'down' ? 'mousedown' : 'mouseup';

  if (typeof PointerEvent !== 'undefined') {
    const ptrEvt = new PointerEvent(ptrType, {
      ...commonInit,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      width: 1,
      height: 1,
      pressure: kind === 'down' || effectiveButtons !== 0 ? 0.5 : 0,
    });
    attachExplicitEventCoords(ptrEvt, cssX, cssY, clientX, clientY);
    target.dispatchEvent(ptrEvt);
  }

  const mouseEvt = new MouseEvent(mouseType, commonInit);
  attachExplicitEventCoords(mouseEvt, cssX, cssY, clientX, clientY);
  target.dispatchEvent(mouseEvt);

  if (kind === 'up') {
    const clickEvt = new MouseEvent('click', {
      ...commonInit,
      button,
      buttons: 0,
      detail: 1,
    });
    attachExplicitEventCoords(clickEvt, cssX, cssY, clientX, clientY);
    target.dispatchEvent(clickEvt);
  }
}

/**
 * Keys that should prevent browser scrolling/navigation while playing a Flash game.
 */
export function isFlashGamePreventDefaultCode(code: string): boolean {
  return (
    code === 'ArrowUp' ||
    code === 'ArrowDown' ||
    code === 'ArrowLeft' ||
    code === 'ArrowRight' ||
    code === 'Space' ||
    code === 'Tab' ||
    code === 'Backspace' ||
    code === 'Enter'
  );
}

/**
 * Forwards keyboard events into Ruffle's shadowRoot canvas without bubbling
 * back to window (composed: false stops at the shadow boundary).
 */
export function forwardKeyboardToRuffle(
  target: HTMLElement,
  type: 'keydown' | 'keyup',
  e: KeyboardEvent
): void {
  const evt = new KeyboardEvent(type, {
    key: e.key,
    code: e.code,
    location: e.location,
    ctrlKey: e.ctrlKey,
    shiftKey: e.shiftKey,
    altKey: e.altKey,
    metaKey: e.metaKey,
    repeat: e.repeat,
    bubbles: true,
    cancelable: true,
    composed: false,
  });
  target.dispatchEvent(evt);
}
