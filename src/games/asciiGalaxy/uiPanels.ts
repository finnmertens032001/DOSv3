import type { AsciiCellBuffer } from './cellRenderer';
import { GALAXY_CONFIG, TIME_SPEED_STEPS, VGA, type VgaColor } from './config';
import {
  AU_M,
  DAY_SEC,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  formatDistanceMeters,
  formatSci,
  formatUtcFromJ2000Days,
  G_CONST,
  JULIAN_YEAR_SEC,
  JUPITER_MASS_KG,
  LY_M,
  SOL_X_LY,
  SOL_Y_LY,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  toGalacticLB,
} from './coordinates';
import { computeGravityMetrics, computeOrbitalState, orbitalPeriodSeconds } from './physics';
import {
  computeBodyViewMetrics,
  descriptorFromMoon,
  descriptorFromPlanet,
  descriptorFromStar,
  type EclipseStatus,
} from './planetRenderer';
import type {
  LayerMode,
  NBodySimState,
  ProvenanceTag,
  ScaleLevel,
  SelectionTarget,
  SpectralLetter,
  StarRecord,
} from './types';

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

export function provenanceBadge(tag: ProvenanceTag, approx?: boolean): string {
  const base = tag === 'REAL' ? '[REAL]' : tag === 'DERIVED' ? '[DERIVED]' : '[PROC]';
  return approx ? `${base} approx` : base;
}

export function provenanceShort(tag: ProvenanceTag): string {
  return tag === 'REAL' ? '[R]' : tag === 'DERIVED' ? '[D]' : '[P]';
}

export function formatTimeDurationSec(sec: number): string {
  if (!Number.isFinite(sec)) return '-';
  const abs = Math.abs(sec);
  if (abs < 120) return `${sec.toFixed(1)} s`;
  if (abs < 7200) return `${(sec / 60).toFixed(1)} min`;
  if (abs < DAY_SEC * 2.5) return `${(sec / 3600).toFixed(2)} hr`;
  if (abs < JULIAN_YEAR_SEC * 1.5) return `${(sec / DAY_SEC).toFixed(2)} d`;
  return `${(sec / JULIAN_YEAR_SEC).toFixed(2)} yr`;
}

export function buildSelectedObjectLines(
  target: SelectionTarget | null,
  daysSinceJ2000: number,
  nbody: NBodySimState | null,
  maxWidth: number,
  view3dInfo?: View3DPanelInfo | null,
  eclipseStatus?: EclipseStatus | null
): { headerTitle: string; headerTag: string; lines: PanelLine[] } {
  const lines: PanelLine[] = [];
  const push = (text: string, fg: VgaColor = VGA.LIGHT_GRAY, childIndex?: number): void => {
    lines.push({ text: text.slice(0, maxWidth), fg, childIndex });
  };
  const kv = (k: string, v: string, tag?: ProvenanceTag, fg: VgaColor = VGA.LIGHT_GRAY): void => {
    const tStr = tag ? ` ${provenanceShort(tag)}` : '';
    const left = k.padEnd(13, ' ');
    push(`${left} ${v}${tStr}`, fg);
  };
  const appendEclipseLines = (): void => {
    if (!eclipseStatus) return;
    if (eclipseStatus.inShadowOf.length > 0) {
      push(`ECLIPSE: In shadow of ${eclipseStatus.inShadowOf.join(', ')}`, VGA.BRIGHT_RED);
    }
    if (eclipseStatus.castingShadowOn.length > 0) {
      push(`ECLIPSE: Shadow on ${eclipseStatus.castingShadowOn.join(', ')}`, VGA.YELLOW);
    }
  };
  const appendView3DSection = (phaseDeg?: number, phasePct?: number): void => {
    if (!view3dInfo?.enabled) return;
    push('--- 3D VIEW [DERIVED] ---', VGA.BRIGHT_CYAN);
    kv(
      'VIEW Yaw/Pit',
      `${Math.round(view3dInfo.yawDeg)}° / ${Math.round(view3dInfo.pitchDeg)}° (${view3dInfo.perspective ? 'PERSP' : 'ORTHO'})`,
      'DERIVED'
    );
    if (phaseDeg !== undefined && phasePct !== undefined) {
      kv('VIEW Phase', `${phaseDeg.toFixed(1)}° (${phasePct}% lit)`, 'DERIVED');
    }
    kv('VIEW CamDist', view3dInfo.camDistanceText, 'DERIVED');
  };

  if (!target) {
    push('No object selected.', VGA.DARK_GRAY);
    push('Left-click an object on map,', VGA.DARK_GRAY);
    push('or press [/] to search by name.', VGA.DARK_GRAY);
    push('Press [HOME] to fly to Sol.', VGA.CYAN);
    return {
      headerTitle: 'GALACTIC VIEW',
      headerTag: '[MILKY WAY]',
      lines,
    };
  }

  if (target.type === 'region') {
    const r = target.region;
    const lb = toGalacticLB(r.xLy, r.yLy, r.zLy);
    push(`Type: ${r.kind.toUpperCase()}`, VGA.BRIGHT_CYAN);
    kv('Galactic l,b', `${lb.lDeg.toFixed(1)}°, ${lb.bDeg.toFixed(1)}°`, r.provenance);
    kv('Dist Sol', `${formatSci(lb.distFromSolLy, 'ly')}`, r.provenance);
    kv('Dist Core', `${formatSci(lb.distFromCoreLy, 'ly')}`, r.provenance);
    kv('Z height', `${r.zLy >= 0 ? '+' : ''}${r.zLy.toFixed(0)} ly`, r.provenance);
    kv('Radius', `${formatSci(r.radiusLy, 'ly')}`, r.provenance);
    kv('Stars est', r.starCountEst ? formatSci(r.starCountEst, '') : '-', r.provenance);
    kv('Age', r.ageGyr != null ? `${r.ageGyr.toFixed(2)} Gyr` : '-', r.provenance);
    appendView3DSection();
    push('--- DESCRIPTION ---', VGA.YELLOW);
    // Word wrap description
    const words = r.description.split(' ');
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length > maxWidth) {
        push(cur.trim(), VGA.LIGHT_GRAY);
        cur = w;
      } else {
        cur = (cur + ' ' + w).trim();
      }
    }
    if (cur) push(cur, VGA.LIGHT_GRAY);
    return {
      headerTitle: r.name,
      headerTag: provenanceBadge(r.provenance),
      lines,
    };
  }

  if (target.type === 'star') {
    const s = target.star;
    const pTag = s.provenance;
    const lb = toGalacticLB(s.xLy, s.yLy, s.zLy);
    const speedKms = Math.hypot(s.vxKms, s.vyKms, s.vzKms);

    push(`Desig: ${s.designations.slice(0, 3).join(', ')}`, VGA.DARK_GRAY);
    kv('Class', `${s.spectralType} (${s.stage})`, pTag, spectralColor(s.spectralLetter));

    const massStr =
      s.massKg != null
        ? `${(s.massKg / SOLAR_MASS_KG).toFixed(3)} Msun (${formatSci(s.massKg, 'kg', 2)})`
        : '-';
    kv('Mass', massStr, pTag);

    const radStr =
      s.radiusM != null
        ? s.isSgrAStar
          ? `${formatSci(s.radiusM / 1000, 'km', 3)} (R_s)`
          : `${(s.radiusM / SOLAR_RADIUS_M).toFixed(3)} Rsun (${formatSci(s.radiusM / 1000, 'km', 2)})`
        : '-';
    kv(s.isSgrAStar ? 'Schwarz. R' : 'Radius', radStr, pTag);

    const lumStr =
      s.luminosityW != null
        ? `${formatSci(s.luminosityW / SOLAR_LUM_W, 'Lsun', 3)}`
        : '-';
    kv('Luminosity', lumStr, pTag);
    kv('Teff', s.teffK != null ? `${Math.round(s.teffK)} K` : '-', pTag);
    kv('Abs / App M', `${s.absMag != null ? s.absMag.toFixed(2) : '-'} / ${s.appMag != null ? s.appMag.toFixed(2) : '-'}`, pTag);
    kv('Age / [Fe/H]', `${s.ageGyr != null ? s.ageGyr.toFixed(2) + ' Gyr' : '-'} / ${s.metallicityFeH != null ? s.metallicityFeH.toFixed(2) : '-'}`, pTag);
    kv('Rot period', s.rotationPeriodDays != null ? `${s.rotationPeriodDays.toFixed(2)} d` : '-', pTag);

    const grav =
      s.massKg && s.radiusM && s.radiusM > 0
        ? (G_CONST * s.massKg) / (s.radiusM * s.radiusM)
        : null;
    kv('Surf grav', grav != null ? formatSci(grav, 'm/s^2', 2) : '-', 'DERIVED');

    if (s.composition) {
      kv('Comp H/He/Z', `${s.composition.h}/${s.composition.he}/${s.composition.metals}%`, pTag);
    } else {
      kv('Comp H/He/Z', '-', pTag);
    }

    const starVm = computeBodyViewMetrics(
      descriptorFromStar(s),
      daysSinceJ2000,
      { x: 0, y: 0, z: 1 },
      false,
      undefined,
      view3dInfo?.enabled ? view3dInfo.cameraBasis : undefined
    );
    kv('Surface view', `${starVm.rotationLabel}`, pTag);
    kv('Surface map', starVm.sourceLabel, pTag);
    appendView3DSection();

    push('--- POSITION & KINEMATICS ---', VGA.YELLOW);
    kv('Dist Sol', `${formatSci(lb.distFromSolLy, 'ly', 3)} (${formatSci(lb.distFromSolLy / 3.26156, 'pc', 2)})`, pTag);
    kv('Dist Core', `${formatSci(lb.distFromCoreLy, 'ly', 3)}`, pTag);
    kv('Gal l,b,Z', `${lb.lDeg.toFixed(1)}°, ${lb.bDeg.toFixed(1)}°, ${s.zLy.toFixed(0)}ly`, pTag);
    kv('Gal Vel', `${speedKms.toFixed(1)} km/s (${s.vxKms.toFixed(0)},${s.vyKms.toFixed(0)},${s.vzKms.toFixed(0)})`, pTag);
    kv('PM / RV', `${s.pmRaMasYr != null ? s.pmRaMasYr.toFixed(0) : '-'}/${s.pmDecMasYr != null ? s.pmDecMasYr.toFixed(0) : '-'} mas  ${s.rvKms != null ? s.rvKms.toFixed(1) + ' km/s' : '-'}`, pTag);

    push('--- SYSTEM & EVOLUTION ---', VGA.YELLOW);
    const lumSol = s.luminosityW != null ? s.luminosityW / SOLAR_LUM_W : null;
    if (lumSol != null && !s.isSgrAStar) {
      const hzIn = 0.95 * Math.sqrt(Math.max(1e-6, lumSol));
      const hzOut = 1.37 * Math.sqrt(Math.max(1e-6, lumSol));
      const frost = 2.7 * Math.sqrt(Math.max(1e-6, lumSol));
      kv('Habitable Z', `${hzIn.toFixed(2)} - ${hzOut.toFixed(2)} AU`, 'DERIVED', VGA.BRIGHT_GREEN);
      kv('Frost line', `${frost.toFixed(2)} AU`, 'DERIVED', VGA.BRIGHT_CYAN);
    } else {
      kv('Habitable Z', '-', 'DERIVED');
      kv('Frost line', '-', 'DERIVED');
    }

    const planets = s.planets ?? [];
    kv('Multiplicity', `${s.multiplicity} star${s.multiplicity > 1 ? 's' : ''} | ${planets.length} bodies`, pTag);

    if (s.massKg && s.stage === 'Main Sequence') {
      const mSol = s.massKg / SOLAR_MASS_KG;
      const lifeGyr = 10 * Math.pow(mSol, -2.5);
      const remGyr = s.ageGyr != null ? Math.max(0, lifeGyr - s.ageGyr) : null;
      kv('MS life/rem', `${formatSci(lifeGyr, 'Gyr', 2)} / ${remGyr != null ? formatSci(remGyr, 'Gyr', 2) : '-'}`, 'DERIVED');
    }

    if (nbody && nbody.active && nbody.starId === s.id) {
      push('--- N-BODY INTEGRATOR ---', VGA.BRIGHT_MAGENTA);
      kv('Status', `ACTIVE (${nbody.bodies.length} bodies, ${nbody.stepCount} steps)`, 'DERIVED', VGA.BRIGHT_MAGENTA);
      kv('Energy drift', `${(nbody.energyDriftRel * 100).toExponential(2)} %`, 'DERIVED', VGA.BRIGHT_CYAN);
    }

    if (s.specialNote) {
      push(s.specialNote, VGA.CYAN);
    }

    // CHILDREN LIST
    push(`--- CHILDREN (${planets.length}) [ENTER] ---`, VGA.WHITE);
    if (planets.length === 0) {
      push('  (none)', VGA.DARK_GRAY);
    } else {
      planets.forEach((p, idx) => {
        const aAu = (p.orbit.aM / AU_M).toFixed(p.orbit.aM < 0.5 * AU_M ? 3 : 2);
        const mE = p.massKg != null ? `${(p.massKg / EARTH_MASS_KG).toFixed(1)}Me` : '?Me';
        push(
          ` ${String(idx + 1).padStart(2, ' ')}. ${p.name} (${p.kind}, ${aAu}AU, ${mE})`,
          VGA.LIGHT_GRAY,
          idx
        );
      });
    }

    return {
      headerTitle: `STAR: ${s.name}`,
      headerTag: provenanceBadge(pTag, s.approx),
      lines,
    };
  }

  if (target.type === 'planet') {
    const { star, planet: p } = target;
    const pTag = p.provenance;
    const starMass = star.massKg ?? SOLAR_MASS_KG;
    const sv = computeOrbitalState(p.orbit, starMass, daysSinceJ2000);
    const speedKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
    const distAu = Math.hypot(sv.x, sv.y, sv.z) / AU_M;

    const grav = computeGravityMetrics(
      p.massKg,
      p.radiusM,
      starMass,
      star.radiusM,
      p.orbit.aM,
      p.orbit.e
    );

    const vol = p.radiusM ? (4 / 3) * Math.PI * Math.pow(p.radiusM, 3) : null;
    const densityKgM3 = p.massKg && vol ? p.massKg / vol : null;
    const periodSec = orbitalPeriodSeconds(p.orbit.aM, starMass, p.massKg ?? 0);

    push(`Desig: ${p.designation} | ${p.kind}`, VGA.BRIGHT_CYAN);
    appendEclipseLines();
    kv('Mass', p.massKg != null ? `${(p.massKg / EARTH_MASS_KG).toFixed(3)} Me (${(p.massKg / JUPITER_MASS_KG).toFixed(3)} MJ)` : '-', pTag);
    kv('Radius', p.radiusM != null ? `${(p.radiusM / EARTH_RADIUS_M).toFixed(3)} Re (${(p.radiusM / 1000).toFixed(0)} km)` : '-', pTag);
    kv('Density', densityKgM3 != null ? `${(densityKgM3 / 1000).toFixed(2)} g/cm^3` : '-', 'DERIVED');
    kv('Surf grav', grav.surfaceGravityMs2 != null ? `${grav.surfaceGravityMs2.toFixed(2)} m/s^2 (${(grav.surfaceGravityMs2 / 9.80665).toFixed(2)} g)` : '-', 'DERIVED');
    kv('Escape vel', grav.escapeVelocityMs != null ? `${(grav.escapeVelocityMs / 1000).toFixed(2)} km/s` : '-', 'DERIVED');

    push('--- ORBIT & ROTATION ---', VGA.YELLOW);
    kv('Semi-major a', `${(p.orbit.aM / AU_M).toFixed(4)} AU`, pTag);
    kv('Ecc / Incl', `${p.orbit.e.toFixed(4)} / ${((p.orbit.iRad * 180) / Math.PI).toFixed(2)}°`, pTag);
    kv('Orb period', formatTimeDurationSec(periodSec), 'DERIVED');
    kv('Live r / v', `${distAu.toFixed(4)} AU / ${speedKms.toFixed(2)} km/s`, 'DERIVED', VGA.BRIGHT_GREEN);
    kv('Day / Tilt', `${p.rotationPeriodHr != null ? p.rotationPeriodHr.toFixed(2) + ' h' : '-'} / ${p.axialTiltDeg != null ? p.axialTiltDeg.toFixed(1) + '°' : '-'}`, pTag);

    const pVm = computeBodyViewMetrics(
      descriptorFromPlanet(p, star.luminosityW ?? SOLAR_LUM_W),
      daysSinceJ2000,
      { x: -sv.x, y: -sv.y, z: -sv.z },
      false,
      undefined,
      view3dInfo?.enabled ? view3dInfo.cameraBasis : undefined
    );
    kv('Surface view', `${pVm.rotationLabel}`, pTag);
    kv('Sub-sol / Ph', `${pVm.subSolarLatDeg.toFixed(0)}°/${pVm.subSolarLonDeg.toFixed(0)}° | ${pVm.phasePct}%`, 'DERIVED', VGA.BRIGHT_CYAN);
    kv('Surface map', pVm.sourceLabel, pTag);
    appendView3DSection(pVm.phaseAngleDeg, pVm.phasePct);

    push('--- CLIMATE & STRUCTURE ---', VGA.YELLOW);
    const lumSol = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
    const aAu = p.orbit.aM / AU_M;
    const insolation = lumSol / Math.max(1e-6, aAu * aAu);
    const teqK =
      278.5 *
      Math.pow((1 - p.albedo) / 0.7, 0.25) *
      Math.pow(Math.max(1e-6, lumSol), 0.25) /
      Math.sqrt(Math.max(1e-6, aAu));
    const hzIn = 0.95 * Math.sqrt(Math.max(1e-6, lumSol));
    const hzOut = 1.37 * Math.sqrt(Math.max(1e-6, lumSol));
    const inHz = aAu >= hzIn && aAu <= hzOut;

    kv('Teq / Surf T', `${Math.round(teqK)} K / ${p.surfaceTempK ? `${p.surfaceTempK[0]}..${p.surfaceTempK[1]} K` : '-'}`, 'DERIVED');
    kv('Insolation', `${formatSci(insolation, 'Se', 2)} | HZ: ${inHz ? 'YES' : 'NO'}`, 'DERIVED', inHz ? VGA.BRIGHT_GREEN : VGA.LIGHT_GRAY);
    if (p.atmosphere) {
      const gases = p.atmosphere.gases.map((g) => `${g.formula} ${g.pct}%`).join(', ');
      kv('Atm press', `${formatSci(p.atmosphere.pressureAtm ?? 0, 'atm', 2)}`, pTag);
      push(` Gases: ${gases}`, VGA.LIGHT_GRAY);
    } else {
      kv('Atmosphere', '-', pTag);
    }
    kv('Composition', p.composition, pTag);
    kv('Mag field', p.magneticField, pTag);
    kv('Rings / Moon', `${p.rings ? 'YES' : 'NO'} / ${p.totalMoonCount}`, pTag);
    if (p.irregularMoonNote) push(` (${p.irregularMoonNote})`, VGA.DARK_GRAY);
    kv('Hill / Roche', `${grav.hillSphereM ? formatDistanceMeters(grav.hillSphereM) : '-'} / ${grav.rocheLimitM ? formatDistanceMeters(grav.rocheLimitM) : '-'}`, 'DERIVED');
    if (p.notableFeatures) push(p.notableFeatures, VGA.CYAN);

    push(`--- MOONS (${p.moons.length} modeled / ${p.totalMoonCount} total) ---`, VGA.WHITE);
    if (p.moons.length === 0) {
      push('  (no modeled moons)', VGA.DARK_GRAY);
    } else {
      p.moons.forEach((m, idx) => {
        const rKm = Math.round(m.orbit.aM / 1000);
        push(` ${idx + 1}. ${m.name} (${rKm.toLocaleString()} km)`, VGA.LIGHT_GRAY, idx);
      });
    }

    return {
      headerTitle: `${p.kind.toUpperCase()}: ${p.name}`,
      headerTag: provenanceBadge(pTag, p.approx),
      lines,
    };
  }

  // Moon
  const { star, planet, moon: m } = target;
  const pTag = m.provenance;
  const pMass = planet.massKg ?? EARTH_MASS_KG;
  const starMassM = star.massKg ?? SOLAR_MASS_KG;
  const pSv = computeOrbitalState(planet.orbit, starMassM, daysSinceJ2000);
  const sv = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
  const speedKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
  const grav = computeGravityMetrics(
    m.massKg,
    m.radiusM,
    pMass,
    planet.radiusM,
    m.orbit.aM,
    m.orbit.e
  );
  const periodSec = orbitalPeriodSeconds(m.orbit.aM, pMass, m.massKg ?? 0);

  push(`Parent: ${planet.name}`, VGA.BRIGHT_CYAN);
  appendEclipseLines();
  kv('Mass', m.massKg != null ? `${formatSci(m.massKg, 'kg', 3)} (${(m.massKg / EARTH_MASS_KG).toExponential(2)} Me)` : '-', pTag);
  kv('Radius', m.radiusM != null ? `${(m.radiusM / 1000).toFixed(1)} km` : '-', pTag);
  kv('Surf grav', grav.surfaceGravityMs2 != null ? `${grav.surfaceGravityMs2.toFixed(3)} m/s^2` : '-', 'DERIVED');
  kv('Escape vel', grav.escapeVelocityMs != null ? `${(grav.escapeVelocityMs / 1000).toFixed(2)} km/s` : '-', 'DERIVED');
  kv('Orbit a / e', `${Math.round(m.orbit.aM / 1000).toLocaleString()} km / ${m.orbit.e.toFixed(4)}`, pTag);
  kv('Orb period', formatTimeDurationSec(periodSec), 'DERIVED');
  kv('Live speed', `${speedKms.toFixed(2)} km/s`, 'DERIVED', VGA.BRIGHT_GREEN);
  kv('Tidal lock', m.tidalLocked ? 'YES (synchronous)' : 'NO', pTag);

  const mVm = computeBodyViewMetrics(
    descriptorFromMoon(m, planet, star.luminosityW ?? SOLAR_LUM_W),
    daysSinceJ2000,
    { x: -(pSv.x + sv.x), y: -(pSv.y + sv.y), z: -(pSv.z + sv.z) },
    true,
    { x: -sv.x, y: -sv.y, z: -sv.z },
    view3dInfo?.enabled ? view3dInfo.cameraBasis : undefined
  );
  kv('Surface view', `${mVm.rotationLabel}`, pTag);
  kv('Sub-sol / Ph', `${mVm.subSolarLatDeg.toFixed(0)}°/${mVm.subSolarLonDeg.toFixed(0)}° | ${mVm.phasePct}%`, 'DERIVED', VGA.BRIGHT_CYAN);
  kv('Surface map', mVm.sourceLabel, pTag);
  appendView3DSection(mVm.phaseAngleDeg, mVm.phasePct);

  kv('Temp range', m.surfaceTempK ? `${m.surfaceTempK[0]}..${m.surfaceTempK[1]} K` : '-', pTag);
  kv('Atmosphere', m.atmosphere ? m.atmosphere.gases.map((g) => `${g.formula} ${g.pct}%`).join(' ') : 'None / trace', pTag);
  kv('Composition', m.composition, pTag);
  kv('Mag field', m.magneticField, pTag);
  kv('Hill sphere', grav.hillSphereM ? formatDistanceMeters(grav.hillSphereM) : '-', 'DERIVED');
  push('--- NOTABLE FEATURES ---', VGA.YELLOW);
  push(m.notableFeatures, VGA.CYAN);

  return {
    headerTitle: `MOON: ${m.name}`,
    headerTag: provenanceBadge(pTag, m.approx),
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
  eclipseStatus?: EclipseStatus | null
): {
  childRowMap: Map<number, number>;
  nearbyRowMap: Map<number, number>;
  maxScroll: number;
} {
  const { panelX, panelY, panelW, panelH } = rects;
  const innerW = panelW - 2;
  const nearbyBlockH = Math.min(17, Math.max(8, Math.floor(panelH * 0.34)));
  const infoH = Math.max(8, panelH - nearbyBlockH);

  buf.box(panelX, panelY, panelW, panelH, {
    fg: VGA.LIGHT_GRAY,
    bg: VGA.BLACK,
    double: false,
    title: 'DATA PANEL',
    titleFg: VGA.WHITE,
  });

  const { headerTitle, headerTag, lines } = buildSelectedObjectLines(
    selected,
    daysSinceJ2000,
    nbody,
    innerW,
    view3dInfo,
    eclipseStatus
  );

  // Selected object header (2 rows inside top of panel)
  buf.text(panelX + 1, panelY + 1, headerTitle.slice(0, innerW), VGA.WHITE, VGA.BLACK);
  buf.text(
    panelX + 1,
    panelY + 2,
    headerTag.slice(0, innerW),
    headerTag.includes('REAL')
      ? VGA.BRIGHT_GREEN
      : headerTag.includes('DERIVED')
        ? VGA.BRIGHT_CYAN
        : VGA.YELLOW,
    VGA.BLACK
  );
  buf.text(panelX + 1, panelY + 3, '─'.repeat(innerW), VGA.DARK_GRAY, VGA.BLACK);

  const scrollAreaTop = panelY + 4;
  const scrollAreaH = Math.max(1, infoH - 4);
  const maxScroll = Math.max(0, lines.length - scrollAreaH);
  const clampedScroll = Math.max(0, Math.min(maxScroll, panelScroll));

  const childRowMap = new Map<number, number>();
  for (let i = 0; i < scrollAreaH; i++) {
    const lineIdx = clampedScroll + i;
    if (lineIdx >= lines.length) break;
    const ln = lines[lineIdx]!;
    buf.text(panelX + 1, scrollAreaTop + i, ln.text, ln.fg, ln.bg ?? VGA.BLACK, innerW);
    if (ln.childIndex !== undefined) {
      childRowMap.set(scrollAreaTop + i, ln.childIndex);
    }
  }

  // Scrollbar indicator
  if (maxScroll > 0 && scrollAreaH >= 3) {
    const thumbRow =
      scrollAreaTop + Math.round((clampedScroll / maxScroll) * (scrollAreaH - 1));
    buf.put(panelX + panelW - 1, thumbRow, '█', VGA.BRIGHT_CYAN, VGA.BLACK);
  }

  // Nearby catalog section divider
  const nearbyY = panelY + infoH;
  buf.put(panelX, nearbyY, '├', VGA.LIGHT_GRAY, VGA.BLACK);
  buf.text(panelX + 1, nearbyY, '─'.repeat(innerW), VGA.LIGHT_GRAY, VGA.BLACK);
  buf.put(panelX + panelW - 1, nearbyY, '┤', VGA.LIGHT_GRAY, VGA.BLACK);
  const nbTitle = ` NEARBY [C:${nearbyMode === 'selection' ? 'SEL' : 'VIEW'}]${nearbyFocused ? ' *FOCUS*' : ''} `;
  buf.text(
    panelX + 2,
    nearbyY,
    nbTitle.slice(0, innerW - 2),
    nearbyFocused ? VGA.BRIGHT_GREEN : VGA.BRIGHT_CYAN,
    VGA.BLACK
  );

  // Column header
  buf.text(
    panelX + 1,
    nearbyY + 1,
    '#  NAME         SP   DIST    mV  P T'.slice(0, innerW),
    VGA.DARK_GRAY,
    VGA.BLACK
  );

  const nearbyRowMap = new Map<number, number>();
  const rowsAvail = Math.max(0, panelH - infoH - 2);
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
    const nameStr = s.name.slice(0, 12).padEnd(12, ' ');
    const spStr = s.spectralType.slice(0, 3).padEnd(3, ' ');
    const distRaw =
      entry.distLy < 0.01
        ? `${Math.round(entry.distLy * 63241.1)}AU`
        : entry.distLy < 10
          ? `${entry.distLy.toFixed(2)}ly`
          : entry.distLy < 1000
            ? `${entry.distLy.toFixed(1)}ly`
            : `${(entry.distLy / 1000).toFixed(1)}kly`;
    const distStr = distRaw.slice(0, 7).padStart(7, ' ');
    const magStr = s.appMag != null ? s.appMag.toFixed(1).padStart(4, ' ') : '   -';
    const pCount = String(s.planets?.length ?? 0).padStart(2, ' ');
    const prov = s.provenance === 'REAL' ? 'R' : 'P';

    buf.text(panelX + 1, rowY, `${rankStr} ${nameStr}`, isActive ? VGA.WHITE : VGA.LIGHT_GRAY, bg);
    buf.text(panelX + 17, rowY, spStr, spectralColor(s.spectralLetter), bg);
    buf.text(panelX + 21, rowY, `${distStr} ${magStr} ${pCount} ${prov}`.slice(0, innerW - 20), isActive ? VGA.WHITE : VGA.LIGHT_GRAY, bg);
  }

  return { childRowMap, nearbyRowMap, maxScroll };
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
  view3dActive = false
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
    ? ` [V]2D [X]Top [Sh+X]Side [P]Persp [D]Drop [J]Cone [Ctrl+Arw/RDrag]Rot [?]Help`
    : ` [SPACE]Pause [,/.]Spd [R]Rev [=]1x [/]Find [F]Follow [F7]Flat [F8]Feat [?]Help [ESC]DOS`;

  buf.text(0, y, left, blurWarning && !paused ? VGA.YELLOW : VGA.BRIGHT_CYAN, VGA.BLACK);
  const remain = buf.cols - left.length;
  if (remain > 12) {
    buf.text(left.length, y, hints.slice(0, remain), VGA.DARK_GRAY, VGA.BLACK);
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
  showGridBox3D = false
): void {
  const w = Math.min(86, buf.cols - 4);
  const h = Math.min(36, buf.rows - 4);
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

  const rows: [string, VgaColor][] = [
    ['GLYPHS & SPECTRAL COLORS (Mono [F6]: ' + (monochrome ? 'ON' : 'OFF') + ' | Flat [F7]: ' + (flatColorMode ? 'ON' : 'OFF') + ')', VGA.YELLOW],
    ['  O/B: Blue (#5555FF)  A: White  F/G: Yellow  K: Brown  M: Red  D: Cyan  PSR/BH: Mag', VGA.LIGHT_GRAY],
    ['  Brightness glyphs: . (faint)  + (medium)  * (bright)  O (giant)  o (white dwarf)', VGA.LIGHT_GRAY],
    ['  Ghost stars (out of Z-slab in SLICE+GHOST mode): dim dark-gray ·', VGA.DARK_GRAY],
    ['  Sub-cell marker: objects smaller than 1 cell draw as a single marker glyph.', VGA.CYAN],
    ['  Zoomed in: 3D tilted rotating discs (true phase/limb/rings/shadows/eclipses).', VGA.CYAN],
    ['  [ ] Blinking brackets = Selected   F = Followed   1..14 = Nearby Catalog rank', VGA.BRIGHT_GREEN],
    ['  System rings: green dotted = Habitable Zone, cyan dotted = Frost Line', VGA.GREEN],
    ['  Provenance tags: [REAL] catalog  [DERIVED] physics from real  [PROC] procedural', VGA.WHITE],
    ['', VGA.BLACK],
    ['CONTROLS', VGA.YELLOW],
    ['  Mouse: Wheel=Zoom at cursor | LDrag=Pan | Click=Select | DblClick=Dive | RClick=Up', VGA.LIGHT_GRAY],
    ['  3D View (' + (view3d ? 'ON' : 'OFF') + '): [V] Toggle 3D  |  Right-Drag / Ctrl+Arrows = Orbit camera', VGA.BRIGHT_CYAN],
    ['  3D Keys: [X] Top  [Sh+X] Side  [P] Persp(' + (perspective3d ? 'ON' : 'OFF') + ')  [D] Drops(' + (showDropLines ? 'ON' : 'OFF') + ')  [J] Cones(' + (showLightShadowGuides ? 'ON' : 'OFF') + ')  [F9] Box(' + (showGridBox3D ? 'ON' : 'OFF') + ')', VGA.BRIGHT_CYAN],
    ['  Shift+Wheel / PgUp / PgDn: Move Z-slab   [ / ]: Shrink/Grow Z-slab thickness', VGA.LIGHT_GRAY],
    ['  [L] Layer mode (SLICE / SLICE+GHOST / PROJECTION)   [Z] Auto-snap Z to selection', VGA.LIGHT_GRAY],
    ['  [SPACE] Pause  [,/.] Time speed  [R] Reverse  [=] 1x Real Time  [T] Jump to Date', VGA.LIGHT_GRAY],
    ['  [F] Follow  [ENTER] Dive in  [BACKSPACE] Parent level  [HOME] Sol  [F1] Galaxy', VGA.LIGHT_GRAY],
    ['  [/] Search  [TAB] Nearby Catalog  [C] Near Sel/View  [M] Minimap  [N] N-Body', VGA.LIGHT_GRAY],
    ['  [O] Orbits  [H] Habitable  [G] Labels  [F7] FlatColor  [F8] Features(' + (showSurfaceFeatures ? 'ON' : 'OFF') + ')  [B] Cities', VGA.LIGHT_GRAY],
    ['  [F3] Debug  [F5] Load CSV  [F6] Monochrome  [F4] Stars: ' + totalStarsBillion + 'B  Seed: ' + seed, VGA.BRIGHT_CYAN],
  ];

  rows.forEach(([txt, fg], idx) => {
    if (idx < h - 3) {
      buf.text(x + 2, y + 2 + idx, txt.slice(0, w - 4), fg, VGA.BLACK);
    }
  });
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
  speedScale: number
): void {
  const w = 48;
  const h = 11;
  buf.box(x, y, w, h, {
    fg: VGA.BRIGHT_GREEN,
    bg: VGA.BLACK,
    title: 'DEBUG [F3]',
    titleFg: VGA.BRIGHT_GREEN,
    fillChar: ' ',
  });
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
    buf.text(x + 2, y + 1 + i, l.slice(0, w - 4), VGA.BRIGHT_GREEN, VGA.BLACK);
  });
}
