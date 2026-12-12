import type { CelestialBody } from './galaxy';
import type { Vec3d } from './mathUnits';

/**
 * ============================================================================
 * SECTION: KEPLERIAN "ON RAILS" ORBITS
 * Evaluates deterministic 3D orbital positions in meters around a parent body
 * using mean anomaly M, eccentric anomaly E (Newton-Raphson), and Euler angles.
 * ============================================================================
 */

export function solveEccentricAnomaly(meanAnomaly: number, eccentricity: number): number {
  const e = Math.min(0.95, Math.max(0, eccentricity));
  // Wrap meanAnomaly into [-PI, PI] for fast Newton-Raphson convergence
  let m = meanAnomaly % (Math.PI * 2);
  if (m > Math.PI) m -= Math.PI * 2;
  if (m < -Math.PI) m += Math.PI * 2;

  let E = e < 0.8 ? m : Math.sign(m) * Math.PI;
  for (let i = 0; i < 6; i++) {
    const f = E - e * Math.sin(E) - m;
    const fp = 1 - e * Math.cos(E);
    E -= f / Math.max(1e-6, fp);
  }
  return E;
}

/**
 * Computes local orbital offset (meters) of a body relative to its parent at simTimeSec.
 */
export function computeLocalOrbitOffset(
  body: CelestialBody,
  simTimeSec: number,
  out: Vec3d = { x: 0, y: 0, z: 0 }
): Vec3d {
  const o = body.orbit;
  if (!o || o.semiMajorAxisM <= 0 || o.periodSec <= 0) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }

  const meanMotion = (Math.PI * 2) / o.periodSec;
  const M = o.meanAnomaly0 + meanMotion * simTimeSec;
  const E = solveEccentricAnomaly(M, o.eccentricity);

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const bScale = Math.sqrt(Math.max(0, 1 - o.eccentricity * o.eccentricity));

  // Position in orbital plane (X toward periapsis, Z perpendicular in orbital plane)
  const ox = o.semiMajorAxisM * (cosE - o.eccentricity);
  const oz = o.semiMajorAxisM * bScale * sinE;

  // Rotate by argument of periapsis (w), inclination (i), and ascending node (Omega)
  const cosW = Math.cos(o.argPeriapsis);
  const sinW = Math.sin(o.argPeriapsis);
  const x1 = ox * cosW - oz * sinW;
  const z1 = ox * sinW + oz * cosW;

  const cosI = Math.cos(o.inclination);
  const sinI = Math.sin(o.inclination);
  const y2 = z1 * sinI;
  const z2 = z1 * cosI;

  const cosO = Math.cos(o.ascendingNode);
  const sinO = Math.sin(o.ascendingNode);
  out.x = x1 * cosO - z2 * sinO;
  out.y = y2;
  out.z = x1 * sinO + z2 * cosO;
  return out;
}

/**
 * Evaluates system-local positions (meters relative to system barycenter) for all bodies
 * in a star system (stars, planets, and nested moons).
 */
export function computeSystemBodyPositions(
  bodies: readonly CelestialBody[],
  simTimeSec: number
): Vec3d[] {
  const positions: Vec3d[] = new Array(bodies.length);
  const local: Vec3d = { x: 0, y: 0, z: 0 };

  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    computeLocalOrbitOffset(body, simTimeSec, local);
    if (body.parentIndex >= 0 && body.parentIndex < i) {
      const parent = positions[body.parentIndex];
      positions[i] = {
        x: parent.x + local.x,
        y: parent.y + local.y,
        z: parent.z + local.z,
      };
    } else {
      positions[i] = { x: local.x, y: local.y, z: local.z };
    }
  }
  return positions;
}

/**
 * Samples N points along a body's orbital ellipse in system-local coordinates for thin vector orbit lines.
 */
export function sampleOrbitArc(
  body: CelestialBody,
  parentPos: Vec3d,
  segments = 48
): Vec3d[] {
  const o = body.orbit;
  if (!o || o.semiMajorAxisM <= 0) return [];
  const pts: Vec3d[] = [];
  const cosW = Math.cos(o.argPeriapsis);
  const sinW = Math.sin(o.argPeriapsis);
  const cosI = Math.cos(o.inclination);
  const sinI = Math.sin(o.inclination);
  const cosO = Math.cos(o.ascendingNode);
  const sinO = Math.sin(o.ascendingNode);
  const bScale = Math.sqrt(Math.max(0, 1 - o.eccentricity * o.eccentricity));

  for (let s = 0; s <= segments; s++) {
    const E = (s / segments) * Math.PI * 2;
    const ox = o.semiMajorAxisM * (Math.cos(E) - o.eccentricity);
    const oz = o.semiMajorAxisM * bScale * Math.sin(E);

    const x1 = ox * cosW - oz * sinW;
    const z1 = ox * sinW + oz * cosW;
    const y2 = z1 * sinI;
    const z2 = z1 * cosI;

    pts.push({
      x: parentPos.x + (x1 * cosO - z2 * sinO),
      y: parentPos.y + y2,
      z: parentPos.z + (x1 * sinO + z2 * cosO),
    });
  }
  return pts;
}
