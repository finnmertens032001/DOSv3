/**
 * ============================================================================
 * CRYPT OF ECHOES III — GRID INVENTORY & SHOP COMPARE UI (EDIT.COM STYLE)
 * TOP-LEFT: Selected Item Info + live ▲ +4 / ▼ -2 / = comparison + CANNOT EQUIP
 * TOP-RIGHT: Equipped Stuff slot diagram (10 slots)
 * BOTTOM: 12x5 = 60-slot CP437 bordered cell grid (or Shop wares tab)
 * ============================================================================
 */

import type { TextCellBuffer } from '../../engine/textMode';
import { EDIT_THEME, PLAYER_CONFIG } from './config';
import { canEquipItem } from './items';
import type { EquipSlot, ItemDef, PlayerState } from './types';

export type InventoryFocusPane = 'backpack' | 'equipped' | 'shop';
export type InventorySortMode = 'TYPE' | 'VALUE' | 'NAME';

export const EQUIP_SLOT_ORDER: readonly { slot: EquipSlot; label: string }[] = [
  { slot: 'head', label: 'HEAD' },
  { slot: 'body', label: 'BODY' },
  { slot: 'legs', label: 'LEGS' },
  { slot: 'boots', label: 'BOOTS' },
  { slot: 'gloves', label: 'GLOVES' },
  { slot: 'mainHand', label: 'MAIN' },
  { slot: 'offHand', label: 'OFF' },
  { slot: 'ring', label: 'RING' },
  { slot: 'amulet', label: 'AMULET' },
  { slot: 'light', label: 'LIGHT' },
];

export interface InventoryUiState {
  pane: InventoryFocusPane;
  gridCursor: number; // 0..59
  equipCursor: number; // 0..9
  shopCursor: number;
  sortMode: InventorySortMode;
  isShopMode: boolean;
  shopTitle: string;
  shopStock: ItemDef[];
  priceModifier: number;
  notice: string;
}

export function createInventoryUiState(): InventoryUiState {
  return {
    pane: 'backpack',
    gridCursor: 0,
    equipCursor: 0,
    shopCursor: 0,
    sortMode: 'TYPE',
    isShopMode: false,
    shopTitle: 'MERCHANT WARES',
    shopStock: [],
    priceModifier: 1,
    notice: '',
  };
}

export function drawDosWindowFrame(
  buf: TextCellBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  bottomHint: string
): void {
  // Black shadow offset +2 cols right, +1 row down
  buf.fill(x + 2, y + 1, w, h, ' ', EDIT_THEME.shadowBg, EDIT_THEME.shadowBg);
  // Blue body
  buf.fill(x, y, w, h, ' ', EDIT_THEME.textFg, EDIT_THEME.screenBg);
  buf.box(x, y, w, h, {
    fg: EDIT_THEME.frameFg,
    bg: EDIT_THEME.screenBg,
    double: true,
  });
  // White/gray title bar
  buf.fill(x + 1, y, w - 2, 1, ' ', EDIT_THEME.titleFg, EDIT_THEME.titleBg);
  const t = ` ${title} `;
  buf.text(x + Math.max(2, Math.floor((w - t.length) / 2)), y, t.slice(0, w - 4), EDIT_THEME.screenBg, EDIT_THEME.titleBg);
  // Bottom key hint bar
  buf.fill(x + 1, y + h - 1, w - 2, 1, ' ', EDIT_THEME.screenBg, EDIT_THEME.titleBg);
  buf.text(x + 2, y + h - 1, bottomHint.slice(0, w - 4), EDIT_THEME.screenBg, EDIT_THEME.titleBg);
}

export function getSelectedItem(ui: InventoryUiState, player: PlayerState): ItemDef | null {
  if (ui.pane === 'backpack') {
    return player.backpack[ui.gridCursor] ?? null;
  }
  if (ui.pane === 'equipped') {
    const sl = EQUIP_SLOT_ORDER[ui.equipCursor]?.slot;
    return sl ? player.equipped[sl] ?? null : null;
  }
  return ui.shopStock[ui.shopCursor] ?? null;
}

export function sortBackpack(player: PlayerState, mode: InventorySortMode): void {
  const items = player.backpack.filter((it): it is ItemDef => it !== null);
  items.sort((a, b) => {
    if (mode === 'VALUE') return b.value * b.count - a.value * a.count;
    if (mode === 'NAME') return a.name.localeCompare(b.name);
    const catCmp = a.category.localeCompare(b.category);
    return catCmp !== 0 ? catCmp : b.tier - a.tier;
  });
  player.backpack = new Array<ItemDef | null>(PLAYER_CONFIG.inventoryCapacity).fill(null);
  for (let i = 0; i < items.length && i < PLAYER_CONFIG.inventoryCapacity; i++) {
    player.backpack[i] = items[i]!;
  }
}

export function isUpgradeOverEquipped(item: ItemDef, player: PlayerState): boolean {
  if (!item.slot) return false;
  if (!canEquipItem(item, player.str, player.level).ok) return false;
  const cur = player.equipped[item.slot];
  if (!cur) return true;
  const scoreNew = (item.atk ?? 0) * 2 + (item.def ?? 0) * 2 + (item.strBonus ?? 0) + (item.agiBonus ?? 0);
  const scoreCur = (cur.atk ?? 0) * 2 + (cur.def ?? 0) * 2 + (cur.strBonus ?? 0) + (cur.agiBonus ?? 0);
  return scoreNew > scoreCur;
}

export function renderInventoryScreen(
  buf: TextCellBuffer,
  ui: InventoryUiState,
  player: PlayerState
): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  buf.clear(7, 0, ' ');

  const winW = Math.min(cols - 4, 108);
  const winH = Math.min(rows - 2, 46);
  const wx = Math.floor((cols - winW) / 2);
  const wy = Math.floor((rows - winH) / 2);

  const title = ui.isShopMode
    ? `${ui.shopTitle} | GOLD: ${player.gold}g`
    : `INVENTORY & EQUIPMENT | GOLD: ${player.gold}g | SORT: ${ui.sortMode}`;
  const hints = ui.isShopMode
    ? '[ARROWS] MOVE  [ENTER] BUY/EQUIP  [S] SELL  [TAB] SWITCH PANE  [PGUP/DN] SORT  [ESC] CLOSE'
    : '[ARROWS] MOVE  [ENTER] USE/EQUIP  [D] DROP  [X] THROW/SPLIT  [TAB] PANE  [PGUP/DN] SORT  [ESC] CLOSE';

  drawDosWindowFrame(buf, wx, wy, winW, winH, title, hints);

  const innerW = winW - 4;
  const leftW = Math.floor(innerW * 0.52);
  const rightW = innerW - leftW - 1;
  const topBoxH = rows < 42 ? 12 : 14;
  const topY = wy + 2;
  const leftX = wx + 2;
  const rightX = leftX + leftW + 1;

  // TOP-LEFT: Selected Item Info + Compare
  buf.box(leftX, topY, leftW, topBoxH, {
    fg: EDIT_THEME.frameFg,
    bg: EDIT_THEME.screenBg,
    title: 'SELECTED ITEM INFO',
    titleFg: EDIT_THEME.accentFg,
  });

  const sel = getSelectedItem(ui, player);
  if (!sel) {
    buf.text(leftX + 2, topY + 2, '(EMPTY SLOT)', EDIT_THEME.dimFg, EDIT_THEME.screenBg);
    buf.text(leftX + 2, topY + 4, 'SELECT AN ITEM TO INSPECT STATS.'.slice(0, leftW - 4), EDIT_THEME.dimFg, EDIT_THEME.screenBg);
  } else {
    buf.put(leftX + 2, topY + 2, sel.glyph, sel.fg, EDIT_THEME.screenBg);
    const isMushroom = sel.templateId === 'mushroom_poison' || sel.templateId === 'mushroom_good';
    const mushroomKnown = isMushroom && player.knownMushrooms.includes('all');
    const dispName = mushroomKnown
      ? sel.poisonRisk
        ? 'POISONOUS CAVE CAP'
        : 'EDIBLE GLOWCAP'
      : sel.name;
    buf.text(leftX + 4, topY + 2, dispName.slice(0, leftW - 6), EDIT_THEME.textFg, EDIT_THEME.screenBg);
    buf.text(
      leftX + 2,
      topY + 3,
      `${sel.category.toUpperCase()} T${sel.tier} ${sel.value}g${sel.count > 1 ? ` x${sel.count}` : ''}`.slice(0, leftW - 4),
      EDIT_THEME.accentFg,
      EDIT_THEME.screenBg
    );
    if (mushroomKnown) {
      buf.text(
        leftX + 2,
        topY + 4,
        sel.poisonRisk ? 'IDENTIFIED: TOXIC!' : 'IDENTIFIED: SAFE FOOD',
        sel.poisonRisk ? EDIT_THEME.badFg : EDIT_THEME.goodFg,
        EDIT_THEME.screenBg
      );
    }

    const equipCheck = sel.slot ? canEquipItem(sel, player.str, player.level) : null;
    if (equipCheck && !equipCheck.ok) {
      buf.text(leftX + 2, topY + 4, `CANNOT EQUIP (${equipCheck.reason})`.slice(0, leftW - 4), EDIT_THEME.badFg, EDIT_THEME.screenBg);
    } else if (sel.slot) {
      buf.text(leftX + 2, topY + 4, `SLOT: ${sel.slot.toUpperCase()}`, EDIT_THEME.dimFg, EDIT_THEME.screenBg);
    }

    // Compare lines vs equipped item in same slot
    const eq = sel.slot ? player.equipped[sel.slot] : undefined;
    let row = topY + (topBoxH <= 12 ? 5 : 6);
    const drawStatCompare = (label: string, val: number | undefined, eqVal: number | undefined) => {
      if ((val === undefined && eqVal === undefined) || row >= topY + topBoxH - 2) return;
      const v = val ?? 0;
      const ev = eqVal ?? 0;
      const diff = v - ev;
      buf.text(leftX + 2, row, `${label.padEnd(5, ' ')} ${String(v).padStart(3, ' ')}`, EDIT_THEME.textFg, EDIT_THEME.screenBg);
      if (sel.slot && ui.pane !== 'equipped') {
        if (diff > 0) {
          buf.text(leftX + 13, row, `▲ +${diff}`, EDIT_THEME.goodFg, EDIT_THEME.screenBg);
        } else if (diff < 0) {
          buf.text(leftX + 13, row, `▼ ${diff}`, EDIT_THEME.badFg, EDIT_THEME.screenBg);
        } else {
          buf.text(leftX + 13, row, `= 0`, EDIT_THEME.dimFg, EDIT_THEME.screenBg);
        }
      }
      row++;
    };

    drawStatCompare('ATK', sel.atk, eq?.atk);
    drawStatCompare('DEF', sel.def, eq?.def);
    drawStatCompare('STR+', sel.strBonus, eq?.strBonus);
    drawStatCompare('AGI+', sel.agiBonus, eq?.agiBonus);
    if (sel.healHp && row < topY + topBoxH - 2) {
      buf.text(leftX + 2, row++, `HEAL  +${sel.healHp} HP`, EDIT_THEME.goodFg, EDIT_THEME.screenBg);
    }
    if (sel.restoreEp && row < topY + topBoxH - 2) {
      buf.text(leftX + 2, row++, `MANA  +${sel.restoreEp} EP`, 11, EDIT_THEME.screenBg);
    }
    if (sel.feedAmount && row < topY + topBoxH - 2) {
      buf.text(leftX + 2, row++, `FOOD  +${sel.feedAmount}`, EDIT_THEME.accentFg, EDIT_THEME.screenBg);
    }
    buf.text(leftX + 2, topY + topBoxH - 2, sel.desc.slice(0, leftW - 4), EDIT_THEME.dimFg, EDIT_THEME.screenBg);
  }

  // TOP-RIGHT: Equipped Stuff (or Shop Wares when in Shop Mode & Shop Pane)
  const rightTitle = ui.isShopMode ? 'EQUIPPED & [TAB] SHOP STOCK' : 'EQUIPPED GEAR';
  buf.box(rightX, topY, rightW, topBoxH, {
    fg: ui.pane === 'equipped' || ui.pane === 'shop' ? EDIT_THEME.accentFg : EDIT_THEME.frameFg,
    bg: EDIT_THEME.screenBg,
    title: rightTitle.slice(0, rightW - 4),
    titleFg: EDIT_THEME.accentFg,
  });

  if (ui.isShopMode && ui.pane === 'shop') {
    const visibleRows = topBoxH - 2;
    const startIdx = Math.max(0, ui.shopCursor - visibleRows + 1);
    for (let i = 0; i < visibleRows; i++) {
      const idx = startIdx + i;
      const it = ui.shopStock[idx];
      if (!it) break;
      const isSel = idx === ui.shopCursor;
      const price = Math.max(1, Math.round(it.value * ui.priceModifier));
      const bg = isSel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
      const fg = isSel ? EDIT_THEME.highlightFg : EDIT_THEME.textFg;
      buf.fill(rightX + 1, topY + 1 + i, rightW - 2, 1, ' ', fg, bg);
      buf.put(rightX + 2, topY + 1 + i, it.glyph, it.fg, bg);
      const line = `${it.name.slice(0, rightW - 12).padEnd(rightW - 12, ' ')} ${String(price).padStart(4, ' ')}g`;
      buf.text(rightX + 4, topY + 1 + i, line, fg, bg);
    }
  } else {
    const equipStartRow = topBoxH <= 12 ? topY + 1 : topY + 2;
    EQUIP_SLOT_ORDER.forEach((slotDef, idx) => {
      const rowY = equipStartRow + idx;
      if (rowY >= topY + topBoxH - 1) return;
      const it = player.equipped[slotDef.slot];
      const isSel = ui.pane === 'equipped' && ui.equipCursor === idx;
      const bg = isSel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
      const fg = isSel ? EDIT_THEME.highlightFg : EDIT_THEME.textFg;
      buf.fill(rightX + 1, rowY, rightW - 2, 1, ' ', fg, bg);
      buf.text(rightX + 2, rowY, slotDef.label.padEnd(6, ' '), EDIT_THEME.accentFg, bg);
      if (it) {
        buf.put(rightX + 9, rowY, it.glyph, it.fg, bg);
        const burnNote =
          it.burnSec !== undefined ? ` (${Math.ceil(it.burnSec / 60)}m)` : '';
        buf.text(
          rightX + 11,
          rowY,
          `${it.name}${burnNote}`.slice(0, rightW - 13),
          fg,
          bg
        );
      } else {
        buf.text(rightX + 11, rowY, '---', EDIT_THEME.dimFg, bg);
      }
    });
  }

  // BOTTOM: 12x5 Backpack Grid (boxed cells!)
  const gridY = topY + topBoxH + 1;
  const gridH = winH - (gridY - wy) - 2;
  buf.box(leftX, gridY, innerW, gridH, {
    fg: ui.pane === 'backpack' ? EDIT_THEME.accentFg : EDIT_THEME.frameFg,
    bg: EDIT_THEME.screenBg,
    title: ui.notice
      ? `BACKPACK (60 SLOTS) - ${ui.notice}`
      : 'BACKPACK (12x5 GRID)',
    titleFg: ui.notice ? EDIT_THEME.accentFg : EDIT_THEME.titleFg,
  });

  const colsG = PLAYER_CONFIG.inventoryCols; // 12
  const rowsG = PLAYER_CONFIG.inventoryRows; // 5
  const cellW = Math.max(4, Math.floor((innerW - 4) / colsG));
  const cellH = Math.max(2, Math.floor((gridH - 2) / rowsG));
  const gridStartX = leftX + Math.floor((innerW - colsG * cellW) / 2);
  const gridStartY = gridY + 1;

  for (let r = 0; r < rowsG; r++) {
    for (let c = 0; c < colsG; c++) {
      const idx = r * colsG + c;
      const cx = gridStartX + c * cellW;
      const cy = gridStartY + r * cellH;
      const item = player.backpack[idx] ?? null;
      const isCursor = ui.pane === 'backpack' && ui.gridCursor === idx;
      const bg = isCursor ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
      const borderFg = isCursor ? EDIT_THEME.accentFg : EDIT_THEME.dimFg;

      // Cell box outline using lightweight box glyphs
      buf.fill(cx, cy, cellW, cellH, ' ', EDIT_THEME.textFg, bg);
      buf.put(cx, cy, '┌', borderFg, bg);
      buf.put(cx + cellW - 1, cy, '┐', borderFg, bg);
      buf.put(cx, cy + cellH - 1, '└', borderFg, bg);
      buf.put(cx + cellW - 1, cy + cellH - 1, '┘', borderFg, bg);
      for (let bx = cx + 1; bx < cx + cellW - 1; bx++) {
        buf.put(bx, cy, '─', borderFg, bg);
        buf.put(bx, cy + cellH - 1, '─', borderFg, bg);
      }

      if (item) {
        buf.put(cx + 1, cy + (cellH >= 3 ? 1 : 0), item.glyph, item.fg, bg);
        if (item.count > 1 && cellW >= 4) {
          const cntStr = item.count > 99 ? '99' : String(item.count);
          buf.text(cx + cellW - 1 - cntStr.length, cy + cellH - 1, cntStr, EDIT_THEME.textFg, bg);
        }
        if (isUpgradeOverEquipped(item, player) && cellW >= 4) {
          buf.put(cx + cellW - 2, cy, '▲', EDIT_THEME.goodFg, bg);
        }
      }
    }
  }
}
