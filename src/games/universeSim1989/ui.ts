import { UNIVERSE_CONFIG } from './constants';
import type { CelestialBody, StarSystemSummary } from './galaxy';
import {
  AU_METERS,
  formatDistance,
  formatLightTime,
  formatSimDate,
  formatSpeed,
  formatWarpLabel,
  LY_METERS,
  vec3Distance,
  type Vec3d,
} from './mathUnits';
import type { VgaRasterizer } from './vgaRasterizer';

/**
 * ============================================================================
 * SECTION: DOS-ERA HUD, STAR MAP, SCANNER & LANDING STUB UI
 * Drawn directly into the 320x200 VGA buffer using crisp 4x5 glyphs & lines.
 * ============================================================================
 */

export type UniverseUiMode = 'flight' | 'map' | 'scan' | 'landing';

export interface HudTelemetry {
  systemName: string;
  simTimeSec: number;
  timeWarp: number;
  speedMps: number;
  cruiseSpeedMps: number;
  manualScale: number;
  nearestName: string;
  nearestSurfaceDistM: number;
  targetName: string;
  targetDistM: number;
  targetBody: CelestialBody | null;
  targetSystem: StarSystemSummary | null;
  autopilotActive: boolean;
  wireframe: boolean;
  muted: boolean;
  canLand: boolean;
  statusBanner: string;
}

export function drawFlightHud(
  ras: VgaRasterizer,
  hud: HudTelemetry,
  crosshairTargetOffset: { dx: number; dy: number; inFront: boolean } | null
): void {
  const W = UNIVERSE_CONFIG.width;
  const H = UNIVERSE_CONFIG.height;

  // 1. Center Vector Crosshair
  const cx = Math.floor(W / 2);
  const cy = Math.floor(H / 2);
  ras.drawLine(cx - 7, cy, cx - 3, cy, ras.cCyan);
  ras.drawLine(cx + 3, cy, cx + 7, cy, ras.cCyan);
  ras.drawLine(cx, cy - 6, cx, cy - 3, ras.cCyan);
  ras.drawLine(cx, cy + 3, cx, cy + 6, ras.cCyan);
  ras.plotPixel(cx, cy, ras.cAmber);

  // Off-screen / screen-edge target directional indicator so player never gets lost
  if (crosshairTargetOffset) {
    const { dx, dy, inFront } = crosshairTargetOffset;
    if (!inFront || Math.abs(dx) > W * 0.44 || Math.abs(dy) > H * 0.36) {
      const ang = Math.atan2(inFront ? dy : -dy, inFront ? dx : -dx);
      const r = 74;
      const ax = Math.max(12, Math.min(W - 12, Math.round(cx + Math.cos(ang) * r * 1.45)));
      const ay = Math.max(24, Math.min(H - 24, Math.round(cy + Math.sin(ang) * r)));
      ras.drawBox(ax - 2, ay - 2, 5, 5, ras.cAmber);
      ras.drawText(Math.min(W - 32, ax + 5), ay - 2, 'TGT', ras.cAmber);
    }
  }

  // 2. Top DOS Telemetry Bar (y = 0..13)
  ras.fillRect(0, 0, W, 14, ras.cBgBar);
  ras.drawLine(0, 14, W - 1, 14, ras.cCyanDim);

  const dateStr = formatSimDate(hud.simTimeSec);
  const warpStr = formatWarpLabel(hud.timeWarp);
  const spdStr = formatSpeed(hud.speedMps);
  const ltStr = formatLightTime(hud.targetBody ? hud.targetDistM : hud.nearestSurfaceDistM);

  ras.drawText(4, 2, hud.systemName.slice(0, 12), ras.cAmber);
  ras.drawText(68, 2, dateStr, ras.cWhite);
  ras.drawText(124, 2, `TIME:${warpStr}`, hud.timeWarp > 1 ? ras.cGreen : ras.cCyan);
  ras.drawText(188, 2, `SPD:${spdStr}`, ras.cWhite);
  ras.drawText(264, 2, `LT:${ltStr}`, ras.cCyan);

  // Sub-row inside top header
  const nearLabel = `NEAR:${hud.nearestName.slice(0, 11)} ${formatDistance(hud.nearestSurfaceDistM)}`;
  ras.drawText(4, 8, nearLabel, ras.cGray);

  if (hud.autopilotActive) {
    ras.drawText(142, 8, 'AUTO-WARP', ras.cAmber);
  } else if (hud.wireframe) {
    ras.drawText(142, 8, 'WIREFRAME', ras.cGreen);
  } else {
    ras.drawText(134, 8, `LIM:${formatSpeed(hud.cruiseSpeedMps)}`, ras.cWhite);
  }

  const tgtLabel = `TGT:${hud.targetName.slice(0, 11)} ${formatDistance(hud.targetDistM)}`;
  ras.drawText(202, 8, tgtLabel, ras.cCyan);

  // 3. Transient status notice or [L] LAND READY prompt above bottom bar
  if (hud.statusBanner) {
    const bw = Math.min(W - 16, hud.statusBanner.length * 5 + 12);
    const bx = Math.floor((W - bw) / 2);
    ras.drawBox(bx, H - 30, bw, 11, ras.cAmber, ras.cBgBar);
    ras.drawText(bx + 6, H - 27, hud.statusBanner, ras.cAmber);
  } else if (hud.canLand) {
    const msg = 'SURFACE PROXIMITY: PRESS [L] TO LAND';
    const bw = msg.length * 5 + 10;
    const bx = Math.floor((W - bw) / 2);
    ras.drawBox(bx, H - 30, bw, 11, ras.cGreen, ras.cBgBar);
    ras.drawText(bx + 5, H - 27, msg, ras.cGreen);
  }

  // 4. Bottom DOS Control Bar (y = 185..199)
  ras.fillRect(0, H - 15, W, 15, ras.cBgBar);
  ras.drawLine(0, H - 15, W - 1, H - 15, ras.cCyanDim);
  ras.drawText(4, H - 12, 'WASD/RF:MOVE QE:ROLL LMB:LOOK RMB:ORBIT WHL/+/-:SPD', ras.cGray);
  ras.drawText(
    4,
    H - 6,
    `M:MAP I:SCAN V:WIRE C:FACE T:WARP G:GO L:LAND U:${hud.muted ? 'OFF' : 'SND'}`,
    ras.cCyan
  );
}

/**
 * Draws the Star Catalog + 3D Star Map overlay (M or Tab).
 */
export function drawStarCatalogMap(
  ras: VgaRasterizer,
  systems: readonly StarSystemSummary[],
  shipGalaxyPos: Vec3d,
  activeSystemIdx: number,
  cursorIdx: number,
  mapSpinAngle: number
): void {
  const W = UNIVERSE_CONFIG.width;
  const H = UNIVERSE_CONFIG.height;

  ras.drawBox(6, 17, W - 12, H - 35, ras.cCyan, ras.cBgBar);
  ras.drawLine(6, 27, W - 7, 27, ras.cCyanDim);
  ras.drawLine(176, 27, 176, H - 19, ras.cCyanDim);

  ras.drawText(11, 20, 'STAR CATALOG (2400 SYSTEMS)', ras.cAmber);
  ras.drawText(182, 20, '3D GALACTIC MAP', ras.cCyan);

  // Scrollable list on the left (15 visible rows)
  const visibleRows = 14;
  const start = Math.max(0, Math.min(systems.length - visibleRows, cursorIdx - Math.floor(visibleRows / 2)));

  for (let r = 0; r < visibleRows; r++) {
    const idx = start + r;
    if (idx >= systems.length) break;
    const sys = systems[idx];
    const rowY = 30 + r * 9;
    const isSel = idx === cursorIdx;
    const isCurr = idx === activeSystemIdx;

    if (isSel) {
      ras.fillRect(8, rowY - 1, 166, 8, ras.cCyanDim);
    }

    const distLy = vec3Distance(shipGalaxyPos, sys.positionM) / LY_METERS;
    const tag =
      sys.index === 0
        ? 'HM'
        : sys.kind === 'blackhole'
          ? 'BH'
          : sys.kind === 'binary'
            ? 'BI'
            : sys.spectral;
    const distTxt = distLy < 10 ? distLy.toFixed(1) : String(Math.round(distLy));
    const line = `${isSel ? '>' : isCurr ? '*' : ' '}${sys.name.slice(0, 13).padEnd(13, ' ')} ${tag.padEnd(2, ' ')} ${distTxt.padStart(5, ' ')}LY`;
    ras.drawText(10, rowY, line, isSel ? ras.cAmber : isCurr ? ras.cGreen : ras.cWhite);
  }

  // Right side: rotating 3D wireframe star map
  const mapCx = 244;
  const mapCy = 84;
  const cosA = Math.cos(mapSpinAngle);
  const sinA = Math.sin(mapSpinAngle);
  const tilt = 0.52;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  const scale = 52 / UNIVERSE_CONFIG.galaxyRadiusLy;

  // Draw galactic coordinate ring
  for (let s = 0; s < 24; s++) {
    const a0 = (s / 24) * Math.PI * 2;
    const a1 = ((s + 1) / 24) * Math.PI * 2;
    const x0 = mapCx + Math.cos(a0) * 54;
    const y0 = mapCy + Math.sin(a0) * 54 * cosT;
    const x1 = mapCx + Math.cos(a1) * 54;
    const y1 = mapCy + Math.sin(a1) * 54 * cosT;
    ras.drawLine(x0, y0, x1, y1, ras.cCyanDim);
  }

  // Plot sample of galaxy stars in 3D rotated view
  const stride = Math.max(1, Math.floor(systems.length / 420));
  for (let i = 0; i < systems.length; i += stride) {
    const s = systems[i];
    const lx = (s.positionM.x / LY_METERS) * scale;
    const ly = (s.positionM.y / LY_METERS) * scale;
    const lz = (s.positionM.z / LY_METERS) * scale;

    const rx = lx * cosA - lz * sinA;
    const rz = lx * sinA + lz * cosA;
    const py = mapCy - (ly * cosT - rz * sinT);
    const px = mapCx + rx;
    if (px >= 180 && px <= W - 10 && py >= 30 && py <= 136) {
      ras.plotPixel(Math.round(px), Math.round(py), ras.quantizeRgb(s.color[0], s.color[1], s.color[2]));
    }
  }

  // Plot ship position & selected destination
  const plotMarker = (posM: Vec3d, col: number, box = false): void => {
    const lx = (posM.x / LY_METERS) * scale;
    const ly = (posM.y / LY_METERS) * scale;
    const lz = (posM.z / LY_METERS) * scale;
    const rx = lx * cosA - lz * sinA;
    const rz = lx * sinA + lz * cosA;
    const px = Math.round(mapCx + rx);
    const py = Math.round(mapCy - (ly * cosT - rz * sinT));
    if (box) {
      ras.drawBox(px - 2, py - 2, 5, 5, col);
    } else {
      ras.drawLine(px - 3, py, px + 3, py, col);
      ras.drawLine(px, py - 3, px, py + 3, col);
    }
  };
  plotMarker(shipGalaxyPos, ras.cGreen, false);
  const selected = systems[cursorIdx];
  if (selected) {
    plotMarker(selected.positionM, ras.cAmber, true);
    const dM = vec3Distance(shipGalaxyPos, selected.positionM);
    ras.drawLine(178, 138, W - 9, 138, ras.cCyanDim);
    ras.drawText(182, 142, `SEL: ${selected.name}`, ras.cAmber);
    ras.drawText(182, 150, `TYPE:${selected.kind.toUpperCase()} (${selected.spectral})`, ras.cWhite);
    ras.drawText(182, 158, `DIST:${formatDistance(dM)} LT:${formatLightTime(dM)}`, ras.cCyan);
  }

  ras.drawText(182, 170, '[ENTER/G] WARP  [M/TAB] EXIT', ras.cGreen);
}

/**
 * Draws the Target Scan panel (S).
 */
export function drawScanPanel(
  ras: VgaRasterizer,
  body: CelestialBody | null,
  distM: number
): void {
  const W = UNIVERSE_CONFIG.width;
  const H = UNIVERSE_CONFIG.height;

  ras.drawBox(18, 28, W - 36, H - 56, ras.cCyan, ras.cBgBar);
  ras.drawLine(18, 39, W - 19, 39, ras.cCyanDim);
  ras.drawText(24, 31, 'SPECTRAL & ORBITAL SCANNER [I]', ras.cAmber);

  if (!body) {
    ras.drawText(26, 52, 'NO TARGET LOCKED IN CURRENT SYSTEM.', ras.cWhite);
    ras.drawText(26, 64, 'USE [N] OR [M] TO SELECT A BODY.', ras.cGray);
    return;
  }

  const radiusKm = Math.round(body.radiusM / 1000);
  const massExp = body.massKg.toExponential(2).replace('+', '');
  const gravG = (body.gravityMps2 / 9.80665).toFixed(2);
  const tempC = Math.round(body.temperatureK - 273.15);

  ras.drawText(26, 44, `NAME: ${body.name}`, ras.cGreen);
  ras.drawText(176, 44, `CLASS: ${body.kind.toUpperCase()}`, ras.cCyan);

  ras.drawText(26, 56, `RADIUS: ${radiusKm} KM`, ras.cWhite);
  ras.drawText(176, 56, `MASS: ${massExp} KG`, ras.cWhite);

  ras.drawText(26, 66, `GRAVITY: ${body.gravityMps2.toFixed(2)} M/S2 (${gravG}G)`, ras.cWhite);
  ras.drawText(26, 76, `DAY LEN: ${body.dayLengthHours.toFixed(1)} HRS`, ras.cWhite);
  ras.drawText(176, 76, `TEMP: ${Math.round(body.temperatureK)}K (${tempC}C)`, ras.cWhite);

  ras.drawText(26, 88, 'COMPOSITION:', ras.cAmber);
  ras.drawText(26, 96, body.composition.slice(0, 50), ras.cWhite);

  ras.drawLine(22, 107, W - 23, 107, ras.cCyanDim);
  if (body.orbit) {
    const aStr =
      body.orbit.semiMajorAxisM > AU_METERS * 0.05
        ? `${(body.orbit.semiMajorAxisM / AU_METERS).toFixed(2)} AU`
        : `${Math.round(body.orbit.semiMajorAxisM / 1000)} KM`;
    const pDays = body.orbit.periodSec / 86400;
    const pStr = pDays > 400 ? `${(pDays / 365.25).toFixed(2)} YR` : `${pDays.toFixed(1)} D`;
    ras.drawText(26, 112, `ORBIT A: ${aStr}   ECC: ${body.orbit.eccentricity.toFixed(3)}`, ras.cCyan);
    ras.drawText(26, 122, `PERIOD : ${pStr}   TILT: ${Math.round((body.axialTilt * 180) / Math.PI)} DEG`, ras.cCyan);
  } else {
    ras.drawText(26, 114, 'ORBIT: SYSTEM BARYCENTER / PRIMARY', ras.cCyan);
  }

  ras.drawText(26, 134, `RANGE: ${formatDistance(distM)}   LIGHT TIME: ${formatLightTime(distM)}`, ras.cAmber);
  ras.drawText(26, 152, '[N/P] CYCLE TARGET   [C] FACE   [G] WARP   [I] CLOSE', ras.cGray);
}

/**
 * ============================================================================
 * LANDING STUB (PLUG-IN POINT FOR FUTURE PROCEDURAL TERRAIN GENERATOR)
 * Called when the player presses [L] within landing altitude of a body.
 * Replace renderLandingPlaceholder() with the terrain engine later.
 * ============================================================================
 */
export function renderLandingPlaceholder(
  ras: VgaRasterizer,
  body: CelestialBody,
  altitudeM: number
): void {
  const W = UNIVERSE_CONFIG.width;
  const H = UNIVERSE_CONFIG.height;

  ras.clear(ras.cBgBar);
  ras.drawBox(10, 10, W - 20, H - 20, ras.cGreen, ras.cBlack);
  ras.drawLine(10, 26, W - 11, 26, ras.cCyanDim);

  ras.drawText(20, 16, 'PLANETARY LANDING MODULE — STANDBY STUB', ras.cAmber);
  ras.drawText(20, 36, `TOUCHDOWN TARGET : ${body.name}`, ras.cGreen);
  ras.drawText(20, 46, `SURFACE CLASS    : ${body.kind.toUpperCase()}`, ras.cWhite);
  ras.drawText(20, 56, `ENTRY ALTITUDE   : ${formatDistance(altitudeM)}`, ras.cCyan);
  ras.drawText(20, 66, `SURFACE GRAVITY  : ${body.gravityMps2.toFixed(2)} M/S2`, ras.cWhite);
  ras.drawText(20, 76, `AMBIENT TEMP     : ${Math.round(body.temperatureK)} K`, ras.cWhite);
  ras.drawText(20, 86, `COMPOSITION      : ${body.composition.slice(0, 36)}`, ras.cGray);

  ras.drawBox(22, 102, W - 44, 48, ras.cCyanDim, ras.cBgBar);
  ras.drawText(30, 112, 'TERRAIN GENERATOR HOOK READY FOR MODULE EXPANSION.', ras.cWhite);
  ras.drawText(30, 122, 'SURFACE FLIGHT & HEIGHTMAP ENGINE PENDING DISK 2.', ras.cGray);
  ras.drawText(30, 134, `SEED: 0X${body.seed.toString(16).toUpperCase()}`, ras.cAmber);

  ras.drawText(46, 166, 'PRESS [L], [ENTER], OR [ESC] TO RETURN TO ORBIT', ras.cGreen);
}
