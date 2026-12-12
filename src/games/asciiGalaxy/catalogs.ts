import { GALAXY_CONFIG } from './config';
import {
  AU_M,
  C_LIGHT,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  G_CONST,
  J2000_JD,
  JUPITER_MASS_KG,
  JUPITER_RADIUS_M,
  LY_M,
  raDecDistToGalacticLy,
  SOL_X_LY,
  SOL_Y_LY,
  SOL_Z_LY,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  SOLAR_TEFF_K,
} from './coordinates';
import { galacticRotationSpeedKms } from './physics';
import { createSolarSystemStar, SOLAR_SYSTEM_PLANETS } from './solarSystemData';
import type {
  PlanetKind,
  PlanetRecord,
  SpectralLetter,
  StarRecord,
} from './types';

/**
 * ============================================================================
 * ASCII GALAXY — REAL ASTRONOMICAL CATALOGS & RUNTIME CSV IMPORTER
 *
 * Embedded [REAL] data:
 *   - Sgr A* (Galactic Centre supermassive black hole)
 *   - Sol + Full Solar System (from solarSystemData.ts)
 *   - Nearby stars within ~25 ly (complete neighborhood)
 *   - Brightest named stars across the Milky Way
 *   - Curated list of ~100 known exoplanets across famous exoplanet systems
 *
 * Also supports runtime import ([F5]) of:
 *   - HYG Database CSV
 *   - Gaia Archive CSV
 *   - NASA Exoplanet Archive CSV
 * ============================================================================
 */

interface CompactStarSeed {
  id: string;
  name: string;
  desig?: string[];
  raDeg: number;
  decDeg: number;
  distLy: number;
  sp: string;
  massSol: number | null;
  radSol: number | null;
  lumSol: number | null;
  teffK: number | null;
  absMag: number | null;
  appMag: number | null;
  ageGyr?: number | null;
  feH?: number | null;
  mult?: number;
  pmRa?: number | null;
  pmDec?: number | null;
  rv?: number | null;
  approx?: boolean;
  note?: string;
}

interface CompactPlanetSeed {
  hostId: string;
  name: string;
  kind: PlanetKind;
  aAu: number;
  e?: number;
  massEarth: number | null;
  radEarth: number | null;
  teqK?: number | null;
  approx?: boolean;
  note?: string;
}

function parseSpectralLetter(sp: string): SpectralLetter {
  const u = sp.trim().toUpperCase();
  if (u.startsWith('BH')) return 'BH';
  if (u.startsWith('PSR')) return 'PSR';
  if (u.startsWith('D')) return 'D';
  if (u.includes('III') || u.includes('IA') || u.includes('IB') || u.includes('II')) {
    if (u[0] === 'K' || u[0] === 'M' || u[0] === 'G') return 'RG';
  }
  const ch = u[0];
  if (ch === 'O' || ch === 'B' || ch === 'A' || ch === 'F' || ch === 'G' || ch === 'K' || ch === 'M' || ch === 'L' || ch === 'T') {
    return ch;
  }
  return 'G';
}

function buildStarFromSeed(s: CompactStarSeed): StarRecord {
  const pos = raDecDistToGalacticLy(s.raDeg, s.decDeg, s.distLy);
  const rCyl = Math.hypot(pos.xLy, pos.yLy) || 1;
  const vCirc = galacticRotationSpeedKms(rCyl);
  const spLetter = parseSpectralLetter(s.sp);

  // Convert proper motion & RV to approximate galactocentric velocity if known, else LSR rotation
  const vxKms = vCirc * (pos.yLy / rCyl);
  const vyKms = vCirc * (-pos.xLy / rCyl);
  const vzKms = s.rv != null ? s.rv * 0.25 : 0;

  let lumSol = s.lumSol;
  if (lumSol == null && s.absMag != null) {
    lumSol = Math.pow(10, (4.83 - s.absMag) / 2.5);
  }
  let teff = s.teffK;
  if (teff == null) {
    if (spLetter === 'O') teff = 35000;
    else if (spLetter === 'B') teff = 15000;
    else if (spLetter === 'A') teff = 8500;
    else if (spLetter === 'F') teff = 6500;
    else if (spLetter === 'G') teff = 5600;
    else if (spLetter === 'K') teff = 4400;
    else if (spLetter === 'M') teff = 3200;
    else if (spLetter === 'D') teff = 11000;
    else if (spLetter === 'RG') teff = 4100;
  }

  const isBh = spLetter === 'BH';
  const massKg = s.massSol != null ? s.massSol * SOLAR_MASS_KG : null;
  const rsM = isBh && massKg != null ? (2 * G_CONST * massKg) / (C_LIGHT * C_LIGHT) : null;
  return {
    id: s.id,
    name: s.name,
    designations: s.desig ?? [s.name],
    provenance: 'REAL',
    approx: s.approx,
    xLy: pos.xLy,
    yLy: pos.yLy,
    zLy: pos.zLy,
    vxKms,
    vyKms,
    vzKms,
    pmRaMasYr: s.pmRa ?? null,
    pmDecMasYr: s.pmDec ?? null,
    rvKms: s.rv ?? null,
    spectralType: isBh ? 'stellar BH' : s.sp,
    spectralLetter: spLetter,
    luminosityClass: s.sp.includes('III')
      ? 'III (Giant)'
      : s.sp.includes('I')
        ? 'I (Supergiant)'
        : spLetter === 'D'
          ? 'VII (White Dwarf)'
          : spLetter === 'PSR' || isBh
            ? 'Compact Remnant'
            : 'V (Main Sequence)',
    massKg,
    radiusM: isBh && rsM != null ? rsM : s.radSol != null ? s.radSol * SOLAR_RADIUS_M : null,
    luminosityW: lumSol != null ? lumSol * SOLAR_LUM_W : null,
    teffK: isBh ? null : teff,
    absMag: isBh ? null : s.absMag,
    appMag: s.appMag,
    ageGyr: s.ageGyr ?? null,
    metallicityFeH: isBh ? null : (s.feH ?? null),
    rotationPeriodDays: null,
    composition: null,
    stage:
      spLetter === 'D'
        ? 'White Dwarf'
        : spLetter === 'PSR'
          ? 'Neutron Star / Pulsar'
          : isBh
            ? 'Stellar Black Hole'
            : spLetter === 'RG'
              ? 'Giant / Supergiant'
              : spLetter === 'L' || spLetter === 'T'
                ? 'Brown Dwarf'
                : 'Main Sequence',
    multiplicity: s.mult ?? 1,
    specialNote: s.note,
    isBlackHole: isBh || undefined,
    bhKind: isBh ? 'stellar BH' : undefined,
    jetsDefaultOn: false,
    hasAccretionDisc: isBh ? (s.mult ?? 1) > 1 : undefined,
    discInclinationDeg: isBh ? 75 : undefined,
  };
}

function buildPlanetFromSeed(p: CompactPlanetSeed, idx: number): PlanetRecord {
  const massKg = p.massEarth != null ? p.massEarth * EARTH_MASS_KG : null;
  const radiusM = p.radEarth != null ? p.radEarth * EARTH_RADIUS_M : null;
  return {
    id: `${p.hostId}_exo_${idx}`,
    name: p.name,
    designation: p.name,
    starId: p.hostId,
    kind: p.kind,
    provenance: 'REAL',
    approx: p.approx,
    massKg,
    radiusM,
    orbit: {
      aM: p.aAu * AU_M,
      e: p.e ?? 0.02,
      iRad: 0.02,
      omegaNodeRad: (idx * 1.1) % (Math.PI * 2),
      argPeriRad: (idx * 1.7) % (Math.PI * 2),
      m0Rad: (idx * 2.3) % (Math.PI * 2),
      epochJd: J2000_JD,
      provenance: 'REAL',
    },
    rotationPeriodHr: null,
    axialTiltDeg: null,
    albedo: 0.25,
    surfaceTempK: p.teqK != null ? [Math.round(p.teqK * 0.9), Math.round(p.teqK * 1.1)] : null,
    atmosphere: null,
    composition:
      p.kind === 'gas giant' || p.kind === 'hot Jupiter'
        ? 'Hydrogen / helium gas giant'
        : p.kind === 'ice giant' || p.kind === 'mini-Neptune'
          ? 'Volatile ice/gas envelope'
          : 'Rocky / terrestrial exoplanet',
    magneticField: 'Unknown',
    rings: null,
    moons: [],
    totalMoonCount: 0,
    notableFeatures: p.note,
  };
}

const SGR_A_MASS_SOL = 4.297e6;
const SGR_A_SCHWARZSCHILD_M = (2 * G_CONST * SGR_A_MASS_SOL * SOLAR_MASS_KG) / (C_LIGHT * C_LIGHT);
const DEG_TO_RAD = Math.PI / 180;

const M87_MASS_SOL = 6.5e9;
const M87_SCHWARZSCHILD_M = (2 * G_CONST * M87_MASS_SOL * SOLAR_MASS_KG) / (C_LIGHT * C_LIGHT);
const M87_POS = raDecDistToGalacticLy(187.70593, 12.39112, 55_000_000);

export const SGR_A_STAR: StarRecord = {
  id: 'star_sgra',
  name: 'Sagittarius A* (Sgr A*)',
  designations: ['Sgr A*', 'Galactic Centre SMBH'],
  provenance: 'REAL',
  xLy: 0,
  yLy: 0,
  zLy: 0,
  vxKms: 0,
  vyKms: 0,
  vzKms: 0,
  pmRaMasYr: -3.15,
  pmDecMasYr: -5.55,
  rvKms: 0,
  spectralType: 'SMBH',
  spectralLetter: 'BH',
  luminosityClass: 'Supermassive Black Hole',
  massKg: SGR_A_MASS_SOL * SOLAR_MASS_KG,
  radiusM: SGR_A_SCHWARZSCHILD_M,
  luminosityW: 1e29,
  teffK: null,
  absMag: null,
  appMag: null,
  ageGyr: 13.0,
  metallicityFeH: null,
  rotationPeriodDays: null,
  composition: null,
  stage: 'Supermassive Black Hole',
  multiplicity: 1,
  planets: [],
  planetsGenerated: true,
  isSgrAStar: true,
  isBlackHole: true,
  bhKind: 'SMBH',
  jetsDefaultOn: false,
  hasAccretionDisc: true,
  discInclinationDeg: 75,
  specialNote: `Milky Way central SMBH (~4.30e6 M_sun); Schwarzschild radius ~${(SGR_A_SCHWARZSCHILD_M / 1e3).toExponential(2)} km (~0.085 AU).`,
  companions: [
    {
      id: 'sgr_s2',
      name: 'S2 (S0-2)',
      spectralType: 'B0-2V',
      spectralLetter: 'B',
      massKg: 14.0 * SOLAR_MASS_KG,
      radiusM: 6.5 * SOLAR_RADIUS_M,
      luminosityW: 15_000 * SOLAR_LUM_W,
      teffK: 28_500,
      orbit: {
        aM: 1034.5 * AU_M, // P = 16.05 yr around 4.297e6 M_sun; pericentre ~119.4 AU (~120 AU)
        e: 0.88466,
        iRad: 134.57 * DEG_TO_RAD,
        omegaNodeRad: 228.17 * DEG_TO_RAD,
        argPeriRad: 66.26 * DEG_TO_RAD,
        m0Rad: 0,
        epochJd: 2458257.5, // 2018-05-19 pericentre passage
        provenance: 'REAL',
      },
      provenance: 'REAL',
      specialNote: 'Bright B-type S-star orbiting Sgr A* every 16.05 yr; ~120 AU pericentre at ~7,650 km/s (GRAVITY/Keck).',
    },
    {
      id: 'sgr_s1',
      name: 'S1 (S0-1)',
      spectralType: 'B0-2V',
      spectralLetter: 'B',
      massKg: 15.0 * SOLAR_MASS_KG,
      radiusM: 7.0 * SOLAR_RADIUS_M,
      luminosityW: 18_000 * SOLAR_LUM_W,
      teffK: 29_000,
      orbit: {
        aM: 3300 * AU_M,
        e: 0.556,
        iRad: 119.1 * DEG_TO_RAD,
        omegaNodeRad: 342.0 * DEG_TO_RAD,
        argPeriRad: 122.3 * DEG_TO_RAD,
        m0Rad: 1.4,
        epochJd: J2000_JD,
        provenance: 'REAL',
      },
      provenance: 'REAL',
      approx: true,
      specialNote: 'Bright early B-star in S-cluster orbiting Sgr A* (~94 yr period, approx orbital elements).',
    },
    {
      id: 'sgr_s14',
      name: 'S14 (S0-16)',
      spectralType: 'B4-6V',
      spectralLetter: 'B',
      massKg: 8.0 * SOLAR_MASS_KG,
      radiusM: 4.0 * SOLAR_RADIUS_M,
      luminosityW: 2_500 * SOLAR_LUM_W,
      teffK: 16_000,
      orbit: {
        aM: 2280 * AU_M,
        e: 0.976,
        iRad: 100.6 * DEG_TO_RAD,
        omegaNodeRad: 226.4 * DEG_TO_RAD,
        argPeriRad: 334.6 * DEG_TO_RAD,
        m0Rad: 2.9,
        epochJd: J2000_JD,
        provenance: 'REAL',
      },
      provenance: 'REAL',
      approx: true,
      specialNote: 'Extreme-eccentricity (e~0.976) S-star plunging within ~55 AU of Sgr A* (approx elements).',
    },
    {
      id: 'sgr_s38',
      name: 'S38',
      spectralType: 'B6V',
      spectralLetter: 'B',
      massKg: 6.5 * SOLAR_MASS_KG,
      radiusM: 3.4 * SOLAR_RADIUS_M,
      luminosityW: 1_200 * SOLAR_LUM_W,
      teffK: 14_000,
      orbit: {
        aM: 1160 * AU_M,
        e: 0.820,
        iRad: 171.1 * DEG_TO_RAD,
        omegaNodeRad: 101.1 * DEG_TO_RAD,
        argPeriRad: 18.0 * DEG_TO_RAD,
        m0Rad: 4.1,
        epochJd: J2000_JD,
        provenance: 'REAL',
      },
      provenance: 'REAL',
      approx: true,
      specialNote: 'Short-period S-star (~19.2 yr orbit) used for Galactic Centre potential tests (approx).',
    },
    {
      id: 'sgr_s55',
      name: 'S55 (S0-102)',
      spectralType: 'B8V',
      spectralLetter: 'B',
      massKg: 4.5 * SOLAR_MASS_KG,
      radiusM: 2.8 * SOLAR_RADIUS_M,
      luminosityW: 600 * SOLAR_LUM_W,
      teffK: 12_000,
      orbit: {
        aM: 880 * AU_M,
        e: 0.721,
        iRad: 150.1 * DEG_TO_RAD,
        omegaNodeRad: 325.5 * DEG_TO_RAD,
        argPeriRad: 331.5 * DEG_TO_RAD,
        m0Rad: 0.8,
        epochJd: J2000_JD,
        provenance: 'REAL',
      },
      provenance: 'REAL',
      approx: true,
      specialNote: 'Compact ~12.8 yr period S-star in the central arcsecond around Sgr A* (approx).',
    },
    {
      id: 'sgr_s4711',
      name: 'S4711',
      spectralType: 'B8-9V',
      spectralLetter: 'B',
      massKg: 2.2 * SOLAR_MASS_KG,
      radiusM: 2.0 * SOLAR_RADIUS_M,
      luminosityW: 90 * SOLAR_LUM_W,
      teffK: 10_500,
      orbit: {
        aM: 615 * AU_M,
        e: 0.768,
        iRad: 114.7 * DEG_TO_RAD,
        omegaNodeRad: 20.1 * DEG_TO_RAD,
        argPeriRad: 131.6 * DEG_TO_RAD,
        m0Rad: 5.1,
        epochJd: J2000_JD,
        provenance: 'REAL',
      },
      provenance: 'REAL',
      approx: true,
      specialNote: 'Sub-8-year S-star (P ~ 7.6 yr) deep inside Sgr A* nuclear potential (approx).',
    },
  ],
};

export const M87_STAR: StarRecord = {
  id: 'star_m87',
  name: 'M87* (Powehi)',
  designations: ['M87*', 'Virgo A*', 'Powehi', 'NGC 4486 Core'],
  provenance: 'REAL',
  xLy: M87_POS.xLy,
  yLy: M87_POS.yLy,
  zLy: M87_POS.zLy,
  vxKms: 0,
  vyKms: 0,
  vzKms: 0,
  pmRaMasYr: null,
  pmDecMasYr: null,
  rvKms: 1284,
  spectralType: 'SMBH',
  spectralLetter: 'BH',
  luminosityClass: 'Supermassive Black Hole',
  massKg: M87_MASS_SOL * SOLAR_MASS_KG,
  radiusM: M87_SCHWARZSCHILD_M,
  luminosityW: 2.7e35,
  teffK: null,
  absMag: null,
  appMag: null,
  ageGyr: 13.0,
  metallicityFeH: null,
  rotationPeriodDays: null,
  composition: null,
  stage: 'Supermassive Black Hole',
  multiplicity: 1,
  planets: [],
  planetsGenerated: true,
  isBlackHole: true,
  bhKind: 'SMBH',
  isExtragalactic: true,
  jetsDefaultOn: true,
  hasAccretionDisc: true,
  discInclinationDeg: 73,
  specialNote: 'First black hole shadow directly imaged by EHT (~6.5e9 M_sun in M87, ~55 Mly, 5,000 ly relativistic jet).',
};

// Known stars within ~25 ly + brightest named stars + famous exoplanet hosts
const REAL_STAR_SEEDS: readonly CompactStarSeed[] = [
  // === NEARBY STARS (< 25 ly) ===
  { id: 'star_proxima', name: 'Proxima Centauri', desig: ['Alpha Cen C', 'GJ 551', 'HIP 70890'], raDeg: 217.429, decDeg: -62.679, distLy: 4.2465, sp: 'M5.5Ve', massSol: 0.1221, radSol: 0.1542, lumSol: 0.00155, teffK: 2992, absMag: 15.60, appMag: 11.13, ageGyr: 4.85, feH: 0.21, mult: 3, pmRa: -3781, pmDec: 769, rv: -22.2, note: 'Nearest known star to Sol; part of Alpha Centauri triple system.' },
  { id: 'star_alpha_cen_a', name: 'Alpha Centauri A', desig: ['Rigil Kentaurus', 'HD 128620', 'HIP 71683', 'GJ 559A'], raDeg: 219.902, decDeg: -60.834, distLy: 4.344, sp: 'G2V', massSol: 1.0788, radSol: 1.2175, lumSol: 1.519, teffK: 5790, absMag: 4.38, appMag: -0.01, ageGyr: 5.3, feH: 0.20, mult: 3, pmRa: -3679, pmDec: 473, rv: -21.4 },
  { id: 'star_alpha_cen_b', name: 'Alpha Centauri B', desig: ['Toliman', 'HD 128621', 'HIP 71681', 'GJ 559B'], raDeg: 219.896, decDeg: -60.838, distLy: 4.344, sp: 'K1V', massSol: 0.9092, radSol: 0.8591, lumSol: 0.500, teffK: 5260, absMag: 5.71, appMag: 1.33, ageGyr: 5.3, feH: 0.23, mult: 3, pmRa: -3614, pmDec: 803, rv: -21.4 },
  { id: 'star_barnard', name: "Barnard's Star", desig: ['GJ 699', 'HIP 87937'], raDeg: 269.452, decDeg: 4.693, distLy: 5.9629, sp: 'M4.0Ve', massSol: 0.144, radSol: 0.196, lumSol: 0.0035, teffK: 3134, absMag: 13.21, appMag: 9.51, ageGyr: 10.0, feH: -0.39, pmRa: -801.5, pmDec: 10362.5, rv: -110.5, note: 'Highest proper motion of any known star (10.36 arcsec/yr).' },
  { id: 'star_luhman16', name: 'Luhman 16', desig: ['WISE 1049-5319'], raDeg: 162.329, decDeg: -53.319, distLy: 6.503, sp: 'L7.5', massSol: 0.032, radSol: 0.085, lumSol: 0.00002, teffK: 1350, absMag: 17.8, appMag: 14.9, mult: 2, approx: true, note: 'Closest known brown dwarf binary.' },
  { id: 'star_wise0855', name: 'WISE 0855-0714', desig: ['WISE J085510.83-071442.5'], raDeg: 133.795, decDeg: -7.245, distLy: 7.42, sp: 'Y2', massSol: 0.005, radSol: 0.1, lumSol: 1e-6, teffK: 250, absMag: 24.0, appMag: 23.0, approx: true, note: 'Coldest known sub-brown dwarf (~250 K).' },
  { id: 'star_wolf359', name: 'Wolf 359', desig: ['CN Leonis', 'GJ 406'], raDeg: 164.12, decDeg: 7.015, distLy: 7.856, sp: 'M6.0V', massSol: 0.11, radSol: 0.144, lumSol: 0.00106, teffK: 2749, absMag: 16.65, appMag: 13.54, pmRa: -3842, pmDec: -2725, rv: 19.3 },
  { id: 'star_lalande21185', name: 'Lalande 21185', desig: ['HD 95735', 'HIP 54035', 'GJ 411'], raDeg: 165.834, decDeg: 35.969, distLy: 8.304, sp: 'M2.0V', massSol: 0.39, radSol: 0.393, lumSol: 0.022, teffK: 3547, absMag: 10.48, appMag: 7.52, pmRa: -580, pmDec: -4766, rv: -84.7 },
  { id: 'star_sirius_a', name: 'Sirius A', desig: ['Alpha CMa A', 'HD 48915', 'HIP 32349', 'GJ 244A'], raDeg: 101.287, decDeg: -16.716, distLy: 8.60, sp: 'A1V', massSol: 2.063, radSol: 1.711, lumSol: 25.4, teffK: 9940, absMag: 1.42, appMag: -1.46, ageGyr: 0.242, feH: 0.50, mult: 2, pmRa: -546, pmDec: -1223, rv: -5.5, note: 'Brightest star in Earth night sky.' },
  { id: 'star_sirius_b', name: 'Sirius B', desig: ['Alpha CMa B', 'GJ 244B'], raDeg: 101.288, decDeg: -16.717, distLy: 8.60, sp: 'DA2', massSol: 1.018, radSol: 0.0084, lumSol: 0.056, teffK: 25200, absMag: 11.18, appMag: 8.44, ageGyr: 0.242, mult: 2 },
  { id: 'star_luyten726', name: 'Luyten 726-8', desig: ['UV Ceti', 'GJ 65'], raDeg: 24.757, decDeg: -17.95, distLy: 8.791, sp: 'M5.5V', massSol: 0.102, radSol: 0.14, lumSol: 0.0012, teffK: 2800, absMag: 15.4, appMag: 12.54, mult: 2, approx: true },
  { id: 'star_ross154', name: 'Ross 154', desig: ['V1216 Sgr', 'HIP 92403', 'GJ 729'], raDeg: 282.456, decDeg: -23.836, distLy: 9.706, sp: 'M3.5Ve', massSol: 0.17, radSol: 0.24, lumSol: 0.0038, teffK: 3340, absMag: 13.07, appMag: 10.43, pmRa: 639, pmDec: -194, rv: -10.7 },
  { id: 'star_ross248', name: 'Ross 248', desig: ['HH Andromedae', 'GJ 905'], raDeg: 355.479, decDeg: 44.178, distLy: 10.305, sp: 'M5.5V', massSol: 0.136, radSol: 0.16, lumSol: 0.0018, teffK: 2799, absMag: 14.79, appMag: 12.29 },
  { id: 'star_eps_eri', name: 'Epsilon Eridani', desig: ['Ran', 'HD 22049', 'HIP 16537', 'GJ 144'], raDeg: 53.232, decDeg: -9.458, distLy: 10.50, sp: 'K2V', massSol: 0.82, radSol: 0.735, lumSol: 0.34, teffK: 5084, absMag: 6.19, appMag: 3.73, ageGyr: 0.6, feH: -0.13, pmRa: -975, pmDec: 19, rv: 16.4 },
  { id: 'star_lacaille9352', name: 'Lacaille 9352', desig: ['HD 217987', 'HIP 114046', 'GJ 887'], raDeg: 346.467, decDeg: -35.853, distLy: 10.72, sp: 'M0.5V', massSol: 0.489, radSol: 0.471, lumSol: 0.036, teffK: 3688, absMag: 9.76, appMag: 7.34, pmRa: 6766, pmDec: 1327, rv: 8.8 },
  { id: 'star_ross128', name: 'Ross 128', desig: ['FI Virginis', 'HIP 57548', 'GJ 447'], raDeg: 176.935, decDeg: 0.804, distLy: 11.01, sp: 'M4V', massSol: 0.168, radSol: 0.197, lumSol: 0.0036, teffK: 3192, absMag: 13.51, appMag: 11.15 },
  { id: 'star_ez_aqr', name: 'EZ Aquarii', desig: ['GJ 866'], raDeg: 339.64, decDeg: -15.30, distLy: 11.11, sp: 'M5V', massSol: 0.12, radSol: 0.15, lumSol: 0.001, teffK: 2900, absMag: 15.33, appMag: 13.03, mult: 3, approx: true },
  { id: 'star_61cyg_a', name: '61 Cygni A', desig: ['HD 201091', 'HIP 104214', 'GJ 820A'], raDeg: 316.725, decDeg: 38.749, distLy: 11.404, sp: 'K5V', massSol: 0.70, radSol: 0.665, lumSol: 0.153, teffK: 4526, absMag: 7.49, appMag: 5.21, mult: 2, pmRa: 4168, pmDec: 3269, rv: -65.7 },
  { id: 'star_procyon', name: 'Procyon A', desig: ['Alpha CMi A', 'HD 61421', 'HIP 37279', 'GJ 280A'], raDeg: 114.825, decDeg: 5.225, distLy: 11.46, sp: 'F5IV-V', massSol: 1.499, radSol: 2.048, lumSol: 6.93, teffK: 6530, absMag: 2.66, appMag: 0.34, mult: 2, pmRa: -714, pmDec: -1036, rv: -3.2 },
  { id: 'star_struve2398', name: 'Struve 2398 A', desig: ['HD 173739', 'HIP 91768', 'GJ 725A'], raDeg: 280.694, decDeg: 59.63, distLy: 11.49, sp: 'M3.0V', massSol: 0.33, radSol: 0.35, lumSol: 0.015, teffK: 3441, absMag: 11.16, appMag: 8.94, mult: 2 },
  { id: 'star_groom34', name: 'Groombridge 34 A', desig: ['GX And', 'HD 1326', 'HIP 1475', 'GJ 15A'], raDeg: 4.595, decDeg: 44.023, distLy: 11.62, sp: 'M1.5V', massSol: 0.38, radSol: 0.38, lumSol: 0.022, teffK: 3600, absMag: 10.32, appMag: 8.08, mult: 2 },
  { id: 'star_eps_ind', name: 'Epsilon Indi', desig: ['HD 209100', 'HIP 108870', 'GJ 845'], raDeg: 330.84, decDeg: -56.786, distLy: 11.87, sp: 'K5V', massSol: 0.762, radSol: 0.732, lumSol: 0.22, teffK: 4630, absMag: 6.89, appMag: 4.69, mult: 3, pmRa: 3966, pmDec: -2536, rv: -40.4 },
  { id: 'star_tau_ceti', name: 'Tau Ceti', desig: ['HD 10700', 'HIP 8102', 'GJ 71'], raDeg: 26.017, decDeg: -15.937, distLy: 11.91, sp: 'G8V', massSol: 0.783, radSol: 0.793, lumSol: 0.488, teffK: 5344, absMag: 5.69, appMag: 3.50, ageGyr: 5.8, feH: -0.55, pmRa: -1721, pmDec: 854, rv: -16.6 },
  { id: 'star_gj1061', name: 'GJ 1061', desig: ['LHS 1565'], raDeg: 53.998, decDeg: -44.513, distLy: 11.98, sp: 'M5.5V', massSol: 0.12, radSol: 0.156, lumSol: 0.0017, teffK: 2953, absMag: 15.26, appMag: 13.09 },
  { id: 'star_yz_ceti', name: 'YZ Ceti', desig: ['GJ 54.1', 'HIP 5643'], raDeg: 18.128, decDeg: -16.999, distLy: 12.12, sp: 'M4.5V', massSol: 0.13, radSol: 0.168, lumSol: 0.0022, teffK: 3056, absMag: 14.25, appMag: 12.10 },
  { id: 'star_luyten', name: "Luyten's Star", desig: ['GJ 273', 'HIP 36208'], raDeg: 111.852, decDeg: 5.226, distLy: 12.35, sp: 'M3.5V', massSol: 0.29, radSol: 0.293, lumSol: 0.0088, teffK: 3382, absMag: 11.97, appMag: 9.87 },
  { id: 'star_teegarden', name: "Teegarden's Star", desig: ['SO 0253+1652'], raDeg: 43.253, decDeg: 16.881, distLy: 12.50, sp: 'M7.0V', massSol: 0.089, radSol: 0.107, lumSol: 0.00073, teffK: 2904, absMag: 17.22, appMag: 15.14 },
  { id: 'star_kapteyn', name: "Kapteyn's Star", desig: ['HD 33793', 'HIP 24186', 'GJ 191'], raDeg: 77.919, decDeg: -45.018, distLy: 12.83, sp: 'sdM1', massSol: 0.281, radSol: 0.291, lumSol: 0.012, teffK: 3570, absMag: 10.87, appMag: 8.85, ageGyr: 11.5, feH: -0.86, rv: 245.2, note: 'Ancient halo subdwarf passing near Sol at high velocity.' },
  { id: 'star_wolf1061', name: 'Wolf 1061', desig: ['GJ 628', 'HIP 80824'], raDeg: 247.575, decDeg: -12.662, distLy: 14.05, sp: 'M3V', massSol: 0.294, radSol: 0.307, lumSol: 0.010, teffK: 3342, absMag: 11.93, appMag: 10.07 },
  { id: 'star_vanmaanen', name: "Van Maanen's Star", desig: ['GJ 35', 'HIP 3829'], raDeg: 12.291, decDeg: 5.388, distLy: 14.07, sp: 'DZ8', massSol: 0.68, radSol: 0.011, lumSol: 0.00017, teffK: 6220, absMag: 14.21, appMag: 12.38, note: 'Closest solitary white dwarf to Sol.' },
  { id: 'star_gliese674', name: 'Gliese 674', desig: ['GJ 674', 'HIP 85523'], raDeg: 262.166, decDeg: -46.895, distLy: 14.85, sp: 'M2.5V', massSol: 0.35, radSol: 0.36, lumSol: 0.016, teffK: 3404, absMag: 11.09, appMag: 9.38 },
  { id: 'star_gliese876', name: 'Gliese 876', desig: ['IL Aquarii', 'HIP 113020', 'GJ 876'], raDeg: 343.32, decDeg: -14.264, distLy: 15.24, sp: 'M4V', massSol: 0.37, radSol: 0.376, lumSol: 0.013, teffK: 3294, absMag: 11.81, appMag: 10.17 },
  { id: 'star_gliese832', name: 'Gliese 832', desig: ['HD 204961', 'HIP 106440', 'GJ 832'], raDeg: 323.391, decDeg: -49.009, distLy: 16.20, sp: 'M1.5V', massSol: 0.45, radSol: 0.44, lumSol: 0.028, teffK: 3472, absMag: 10.19, appMag: 8.66 },
  { id: 'star_40eri', name: '40 Eridani A', desig: ['Keid', 'HD 26965', 'HIP 19849', 'GJ 166A'], raDeg: 63.818, decDeg: -7.653, distLy: 16.34, sp: 'K0.5V', massSol: 0.78, radSol: 0.81, lumSol: 0.40, teffK: 5147, absMag: 5.92, appMag: 4.43, mult: 3 },
  { id: 'star_70oph', name: '70 Ophiuchi A', desig: ['HD 165341', 'HIP 88601', 'GJ 702A'], raDeg: 271.363, decDeg: 2.50, distLy: 16.69, sp: 'K0V', massSol: 0.90, radSol: 0.86, lumSol: 0.52, teffK: 5300, absMag: 5.50, appMag: 4.03, mult: 2 },
  { id: 'star_altair', name: 'Altair', desig: ['Alpha Aquilae', 'HD 187642', 'HIP 97649'], raDeg: 297.696, decDeg: 8.868, distLy: 16.73, sp: 'A7V', massSol: 1.86, radSol: 1.83, lumSol: 10.6, teffK: 7550, absMag: 2.21, appMag: 0.76, ageGyr: 1.0, pmRa: 536, pmDec: 385, rv: -26.1, note: 'Rapidly rotating oblate A-type star (~9 hour rotation).' },
  { id: 'star_sigma_dra', name: 'Sigma Draconis', desig: ['Alsafi', 'HD 185144', 'HIP 96100'], raDeg: 293.09, decDeg: 69.661, distLy: 18.80, sp: 'K0V', massSol: 0.84, radSol: 0.78, lumSol: 0.43, teffK: 5287, absMag: 5.87, appMag: 4.67 },
  { id: 'star_gliese581', name: 'Gliese 581', desig: ['HO Librae', 'HIP 74995', 'GJ 581'], raDeg: 229.862, decDeg: -7.722, distLy: 20.55, sp: 'M3V', massSol: 0.31, radSol: 0.30, lumSol: 0.013, teffK: 3480, absMag: 11.56, appMag: 10.56 },
  { id: 'star_eta_cas', name: 'Eta Cassiopeiae A', desig: ['Achird', 'HD 4614', 'HIP 3821'], raDeg: 12.276, decDeg: 57.815, distLy: 19.42, sp: 'G0V', massSol: 0.97, radSol: 1.04, lumSol: 1.23, teffK: 5973, absMag: 4.59, appMag: 3.44, mult: 2 },
  { id: 'star_gliese667c', name: 'Gliese 667 C', desig: ['GJ 667C'], raDeg: 259.745, decDeg: -34.997, distLy: 23.62, sp: 'M1.5V', massSol: 0.33, radSol: 0.42, lumSol: 0.0137, teffK: 3350, absMag: 11.03, appMag: 10.22, mult: 3 },

  // === FAMOUS EXOPLANET HOSTS (> 25 ly) ===
  { id: 'star_fomalhaut', name: 'Fomalhaut', desig: ['Alpha PsA', 'HD 216956', 'HIP 113368'], raDeg: 344.413, decDeg: -29.622, distLy: 25.13, sp: 'A3V', massSol: 1.92, radSol: 1.84, lumSol: 16.6, teffK: 8590, absMag: 1.72, appMag: 1.16, ageGyr: 0.44 },
  { id: 'star_vega', name: 'Vega', desig: ['Alpha Lyrae', 'HD 172167', 'HIP 91262'], raDeg: 279.235, decDeg: 38.784, distLy: 25.04, sp: 'A0Va', massSol: 2.135, radSol: 2.362, lumSol: 40.12, teffK: 9602, absMag: 0.58, appMag: 0.03, ageGyr: 0.455 },
  { id: 'star_pollux', name: 'Pollux', desig: ['Beta Geminorum', 'HD 62509', 'HIP 37826'], raDeg: 116.329, decDeg: 28.026, distLy: 33.78, sp: 'K0III', massSol: 1.91, radSol: 9.06, lumSol: 32.7, teffK: 4666, absMag: 1.09, appMag: 1.14 },
  { id: 'star_trappist1', name: 'TRAPPIST-1', desig: ['2MASS J23062928-0502285'], raDeg: 346.622, decDeg: -5.041, distLy: 40.66, sp: 'M8V', massSol: 0.0898, radSol: 0.1192, lumSol: 0.00055, teffK: 2566, absMag: 18.4, appMag: 18.8, ageGyr: 7.6, feH: 0.04, note: 'Seven Earth-sized resonant temperate planets (b through h).' },
  { id: 'star_55cnc', name: '55 Cancri A', desig: ['Copernicus', 'HD 75732', 'HIP 43587'], raDeg: 133.149, decDeg: 28.331, distLy: 41.06, sp: 'G8V', massSol: 0.905, radSol: 0.943, lumSol: 0.582, teffK: 5172, absMag: 5.47, appMag: 5.95, feH: 0.35, mult: 2 },
  { id: 'star_gj1214', name: 'GJ 1214', desig: ['LHS 3275'], raDeg: 258.829, decDeg: 4.964, distLy: 47.7, sp: 'M4.5V', massSol: 0.178, radSol: 0.215, lumSol: 0.0033, teffK: 3026, absMag: 13.8, appMag: 14.71 },
  { id: 'star_lhs1140', name: 'LHS 1140', desig: ['GJ 3053'], raDeg: 11.247, decDeg: -15.271, distLy: 48.9, sp: 'M4.5V', massSol: 0.184, radSol: 0.216, lumSol: 0.0044, teffK: 3096, absMag: 13.3, appMag: 14.18 },
  { id: 'star_51peg', name: '51 Pegasi', desig: ['Helvetios', 'HD 217014', 'HIP 113357'], raDeg: 344.367, decDeg: 20.769, distLy: 50.6, sp: 'G2IV', massSol: 1.12, radSol: 1.24, lumSol: 1.36, teffK: 5793, absMag: 4.51, appMag: 5.46, feH: 0.20, note: 'First main-sequence star discovered with an exoplanet (51 Peg b, 1995).' },
  { id: 'star_betapic', name: 'Beta Pictoris', desig: ['HD 39060', 'HIP 27321'], raDeg: 86.821, decDeg: -51.066, distLy: 63.4, sp: 'A6V', massSol: 1.75, radSol: 1.80, lumSol: 8.7, teffK: 8052, absMag: 2.42, appMag: 3.86, ageGyr: 0.023, note: 'Young star with edge-on debris disk and directly imaged giant planets.' },
  { id: 'star_hd189733', name: 'HD 189733', desig: ['V452 Vul', 'HIP 98505'], raDeg: 300.182, decDeg: 22.711, distLy: 64.5, sp: 'K2V', massSol: 0.806, radSol: 0.756, lumSol: 0.34, teffK: 5052, absMag: 6.26, appMag: 7.67, mult: 2 },
  { id: 'star_toi700', name: 'TOI-700', desig: ['TIC 150428135'], raDeg: 97.097, decDeg: -65.579, distLy: 101.6, sp: 'M2V', massSol: 0.415, radSol: 0.42, lumSol: 0.023, teffK: 3480, absMag: 10.6, appMag: 13.1 },
  { id: 'star_k2_18', name: 'K2-18', desig: ['EPIC 201912552'], raDeg: 172.56, decDeg: 7.588, distLy: 124.2, sp: 'M2.8V', massSol: 0.495, radSol: 0.444, lumSol: 0.023, teffK: 3457, absMag: 10.6, appMag: 13.5 },
  { id: 'star_hr8799', name: 'HR 8799', desig: ['V342 Peg', 'HD 218396', 'HIP 114189'], raDeg: 346.87, decDeg: 21.134, distLy: 133.3, sp: 'A5V', massSol: 1.47, radSol: 1.34, lumSol: 4.92, teffK: 7430, absMag: 2.98, appMag: 5.96, ageGyr: 0.03, note: 'Four directly imaged super-Jupiter exoplanets (b, c, d, e).' },
  { id: 'star_hd209458', name: 'HD 209458', desig: ['V376 Peg', 'HIP 108859'], raDeg: 330.795, decDeg: 18.884, distLy: 157.0, sp: 'G0V', massSol: 1.148, radSol: 1.20, lumSol: 1.77, teffK: 6065, absMag: 4.28, appMag: 7.65, note: 'First transiting exoplanet host (Osiris / HD 209458 b).' },
  { id: 'star_kepler186', name: 'Kepler-186', desig: ['KOI-571'], raDeg: 298.653, decDeg: 43.955, distLy: 579, sp: 'M1V', massSol: 0.544, radSol: 0.523, lumSol: 0.055, teffK: 3755, absMag: 9.0, appMag: 15.29, note: 'Host of Kepler-186f, first validated Earth-size planet in habitable zone.' },
  { id: 'star_kepler22', name: 'Kepler-22', desig: ['KOI-87'], raDeg: 289.217, decDeg: 47.884, distLy: 635, sp: 'G5V', massSol: 0.97, radSol: 0.98, lumSol: 0.79, teffK: 5518, absMag: 5.2, appMag: 11.66 },
  { id: 'star_wasp121', name: 'WASP-121', desig: ['Tylos', 'CD-38 3220'], raDeg: 107.6, decDeg: -39.097, distLy: 858, sp: 'F6V', massSol: 1.358, radSol: 1.458, lumSol: 3.3, teffK: 6460, absMag: 3.4, appMag: 10.44 },
  { id: 'star_wasp12', name: 'WASP-12', desig: ['TIC 86396382'], raDeg: 97.637, decDeg: 29.672, distLy: 1410, sp: 'G0V', massSol: 1.434, radSol: 1.657, lumSol: 3.5, teffK: 6360, absMag: 3.5, appMag: 11.69 },
  { id: 'star_kepler452', name: 'Kepler-452', desig: ['KOI-7016'], raDeg: 296.004, decDeg: 44.278, distLy: 1799, sp: 'G2V', massSol: 1.037, radSol: 1.11, lumSol: 1.2, teffK: 5757, absMag: 4.7, appMag: 13.43 },

  // === BRIGHTEST & ICONIC NAMED STARS ACROSS THE GALAXY ===
  { id: 'star_arcturus', name: 'Arcturus', desig: ['Alpha Bootis', 'HD 124897', 'HIP 69673'], raDeg: 213.915, decDeg: 19.182, distLy: 36.7, sp: 'K1.5III', massSol: 1.08, radSol: 25.4, lumSol: 170, teffK: 4286, absMag: -0.31, appMag: -0.05, ageGyr: 7.1 },
  { id: 'star_capella', name: 'Capella', desig: ['Alpha Aurigae', 'HD 34029', 'HIP 24608'], raDeg: 79.172, decDeg: 45.998, distLy: 42.9, sp: 'G8III', massSol: 2.57, radSol: 11.98, lumSol: 78.7, teffK: 4970, absMag: -0.48, appMag: 0.08, mult: 4 },
  { id: 'star_aldebaran', name: 'Aldebaran', desig: ['Alpha Tauri', 'HD 29139', 'HIP 21421'], raDeg: 68.98, decDeg: 16.509, distLy: 65.3, sp: 'K5III', massSol: 1.16, radSol: 45.1, lumSol: 439, teffK: 3910, absMag: -0.64, appMag: 0.86 },
  { id: 'star_regulus', name: 'Regulus', desig: ['Alpha Leonis', 'HD 87901', 'HIP 49669'], raDeg: 152.093, decDeg: 11.967, distLy: 79.3, sp: 'B8IVn', massSol: 3.8, radSol: 3.09, lumSol: 288, teffK: 12460, absMag: -0.57, appMag: 1.35, mult: 4 },
  { id: 'star_castor', name: 'Castor', desig: ['Alpha Geminorum', 'HD 60179', 'HIP 36850'], raDeg: 113.649, decDeg: 31.888, distLy: 50.9, sp: 'A1V', massSol: 2.76, radSol: 2.4, lumSol: 52.4, teffK: 10286, absMag: 0.59, appMag: 1.58, mult: 6 },
  { id: 'star_achernar', name: 'Achernar', desig: ['Alpha Eridani', 'HD 10144', 'HIP 7588'], raDeg: 24.429, decDeg: -57.237, distLy: 139, sp: 'B6Vep', massSol: 6.7, radSol: 9.16, lumSol: 3150, teffK: 15000, absMag: -2.77, appMag: 0.46 },
  { id: 'star_spica', name: 'Spica', desig: ['Alpha Virginis', 'HD 116658', 'HIP 65474'], raDeg: 201.298, decDeg: -11.161, distLy: 250, sp: 'B1III-IV', massSol: 11.43, radSol: 7.47, lumSol: 20512, teffK: 25300, absMag: -3.55, appMag: 0.97, mult: 2 },
  { id: 'star_canopus', name: 'Canopus', desig: ['Alpha Carinae', 'HD 45348', 'HIP 30438'], raDeg: 95.988, decDeg: -52.696, distLy: 310, sp: 'A9II', massSol: 8.0, radSol: 71, lumSol: 10700, teffK: 7400, absMag: -5.71, appMag: -0.74 },
  { id: 'star_polaris', name: 'Polaris', desig: ['Alpha Ursae Minoris', 'HD 8890', 'HIP 11767'], raDeg: 37.955, decDeg: 89.264, distLy: 433, sp: 'F7Ib', massSol: 5.4, radSol: 37.5, lumSol: 1260, teffK: 6015, absMag: -3.6, appMag: 1.98, mult: 3 },
  { id: 'star_hadar', name: 'Hadar (Beta Cen)', desig: ['Beta Centauri', 'HD 122451', 'HIP 68702'], raDeg: 210.956, decDeg: -60.373, distLy: 390, sp: 'B1III', massSol: 12.0, radSol: 9.0, lumSol: 41700, teffK: 25000, absMag: -5.42, appMag: 0.61, mult: 3 },
  { id: 'star_acrux', name: 'Acrux', desig: ['Alpha Crucis', 'HD 108248', 'HIP 60718'], raDeg: 186.65, decDeg: -63.099, distLy: 320, sp: 'B0.5IV', massSol: 17.8, radSol: 8.4, lumSol: 25000, teffK: 28000, absMag: -4.19, appMag: 0.76, mult: 3 },
  { id: 'star_mimosa', name: 'Mimosa (Beta Cru)', desig: ['Beta Crucis', 'HD 111123', 'HIP 62434'], raDeg: 191.93, decDeg: -59.689, distLy: 280, sp: 'B0.5III', massSol: 16.0, radSol: 8.4, lumSol: 34000, teffK: 27000, absMag: -3.92, appMag: 1.25, mult: 2 },
  { id: 'star_bellatrix', name: 'Bellatrix', desig: ['Gamma Orionis', 'HD 35468', 'HIP 25336'], raDeg: 81.283, decDeg: 6.35, distLy: 250, sp: 'B2III', massSol: 8.6, radSol: 5.75, lumSol: 9211, teffK: 22000, absMag: -2.78, appMag: 1.64 },
  { id: 'star_betelgeuse', name: 'Betelgeuse', desig: ['Alpha Orionis', 'HD 39801', 'HIP 27989'], raDeg: 88.793, decDeg: 7.407, distLy: 548, sp: 'M1-2Ia-ab', massSol: 16.5, radSol: 764, lumSol: 126000, teffK: 3600, absMag: -5.85, appMag: 0.50, ageGyr: 0.01, approx: true },
  { id: 'star_antares', name: 'Antares', desig: ['Alpha Scorpii', 'HD 148478', 'HIP 80763'], raDeg: 247.352, decDeg: -26.432, distLy: 550, sp: 'M1.5Iab', massSol: 12.0, radSol: 680, lumSol: 75900, teffK: 3660, absMag: -5.28, appMag: 0.96, mult: 2, approx: true },
  { id: 'star_rigel', name: 'Rigel', desig: ['Beta Orionis', 'HD 34085', 'HIP 24436'], raDeg: 78.634, decDeg: -8.202, distLy: 863, sp: 'B8Ia', massSol: 21.0, radSol: 78.9, lumSol: 120000, teffK: 12100, absMag: -7.84, appMag: 0.13, mult: 4 },
  { id: 'star_alnilam', name: 'Alnilam', desig: ['Epsilon Orionis', 'HD 37128', 'HIP 26311'], raDeg: 84.053, decDeg: -1.202, distLy: 2000, sp: 'B0Ia', massSol: 40.0, radSol: 32.4, lumSol: 537000, teffK: 27500, absMag: -6.89, appMag: 1.69, approx: true },
  { id: 'star_alnitak', name: 'Alnitak', desig: ['Zeta Orionis', 'HD 37742', 'HIP 26727'], raDeg: 85.19, decDeg: -1.943, distLy: 1260, sp: 'O9.7Ib', massSol: 33.0, radSol: 20.0, lumSol: 250000, teffK: 29500, absMag: -6.0, appMag: 1.77, mult: 3 },
  { id: 'star_mintaka', name: 'Mintaka', desig: ['Delta Orionis', 'HD 36486', 'HIP 25930'], raDeg: 83.002, decDeg: -0.299, distLy: 1200, sp: 'O9.5II', massSol: 24.0, radSol: 16.5, lumSol: 190000, teffK: 29500, absMag: -5.8, appMag: 2.23, mult: 5 },
  { id: 'star_deneb', name: 'Deneb', desig: ['Alpha Cygni', 'HD 197345', 'HIP 102098'], raDeg: 310.358, decDeg: 45.28, distLy: 2615, sp: 'A2Ia', massSol: 19.0, radSol: 203, lumSol: 196000, teffK: 8525, absMag: -8.38, appMag: 1.25, approx: true },
  { id: 'star_crab_psr', name: 'Crab Pulsar', desig: ['PSR B0531+21', 'PSR J0534+2200'], raDeg: 83.633, decDeg: 22.014, distLy: 6500, sp: 'PSR', massSol: 1.4, radSol: 0.000014, lumSol: 75000, teffK: 1600000, absMag: 2.0, appMag: 16.5, ageGyr: 0.000001, note: '30.2 Hz young neutron star in the Crab Nebula (SN 1054).' },
  { id: 'star_vela_psr', name: 'Vela Pulsar', desig: ['PSR B0833-45', 'PSR J0835-4510'], raDeg: 128.836, decDeg: -45.176, distLy: 936, sp: 'PSR', massSol: 1.4, radSol: 0.000014, lumSol: 0.05, teffK: 650000, absMag: 15.0, appMag: 23.6, note: '11.2 Hz pulsar inside the Vela Supernova Remnant.' },
  { id: 'star_cygx1', name: 'Cygnus X-1', desig: ['V1357 Cyg', 'Cyg X-1', 'HDE 226868 System'], raDeg: 299.59, decDeg: 35.202, distLy: 7200, sp: 'BH', massSol: 21.2, radSol: null, lumSol: 1e4, teffK: null, absMag: null, appMag: 8.95, mult: 2, note: '21.2 M_sun stellar black hole fed by Roche-lobe overflow from O9.7Iab supergiant HDE 226868 (5.6 d orbit).' },
  { id: 'star_eta_car', name: 'Eta Carinae', desig: ['HD 93308', 'HR 4210'], raDeg: 161.265, decDeg: -59.685, distLy: 7500, sp: 'O3Ia', massSol: 100.0, radSol: 240, lumSol: 5000000, teffK: 37000, absMag: -10.5, appMag: 4.3, mult: 2, approx: true, note: 'Luminous Blue Variable hypergiant in the Carina Nebula.' },
  { id: 'star_vy_cma', name: 'VY Canis Majoris', desig: ['HD 58061'], raDeg: 110.743, decDeg: -25.767, distLy: 3900, sp: 'M3Ia', massSol: 17.0, radSol: 1420, lumSol: 270000, teffK: 3490, absMag: -7.5, appMag: 7.96, approx: true, note: 'One of the largest known red hypergiants.' },
  { id: 'star_pistol', name: 'Pistol Star', desig: ['V4647 Sgr'], raDeg: 266.563, decDeg: -28.834, distLy: 25000, sp: 'O3Ia', massSol: 27.5, radSol: 306, lumSol: 1600000, teffK: 11800, absMag: -10.7, appMag: 28, approx: true, note: 'Luminous blue hypergiant in the Quintuplet Cluster near Galactic Centre.' },
  { id: 'star_algol', name: 'Algol', desig: ['Beta Persei', 'HD 19356', 'HIP 14576'], raDeg: 47.042, decDeg: 40.956, distLy: 90, sp: 'B8V', massSol: 3.17, radSol: 2.73, lumSol: 182, teffK: 13000, absMag: -0.07, appMag: 2.12, mult: 3 },
  { id: 'star_dubhe', name: 'Dubhe', desig: ['Alpha UMa', 'HD 95689', 'HIP 54061'], raDeg: 165.932, decDeg: 61.751, distLy: 123, sp: 'K0III', massSol: 4.25, radSol: 30, lumSol: 316, teffK: 4660, absMag: -1.08, appMag: 1.79, mult: 3 },
  { id: 'star_shaula', name: 'Shaula', desig: ['Lambda Sco', 'HD 158926', 'HIP 85927'], raDeg: 263.402, decDeg: -37.104, distLy: 570, sp: 'B2IV', massSol: 14.5, radSol: 8.8, lumSol: 36300, teffK: 25000, absMag: -5.05, appMag: 1.62, mult: 3 },
  { id: 'star_adhara', name: 'Adhara', desig: ['Epsilon CMa', 'HD 52089', 'HIP 33579'], raDeg: 104.656, decDeg: -28.972, distLy: 430, sp: 'B2II', massSol: 12.6, radSol: 13.9, lumSol: 38700, teffK: 22900, absMag: -4.1, appMag: 1.50, mult: 2 },
  { id: 'star_alnair', name: 'Alnair', desig: ['Alpha Gruis', 'HD 209952', 'HIP 109268'], raDeg: 332.058, decDeg: -46.961, distLy: 101, sp: 'B6V', massSol: 4.0, radSol: 3.4, lumSol: 263, teffK: 14050, absMag: -0.73, appMag: 1.74 },
  { id: 'star_alioth', name: 'Alioth', desig: ['Epsilon UMa', 'HD 112185', 'HIP 62956'], raDeg: 193.507, decDeg: 55.96, distLy: 82.6, sp: 'A1III', massSol: 2.91, radSol: 4.14, lumSol: 102, teffK: 9020, absMag: -0.21, appMag: 1.77 },
  { id: 'star_alkaid', name: 'Alkaid', desig: ['Eta UMa', 'HD 120315', 'HIP 67301'], raDeg: 206.885, decDeg: 49.313, distLy: 104, sp: 'B3V', massSol: 6.1, radSol: 3.4, lumSol: 594, teffK: 15540, absMag: -0.67, appMag: 1.86 },
  { id: 'star_mirfak', name: 'Mirfak', desig: ['Alpha Persei', 'HD 20902', 'HIP 15863'], raDeg: 51.081, decDeg: 49.861, distLy: 510, sp: 'F5Ib', massSol: 8.5, radSol: 60, lumSol: 5000, teffK: 6350, absMag: -4.5, appMag: 1.80 },
  { id: 'star_wezen', name: 'Wezen', desig: ['Delta CMa', 'HD 54605', 'HIP 34444'], raDeg: 107.098, decDeg: -26.393, distLy: 1600, sp: 'F8Ia', massSol: 16.9, radSol: 215, lumSol: 82000, teffK: 6390, absMag: -6.87, appMag: 1.83 },
  { id: 'star_kaus_aus', name: 'Kaus Australis', desig: ['Epsilon Sgr', 'HD 169022', 'HIP 90185'], raDeg: 276.043, decDeg: -34.385, distLy: 143, sp: 'B9.5III', massSol: 3.5, radSol: 6.8, lumSol: 363, teffK: 9960, absMag: -1.41, appMag: 1.85 },
  { id: 'star_atria', name: 'Atria', desig: ['Alpha TrA', 'HD 150798', 'HIP 82273'], raDeg: 252.166, decDeg: -69.028, distLy: 391, sp: 'K2IIb', massSol: 7.0, radSol: 130, lumSol: 5500, teffK: 4150, absMag: -3.68, appMag: 1.91 },
  { id: 'star_peacock', name: 'Peacock', desig: ['Alpha Pavonis', 'HD 193924', 'HIP 100751'], raDeg: 306.412, decDeg: -56.735, distLy: 179, sp: 'B2IV', massSol: 5.9, radSol: 4.8, lumSol: 2200, teffK: 17711, absMag: -1.81, appMag: 1.94 },
  { id: 'star_alphard', name: 'Alphard', desig: ['Alpha Hydrae', 'HD 81797', 'HIP 46390'], raDeg: 141.897, decDeg: -8.659, distLy: 177, sp: 'K3II-III', massSol: 3.0, radSol: 50.5, lumSol: 780, teffK: 4120, absMag: -1.69, appMag: 1.98 },
  { id: 'star_hamal', name: 'Hamal', desig: ['Alpha Arietis', 'HD 12929', 'HIP 9884'], raDeg: 31.793, decDeg: 23.462, distLy: 65.8, sp: 'K2III', massSol: 1.5, radSol: 14.9, lumSol: 96, teffK: 4480, absMag: 0.48, appMag: 2.00 },
  { id: 'star_diphda', name: 'Diphda', desig: ['Beta Ceti', 'HD 4128', 'HIP 3419'], raDeg: 10.897, decDeg: -17.987, distLy: 96.3, sp: 'K0III', massSol: 2.8, radSol: 16.8, lumSol: 145, teffK: 4797, absMag: -0.30, appMag: 2.02 },
  { id: 'star_nunki', name: 'Nunki', desig: ['Sigma Sgr', 'HD 175191', 'HIP 92855'], raDeg: 283.816, decDeg: -26.297, distLy: 228, sp: 'B2.5V', massSol: 7.8, radSol: 4.5, lumSol: 3300, teffK: 18890, absMag: -2.14, appMag: 2.05 },
  { id: 'star_saiph', name: 'Saiph', desig: ['Kappa Orionis', 'HD 38771', 'HIP 27366'], raDeg: 86.939, decDeg: -9.67, distLy: 650, sp: 'B0.5Ia', massSol: 15.5, radSol: 22.2, lumSol: 57000, teffK: 26500, absMag: -6.1, appMag: 2.09 },
  { id: 'star_kochab', name: 'Kochab', desig: ['Beta UMi', 'HD 131873', 'HIP 72607'], raDeg: 222.676, decDeg: 74.156, distLy: 130.9, sp: 'K4III', massSol: 2.2, radSol: 42.0, lumSol: 390, teffK: 4030, absMag: -0.87, appMag: 2.08 },
  { id: 'star_rasalhague', name: 'Rasalhague', desig: ['Alpha Oph', 'HD 159561', 'HIP 86032'], raDeg: 263.734, decDeg: 12.56, distLy: 48.6, sp: 'A5III', massSol: 2.4, radSol: 2.6, lumSol: 25.1, teffK: 8000, absMag: 1.30, appMag: 2.08 },
  { id: 'star_denebola', name: 'Denebola', desig: ['Beta Leonis', 'HD 102647', 'HIP 57632'], raDeg: 177.265, decDeg: 14.572, distLy: 35.9, sp: 'A3Va', massSol: 1.78, radSol: 1.73, lumSol: 15.0, teffK: 8500, absMag: 1.92, appMag: 2.13 },
  { id: 'star_sadr', name: 'Sadr', desig: ['Gamma Cygni', 'HD 194093', 'HIP 100453'], raDeg: 305.557, decDeg: 40.257, distLy: 1800, sp: 'F8Ib', massSol: 12.1, radSol: 150, lumSol: 33000, teffK: 5790, absMag: -6.12, appMag: 2.23 },
];

// Curated ~75+ real exoplanets across our catalog stars
const REAL_EXOPLANET_SEEDS: readonly CompactPlanetSeed[] = [
  // Proxima Centauri
  { hostId: 'star_proxima', name: 'Proxima Centauri d', kind: 'terrestrial', aAu: 0.02885, e: 0.04, massEarth: 0.26, radEarth: 0.81, teqK: 360, note: 'Sub-Earth orbiting every 5.12 days.' },
  { hostId: 'star_proxima', name: 'Proxima Centauri b', kind: 'super-Earth', aAu: 0.04856, e: 0.02, massEarth: 1.07, radEarth: 1.03, teqK: 234, note: 'Closest known habitable-zone exoplanet to Earth (11.19 d period).' },
  // Barnard's Star
  { hostId: 'star_barnard', name: 'Barnard b', kind: 'terrestrial', aAu: 0.0229, e: 0.03, massEarth: 0.37, radEarth: 0.76, teqK: 400, note: 'Confirmed sub-Earth planet (3.15 day orbit).' },
  // Epsilon Eridani
  { hostId: 'star_eps_eri', name: 'AEgir (eps Eri b)', kind: 'gas giant', aAu: 3.53, e: 0.07, massEarth: 209, radEarth: 11.1, teqK: 120 },
  // Lacaille 9352
  { hostId: 'star_lacaille9352', name: 'GJ 887 b', kind: 'super-Earth', aAu: 0.068, e: 0.05, massEarth: 4.2, radEarth: 1.65, teqK: 468 },
  { hostId: 'star_lacaille9352', name: 'GJ 887 c', kind: 'super-Earth', aAu: 0.12, e: 0.06, massEarth: 7.6, radEarth: 2.1, teqK: 352 },
  // Ross 128
  { hostId: 'star_ross128', name: 'Ross 128 b', kind: 'terrestrial', aAu: 0.0496, e: 0.116, massEarth: 1.40, radEarth: 1.11, teqK: 301, note: 'Temperate quiet-M-dwarf Earth-sized world.' },
  // Tau Ceti
  { hostId: 'star_tau_ceti', name: 'Tau Ceti g', kind: 'super-Earth', aAu: 0.133, e: 0.06, massEarth: 1.75, radEarth: 1.2, teqK: 580, approx: true },
  { hostId: 'star_tau_ceti', name: 'Tau Ceti h', kind: 'super-Earth', aAu: 0.243, e: 0.23, massEarth: 1.83, radEarth: 1.25, teqK: 430, approx: true },
  { hostId: 'star_tau_ceti', name: 'Tau Ceti e', kind: 'super-Earth', aAu: 0.538, e: 0.18, massEarth: 3.93, radEarth: 1.6, teqK: 305, approx: true },
  { hostId: 'star_tau_ceti', name: 'Tau Ceti f', kind: 'super-Earth', aAu: 1.334, e: 0.16, massEarth: 3.93, radEarth: 1.6, teqK: 195, approx: true },
  // GJ 1061
  { hostId: 'star_gj1061', name: 'GJ 1061 b', kind: 'terrestrial', aAu: 0.021, e: 0.2, massEarth: 1.37, radEarth: 1.1, teqK: 390 },
  { hostId: 'star_gj1061', name: 'GJ 1061 c', kind: 'terrestrial', aAu: 0.035, e: 0.15, massEarth: 1.74, radEarth: 1.2, teqK: 285 },
  { hostId: 'star_gj1061', name: 'GJ 1061 d', kind: 'terrestrial', aAu: 0.054, e: 0.15, massEarth: 1.64, radEarth: 1.18, teqK: 220 },
  // YZ Ceti
  { hostId: 'star_yz_ceti', name: 'YZ Ceti b', kind: 'terrestrial', aAu: 0.0163, e: 0.06, massEarth: 0.70, radEarth: 0.91, teqK: 471 },
  { hostId: 'star_yz_ceti', name: 'YZ Ceti c', kind: 'terrestrial', aAu: 0.0216, e: 0.0, massEarth: 1.14, radEarth: 1.05, teqK: 410 },
  { hostId: 'star_yz_ceti', name: 'YZ Ceti d', kind: 'terrestrial', aAu: 0.0285, e: 0.07, massEarth: 1.09, radEarth: 1.03, teqK: 356 },
  // Luyten's Star
  { hostId: 'star_luyten', name: 'GJ 273 c', kind: 'terrestrial', aAu: 0.0365, e: 0.17, massEarth: 1.18, radEarth: 1.06, teqK: 440 },
  { hostId: 'star_luyten', name: 'GJ 273 b', kind: 'super-Earth', aAu: 0.0911, e: 0.10, massEarth: 2.89, radEarth: 1.5, teqK: 259, note: 'Habitable-zone super-Earth.' },
  // Teegarden's Star
  { hostId: 'star_teegarden', name: 'Teegarden b', kind: 'terrestrial', aAu: 0.0252, e: 0.03, massEarth: 1.05, radEarth: 1.02, teqK: 285, note: 'High Earth Similarity Index temperate world.' },
  { hostId: 'star_teegarden', name: 'Teegarden c', kind: 'terrestrial', aAu: 0.0443, e: 0.04, massEarth: 1.11, radEarth: 1.04, teqK: 215 },
  // Wolf 1061
  { hostId: 'star_wolf1061', name: 'Wolf 1061 b', kind: 'terrestrial', aAu: 0.0375, e: 0.15, massEarth: 1.91, radEarth: 1.22, teqK: 450 },
  { hostId: 'star_wolf1061', name: 'Wolf 1061 c', kind: 'super-Earth', aAu: 0.089, e: 0.11, massEarth: 3.41, radEarth: 1.66, teqK: 275 },
  { hostId: 'star_wolf1061', name: 'Wolf 1061 d', kind: 'mini-Neptune', aAu: 0.47, e: 0.55, massEarth: 7.7, radEarth: 2.5, teqK: 120 },
  // Gliese 674
  { hostId: 'star_gliese674', name: 'Gliese 674 b', kind: 'mini-Neptune', aAu: 0.039, e: 0.20, massEarth: 11.1, radEarth: 2.8, teqK: 490 },
  // Gliese 876
  { hostId: 'star_gliese876', name: 'Gliese 876 d', kind: 'super-Earth', aAu: 0.0208, e: 0.207, massEarth: 6.83, radEarth: 1.9, teqK: 650 },
  { hostId: 'star_gliese876', name: 'Gliese 876 c', kind: 'gas giant', aAu: 0.1296, e: 0.256, massEarth: 226.9, radEarth: 11.2, teqK: 260 },
  { hostId: 'star_gliese876', name: 'Gliese 876 b', kind: 'gas giant', aAu: 0.2083, e: 0.032, massEarth: 723.2, radEarth: 12.1, teqK: 205 },
  { hostId: 'star_gliese876', name: 'Gliese 876 e', kind: 'ice giant', aAu: 0.3343, e: 0.055, massEarth: 14.6, radEarth: 3.9, teqK: 162 },
  // Gliese 832
  { hostId: 'star_gliese832', name: 'Gliese 832 b', kind: 'gas giant', aAu: 3.56, e: 0.08, massEarth: 216, radEarth: 11.0, teqK: 60 },
  // Gliese 581
  { hostId: 'star_gliese581', name: 'Gliese 581 e', kind: 'super-Earth', aAu: 0.0282, e: 0.0, massEarth: 1.7, radEarth: 1.2, teqK: 560 },
  { hostId: 'star_gliese581', name: 'Gliese 581 b', kind: 'ice giant', aAu: 0.0406, e: 0.0, massEarth: 15.8, radEarth: 4.0, teqK: 465 },
  { hostId: 'star_gliese581', name: 'Gliese 581 c', kind: 'super-Earth', aAu: 0.0721, e: 0.0, massEarth: 5.5, radEarth: 1.8, teqK: 345 },
  // Gliese 667 C
  { hostId: 'star_gliese667c', name: 'Gliese 667 C b', kind: 'super-Earth', aAu: 0.0505, e: 0.13, massEarth: 5.6, radEarth: 1.8, teqK: 420 },
  { hostId: 'star_gliese667c', name: 'Gliese 667 C c', kind: 'super-Earth', aAu: 0.125, e: 0.02, massEarth: 3.8, radEarth: 1.54, teqK: 277, note: 'Habitable-zone super-Earth in triple star system.' },
  // Pollux
  { hostId: 'star_pollux', name: 'Thestias (Pollux b)', kind: 'gas giant', aAu: 1.64, e: 0.02, massEarth: 731, radEarth: 11.5, teqK: 480 },
  // TRAPPIST-1 (all 7 planets!)
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 b', kind: 'terrestrial', aAu: 0.01154, e: 0.006, massEarth: 1.374, radEarth: 1.116, teqK: 400 },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 c', kind: 'terrestrial', aAu: 0.01580, e: 0.006, massEarth: 1.308, radEarth: 1.097, teqK: 342 },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 d', kind: 'terrestrial', aAu: 0.02227, e: 0.008, massEarth: 0.388, radEarth: 0.788, teqK: 288 },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 e', kind: 'ocean', aAu: 0.02925, e: 0.005, massEarth: 0.692, radEarth: 0.920, teqK: 251, note: 'Prime habitable-zone Earth-sized candidate.' },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 f', kind: 'ocean', aAu: 0.03849, e: 0.010, massEarth: 1.039, radEarth: 1.045, teqK: 219 },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 g', kind: 'super-Earth', aAu: 0.04683, e: 0.002, massEarth: 1.321, radEarth: 1.129, teqK: 199 },
  { hostId: 'star_trappist1', name: 'TRAPPIST-1 h', kind: 'terrestrial', aAu: 0.06189, e: 0.006, massEarth: 0.326, radEarth: 0.755, teqK: 173 },
  // 55 Cancri
  { hostId: 'star_55cnc', name: 'Janssen (55 Cnc e)', kind: 'lava world', aAu: 0.01544, e: 0.05, massEarth: 7.99, radEarth: 1.875, teqK: 1958, note: 'Ultra-short-period lava super-Earth (~17.7 h year).' },
  { hostId: 'star_55cnc', name: 'Galileo (55 Cnc b)', kind: 'hot Jupiter', aAu: 0.1134, e: 0.005, massEarth: 264, radEarth: 11.4, teqK: 700 },
  { hostId: 'star_55cnc', name: 'Brahe (55 Cnc c)', kind: 'ice giant', aAu: 0.2373, e: 0.03, massEarth: 54.5, radEarth: 6.5, teqK: 490 },
  { hostId: 'star_55cnc', name: 'Harriot (55 Cnc f)', kind: 'gas giant', aAu: 0.7708, e: 0.08, massEarth: 47.8, radEarth: 6.2, teqK: 275 },
  { hostId: 'star_55cnc', name: 'Lipperhey (55 Cnc d)', kind: 'gas giant', aAu: 5.957, e: 0.13, massEarth: 992, radEarth: 11.8, teqK: 98 },
  // GJ 1214, LHS 1140, 51 Pegasi
  { hostId: 'star_gj1214', name: 'Enaiposha (GJ 1214 b)', kind: 'mini-Neptune', aAu: 0.0149, e: 0.03, massEarth: 8.17, radEarth: 2.74, teqK: 596, note: 'Archetypal hazy sub-Neptune / steam world.' },
  { hostId: 'star_lhs1140', name: 'LHS 1140 c', kind: 'super-Earth', aAu: 0.0268, e: 0.05, massEarth: 1.91, radEarth: 1.27, teqK: 422 },
  { hostId: 'star_lhs1140', name: 'LHS 1140 b', kind: 'ocean', aAu: 0.0946, e: 0.04, massEarth: 5.60, radEarth: 1.73, teqK: 226, note: 'Temperate nitrogen/water ocean super-Earth (JWST target).' },
  { hostId: 'star_51peg', name: 'Dimidium (51 Peg b)', kind: 'hot Jupiter', aAu: 0.0527, e: 0.013, massEarth: 150, radEarth: 13.5, teqK: 1284, note: 'First exoplanet discovered orbiting a Sun-like star (1995 Nobel).' },
  // Beta Pictoris, HD 189733, TOI-700, K2-18, HR 8799, HD 209458
  { hostId: 'star_betapic', name: 'Beta Pictoris c', kind: 'gas giant', aAu: 2.68, e: 0.32, massEarth: 2600, radEarth: 13.0, teqK: 290 },
  { hostId: 'star_betapic', name: 'Beta Pictoris b', kind: 'gas giant', aAu: 9.8, e: 0.08, massEarth: 3500, radEarth: 16.0, teqK: 1700, note: 'Young self-luminous directly imaged giant planet.' },
  { hostId: 'star_hd189733', name: 'HD 189733 b', kind: 'hot Jupiter', aAu: 0.031, e: 0.0, massEarth: 363, radEarth: 12.7, teqK: 1191, note: 'Cobalt-blue hot Jupiter with silicate rain & 8,700 km/h winds.' },
  { hostId: 'star_toi700', name: 'TOI-700 b', kind: 'terrestrial', aAu: 0.0677, e: 0.0, massEarth: 1.07, radEarth: 0.91, teqK: 417 },
  { hostId: 'star_toi700', name: 'TOI-700 c', kind: 'mini-Neptune', aAu: 0.0929, e: 0.0, massEarth: 7.5, radEarth: 2.6, teqK: 356 },
  { hostId: 'star_toi700', name: 'TOI-700 e', kind: 'terrestrial', aAu: 0.134, e: 0.0, massEarth: 0.82, radEarth: 0.95, teqK: 295 },
  { hostId: 'star_toi700', name: 'TOI-700 d', kind: 'terrestrial', aAu: 0.1633, e: 0.0, massEarth: 1.25, radEarth: 1.07, teqK: 268, note: 'TESS habitable-zone Earth-sized exoplanet.' },
  { hostId: 'star_k2_18', name: 'K2-18 c', kind: 'super-Earth', aAu: 0.067, e: 0.05, massEarth: 5.62, radEarth: 2.0, teqK: 363 },
  { hostId: 'star_k2_18', name: 'K2-18 b', kind: 'mini-Neptune', aAu: 0.159, e: 0.09, massEarth: 8.63, radEarth: 2.61, teqK: 255, note: 'Hycean candidate with CH4 and CO2 detected by JWST.' },
  { hostId: 'star_hr8799', name: 'HR 8799 e', kind: 'gas giant', aAu: 16.4, e: 0.15, massEarth: 2900, radEarth: 13.0, teqK: 1150 },
  { hostId: 'star_hr8799', name: 'HR 8799 d', kind: 'gas giant', aAu: 27.0, e: 0.12, massEarth: 2900, radEarth: 13.0, teqK: 1000 },
  { hostId: 'star_hr8799', name: 'HR 8799 c', kind: 'gas giant', aAu: 41.0, e: 0.05, massEarth: 2900, radEarth: 13.0, teqK: 900 },
  { hostId: 'star_hr8799', name: 'HR 8799 b', kind: 'gas giant', aAu: 68.0, e: 0.02, massEarth: 1900, radEarth: 13.0, teqK: 850 },
  { hostId: 'star_hd209458', name: 'Osiris (HD 209458 b)', kind: 'hot Jupiter', aAu: 0.04707, e: 0.01, massEarth: 220, radEarth: 15.2, teqK: 1449, note: 'First transiting exoplanet and first with detected atmosphere.' },
  // Kepler-186, Kepler-22, WASP-121, WASP-12, Kepler-452
  { hostId: 'star_kepler186', name: 'Kepler-186 b', kind: 'terrestrial', aAu: 0.0378, e: 0.0, massEarth: 1.24, radEarth: 1.07, teqK: 580 },
  { hostId: 'star_kepler186', name: 'Kepler-186 c', kind: 'super-Earth', aAu: 0.0574, e: 0.0, massEarth: 2.1, radEarth: 1.25, teqK: 470 },
  { hostId: 'star_kepler186', name: 'Kepler-186 d', kind: 'super-Earth', aAu: 0.0861, e: 0.0, massEarth: 2.5, radEarth: 1.40, teqK: 380 },
  { hostId: 'star_kepler186', name: 'Kepler-186 e', kind: 'super-Earth', aAu: 0.1216, e: 0.0, massEarth: 2.1, radEarth: 1.27, teqK: 320 },
  { hostId: 'star_kepler186', name: 'Kepler-186 f', kind: 'terrestrial', aAu: 0.432, e: 0.04, massEarth: 1.44, radEarth: 1.17, teqK: 188, note: 'First validated Earth-sized habitable-zone exoplanet.' },
  { hostId: 'star_kepler22', name: 'Kepler-22 b', kind: 'ocean', aAu: 0.849, e: 0.0, massEarth: 9.1, radEarth: 2.38, teqK: 262, approx: true },
  { hostId: 'star_wasp121', name: 'WASP-121 b', kind: 'hot Jupiter', aAu: 0.02596, e: 0.0, massEarth: 367, radEarth: 19.6, teqK: 2358, note: 'Ultra-hot Jupiter with glowing water stratosphere & metal clouds.' },
  { hostId: 'star_wasp12', name: 'WASP-12 b', kind: 'hot Jupiter', aAu: 0.0234, e: 0.0, massEarth: 467, radEarth: 21.7, teqK: 2580, note: 'Tidally distorted pitch-black hot Jupiter losing mass to its star.' },
  { hostId: 'star_kepler452', name: 'Kepler-452 b', kind: 'super-Earth', aAu: 1.046, e: 0.0, massEarth: 5.0, radEarth: 1.63, teqK: 265, approx: true },
];

export class RealStarCatalog {
  public stars: StarRecord[] = [];
  public byId = new Map<string, StarRecord>();
  private cellIndex = new Map<string, StarRecord[]>();

  constructor() {
    this.resetToEmbedded();
  }

  public resetToEmbedded(): void {
    this.stars = [];
    this.byId.clear();

    const sol = createSolarSystemStar();
    this.stars.push(sol);
    this.stars.push(SGR_A_STAR);
    this.stars.push(M87_STAR);

    const hostPlanets = new Map<string, PlanetRecord[]>();
    REAL_EXOPLANET_SEEDS.forEach((p, idx) => {
      const list = hostPlanets.get(p.hostId) ?? [];
      list.push(buildPlanetFromSeed(p, idx));
      hostPlanets.set(p.hostId, list);
    });

    for (const seed of REAL_STAR_SEEDS) {
      const rec = buildStarFromSeed(seed);
      const planets = hostPlanets.get(rec.id);
      if (planets && planets.length > 0) {
        rec.planets = planets;
        rec.planetsGenerated = true;
      }
      if (rec.id === 'star_cygx1') {
        rec.hasAccretionDisc = true;
        rec.discInclinationDeg = 75;
        rec.companions = [
          {
            id: 'cygx1_hde226868',
            name: 'HDE 226868',
            spectralType: 'O9.7Iab',
            spectralLetter: 'O',
            massKg: 40.6 * SOLAR_MASS_KG,
            radiusM: 22.3 * SOLAR_RADIUS_M,
            luminosityW: 250_000 * SOLAR_LUM_W,
            teffK: 31_000,
            orbit: {
              aM: 0.244 * AU_M,
              e: 0.019,
              iRad: 27.5 * DEG_TO_RAD,
              omegaNodeRad: 1.2,
              argPeriRad: 2.1,
              m0Rad: 0.5,
              epochJd: J2000_JD,
              provenance: 'REAL',
            },
            provenance: 'REAL',
            specialNote: 'Blue O9.7Iab supergiant donor feeding Cygnus X-1 accretion disc on a 5.60-day orbit.',
          },
        ];
      }
      this.stars.push(rec);
    }

    for (const s of this.stars) {
      this.byId.set(s.id, s);
    }
    this.rebuildCellIndex();
  }

  public rebuildCellIndex(): void {
    this.cellIndex.clear();
    for (const star of this.stars) {
      if (star.isExtragalactic) continue;
      for (const tier of GALAXY_CONFIG.starCellTiersLy) {
        const cx = Math.floor(star.xLy / tier);
        const cy = Math.floor(star.yLy / tier);
        const cz = Math.floor(star.zLy / tier);
        const key = `${tier}:${cx},${cy},${cz}`;
        const list = this.cellIndex.get(key);
        if (list) list.push(star);
        else this.cellIndex.set(key, [star]);
      }
    }
  }

  public getRealStarsInCell(tierLy: number, cx: number, cy: number, cz: number): StarRecord[] {
    return this.cellIndex.get(`${tierLy}:${cx},${cy},${cz}`) ?? [];
  }

  public countRealStarsInCell(tierLy: number, cx: number, cy: number, cz: number): number {
    return this.cellIndex.get(`${tierLy}:${cx},${cy},${cz}`)?.length ?? 0;
  }

  public addOrMergeStar(star: StarRecord): void {
    const existing = this.byId.get(star.id);
    if (existing) {
      if (star.planets && star.planets.length > 0) {
        existing.planets = existing.planets ?? [];
        for (const p of star.planets) {
          if (!existing.planets.some((ep) => ep.name.toLowerCase() === p.name.toLowerCase())) {
            existing.planets.push(p);
          }
        }
        existing.planetsGenerated = true;
      }
      return;
    }
    this.stars.push(star);
    this.byId.set(star.id, star);
  }

  public findByName(query: string): StarRecord[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const exact: StarRecord[] = [];
    const prefix: StarRecord[] = [];
    const substr: StarRecord[] = [];
    for (const s of this.stars) {
      const names = [s.name, ...s.designations];
      let matched = false;
      for (const n of names) {
        const nl = n.toLowerCase();
        if (nl === q) {
          exact.push(s);
          matched = true;
          break;
        }
      }
      if (matched) continue;
      for (const n of names) {
        const nl = n.toLowerCase();
        if (nl.startsWith(q)) {
          prefix.push(s);
          matched = true;
          break;
        }
      }
      if (matched) continue;
      for (const n of names) {
        if (n.toLowerCase().includes(q)) {
          substr.push(s);
          break;
        }
      }
    }
    return [...exact, ...prefix, ...substr];
  }

  /**
   * Parses HYG CSV, Gaia CSV, or NASA Exoplanet Archive CSV and merges into catalog.
   */
  public importCsv(csvText: string, filename = 'catalog.csv'): {
    format: 'HYG' | 'GAIA' | 'NASA_EXOPLANET' | 'UNKNOWN';
    starsAdded: number;
    planetsAdded: number;
  } {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
    if (lines.length < 2) {
      return { format: 'UNKNOWN', starsAdded: 0, planetsAdded: 0 };
    }

    const parseRow = (line: string): string[] => {
      const res: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          res.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      res.push(cur.trim());
      return res;
    };

    const headers = parseRow(lines[0]!).map((h) => h.toLowerCase());
    const colIdx = (name: string): number => headers.indexOf(name);

    const isNasa = colIdx('pl_name') >= 0 && colIdx('hostname') >= 0;
    const isGaia = colIdx('source_id') >= 0 && colIdx('parallax') >= 0;
    const isHyg = colIdx('ra') >= 0 && colIdx('dec') >= 0 && (colIdx('dist') >= 0 || colIdx('proper') >= 0);

    let starsAdded = 0;
    let planetsAdded = 0;
    const hostByName = new Map<string, StarRecord>();
    for (const s of this.stars) {
      hostByName.set(s.name.toLowerCase(), s);
      for (const d of s.designations) {
        hostByName.set(d.toLowerCase(), s);
      }
    }

    const maxRows = Math.min(lines.length, 6000); // Safety cap so huge CSVs stay instant

    if (isNasa) {
      const iPlName = colIdx('pl_name');
      const iHost = colIdx('hostname');
      const iRa = colIdx('ra');
      const iDec = colIdx('dec');
      const iDistPc = colIdx('sy_dist');
      const iSmax = colIdx('pl_orbsmax');
      const iRadE = colIdx('pl_rade');
      const iMassE = colIdx('pl_bmasse');
      const iEcc = colIdx('pl_orbeccen');
      const iEqt = colIdx('pl_eqt');
      const iTeff = colIdx('st_teff');
      const iStRad = colIdx('st_rad');
      const iStMass = colIdx('st_mass');
      const iStSp = colIdx('st_spectype');

      for (let r = 1; r < maxRows; r++) {
        const cols = parseRow(lines[r]!);
        const hostName = cols[iHost] ?? '';
        const plName = cols[iPlName] ?? '';
        if (!hostName || !plName) continue;

        let host = hostByName.get(hostName.toLowerCase());
        if (!host) {
          const raDeg = parseFloat(cols[iRa] ?? '');
          const decDeg = parseFloat(cols[iDec] ?? '');
          const distPc = parseFloat(cols[iDistPc] ?? '');
          if (!Number.isFinite(raDeg) || !Number.isFinite(decDeg) || !Number.isFinite(distPc) || distPc <= 0) {
            continue;
          }
          const teff = parseFloat(cols[iTeff] ?? '');
          const radSol = parseFloat(cols[iStRad] ?? '');
          const massSol = parseFloat(cols[iStMass] ?? '');
          const sp = (cols[iStSp] ?? '').trim() || 'G5V';
          const lumSol =
            Number.isFinite(teff) && Number.isFinite(radSol)
              ? radSol * radSol * Math.pow(teff / SOLAR_TEFF_K, 4)
              : null;

          host = buildStarFromSeed({
            id: `csv_nasa_${hostName.replace(/\W+/g, '_')}`,
            name: hostName,
            desig: [hostName, `CSV:${filename}`],
            raDeg,
            decDeg,
            distLy: distPc * 3.26156,
            sp,
            massSol: Number.isFinite(massSol) ? massSol : null,
            radSol: Number.isFinite(radSol) ? radSol : null,
            lumSol,
            teffK: Number.isFinite(teff) ? teff : null,
            absMag: lumSol ? 4.83 - 2.5 * Math.log10(lumSol) : null,
            appMag: null,
          });
          this.addOrMergeStar(host);
          hostByName.set(hostName.toLowerCase(), host);
          starsAdded++;
        }

        const aAu = parseFloat(cols[iSmax] ?? '');
        const radE = parseFloat(cols[iRadE] ?? '');
        const massE = parseFloat(cols[iMassE] ?? '');
        const ecc = parseFloat(cols[iEcc] ?? '');
        const eqt = parseFloat(cols[iEqt] ?? '');
        const kind: PlanetKind =
          Number.isFinite(radE) && radE > 6
            ? Number.isFinite(eqt) && eqt > 900
              ? 'hot Jupiter'
              : 'gas giant'
            : Number.isFinite(radE) && radE > 2.0
              ? 'mini-Neptune'
              : Number.isFinite(radE) && radE > 1.3
                ? 'super-Earth'
                : 'terrestrial';

        host.planets = host.planets ?? [];
        if (!host.planets.some((p) => p.name.toLowerCase() === plName.toLowerCase())) {
          host.planets.push(
            buildPlanetFromSeed(
              {
                hostId: host.id,
                name: plName,
                kind,
                aAu: Number.isFinite(aAu) && aAu > 0 ? aAu : 0.1,
                e: Number.isFinite(ecc) ? Math.max(0, Math.min(0.95, ecc)) : 0.02,
                massEarth: Number.isFinite(massE) ? massE : null,
                radEarth: Number.isFinite(radE) ? radE : null,
                teqK: Number.isFinite(eqt) ? eqt : null,
              },
              host.planets.length
            )
          );
          host.planetsGenerated = true;
          planetsAdded++;
        }
      }
      this.rebuildCellIndex();
      return { format: 'NASA_EXOPLANET', starsAdded, planetsAdded };
    }

    if (isGaia) {
      const iId = colIdx('source_id');
      const iRa = colIdx('ra');
      const iDec = colIdx('dec');
      const iPlx = colIdx('parallax');
      const iPmRa = colIdx('pmra');
      const iPmDec = colIdx('pmdec');
      const iRv = colIdx('radial_velocity');
      const iMag = colIdx('phot_g_mean_mag');
      const iTeff = colIdx('teff_val');
      const iLum = colIdx('lum_val');

      for (let r = 1; r < maxRows; r++) {
        const cols = parseRow(lines[r]!);
        const sid = cols[iId] ?? '';
        const raDeg = parseFloat(cols[iRa] ?? '');
        const decDeg = parseFloat(cols[iDec] ?? '');
        const plxMas = parseFloat(cols[iPlx] ?? '');
        if (!sid || !Number.isFinite(raDeg) || !Number.isFinite(decDeg) || !Number.isFinite(plxMas) || plxMas <= 0.05) {
          continue;
        }
        const distPc = 1000 / plxMas;
        const distLy = distPc * 3.26156;
        const teff = parseFloat(cols[iTeff] ?? '');
        const lum = parseFloat(cols[iLum] ?? '');
        const appMag = parseFloat(cols[iMag] ?? '');
        const absMag = Number.isFinite(appMag) ? appMag - 5 * (Math.log10(distPc) - 1) : null;
        const sp = Number.isFinite(teff)
          ? teff > 10000 ? 'B8V' : teff > 7500 ? 'A5V' : teff > 6000 ? 'F5V' : teff > 5200 ? 'G5V' : teff > 3700 ? 'K3V' : 'M2V'
          : 'G5V';

        const star = buildStarFromSeed({
          id: `gaia_${sid}`,
          name: `Gaia DR3 ${sid}`,
          desig: [`Gaia DR3 ${sid}`],
          raDeg,
          decDeg,
          distLy,
          sp,
          massSol: null,
          radSol: null,
          lumSol: Number.isFinite(lum) ? lum : null,
          teffK: Number.isFinite(teff) ? teff : null,
          absMag,
          appMag: Number.isFinite(appMag) ? appMag : null,
          pmRa: Number.isFinite(parseFloat(cols[iPmRa] ?? '')) ? parseFloat(cols[iPmRa]!) : null,
          pmDec: Number.isFinite(parseFloat(cols[iPmDec] ?? '')) ? parseFloat(cols[iPmDec]!) : null,
          rv: Number.isFinite(parseFloat(cols[iRv] ?? '')) ? parseFloat(cols[iRv]!) : null,
        });
        this.addOrMergeStar(star);
        starsAdded++;
      }
      this.rebuildCellIndex();
      return { format: 'GAIA', starsAdded, planetsAdded };
    }

    if (isHyg) {
      const iProper = colIdx('proper');
      const iHip = colIdx('hip');
      const iHd = colIdx('hd');
      const iGl = colIdx('gl');
      const iRa = colIdx('ra');
      const iDec = colIdx('dec');
      const iDist = colIdx('dist');
      const iMag = colIdx('mag');
      const iAbsMag = colIdx('absmag');
      const iSpect = colIdx('spect');
      const iLum = colIdx('lum');
      const iPmRa = colIdx('pmra');
      const iPmDec = colIdx('pmdec');
      const iRv = colIdx('rv');

      for (let r = 1; r < maxRows; r++) {
        const cols = parseRow(lines[r]!);
        const raHoursOrDeg = parseFloat(cols[iRa] ?? '');
        const decDeg = parseFloat(cols[iDec] ?? '');
        const distPc = parseFloat(cols[iDist] ?? '');
        if (!Number.isFinite(raHoursOrDeg) || !Number.isFinite(decDeg) || !Number.isFinite(distPc) || distPc <= 0 || distPc > 50000) {
          continue;
        }
        // HYG stores RA in hours [0..24) if values <= 24; support degrees too if > 24
        const raDeg = raHoursOrDeg <= 24 ? raHoursOrDeg * 15 : raHoursOrDeg;
        const proper = (cols[iProper] ?? '').trim();
        const hip = (cols[iHip] ?? '').trim();
        const hd = (cols[iHd] ?? '').trim();
        const gl = (cols[iGl] ?? '').trim();
        const name = proper || (gl ? `Gliese ${gl}` : hip ? `HIP ${hip}` : hd ? `HD ${hd}` : `HYG-${r}`);
        if (name.toLowerCase() === 'sol') continue;

        const desigs: string[] = [name];
        if (hip) desigs.push(`HIP ${hip}`);
        if (hd) desigs.push(`HD ${hd}`);
        if (gl) desigs.push(`GJ ${gl}`);

        const sp = (cols[iSpect] ?? '').trim() || 'G5V';
        const appMag = parseFloat(cols[iMag] ?? '');
        const absMag = parseFloat(cols[iAbsMag] ?? '');
        const lumSol = parseFloat(cols[iLum] ?? '');

        const star = buildStarFromSeed({
          id: `hyg_${hip || hd || r}_${name.replace(/\W+/g, '_')}`,
          name,
          desig: desigs,
          raDeg,
          decDeg,
          distLy: distPc * 3.26156,
          sp,
          massSol: null,
          radSol: null,
          lumSol: Number.isFinite(lumSol) ? lumSol : null,
          teffK: null,
          absMag: Number.isFinite(absMag) ? absMag : null,
          appMag: Number.isFinite(appMag) ? appMag : null,
          pmRa: Number.isFinite(parseFloat(cols[iPmRa] ?? '')) ? parseFloat(cols[iPmRa]!) : null,
          pmDec: Number.isFinite(parseFloat(cols[iPmDec] ?? '')) ? parseFloat(cols[iPmDec]!) : null,
          rv: Number.isFinite(parseFloat(cols[iRv] ?? '')) ? parseFloat(cols[iRv]!) : null,
        });
        this.addOrMergeStar(star);
        starsAdded++;
      }
      this.rebuildCellIndex();
      return { format: 'HYG', starsAdded, planetsAdded };
    }

    return { format: 'UNKNOWN', starsAdded: 0, planetsAdded: 0 };
  }
}

export function getGlobalStarCountCatalogNote(): string {
  return `Catalog: Sol + ${SOLAR_SYSTEM_PLANETS.length} Solar bodies + ${REAL_STAR_SEEDS.length} nearby/named/host stars + ${REAL_EXOPLANET_SEEDS.length} real exoplanets.`;
}

// Unused helper references suppressed cleanly
void JUPITER_MASS_KG;
void JUPITER_RADIUS_M;
void LY_M;
void SOL_X_LY;
void SOL_Y_LY;
void SOL_Z_LY;
void GALAXY_CONFIG;
