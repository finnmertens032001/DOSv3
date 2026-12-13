/**
 * ============================================================================
 * CRYPT OF ECHOES III — EDIT.COM DOS WINDOWS, PREVIEW, CHAR CREATE & WORLD MAP
 * Title Screen, Character Creation (Hungarian input + live ^ preview),
 * Macro World Preview (R/Enter/S/1-4/Pan/Progress Bar), Character Sheet [C],
 * Journal [J], World Map [M], Dialogue Window, Help [H], and Pause [Esc].
 * ============================================================================
 */

import type { TextCellBuffer } from '../../engine/textMode';
import {
  BIOME_TABLE,
  EDIT_THEME,
  KEYS_HELP_LINES,
  PLAYER_COLOR_SWATCHES,
  SEA_LEVEL_CONFIG,
  SKILL_CONFIG,
  WORLD_SIZE_ORDER,
  WORLD_SIZES,
  type SeaLevelPreset,
  type WorldSizeId,
} from './config';
import { drawDosWindowFrame } from './inventoryUi';
import { toCp437DisplayString } from './prng';
import { getReputationTier, type DialogueState } from './questsAndDialogue';
import type {
  GameOptions,
  MacroWorldData,
  PlayerState,
  SaveSlotSummary,
} from './types';
import { BIOME_ORDER } from './worldMacro';
import type { DerivedCombatStats } from './combat';

export type PreviewLayer = 1 | 2 | 3 | 4; // 1=Terrain, 2=Biomes, 3=Realms, 4=Elevation

export interface CharCreateDraft {
  field: number; // 0=name, 1=color, 2=size, 3=seaLevel, 4=seed, 5=worldName, 6=begin
  name: string;
  nameCursor: number;
  colorIdx: number;
  sizeIdx: number;
  seaIdx: number;
  seedText: string;
  seedCursor: number;
  worldName: string;
  worldNameCursor: number;
}

export function renderTitleScreen(
  buf: TextCellBuffer,
  selectedIdx: number,
  hasAutosave: boolean,
  clock: number
): void {
  buf.clear(7, EDIT_THEME.screenBg, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;

  const w = Math.min(74, cols - 4);
  const h = Math.min(30, rows - 2);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);
  const compact = h < 28 || w < 64;

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    'CRYPT OF ECHOES III — OPEN-WORLD ASCII RPG',
    '[UP/DN] SELECT   [ENTER] CONFIRM   [H] KEYS   [ESC] EXIT TO DOS'
  );

  const banner = [
    '╔═╗╦═╗╦ ╦╔═╗╔╦╗  ╔═╗╔═╗  ╔═╗╔═╗╦ ╦╔═╗╔═╗╔═╗  ╦╦╦',
    '║  ╠╦╝╚╦╝╠═╝ ║   ║ ║╠╣   ║╣ ║  ╠═╣║ ║║╣ ╚═╗  ║║║',
    '╚═╝╩╚═ ╩ ╩   ╩   ╚═╝╚    ╚═╝╚═╝╩ ╩╚═╝╚═╝╚═╝  ╩╩╩',
  ];
  const bannerY = y + (compact ? 2 : 3);
  banner.forEach((line, i) => {
    buf.textCentered(bannerY + i, line.slice(0, w - 4), i === 0 ? 14 : 15, EDIT_THEME.screenBg, x, w);
  });
  buf.textCentered(
    bannerY + (compact ? 4 : 4),
    (compact ? 'TRUE CP437 | MS-DOS 1x1 TEXT MODE' : 'TRUE CP437  |  TECTONIC WORLDS  |  REAL-TIME DUNGEONS & REALMS'),
    11,
    EDIT_THEME.screenBg,
    x,
    w
  );

  const items = [
    { label: 'CONTINUE (AUTOSAVE)', enabled: hasAutosave },
    { label: 'NEW GAME', enabled: true },
    { label: 'LOAD SAVE SLOT', enabled: true },
    { label: 'OPTIONS', enabled: true },
    { label: 'KEYS & HELP', enabled: true },
  ];

  const menuW = Math.min(34, w - 6);
  const mx = Math.floor((cols - menuW) / 2);
  const my = y + (compact ? 8 : 10);
  buf.box(mx, my, menuW, 9, { fg: EDIT_THEME.frameFg, bg: EDIT_THEME.screenBg, double: false });

  items.forEach((it, idx) => {
    const isSel = idx === selectedIdx;
    const bg = isSel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
    const fg = !it.enabled ? 8 : isSel ? 15 : 7;
    buf.fill(mx + 1, my + 2 + idx, menuW - 2, 1, ' ', fg, bg);
    const prefix = isSel ? '► ' : '  ';
    buf.text(mx + 3, my + 2 + idx, `${prefix}${it.label}`.slice(0, menuW - 4), fg, bg);
  });

  const blink = Math.floor(clock * 2.5) % 2 === 0;
  buf.textCentered(
    y + h - 3,
    `PURE 16-COLOR VGA TEXT MODE (${buf.mode.id}) ${blink ? '█' : ' '}`,
    10,
    EDIT_THEME.screenBg,
    x,
    w
  );
}

export function renderCharCreateScreen(
  buf: TextCellBuffer,
  draft: CharCreateDraft,
  clock: number
): void {
  buf.clear(7, EDIT_THEME.screenBg, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(76, cols - 4);
  const h = Math.min(35, rows - 2);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);
  const compact = w < 66 || h < 34;
  const stepY = compact ? 2 : 3;
  const colX = x + (compact ? 18 : 22);
  const boxW = compact ? 18 : 24;

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    'NEW ADVENTURE — HERO & WORLD SETUP',
    '[UP/DN] FIELD  [LEFT/RIGHT] CHOICE  [ENTER] GENERATE PREVIEW  [ESC] BACK'
  );

  const blink = Math.floor(clock * 2.5) % 2 === 0;
  const swatch = PLAYER_COLOR_SWATCHES[draft.colorIdx] ?? PLAYER_COLOR_SWATCHES[0]!;
  const sizeSpec = WORLD_SIZES[WORLD_SIZE_ORDER[draft.sizeIdx] ?? 'island'];
  const seaList: readonly SeaLevelPreset[] = ['low', 'normal', 'high'];
  const seaPreset = seaList[draft.seaIdx] ?? 'normal';

  const drawTextField = (rowY: number, label: string, focused: boolean, val: string, cursorPos: number, hint: string) => {
    buf.text(x + 2, rowY, label, focused ? 14 : 15, EDIT_THEME.screenBg);
    buf.fill(colX, rowY, boxW, 1, ' ', 15, 0);
    const disp = toCp437DisplayString(val);
    buf.text(colX + 1, rowY, disp.slice(0, boxW - 2), 15, 0);
    if (focused && blink) {
      const cx = Math.min(colX + boxW - 2, colX + 1 + cursorPos);
      buf.put(cx, rowY, '_', 14, 0);
    }
    const hintX = colX + boxW + 1;
    if (!compact && hintX + 4 < x + w - 2) {
      buf.text(hintX, rowY, hint.slice(0, x + w - hintX - 2), 7, EDIT_THEME.screenBg);
    }
  };

  drawTextField(y + 3, '1. HERO NAME:', draft.field === 0, draft.name, draft.nameCursor, '1-12 CHARS');

  // 2. Color swatches + live ^
  const r2 = y + 3 + stepY;
  buf.text(x + 2, r2, '2. HERO COLOR:', draft.field === 1 ? 14 : 15, EDIT_THEME.screenBg);
  PLAYER_COLOR_SWATCHES.forEach((sw, i) => {
    const sx = colX + i * 3;
    const sel = i === draft.colorIdx;
    if (sel) {
      buf.put(sx - 1, r2, '[', 14, 0);
      buf.put(sx, r2, '^', sw.vga, 0);
      buf.put(sx + 1, r2, ']', 14, 0);
    } else {
      buf.put(sx, r2, '^', sw.vga, 0);
    }
  });
  buf.text(colX, r2 + 1, `${swatch.name} (LUMA: ${swatch.lumaTag})`.slice(0, x + w - colX - 2), swatch.vga, EDIT_THEME.screenBg);

  // Live preview box on right
  const pvX = x + w - 15;
  buf.box(pvX, y + 2, 13, 6, { fg: 7, bg: 0, title: 'PREVIEW', titleFg: 14 });
  buf.text(pvX + 2, y + 4, '. , ^ ♣ .', 2, 0);
  buf.put(pvX + 6, y + 4, '^', swatch.vga, 0);
  buf.text(pvX + 2, y + 5, '· . · . ,', 6, 0);

  // 3. World Size
  const r3 = r2 + stepY + 1;
  const choiceW = Math.min(34, x + w - colX - 2);
  buf.text(x + 2, r3, '3. WORLD SIZE:', draft.field === 2 ? 14 : 15, EDIT_THEME.screenBg);
  buf.fill(colX, r3, choiceW, 1, ' ', 15, draft.field === 2 ? EDIT_THEME.highlightBg : 0);
  buf.text(
    colX + 1,
    r3,
    `< ${sizeSpec.label} (${sizeSpec.width}x${sizeSpec.height}) >`.slice(0, choiceW - 2),
    15,
    draft.field === 2 ? EDIT_THEME.highlightBg : 0
  );

  // 4. Sea Level
  const r4 = r3 + stepY;
  buf.text(x + 2, r4, '4. SEA LEVEL:', draft.field === 3 ? 14 : 15, EDIT_THEME.screenBg);
  buf.fill(colX, r4, choiceW, 1, ' ', 15, draft.field === 3 ? EDIT_THEME.highlightBg : 0);
  buf.text(
    colX + 1,
    r4,
    `< ${SEA_LEVEL_CONFIG[seaPreset].label} (${Math.round(SEA_LEVEL_CONFIG[seaPreset].landFraction * 100)}% LAND) >`.slice(0, choiceW - 2),
    15,
    draft.field === 3 ? EDIT_THEME.highlightBg : 0
  );

  // 5. Seed
  const r5 = r4 + stepY;
  drawTextField(r5, '5. WORLD SEED:', draft.field === 4, draft.seedText, draft.seedCursor, '[R] RANDOM');

  // 6. World Name
  const r6 = r5 + stepY;
  drawTextField(r6, '6. WORLD NAME:', draft.field === 5, draft.worldName, draft.worldNameCursor, 'AUTO OR TYPE');

  // 7. Begin button
  const r7 = Math.min(y + h - 4, r6 + stepY + 1);
  const btnFocused = draft.field === 6;
  const btnBg = btnFocused ? 10 : 7;
  const btnFg = 0;
  const btnW = Math.min(30, x + w - colX - 2);
  buf.fill(colX, r7, btnW, 1, ' ', btnFg, btnBg);
  buf.text(colX + 2, r7, '► GENERATE WORLD PREVIEW ◄'.slice(0, btnW - 3), btnFg, btnBg);

  buf.text(
    x + 2,
    y + h - 2,
    'ONLY WORLD SEED & DELTAS ARE SAVED. TILES GENERATE ON DEMAND.'.slice(0, w - 4),
    7,
    EDIT_THEME.screenBg
  );
}

export function renderGeneratingProgress(
  buf: TextCellBuffer,
  pct: number,
  stage: string,
  worldName: string,
  sizeLabel: string
): void {
  buf.clear(7, EDIT_THEME.screenBg, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(56, cols - 4);
  const h = 11;
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);
  drawDosWindowFrame(buf, x, y, w, h, 'FORGING WORLD GEOLOGY', 'PLEASE WAIT...');
  buf.textCentered(y + 3, `${worldName} (${sizeLabel})`, 14, EDIT_THEME.screenBg, x, w);
  buf.textCentered(y + 5, stage, 15, EDIT_THEME.screenBg, x, w);

  const barW = 44;
  const barX = x + Math.floor((w - barW) / 2);
  const fillW = Math.round((Math.max(0, Math.min(100, pct)) / 100) * barW);
  for (let i = 0; i < barW; i++) {
    buf.put(barX + i, y + 7, i < fillW ? '█' : '░', i < fillW ? 10 : 7, 0);
  }
  buf.textCentered(y + 8, `${Math.round(pct)}%`, 15, EDIT_THEME.screenBg, x, w);
}

export function renderWorldPreviewScreen(
  buf: TextCellBuffer,
  macro: MacroWorldData,
  layer: PreviewLayer,
  panX: number,
  panY: number,
  typingSeed: boolean,
  seedDraft: string,
  clock: number
): void {
  buf.clear(7, EDIT_THEME.screenBg, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const sideW = cols < 72 ? 22 : 26;
  const mapW = cols - sideW - 3;
  const mapH = rows - 4;

  // Title bar
  buf.fill(0, 0, cols, 1, ' ', 0, 7);
  const layerNames = ['', '1:TERRAIN', '2:BIOMES', '3:REALMS', '4:ELEVATION'];
  buf.text(
    2,
    0,
    `WORLD PREVIEW: ${macro.worldName}  |  LAYER ${layerNames[layer]}`,
    0,
    7
  );

  // Map viewport frame
  buf.box(1, 1, mapW + 2, mapH + 2, { fg: 7, bg: 0, double: true });

  const stepX = Math.max(1, macro.mw / mapW);
  const stepY = Math.max(1, macro.mh / mapH);

  const isCoastalWater = (mx: number, my: number): boolean => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 3) continue;
        const nx = mx + dx;
        const ny = my + dy;
        if (nx >= 0 && nx < macro.mw && ny >= 0 && ny < macro.mh) {
          if (macro.elevation[ny * macro.mw + nx]! > macro.seaLevel) return true;
        }
      }
    }
    return false;
  };

  for (let sy = 0; sy < mapH; sy++) {
    const my0 = Math.min(macro.mh - 1, Math.max(0, Math.floor(panY + sy * stepY)));
    const my1 = Math.min(macro.mh, Math.max(my0 + 1, Math.floor(panY + (sy + 1) * stepY)));
    for (let sx = 0; sx < mapW; sx++) {
      const mx0 = Math.min(macro.mw - 1, Math.max(0, Math.floor(panX + sx * stepX)));
      const mx1 = Math.min(macro.mw, Math.max(mx0 + 1, Math.floor(panX + (sx + 1) * stepX)));

      // Pick representative sample in the downsampled cell (prioritize rivers and highest ridges)
      let mx = mx0;
      let my = my0;
      let maxRiver = 0;
      let maxElev = -1;
      for (let yy = my0; yy < my1; yy++) {
        for (let xx = mx0; xx < mx1; xx++) {
          const i = yy * macro.mw + xx;
          const rf = macro.riverFlow[i]!;
          const el = macro.elevation[i]!;
          if (el > macro.seaLevel && rf > maxRiver) {
            maxRiver = rf;
          }
          if (el > maxElev) {
            maxElev = el;
            mx = xx;
            my = yy;
          }
        }
      }

      const idx = my * macro.mw + mx;
      const elev = macro.elevation[idx]!;
      const bId = BIOME_ORDER[macro.biome[idx]!] ?? 'plains';
      const bDef = BIOME_TABLE[bId];

      let ch = bDef.previewGlyph;
      let fg = bDef.previewFg;
      let bg = bDef.previewBg;

      const nwIdx = Math.max(0, my - 1) * macro.mw + Math.max(0, mx - 1);
      const seIdx = Math.min(macro.mh - 1, my + 1) * macro.mw + Math.min(macro.mw - 1, mx + 1);
      const relief = macro.elevation[nwIdx]! - macro.elevation[seIdx]!;

      if (layer === 3) {
        // Realms view
        const rId = macro.realmGrid[idx]!;
        if (elev <= macro.seaLevel) {
          const shelf = isCoastalWater(mx, my);
          ch = shelf ? '~' : '≈';
          fg = shelf ? 11 : 9;
          bg = shelf ? 3 : 1;
        } else if (rId >= 0 && macro.realms[rId]) {
          fg = macro.realms[rId]!.bannerColor;
          bg = 0;
          const border =
            (mx + 1 < macro.mw && macro.realmGrid[idx + 1] !== rId && macro.realmGrid[idx + 1]! >= 0) ||
            (my + 1 < macro.mh && macro.realmGrid[idx + macro.mw] !== rId && macro.realmGrid[idx + macro.mw]! >= 0);
          ch = border ? '·' : '░';
        }
      } else if (layer === 4) {
        // Elevation contour & directional relief view
        if (elev <= macro.seaLevel) {
          const shelf = isCoastalWater(mx, my);
          ch = shelf ? '~' : '≈';
          fg = shelf ? 11 : 9;
          bg = shelf ? 3 : 1;
        } else {
          const alt = elev - macro.seaLevel;
          if (alt > 0.32) {
            ch = '▲';
            fg = relief > 0.01 ? 15 : relief < -0.01 ? 7 : 15;
            bg = relief > 0.01 ? 7 : 8;
          } else if (alt > 0.2) {
            ch = 'n';
            fg = relief > 0.01 ? 14 : relief < -0.01 ? 8 : 7;
            bg = 0;
          } else if (alt > 0.09) {
            ch = ':';
            fg = relief > 0.008 ? 10 : 2;
            bg = 2;
          } else if (alt > 0.025) {
            ch = '.';
            fg = 10;
            bg = 2;
          } else {
            ch = '.';
            fg = 14;
            bg = 6;
          }
        }
      } else {
        // Terrain / Biomes with coastal shelf, widened deltas, relief mountains & realm borders
        if (elev <= macro.seaLevel) {
          if (isCoastalWater(mx, my)) {
            ch = '~';
            fg = 11;
            bg = 3;
          }
        } else if (maxRiver >= 9) {
          ch = maxRiver >= 32 ? '≈' : '~';
          fg = 11;
          bg = 1;
        } else if (bId === 'mountains' || bId === 'hills') {
          if (relief > 0.012) {
            fg = 15;
            bg = bId === 'mountains' ? 7 : 2;
          } else if (relief < -0.012) {
            fg = 8;
            bg = 0;
          }
        }
        if (layer === 1 && elev > macro.seaLevel && maxRiver < 9) {
          const rId = macro.realmGrid[idx]!;
          const border =
            rId >= 0 &&
            ((mx + 1 < macro.mw && macro.realmGrid[idx + 1] !== rId && macro.realmGrid[idx + 1]! >= 0) ||
              (my + 1 < macro.mh && macro.realmGrid[idx + macro.mw] !== rId && macro.realmGrid[idx + macro.mw]! >= 0));
          if (border) {
            ch = '·';
            fg = macro.realms[rId]?.bannerColor ?? 15;
          }
        }
      }

      buf.put(2 + sx, 2 + sy, ch, fg, bg);
    }
  }

  // Settlement & capital markers on preview
  for (const s of macro.settlements) {
    if (s.kind !== 'capital' && s.kind !== 'city' && s.kind !== 'town' && s.kind !== 'castle' && s.kind !== 'port') {
      continue;
    }
    const sx = Math.round((s.x / macro.sampleStep - panX) / stepX);
    const sy = Math.round((s.y / macro.sampleStep - panY) / stepY);
    if (sx < 0 || sx >= mapW || sy < 0 || sy >= mapH) continue;
    const ch = s.kind === 'capital' ? '☼' : s.kind === 'castle' ? '▲' : s.kind === 'city' ? '■' : '○';
    const fg = s.kind === 'capital' ? 14 : 15;
    buf.put(2 + sx, 2 + sy, ch, fg, 0);
  }

  // Side info panel
  const sx0 = mapW + 3;
  drawDosWindowFrame(buf, sx0, 1, sideW, mapH + 2, 'ATLAS DATA', '[ENTER] PLAY');
  const cities = macro.settlements.filter((s) => s.kind === 'capital' || s.kind === 'city').length;
  const towns = macro.settlements.filter((s) => s.kind === 'town' || s.kind === 'village' || s.kind === 'port').length;
  const castles = macro.settlements.filter((s) => s.kind === 'castle' || s.kind === 'fort').length;

  const lines: Array<[string, number]> = [
    [`WORLD: ${macro.worldName}`, 14],
    [`SIZE:  ${macro.widthTiles}x${macro.heightTiles}`, 15],
    [`SEED:  ${macro.seed}`, 11],
    [`LAND:  ${Math.round(macro.landFraction * 100)}%`, 10],
    [`REALMS:   ${macro.realms.length}`, 15],
    [`CITIES:   ${cities}`, 15],
    [`TOWNS:    ${towns}`, 15],
    [`CASTLES:  ${castles}`, 15],
    [`DUNGEONS: ${macro.dungeons.length}`, 12],
    [`LONGEST RIVER:`, 11],
    [`  ${macro.longestRiverTiles} TILES`, 11],
    ['', 7],
    ['REALMS:', 14],
  ];
  macro.realms.slice(0, 6).forEach((r) => {
    lines.push([` ■ ${r.name}`, r.bannerColor]);
  });

  lines.forEach(([txt, fg], i) => {
    if (3 + i < mapH) {
      buf.text(sx0 + 2, 3 + i, txt.slice(0, sideW - 4), fg, EDIT_THEME.screenBg);
    }
  });

  if (typingSeed) {
    const blink = Math.floor(clock * 2.5) % 2 === 0;
    buf.box(sx0 + 1, mapH - 5, sideW - 2, 4, { fg: 14, bg: 0, title: 'TYPE SEED' });
    buf.text(sx0 + 3, mapH - 3, `${seedDraft}${blink ? '_' : ' '}`, 15, 0);
  }

  // Bottom hint bar
  buf.fill(0, rows - 1, cols, 1, ' ', 0, 7);
  buf.text(
    2,
    rows - 1,
    '[ENTER] PLAY WORLD   [R] REROLL SEED   [S] TYPE SEED   [1-4] LAYERS   [ARROWS] PAN   [ESC] BACK',
    0,
    7
  );
}

export function renderCharacterSheet(
  buf: TextCellBuffer,
  player: PlayerState,
  derived: DerivedCombatStats,
  cursor: number,
  pendingPoints: number[]
): void {
  buf.clear(7, 0, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(72, cols - 4);
  const h = Math.min(34, rows - 2);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);
  const compact = h < 31 || w < 64;

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    `CHARACTER SHEET — ${toCp437DisplayString(player.name)} (LV ${player.level})`,
    '[UP/DN] STAT  [RIGHT/LEFT] ALLOCATE  [ENTER] CONFIRM POINTS  [ESC] CLOSE'
  );

  const avail = player.statPoints - pendingPoints.reduce((a, b) => a + b, 0);
  buf.text(x + 3, y + 2, `EXP: ${player.exp} / ${player.expToNext}`, 11, EDIT_THEME.screenBg);
  buf.text(x + Math.min(32, w - 26), y + 2, `UNSPENT PTS: ${avail}`, avail > 0 ? 14 : 7, EDIT_THEME.screenBg);

  const statLabels = [
    { name: 'STRENGTH', base: player.str, add: pendingPoints[0]!, desc: 'Increases melee & bow damage' },
    { name: 'AGILITY', base: player.agi, add: pendingPoints[1]!, desc: 'Hit, dodge, crit & attack speed' },
    { name: 'VITALITY', base: player.vit, add: pendingPoints[2]!, desc: 'Increases Max HP (+5 per pt)' },
    { name: 'ENERGY', base: player.eng, add: pendingPoints[3]!, desc: 'Max EP (+4) & Heal potency' },
  ];

  const statY0 = y + (compact ? 4 : 5);
  const statStep = compact ? 1 : 2;
  statLabels.forEach((st, idx) => {
    const ry = statY0 + idx * statStep;
    const isSel = cursor === idx;
    const bg = isSel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
    buf.fill(x + 3, ry, w - 6, 1, ' ', 15, bg);
    buf.text(
      x + 4,
      ry,
      `${isSel ? '►' : ' '} ${st.name.padEnd(9, ' ')} ${String(st.base).padStart(2, ' ')}${st.add > 0 ? ` (+${st.add})` : ''}`,
      15,
      bg
    );
    if (w > 48) {
      buf.text(x + 25, ry, st.desc.slice(0, w - 28), 7, bg);
    }
  });

  const combY = statY0 + 4 * statStep + 1;
  buf.box(x + 3, combY, w - 6, 6, { fg: 7, bg: EDIT_THEME.screenBg, title: 'DERIVED COMBAT' });
  buf.text(x + 5, combY + 2, `HP: ${Math.ceil(player.hp)}/${derived.maxHp}  EP: ${Math.floor(player.ep)}/${derived.maxEp}  FD: ${Math.floor(player.food)}%`.slice(0, w - 10), 15, EDIT_THEME.screenBg);
  buf.text(x + 5, combY + 3, `ATK: ${derived.atk}  DEF: ${derived.def}  RNG: ${derived.weaponRange}  GOLD: ${player.gold}g`.slice(0, w - 10), 14, EDIT_THEME.screenBg);
  buf.text(x + 5, combY + 4, `WARMTH: ${derived.warmth}  LIGHT RADIUS: ${derived.lightRadius}`.slice(0, w - 10), 11, EDIT_THEME.screenBg);

  const skillY = combY + 7;
  const skillH = Math.max(6, y + h - skillY - 2);
  buf.box(x + 3, skillY, w - 6, skillH, { fg: 7, bg: EDIT_THEME.screenBg, title: 'SKILLS (KEYS 1-4)' });
  SKILL_CONFIG.forEach((sk, idx) => {
    if (skillY + 2 + idx >= y + h - 2) return;
    const unlocked = player.level >= sk.unlockLevel;
    const fg = unlocked ? 10 : 8;
    buf.text(
      x + 5,
      skillY + 2 + idx,
      `[${sk.slot}] ${sk.name.padEnd(13, ' ')} LV${String(sk.unlockLevel).padStart(2, ' ')} EP:${String(sk.epCost).padStart(2, ' ')} ${sk.desc}`.slice(0, w - 10),
      fg,
      EDIT_THEME.screenBg
    );
  });
}

export function renderJournalWindow(
  buf: TextCellBuffer,
  player: PlayerState,
  macro: MacroWorldData,
  scroll: number
): void {
  buf.clear(7, 0, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(76, cols - 4);
  const h = Math.min(36, rows - 4);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    `JOURNAL & REALMS (${player.quests.length}/8 QUESTS)`,
    '[PGUP/PGDN] SCROLL   [ESC] CLOSE'
  );

  const lines: Array<[string, number]> = [['ACTIVE QUESTS:', 14]];
  if (player.quests.length === 0) {
    lines.push(['  NO ACTIVE QUESTS. SPEAK WITH ELDERS OR GUILD HALLS IN TOWN.', 7]);
  } else {
    for (const q of player.quests) {
      const status = q.turnedIn ? '[DONE]' : q.completed ? '[READY TO TURN IN]' : `[${q.currentCount}/${q.requiredCount}]`;
      lines.push([`  • ${q.title} ${status}`, q.completed ? 10 : 15]);
      lines.push([`    TARGET: ${q.targetName} (${q.targetX}, ${q.targetY})  REWARD: ${q.rewardGold}g ${q.rewardExp}XP`, 7]);
    }
  }
  lines.push(['', 7]);
  lines.push([`QUEST ITEMS [Q]: ${player.questItems.length}`, 14]);
  if (player.questItems.length === 0) {
    lines.push(['  (NONE)', 8]);
  } else {
    for (const qi of player.questItems) {
      lines.push([`  [Q] ${qi.name} — ${qi.desc}`, 11]);
    }
  }
  lines.push(['', 7]);
  lines.push(['REALM REPUTATION:', 14]);
  for (const r of macro.realms) {
    const rep = player.reputation[r.id] ?? 0;
    const tier = getReputationTier(rep);
    const fine = player.bountyFines[r.id] ?? 0;
    lines.push([`  ■ ${r.name.padEnd(14, ' ')} ${tier.padEnd(10, ' ')} (${rep}) ${fine > 0 ? `BOUNTY: ${fine}g` : ''}`, r.bannerColor]);
  }
  lines.push(['', 7]);
  lines.push([`DISCOVERED PLACES: ${player.discoveredLocations.length}`, 11]);
  lines.push(['MAIN STORYLINE: ECHOES OF THE FIRST CROWN — TO BE CONTINUED', 13]);

  const maxVis = h - 4;
  for (let i = 0; i < maxVis; i++) {
    const entry = lines[scroll + i];
    if (!entry) break;
    buf.text(x + 3, y + 2 + i, entry[0].slice(0, w - 6), entry[1], EDIT_THEME.screenBg);
  }
}

export function renderWorldMapWindow(
  buf: TextCellBuffer,
  macro: MacroWorldData,
  player: PlayerState,
  exploredChunks: Map<string, Set<number>>,
  panX: number,
  panY: number,
  zoom: number
): void {
  buf.clear(7, 0, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = cols - 2;
  const h = rows - 2;
  drawDosWindowFrame(
    buf,
    1,
    1,
    w,
    h,
    `WORLD ATLAS: ${macro.worldName} (ZOOM ${zoom}x)`,
    '[ARROWS] PAN   [PGUP/PGDN] ZOOM   [ESC] CLOSE   ^ YOU  ■ CITY  ○ TOWN  Ω DUNGEON  ! QUEST'
  );

  const mapW = w - 4;
  const mapH = h - 4;
  const stepPerCell = Math.max(1, Math.round(macro.mw / (mapW * zoom)));

  for (let sy = 0; sy < mapH; sy++) {
    const my = Math.floor(panY + sy * stepPerCell);
    for (let sx = 0; sx < mapW; sx++) {
      const mx = Math.floor(panX + sx * stepPerCell);
      if (mx < 0 || mx >= macro.mw || my < 0 || my >= macro.mh) {
        buf.put(3 + sx, 3 + sy, ' ', 0, 0);
        continue;
      }
      const wx = mx * macro.sampleStep;
      const wy = my * macro.sampleStep;
      const cx = Math.floor(wx / 64);
      const cy = Math.floor(wy / 64);
      const isDiscovered = exploredChunks.has(`${cx},${cy}`);
      if (!isDiscovered) {
        buf.put(3 + sx, 3 + sy, '░', 8, 0);
        continue;
      }
      const idx = my * macro.mw + mx;
      const bId = BIOME_ORDER[macro.biome[idx]!] ?? 'plains';
      const bDef = BIOME_TABLE[bId];
      let ch = bDef.previewGlyph;
      let fg = bDef.previewFg;
      let bg = bDef.previewBg;
      if (macro.elevation[idx]! <= macro.seaLevel) {
        const nearLand =
          (mx > 0 && macro.elevation[idx - 1]! > macro.seaLevel) ||
          (mx + 1 < macro.mw && macro.elevation[idx + 1]! > macro.seaLevel) ||
          (my > 0 && macro.elevation[idx - macro.mw]! > macro.seaLevel) ||
          (my + 1 < macro.mh && macro.elevation[idx + macro.mw]! > macro.seaLevel);
        if (nearLand) {
          ch = '~';
          fg = 11;
          bg = 3;
        }
      } else if (macro.riverFlow[idx]! >= 14) {
        ch = macro.riverFlow[idx]! >= 48 ? '≈' : '~';
        fg = 11;
        bg = 1;
      }
      buf.put(3 + sx, 3 + sy, ch, fg, bg);
    }
  }

  // Discovered settlements, dungeons, quests, and player ^
  const drawMarker = (wx: number, wy: number, ch: string, fg: number) => {
    const mx = wx / macro.sampleStep;
    const my = wy / macro.sampleStep;
    const sx = Math.round((mx - panX) / stepPerCell);
    const sy = Math.round((my - panY) / stepPerCell);
    if (sx >= 0 && sx < mapW && sy >= 0 && sy < mapH) {
      buf.put(3 + sx, 3 + sy, ch, fg, 0);
    }
  };

  for (const s of macro.settlements) {
    if (!player.discoveredLocations.includes(s.id) && s.id !== macro.startSettlementId) continue;
    drawMarker(s.x, s.y, s.kind === 'capital' || s.kind === 'city' ? '■' : '○', 15);
  }
  for (const d of macro.dungeons) {
    if (!player.discoveredLocations.includes(d.id)) continue;
    drawMarker(d.x, d.y, 'Ω', 12);
  }
  for (const q of player.quests) {
    if (!q.turnedIn) drawMarker(q.targetX, q.targetY, '!', 14);
  }
  drawMarker(player.x, player.y, '^', player.colorVga);
}

export function renderDialogueWindow(
  buf: TextCellBuffer,
  dlg: DialogueState
): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(68, cols - 4);
  const h = 15;
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    `${dlg.npc.name}${dlg.settlement ? ` — ${dlg.settlement.name.toUpperCase()}` : ''}`,
    '[1-4] CHOOSE RESPONSE   [ESC] CLOSE'
  );

  // Word-wrap NPC line
  const words = dlg.text.split(' ');
  const wrapped: string[] = [];
  let cur = '';
  for (const wd of words) {
    if (cur.length + wd.length + 1 > w - 6) {
      wrapped.push(cur);
      cur = wd;
    } else {
      cur = cur ? `${cur} ${wd}` : wd;
    }
  }
  if (cur) wrapped.push(cur);

  wrapped.slice(0, 4).forEach((line, i) => {
    buf.text(x + 3, y + 2 + i, line, 14, EDIT_THEME.screenBg);
  });

  dlg.options.forEach((opt, idx) => {
    buf.text(
      x + 4,
      y + 7 + idx,
      `[${idx + 1}] ${opt.label.slice(0, w - 12)}`,
      15,
      EDIT_THEME.screenBg
    );
  });
}

export function renderHelpWindow(buf: TextCellBuffer): void {
  buf.clear(7, 0, ' ');
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(78, cols - 2);
  const h = Math.min(KEYS_HELP_LINES.length + 5, rows - 2);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);

  drawDosWindowFrame(buf, x, y, w, h, 'KEYS & ADVENTURER MANUAL', '[ESC] OR [H] CLOSE');
  KEYS_HELP_LINES.forEach((line, i) => {
    if (y + 2 + i < y + h - 2) {
      const isHdr = !line.startsWith('  ') && line.length > 0;
      buf.text(x + 2, y + 2 + i, line.slice(0, w - 4), isHdr ? 14 : 15, EDIT_THEME.screenBg);
    }
  });
}

export function renderPauseWindow(
  buf: TextCellBuffer,
  cursor: number,
  optionsMode: boolean,
  saveLoadMode: 'none' | 'save' | 'load',
  options: GameOptions,
  slots: SaveSlotSummary[],
  debugBuffer: string
): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const w = Math.min(54, cols - 4);
  const h = Math.min(20, rows - 2);
  const x = Math.floor((cols - w) / 2);
  const y = Math.floor((rows - h) / 2);

  if (optionsMode) {
    drawDosWindowFrame(buf, x, y, w, h, 'GAME OPTIONS', '[UP/DN] SELECT  [ENTER] CYCLE/TOGGLE  [ESC] BACK');
    const optRows = [
      `VIEW SIZE:       ${options.displayMode}`,
      `WEATHER FX:      ${options.weatherEnabled ? 'ON' : 'OFF'}`,
      `DAMAGE NUMBERS:  ${options.damageNumbersEnabled ? 'ON' : 'OFF'}`,
      `MONOCHROME CHECK:${options.monochromeCheck ? ' ON' : ' OFF'}`,
      'BACK TO MENU',
    ];
    optRows.forEach((label, i) => {
      const sel = i === cursor;
      const bg = sel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
      const ry = y + 3 + i * 2;
      buf.fill(x + 3, ry, w - 6, 1, ' ', 15, bg);
      buf.text(x + 5, ry, `${sel ? '►' : ' '} ${label}`.slice(0, w - 8), 15, bg);
    });
    return;
  }

  if (saveLoadMode !== 'none') {
    drawDosWindowFrame(
      buf,
      x,
      y,
      w,
      h,
      saveLoadMode === 'save' ? 'SAVE GAME TO SLOT' : 'LOAD GAME FROM SLOT',
      '[UP/DN] SLOT  [ENTER] CONFIRM  [ESC] BACK'
    );
    slots.forEach((sl, i) => {
      const sel = i === cursor;
      const bg = sel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
      const ry = y + 3 + i * 2;
      buf.fill(x + 2, ry, w - 4, 1, ' ', 15, bg);
      const txt = sl.exists
        ? `${sl.slotId.toUpperCase().padEnd(9, ' ')} ${toCp437DisplayString(sl.playerName)} LV${sl.level} (${sl.worldName})`
        : `${sl.slotId.toUpperCase().padEnd(9, ' ')} [EMPTY SLOT]`;
      buf.text(x + 3, ry, `${sel ? '►' : ' '} ${txt.slice(0, w - 8)}`, sl.exists ? 15 : 7, bg);
    });
    return;
  }

  drawDosWindowFrame(
    buf,
    x,
    y,
    w,
    h,
    'GAME PAUSED',
    '[UP/DN] MOVE  [ENTER] SELECT  [ESC] RESUME'
  );
  const items = [
    'RESUME GAME',
    'SAVE TO SLOT',
    'LOAD FROM SLOT',
    'OPTIONS',
    'EXPORT SAVE FILE (.JSON)',
    'IMPORT SAVE FILE (.JSON)',
    'EXIT TO DOS SHELL (AUTOSAVES)',
  ];
  items.forEach((label, i) => {
    const sel = i === cursor;
    const bg = sel ? EDIT_THEME.highlightBg : EDIT_THEME.screenBg;
    const ry = y + 3 + i * 2;
    buf.fill(x + 4, ry, w - 8, 1, ' ', 15, bg);
    buf.text(x + 6, ry, `${sel ? '►' : ' '} ${label}`.slice(0, w - 10), 15, bg);
  });
  if (debugBuffer.length > 0) {
    buf.text(x + 4, y + h - 2, `CMD: ${debugBuffer}`, 10, EDIT_THEME.screenBg);
  }
}
