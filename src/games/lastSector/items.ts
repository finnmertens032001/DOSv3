import type { PictogramId } from './types';

/**
 * ============================================================================
 * THE LAST SECTOR — INVENTORY ITEMS & COMBINE TABLE
 * ============================================================================
 */

export interface ItemDef {
  readonly id: string;
  /** Short 6-char uppercase code tag for HUD slot / dev view (no prose). */
  readonly shortTag: string;
  readonly pictogram: PictogramId;
  /** Compact 3x1 glyph motif drawn directly inside HUD slot. */
  readonly miniIcon: string;
  readonly color: number;
  readonly combinable: boolean;
}

export const ITEMS: Record<string, ItemDef> = {
  fuse_dead: {
    id: 'fuse_dead',
    shortTag: 'BLOWN',
    pictogram: 'fuse_dead',
    miniIcon: '[×]',
    color: 12,
    combinable: false,
  },
  fuse_good: {
    id: 'fuse_good',
    shortTag: 'FUSE',
    pictogram: 'fuse_good',
    miniIcon: '[═]',
    color: 10,
    combinable: false,
  },
  copper_wire: {
    id: 'copper_wire',
    shortTag: 'WIRE',
    pictogram: 'wire',
    miniIcon: '─┐─',
    color: 14,
    combinable: true,
  },
  rubber_wedge: {
    id: 'rubber_wedge',
    shortTag: 'WEDGE',
    pictogram: 'wedge',
    miniIcon: '/_│',
    color: 6,
    combinable: false,
  },
  magnet_core: {
    id: 'magnet_core',
    shortTag: 'MAGNT',
    pictogram: 'magnet',
    miniIcon: '└U┘',
    color: 12,
    combinable: true,
  },
  mag_hook: {
    id: 'mag_hook',
    shortTag: 'HOOK',
    pictogram: 'magnet',
    miniIcon: '─U═',
    color: 11,
    combinable: false,
  },
  jumper_cap: {
    id: 'jumper_cap',
    shortTag: 'JUMPR',
    pictogram: 'jumper',
    miniIcon: '┌■┐',
    color: 14,
    combinable: false,
  },
  clock_crystal: {
    id: 'clock_crystal',
    shortTag: 'XTAL',
    pictogram: 'clock',
    miniIcon: '♦═♦',
    color: 11,
    combinable: false,
  },
  gear_brass: {
    id: 'gear_brass',
    shortTag: 'GEAR',
    pictogram: 'gear',
    miniIcon: '*O*',
    color: 14,
    combinable: false,
  },
  focus_lens: {
    id: 'focus_lens',
    shortTag: 'LENS',
    pictogram: 'eye',
    miniIcon: '(♦)',
    color: 15,
    combinable: false,
  },
};

export interface CombineRule {
  readonly a: string;
  readonly b: string;
  readonly result: string;
  readonly consumeA: boolean;
  readonly consumeB: boolean;
  readonly recipeBubble: readonly PictogramId[];
}

export const COMBINE_TABLE: readonly CombineRule[] = [
  {
    a: 'copper_wire',
    b: 'magnet_core',
    result: 'mag_hook',
    consumeA: true,
    consumeB: true,
    recipeBubble: ['wire', 'plus', 'magnet', 'equals', 'magnet'],
  },
];

export function findCombineRule(itemA: string, itemB: string): CombineRule | null {
  if (itemA === itemB) return null;
  for (const rule of COMBINE_TABLE) {
    if ((rule.a === itemA && rule.b === itemB) || (rule.a === itemB && rule.b === itemA)) {
      return rule;
    }
  }
  return null;
}
