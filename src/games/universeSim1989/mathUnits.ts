/**
 * ============================================================================
 * SECTION: MATH & PHYSICAL UNITS (DOUBLE PRECISION)
 * All coordinates, radii, and distances are stored in true meters (IEEE 754
 * float64) with camera-relative subtraction before float32 rasterization.
 * ============================================================================
 */

export const METERS_PER_KM = 1_000;
export const AU_METERS = 1.495978707e11;
export const LY_METERS = 9.4607304725808e15;
export const PC_METERS = 3.0856775814913673e16;
export const MPC_METERS = 3.0856775814913673e22;
export const SPEED_OF_LIGHT_MPS = 299_792_458;
export const GRAVITY_G = 6.6743e-11;
export const EARTH_MASS_KG = 5.9722e24;
export const EARTH_RADIUS_M = 6_371_000;
export const SOLAR_RADIUS_M = 696_340_000;
export const SOLAR_MASS_KG = 1.98847e30;

export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

export interface Quatd {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function vec3(x = 0, y = 0, z = 0): Vec3d {
  return { x, y, z };
}

export function vec3Sub(a: Vec3d, b: Vec3d, out: Vec3d = { x: 0, y: 0, z: 0 }): Vec3d {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function vec3AddScaled(
  a: Vec3d,
  dir: Vec3d,
  scale: number,
  out: Vec3d = a
): Vec3d {
  out.x = a.x + dir.x * scale;
  out.y = a.y + dir.y * scale;
  out.z = a.z + dir.z * scale;
  return out;
}

export function vec3Length(v: Vec3d): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function vec3Distance(a: Vec3d, b: Vec3d): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function vec3Normalize(v: Vec3d, out: Vec3d = { x: 0, y: 0, z: 0 }): Vec3d {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-30) {
    out.x = 0;
    out.y = 0;
    out.z = -1;
    return out;
  }
  const inv = 1 / len;
  out.x = v.x * inv;
  out.y = v.y * inv;
  out.z = v.z * inv;
  return out;
}

export function vec3Dot(a: Vec3d, b: Vec3d): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: Vec3d, b: Vec3d, out: Vec3d = { x: 0, y: 0, z: 0 }): Vec3d {
  const ax = a.x, ay = a.y, az = a.z;
  const bx = b.x, by = b.y, bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function quatIdentity(): Quatd {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q: Quatd): Quatd {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  q.x /= len;
  q.y /= len;
  q.z /= len;
  q.w /= len;
  return q;
}

export function quatMultiply(a: Quatd, b: Quatd, out: Quatd = { x: 0, y: 0, z: 0, w: 1 }): Quatd {
  const ax = a.x, ay = a.y, az = a.z, aw = a.w;
  const bx = b.x, by = b.y, bz = b.z, bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  return quatNormalize(out);
}

export function quatFromAxisAngle(axisX: number, axisY: number, axisZ: number, rad: number): Quatd {
  const half = rad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(axisX, axisY, axisZ) || 1;
  return {
    x: (axisX / len) * s,
    y: (axisY / len) * s,
    z: (axisZ / len) * s,
    w: Math.cos(half),
  };
}

export function quatRotateVec(q: Quatd, v: Vec3d, out: Vec3d = { x: 0, y: 0, z: 0 }): Vec3d {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const vx = v.x, vy = v.y, vz = v.z;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  return out;
}

export function quatConjugate(q: Quatd): Quatd {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/**
 * Rotates a camera quaternion locally by pitch (X), yaw (Y), and roll (Z).
 */
export function applyLocalRotation(q: Quatd, pitchRad: number, yawRad: number, rollRad: number): void {
  if (yawRad !== 0) {
    quatMultiply(q, quatFromAxisAngle(0, 1, 0, yawRad), q);
  }
  if (pitchRad !== 0) {
    quatMultiply(q, quatFromAxisAngle(1, 0, 0, pitchRad), q);
  }
  if (rollRad !== 0) {
    quatMultiply(q, quatFromAxisAngle(0, 0, 1, rollRad), q);
  }
}

/**
 * Returns ship basis vectors in world space (-Z forward, +X right, +Y up).
 */
export function getCameraBasis(q: Quatd): { forward: Vec3d; right: Vec3d; up: Vec3d } {
  return {
    forward: quatRotateVec(q, { x: 0, y: 0, z: -1 }),
    right: quatRotateVec(q, { x: 1, y: 0, z: 0 }),
    up: quatRotateVec(q, { x: 0, y: 1, z: 0 }),
  };
}

/**
 * Formats a real distance in meters as m, km, AU, or ly.
 */
export function formatDistance(meters: number): string {
  const m = Math.max(0, meters);
  if (m < 10_000) return `${Math.round(m)}M`;
  const km = m / METERS_PER_KM;
  if (km < 1_000_000) {
    return km < 100 ? `${km.toFixed(1)}KM` : `${Math.round(km)}KM`;
  }
  const au = m / AU_METERS;
  if (au < 0.05) {
    return `${(km / 1e6).toFixed(2)}MKM`;
  }
  if (au < 10_000) {
    return au < 10 ? `${au.toFixed(3)}AU` : au < 100 ? `${au.toFixed(1)}AU` : `${Math.round(au)}AU`;
  }
  const ly = m / LY_METERS;
  if (ly >= 1_000_000) {
    const mpc = m / MPC_METERS;
    return mpc < 100 ? `${mpc.toFixed(2)}MPC` : `${Math.round(mpc)}MPC`;
  }
  return ly < 100 ? `${ly.toFixed(2)}LY` : `${Math.round(ly)}LY`;
}

/**
 * Formats speed in m/s, km/s, c, AU/s, ly/s, Kly/s, or Mpc/s.
 */
export function formatSpeed(mps: number): string {
  const v = Math.abs(mps);
  if (v < 1_000) return `${Math.round(v)}M/S`;
  const kms = v / 1_000;
  if (kms < 10_000) return `${kms < 10 ? kms.toFixed(1) : Math.round(kms)}KM/S`;
  const cRatio = v / SPEED_OF_LIGHT_MPS;
  if (cRatio < 1_000) return `${cRatio < 10 ? cRatio.toFixed(2) : Math.round(cRatio)}C`;
  const mpcSec = v / MPC_METERS;
  if (mpcSec >= 0.1) {
    return `${mpcSec < 10 ? mpcSec.toFixed(2) : mpcSec < 100 ? mpcSec.toFixed(1) : Math.round(mpcSec)}MPC/S`;
  }
  const lySec = v / LY_METERS;
  if (lySec >= 1_000) {
    return `${Math.round(lySec / 1_000)}KLY/S`;
  }
  if (lySec >= 0.01) return `${lySec < 10 ? lySec.toFixed(2) : Math.round(lySec)}LY/S`;
  const auSec = v / AU_METERS;
  return `${auSec < 10 ? auSec.toFixed(2) : Math.round(auSec)}AU/S`;
}

/**
 * Formats light-travel time from a distance in meters.
 */
export function formatLightTime(meters: number): string {
  const sec = Math.max(0, meters) / SPEED_OF_LIGHT_MPS;
  if (sec < 0.1) return `${(sec * 1000).toFixed(0)}MS`;
  if (sec < 60) return `${sec.toFixed(1)}S`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}M${String(s).padStart(2, '0')}S`;
  }
  if (sec < 86400) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}H${String(m).padStart(2, '0')}M`;
  }
  const days = sec / 86400;
  if (days < 365.25) return `${days.toFixed(1)}D`;
  const yrs = days / 365.25;
  return yrs < 100 ? `${yrs.toFixed(2)}YR` : `${Math.round(yrs)}YR`;
}

/**
 * Formats current simulation epoch starting from 1989-07-20 + simTimeSec.
 */
export function formatSimDate(simTimeSec: number): string {
  const baseMs = Date.UTC(1989, 6, 20, 20, 17, 0);
  const d = new Date(baseMs + simTimeSec * 1000);
  if (Number.isNaN(d.getTime())) return 'FUTURE';
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatWarpLabel(warp: number): string {
  if (warp >= 1_000_000) return `${warp / 1_000_000}MX`;
  if (warp >= 1_000) return `${warp / 1_000}KX`;
  return `${warp}X`;
}
