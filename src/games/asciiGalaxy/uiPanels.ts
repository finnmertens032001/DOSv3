import type { AsciiCellBuffer } from './cellRenderer';
import {
  BLACK_HOLE_CONFIG,
  GALAXY_CONFIG,
  type GalaxyDisplayMode,
  type MapDetailMode,
  type TerminatorMode,
  TIME_SPEED_STEPS,
  VGA,
  type VgaColor,
} from './config';
import {
  AU_M,
  C_LIGHT,
  DAY_SEC,
  EARTH_MASS_KG,
  formatDistanceMeters,
  formatSci,
  formatUtcFromJ2000Days,
  G_CONST,
  LY_M,
  SOL_X_LY,
  SOL_Y_LY,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  toGalacticLB,
} from './coordinates';
import {
  fitTextWithMarker,
  formatDayLength,
  formatDistanceLyCandidates,
  formatDotLeaderLine,
  formatGravityCandidates,
  formatLuminosityCandidates,
  formatPeriodCandidates,
  formatPlanetMassCandidates,
  formatPlanetRadiusCandidates,
  formatStarMassCandidates,
  formatStarRadiusCandidates,
  formatTempRangeCandidates,
  formatTimeDurationCompact,
  formatTimeDurationSec,
  provenanceBadge,
  provenanceShort,
} from './formatters';
import { classifyTargetLandability } from './landingConfig';
import { computeGravityMetrics, computeOrbitalState, orbitalPeriodSeconds } from './physics';
import type { EclipseStatus } from './planetRenderer';
import { getLandingLogForBody } from './surfaceMode';
import {
  getBlackHoleKind,
  isBlackHoleAccreting,
  isBlackHoleRecord,
  type LayerMode,
  type NBodySimState,
  type ProvenanceTag,
  type ScaleLevel,
  type SelectionTarget,
  type SpectralLetter,
  type StarRecord,
} from './types';

export { formatTimeDurationSec, provenanceBadge, provenanceShort };

/**
 * ============================================================================
 * ASCII GALAXY — DATA PANEL, MINIMAP, EDGE-ON GAUGE, STATUS BAR & OVERLAYS
 * ============================================================================
 */

export interface PanelLine {
  text: string;
  fg: VgaColor;
  bg?: VgaColor;
  childIndex?: number; // clickable/selectable child index
  provTag?: ProvenanceTag;
  isMoreInfoButton?: boolean;
  isLandButton?: boolean;
  landable?: boolean;
  isProbe?: boolean;
}

export interface NearbyEntry {
  rank: number;
  star: StarRecord;
  distLy: number;
  screenCol?: number;
  screenRow?: number;
}

export interface View3DPanelInfo {
  enabled: boolean;
  yawDeg: number;
  pitchDeg: number;
  perspective: boolean;
  camDistanceText: string;
  cameraBasis: {
    R: { x: number; y: number; z: number };
    U: { x: number; y: number; z: number };
    C: { x: number; y: number; z: number };
  };
}

export interface LayoutRects {
  mapX: number;
  mapY: number;
  mapW: number;
  mapH: number;
  // Inner drawable map area (excluding border and edge-on gauge)
  innerX: number;
  innerY: number;
  innerW: number;
  innerH: number;
  // Edge-on gauge inside map right edge
  gaugeX: number;
  gaugeY: number;
  gaugeW: number;
  gaugeH: number;
  // Right data panel
  panelX: number;
  panelY: number;
  panelW: number;
  panelH: number;
  // Bottom bar
  bottomY: number;
}

export function computeLayout(cols: number, rows: number): LayoutRects {
  const panelW = Math.max(32, Math.min(44, Math.round(cols * 0.31)));
  const mapW = cols - panelW;
  const bodyH = rows - 1;
  const gaugeW = 5;

  return {
    mapX: 0,
    mapY: 0,
    mapW,
    mapH: bodyH,
    innerX: 1,
    innerY: 1,
    innerW: Math.max(10, mapW - 2 - gaugeW),
    innerH: Math.max(8, bodyH - 2),
    gaugeX: mapW - 1 - gaugeW,
    gaugeY: 1,
    gaugeW,
    gaugeH: Math.max(8, bodyH - 2),
    panelX: mapW,
    panelY: 0,
    panelW,
    panelH: bodyH,
    bottomY: rows - 1,
  };
}

export function spectralColor(letter: SpectralLetter): VgaColor {
  switch (letter) {
    case 'O':
    case 'B':
      return VGA.BRIGHT_BLUE;
    case 'A':
      return VGA.WHITE;
    case 'F':
      return VGA.YELLOW;
    case 'G':
      return VGA.YELLOW;
    case 'K':
      return VGA.BROWN;
    case 'M':
      return VGA.BRIGHT_RED;
    case 'D':
      return VGA.BRIGHT_CYAN;
    case 'PSR':
    case 'BH':
      return VGA.BRIGHT_MAGENTA;
    case 'RG':
      return VGA.BRIGHT_RED;
    case 'L':
    case 'T':
      return VGA.DARK_GRAY;
  }
}

function buildViewOrEclipseLine(
  maxWidth: number,
  view3dInfo?: View3DPanelInfo | null,
  eclipseStatus?: EclipseStatus | null
): { text: string; fg: VgaColor } | null {
  const eclipseParts: string[] = [];
  if (eclipseStatus) {
    if (eclipseStatus.inShadowOf.length > 0) {
      eclipseParts.push(`ECLIPSE: in shadow of ${eclipseStatus.inShadowOf.join(',')}`);
    } else if (eclipseStatus.castingShadowOn.length > 0) {
      eclipseParts.push(`ECLIPSE: shadow on ${eclipseStatus.castingShadowOn.join(',')}`);
    }
  }
  const viewPart = view3dInfo?.enabled
    ? `3D ${Math.round(view3dInfo.yawDeg)}°/${Math.round(view3dInfo.pitchDeg)}° ${view3dInfo.perspective ? 'P' : 'O'}`
    : '';

  if (eclipseParts.length > 0 && viewPart) {
    const combined = `${eclipseParts[0]} | ${viewPart}`;
    if (combined.length <= maxWidth) {
      return { text: combined, fg: eclipseStatus!.inShadowOf.length > 0 ? VGA.BRIGHT_RED : VGA.YELLOW };
    }
    return {
      text: fitTextWithMarker(eclipseParts[0]!, maxWidth),
      fg: eclipseStatus!.inShadowOf.length > 0 ? VGA.BRIGHT_RED : VGA.YELLOW,
    };
  }
  if (eclipseParts.length > 0) {
    return {
      text: fitTextWithMarker(eclipseParts[0]!, maxWidth),
      fg: eclipseStatus!.inShadowOf.length > 0 ? VGA.BRIGHT_RED : VGA.YELLOW,
    };
  }
  if (viewPart) {
    return {
      text: formatDotLeaderLine('View', [viewPart], maxWidth),
      fg: VGA.BRIGHT_CYAN,
    };
  }
  return null;
}

export function buildSelectedObjectLines(
  target: SelectionTarget | null,
  daysSinceJ2000: number,
  nbody: NBodySimState | null,
  maxWidth: number,
  view3dInfo?: View3DPanelInfo | null,
  eclipseStatus?: EclipseStatus | null,
  bhJetsActive?: boolean
): { headerTitle: string; headerTag: string; keyFactCount: number; lines: PanelLine[] } {
  const w = Math.max(12, maxWidth);
  const lines: PanelLine[] = [];
  const pushFitted = (text: string, fg: VgaColor = VGA.LIGHT_GRAY, childIndex?: number, bg?: VgaColor): void => {
    lines.push({ text: fitTextWithMarker(text, w), fg, bg, childIndex });
  };
  const kvDot = (
    label: string,
    candidates: string[],
    fg: VgaColor = VGA.LIGHT_GRAY,
    shortLabel?: string
  ): void => {
    lines.push({
      text: formatDotLeaderLine(label, candidates, w, shortLabel),
      fg,
    });
  };
  const pushMoreInfoButton = (): void => {
    const lbl = '[I] MORE INFO >>';
    lines.push({
      text: fitTextWithMarker(lbl, w),
      fg: VGA.WHITE,
      bg: VGA.BLUE,
      isMoreInfoButton: true,
    });
  };
  const pushLandButton = (): void => {
    const landInfo = classifyTargetLandability(target);
    const bodyId =
      target?.type === 'planet'
        ? target.planet.id
        : target?.type === 'moon'
          ? target.moon.id
          : null;
    if (bodyId) {
      const visits = getLandingLogForBody(bodyId);
      if (visits.length > 0) {
        kvDot('Landing log', [`${visits.length} visit${visits.length > 1 ? 's' : ''}`], VGA.BRIGHT_GREEN, 'Land log');
      }
    }
    lines.push({
      text: fitTextWithMarker(landInfo.buttonLabel, w),
      fg: landInfo.landable ? (landInfo.isAtmosphericProbe ? VGA.YELLOW : VGA.WHITE) : VGA.DARK_GRAY,
      bg: landInfo.landable ? (landInfo.isAtmosphericProbe ? VGA.BROWN : VGA.GREEN) : VGA.BLACK,
      isLandButton: true,
      landable: landInfo.landable,
      isProbe: landInfo.isAtmosphericProbe,
    });
  };

  if (!target) {
    pushFitted('No object selected.', VGA.DARK_GRAY);
    pushFitted('Left-click an object on map,', VGA.DARK_GRAY);
    pushFitted('or press [/] to search.', VGA.DARK_GRAY);
    pushFitted('Press [HOME] to fly to Sol.', VGA.CYAN);
    return {
      headerTitle: fitTextWithMarker('GALACTIC VIEW', w),
      headerTag: fitTextWithMarker('[MILKY WAY]', w),
      keyFactCount: lines.length,
      lines,
    };
  }

  // REGION (core, arm, nebula, cluster) — 7 key facts + optional 3D view + button
  if (target.type === 'region') {
    const r = target.region;
    const lb = toGalacticLB(r.xLy, r.yLy, r.zLy);
    kvDot('Type', [r.kind.toUpperCase()], VGA.BRIGHT_CYAN);
    kvDot('Dist Sol', formatDistanceLyCandidates(lb.distFromSolLy), VGA.LIGHT_GRAY, 'SolDist');
    kvDot('Dist Core', formatDistanceLyCandidates(lb.distFromCoreLy), VGA.LIGHT_GRAY, 'CoreDst');
    kvDot('Gal l / b', [`${lb.lDeg.toFixed(1)}° / ${lb.bDeg.toFixed(1)}°`, `${Math.round(lb.lDeg)}/${Math.round(lb.bDeg)}`]);
    kvDot('Z height', [`${r.zLy >= 0 ? '+' : ''}${Math.round(r.zLy)} ly`]);
    kvDot('Radius', formatDistanceLyCandidates(r.radiusLy));
    kvDot('Stars est', [r.starCountEst != null ? formatSci(r.starCountEst, '', 2) : '-'], VGA.LIGHT_GRAY, 'Stars');
    kvDot('Age', [r.ageGyr != null ? `${r.ageGyr.toFixed(2)} Gyr` : '-']);

    const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
    if (viewLine) pushFitted(viewLine.text, viewLine.fg);
    pushMoreInfoButton();
    pushLandButton();

    return {
      headerTitle: fitTextWithMarker(`${r.kind.toUpperCase()}: ${r.name}`, w),
      headerTag: fitTextWithMarker(provenanceBadge(r.provenance), w),
      keyFactCount: lines.length,
      lines,
    };
  }

  // BLACK HOLE OR STAR
  if (target.type === 'star') {
    const s = target.star;
    const pTag = s.provenance;
    const lb = toGalacticLB(s.xLy, s.yLy, s.zLy);
    const planets = s.planets ?? [];
    const comps = s.companions ?? [];

    if (isBlackHoleRecord(s)) {
      const bhKind = getBlackHoleKind(s);
      const rsM = s.radiusM ?? (s.massKg != null ? (2 * G_CONST * s.massKg) / (C_LIGHT * C_LIGHT) : 2953);
      const shadowDiaM = 2 * Math.sqrt(27) * rsM;
      const accreting = isBlackHoleAccreting(s);
      const inclDeg = s.discInclinationDeg ?? BLACK_HOLE_CONFIG.defaultInclinationDeg;

      kvDot('Type', [`BLACK HOLE (${bhKind})`, bhKind], VGA.BRIGHT_MAGENTA);
      kvDot('Mass', formatStarMassCandidates(s.massKg));
      kvDot('Schwarz R', formatStarRadiusCandidates(rsM, true), VGA.LIGHT_GRAY, 'R_s');
      kvDot('Shadow D', [`5.2 Rs (${formatStarRadiusCandidates(shadowDiaM, true)[0]})`, '~5.2 Rs'], VGA.LIGHT_GRAY, 'Shadow');
      kvDot('Phot/ISCO', ['1.5 / 3.0 Rs', '1.5/3 Rs'], VGA.LIGHT_GRAY, 'Ph/ISCO');
      kvDot('Dist Sol', formatDistanceLyCandidates(lb.distFromSolLy), VGA.LIGHT_GRAY, 'SolDist');
      kvDot('Disc', accreting ? [`Active (${Math.round(inclDeg)}° inc)`, 'Active'] : ['Dormant (unfed)', 'Dormant'], accreting ? VGA.YELLOW : VGA.DARK_GRAY);
      kvDot('Model', ['Schwarzschild (a=0)', 'Schwarz.'], VGA.BRIGHT_CYAN);
      if (bhJetsActive !== undefined) {
        kvDot('[K] Jets', [bhJetsActive ? 'ON (polar cyan)' : 'OFF', bhJetsActive ? 'ON' : 'OFF'], bhJetsActive ? VGA.BRIGHT_CYAN : VGA.DARK_GRAY, 'Jets [K]');
      }

      const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
      if (viewLine) pushFitted(viewLine.text, viewLine.fg);
      pushMoreInfoButton();
      pushLandButton();
      const keyFactCount = lines.length;

      pushFitted(`── CHILDREN (${comps.length}) ──`, VGA.WHITE);
      if (comps.length === 0) {
        pushFitted('  (no resolved companions)', VGA.DARK_GRAY);
      } else {
        const bhMass = s.massKg ?? SOLAR_MASS_KG;
        comps.forEach((c, idx) => {
          const pSec = orbitalPeriodSeconds(c.orbit.aM, bhMass, c.massKg ?? 0);
          const pCompact = formatTimeDurationCompact(pSec);
          const rowLeft = ` ${String(idx + 1).padStart(2, ' ')}. ${c.name}`;
          lines.push({
            text: formatDotLeaderLine(rowLeft, [`${c.spectralType} ${pCompact}`, pCompact], w),
            fg: VGA.LIGHT_GRAY,
            childIndex: idx,
          });
        });
      }

      const hdrPrefix = bhKind === 'SMBH' ? 'SMBH' : bhKind === 'IMBH' ? 'IMBH' : 'STELLAR BH';
      const bhTag =
        pTag === 'REAL'
          ? (s.approx ? '[REAL]/[DERIVED] (~)' : '[REAL] / [DERIVED]')
          : `${provenanceBadge(pTag, s.approx)} / [DERIVED]`;

      return {
        headerTitle: fitTextWithMarker(`${hdrPrefix}: ${s.name}`, w),
        headerTag: fitTextWithMarker(bhTag, w),
        keyFactCount,
        lines,
      };
    }

    // STAR: spectral class, mass, radius, luminosity, temperature, age, distance from Sol, planet count, multiplicity (9 lines)
    kvDot('Class', [`${s.spectralType} (${s.stage})`, s.spectralType], spectralColor(s.spectralLetter));
    kvDot('Mass', formatStarMassCandidates(s.massKg));
    kvDot('Radius', formatStarRadiusCandidates(s.radiusM, false));
    kvDot('Luminosity', formatLuminosityCandidates(s.luminosityW), VGA.LIGHT_GRAY, 'Lum');
    kvDot('Temp Teff', [s.teffK != null ? `${Math.round(s.teffK)} K` : '-'], VGA.LIGHT_GRAY, 'Teff');
    kvDot('Age', [s.ageGyr != null ? `${s.ageGyr.toFixed(2)} Gyr` : '-']);
    kvDot('Dist Sol', formatDistanceLyCandidates(lb.distFromSolLy), VGA.LIGHT_GRAY, 'SolDist');
    kvDot('Planets', [`${planets.length}`, String(planets.length)]);
    kvDot('Multipl.', [`${s.multiplicity} star${s.multiplicity > 1 ? 's' : ''}`, `${s.multiplicity}x`], VGA.LIGHT_GRAY, 'Mult');

    if (nbody && nbody.active && nbody.starId === s.id) {
      kvDot('N-Body', [`ON (${nbody.bodies.length})`], VGA.BRIGHT_MAGENTA);
    }

    const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
    if (viewLine) pushFitted(viewLine.text, viewLine.fg);
    pushMoreInfoButton();
    pushLandButton();
    const keyFactCount = lines.length;

    const childHdr = `── CHILDREN (${planets.length}) ──`;
    pushFitted(childHdr, VGA.WHITE);
    if (planets.length === 0) {
      pushFitted('  (none)', VGA.DARK_GRAY);
    } else {
      planets.forEach((p, idx) => {
        const aAu = (p.orbit.aM / AU_M).toFixed(p.orbit.aM < 0.5 * AU_M ? 3 : 2);
        const mPart = p.massKg != null ? `${(p.massKg / EARTH_MASS_KG).toFixed(1)}Me` : '-';
        const rowLeft = ` ${String(idx + 1).padStart(2, ' ')}. ${p.name}`;
        const rightVals = [`${aAu}AU ${mPart}`, `${aAu}AU`];
        lines.push({
          text: formatDotLeaderLine(rowLeft, rightVals, w),
          fg: VGA.LIGHT_GRAY,
          childIndex: idx,
        });
      });
    }

    return {
      headerTitle: fitTextWithMarker(`STAR: ${s.name}`, w),
      headerTag: fitTextWithMarker(provenanceBadge(pTag, s.approx), w),
      keyFactCount,
      lines,
    };
  }

  // COMPANION STAR (e.g. S2 around Sgr A*, HDE 226868 around Cygnus X-1)
  if (target.type === 'companion') {
    const { star, companion: c } = target;
    const pTag = c.provenance;
    const hostMass = star.massKg ?? SOLAR_MASS_KG;
    const sv = computeOrbitalState(c.orbit, hostMass + (c.massKg ?? 0), daysSinceJ2000);
    const rAu = Math.hypot(sv.x, sv.y, sv.z) / AU_M;
    const vKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
    const pSec = orbitalPeriodSeconds(c.orbit.aM, hostMass, c.massKg ?? 0);

    kvDot('Host', [star.name], VGA.BRIGHT_CYAN);
    kvDot('Class', [c.spectralType], spectralColor(c.spectralLetter));
    kvDot('Mass', formatStarMassCandidates(c.massKg));
    kvDot('Radius', formatStarRadiusCandidates(c.radiusM, false));
    kvDot('Temp Teff', [c.teffK != null ? `${Math.round(c.teffK)} K` : '-'], VGA.LIGHT_GRAY, 'Teff');
    kvDot('Orb period', formatPeriodCandidates(pSec), VGA.LIGHT_GRAY, 'Period');
    kvDot('Semi-maj a', [`${(c.orbit.aM / AU_M).toFixed(1)} AU`], VGA.LIGHT_GRAY, 'a');
    kvDot('Live r / v', [`${rAu.toFixed(1)}AU ${Math.round(vKms)}km/s`, `${rAu.toFixed(0)}AU`], VGA.BRIGHT_GREEN, 'r / v');

    const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
    if (viewLine) pushFitted(viewLine.text, viewLine.fg);
    pushMoreInfoButton();
    pushLandButton();

    return {
      headerTitle: fitTextWithMarker(`STAR (COMP): ${c.name}`, w),
      headerTag: fitTextWithMarker(provenanceBadge(pTag, c.approx), w),
      keyFactCount: lines.length,
      lines,
    };
  }

  // PLANET OR ASTEROID/COMET
  if (target.type === 'planet') {
    const { star, planet: p } = target;
    const pTag = p.provenance;
    const starMass = star.massKg ?? SOLAR_MASS_KG;
    const sv = computeOrbitalState(p.orbit, starMass, daysSinceJ2000);
    const distAu = Math.hypot(sv.x, sv.y, sv.z) / AU_M;
    const grav = computeGravityMetrics(p.massKg, p.radiusM, starMass, star.radiusM, p.orbit.aM, p.orbit.e);
    const periodSec = orbitalPeriodSeconds(p.orbit.aM, starMass, p.massKg ?? 0);
    const lumSol = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
    const aAu = p.orbit.aM / AU_M;
    const teqK =
      278.5 *
      Math.pow((1 - p.albedo) / 0.7, 0.25) *
      Math.pow(Math.max(1e-6, lumSol), 0.25) /
      Math.sqrt(Math.max(1e-6, aAu));
    const hzIn = 0.95 * Math.sqrt(Math.max(1e-6, lumSol));
    const hzOut = 1.37 * Math.sqrt(Math.max(1e-6, lumSol));
    const inHz = aAu >= hzIn && aAu <= hzOut;
    const isMinor = p.kind === 'asteroid' || p.kind === 'comet';

    if (isMinor) {
      // OTHER (asteroid / comet): 6-8 most relevant fields
      kvDot('Type', [p.kind.toUpperCase()], VGA.BRIGHT_CYAN);
      kvDot('Radius', formatPlanetRadiusCandidates(p.radiusM));
      kvDot('Semi-maj a', [`${aAu.toFixed(3)} AU`, `${aAu.toFixed(1)}AU`], VGA.LIGHT_GRAY, 'a');
      kvDot('Eccent.', [p.orbit.e.toFixed(4), p.orbit.e.toFixed(2)], VGA.LIGHT_GRAY, 'Ecc');
      kvDot('Orb period', formatPeriodCandidates(periodSec), VGA.LIGHT_GRAY, 'Period');
      kvDot('Temp', formatTempRangeCandidates(p.surfaceTempK, teqK));
      kvDot('Live dist', [`${distAu.toFixed(3)} AU`, `${distAu.toFixed(1)}AU`], VGA.BRIGHT_GREEN, 'Dist r');
      kvDot('Day len', formatDayLength(p.rotationPeriodHr), VGA.LIGHT_GRAY, 'Day');
    } else {
      // PLANET: type, mass, radius, surface gravity, orbital period, day length, surface/eq temp, moon count, in-HZ flag (9 lines)
      kvDot('Type', [p.kind], VGA.BRIGHT_CYAN);
      kvDot('Mass', formatPlanetMassCandidates(p.massKg));
      kvDot('Radius', formatPlanetRadiusCandidates(p.radiusM));
      kvDot('Surf grav', formatGravityCandidates(grav.surfaceGravityMs2), VGA.LIGHT_GRAY, 'Gravity');
      kvDot('Orb period', formatPeriodCandidates(periodSec), VGA.LIGHT_GRAY, 'Period');
      kvDot('Day length', formatDayLength(p.rotationPeriodHr), VGA.LIGHT_GRAY, 'Day');
      kvDot('Temp', formatTempRangeCandidates(p.surfaceTempK, teqK));
      kvDot('Moons', [`${p.totalMoonCount}`, String(p.totalMoonCount)]);
      kvDot('Habit. Z', [inHz ? 'YES (In HZ)' : 'NO', inHz ? 'YES' : 'NO'], inHz ? VGA.BRIGHT_GREEN : VGA.LIGHT_GRAY, 'In HZ');
    }

    const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
    if (viewLine) pushFitted(viewLine.text, viewLine.fg);
    pushMoreInfoButton();
    pushLandButton();
    const keyFactCount = lines.length;

    if (!isMinor || p.moons.length > 0) {
      pushFitted(`── CHILDREN (${p.moons.length}/${p.totalMoonCount}) ──`, VGA.WHITE);
      if (p.moons.length === 0) {
        pushFitted('  (no modeled moons)', VGA.DARK_GRAY);
      } else {
        p.moons.forEach((m, idx) => {
          const rKm = Math.round(m.orbit.aM / 1000);
          const rowLeft = ` ${String(idx + 1).padStart(2, ' ')}. ${m.name}`;
          const rightVals = [`${rKm.toLocaleString()}km`, `${rKm}km`];
          lines.push({
            text: formatDotLeaderLine(rowLeft, rightVals, w),
            fg: VGA.LIGHT_GRAY,
            childIndex: idx,
          });
        });
      }
    }

    return {
      headerTitle: fitTextWithMarker(`${p.kind.toUpperCase()}: ${p.name}`, w),
      headerTag: fitTextWithMarker(provenanceBadge(pTag, p.approx), w),
      keyFactCount,
      lines,
    };
  }

  // MOON: parent, radius, orbital period, surface gravity, temperature, tidal lock (6 lines)
  const { planet, moon: m } = target;
  const pTag = m.provenance;
  const pMass = planet.massKg ?? EARTH_MASS_KG;
  const grav = computeGravityMetrics(m.massKg, m.radiusM, pMass, planet.radiusM, m.orbit.aM, m.orbit.e);
  const periodSec = orbitalPeriodSeconds(m.orbit.aM, pMass, m.massKg ?? 0);

  kvDot('Parent', [planet.name], VGA.BRIGHT_CYAN);
  kvDot('Radius', formatPlanetRadiusCandidates(m.radiusM));
  kvDot('Orb period', formatPeriodCandidates(periodSec), VGA.LIGHT_GRAY, 'Period');
  kvDot('Surf grav', formatGravityCandidates(grav.surfaceGravityMs2), VGA.LIGHT_GRAY, 'Gravity');
  kvDot('Temp', formatTempRangeCandidates(m.surfaceTempK, null));
  kvDot('Tidal lock', [m.tidalLocked ? 'YES (sync)' : 'NO', m.tidalLocked ? 'YES' : 'NO'], VGA.LIGHT_GRAY, 'Locked');

  const viewLine = buildViewOrEclipseLine(w, view3dInfo, eclipseStatus);
  if (viewLine) pushFitted(viewLine.text, viewLine.fg);
  pushMoreInfoButton();
  pushLandButton();

  return {
    headerTitle: fitTextWithMarker(`MOON: ${m.name}`, w),
    headerTag: fitTextWithMarker(provenanceBadge(pTag, m.approx), w),
    keyFactCount: lines.length,
    lines,
  };
}

/**
 * Renders the 14x7 corner Minimap showing the whole Milky Way and current viewport.
 */
export function renderMinimap(
  buf: AsciiCellBuffer,
  x: number,
  y: number,
  camXLy: number,
  camYLy: number,
  metersPerCell: number,
  mapCols: number,
  mapRows: number,
  view3dEnabled = false,
  view3dYawDeg = 0
): void {
  const w = 16;
  const h = 9;
  buf.box(x, y, w, h, {
    fg: VGA.DARK_GRAY,
    bg: VGA.BLACK,
    title: 'MAP[M]',
    titleFg: VGA.CYAN,
    fillChar: ' ',
  });
  buf.reserveLabelRect(x, y, w, h);

  const iw = w - 2; // 14
  const ih = h - 2; // 7
  const galSpan = GALAXY_CONFIG.galaxyDiameterLy * 1.05; // 105,000 ly across 14 cells

  for (let r = 0; r < ih; r++) {
    const wy = ((r + 0.5) / ih - 0.5) * galSpan;
    for (let c = 0; c < iw; c++) {
      const wx = ((c + 0.5) / iw - 0.5) * galSpan;
      const dist = Math.hypot(wx, wy);
      let ch = ' ';
      let fg: VgaColor = VGA.BLACK;
      if (dist < 8_000) {
        ch = '#';
        fg = VGA.YELLOW;
      } else if (dist < 28_000) {
        ch = ':';
        fg = VGA.CYAN;
      } else if (dist < 50_000) {
        ch = '.';
        fg = VGA.BLUE;
      }
      buf.put(x + 1 + c, y + 1 + r, ch, fg, VGA.BLACK);
    }
  }

  // Sol dot
  const solC = Math.round(((SOL_X_LY / galSpan) + 0.5) * (iw - 1));
  const solR = Math.round(((SOL_Y_LY / galSpan) + 0.5) * (ih - 1));
  if (solC >= 0 && solC < iw && solR >= 0 && solR < ih) {
    buf.put(x + 1 + solC, y + 1 + solR, 'S', VGA.BRIGHT_GREEN, VGA.BLACK);
  }

  // Camera marker
  const camC = Math.max(0, Math.min(iw - 1, Math.round(((camXLy / galSpan) + 0.5) * (iw - 1))));
  const camR = Math.max(0, Math.min(ih - 1, Math.round(((camYLy / galSpan) + 0.5) * (ih - 1))));

  // 3D view-direction wedge indicator
  if (view3dEnabled) {
    const yawRad = (view3dYawDeg * Math.PI) / 180;
    const dirC = Math.sin(yawRad);
    const dirR = -Math.cos(yawRad);
    for (const step of [1, 2]) {
      const wc = Math.round(camC + dirC * step);
      const wr = Math.round(camR + dirR * step);
      if (wc >= 0 && wc < iw && wr >= 0 && wr < ih) {
        buf.put(x + 1 + wc, y + 1 + wr, step === 1 ? '+' : '.', VGA.BRIGHT_MAGENTA, VGA.BLACK);
      }
    }
    for (const spread of [-0.45, 0.45]) {
      const wc = Math.round(camC + Math.sin(yawRad + spread) * 2.1);
      const wr = Math.round(camR - Math.cos(yawRad + spread) * 2.1);
      if (wc >= 0 && wc < iw && wr >= 0 && wr < ih) {
        buf.put(x + 1 + wc, y + 1 + wr, '.', VGA.MAGENTA, VGA.BLACK);
      }
    }
  }

  const viewWidthLy = (mapCols * metersPerCell) / LY_M;
  const marker = viewWidthLy > 35_000 ? 'O' : '+';
  buf.put(x + 1 + camC, y + 1 + camR, marker, VGA.WHITE, VGA.BLACK);
  void mapRows;
}

/**
 * Renders the 5-cell-wide Edge-On Galactic Z-Slab Gauge along the right edge of MAP VIEW.
 */
export function renderEdgeOnGauge(
  buf: AsciiCellBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  slabCenterZLy: number,
  slabHalfThickLy: number,
  layerMode: LayerMode,
  selectedZLy: number | null,
  view3dEnabled = false,
  view3dPitchDeg = 90
): void {
  // Vertical separator on left of gauge
  for (let r = y; r < y + h; r++) {
    buf.put(x, r, '│', VGA.DARK_GRAY, VGA.BLACK);
  }
  buf.text(x + 1, y, 'Z-SL', VGA.CYAN, VGA.BLACK, w - 1);

  const plotTop = y + 1;
  const footerRows = view3dEnabled ? 3 : 2;
  const plotH = Math.max(4, h - 1 - footerRows);
  const zSpan = Math.max(5000, Math.abs(slabCenterZLy) + slabHalfThickLy + 1500, 10_000);

  for (let r = 0; r < plotH; r++) {
    // Top = +zSpan, Bottom = -zSpan
    const zLy = (0.5 - (r + 0.5) / plotH) * 2 * zSpan;
    const inDisk = Math.abs(zLy) <= 550;
    const inThick = Math.abs(zLy) <= 2200;
    const inSlab =
      layerMode === 'PROJECTION' ||
      Math.abs(zLy - slabCenterZLy) <= slabHalfThickLy;

    // Profile glyph (cols x+1..x+3)
    const chDisk = inDisk ? '═' : inThick ? '─' : '·';
    const fgDisk: VgaColor = inDisk ? VGA.YELLOW : inThick ? VGA.BLUE : VGA.DARK_GRAY;
    buf.put(x + 1, plotTop + r, inSlab ? '[' : ' ', inSlab ? VGA.BRIGHT_CYAN : VGA.BLACK, VGA.BLACK);
    buf.put(x + 2, plotTop + r, chDisk, fgDisk, VGA.BLACK);
    buf.put(x + 3, plotTop + r, inSlab ? ']' : ' ', inSlab ? VGA.BRIGHT_CYAN : VGA.BLACK, VGA.BLACK);

    // Selected object Z marker
    if (selectedZLy !== null) {
      const selR = Math.round((0.5 - selectedZLy / (2 * zSpan)) * (plotH - 1));
      if (selR === r) {
        buf.put(x + 4, plotTop + r, '<', VGA.BRIGHT_GREEN, VGA.BLACK);
      }
    }
  }

  if (view3dEnabled) {
    const absP = Math.abs(Math.round(view3dPitchDeg));
    const pStr = view3dPitchDeg < 0 ? `-${absP}` : `P${absP}`;
    buf.text(x + 1, y + h - 3, `${pStr}°`.slice(0, 4), VGA.BRIGHT_MAGENTA, VGA.BLACK);
  }

  // Footer Z readout
  const zShort =
    Math.abs(slabCenterZLy) >= 1000
      ? `${(slabCenterZLy / 1000).toFixed(1)}k`
      : `${Math.round(slabCenterZLy)}`;
  buf.text(x + 1, y + h - 2, zShort.slice(0, 4), VGA.WHITE, VGA.BLACK);
  buf.text(
    x + 1,
    y + h - 1,
    layerMode === 'PROJECTION' ? 'PROJ' : layerMode === 'SLICE_GHOST' ? 'GHST' : 'SLIC',
    VGA.BRIGHT_CYAN,
    VGA.BLACK
  );
}

export function scaleHeaderStyle(scale: ScaleLevel): {
  titlePrefix: string;
  frameColor: VgaColor;
  titleFg: VgaColor;
  double: boolean;
} {
  switch (scale) {
    case 'GALAXY':
      return { titlePrefix: 'MAP VIEW - GALAXY SCALE', frameColor: VGA.CYAN, titleFg: VGA.BRIGHT_CYAN, double: true };
    case 'ARM':
      return { titlePrefix: 'MAP VIEW - ARM SCALE', frameColor: VGA.BRIGHT_BLUE, titleFg: VGA.BRIGHT_CYAN, double: true };
    case 'NEIGHBOURHOOD':
      return { titlePrefix: 'MAP VIEW - NEIGHBOURHOOD SCALE', frameColor: VGA.GREEN, titleFg: VGA.BRIGHT_GREEN, double: false };
    case 'SYSTEM':
      return { titlePrefix: 'MAP VIEW - SYSTEM SCALE', frameColor: VGA.BROWN, titleFg: VGA.YELLOW, double: true };
    case 'PLANET':
      return { titlePrefix: 'MAP VIEW - PLANET SCALE', frameColor: VGA.MAGENTA, titleFg: VGA.BRIGHT_MAGENTA, double: true };
  }
}

export function renderRightDataPanel(
  buf: AsciiCellBuffer,
  rects: LayoutRects,
  selected: SelectionTarget | null,
  daysSinceJ2000: number,
  nbody: NBodySimState | null,
  panelScroll: number,
  nearbyEntries: NearbyEntry[],
  nearbyMode: 'selection' | 'view',
  nearbyFocused: boolean,
  nearbyCursor: number,
  nearbyHoverIdx: number,
  view3dInfo?: View3DPanelInfo | null,
  eclipseStatus?: EclipseStatus | null,
  moreInfoHover = false,
  bhJetsActive?: boolean,
  landButtonHover = false
): {
  childRowMap: Map<number, number>;
  nearbyRowMap: Map<number, number>;
  moreInfoRow: number | null;
  landButtonRow: number | null;
  maxScroll: number;
} {
  const { panelX, panelY, panelW, panelH } = rects;
  const innerW = Math.max(10, panelW - 2);

  buf.box(panelX, panelY, panelW, panelH, {
    fg: VGA.LIGHT_GRAY,
    bg: VGA.BLACK,
    double: false,
    title: 'DATA PANEL',
    titleFg: VGA.WHITE,
  });

  const { headerTitle, headerTag, keyFactCount, lines } = buildSelectedObjectLines(
    selected,
    daysSinceJ2000,
    nbody,
    innerW,
    view3dInfo,
    eclipseStatus,
    bhJetsActive
  );

  // Dynamic split: give top box only what it needs (compact key facts + compact scrollable children),
  // freeing all remaining rows for the NEARBY CATALOG!
  const desiredChildrenShown = lines.length > keyFactCount ? Math.min(lines.length - keyFactCount, 6) : 0;
  const desiredScrollRows = Math.max(4, keyFactCount + desiredChildrenShown);
  const maxAllowedInfoH = Math.max(8, panelH - 10);
  const infoH = Math.min(maxAllowedInfoH, 4 + desiredScrollRows);

  // Selected object header (2 rows inside top of panel, strictly fitted to innerW)
  buf.text(panelX + 1, panelY + 1, fitTextWithMarker(headerTitle, innerW), VGA.WHITE, VGA.BLACK, innerW);
  buf.text(
    panelX + 1,
    panelY + 2,
    fitTextWithMarker(headerTag, innerW),
    headerTag.includes('REAL')
      ? VGA.BRIGHT_GREEN
      : headerTag.includes('DERIVED')
        ? VGA.BRIGHT_CYAN
        : VGA.YELLOW,
    VGA.BLACK,
    innerW
  );
  buf.text(panelX + 1, panelY + 3, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK, innerW);

  const scrollAreaTop = panelY + 4;
  const scrollAreaH = Math.max(1, infoH - 4);
  const maxScroll = Math.max(0, lines.length - scrollAreaH);
  const clampedScroll = Math.max(0, Math.min(maxScroll, panelScroll));

  const childRowMap = new Map<number, number>();
  let moreInfoRow: number | null = null;
  let landButtonRow: number | null = null;
  for (let i = 0; i < scrollAreaH; i++) {
    const lineIdx = clampedScroll + i;
    if (lineIdx >= lines.length) break;
    const ln = lines[lineIdx]!;
    const rY = scrollAreaTop + i;

    if (ln.isMoreInfoButton) {
      moreInfoRow = rY;
      const btnBg: VgaColor = moreInfoHover ? VGA.BRIGHT_CYAN : VGA.BLUE;
      const btnFg: VgaColor = moreInfoHover ? VGA.BLACK : VGA.WHITE;
      buf.fill(panelX + 1, rY, innerW, 1, ' ', btnFg, btnBg);
      const padLeft = Math.max(0, Math.floor((innerW - ln.text.length) / 2));
      buf.text(panelX + 1 + padLeft, rY, ln.text, btnFg, btnBg, innerW - padLeft);
      if (!moreInfoHover && ln.text.startsWith('[I]')) {
        buf.text(panelX + 1 + padLeft, rY, '[I]', VGA.YELLOW, btnBg, Math.max(0, innerW - padLeft));
      }
      continue;
    }

    if (ln.isLandButton) {
      landButtonRow = rY;
      const canAct = Boolean(ln.landable);
      const btnBg: VgaColor = !canAct
        ? VGA.BLACK
        : landButtonHover
          ? (ln.isProbe ? VGA.YELLOW : VGA.BRIGHT_GREEN)
          : (ln.isProbe ? VGA.BROWN : VGA.GREEN);
      const btnFg: VgaColor = !canAct
        ? VGA.DARK_GRAY
        : landButtonHover
          ? VGA.BLACK
          : VGA.WHITE;
      buf.fill(panelX + 1, rY, innerW, 1, ' ', btnFg, btnBg);
      const padLeft = Math.max(0, Math.floor((innerW - ln.text.length) / 2));
      buf.text(panelX + 1 + padLeft, rY, ln.text, btnFg, btnBg, innerW - padLeft);
      if (canAct && !landButtonHover && ln.text.startsWith('[Sh+L]')) {
        buf.text(panelX + 1 + padLeft, rY, '[Sh+L]', VGA.YELLOW, btnBg, Math.max(0, innerW - padLeft));
      }
      continue;
    }

    const rowBg = ln.bg ?? VGA.BLACK;
    buf.text(panelX + 1, rY, fitTextWithMarker(ln.text, innerW), ln.fg, rowBg, innerW);
    if (ln.childIndex !== undefined) {
      childRowMap.set(rY, ln.childIndex);
    }
  }

  // Scrollbar indicator
  if (maxScroll > 0 && scrollAreaH >= 3) {
    const thumbRow =
      scrollAreaTop + Math.round((clampedScroll / maxScroll) * (scrollAreaH - 1));
    buf.put(panelX + panelW - 1, thumbRow, '█', VGA.BRIGHT_CYAN, VGA.BLACK);
  }

  // Nearby catalog section divider (receives all rows freed by compact panel!)
  const nearbyY = panelY + infoH;
  buf.put(panelX, nearbyY, '├', VGA.LIGHT_GRAY, VGA.BLACK);
  buf.text(panelX + 1, nearbyY, '─'.repeat(innerW), VGA.LIGHT_GRAY, VGA.BLACK);
  buf.put(panelX + panelW - 1, nearbyY, '┤', VGA.LIGHT_GRAY, VGA.BLACK);
  const nbTitle = ` NEARBY [C:${nearbyMode === 'selection' ? 'SEL' : 'VIEW'}]${nearbyFocused ? ' *FOCUS*' : ''} `;
  buf.text(
    panelX + 2,
    nearbyY,
    fitTextWithMarker(nbTitle, Math.max(4, innerW - 2)),
    nearbyFocused ? VGA.BRIGHT_GREEN : VGA.BRIGHT_CYAN,
    VGA.BLACK
  );

  // Column widths adapted strictly to innerW
  const compact = innerW < 34;
  const distW = compact ? 6 : 7;
  const tailW = 3 + 1 + distW + 1 + 4 + 1 + 2 + 1 + 1; // SP + sp + dist + sp + mag + sp + P + sp + T
  const nameW = Math.max(6, innerW - 3 - tailW - 1);

  const hdrStr = `${'#'.padStart(2, ' ')} ${'NAME'.padEnd(nameW, ' ')} ${'SP'.padEnd(3, ' ')} ${'DIST'.padStart(distW, ' ')} ${'mV'.padStart(4, ' ')} ${'P'.padStart(2, ' ')} T`;
  buf.text(
    panelX + 1,
    nearbyY + 1,
    fitTextWithMarker(hdrStr, innerW),
    VGA.DARK_GRAY,
    VGA.BLACK,
    innerW
  );

  const nearbyRowMap = new Map<number, number>();
  const rowsAvail = Math.max(0, panelH - infoH - 3);
  for (let i = 0; i < rowsAvail && i < nearbyEntries.length; i++) {
    const entry = nearbyEntries[i]!;
    const rowY = nearbyY + 2 + i;
    nearbyRowMap.set(rowY, i);
    const s = entry.star;
    const isActive = (nearbyFocused && nearbyCursor === i) || nearbyHoverIdx === i;
    const bg: VgaColor = isActive ? VGA.BLUE : VGA.BLACK;

    if (isActive) {
      buf.fill(panelX + 1, rowY, innerW, 1, ' ', VGA.WHITE, bg);
    }

    const rankStr = String(entry.rank).padStart(2, ' ');
    const nameStr = fitTextWithMarker(s.name, nameW).padEnd(nameW, ' ');
    const spStr = s.spectralType.slice(0, 3).padEnd(3, ' ');
    const distRaw =
      entry.distLy < 0.01
        ? `${Math.round(entry.distLy * 63241.1)}AU`
        : entry.distLy < 10
          ? `${entry.distLy.toFixed(2)}ly`
          : entry.distLy < 1000
            ? `${entry.distLy.toFixed(1)}ly`
            : `${(entry.distLy / 1000).toFixed(1)}kly`;
    const distStr = fitTextWithMarker(distRaw, distW).padStart(distW, ' ');
    const magStr = s.appMag != null ? s.appMag.toFixed(1).padStart(4, ' ') : '   -';
    const pCount = String(s.planets?.length ?? 0).padStart(2, ' ');
    const prov = s.provenance === 'REAL' ? 'R' : 'P';

    const leftPart = `${rankStr} ${nameStr} `;
    const rightPart = ` ${distStr} ${magStr} ${pCount} ${prov}`;
    buf.text(panelX + 1, rowY, leftPart, isActive ? VGA.WHITE : VGA.LIGHT_GRAY, bg, innerW);
    const spX = panelX + 1 + leftPart.length;
    if (spX + 3 <= panelX + 1 + innerW) {
      buf.text(spX, rowY, spStr, spectralColor(s.spectralLetter), bg);
    }
    const rightX = spX + 3;
    const rightAvail = panelX + 1 + innerW - rightX;
    if (rightAvail > 0) {
      buf.text(rightX, rowY, fitTextWithMarker(rightPart, rightAvail), isActive ? VGA.WHITE : VGA.LIGHT_GRAY, bg, rightAvail);
    }
  }

  return { childRowMap, nearbyRowMap, moreInfoRow, landButtonRow, maxScroll };
}

export function renderBottomStatusBar(
  buf: AsciiCellBuffer,
  y: number,
  daysSinceJ2000: number,
  speedIndex: number,
  speedDir: 1 | -1,
  paused: boolean,
  layerMode: LayerMode,
  slabZLy: number,
  selectedZLy: number | null,
  blurWarning: boolean,
  view3dActive = false,
  recoveryBanner: string | null = null
): void {
  buf.fill(0, y, buf.cols, 1, ' ', VGA.LIGHT_GRAY, VGA.BLACK);
  const dateStr = formatUtcFromJ2000Days(daysSinceJ2000);
  const spd = TIME_SPEED_STEPS[speedIndex]!;
  const spdText = paused ? 'PAUSED' : `${speedDir < 0 ? '-' : ''}${spd.shortLabel}`;
  const relZ = selectedZLy != null ? ` (dZ:${Math.round(slabZLy - selectedZLy)}ly)` : '';
  const lMode = layerMode === 'SLICE' ? 'SLICE' : layerMode === 'SLICE_GHOST' ? 'GHOST' : 'PROJ';
  const warn = blurWarning && !paused ? ' [BLUR!]' : '';

  const modeTag = view3dActive ? ' | 3D' : '';
  const left = ` ${dateStr} | ${spdText}${warn} | ${lMode} Z:${Math.round(slabZLy)}ly${relZ}${modeTag}`;
  const hints = view3dActive
    ? ` [I]Info [V]2D [X]Top [Sh+X]Side [P]Persp [F2]Opt [Sh+D]Det [?]Help`
    : ` [I]Info [SPC]Pause [,/.]Spd [/]Find [F2]Opt [Sh+D]Det [?]Help [ESC]DOS`;

  buf.text(0, y, left, blurWarning && !paused ? VGA.YELLOW : VGA.BRIGHT_CYAN, VGA.BLACK);
  const recTag = recoveryBanner ? ` | ${recoveryBanner}` : '';
  const remain = buf.cols - left.length - recTag.length;
  if (remain > 8) {
    buf.text(left.length, y, hints.slice(0, remain), VGA.DARK_GRAY, VGA.BLACK);
  }
  if (recoveryBanner && buf.cols > recTag.length + 4) {
    const rx = Math.max(left.length, buf.cols - recTag.length - 1);
    buf.text(rx, y, recTag, VGA.YELLOW, VGA.BLACK, buf.cols - rx);
  }
}

export function renderLegendOverlay(
  buf: AsciiCellBuffer,
  totalStarsBillion: number,
  seed: number,
  monochrome: boolean,
  flatColorMode = false,
  showSurfaceFeatures = true,
  view3d = false,
  perspective3d = false,
  showDropLines = true,
  showLightShadowGuides = false,
  showGridBox3D = false,
  detailMode: MapDetailMode = 'HIGH',
  terminatorMode: TerminatorMode = 'SOFT',
  displayMode: GalaxyDisplayMode = '132x50'
): void {
  const w = Math.min(88, buf.cols - 4);
  const h = Math.min(41, buf.rows - 4);
  const x = Math.floor((buf.cols - w) / 2);
  const y = Math.floor((buf.rows - h) / 2);

  buf.box(x, y, w, h, {
    fg: VGA.BRIGHT_CYAN,
    bg: VGA.BLACK,
    double: true,
    title: 'ASCII GALAXY - LEGEND & CONTROLS [?/ESC]',
    titleFg: VGA.WHITE,
    fillChar: ' ',
  });

  const detailDesc =
    detailMode === 'BLOCK'
      ? 'BLOCK (2-color CP437 block graphics)'
      : detailMode === 'HIGH'
        ? 'HIGH (3x2 CP437 LUT)'
        : 'STANDARD (1x1 ASCII)';

  const rows: [string, VgaColor][] = [
    ['GLYPHS & SPECTRAL COLORS (Mono [F6]: ' + (monochrome ? 'ON' : 'OFF') + ' | Flat [F7]: ' + (flatColorMode ? 'ON' : 'OFF') + ')', VGA.YELLOW],
    ['  O/B: Blue (#5555FF)  A: White  F/G: Yellow  K: Brown  M: Red  D: Cyan  PSR/BH: Mag', VGA.LIGHT_GRAY],
    ['  Brightness glyphs: . (faint)  + (medium)  * (bright)  O (giant)  o (white dwarf)', VGA.LIGHT_GRAY],
    ['  Ghost stars (out of Z-slab in SLICE+GHOST mode): dim dark-gray ·', VGA.DARK_GRAY],
    ['  Sub-cell marker: stars < 1 cell draw as glyph; BH sub-cell = @ (white) + o ring.', VGA.CYAN],
    ['  Zoomed in: 3D tilted discs; Black Holes render Schwarzschild shadow + lensing.', VGA.CYAN],
    ['  [ ] Blinking brackets = Selected   F = Followed   1..N = Nearby Catalog rank', VGA.BRIGHT_GREEN],
    ['  System rings: green dotted = Habitable Zone, cyan dotted = Frost Line', VGA.GREEN],
    ['  Provenance tags: [REAL] catalog  [DERIVED] physics from real  [PROC] procedural', VGA.WHITE],
    ['', VGA.BLACK],
    ['CONTROLS', VGA.YELLOW],
    ['  [I] / DblClick Panel Header / "[I] MORE INFO >>": Full-Screen Scientific Data', VGA.BRIGHT_GREEN],
    ['    Inside MORE INFO: [Tab] Pane  [PgUp/Dn] Scroll  [P] Freeze  [E] Export TXT', VGA.GREEN],
    ['  Mouse: Wheel=Zoom at cursor | LDrag=Pan | Click=Select | DblClick=Dive | RClick=Up', VGA.LIGHT_GRAY],
    ['  [F2] Display & Detail (' + displayMode + ') | [Sh+D] Detail: ' + detailDesc, VGA.BRIGHT_CYAN],
    ['  [Sh+T] Terminator Shading: ' + terminatorMode + ' (soft atmospheric/airless gradient)', VGA.BRIGHT_CYAN],
    ['  3D View (' + (view3d ? 'ON' : 'OFF') + '): [V] Toggle 3D  |  Right-Drag / Ctrl+Arrows = Orbit camera', VGA.BRIGHT_CYAN],
    ['  3D Keys: [X] Top  [Sh+X] Side  [P] Persp(' + (perspective3d ? 'ON' : 'OFF') + ')  [D] Drops(' + (showDropLines ? 'ON' : 'OFF') + ')  [J] Cones(' + (showLightShadowGuides ? 'ON' : 'OFF') + ')  [F9] Box(' + (showGridBox3D ? 'ON' : 'OFF') + ')', VGA.BRIGHT_CYAN],
    ['  Shift+Wheel / PgUp / PgDn: Move Z-slab   [ / ]: Shrink/Grow Z-slab (or w if Debug)', VGA.LIGHT_GRAY],
    ['  [L] Layer mode (SLICE / SLICE+GHOST / PROJECTION)   [Z] Auto-snap Z to selection', VGA.LIGHT_GRAY],
    ['  [SPACE] Pause  [,/.] Time speed  [R] Reverse  [=] 1x Real Time  [T] Jump to Date', VGA.LIGHT_GRAY],
    ['  [F] Follow  [ENTER] Dive in  [BACKSPACE] Parent level  [HOME] Sol  [F1] Galaxy', VGA.LIGHT_GRAY],
    ['  [Sh+L] LAND / PROBE: Pick site, Horizon [TAB] Map, W/S/A/D/Q/E Thrusters, P Chute, G Gear', VGA.BRIGHT_GREEN],
    ['    Surface: Walk/Rover [R] + Shift fast | Plant Flag [F] | Assist [T] | Liftoff [U]', VGA.GREEN],
    ['  [/] Search  [TAB] Nearby Catalog  [C] Near Sel/View  [M] Minimap  [N] N-Body', VGA.LIGHT_GRAY],
    ['  [O] Orbits  [H] Habitable  [G] Labels  [K] BH Jets  [F7] FlatColor  [F8] Feats(' + (showSurfaceFeatures ? 'ON' : 'OFF') + ')  [B] City', VGA.LIGHT_GRAY],
    ['  [F3] Debug  [F5] Load CSV  [F6] Monochrome  [F4] Stars: ' + totalStarsBillion + 'B  Seed: ' + seed, VGA.BRIGHT_CYAN],
  ];

  rows.forEach(([txt, fg], idx) => {
    if (idx < h - 3) {
      buf.text(x + 2, y + 2 + idx, txt.slice(0, w - 4), fg, VGA.BLACK);
    }
  });
}

export function renderDisplayOptionsModal(
  buf: AsciiCellBuffer,
  displayMode: GalaxyDisplayMode,
  detailMode: MapDetailMode,
  terminatorMode: TerminatorMode,
  cursorIdx: number
): void {
  const w = Math.min(62, buf.cols - 4);
  const h = 15;
  const x = Math.floor((buf.cols - w) / 2);
  const y = Math.floor((buf.rows - h) / 2);

  buf.box(x, y, w, h, {
    fg: VGA.BRIGHT_CYAN,
    bg: VGA.BLACK,
    double: true,
    title: 'DISPLAY & RENDERER OPTIONS [F2]',
    titleFg: VGA.WHITE,
    fillChar: ' ',
  });

  const items: { label: string; value: string; hint: string }[] = [
    {
      label: 'Display Text Mode',
      value: displayMode === '132x60' ? '132x60 (vga8x8 1056x480)' : '132x50 (vga8x8 1056x400)',
      hint: 'Applies immediately + saved',
    },
    {
      label: 'Map Detail Mode',
      value:
        detailMode === 'BLOCK'
          ? 'BLOCK (CP437 2-color blocks)'
          : detailMode === 'HIGH'
            ? 'HIGH (3x2 sub-sample LUT)'
            : 'STANDARD (1x1 classic)',
      hint: 'Shortcut: [Shift+D]',
    },
    {
      label: 'Terminator Shading',
      value: terminatorMode === 'SOFT' ? 'SOFT (smooth twilight)' : 'SHARP (classic step)',
      hint: 'Shortcut: [Shift+T]',
    },
  ];

  buf.text(x + 2, y + 2, 'Up/Down: Select   Left/Right/Enter: Change   ESC/F2: Close', VGA.DARK_GRAY, VGA.BLACK, w - 4);
  buf.text(x + 2, y + 3, '─'.repeat(w - 4), VGA.DARK_GRAY, VGA.BLACK, w - 4);

  items.forEach((it, idx) => {
    const rowY = y + 5 + idx * 2;
    const active = idx === cursorIdx;
    const bg: VgaColor = active ? VGA.BLUE : VGA.BLACK;
    const fg: VgaColor = active ? VGA.WHITE : VGA.LIGHT_GRAY;
    if (active) buf.fill(x + 2, rowY, w - 4, 1, ' ', fg, bg);
    const line = `${active ? '>' : ' '} ${it.label.padEnd(20, ' ')} < ${it.value} >`;
    buf.text(x + 2, rowY, line.slice(0, w - 4), fg, bg, w - 4);
    buf.text(x + 5, rowY + 1, it.hint.slice(0, w - 7), VGA.DARK_GRAY, VGA.BLACK, w - 7);
  });

  const footer = 'Note: Press [F2] or [ESC] to return to Map View';
  buf.text(x + 2, y + h - 2, footer.slice(0, w - 4), VGA.CYAN, VGA.BLACK, w - 4);
}

export function renderPromptModal(
  buf: AsciiCellBuffer,
  title: string,
  hint: string,
  inputText: string,
  results: { label: string; sub: string; fg: VgaColor }[],
  selectedIdx: number
): void {
  const w = Math.min(72, buf.cols - 4);
  const h = Math.min(20, buf.rows - 6);
  const x = Math.floor((buf.cols - w) / 2);
  const y = Math.floor((buf.rows - h) / 2);

  buf.box(x, y, w, h, {
    fg: VGA.YELLOW,
    bg: VGA.BLACK,
    double: true,
    title,
    titleFg: VGA.WHITE,
    fillChar: ' ',
  });

  buf.text(x + 2, y + 1, hint.slice(0, w - 4), VGA.DARK_GRAY, VGA.BLACK);
  buf.text(x + 2, y + 3, `> ${inputText}_`.slice(0, w - 4), VGA.BRIGHT_CYAN, VGA.BLACK);
  buf.text(x + 2, y + 4, '─'.repeat(w - 4), VGA.DARK_GRAY, VGA.BLACK);

  const maxRes = h - 6;
  for (let i = 0; i < maxRes && i < results.length; i++) {
    const r = results[i]!;
    const isSel = i === selectedIdx;
    const bg: VgaColor = isSel ? VGA.BLUE : VGA.BLACK;
    if (isSel) buf.fill(x + 2, y + 5 + i, w - 4, 1, ' ', VGA.WHITE, bg);
    const line = `${isSel ? '>' : ' '} ${r.label.padEnd(28, ' ')} ${r.sub}`;
    buf.text(x + 2, y + 5 + i, line.slice(0, w - 4), isSel ? VGA.WHITE : r.fg, bg);
  }
}

export interface DebugOverlayDiag {
  detailMode: MapDetailMode;
  displayMode: GalaxyDisplayMode;
  activeRendererPath: string;
  camDistanceText: string;
  nearCells: number;
  farCells: number;
  visibleCount: number;
  nanInfCount: number;
  rayEntryMin: number | null;
  rayExitMax: number | null;
  marchedRays: number;
  galWorkerBusy: boolean;
  galWorkerAgeSec: number | null;
  starWorkerAgeSec: number | null;
  bhWorkerInFlight: number;
  bhWorkerAgeSec: number | null;
  surfWorkerInFlight: number;
  terminatorMode: TerminatorMode;
  terminatorHalfWidth: number | null;
  terminatorAmbient: number | null;
  landingDiag?: {
    stateLabel: string;
    altM: number;
    vzMs: number;
    vhMs: number;
    tilesLoaded: number;
    cacheMb: number;
    raycasterMs: number;
    activeRamp: string;
    bodyName: string;
  } | null;
}

export function renderDebugOverlay(
  buf: AsciiCellBuffer,
  x: number,
  y: number,
  fps: number,
  starsDrawn: number,
  starsHidden: number,
  cellsGenerated: number,
  cacheSize: number,
  inFlight: number,
  scale: ScaleLevel,
  metersPerCell: number,
  camXLy: number,
  camYLy: number,
  camZLy: number,
  daysSinceJ2000: number,
  speedScale: number,
  diag?: DebugOverlayDiag
): void {
  const hasLand = Boolean(diag?.landingDiag);
  const w = Math.min(68, Math.max(46, buf.cols - x - 2));
  const h = diag ? (hasLand ? 19 : 15) : 11;
  const maxX = Math.max(0, Math.min(x, buf.cols - w - 1));
  const maxY = Math.max(0, Math.min(y, buf.rows - h - 2));

  buf.box(maxX, maxY, w, h, {
    fg: VGA.BRIGHT_GREEN,
    bg: VGA.BLACK,
    title: 'DEBUG [F3]',
    titleFg: VGA.BRIGHT_GREEN,
    fillChar: ' ',
  });

  if (!diag) {
    const lines = [
      `FPS: ${fps.toFixed(1)}  Scale: ${scale}`,
      `Stars drawn: ${starsDrawn}  Hidden: ${starsHidden}`,
      `Cells gen: ${cellsGenerated}  LRU: ${cacheSize}  Q: ${inFlight}`,
      `Zoom: ${formatSci(metersPerCell, 'm/cell', 3)}`,
      `Cam (ly): ${camXLy.toFixed(2)}, ${camYLy.toFixed(2)}, ${camZLy.toFixed(2)}`,
      `Frame: ${scale === 'SYSTEM' || scale === 'PLANET' ? 'SYSTEM-LOCAL (m)' : 'GALACTIC SECTOR (10ly+m)'}`,
      `Sim J2000+d: ${daysSinceJ2000.toFixed(4)}`,
      `Time scale: ${speedScale}x`,
    ];
    lines.forEach((l, i) => {
      buf.text(maxX + 2, maxY + 1 + i, l.slice(0, w - 4), VGA.BRIGHT_GREEN, VGA.BLACK);
    });
    return;
  }

  const fmtAge = (a: number | null): string => (a === null ? '-' : `${a.toFixed(1)}s`);
  const rayIn = diag.rayEntryMin === null ? '-' : `${Math.round(diag.rayEntryMin)}ly`;
  const rayOut = diag.rayExitMax === null ? '-' : `${Math.round(diag.rayExitMax)}ly`;
  const galState = diag.galWorkerBusy ? 'busy' : 'idle';
  const subLabel = diag.detailMode === 'STANDARD' ? '1x1' : '3x2';
  const wStr = diag.terminatorHalfWidth !== null ? diag.terminatorHalfWidth.toFixed(2) : '-';
  const ambStr = diag.terminatorAmbient !== null ? diag.terminatorAmbient.toFixed(2) : '-';

  const lines = [
    `FPS:${fps.toFixed(1)} Scale:${scale} Mode:${diag.displayMode} Det:${diag.detailMode}(${subLabel})`,
    `Renderer: ${diag.activeRendererPath}`,
    `Visible: ${diag.visibleCount} (Stars:${starsDrawn} Hid:${starsHidden}) NaN/Inf:${diag.nanInfCount}`,
    `Zoom: ${formatSci(metersPerCell, 'm/cell', 3)}  CamDist: ${diag.camDistanceText}`,
    `Near/Far: ${diag.nearCells.toFixed(2)} / ${formatSci(diag.farCells, 'c', 2)}`,
    `RayEnter/Exit: ${rayIn} .. ${rayOut} (Rays:${diag.marchedRays})`,
    `Cam (ly): ${camXLy.toFixed(2)}, ${camYLy.toFixed(2)}, ${camZLy.toFixed(2)}`,
    `Frame: ${scale === 'SYSTEM' || scale === 'PLANET' ? 'SYSTEM-LOCAL (m)' : 'GALACTIC SECTOR'}`,
    `Wrk: Gal=${galState}(${fmtAge(diag.galWorkerAgeSec)}) Star=${inFlight}(${fmtAge(diag.starWorkerAgeSec)})`,
    `     BH=${diag.bhWorkerInFlight}(${fmtAge(diag.bhWorkerAgeSec)}) Srf=${diag.surfWorkerInFlight} Gen:${cellsGenerated}/${cacheSize}`,
    `Term: ${diag.terminatorMode} w=${wStr} amb=${ambStr}  [[ / ] tune w]`,
    `J2000+d: ${daysSinceJ2000.toFixed(3)}  Time:${speedScale}x`,
  ];
  if (diag.landingDiag) {
    const ld = diag.landingDiag;
    lines.push(`Landing: ${ld.stateLabel}  Body:${ld.bodyName}  Ramp:${ld.activeRamp}`);
    lines.push(`Lander Alt:${ld.altM.toFixed(1)}m  Vz:${ld.vzMs.toFixed(2)}m/s  Vh:${ld.vhMs.toFixed(2)}m/s`);
    lines.push(`Tiles:${ld.tilesLoaded}  TileCache:${ld.cacheMb.toFixed(2)}MB  Ray:${ld.raycasterMs.toFixed(2)}ms/f`);
  }
  lines.forEach((l, i) => {
    buf.text(maxX + 2, maxY + 1 + i, l.slice(0, w - 4), VGA.BRIGHT_GREEN, VGA.BLACK);
  });
}
