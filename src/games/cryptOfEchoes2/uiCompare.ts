import type { CellColor } from '../../engine/grid';
import { CharGrid } from '../../engine/grid';
import { compareGearItem, type GearItem } from './compare';
import { GAME2_CONFIG, GLYPH_PALETTE } from './config';
import { TOWN_ART, getItemSellValue, type EquipSlot, type InventoryItem } from './data';
import type { CryptOfEchoes2Core } from './engine';
import { VP_H, VP_W, VP_X, VP_Y } from './renderer3d';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — LIVE EQUIPMENT COMPARISON & INVENTORY UI
 * Shared side-by-side COMPARE box used by Inventory [I], Blacksmith, & Alchemist.
 * ============================================================================
 */

function deltaBadge(delta: number, unit = ''): { text: string; color: CellColor } {
  if (delta > 0) return { text: `(▲+${delta}${unit})`, color: GLYPH_PALETTE.good };
  if (delta < 0) return { text: `(▼${delta}${unit})`, color: GLYPH_PALETTE.bad };
  return { text: '(=)', color: GLYPH_PALETTE.uiDim };
}

export function drawCompareBox(
  grid: CharGrid,
  x: number,
  y: number,
  w: number,
  h: number,
  candidate: InventoryItem | null,
  core: CryptOfEchoes2Core,
  opts: { isShopSell?: boolean; buyPrice?: number } = {}
): void {
  grid.box(x, y, w, h, {
    color: GLYPH_PALETTE.uiFrame,
    fill: ' ',
    title: 'COMPARE',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (!candidate) {
    grid.text(x + 2, y + 3, 'Select an item to inspect.', GLYPH_PALETTE.uiDim);
    return;
  }

  const innerW = w - 4;
  if (candidate.kind === 'potion') {
    grid.text(x + 2, y + 2, candidate.name.slice(0, innerW), GLYPH_PALETTE.item);
    grid.text(x + 2, y + 4, 'TYPE : CONSUMABLE POTION', GLYPH_PALETTE.uiText);
    grid.text(
      x + 2,
      y + 5,
      `POWER: +${candidate.power} ${candidate.restoresEp ? 'EP' : 'HP'}`,
      GLYPH_PALETTE.good
    );
    const sellVal = getItemSellValue(candidate);
    grid.text(
      x + 2,
      y + 7,
      opts.buyPrice !== undefined ? `PRICE: ${opts.buyPrice}G` : `SELL : +${sellVal}G`,
      GLYPH_PALETTE.item
    );
    grid.text(
      x + 2,
      y + 9,
      `PACK : ${core.potionCount} potion(s) carried`,
      GLYPH_PALETTE.uiDim
    );
    return;
  }

  if (candidate.kind === 'trinket') {
    const sellVal = getItemSellValue(candidate);
    grid.text(x + 2, y + 2, candidate.name.slice(0, innerW), GLYPH_PALETTE.item);
    grid.text(
      x + 2,
      y + 4,
      `TRINKET - sell value ${sellVal}g`.slice(0, innerW),
      GLYPH_PALETTE.item
    );
    grid.text(x + 2, y + 6, 'EFFECT: None (Junk Loot)', GLYPH_PALETTE.uiDim);
    grid.text(x + 2, y + 7, `TIER  : ${candidate.tier}`, GLYPH_PALETTE.uiText);
    grid.text(
      x + 2,
      y + 9,
      opts.isShopSell ? `SELL  : +${sellVal}G [ENTER/S]` : 'SELL  : Blacksmith/Alchemist',
      GLYPH_PALETTE.good
    );
    return;
  }

  const cmp = compareGearItem(candidate, core.equipped, core.stats, core.level);
  const eq = cmp.equipped;

  // Slot & Tier header
  const tierDelta = deltaBadge(cmp.tierDelta);
  grid.text(
    x + 2,
    y + 1,
    `SLOT:${candidate.slot.toUpperCase()}  TIER ${candidate.tier}`,
    GLYPH_PALETTE.uiTitle
  );
  grid.text(x + 23, y + 1, tierDelta.text, tierDelta.color);

  // Column labels
  const midCol = x + 2 + Math.floor(innerW / 2);
  grid.text(x + 2, y + 2, 'EQUIPPED', GLYPH_PALETTE.uiDim);
  grid.text(midCol, y + 2, opts.isShopSell ? 'IN BAG' : 'SELECTED', GLYPH_PALETTE.uiTitle);

  const halfW = Math.max(8, Math.floor(innerW / 2) - 1);
  grid.text(
    x + 2,
    y + 3,
    (eq ? eq.name : '(EMPTY)').slice(0, halfW),
    eq ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim
  );
  grid.text(x + 2, y + 4, '-> VS', GLYPH_PALETTE.uiDim);
  grid.text(midCol, y + 3, candidate.name.slice(0, halfW), GLYPH_PALETTE.item);

  // Stat rows with deltas
  const drawStatRow = (
    rowY: number,
    label: string,
    eqVal: number,
    candVal: number,
    delta: number
  ): void => {
    const b = deltaBadge(delta);
    const txt = `${label}:${String(eq ? eqVal : 0).padStart(2, ' ')} -> ${String(candVal).padStart(2, ' ')}`;
    grid.text(x + 2, rowY, txt, GLYPH_PALETTE.uiText);
    grid.text(x + 2 + txt.length + 1, rowY, b.text, b.color);
  };

  drawStatRow(y + 5, 'ATK ', eq?.atkBonus ?? 0, candidate.atkBonus, cmp.atkDelta);
  drawStatRow(y + 6, 'DEF ', eq?.defBonus ?? 0, candidate.defBonus, cmp.defDelta);

  let nextRow = y + 7;
  if ((eq?.hpBonus ?? 0) > 0 || candidate.hpBonus > 0 || (eq?.epBonus ?? 0) > 0 || candidate.epBonus > 0) {
    if ((eq?.hpBonus ?? 0) > 0 || candidate.hpBonus > 0) {
      drawStatRow(nextRow, 'HP  ', eq?.hpBonus ?? 0, candidate.hpBonus, cmp.hpDelta);
      nextRow++;
    } else {
      drawStatRow(nextRow, 'EP  ', eq?.epBonus ?? 0, candidate.epBonus, cmp.epDelta);
      nextRow++;
    }
  }

  // Requirements & Cannot Equip warning
  const reqTxt = `REQ: LV ${candidate.reqLevel} STR ${candidate.reqStr}`;
  if (!cmp.canEquip) {
    grid.text(x + 2, nextRow, `${reqTxt}  CANNOT EQUIP`.slice(0, innerW), GLYPH_PALETTE.bad);
  } else {
    grid.text(x + 2, nextRow, `${reqTxt}  [OK]`, GLYPH_PALETTE.good);
  }
  nextRow++;

  // Gold value / Price
  const valLine =
    opts.buyPrice !== undefined
      ? `COST: ${opts.buyPrice}G   SELL: ${cmp.sellValue}G`
      : `VALUE: ${candidate.value}G  SELL: ${cmp.sellValue}G`;
  grid.text(x + 2, nextRow, valLine.slice(0, innerW), GLYPH_PALETTE.item);
  nextRow++;

  if (nextRow < y + h - 3) {
    grid.text(x + 2, nextRow, '─'.repeat(Math.min(innerW, 35)), GLYPH_PALETTE.uiDim);
    nextRow++;
  }

  // Hero totals before -> after
  if (nextRow < y + h - 1) {
    const atkTot = deltaBadge(cmp.afterTotals.atk - cmp.beforeTotals.atk);
    const atkLine = `TOT ATK ${cmp.beforeTotals.atk}->${cmp.afterTotals.atk}`;
    grid.text(x + 2, nextRow, atkLine, GLYPH_PALETTE.uiTitle);
    grid.text(x + 2 + atkLine.length + 1, nextRow, atkTot.text, atkTot.color);
    nextRow++;
  }
  if (nextRow < y + h - 1) {
    const defTot = deltaBadge(cmp.afterTotals.def - cmp.beforeTotals.def);
    const defLine = `TOT DEF ${cmp.beforeTotals.def}->${cmp.afterTotals.def}`;
    grid.text(x + 2, nextRow, defLine, GLYPH_PALETTE.uiText);
    grid.text(x + 2 + defLine.length + 1, nextRow, defTot.text, defTot.color);
    nextRow++;
  }
  if (nextRow < y + h - 1) {
    grid.text(
      x + 2,
      nextRow,
      `HIT:${cmp.afterTotals.hitPct}% CRIT:${cmp.afterTotals.critPct}%`,
      GLYPH_PALETTE.uiDim
    );
  }
}

export function renderShopCompareLeft(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const title = core.townSubMode === 'blacksmith' ? 'BLACKSMITH' : 'ALCHEMIST';
  grid.box(VP_X, VP_Y, VP_W, VP_H, {
    color: GLYPH_PALETTE.uiFrame,
    title: `TOWN: ${title}`,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const art = TOWN_ART[core.townSubMode === 'blacksmith' ? 'blacksmith' : 'alchemist'];
  for (let i = 0; i < 4 && i < art.length; i++) {
    grid.text(VP_X + 3, 2 + i, art[i]!.slice(0, 36), GLYPH_PALETTE.uiTitle);
  }
  grid.text(
    VP_X + 2,
    6,
    `GOLD:${core.gold}G  BAG:${core.inventory.length}/${GAME2_CONFIG.inventoryCapacity}`.slice(0, 38),
    GLYPH_PALETTE.item
  );
  grid.text(VP_X + 2, 7, core.townNotice.slice(0, 38), GLYPH_PALETTE.uiText);

  const selectedEntry =
    core.shopMode === 'buy' ? core.shopStock[core.shopCursor] ?? null : null;
  const candidate: InventoryItem | null =
    core.shopMode === 'buy'
      ? selectedEntry?.item ?? null
      : core.inventory[core.shopCursor] ?? null;

  drawCompareBox(grid, VP_X + 1, 8, VP_W - 2, 14, candidate, core, {
    isShopSell: core.shopMode === 'sell',
    buyPrice: selectedEntry?.price,
  });
}

export function renderInventoryScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.text(1, 0, 'CRYPT OF ECHOES II - INVENTORY & GEAR COMPARISON', GLYPH_PALETTE.uiTitle);
  grid.text(61, 0, '[ESC] EXIT TO DOS', GLYPH_PALETTE.uiDim);

  // Top: Always-visible EQUIPPED box (h=5, rows 1..5)
  const eqFocused = core.invFocus === 'equipped';
  grid.box(2, 1, 76, 5, {
    color: eqFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
    title: eqFocused ? 'EQUIPPED [TAB->BAG | ENT UNEQUIP]' : 'EQUIPPED [TAB TO SELECT SLOT]',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const slots: Array<{ slot: EquipSlot; label: string }> = [
    { slot: 'weapon', label: 'WEAPON' },
    { slot: 'armor', label: 'ARMOR ' },
    { slot: 'charm', label: 'CHARM ' },
  ];
  slots.forEach((s, idx) => {
    const item = core.equipped[s.slot];
    const sel = eqFocused && core.invEquipCursor === idx;
    const stats = item
      ? `T${item.tier} ATK+${item.atkBonus} DEF+${item.defBonus} HP+${item.hpBonus} EP+${item.epBonus}`
      : 'empty slot';
    const line = `${sel ? '>' : ' '} ${s.label}: ${(item?.name ?? '(EMPTY)').padEnd(20, ' ')}  ${stats}`;
    grid.text(
      4,
      2 + idx,
      line.slice(0, 72),
      sel ? GLYPH_PALETTE.uiHighlight : item ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim
    );
  });

  // Left: Bag list (x=2, y=6, w=36, h=15)
  const bagFocused = core.invFocus === 'bag';
  grid.box(2, 6, 36, 15, {
    color: bagFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
    title: `PACK (${core.inventory.length}/${GAME2_CONFIG.inventoryCapacity})`,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (core.inventory.length === 0) {
    grid.text(4, 10, 'Your pack is empty.', GLYPH_PALETTE.uiDim);
  } else {
    const visible = 13;
    const start = Math.max(0, Math.min(core.inventory.length - visible, core.invCursor - 5));
    for (let i = 0; i < visible && start + i < core.inventory.length; i++) {
      const idx = start + i;
      const item = core.inventory[idx]!;
      const sel = bagFocused && idx === core.invCursor;

      let badge = candidateBadgeForItem(item, core);
      const badgeCol = badge.color;
      const badgeText = badge.text;

      const rowY = 7 + i;
      const rowText = `${sel ? '>' : ' '} ${item.name.slice(0, 24).padEnd(24, ' ')}`;
      grid.text(4, rowY, rowText, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
      grid.text(31, rowY, badgeText, sel ? GLYPH_PALETTE.uiHighlight : badgeCol);
    }
  }

  // Right: Live COMPARE box (x=39, y=6, w=39, h=15)
  let inspectItem: InventoryItem | null = null;
  if (core.invFocus === 'bag') {
    inspectItem = core.inventory[core.invCursor] ?? null;
  } else {
    const slotKey = (['weapon', 'armor', 'charm'] as const)[core.invEquipCursor]!;
    inspectItem = core.equipped[slotKey];
  }
  drawCompareBox(grid, 39, 6, 39, 15, inspectItem, core);

  // Log & Keys
  const lastLog = core.logs[core.logs.length - 1] ?? '';
  grid.text(2, 21, lastLog.slice(0, 76), GLYPH_PALETTE.item);
  const sellHint = core.returnScreen === 'town' ? '  [S] SELL' : '';
  grid.textCentered(
    23,
    `[UP/DN] SELECT  [TAB] EQUIPPED/PACK  [ENT] EQUIP/USE  [D] DROP${sellHint}  [ESC/I]`,
    GLYPH_PALETTE.uiDim
  );
  grid.textCentered(
    24,
    'BADGES: ▲ UPGRADE  ▼ DOWNGRADE  = SAME  ! UNMET REQ (LV/STR)',
    GLYPH_PALETTE.uiDim
  );
}

function candidateBadgeForItem(
  item: InventoryItem,
  core: CryptOfEchoes2Core
): { text: string; color: CellColor } {
  if (item.kind === 'trinket') {
    return { text: 'TRK', color: GLYPH_PALETTE.item };
  }
  if (item.kind === 'potion') {
    return { text: 'POT', color: GLYPH_PALETTE.cyan };
  }
  const cmp = compareGearItem(item, core.equipped, core.stats, core.level);
  if (!cmp.canEquip) return { text: ' ! ', color: GLYPH_PALETTE.bad };
  if (cmp.verdict === 'better') return { text: ' ▲ ', color: GLYPH_PALETTE.good };
  if (cmp.verdict === 'worse') return { text: ' ▼ ', color: GLYPH_PALETTE.bad };
  return { text: ' = ', color: GLYPH_PALETTE.uiDim };
}

export function renderEquippedSummaryRow(
  grid: CharGrid,
  x: number,
  y: number,
  gear: GearItem | null
): void {
  grid.text(x, y, gear ? gear.name : '(EMPTY)', gear ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim);
}
