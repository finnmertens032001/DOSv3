import { CharGrid, type CellColor } from '../../engine/grid';
import {
  GAME2_CONFIG,
  GLYPH_PALETTE,
  computeHudLayout,
  fitText,
  formatExpDisplay,
  scrollText,
  wrapTextLines,
  type LayoutMode,
  type PanelRect,
} from './config';
import {
  ALL_ABILITIES,
  MAPS_CONFIG,
  POTION_DEFS,
  QUESTS_CONFIG,
  SKILLS,
  SPELLS,
  computeHeroStatEffects,
  getAbilityById,
  getAbilityShortTag,
  getPotionShortTag,
  getWeaponShortTag,
  type PotionId,
  type SkillDef,
  type StatKey,
} from './data';
import { getQuestHabitatInfo } from './emberfallRegion';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import type { FloorState } from './mapGen';
import { renderFirstPerson3D, renderPortalOverlay } from './renderer3d';
import { renderInventoryScreen } from './uiCompare';
import {
  renderCharCreateScreen,
  renderFullMapOverlay,
  renderTownScreen,
} from './uiTownAndChar';
import { renderSaveMenuScreen } from './uiSaveMenu';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — TOP-LEVEL FLAT ASCII / CP437 RENDERER
 * Orchestrates all 80x25 screens cleanly across modular renderers.
 * Zero ░▒▓ gradient depth shading, zero glow/blur/fake scanlines.
 * ============================================================================
 */

const PANEL_X = 44;
const PANEL_W = 35;

function asciiBar(cur: number, max: number, width: number): string {
  const ratio = max > 0 ? Math.max(0, Math.min(1, cur / max)) : 0;
  const filled = Math.round(ratio * width);
  return '[' + '#'.repeat(filled) + '-'.repeat(width - filled) + ']';
}

function renderColoredResourceRow(
  grid: CharGrid,
  x: number,
  y: number,
  label: string,
  cur: number,
  max: number,
  barWidth: number,
  fillColor: CellColor,
  suffix: string,
  maxLineW: number,
  textColor: CellColor
): void {
  const ratio = max > 0 ? Math.max(0, Math.min(1, cur / max)) : 0;
  const filled = Math.round(ratio * barWidth);
  const empty = Math.max(0, barWidth - filled);
  const barFull = '[' + '#'.repeat(filled) + '-'.repeat(empty) + ']';
  const fullLine = fitText(`${label}${barFull}${suffix}`, maxLineW, 'clip');
  const barStart = label.length + 1;
  const barEnd = barStart + barWidth;
  for (let i = 0; i < fullLine.length; i++) {
    const ch = fullLine[i]!;
    let col = textColor;
    if (i >= barStart && i < barEnd && i < barStart + filled && ch === '#') {
      col = fillColor;
    } else if (i >= barStart && i < barEnd && ch === '-') {
      col = GLYPH_PALETTE.uiDim;
    }
    grid.put(x + i, y, ch, col);
  }
}

export function renderTopBar(
  grid: CharGrid,
  leftText: string,
  core?: CryptOfEchoes2Core,
  escLabel?: string
): void {
  const rightHint =
    escLabel ??
    (core?.screen === 'town' || core?.screen === 'dungeon'
      ? '[ESC] MENU'
      : core?.screen === 'title'
        ? '[ESC] DOS'
        : '[ESC] BACK');
  const rightX = Math.max(62, grid.cols - 1 - rightHint.length);
  const leftMax = core && (core.savedBadgeTimer > 0 || core.debugView) ? 50 : Math.max(20, rightX - 2);
  grid.text(1, 0, fitText(leftText, leftMax, 'clip'), GLYPH_PALETTE.uiTitle);
  if (core && core.savedBadgeTimer > 0) {
    grid.text(52, 0, ' [SAVED] ', GLYPH_PALETTE.uiHighlight);
  } else if (core && core.debugView) {
    grid.text(52, 0, '  [DBG]  ', GLYPH_PALETTE.cyan);
  }
  grid.text(rightX, 0, fitText(rightHint, grid.cols - 1 - rightX, 'clip'), GLYPH_PALETTE.uiDim);
}

export function renderWrappedLogBlock(
  grid: CharGrid,
  entries: readonly string[],
  x: number,
  y: number,
  width: number,
  maxRows: number,
  newestColor: CellColor = '#ffffff'
): void {
  const innerW = Math.max(8, Math.floor(width));
  const availRows = Math.max(1, Math.floor(maxRows));
  const picked: Array<{ lines: string[]; color: CellColor }> = [];
  let usedRows = 0;

  for (let i = entries.length - 1, age = 0; i >= 0; i--, age++) {
    const raw = entries[i] ?? '';
    if (!raw.trim()) continue;
    let lines = wrapTextLines(raw, innerW, 1);
    if (lines.length > availRows) {
      if (picked.length > 0) break;
      const kept = lines.slice(0, availRows);
      kept[availRows - 1] = fitText(kept[availRows - 1]!, innerW, 'clip');
      lines = kept;
    } else if (usedRows + lines.length > availRows) {
      break;
    }

    const color: CellColor = age === 0 ? newestColor : age === 1 ? 'normal' : 'dim';
    picked.push({ lines, color });
    usedRows += lines.length;
    if (usedRows >= availRows) break;
  }

  picked.reverse();
  let rowY = y + Math.max(0, availRows - usedRows);
  for (const block of picked) {
    for (const line of block.lines) {
      if (rowY >= y + availRows) break;
      grid.text(x, rowY, fitText(line, innerW, 'clip'), block.color);
      rowY++;
    }
  }
}

export function renderCryptOfEchoes2(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.clear();

  const renderInner = () => {
    switch (core.screen) {
      case 'title':
        renderTitleScreen(grid, core);
        return;
      case 'charCreate':
        renderCharCreateScreen(grid, core);
        return;
      case 'intro':
        renderIntroScreen(grid, core);
        return;
      case 'deathScreen':
        renderDeathScreen(grid, core);
        return;
      case 'helpScreen':
        renderHelpScreen(grid, core);
        return;
      case 'fullMap':
        renderFullMapOverlay(grid, core);
        return;
      case 'mapSelect':
        renderMapSelector(grid, core);
        return;
      case 'charScreen':
        renderCharacterScreen(grid, core);
        return;
      case 'invScreen':
        renderInventoryScreen(grid, core);
        return;
      case 'journalScreen':
        renderJournalScreen(grid, core);
        return;
      case 'town':
        renderTownScreen(
          grid,
          core,
          renderStatusBox,
          renderChronicleBox,
          renderSkillHotbar,
          renderResourceBarsRow,
          renderQuestJournalBox
        );
        return;
      case 'dungeon':
        renderDungeonScreen(grid, core);
        return;
      case 'saveMenu':
        renderSaveMenuScreen(grid, core);
        return;
    }
  };

  if (!core.debugView) {
    renderInner();
    return;
  }

  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  const screenName = `${core.screen}${core.screen === 'town' ? `:${core.townSubMode}` : ''}`;
  const origBox = CharGrid.prototype.box;
  const origText = CharGrid.prototype.text;
  const origTextCentered = CharGrid.prototype.textCentered;
  let insideBoxCall = false;

  const checkBounds = (tx: number, ty: number, str: string) => {
    if (!str || insideBoxCall) return;
    const xEnd = tx + str.length - 1;
    let reason = '';
    if (tx < 0 || xEnd >= grid.cols || ty < 0 || ty >= grid.rows) {
      reason = `screen(${grid.cols}x${grid.rows}) at (${tx},${ty}) len=${str.length}`;
    } else {
      let innerBox: { x: number; y: number; w: number; h: number } | null = null;
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i]!;
        if (tx > b.x && tx < b.x + b.w - 1 && ty > b.y && ty < b.y + b.h - 1) {
          innerBox = b;
          break;
        }
      }
      if (innerBox && (xEnd > innerBox.x + innerBox.w - 2 || ty > innerBox.y + innerBox.h - 2)) {
        reason = `box(${innerBox.x},${innerBox.y},${innerBox.w}x${innerBox.h}) at (${tx},${ty}) len=${str.length}`;
      }
    }
    if (reason) {
      const key = `${screenName}|${tx}|${ty}|${str}`;
      if (!core.debugOverflowWarnings.has(key)) {
        core.debugOverflowWarnings.add(key);
        console.warn(`[UI OVERFLOW] [${screenName}] ${reason}: "${str}"`);
      }
    }
  };

  grid.box = function (x, y, w, h, colorOrOpts) {
    boxes.push({ x, y, w, h });
    insideBoxCall = true;
    try {
      origBox.call(grid, x, y, w, h, colorOrOpts);
    } finally {
      insideBoxCall = false;
    }
  };
  grid.text = function (x, y, str, color) {
    checkBounds(Math.floor(x), Math.floor(y), str);
    origText.call(grid, x, y, str, color);
  };
  grid.textCentered = function (y, str, color, xStart = 0, width = grid.cols) {
    const x = xStart + Math.floor((width - str.length) / 2);
    checkBounds(Math.floor(x), Math.floor(y), str);
    origTextCentered.call(grid, y, str, color, xStart, width);
  };

  try {
    renderInner();
  } finally {
    delete (grid as { box?: unknown }).box;
    delete (grid as { text?: unknown }).text;
    delete (grid as { textCentered?: unknown }).textCentered;
  }
}

// ==================== TITLE, INTRO, DEATH, HELP ====================

function renderTitleScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP', core, '[ESC] DOS');
  grid.box(4, 2, 72, 20, { color: GLYPH_PALETTE.uiFrame, double: true });

  grid.textCentered(4, ' ____ ____  _   _ ____ _____  ___  ___   ___  ___ _  _  ___  ___  ___ ', GLYPH_PALETTE.uiTitle, 4, 72);
  grid.textCentered(5, '/ ___|  _ \\| | | |  _ \\_   _|/ _ \\| __| | __|/ __| || |/ _ \\| __|/ __|', GLYPH_PALETTE.uiTitle, 4, 72);
  grid.textCentered(6, '| |  | |_) | |_| | |_) || | | | | | _|  | _| | (__| __ | (_) | _| \\__ \\', GLYPH_PALETTE.uiText, 4, 72);
  grid.textCentered(7, '| |__|  _ < \\__, |  __/ | | | |_| | |   | |__| (__| || |\\___/| |__|___/', GLYPH_PALETTE.uiText, 4, 72);
  grid.textCentered(8, '\\____|_| \\_\\|___/|_|    |_|  \\___/|_|   |____|\\___|_|_| \\___/|____|___/', GLYPH_PALETTE.uiDim, 4, 72);

  grid.textCentered(10, '=== II: THE DEEP ===', GLYPH_PALETTE.item, 4, 72);
  grid.textCentered(12, '8 REALMS  *  24 FLOORS  *  TURN-BASED 3D ASCII DUNGEON RPG', GLYPH_PALETTE.uiDim, 4, 72);

  const options = core.saveExists
    ? [
        { id: 'continue', label: 'CONTINUE EXPEDITION' },
        { id: 'new', label: 'NEW GAME' },
        { id: 'help', label: 'HELP & KEY BINDINGS' },
      ]
    : [
        { id: 'new', label: 'NEW GAME' },
        { id: 'help', label: 'HELP & KEY BINDINGS' },
      ];

  grid.box(24, 14, 32, options.length + 3, { color: GLYPH_PALETTE.uiFrame });
  options.forEach((opt, idx) => {
    const sel = idx === core.titleCursor;
    const text = sel ? `> ${opt.label.padEnd(24, ' ')}` : `  ${opt.label.padEnd(24, ' ')}`;
    grid.text(26, 15 + idx, text, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle);
  });

  const hudLabel = core.layoutMode === 'mapMain' ? 'MAP MAIN' : '3D VIEW MAIN';
  grid.textCentered(20, `HUD LAYOUT: ${hudLabel}  [V] TOGGLE`, GLYPH_PALETTE.item);
  grid.textCentered(23, fitText('[UP/DN] SELECT  [ENTER] CONFIRM  [V] LAYOUT  [H] HELP  [ESC] DOS', 78, 'clip'), GLYPH_PALETTE.uiDim);
}

function renderIntroScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP - PROLOGUE', core, '[ESC] SKIP');
  grid.box(6, 3, 68, 18, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'EMBERFALL GATE',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const lines = [
    'Beyond the sunken vaults of the first crypt, eight deeper',
    'realms stir beneath the Emberfall frontier.',
    '',
    'The Adventurers Guild offers bounties for beasts slain,',
    'relics recovered, and dread lords overthrown.',
    '',
    `${core.heroName} [${core.playerSymbol}] arrives at Emberfall with:`,
    '  * RUSTY DAGGER (+3 ATK) & LINEN TUNIC (+1 DEF)',
    '  * 1 SMALL HEAL POTION',
    '  * 30 GOLD COINS',
    '',
    'Walk to the Guild Board first, or step north to the Gate!',
  ];
  lines.forEach((l, i) => {
    grid.text(10, 5 + i, l, i >= 7 && i <= 9 ? GLYPH_PALETTE.item : GLYPH_PALETTE.uiText);
  });

  grid.textCentered(19, '[PRESS ENTER OR ANY KEY TO ENTER EMBERFALL]', GLYPH_PALETTE.uiHighlight);
}

function renderDeathScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP', core, '[ESC] REVIVE');
  grid.box(14, 5, 52, 13, {
    color: GLYPH_PALETTE.alert,
    double: true,
    title: 'FALLEN IN THE DEEP',
    titleColor: GLYPH_PALETTE.alert,
  });
  grid.textCentered(8, fitText(`${core.heroName}'S TORCH FLICKERS OUT`, 48, 'clip'), GLYPH_PALETTE.uiTitle, 14, 52);
  grid.textCentered(10, fitText('The clerics of Emberfall pull you back via recall.', 48, 'clip'), GLYPH_PALETTE.uiText, 14, 52);
  grid.textCentered(12, fitText(`Penalty: 10% Gold lost. Gold: ${core.gold}G`, 48, 'clip'), GLYPH_PALETTE.item, 14, 52);
  grid.textCentered(15, fitText('[ENTER] REVIVE IN EMBERFALL', 48, 'clip'), GLYPH_PALETTE.uiHighlight, 14, 52);
}

function renderHelpScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - ADVENTURER MANUAL', core, '[ESC] BACK');
  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'HELP & CONTROLS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const lines: Array<[string, CellColor]> = [
    ['DUNGEON & TOWN WALKING CONTROLS:', GLYPH_PALETTE.uiTitle],
    ['  UP / DOWN    Move forward / step back (hold UP to keep moving)', GLYPH_PALETTE.uiText],
    ['  LEFT / RIGHT Turn left / right   |   Q / E   Strafe left / right', GLYPH_PALETTE.uiText],
    ['  SPACE        Attack ahead   |   ENTER   Interact / stairs / attack', GLYPH_PALETTE.uiText],
    ['  1..9         Quick Slots: [1-3] Weapon  [4-5] Potion  [6-9] Skill', GLYPH_PALETTE.uiText],
    ['', GLYPH_PALETTE.uiText],
    ['SKILLS, WINDOWS & TRAVEL:', GLYPH_PALETTE.uiTitle],
    ['  S            Skills & Spells Menu (SHIFT+6..9 assign, DEL clear)', GLYPH_PALETTE.uiText],
    ['  I            Inventory & Gear (X drop, L sell, SHIFT+1-5 slot)', GLYPH_PALETTE.uiText],
    ['  C / J        [C] Character & Stats  |  [J] Quest Journal', GLYPH_PALETTE.uiText],
    ['  TAB / V      [TAB] Full Explored Map  |  [V] Map / 3D View Toggle', GLYPH_PALETTE.uiText],
    ['  M / T        [M] World Map Gate  |  [T] Town Recall Portal', GLYPH_PALETTE.uiText],
    ['  TOWN SHOPS   B=Blacksmith A=Alchemist G=Guild I=Inn ^=Gate P=Portal', GLYPH_PALETTE.item],
    ['  ESC / H      [ESC] Pause / Save / Back  |  [H] Help (Hold 2s: Debug)', GLYPH_PALETTE.uiDim],
  ];
  lines.forEach(([txt, col], idx) => {
    grid.text(4, 3 + idx, fitText(txt, 72, 'clip'), col);
  });

  grid.textCentered(23, fitText('[ENTER / ESC / H] RETURN TO GAME', 78, 'clip'), GLYPH_PALETTE.uiHighlight);
}

export function renderSkillHotbar(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  rect: PanelRect
): void {
  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'QUICK SLOTS [S] MENU',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const rowY = rect.y + 1;
  let curX = rect.x + 2;

  for (let i = 0; i < 9; i++) {
    if (i === 3 || i === 5) {
      grid.put(curX, rowY, '│', GLYPH_PALETTE.uiFrame);
      curX += 1;
    }

    const val = core.quickSlots[i] ?? null;
    let tag = '--';
    let tagColor: CellColor = GLYPH_PALETTE.uiDim;
    let numColor: CellColor = GLYPH_PALETTE.uiDim;

    if (i <= 2) {
      if (val) {
        if (core.equipped.weapon?.uid === val) {
          tag = getWeaponShortTag(core.equipped.weapon.name);
          tagColor = 'inverseBright';
          numColor = GLYPH_PALETTE.uiHighlight;
        } else {
          const inBag = core.inventory.find(
            (it) => it.kind === 'gear' && it.slot === 'weapon' && it.uid === val
          );
          if (inBag) {
            tag = getWeaponShortTag(inBag.name);
            tagColor = GLYPH_PALETTE.item;
            numColor = GLYPH_PALETTE.uiText;
          } else {
            tag = core.quickSlotLabels[i] ?? '--';
            tagColor = GLYPH_PALETTE.uiDim;
            numColor = GLYPH_PALETTE.uiDim;
          }
        }
      }
    } else if (i <= 4) {
      if (val) {
        const count = core.getQuickSlotPotionCount(val);
        tag = getPotionShortTag(val as PotionId, count);
        const isEp = POTION_DEFS[val as PotionId]?.restoresEp;
        if (count > 0) {
          tagColor = isEp ? GLYPH_PALETTE.cyan : GLYPH_PALETTE.good;
          numColor = GLYPH_PALETTE.uiText;
        } else {
          tagColor = GLYPH_PALETTE.uiDim;
          numColor = GLYPH_PALETTE.uiDim;
        }
      }
    } else {
      if (val) {
        const ab = getAbilityById(val);
        if (ab) {
          tag = getAbilityShortTag(ab.id);
          const unlocked = core.level >= ab.unlockLevel;
          const canCast = unlocked && core.ep >= ab.epCost;
          if (canCast) {
            tagColor =
              ab.id === 'heal'
                ? '#55ffff'
                : ab.id === 'guard'
                  ? '#ffaa55'
                  : GLYPH_PALETTE.uiHighlight;
            numColor = GLYPH_PALETTE.uiText;
          } else {
            tagColor = GLYPH_PALETTE.uiDim;
            numColor = GLYPH_PALETTE.uiDim;
          }
        }
      }
    }

    grid.text(curX, rowY, `[${i + 1}]`, numColor);
    grid.text(curX + 3, rowY, tag, tagColor);
    curX += 5;
  }
}

export function renderSkillTargetBanner(
  grid: CharGrid,
  core: CryptOfEchoes2Core
): void {
  const st = core.skillTargetState;
  if (!st || st.targets.length === 0) return;
  const ab = getAbilityById(st.skillId);
  const tgt = st.targets[st.cursor] ?? st.targets[0]!;
  const bx = 10;
  const by = 1;
  const bw = 60;
  const bh = 4;
  grid.fill(bx + 1, by + 1, bw, bh, ' ', 'dim');
  grid.fill(bx, by, bw, bh, ' ', '#aaaaaa');
  grid.box(bx, by, bw, bh, {
    color: '#5555ff',
    double: true,
    title: ` TARGET: ${ab?.name ?? 'SKILL'} `,
    titleColor: '#ffffff',
  });
  grid.textCentered(
    by + 1,
    fitText(`${tgt.name} (HP ${tgt.hp}/${tgt.maxHp})  [${st.cursor + 1}/${st.targets.length}]`, bw - 4, 'clip'),
    '#ffff55',
    bx,
    bw
  );
  grid.textCentered(
    by + 2,
    fitText('[LEFT/RIGHT] SWITCH   [ENTER] STRIKE   [ESC] CANCEL', bw - 4, 'clip'),
    '#ffffff',
    bx,
    bw
  );
}

export function renderSkillMenuOverlay(
  grid: CharGrid,
  core: CryptOfEchoes2Core
): void {
  if (!core.skillMenuOpen) return;
  const bx = 8;
  const by = 3;
  const bw = 64;
  const bh = 18;
  const innerX = bx + 2;
  const innerW = bw - 4; // 60

  // Black drop shadow (+2 cols right, +1 row down)
  grid.fill(bx + 2, by + 1, bw, bh, ' ', 'dim');
  // Window backdrop & DOS EDIT.COM blue/grey frame
  grid.fill(bx, by, bw, bh, ' ', '#aaaaaa');
  grid.box(bx, by, bw, bh, {
    color: '#5555ff',
    double: true,
    title: ' SKILLS & SPELLS ',
    titleColor: '#ffffff',
  });

  grid.text(
    innerX,
    by + 1,
    fitText(`EP: ${core.ep}/${core.maxEp}   LV: ${core.level}   SPELL PWR: ${core.spellPower}`, innerW, 'clip'),
    '#aaaaaa'
  );
  grid.text(innerX, by + 2, '─'.repeat(innerW), '#5555ff');

  const renderAbilityRow = (
    ab: SkillDef,
    globalIdx: number,
    rowY: number
  ): void => {
    const sel = core.skillCursor === globalIdx;
    const unlocked = core.level >= ab.unlockLevel;
    const hasEp = core.ep >= ab.epCost;
    const assignedIdx = core.quickSlots.findIndex(
      (v, i) => i >= 5 && i <= 8 && v === ab.id
    );
    const slotTag = assignedIdx >= 5 ? `[${assignedIdx + 1}]` : '[ ]';
    const costTag = unlocked
      ? `${String(ab.epCost).padStart(2, ' ')}EP`
      : `LV${String(ab.unlockLevel).padStart(2, ' ')}`;
    const rowStr = `${sel ? '>' : ' '} ${slotTag} ${ab.name.padEnd(13, ' ')} ${costTag}  ${ab.shortEffect}`;
    const col: CellColor = sel
      ? 'inverseBright'
      : !unlocked
        ? 'dim'
        : hasEp
          ? '#ffffff'
          : '#aaaaaa';
    grid.text(innerX, rowY, fitText(rowStr.padEnd(innerW, ' '), innerW, 'clip'), col);
  };

  grid.text(innerX, by + 3, 'SKILLS', '#ffffff');
  if (SKILLS.length === 0) {
    grid.text(innerX + 2, by + 4, '(none learned)', '#aaaaaa');
  } else {
    SKILLS.forEach((sk, idx) => {
      renderAbilityRow(sk, idx, by + 4 + idx);
    });
  }

  const spellsHeaderY = by + 4 + Math.max(1, SKILLS.length) + 1;
  grid.text(innerX, spellsHeaderY, 'SPELLS', '#ffffff');
  if (SPELLS.length === 0) {
    grid.text(innerX + 2, spellsHeaderY + 1, '(none learned)', '#aaaaaa');
  } else {
    SPELLS.forEach((sp, idx) => {
      if (spellsHeaderY + 1 + idx < by + 12) {
        renderAbilityRow(sp, SKILLS.length + idx, spellsHeaderY + 1 + idx);
      }
    });
  }

  grid.text(innerX, by + 12, '─'.repeat(innerW), '#5555ff');
  const selected = ALL_ABILITIES[core.skillCursor] ?? ALL_ABILITIES[0];
  if (selected) {
    const canHint =
      core.level < selected.unlockLevel
        ? `Unlocks at LV ${selected.unlockLevel}. `
        : core.ep < selected.epCost
          ? `Need ${selected.epCost} EP. `
          : '[ENTER] Cast  ';
    grid.text(
      innerX,
      by + 13,
      fitText(`${canHint}${selected.description}`, innerW, 'clip'),
      '#aaaaaa'
    );
  }

  if (core.skillMenuNotice) {
    const isErr =
      core.skillMenuNotice.includes('FOR ') ||
      core.skillMenuNotice.includes('Not enough') ||
      core.skillMenuNotice.includes('unlocks') ||
      core.skillMenuNotice.includes('not assigned') ||
      core.skillMenuNotice.includes('No adjacent');
    grid.text(
      innerX,
      by + 14,
      fitText(core.skillMenuNotice, innerW, 'clip'),
      isErr ? '#ff5555' : '#ffff55'
    );
  } else {
    const slotSummary = [5, 6, 7, 8]
      .map((idx) => {
        const id = core.quickSlots[idx];
        return `[${idx + 1}]${id ? getAbilityShortTag(id) : '--'}`;
      })
      .join('  ');
    grid.text(innerX, by + 14, fitText(`SKILL SLOTS: ${slotSummary}`, innerW, 'clip'), '#aaaaaa');
  }

  grid.text(innerX, by + 15, '─'.repeat(innerW), '#5555ff');
  grid.textCentered(
    by + 16,
    fitText('SHIFT+6..9 = ASSIGN  DEL = CLEAR  ESC = CLOSE', innerW, 'clip'),
    '#ffffff',
    bx,
    bw
  );
}

export function renderResourceBarsRow(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  y: number,
  startX = 1,
  totalW = 51
): void {
  const hpBarW = 5;
  const hpRatio = core.maxHp > 0 ? Math.max(0, Math.min(1, core.hp / core.maxHp)) : 0;
  const hpFilled = Math.round(hpRatio * hpBarW);
  const hpEmpty = hpBarW - hpFilled;
  const hpText = `HP:[${'#'.repeat(hpFilled)}${'-'.repeat(hpEmpty)}] ${core.hp}/${core.maxHp}`;

  const eneBarW = 5;
  const eneRatio = core.maxEp > 0 ? Math.max(0, Math.min(1, core.ep / core.maxEp)) : 0;
  const eneFilled = Math.round(eneRatio * eneBarW);
  const eneEmpty = eneBarW - eneFilled;
  const eneText = `ENE:[${'#'.repeat(eneFilled)}${'-'.repeat(eneEmpty)}] ${core.ep}/${core.maxEp}`;

  const expBarW = 5;
  const expNeeded = core.level * 100;
  const expRatio = expNeeded > 0 ? Math.max(0, Math.min(1, core.exp / expNeeded)) : 0;
  const expFilled = Math.round(expRatio * expBarW);
  const expEmpty = expBarW - expFilled;
  const expPct = Math.min(999, Math.floor(expRatio * 100));
  const expText = `EXP:[${'#'.repeat(expFilled)}${'-'.repeat(expEmpty)}] ${expPct}%`;

  let curX = startX;
  for (let i = 0; i < hpText.length; i++) {
    const ch = hpText[i]!;
    let col: CellColor = GLYPH_PALETTE.uiText;
    if (i < 3) col = '#ff5555';
    else if (ch === '[' || ch === ']') col = GLYPH_PALETTE.uiFrame;
    else if (ch === '#') col = '#ff5555';
    else if (ch === '-') col = GLYPH_PALETTE.uiDim;
    grid.put(curX + i, y, ch, col);
  }

  curX += hpText.length + 2;

  for (let i = 0; i < eneText.length; i++) {
    const ch = eneText[i]!;
    let col: CellColor = GLYPH_PALETTE.uiText;
    if (i < 4) col = '#5555ff';
    else if (ch === '[' || ch === ']') col = GLYPH_PALETTE.uiFrame;
    else if (ch === '#') col = '#5555ff';
    else if (ch === '-') col = GLYPH_PALETTE.uiDim;
    grid.put(curX + i, y, ch, col);
  }

  curX += eneText.length + 2;

  for (let i = 0; i < expText.length; i++) {
    const ch = expText[i]!;
    let col: CellColor = GLYPH_PALETTE.item;
    if (i < 4) col = '#ffff55';
    else if (ch === '[' || ch === ']') col = GLYPH_PALETTE.uiFrame;
    else if (ch === '#') col = '#ffff55';
    else if (ch === '-') col = GLYPH_PALETTE.uiDim;
    grid.put(curX + i, y, ch, col);
  }
}

// ==================== DUNGEON 80x25 VIEW ====================

function renderDungeonScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const layout = computeHudLayout(grid.cols, grid.rows, core.layoutMode);
  const fl = core.activeFloor;
  const mapCfg = core.currentMapConfig;
  const roomTag = core.currentRoomName || (fl ? fl.areaName : 'DEPTHS');
  const isTower = mapCfg.id === 'tower_darkness';
  renderTopBar(
    grid,
    isTower ? `${mapCfg.name} - ${core.currentFloor}F` : `${mapCfg.name} FL.${core.currentFloor} - ${roomTag}`,
    core
  );

  const compass = ['N', 'E', 'S', 'W'][core.playerPos.facing]!;
  const px = core.playerPos.x;
  const py = core.playerPos.y;
  const rid = fl ? (fl.roomIdGrid[py]?.[px] ?? -1) : -1;
  const rawViewTitle =
    layout.mode === 'mapMain'
      ? rid >= 0
        ? `3D [${compass}] ${fl!.rooms[rid]?.name ?? core.currentRoomName}`
        : `3D CORRIDOR [${compass}]`
      : rid >= 0
        ? `ROOM VIEW [${compass}] - ${fl!.rooms[rid]?.name ?? core.currentRoomName}`
        : `CORRIDOR VIEW [${compass}]`;
  const titlePad = layout.mode === 'mapMain' ? 4 : 6;
  grid.box(layout.view3d.x, layout.view3d.y, layout.view3d.w, layout.view3d.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: fitText(rawViewTitle, Math.max(8, layout.view3d.w - titlePad), 'clip'),
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (fl) {
    if (core.portalTimer > 0) {
      renderPortalOverlay(grid, layout.view3d);
    } else {
      renderFirstPerson3D(grid, core, fl, layout.view3d);
    }
  }

  renderDungeonAutomap(grid, core, fl, layout.map, layout.mode);
  if (layout.mode === 'mapMain') {
    renderSkillHotbar(grid, core, layout.skills);
    renderResourceBarsRow(grid, core, layout.barsY, 1, 51);
    renderQuestJournalBox(grid, core, layout.questJournal);
  }
  renderChronicleBox(grid, core, layout.chronicle);
  renderStatusBox(grid, core, layout.status);

  const viewBtn = layout.mode === 'mapMain' ? '[V] VIEW' : '[V] MAP';
  grid.textCentered(
    layout.footerY,
    fitText(`[TAB] MAP  ${viewBtn}  [C] CHAR  [I] INV  [S] SKL  [H] HELP`, 78, 'clip'),
    GLYPH_PALETTE.uiDim
  );

  if (core.skillTargetState) {
    renderSkillTargetBanner(grid, core);
  } else if (core.skillMenuOpen) {
    renderSkillMenuOverlay(grid, core);
  }
}

function isTileInCurrentSight(fl: FloorState, core: CryptOfEchoes2Core, mx: number, my: number): boolean {
  const px = core.playerPos.x;
  const py = core.playerPos.y;
  const curRid = fl.roomIdGrid[py]?.[px] ?? -1;
  if (curRid >= 0) {
    if ((fl.roomIdGrid[my]?.[mx] ?? -1) === curRid) return true;
    const room = fl.rooms[curRid];
    if (
      room &&
      mx >= room.x - 1 &&
      mx <= room.x + room.w &&
      my >= room.y - 1 &&
      my <= room.y + room.h
    ) {
      return true;
    }
  }
  return Math.abs(mx - px) + Math.abs(my - py) <= 2;
}

function renderDungeonAutomap(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState | null,
  rect: PanelRect,
  mode: LayoutMode
): void {
  const isMain = mode === 'mapMain';
  const isTower = core.currentMapConfig.id === 'tower_darkness';
  const rawBoxTitle = isMain
    ? isTower
      ? `${core.currentMapConfig.name.toUpperCase()} ${core.currentFloor}F MAP`
      : `${core.currentMapConfig.name.toUpperCase()} FL.${core.currentFloor} MAP`
    : 'AUTOMAP';

  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: fitText(rawBoxTitle, Math.max(8, rect.w - 4), 'clip'),
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const innerW = rect.w - 2;
  const innerH = rect.h - 2;
  const hasRichFooter = isMain && rect.h >= 10;
  const footerRows = hasRichFooter ? 2 : 1;
  const mapRowsAvail = Math.max(3, innerH - footerRows);
  const maxTileCols = Math.max(5, Math.floor((innerW - 1) / 2));

  if (fl) {
    const viewCols = isMain ? Math.min(fl.width, maxTileCols) : Math.min(fl.width, 15);
    const viewRows = Math.min(fl.height, mapRowsAvail);
    const showWholeX = fl.width <= viewCols;
    const showWholeY = fl.height <= viewRows;

    const startX = showWholeX
      ? 0
      : Math.max(0, Math.min(fl.width - viewCols, core.playerPos.x - Math.floor(viewCols / 2)));
    const startY = showWholeY
      ? 0
      : Math.max(0, Math.min(fl.height - viewRows, core.playerPos.y - Math.floor(viewRows / 2)));

    const usedGridW = viewCols * 2 - 1;
    const gx0 = isMain ? rect.x + 1 + Math.floor((innerW - usedGridW) / 2) : rect.x + 2;
    const gy0 = showWholeY
      ? rect.y + 1 + Math.floor((mapRowsAvail - viewRows) / 2)
      : rect.y + 1;

    const facingGlyph = ['^', '>', 'v', '<'][core.playerPos.facing]!;
    const frontX = core.playerPos.x + DX[core.playerPos.facing]!;
    const frontY = core.playerPos.y + DY[core.playerPos.facing]!;

    for (let vy = 0; vy < viewRows; vy++) {
      const my = startY + vy;
      if (my >= fl.height) break;
      for (let vx = 0; vx < viewCols; vx++) {
        const mx = startX + vx;
        if (mx >= fl.width) break;
        const gx = gx0 + vx * 2;
        const gy = gy0 + vy;

        if (mx === core.playerPos.x && my === core.playerPos.y) {
          grid.put(gx, gy, core.playerSymbol, core.playerColorHex);
          continue;
        }
        if (!fl.visited[my]![mx]) {
          grid.put(gx, gy, ' ', GLYPH_PALETTE.uiDim);
          continue;
        }

        const inSight = isTileInCurrentSight(fl, core, mx, my);
        const foe = core.monsterAt(mx, my);
        if (foe) {
          const isTarget =
            core.skillTargetState?.targets[core.skillTargetState.cursor]?.uid === foe.uid;
          const foeColor: CellColor = isTarget
            ? 'inverseBright'
            : foe.isBoss
              ? GLYPH_PALETTE.boss
              : inSight
                ? '#ff5555'
                : '#aa5500';
          grid.put(gx, gy, foe.isBoss ? 'B' : '!', foeColor);
          continue;
        }

        const cell = fl.tiles[my]![mx]!;
        if (mx === frontX && my === frontY && cell !== '#') {
          grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
          continue;
        }

        if (cell === '#') {
          grid.put(gx, gy, '█', inSight ? '#aaaaaa' : GLYPH_PALETTE.wallFar);
        } else if (cell === 'D') {
          grid.put(
            gx,
            gy,
            '+',
            core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.lockedDoor
          );
        } else if (cell === '+') {
          grid.put(gx, gy, '+', '#ffff55');
        } else if (cell === '>') {
          grid.put(gx, gy, '>', isTower ? '#ffff55' : GLYPH_PALETTE.stairs);
        } else if (cell === '<') {
          grid.put(gx, gy, '<', GLYPH_PALETTE.stairs);
        } else if (cell === 'K') {
          grid.put(gx, gy, 'k', GLYPH_PALETTE.item);
        } else if (cell === 'C') {
          grid.put(gx, gy, 'c', GLYPH_PALETTE.item);
        } else if (cell === 'o') {
          grid.put(gx, gy, 'o', GLYPH_PALETTE.item);
        } else if (cell === '?') {
          grid.put(gx, gy, '?', GLYPH_PALETTE.good);
        } else {
          grid.put(gx, gy, '.', inSight ? GLYPH_PALETTE.wallFar : GLYPH_PALETTE.floor);
        }
      }
    }
  }

  if (hasRichFooter) {
    const infoY = rect.y + rect.h - 3;
    const legendY = rect.y + rect.h - 2;
    const rowX = rect.x + 2;
    const maxRowW = Math.max(12, rect.w - 4);
    const pxStr = String(core.playerPos.x).padStart(2, '0');
    const pyStr = String(core.playerPos.y).padStart(2, '0');
    const dirStr = ['N', 'E', 'S', 'W'][core.playerPos.facing]!;
    const curRid = fl ? (fl.roomIdGrid[core.playerPos.y]?.[core.playerPos.x] ?? -1) : -1;
    const roomName = (
      (curRid >= 0 ? fl!.rooms[curRid]?.name : core.currentRoomName || fl?.areaName) || 'DEPTHS'
    ).toUpperCase();
    const keyTag = `KEY:${core.floorHasKey ? 'Y' : 'N'}`;
    const leftMeta = `POS:(${pxStr},${pyStr}) ${dirStr} ${roomName}`;
    const roomSpace = Math.max(8, maxRowW - keyTag.length - 1);
    grid.text(rowX, infoY, fitText(leftMeta, roomSpace, 'clip'), GLYPH_PALETTE.uiText);
    grid.text(
      rect.x + rect.w - 2 - keyTag.length,
      infoY,
      keyTag,
      core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiDim
    );
    grid.text(
      rowX,
      legendY,
      fitText(
        isTower
          ? '█WALL +DR >UP kKEY cCHST !FOE ?QST [TAB]'
          : '█WALL +DR >ST kKEY cCHST !FOE ?QST [TAB]',
        maxRowW,
        'clip'
      ),
      GLYPH_PALETTE.uiDim
    );
  } else {
    grid.text(
      rect.x + 2,
      rect.y + rect.h - 2,
      fitText(
        isTower ? '█WALL +DR >UP kKEY !FOE [TAB]' : '█WALL +DR >EXIT kKEY !FOE [TAB]',
        Math.max(10, rect.w - 4),
        'clip'
      ),
      GLYPH_PALETTE.uiDim
    );
  }
}

export function renderStatusBox(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  rect: PanelRect = { x: PANEL_X, y: 11, w: PANEL_W, h: 7 }
): void {
  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'STATUS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const innerW = Math.max(16, rect.w - 4);
  const wide = rect.w >= 34;
  const needExp = GAME2_CONFIG.expToNextLevel(core.level);
  const expBar = asciiBar(core.exp, needExp, wide ? 9 : 6);
  const lvStr = String(core.level).padStart(2, '0');
  const heroClip = wide ? (lvStr.length >= 3 ? 9 : 10) : lvStr.length >= 3 ? 7 : 8;
  grid.put(rect.x + 2, rect.y + 1, core.playerSymbol, core.playerColorHex);
  grid.text(
    rect.x + 4,
    rect.y + 1,
    fitText(`${scrollText(core.heroName, heroClip, core.clock)} LV:${lvStr} ${expBar}`, Math.max(8, innerW - 2), 'clip'),
    GLYPH_PALETTE.uiTitle
  );

  const resBarW = wide ? 10 : 7;
  const flags = [
    core.guardTurns > 0 ? 'GRD' : '',
    core.poisonTurns > 0 ? 'PSN' : '',
    core.burnTurns > 0 ? 'BRN' : '',
    core.slowTurns > 0 ? 'SLW' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const hpSuffix = flags ? ` ${core.hp}/${core.maxHp} ${flags}` : ` ${core.hp}/${core.maxHp}`;
  renderColoredResourceRow(
    grid,
    rect.x + 2,
    rect.y + 2,
    'HP:',
    core.hp,
    core.maxHp,
    resBarW,
    '#ff5555',
    hpSuffix,
    innerW,
    core.hp <= core.maxHp * 0.25 ? GLYPH_PALETTE.alert : GLYPH_PALETTE.uiText
  );

  renderColoredResourceRow(
    grid,
    rect.x + 2,
    rect.y + 3,
    'EP:',
    core.ep,
    core.maxEp,
    resBarW,
    '#5555ff',
    ` ${core.ep}/${core.maxEp}`,
    innerW,
    GLYPH_PALETTE.uiText
  );

  const keyStr = core.floorHasKey ? 'Y' : 'N';
  const fullStats = `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} POT:${core.potionCount} K:${keyStr}`;
  const midStats = `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`;
  const compactStats = `A:${core.totalAtk} D:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`;
  const statsLine =
    fullStats.length <= innerW ? fullStats : midStats.length <= innerW ? midStats : compactStats;
  grid.text(rect.x + 2, rect.y + 4, scrollText(statsLine, innerW, core.clock), GLYPH_PALETTE.item);

  const pathTitle = core.characterPath.fullTitle;
  if (rect.h >= 7) {
    if (core.screen === 'town' && core.activeSignpost) {
      grid.text(rect.x + 2, rect.y + 5, scrollText(core.activeSignpost, innerW, core.clock), GLYPH_PALETTE.item);
    } else if (core.unspentPoints > 0) {
      const ptsTag = ` +${core.unspentPoints}[C]`;
      const avail = Math.max(6, innerW - ptsTag.length);
      const pTxt = fitText(pathTitle, avail, 'clip');
      grid.text(rect.x + 2, rect.y + 5, pTxt, GLYPH_PALETTE.good);
      grid.text(rect.x + 2 + Math.min(avail, pTxt.length), rect.y + 5, ptsTag, GLYPH_PALETTE.uiHighlight);
    } else {
      grid.text(
        rect.x + 2,
        rect.y + 5,
        scrollText(`PATH: ${pathTitle}`, innerW, core.clock),
        GLYPH_PALETTE.good
      );
    }
  }
}

export function renderChronicleBox(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  rect: PanelRect = { x: PANEL_X, y: 18, w: PANEL_W, h: 5 }
): void {
  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'CHRONICLE',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const maxW = Math.max(12, rect.w - 4);
  const maxLines = Math.max(1, rect.h - 2);
  renderWrappedLogBlock(grid, core.logs, rect.x + 2, rect.y + 1, maxW, maxLines, '#ffffff');
}

export function renderQuestJournalBox(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  rect: PanelRect
): void {
  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'QUEST JOURNAL',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const innerW = Math.max(10, rect.w - 4);
  const innerX = rect.x + 2;
  const startY = rect.y + 1;

  const curQuest =
    core.getCurrentActiveQuest() ??
    (core.activeQuests[0]
      ? {
          record: core.activeQuests[0],
          def: QUESTS_CONFIG.find((q) => q.id === core.activeQuests[0]!.questId)!,
        }
      : null);

  if (!curQuest || !curQuest.def) {
    grid.text(innerX, startY, fitText('No active quest.', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(innerX, startY + 1, fitText('Visit Adventurers Guild', innerW, 'clip'), GLYPH_PALETTE.uiText);
    grid.text(innerX, startY + 2, fitText('in Emberfall Town [G]', innerW, 'clip'), GLYPH_PALETTE.item);
    grid.text(innerX, startY + 4, fitText('Bounties award gold,', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(innerX, startY + 5, fitText('rare loot & EXP!', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    return;
  }

  const { record, def } = curQuest;
  grid.text(innerX, startY, scrollText(def.title, innerW, core.clock), GLYPH_PALETTE.uiTitle);
  grid.text(innerX, startY + 1, scrollText(`Tgt: ${def.targetName}`, innerW, core.clock), GLYPH_PALETTE.uiText);

  if (record.completed) {
    grid.text(innerX, startY + 2, fitText('READY TO TURN IN!', innerW, 'clip'), GLYPH_PALETTE.uiHighlight);
    grid.text(innerX, startY + 3, fitText('Return to Guild [G]', innerW, 'clip'), GLYPH_PALETTE.good);
  } else {
    grid.text(innerX, startY + 2, fitText(`Kills: ${record.progress}/${def.targetCount}`, innerW, 'clip'), GLYPH_PALETTE.uiText);
    const hab = getQuestHabitatInfo(core.overworldMonsters, def);
    grid.text(innerX, startY + 3, scrollText(`Loc: ${hab.shortLabel}`, innerW, core.clock), GLYPH_PALETTE.item);
  }

  grid.text(innerX, startY + 4, fitText(`Rwd: ${def.rewardGold}G + ${def.rewardExp}XP`, innerW, 'clip'), GLYPH_PALETTE.item);
  const cycleHint = core.activeQuests.length > 1 ? '[L/R] Cycle  [J]Log' : '[J] Full Journal';
  grid.text(innerX, startY + 5, fitText(cycleHint, innerW, 'clip'), GLYPH_PALETTE.uiDim);
}

// ==================== MAP SELECTOR SCREEN ====================

function renderMapSelector(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - WORLD MAP GATE', core, '[ESC] BACK');
  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'SELECT DESTINATION',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(4, 3, fitText('REALM                        REC LV   REQ   DIFF       QUEST', 72, 'clip'), GLYPH_PALETTE.uiTitle);
  grid.text(4, 4, '─'.repeat(72), GLYPH_PALETTE.uiDim);

  const townSel = core.mapCursor === 0;
  grid.text(
    4,
    5,
    fitText(`${townSel ? '>' : ' '} 0. EMBERFALL (TOWN)          SAFE     LV 1  -          HUB / SHOPS`, 72, 'clip'),
    townSel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle
  );

  MAPS_CONFIG.forEach((m, idx) => {
    const rowY = 7 + idx;
    const sel = core.mapCursor === idx + 1;
    const unlocked = core.isMapUnlocked(m);
    const readyTurnIn = core.getReadyTurnInQuestsForMap(m.id).length > 0;
    const availQuest = core.getAvailableQuestsForMap(m.id).length > 0;
    const qMark = readyTurnIn ? '?' : availQuest ? '!' : ' ';
    const stars = '*'.repeat(m.difficulty).padEnd(8, ' ');
    const mapLabel = scrollText(m.name, 20, core.clock).padEnd(20, ' ');

    if (!unlocked) {
      const line = `${sel ? '>' : ' '} ${idx + 1}. ${mapLabel}  LOCKED - REQ LV ${String(m.reqLevel).padEnd(2, ' ')}  ${stars}   ${qMark}`;
      grid.text(4, rowY, fitText(line, 72, 'clip'), sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiDim);
    } else {
      const line = `${sel ? '>' : ' '} ${idx + 1}. ${mapLabel}  ${m.recLevel.padEnd(7, ' ')}  LV ${String(m.reqLevel).padEnd(2, ' ')} ${stars}   ${qMark}`;
      grid.text(4, rowY, fitText(line, 72, 'clip'), sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
    }
  });

  grid.text(4, 16, fitText('LEGEND: [!] Quest Available   [?] Quest Ready to Turn In at Guild', 72, 'clip'), GLYPH_PALETTE.uiDim);

  const selectedMap = core.mapCursor > 0 ? MAPS_CONFIG[core.mapCursor - 1] : null;
  if (selectedMap) {
    const exploredTag = core.hasMapState(selectedMap.id) ? ' [EXPLORED]' : '';
    grid.text(
      4,
      18,
      scrollText(`BOSS: ${selectedMap.bossName.toUpperCase()}   3 FLOORS   LOOT TIER ${selectedMap.lootTier}${exploredTag}`, 72, core.clock),
      GLYPH_PALETTE.item
    );
  } else {
    grid.text(4, 18, fitText('EMBERFALL: Blacksmith, Alchemist, Hearth Inn, Adventurers Guild.', 72, 'clip'), GLYPH_PALETTE.item);
  }

  if (core.mapConfirmReset) {
    const mapName = MAPS_CONFIG[core.mapCursor - 1]?.name ?? 'THIS REALM';
    grid.box(12, 8, 56, 7, {
      color: GLYPH_PALETTE.alert,
      double: true,
      fill: ' ',
      title: 'NEW EXPEDITION',
      titleColor: GLYPH_PALETTE.alert,
    });
    grid.textCentered(10, fitText(`Reset ${mapName} floors & start fresh?`, 52, 'clip'), GLYPH_PALETTE.uiTitle, 12, 56);
    grid.textCentered(12, fitText('[ENTER / Y] RESET MAP     [ESC / N] CANCEL', 52, 'clip'), GLYPH_PALETTE.uiHighlight, 12, 56);
  } else if (core.mapConfirmLeave) {
    grid.box(15, 8, 50, 7, {
      color: GLYPH_PALETTE.alert,
      double: true,
      fill: ' ',
      title: 'CONFIRM TELEPORT',
      titleColor: GLYPH_PALETTE.alert,
    });
    grid.textCentered(10, fitText('Leave the current map? Progress is saved', 46, 'clip'), GLYPH_PALETTE.uiTitle, 15, 50);
    grid.textCentered(12, fitText('[ENTER / Y] TELEPORT     [ESC / N] STAY', 46, 'clip'), GLYPH_PALETTE.uiHighlight, 15, 50);
  }

  grid.textCentered(23, fitText('[UP/DN] SELECT  [ENTER] TRAVEL  [R] NEW EXPEDITION  [ESC] BACK', 78, 'clip'), GLYPH_PALETTE.uiDim);
}

// ==================== CHARACTER SCREEN ====================

function renderCharacterScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - CHARACTER', core, '[ESC] BACK');
  grid.box(3, 1, 74, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'HERO ATTRIBUTES',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const pendingTotal =
    core.pendingStats.str + core.pendingStats.agi + core.pendingStats.vit + core.pendingStats.ene;
  const remaining = core.unspentPoints - pendingTotal;
  const previewStats = {
    str: core.stats.str + core.pendingStats.str,
    agi: core.stats.agi + core.pendingStats.agi,
    vit: core.stats.vit + core.pendingStats.vit,
    ene: core.stats.ene + core.pendingStats.ene,
  };
  const eff = computeHeroStatEffects(previewStats);

  grid.put(6, 2, core.playerSymbol, core.playerColorHex);
  grid.text(
    8,
    2,
    fitText(
      `${core.heroName}   LV: ${core.level}/${GAME2_CONFIG.maxLevel}   EXP: ${formatExpDisplay(core.exp)}/${formatExpDisplay(GAME2_CONFIG.expToNextLevel(core.level))}   GOLD: ${core.gold}G   SLAIN: ${core.slainCount}`,
      66,
      'clip'
    ),
    GLYPH_PALETTE.uiTitle
  );
  const rankNote = eff.path.nextRankAt
    ? `${eff.path.investedTotal} pts, next ${eff.path.nextRankAt}`
    : `${eff.path.investedTotal} pts, MAX`;
  grid.text(
    6,
    3,
    scrollText(`PATH : ${eff.path.fullTitle} (${rankNote})`, 68, core.clock),
    GLYPH_PALETTE.item
  );
  grid.text(
    6,
    4,
    scrollText(`BONUS: ${eff.path.bonusDesc}`, 68, core.clock),
    GLYPH_PALETTE.good
  );
  grid.text(
    6,
    5,
    fitText(
      `HP: ${core.hp}/${core.maxHp}   EP: ${core.ep}/${core.maxEp}   ATK: ${core.totalAtk}   DEF: ${core.totalDef}   BAG: ${core.inventory.length}/${eff.maxBagSlots}`,
      68,
      'clip'
    ),
    GLYPH_PALETTE.uiText
  );
  grid.text(6, 6, '─'.repeat(68), GLYPH_PALETTE.uiDim);
  grid.text(
    6,
    7,
    fitText(`UNSPENT STAT POINTS: ${remaining}`, 68, 'clip'),
    remaining > 0 ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle
  );

  const rows: Array<{ key: StatKey; tag: string; summary: string }> = [
    {
      key: 'str',
      tag: 'STR',
      summary: `atk +${eff.strAtk}  slots ${eff.maxBagSlots} (+${eff.bonusBagSlots})`,
    },
    {
      key: 'agi',
      tag: 'AGI',
      summary: `hit +${eff.agiHitBonusPct}%  dodge ${eff.dodgeChancePct}%  crit ${eff.critChancePct}%  flee ${eff.fleeChancePct}%  turn +${eff.turnOrderPct}%`,
    },
    {
      key: 'vit',
      tag: 'VIT',
      summary: `hp +${eff.vitHpBonus}  def +${eff.vitDefBonus}  res ${eff.statusResistPct}%  reg +${eff.hpRegenAmount}/${eff.hpRegenSteps}st`,
    },
    {
      key: 'ene',
      tag: 'ENE',
      summary: `ep +${eff.eneEpBonus}  spell +${eff.spellPower}  reg +${eff.epRegenAmount}/${eff.epRegenSteps}st`,
    },
  ];

  rows.forEach((r, idx) => {
    const sel = idx === core.charCursor;
    const val = previewStats[r.key];
    const add = core.pendingStats[r.key];
    const addTag = add > 0 ? `(+${add})` : '    ';
    const leftCol = `${sel ? '>' : ' '} ${r.tag} ${String(val).padStart(3, ' ')}${addTag.padEnd(5, ' ')}`;
    const line = `${leftCol} ${r.summary}`;
    grid.text(
      6,
      9 + idx * 2,
      fitText(line, 68, 'clip'),
      sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText
    );
  });

  grid.text(6, 17, '─'.repeat(68), GLYPH_PALETTE.uiDim);
  grid.text(
    6,
    18,
    scrollText(
      `WEAPON: ${core.equipped.weapon?.name ?? 'NONE'}   ARMOR: ${core.equipped.armor?.name ?? 'NONE'}`,
      68,
      core.clock
    ),
    GLYPH_PALETTE.uiDim
  );
  grid.text(
    6,
    19,
    scrollText(
      `CHARM : ${core.equipped.charm?.name ?? 'NONE'}   SPELL PWR: ${eff.spellPower}`,
      68,
      core.clock
    ),
    GLYPH_PALETTE.uiDim
  );

  grid.textCentered(23, fitText('[UP/DN] STAT  [LEFT/RIGHT] ADJUST  [ENTER] CONFIRM  [ESC] BACK', 78, 'clip'), GLYPH_PALETTE.uiDim);
}

// ==================== JOURNAL SCREEN ====================

function renderJournalScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - QUEST JOURNAL', core, '[ESC] BACK');
  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: `QUEST LOG (${core.activeQuests.length}/${GAME2_CONFIG.maxActiveQuests} ACTIVE)`,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(4, 3, 'ACTIVE QUESTS:', GLYPH_PALETTE.uiTitle);
  if (core.activeQuests.length === 0) {
    grid.text(6, 5, 'None. Visit the Adventurers Guild in Emberfall!', GLYPH_PALETTE.uiDim);
  } else {
    core.activeQuests.forEach((aq, idx) => {
      const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
      if (!def) return;
      const mapCfg = MAPS_CONFIG.find((m) => m.id === def.mapId);
      const mapName = mapCfg?.name ?? (def.mapId === 'emberfall_region' ? 'EMBERFALL REG' : '');
      const sel = idx === core.journalCursor;
      const tracked = core.getCurrentActiveQuest()?.def.id === def.id ? '*' : ' ';
      const status = aq.completed ? 'READY TO TURN IN' : `${aq.progress}/${def.targetCount}`;
      const line = `${sel ? '>' : tracked} ${scrollText(def.title, 25, core.clock).padEnd(25, ' ')} [${scrollText(mapName, 16, core.clock).padEnd(16, ' ')}] ${status}`;
      grid.text(
        4,
        5 + idx * 2,
        scrollText(line, 72, core.clock),
        sel ? GLYPH_PALETTE.uiHighlight : aq.completed ? GLYPH_PALETTE.quest : GLYPH_PALETTE.uiText
      );
    });
    const selAq = core.activeQuests[core.journalCursor] ?? core.activeQuests[0];
    const selDef = selAq ? QUESTS_CONFIG.find((q) => q.id === selAq.questId) : null;
    if (selDef) {
      const hab = getQuestHabitatInfo(core.overworldMonsters, selDef);
      grid.text(
        4,
        15,
        scrollText(`TARGET: ${selDef.targetName} — ${hab.label}`, 72, core.clock),
        GLYPH_PALETTE.good
      );
    }
  }

  grid.text(4, 17, fitText(`COMPLETED QUESTS (${core.completedQuestIds.length}/${QUESTS_CONFIG.length}):`, 72, 'clip'), GLYPH_PALETTE.uiTitle);
  const doneTitles = core.completedQuestIds
    .slice(-3)
    .map((id) => QUESTS_CONFIG.find((q) => q.id === id)?.title ?? id)
    .join(', ');
  grid.text(6, 19, scrollText(doneTitles || 'None completed yet.', 68, core.clock), GLYPH_PALETTE.uiDim);

  grid.textCentered(23, fitText('[UP/DN] TRACK QUEST  [ENTER] / [ESC] BACK', 78, 'clip'), GLYPH_PALETTE.uiDim);
}
