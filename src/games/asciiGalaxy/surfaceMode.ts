import { AU_M, DAY_SEC, formatUtcFromJ2000Days, SOLAR_MASS_KG, SOLAR_RADIUS_M } from './coordinates';
import {
  LANDER_CONFIG,
  LANDING_LOG_STORAGE_KEY,
  SURFACE_RAMPS,
  type SurfaceRampKey,
} from './landingConfig';
import { sampleWindAt, type LanderState } from './landerPhysics';
import { computeOrbitalState } from './physics';
import { buildBodySpinBasis, dot3, norm3 } from './planetRenderer';
import type { SurfaceBodyDescriptor } from './planetSurface';
import {
  enuOffsetToUnitVec,
  latLonFromUnitVec,
  type Vec3,
} from './terrainFunction';
import type { TerrainTileCache } from './terrainTiles';
import type { MoonRecord, PlanetRecord, StarRecord } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — SURFACE EXPLORATION, SKY ASTRONOMY, SURVEY & LANDING LOG
 * ============================================================================
 */

export type ExplorerMode = 'WALK' | 'ROVER';

export interface TrailPoint {
  eastM: number;
  northM: number;
  altM: number;
  mode: ExplorerMode;
}

export interface LandingLogEntry {
  id: string;
  bodyId: string;
  bodyName: string;
  latDeg: number;
  lonDeg: number;
  dateUtc: string;
  daysSinceJ2000: number;
  outcome: 'SOFT' | 'HARD' | 'SPLASHDOWN' | 'ANCHORED';
  vzMs: number;
  vhMs: number;
  fuelUsedKg: number;
  siteName?: string;
  plantedFlag: boolean;
}

export interface SkyBodyProjection {
  id: string;
  name: string;
  kind: 'sun' | 'planet' | 'moon';
  azDeg: number;   // 0=N, 90=E, 180=S, 270=W
  elDeg: number;   // -90..+90
  angularDiamDeg: number;
  phasePct: number;
  isParentPlanet: boolean;
  eclipsed: boolean;
}

export interface LocalSurveyMetrics {
  localTimeStr: string;
  dayLengthStr: string;
  sunAzDeg: number;
  sunElDeg: number;
  sunriseSunsetNote: string;
  tempK: number;
  pressureBar: number;
  windSpeedMs: number;
  windDirCard: string;
  gravityMs2: number;
  radiationMsvDay: number;
  groundComposition: string;
  horizonDistM: number;
  skyBodies: SkyBodyProjection[];
  sunEclipsedByParent: boolean;
}

export interface SurfaceExplorerState {
  eastM: number;
  northM: number;
  altAslM: number;
  groundSlopeDeg: number;
  groundRampKey: SurfaceRampKey;
  headingDeg: number;
  lookPitchDeg: number;
  mode: ExplorerMode;
  distFromLanderM: number;
  tetherLimitReached: boolean;
  flagPlantedHere: boolean;
  flagEastM: number | null;
  flagNorthM: number | null;
  flagAltM: number | null;
  trail: TrailPoint[];
  lastTrailEastM: number;
  lastTrailNorthM: number;
  curLatDeg: number;
  curLonDeg: number;
}

const MAX_LOG_ENTRIES = 120;
const MAX_TRAIL_POINTS = 220;
let memoryLandingLog: LandingLogEntry[] | null = null;
const memorySiteTrails = new Map<string, TrailPoint[]>();

function makeSiteTrailKey(bodyId: string, latDeg: number, lonDeg: number): string {
  return `${bodyId}:${latDeg.toFixed(2)},${lonDeg.toFixed(2)}`;
}

export function loadLandingLog(): LandingLogEntry[] {
  if (memoryLandingLog !== null) return memoryLandingLog;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LANDING_LOG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryLandingLog = parsed as LandingLogEntry[];
          return memoryLandingLog;
        }
      }
    }
  } catch {
    // Ignore storage quota/Node errors
  }
  memoryLandingLog = [];
  return memoryLandingLog;
}

export function saveLandingLog(entries: LandingLogEntry[]): void {
  const trimmed = entries.slice(-MAX_LOG_ENTRIES);
  memoryLandingLog = trimmed;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANDING_LOG_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage errors
  }
}

export function appendLandingLog(entry: LandingLogEntry): LandingLogEntry[] {
  const existing = [...loadLandingLog()];
  existing.push(entry);
  saveLandingLog(existing);
  return existing;
}

export function clearLandingLogForTest(): void {
  memoryLandingLog = [];
  memorySiteTrails.clear();
}

export function getLandingLogForBody(bodyId: string): LandingLogEntry[] {
  return loadLandingLog().filter((e) => e.bodyId === bodyId);
}

export function createSurfaceExplorer(lander: LanderState): SurfaceExplorerState {
  const siteKey = makeSiteTrailKey(lander.bodyId, lander.targetLatDeg, lander.targetLonDeg);
  const existingTrail = memorySiteTrails.get(siteKey) ?? [];
  return {
    eastM: lander.eastM,
    northM: lander.northM,
    altAslM: lander.altAslM,
    groundSlopeDeg: lander.groundSlopeDeg,
    groundRampKey: (lander.groundRampKey as SurfaceRampKey) || 'rock',
    headingDeg: lander.yawDeg,
    lookPitchDeg: 0,
    mode: 'ROVER',
    distFromLanderM: 0,
    tetherLimitReached: false,
    flagPlantedHere: false,
    flagEastM: null,
    flagNorthM: null,
    flagAltM: null,
    trail: [...existingTrail],
    lastTrailEastM: lander.eastM,
    lastTrailNorthM: lander.northM,
    curLatDeg: lander.curLatDeg,
    curLonDeg: lander.curLonDeg,
  };
}

export function stepSurfaceExplorer(
  exp: SurfaceExplorerState,
  lander: LanderState,
  desc: SurfaceBodyDescriptor,
  tileCache: TerrainTileCache,
  moveFwd: number,
  moveStrafe: number,
  turnDegPerSec: number,
  pitchDelta: number,
  fastShift: boolean,
  dt: number
): void {
  exp.headingDeg = ((exp.headingDeg + turnDegPerSec * dt) % 360 + 360) % 360;
  exp.lookPitchDeg = Math.max(-35, Math.min(45, exp.lookPitchDeg + pitchDelta * dt));

  const baseSpeed = exp.mode === 'ROVER' ? LANDER_CONFIG.roverSpeedMs : LANDER_CONFIG.walkSpeedMs;
  const speed = baseSpeed * (fastShift ? LANDER_CONFIG.fastMoveMultiplier : 1.0);
  const hRad = (exp.headingDeg * Math.PI) / 180;
  const fwdE = Math.sin(hRad);
  const fwdN = Math.cos(hRad);
  const rightE = Math.cos(hRad);
  const rightN = -Math.sin(hRad);

  const dE = (fwdE * moveFwd + rightE * moveStrafe) * speed * dt;
  const dN = (fwdN * moveFwd + rightN * moveStrafe) * speed * dt;

  let nextE = exp.eastM + dE;
  let nextN = exp.northM + dN;

  // Enforce ~2 km exploration tether around the landed spacecraft
  const maxTether = Math.min(LANDER_CONFIG.surfaceTetherRadiusM, Math.max(450, lander.bodyRadiusM * 0.9));
  const dxL = nextE - lander.eastM;
  const dyL = nextN - lander.northM;
  const dist = Math.hypot(dxL, dyL);
  if (dist > maxTether) {
    const scale = maxTether / dist;
    nextE = lander.eastM + dxL * scale;
    nextN = lander.northM + dyL * scale;
    exp.tetherLimitReached = true;
  } else {
    exp.tetherLimitReached = false;
  }

  const sample = tileCache.sampleLocal(desc, lander.enuFrame, nextE, nextN, 0, true);
  exp.eastM = nextE;
  exp.northM = nextN;
  exp.altAslM = sample.heightM;
  exp.groundSlopeDeg = sample.slopeDeg;
  exp.groundRampKey = sample.rampKey;
  exp.distFromLanderM = Math.hypot(nextE - lander.eastM, nextN - lander.northM);

  const uPos = enuOffsetToUnitVec(lander.enuFrame, lander.bodyRadiusM, nextE, nextN);
  const ll = latLonFromUnitVec(uPos.x, uPos.y, uPos.z);
  exp.curLatDeg = ll.latDeg;
  exp.curLonDeg = ll.lonDeg;

  // Record breadcrumb trail every ~4m
  if (Math.hypot(nextE - exp.lastTrailEastM, nextN - exp.lastTrailNorthM) >= 4.0) {
    exp.trail.push({
      eastM: nextE,
      northM: nextN,
      altM: sample.heightM,
      mode: exp.mode,
    });
    if (exp.trail.length > MAX_TRAIL_POINTS) {
      exp.trail.shift();
    }
    exp.lastTrailEastM = nextE;
    exp.lastTrailNorthM = nextN;
    const siteKey = makeSiteTrailKey(lander.bodyId, lander.targetLatDeg, lander.targetLonDeg);
    memorySiteTrails.set(siteKey, [...exp.trail]);
  }
}

export function plantSurfaceFlag(
  exp: SurfaceExplorerState,
  lander: LanderState,
  daysSinceJ2000: number,
  siteName?: string
): LandingLogEntry {
  exp.flagPlantedHere = true;
  exp.flagEastM = exp.eastM;
  exp.flagNorthM = exp.northM;
  exp.flagAltM = exp.altAslM;

  const outcome: LandingLogEntry['outcome'] = lander.groundIsLiquid
    ? 'SPLASHDOWN'
    : lander.lowEscapeWarning
      ? 'ANCHORED'
      : lander.stage === 'HARD_LANDING'
        ? 'HARD'
        : 'SOFT';

  const entry: LandingLogEntry = {
    id: `log_${lander.bodyId}_${Math.round(daysSinceJ2000 * 86400)}_${Math.round(Math.abs(exp.curLatDeg * 100))}`,
    bodyId: lander.bodyId,
    bodyName: lander.bodyName,
    latDeg: exp.curLatDeg,
    lonDeg: exp.curLonDeg,
    dateUtc: formatUtcFromJ2000Days(daysSinceJ2000),
    daysSinceJ2000,
    outcome,
    vzMs: lander.touchdownVzMs,
    vhMs: lander.touchdownVhMs,
    fuelUsedKg: lander.fuelUsedKg,
    siteName,
    plantedFlag: true,
  };
  appendLandingLog(entry);
  return entry;
}

function azimuthCard(azDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((azDeg % 360 + 360) % 360) / 45) % 8;
  return dirs[idx]!;
}

/**
 * Computes coherent local sky & environmental survey at surface observer position
 * using the exact orbital Keplerian positions and body spin basis shared with planet discs.
 */
export function computeLocalSurvey(
  desc: SurfaceBodyDescriptor,
  star: StarRecord,
  planet: PlanetRecord,
  moon: MoonRecord | null,
  lander: LanderState,
  obsEastM: number,
  obsNorthM: number,
  obsAltAslM: number,
  daysSinceJ2000: number
): LocalSurveyMetrics {
  const starMass = star.massKg ?? SOLAR_MASS_KG;
  const starRad = star.radiusM ?? SOLAR_RADIUS_M;
  const pMass = planet.massKg ?? 1e24;
  const pSv = computeOrbitalState(planet.orbit, starMass, daysSinceJ2000);
  const mSv = moon ? computeOrbitalState(moon.orbit, pMass, daysSinceJ2000) : null;

  const bodyWorldPos = moon && mSv
    ? { x: pSv.x + mSv.x, y: pSv.y + mSv.y, z: pSv.z + mSv.z }
    : { x: pSv.x, y: pSv.y, z: pSv.z };

  const parentDirWorld = moon && mSv
    ? norm3({ x: -mSv.x, y: -mSv.y, z: -mSv.z })
    : undefined;

  const { Bz, Bx, By } = buildBodySpinBasis(desc, daysSinceJ2000, parentDirWorld);

  // Local unit vector in body-fixed frame at observer's ENU position
  const uBody = enuOffsetToUnitVec(lander.enuFrame, lander.bodyRadiusM, obsEastM, obsNorthM);
  const { latDeg, lonDeg } = latLonFromUnitVec(uBody.x, uBody.y, uBody.z);

  // Build observer local ENU unit axes in body-fixed frame, then map to World frame
  const latR = (latDeg * Math.PI) / 180;
  const lonR = (lonDeg * Math.PI) / 180;
  const upBody: Vec3 = uBody;
  const eastBody: Vec3 = { x: -Math.sin(lonR), y: Math.cos(lonR), z: 0 };
  const northBody: Vec3 = {
    x: -Math.sin(latR) * Math.cos(lonR),
    y: -Math.sin(latR) * Math.sin(lonR),
    z: Math.cos(latR),
  };

  const toWorld = (b: Vec3): Vec3 => ({
    x: b.x * Bx.x + b.y * By.x + b.z * Bz.x,
    y: b.x * Bx.y + b.y * By.y + b.z * Bz.y,
    z: b.x * Bx.z + b.y * By.z + b.z * Bz.z,
  });

  const Uworld = norm3(toWorld(upBody));
  const Eworld = norm3(toWorld(eastBody));
  const Nworld = norm3(toWorld(northBody));

  const projectAzEl = (dirW: Vec3): { azDeg: number; elDeg: number } => {
    const d = norm3(dirW);
    const up = Math.max(-1, Math.min(1, dot3(d, Uworld)));
    const e = dot3(d, Eworld);
    const n = dot3(d, Nworld);
    const elDeg = (Math.asin(up) * 180) / Math.PI;
    const azDeg = ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360;
    return { azDeg, elDeg };
  };

  // Sun position & angular diameter
  const sunVecW = { x: -bodyWorldPos.x, y: -bodyWorldPos.y, z: -bodyWorldPos.z };
  const sunDist = Math.hypot(sunVecW.x, sunVecW.y, sunVecW.z) || AU_M;
  const sunDirW = norm3(sunVecW);
  const sunSky = projectAzEl(sunDirW);
  const sunAngDeg = (2 * Math.asin(Math.min(0.99, starRad / sunDist)) * 180) / Math.PI;

  // Check if moon is eclipsed by parent planet
  let sunEclipsedByParent = false;
  if (moon && mSv) {
    const relPx = -mSv.x;
    const relPy = -mSv.y;
    const relPz = -mSv.z;
    const proj = relPx * sunDirW.x + relPy * sunDirW.y + relPz * sunDirW.z;
    if (proj > 0) {
      const perp = Math.hypot(
        relPx - proj * sunDirW.x,
        relPy - proj * sunDirW.y,
        relPz - proj * sunDirW.z
      );
      if (perp <= (planet.radiusM ?? 6.371e6)) {
        sunEclipsedByParent = true;
      }
    }
  }

  const skyBodies: SkyBodyProjection[] = [
    {
      id: star.id,
      name: star.name,
      kind: 'sun',
      azDeg: sunSky.azDeg,
      elDeg: sunSky.elDeg,
      angularDiamDeg: sunAngDeg,
      phasePct: 100,
      isParentPlanet: false,
      eclipsed: sunEclipsedByParent,
    },
  ];

  // If on a moon, include parent planet + sibling moons!
  if (moon && mSv) {
    const pRel = { x: -mSv.x, y: -mSv.y, z: -mSv.z };
    const pDist = Math.hypot(pRel.x, pRel.y, pRel.z) || 1;
    const pSky = projectAzEl(pRel);
    const pAng = (2 * Math.asin(Math.min(0.99, (planet.radiusM ?? 6.371e6) / pDist)) * 180) / Math.PI;
    // Illumination phase from moon's viewpoint toward parent
    const pToSun = norm3({ x: -pSv.x, y: -pSv.y, z: -pSv.z });
    const pToMoon = norm3({ x: mSv.x, y: mSv.y, z: mSv.z });
    const cosPh = dot3(pToSun, pToMoon);
    skyBodies.push({
      id: planet.id,
      name: planet.name,
      kind: 'planet',
      azDeg: pSky.azDeg,
      elDeg: pSky.elDeg,
      angularDiamDeg: pAng,
      phasePct: Math.round(((1 + cosPh) * 0.5) * 100),
      isParentPlanet: true,
      eclipsed: false,
    });
  } else {
    // On a planet: include its moons!
    for (const m of planet.moons) {
      const ms = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
      const dist = Math.hypot(ms.x, ms.y, ms.z) || 1;
      const mSky = projectAzEl(ms);
      const mAng = (2 * Math.asin(Math.min(0.99, (m.radiusM ?? 1e6) / dist)) * 180) / Math.PI;
      const mToSun = norm3({ x: -(pSv.x + ms.x), y: -(pSv.y + ms.y), z: -(pSv.z + ms.z) });
      const mToPlanet = norm3({ x: -ms.x, y: -ms.y, z: -ms.z });
      const cosPh = dot3(mToSun, mToPlanet);
      skyBodies.push({
        id: m.id,
        name: m.name,
        kind: 'moon',
        azDeg: mSky.azDeg,
        elDeg: mSky.elDeg,
        angularDiamDeg: mAng,
        phasePct: Math.round(((1 + cosPh) * 0.5) * 100),
        isParentPlanet: false,
        eclipsed: false,
      });
    }
  }

  // Also include bright Solar System / local planets visible in sky
  for (const other of star.planets ?? []) {
    if (other.id === planet.id || other.kind === 'asteroid' || other.kind === 'comet') continue;
    const oSv = computeOrbitalState(other.orbit, starMass, daysSinceJ2000);
    const rel = { x: oSv.x - bodyWorldPos.x, y: oSv.y - bodyWorldPos.y, z: oSv.z - bodyWorldPos.z };
    const dist = Math.hypot(rel.x, rel.y, rel.z);
    if (dist < 1000) continue;
    const oSky = projectAzEl(rel);
    const ang = (2 * Math.asin(Math.min(0.99, (other.radiusM ?? 6e6) / dist)) * 180) / Math.PI;
    if (ang > 0.0005 || other.id === 'sol_jupiter' || other.id === 'sol_venus' || other.id === 'sol_mars' || other.id === 'sol_saturn' || other.id === 'sol_earth') {
      const oToSun = norm3({ x: -oSv.x, y: -oSv.y, z: -oSv.z });
      const oToObs = norm3({ x: -rel.x, y: -rel.y, z: -rel.z });
      const cosPh = dot3(oToSun, oToObs);
      skyBodies.push({
        id: other.id,
        name: other.name,
        kind: 'planet',
        azDeg: oSky.azDeg,
        elDeg: oSky.elDeg,
        angularDiamDeg: ang,
        phasePct: Math.round(((1 + cosPh) * 0.5) * 100),
        isParentPlanet: false,
        eclipsed: false,
      });
    }
  }

  // Local solar time from sub-solar longitude vs observer longitude
  const sunBodyX = dot3(sunDirW, Bx);
  const sunBodyY = dot3(sunDirW, By);
  const subSolarLonDeg = (Math.atan2(sunBodyY, sunBodyX) * 180) / Math.PI;
  const hourAngleDeg = (((lonDeg - subSolarLonDeg) % 360) + 360) % 360;
  const localHours = ((12 + hourAngleDeg / 15) % 24 + 24) % 24;
  const hh = Math.floor(localHours);
  const mm = Math.floor((localHours - hh) * 60);
  const localTimeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} LT`;

  const dayHr = desc.rotationPeriodHr != null ? Math.abs(desc.rotationPeriodHr) : 24;
  const dayLengthStr = dayHr >= 48 ? `${(dayHr / 24).toFixed(1)} d` : `${dayHr.toFixed(1)} h`;

  const sunriseSunsetNote = sunEclipsedByParent
    ? 'ECLIPSED by parent planet'
    : desc.tidalLocked
      ? (sunSky.elDeg > 0 ? 'Permanent / slow solar cycle' : 'Shadowed hemisphere')
      : sunSky.elDeg > 6
        ? `Daylight (Sun +${sunSky.elDeg.toFixed(1)}°)`
        : sunSky.elDeg > -6
          ? `Twilight (${sunSky.azDeg < 180 ? 'Dawn' : 'Dusk'})`
          : `Night (Sun ${sunSky.elDeg.toFixed(1)}°)`;

  // [DERIVED] Diurnal temperature curve anchored to body's real temp range
  const tRange = (moon ? moon.surfaceTempK : planet.surfaceTempK) ?? [Math.max(40, desc.teqK * 0.72), desc.teqK * 1.15];
  const minT = tRange[0];
  const maxT = tRange[1];
  // Thermal inertia attenuates swing in thick atmospheres
  const inertia = lander.atmo.hasAtmosphere ? Math.min(0.85, lander.atmo.p0Bar * 0.15) : 0.05;
  const solarFrac = Math.max(0, Math.sin((Math.max(0, sunSky.elDeg) * Math.PI) / 180));
  const meanT = 0.5 * (minT + maxT);
  const diurnalT = meanT * inertia + (minT + (maxT - minT) * Math.pow(solarFrac, 0.65)) * (1 - inertia);
  const altLapse = lander.atmo.hasAtmosphere ? Math.max(0, obsAltAslM) * 0.004 : 0;
  const tempK = Math.max(25, diurnalT - altLapse);

  const wind = sampleWindAt(obsEastM, obsNorthM, obsAltAslM, lander.elapsedSec, lander.atmo);
  const windSpd = Math.hypot(wind.windE, wind.windN);
  const windAz = ((Math.atan2(wind.windE, wind.windN) * 180) / Math.PI + 360) % 360;

  // Derived surface ionizing radiation (mSv/day)
  const atmoShield = Math.exp(-lander.atmo.p0Bar * 4.5);
  const magFactor = (moon?.magneticField || planet.magneticField || '').toLowerCase().includes('strong') ||
    (planet.id === 'sol_jupiter' && moon && moon.orbit.aM < 1.2e9)
    ? (planet.id === 'sol_jupiter' ? 35_000 : 0.15)
    : 1.0;
  const auDist = Math.max(0.2, Math.hypot(bodyWorldPos.x, bodyWorldPos.y, bodyWorldPos.z) / AU_M);
  const radiationMsvDay = Math.max(0.002, (1.8 / (auDist * auDist)) * atmoShield * magFactor);

  // Horizon distance sqrt(2 * R * (eyeHeight + radar))
  const eyeH = Math.max(2.0, lander.altRadarM + 2.0);
  const horizonDistM = Math.sqrt(2 * lander.bodyRadiusM * eyeH);

  const rampInfo = SURFACE_RAMPS[(lander.groundRampKey as SurfaceRampKey) || 'rock'];
  const compStr = (moon ? moon.composition : planet.composition) || rampInfo.label;

  return {
    localTimeStr,
    dayLengthStr,
    sunAzDeg: sunSky.azDeg,
    sunElDeg: sunSky.elDeg,
    sunriseSunsetNote,
    tempK,
    pressureBar: lander.localPressureBar,
    windSpeedMs: windSpd,
    windDirCard: windSpd > 0.1 ? azimuthCard(windAz) : 'CALM',
    gravityMs2: lander.surfaceGravityMs2,
    radiationMsvDay,
    groundComposition: `${rampInfo.label} (${compStr.slice(0, 32)})`,
    horizonDistM,
    skyBodies,
    sunEclipsedByParent,
  };
}

// Re-export DAY_SEC usage guard
export const _SURFACE_DAY_SEC = DAY_SEC;
