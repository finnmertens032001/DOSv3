import { CharGrid, type CellColor } from '../../engine/grid';
import {
  GAME2_CONFIG,
  GLYPH_PALETTE,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  computeHudLayout,
  fitText,
  getPlayerColorSwatch,
  scrollText,
  type LayoutMode,
  type PanelRect,
} from './config';
import {
  MAPS_CONFIG,
  QUESTS_CONFIG,
  QUEST_KIND_LABELS,
  TOWN_ART,
  TOWN_BUILDINGS,
  TOWN_MAP_LEGEND,
  TOWN_NPCS,
  getItemSellValue,
  getQuestLevel,
  getTownBuildingAt,
} from './data';
import {
  EMBERFALL_REGION_HEIGHT,
  EMBERFALL_REGION_LEGEND_TEXT,
  EMBERFALL_REGION_ROWS,
  EMBERFALL_REGION_WIDTH,
  TOWN_ORIGIN_X,
  TOWN_ORIGIN_Y,
  getEntranceAtRegionPos,
  getOverworldZoneAt,
  getQuestHabitatInfo,
  getRegionTileStyle,
  isInsideEmberfallTown,
  isInsideTownWalls,
  isWalkable,
  townToRegionCoords,
} from './emberfallRegion';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import {
  renderSkillMenuOverlay,
  renderSkillTargetBanner,
  renderTopBar,
  renderWrappedLogBlock,
} from './renderer';
import { renderTownFirstPerson3D, VP_H, VP_W, VP_X, VP_Y } from './renderer3d';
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

export function getOverworldQuestMarker(
  core: CryptOfEchoes2Core,
  rx: number,
  ry: number,
  onlyQuestId?: string
): { glyph: string; color: CellColor } | null {
  for (const aq of core.activeQuests) {
    if (onlyQuestId && aq.questId !== onlyQuestId) continue;
    if (aq.completed) continue;
    const def = QUESTS_CONFIG.find((q) => q.id === aq.questId);
    if (!def || def.mapId !== 'emberfall_region') continue;

    // Explore quests: landmark entrances
    if (def.kind === 'explore') {
      const ent = getEntranceAtRegionPos(rx, ry);
      if (ent && (def.targetId === 'landmarks' || def.targetId === ent.id)) {
        return { glyph: '?', color: GLYPH_PALETTE.good };
      }
    }

    // Boss quests: unique boss location
    if (def.kind === 'boss') {
      const foe = core.overworldMonsterAt(rx, ry);
      if (foe && foe.def.id === def.targetId && !foe.dead && foe.hp > 0) {
        return { glyph: '?', color: GLYPH_PALETTE.good };
      }
    }

    // Collect herbs: wildflower patches in plains
    if (def.kind === 'collect') {
      if (def.targetId.includes('herb')) {
        const cell = EMBERFALL_REGION_ROWS[ry]?.[rx];
        if (cell === '*' && !isInsideTownWalls(rx, ry)) {
          return { glyph: '?', color: GLYPH_PALETTE.good };
        }
      }
      if (def.targetId.includes('candle')) {
        const cell = EMBERFALL_REGION_ROWS[ry]?.[rx];
        if (cell === '†' && rx >= 88 && rx <= 110 && ry >= 4 && ry <= 12) {
          return { glyph: '?', color: GLYPH_PALETTE.good };
        }
      }
      if (def.targetId.includes('pelt')) {
        const foe = core.overworldMonsterAt(rx, ry);
        if (foe && foe.def.id === 'wolf' && !foe.dead && foe.hp > 0) {
          return { glyph: '?', color: GLYPH_PALETTE.good };
        }
      }
    }

    // Kill quests: target monsters
    if (def.kind === 'kill') {
      const foe = core.overworldMonsterAt(rx, ry);
      if (foe && foe.def.id === def.targetId && !foe.dead && foe.hp > 0) {
        return { glyph: '?', color: GLYPH_PALETTE.good };
      }
    }
  }
  return null;
}

export function renderCharCreateScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const modeTitle =
    core.charCreateMode === 'restyle'
      ? 'HEARTH INN - RENAME & RESTYLE'
      : core.charCreateMode === 'migrate'
        ? 'HERO PROFILE SETUP (SAVE UPGRADE)'
        : 'NEW CHARACTER CREATION';

  renderTopBar(grid, `CRYPT OF ECHOES II - ${modeTitle}`, core, '[ESC] BACK');

  grid.box(2, 1, 76, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: fitText(modeTitle, 70, 'clip'),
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
    fitText(`CHOICE: ${swatch.name.padEnd(10, ' ')}  MONO CUE: ${swatch.lumTag}  VGA#${swatch.vgaIndex}`, 40, 'clip'),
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

  grid.text(52, 18, fitText(`SYMBOL=${previewSym}  TONE=${swatch.lumTag}`, 22, 'clip'), GLYPH_PALETTE.uiDim);

  grid.textCentered(
    23,
    fitText('[TAB/UP/DN] FIELD  [L/R] STYLE  [ENTER] NEXT/OK  [ESC] BACK', 78, 'clip'),
    GLYPH_PALETTE.uiDim
  );
  grid.textCentered(
    24,
    fitText('NOTE: SYMBOL SHAPE DISTINGUISHES YOU IN COLOR & MONOCHROME', 78, 'clip'),
    GLYPH_PALETTE.uiDim
  );
}

// ============================================================================
// [TAB] FULL-SCREEN EXPLORED MAP OVERLAY
// ============================================================================

export function renderFullMapOverlay(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const isTown = core.returnScreen === 'town';
  const isTower = core.currentMapConfig.id === 'tower_darkness';
  const title = isTown
    ? 'EMBERFALL TOWN - FULL MAP'
    : isTower
      ? `${core.currentMapConfig.name} - ${core.currentFloor}F - FULL MAP`
      : `${core.currentMapConfig.name} FL.${core.currentFloor} - FULL MAP (${core.currentRoomName})`;

  renderTopBar(grid, `CRYPT OF ECHOES II - ${title}`, core, '[TAB/ESC] BACK');

  grid.box(1, 1, 78, 23, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: isTown ? 'TOWN ATLAS' : 'EXPLORED FLOOR ATLAS',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const curQuest = core.getCurrentActiveQuest();
  const blink = Math.floor(core.clock * 3) % 2 === 0;

  if (isTown) {
    const { x: playerRX, y: playerRY } = townToRegionCoords(core.townPos.x, core.townPos.y);
    const mapW = 74;
    const mapH = 17;
    const startX = 3;
    const startY = 2;
    const facingGlyph = ['^', '>', 'v', '<'][core.townPos.facing]!;
    const dirNames = ['NORTH', 'EAST', 'SOUTH', 'WEST'] as const;

    const playerMX = Math.max(
      0,
      Math.min(mapW - 1, Math.floor((playerRX * mapW) / EMBERFALL_REGION_WIDTH))
    );
    const playerMY = Math.max(
      0,
      Math.min(mapH - 1, Math.floor((playerRY * mapH) / EMBERFALL_REGION_HEIGHT))
    );

    const curHabitat = curQuest ? getQuestHabitatInfo(core.overworldMonsters, curQuest.def) : null;
    const guildBld = TOWN_BUILDINGS.find((b) => b.id === 'guild');
    const guildRegion = guildBld
      ? townToRegionCoords(guildBld.doorPos.x, guildBld.doorPos.y)
      : { x: TOWN_ORIGIN_X + 16, y: TOWN_ORIGIN_Y + 9 };
    const guildPos = { rx: guildRegion.x, ry: guildRegion.y };
    const primaryHotspotPos = curQuest
      ? curQuest.record.completed
        ? guildPos
        : curHabitat?.primaryHotspot ?? null
      : null;
    const curHotspots = curQuest && !curQuest.record.completed && curHabitat ? curHabitat.hotspots : [];

    const priorityGlyph = (
      rx0: number,
      rx1: number,
      ry0: number,
      ry1: number
    ): { glyph: string; color: CellColor } => {
      let hasPrimaryHotspot = false;
      let hasCurHotspot = false;
      let hasCurQuestTarget = false;
      let hasOtherQuest = false;
      let hasEntrance: string | null = null;
      let hasBuilding: string | null = null;
      let hasGate = false;
      let hasBridge = false;
      let hasFoe: { awake: boolean } | null = null;
      let hasSign = false;
      let hasGrave = false;
      let hasWall = false;
      let hasRiver = false;
      let hasMoat = false;
      let hasRoad = false;
      let hasSnowMtn = false;
      let hasMtn = false;
      let hasPine = false;
      let hasOak = false;
      let hasDot = false;

      if (
        primaryHotspotPos &&
        primaryHotspotPos.rx >= rx0 &&
        primaryHotspotPos.rx < rx1 &&
        primaryHotspotPos.ry >= ry0 &&
        primaryHotspotPos.ry < ry1
      ) {
        hasPrimaryHotspot = true;
      }
      if (
        curHotspots.some(
          (hs) => hs.rx >= rx0 && hs.rx < rx1 && hs.ry >= ry0 && hs.ry < ry1
        )
      ) {
        hasCurHotspot = true;
      }

      for (let ry = ry0; ry < ry1; ry++) {
        const row = EMBERFALL_REGION_ROWS[ry]!;
        for (let rx = rx0; rx < rx1; rx++) {
          const ch = row[rx]!;
          if (curQuest && getOverworldQuestMarker(core, rx, ry, curQuest.def.id)) {
            hasCurQuestTarget = true;
          } else if (getOverworldQuestMarker(core, rx, ry)) {
            hasOtherQuest = true;
          }
          const foe = core.overworldMonsterAt(rx, ry);
          if (foe && (!hasFoe || foe.awake)) {
            hasFoe = { awake: foe.awake };
          }
          if (ch === 't' || ch === 'c' || ch === 'w') hasEntrance = ch;
          else if (ch === 'B' || ch === 'A' || ch === 'G' || ch === 'I' || ch === 'P') hasBuilding = ch;
          else if (ch === '^') hasGate = true;
          else if (ch === '=') hasBridge = true;
          else if (ch === 'T') hasSign = true;
          else if (ch === '†') hasGrave = true;
          else if (ch === '#' || ch === 'X') hasWall = true;
          else if (ch === '~') hasRiver = true;
          else if (ch === '≈') hasMoat = true;
          else if (ch === ':' || ch === '-') hasRoad = true;
          else if (ch === 'S' || ch === 's' || ch === 'a') hasSnowMtn = true;
          else if (ch === 'M' || ch === 'm' || ch === 'p' || ch === '/' || ch === '\\') hasMtn = true;
          else if (ch === '&') hasPine = true;
          else if (ch === '%') hasOak = true;
          else if (ch === '.' || ch === ',' || ch === '*' || ch === "'") hasDot = true;
        }
      }

      if (hasPrimaryHotspot) return { glyph: '?', color: blink ? 'inverseBright' : '#ffff55' };
      if (hasCurHotspot || hasCurQuestTarget) {
        return { glyph: '?', color: blink ? 'inverseBright' : GLYPH_PALETTE.good };
      }
      if (hasOtherQuest) return { glyph: '?', color: GLYPH_PALETTE.good };
      if (hasEntrance) return { glyph: '∩', color: '#ffff55' };
      if (hasBuilding) return { glyph: hasBuilding, color: hasBuilding === 'P' ? '#55ffff' : '#ffff55' };
      if (hasGate) return { glyph: '^', color: '#55ffff' };
      if (hasFoe) return { glyph: '!', color: hasFoe.awake ? '#ff5555' : '#aa5500' };
      if (hasBridge) return { glyph: '=', color: '#aa5500' };
      if (hasSign) return { glyph: 'T', color: '#ffff55' };
      if (hasGrave) return { glyph: '†', color: '#aaaaaa' };
      if (hasWall) return { glyph: '#', color: '#aaaaaa' };
      if (hasRiver) return { glyph: '~', color: '#55ffff' };
      if (hasMoat) return { glyph: '≈', color: '#5555ff' };
      if (hasRoad) return { glyph: ':', color: '#aa5500' };
      if (hasSnowMtn) return { glyph: '^', color: '#ffffff' };
      if (hasMtn) return { glyph: 'M', color: '#aaaaaa' };
      if (hasPine) return { glyph: '&', color: '#00aa00' };
      if (hasOak) return { glyph: '%', color: '#55ff55' };
      if (hasDot) return { glyph: '.', color: 'dim' };
      return { glyph: ' ', color: 'dim' };
    };

    for (let my = 0; my < mapH; my++) {
      const ry0 = Math.floor((my * EMBERFALL_REGION_HEIGHT) / mapH);
      const ry1 = Math.max(ry0 + 1, Math.floor(((my + 1) * EMBERFALL_REGION_HEIGHT) / mapH));
      for (let mx = 0; mx < mapW; mx++) {
        const rx0 = Math.floor((mx * EMBERFALL_REGION_WIDTH) / mapW);
        const rx1 = Math.max(rx0 + 1, Math.floor(((mx + 1) * EMBERFALL_REGION_WIDTH) / mapW));
        const { glyph, color } = priorityGlyph(rx0, rx1, ry0, ry1);
        grid.put(startX + mx, startY + my, glyph, color);
      }
    }

    // High-visibility player indicator + directional heading arrow
    const playerGX = startX + playerMX;
    const playerGY = startY + playerMY;
    const dirDX = DX[core.townPos.facing]!;
    const dirDY = DY[core.townPos.facing]!;
    const arrowMX = Math.max(0, Math.min(mapW - 1, playerMX + dirDX));
    const arrowMY = Math.max(0, Math.min(mapH - 1, playerMY + dirDY));
    if (arrowMX !== playerMX || arrowMY !== playerMY) {
      grid.put(startX + arrowMX, startY + arrowMY, facingGlyph, blink ? '#ffffff' : '#ffff55');
    }
    grid.put(playerGX, playerGY, core.playerSymbol, blink ? 'inverseBright' : core.playerColorHex);

    if (curQuest && curHabitat) {
      const qStatus = curQuest.record.completed
        ? 'READY! TURN IN AT GUILD [G]'
        : `${curQuest.record.progress}/${curQuest.def.targetCount} - ${curHabitat.shortLabel}`;
      const cycleTag = core.activeQuests.length > 1 ? ' [L/R]' : '';
      const qLine = scrollText(
        `QUEST: ${curQuest.def.title} (${qStatus})${cycleTag}`,
        72,
        core.clock
      );
      grid.put(3, 19, '?', blink ? 'inverseBright' : GLYPH_PALETTE.good);
      grid.text(5, 19, qLine, GLYPH_PALETTE.good);
    } else {
      grid.textCentered(
        19,
        fitText('QUEST: NONE (VISIT [G] GUILD IN EMBERFALL TO ACCEPT)', 74, 'clip'),
        GLYPH_PALETTE.uiDim,
        1,
        78
      );
    }

    const inTown = isInsideEmberfallTown(core.townPos.x, core.townPos.y);
    const zoneLabel = inTown
      ? 'EMBERFALL TOWN'
      : getOverworldZoneAt(playerRX, playerRY).replace('_', ' ').toUpperCase();
    const posBanner = `YOU:${core.playerSymbol}${facingGlyph} POS:(${String(playerRX).padStart(3, '0')},${String(playerRY).padStart(3, '0')}) HEAD:${dirNames[core.townPos.facing]} ZONE:${zoneLabel}`;
    grid.textCentered(20, scrollText(posBanner, 74, core.clock), GLYPH_PALETTE.uiTitle, 1, 78);
    grid.textCentered(21, fitText(TOWN_MAP_LEGEND, 74, 'clip'), GLYPH_PALETTE.item, 1, 78);
    grid.textCentered(22, fitText(`?=QUEST(BLINK)  !FOE  ${EMBERFALL_REGION_LEGEND_TEXT}`, 74, 'clip'), GLYPH_PALETTE.uiDim, 1, 78);
  } else if (core.activeFloor) {
    const fl = core.activeFloor;
    const facingGlyph = ['^', '>', 'v', '<'][core.playerPos.facing]!;
    const frontX = core.playerPos.x + DX[core.playerPos.facing]!;
    const frontY = core.playerPos.y + DY[core.playerPos.facing]!;
    const questMatchesMap = Boolean(curQuest && curQuest.def.mapId === core.currentMapConfig.id);
    const hasTargetOnFloor =
      questMatchesMap &&
      curQuest !== null &&
      !curQuest.record.completed &&
      ((curQuest.def.kind === 'kill' &&
        fl.monsters.some((m) => !m.dead && m.hp > 0 && m.def.id === curQuest.def.targetId)) ||
        (curQuest.def.kind === 'boss' && fl.monsters.some((m) => !m.dead && m.hp > 0 && m.isBoss)) ||
        (curQuest.def.kind === 'collect' && fl.tiles.some((row) => row.includes('?'))));

    for (let y = 0; y < fl.height; y++) {
      for (let x = 0; x < fl.width; x++) {
        const gx = 3 + x * 2;
        const gy = 2 + y;
        if (x === core.playerPos.x && y === core.playerPos.y) {
          grid.put(gx, gy, core.playerSymbol, blink ? 'inverseBright' : core.playerColorHex);
          continue;
        }
        if (!fl.visited[y]![x]) continue;

        const curRid = fl.roomIdGrid[core.playerPos.y]?.[core.playerPos.x] ?? -1;
        const tileRid = fl.roomIdGrid[y]?.[x] ?? -1;
        const room = curRid >= 0 ? fl.rooms[curRid] : undefined;
        const inSight =
          (curRid >= 0 && tileRid === curRid) ||
          (room !== undefined &&
            x >= room.x - 1 &&
            x <= room.x + room.w &&
            y >= room.y - 1 &&
            y <= room.y + room.h) ||
          Math.abs(x - core.playerPos.x) + Math.abs(y - core.playerPos.y) <= 2;

        const foe = core.monsterAt(x, y);
        if (foe) {
          const isQuestFoe =
            questMatchesMap &&
            curQuest !== null &&
            !curQuest.record.completed &&
            ((curQuest.def.kind === 'kill' && foe.def.id === curQuest.def.targetId) ||
              (curQuest.def.kind === 'boss' && foe.isBoss));
          if (isQuestFoe) {
            grid.put(
              gx,
              gy,
              blink ? '?' : foe.isBoss ? 'B' : '!',
              blink ? 'inverseBright' : foe.isBoss ? GLYPH_PALETTE.boss : GLYPH_PALETTE.good
            );
          } else {
            grid.put(
              gx,
              gy,
              foe.isBoss ? 'B' : '!',
              foe.isBoss ? GLYPH_PALETTE.boss : inSight ? '#ff5555' : '#aa5500'
            );
          }
          continue;
        }

        const cell = fl.tiles[y]![x]!;
        if (x === frontX && y === frontY && cell !== '#') {
          grid.put(gx, gy, facingGlyph, blink ? '#ffffff' : '#ffff55');
          continue;
        }

        if (cell === '#') grid.put(gx, gy, '█', inSight ? '#aaaaaa' : GLYPH_PALETTE.wallFar);
        else if (cell === 'D') {
          grid.put(gx, gy, '+', core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.lockedDoor);
        } else if (cell === '+') grid.put(gx, gy, '+', '#ffff55');
        else if (cell === '>') {
          const blinkStair =
            questMatchesMap &&
            curQuest !== null &&
            !curQuest.record.completed &&
            !hasTargetOnFloor &&
            core.currentFloor < GAME2_CONFIG.floorsPerMap;
          grid.put(
            gx,
            gy,
            '>',
            blinkStair
              ? blink
                ? 'inverseBright'
                : GLYPH_PALETTE.good
              : isTower
                ? '#ffff55'
                : GLYPH_PALETTE.stairs
          );
        } else if (cell === '<') {
          const blinkExit = questMatchesMap && curQuest?.record.completed && core.currentFloor === 1;
          grid.put(
            gx,
            gy,
            '<',
            blinkExit ? (blink ? 'inverseBright' : GLYPH_PALETTE.good) : GLYPH_PALETTE.stairs
          );
        } else if (cell === 'K') grid.put(gx, gy, 'k', GLYPH_PALETTE.item);
        else if (cell === 'C') grid.put(gx, gy, 'c', GLYPH_PALETTE.item);
        else if (cell === 'o') grid.put(gx, gy, 'o', GLYPH_PALETTE.item);
        else if (cell === '?') {
          grid.put(
            gx,
            gy,
            '?',
            questMatchesMap ? (blink ? 'inverseBright' : GLYPH_PALETTE.good) : GLYPH_PALETTE.good
          );
        } else grid.put(gx, gy, '.', inSight ? GLYPH_PALETTE.wallFar : GLYPH_PALETTE.floor);
      }
    }

    // Compact legend sidebar inside x=62..77
    grid.text(62, 3, 'LEGEND:', GLYPH_PALETTE.uiTitle);
    grid.put(62, 5, core.playerSymbol, core.playerColorHex);
    grid.text(64, 5, 'YOU', GLYPH_PALETTE.uiText);
    grid.text(62, 6, '^>v< FACING', GLYPH_PALETTE.uiText);
    grid.text(62, 7, '█  WALL', GLYPH_PALETTE.wallMid);
    grid.text(62, 8, '+  DOOR', '#ffff55');
    grid.text(62, 9, '+  LOCKED', GLYPH_PALETTE.lockedDoor);
    grid.text(62, 10, isTower ? '>  UP STAIR' : '>  EXIT DN', isTower ? '#ffff55' : GLYPH_PALETTE.stairs);
    grid.text(62, 11, isTower ? '<  DN STAIR' : '<  UP STAIR', GLYPH_PALETTE.stairs);
    grid.text(62, 12, 'k  KEY', GLYPH_PALETTE.item);
    grid.text(62, 13, 'c  CHEST', GLYPH_PALETTE.item);
    grid.text(62, 14, 'o  TRINKET', GLYPH_PALETTE.item);
    grid.text(62, 15, '!  MONSTER', GLYPH_PALETTE.monster);
    grid.text(62, 16, 'B  BOSS', GLYPH_PALETTE.boss);
    grid.text(
      62,
      17,
      core.floorHasKey ? 'KEY: HELD' : 'KEY: NONE',
      core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiDim
    );
    if (curQuest) {
      grid.put(62, 19, '?', blink ? 'inverseBright' : GLYPH_PALETTE.good);
      grid.text(64, 19, 'QUEST:', GLYPH_PALETTE.good);
      grid.text(62, 20, scrollText(curQuest.def.title, 16, core.clock), GLYPH_PALETTE.uiTitle);
      const qSub = curQuest.record.completed
        ? 'READY! GUILD'
        : `${curQuest.record.progress}/${curQuest.def.targetCount} ${curQuest.def.targetName}`;
      grid.text(
        62,
        21,
        scrollText(qSub, 16, core.clock),
        curQuest.record.completed ? GLYPH_PALETTE.good : GLYPH_PALETTE.uiText
      );
      if (core.activeQuests.length > 1) {
        grid.text(62, 22, '[L/R] CYCLE QST', GLYPH_PALETTE.uiDim);
      }
    }
  }

  grid.textCentered(24, fitText('[TAB / ESC / ENTER] RETURN', 78, 'clip'), GLYPH_PALETTE.uiHighlight);
}

// ============================================================================
// WALKABLE EMBERFALL TOWN SCREEN (SAME 4-PANEL LAYOUT)
// ============================================================================

export function renderTownScreen(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  renderStatusBox: (grid: CharGrid, core: CryptOfEchoes2Core, rect?: PanelRect) => void,
  renderChronicleBox: (grid: CharGrid, core: CryptOfEchoes2Core, rect?: PanelRect) => void,
  renderSkillHotbar?: (grid: CharGrid, core: CryptOfEchoes2Core, rect: PanelRect) => void,
  renderResourceBarsRow?: (grid: CharGrid, core: CryptOfEchoes2Core, y: number, x: number, w: number) => void,
  renderQuestJournalBox?: (grid: CharGrid, core: CryptOfEchoes2Core, rect: PanelRect) => void
): void {
  renderTopBar(
    grid,
    'CRYPT OF ECHOES II - EMBERFALL TOWN',
    core,
    core.townSubMode === 'menu' ? '[ESC] MENU' : '[ESC] BACK'
  );

  // Shops show ASCII shop + live COMPARE box on Left, Buy/Sell stock on Right
  if (core.townSubMode === 'blacksmith' || core.townSubMode === 'alchemist') {
    renderShopCompareLeft(grid, core);
    renderShopPanel(grid, core);
    grid.text(
      1,
      23,
      fitText('[UP/DN] ITEM  [L/R/TAB] BUY/SELL  [ENT] TRADE  [L] SELL  [ESC] BACK', 78, 'clip'),
      GLYPH_PALETTE.uiDim
    );
    grid.text(1, 24, fitText(`GOLD: ${core.gold}G   [ESC] RETURN TO EMBERFALL PLAZA`, 78, 'clip'), GLYPH_PALETTE.item);
    return;
  }

  const compass = ['N', 'E', 'S', 'W'][core.townPos.facing]!;
  if (core.townSubMode === 'menu') {
    const layout = computeHudLayout(grid.cols, grid.rows, core.layoutMode);
    const inTown = isInsideEmberfallTown(core.townPos.x, core.townPos.y);
    grid.box(layout.view3d.x, layout.view3d.y, layout.view3d.w, layout.view3d.h, {
      color: GLYPH_PALETTE.uiFrame,
      title: fitText(
        `${inTown ? 'EMBERFALL PLAZA' : 'EMBERFALL REGION'} [${compass}]`,
        Math.max(8, layout.view3d.w - 4),
        'clip'
      ),
      titleColor: GLYPH_PALETTE.uiTitle,
    });
    renderTownFirstPerson3D(grid, core, layout.view3d);
    renderTownMapBox(grid, core, layout.map, layout.mode);
    if (layout.mode === 'mapMain') {
      if (renderSkillHotbar) renderSkillHotbar(grid, core, layout.skills);
      if (renderResourceBarsRow) renderResourceBarsRow(grid, core, layout.barsY, 1, 51);
      if (renderQuestJournalBox) renderQuestJournalBox(grid, core, layout.questJournal);
    }
    renderChronicleBox(grid, core, layout.chronicle);
    renderStatusBox(grid, core, layout.status);

    const viewBtn = layout.mode === 'mapMain' ? '[V] VIEW' : '[V] MAP';
    grid.textCentered(
      layout.footerY,
      fitText(`[TAB] MAP  ${viewBtn}  [C] CHAR  [I] INV  [S] SKL  [H] HELP`, 78, 'clip'),
      GLYPH_PALETTE.uiDim
    );



    if (core.regionEntrancePrompt) {
      const boxW = 46;
      const boxH = 7;
      const bx = Math.floor((grid.cols - boxW) / 2);
      const by = Math.floor((grid.rows - boxH) / 2);
      grid.box(bx, by, boxW, boxH, {
        color: GLYPH_PALETTE.uiTitle,
        double: true,
        fill: ' ',
        title: fitText(core.regionEntrancePrompt.entrance.title, boxW - 4, 'clip'),
        titleColor: GLYPH_PALETTE.item,
      });
      grid.textCentered(
        by + 2,
        fitText(core.regionEntrancePrompt.entrance.prompt, boxW - 4, 'clip'),
        GLYPH_PALETTE.uiTitle,
        bx,
        boxW
      );
      grid.textCentered(
        by + 4,
        fitText('[Y / ENTER] ENTER      [N / ESC] STAY', boxW - 4, 'clip'),
        GLYPH_PALETTE.uiHighlight,
        bx,
        boxW
      );
    } else if (core.skillTargetState) {
      renderSkillTargetBanner(grid, core);
    } else if (core.skillMenuOpen) {
      renderSkillMenuOverlay(grid, core);
    }
    return;
  }

  // Interior Building View (Guild / Inn) keeps wide side-by-side modal panels
  grid.box(VP_X, VP_Y, VP_W, VP_H, {
    color: GLYPH_PALETTE.uiFrame,
    title: fitText(`TOWN: ${core.townLocation.toUpperCase()}`, VP_W - 4, 'clip'),
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const art = TOWN_ART[core.townLocation];
  art.forEach((line, i) => {
    grid.text(VP_X + 3, 4 + i, fitText(line, 36, 'clip'), GLYPH_PALETTE.uiTitle);
  });
  grid.text(VP_X + 2, 16, '─'.repeat(38), GLYPH_PALETTE.uiDim);
  grid.text(
    VP_X + 2,
    17,
    scrollText(`HERO: ${core.heroName} [${core.playerSymbol}]  LV:${core.level}`, 38, core.clock),
    GLYPH_PALETTE.uiTitle
  );
  grid.text(VP_X + 2, 18, fitText(`HP:${core.hp}/${core.maxHp}  EP:${core.ep}/${core.maxEp}`, 38, 'clip'), GLYPH_PALETTE.uiText);
  grid.text(VP_X + 2, 19, fitText(`GOLD:${core.gold}G   BAG:${core.inventory.length}/${core.maxInventoryCapacity}`, 38, 'clip'), GLYPH_PALETTE.item);
  renderWrappedLogBlock(grid, [core.townNotice], VP_X + 2, 20, 38, 2, '#ffffff');

  if (core.townSubMode === 'guild') {
    renderGuildPanel(grid, core);
    grid.text(1, 23, fitText('[UP/DN] QUEST  [L/R/TAB] CAT  [ENTER] ACCEPT/CLAIM  [ESC] BACK', 78, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(1, 24, fitText('[ESC] LEAVE GUILD', 78, 'clip'), GLYPH_PALETTE.uiDim);
  } else {
    renderInnPanel(grid, core);
    grid.text(1, 23, fitText('[UP/DN] CHOICE  [ENTER] SELECT  [ESC] BACK', 78, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(1, 24, fitText('[ESC] STEP BACK INTO EMBERFALL SQUARE', 78, 'clip'), GLYPH_PALETTE.uiDim);
  }
}

function renderTownMapBox(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  rect: PanelRect,
  mode: LayoutMode
): void {
  const isMain = mode === 'mapMain';
  const inTown = isInsideEmberfallTown(core.townPos.x, core.townPos.y);
  grid.box(rect.x, rect.y, rect.w, rect.h, {
    color: GLYPH_PALETTE.uiFrame,
    title: fitText(isMain ? (inTown ? 'EMBERFALL TOWN MAP' : 'EMBERFALL REGION') : 'TOWN MAP', Math.max(8, rect.w - 4), 'clip'),
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const innerW = rect.w - 2;
  const innerH = rect.h - 2;
  const hasRichFooter = isMain && rect.h >= 10;
  const footerRows = hasRichFooter ? 2 : 1;
  const mapRowsAvail = Math.max(3, innerH - footerRows);
  const maxTileCols = Math.max(5, Math.floor((innerW - 1) / 2));

  const viewCols = isMain ? Math.min(EMBERFALL_REGION_WIDTH, maxTileCols) : Math.min(maxTileCols, 15);
  const viewRows = Math.min(EMBERFALL_REGION_HEIGHT, mapRowsAvail);

  const { x: playerRX, y: playerRY } = townToRegionCoords(core.townPos.x, core.townPos.y);
  const startRX = Math.max(
    0,
    Math.min(EMBERFALL_REGION_WIDTH - viewCols, playerRX - Math.floor(viewCols / 2))
  );
  const startRY = Math.max(
    0,
    Math.min(EMBERFALL_REGION_HEIGHT - viewRows, playerRY - Math.floor(viewRows / 2))
  );

  const usedGridW = viewCols * 2 - 1;
  const gx0 = isMain ? rect.x + 1 + Math.floor((innerW - usedGridW) / 2) : rect.x + 2;
  const gy0 = rect.y + 1;

  const facingGlyph = ['^', '>', 'v', '<'][core.townPos.facing]!;
  const frontRX = playerRX + DX[core.townPos.facing]!;
  const frontRY = playerRY + DY[core.townPos.facing]!;
  const pColor = getPlayerColorSwatch(core.playerColorId).hex;
  let drewFacing = false;
  let playerGX = gx0;
  let playerGY = gy0;

  const isWoodHouseWall = (tx: number, ty: number, ch: string): boolean => {
    if (ch !== '#' || !isInsideEmberfallTown(tx, ty)) return false;
    const bld = getTownBuildingAt(tx, ty);
    return Boolean(bld && bld.id !== 'gate');
  };

  const guildQuests = core.getAllGuildQuests('all');
  const hasTurnIn = guildQuests.some((q) => q.kind === 'turnin');
  const hasAvailable = guildQuests.some((q) => q.kind === 'available');

  for (let vy = 0; vy < viewRows; vy++) {
    const ry = startRY + vy;
    if (ry >= EMBERFALL_REGION_HEIGHT) break;
    const ty = ry - TOWN_ORIGIN_Y;
    for (let vx = 0; vx < viewCols; vx++) {
      const rx = startRX + vx;
      if (rx >= EMBERFALL_REGION_WIDTH) break;
      const tx = rx - TOWN_ORIGIN_X;
      const gx = gx0 + vx * 2;
      const gy = gy0 + vy;

      if (rx === playerRX && ry === playerRY) {
        playerGX = gx;
        playerGY = gy;
        grid.put(gx, gy, core.playerSymbol, pColor);
        continue;
      }
      const npc = TOWN_NPCS.find((n) => n.x === tx && n.y === ty);
      if (npc) {
        grid.put(gx, gy, 'n', '#ffff55');
        continue;
      }
      const qMarker = getOverworldQuestMarker(core, rx, ry);
      const foe = core.overworldMonsterAt(rx, ry);
      if (foe) {
        const isTarget =
          core.skillTargetState?.targets[core.skillTargetState.cursor]?.uid === foe.uid;
        grid.put(
          gx,
          gy,
          foe.def.shortGlyph,
          isTarget ? 'inverseBright' : foe.awake ? '#ff5555' : '#aa5500'
        );
        if (qMarker && gx + 1 < rect.x + rect.w - 1) {
          grid.put(gx + 1, gy, '?', GLYPH_PALETTE.good);
        } else if (foe.awake && gx + 1 < rect.x + rect.w - 1) {
          grid.put(gx + 1, gy, '!', '#ffff55');
        }
        continue;
      }
      const cell = EMBERFALL_REGION_ROWS[ry]![rx]!;
      if (
        rx === frontRX &&
        ry === frontRY &&
        isWalkable(cell) &&
        cell !== 'B' &&
        cell !== 'A' &&
        cell !== 'G' &&
        cell !== 'I' &&
        cell !== 't' &&
        cell !== 'c' &&
        cell !== 'w'
      ) {
        grid.put(gx, gy, facingGlyph, GLYPH_PALETTE.uiTitle);
        drewFacing = true;
        continue;
      }

      if (
        qMarker &&
        (cell === 't' || cell === 'c' || cell === 'w' || cell === '*' || cell === '†')
      ) {
        grid.put(gx, gy, '?', GLYPH_PALETTE.good);
        continue;
      }

      const style = getRegionTileStyle(cell);
      if (cell === 'G') {
        grid.put(gx, gy, style.glyph, hasTurnIn ? GLYPH_PALETTE.good : hasAvailable ? '#ffff55' : style.color);
      } else if (isWoodHouseWall(tx, ty, cell)) {
        grid.put(gx, gy, '#', '#aa5500');
      } else if (cell === '.' && isInsideEmberfallTown(tx, ty)) {
        const nearHero = Math.abs(rx - playerRX) + Math.abs(ry - playerRY) <= 3;
        grid.put(gx, gy, style.glyph, nearHero ? '#aaaaaa' : GLYPH_PALETTE.wallFar);
      } else {
        grid.put(gx, gy, style.glyph, style.color);
      }
    }
  }
  if (!drewFacing) {
    const preferLeft = core.townPos.facing === 3;
    const arrowGX = preferLeft
      ? playerGX - 1 > rect.x
        ? playerGX - 1
        : playerGX + 1
      : playerGX + 1 < rect.x + rect.w - 1
        ? playerGX + 1
        : playerGX - 1;
    grid.put(arrowGX, playerGY, facingGlyph, GLYPH_PALETTE.uiTitle);
  }

  if (hasRichFooter) {
    const infoY = rect.y + rect.h - 3;
    const legendY = rect.y + rect.h - 2;
    const rowX = rect.x + 2;
    const maxRowW = Math.max(12, rect.w - 4);
    const pxStr = String(inTown ? core.townPos.x : playerRX).padStart(inTown ? 2 : 3, '0');
    const pyStr = String(inTown ? core.townPos.y : playerRY).padStart(inTown ? 2 : 3, '0');
    const dirStr = ['N', 'E', 'S', 'W'][core.townPos.facing]!;
    const questTag = hasTurnIn ? '[?]GUILD' : hasAvailable ? '[!]GUILD' : '';
    const areaLabel = inTown ? 'EMBERFALL SQUARE' : 'EMBERFALL REGION';
    const leftMeta = `POS:(${pxStr},${pyStr}) ${dirStr} ${areaLabel}`;
    const roomSpace = questTag ? Math.max(10, maxRowW - questTag.length - 1) : maxRowW;
    grid.text(rowX, infoY, fitText(leftMeta, roomSpace, 'clip'), GLYPH_PALETTE.uiText);
    if (questTag) {
      grid.text(
        rect.x + rect.w - 2 - questTag.length,
        infoY,
        questTag,
        hasTurnIn ? GLYPH_PALETTE.good : GLYPH_PALETTE.item
      );
    }
    const footerLegend = inTown
      ? 'B:Sm A:Al G:Gd I:In ^:Gt P:Pad n:NPC [TAB]'
      : `${EMBERFALL_REGION_LEGEND_TEXT} [TAB]`;
    grid.text(rowX, legendY, fitText(footerLegend, maxRowW, 'clip'), GLYPH_PALETTE.uiDim);
  } else {
    const questTag = hasTurnIn ? '[?]GUILD' : hasAvailable ? '[!]GUILD' : '';
    const footerLegend = inTown ? 'B:Sm A:Al G:Gd I:In ^:Gt P:Pad' : EMBERFALL_REGION_LEGEND_TEXT;
    const maxRowW = Math.max(10, rect.w - 4);
    const roomSpace = questTag ? Math.max(8, maxRowW - questTag.length - 1) : maxRowW;
    grid.text(
      rect.x + 2,
      rect.y + rect.h - 2,
      fitText(footerLegend, roomSpace, 'clip'),
      GLYPH_PALETTE.uiDim
    );
    if (questTag) {
      grid.text(
        rect.x + rect.w - 2 - questTag.length,
        rect.y + rect.h - 2,
        questTag,
        hasTurnIn ? GLYPH_PALETTE.good : GLYPH_PALETTE.item
      );
    }
  }
}

function renderInnPanel(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(PANEL_X, 1, PANEL_W, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: 'THE HEARTH INN',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  const fee = GAME2_CONFIG.innFeeFor(core.level);
  const options = [
    `REST & SAVE (${fee}G)`,
    'RENAME / RESTYLE HERO',
    'LEAVE INN [ESC]',
  ];

  options.forEach((lbl, idx) => {
    const sel = idx === core.innCursor;
    grid.text(
      PANEL_X + 2,
      4 + idx * 2,
      fitText((sel ? '> ' : '  ') + lbl, 31, 'clip'),
      sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiTitle
    );
  });

  grid.text(PANEL_X + 2, 12, '─'.repeat(31), GLYPH_PALETTE.uiDim);
  grid.text(PANEL_X + 2, 14, scrollText(`HERO  : ${core.heroName} [${core.playerSymbol}]`, 31, core.clock), GLYPH_PALETTE.uiText);
  grid.text(PANEL_X + 2, 15, fitText(`HP/EP : ${core.hp}/${core.maxHp}  ${core.ep}/${core.maxEp}`, 31, 'clip'), GLYPH_PALETTE.uiText);
  grid.text(PANEL_X + 2, 16, fitText(`GOLD  : ${core.gold}G`, 31, 'clip'), GLYPH_PALETTE.item);
  renderWrappedLogBlock(grid, [core.townNotice], PANEL_X + 2, 18, 31, 4, '#ffffff');
}

function renderShopPanel(grid: CharGrid, core: CryptOfEchoes2Core): void {
  const title = core.townSubMode === 'blacksmith' ? 'BLACKSMITH' : 'ALCHEMIST';
  grid.box(PANEL_X, 1, PANEL_W, 22, {
    color: GLYPH_PALETTE.uiFrame,
    title: fitText(`${title} [${core.shopMode.toUpperCase()}]`, PANEL_W - 4, 'clip'),
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  grid.text(
    PANEL_X + 2,
    2,
    fitText('[L/R/TAB] MODE  [ESC] BACK', 31, 'clip'),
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
      const itemName = scrollText(entry.item.name, 17, core.clock).padEnd(17, ' ');
      const line = `${itemName} ${statStr.padEnd(5, ' ')} ${String(entry.price).padStart(4, ' ')}G`;
      grid.text(
        PANEL_X + 2,
        4 + i,
        fitText((sel ? '>' : ' ') + line, 31, 'clip'),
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
        const itemName = scrollText(item.name, 22, core.clock).padEnd(22, ' ');
        const line = `${itemName} +${String(val).padStart(4, ' ')}G`;
        grid.text(
          PANEL_X + 2,
          4 + i,
          fitText((sel ? '>' : ' ') + line, 31, 'clip'),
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

  const innerW = PANEL_W - 4; // 31
  const list = core.getAllGuildQuests(core.guildCategory);
  grid.text(
    PANEL_X + 2,
    2,
    fitText(`ACTIVE:${core.activeQuests.length}/${GAME2_CONFIG.maxActiveQuests} [ENT]ACT [ESC] BACK`, innerW, 'clip'),
    GLYPH_PALETTE.uiDim
  );

  // Category filter tabs: ALL, KILL, COLL, EXPL, BOSS
  const tabDefs: Array<{ id: 'all' | 'kill' | 'collect' | 'explore' | 'boss'; label: string }> = [
    { id: 'all', label: 'ALL' },
    { id: 'kill', label: 'KILL' },
    { id: 'collect', label: 'COLL' },
    { id: 'explore', label: 'EXPL' },
    { id: 'boss', label: 'BOSS' },
  ];

  let tabX = PANEL_X + 2;
  for (const t of tabDefs) {
    const isAct = core.guildCategory === t.id;
    const tabStr = isAct ? `[${t.label}]` : ` ${t.label} `;
    grid.text(
      tabX,
      3,
      tabStr,
      isAct ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiDim
    );
    tabX += tabStr.length;
  }

  if (list.length === 0) {
    grid.text(PANEL_X + 2, 7, fitText('No quests in this category.', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    grid.text(PANEL_X + 2, 9, fitText('Press [L/R/TAB] to switch.', innerW, 'clip'), GLYPH_PALETTE.uiText);
    grid.text(PANEL_X + 2, 21, fitText('[L/R/TAB] Cat  [ESC] Back', innerW, 'clip'), GLYPH_PALETTE.uiDim);
    return;
  }

  const visibleRows = 10;
  const start = Math.max(0, Math.min(list.length - visibleRows, core.guildCursor - 5));
  for (let i = 0; i < visibleRows && start + i < list.length; i++) {
    const idx = start + i;
    const entry = list[idx]!;
    const sel = idx === core.guildCursor;
    const tag = entry.kind === 'turnin' ? '[?]' : entry.kind === 'available' ? '[!]' : '[ ]';
    const lvl = getQuestLevel(entry.def);
    const catShort = QUEST_KIND_LABELS[entry.def.kind]?.short ?? 'QUES';
    const col: CellColor = sel
      ? GLYPH_PALETTE.uiHighlight
      : entry.kind === 'turnin'
        ? GLYPH_PALETTE.quest
        : entry.kind === 'available'
          ? GLYPH_PALETTE.item
          : GLYPH_PALETTE.uiText;

    const lvlStr = `L${String(lvl).padEnd(2)}`;
    const prefix = `${sel ? '>' : ' '}${tag} ${lvlStr} ${catShort} `;
    const titleStr = scrollText(entry.def.title, Math.max(6, innerW - prefix.length), core.clock);
    grid.text(PANEL_X + 2, 4 + i, fitText(prefix + titleStr, innerW, 'clip'), col);
  }

  const chosen = list[core.guildCursor];
  if (chosen) {
    const mapCfg = MAPS_CONFIG.find((m) => m.id === chosen.def.mapId);
    const mapName = mapCfg?.name ?? (chosen.def.mapId === 'emberfall_region' ? 'EMBERFALL REG' : '');
    const lvl = getQuestLevel(chosen.def);
    const catShort = QUEST_KIND_LABELS[chosen.def.kind]?.short ?? 'QUES';
    const prog = chosen.rec ? `${chosen.rec.progress}/${chosen.def.targetCount}` : `0/${chosen.def.targetCount}`;
    const gearText = chosen.def.rewardGearSlot ? ` +${chosen.def.rewardGearSlot.toUpperCase()}` : '';
    const habitat = getQuestHabitatInfo(core.overworldMonsters, chosen.def);

    grid.text(PANEL_X + 2, 14, '─'.repeat(innerW), GLYPH_PALETTE.uiDim);
    const metaPrefix = `LV:${String(lvl).padEnd(2)} ${catShort.padEnd(4)} MAP:`;
    grid.text(
      PANEL_X + 2,
      15,
      metaPrefix + scrollText(mapName, Math.max(6, innerW - metaPrefix.length), core.clock),
      GLYPH_PALETTE.uiTitle
    );
    const goalSuffix = ` (${prog})`;
    const goalName = scrollText(chosen.def.targetName, Math.max(6, innerW - 6 - goalSuffix.length), core.clock);
    grid.text(PANEL_X + 2, 16, fitText(`GOAL: ${goalName}${goalSuffix}`, innerW, 'clip'), GLYPH_PALETTE.uiText);
    const findPrefix = 'FIND: ';
    grid.text(
      PANEL_X + 2,
      17,
      findPrefix + scrollText(habitat.shortLabel, Math.max(6, innerW - findPrefix.length), core.clock),
      GLYPH_PALETTE.good
    );
    grid.text(
      PANEL_X + 2,
      18,
      scrollText(`REWARD: ${chosen.def.rewardGold}G ${chosen.def.rewardExp}EXP${gearText}`, innerW, core.clock),
      GLYPH_PALETTE.item
    );

    const actionText =
      chosen.kind === 'turnin'
        ? '[ENTER] CLAIM REWARD!'
        : chosen.kind === 'available'
          ? '[ENTER] ACCEPT QUEST'
          : `IN PROGRESS (${prog})`;
    const actionColor: CellColor =
      chosen.kind === 'turnin'
        ? GLYPH_PALETTE.quest
        : chosen.kind === 'available'
          ? GLYPH_PALETTE.uiHighlight
          : GLYPH_PALETTE.uiDim;
    grid.text(PANEL_X + 2, 19, scrollText(actionText, innerW, core.clock), actionColor);
    grid.text(PANEL_X + 2, 21, fitText('[UP/DN] Move [L/R/TAB] Cat [ESC]', innerW, 'clip'), GLYPH_PALETTE.uiDim);
  }
}
