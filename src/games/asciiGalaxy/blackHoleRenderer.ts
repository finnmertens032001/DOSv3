import type { AsciiDepthBuffer } from './camera3d';
import type { AsciiCellBuffer } from './cellRenderer';
import { BLACK_HOLE_CONFIG, type MapDetailMode, VGA, type VgaColor } from './config';
import { lookupSubSample3x2Glyph, solveBlockCell3x2 } from './detailRenderer';

/**
 * ============================================================================
 * ASCII GALAXY — SCHWARZSCHILD BLACK HOLE GEODESIC RAY-TRACER & RENDERER
 *
 * Pure ASCII/CP437 renderer on AsciiCellBuffer + exact 16-color VGA palette.
 * Integrates null geodesics in the Schwarzschild metric (u'' + u = 1.5 * u^2,
 * u = Rs/r) using RK4 in phi, yielding the exact photon capture shadow
 * (~2.598 Rs radius / ~5.2 Rs diameter), primary + lensed secondary accretion
 * disc arches, thin white photon ring (3+ crossings), Doppler D^3 beaming,
 * gravitational redshift, lensed background star arcs / Einstein ring, and
 * optional [K] relativistic polar jets.
 * ============================================================================
 */

const DENSITY_RAMP = ' .:-=+*#%@';
const DEG_TO_RAD = Math.PI / 180;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BhDiscHit {
  rRs: number; // Radius in Rs
  thetaRad: number; // Azimuth in BH equatorial plane
  dopplerD: number; // Relativistic Doppler factor D
  gravRedshift: number; // sqrt(1 - Rs/r)
}

export interface BhRayResult {
  captured: boolean;
  hitCount: number;
  // Packed up to 3 disc crossings
  r0: number;
  th0: number;
  d0: number;
  g0: number;
  r1: number;
  th1: number;
  d1: number;
  g1: number;
  r2: number;
  th2: number;
  d2: number;
  g2: number;
  // Escaped outgoing unit direction (world frame) for background star lensing
  outX: number;
  outY: number;
  outZ: number;
  bRs: number; // Impact parameter in Rs
}

export interface BhGeodesicRequest {
  key: string;
  cols: number;
  rows: number;
  step: number; // 1 = full-res, 2 = half-res
  centerCol: number;
  centerRow: number;
  viewSpanRs: number;
  cellAspect: number;
  is3D: boolean;
  perspective: boolean;
  focalCells: number;
  inclinationDeg: number;
  basisR: Vec3;
  basisU: Vec3;
  basisE: Vec3;
  discInnerRs: number;
  discOuterRs: number;
}

export interface BhGeodesicPatch {
  key: string;
  cols: number;
  rows: number;
  step: number;
  gridCols: number;
  gridRows: number;
  centerCol: number;
  centerRow: number;
  viewSpanRs: number;
  // Flat typed buffers (length = gridCols * gridRows)
  captured: Uint8Array;
  hitCount: Uint8Array;
  hitR: Float32Array; // stride 3
  hitTh: Float32Array; // stride 3
  hitDoppler: Float32Array; // stride 3
  hitGrav: Float32Array; // stride 3
  outDir: Float32Array; // stride 3
  bRs: Float32Array;
  poleWorld: Vec3;
  camR: Vec3;
  camU: Vec3;
  camE: Vec3;
  cachedBgKey?: string;
  cachedBgScore?: Float32Array;
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Computes the black hole pole unit normal P_bh and orthonormal equatorial axes (Du, Dv).
 * When 3D is off (top-down view), camera looks strictly along the BH pole.
 * When 3D is on, P_bh is tilted by `inclinationDeg` from +Z and observed from (R, U, E).
 */
export function buildBlackHoleAxes(
  inclinationDeg: number,
  is3D: boolean,
  basisR: Vec3,
  basisU: Vec3,
  basisE: Vec3
): {
  pole: Vec3;
  du: Vec3;
  dv: Vec3;
  camR: Vec3;
  camU: Vec3;
  camE: Vec3;
} {
  if (!is3D) {
    const pole: Vec3 = { x: 0, y: 0, z: 1 };
    return {
      pole,
      du: { x: 1, y: 0, z: 0 },
      dv: { x: 0, y: 1, z: 0 },
      camR: { x: 1, y: 0, z: 0 },
      camU: { x: 0, y: -1, z: 0 },
      camE: { x: 0, y: 0, z: 1 },
    };
  }

  const incl = clamp(inclinationDeg, 0, 90) * DEG_TO_RAD;
  const sinI = Math.sin(incl);
  const cosI = Math.cos(incl);
  // Tilted BH pole in world coordinates: at default yaw=0, pitch=90 (E=(0,0,1)),
  // angle between camera E and BH pole equals inclinationDeg (75 deg default).
  const pole: Vec3 = { x: 0, y: -sinI, z: cosI };
  const du: Vec3 = { x: 1, y: 0, z: 0 };
  const dv: Vec3 = { x: 0, y: cosI, z: sinI }; // pole x du = dv

  return {
    pole,
    du,
    dv,
    camR: basisR,
    camU: basisU,
    camE: basisE,
  };
}

/**
 * Integrates one Schwarzschild null geodesic using 4th-order Runge-Kutta on:
 *   u'' + u = 1.5 * u^2,   where u = Rs / r
 *
 * Returns whether the ray falls inside the event horizon (r <= Rs), up to 3
 * equatorial accretion-disc plane crossings within [discInnerRs, discOuterRs],
 * and the asymptotic deflected outgoing unit direction on escape.
 */
export function integrateSchwarzschildRay(
  pos0: Vec3,
  dir0: Vec3,
  pole: Vec3,
  discDu: Vec3,
  discDv: Vec3,
  discInnerRs: number,
  discOuterRs: number,
  dPhi: number = BLACK_HOLE_CONFIG.rk4StepRad,
  maxSteps: number = BLACK_HOLE_CONFIG.maxIntegrationSteps,
  escapeRadiusRs: number = BLACK_HOLE_CONFIG.rayEscapeRadiusRs
): BhRayResult {
  const r0 = Math.hypot(pos0.x, pos0.y, pos0.z);
  if (r0 <= 1.0001) {
    return {
      captured: true,
      hitCount: 0,
      r0: 0, th0: 0, d0: 1, g0: 1,
      r1: 0, th1: 0, d1: 1, g1: 1,
      r2: 0, th2: 0, d2: 1, g2: 1,
      outX: dir0.x, outY: dir0.y, outZ: dir0.z,
      bRs: 0,
    };
  }

  const e1x = pos0.x / r0;
  const e1y = pos0.y / r0;
  const e1z = pos0.z / r0;

  const dDotE1 = dir0.x * e1x + dir0.y * e1y + dir0.z * e1z;
  let e2x = dir0.x - dDotE1 * e1x;
  let e2y = dir0.y - dDotE1 * e1y;
  let e2z = dir0.z - dDotE1 * e1z;
  const tLen = Math.hypot(e2x, e2y, e2z);

  // Purely radial plunge into the black hole (b ~ 0)
  if (tLen < 1e-9) {
    return {
      captured: true,
      hitCount: 0,
      r0: 0, th0: 0, d0: 1, g0: 1,
      r1: 0, th1: 0, d1: 1, g1: 1,
      r2: 0, th2: 0, d2: 1, g2: 1,
      outX: dir0.x, outY: dir0.y, outZ: dir0.z,
      bRs: 0,
    };
  }

  e2x /= tLen;
  e2y /= tLen;
  e2z /= tLen;

  const bRs = r0 * tLen;
  const uStart = 1 / r0;
  let u = uStart;
  let du = -(dDotE1 / tLen) * uStart;

  const uEscape = 1 / Math.max(escapeRadiusRs, r0 + 5);

  // Projection of BH pole onto scattering plane (e1, e2)
  const p1 = pole.x * e1x + pole.y * e1y + pole.z * e1z;
  const p2 = pole.x * e2x + pole.y * e2y + pole.z * e2z;
  const pPlaneMag = Math.hypot(p1, p2);

  // Fast rotation increment cos(dPhi), sin(dPhi)
  const ch = Math.cos(dPhi);
  const sh = Math.sin(dPhi);
  const halfStep = 0.5 * dPhi;
  const sixthStep = dPhi / 6;

  let cosPhi = 1;
  let sinPhi = 0;
  let qPrev = p1;

  let hitCount = 0;
  let hr0 = 0, hth0 = 0, hd0 = 1, hg0 = 1;
  let hr1 = 0, hth1 = 0, hd1 = 1, hg1 = 1;
  let hr2 = 0, hth2 = 0, hd2 = 1, hg2 = 1;

  let captured = false;

  const effectiveMaxSteps = bRs < 3.4 ? Math.max(maxSteps, 1200) : maxSteps;

  for (let step = 0; step < effectiveMaxSteps; step++) {
    // RK4 step for u'' = 1.5*u^2 - u
    const k1u = du;
    const k1v = 1.5 * u * u - u;

    const u2 = u + halfStep * k1u;
    const v2 = du + halfStep * k1v;
    const k2u = v2;
    const k2v = 1.5 * u2 * u2 - u2;

    const u3 = u + halfStep * k2u;
    const v3 = du + halfStep * k2v;
    const k3u = v3;
    const k3v = 1.5 * u3 * u3 - u3;

    const u4 = u + dPhi * k3u;
    const v4 = du + dPhi * k3v;
    const k4u = v4;
    const k4v = 1.5 * u4 * u4 - u4;

    const uNext = u + sixthStep * (k1u + 2 * k2u + 2 * k3u + k4u);
    const duNext = du + sixthStep * (k1v + 2 * k2v + 2 * k3v + k4v);

    const cosNext = cosPhi * ch - sinPhi * sh;
    const sinNext = sinPhi * ch + cosPhi * sh;

    // Check equatorial disc plane crossing q(phi) = p1*cos(phi) + p2*sin(phi)
    if (pPlaneMag > 1e-6 && hitCount < BLACK_HOLE_CONFIG.maxDiscCrossings) {
      const qNext = p1 * cosNext + p2 * sinNext;
      if ((qPrev > 0 && qNext <= 0) || (qPrev < 0 && qNext >= 0)) {
        const denom = Math.abs(qPrev) + Math.abs(qNext);
        const frac = denom > 1e-12 ? Math.abs(qPrev) / denom : 0.5;
        const uHit = u + frac * (uNext - u);
        if (uHit > 1e-5 && uHit < 0.999) {
          const rHit = 1 / uHit;
          if (rHit >= discInnerRs && rHit <= discOuterRs) {
            const duHit = du + frac * (duNext - du);
            const cHit = cosPhi + frac * (cosNext - cosPhi);
            const sHit = sinPhi + frac * (sinNext - sinPhi);

            // Unit position in world frame
            let hx = cHit * e1x + sHit * e2x;
            let hy = cHit * e1y + sHit * e2y;
            let hz = cHit * e1z + sHit * e2z;
            // Project cleanly onto disc plane
            const hDotP = hx * pole.x + hy * pole.y + hz * pole.z;
            hx -= hDotP * pole.x;
            hy -= hDotP * pole.y;
            hz -= hDotP * pole.z;
            const hLen = Math.hypot(hx, hy, hz) || 1;
            hx /= hLen;
            hy /= hLen;
            hz /= hLen;

            const duProj = hx * discDu.x + hy * discDu.y + hz * discDu.z;
            const dvProj = hx * discDv.x + hy * discDv.y + hz * discDv.z;
            const thetaRad = Math.atan2(dvProj, duProj);

            // Prograde Keplerian orbital direction: v_dir = pole x r_hat
            const vx = pole.y * hz - pole.z * hy;
            const vy = pole.z * hx - pole.x * hz;
            const vz = pole.x * hy - pole.y * hx;

            // Photon propagation direction from disc toward camera = -d_ray
            const rxHat = hx;
            const ryHat = hy;
            const rzHat = hz;
            const pxHat = -sHit * e1x + cHit * e2x;
            const pyHat = -sHit * e1y + cHit * e2y;
            const pzHat = -sHit * e1z + cHit * e2z;
            let toObsX = duHit * rxHat - uHit * pxHat;
            let toObsY = duHit * ryHat - uHit * pyHat;
            let toObsZ = duHit * rzHat - uHit * pzHat;
            const toObsLen = Math.hypot(toObsX, toObsY, toObsZ) || 1;
            toObsX /= toObsLen;
            toObsY /= toObsLen;
            toObsZ /= toObsLen;

            const cosAlpha = clamp(vx * toObsX + vy * toObsY + vz * toObsZ, -1, 1);
            // Relativistic orbital beta(r) = sqrt(0.5 / (r - 1)) at ISCO=3 -> 0.50c
            const beta = Math.min(0.62, Math.sqrt(0.5 / Math.max(1.2, rHit - 1)));
            const gamma = 1 / Math.sqrt(1 - beta * beta);
            const dopplerD = 1 / (gamma * Math.max(0.25, 1 - beta * cosAlpha));
            const gravRedshift = Math.sqrt(Math.max(0.05, 1 - 1 / rHit));

            if (hitCount === 0) {
              hr0 = rHit; hth0 = thetaRad; hd0 = dopplerD; hg0 = gravRedshift;
            } else if (hitCount === 1) {
              hr1 = rHit; hth1 = thetaRad; hd1 = dopplerD; hg1 = gravRedshift;
            } else {
              hr2 = rHit; hth2 = thetaRad; hd2 = dopplerD; hg2 = gravRedshift;
            }
            hitCount++;
          }
        }
      }
      qPrev = qNext;
    }

    u = uNext;
    du = duNext;
    cosPhi = cosNext;
    sinPhi = sinNext;

    // Event horizon capture (r <= Rs -> u >= 1)
    if (u >= 1.0) {
      captured = true;
      break;
    }

    // Escaped far field while moving outward (du < 0)
    if (u <= uEscape && du < 0) {
      break;
    }
  }

  // Outgoing asymptotic ray unit vector in world space: normalize(-du * r_hat + u * phi_hat)
  const rHatX = cosPhi * e1x + sinPhi * e2x;
  const rHatY = cosPhi * e1y + sinPhi * e2y;
  const rHatZ = cosPhi * e1z + sinPhi * e2z;
  const phiHatX = -sinPhi * e1x + cosPhi * e2x;
  const phiHatY = -sinPhi * e1y + cosPhi * e2y;
  const phiHatZ = -sinPhi * e1z + cosPhi * e2z;

  let ox = -du * rHatX + u * phiHatX;
  let oy = -du * rHatY + u * phiHatY;
  let oz = -du * rHatZ + u * phiHatZ;
  const oLen = Math.hypot(ox, oy, oz) || 1;
  ox /= oLen;
  oy /= oLen;
  oz /= oLen;

  return {
    captured,
    hitCount,
    r0: hr0, th0: hth0, d0: hd0, g0: hg0,
    r1: hr1, th1: hth1, d1: hd1, g1: hg1,
    r2: hr2, th2: hth2, d2: hd2, g2: hg2,
    outX: ox,
    outY: oy,
    outZ: oz,
    bRs,
  };
}

/**
 * Traces the full viewport grid (or 2x2 half-res grid) of Schwarzschild rays.
 * Runs inside blackHoleWorker.ts off-thread, or synchronously as a fallback.
 */
export function traceBlackHolePatch(req: BhGeodesicRequest): BhGeodesicPatch {
  const step = Math.max(1, req.step);
  const gridCols = Math.ceil(req.cols / step);
  const gridRows = Math.ceil(req.rows / step);
  const total = gridCols * gridRows;

  const captured = new Uint8Array(total);
  const hitCount = new Uint8Array(total);
  const hitR = new Float32Array(total * 3);
  const hitTh = new Float32Array(total * 3);
  const hitDoppler = new Float32Array(total * 3);
  const hitGrav = new Float32Array(total * 3);
  const outDir = new Float32Array(total * 3);
  const bRs = new Float32Array(total);

  const axes = buildBlackHoleAxes(
    req.inclinationDeg,
    req.is3D,
    req.basisR,
    req.basisU,
    req.basisE
  );

  const rsPerCol = req.viewSpanRs / Math.max(1, req.cols);
  const startRadiusRs = Math.max(BLACK_HOLE_CONFIG.rayStartRadiusRs, req.viewSpanRs * 1.15);
  const escapeRadiusRs = Math.max(BLACK_HOLE_CONFIG.rayEscapeRadiusRs, startRadiusRs + 12);

  for (let gr = 0; gr < gridRows; gr++) {
    const row = gr * step + (step > 1 ? 0.5 : 0);
    const dyCells = req.centerRow - row;
    const yOffRs = dyCells * req.cellAspect * rsPerCol;

    for (let gc = 0; gc < gridCols; gc++) {
      const col = gc * step + (step > 1 ? 0.5 : 0);
      const dxCells = col - req.centerCol;
      const xOffRs = dxCells * rsPerCol;

      let pos0: Vec3;
      let dir0: Vec3;
      if (req.is3D && req.perspective) {
        // Perspective rays diverging from camera eye at distance (focalCells * rsPerCol)
        // clamped onto the safe asymptotic sphere `startRadiusRs`
        const fRs = Math.max(startRadiusRs, req.focalCells * rsPerCol);
        const camX = fRs * axes.camE.x;
        const camY = fRs * axes.camE.y;
        const camZ = fRs * axes.camE.z;

        const aimX = xOffRs * axes.camR.x + yOffRs * axes.camU.x;
        const aimY = xOffRs * axes.camR.y + yOffRs * axes.camU.y;
        const aimZ = xOffRs * axes.camR.z + yOffRs * axes.camU.z;

        let dx = aimX - camX;
        let dy = aimY - camY;
        let dz = aimZ - camZ;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;
        dir0 = { x: dx, y: dy, z: dz };
        // Place ray origin at `startRadiusRs` along backward camera direction from target plane
        pos0 = {
          x: aimX - startRadiusRs * dx,
          y: aimY - startRadiusRs * dy,
          z: aimZ - startRadiusRs * dz,
        };
      } else {
        pos0 = {
          x: startRadiusRs * axes.camE.x + xOffRs * axes.camR.x + yOffRs * axes.camU.x,
          y: startRadiusRs * axes.camE.y + xOffRs * axes.camR.y + yOffRs * axes.camU.y,
          z: startRadiusRs * axes.camE.z + xOffRs * axes.camR.z + yOffRs * axes.camU.z,
        };
        dir0 = {
          x: -axes.camE.x,
          y: -axes.camE.y,
          z: -axes.camE.z,
        };
      }

      const idx = gr * gridCols + gc;
      const res = integrateSchwarzschildRay(
        pos0,
        dir0,
        axes.pole,
        axes.du,
        axes.dv,
        req.discInnerRs,
        req.discOuterRs,
        BLACK_HOLE_CONFIG.rk4StepRad,
        BLACK_HOLE_CONFIG.maxIntegrationSteps,
        escapeRadiusRs
      );

      captured[idx] = res.captured ? 1 : 0;
      hitCount[idx] = res.hitCount;
      bRs[idx] = res.bRs;

      const idx3 = idx * 3;
      hitR[idx3] = res.r0; hitR[idx3 + 1] = res.r1; hitR[idx3 + 2] = res.r2;
      hitTh[idx3] = res.th0; hitTh[idx3 + 1] = res.th1; hitTh[idx3 + 2] = res.th2;
      hitDoppler[idx3] = res.d0; hitDoppler[idx3 + 1] = res.d1; hitDoppler[idx3 + 2] = res.d2;
      hitGrav[idx3] = res.g0; hitGrav[idx3 + 1] = res.g1; hitGrav[idx3 + 2] = res.g2;
      outDir[idx3] = res.outX; outDir[idx3 + 1] = res.outY; outDir[idx3 + 2] = res.outZ;
    }
  }

  return {
    key: req.key,
    cols: req.cols,
    rows: req.rows,
    step,
    gridCols,
    gridRows,
    centerCol: req.centerCol,
    centerRow: req.centerRow,
    viewSpanRs: req.viewSpanRs,
    captured,
    hitCount,
    hitR,
    hitTh,
    hitDoppler,
    hitGrav,
    outDir,
    bRs,
    poleWorld: axes.pole,
    camR: axes.camR,
    camU: axes.camU,
    camE: axes.camE,
  };
}

// ============================================================================
// DETERMINISTIC CELESTIAL BACKGROUND STARFIELD (FOR GRAVITATIONAL LENSING)
// ============================================================================

interface BgStar {
  x: number;
  y: number;
  z: number;
  bright: number;
}

const BG_STARS_CACHE = new Map<string, BgStar[]>();

function getBackgroundStars(bhId: string, camE: Vec3, includeOpticalAxisSource: boolean): BgStar[] {
  const key = `${bhId}:${includeOpticalAxisSource ? Math.round(camE.x * 20) + ',' + Math.round(camE.y * 20) + ',' + Math.round(camE.z * 20) : 'world'}`;
  // For performance & deterministic stability across camera rotations, use a fixed world star sphere
  // plus one guaranteed aligned distant star along -camE on unfed/SgrA* tests when optical-axis Einstein ring is desired.
  const fixedKey = `world:${bhId}`;
  let base = BG_STARS_CACHE.get(fixedKey);
  if (!base) {
    base = [];
    let h = 2166136261 >>> 0;
    for (let i = 0; i < bhId.length; i++) {
      h ^= bhId.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const nextRand = () => {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      return (h >>> 0) / 4294967296;
    };
    for (let i = 0; i < 140; i++) {
      const z = nextRand() * 2 - 1;
      const phi = nextRand() * Math.PI * 2;
      const rxy = Math.sqrt(Math.max(0, 1 - z * z));
      base.push({
        x: rxy * Math.cos(phi),
        y: rxy * Math.sin(phi),
        z,
        bright: 0.45 + nextRand() * 0.55,
      });
    }
    // Add one guaranteed nearly-behind star for top-down (-Z) pole views
    base.push({ x: 0.014, y: 0.011, z: -0.99984, bright: 0.92 });
    BG_STARS_CACHE.set(fixedKey, base);
  }
  void key;
  if (!includeOpticalAxisSource) return base;
  // Also ensure a subtle distant background star lies nearly aligned behind the BH (-camE)
  // so an Einstein ring / lensed arc is observable around dormant BHs from any angle.
  let ax = -camE.x + 0.005;
  let ay = -camE.y + 0.004;
  let az = -camE.z - 0.003;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  return [
    ...base,
    { x: ax, y: ay, z: az, bright: 0.72 },
  ];
}

// ============================================================================
// ACCRETION DISC & RENDERER INTO ASCII CELL BUFFER
// ============================================================================

export interface BlackHoleRenderParams {
  bhId: string;
  cols: number;
  rows: number;
  originCol?: number;
  originRow?: number;
  centerCol: number;
  centerRow: number;
  viewSpanRs: number;
  cellAspect: number;
  is3D: boolean;
  perspective: boolean;
  focalCells: number;
  yawDeg: number;
  pitchDeg: number;
  basisR: Vec3;
  basisU: Vec3;
  basisE: Vec3;
  inclinationDeg: number;
  hasAccretionDisc: boolean;
  showJets: boolean;
  flatColorMode: boolean;
  discPhaseRad: number;
  discSteadyBlend: number; // 0 = full rotating turbulence, 1 = steady radial profile
  isInteracting: boolean; // True while actively dragging camera -> use half-res
  timeSinceInteractionSec: number;
  depthBuf?: { db: AsciiDepthBuffer; baseDepth: number; unitsPerRs: number };
  detailMode?: MapDetailMode;
  visibilityBoost?: number;
}

/**
 * Smooth, non-striped polar spiral turbulence in (ln r, theta) so inner radii shear faster.
 */
function sampleSmoothPolarTurbulence(
  rRs: number,
  thetaRad: number,
  discPhaseRad: number,
  discInnerRs: number,
  steadyBlend: number
): number {
  if (steadyBlend >= 0.999) return 1.0;
  const uLogR = Math.log(Math.max(1.01, rRs / discInnerRs)) * 2.4;
  // Keplerian differential angular speed omega ~ r^-1.5
  const omegaRel = Math.pow(discInnerRs / Math.max(discInnerRs, rRs), 1.5);
  const ph = thetaRad - discPhaseRad * omegaRel;

  const wave =
    0.45 * Math.cos(2 * ph - 2.1 * uLogR) +
    0.32 * Math.cos(3 * ph - 3.0 * uLogR + 1.2) +
    0.23 * Math.cos(ph - 1.15 * uLogR + 2.4);

  const turb = 0.84 + 0.24 * wave; // smooth range ~ [0.60, 1.08]
  return turb * (1 - steadyBlend) + 1.0 * steadyBlend;
}

/**
 * Maps normalized brightness in [0..1] onto the 4-entry disc palette:
 *   WHITE (#FFFFFF) -> YELLOW (#FFFF55) -> BROWN (#AA5500) -> RED (#AA0000)
 */
function mapDiscColor(brightness: number, flatColorMode: boolean): VgaColor {
  if (flatColorMode) {
    return brightness > 0.35 ? VGA.WHITE : VGA.LIGHT_GRAY;
  }
  const pal = BLACK_HOLE_CONFIG.discPalette;
  if (brightness >= 0.72) return pal[0]!; // WHITE
  if (brightness >= 0.44) return pal[1]!; // YELLOW
  if (brightness >= 0.20) return pal[2]!; // BROWN (#AA5500 orange/brown)
  return pal[3]!; // RED (#AA0000)
}

function glyphFromBrightness(brightness: number): string {
  const b = clamp(brightness, 0.06, 1.0);
  const idx = Math.max(1, Math.min(DENSITY_RAMP.length - 1, Math.round(b * (DENSITY_RAMP.length - 1))));
  return DENSITY_RAMP[idx]!;
}

/**
 * Evaluates disc brightness & color at one ray cell from its accumulated crossings.
 */
function shadeDiscFromHits(
  patch: BhGeodesicPatch,
  gridIdx: number,
  hasAccretionDisc: boolean,
  discPhaseRad: number,
  discSteadyBlend: number,
  flatColorMode: boolean
): { visible: boolean; ch: string; fg: VgaColor; intensity: number; isPhotonRing: boolean } {
  if (!hasAccretionDisc) {
    return { visible: false, ch: ' ', fg: VGA.BLACK, intensity: 0, isPhotonRing: false };
  }
  const count = patch.hitCount[gridIdx]!;
  if (count === 0) {
    return { visible: false, ch: ' ', fg: VGA.BLACK, intensity: 0, isPhotonRing: false };
  }

  const rIn = BLACK_HOLE_CONFIG.discInnerRs;
  const rOut = BLACK_HOLE_CONFIG.discOuterRs;
  const baseIdx = gridIdx * 3;

  // 3rd+ crossing = thin crisp photon ring near shadow edge in brightest white glyph
  if (count >= 3) {
    return {
      visible: true,
      ch: '@',
      fg: VGA.WHITE,
      intensity: 1.0,
      isPhotonRing: true,
    };
  }

  let totalIntensity = 0;
  let maxColorMetric = 0;

  for (let h = 0; h < count; h++) {
    const rRs = patch.hitR[baseIdx + h]!;
    const th = patch.hitTh[baseIdx + h]!;
    const dopplerD = patch.hitDoppler[baseIdx + h]!;
    const gravRed = patch.hitGrav[baseIdx + h]!;

    // Radial r^-3 falloff (normalized to ISCO rIn = 3 Rs) with smooth inner/outer roll-off
    const radialFlux = Math.pow(rIn / Math.max(rIn, rRs), 2.4);
    const innerTaper = clamp((rRs - rIn) / 0.45 + 0.35, 0.35, 1.0);
    const outerTaper = clamp((rOut - rRs) / 3.2, 0.0, 1.0);

    // Doppler beaming ~ D^3 and gravitational redshift dimming toward ISCO
    const beaming = clamp(Math.pow(dopplerD, 3.0), 0.14, 3.6);
    const gravDim = Math.pow(gravRed, 1.2);
    const turb = sampleSmoothPolarTurbulence(rRs, th, discPhaseRad, rIn, discSteadyBlend);

    // Secondary lensed crossing is slightly attenuated relative to primary front crossing
    const orderAtten = h === 0 ? 1.0 : 0.85;
    const hitBrightness = radialFlux * innerTaper * outerTaper * beaming * gravDim * turb * orderAtten;

    totalIntensity += hitBrightness;
    // Color temperature combines r^-3/4 profile with Doppler shift
    const colorMetric = radialFlux * 0.65 * Math.pow(dopplerD, 1.35) * gravDim * outerTaper;
    if (colorMetric > maxColorMetric) maxColorMetric = colorMetric;
  }

  if (totalIntensity < 0.045) {
    return { visible: false, ch: ' ', fg: VGA.BLACK, intensity: 0, isPhotonRing: false };
  }

  // Tone-compress smoothly into [0..1]
  const normBrightness = 1 - Math.exp(-totalIntensity * 1.35);
  const colorScore = 1 - Math.exp(-maxColorMetric * 1.75);

  return {
    visible: true,
    ch: glyphFromBrightness(normBrightness),
    fg: mapDiscColor(colorScore, flatColorMode),
    intensity: normBrightness,
    isPhotonRing: false,
  };
}

/**
 * Worker-backed LRU cache for Schwarzschild geodesic geometry patches.
 */
export class BlackHoleRenderCache {
  private cache = new Map<string, BhGeodesicPatch>();
  private inFlight = new Set<string>();
  private lastCompleted: BhGeodesicPatch | null = null;
  private readyDirty = false;
  private worker: Worker | null = null;
  private lastResultTsMs = 0;
  public lastTemplateCacheHit = false;
  private readonly maxEntries = 36;

  constructor() {
    this.initWorker();
  }

  public ensureWorker(): void {
    if (!this.worker) {
      this.initWorker();
    }
  }

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public get lastResultAgeSec(): number | null {
    return this.lastResultTsMs > 0 ? (Date.now() - this.lastResultTsMs) / 1000 : null;
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./blackHoleWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<BhGeodesicPatch>) => {
        const patch = ev.data;
        if (!patch || !patch.key) return;
        this.inFlight.delete(patch.key);
        this.store(patch);
        this.lastCompleted = patch;
        this.lastResultTsMs = Date.now();
        this.readyDirty = true;
      };
      this.worker.onerror = () => {
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }

  private store(patch: BhGeodesicPatch): void {
    if (this.cache.has(patch.key)) {
      this.cache.delete(patch.key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(patch.key, patch);
  }

  public consumeReady(): boolean {
    if (!this.readyDirty) return false;
    this.readyDirty = false;
    return true;
  }

  public getCachedOnly(key: string): BhGeodesicPatch | null {
    const exact = this.cache.get(key);
    if (!exact) return null;
    this.cache.delete(key);
    this.cache.set(key, exact);
    return exact;
  }

  public getPatch(req: BhGeodesicRequest, allowSyncFallback: boolean): BhGeodesicPatch | null {
    const exact = this.cache.get(req.key);
    if (exact) {
      this.cache.delete(req.key);
      this.cache.set(req.key, exact);
      return exact;
    }

    if (this.worker && !allowSyncFallback) {
      if (!this.inFlight.has(req.key)) {
        this.inFlight.add(req.key);
        this.worker.postMessage(req);
      }
      return this.lastCompleted;
    }

    const patch = traceBlackHolePatch(req);
    this.store(patch);
    this.lastCompleted = patch;
    this.lastResultTsMs = Date.now();
    return patch;
  }

  public requestUpgrade(req: BhGeodesicRequest): void {
    if (this.cache.has(req.key) || this.inFlight.has(req.key)) return;
    if (this.worker) {
      this.inFlight.add(req.key);
      this.worker.postMessage(req);
    } else {
      const patch = traceBlackHolePatch(req);
      this.store(patch);
      this.lastCompleted = patch;
      this.lastResultTsMs = Date.now();
      this.readyDirty = true;
    }
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.cache.clear();
    this.inFlight.clear();
  }
}

export function buildGeodesicRequest(
  p: BlackHoleRenderParams,
  step: number,
  effectiveViewSpanRs?: number
): BhGeodesicRequest {
  const span = effectiveViewSpanRs ?? p.viewSpanRs;
  const qSpan = Math.round(span * 100);
  const qYaw = p.is3D ? Math.round(p.yawDeg * 4) : 0;
  const qPitch = p.is3D ? Math.round(p.pitchDeg * 4) : 900;
  const qCenterCol = Math.round(p.centerCol * 2);
  const qCenterRow = Math.round(p.centerRow * 2);
  const qIncl = Math.round(p.inclinationDeg * 2);
  const key = `bh|${p.cols}x${p.rows}|s${step}|${qCenterCol},${qCenterRow}|v${qSpan}|3d${p.is3D ? 1 : 0}|p${p.perspective ? 1 : 0}|y${qYaw}|x${qPitch}|i${qIncl}`;

  return {
    key,
    cols: p.cols,
    rows: p.rows,
    step,
    centerCol: p.centerCol,
    centerRow: p.centerRow,
    viewSpanRs: span,
    cellAspect: p.cellAspect,
    is3D: p.is3D,
    perspective: p.perspective,
    focalCells: p.focalCells,
    inclinationDeg: p.inclinationDeg,
    basisR: p.basisR,
    basisU: p.basisU,
    basisE: p.basisE,
    discInnerRs: BLACK_HOLE_CONFIG.discInnerRs,
    discOuterRs: BLACK_HOLE_CONFIG.discOuterRs,
  };
}

/**
 * Builds a 64x64 orientation-quantized template request for medium-scale black holes (~3..8 cells)
 * so zoom/pan reuses the cached template and only re-traces on > ~3 deg orientation changes.
 */
export function buildOrientationTemplateRequest(p: BlackHoleRenderParams): BhGeodesicRequest {
  const sz = BLACK_HOLE_CONFIG.templateSize;
  const qDeg = BLACK_HOLE_CONFIG.templateOrientDeg;
  const qYaw = p.is3D ? Math.round(p.yawDeg / qDeg) : 0;
  const qPitch = p.is3D ? Math.round(p.pitchDeg / qDeg) : Math.round(90 / qDeg);
  const qIncl = Math.round(p.inclinationDeg / qDeg);
  const templateSpanRs = BLACK_HOLE_CONFIG.discOuterRs * 2.3;
  const key = `bhtpl|${sz}x${sz}|3d${p.is3D ? 1 : 0}|y${qYaw}|x${qPitch}|i${qIncl}|d${p.hasAccretionDisc ? 1 : 0}`;

  return {
    key,
    cols: sz,
    rows: sz,
    step: 1,
    centerCol: sz * 0.5,
    centerRow: sz * 0.5,
    viewSpanRs: templateSpanRs,
    cellAspect: 1.0, // Square template normalized in Rs, stretched via p.cellAspect during blit
    is3D: p.is3D,
    perspective: false,
    focalCells: p.focalCells,
    inclinationDeg: p.inclinationDeg,
    basisR: p.basisR,
    basisU: p.basisU,
    basisE: p.basisE,
    discInnerRs: BLACK_HOLE_CONFIG.discInnerRs,
    discOuterRs: BLACK_HOLE_CONFIG.discOuterRs,
  };
}

const BH_RAMP_COLORS: readonly VgaColor[] = [
  VGA.WHITE,
  VGA.YELLOW,
  VGA.BROWN,
  VGA.RED,
  VGA.LIGHT_GRAY,
  VGA.DARK_GRAY,
];

let tmpBhW = 0;
let tmpBhH = 0;
let tmpBhLum = new Float32Array(0);
let tmpBhFg = new Uint8Array(0);
let tmpBhCap = new Uint8Array(0);
let tmpBhDepth = new Float32Array(0);

function ensureBhScratch(w: number, h: number): void {
  const n = w * h;
  if (w !== tmpBhW || h !== tmpBhH || tmpBhLum.length < n) {
    tmpBhW = w;
    tmpBhH = h;
    tmpBhLum = new Float32Array(n);
    tmpBhFg = new Uint8Array(n);
    tmpBhCap = new Uint8Array(n);
    tmpBhDepth = new Float32Array(n);
  } else {
    tmpBhLum.fill(0, 0, n);
    tmpBhCap.fill(0, 0, n);
  }
}

/**
 * Renders the Schwarzschild black hole shadow, relativistic accretion disc,
 * lensed background star arcs / Einstein ring, optional [K] jets, 64x64 cached
 * template (~3..8 cells), and 3x2 HIGH/BLOCK detail directly onto the cell grid.
 */
export function renderBlackHole(
  buf: AsciiCellBuffer,
  cache: BlackHoleRenderCache,
  params: BlackHoleRenderParams
): void {
  const boost = params.visibilityBoost ?? BLACK_HOLE_CONFIG.visibilityBoost;
  const effSpanRs = params.viewSpanRs / Math.max(0.1, boost);
  if (!Number.isFinite(effSpanRs) || effSpanRs <= 0 || params.cols <= 0 || params.rows <= 0) {
    return;
  }

  const rsPerCol = effSpanRs / Math.max(1, params.cols);
  const shadowDiamCells = (2 * Math.sqrt(27)) / rsPerCol;
  const ox = params.originCol ?? 0;
  const oy = params.originRow ?? 0;

  // Tier 1 (< ~3 cells): compact marker fallback
  if (shadowDiamCells < BLACK_HOLE_CONFIG.subCellDiameterThresholdCells) {
    const cx = Math.round(ox + params.centerCol);
    const cy = Math.round(oy + params.centerRow);
    buf.putClipped(cx, cy, '@', VGA.WHITE, VGA.BLACK, ox, oy, ox + params.cols, oy + params.rows);
    buf.putClipped(cx - 1, cy, 'o', VGA.YELLOW, VGA.BLACK, ox, oy, ox + params.cols, oy + params.rows);
    buf.putClipped(cx + 1, cy, 'o', VGA.BROWN, VGA.BLACK, ox, oy, ox + params.cols, oy + params.rows);
    return;
  }

  // Tier 2 (3 .. ~8 cells): 64x64 cached orientation template
  if (shadowDiamCells < BLACK_HOLE_CONFIG.fullResThresholdCells) {
    const tplReq = buildOrientationTemplateRequest(params);
    const cachedHit = cache.getCachedOnly(tplReq.key);
    cache.lastTemplateCacheHit = cachedHit !== null;
    const tpl = cachedHit ?? cache.getPatch(tplReq, true);
    if (!tpl) return;

    const extentRs = tpl.viewSpanRs * 0.5;
    const extentCols = extentRs / rsPerCol + 2;
    const minC = Math.max(0, Math.floor(params.centerCol - extentCols));
    const maxC = Math.min(params.cols - 1, Math.ceil(params.centerCol + extentCols));
    const minR = Math.max(0, Math.floor(params.centerRow - extentCols / params.cellAspect));
    const maxR = Math.min(params.rows - 1, Math.ceil(params.centerRow + extentCols / params.cellAspect));
    const tplRsPerCell = tpl.viewSpanRs / tpl.gridCols;

    for (let r = minR; r <= maxR; r++) {
      const dstR = oy + r;
      if (dstR < 0 || dstR >= buf.rows) continue;
      const yRs = (params.centerRow - r) * params.cellAspect * rsPerCol;
      const tr = Math.round(tpl.centerRow - yRs / tplRsPerCell);
      if (tr < 0 || tr >= tpl.gridRows) continue;

      for (let c = minC; c <= maxC; c++) {
        const dstC = ox + c;
        if (dstC < 0 || dstC >= buf.cols) continue;
        const xRs = (c - params.centerCol) * rsPerCol;
        const tc = Math.round(tpl.centerCol + xRs / tplRsPerCell);
        if (tc < 0 || tc >= tpl.gridCols) continue;

        const tIdx = tr * tpl.gridCols + tc;
        const isCap = tpl.captured[tIdx] === 1;
        const disc = shadeDiscFromHits(
          tpl,
          tIdx,
          params.hasAccretionDisc,
          params.discPhaseRad,
          params.discSteadyBlend,
          params.flatColorMode
        );
        if (disc.visible) {
          buf.put(dstC, dstR, disc.ch, disc.fg, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth + 1);
          }
        } else if (isCap) {
          buf.put(dstC, dstR, ' ', VGA.BLACK, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth);
          }
        }
      }
    }
    return;
  }

  cache.lastTemplateCacheHit = false;
  const wantHalfRes =
    params.isInteracting || params.timeSinceInteractionSec < BLACK_HOLE_CONFIG.halfResHoldSec;

  const fullReq = buildGeodesicRequest(params, 1, effSpanRs);
  let patch = wantHalfRes ? cache.getCachedOnly(fullReq.key) : cache.getPatch(fullReq, false);

  if (!patch || (!wantHalfRes && patch.key !== fullReq.key)) {
    if (wantHalfRes) {
      const halfReq = buildGeodesicRequest(params, 2, effSpanRs);
      patch = cache.getPatch(halfReq, true);
    } else if (!patch) {
      const halfReq = buildGeodesicRequest(params, 2, effSpanRs);
      patch = cache.getPatch(halfReq, true);
      cache.requestUpgrade(fullReq);
    } else if (patch.step > 1 || patch.cols !== params.cols || patch.rows !== params.rows) {
      cache.requestUpgrade(fullReq);
    }
  }

  if (!patch) return;

  const includeOptAxis = !params.hasAccretionDisc || effSpanRs < 45;
  const bgKey = `${params.bhId}|${includeOptAxis ? 1 : 0}`;
  const patchRsPerCol = patch.viewSpanRs / Math.max(1, patch.cols);
  if (patch.cachedBgKey !== bgKey || !patch.cachedBgScore) {
    const bgStars = getBackgroundStars(params.bhId, patch.camE, includeOptAxis);
    const starSigma = 0.022;
    const cosLimit = 0.99945;
    const dSrcRs = 24.0;
    const scores = new Float32Array(patch.gridCols * patch.gridRows);
    for (let gr = 0; gr < patch.gridRows; gr++) {
      const row = gr * patch.step + (patch.step > 1 ? 0.5 : 0);
      const yOffRs = (patch.centerRow - row) * params.cellAspect * patchRsPerCol;
      for (let gc = 0; gc < patch.gridCols; gc++) {
        const gIdx = gr * patch.gridCols + gc;
        if (patch.captured[gIdx] === 1) continue;
        const col = gc * patch.step + (patch.step > 1 ? 0.5 : 0);
        const xOffRs = (col - patch.centerCol) * patchRsPerCol;
        const oIdx = gIdx * 3;
        let sx = patch.outDir[oIdx]! + (xOffRs * patch.camR.x + yOffRs * patch.camU.x) / dSrcRs;
        let sy = patch.outDir[oIdx + 1]! + (xOffRs * patch.camR.y + yOffRs * patch.camU.y) / dSrcRs;
        let sz = patch.outDir[oIdx + 2]! + (xOffRs * patch.camR.z + yOffRs * patch.camU.z) / dSrcRs;
        const sLen = Math.hypot(sx, sy, sz) || 1;
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;

        let bestStar = 0;
        for (let s = 0; s < bgStars.length; s++) {
          const st = bgStars[s]!;
          const d = sx * st.x + sy * st.y + sz * st.z;
          if (d > cosLimit) {
            const ang = Math.acos(Math.min(1, d));
            if (ang < starSigma) {
              const sc = (1 - ang / starSigma) * st.bright;
              if (sc > bestStar) bestStar = sc;
            }
          }
        }
        scores[gIdx] = bestStar;
      }
    }
    patch.cachedBgKey = bgKey;
    patch.cachedBgScore = scores;
  }

  const bgScores = patch.cachedBgScore!;
  const pole = patch.poleWorld;
  const poleScreenR = dot3(pole, patch.camR);
  const poleScreenU = dot3(pole, patch.camU);
  const poleSinProj = Math.hypot(poleScreenR, poleScreenU);
  const jetDirR = poleSinProj > 1e-4 ? poleScreenR / poleSinProj : 0;
  const jetDirU = poleSinProj > 1e-4 ? poleScreenU / poleSinProj : 1;
  const jetTan = Math.tan(BLACK_HOLE_CONFIG.jetHalfAngleDeg * DEG_TO_RAD);

  const detailMode: MapDetailMode = params.detailMode ?? 'STANDARD';
  const useSubDetail = !wantHalfRes && detailMode !== 'STANDARD' && patch.step === 1;
  if (useSubDetail) {
    ensureBhScratch(params.cols, params.rows);
  }

  // Also map coordinates cleanly even if `patch` came from `lastCompleted` at slightly shifted center/span
  const scaleMatch = patch.cols === params.cols && patch.rows === params.rows && Math.abs(patch.viewSpanRs - effSpanRs) < 0.01;

  for (let r = 0; r < params.rows; r++) {
    const dstR = oy + r;
    if (dstR < 0 || dstR >= buf.rows) continue;
    const yOffRs = (params.centerRow - r) * params.cellAspect * rsPerCol;
    const srcR = scaleMatch
      ? r
      : clamp(Math.round(patch.centerRow - yOffRs / (params.cellAspect * patchRsPerCol)), 0, patch.rows - 1);
    const gr = Math.min(patch.gridRows - 1, Math.floor(srcR / patch.step));

    for (let c = 0; c < params.cols; c++) {
      const dstC = ox + c;
      if (dstC < 0 || dstC >= buf.cols) continue;
      const xOffRs = (c - params.centerCol) * rsPerCol;
      const srcC = scaleMatch
        ? c
        : clamp(Math.round(patch.centerCol + xOffRs / patchRsPerCol), 0, patch.cols - 1);
      const gc = Math.min(patch.gridCols - 1, Math.floor(srcC / patch.step));
      const gIdx = gr * patch.gridCols + gc;
      const isCaptured = patch.captured[gIdx] === 1;

      const isShadowRim =
        params.hasAccretionDisc &&
        !isCaptured &&
        ((gc > 0 && patch.captured[gIdx - 1] === 1) ||
          (gc + 1 < patch.gridCols && patch.captured[gIdx + 1] === 1) ||
          (gr > 0 && patch.captured[gIdx - patch.gridCols] === 1) ||
          (gr + 1 < patch.gridRows && patch.captured[gIdx + patch.gridCols] === 1));

      const disc = shadeDiscFromHits(
        patch,
        gIdx,
        params.hasAccretionDisc,
        params.discPhaseRad,
        params.discSteadyBlend,
        params.flatColorMode
      );

      if (useSubDetail) {
        const sIdx = r * params.cols + c;
        if (isShadowRim && (disc.isPhotonRing || patch.hitCount[gIdx]! >= 1 || patch.bRs[gIdx]! < 4.5)) {
          tmpBhLum[sIdx] = 1.0;
          tmpBhFg[sIdx] = VGA.WHITE;
          tmpBhDepth[sIdx] = 1;
          continue;
        }
        if (disc.visible) {
          tmpBhLum[sIdx] = disc.intensity;
          tmpBhFg[sIdx] = disc.fg;
          tmpBhDepth[sIdx] = 1;
          continue;
        }
        if (isCaptured) {
          tmpBhCap[sIdx] = 1;
          continue;
        }
      } else {
        if (isShadowRim && (disc.isPhotonRing || patch.hitCount[gIdx]! >= 1 || patch.bRs[gIdx]! < 4.5)) {
          buf.put(dstC, dstR, '@', VGA.WHITE, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth + 1);
          }
          continue;
        }

        if (disc.visible) {
          buf.put(dstC, dstR, disc.ch, disc.fg, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth + 1);
          }
          continue;
        }

        if (isCaptured) {
          buf.put(dstC, dstR, ' ', VGA.BLACK, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth);
          }
          continue;
        }
      }

      // Lensed stars & relativistic jets stay crisp whole-cell
      const bVal = patch.bRs[gIdx]!;
      const bestStar = bgScores[gIdx]!;

      if (bestStar > 0.08) {
        const isLensedZone = bVal < 14.0;
        const ch =
          bestStar > 0.72
            ? isLensedZone ? ':' : '*'
            : bestStar > 0.36
              ? isLensedZone ? '\'' : '+'
              : '.';
        const fg: VgaColor = params.flatColorMode
          ? bestStar > 0.45 ? VGA.WHITE : VGA.LIGHT_GRAY
          : bestStar > 0.7 ? VGA.WHITE : bestStar > 0.35 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY;
        buf.put(dstC, dstR, ch, fg, VGA.BLACK);
        continue;
      }

      if (params.showJets && poleSinProj > 0.14) {
        const along = xOffRs * jetDirR + yOffRs * jetDirU;
        const absAlong = Math.abs(along);
        if (absAlong >= 2.8 && absAlong <= BLACK_HOLE_CONFIG.jetMaxRadiusRs) {
          const perp = Math.abs(xOffRs * -jetDirU + yOffRs * jetDirR);
          const halfConeWidth = Math.max(rsPerCol * 0.65, absAlong * jetTan);
          if (perp <= halfConeWidth) {
            const jHash = ((c * 73856093) ^ (r * 19349663)) >>> 0;
            const mod = jHash % 5;
            if (mod !== 0) {
              const ch = absAlong < 14 && mod === 1 ? ':' : mod === 2 ? '·' : '.';
              const fg = params.flatColorMode ? VGA.LIGHT_GRAY : BLACK_HOLE_CONFIG.jetColor;
              buf.put(dstC, dstR, ch, fg, VGA.BLACK);
              continue;
            }
          }
        }
      }
    }
  }

  // Pass 2 for HIGH / BLOCK disc & shadow rim reconstruction
  if (useSubDetail) {
    const subL = new Float32Array(6);
    const subC: VgaColor[] = [0, 0, 0, 0, 0, 0];
    const w = params.cols;
    const h = params.rows;
    const discRamp = params.flatColorMode ? [VGA.WHITE, VGA.LIGHT_GRAY] : BH_RAMP_COLORS;

    for (let r = 0; r < h; r++) {
      const dstR = oy + r;
      if (dstR < 0 || dstR >= buf.rows) continue;
      const upIdx = Math.max(0, r - 1) * w;
      const midIdx = r * w;
      const dnIdx = Math.min(h - 1, r + 1) * w;
      for (let c = 0; c < w; c++) {
        const dstC = ox + c;
        if (dstC < 0 || dstC >= buf.cols) continue;
        const idx = midIdx + c;
        if (tmpBhCap[idx] === 1) {
          buf.put(dstC, dstR, ' ', VGA.BLACK, VGA.BLACK);
          if (params.depthBuf) {
            const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
            params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth);
          }
          continue;
        }

        const cCen = tmpBhLum[idx]!;
        const cL = c > 0 ? tmpBhLum[midIdx + c - 1]! : cCen;
        const cR = c + 1 < w ? tmpBhLum[midIdx + c + 1]! : cCen;
        const cU = tmpBhLum[upIdx + c]!;
        const cD = tmpBhLum[dnIdx + c]!;
        if (cCen <= 0.01 && cL <= 0.01 && cR <= 0.01 && cU <= 0.01 && cD <= 0.01) {
          continue;
        }

        const fgCen = tmpBhFg[idx]! as VgaColor;
        const fgL = (c > 0 && tmpBhLum[midIdx + c - 1]! > 0.01 ? tmpBhFg[midIdx + c - 1]! : fgCen) as VgaColor;
        const fgR = (c + 1 < w && tmpBhLum[midIdx + c + 1]! > 0.01 ? tmpBhFg[midIdx + c + 1]! : fgCen) as VgaColor;
        const fgU = (tmpBhLum[upIdx + c]! > 0.01 ? tmpBhFg[upIdx + c]! : fgCen) as VgaColor;
        const fgD = (tmpBhLum[dnIdx + c]! > 0.01 ? tmpBhFg[dnIdx + c]! : fgCen) as VgaColor;

        subL[0] = (cCen * 2 + cL + cU) * 0.25;
        subL[1] = (cCen * 3 + cU) * 0.25;
        subL[2] = (cCen * 2 + cR + cU) * 0.25;
        subL[3] = (cCen * 2 + cL + cD) * 0.25;
        subL[4] = (cCen * 3 + cD) * 0.25;
        subL[5] = (cCen * 2 + cR + cD) * 0.25;

        if (detailMode === 'BLOCK') {
          subC[0] = subL[0]! > 0.04 ? (cL > cCen ? fgL : cCen > 0.01 ? fgCen : fgU) : VGA.BLACK;
          subC[1] = subL[1]! > 0.04 ? (cCen > 0.01 ? fgCen : fgU) : VGA.BLACK;
          subC[2] = subL[2]! > 0.04 ? (cR > cCen ? fgR : cCen > 0.01 ? fgCen : fgU) : VGA.BLACK;
          subC[3] = subL[3]! > 0.04 ? (cL > cCen ? fgL : cCen > 0.01 ? fgCen : fgD) : VGA.BLACK;
          subC[4] = subL[4]! > 0.04 ? (cCen > 0.01 ? fgCen : fgD) : VGA.BLACK;
          subC[5] = subL[5]! > 0.04 ? (cR > cCen ? fgR : cCen > 0.01 ? fgCen : fgD) : VGA.BLACK;

          const blk = solveBlockCell3x2(subC, subL, discRamp, true);
          if (blk.ch !== ' ' || blk.fg !== VGA.BLACK || blk.bg !== VGA.BLACK) {
            buf.put(dstC, dstR, blk.ch, blk.fg, blk.bg);
            if (params.depthBuf) {
              const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
              params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth + 1);
            }
          }
        } else {
          const ch = lookupSubSample3x2Glyph(subL[0]!, subL[1]!, subL[2]!, subL[3]!, subL[4]!, subL[5]!);
          if (ch !== ' ') {
            const fg = cCen > 0.01 ? fgCen : fgL || fgR || fgU || fgD || VGA.RED;
            buf.put(dstC, dstR, ch, fg, VGA.BLACK);
            if (params.depthBuf) {
              const zIdx = dstR * params.depthBuf.db.buf.cols + dstC;
              params.depthBuf.db.zBuf[zIdx] = Math.max(params.depthBuf.db.zBuf[zIdx]!, params.depthBuf.baseDepth + 1);
            }
          }
        }
      }
    }
  }
}
