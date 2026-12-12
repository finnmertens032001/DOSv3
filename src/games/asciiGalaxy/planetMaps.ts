import { VGA, type VgaColor } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — EMBEDDED COARSE SURFACE MAPS, BAND TABLES & FEATURE CATALOG
 *
 * All maps live in one pure-data module so provenance ([REAL] coarse map vs
 * [PROC]) is explicit and auditable:
 *  - Earth:  90x45 equirectangular land/ocean/desert/mountain/ice/coastal mask
 *  - Luna:   72x36 equirectangular maria & bright ray-crater albedo mask
 *  - Mars:   72x36 equirectangular dark/bright albedo + canyon + polar cap mask
 *  - Pluto:  48x24 equirectangular Tombaugh Regio + Cthulhu Macula albedo mask
 *  - Jupiter / Saturn: real latitude belt/zone tables
 *  - Saturn Rings: C, B, Cassini Division, A, Encke Gap, F radial profiles
 *  - Named Surface Features: real lat/lon landmarks for [F8] label overlay
 * ============================================================================
 */

export interface BandSpec {
  minLatDeg: number;
  maxLatDeg: number;
  name: string;
  isBelt: boolean; // true = darker belt, false = brighter zone
  tone: number; // 0.0 (darkest) .. 1.0 (brightest)
  turbulence: number;
}

export interface NamedSurfaceFeature {
  bodyId: string;
  name: string;
  latDeg: number;
  lonDeg: number;
  /** Optional drift in deg/day (e.g. Jupiter Great Red Spot differential rotation) */
  driftDegPerDay?: number;
  fg?: VgaColor;
}

export interface SaturnRingZone {
  innerRj: number; // in units of Saturn equatorial radius (1.0 = surface)
  outerRj: number;
  kind: 'C' | 'B' | 'CASSINI' | 'A' | 'ENCKE' | 'F';
  color: VgaColor;
  glyph: string;
  opacity: number; // 0 = gap, 0..1 = shadow/density weight
}

/**
 * EARTH 90x45 EQUIRECTANGULAR COARSE MAP [REAL]
 * Columns 0..89 => lon -180..+180 deg (4 deg/col)
 * Rows    0..44 => lat  +90.. -90 deg (4 deg/row)
 * Legend:
 *   '.' = Ocean
 *   'g' = Forest / plains land
 *   'c' = Populated coastal / urban corridor (green day, eligible yellow lights at night)
 *   'd' = Arid / desert (Sahara, Arabia, Gobi, Outback, SW America, Kalahari)
 *   'm' = Highland / mountains (Rockies, Andes, Tibet/Himalayas, Alps, East Africa)
 *   'i' = Permanent ice sheet (Greenland, Antarctica, high Arctic)
 */
const EARTH_ROWS_90X45: readonly string[] = [
  '..........................................................................................', // +88
  '.................................iiii.....................................................', // +84
  '................................iiiiii....................................................', // +80
  '..............................iiiiiiii....................................................', // +76
  '...................gg....g...iiiiiiiii.........g.............ggg....ggggggggg.............', // +72
  '...........gg....ggggg..ggg..iiiiiiii.......gggggggg....gggggggggggggggggggggggggg........', // +68
  '.........gggggggggggggggggg...iiiiii......gggggggggggggggggggggggggggggggggggggggggg......', // +64
  '........ggggggggggggggggggg....iiii.....ccgggggggggggggggggggggggggggggggggggggggggg......', // +60
  '........gggmmgggggggggggggc............cccggggggggggggggggggggggggggggggggggggggggc.......', // +56
  '.........ggmmggggggggggggcc..........cccccgggggggggggggggggddddgggggggggggggggggcc........', // +52
  '..........gmmgggggggggggcc...........cccccgggggmmgggggggddddddgggggggggggggggggcc.........', // +48
  '..........gmmggggggggggcc............ccccccggmmgggggggddddddggggggggggmggggggcc...........', // +44
  '..........gddggggggggccc.............ccccccgggggggggddddddggggggggggmmmmmggcc.............', // +40
  '..........gddgggggggccc..............cddddccccccggdddddddgggggggggmmmmmmmccc..............', // +36
  '...........gddgggggccc...............ddddddddcccdddddddccgggggggmmmmmmmmmcc...............', // +32
  '...........gccddgcccc...............dddddddddddddddddddcccggggggcmmmmgccccc...............', // +28
  '............gccggcc.................ddddddddddddddddddccccgggcccgccggcccc.................', // +24
  '.............gccc...................dddddddddddddddddccccccccc..gcccccccccc...............', // +20
  '..............gcc....................ddddddddddddddd..cccccc.....cccccccc.................', // +16
  '...............ccc....................gggggggggmmmg....cccc.......ccc..cc.................', // +12
  '................gcc.......c..........gggggggggmmmmg................cc..ccc................', // +8
  '.................gcccccc.............ggggggggmmmmg..................ccc..cc...............', // +4
  '.................gcggggccc............gggggggmmmg....................cc..ccc..............', // +0 Equator
  '..................gmgggggcc...........ggggggmmmg......................ccc.ccc.............', // -4
  '..................gmmgggggcc..........ggggggmmg.......................ccc..cc.............', // -8
  '..................gmmgggggcc..........ggggggddg...........................................', // -12
  '..................gmmggggcc............ggggddg.....g...................cc..g..............', // -16
  '..................gmmggccc.............ggddddd.....g..................ddddggc.............', // -20
  '...................gmggcc...............ggddd......g.................ddddddggc............', // -24
  '...................gmggcc...............ggcc.......g.................ddddddggc............', // -28
  '...................gmgcc.................gcc...........................cc..ccc............', // -32
  '...................gmcc.....................................................c.............', // -36
  '...................gcc.......................................................c............', // -40
  '...................gc........................................................c............', // -44
  '...................g......................................................................', // -48
  '..........................................................................................', // -52
  '..........................................................................................', // -56
  '..........................................................................................', // -60
  '..........................................................................................', // -64
  '....................i.........................iiiiiiiiiiiiiiiii...........................', // -68
  '..................iiii................iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii....................', // -72
  '..............iiiiiiiiii.......iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii..............', // -76
  '.........iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii........', // -80
  '.....iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii....', // -84
  '..iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii..', // -88
];

/**
 * LUNA (THE MOON) 72x36 EQUIRECTANGULAR COARSE MARIA MAP [REAL]
 * Columns 0..71 => lon -180..+180 deg (5 deg/col; col 36 = 0 deg prime meridian facing Earth!)
 * Rows    0..35 => lat  +90.. -90 deg (5 deg/row)
 * Legend:
 *   '.' = Anorthositic highlands
 *   'm' = Dark basaltic maria (Imbrium, Serenitatis, Tranquillitatis, Procellarum, Crisium...)
 *   'r' = High-albedo ray-crater highlands (Tycho, Copernicus, Aristarchus surrounds)
 */
const LUNA_ROWS_72X36: readonly string[] = [
  '........................................................................', // +87.5
  '........................................................................',
  '........................................................................',
  '........................................................................',
  '...................................mmmm.................................', // +67.5 Mare Frigoris
  '..............................mmmmmmmmmmmm..............................',
  '...........................mmmmmmmmmmmmmmmmm............................',
  '.........................mmmmmmmmmmmmmmmmmmmmmm.........................', // +52.5 Mare Imbrium / Frigoris
  '........................mmmmmmmmmmmm.mmmmmmm............................',
  '........................mmmmmmmmmmm..mmmmmmmmmm.........................',
  '.......................mmmmmmmmmmm...mmmmmmmmmm..mm.....................', // +37.5 Imbrium + Serenitatis + Crisium
  '.......................mmmmmmmmmm....mmmmmmmmmm..mmmm...................',
  '.......................mmmmmmmmmm....mmmmmmmmmm..mmmm...................',
  '......................rmmmmmmmmm.....mmmmmmmmmmm.mmmm...................',
  '......................rmmmmmmmmrmmm..mmmmmmmmmmmmmmmm...................', // +17.5 Copernicus + Tranquillitatis + Crisium
  '......................mmmmmmmm.rmmm...mmmmmmmmmmmmmm....................',
  '.......................mmmmmm..rmmm....mmmmmmmmmmmmm....................', // +7.5 Copernicus + Tranquillitatis + Fecunditatis
  '.......................mmmmm............mmmmmmmmmmmm....................', // +2.5
  '........................mmmm.............mmmmmm.mmmm....................', // -2.5
  '........................mmmm.............mmmmm..mmmm....................',
  '........................mmmmmm..........mmmmm...mmmm....................', // -12.5 Nubium + Fecunditatis + Nectaris
  '........................mmmmmmm.........mmmmm....mm.....................',
  '.........................mmmmmmm........mmmm............................', // -22.5 Humorum + Nubium
  '..........................mmmmmm........mmm.............................',
  '........................................................................',
  '.................................rr.....................................', // -37.5 Tycho
  '................................rrrr....................................', // -42.5 Tycho rays
  '................................rrrr....................................',
  '........................................................................',
  'mm....................................................................mm', // South Pole-Aitken rim
  'mmmm................................................................mmmm',
  'mmmmmm............................................................mmmmmm',
  'mmmm................................................................mmmm',
  '........................................................................',
  '........................................................................',
  '........................................................................',
];

/**
 * MARS 72x36 EQUIRECTANGULAR COARSE ALBEDO MAP [REAL]
 * Columns 0..71 => lon -180..+180 deg (5 deg/col)
 * Rows    0..35 => lat  +90.. -90 deg (5 deg/row)
 * Legend:
 *   '.' = Ochre dust / bright plains
 *   'd' = Dark basaltic albedo regions (Syrtis Major, Acidalia, Mare Erythraeum)
 *   'v' = Valles Marineris canyon scar
 *   'b' = Bright elevated / dust basins (Olympus Mons, Tharsis, Hellas, Elysium)
 *   'i' = Polar CO2 / water ice cap
 */
const MARS_ROWS_72X36: readonly string[] = [
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii', // +87.5 North Polar Cap
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  '..iiiiiiiiiiiiiii...........ddddddd.........................iiiiiiiiii..',
  '...........................ddddddddd....................................',
  '..........................ddddddddddd...................................',
  '.........................ddddddddddddd..................................', // +62.5 Acidalia Planitia
  '.........................ddddddddddddd..................................',
  '..........................ddddddddddd...................................',
  '...........................ddddddddd....................................',
  '........................................................................',
  '........................................................................',
  '.............bb.........................................................', // +32.5 Alba / Olympus region
  '...........bbbbb..............................................bb........', // +27.5 Olympus + Elysium
  '..........bbbbbbb...............................ddd...........bb........', // +22.5 Olympus + Syrtis Major N
  '...........bbbbb..bb...........................ddddd..........bb........',
  '..................bb..........................dddddd....................', // +12.5 Tharsis + Syrtis Major
  '.................bbb..........................dddddd....................',
  '.................bb....vvvvv..................dddddd....................', // +2.5
  '..................b..vvvvvvvvvv...............ddddd.....................', // -2.5
  '....................vvvvvvvvvvvvv..............dddd.....................', // -7.5 Valles Marineris
  '.....................vvvvvvvvv..ddddd...........dd......................', // -12.5
  '................................dddddddddd..............................', // -17.5 Mare Erythraeum + Sinus Sabaeus
  '.............................dddddddddddddd.............................',
  '............................dddddddddddddddd............................',
  '.............................ddddddddddddd.......bbbbb..................', // -32.5 Hellas N
  '................................................bbbbbbb.................', // -37.5 Hellas Basin
  '................................................bbbbbbb.................',
  '.................................................bbbbb..................',
  '........................................................................',
  '........................................................................',
  '........................................................................',
  '........................................................................',
  '........................................................................',
  '.............iiiiiiiiii..........................iiiiiiiiiiii...........',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii', // -87.5 South Polar Cap
];

/**
 * PLUTO 48x24 EQUIRECTANGULAR COARSE ALBEDO MAP [REAL]
 * Columns 0..47 => lon -180..+180 deg
 * Rows    0..23 => lat  +90.. -90 deg
 * Legend:
 *   '.' = Tan nitrogen-methane plains
 *   'h' = Tombaugh Regio / Sputnik Planitia bright heart plain
 *   'd' = Cthulhu Macula dark equatorial tholin belt
 *   'i' = Bright polar nitrogen frost
 */
const PLUTO_ROWS_48X24: readonly string[] = [
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  '................................................',
  '................................................',
  '................................................',
  '......................hhhh....hhhh..............', // Tombaugh Regio upper lobes
  '.....................hhhhhh..hhhhhh.............',
  '.....................hhhhhhhhhhhhhh.............',
  '......................hhhhhhhhhhhh..............',
  '.......................hhhhhhhhhh...............',
  '....ddddddddddddddd.....hhhhhhhh................', // Cthulhu Macula + Sputnik heart tip
  '...ddddddddddddddddd.....hhhhhh.................',
  '...dddddddddddddddddd.....hhhh..................',
  '....dddddddddddddddd............................',
  '.....dddddddddddddd.............................',
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
];

export const JUPITER_BANDS: readonly BandSpec[] = [
  { minLatDeg: 62, maxLatDeg: 90, name: 'North Polar Region', isBelt: true, tone: 0.28, turbulence: 0.25 },
  { minLatDeg: 42, maxLatDeg: 62, name: 'North Temperate Region', isBelt: false, tone: 0.62, turbulence: 0.35 },
  { minLatDeg: 24, maxLatDeg: 42, name: 'North Temperate Belt', isBelt: true, tone: 0.36, turbulence: 0.5 },
  { minLatDeg: 18, maxLatDeg: 24, name: 'North Tropical Zone', isBelt: false, tone: 0.88, turbulence: 0.45 },
  { minLatDeg: 7, maxLatDeg: 18, name: 'North Equatorial Belt', isBelt: true, tone: 0.22, turbulence: 0.72 },
  { minLatDeg: -7, maxLatDeg: 7, name: 'Equatorial Zone', isBelt: false, tone: 0.94, turbulence: 0.6 },
  { minLatDeg: -20, maxLatDeg: -7, name: 'South Equatorial Belt', isBelt: true, tone: 0.25, turbulence: 0.75 },
  { minLatDeg: -28, maxLatDeg: -20, name: 'South Tropical Zone', isBelt: false, tone: 0.86, turbulence: 0.5 },
  { minLatDeg: -38, maxLatDeg: -28, name: 'South Temperate Belt', isBelt: true, tone: 0.4, turbulence: 0.48 },
  { minLatDeg: -62, maxLatDeg: -38, name: 'South Temperate Region', isBelt: false, tone: 0.66, turbulence: 0.35 },
  { minLatDeg: -90, maxLatDeg: -62, name: 'South Polar Region', isBelt: true, tone: 0.3, turbulence: 0.25 },
];

export const SATURN_BANDS: readonly BandSpec[] = [
  { minLatDeg: 74, maxLatDeg: 90, name: 'North Polar Hexagon', isBelt: true, tone: 0.38, turbulence: 0.12 },
  { minLatDeg: 44, maxLatDeg: 74, name: 'North Temperate Region', isBelt: false, tone: 0.66, turbulence: 0.16 },
  { minLatDeg: 22, maxLatDeg: 44, name: 'North Temperate Belt', isBelt: true, tone: 0.52, turbulence: 0.18 },
  { minLatDeg: 12, maxLatDeg: 22, name: 'North Equatorial Belt', isBelt: true, tone: 0.48, turbulence: 0.22 },
  { minLatDeg: -12, maxLatDeg: 12, name: 'Equatorial Zone', isBelt: false, tone: 0.92, turbulence: 0.16 },
  { minLatDeg: -24, maxLatDeg: -12, name: 'South Equatorial Belt', isBelt: true, tone: 0.5, turbulence: 0.22 },
  { minLatDeg: -58, maxLatDeg: -24, name: 'South Temperate Region', isBelt: false, tone: 0.7, turbulence: 0.16 },
  { minLatDeg: -90, maxLatDeg: -58, name: 'South Polar Region', isBelt: true, tone: 0.42, turbulence: 0.14 },
];

/**
 * Saturn Ring System in units of Saturn equatorial radius (R_s = 58,232 km ~ 60,268 km eq):
 * Matches Cassini Division (between B and A) and Encke Gap (within A) as blank gaps.
 */
export const SATURN_RING_ZONES: readonly SaturnRingZone[] = [
  { innerRj: 1.24, outerRj: 1.52, kind: 'C', color: VGA.BROWN, glyph: '.', opacity: 0.35 },
  { innerRj: 1.53, outerRj: 1.98, kind: 'B', color: VGA.WHITE, glyph: '=', opacity: 0.95 },
  { innerRj: 1.98, outerRj: 2.07, kind: 'CASSINI', color: VGA.BLACK, glyph: ' ', opacity: 0.0 },
  { innerRj: 2.07, outerRj: 2.26, kind: 'A', color: VGA.YELLOW, glyph: '-', opacity: 0.72 },
  { innerRj: 2.26, outerRj: 2.29, kind: 'ENCKE', color: VGA.BLACK, glyph: ' ', opacity: 0.0 },
  { innerRj: 2.29, outerRj: 2.34, kind: 'A', color: VGA.YELLOW, glyph: '-', opacity: 0.68 },
  { innerRj: 2.39, outerRj: 2.43, kind: 'F', color: VGA.LIGHT_GRAY, glyph: ':', opacity: 0.45 },
];

export const NAMED_SURFACE_FEATURES: readonly NamedSurfaceFeature[] = [
  // Earth
  { bodyId: 'sol_earth', name: 'N. America', latDeg: 44, lonDeg: -100, fg: VGA.WHITE },
  { bodyId: 'sol_earth', name: 'S. America', latDeg: -14, lonDeg: -58, fg: VGA.WHITE },
  { bodyId: 'sol_earth', name: 'Europe', latDeg: 50, lonDeg: 14, fg: VGA.WHITE },
  { bodyId: 'sol_earth', name: 'Sahara', latDeg: 22, lonDeg: 14, fg: VGA.YELLOW },
  { bodyId: 'sol_earth', name: 'Himalayas', latDeg: 32, lonDeg: 86, fg: VGA.WHITE },
  { bodyId: 'sol_earth', name: 'Australia', latDeg: -24, lonDeg: 134, fg: VGA.YELLOW },
  { bodyId: 'sol_earth', name: 'Greenland', latDeg: 72, lonDeg: -42, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'sol_earth', name: 'Antarctica', latDeg: -82, lonDeg: 20, fg: VGA.BRIGHT_CYAN },

  // Luna
  { bodyId: 'moon_luna', name: 'Mare Imbrium', latDeg: 33, lonDeg: -16, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'moon_luna', name: 'Mare Serenitatis', latDeg: 28, lonDeg: 18, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'moon_luna', name: 'Mare Tranquillitatis', latDeg: 9, lonDeg: 31, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'moon_luna', name: 'O. Procellarum', latDeg: 18, lonDeg: -52, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'moon_luna', name: 'Tycho', latDeg: -43, lonDeg: -11, fg: VGA.WHITE },
  { bodyId: 'moon_luna', name: 'Copernicus', latDeg: 10, lonDeg: -20, fg: VGA.WHITE },
  { bodyId: 'moon_luna', name: 'Mare Crisium', latDeg: 17, lonDeg: 59, fg: VGA.BRIGHT_CYAN },

  // Mars
  { bodyId: 'sol_mars', name: 'Olympus Mons', latDeg: 19, lonDeg: -134, fg: VGA.WHITE },
  { bodyId: 'sol_mars', name: 'Tharsis', latDeg: 2, lonDeg: -110, fg: VGA.YELLOW },
  { bodyId: 'sol_mars', name: 'Valles Marineris', latDeg: -14, lonDeg: -59, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'sol_mars', name: 'Syrtis Major', latDeg: 10, lonDeg: 69, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'sol_mars', name: 'Hellas Basin', latDeg: -42, lonDeg: 70, fg: VGA.YELLOW },
  { bodyId: 'sol_mars', name: 'North Polar Cap', latDeg: 84, lonDeg: 0, fg: VGA.WHITE },

  // Jupiter
  { bodyId: 'sol_jupiter', name: 'Great Red Spot', latDeg: -22, lonDeg: 18, driftDegPerDay: -0.025, fg: VGA.BRIGHT_RED },
  { bodyId: 'sol_jupiter', name: 'Equatorial Zone', latDeg: 0, lonDeg: -60, fg: VGA.WHITE },
  { bodyId: 'sol_jupiter', name: 'North Eq. Belt', latDeg: 12, lonDeg: 45, fg: VGA.YELLOW },

  // Saturn
  { bodyId: 'sol_saturn', name: 'Polar Hexagon', latDeg: 82, lonDeg: 0, fg: VGA.BRIGHT_CYAN },
  { bodyId: 'sol_saturn', name: 'Equatorial Zone', latDeg: 0, lonDeg: 35, fg: VGA.WHITE },

  // Neptune
  { bodyId: 'sol_neptune', name: 'Great Dark Spot', latDeg: -20, lonDeg: 24, driftDegPerDay: -0.15, fg: VGA.BRIGHT_CYAN },

  // Io
  { bodyId: 'moon_io', name: 'Loki Patera', latDeg: 13, lonDeg: -51, fg: VGA.BRIGHT_RED },
  { bodyId: 'moon_io', name: 'Pele', latDeg: -19, lonDeg: 105, fg: VGA.BRIGHT_RED },

  // Europa
  { bodyId: 'moon_europa', name: 'Conamara Chaos', latDeg: 9, lonDeg: 87, fg: VGA.YELLOW },

  // Enceladus
  { bodyId: 'moon_enceladus', name: 'Tiger Stripes', latDeg: -75, lonDeg: 15, fg: VGA.BRIGHT_CYAN },

  // Pluto & Charon
  { bodyId: 'sol_pluto', name: 'Tombaugh Regio', latDeg: 18, lonDeg: 5, fg: VGA.WHITE },
  { bodyId: 'sol_pluto', name: 'Cthulhu Macula', latDeg: -8, lonDeg: -105, fg: VGA.YELLOW },
  { bodyId: 'moon_charon', name: 'Mordor Macula', latDeg: 76, lonDeg: 0, fg: VGA.YELLOW },

  // Small bodies
  { bodyId: 'moon_phobos', name: 'Stickney Crater', latDeg: -5, lonDeg: 49, fg: VGA.WHITE },
  { bodyId: 'sol_vesta', name: 'Rheasilvia', latDeg: -75, lonDeg: 0, fg: VGA.WHITE },
  { bodyId: 'sol_ceres', name: 'Occator Crater', latDeg: 20, lonDeg: -120, fg: VGA.WHITE },
];

function sampleGridBilinearOrChar(
  rows: readonly string[],
  latDeg: number,
  lonDeg: number
): string {
  const h = rows.length;
  const w = rows[0]!.length;
  // Normalize lon to [-180, 180)
  let lon = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  const lat = Math.max(-90, Math.min(90, latDeg));
  const u = ((lon + 180) / 360) * w;
  const v = ((90 - lat) / 180) * h;
  const col = ((Math.floor(u) % w) + w) % w;
  const row = Math.max(0, Math.min(h - 1, Math.floor(v)));
  return rows[row]![col] ?? '.';
}

export function sampleEarthCoarseMap(latDeg: number, lonDeg: number): string {
  return sampleGridBilinearOrChar(EARTH_ROWS_90X45, latDeg, lonDeg);
}

export function sampleLunaCoarseMap(latDeg: number, lonDeg: number): string {
  return sampleGridBilinearOrChar(LUNA_ROWS_72X36, latDeg, lonDeg);
}

export function sampleMarsCoarseMap(latDeg: number, lonDeg: number): string {
  return sampleGridBilinearOrChar(MARS_ROWS_72X36, latDeg, lonDeg);
}

export function samplePlutoCoarseMap(latDeg: number, lonDeg: number): string {
  return sampleGridBilinearOrChar(PLUTO_ROWS_48X24, latDeg, lonDeg);
}

export function hasRealCoarseMap(bodyId: string): boolean {
  return (
    bodyId === 'sol_earth' ||
    bodyId === 'moon_luna' ||
    bodyId === 'sol_mars' ||
    bodyId === 'sol_pluto' ||
    bodyId === 'sol_jupiter' ||
    bodyId === 'sol_saturn' ||
    bodyId === 'sol_venus' ||
    bodyId === 'sol_mercury' ||
    bodyId === 'sol_uranus' ||
    bodyId === 'sol_neptune' ||
    bodyId === 'moon_io' ||
    bodyId === 'moon_europa' ||
    bodyId === 'moon_ganymede' ||
    bodyId === 'moon_callisto' ||
    bodyId === 'moon_titan' ||
    bodyId === 'moon_enceladus' ||
    bodyId === 'moon_triton' ||
    bodyId === 'moon_charon' ||
    bodyId === 'moon_phobos' ||
    bodyId === 'moon_deimos' ||
    bodyId === 'star_sol'
  );
}
