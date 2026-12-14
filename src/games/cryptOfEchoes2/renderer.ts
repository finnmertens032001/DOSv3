import { CharGrid, type CellColor } from '../../engine/grid';
import {
  GAME2_CONFIG,
  GLYPH_PALETTE,
  computeHudLayout,
  formatExpDisplay,
  type LayoutMode,
  type PanelRect,
} from './config';
import { MAPS_CONFIG, QUESTS_CONFIG, type StatKey } from './data';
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

function renderTopBar(grid: CharGrid, leftText: string, core?: CryptOfEchoes2Core): void {
  const clipped = leftText.slice(0, 48);
  grid.text(1, 0, clipped, GLYPH_PALETTE.uiTitle);
  if (core && core.savedBadgeTimer > 0) {
    grid.text(52, 0, ' [SAVED] ', GLYPH_PALETTE.uiHighlight);
  }
  grid.text(61, 0, '[ESC] EXIT', GLYPH_PALETTE.uiDim);
}

export function renderCryptOfEchoes2(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.clear();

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
      renderHelpScreen(grid);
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
      renderTownScreen(grid, core, renderStatusBox, renderChronicleBox);
      return;
    case 'dungeon':
      renderDungeonScreen(grid, core);
      return;
    case 'saveMenu':
      renderSaveMenuScreen(grid, core);
      return;
  }
}

// ==================== TITLE, INTRO, DEATH, HELP ====================

function renderTitleScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP');
  grid.box(4, 2, 72, 20, { color: GLYPH_PALETTE.uiFrame, double: true });

  grid.textCentered(4, '  ____ ____  _   _ ____  _____   ___  _____   _____ ____ _   _  ___  _____ ____ ', GLYPH_PALETTE.uiTitle);
  grid.textCentered(5, ' / ___|  _ \\| | | |  _ \\|_   _| / _ \\|  ___| | ____/ ___| | | |/ _ \\| ____/ ___|', GLYPH_PALETTE.uiTitle);
  grid.textCentered(6, '| |   | |_) | |_| | |_) | | |  | | | | |_    |  _|| |   | |_| | | | |  _| \\___ \\', GLYPH_PALETTE.uiText);
  grid.textCentered(7, '| |___|  _ < \\__, |  __/  | |  | |_| |  _|   | |__| |___|  _  | |_| | |___ ___) |', GLYPH_PALETTE.uiText);
  grid.textCentered(8, ' \\____|_| \\_\\|___/|_|     |_|   \\___/|_|     |_____\\____|_| |_|\\___/|_____|____/ ', GLYPH_PALETTE.uiDim);

  grid.textCentered(10, '=== II: THE DEEP ===', GLYPH_PALETTE.item);
  grid.textCentered(12, '8 REALMS  *  24 FLOORS  *  TURN-BASED 3D ASCII DUNGEON RPG', GLYPH_PALETTE.uiDim);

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
  grid.textCentered(23, '[UP/DN] SELECT  [ENTER] CONFIRM  [V] LAYOUT  [H] HELP  [ESC] DOS', GLYPH_PALETTE.uiDim);
}

function renderIntroScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP - PROLOGUE');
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
  renderTopBar(grid, 'CRYPT OF ECHOES II: THE DEEP');
  grid.box(14, 5, 52, 13, {
    color: GLYPH_PALETTE.alert,
    double: true,
    title: 'FALLEN IN THE DEEP',
    titleColor: GLYPH_PALETTE.alert,
  });
  grid.textCentered(8, `${core.heroName}'S TORCH FLICKERS OUT`, GLYPH_PALETTE.uiTitle);
  grid.textCentered(10, 'The clerics of Emberfall pull you back via recall sigil.', GLYPH_PALETTE.uiText);
  grid.textCentered(12, `Penalty: 10% Gold lost. Remaining Gold: ${core.gold}G`, GLYPH_PALETTE.item);
  grid.textCentered(15, '[PRESS ENTER TO REVIVE IN EMBERFALL]', GLYPH_PALETTE.uiHighlight);
}

function renderHelpScreen(grid: CharGrid): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - ADVENTURER MANUAL');
  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'HELP & CONTROLS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const lines: Array<[string, CellColor]> = [
    ['DUNGEON & TOWN WALKING CONTROLS:', GLYPH_PALETTE.uiTitle],
    ['  W / UP       Move forward (dungeon bump attacks / town enters door)', GLYPH_PALETTE.uiText],
    ['  S / DOWN     Step backward   |   A / D / L/R   Turn left / right', GLYPH_PALETTE.uiText],
    ['  Q / E        Strafe left / right   |   SPACE   Attack ahead', GLYPH_PALETTE.uiText],
    ['  1 / 2        [1] Drink Heal Potion  |  [2] Skills (Strike/Heal/Guard)', GLYPH_PALETTE.uiText],
    ['  ENTER        Use stairs (< / >), talk to NPCs, or confirm menu', GLYPH_PALETTE.uiText],
    ['', GLYPH_PALETTE.uiText],
    ['SCREENS, INVENTORY & TRAVEL:', GLYPH_PALETTE.uiTitle],
    ['  TAB          Full-Screen Explored Map Overlay (Dungeon & Town)', GLYPH_PALETTE.uiText],
    ['  C            Character screen (allocate STR/AGI/VIT/ENE)', GLYPH_PALETTE.uiText],
    ['  I            Inventory & Live Gear Compare ([D] Drop, [S] Sell in town)', GLYPH_PALETTE.uiText],
    ['  J / M / T    [J] Quests  |  [M] World Map Gate  |  [T] Town Portal', GLYPH_PALETTE.uiText],
    ['  V            Toggle HUD layout: MAP MAIN (default) / 3D VIEW MAIN', GLYPH_PALETTE.uiText],
    ['  HEARTH INN   Rest & Save, or Rename / Restyle symbol & VGA color', GLYPH_PALETTE.uiText],
    ['  F10 / ESC    F10: CRT Monitor OSD  |  ESC: Close / Exit to DOS', GLYPH_PALETTE.uiText],
  ];
  lines.forEach(([txt, col], idx) => {
    grid.text(4, 3 + idx, txt, col);
  });

  grid.textCentered(23, '[ENTER / ESC / H] RETURN TO GAME', GLYPH_PALETTE.uiHighlight);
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
    isTower ? `${mapCfg.name} - ${core.currentFloor}F` : `${mapCfg.name} FL.${core.currentFloor} - ${roomTag}`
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
    title: rawViewTitle.slice(0, Math.max(8, layout.view3d.w - titlePad)),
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
  renderStatusBox(grid, core, layout.status);
  renderChronicleBox(grid, core, layout.chronicle);

  grid.text(
    1,
    layout.hintRow1Y,
    '[W/UP]FWD [A/D]TURN [Q/E]STRF [SPC]ATK [1]POT [2]SKL [TAB]FULL MAP',
    GLYPH_PALETTE.uiDim
  );
  const viewBtn = layout.mode === 'mapMain' ? '[V]VIEW' : '[V]MAP';
  grid.text(
    1,
    layout.hintRow2Y,
    `[C]HAR [I]NV [J]OURNAL [M]AP [T]OWN ${viewBtn} [H]ELP [ESC] EXIT TO DOS`,
    GLYPH_PALETTE.uiDim
  );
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
  const boxTitle = isMain
    ? isTower
      ? `${core.currentMapConfig.name.toUpperCase()} ${core.currentFloor}F MAP`.slice(0, rect.w - 4)
      : `${core.currentMapConfig.name.toUpperCase()} FL.${core.currentFloor} MAP`.slice(0, rect.w - 4)
    : 'AUTOMAP';

  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: boxTitle,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const innerW = rect.w - 2;
  const innerH = rect.h - 2;
  const hasRichFooter = isMain && rect.h >= 14;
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
          const foeColor: CellColor = foe.isBoss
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
    grid.text(rowX, infoY, leftMeta.slice(0, roomSpace), GLYPH_PALETTE.uiText);
    grid.text(
      rect.x + rect.w - 2 - keyTag.length,
      infoY,
      keyTag,
      core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiDim
    );
    grid.text(
      rowX,
      legendY,
      (isTower
        ? '█WALL +DR >UP kKEY cCHST !FOE ?QST [TAB]'
        : '█WALL +DR >ST kKEY cCHST !FOE ?QST [TAB]'
      ).slice(0, maxRowW),
      GLYPH_PALETTE.uiDim
    );
  } else {
    grid.text(
      rect.x + 2,
      rect.y + rect.h - 2,
      (isTower ? '█WALL +DR >UP kKEY !FOE [TAB]' : '█WALL +DR >EXIT kKEY !FOE [TAB]').slice(
        0,
        Math.max(10, rect.w - 4)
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
    `${core.heroName.slice(0, heroClip)} LV:${lvStr} ${expBar}`.slice(0, Math.max(8, innerW - 2)),
    GLYPH_PALETTE.uiTitle
  );

  const resBarW = wide ? 10 : 7;
  const hpBar = asciiBar(core.hp, core.maxHp, resBarW);
  const flags = [
    core.guardTurns > 0 ? 'GRD' : '',
    core.poisonTurns > 0 ? 'PSN' : '',
    core.burnTurns > 0 ? 'BRN' : '',
    core.slowTurns > 0 ? 'SLW' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const hpLine = flags ? `HP:${hpBar} ${core.hp}/${core.maxHp} ${flags}` : `HP:${hpBar} ${core.hp}/${core.maxHp}`;
  grid.text(
    rect.x + 2,
    rect.y + 2,
    hpLine.slice(0, innerW),
    core.hp <= core.maxHp * 0.25 ? GLYPH_PALETTE.alert : GLYPH_PALETTE.uiText
  );

  const epBar = asciiBar(core.ep, core.maxEp, resBarW);
  grid.text(
    rect.x + 2,
    rect.y + 3,
    `EP:${epBar} ${core.ep}/${core.maxEp}`.slice(0, innerW),
    GLYPH_PALETTE.uiText
  );

  const keyStr = core.floorHasKey ? 'Y' : 'N';
  const fullStats = `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} POT:${core.potionCount} K:${keyStr}`;
  const midStats = `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`;
  const compactStats = `A:${core.totalAtk} D:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`;
  const statsLine =
    fullStats.length <= innerW ? fullStats : midStats.length <= innerW ? midStats : compactStats;
  grid.text(rect.x + 2, rect.y + 4, statsLine.slice(0, innerW), GLYPH_PALETTE.item);

  if (rect.h >= 7) {
    if (core.screen === 'town' && core.activeSignpost) {
      grid.text(rect.x + 2, rect.y + 5, core.activeSignpost.slice(0, innerW), GLYPH_PALETTE.item);
    } else if (core.unspentPoints > 0) {
      grid.text(
        rect.x + 2,
        rect.y + 5,
        `Unspent points: ${core.unspentPoints} [C]`.slice(0, innerW),
        GLYPH_PALETTE.uiHighlight
      );
    } else {
      const wName = core.equipped.weapon?.name ?? 'NONE';
      grid.text(rect.x + 2, rect.y + 5, `WPN: ${wName}`.slice(0, innerW), GLYPH_PALETTE.uiDim);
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

  const wrapped: string[] = [];
  const maxW = Math.max(12, rect.w - 4);
  const maxLines = Math.max(1, rect.h - 2);
  for (let i = Math.max(0, core.logs.length - 5); i < core.logs.length; i++) {
    const words = core.logs[i]!.split(' ');
    let line = '';
    for (const w of words) {
      if (!line) line = w;
      else if (line.length + 1 + w.length <= maxW) line += ' ' + w;
      else {
        wrapped.push(line);
        line = w;
      }
    }
    if (line) wrapped.push(line);
  }
  const show = wrapped.slice(-maxLines);
  show.forEach((line, idx) => {
    grid.text(
      rect.x + 2,
      rect.y + 1 + idx,
      line.slice(0, maxW),
      idx === show.length - 1 ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiText
    );
  });
}

// ==================== MAP SELECTOR SCREEN ====================

function renderMapSelector(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - WORLD MAP GATE');
  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'SELECT DESTINATION',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(4, 3, 'REALM                        REC LV   REQ   DIFF       QUEST', GLYPH_PALETTE.uiTitle);
  grid.text(4, 4, '────────────────────────────────────────────────────────────────────────', GLYPH_PALETTE.uiDim);

  const townSel = core.mapCursor === 0;
  grid.text(
    4,
    5,
    `${townSel ? '>' : ' '} 0. EMBERFALL (TOWN)          SAFE     LV 1  -          HUB / SHOPS`,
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

    if (!unlocked) {
      const line = `${sel ? '>' : ' '} ${idx + 1}. ${m.name.padEnd(20, ' ')}  LOCKED - REQ LV ${String(m.reqLevel).padEnd(2, ' ')}  ${stars}   ${qMark}`;
      grid.text(4, rowY, line, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiDim);
    } else {
      const line = `${sel ? '>' : ' '} ${idx + 1}. ${m.name.padEnd(20, ' ')}  ${m.recLevel.padEnd(7, ' ')}  LV ${String(m.reqLevel).padEnd(2, ' ')} ${stars}   ${qMark}`;
      grid.text(4, rowY, line, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
    }
  });

  grid.text(4, 16, 'LEGEND: [!] Quest Available   [?] Quest Ready to Turn In at Guild', GLYPH_PALETTE.uiDim);

  const selectedMap = core.mapCursor > 0 ? MAPS_CONFIG[core.mapCursor - 1] : null;
  if (selectedMap) {
    const exploredTag = core.hasMapState(selectedMap.id) ? ' [EXPLORED]' : '';
    grid.text(
      4,
      18,
      `BOSS: ${selectedMap.bossName.toUpperCase()}   3 FLOORS   LOOT TIER ${selectedMap.lootTier}${exploredTag}`.slice(0, 72),
      GLYPH_PALETTE.item
    );
  } else {
    grid.text(4, 18, 'EMBERFALL: Blacksmith, Alchemist, Hearth Inn, Adventurers Guild.', GLYPH_PALETTE.item);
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
    grid.textCentered(10, `Reset ${mapName} floors & start fresh?`, GLYPH_PALETTE.uiTitle, 12, 56);
    grid.textCentered(12, '[ENTER / Y] RESET MAP     [ESC / N] CANCEL', GLYPH_PALETTE.uiHighlight, 12, 56);
  } else if (core.mapConfirmLeave) {
    grid.box(15, 8, 50, 7, {
      color: GLYPH_PALETTE.alert,
      double: true,
      fill: ' ',
      title: 'CONFIRM TELEPORT',
      titleColor: GLYPH_PALETTE.alert,
    });
    grid.textCentered(10, 'Leave the current map? Progress is saved', GLYPH_PALETTE.uiTitle, 15, 50);
    grid.textCentered(12, '[ENTER / Y] TELEPORT     [ESC / N] STAY', GLYPH_PALETTE.uiHighlight, 15, 50);
  }

  grid.textCentered(23, '[UP/DN] SELECT  [ENTER] TRAVEL  [R] NEW EXPEDITION  [ESC/M] CLOSE', GLYPH_PALETTE.uiDim);
}

// ==================== CHARACTER SCREEN ====================

function renderCharacterScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - CHARACTER');
  grid.box(3, 1, 74, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'HERO ATTRIBUTES',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const pendingTotal =
    core.pendingStats.str + core.pendingStats.agi + core.pendingStats.vit + core.pendingStats.ene;
  const remaining = core.unspentPoints - pendingTotal;

  grid.put(6, 3, core.playerSymbol, core.playerColorHex);
  grid.text(
    8,
    3,
    `${core.heroName}   LEVEL: ${core.level}/${GAME2_CONFIG.maxLevel}   EXP: ${formatExpDisplay(core.exp)}/${formatExpDisplay(GAME2_CONFIG.expToNextLevel(core.level))}`,
    GLYPH_PALETTE.uiTitle
  );
  grid.text(6, 4, `HP: ${core.hp}/${core.maxHp}   EP: ${core.ep}/${core.maxEp}   ATK: ${core.totalAtk}   DEF: ${core.totalDef}`, GLYPH_PALETTE.uiText);
  grid.text(6, 5, `GOLD: ${core.gold}G   FOES SLAIN: ${core.slainCount}`, GLYPH_PALETTE.item);
  grid.text(6, 7, `UNSPENT STAT POINTS: ${remaining}`, remaining > 0 ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle);

  const rows: Array<{ key: StatKey; name: string; desc: string }> = [
    { key: 'str', name: 'STRENGTH', desc: 'Melee damage & heavy gear requirement' },
    { key: 'agi', name: 'AGILITY', desc: 'Hit chance, dodge & critical chance' },
    { key: 'vit', name: 'VITALITY', desc: 'Max HP (+5/pt) & passive HP regen' },
    { key: 'ene', name: 'ENERGY', desc: 'Max EP (+4/pt) & passive EP regen' },
  ];

  rows.forEach((r, idx) => {
    const sel = idx === core.charCursor;
    const base = core.stats[r.key];
    const add = core.pendingStats[r.key];
    const line = `${sel ? '>' : ' '} ${r.name.padEnd(10, ' ')}: ${String(base).padStart(3, ' ')} ${add > 0 ? `(+${add})` : '     '}  - ${r.desc}`;
    grid.text(6, 9 + idx * 2, line, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
  });

  grid.text(6, 18, `WEAPON: ${core.equipped.weapon?.name ?? 'NONE'}   ARMOR: ${core.equipped.armor?.name ?? 'NONE'}`, GLYPH_PALETTE.uiDim);
  grid.text(6, 19, `CHARM : ${core.equipped.charm?.name ?? 'NONE'}`, GLYPH_PALETTE.uiDim);

  grid.textCentered(23, '[UP/DN] STAT   [+/RIGHT or -/LEFT] ADJUST   [ENTER] CONFIRM   [ESC/C] CLOSE', GLYPH_PALETTE.uiDim);
}

// ==================== JOURNAL SCREEN ====================

function renderJournalScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - QUEST JOURNAL');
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
      const status = aq.completed ? 'READY TO TURN IN' : `${aq.progress}/${def.targetCount}`;
      const line = `${sel ? '>' : ' '} ${def.title.padEnd(25, ' ')} [${mapName.padEnd(16, ' ')}] ${status}`;
      grid.text(
        4,
        5 + idx * 2,
        line.slice(0, 72),
        sel ? GLYPH_PALETTE.uiHighlight : aq.completed ? GLYPH_PALETTE.quest : GLYPH_PALETTE.uiText
      );
    });
  }

  grid.text(4, 16, `COMPLETED QUESTS (${core.completedQuestIds.length}/${QUESTS_CONFIG.length}):`, GLYPH_PALETTE.uiTitle);
  const doneTitles = core.completedQuestIds
    .slice(-3)
    .map((id) => QUESTS_CONFIG.find((q) => q.id === id)?.title ?? id)
    .join(', ');
  grid.text(6, 18, (doneTitles || 'None completed yet.').slice(0, 68), GLYPH_PALETTE.uiDim);

  grid.textCentered(23, '[UP/DN] BROWSE   [ESC / J / ENTER] CLOSE JOURNAL', GLYPH_PALETTE.uiDim);
}
