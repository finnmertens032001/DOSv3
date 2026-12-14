import { CharGrid, type CellColor } from '../../engine/grid';
import {
  GAME2_CONFIG,
  GLYPH_PALETTE,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  getPlayerColorSwatch,
} from './config';
import {
  MAPS_CONFIG,
  TOWN_ART,
  TOWN_MAP_HEIGHT,
  TOWN_MAP_LEGEND,
  TOWN_MAP_ROWS,
  TOWN_MAP_WIDTH,
  TOWN_NPCS,
  getItemSellValue,
} from './data';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import {
  LARGE_VIEWPORT,
  SMALL_VIEWPORT,
  renderTownFirstPerson3D,
  VP_H,
  VP_W,
  VP_X,
  VP_Y,
} from './renderer3d';
import { renderShopCompareLeft } from './uiCompare';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — CHARACTER CREATION, FULL MAP & TOWN UI
 * Renders boxed DOS Character Creation / Save Migration / Inn Restyle,
 * [TAB] Full Explored Map Overlay, and Walkable Emberfall Town views.
 * ============================================================================
 */

const PANEL_X = 44;
const PANEL_W = 35;

export function renderCharCreateScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const modeTitle =
    core.charCreateMode === 'restyle'
      ? 'HEARTH INN - RENAME & RESTYLE'
      : core.charCreateMode === 'migrate'
        ? 'HERO PROFILE SETUP (SAVE UPGRADE)'
        : 'NEW CHARACTER CREATION';

  grid.text(1, 0, `CRYPT OF ECHOES II - ${modeTitle}`, GLYPH_PALETTE.uiTitle);
  grid.text(61, 0, '[ESC] BACK', GLYPH_PALETTE.uiDim);

  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: modeTitle,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  // Left: Form Fields (x=4..43)
  const nameFocused = core.charCreateField === 0;
  const blinkOn = Math.floor(core.clock * 2.5) % 2 === 0;
  const cursorChar = nameFocused && blinkOn ? '_' : ' ';
  const nameDisplay = `${core.charCreateNameDraft}${cursorChar}`.padEnd(13, ' ');

  grid.text(4, 3, '1. NAME (1-12 CHARS, EMPTY = HERO):', nameFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiText);
  grid.box(4, 4, 22, 3, {
    color: nameFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
  });
  grid.text(6, 5, nameDisplay, nameFocused ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.item);
  grid.text(28, 5, 'A-Z 0-9 SPACE - \'', GLYPH_PALETTE.uiDim);

  // 2. PLAYER SYMBOL
  const symFocused = core.charCreateField === 1;
  grid.text(
    4,
    8,
    '2. PLAYER SYMBOL [LEFT / RIGHT]:',
    symFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiText
  );
  grid.box(4, 9, 40, 3, {
    color: symFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
  });
  PLAYER_SYMBOLS.forEach((sym, idx) => {
    const sel = idx === core.charCreateSymbolIdx;
    const sx = 6 + idx * 3;
    if (sel) {
      grid.put(sx - 1, 10, '[', GLYPH_PALETTE.uiTitle);
      grid.put(sx, 10, sym, GLYPH_PALETTE.uiHighlight);
      grid.put(sx + 1, 10, ']', GLYPH_PALETTE.uiTitle);
    } else {
      grid.put(sx, 10, sym, GLYPH_PALETTE.uiText);
    }
  });

  // 3. PLAYER COLOR (14 readable VGA16 swatches + monochrome luminance tag)
  const colFocused = core.charCreateField === 2;
  const swatch =
    PLAYER_COLOR_SWATCHES[core.charCreateColorIdx] ?? PLAYER_COLOR_SWATCHES[0]!;
  grid.text(
    4,
    13,
    '3. PLAYER COLOR [LEFT / RIGHT]:',
    colFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiText
  );
  grid.box(4, 14, 44, 4, {
    color: colFocused ? GLYPH_PALETTE.uiTitle : GLYPH_PALETTE.uiFrame,
  });
  PLAYER_COLOR_SWATCHES.forEach((sw, idx) => {
    const sel = idx === core.charCreateColorIdx;
    const sx = 5 + idx * 3;
    grid.put(sx, 15, sel ? '[' : ' ', GLYPH_PALETTE.uiTitle);
    grid.put(sx + 1, 15, '■', sw.hex);
    grid.put(sx + 2, 15, sel ? ']' : ' ', GLYPH_PALETTE.uiTitle);
  });
  grid.text(
    6,
    16,
    `CHOICE: ${swatch.name.padEnd(10, ' ')}  MONO CUE: ${swatch.lumTag}  VGA#${swatch.vgaIndex}`,
    GLYPH_PALETTE.uiText
  );

  // 4. CONFIRM BUTTON
  const btnFocused = core.charCreateField === 3;
  const btnLabel =
    core.charCreateMode === 'restyle'
      ? '[ SAVE HERO CHANGES ]'
      : core.charCreateMode === 'migrate'
        ? '[ CONTINUE ADVENTURE ]'
        : '[ BEGIN ADVENTURE ]';
  grid.text(
    10,
    19,
    btnLabel,
    btnFocused ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle
  );

  // Right: LIVE PREVIEW BOX (x=50, y=3, w=26, h=17)
  const previewName = (core.charCreateNameDraft.trim() || 'HERO').slice(0, 12);
  const previewSym = PLAYER_SYMBOLS[core.charCreateSymbolIdx] ?? '@';
  grid.box(50, 3, 26, 17, {
    color: GLYPH_PALETTE.uiTitle,
    title: 'PREVIEW',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(52, 5, 'HERO IDENTITY:', GLYPH_PALETTE.uiDim);
  grid.put(52, 6, previewSym, swatch.hex);
  grid.text(54, 6, previewName, GLYPH_PALETTE.uiTitle);

  grid.text(52, 8, 'STATUS BAR:', GLYPH_PALETTE.uiDim);
  grid.put(52, 9, previewSym, swatch.hex);
  grid.text(54, 9, `${previewName} LV:01`, GLYPH_PALETTE.uiText);

  grid.text(52, 11, 'AUTOMAP TILE:', GLYPH_PALETTE.uiDim);
  grid.box(52, 12, 11, 5, { color: GLYPH_PALETTE.uiFrame });
  grid.text(53, 13, '█ █ █ █ █', GLYPH_PALETTE.wallMid);
  grid.text(53, 14, '█ ', GLYPH_PALETTE.wallMid);
  grid.put(55, 14, previewSym, swatch.hex);
  grid.text(56, 14, ' > . █', GLYPH_PALETTE.floor);
  grid.text(53, 15, '█ . . + █', GLYPH_PALETTE.door);

  grid.text(52, 18, `SYMBOL=${previewSym}  TONE=${swatch.lumTag}`, GLYPH_PALETTE.uiDim);

  grid.textCentered(
    23,
    '[TAB/UP/DN] FIELD   [L/R] SYMBOL/COLOR   [ENTER] NEXT/CONFIRM   [ESC] BACK',
    GLYPH_PALETTE.uiDim
  );
  grid.textCentered(
    24,
    'NOTE: SYMBOL SHAPE DISTINGUISHES YOU IN BOTH COLOR & MONOCHROME MODES',
    GLYPH_PALETTE.uiDim
  );
}

// ============================================================================
// [TAB] FULL-SCREEN EXPLORED MAP OVERLAY
// ============================================================================

export function renderFullMapOverlay(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const isTown = core.returnScreen === 'town';
  const title = isTown
    ? 'EMBERFALL TOWN - FULL MAP'
    : `${core.currentMapConfig.name} FL.${core.currentFloor} - FULL MAP (${core.currentRoomName})`;

  grid.text(1, 0, `CRYPT OF ECHOES II - ${title}`.slice(0, 58), GLYPH_PALETTE.uiTitle);
  grid.text(61, 0, '[TAB/ESC] CLOSE', GLYPH_PALETTE.uiDim);

  grid.box(1, 1, 78, 23, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: isTown ? 'TOWN ATLAS' : 'EXPLORED FLOOR ATLAS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const guildMarker = getTownGuildQuestMarker(core);

  if (isTown) {
    const startX = 11;
    const startY = 5;
    const facingGlyph = ['^', '>', 'v', '<'][core.townPos.facing]!;
    const frontX = core.townPos.x + DX[core.townPos.facing]!;
    const frontY = core.townPos.y + DY[core.townPos.facing]!;

    for (let y = 0; y < TOWN_MAP_HEIGHT; y++) {
      for (let x = 0; x < TOWN_MAP_WIDTH; x++) {
        const gx = startX + x * 2;
        const gy = startY + y;
        if (x === core.townPos.x && y === core.townPos.y) {
          grid.put(gx, gy, core.playerSymbol, core.playerColorHex);
          continue;
        }
        const cell = TOWN_MAP_ROWS[y]![x]!;
        if (guildMarker && x === 5 && y === 7) {
          grid.put(gx, gy, guildMarker, guildMarker === '?' ? '#55ffff' : '#ffff55');
          continue;
        }
        const npc = TOWN_NPCS.find((n) => n.x === x && n.y === y);
        if (npc) {
          grid.put(gx, gy, 'n', '#ffff55');
          continue;
        }
        if (x === frontX && y === frontY && cell === '.') {
          grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
          continue;
        }
        if (cell === '#') grid.put(gx, gy, '█', '#aa5500');
        else if (cell === 'B' || cell === 'A' || cell === 'G' || cell === 'I') {
          grid.put(gx, gy, cell, '#ffff55');
        } else if (cell === '^' || cell === 'P' || cell === '(' || cell === ')') {
          grid.put(gx, gy, cell, '#55ffff');
        } else grid.put(gx, gy, '.', GLYPH_PALETTE.floor);
      }
    }

    grid.textCentered(20, TOWN_MAP_LEGEND, GLYPH_PALETTE.item);
    grid.textCentered(21, '()=Fountain   n=Townsfolk   !?=Guild Quest   Enter=B/A/G/I/^', GLYPH_PALETTE.uiDim);
  } else if (core.activeFloor) {
    const fl = core.activeFloor;
    const facingGlyph = ['^', '>', 'v', '<'][core.playerPos.facing]!;
    const frontX = core.playerPos.x + DX[core.playerPos.facing]!;
    const frontY = core.playerPos.y + DY[core.playerPos.facing]!;
    const curRid = fl.roomIdGrid[core.playerPos.y]?.[core.playerPos.x] ?? -1;
    const curRoom = curRid >= 0 ? fl.rooms[curRid] : null;

    for (let y = 0; y < fl.height; y++) {
      for (let x = 0; x < fl.width; x++) {
        const gx = 3 + x * 2;
        const gy = 2 + y;
        if (x === core.playerPos.x && y === core.playerPos.y) {
          grid.put(gx, gy, core.playerSymbol, core.playerColorHex);
          continue;
        }
        if (!fl.visited[y]![x]) continue;

        const isBright =
          (Math.abs(x - core.playerPos.x) <= 1 && Math.abs(y - core.playerPos.y) <= 1) ||
          (curRoom !== null &&
            curRoom !== undefined &&
            x >= curRoom.x - 1 &&
            x <= curRoom.x + curRoom.w &&
            y >= curRoom.y - 1 &&
            y <= curRoom.y + curRoom.h);

        const foe = core.monsterAt(x, y);
        const dist = Math.abs(x - core.playerPos.x) + Math.abs(y - core.playerPos.y);
        if (foe && (isBright || dist <= GAME2_CONFIG.aggroRange)) {
          grid.put(
            gx,
            gy,
            foe.isBoss ? 'B' : foe.def.shortGlyph,
            foe.isBoss ? GLYPH_PALETTE.boss : '#ff5555'
          );
          continue;
        }

        const cell = fl.tiles[y]![x]!;
        if (x === frontX && y === frontY && cell === '.') {
          grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
          continue;
        }

        if (cell === '#') grid.put(gx, gy, '█', isBright ? '#aaaaaa' : '#555555');
        else if (cell === 'D') {
          grid.put(gx, gy, 'D', core.floorHasKey ? GLYPH_PALETTE.item : GLYPH_PALETTE.lockedDoor);
        } else if (cell === '+') grid.put(gx, gy, '+', '#ffff55');
        else if (cell === '>' || cell === '<') grid.put(gx, gy, cell, GLYPH_PALETTE.stairs);
        else if (cell === 'K') grid.put(gx, gy, 'k', GLYPH_PALETTE.item);
        else if (cell === 'C') grid.put(gx, gy, 'c', GLYPH_PALETTE.item);
        else if (cell === 'o') grid.put(gx, gy, 'o', GLYPH_PALETTE.cyan);
        else if (cell === '?') grid.put(gx, gy, '?', GLYPH_PALETTE.item);
        else grid.put(gx, gy, '.', isBright ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.floor);
      }
    }

    // Compact legend sidebar inside x=62..77
    grid.text(62, 3, 'LEGEND:', GLYPH_PALETTE.uiTitle);
    grid.put(62, 5, core.playerSymbol, core.playerColorHex);
    grid.text(64, 5, 'YOU', GLYPH_PALETTE.uiText);
    grid.text(62, 6, '^>v< FACING', GLYPH_PALETTE.uiText);
    grid.text(62, 7, '█  WALL', '#aaaaaa');
    grid.text(62, 8, '+  DOOR', '#ffff55');
    grid.text(62, 9, 'D  LOCKED', GLYPH_PALETTE.lockedDoor);
    grid.text(62, 10, '>  EXIT DN', GLYPH_PALETTE.stairs);
    grid.text(62, 11, '<  UP STAIR', GLYPH_PALETTE.stairs);
    grid.text(62, 12, 'k  KEY', GLYPH_PALETTE.item);
    grid.text(62, 13, 'c  CHEST', GLYPH_PALETTE.item);
    grid.text(62, 14, 'o  TRINKET', GLYPH_PALETTE.cyan);
    grid.text(62, 15, 'r  MONSTER', '#ff5555');
    grid.text(62, 16, 'B  BOSS', GLYPH_PALETTE.boss);
    grid.text(62, 17, '?  QUEST', GLYPH_PALETTE.item);
    grid.text(
      62,
      19,
      core.floorHasKey ? 'KEY: HELD' : 'KEY: NONE',
      core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiDim
    );
  }

  grid.textCentered(24, '[TAB / ESC / ENTER] RETURN', GLYPH_PALETTE.uiHighlight);
}

// ============================================================================
// WALKABLE EMBERFALL TOWN SCREEN (SAME 4-PANEL LAYOUT)
// ============================================================================

export function renderTownScreen(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  renderStatusBox: (grid: CharGrid, core: CryptOfEchoes2Core) => void,
  renderChronicleBox: (grid: CharGrid, core: CryptOfEchoes2Core) => void
): void {
  grid.text(1, 0, 'CRYPT OF ECHOES II - EMBERFALL TOWN', GLYPH_PALETTE.uiTitle);
  grid.text(61, 0, '[ESC] EXIT TO DOS', GLYPH_PALETTE.uiDim);

  // Shops show ASCII shop + live COMPARE box on Left, Buy/Sell stock on Right
  if (core.townSubMode === 'blacksmith' || core.townSubMode === 'alchemist') {
    renderShopCompareLeft(grid, core);
    renderShopPanel(grid, core);
    grid.text(
      1,
      23,
      '[UP/DN] ITEM  [L/R/TAB] BUY/SELL  [ENTER] TRADE  [S] SELL  [0/ESC] LEAVE',
      GLYPH_PALETTE.uiDim
    );
    grid.text(1, 24, `GOLD: ${core.gold}G   [ESC] RETURN TO EMBERFALL PLAZA`, GLYPH_PALETTE.item);
    return;
  }

  // Walking in Emberfall Plaza
  if (core.townSubMode === 'menu') {
    const compass = ['N', 'E', 'S', 'W'][core.townPos.facing]!;
    const rawViewTitle = `EMBERFALL PLAZA [${compass}]`;

    if (core.layoutMode === 'mapMain') {
      // === MAP MAIN (Default Layout) ===
      // 1. LEFT: Large TOWN MAP panel (x=1, y=1, w=48, h=22)
      renderLargeTownMap(grid, core);

      // 2. RIGHT TOP: Scaled 3D Town View (x=50, y=1, w=29, h=10)
      grid.box(SMALL_VIEWPORT.vpX, SMALL_VIEWPORT.vpY, SMALL_VIEWPORT.vpW, SMALL_VIEWPORT.vpH, {
        color: GLYPH_PALETTE.uiFrame,
        title: rawViewTitle.slice(0, SMALL_VIEWPORT.vpW - 6),
        titleColor: GLYPH_PALETTE.uiTitle,
      });
      renderTownFirstPerson3D(grid, core, SMALL_VIEWPORT);

      // 3. RIGHT MIDDLE: STATUS (x=50, y=11, w=29, h=7)
      renderStatusBox(grid, core);

      // 4. RIGHT BOTTOM: CHRONICLE (x=50, y=18, w=29, h=5)
      renderChronicleBox(grid, core);

      grid.text(
        1,
        23,
        '[W/S]WALK [A/D]TURN [ENT]ENTER/TALK [TAB]FULL MAP [V]LAYOUT [C]HAR [I]NV',
        GLYPH_PALETTE.uiDim
      );
      grid.text(1, 24, `${TOWN_MAP_LEGEND}  [ESC] DOS`, GLYPH_PALETTE.item);
      return;
    }

    // === VIEW MAIN (Classic Layout) ===
    grid.box(VP_X, VP_Y, VP_W, VP_H, {
      color: GLYPH_PALETTE.uiFrame,
      title: rawViewTitle,
      titleColor: GLYPH_PALETTE.uiTitle,
    });
    renderTownFirstPerson3D(grid, core, LARGE_VIEWPORT);
    renderTownMapBox(grid, core);
    renderStatusBox(grid, core);
    renderChronicleBox(grid, core);
    grid.text(
      1,
      23,
      '[W/S]WALK [A/D]TURN [ENT]ENTER/TALK [TAB]FULL MAP [V]LAYOUT [C]HAR [I]NV',
      GLYPH_PALETTE.uiDim
    );
    grid.text(1, 24, `${TOWN_MAP_LEGEND}  [ESC] DOS`, GLYPH_PALETTE.item);
    return;
  }

  // Inside Building (Guild / Inn) - Left: Building Art, Right: Menu
  grid.box(VP_X, VP_Y, VP_W, VP_H, {
    color: GLYPH_PALETTE.uiFrame,
    title: `TOWN: ${core.townLocation.toUpperCase()}`,
    titleColor: GLYPH_PALETTE.uiTitle,
  });
  const art = TOWN_ART[core.townLocation];
  art.forEach((line, i) => {
    grid.text(VP_X + 3, 4 + i, line.slice(0, 36), GLYPH_PALETTE.uiTitle);
  });
  grid.text(VP_X + 2, 16, '──────────────────────────────────────', GLYPH_PALETTE.uiDim);
  grid.text(
    VP_X + 2,
    17,
    `HERO: ${core.heroName} [${core.playerSymbol}]  LV:${core.level}`,
    GLYPH_PALETTE.uiTitle
  );
  grid.text(VP_X + 2, 18, `HP:${core.hp}/${core.maxHp}  EP:${core.ep}/${core.maxEp}`, GLYPH_PALETTE.uiText);
  grid.text(VP_X + 2, 19, `GOLD:${core.gold}G   BAG:${core.inventory.length}/${GAME2_CONFIG.inventoryCapacity}`, GLYPH_PALETTE.item);
  grid.text(VP_X + 2, 20, core.townNotice.slice(0, 38), GLYPH_PALETTE.uiTitle);

  if (core.townSubMode === 'guild') {
    renderGuildPanel(grid, core);
    grid.text(1, 23, '[UP/DN] QUEST  [ENTER] ACCEPT / TURN IN  [0/ESC] BACK TO SQUARE', GLYPH_PALETTE.uiDim);
    grid.text(1, 24, '[ESC] LEAVE GUILD', GLYPH_PALETTE.uiDim);
  } else if (core.townSubMode === 'inn') {
    renderInnPanel(grid, core);
    grid.text(1, 23, '[1-4] CHOICE  [UP/DN+ENT] SELECT  [V]LAYOUT  [0/ESC] LEAVE', GLYPH_PALETTE.uiDim);
    grid.text(1, 24, '[ESC] STEP BACK INTO EMBERFALL SQUARE', GLYPH_PALETTE.uiDim);
  }
}

function getTownGuildQuestMarker(core: CryptOfEchoes2Core): '?' | '!' | null {
  const quests = core.getAllGuildQuests();
  if (quests.some((q) => q.kind === 'turnin')) return '?';
  if (quests.some((q) => q.kind === 'available')) return '!';
  return null;
}

function renderTownMapBox(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(PANEL_X, 1, PANEL_W, 10, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'TOWN MAP',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const viewCols = 15;
  const viewRows = 7;
  const startX = Math.max(
    0,
    Math.min(TOWN_MAP_WIDTH - viewCols, core.townPos.x - Math.floor(viewCols / 2))
  );
  const startY = Math.max(
    0,
    Math.min(TOWN_MAP_HEIGHT - viewRows, core.townPos.y - Math.floor(viewRows / 2))
  );
  const gx0 = PANEL_X + 2;
  const gy0 = 2;
  const facingGlyph = ['^', '>', 'v', '<'][core.townPos.facing]!;
  const frontX = core.townPos.x + DX[core.townPos.facing]!;
  const frontY = core.townPos.y + DY[core.townPos.facing]!;
  const pColor = getPlayerColorSwatch(core.playerColorId).hex;
  const guildMarker = getTownGuildQuestMarker(core);

  for (let vy = 0; vy < viewRows; vy++) {
    const my = startY + vy;
    if (my >= TOWN_MAP_HEIGHT) break;
    for (let vx = 0; vx < viewCols; vx++) {
      const mx = startX + vx;
      if (mx >= TOWN_MAP_WIDTH) break;
      const gx = gx0 + vx * 2;
      const gy = gy0 + vy;

      if (mx === core.townPos.x && my === core.townPos.y) {
        grid.put(gx, gy, core.playerSymbol, pColor);
        continue;
      }
      const cell = TOWN_MAP_ROWS[my]![mx]!;
      if (guildMarker && mx === 5 && my === 7) {
        grid.put(gx, gy, guildMarker, guildMarker === '?' ? '#55ffff' : '#ffff55');
        continue;
      }
      const npc = TOWN_NPCS.find((n) => n.x === mx && n.y === my);
      if (npc) {
        grid.put(gx, gy, 'n', '#ffff55');
        continue;
      }
      if (mx === frontX && my === frontY && cell === '.') {
        grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
        continue;
      }

      if (cell === '#') grid.put(gx, gy, '█', '#aa5500');
      else if (cell === 'B' || cell === 'A' || cell === 'G' || cell === 'I') {
        grid.put(gx, gy, cell, '#ffff55');
      } else if (cell === '^' || cell === 'P' || cell === '(' || cell === ')') {
        grid.put(gx, gy, cell, '#55ffff');
      } else {
        grid.put(gx, gy, '.', GLYPH_PALETTE.floor);
      }
    }
  }

  grid.text(PANEL_X + 2, 9, 'B:Sm A:Al G:Gd I:In ^:Gt P:Pad', GLYPH_PALETTE.uiDim);
}

export function renderLargeTownMap(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(1, 1, 48, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'TOWN MAP: EMBERFALL',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  // 1 tile = 1 character: 28x13 town fits completely without scrolling
  const gx0 = 1 + Math.floor((48 - TOWN_MAP_WIDTH) / 2);
  const gy0 = 2 + Math.floor((17 - TOWN_MAP_HEIGHT) / 2);
  const facingGlyph = ['^', '>', 'v', '<'][core.townPos.facing]!;
  const frontX = core.townPos.x + DX[core.townPos.facing]!;
  const frontY = core.townPos.y + DY[core.townPos.facing]!;
  const pColor = getPlayerColorSwatch(core.playerColorId).hex;
  const guildMarker = getTownGuildQuestMarker(core);

  for (let my = 0; my < TOWN_MAP_HEIGHT; my++) {
    for (let mx = 0; mx < TOWN_MAP_WIDTH; mx++) {
      const gx = gx0 + mx;
      const gy = gy0 + my;

      if (mx === core.townPos.x && my === core.townPos.y) {
        grid.put(gx, gy, core.playerSymbol, pColor);
        continue;
      }
      const cell = TOWN_MAP_ROWS[my]![mx]!;
      if (guildMarker && mx === 5 && my === 7) {
        grid.put(gx, gy, guildMarker, guildMarker === '?' ? '#55ffff' : '#ffff55');
        continue;
      }
      const npc = TOWN_NPCS.find((n) => n.x === mx && n.y === my);
      if (npc) {
        grid.put(gx, gy, 'n', '#ffff55');
        continue;
      }
      if (mx === frontX && my === frontY && cell === '.') {
        grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
        continue;
      }

      if (cell === '#') grid.put(gx, gy, '█', '#aa5500');
      else if (cell === 'B' || cell === 'A' || cell === 'G' || cell === 'I') {
        grid.put(gx, gy, cell, '#ffff55');
      } else if (cell === '^' || cell === 'P' || cell === '(' || cell === ')') {
        grid.put(gx, gy, cell, '#55ffff');
      } else {
        grid.put(gx, gy, '.', GLYPH_PALETTE.floor);
      }
    }
  }

  grid.text(3, 19, '────────────────────────────────────────────', GLYPH_PALETTE.uiDim);
  grid.text(
    3,
    20,
    `EMBERFALL SQUARE  POS:(${core.townPos.x},${core.townPos.y})  ()FTN  G:GUILD`.slice(0, 44),
    GLYPH_PALETTE.uiTitle
  );

  // One-row color-coded legend inside x=3..46 (43 chars total)
  const legendSegments: Array<[string, CellColor]> = [
    ['█', '#aa5500'],
    ['WALL  ', GLYPH_PALETTE.uiDim],
    ['BAGI', '#ffff55'],
    [':SHOP  ', GLYPH_PALETTE.uiDim],
    ['^', GLYPH_PALETTE.stairs],
    ['GATE  ', GLYPH_PALETTE.uiDim],
    ['P', GLYPH_PALETTE.stairs],
    [':PAD  ', GLYPH_PALETTE.uiDim],
    ['n', '#ffff55'],
    ['NPC  ', GLYPH_PALETTE.uiDim],
    ['!?', '#ffff55'],
    ['QST', GLYPH_PALETTE.uiDim],
  ];
  let lx = 3;
  for (const [seg, col] of legendSegments) {
    if (lx + seg.length > 47) break;
    grid.text(lx, 21, seg, col);
    lx += seg.length;
  }
}

function renderInnPanel(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(PANEL_X, 1, PANEL_W, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'THE HEARTH INN',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const fee = GAME2_CONFIG.innFeeFor(core.level);
  const layoutLabel = core.layoutMode === 'mapMain' ? 'MAP MAIN' : 'VIEW MAIN';
  const options = [
    `1. REST & SAVE (${fee}G)`,
    '2. RENAME / RESTYLE HERO',
    `3. LAYOUT: ${layoutLabel} [V]`,
    '4. LEAVE INN [0 / ESC]',
  ];

  options.forEach((lbl, idx) => {
    const sel = idx === core.innCursor;
    grid.text(
      PANEL_X + 2,
      3 + idx * 2,
      (sel ? '> ' : '  ') + lbl.slice(0, 30),
      sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle
    );
  });

  grid.text(PANEL_X + 2, 12, '───────────────────────────────', GLYPH_PALETTE.uiDim);
  grid.text(PANEL_X + 2, 14, `HERO  : ${core.heroName} [${core.playerSymbol}]`, GLYPH_PALETTE.uiText);
  grid.text(PANEL_X + 2, 15, `HP/EP : ${core.hp}/${core.maxHp}  ${core.ep}/${core.maxEp}`, GLYPH_PALETTE.uiText);
  grid.text(PANEL_X + 2, 16, `GOLD  : ${core.gold}G`, GLYPH_PALETTE.item);
  grid.text(PANEL_X + 2, 18, core.townNotice.slice(0, 31), GLYPH_PALETTE.uiTitle);
}

function renderShopPanel(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const title = core.townSubMode === 'blacksmith' ? 'BLACKSMITH' : 'ALCHEMIST';
  grid.box(PANEL_X, 1, PANEL_W, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: `${title} [${core.shopMode.toUpperCase()}]`,
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(
    PANEL_X + 2,
    2,
    '[L/R/TAB] BUY/SELL  [0/ESC] BACK',
    GLYPH_PALETTE.uiDim
  );

  if (core.shopMode === 'buy') {
    const visibleRows = 16;
    const start = Math.max(0, Math.min(core.shopStock.length - visibleRows, core.shopCursor - 6));
    for (let i = 0; i < visibleRows && start + i < core.shopStock.length; i++) {
      const idx = start + i;
      const entry = core.shopStock[idx]!;
      const sel = idx === core.shopCursor;
      const statStr =
        entry.item.kind === 'gear'
          ? entry.item.atkBonus > 0
            ? `+${entry.item.atkBonus}A`
            : `+${entry.item.defBonus}D`
          : entry.item.kind === 'potion'
            ? `+${entry.item.power}${entry.item.restoresEp ? 'EP' : 'HP'}`
            : 'TRK';
      const line = `${entry.item.name.slice(0, 17).padEnd(17, ' ')} ${statStr.padEnd(5, ' ')} ${String(entry.price).padStart(4, ' ')}G`;
      grid.text(
        PANEL_X + 2,
        4 + i,
        (sel ? '>' : ' ') + line,
        sel ? GLYPH_PALETTE.uiHighlight : core.gold >= entry.price ? GLYPH_PALETTE.uiText : GLYPH_PALETTE.uiDim
      );
    }
  } else {
    if (core.inventory.length === 0) {
      grid.text(PANEL_X + 2, 6, 'Bag is empty.', GLYPH_PALETTE.uiDim);
    } else {
      const visibleRows = 16;
      const start = Math.max(0, Math.min(core.inventory.length - visibleRows, core.shopCursor - 6));
      for (let i = 0; i < visibleRows && start + i < core.inventory.length; i++) {
        const idx = start + i;
        const item = core.inventory[idx]!;
        const sel = idx === core.shopCursor;
        const val = getItemSellValue(item);
        const line = `${item.name.slice(0, 22).padEnd(22, ' ')} +${String(val).padStart(4, ' ')}G`;
        grid.text(
          PANEL_X + 2,
          4 + i,
          (sel ? '>' : ' ') + line,
          sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText
        );
      }
    }
  }
}

function renderGuildPanel(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(PANEL_X, 1, PANEL_W, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'ADVENTURERS GUILD',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const list = core.getAllGuildQuests();
  grid.text(
    PANEL_X + 2,
    2,
    `ACTIVE:${core.activeQuests.length}/${GAME2_CONFIG.maxActiveQuests}  [ENT] ACT  [0/ESC] BACK`,
    GLYPH_PALETTE.uiDim
  );

  if (list.length === 0) {
    grid.text(PANEL_X + 2, 6, 'No quests available yet.', GLYPH_PALETTE.uiDim);
    grid.text(PANEL_X + 2, 8, 'Defeat map bosses or level up!', GLYPH_PALETTE.uiText);
    return;
  }

  const visibleRows = 12;
  const start = Math.max(0, Math.min(list.length - visibleRows, core.guildCursor - 5));
  for (let i = 0; i < visibleRows && start + i < list.length; i++) {
    const idx = start + i;
    const entry = list[idx]!;
    const sel = idx === core.guildCursor;
    const tag = entry.kind === 'turnin' ? '[?]' : entry.kind === 'available' ? '[!]' : '[ ]';
    const col: CellColor = sel
      ? GLYPH_PALETTE.uiHighlight
      : entry.kind === 'turnin'
        ? GLYPH_PALETTE.quest
        : entry.kind === 'available'
          ? GLYPH_PALETTE.item
          : GLYPH_PALETTE.uiText;
    grid.text(
      PANEL_X + 2,
      4 + i,
      `${sel ? '>' : ' '}${tag} ${entry.def.title.slice(0, 26)}`,
      col
    );
  }

  const chosen = list[core.guildCursor];
  if (chosen) {
    const mapCfg = MAPS_CONFIG.find((m) => m.id === chosen.def.mapId);
    grid.text(PANEL_X + 2, 17, '───────────────────────────────', GLYPH_PALETTE.uiDim);
    grid.text(PANEL_X + 2, 18, `MAP: ${mapCfg?.name ?? ''}`, GLYPH_PALETTE.uiTitle);
    const prog = chosen.rec ? `${chosen.rec.progress}/${chosen.def.targetCount}` : `0/${chosen.def.targetCount}`;
    grid.text(PANEL_X + 2, 19, `GOAL: ${chosen.def.targetName} (${prog})`, GLYPH_PALETTE.uiText);
    grid.text(
      PANEL_X + 2,
      20,
      `REWARD: ${chosen.def.rewardGold}G  ${chosen.def.rewardExp}EXP`,
      GLYPH_PALETTE.item
    );
  }
}
