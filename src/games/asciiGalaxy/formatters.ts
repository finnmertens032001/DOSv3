import {
  AU_M,
  DAY_SEC,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  formatSci,
  JULIAN_YEAR_SEC,
  JUPITER_MASS_KG,
  JUPITER_RADIUS_M,
  LY_M,
  PC_M,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
} from './coordinates';
import type { ProvenanceTag } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — SHARED FORMATTERS, UNIT CONVERSIONS & LINE FITTING
 *
 * Used by both the Compact Data Panel (`uiPanels.ts`) and the full-screen
 * DOS MORE INFO window (`infoWindow.ts`).
 * ============================================================================
 */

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
  if (abs < JULIAN_YEAR_SEC * 1e4) return `${(sec / JULIAN_YEAR_SEC).toFixed(2)} yr`;
  return `${(sec / JULIAN_YEAR_SEC).toExponential(2)} yr`;
}

export function formatTimeDurationCompact(sec: number): string {
  if (!Number.isFinite(sec)) return '-';
  const abs = Math.abs(sec);
  if (abs < 120) return `${sec.toFixed(0)}s`;
  if (abs < 7200) return `${(sec / 60).toFixed(1)}m`;
  if (abs < DAY_SEC * 2.5) return `${(sec / 3600).toFixed(1)}h`;
  if (abs < JULIAN_YEAR_SEC * 1.5) return `${(sec / DAY_SEC).toFixed(1)}d`;
  if (abs < JULIAN_YEAR_SEC * 1e3) return `${(sec / JULIAN_YEAR_SEC).toFixed(2)}yr`;
  return `${(sec / JULIAN_YEAR_SEC).toExponential(1)}yr`;
}

export function formatDayLength(hours: number | null): string[] {
  if (hours == null || !Number.isFinite(hours)) return ['-'];
  const abs = Math.abs(hours);
  const retro = hours < 0 ? ' (R)' : '';
  if (abs < 48) {
    return [
      `${hours.toFixed(2)} h${hours < 0 ? ' (retro)' : ''}`,
      `${hours.toFixed(1)}h${retro}`,
      `${hours.toFixed(0)}h`,
    ];
  }
  const days = hours / 24;
  return [
    `${days.toFixed(2)} d${hours < 0 ? ' (retro)' : ''}`,
    `${days.toFixed(1)}d${retro}`,
    `${days.toFixed(0)}d`,
  ];
}

export function formatTempKelvinCompact(k: number): string {
  if (!Number.isFinite(k)) return '-';
  return `${Math.round(k)} K`;
}

export function formatTempRangeCandidates(range: [number, number] | null, teqK: number | null): string[] {
  if (range) {
    const lo = Math.round(range[0]);
    const hi = Math.round(range[1]);
    if (lo === hi) {
      return [`${lo} K`, `${lo}K`];
    }
    const mean = Math.round((lo + hi) * 0.5);
    return [`${lo}..${hi} K`, `${lo}-${hi}K`, `~${mean}K`];
  }
  if (teqK != null && Number.isFinite(teqK)) {
    const t = Math.round(teqK);
    return [`~${t} K (Teq)`, `${t}K Teq`, `${t}K`];
  }
  return ['-'];
}

export function formatKelvinAndCelsius(k: number | null): string {
  if (k == null || !Number.isFinite(k)) return '-';
  const c = k - 273.15;
  return `${k.toFixed(1)} K (${c >= 0 ? '+' : ''}${c.toFixed(1)} C)`;
}

export function formatStarMassCandidates(massKg: number | null): string[] {
  if (massKg == null || !Number.isFinite(massKg)) return ['-'];
  const mSun = massKg / SOLAR_MASS_KG;
  const sunFmt =
    mSun >= 1e4 || mSun < 0.001
      ? `${mSun.toExponential(2)} Msun`
      : `${mSun.toFixed(mSun >= 100 ? 1 : mSun >= 10 ? 2 : 3)} Msun`;
  const sunShort =
    mSun >= 1e4 || mSun < 0.001
      ? `${mSun.toExponential(1)}Mo`
      : `${mSun.toFixed(mSun >= 10 ? 1 : 2)}Mo`;
  return [sunFmt, `${massKg.toExponential(2)} kg`, sunShort];
}

export function formatStarRadiusCandidates(radiusM: number | null, isSgrA = false): string[] {
  if (radiusM == null || !Number.isFinite(radiusM)) return ['-'];
  if (isSgrA) {
    const km = radiusM / 1000;
    return [`${km.toExponential(2)} km`, `${(radiusM / AU_M).toFixed(3)} AU`, `${km.toExponential(1)}km`];
  }
  const rSun = radiusM / SOLAR_RADIUS_M;
  const rStr =
    rSun >= 1e4 || rSun < 0.001
      ? `${rSun.toExponential(2)} Rsun`
      : `${rSun.toFixed(rSun >= 100 ? 1 : rSun >= 10 ? 2 : 3)} Rsun`;
  const rShort =
    rSun >= 1e4 || rSun < 0.001
      ? `${rSun.toExponential(1)}Ro`
      : `${rSun.toFixed(rSun >= 10 ? 1 : 2)}Ro`;
  return [rStr, `${(radiusM / 1000).toExponential(2)} km`, rShort];
}

export function formatPlanetMassCandidates(massKg: number | null): string[] {
  if (massKg == null || !Number.isFinite(massKg)) return ['-'];
  const mE = massKg / EARTH_MASS_KG;
  const mJ = massKg / JUPITER_MASS_KG;
  if (mE >= 50) {
    return [
      `${mJ.toFixed(2)} MJ (${mE.toFixed(0)} Me)`,
      `${mJ.toFixed(2)} MJ`,
      `${massKg.toExponential(2)} kg`,
      `${mJ.toFixed(1)}MJ`,
    ];
  }
  if (mE >= 0.01) {
    return [
      `${mE.toFixed(mE >= 10 ? 1 : 3)} Me`,
      `${massKg.toExponential(2)} kg`,
      `${mE.toFixed(1)}Me`,
    ];
  }
  return [
    `${massKg.toExponential(2)} kg`,
    `${mE.toExponential(1)} Me`,
    `${massKg.toExponential(1)}kg`,
  ];
}

export function formatPlanetRadiusCandidates(radiusM: number | null): string[] {
  if (radiusM == null || !Number.isFinite(radiusM)) return ['-'];
  const km = radiusM / 1000;
  const rE = radiusM / EARTH_RADIUS_M;
  const rJ = radiusM / JUPITER_RADIUS_M;
  if (rE >= 4.0) {
    return [
      `${Math.round(km).toLocaleString()} km`,
      `${rJ.toFixed(2)} RJ`,
      `${rE.toFixed(1)} Re`,
      `${rJ.toFixed(1)}RJ`,
    ];
  }
  if (km >= 500) {
    return [
      `${Math.round(km).toLocaleString()} km`,
      `${rE.toFixed(2)} Re`,
      `${km.toExponential(2)} km`,
      `${rE.toFixed(1)}Re`,
    ];
  }
  return [`${km.toFixed(1)} km`, `${km.toFixed(0)} km`, `${km.toExponential(1)}km`];
}

export function formatDistanceLyCandidates(distLy: number): string[] {
  if (!Number.isFinite(distLy)) return ['-'];
  if (distLy < 0.0001) return ['0.00 ly', '0 ly'];
  if (distLy < 10) return [`${distLy.toFixed(3)} ly`, `${distLy.toFixed(2)} ly`, `${distLy.toFixed(1)}ly`];
  if (distLy < 1000) return [`${distLy.toFixed(1)} ly`, `${Math.round(distLy)} ly`, `${distLy.toFixed(0)}ly`];
  return [
    `${(distLy / 1000).toFixed(2)} kly`,
    `${(distLy / 1000).toFixed(1)} kly`,
    `${distLy.toExponential(1)}ly`,
  ];
}

export function formatLuminosityCandidates(lumW: number | null): string[] {
  if (lumW == null || !Number.isFinite(lumW)) return ['-'];
  const lSun = lumW / SOLAR_LUM_W;
  return [
    formatSci(lSun, 'Lsun', 3),
    `${lSun.toExponential(2)} Lsun`,
    `${lSun.toExponential(1)}Lo`,
  ];
}

export function formatGravityCandidates(gMs2: number | null): string[] {
  if (gMs2 == null || !Number.isFinite(gMs2)) return ['-'];
  const gEarth = gMs2 / 9.80665;
  return [
    `${gMs2.toFixed(gMs2 >= 10 ? 1 : 2)} m/s2 (${gEarth.toFixed(2)}g)`,
    `${gMs2.toFixed(gMs2 >= 10 ? 1 : 2)} m/s2`,
    `${gEarth.toFixed(2)} g`,
    `${gMs2.toExponential(1)}m/s2`,
  ];
}

export function formatPeriodCandidates(periodSec: number): string[] {
  if (!Number.isFinite(periodSec)) return ['-'];
  return [formatTimeDurationSec(periodSec), formatTimeDurationCompact(periodSec)];
}

/**
 * Fits arbitrary single-line text into `maxWidth` columns.
 * If text exceeds `maxWidth`, truncates with a visible '>' marker at the end.
 */
export function fitTextWithMarker(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (text.length <= maxWidth) return text;
  if (maxWidth === 1) return '>';
  return text.slice(0, maxWidth - 1) + '>';
}

/**
 * Formats a compact Data Panel row to exact `maxWidth` columns with dot leaders:
 *   "Mass ........ 5.97e24 kg"
 * Tries candidate value formats in order until one fits with at least 1 dot.
 * If even the shortest value doesn't fit, uses a shorter label (optional) or
 * cuts the tail with a visible '>' marker. Never overflows `maxWidth`.
 */
export function formatDotLeaderLine(
  label: string,
  valueCandidates: string[],
  maxWidth: number,
  shortLabel?: string
): string {
  if (maxWidth <= 0) return '';

  const tryBuild = (lbl: string, val: string): string | null => {
    // Format: `${lbl} ${'.'.repeat(dots)} ${val}` where dots >= 1
    const dots = maxWidth - lbl.length - val.length - 2;
    if (dots >= 1) {
      return `${lbl} ${'.'.repeat(dots)} ${val}`;
    }
    // Tight fallback: `${lbl}..${val}` if total == maxWidth and >= 2 chars gap
    const tightDots = maxWidth - lbl.length - val.length;
    if (tightDots >= 2) {
      return `${lbl}${'.'.repeat(tightDots)}${val}`;
    }
    return null;
  };

  for (const val of valueCandidates) {
    const built = tryBuild(label, val);
    if (built !== null) return built;
  }

  if (shortLabel) {
    for (const val of valueCandidates) {
      const built = tryBuild(shortLabel, val);
      if (built !== null) return built;
    }
  }

  const chosenLbl = shortLabel ?? label;
  const shortestVal = valueCandidates[valueCandidates.length - 1] ?? '-';
  return fitTextWithMarker(`${chosenLbl} ${shortestVal}`, maxWidth);
}

/**
 * Word-wraps text cleanly to `maxWidth` columns without splitting words mid-word
 * unless a single token exceeds `maxWidth`.
 */
export function wordWrapLines(text: string, maxWidth: number): string[] {
  if (maxWidth <= 0) return [];
  const trimmed = text.trim();
  if (!trimmed) return [''];

  const out: string[] = [];
  const paragraphs = trimmed.split(/\r?\n/);

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      if (w.length > maxWidth) {
        if (cur) {
          out.push(cur);
          cur = '';
        }
        for (let i = 0; i < w.length; i += maxWidth) {
          out.push(w.slice(i, i + maxWidth));
        }
        continue;
      }
      if (!cur) {
        cur = w;
      } else if (cur.length + 1 + w.length <= maxWidth) {
        cur += ' ' + w;
      } else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

export function formatStarCompareMass(massKg: number | null): string {
  if (massKg == null || !Number.isFinite(massKg)) return '-';
  const mSun = massKg / SOLAR_MASS_KG;
  const mJ = massKg / JUPITER_MASS_KG;
  if (mSun < 0.08) return `${mJ.toFixed(1)} MJ`;
  return `${mSun.toFixed(mSun >= 10 ? 2 : 3)}x Sun`;
}

export function formatPlanetCompare(massKg: number | null, radiusM: number | null): string {
  const parts: string[] = [];
  if (massKg != null && Number.isFinite(massKg)) {
    const mE = massKg / EARTH_MASS_KG;
    if (mE >= 50) parts.push(`${(massKg / JUPITER_MASS_KG).toFixed(2)}x Jup`);
    else if (mE >= 0.01) parts.push(`${mE.toFixed(mE >= 10 ? 1 : 2)}x Earth`);
    else parts.push(`${mE.toExponential(1)}x Earth`);
  }
  if (radiusM != null && Number.isFinite(radiusM)) {
    const rE = radiusM / EARTH_RADIUS_M;
    if (rE >= 4.0) parts.push(`${(radiusM / JUPITER_RADIUS_M).toFixed(2)} R_J`);
    else parts.push(`${rE.toFixed(2)} R_E`);
  }
  return parts.length > 0 ? parts.join(' / ') : '-';
}

export function formatDistancePcLyAu(distLy: number): string {
  if (!Number.isFinite(distLy)) return '-';
  const pc = distLy / (PC_M / LY_M);
  if (distLy < 0.05) {
    const au = (distLy * LY_M) / AU_M;
    return `${au.toFixed(1)} AU`;
  }
  if (distLy < 1000) {
    return `${distLy.toFixed(2)} ly (${pc.toFixed(2)} pc)`;
  }
  return `${(distLy / 1000).toFixed(2)} kly (${(pc / 1000).toFixed(2)} kpc)`;
}
