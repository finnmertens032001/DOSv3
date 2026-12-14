import { CharGrid, type CellColor } from '../../engine/grid';
import { GAME2_CONFIG, GLYPH_PALETTE } from './config';
import { MAPS_CONFIG, QUESTS_CONFIG, type StatKey } from './data';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import type { FloorState } from './mapGen';
import {
  LARGE_VIEWPORT,
  SMALL_VIEWPORT,
  VP_H,
  VP_W,
  VP_X,
  VP_Y,
  renderFirstPerson3D,
  renderPortalOverlay,
} from './renderer3d';
import { renderInventoryScreen } from './uiCompare';
import {
  renderCharCreateScreen,
  renderFullMapOverlay,
  renderTownScreen,
} from './uiTownAndChar';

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

function renderTopBar(grid: CharGrid, leftText: string): void {
  const clipped = leftText.slice(0, 58);
  grid.text(1, 0, clipped, GLYPH_PALETTE.uiTitle);
  grid.text(61, 0, '[ESC] EXIT TO DOS', GLYPH_PALETTE.uiDim);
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
    case 'optionsScreen':
      renderOptionsScreen(grid, core);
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
        { id: 'options', label: 'OPTIONS & DISPLAY' },
        { id: 'help', label: 'HELP & KEY BINDINGS' },
      ]
    : [
        { id: 'new', label: 'NEW GAME' },
        { id: 'options', label: 'OPTIONS & DISPLAY' },
        { id: 'help', label: 'HELP & KEY BINDINGS' },
      ];

  grid.box(24, 13, 32, options.length + 3, { color: GLYPH_PALETTE.uiFrame });
  options.forEach((opt, idx) => {
    const sel = idx === core.titleCursor;
    const text = sel ? `> ${opt.label.padEnd(24, ' ')}` : `  ${opt.label.padEnd(24, ' ')}`;
    grid.text(26, 14 + idx, text, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle);
  });

  grid.textCentered(23, '[UP/DN] SELECT   [ENTER] CONFIRM   [V] LAYOUT   [H] HELP   [ESC] DOS', GLYPH_PALETTE.uiDim);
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
    ['  V / O        [V] Layout Toggle (MAP MAIN / VIEW MAIN)  |  [O] Options', GLYPH_PALETTE.uiText],
    ['  C            Character screen (allocate STR/AGI/VIT/ENE)', GLYPH_PALETTE.uiText],
    ['  I            Inventory & Live Gear Compare ([D] Drop, [S] Sell in town)', GLYPH_PALETTE.uiText],
    ['  J / M / T    [J] Quests  |  [M] World Map Gate  |  [T] Town Portal', GLYPH_PALETTE.uiText],
    ['  HEARTH INN   Rest & Save, or Rename / Restyle symbol & VGA color', GLYPH_PALETTE.uiText],
    ['  F10 / ESC    F10: CRT Monitor OSD  |  ESC: Close / Exit to DOS', GLYPH_PALETTE.uiText],
  ];
  lines.forEach(([txt, col], idx) => {
    grid.text(4, 3 + idx, txt, col);
  });

  grid.textCentered(23, '[ENTER / ESC / H] RETURN TO GAME', GLYPH_PALETTE.uiHighlight);
}

function renderOptionsScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - OPTIONS & DISPLAY');
  grid.box(6, 2, 68, 19, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'OPTIONS & DISPLAY',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const isMapMain = core.layoutMode === 'mapMain';
  const mapMainTag = isMapMain ? '[MAP MAIN]' : ' MAP MAIN ';
  const viewMainTag = !isMapMain ? '[VIEW MAIN]' : ' VIEW MAIN ';

  grid.text(10, 5, 'SCREEN LAYOUT MODE:', GLYPH_PALETTE.uiTitle);
  grid.text(10, 7, '>', GLYPH_PALETTE.uiHighlight);
  grid.text(12, 7, 'LAYOUT:', GLYPH_PALETTE.uiText);
  grid.text(21, 7, mapMainTag, isMapMain ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiDim);
  grid.text(33, 7, '/', GLYPH_PALETTE.uiDim);
  grid.text(35, 7, viewMainTag, !isMapMain ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiDim);

  grid.text(10, 10, 'MAP MAIN (DEFAULT):', GLYPH_PALETTE.item);
  grid.text(12, 11, 'Large Automap / Town Map on left (62%), compact 3D view top-right.', GLYPH_PALETTE.uiText);

  grid.text(10, 13, 'VIEW MAIN (CLASSIC):', GLYPH_PALETTE.item);
  grid.text(12, 14, 'Large 3D Corridor / Town view on left, compact map top-right.', GLYPH_PALETTE.uiText);

  grid.text(10, 16, 'TIP: Press [V] anytime in Town or Dungeons to swap layouts.', GLYPH_PALETTE.uiDim);
  grid.text(10, 18, 'Setting is saved automatically across sessions.', GLYPH_PALETTE.good);

  grid.textCentered(23, '[V / ENTER / LEFT / RIGHT] TOGGLE LAYOUT   [ESC / O] BACK', GLYPH_PALETTE.uiHighlight);
}

// ==================== DUNGEON 80x25 VIEW ====================

function renderDungeonScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const fl = core.activeFloor;
  const mapCfg = core.currentMapConfig;
  const roomTag = core.currentRoomName || (fl ? fl.areaName : 'DEPTHS');
  renderTopBar(grid, `${mapCfg.name} FL.${core.currentFloor} - ${roomTag}`);

  const compass = ['N', 'E', 'S', 'W'][core.playerPos.facing]!;
  const px = core.playerPos.x;
  const py = core.playerPos.y;
  const rid = fl ? (fl.roomIdGrid[py]?.[px] ?? -1) : -1;
  const roomName = rid >= 0 ? (fl!.rooms[rid]?.name ?? core.currentRoomName) : '';
  const rawViewTitle =
    rid >= 0 ? `ROOM VIEW [${compass}] - ${roomName}` : `CORRIDOR VIEW [${compass}]`;
  const smallMaxTitle = SMALL_VIEWPORT.vpW - 6;
  let smallViewTitle = rawViewTitle;
  if (smallViewTitle.length > smallMaxTitle) {
    const compactTitle = `VIEW [${compass}] ${roomName}`;
    if (compactTitle.length <= smallMaxTitle) {
      smallViewTitle = compactTitle;
    } else {
      const lastWord = roomName.split(' ').pop() || roomName;
      smallViewTitle = `VIEW [${compass}] ${lastWord}`.slice(0, smallMaxTitle);
    }
  }

  if (core.layoutMode === 'mapMain') {
    // === MAP MAIN (Default Layout) ===
    // LEFT: Large AUTOMAP (x=1, y=1, w=48, h=22)
    renderLargeDungeonAutomap(grid, core, fl);

    // RIGHT TOP: Scaled 3D View (x=50, y=1, w=29, h=10)
    grid.box(SMALL_VIEWPORT.vpX, SMALL_VIEWPORT.vpY, SMALL_VIEWPORT.vpW, SMALL_VIEWPORT.vpH, {
      color: GLYPH_PALETTE.uiFrame,
      title: smallViewTitle,
      titleColor: GLYPH_PALETTE.uiTitle,
    });

    if (fl) {
      if (core.portalTimer > 0) {
        renderPortalOverlay(grid, SMALL_VIEWPORT);
      } else {
        renderFirstPerson3D(grid, core, fl, SMALL_VIEWPORT);
      }
    }

    renderStatusBox(grid, core);
    renderChronicleBox(grid, core);
  } else {
    // === VIEW MAIN (Classic Layout) ===
    grid.box(VP_X, VP_Y, VP_W, VP_H, {
      color: GLYPH_PALETTE.uiFrame,
      title: rawViewTitle.slice(0, VP_W - 6),
      titleColor: GLYPH_PALETTE.uiTitle,
    });

    if (fl) {
      if (core.portalTimer > 0) {
        renderPortalOverlay(grid, LARGE_VIEWPORT);
      } else {
        renderFirstPerson3D(grid, core, fl, LARGE_VIEWPORT);
      }
    }

    renderDungeonAutomap(grid, core, fl);
    renderStatusBox(grid, core);
    renderChronicleBox(grid, core);
  }

  grid.text(
    1,
    23,
    '[W/UP]FWD [A/D]TURN [Q/E]STRF [SPC]ATK [1]POT [2]SKL [TAB]FULL MAP',
    GLYPH_PALETTE.uiDim
  );
  grid.text(
    1,
    24,
    '[C]HAR [I]NV [J]RNL [M]AP [T]OWN [V]LAYOUT [O]PT [H]ELP [ESC] DOS',
    GLYPH_PALETTE.uiDim
  );
}

function getForwardRayMaxDepth(core: CryptOfEchoes2Core, fl: FloorState): number {
  const fx = DX[core.playerPos.facing]!;
  const fy = DY[core.playerPos.facing]!;
  let maxD = 0;
  for (let d = 1; d <= 5; d++) {
    const nx = core.playerPos.x + fx * d;
    const ny = core.playerPos.y + fy * d;
    if (ny < 0 || ny >= fl.height || nx < 0 || nx >= fl.width) break;
    maxD = d;
    const t = fl.tiles[ny]![nx]!;
    if (t === '#' || t === 'D' || t === '+') break;
  }
  return maxD;
}

function isLocalCellBright(
  core: CryptOfEchoes2Core,
  fl: FloorState,
  mx: number,
  my: number,
  rayMaxD: number
): boolean {
  const px = core.playerPos.x;
  const py = core.playerPos.y;
  if (Math.abs(mx - px) <= 1 && Math.abs(my - py) <= 1) return true;

  const rid = fl.roomIdGrid[py]?.[px] ?? -1;
  if (rid >= 0) {
    const room = fl.rooms[rid];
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

  const fx = DX[core.playerPos.facing]!;
  const fy = DY[core.playerPos.facing]!;
  const dx = mx - px;
  const dy = my - py;
  const fwd = dx * fx + dy * fy;
  const side = Math.abs(dx * fy - dy * fx);
  return fwd >= 0 && fwd <= rayMaxD && side <= 1;
}

function drawDungeonMapCell(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState,
  mx: number,
  my: number,
  gx: number,
  gy: number,
  frontX: number,
  frontY: number,
  facingGlyph: string,
  rayMaxD: number
): void {
  if (mx === core.playerPos.x && my === core.playerPos.y) {
    grid.put(gx, gy, core.playerSymbol, core.playerColorHex);
    return;
  }
  if (!fl.visited[my]![mx]) {
    grid.put(gx, gy, ' ', GLYPH_PALETTE.uiDim);
    return;
  }

  const isBright = isLocalCellBright(core, fl, mx, my, rayMaxD);
  const foe = core.monsterAt(mx, my);
  if (foe) {
    const dist = Math.abs(mx - core.playerPos.x) + Math.abs(my - core.playerPos.y);
    if (isBright || dist <= GAME2_CONFIG.aggroRange) {
      grid.put(
        gx,
        gy,
        foe.isBoss ? 'B' : foe.def.shortGlyph,
        foe.isBoss ? GLYPH_PALETTE.boss : '#ff5555'
      );
      return;
    }
  }

  const cell = fl.tiles[my]![mx]!;
  // Show facing arrow in front cell ONLY on plain floor so doors/stairs/items stay clear
  if (mx === frontX && my === frontY && cell === '.') {
    grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
    return;
  }

  if (cell === '#') {
    grid.put(gx, gy, '█', isBright ? '#aaaaaa' : '#555555');
  } else if (cell === 'D') {
    grid.put(gx, gy, 'D', core.floorHasKey ? GLYPH_PALETTE.item : GLYPH_PALETTE.lockedDoor);
  } else if (cell === '+') {
    grid.put(gx, gy, '+', '#ffff55');
  } else if (cell === '>' || cell === '<') {
    grid.put(gx, gy, cell, GLYPH_PALETTE.stairs);
  } else if (cell === 'K') {
    grid.put(gx, gy, 'k', GLYPH_PALETTE.item);
  } else if (cell === 'C') {
    grid.put(gx, gy, 'c', GLYPH_PALETTE.item);
  } else if (cell === 'o') {
    grid.put(gx, gy, 'o', GLYPH_PALETTE.cyan);
  } else if (cell === '?') {
    grid.put(gx, gy, '?', GLYPH_PALETTE.item);
  } else {
    grid.put(gx, gy, '.', isBright ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.floor);
  }
}

function renderLargeDungeonAutomap(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState | null
): void {
  const panelTitle = `AUTOMAP: ${core.currentMapConfig.name} FL.${core.currentFloor}`.slice(0, 42);
  grid.box(1, 1, 48, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: panelTitle,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (fl) {
    const maxCols = 44;
    const maxRows = 17;
    const viewCols = Math.min(fl.width, maxCols);
    const viewRows = Math.min(fl.height, maxRows);
    const startX =
      fl.width <= viewCols
        ? 0
        : Math.max(0, Math.min(fl.width - viewCols, core.playerPos.x - Math.floor(viewCols / 2)));
    const startY =
      fl.height <= viewRows
        ? 0
        : Math.max(0, Math.min(fl.height - viewRows, core.playerPos.y - Math.floor(viewRows / 2)));
    const gx0 = 1 + Math.floor((48 - viewCols) / 2);
    const gy0 = 2 + Math.floor((maxRows - viewRows) / 2);
    const facingGlyph = ['^', '>', 'v', '<'][core.playerPos.facing]!;
    const frontX = core.playerPos.x + DX[core.playerPos.facing]!;
    const frontY = core.playerPos.y + DY[core.playerPos.facing]!;
    const rayMaxD = getForwardRayMaxDepth(core, fl);

    for (let vy = 0; vy < viewRows; vy++) {
      const my = startY + vy;
      if (my >= fl.height) break;
      for (let vx = 0; vx < viewCols; vx++) {
        const mx = startX + vx;
        if (mx >= fl.width) break;
        drawDungeonMapCell(
          grid,
          core,
          fl,
          mx,
          my,
          gx0 + vx,
          gy0 + vy,
          frontX,
          frontY,
          facingGlyph,
          rayMaxD
        );
      }
    }
  }

  const locLabel =
    core.currentRoomName && core.currentRoomName !== 'Corridor'
      ? core.currentRoomName
      : (fl ? fl.areaName : 'CORRIDOR');
  const keyTag = core.floorHasKey ? 'KEY:YES' : 'KEY:NO';
  grid.text(3, 19, '────────────────────────────────────────────', GLYPH_PALETTE.uiDim);
  grid.text(
    3,
    20,
    `FL.${core.currentFloor} ${locLabel.slice(0, 18)} (${core.playerPos.x},${core.playerPos.y}) ${keyTag}`.slice(0, 44),
    core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiTitle
  );

  // One-row color-coded legend inside x=3..46 (42 chars total)
  const legendSegments: Array<[string, CellColor]> = [
    ['█', '#aaaaaa'],
    ['WALL ', GLYPH_PALETTE.uiDim],
    ['+', '#ffff55'],
    ['DOOR ', GLYPH_PALETTE.uiDim],
    ['<>', GLYPH_PALETTE.stairs],
    ['STAIRS ', GLYPH_PALETTE.uiDim],
    ['k', GLYPH_PALETTE.item],
    ['KEY ', GLYPH_PALETTE.uiDim],
    ['c', GLYPH_PALETTE.item],
    ['CHEST ', GLYPH_PALETTE.uiDim],
    ['r', '#ff5555'],
    ['FOE ', GLYPH_PALETTE.uiDim],
    ['?', GLYPH_PALETTE.item],
    ['QST', GLYPH_PALETTE.uiDim],
  ];
  let lx = 3;
  for (const [seg, col] of legendSegments) {
    if (lx + seg.length > 47) break;
    grid.text(lx, 21, seg, col);
    lx += seg.length;
  }
}

function renderDungeonAutomap(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState | null
): void {
  grid.box(PANEL_X, 1, PANEL_W, 10, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'AUTOMAP',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (fl) {
    const viewCols = 15;
    const viewRows = 7;
    const startX = Math.max(
      0,
      Math.min(fl.width - viewCols, core.playerPos.x - Math.floor(viewCols / 2))
    );
    const startY = Math.max(
      0,
      Math.min(fl.height - viewRows, core.playerPos.y - Math.floor(viewRows / 2))
    );
    const gx0 = PANEL_X + 2;
    const gy0 = 2;
    const facingGlyph = ['^', '>', 'v', '<'][core.playerPos.facing]!;
    const frontX = core.playerPos.x + DX[core.playerPos.facing]!;
    const frontY = core.playerPos.y + DY[core.playerPos.facing]!;
    const rayMaxD = getForwardRayMaxDepth(core, fl);

    for (let vy = 0; vy < viewRows; vy++) {
      const my = startY + vy;
      if (my >= fl.height) break;
      for (let vx = 0; vx < viewCols; vx++) {
        const mx = startX + vx;
        if (mx >= fl.width) break;
        drawDungeonMapCell(
          grid,
          core,
          fl,
          mx,
          my,
          gx0 + vx * 2,
          gy0 + vy,
          frontX,
          frontY,
          facingGlyph,
          rayMaxD
        );
      }
    }
  }

  grid.text(PANEL_X + 2, 9, '█WALL +DR >EXIT kKEY rFOE [TAB]', GLYPH_PALETTE.uiDim);
}

function getRightPanelGeometry(core: CryptOfEchoes2Core): { x: number; w: number; compact: boolean } {
  if (core.layoutMode === 'mapMain') {
    return { x: SMALL_VIEWPORT.vpX, w: SMALL_VIEWPORT.vpW, compact: true };
  }
  return { x: PANEL_X, w: PANEL_W, compact: false };
}

export function renderStatusBox(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const { x: px, w: pw, compact } = getRightPanelGeometry(core);
  const maxTextW = pw - 4;

  grid.box(px, 11, pw, 7, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'STATUS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const needExp = GAME2_CONFIG.expToNextLevel(core.level);
  const expBar = asciiBar(core.exp, needExp, compact ? 6 : 9);
  const lvStr = String(core.level).padStart(2, '0');
  grid.put(px + 2, 12, core.playerSymbol, core.playerColorHex);
  grid.text(
    px + 4,
    12,
    `${core.heroName.slice(0, compact ? 8 : 10)} LV:${lvStr} ${expBar}`.slice(0, maxTextW - 2),
    GLYPH_PALETTE.uiTitle
  );

  const hpBar = asciiBar(core.hp, core.maxHp, compact ? 7 : 10);
  const flags = [
    core.guardTurns > 0 ? 'GRD' : '',
    core.poisonTurns > 0 ? 'PSN' : '',
    core.burnTurns > 0 ? 'BRN' : '',
    core.slowTurns > 0 ? 'SLW' : '',
  ]
    .filter(Boolean)
    .join(' ');
  grid.text(
    px + 2,
    13,
    `HP:${hpBar} ${core.hp}/${core.maxHp} ${flags}`.slice(0, maxTextW),
    core.hp <= core.maxHp * 0.25 ? GLYPH_PALETTE.alert : GLYPH_PALETTE.uiText
  );

  const epBar = asciiBar(core.ep, core.maxEp, compact ? 7 : 10);
  grid.text(
    px + 2,
    14,
    `EP:${epBar} ${core.ep}/${core.maxEp}`.slice(0, maxTextW),
    GLYPH_PALETTE.uiText
  );

  const keyStr = core.floorHasKey ? 'Y' : 'N';
  let statLine = compact
    ? `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`
    : `ATK:${core.totalAtk} DEF:${core.totalDef} G:${core.gold} POT:${core.potionCount} K:${keyStr}`;
  if (compact && statLine.length > maxTextW) {
    statLine = `A:${core.totalAtk} D:${core.totalDef} G:${core.gold} P:${core.potionCount} K:${keyStr}`;
  }
  grid.text(px + 2, 15, statLine.slice(0, maxTextW), GLYPH_PALETTE.item);

  if (core.unspentPoints > 0) {
    grid.text(
      px + 2,
      16,
      (compact
        ? `Unspent pts: ${core.unspentPoints} [C]`
        : `Unspent points: ${core.unspentPoints} [C]`),
      GLYPH_PALETTE.uiHighlight
    );
  } else {
    const wName = core.equipped.weapon?.name ?? 'NONE';
    grid.text(px + 2, 16, `WPN: ${wName}`.slice(0, maxTextW), GLYPH_PALETTE.uiDim);
  }
}

export function renderChronicleBox(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const { x: px, w: pw } = getRightPanelGeometry(core);

  grid.box(px, 18, pw, 5, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'CHRONICLE',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const wrapped: string[] = [];
  const maxW = pw - 4;
  for (let i = Math.max(0, core.logs.length - 4); i < core.logs.length; i++) {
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
  const show = wrapped.slice(-3);
  show.forEach((line, idx) => {
    grid.text(
      px + 2,
      19 + idx,
      line,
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
    `${core.heroName}   LEVEL: ${core.level}/${GAME2_CONFIG.maxLevel}   EXP: ${core.exp}/${GAME2_CONFIG.expToNextLevel(core.level)}`,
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
    const line = `${sel ? '>' : ' '} ${r.name.padEnd(10, ' ')}: ${String(base).padStart(2, ' ')} ${add > 0 ? `(+${add})` : '     '}  - ${r.desc}`;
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
      const sel = idx === core.journalCursor;
      const status = aq.completed ? 'READY TO TURN IN' : `${aq.progress}/${def.targetCount}`;
      const line = `${sel ? '>' : ' '} ${def.title.padEnd(25, ' ')} [${(mapCfg?.name ?? '').padEnd(16, ' ')}] ${status}`;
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
