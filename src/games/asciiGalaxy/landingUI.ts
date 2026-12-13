import type { AsciiCellBuffer } from './cellRenderer';
import { VGA, type VgaColor } from './config';
import { formatDistanceMeters } from './coordinates';
import { fitTextWithMarker, formatDotLeaderLine } from './formatters';
import type { RealLandingSite } from './landingConfig';
import {
  computeDeltaVNeededMs,
  computeDeltaVRemainingMs,
  type LanderState,
} from './landerPhysics';
import type { LocalSurveyMetrics, SurfaceExplorerState } from './surfaceMode';
import type { TerrainMapCursorInfo } from './terrainMap';
import type { LayoutRects } from './uiPanels';

/**
 * ============================================================================
 * ASCII GALAXY — LANDING HUD, ATTITUDE INDICATOR, SITE PICKER & SURVEY UI
 * ============================================================================
 */

export interface SitePickerCursorReadout {
  valid: boolean;
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  slopeDeg: number;
  localTimeStr: string;
  isLiquid: boolean;
}

export interface SitePickerRenderResult {
  realSiteRowMap: Map<number, number>;
  launchButtonRow: number | null;
  toggleViewButtonRow: number | null;
  abortButtonRow: number | null;
}

export interface LandingHudActionRows {
  tabViewButtonRow: number | null;
  assistButtonRow: number | null;
  retryButtonRow: number | null;
  liftoffButtonRow: number | null;
  plantFlagButtonRow: number | null;
  abortButtonRow: number | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function formatMeterBar(frac: number, width = 10): string {
  const f = clamp(frac, 0, 1);
  const filled = Math.round(f * width);
  return '[' + '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled)) + ']';
}

function formatLatLonCompact(latDeg: number, lonDeg: number): string {
  const ns = latDeg >= 0 ? 'N' : 'S';
  const ew = lonDeg >= 0 ? 'E' : 'W';
  return `${Math.abs(latDeg).toFixed(2)}${ns} ${Math.abs(lonDeg).toFixed(2)}${ew}`;
}

function drawAttitudeIndicator(
  buf: AsciiCellBuffer,
  x: number,
  y: number,
  pitchDeg: number,
  rollDeg: number,
  yawDeg: number
): void {
  // 9x5 clean DOS box attitude widget
  const boxW = 9;
  buf.put(x, y, '┌', VGA.DARK_GRAY, VGA.BLACK);
  buf.text(x + 1, y, '───────', VGA.DARK_GRAY, VGA.BLACK);
  buf.put(x + boxW - 1, y, '┐', VGA.DARK_GRAY, VGA.BLACK);

  const pitchRowOff = clamp(Math.round(-pitchDeg / 22), -1, 1);
  const bankTilt = rollDeg > 10 ? '\\' : rollDeg < -10 ? '/' : '─';

  for (let r = 0; r < 3; r++) {
    const ry = y + 1 + r;
    buf.put(x, ry, '│', VGA.DARK_GRAY, VGA.BLACK);
    for (let c = 0; c < 7; c++) {
      const cx = x + 1 + c;
      if (r === 1 && c === 3) {
        buf.put(cx, ry, '+', VGA.BRIGHT_CYAN, VGA.BLACK);
      } else if (r === 1 + pitchRowOff) {
        const ch = Math.abs(c - 3) <= 2 ? bankTilt : '─';
        buf.put(cx, ry, ch, VGA.YELLOW, VGA.BLACK);
      } else {
        buf.put(cx, ry, ' ', VGA.BLACK, VGA.BLACK);
      }
    }
    buf.put(x + boxW - 1, ry, '│', VGA.DARK_GRAY, VGA.BLACK);
  }

  buf.put(x, y + 4, '└', VGA.DARK_GRAY, VGA.BLACK);
  buf.text(x + 1, y + 4, `H:${String(Math.round(yawDeg)).padStart(3, '0')}°`, VGA.BRIGHT_GREEN, VGA.BLACK, 7);
  buf.put(x + boxW - 1, y + 4, '┘', VGA.DARK_GRAY, VGA.BLACK);
}

export function renderSitePickerPanel(
  buf: AsciiCellBuffer,
  rects: LayoutRects,
  bodyName: string,
  pickerViewMode: 'GLOBE' | 'TERRAIN_MAP',
  cursor: SitePickerCursorReadout | TerrainMapCursorInfo | null,
  selectedLatDeg: number,
  selectedLonDeg: number,
  selectedElevationM: number,
  selectedSlopeDeg: number,
  selectedSiteName: string | null,
  realSites: readonly RealLandingSite[],
  highlightedSiteIdx: number,
  isGasGiantProbe: boolean
): SitePickerRenderResult {
  const { panelX, panelY, panelW, panelH } = rects;
  const innerW = Math.max(12, panelW - 2);

  buf.box(panelX, panelY, panelW, panelH, {
    fg: VGA.BRIGHT_CYAN,
    bg: VGA.BLACK,
    double: false,
    title: 'SITE SELECTION',
    titleFg: VGA.WHITE,
    fillChar: ' ',
  });

  let row = panelY + 1;
  buf.text(panelX + 1, row++, fitTextWithMarker(`TARGET: ${bodyName.toUpperCase()}`, innerW), VGA.WHITE, VGA.BLACK, innerW);
  buf.text(
    panelX + 1,
    row++,
    fitTextWithMarker(isGasGiantProbe ? 'MODE: ATMOSPHERIC ENTRY' : 'LClick=Set Site  [TAB]=Map/Disc', innerW),
    isGasGiantProbe ? VGA.YELLOW : VGA.BRIGHT_CYAN,
    VGA.BLACK,
    innerW
  );
  buf.text(panelX + 1, row++, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);

  // Cursor telemetry
  if (cursor && cursor.valid) {
    const cursorElevM = 'heightM' in cursor ? cursor.heightM : cursor.elevationM;
    buf.text(panelX + 1, row++, formatDotLeaderLine('Cursor', [formatLatLonCompact(cursor.latDeg, cursor.lonDeg)], innerW), VGA.LIGHT_GRAY, VGA.BLACK, innerW);
    buf.text(panelX + 1, row++, formatDotLeaderLine('Elev', [`${Math.round(cursorElevM)} m`], innerW), VGA.LIGHT_GRAY, VGA.BLACK, innerW);
    buf.text(panelX + 1, row++, formatDotLeaderLine('Slope', [`${cursor.slopeDeg.toFixed(1)}°`], innerW), cursor.slopeDeg > 12 ? VGA.BRIGHT_RED : VGA.BRIGHT_GREEN, VGA.BLACK, innerW);
    if ('localTimeStr' in cursor) {
      buf.text(panelX + 1, row++, formatDotLeaderLine('Local T', [cursor.localTimeStr], innerW), VGA.CYAN, VGA.BLACK, innerW);
    }
  } else {
    buf.text(panelX + 1, row++, fitTextWithMarker('Hover over disc/map to inspect', innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);
  }

  buf.text(panelX + 1, row++, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);
  buf.text(panelX + 1, row++, formatDotLeaderLine('Site P', [formatLatLonCompact(selectedLatDeg, selectedLonDeg)], innerW), VGA.BRIGHT_GREEN, VGA.BLACK, innerW);
  buf.text(panelX + 1, row++, formatDotLeaderLine('Site Elev', [`${Math.round(selectedElevationM)} m (${selectedSlopeDeg.toFixed(1)}°)`], innerW), VGA.LIGHT_GRAY, VGA.BLACK, innerW);
  if (selectedSiteName) {
    buf.text(panelX + 1, row++, fitTextWithMarker(`Pin: ${selectedSiteName}`, innerW), VGA.YELLOW, VGA.BLACK, innerW);
  }

  row++;
  const launchButtonRow = row;
  buf.fill(panelX + 1, launchButtonRow, innerW, 1, ' ', VGA.BLACK, VGA.BRIGHT_GREEN);
  const goLbl = isGasGiantProbe ? '[ENTER] LAUNCH PROBE >>' : '[ENTER] BEGIN DESCENT >>';
  const padL = Math.max(0, Math.floor((innerW - goLbl.length) / 2));
  buf.text(panelX + 1 + padL, launchButtonRow, goLbl, VGA.BLACK, VGA.BRIGHT_GREEN, innerW - padL);
  row++;

  const toggleViewButtonRow = !isGasGiantProbe ? row : null;
  if (toggleViewButtonRow !== null) {
    buf.fill(panelX + 1, toggleViewButtonRow, innerW, 1, ' ', VGA.WHITE, VGA.BLUE);
    const vLbl = pickerViewMode === 'GLOBE' ? '[TAB] TERRAIN CONTOUR MAP' : '[TAB] ORBITAL GLOBE DISC';
    const padV = Math.max(0, Math.floor((innerW - vLbl.length) / 2));
    buf.text(panelX + 1 + padV, toggleViewButtonRow, vLbl, VGA.WHITE, VGA.BLUE, innerW - padV);
    row++;
  }

  const abortButtonRow = row;
  buf.text(panelX + 1, abortButtonRow, fitTextWithMarker('[ESC / BKSP] Return to Orbit Map', innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);
  row += 2;

  const realSiteRowMap = new Map<number, number>();
  if (realSites.length > 0 && row < panelY + panelH - 3) {
    buf.text(panelX + 1, row++, fitTextWithMarker(`── [REAL] HISTORIC SITES (${realSites.length}) ──`, innerW), VGA.YELLOW, VGA.BLACK, innerW);
    for (let i = 0; i < realSites.length && row < panelY + panelH - 1; i++) {
      const s = realSites[i]!;
      const active = i === highlightedSiteIdx;
      const bg = active ? VGA.BLUE : VGA.BLACK;
      const fg = active ? VGA.WHITE : VGA.LIGHT_GRAY;
      if (active) buf.fill(panelX + 1, row, innerW, 1, ' ', fg, bg);
      const line = formatDotLeaderLine(
        `${i + 1}.${s.name}`,
        [`${s.latDeg.toFixed(1)},${s.lonDeg.toFixed(1)}`],
        innerW
      );
      buf.text(panelX + 1, row, line, fg, bg, innerW);
      realSiteRowMap.set(row, i);
      row++;
    }
  }

  return {
    realSiteRowMap,
    launchButtonRow,
    toggleViewButtonRow,
    abortButtonRow,
  };
}

export function renderLandingHudPanel(
  buf: AsciiCellBuffer,
  rects: LayoutRects,
  lander: LanderState,
  explorer: SurfaceExplorerState | null,
  survey: LocalSurveyMetrics,
  activeView: 'HORIZON' | 'TERRAIN_MAP',
  siteName: string | null
): LandingHudActionRows {
  const { panelX, panelY, panelW, panelH } = rects;
  const innerW = Math.max(12, panelW - 2);
  const isSurface = lander.stage === 'LANDED' || lander.stage === 'HARD_LANDING';

  buf.box(panelX, panelY, panelW, panelH, {
    fg: lander.stage === 'CRASH' || lander.stage === 'SIGNAL_LOST' ? VGA.BRIGHT_RED : VGA.BRIGHT_CYAN,
    bg: VGA.BLACK,
    double: false,
    title: isSurface ? 'SURFACE EXPLORER' : 'LANDER TELEMETRY',
    titleFg: VGA.WHITE,
    fillChar: ' ',
  });

  let row = panelY + 1;

  // 1. Status badge
  const stageColor: VgaColor =
    lander.stage === 'LANDED'
      ? VGA.BRIGHT_GREEN
      : lander.stage === 'HARD_LANDING' || lander.stage === 'FINAL_APPROACH'
        ? VGA.YELLOW
        : lander.stage === 'CRASH' || lander.stage === 'SIGNAL_LOST'
          ? VGA.BRIGHT_RED
          : VGA.BRIGHT_CYAN;
  buf.text(panelX + 1, row++, fitTextWithMarker(`${lander.bodyName.toUpperCase()} | ${lander.stage}`, innerW), stageColor, VGA.BLACK, innerW);
  buf.text(panelX + 1, row++, fitTextWithMarker(lander.outcomeReason, innerW), VGA.LIGHT_GRAY, VGA.BLACK, innerW);

  if (lander.lowEscapeWarning && !isSurface) {
    buf.text(panelX + 1, row++, fitTextWithMarker("ESCAPE VELOCITY TOO LOW, DON'T BOUNCE", innerW), VGA.YELLOW, VGA.BLACK, innerW);
  }
  if (lander.venusTimerSec !== null) {
    const mins = Math.floor(lander.venusTimerSec / 60);
    const secs = Math.floor(lander.venusTimerSec % 60);
    buf.text(
      panelX + 1,
      row++,
      formatDotLeaderLine('Hull Survival', [`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`], innerW),
      lander.venusTimerSec < 600 ? VGA.BRIGHT_RED : VGA.YELLOW,
      VGA.BLACK,
      innerW
    );
  }

  buf.text(panelX + 1, row++, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);

  // 2. Flight / Surface Telemetry + Attitude Widget side-by-side
  const attW = 9;
  const leftW = Math.max(10, innerW - attW - 1);
  const attStartRow = row;

  const vzArrow = lander.vz > 0.15 ? '^' : lander.vz < -0.15 ? 'v' : '-';
  const vh = Math.hypot(lander.ve, lander.vn);
  const vhArrow = vh < 0.2 ? '-' : Math.abs(lander.ve) > Math.abs(lander.vn) ? (lander.ve > 0 ? '>' : '<') : (lander.vn > 0 ? '^' : 'v');

  const altStr = lander.altRadarM >= 1000 ? `${(lander.altRadarM / 1000).toFixed(2)}km` : `${lander.altRadarM.toFixed(1)}m`;
  const aslStr = Math.abs(lander.altAslM) >= 1000 ? `${(lander.altAslM / 1000).toFixed(2)}km` : `${Math.round(lander.altAslM)}m`;

  const leftRows: [string, VgaColor][] = [
    [formatDotLeaderLine('Radar', [altStr], leftW), lander.altRadarM < 40 ? VGA.YELLOW : VGA.WHITE],
    [formatDotLeaderLine('ASL', [aslStr], leftW), VGA.LIGHT_GRAY],
    [formatDotLeaderLine('Vspd', [`${vzArrow}${lander.vz.toFixed(1)}m/s`], leftW), Math.abs(lander.vz) > 3 && lander.altRadarM < 25 ? VGA.BRIGHT_RED : VGA.BRIGHT_GREEN],
    [formatDotLeaderLine('Hspd', [`${vhArrow}${vh.toFixed(1)}m/s`], leftW), vh > 1.5 && lander.altRadarM < 25 ? VGA.YELLOW : VGA.LIGHT_GRAY],
    [formatDotLeaderLine('Slope', [`${(explorer ? explorer.groundSlopeDeg : lander.groundSlopeDeg).toFixed(1)}°`], leftW), lander.groundSlopeDeg > 12 ? VGA.BRIGHT_RED : VGA.LIGHT_GRAY],
  ];

  for (let i = 0; i < leftRows.length; i++) {
    const [txt, fg] = leftRows[i]!;
    buf.text(panelX + 1, row++, txt, fg, VGA.BLACK, leftW);
  }

  drawAttitudeIndicator(
    buf,
    panelX + 1 + leftW + 1,
    attStartRow,
    lander.pitchDeg,
    lander.rollDeg,
    explorer ? explorer.headingDeg : lander.yawDeg
  );

  // 3. Fuel, Thrust, Heat Shield, Delta-V
  const fuelPct = lander.initialFuelKg > 0 ? lander.fuelKg / lander.initialFuelKg : 0;
  const dvRem = computeDeltaVRemainingMs(lander);
  const dvReq = computeDeltaVNeededMs(lander);
  const siteDistM = explorer
    ? Math.hypot(explorer.eastM, explorer.northM)
    : Math.hypot(lander.eastM, lander.northM);

  buf.text(panelX + 1, row++, formatDotLeaderLine('Fuel', [`${formatMeterBar(fuelPct, 8)} ${Math.round(fuelPct * 100)}%`], innerW), fuelPct < 0.15 ? VGA.BRIGHT_RED : VGA.BRIGHT_GREEN, VGA.BLACK, innerW);
  buf.text(panelX + 1, row++, formatDotLeaderLine('Thrust', [`${formatMeterBar(lander.throttle, 8)} ${Math.round(lander.throttle * 100)}%`], innerW), lander.throttle > 0.05 ? VGA.YELLOW : VGA.DARK_GRAY, VGA.BLACK, innerW);
  if (lander.atmo.hasAtmosphere) {
    buf.text(panelX + 1, row++, formatDotLeaderLine('Shield', [`${formatMeterBar(lander.heatShieldPct / 100, 8)} ${Math.round(lander.heatShieldPct)}%`], innerW), lander.heatShieldPct < 35 ? VGA.BRIGHT_RED : VGA.CYAN, VGA.BLACK, innerW);
  }
  buf.text(panelX + 1, row++, formatDotLeaderLine('dV rem/req', [`${Math.round(dvRem)}/${Math.round(dvReq)}m/s`], innerW), dvRem >= dvReq ? VGA.BRIGHT_CYAN : VGA.BRIGHT_RED, VGA.BLACK, innerW);

  const assistButtonRow = row;
  buf.text(
    panelX + 1,
    row++,
    formatDotLeaderLine('[T]Assist', [`${lander.assistMode} | G:${lander.gearDown ? 'DN' : 'UP'} | P:${lander.chuteState.slice(0, 3)}`], innerW),
    lander.assistMode === 'AUTO' ? VGA.BRIGHT_GREEN : VGA.YELLOW,
    VGA.BLACK,
    innerW
  );

  buf.text(panelX + 1, row++, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);

  // 4. Local Environment & Astronomy Survey
  const obsLat = explorer ? explorer.curLatDeg : lander.curLatDeg;
  const obsLon = explorer ? explorer.curLonDeg : lander.curLonDeg;
  const envRows: [string, string[], VgaColor][] = [
    ['Lat/Lon', [formatLatLonCompact(obsLat, obsLon)], VGA.LIGHT_GRAY],
    ['Site dist', [formatDistanceMeters(siteDistM) + (siteName ? ` (${siteName.slice(0, 7)})` : '')], VGA.CYAN],
    ['Local T', [`${survey.localTimeStr} (Day ${survey.dayLengthStr})`], VGA.LIGHT_GRAY],
    ['Sun elev', [`${survey.sunElDeg.toFixed(1)}° Az ${Math.round(survey.sunAzDeg)}°`], survey.sunElDeg > 0 ? VGA.YELLOW : VGA.DARK_GRAY],
    ['Temp', [`${Math.round(survey.tempK)} K (${Math.round(survey.tempK - 273.15)} C)`], VGA.LIGHT_GRAY],
    ['Gravity', [`${lander.surfaceGravityMs2.toFixed(3)} m/s²`], VGA.LIGHT_GRAY],
    ['Atmo/P', [lander.atmo.hasAtmosphere ? `${lander.localPressureBar >= 0.01 ? lander.localPressureBar.toFixed(2) : lander.localPressureBar.toExponential(1)} bar (${lander.airDensityKgM3.toFixed(2)}kg/m3)` : 'Vacuum (0 bar)'], VGA.CYAN],
    ['Wind', [lander.atmo.hasAtmosphere ? `${survey.windSpeedMs.toFixed(1)} m/s ${survey.windDirCard}` : 'None (vacuum)'], VGA.LIGHT_GRAY],
    ['Horizon', [formatDistanceMeters(survey.horizonDistM)], VGA.LIGHT_GRAY],
  ];

  if (isSurface) {
    envRows.push(['Sun cycle', [survey.sunriseSunsetNote], survey.sunEclipsedByParent ? VGA.BRIGHT_RED : VGA.CYAN]);
    envRows.push(['Radiation', [`${survey.radiationMsvDay >= 10 ? Math.round(survey.radiationMsvDay) : survey.radiationMsvDay.toFixed(2)} mSv/d`], survey.radiationMsvDay > 50 ? VGA.BRIGHT_RED : VGA.LIGHT_GRAY]);
    envRows.push(['Ground', [survey.groundComposition], VGA.LIGHT_GRAY]);
    if (explorer) {
      envRows.push(['Move [R]', [`${explorer.mode} (${explorer.mode === 'ROVER' ? '5' : '1.4'}m/s) ${explorer.tetherLimitReached ? 'TETHER!' : ''}`], explorer.tetherLimitReached ? VGA.YELLOW : VGA.BRIGHT_GREEN]);
    }
  }

  for (const [k, vals, fg] of envRows) {
    if (row >= panelY + panelH - 8) break;
    buf.text(panelX + 1, row++, formatDotLeaderLine(k, vals, innerW), fg, VGA.BLACK, innerW);
  }

  // Visible sky bodies summary
  if (isSurface && row < panelY + panelH - 6) {
    const visible = survey.skyBodies.filter((b) => b.elDeg > -2).slice(0, 4);
    const skyStr = visible.map((b) => `${b.name.split(' ')[0]}:${Math.round(b.elDeg)}°(${b.phasePct}%)`).join(' ');
    buf.text(panelX + 1, row++, formatDotLeaderLine('Sky', [skyStr || 'Stars only'], innerW), VGA.BRIGHT_CYAN, VGA.BLACK, innerW);
  }

  // Action buttons near bottom of HUD panel
  let tabViewButtonRow: number | null = null;
  let retryButtonRow: number | null = null;
  let liftoffButtonRow: number | null = null;
  let plantFlagButtonRow: number | null = null;
  let abortButtonRow: number | null = null;

  row = Math.max(row + 1, panelY + panelH - 5);
  if (row < panelY + panelH - 1) {
    tabViewButtonRow = row;
    buf.fill(panelX + 1, row, innerW, 1, ' ', VGA.WHITE, VGA.BLUE);
    const vTxt = activeView === 'HORIZON' ? '[TAB] VIEW: TERRAIN MAP >>' : '[TAB] VIEW: HORIZON 1P >>';
    buf.text(panelX + 2, row, vTxt, VGA.WHITE, VGA.BLUE, innerW - 2);
    row++;
  }
  if (isSurface && row < panelY + panelH - 1) {
    plantFlagButtonRow = row;
    buf.text(panelX + 1, row, fitTextWithMarker('[F] PLANT FLAG & LOG  [R] WALK/ROVER', innerW), VGA.BRIGHT_GREEN, VGA.BLACK, innerW);
    row++;
    if (row < panelY + panelH - 1) {
      liftoffButtonRow = row;
      buf.text(panelX + 1, row, fitTextWithMarker('[U] IGNITE ASCENT -> ORBIT', innerW), VGA.YELLOW, VGA.BLACK, innerW);
      row++;
    }
  } else if ((lander.stage === 'CRASH' || lander.stage === 'SIGNAL_LOST') && row < panelY + panelH - 1) {
    retryButtonRow = row;
    buf.fill(panelX + 1, row, innerW, 1, ' ', VGA.BLACK, VGA.YELLOW);
    buf.text(panelX + 2, row, '[ENTER / R] RETRY FROM ORBIT', VGA.BLACK, VGA.YELLOW, innerW - 2);
    row++;
  }
  if (row < panelY + panelH) {
    abortButtonRow = row;
    buf.text(panelX + 1, row, fitTextWithMarker('[ESC/BKSP] Abort to Orbit Map', innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);
  }

  return {
    tabViewButtonRow,
    assistButtonRow,
    retryButtonRow,
    liftoffButtonRow,
    plantFlagButtonRow,
    abortButtonRow,
  };
}
