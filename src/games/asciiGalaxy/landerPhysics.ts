import { G_CONST } from './coordinates';
import {
  getTerrainConfigForBody,
  LANDER_CONFIG,
  type LiquidSurfaceType,
} from './landingConfig';
import type { SurfaceBodyDescriptor } from './planetSurface';
import {
  buildEnuFrame,
  type EnuFrame,
  evalTerrainAtEnu,
  latLonFromUnitVec,
  enuOffsetToUnitVec,
} from './terrainFunction';
import type { TerrainTileCache } from './terrainTiles';

/**
 * ============================================================================
 * ASCII GALAXY — LANDER 6-DOF ENU PHYSICS, ATMOSPHERE, HEAT SHIELD & AUTOPILOT
 * ============================================================================
 */

export type AssistMode = 'AUTO' | 'ASSISTED' | 'MANUAL';
export type ChuteState = 'STOWED' | 'DEPLOYED' | 'CUT';

export type LanderStage =
  | 'COAST'
  | 'DESCENT'
  | 'FINAL_APPROACH'
  | 'LANDED'
  | 'HARD_LANDING'
  | 'CRASH'
  | 'ASCENT'
  | 'ORBIT_RETURN'
  | 'ATMO_DESCENT'
  | 'SIGNAL_LOST';

export interface DerivedAtmosphere {
  hasAtmosphere: boolean;
  p0Bar: number;
  rho0KgM3: number;
  scaleHeightM: number;
  tSurfK: number;
  isThickHaze: boolean;
  canUseChute: boolean;
  chuteNote: string;
  isGasGiant: boolean;
  crushPressureBar: number;
  adiabaticCpJkgK: number;
  gasRSpecificJkgK: number;
}

export interface LanderControlsInput {
  pitchCmd: number; // -1..+1
  rollCmd: number;  // -1..+1
  yawCmd: number;   // -1..+1
  throttleDelta: number; // -1..+1 continuous
  fullThrottle?: boolean;
  cutEngine?: boolean;
  rcsEast: number;  // -1..+1
  rcsNorth: number; // -1..+1
  toggleGear?: boolean;
  deployChute?: boolean;
  cycleAssist?: boolean;
}

export interface LanderState {
  bodyId: string;
  bodyName: string;
  bodyRadiusM: number;
  bodyMassKg: number;
  surfaceGravityMs2: number;
  escapeVelocityMs: number;
  surfaceRotSpeedMs: number;
  lowEscapeWarning: boolean;

  targetLatDeg: number;
  targetLonDeg: number;
  enuFrame: EnuFrame;

  // Current ENU position relative to site tangent origin (metres)
  eastM: number;
  northM: number;
  altAslM: number;
  groundElevationM: number;
  groundSlopeDeg: number;
  groundRampKey: string;
  groundIsLiquid: boolean;
  groundLiquidType: LiquidSurfaceType;
  altRadarM: number;
  curLatDeg: number;
  curLonDeg: number;

  // ENU velocity (m/s)
  ve: number;
  vn: number;
  vz: number;

  // Attitude relative to local vertical UP (degrees)
  pitchDeg: number; // + = nose pitches North/forward
  rollDeg: number;  // + = bank East
  yawDeg: number;   // 0 = North, 90 = East, 180 = South, 270 = West

  // Vehicle state
  dryMassKg: number;
  fuelKg: number;
  initialFuelKg: number;
  fuelUsedKg: number;
  maxThrustN: number;
  throttle: number; // 0..1
  gearDown: boolean;
  chuteState: ChuteState;
  assistMode: AssistMode;
  heatShieldPct: number;
  heatFluxWm2: number;
  dynamicPressurePa: number;
  airDensityKgM3: number;
  localPressureBar: number;
  localTempK: number;
  windEastMs: number;
  windNorthMs: number;

  // Stage & outcome
  stage: LanderStage;
  isCoastPhase: boolean;
  parkingOrbitAltM: number;
  elapsedSec: number;
  venusTimerSec: number | null;
  crashAnimTimer: number;
  crashAnimFrame: number;
  damagePct: number;
  outcomeReason: string;
  touchdownVzMs: number;
  touchdownVhMs: number;
  crushDepthKm: number;

  // Predicted flight path points in ENU (m) for Terrain Map overlay
  predictedPathEnu: { eastM: number; northM: number; altM: number }[];
  atmo: DerivedAtmosphere;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function deriveAtmosphereModel(desc: SurfaceBodyDescriptor, bodyMassKg: number): DerivedAtmosphere {
  const r = Math.max(100, desc.radiusM);
  const g0 = Math.max(0.0002, (G_CONST * bodyMassKg) / (r * r));
  const isGiant =
    desc.kind === 'gas giant' ||
    desc.kind === 'hot Jupiter' ||
    desc.kind === 'ice giant' ||
    desc.kind === 'mini-Neptune';

  const cfg = getTerrainConfigForBody(desc);
  if (isGiant) {
    const t1Bar = Math.max(55, desc.teqK * 1.12);
    const gasR = 3650; // H2/He mixture specific gas constant J/(kg K)
    const cp = 12_400;
    const h = (gasR * t1Bar) / Math.max(1.0, g0);
    return {
      hasAtmosphere: true,
      p0Bar: 1.0,
      rho0KgM3: 1.0e5 / (gasR * t1Bar),
      scaleHeightM: Math.max(12_000, h),
      tSurfK: t1Bar,
      isThickHaze: true,
      canUseChute: true,
      chuteNote: 'Drogue & main chute active in upper cloud decks',
      isGasGiant: true,
      crushPressureBar: cfg.crushPressureBar ?? 120,
      adiabaticCpJkgK: cp,
      gasRSpecificJkgK: gasR,
    };
  }

  const p0Atm = desc.hasAtmosphere ? Math.max(0, desc.atmospherePressureAtm) : 0;
  if (p0Atm <= 1e-6) {
    return {
      hasAtmosphere: false,
      p0Bar: 0,
      rho0KgM3: 0,
      scaleHeightM: 0,
      tSurfK: Math.max(30, desc.teqK),
      isThickHaze: false,
      canUseChute: false,
      chuteNote: 'Vacuum — no aerodynamic braking or parachute',
      isGasGiant: false,
      crushPressureBar: 0,
      adiabaticCpJkgK: 1000,
      gasRSpecificJkgK: 287,
    };
  }

  const p0Bar = p0Atm * 1.01325;
  let tSurfK = Math.max(40, desc.teqK);
  let gasR = 287;
  if (desc.id === 'sol_earth') {
    tSurfK = 288;
    gasR = 287;
  } else if (desc.id === 'sol_venus') {
    tSurfK = 737;
    gasR = 189; // CO2
  } else if (desc.id === 'sol_mars') {
    tSurfK = 215;
    gasR = 189; // CO2
  } else if (desc.id === 'moon_titan') {
    tSurfK = 94;
    gasR = 296; // N2
  } else if (p0Bar > 5) {
    tSurfK = Math.max(desc.teqK * 1.5, 420);
    gasR = 195;
  }

  const p0Pa = p0Bar * 100_000;
  const rho0KgM3 = p0Pa / (gasR * tSurfK);
  const scaleHeightM = clamp((gasR * tSurfK) / g0, 2_500, 95_000);
  const canUseChute = rho0KgM3 >= 0.008;

  return {
    hasAtmosphere: true,
    p0Bar,
    rho0KgM3,
    scaleHeightM,
    tSurfK,
    isThickHaze: desc.id === 'sol_venus' || desc.id === 'moon_titan' || p0Bar >= 4.0,
    canUseChute,
    chuteNote: canUseChute
      ? 'Parachute available when q in [18..22k Pa]'
      : 'Trace atmosphere too thin for parachute',
    isGasGiant: false,
    crushPressureBar: 0,
    adiabaticCpJkgK: 1005,
    gasRSpecificJkgK: gasR,
  };
}

export function sampleWindAt(
  eastM: number,
  northM: number,
  altM: number,
  elapsedSec: number,
  atmo: DerivedAtmosphere
): { windE: number; windN: number } {
  if (!atmo.hasAtmosphere || atmo.rho0KgM3 < 1e-4) return { windE: 0, windN: 0 };
  const baseSpeed = atmo.isGasGiant
    ? 48
    : atmo.p0Bar > 5
      ? 14
      : atmo.p0Bar < 0.05
        ? 11
        : 8;
  const altScale = Math.exp(-Math.max(0, altM) / Math.max(4000, atmo.scaleHeightM * 1.6));
  const wave = Math.sin(eastM * 0.0007 + elapsedSec * 0.04) * Math.cos(northM * 0.0006 - elapsedSec * 0.03);
  const windE = baseSpeed * altScale * (0.65 + 0.35 * wave);
  const windN = baseSpeed * altScale * 0.35 * Math.sin(northM * 0.0008 + elapsedSec * 0.025);
  return { windE, windN };
}

export function computeParkingOrbitAltM(radiusM: number): number {
  const scaled = LANDER_CONFIG.earthOrbitAltM * (radiusM / 6_371_000);
  return clamp(scaled, LANDER_CONFIG.minOrbitAltM, LANDER_CONFIG.maxOrbitAltM);
}

export function createInitialLanderState(
  desc: SurfaceBodyDescriptor,
  bodyMassKg: number,
  targetLatDeg: number,
  targetLonDeg: number,
  tileCache: TerrainTileCache,
  startAtCoast = true
): LanderState {
  const r = Math.max(400, desc.radiusM);
  const massKg = Math.max(1e10, bodyMassKg);
  const g0 = Math.max(0.00015, (G_CONST * massKg) / (r * r));
  const vEsc = Math.sqrt(2 * g0 * r);
  const atmo = deriveAtmosphereModel(desc, massKg);
  const frame = buildEnuFrame(targetLatDeg, targetLonDeg);
  const terrainCfg = getTerrainConfigForBody(desc);

  const wetMass = LANDER_CONFIG.dryMassKg + LANDER_CONFIG.initialFuelKg;
  // Ensure reliable TWR >= 2.35 on high-g bodies while preserving lunar/Martian low-thrust feel
  const maxThrustN = Math.max(
    LANDER_CONFIG.baseThrustN,
    wetMass * g0 * LANDER_CONFIG.minTwrDesign
  );

  const rotPeriodSec = desc.rotationPeriodHr != null && Math.abs(desc.rotationPeriodHr) > 0.01
    ? Math.abs(desc.rotationPeriodHr) * 3600
    : 86_400;
  const latCos = Math.cos((targetLatDeg * Math.PI) / 180);
  const surfaceRotSpeedMs = (2 * Math.PI * r * latCos) / rotPeriodSec;

  const parkingOrbitAltM = computeParkingOrbitAltM(r);

  if (atmo.isGasGiant) {
    return {
      bodyId: desc.id,
      bodyName: desc.name,
      bodyRadiusM: r,
      bodyMassKg: massKg,
      surfaceGravityMs2: g0,
      escapeVelocityMs: vEsc,
      surfaceRotSpeedMs,
      lowEscapeWarning: false,
      targetLatDeg,
      targetLonDeg,
      enuFrame: frame,
      eastM: 0,
      northM: 0,
      altAslM: 35_000,
      groundElevationM: -5_000_000,
      groundSlopeDeg: 0,
      groundRampKey: 'cloudDeck',
      groundIsLiquid: false,
      groundLiquidType: 'none',
      altRadarM: 35_000,
      curLatDeg: targetLatDeg,
      curLonDeg: targetLonDeg,
      ve: 140,
      vn: 0,
      vz: -85,
      pitchDeg: 0,
      rollDeg: 0,
      yawDeg: 90,
      dryMassKg: LANDER_CONFIG.dryMassKg,
      fuelKg: LANDER_CONFIG.initialFuelKg,
      initialFuelKg: LANDER_CONFIG.initialFuelKg,
      fuelUsedKg: 0,
      maxThrustN,
      throttle: 0,
      gearDown: false,
      chuteState: 'DEPLOYED',
      assistMode: 'AUTO',
      heatShieldPct: 100,
      heatFluxWm2: 0,
      dynamicPressurePa: 0,
      airDensityKgM3: 0,
      localPressureBar: 0.25,
      localTempK: atmo.tSurfK * 0.72,
      windEastMs: 42,
      windNorthMs: 8,
      stage: 'ATMO_DESCENT',
      isCoastPhase: false,
      parkingOrbitAltM,
      elapsedSec: 0,
      venusTimerSec: null,
      crashAnimTimer: 0,
      crashAnimFrame: 0,
      damagePct: 0,
      outcomeReason: 'ATMOSPHERIC PROBE ENTRY',
      touchdownVzMs: 0,
      touchdownVhMs: 0,
      crushDepthKm: 0,
      predictedPathEnu: [],
      atmo,
    };
  }

  // Solid body descent starting coordinates:
  // Approach uprange so final braking lands near the target flag (0, 0).
  const targetTerrain = evalTerrainAtEnu(desc, frame, 0, 0, 8, 6);
  const approachAltM = Math.max(
    targetTerrain.heightM + Math.min(parkingOrbitAltM, Math.max(1_800, r * 0.065)),
    parkingOrbitAltM * 0.45
  );
  const startAltM = startAtCoast ? Math.max(approachAltM, parkingOrbitAltM) : approachAltM;
  const initEastOffsetM = startAtCoast
    ? -Math.min(18_000, Math.max(1_000, r * 0.012))
    : -Math.min(1_800, Math.max(180, r * 0.0015));
  const initVe = startAtCoast
    ? Math.min(160, Math.max(6, Math.sqrt(g0 * r) * (r < 25_000 ? 0.35 : 0.08)))
    : Math.min(48, Math.max(4, Math.sqrt(g0 * r) * (r < 25_000 ? 0.22 : 0.028)));

  // Sample ground right beneath initial position
  tileCache.prewarmRings(desc, frame, 0, 0, true);
  const ground = evalTerrainAtEnu(desc, frame, initEastOffsetM, 0, 12, 6);

  const state: LanderState = {
    bodyId: desc.id,
    bodyName: desc.name,
    bodyRadiusM: r,
    bodyMassKg: massKg,
    surfaceGravityMs2: g0,
    escapeVelocityMs: vEsc,
    surfaceRotSpeedMs,
    lowEscapeWarning: vEsc < LANDER_CONFIG.lowEscapeVelocityMs,
    targetLatDeg,
    targetLonDeg,
    enuFrame: frame,
    eastM: initEastOffsetM,
    northM: 0,
    altAslM: startAltM,
    groundElevationM: ground.heightM,
    groundSlopeDeg: ground.slopeDeg,
    groundRampKey: ground.rampKey,
    groundIsLiquid: ground.isLiquid,
    groundLiquidType: ground.liquidType,
    altRadarM: Math.max(0, startAltM - ground.heightM),
    curLatDeg: targetLatDeg,
    curLonDeg: targetLonDeg,
    ve: initVe,
    vn: 0,
    vz: startAtCoast ? -1.5 : -Math.min(45, Math.max(2.5, Math.sqrt(g0 * 1200))),
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 90,
    dryMassKg: LANDER_CONFIG.dryMassKg,
    fuelKg: LANDER_CONFIG.initialFuelKg,
    initialFuelKg: LANDER_CONFIG.initialFuelKg,
    fuelUsedKg: 0,
    maxThrustN,
    throttle: 0,
    gearDown: false,
    chuteState: 'STOWED',
    assistMode: 'AUTO',
    heatShieldPct: LANDER_CONFIG.heatShieldMaxPct,
    heatFluxWm2: 0,
    dynamicPressurePa: 0,
    airDensityKgM3: 0,
    localPressureBar: atmo.p0Bar,
    localTempK: atmo.tSurfK,
    windEastMs: 0,
    windNorthMs: 0,
    stage: startAtCoast ? 'COAST' : 'DESCENT',
    isCoastPhase: startAtCoast,
    parkingOrbitAltM,
    elapsedSec: 0,
    venusTimerSec: terrainCfg.survivalTimerSec ?? null,
    crashAnimTimer: 0,
    crashAnimFrame: 0,
    damagePct: 0,
    outcomeReason: startAtCoast ? 'DEORBIT COAST' : 'POWERED DESCENT',
    touchdownVzMs: 0,
    touchdownVhMs: 0,
    crushDepthKm: 0,
    predictedPathEnu: [],
    atmo,
  };
  updatePredictedPath(state);
  return state;
}

export function computeDeltaVRemainingMs(state: LanderState): number {
  const totalMass = state.dryMassKg + Math.max(0, state.fuelKg);
  if (totalMass <= state.dryMassKg + 0.01) return 0;
  return LANDER_CONFIG.ispSec * 9.80665 * Math.log(totalMass / state.dryMassKg);
}

export function computeDeltaVNeededMs(state: LanderState): number {
  if (state.stage === 'LANDED' || state.stage === 'HARD_LANDING') return 0;
  const speed = Math.hypot(state.ve, state.vn, state.vz);
  const gravLoss = Math.sqrt(2 * state.surfaceGravityMs2 * Math.max(0, state.altRadarM)) * 0.28;
  const aeroFactor = state.atmo.canUseChute && state.altRadarM > 2000 ? 0.55 : 1.0;
  return speed * aeroFactor + gravLoss;
}

function updatePredictedPath(state: LanderState): void {
  const pts: { eastM: number; northM: number; altM: number }[] = [];
  if (state.stage === 'LANDED' || state.stage === 'HARD_LANDING' || state.stage === 'CRASH') {
    state.predictedPathEnu = pts;
    return;
  }
  let pe = state.eastM;
  let pn = state.northM;
  let pz = state.altAslM;
  let vx = state.ve;
  let vy = state.vn;
  let vz = state.vz;
  const dtStep = state.altRadarM > 5000 ? 6.0 : 1.5;
  const g = state.surfaceGravityMs2;
  for (let i = 0; i < 16; i++) {
    vz -= g * dtStep;
    pe += vx * dtStep;
    pn += vy * dtStep;
    pz += vz * dtStep;
    pts.push({ eastM: pe, northM: pn, altM: pz });
    if (pz <= state.groundElevationM) break;
  }
  state.predictedPathEnu = pts;
}

export function triggerLiftoff(state: LanderState): boolean {
  if (state.stage !== 'LANDED' && state.stage !== 'HARD_LANDING') return false;
  if (state.fuelKg <= 5) {
    // Give emergency reserve ascent fuel so player isn't trapped on surface if drained
    state.fuelKg = 800;
  }
  state.stage = 'ASCENT';
  state.isCoastPhase = false;
  state.gearDown = false;
  state.chuteState = 'CUT';
  state.pitchDeg = 0;
  state.rollDeg = 0;
  state.vz = Math.max(4, Math.min(25, Math.sqrt(state.surfaceGravityMs2 * 250)));
  state.throttle = 1.0;
  state.outcomeReason = 'ASCENT BURN TO ORBIT';
  return true;
}

function computeThrustVectorEnu(pitchDeg: number, rollDeg: number, yawDeg: number): {
  tx: number;
  ty: number;
  tz: number;
} {
  // pitchDeg tilts nose North/forward in body yaw direction, rollDeg tilts sideways
  const p = (pitchDeg * Math.PI) / 180;
  const r = (rollDeg * Math.PI) / 180;
  const y = (yawDeg * Math.PI) / 180;
  const cosY = Math.cos(y);
  const sinY = Math.sin(y);

  // Local tilted vertical before yaw: (+sin(p), +sin(r)*cos(p), cos(p)*cos(r))
  const fwdTilt = Math.sin(p);
  const sideTilt = Math.sin(r) * Math.cos(p);
  const upComp = Math.cos(p) * Math.cos(r);

  // Rotate (fwd=North at yaw=0, right=East at yaw=0) by yaw clockwise from North
  const northComp = fwdTilt * cosY - sideTilt * sinY;
  const eastComp = fwdTilt * sinY + sideTilt * cosY;

  const len = Math.hypot(eastComp, northComp, upComp) || 1;
  return { tx: eastComp / len, ty: northComp / len, tz: upComp / len };
}

export function stepLanderPhysics(
  state: LanderState,
  desc: SurfaceBodyDescriptor,
  controls: LanderControlsInput,
  tileCache: TerrainTileCache,
  dtRaw: number
): void {
  const dt = clamp(dtRaw, 0, 2.0);
  if (dt <= 0) return;

  // Crash explosion animation progression
  if (state.stage === 'CRASH') {
    state.crashAnimTimer += dt;
    state.crashAnimFrame = Math.min(
      LANDER_CONFIG.explosionFrames - 1,
      Math.floor(state.crashAnimTimer / LANDER_CONFIG.explosionFrameSec)
    );
    return;
  }

  // Venus high-pressure surface survival timer
  if (
    state.venusTimerSec !== null &&
    (state.stage === 'LANDED' || state.stage === 'HARD_LANDING')
  ) {
    state.venusTimerSec = Math.max(0, state.venusTimerSec - dt);
    if (state.venusTimerSec <= 0) {
      state.stage = 'SIGNAL_LOST';
      state.outcomeReason = 'THERMAL/PRESSURE FAILURE ON VENUS SURFACE';
      return;
    }
  }

  if (controls.cycleAssist) {
    state.assistMode =
      state.assistMode === 'AUTO'
        ? 'ASSISTED'
        : state.assistMode === 'ASSISTED'
          ? 'MANUAL'
          : 'AUTO';
  }
  if (controls.toggleGear) {
    state.gearDown = !state.gearDown;
  }
  if (controls.deployChute) {
    if (state.chuteState === 'STOWED') {
      if (state.atmo.canUseChute && state.dynamicPressurePa >= LANDER_CONFIG.chuteMinDynamicPressurePa) {
        state.chuteState = 'DEPLOYED';
      }
    } else if (state.chuteState === 'DEPLOYED') {
      state.chuteState = 'CUT';
    }
  }

  // Atmospheric Probe Descent on Gas / Ice Giants
  if (state.stage === 'ATMO_DESCENT') {
    stepGasGiantDescent(state, dt);
    return;
  }
  if (state.stage === 'SIGNAL_LOST' || state.stage === 'ORBIT_RETURN') {
    return;
  }
  if (state.stage === 'LANDED' || state.stage === 'HARD_LANDING') {
    state.elapsedSec += dt;
    state.throttle = 0;
    return;
  }

  // Fixed-timestep sub-stepping for smooth stability even at 10x sim speed
  const maxSubStep = 0.05;
  const steps = Math.max(1, Math.min(40, Math.ceil(dt / maxSubStep)));
  const h = dt / steps;

  for (let s = 0; s < steps; s++) {
    state.elapsedSec += h;

    // 1. Sample terrain beneath lander
    const terrain = tileCache.sampleLocal(desc, state.enuFrame, state.eastM, state.northM, 0, true);
    state.groundElevationM = terrain.heightM;
    state.groundSlopeDeg = terrain.slopeDeg;
    state.groundRampKey = terrain.rampKey;
    state.groundIsLiquid = (terrain.hazards & (4 | 8)) !== 0;
    state.groundLiquidType =
      (terrain.hazards & 8) !== 0
        ? 'lava'
        : (terrain.hazards & 4) !== 0
          ? desc.id === 'moon_titan'
            ? 'methane'
            : 'water'
          : 'none';
    state.altRadarM = Math.max(0, state.altAslM - state.groundElevationM);

    const uPos = enuOffsetToUnitVec(state.enuFrame, state.bodyRadiusM, state.eastM, state.northM);
    const ll = latLonFromUnitVec(uPos.x, uPos.y, uPos.z);
    state.curLatDeg = ll.latDeg;
    state.curLonDeg = ll.lonDeg;

    // 2. Inverse-square gravity at current radius
    const rCurr = Math.max(100, state.bodyRadiusM + state.altAslM);
    const gCurr = state.surfaceGravityMs2 * Math.pow(state.bodyRadiusM / rCurr, 2);

    // 3. Atmosphere density, pressure, wind, heating
    if (state.atmo.hasAtmosphere) {
      const hAboveDatum = Math.max(0, state.altAslM);
      const expTerm = Math.exp(-hAboveDatum / Math.max(1000, state.atmo.scaleHeightM));
      state.airDensityKgM3 = state.atmo.rho0KgM3 * expTerm;
      state.localPressureBar = state.atmo.p0Bar * expTerm;
      state.localTempK = Math.max(60, state.atmo.tSurfK - hAboveDatum * 0.0045);
    } else {
      state.airDensityKgM3 = 0;
      state.localPressureBar = 0;
      state.localTempK = Math.max(40, desc.teqK);
    }

    const wind = sampleWindAt(state.eastM, state.northM, state.altAslM, state.elapsedSec, state.atmo);
    state.windEastMs = wind.windE;
    state.windNorthMs = wind.windN;

    const relVe = state.ve - wind.windE;
    const relVn = state.vn - wind.windN;
    const relSpeed = Math.hypot(relVe, relVn, state.vz);
    state.dynamicPressurePa = 0.5 * state.airDensityKgM3 * relSpeed * relSpeed;

    // Convective aerodynamic heating during high-speed atmospheric entry
    const heatFlux = 0.00018 * Math.sqrt(Math.max(0, state.airDensityKgM3)) * Math.pow(relSpeed, 3);
    state.heatFluxWm2 = heatFlux;
    if (heatFlux > 18_000) {
      const shieldDrop = ((heatFlux - 18_000) / 140_000) * h;
      state.heatShieldPct = Math.max(0, state.heatShieldPct - shieldDrop);
      if (state.heatShieldPct <= 0) {
        state.stage = 'CRASH';
        state.outcomeReason = 'AERODYNAMIC ENTRY OVERHEAT — HEAT SHIELD FAILED';
        return;
      }
    }

    // Parachute overpressure tear guard
    if (
      state.chuteState === 'DEPLOYED' &&
      state.dynamicPressurePa > LANDER_CONFIG.chuteMaxDynamicPressurePa
    ) {
      state.chuteState = 'CUT';
    }

    // 4. ASCENT phase back to parking orbit
    if (state.stage === 'ASCENT') {
      state.pitchDeg *= Math.exp(-4 * h);
      state.rollDeg *= Math.exp(-4 * h);
      state.throttle = 1.0;
      const totalMass = state.dryMassKg + state.fuelKg;
      const thrustN = state.fuelKg > 0 ? state.maxThrustN : gCurr * totalMass * 1.4;
      const accelZ = thrustN / totalMass - gCurr;
      state.vz += accelZ * h;
      state.ve *= Math.exp(-0.5 * h);
      state.vn *= Math.exp(-0.5 * h);
      state.eastM += state.ve * h;
      state.northM += state.vn * h;
      state.altAslM += state.vz * h;
      if (state.fuelKg > 0) {
        const burn = Math.min(state.fuelKg, (thrustN / (LANDER_CONFIG.ispSec * 9.80665)) * h);
        state.fuelKg -= burn;
        state.fuelUsedKg += burn;
      }
      if (state.altRadarM >= Math.max(1_200, state.parkingOrbitAltM * 0.55)) {
        state.stage = 'ORBIT_RETURN';
        state.outcomeReason = 'PARKING ORBIT REACHED';
        return;
      }
      continue;
    }

    // 5. Attitude & throttle guidance (AUTO / ASSISTED / MANUAL)
    const manualInputActive =
      Math.abs(controls.pitchCmd) > 0.01 ||
      Math.abs(controls.rollCmd) > 0.01 ||
      Math.abs(controls.yawCmd) > 0.01 ||
      Math.abs(controls.throttleDelta) > 0.01 ||
      controls.fullThrottle ||
      controls.cutEngine;

    if (state.assistMode === 'AUTO' && !manualInputActive) {
      applyAutopilotGuidance(state, gCurr, h);
    } else {
      // Direct player flight controls
      state.pitchDeg = clamp(
        state.pitchDeg + controls.pitchCmd * LANDER_CONFIG.maxPitchRateDegS * h,
        -80,
        80
      );
      state.rollDeg = clamp(
        state.rollDeg + controls.rollCmd * LANDER_CONFIG.maxRollRateDegS * h,
        -80,
        80
      );
      state.yawDeg = wrapDeg(
        state.yawDeg + controls.yawCmd * LANDER_CONFIG.maxYawRateDegS * h
      );

      if (controls.fullThrottle) state.throttle = 1.0;
      else if (controls.cutEngine) state.throttle = 0.0;
      else if (Math.abs(controls.throttleDelta) > 0.01) {
        state.throttle = clamp(state.throttle + controls.throttleDelta * 0.75 * h, 0, 1);
      }

      if (state.assistMode === 'ASSISTED') {
        if (Math.abs(controls.pitchCmd) < 0.01) state.pitchDeg *= Math.exp(-3.2 * h);
        if (Math.abs(controls.rollCmd) < 0.01) state.rollDeg *= Math.exp(-3.2 * h);
        // Gentle horizontal velocity damping in ASSISTED mode
        if (Math.abs(controls.rcsEast) < 0.01 && Math.abs(controls.rcsNorth) < 0.01) {
          state.ve *= Math.exp(-0.18 * h);
          state.vn *= Math.exp(-0.18 * h);
        }
      }
    }

    // Check coast transition into powered descent
    const coastEndRadarM = Math.max(
      900,
      Math.min(state.parkingOrbitAltM * 0.55, state.bodyRadiusM * 0.025)
    );
    if (state.isCoastPhase && (state.altRadarM <= coastEndRadarM || state.throttle > 0.05 || Math.abs(state.eastM) < 800)) {
      state.isCoastPhase = false;
      state.stage = 'DESCENT';
    }

    if (!state.isCoastPhase) {
      state.stage = state.altRadarM < 180 ? 'FINAL_APPROACH' : 'DESCENT';
    }

    // 6. Thrust + fuel consumption + RCS translation
    const totalMass = state.dryMassKg + Math.max(0, state.fuelKg);
    const activeThrust = state.fuelKg > 0 ? state.throttle * state.maxThrustN : 0;
    const tDir = computeThrustVectorEnu(state.pitchDeg, state.rollDeg, state.yawDeg);

    let ax = (activeThrust * tDir.tx) / totalMass;
    let ay = (activeThrust * tDir.ty) / totalMass;
    let az = (activeThrust * tDir.tz) / totalMass - gCurr;

    if (activeThrust > 0 && state.fuelKg > 0) {
      const mdot = activeThrust / (LANDER_CONFIG.ispSec * 9.80665);
      const consumed = Math.min(state.fuelKg, mdot * h);
      state.fuelKg -= consumed;
      state.fuelUsedKg += consumed;
    }

    // Arrow-key RCS translation thrusters (small precise lateral impulse)
    const rcsAccel = Math.max(0.8, Math.min(6.0, Math.max(0.8, gCurr * 0.7)));
    ax += controls.rcsEast * rcsAccel;
    ay += controls.rcsNorth * rcsAccel;

    // 7. Aerodynamic drag + parachute drag
    if (state.airDensityKgM3 > 1e-6 && relSpeed > 0.05) {
      const effCdA =
        LANDER_CONFIG.dragCd * LANDER_CONFIG.dragAreaM2 +
        (state.chuteState === 'DEPLOYED' ? LANDER_CONFIG.chuteCd * LANDER_CONFIG.chuteAreaM2 : 0);
      const dragForce = 0.5 * state.airDensityKgM3 * effCdA * relSpeed * relSpeed;
      const dragAccel = Math.min(relSpeed / Math.max(h, 0.001) * 0.85, dragForce / totalMass);
      ax -= (relVe / relSpeed) * dragAccel;
      ay -= (relVn / relSpeed) * dragAccel;
      az -= (state.vz / relSpeed) * dragAccel;
    }

    // Integrate ENU velocity & position
    state.ve += ax * h;
    state.vn += ay * h;
    state.vz += az * h;

    state.eastM += state.ve * h;
    state.northM += state.vn * h;
    state.altAslM += state.vz * h;

    // 8. Check touchdown / splashdown / crash
    const postGround = tileCache.sampleLocal(desc, state.enuFrame, state.eastM, state.northM, 0, true);
    state.groundElevationM = postGround.heightM;
    state.groundSlopeDeg = postGround.slopeDeg;
    state.groundRampKey = postGround.rampKey;
    state.altRadarM = state.altAslM - state.groundElevationM;

    if (state.altRadarM <= 0) {
      state.altAslM = state.groundElevationM;
      state.altRadarM = 0;
      resolveTouchdown(state, desc);
      break;
    }
  }

  updatePredictedPath(state);
}

function applyAutopilotGuidance(state: LanderState, gCurr: number, dt: number): void {
  const alt = Math.max(0, state.altRadarM);
  const totalMass = state.dryMassKg + Math.max(0, state.fuelKg);
  const maxAccel = state.fuelKg > 0 ? state.maxThrustN / totalMass : gCurr * 1.1;

  // Auto deploy parachute in atmosphere once high-speed entry slows below supersonic threshold
  if (
    state.atmo.canUseChute &&
    state.chuteState === 'STOWED' &&
    alt < 18_000 &&
    alt > 40 &&
    state.dynamicPressurePa >= LANDER_CONFIG.chuteMinDynamicPressurePa &&
    state.dynamicPressurePa <= LANDER_CONFIG.chuteMaxDynamicPressurePa * 0.85
  ) {
    state.chuteState = 'DEPLOYED';
  }
  // Keep parachute deployed until just above touchdown when powered flare has ample fuel
  if (state.chuteState === 'DEPLOYED' && alt < 6 && state.fuelKg > 150) {
    state.chuteState = 'CUT';
  }

  // Auto-deploy landing gear
  if (alt < Math.max(160, Math.min(450, state.parkingOrbitAltM * 0.2))) {
    state.gearDown = true;
  }

  // Gentle coast until within final descent envelope unless horizontal overshoot risk
  const brakeStartAlt = Math.max(450, Math.min(state.parkingOrbitAltM * 0.42, 18_000));
  if (state.isCoastPhase && alt > brakeStartAlt && Math.abs(state.eastM) > 1_200) {
    // Minimal attitude hold upright during coast
    state.pitchDeg *= Math.exp(-2.5 * dt);
    state.rollDeg *= Math.exp(-2.5 * dt);
    state.throttle = 0;
    return;
  }

  const availNetAccel = Math.max(0.05, maxAccel - gCurr);
  const safeSpeedFromHeight = Math.sqrt(2 * availNetAccel * 0.45 * Math.max(0, alt - 15));

  // Passive aerobraking + parachute coast in dense atmospheres (Earth/Titan) above terminal flare altitude,
  // or in thin atmospheres (Mars) while safely inside powered stopping envelope
  const denseChuteAtmo = state.atmo.canUseChute && state.atmo.rho0KgM3 >= 0.08;
  if (
    state.atmo.canUseChute &&
    ((denseChuteAtmo && alt > 150) ||
      (alt > 450 &&
        state.heatFluxWm2 < 45_000 &&
        Math.abs(state.vz) < Math.min(90, safeSpeedFromHeight * 0.72) &&
        Math.hypot(state.ve, state.vn) < Math.max(16, alt * 0.05)))
  ) {
    state.pitchDeg *= Math.exp(-3.5 * dt);
    state.rollDeg *= Math.exp(-3.5 * dt);
    state.throttle = 0;
    return;
  }

  // Target horizontal velocity guiding gently toward site (0, 0) then zeroing before touchdown
  const posTolM = 6;
  const kpPos = alt > 400 ? 0.045 : alt > 40 ? 0.085 : 0.02;
  const maxApproachSpeed = alt > 500 ? 60 : alt > 80 ? 18 : alt > 15 ? 4.5 : 0.35;
  const desiredVe = Math.abs(state.eastM) > posTolM && alt > 8 ? clamp(-state.eastM * kpPos, -maxApproachSpeed, maxApproachSpeed) : 0;
  const desiredVn = Math.abs(state.northM) > posTolM && alt > 8 ? clamp(-state.northM * kpPos, -maxApproachSpeed, maxApproachSpeed) : 0;

  const errVe = desiredVe - state.ve;
  const errVn = desiredVn - state.vn;

  // Desired lateral acceleration bounded so tilt stays within safe envelope near ground
  const maxTiltDeg = alt < 20 ? 3.5 : alt < 90 ? 15 : 40;
  const maxLatRad = (maxTiltDeg * Math.PI) / 180;
  const reqAx = clamp(errVe * 0.95, -maxAccel * Math.sin(maxLatRad), maxAccel * Math.sin(maxLatRad));
  const reqAy = clamp(errVn * 0.95, -maxAccel * Math.sin(maxLatRad), maxAccel * Math.sin(maxLatRad));

  // Desired vertical velocity profile: brisk suicide-burn descent to ~180m, smooth flare to < 1.2 m/s
  let desiredVz: number;
  if (alt > 180) {
    desiredVz = -clamp(safeSpeedFromHeight, 12, 220);
  } else if (alt > 12) {
    desiredVz = -clamp(1.1 + Math.sqrt(alt - 12) * 0.9, 1.1, 16);
  } else {
    desiredVz = state.lowEscapeWarning ? -0.65 : -clamp(0.75 + alt * 0.04, 0.75, 1.4);
  }

  const errVz = desiredVz - state.vz;
  const reqAz = gCurr + clamp(errVz * 2.2, -gCurr * 0.9, maxAccel);

  // Convert desired ENU acceleration vector (reqAx, reqAy, reqAz) into pitch/roll for yaw=0..360
  const yawRad = (state.yawDeg * Math.PI) / 180;
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const reqFwd = reqAy * cosY + reqAx * sinY;
  const reqSide = reqAx * cosY - reqAy * sinY;

  const targetPitch = clamp((Math.atan2(reqFwd, Math.max(0.05, reqAz)) * 180) / Math.PI, -maxTiltDeg, maxTiltDeg);
  const targetRoll = clamp((Math.atan2(reqSide, Math.max(0.05, reqAz)) * 180) / Math.PI, -maxTiltDeg, maxTiltDeg);

  const attRate = 1 - Math.exp(-6.5 * dt);
  state.pitchDeg += (targetPitch - state.pitchDeg) * attRate;
  state.rollDeg += (targetRoll - state.rollDeg) * attRate;

  const reqMag = Math.hypot(reqAx, reqAy, Math.max(0, reqAz));
  const rawThrottle = reqAz <= 0 && !state.lowEscapeWarning
    ? 0
    : clamp(reqMag / Math.max(1e-4, maxAccel), 0, 1);

  // On ultra-low gravity bodies close to ground, gently cut upward thrust once descending slowly
  if (state.lowEscapeWarning && alt < 35 && state.vz <= -0.35 && state.vz >= -1.2 && Math.hypot(state.ve, state.vn) < 0.6) {
    state.throttle = 0;
    state.pitchDeg *= 0.8;
    state.rollDeg *= 0.8;
  } else {
    state.throttle = rawThrottle;
  }
}

function resolveTouchdown(state: LanderState, desc: SurfaceBodyDescriptor): void {
  const vzAbs = Math.abs(state.vz);
  const vh = Math.hypot(state.ve, state.vn);
  const tilt = Math.hypot(state.pitchDeg, state.rollDeg);

  state.touchdownVzMs = vzAbs;
  state.touchdownVhMs = vh;
  state.throttle = 0;
  state.chuteState = 'CUT';

  // Liquid surfaces
  if (state.groundIsLiquid) {
    if (state.groundLiquidType === 'lava') {
      state.stage = 'CRASH';
      state.damagePct = 100;
      state.outcomeReason = 'DESTROYED IN MOLTEN LAVA';
      return;
    }
    if (state.groundLiquidType === 'methane') {
      if (vzAbs <= 5.5 && vh <= 3.5 && tilt <= 18) {
        state.stage = 'LANDED';
        state.ve = 0;
        state.vn = 0;
        state.vz = 0;
        state.pitchDeg = 0;
        state.rollDeg = 0;
        state.outcomeReason = 'FLOATING ON LIQUID METHANE SEA';
      } else {
        state.stage = 'CRASH';
        state.damagePct = 100;
        state.outcomeReason = `HYDROCARBON IMPACT CRASH (v=${vzAbs.toFixed(1)} m/s)`;
      }
      return;
    }
    // Water splashdown
    if (vzAbs <= 6.5 && vh <= 4.0 && tilt <= 20) {
      state.stage = 'LANDED';
      state.ve = 0;
      state.vn = 0;
      state.vz = 0;
      state.pitchDeg = 0;
      state.rollDeg = 0;
      state.outcomeReason = 'SURVIVABLE WATER SPLASHDOWN (FLOATING)';
    } else {
      state.stage = 'CRASH';
      state.damagePct = 100;
      state.outcomeReason = `HIGH-SPEED WATER IMPACT (v=${vzAbs.toFixed(1)} m/s)`;
    }
    return;
  }

  // Solid ground touchdown rules:
  // Safe: |vz| < 3 m/s, vh < 1.5 m/s, tilt < 10 deg, slope < 12 deg
  const safeSpeed = vzAbs < LANDER_CONFIG.maxSafeVzMs && vh < LANDER_CONFIG.maxSafeVhMs;
  const safeAttitude = tilt < LANDER_CONFIG.maxSafeTiltDeg;
  const safeSlope = state.groundSlopeDeg < LANDER_CONFIG.maxSafeSlopeDeg || state.assistMode === 'AUTO';
  const gearPenalty = state.gearDown ? 1.0 : 0.45;

  if (safeSpeed && safeAttitude && safeSlope && state.gearDown) {
    state.stage = 'LANDED';
    state.ve = 0;
    state.vn = 0;
    state.vz = 0;
    state.pitchDeg = 0;
    state.rollDeg = 0;
    state.outcomeReason = state.lowEscapeWarning
      ? 'ANCHORED TOUCHDOWN (LOW-G HARPOON LOCKED)'
      : `SOFT TOUCHDOWN ON ${desc.name.toUpperCase()}`;
    return;
  }

  if (
    vzAbs < LANDER_CONFIG.hardLandingVzMs * gearPenalty &&
    vh < LANDER_CONFIG.hardLandingVhMs &&
    tilt < 25
  ) {
    state.stage = 'HARD_LANDING';
    state.damagePct = Math.round(clamp((vzAbs / LANDER_CONFIG.hardLandingVzMs) * 75, 25, 85));
    state.ve = 0;
    state.vn = 0;
    state.vz = 0;
    state.pitchDeg = clamp(state.pitchDeg * 0.4, -12, 12);
    state.rollDeg = clamp(state.rollDeg * 0.4, -12, 12);
    state.outcomeReason = !state.gearDown
      ? 'HARD LANDING (GEAR RETRACTED — LEGS DAMAGED)'
      : `HARD LANDING (|vz|=${vzAbs.toFixed(1)} m/s, slope=${Math.round(state.groundSlopeDeg)}°)`;
    return;
  }

  state.stage = 'CRASH';
  state.damagePct = 100;
  state.crashAnimTimer = 0;
  state.crashAnimFrame = 0;
  state.outcomeReason = `CRASH IMPACT (|vz|=${vzAbs.toFixed(1)} m/s, vh=${vh.toFixed(1)} m/s)`;
}

function stepGasGiantDescent(state: LanderState, dt: number): void {
  state.elapsedSec += dt;
  const atmo = state.atmo;
  const zBelow1Bar = Math.max(0, -state.altAslM);

  // Adiabatic T(z) & P(z) profile [DERIVED]
  const g = state.surfaceGravityMs2;
  const lapseKperM = g / Math.max(2000, atmo.adiabaticCpJkgK);
  const tLocal = Math.max(55, atmo.tSurfK + lapseKperM * zBelow1Bar);
  const pRatio = Math.pow(tLocal / atmo.tSurfK, atmo.adiabaticCpJkgK / atmo.gasRSpecificJkgK);
  const pBar = state.altAslM > 0
    ? atmo.p0Bar * Math.exp(-state.altAslM / Math.max(10_000, atmo.scaleHeightM))
    : atmo.p0Bar * pRatio;

  state.localTempK = tLocal;
  state.localPressureBar = pBar;
  state.airDensityKgM3 = (pBar * 100_000) / (atmo.gasRSpecificJkgK * tLocal);
  state.crushDepthKm = zBelow1Bar / 1000;

  // Terminal descent speed balanced by parachute + atmospheric density
  const terminalSpeed = -Math.max(14, 78 / Math.sqrt(Math.max(0.15, state.airDensityKgM3)));
  state.vz += (terminalSpeed - state.vz) * Math.min(1, dt * 1.4);
  state.ve = 45 * Math.cos(state.elapsedSec * 0.08);
  state.vn = 12 * Math.sin(state.elapsedSec * 0.11);

  state.eastM += state.ve * dt;
  state.northM += state.vn * dt;
  state.altAslM += state.vz * dt;
  state.altRadarM = Math.max(0, state.altAslM + 350_000);

  if (pBar >= atmo.crushPressureBar) {
    state.stage = 'SIGNAL_LOST';
    const depthKm = Math.max(0, -state.altAslM / 1000);
    state.crushDepthKm = depthKm;
    state.outcomeReason = `SIGNAL LOST at ${Math.round(pBar)} bar, ${depthKm.toFixed(1)} km below the 1-bar level`;
  }
}
