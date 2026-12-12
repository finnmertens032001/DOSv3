import type { TextCellBuffer } from '../../engine/textMode';
import type { PictogramId } from './types';

/**
 * ============================================================================
 * WORDLESS PICTOGRAM LIBRARY & THOUGHT BUBBLE RENDERER
 * ============================================================================
 * Hardcoded 5x3 to 7x5 ASCII/CP437 pictograms (NO shade glyphs ░▒▓).
 * Every pictogram uses distinct silhouette geometry + exact VGA16 color so it
 * remains crisp and legible in both 16-color and monochrome phosphor modes.
 */

export interface PictogramArt {
  readonly id: PictogramId;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly rows: readonly string[];
}

export const PICTOGRAMS: Record<PictogramId, PictogramArt> = {
  nib: {
    id: 'nib',
    w: 5,
    h: 3,
    color: 11,
    rows: [' .^. ', '(-o-)', ' / \\ '],
  },
  ember: {
    id: 'ember',
    w: 5,
    h: 3,
    color: 14,
    rows: ['  ^  ', ' (*) ', ' \\_/ '],
  },
  key: {
    id: 'key',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ___ ', '(o)==', '  || '],
  },
  gear: {
    id: 'gear',
    w: 5,
    h: 3,
    color: 7,
    rows: [' +|+ ', '-<O>-', ' +|+ '],
  },
  battery: {
    id: 'battery',
    w: 5,
    h: 3,
    color: 10,
    rows: [' ┌+┐ ', ' │┼│ ', ' └─┘ '],
  },
  plug: {
    id: 'plug',
    w: 5,
    h: 3,
    color: 11,
    rows: [' | | ', '┌┴─┴┐', '└─┬─┘'],
  },
  fuse_good: {
    id: 'fuse_good',
    w: 5,
    h: 3,
    color: 10,
    rows: ['┌───┐', '│═─═│', '└───┘'],
  },
  fuse_dead: {
    id: 'fuse_dead',
    w: 5,
    h: 3,
    color: 12,
    rows: ['┌───┐', '│═/═│', '└───┘'],
  },
  spark: {
    id: 'spark',
    w: 5,
    h: 3,
    color: 14,
    rows: [' \\|/ ', '--*--', ' /|\\ '],
  },
  arrow_right: {
    id: 'arrow_right',
    w: 5,
    h: 3,
    color: 15,
    rows: ['   \\ ', '════►', '   / '],
  },
  arrow_left: {
    id: 'arrow_left',
    w: 5,
    h: 3,
    color: 15,
    rows: [' /   ', '◄════', ' \\   '],
  },
  arrow_up: {
    id: 'arrow_up',
    w: 5,
    h: 3,
    color: 15,
    rows: ['  ▲  ', ' /║\\ ', '  ║  '],
  },
  arrow_down: {
    id: 'arrow_down',
    w: 5,
    h: 3,
    color: 15,
    rows: ['  ║  ', ' \\║/ ', '  ▼  '],
  },
  plus: {
    id: 'plus',
    w: 3,
    h: 3,
    color: 15,
    rows: [' │ ', '─┼─', ' │ '],
  },
  equals: {
    id: 'equals',
    w: 3,
    h: 3,
    color: 15,
    rows: ['   ', '═══', '   '],
  },
  heart: {
    id: 'heart',
    w: 5,
    h: 3,
    color: 12,
    rows: [' /\\/\\', ' \\  /', '  \\/ '],
  },
  question: {
    id: 'question',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ┌─┐ ', '  ┌┘ ', '  ·  '],
  },
  exclaim: {
    id: 'exclaim',
    w: 5,
    h: 3,
    color: 12,
    rows: ['  ║  ', '  ║  ', '  ■  '],
  },
  zzz: {
    id: 'zzz',
    w: 5,
    h: 3,
    color: 9,
    rows: ['  Z  ', ' z   ', 'z    '],
  },
  sun: {
    id: 'sun',
    w: 5,
    h: 3,
    color: 14,
    rows: [' \\|/ ', '─(O)─', ' /|\\ '],
  },
  clock: {
    id: 'clock',
    w: 5,
    h: 3,
    color: 11,
    rows: [' ┌─┐ ', ' │└│ ', ' └─┘ '],
  },
  ear: {
    id: 'ear',
    w: 5,
    h: 3,
    color: 13,
    rows: [' ┌─) ', ' │(  ', ' └─  '],
  },
  eye: {
    id: 'eye',
    w: 5,
    h: 3,
    color: 15,
    rows: [' ┌─┐ ', '◄(o)►', ' └─┘ '],
  },
  hand: {
    id: 'hand',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ||| ', '┌┴┴┴┐', '└───┘'],
  },
  cross_x: {
    id: 'cross_x',
    w: 5,
    h: 3,
    color: 12,
    rows: [' \\ / ', '  X  ', ' / \\ '],
  },
  check: {
    id: 'check',
    w: 5,
    h: 3,
    color: 10,
    rows: ['    /', ' \\ / ', '  V  '],
  },
  fan: {
    id: 'fan',
    w: 5,
    h: 3,
    color: 11,
    rows: [' \\ / ', '──O──', ' / \\ '],
  },
  wedge: {
    id: 'wedge',
    w: 5,
    h: 3,
    color: 6,
    rows: ['   /│', '  / │', ' └──┘'],
  },
  wire: {
    id: 'wire',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ─┐  ', '  └─┐', '    ─'],
  },
  chip: {
    id: 'chip',
    w: 5,
    h: 3,
    color: 10,
    rows: ['┬─┬─┬', '│■═■│', '┴─┴─┴'],
  },
  lock: {
    id: 'lock',
    w: 5,
    h: 3,
    color: 12,
    rows: [' ┌─┐ ', '┌┴─┴┐', '└─■─┘'],
  },
  unlock: {
    id: 'unlock',
    w: 5,
    h: 3,
    color: 10,
    rows: [' ┌─  ', '┌┴──┐', '└─■─┘'],
  },
  boat: {
    id: 'boat',
    w: 5,
    h: 3,
    color: 14,
    rows: ['  ▲  ', ' /│\\ ', '\\═══/'],
  },
  magnet: {
    id: 'magnet',
    w: 5,
    h: 3,
    color: 12,
    rows: ['┌┐ ┌┐', '│└─┘│', '└───┘'],
  },
  bell: {
    id: 'bell',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ┌─┐ ', ' │ │ ', '─┴o┴─'],
  },
  crt: {
    id: 'crt',
    w: 5,
    h: 3,
    color: 10,
    rows: ['┌───┐', '│ * │', '┴───┴'],
  },
  jumper: {
    id: 'jumper',
    w: 5,
    h: 3,
    color: 14,
    rows: [' ┌─┐ ', ' │ │ ', ' ■ ■ '],
  },
};

export function renderPictogram(
  buf: TextCellBuffer,
  id: PictogramId,
  x: number,
  y: number,
  bg = 0,
  colorOverride?: number
): void {
  const art = PICTOGRAMS[id];
  const col = colorOverride ?? art.color;
  for (let r = 0; r < art.h; r++) {
    const line = art.rows[r] ?? '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c]!;
      buf.put(x + c, y + r, ch, col, bg);
    }
  }
}

export function measureBubble(pictograms: readonly PictogramId[]): { w: number; h: number } {
  const list = pictograms.slice(0, 5);
  let innerW = 0;
  for (let i = 0; i < list.length; i++) {
    innerW += PICTOGRAMS[list[i]!].w;
    if (i < list.length - 1) innerW += 1;
  }
  return {
    w: Math.max(9, innerW + 4),
    h: 5,
  };
}

/**
 * Draws a box-drawn thought bubble containing 1..5 pictograms (or recipe A + B = C)
 * clamped cleanly inside [boundsX..boundsX+boundsW, boundsY..boundsY+boundsH].
 */
export function renderThoughtBubble(
  buf: TextCellBuffer,
  pictograms: readonly PictogramId[],
  anchorX: number,
  anchorY: number,
  bounds: { x: number; y: number; w: number; h: number }
): void {
  if (pictograms.length === 0) return;
  const list = pictograms.slice(0, 5);
  const { w, h } = measureBubble(list);

  const bx = Math.max(bounds.x, Math.min(bounds.x + bounds.w - w, Math.round(anchorX - w / 2)));
  const by = Math.max(bounds.y, Math.min(bounds.y + bounds.h - h - 1, Math.round(anchorY - h - 1)));

  buf.fill(bx, by, w, h, ' ', 15, 0);
  buf.box(bx, by, w, h, { fg: 15, bg: 0, double: false });

  // Thought tail dots pointing toward anchor
  const tailX = Math.max(bx + 1, Math.min(bx + w - 2, Math.round(anchorX)));
  if (by + h < bounds.y + bounds.h) {
    buf.put(tailX, by + h, 'o', 15, 0);
  }

  let curX = bx + 2;
  const picY = by + 1;
  for (let i = 0; i < list.length; i++) {
    const p = PICTOGRAMS[list[i]!];
    renderPictogram(buf, p.id, curX, picY, 0);
    curX += p.w + 1;
  }
}
