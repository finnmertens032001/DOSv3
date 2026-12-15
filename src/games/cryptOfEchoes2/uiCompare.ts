import type { CellColor } from '../../engine/grid';
import { CharGrid } from '../../engine/grid';
import { compareGearItem, formatMissingRequirementText, type GearItem } from './compare';
import { fitText, GLYPH_PALETTE, scrollText } from './config';
import { TOWN_ART, getItemSellValue, type EquipSlot, type InventoryItem } from './data';
import type { CryptOfEchoes2Core } from './engine';
import { renderTopBar, renderWrappedLogBlock } from './renderer';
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
    grid.text(x + 2, y + 3, fitText('Select an item to inspect.', Math.max(8, w - 4), 'clip'), GLYPH_PALETTE.uiDim);
    return;
  }

  const innerW = Math.max(10, w - 4);
  if (candidate.kind === 'potion') {
    grid.text(x + 2, y + 2, scrollText(candidate.name, innerW, core.clock), GLYPH_PALETTE.item);
    grid.text(x + 2, y + 4, fitText('TYPE : CONSUMABLE POTION', innerW, 'clip'), GLYPH_PALETTE.uiText);
    grid.text(
      x + 2,
      y + 5,
      fitText(`POWER: +${candidate.power} ${candidate.restoresEp ? 'EP' : 'HP'}`, innerW, 'clip'),
      GLYPH_PALETTE.good
    );
    const sellVal = getItemSellValue(candidate);
    grid.text(
      x + 2,
      y + 7,
      fitText(opts.buyPrice !== undefined ? `PRICE: ${opts.buyPrice}G` : `SELL : +${sellVal}G`, innerW, 'clip'),
      GLYPH_PALETTE.item
    );
    const qSlotIdx = core.quickSlots.findIndex(
      (v, i) => i >= 3 && i <= 4 && v === candidate.potionId
    );
    grid.text(
      x + 2,
      y + 9,
      fitText(`PACK : ${core.potionCount} potion(s) carried`, innerW, 'clip'),
      GLYPH_PALETTE.uiDim
    );
    grid.text(
      x + 2,
      y + 10,
      fitText(
        qSlotIdx >= 3 ? `QUICK: Slot [${qSlotIdx + 1}] ([DEL] clear)` : 'QUICK: [SHIFT+4/5] assign',
        innerW,
        'clip'
      ),
      qSlotIdx >= 3 ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiDim
    );
    return;
  }

  if (candidate.kind === 'trinket') {
    const sellVal = getItemSellValue(candidate);
    grid.text(x + 2, y + 2, scrollText(candidate.name, innerW, core.clock), GLYPH_PALETTE.item);
    grid.text(
      x + 2,
      y + 4,
      fitText(`TRINKET - sell value ${sellVal}g`, innerW, 'clip'),
      GLYPH_PALETTE.item
    );
    grid.text(x + 2, y + 6, fitText('EFFECT: None (Junk Loot)', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(x + 2, y + 7, fitText(`TIER  : ${candidate.tier}`, innerW, 'clip'), GLYPH_PALETTE.uiText);
    grid.text(
      x + 2,
      y + 9,
      fitText(opts.isShopSell ? `SELL  : +${sellVal}G [ENTER/L]` : 'SELL  : Blacksmith/Alchemist', innerW, 'clip'),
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
    fitText(`SLOT:${candidate.slot.toUpperCase()}  TIER ${candidate.tier}`, 20, 'clip'),
    GLYPH_PALETTE.uiTitle
  );
  grid.text(x + 23, y + 1, fitText(tierDelta.text, Math.max(3, innerW - 21), 'clip'), tierDelta.color);

  // Column labels
  const midCol = x + 2 + Math.floor(innerW / 2);
  grid.text(x + 2, y + 2, 'EQUIPPED', GLYPH_PALETTE.uiDim);
  grid.text(midCol, y + 2, fitText(opts.isShopSell ? 'IN BAG' : 'SELECTED', Math.max(6, innerW - Math.floor(innerW / 2)), 'clip'), GLYPH_PALETTE.uiTitle);

  const halfW = Math.max(8, Math.floor(innerW / 2) - 1);
  grid.text(
    x + 2,
    y + 3,
    scrollText(eq ? eq.name : '(EMPTY)', halfW, core.clock),
    eq ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim
  );
  grid.text(x + 2, y + 4, '-> VS', GLYPH_PALETTE.uiDim);
  grid.text(midCol, y + 3, scrollText(candidate.name, halfW, core.clock), GLYPH_PALETTE.item);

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
    grid.text(x + 2, rowY, fitText(txt, innerW, 'clip'), GLYPH_PALETTE.uiText);
    const badgeSpace = Math.max(0, innerW - txt.length - 1);
    if (badgeSpace > 0) {
      grid.text(x + 2 + txt.length + 1, rowY, fitText(b.text, badgeSpace, 'clip'), b.color);
    }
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
  if (!cmp.canEquip) {
    const warnTxt = formatMissingRequirementText(cmp.missingReqs);
    grid.text(x + 2, nextRow, scrollText(warnTxt, innerW, core.clock), GLYPH_PALETTE.bad);
  } else {
    grid.text(x + 2, nextRow, fitText(`REQ: ${cmp.reqSummary}  [OK]`, innerW, 'clip'), GLYPH_PALETTE.good);
  }
  nextRow++;

  // Gold value / Price
  const valLine =
    opts.buyPrice !== undefined
      ? `COST: ${opts.buyPrice}G   SELL: ${cmp.sellValue}G`
      : `VALUE: ${candidate.value}G  SELL: ${cmp.sellValue}G`;
  grid.text(x + 2, nextRow, fitText(valLine, innerW, 'clip'), GLYPH_PALETTE.item);
  nextRow++;

  if (nextRow < y + h - 3) {
    grid.text(x + 2, nextRow, '─'.repeat(Math.min(innerW, 35)), GLYPH_PALETTE.uiDim);
    nextRow++;
  }

  // Hero totals before -> after
  if (nextRow < y + h - 1) {
    const atkTot = deltaBadge(cmp.afterTotals.atk - cmp.beforeTotals.atk);
    const atkLine = `TOT ATK ${cmp.beforeTotals.atk}->${cmp.afterTotals.atk}`;
    grid.text(x + 2, nextRow, fitText(atkLine, innerW, 'clip'), GLYPH_PALETTE.uiTitle);
    const space = Math.max(0, innerW - atkLine.length - 1);
    if (space > 0) {
      grid.text(x + 2 + atkLine.length + 1, nextRow, fitText(atkTot.text, space, 'clip'), atkTot.color);
    }
    nextRow++;
  }
  if (nextRow < y + h - 1) {
    const defTot = deltaBadge(cmp.afterTotals.def - cmp.beforeTotals.def);
    const defLine = `TOT DEF ${cmp.beforeTotals.def}->${cmp.afterTotals.def}`;
    grid.text(x + 2, nextRow, fitText(defLine, innerW, 'clip'), GLYPH_PALETTE.uiText);
    const space = Math.max(0, innerW - defLine.length - 1);
    if (space > 0) {
      grid.text(x + 2 + defLine.length + 1, nextRow, fitText(defTot.text, space, 'clip'), defTot.color);
    }
    nextRow++;
  }
  if (nextRow < y + h - 1) {
    grid.text(
      x + 2,
      nextRow,
      fitText(`HIT:${cmp.afterTotals.hitPct}% CRIT:${cmp.afterTotals.critPct}%`, innerW, 'clip'),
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
    grid.text(VP_X + 3, 2 + i, fitText(art[i]!, 36, 'clip'), GLYPH_PALETTE.uiTitle);
  }
  grid.text(
    VP_X + 2,
    6,
    fitText(`GOLD:${core.gold}G  BAG:${core.inventory.length}/${core.maxInventoryCapacity}`, 38, 'clip'),
    GLYPH_PALETTE.item
  );
  grid.text(VP_X + 2, 7, scrollText(core.townNotice, 38, core.clock), GLYPH_PALETTE.uiText);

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
  renderTopBar(grid, 'CRYPT OF ECHOES II - INVENTORY & GEAR', core, '[ESC] BACK');

  // Top: Always-visible EQUIPPED box (h=5, rows 1..5)
  const eqFocused = core.invFocus === 'equipped';
  grid.box(2, 1, 76, 5, {
    color: eqFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
    title: fitText(eqFocused ? 'EQUIPPED [TAB->BAG | ENT UNEQUIP]' : 'EQUIPPED [TAB TO SELECT SLOT]', 70, 'clip'),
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
    const eqName = scrollText(item?.name ?? '(EMPTY)', 20, core.clock).padEnd(20, ' ');
    const line = `${sel ? '>' : ' '} ${s.label}: ${eqName}  ${stats}`;
    grid.text(
      4,
      2 + idx,
      fitText(line, 72, 'clip'),
      sel ? GLYPH_PALETTE.uiHighlight : item ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim
    );
  });

  // Left: Bag list (x=2, y=6, w=36, h=15)
  const bagFocused = core.invFocus === 'bag';
  grid.box(2, 6, 36, 15, {
    color: bagFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
    title: fitText(`PACK (${core.inventory.length}/${core.maxInventoryCapacity})`, 32, 'clip'),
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
      const rowText = `${sel ? '>' : ' '} ${scrollText(item.name, 24, core.clock).padEnd(24, ' ')}`;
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
  renderWrappedLogBlock(grid, core.logs, 2, 21, 76, 2, GLYPH_PALETTE.item);
  const sellHint = core.returnScreen === 'town' ? ' [L] SELL' : '';
  grid.textCentered(
    23,
    fitText(`[UP/DN] SEL [TAB] EQ/BAG [ENT] USE [X] DROP${sellHint} [SH+1-5] SLOT [ESC]`, 78, 'clip'),
    GLYPH_PALETTE.uiDim
  );
  grid.textCentered(
    24,
    fitText('BADGES: ▲ UPGRADE  ▼ DOWNGRADE  = SAME  ! UNMET REQ  [DEL] CLEAR SLOT', 78, 'clip'),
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
    const slotIdx = core.quickSlots.findIndex((v, i) => i >= 3 && i <= 4 && v === item.potionId);
    if (slotIdx >= 3) {
      return { text: `[${slotIdx + 1}]`, color: GLYPH_PALETTE.good };
    }
    return { text: 'POT', color: GLYPH_PALETTE.cyan };
  }
  if (item.slot === 'weapon') {
    const slotIdx = core.quickSlots.findIndex((v, i) => i <= 2 && v === item.uid);
    if (slotIdx >= 0) {
      return { text: `[${slotIdx + 1}]`, color: GLYPH_PALETTE.item };
    }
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
  gear: GearItem | null,
  maxWidth = 32
): void {
  grid.text(x, y, fitText(gear ? gear.name : '(EMPTY)', maxWidth, 'clip'), gear ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim);
}
