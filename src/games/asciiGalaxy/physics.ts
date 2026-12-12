import { GALAXY_CONFIG, VGA } from './config';
import {
  AU_M,
  DAY_SEC,
  G_CONST,
  J2000_JD,
  JULIAN_YEAR_SEC,
  LY_M,
  SOLAR_MASS_KG,
} from './coordinates';
import type {
  MoonRecord,
  NBodyBodyState,
  NBodySimState,
  OrbitalElements,
  PlanetRecord,
  StarRecord,
} from './types';

/**
 * ============================================================================
 * ASCII GALAXY — ORBITAL MECHANICS, GALACTIC ROTATION & N-BODY SOLVER
 * ============================================================================
 */

export interface StateVector {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

const TWO_PI = Math.PI * 2;

export function wrapAngleRad(rad: number): number {
  let r = rad % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r;
}

/**
 * Solves Kepler's equation for elliptical (e < 1) or hyperbolic (e > 1) orbits
 * using Newton-Raphson with safe fallback clamping for extreme eccentricities.
 */
export function solveKeplerAnomaly(meanAnomalyRad: number, e: number): number {
  if (e < 1.0) {
    // Wrap M to [-pi, pi]
    let M = meanAnomalyRad % TWO_PI;
    if (M > Math.PI) M -= TWO_PI;
    if (M < -Math.PI) M += TWO_PI;

    let E = e < 0.8 ? M + e * Math.sin(M) : Math.PI * (M >= 0 ? 1 : -1);
    for (let iter = 0; iter < 16; iter++) {
      const f = E - e * Math.sin(E) - M;
      const fp = 1 - e * Math.cos(E);
      const dE = f / Math.max(1e-12, fp);
      E -= dE;
      if (Math.abs(dE) < 1e-11) break;
    }
    return E;
  } else {
    // Hyperbolic: M = e * sinh(H) - H
    const M = meanAnomalyRad;
    let H = M === 0 ? 0 : Math.sign(M) * Math.log((2 * Math.abs(M)) / e + 1.8);
    for (let iter = 0; iter < 20; iter++) {
      const s = Math.sinh(H);
      const c = Math.cosh(H);
      const f = e * s - H - M;
      const fp = e * c - 1;
      const dH = f / (Math.abs(fp) < 1e-12 ? 1e-12 : fp);
      H -= dH;
      if (Math.abs(dH) < 1e-11) break;
    }
    return H;
  }
}

/**
 * Computes 3D position (m) and velocity (m/s) in parent's ecliptic/reference frame
 * at `daysSinceJ2000`, supporting optional JPL secular rates per Julian century.
 */
export function computeOrbitalState(
  orbit: OrbitalElements,
  parentMassKg: number,
  daysSinceJ2000: number
): StateVector {
  const mu = G_CONST * Math.max(1, orbit.parentMassKg ?? parentMassKg);
  const jd = J2000_JD + daysSinceJ2000;
  const dtSec = (jd - orbit.epochJd) * DAY_SEC;
  const T = (jd - J2000_JD) / 36525.0; // Julian centuries since J2000

  let a = orbit.aM;
  let e = orbit.e;
  let inc = orbit.iRad;
  let om = orbit.omegaNodeRad;
  let arg = orbit.argPeriRad;
  let M = orbit.m0Rad;

  if (orbit.ratesPerCentury) {
    const r = orbit.ratesPerCentury;
    if (r.aM) a += r.aM * T;
    if (r.e) e = Math.max(0, Math.min(0.999999, e + r.e * T));
    if (r.iRad) inc += r.iRad * T;
    if (r.omegaNodeRad) om += r.omegaNodeRad * T;
    if (r.argPeriRad) arg += r.argPeriRad * T;
    if (r.lRad !== undefined) {
      // JPL table specifies L0 + Ldot*T; M = L - wbar where wbar = om + arg
      const l0 = orbit.m0Rad + orbit.omegaNodeRad + orbit.argPeriRad;
      const L = l0 + r.lRad * T;
      M = L - (om + arg);
    } else {
      const n = Math.sqrt(mu / Math.pow(Math.abs(a), 3));
      M += n * dtSec;
    }
  } else {
    const absA = Math.max(1, Math.abs(a));
    const n = Math.sqrt(mu / (absA * absA * absA));
    M += n * dtSec;
  }

  // Rotation matrix elements from perifocal (P, Q) to reference frame (X, Y, Z)
  const cosO = Math.cos(om);
  const sinO = Math.sin(om);
  const cosI = Math.cos(inc);
  const sinI = Math.sin(inc);
  const cosW = Math.cos(arg);
  const sinW = Math.sin(arg);

  const px = cosO * cosW - sinO * sinW * cosI;
  const py = sinO * cosW + cosO * sinW * cosI;
  const pz = sinW * sinI;

  const qx = -cosO * sinW - sinO * cosW * cosI;
  const qy = -sinO * sinW + cosO * cosW * cosI;
  const qz = cosW * sinI;

  if (e < 1.0) {
    const E = solveKeplerAnomaly(M, e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);
    const sqrt1e2 = Math.sqrt(Math.max(1e-12, 1 - e * e));

    const xOrb = a * (cosE - e);
    const yOrb = a * sqrt1e2 * sinE;
    const r = Math.max(1, a * (1 - e * cosE));
    const vFactor = Math.sqrt(mu * a) / r;
    const vxOrb = -vFactor * sinE;
    const vyOrb = vFactor * sqrt1e2 * cosE;

    return {
      x: px * xOrb + qx * yOrb,
      y: py * xOrb + qy * yOrb,
      z: pz * xOrb + qz * yOrb,
      vx: px * vxOrb + qx * vyOrb,
      vy: py * vxOrb + qy * vyOrb,
      vz: pz * vxOrb + qz * vyOrb,
    };
  } else {
    // Hyperbolic orbit: a < 0 convention -> use absA
    const absA = Math.max(1, Math.abs(a));
    const H = solveKeplerAnomaly(M, e);
    const coshH = Math.cosh(H);
    const sinhH = Math.sinh(H);
    const sqrte21 = Math.sqrt(Math.max(1e-12, e * e - 1));

    const xOrb = absA * (e - coshH);
    const yOrb = absA * sqrte21 * sinhH;
    const r = Math.max(1, absA * (e * coshH - 1));
    const vFactor = Math.sqrt(mu * absA) / r;
    const vxOrb = -vFactor * sinhH;
    const vyOrb = vFactor * sqrte21 * coshH;

    return {
      x: px * xOrb + qx * yOrb,
      y: py * xOrb + qy * yOrb,
      z: pz * xOrb + qz * yOrb,
      vx: px * vxOrb + qx * vyOrb,
      vy: py * vxOrb + qy * vyOrb,
      vz: pz * vxOrb + qz * vyOrb,
    };
  }
}

/**
 * Samples points along an orbit (in meters relative to parent) for dotted line drawing.
 */
export function sampleOrbitPoints(
  orbit: OrbitalElements,
  parentMassKg: number,
  daysSinceJ2000: number,
  segments = 72
): { x: number; y: number; z: number }[] {
  const jd = J2000_JD + daysSinceJ2000;
  const T = (jd - J2000_JD) / 36525.0;
  let a = orbit.aM;
  let e = orbit.e;
  let inc = orbit.iRad;
  let om = orbit.omegaNodeRad;
  let arg = orbit.argPeriRad;
  if (orbit.ratesPerCentury) {
    const r = orbit.ratesPerCentury;
    if (r.aM) a += r.aM * T;
    if (r.e) e = Math.max(0, Math.min(0.999999, e + r.e * T));
    if (r.iRad) inc += r.iRad * T;
    if (r.omegaNodeRad) om += r.omegaNodeRad * T;
    if (r.argPeriRad) arg += r.argPeriRad * T;
  }

  const cosO = Math.cos(om);
  const sinO = Math.sin(om);
  const cosI = Math.cos(inc);
  const sinI = Math.sin(inc);
  const cosW = Math.cos(arg);
  const sinW = Math.sin(arg);

  const px = cosO * cosW - sinO * sinW * cosI;
  const py = sinO * cosW + cosO * sinW * cosI;
  const pz = sinW * sinI;
  const qx = -cosO * sinW - sinO * cosW * cosI;
  const qy = -sinO * sinW + cosO * cosW * cosI;
  const qz = cosW * sinI;

  const pts: { x: number; y: number; z: number }[] = [];
  if (e < 1.0) {
    const sqrt1e2 = Math.sqrt(Math.max(1e-12, 1 - e * e));
    for (let i = 0; i <= segments; i++) {
      const E = (i / segments) * TWO_PI;
      const xOrb = a * (Math.cos(E) - e);
      const yOrb = a * sqrt1e2 * Math.sin(E);
      pts.push({
        x: px * xOrb + qx * yOrb,
        y: py * xOrb + qy * yOrb,
        z: pz * xOrb + qz * yOrb,
      });
    }
  } else {
    const absA = Math.max(1, Math.abs(a));
    const sqrte21 = Math.sqrt(Math.max(1e-12, e * e - 1));
    for (let i = 0; i <= segments; i++) {
      const H = -2.2 + (4.4 * i) / segments;
      const xOrb = absA * (e - Math.cosh(H));
      const yOrb = absA * sqrte21 * Math.sinh(H);
      pts.push({
        x: px * xOrb + qx * yOrb,
        y: py * xOrb + qy * yOrb,
        z: pz * xOrb + qz * yOrb,
      });
    }
  }
  void parentMassKg;
  return pts;
}

export function orbitalPeriodSeconds(aM: number, parentMassKg: number, childMassKg = 0): number {
  if (aM <= 0 || parentMassKg <= 0) return Infinity;
  const mu = G_CONST * (parentMassKg + childMassKg);
  return TWO_PI * Math.sqrt((aM * aM * aM) / mu);
}

/** Derived gravitational metrics */
export function computeGravityMetrics(
  massKg: number | null,
  radiusM: number | null,
  parentMassKg: number | null,
  parentRadiusM: number | null,
  semiMajorAxisM: number | null,
  eccentricity: number | null
): {
  surfaceGravityMs2: number | null;
  escapeVelocityMs: number | null;
  hillSphereM: number | null;
  rocheLimitM: number | null;
  meanOrbitalSpeedMs: number | null;
} {
  const surfaceGravityMs2 =
    massKg && radiusM && radiusM > 0 ? (G_CONST * massKg) / (radiusM * radiusM) : null;
  const escapeVelocityMs =
    massKg && radiusM && radiusM > 0 ? Math.sqrt((2 * G_CONST * massKg) / radiusM) : null;
  const hillSphereM =
    massKg && parentMassKg && parentMassKg > 0 && semiMajorAxisM && semiMajorAxisM > 0
      ? semiMajorAxisM *
        (1 - (eccentricity ?? 0)) *
        Math.cbrt(massKg / (3 * parentMassKg))
      : null;

  let rocheLimitM: number | null = null;
  if (massKg && radiusM && parentMassKg && parentRadiusM && radiusM > 0 && parentRadiusM > 0) {
    const rhoP = parentMassKg / ((4 / 3) * Math.PI * Math.pow(parentRadiusM, 3));
    const rhoS = massKg / ((4 / 3) * Math.PI * Math.pow(radiusM, 3));
    if (rhoS > 0) {
      rocheLimitM = 2.44 * parentRadiusM * Math.cbrt(rhoP / rhoS);
    }
  }

  const meanOrbitalSpeedMs =
    parentMassKg && semiMajorAxisM && semiMajorAxisM > 0
      ? Math.sqrt((G_CONST * parentMassKg) / semiMajorAxisM)
      : null;

  return {
    surfaceGravityMs2,
    escapeVelocityMs,
    hillSphereM,
    rocheLimitM,
    meanOrbitalSpeedMs,
  };
}

/**
 * Galactic flat rotation curve speed (km/s) at galactocentric cylindrical radius R (ly).
 */
export function galacticRotationSpeedKms(rLy: number): number {
  if (rLy <= 1) return 0;
  // Smooth rise in bulge/bar (~4 kly) to flat ~220 km/s
  const rScale = 3500;
  return GALAXY_CONFIG.sunOrbitalSpeedKms * (1 - Math.exp(-rLy / rScale)) * (1 + 0.04 * Math.exp(-Math.pow((rLy - 12000) / 8000, 2)));
}

/**
 * Evolves a star's galactocentric position at `daysSinceJ2000` using differential
 * galactic circular rotation + residual peculiar velocity.
 * At normal / short times (< 1000 yr), linear displacement dominates cleanly;
 * at Myr times, stars smoothly orbit the Galactic Centre!
 */
export function evolveGalacticStarPosition(
  star: StarRecord,
  daysSinceJ2000: number
): { xLy: number; yLy: number; zLy: number; vxKms: number; vyKms: number; vzKms: number } {
  if (star.isSgrAStar || star.isExtragalactic || Math.abs(daysSinceJ2000) < 1e-6) {
    return {
      xLy: star.xLy,
      yLy: star.yLy,
      zLy: star.zLy,
      vxKms: star.vxKms,
      vyKms: star.vyKms,
      vzKms: star.vzKms,
    };
  }

  const dtSec = daysSinceJ2000 * DAY_SEC;
  const rCyl = Math.hypot(star.xLy, star.yLy);
  if (rCyl < 10) {
    return {
      xLy: star.xLy + (star.vxKms * 1000 * dtSec) / LY_M,
      yLy: star.yLy + (star.vyKms * 1000 * dtSec) / LY_M,
      zLy: star.zLy + (star.vzKms * 1000 * dtSec) / LY_M,
      vxKms: star.vxKms,
      vyKms: star.vyKms,
      vzKms: star.vzKms,
    };
  }

  // Base circular rotation velocity at (xLy, yLy) (clockwise from +Z)
  const vCircKms = galacticRotationSpeedKms(rCyl);
  const ux = star.xLy / rCyl;
  const uy = star.yLy / rCyl;
  // Tangent unit vector for clockwise motion: (+uy, -ux)
  const tx = uy;
  const ty = -ux;
  const vCircX = vCircKms * tx;
  const vCircY = vCircKms * ty;

  // Residual peculiar velocity relative to circular rotation
  const vPecX = star.vxKms - vCircX;
  const vPecY = star.vyKms - vCircY;

  // Angular displacement around GC
  const omegaRadPerSec = -(vCircKms * 1000) / (rCyl * LY_M);
  const dTheta = omegaRadPerSec * dtSec;
  const cosT = Math.cos(dTheta);
  const sinT = Math.sin(dTheta);

  // Rotate radius vector + damped epicyclic drift
  const rx = star.xLy * cosT - star.yLy * sinT;
  const ry = star.xLy * sinT + star.yLy * cosT;

  // Add linear peculiar drift rotated into local frame (capped for multi-Gyr stability)
  const effectiveDriftSec = Math.max(-5e13, Math.min(5e13, dtSec));
  const xLy = rx + ((vPecX * cosT - vPecY * sinT) * 1000 * effectiveDriftSec) / LY_M;
  const yLy = ry + ((vPecX * sinT + vPecY * cosT) * 1000 * effectiveDriftSec) / LY_M;
  // Vertical harmonic oscillation across galactic plane (~60 Myr period)
  const zOscFreq = TWO_PI / (60e6 * JULIAN_YEAR_SEC);
  const zLy =
    star.zLy * Math.cos(zOscFreq * dtSec) +
    ((star.vzKms * 1000) / (zOscFreq * LY_M)) * Math.sin(zOscFreq * dtSec);

  const rNew = Math.hypot(xLy, yLy) || 1;
  const txNew = yLy / rNew;
  const tyNew = -xLy / rNew;

  return {
    xLy,
    yLy,
    zLy,
    vxKms: vCircKms * txNew + (vPecX * cosT - vPecY * sinT),
    vyKms: vCircKms * tyNew + (vPecX * sinT + vPecY * cosT),
    vzKms: star.vzKms * Math.cos(zOscFreq * dtSec),
  };
}

/**
 * Initializes a real gravitational N-body simulation (Velocity Verlet)
 * for the selected star system at `daysSinceJ2000`.
 */
export function initNBodySimulation(
  star: StarRecord,
  planets: PlanetRecord[],
  daysSinceJ2000: number
): NBodySimState {
  const starMass = star.massKg ?? SOLAR_MASS_KG;
  const bodies: NBodyBodyState[] = [
    {
      id: star.id,
      name: star.name,
      kind: 'star',
      massKg: starMass,
      radiusM: star.radiusM ?? 6.957e8,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      color: VGA.YELLOW,
      glyph: '*',
    },
  ];

  // Include planets (plus major moons if close, or keep planets for clean barycentric stability)
  for (const p of planets) {
    const pMass = p.massKg ?? 1e24;
    const sv = computeOrbitalState(p.orbit, starMass, daysSinceJ2000);
    bodies.push({
      id: p.id,
      name: p.name,
      kind: 'planet',
      massKg: pMass,
      radiusM: p.radiusM ?? 6e6,
      x: sv.x,
      y: sv.y,
      z: sv.z,
      vx: sv.vx,
      vy: sv.vy,
      vz: sv.vz,
      color: planetColor(p.kind),
      glyph: 'o',
    });
  }

  // Shift to zero total momentum (barycentric rest frame)
  let totalMass = 0;
  let px = 0;
  let py = 0;
  let pz = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const b of bodies) {
    totalMass += b.massKg;
    cx += b.massKg * b.x;
    cy += b.massKg * b.y;
    cz += b.massKg * b.z;
    px += b.massKg * b.vx;
    py += b.massKg * b.vy;
    pz += b.massKg * b.vz;
  }
  if (totalMass > 0) {
    for (const b of bodies) {
      b.x -= cx / totalMass;
      b.y -= cy / totalMass;
      b.z -= cz / totalMass;
      b.vx -= px / totalMass;
      b.vy -= py / totalMass;
      b.vz -= pz / totalMass;
    }
  }

  const E0 = computeNBodyTotalEnergy(bodies);
  return {
    active: true,
    starId: star.id,
    simTimeSec: daysSinceJ2000 * DAY_SEC,
    initialEnergyJ: E0,
    currentEnergyJ: E0,
    energyDriftRel: 0,
    stepCount: 0,
    bodies,
  };
}

export function computeNBodyTotalEnergy(bodies: NBodyBodyState[]): number {
  let ke = 0;
  let pe = 0;
  const n = bodies.length;
  for (let i = 0; i < n; i++) {
    const a = bodies[i]!;
    ke += 0.5 * a.massKg * (a.vx * a.vx + a.vy * a.vy + a.vz * a.vz);
    for (let j = i + 1; j < n; j++) {
      const b = bodies[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const r = Math.hypot(dx, dy, dz) + 1e3; // 1 km softening
      pe -= (G_CONST * a.massKg * b.massKg) / r;
    }
  }
  return ke + pe;
}

/**
 * Advances N-body state by `totalDtSec` using adaptive Velocity Verlet substeps.
 */
export function stepNBodySimulation(state: NBodySimState, totalDtSec: number): void {
  const bodies = state.bodies;
  const n = bodies.length;
  if (n < 2 || Math.abs(totalDtSec) < 1e-6) return;

  // Estimate fastest dynamical timescale for adaptive substep count
  let minPeriod = Infinity;
  const star = bodies[0]!;
  for (let i = 1; i < n; i++) {
    const b = bodies[i]!;
    const r = Math.hypot(b.x - star.x, b.y - star.y, b.z - star.z);
    const v = Math.hypot(b.vx - star.vx, b.vy - star.vy, b.vz - star.vz) + 1;
    const tDyn = (2 * Math.PI * r) / v;
    if (tDyn < minPeriod) minPeriod = tDyn;
  }

  // Aim for <= 1/120th of the fastest orbital period per substep, capped for real-time responsiveness
  const maxStep = Math.max(60, Math.min(86400 * 2, minPeriod / 120));
  const substeps = Math.max(1, Math.min(256, Math.ceil(Math.abs(totalDtSec) / maxStep)));
  const h = totalDtSec / substeps;

  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const az = new Float64Array(n);

  const computeAcc = (): void => {
    ax.fill(0);
    ay.fill(0);
    az.fill(0);
    for (let i = 0; i < n; i++) {
      const bi = bodies[i]!;
      for (let j = i + 1; j < n; j++) {
        const bj = bodies[j]!;
        const dx = bj.x - bi.x;
        const dy = bj.y - bi.y;
        const dz = bj.z - bi.z;
        const r2 = dx * dx + dy * dy + dz * dz + 1e6;
        const r = Math.sqrt(r2);
        const f = G_CONST / (r2 * r);
        const fi = f * bj.massKg;
        const fj = f * bi.massKg;
        ax[i] += dx * fi;
        ay[i] += dy * fi;
        az[i] += dz * fi;
        ax[j] -= dx * fj;
        ay[j] -= dy * fj;
        az[j] -= dz * fj;
      }
    }
  };

  computeAcc();

  for (let s = 0; s < substeps; s++) {
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      b.vx += 0.5 * h * ax[i]!;
      b.vy += 0.5 * h * ay[i]!;
      b.vz += 0.5 * h * az[i]!;
      b.x += h * b.vx;
      b.y += h * b.vy;
      b.z += h * b.vz;
    }
    computeAcc();
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      b.vx += 0.5 * h * ax[i]!;
      b.vy += 0.5 * h * ay[i]!;
      b.vz += 0.5 * h * az[i]!;
    }
  }

  state.simTimeSec += totalDtSec;
  state.stepCount += substeps;
  state.currentEnergyJ = computeNBodyTotalEnergy(bodies);
  state.energyDriftRel =
    state.initialEnergyJ !== 0
      ? Math.abs((state.currentEnergyJ - state.initialEnergyJ) / state.initialEnergyJ)
      : 0;
}

export function planetColor(kind: PlanetRecord['kind']): (typeof VGA)[keyof typeof VGA] {
  switch (kind) {
    case 'terrestrial':
      return VGA.LIGHT_GRAY;
    case 'super-Earth':
      return VGA.BROWN;
    case 'ocean':
      return VGA.BRIGHT_BLUE;
    case 'mini-Neptune':
    case 'ice giant':
      return VGA.BRIGHT_CYAN;
    case 'gas giant':
      return VGA.YELLOW;
    case 'hot Jupiter':
      return VGA.BROWN;
    case 'lava world':
      return VGA.BRIGHT_RED;
    case 'dwarf planet':
    case 'asteroid':
      return VGA.DARK_GRAY;
    case 'comet':
      return VGA.WHITE;
  }
}

export function moonPositionMeters(
  moon: MoonRecord,
  planetMassKg: number,
  daysSinceJ2000: number
): StateVector {
  return computeOrbitalState(moon.orbit, planetMassKg, daysSinceJ2000);
}

export function auToMeters(au: number): number {
  return au * AU_M;
}
