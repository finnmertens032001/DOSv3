import { findCombineRule, ITEMS } from './items';
import type { LastSectorSaveData, PictogramId } from './types';

export const MAX_INVENTORY_SLOTS = 8;

export interface ActiveBubble {
  pictograms: readonly PictogramId[];
  anchor: 'nib' | 'hotspot' | 'hud';
  anchorX: number;
  anchorY: number;
  timer: number;
}

export class InventoryController {
  public activeBubble: ActiveBubble | null = null;
  public showItemsGridOverlay = false;

  public showBubble(
    pictograms: readonly PictogramId[],
    anchor: 'nib' | 'hotspot' | 'hud' = 'nib',
    anchorX = 66,
    anchorY = 20,
    duration = 2.6
  ): void {
    this.activeBubble = {
      pictograms,
      anchor,
      anchorX,
      anchorY,
      timer: duration,
    };
  }

  public clearBubble(): void {
    this.activeBubble = null;
  }

  public update(dt: number): void {
    if (this.activeBubble) {
      this.activeBubble.timer -= dt;
      if (this.activeBubble.timer <= 0) {
        this.activeBubble = null;
      }
    }
  }

  public addItem(save: LastSectorSaveData, itemId: string): boolean {
    if (!ITEMS[itemId]) return false;
    if (save.inventory.includes(itemId)) return false;
    if (save.inventory.length >= MAX_INVENTORY_SLOTS) return false;
    save.inventory.push(itemId);
    return true;
  }

  public removeItem(save: LastSectorSaveData, itemId: string): boolean {
    const idx = save.inventory.indexOf(itemId);
    if (idx < 0) return false;
    save.inventory.splice(idx, 1);
    if (save.selectedItem === itemId) {
      save.selectedItem = null;
    }
    return true;
  }

  public deselect(save: LastSectorSaveData): void {
    save.selectedItem = null;
  }

  /**
   * Handles clicking or hotkeying slot `idx` (0..7).
   * If another item is already selected, attempts to combine via COMBINE_TABLE.
   * Returns `'selected' | 'deselected' | 'combined' | 'mismatch' | 'empty'`.
   */
  public activateSlot(
    save: LastSectorSaveData,
    idx: number,
    nibX: number,
    nibY: number
  ): 'selected' | 'deselected' | 'combined' | 'mismatch' | 'empty' {
    const targetId = save.inventory[idx];
    if (!targetId) {
      save.selectedItem = null;
      return 'empty';
    }

    if (save.selectedItem === null) {
      save.selectedItem = targetId;
      return 'selected';
    }

    if (save.selectedItem === targetId) {
      save.selectedItem = null;
      return 'deselected';
    }

    const rule = findCombineRule(save.selectedItem, targetId);
    if (rule) {
      const firstId = save.selectedItem;
      if (rule.consumeA) this.removeItem(save, rule.a);
      if (rule.consumeB) this.removeItem(save, rule.b);
      this.addItem(save, rule.result);
      save.selectedItem = rule.result;
      this.showBubble(rule.recipeBubble, 'nib', nibX, nibY, 3.0);
      // Keep unused var lint clean
      void firstId;
      return 'combined';
    }

    // Wrong combination -> humorous wordless X bubble
    const pA = ITEMS[save.selectedItem]?.pictogram ?? 'question';
    const pB = ITEMS[targetId]?.pictogram ?? 'question';
    this.showBubble([pA, 'plus', pB, 'equals', 'cross_x'], 'nib', nibX, nibY, 2.2);
    save.selectedItem = null;
    return 'mismatch';
  }
}
