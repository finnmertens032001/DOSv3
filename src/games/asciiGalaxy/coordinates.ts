import { GALAXY_CONFIG } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — HIERARCHICAL COORDINATES & PHYSICAL UNITS (1:1 SCALE)
 *
 * COORDINATE FRAMES DOCUMENTED HERE:
 * 1. GALAXY SECTOR + OFFSET FRAME (`GalacticSectorCoord`):
 *    - Origin `(0, 0, 0)` is the Milky Way Galactic Centre (Sgr A*).
 *    - Axes follow IAU Galactic orientation:
 *        +X : Direction from Sol toward Galactic Centre (l = 0 deg, b = 0 deg)
 *        +Y : Direction of Solar orbital rotation (l = 90 deg, b = 0 deg)
 *        +Z : North Galactic Pole (b = +90 deg)
 *    - Sol rests at `(-26,000 ly, 0 ly, +55 ly)`.
 *    - To preserve sub-millimeter precision at ~100,000 ly (~1e21 m) without IEEE-754
 *      double cancellation (where ulp(1e21) ≈ 1.3e5 m!), positions are split into:
 *        - Integer sector indices `(sx, sy, sz)` where 1 sector = 1e-4 ly (~6.32 AU, ~9.46e11 m)
 *        - Local double-precision offset `(lxM, lyM, lzM)` in meters within `[-4.73e11 m, +4.73e11 m)`
 *    - Camera relative positions subtract integer sectors first (`(dsx * SECTOR_M) + dlxM`),
 *      yielding sub-millimeter precision for nearby objects while spanning 100,000+ ly!
 *
 * 2. FLOATING CAMERA ORIGIN (`FloatingCameraFrame`):
 *    - Stores camera focus in `GalacticSectorCoord` plus optional `systemLocalM`
 *      when inside a star system (`SYSTEM` or `PLANET` scale).
 *    - Anything rendered on screen is transformed to camera-relative meters
 *      before dividing by `metersPerCell`.
 *
 * 3. SYSTEM-LOCAL FRAME (`SystemLocalCoord`):
 *    - Origin is the barycentre of the selected star system (in meters).
 *    - All planetary & moon orbits, N-body integration, and planet-disc rendering
 *      run natively in system-local double-precision meters (`AU` to `1 m` scale),
 *      preventing any floating-point jitter even when zooming down to 1 m/cell on a planet.
 * ============================================================================
 */

// Exact SI / IAU astronomical constants
export const C_LIGHT = 299_792_458; // m/s
export const G_CONST = 6.67430e-11; // m^3 kg^-1 s^-2
export const STEFAN_BOLTZMANN = 5.670374419e-8; // W m^-2 K^-4
export const AU_M = 149_597_870_700; // m
export const LY_M = 9.4607304725808e15; // m (Julian year * c)
export const PC_M = 3.0856775814913673e16; // m
export const KPC_M = PC_M * 1000;
export const KM_M = 1000;

export const SOLAR_MASS_KG = 1.98847e30;
export const SOLAR_RADIUS_M = 6.957e8;
export const SOLAR_LUM_W = 3.828e26;
export const SOLAR_TEFF_K = 5772;

export const EARTH_MASS_KG = 5.97217e24;
export const EARTH_RADIUS_M = 6_371_000;
export const JUPITER_MASS_KG = 1.89813e27;
export const JUPITER_RADIUS_M = 69_911_000;

export const DAY_SEC = 86_400;
export const JULIAN_YEAR_SEC = 31_557_600; // 365.25 days
export const J2000_JD = 2_451_545.0;
export const UNIX_EPOCH_JD = 2_440_587.5; // 1970-01-01T00:00:00Z

export const SECTOR_SIZE_LY = 1e-4;
export const SECTOR_SIZE_M = SECTOR_SIZE_LY * LY_M;

export interface GalacticSectorCoord {
  sx: number;
  sy: number;
  sz: number;
  lxM: number;
  lyM: number;
  lzM: number;
}

export function normalizeSectorCoord(c: GalacticSectorCoord): GalacticSectorCoord {
  let { sx, sy, sz, lxM, lyM, lzM } = c;
  const shiftX = Math.floor(lxM / SECTOR_SIZE_M + 0.5);
  const shiftY = Math.floor(lyM / SECTOR_SIZE_M + 0.5);
  const shiftZ = Math.floor(lzM / SECTOR_SIZE_M + 0.5);
  sx += shiftX;
  sy += shiftY;
  sz += shiftZ;
  lxM -= shiftX * SECTOR_SIZE_M;
  lyM -= shiftY * SECTOR_SIZE_M;
  lzM -= shiftZ * SECTOR_SIZE_M;
  return { sx, sy, sz, lxM, lyM, lzM };
}

export function sectorFromLy(xLy: number, yLy: number, zLy: number): GalacticSectorCoord {
  const sx = Math.floor(xLy / SECTOR_SIZE_LY + 0.5);
  const sy = Math.floor(yLy / SECTOR_SIZE_LY + 0.5);
  const sz = Math.floor(zLy / SECTOR_SIZE_LY + 0.5);
  return {
    sx,
    sy,
    sz,
    lxM: (xLy - sx * SECTOR_SIZE_LY) * LY_M,
    lyM: (yLy - sy * SECTOR_SIZE_LY) * LY_M,
    lzM: (zLy - sz * SECTOR_SIZE_LY) * LY_M,
  };
}

export function sectorToLy(c: GalacticSectorCoord): { xLy: number; yLy: number; zLy: number } {
  return {
    xLy: c.sx * SECTOR_SIZE_LY + c.lxM / LY_M,
    yLy: c.sy * SECTOR_SIZE_LY + c.lyM / LY_M,
    zLy: c.sz * SECTOR_SIZE_LY + c.lzM / LY_M,
  };
}

export function addMetersToSector(
  c: GalacticSectorCoord,
  dxM: number,
  dyM: number,
  dzM: number
): GalacticSectorCoord {
  return normalizeSectorCoord({
    sx: c.sx,
    sy: c.sy,
    sz: c.sz,
    lxM: c.lxM + dxM,
    lyM: c.lyM + dyM,
    lzM: c.lzM + dzM,
  });
}

/**
 * Returns (a - b) in meters using sector subtraction first to avoid large-number cancellation.
 */
export function sectorDeltaMeters(
  a: GalacticSectorCoord,
  b: GalacticSectorCoord
): { dxM: number; dyM: number; dzM: number } {
  return {
    dxM: (a.sx - b.sx) * SECTOR_SIZE_M + (a.lxM - b.lxM),
    dyM: (a.sy - b.sy) * SECTOR_SIZE_M + (a.lyM - b.lyM),
    dzM: (a.sz - b.sz) * SECTOR_SIZE_M + (a.lzM - b.lzM),
  };
}

export const SOL_X_LY = -GALAXY_CONFIG.sunDistanceFromCoreLy;
export const SOL_Y_LY = 0;
export const SOL_Z_LY = GALAXY_CONFIG.sunHeightAbovePlaneLy;

/**
 * Converts galactocentric (xLy, yLy, zLy) to IAU Galactic coordinates (lDeg, bDeg, distFromSolLy).
 */
export function toGalacticLB(
  xLy: number,
  yLy: number,
  zLy: number
): { lDeg: number; bDeg: number; distFromSolLy: number; distFromCoreLy: number } {
  const dx = xLy - SOL_X_LY;
  const dy = yLy - SOL_Y_LY;
  const dz = zLy - SOL_Z_LY;
  const distFromSolLy = Math.hypot(dx, dy, dz);
  const distFromCoreLy = Math.hypot(xLy, yLy, zLy);
  let lDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (lDeg < 0) lDeg += 360;
  const bDeg = distFromSolLy > 1e-12 ? (Math.asin(Math.max(-1, Math.min(1, dz / distFromSolLy))) * 180) / Math.PI : 0;
  return { lDeg, bDeg, distFromSolLy, distFromCoreLy };
}

/**
 * Converts IAU equatorial RA (deg), Dec (deg), and distance (ly) to galactocentric (xLy, yLy, zLy).
 * Uses J2000 equatorial -> IAU galactic rotation matrix.
 */
export function raDecDistToGalacticLy(
  raDeg: number,
  decDeg: number,
  distLy: number
): { xLy: number; yLy: number; zLy: number } {
  const ra = (raDeg * Math.PI) / 180;
  const dec = (decDeg * Math.PI) / 180;
  const cosD = Math.cos(dec);
  const ex = cosD * Math.cos(ra);
  const ey = cosD * Math.sin(ra);
  const ez = Math.sin(dec);

  // J2000 Equatorial -> Galactic rotation matrix (Hipparcos / IAU)
  const gx = -0.0548755604 * ex - 0.8734370902 * ey - 0.4838350155 * ez;
  const gy = 0.4941094279 * ex - 0.4448296300 * ey + 0.7469822445 * ez;
  const gz = -0.8676661490 * ex - 0.1980763734 * ey + 0.4559837762 * ez;

  return {
    xLy: SOL_X_LY + distLy * gx,
    yLy: SOL_Y_LY + distLy * gy,
    zLy: SOL_Z_LY + distLy * gz,
  };
}

export function formatDistanceMeters(meters: number): string {
  const abs = Math.abs(meters);
  if (abs < 1000) return `${meters.toFixed(abs < 10 ? 2 : 0)} m`;
  if (abs < 1e6) return `${(meters / 1000).toFixed(1)} km`;
  if (abs < 0.05 * AU_M) return `${(meters / 1000).toExponential(2)} km`;
  if (abs < 0.25 * LY_M) {
    const au = meters / AU_M;
    return `${au < 10 ? au.toFixed(3) : au < 1000 ? au.toFixed(1) : au.toExponential(2)} AU`;
  }
  const ly = meters / LY_M;
  if (ly < 1000) return `${ly < 10 ? ly.toFixed(2) : ly.toFixed(1)} ly`;
  return `${(ly / 1000).toFixed(2)} kly`;
}

export function formatSci(val: number, unit = '', sig = 3): string {
  if (!Number.isFinite(val)) return '-';
  const abs = Math.abs(val);
  if (abs === 0) return unit ? `0 ${unit}` : '0';
  if (abs >= 0.01 && abs < 10_000) {
    const decimals = abs >= 100 ? 1 : abs >= 10 ? 2 : 3;
    return `${val.toFixed(decimals)}${unit ? ' ' + unit : ''}`;
  }
  return `${val.toExponential(sig - 1)}${unit ? ' ' + unit : ''}`;
}

export function formatUtcFromJ2000Days(daysSinceJ2000: number): string {
  // Exact calendar conversion from Julian Day (Meeus algorithm) — works across millennia!
  const jd = J2000_JD + daysSinceJ2000;
  if (Math.abs(daysSinceJ2000) > 3.6525e8) {
    // > 1 million years from J2000: show Myr/kyr offset cleanly
    const yr = 2000 + daysSinceJ2000 / 365.25;
    if (Math.abs(yr) >= 1e6) {
      return `YR ${(yr / 1e6).toFixed(3)} Myr`;
    }
    return `YR ${Math.round(yr)}`;
  }

  const z = Math.floor(jd + 0.5);
  const f = jd + 0.5 - z;
  let a = z;
  if (z >= 2299161) {
    const alpha = Math.floor((z - 1867216.25) / 36524.25);
    a = z + 1 + alpha - Math.floor(alpha / 4);
  }
  const b = a + 1524;
  const c = Math.floor((b - 122.1) / 365.25);
  const d = Math.floor(365.25 * c);
  const e = Math.floor((b - d) / 30.6001);

  const dayFrac = b - d - Math.floor(30.6001 * e) + f;
  const day = Math.floor(dayFrac);
  const month = e < 14 ? e - 1 : e - 13;
  const year = month > 2 ? c - 4716 : c - 4715;

  const totalSec = Math.round((dayFrac - day) * 86400);
  const hh = Math.floor(totalSec / 3600) % 24;
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;

  const yStr = year < 0 ? `-${String(-year).padStart(4, '0')}` : String(year).padStart(4, '0');
  const mStr = String(month).padStart(2, '0');
  const dStr = String(day).padStart(2, '0');
  const hStr = String(hh).padStart(2, '0');
  const minStr = String(mm).padStart(2, '0');
  const sStr = String(ss).padStart(2, '0');
  return `${yStr}-${mStr}-${dStr} ${hStr}:${minStr}:${sStr} UTC`;
}

export function utcStringToJ2000Days(input: string): number | null {
  const m = input.trim().match(/^(-?\d{1,6})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (!m) return null;
  let year = parseInt(m[1]!, 10);
  let month = parseInt(m[2]!, 10);
  const day = parseInt(m[3]!, 10);
  const hh = m[4] ? parseInt(m[4], 10) : 0;
  const mm = m[5] ? parseInt(m[5], 10) : 0;
  const ss = m[6] ? parseInt(m[6], 10) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hh > 23 || mm > 59 || ss > 59) {
    return null;
  }
  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  const A = Math.floor(year / 100);
  const B = 2 - A + Math.floor(A / 4);
  const jd =
    Math.floor(365.25 * (year + 4716)) +
    Math.floor(30.6001 * (month + 1)) +
    day +
    (hh + mm / 60 + ss / 3600) / 24 +
    B -
    1524.5;
  return jd - J2000_JD;
}

export function nowJ2000Days(): number {
  return Date.now() / 86_400_000 + UNIX_EPOCH_JD - J2000_JD;
}
