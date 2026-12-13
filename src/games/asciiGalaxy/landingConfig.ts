import { VGA, type VgaColor } from './config';
import type { SurfaceBodyDescriptor } from './planetSurface';
import type { ProvenanceTag, SelectionTarget } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — LANDING, TERRAIN RAMPS, BODY RELIEF & REAL SITES CONFIG
 * ============================================================================
 */

export type TerrainRecipe =
  | 'terrestrial'
  | 'ocean'
  | 'cratered'
  | 'mars'
  | 'ice_cracks'
  | 'tiger_stripes'
  | 'pluto'
  | 'volcanic_sulfur'
  | 'lava_world'
  | 'titan'
  | 'venus'
  | 'irregular'
  | 'comet';

export type LiquidSurfaceType = 'none' | 'water' | 'methane' | 'lava' | 'frozen_water';

export type SurfaceRampKey =
  | 'rock'
  | 'regolith'
  | 'sand'
  | 'dust'
  | 'ice'
  | 'nitrogenIce'
  | 'sulfur'
  | 'water'
  | 'methaneLiquid'
  | 'lava'
  | 'crust'
  | 'cloudDeck'
  | 'hazard';

export interface SurfaceColorRamp {
  key: SurfaceRampKey;
  label: string;
  /** Single hue family, 3-4 exact VGA palette indices ordered dark -> bright */
  colors: readonly VgaColor[];
  /** >= 10 monotonic luminance CP437 glyphs ordered dark -> bright */
  glyphs: string;
}

export const TERRAIN_SHADE_RAMP = " .'`,-:=+*oO#%@"; // 15 monotonic steps

export const SURFACE_RAMPS: Record<SurfaceRampKey, SurfaceColorRamp> = {
  rock: {
    key: 'rock',
    label: 'Silicate Rock',
    colors: [VGA.DARK_GRAY, VGA.LIGHT_GRAY, VGA.WHITE],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  regolith: {
    key: 'regolith',
    label: 'Lunar Regolith',
    colors: [VGA.DARK_GRAY, VGA.LIGHT_GRAY, VGA.WHITE],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  sand: {
    key: 'sand',
    label: 'Dune / Ochre Sand',
    colors: [VGA.RED, VGA.BROWN, VGA.YELLOW],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  dust: {
    key: 'dust',
    label: 'Iron-Oxide Dust',
    colors: [VGA.RED, VGA.BROWN, VGA.BRIGHT_RED],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  ice: {
    key: 'ice',
    label: 'Water Ice',
    colors: [VGA.CYAN, VGA.LIGHT_GRAY, VGA.WHITE],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  nitrogenIce: {
    key: 'nitrogenIce',
    label: 'Nitrogen / Cryo Ice',
    colors: [VGA.CYAN, VGA.BRIGHT_CYAN, VGA.WHITE],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  sulfur: {
    key: 'sulfur',
    label: 'Sulfur Plains',
    colors: [VGA.BROWN, VGA.YELLOW, VGA.WHITE],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  water: {
    key: 'water',
    label: 'Liquid Water',
    colors: [VGA.BLUE, VGA.BRIGHT_BLUE, VGA.BRIGHT_CYAN],
    glyphs: ' ~=-~=~=*#%@',
  },
  methaneLiquid: {
    key: 'methaneLiquid',
    label: 'Liquid Methane',
    colors: [VGA.BLUE, VGA.CYAN, VGA.BROWN],
    glyphs: ' ~=-~=~=*#%@',
  },
  lava: {
    key: 'lava',
    label: 'Molten Lava',
    colors: [VGA.RED, VGA.BRIGHT_RED, VGA.YELLOW],
    glyphs: ' .:-=+*#%@',
  },
  crust: {
    key: 'crust',
    label: 'Basalt / Carbon Crust',
    colors: [VGA.DARK_GRAY, VGA.BROWN, VGA.LIGHT_GRAY],
    glyphs: TERRAIN_SHADE_RAMP,
  },
  cloudDeck: {
    key: 'cloudDeck',
    label: 'Atmospheric Cloud Deck',
    colors: [VGA.BLUE, VGA.CYAN, VGA.YELLOW, VGA.WHITE],
    glyphs: ' .:-=+*oO#%@',
  },
  hazard: {
    key: 'hazard',
    label: 'Surface Hazard',
    colors: [VGA.RED, VGA.BRIGHT_RED, VGA.YELLOW],
    glyphs: ' .:-=+*#%@',
  },
};

export interface HorizonSurfaceRamp {
  name: string;
  colors: readonly VgaColor[];
  glyphs: string;
}

export const HORIZON_VIEW_CONFIG = {
  highAltThresholdM: 2_000,
  wideFovHDeg: 90,
  lowFovHDeg: 78,
  nearFieldDistM: 200,
  nearFieldMinStepM: 1.5,
  coarseOrbitRingRadiusM: 100_000,
  maxSyncBudgetColdMs: 10,
  maxSyncBudgetStreamMs: 2.8,
} as const;

const HORIZON_RAMP_GRAY: HorizonSurfaceRamp = {
  name: 'gray_regolith',
  colors: [VGA.DARK_GRAY, VGA.LIGHT_GRAY, VGA.WHITE],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_MARS: HorizonSurfaceRamp = {
  name: 'mars_oxide',
  colors: [VGA.RED, VGA.BROWN, VGA.BRIGHT_RED],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_TITAN: HorizonSurfaceRamp = {
  name: 'titan_orange_brown',
  colors: [VGA.RED, VGA.BROWN, VGA.YELLOW],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_IO: HorizonSurfaceRamp = {
  name: 'io_yellow_brown',
  colors: [VGA.BROWN, VGA.YELLOW],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_ICE: HorizonSurfaceRamp = {
  name: 'ice_white_cyan',
  colors: [VGA.CYAN, VGA.BRIGHT_CYAN, VGA.WHITE],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_EARTH_LAND: HorizonSurfaceRamp = {
  name: 'earth_green_brown',
  colors: [VGA.BROWN, VGA.GREEN, VGA.BRIGHT_GREEN],
  glyphs: TERRAIN_SHADE_RAMP,
};

const HORIZON_RAMP_EARTH_SEA: HorizonSurfaceRamp = {
  name: 'earth_blue_sea',
  colors: [VGA.BLUE, VGA.BRIGHT_BLUE, VGA.BRIGHT_CYAN],
  glyphs: ' ~=-~=~=*#%@',
};

const HORIZON_RAMP_LAVA: HorizonSurfaceRamp = {
  name: 'lava_red_yellow',
  colors: [VGA.RED, VGA.BRIGHT_RED, VGA.YELLOW],
  glyphs: ' .:-=+*#%@',
};

/**
 * Returns ONE single hue-family VGA ramp for Horizon View per body/medium so
 * terrain color depends solely on lighting & surface type, never on row/dist/LOD.
 */
export function getHorizonSurfaceRamp(
  desc: SurfaceBodyDescriptor,
  cfg: BodyTerrainConfig,
  hazards = 0
): HorizonSurfaceRamp {
  const isLiquid = (hazards & 4) !== 0;
  const isLava = (hazards & 8) !== 0;
  const isFrozen = (hazards & 32) !== 0;

  if (desc.id === 'sol_mars' || cfg.recipe === 'mars') {
    return HORIZON_RAMP_MARS;
  }
  if (desc.id === 'moon_luna' || desc.id === 'sol_mercury' || desc.kind === 'asteroid' || cfg.recipe === 'irregular' || cfg.recipe === 'comet') {
    return HORIZON_RAMP_GRAY;
  }
  if (desc.id === 'moon_titan' || cfg.recipe === 'titan') {
    if (isLiquid) {
      return { name: 'titan_methane_liquid', colors: [VGA.RED, VGA.BROWN], glyphs: ' ~=-~=~=*#%@' };
    }
    return HORIZON_RAMP_TITAN;
  }
  if (desc.id === 'moon_io' || cfg.recipe === 'volcanic_sulfur') {
    return HORIZON_RAMP_IO;
  }
  if (desc.id === 'sol_venus' || cfg.recipe === 'venus') {
    return HORIZON_RAMP_TITAN;
  }
  if (desc.id === 'sol_earth' || cfg.recipe === 'terrestrial' || cfg.recipe === 'ocean') {
    if (isLiquid) return HORIZON_RAMP_EARTH_SEA;
    if (isFrozen) return HORIZON_RAMP_ICE;
    return HORIZON_RAMP_EARTH_LAND;
  }
  if (cfg.recipe === 'lava_world') {
    return isLava ? HORIZON_RAMP_LAVA : HORIZON_RAMP_GRAY;
  }
  if (
    cfg.primaryRamp === 'ice' ||
    cfg.primaryRamp === 'nitrogenIce' ||
    cfg.recipe === 'ice_cracks' ||
    cfg.recipe === 'tiger_stripes' ||
    cfg.recipe === 'pluto'
  ) {
    return HORIZON_RAMP_ICE;
  }
  if (cfg.primaryRamp === 'sand' || cfg.primaryRamp === 'dust') {
    return HORIZON_RAMP_TITAN;
  }
  return HORIZON_RAMP_GRAY;
}

export interface BodyTerrainConfig {
  bodyId: string;
  recipe: TerrainRecipe;
  seaLevelM: number;
  maxReliefM: number;
  roughness: number; // 0.1..2.0
  liquidType: LiquidSurfaceType;
  primaryRamp: SurfaceRampKey;
  secondaryRamp: SurfaceRampKey;
  /** Gas/ice giants only: pressure bar where lander crushes */
  crushPressureBar?: number;
  /** Venus surface survival window in sim seconds (~60 min = 3600s) */
  survivalTimerSec?: number;
  provenance: ProvenanceTag;
  approx?: boolean;
}

export const BODY_RELIEF_TABLE: Record<string, BodyTerrainConfig> = {
  sol_mercury: {
    bodyId: 'sol_mercury',
    recipe: 'cratered',
    seaLevelM: -4_500,
    maxReliefM: 10_000,
    roughness: 1.05,
    liquidType: 'none',
    primaryRamp: 'regolith',
    secondaryRamp: 'rock',
    provenance: 'REAL',
  },
  sol_venus: {
    bodyId: 'sol_venus',
    recipe: 'venus',
    seaLevelM: -2_900,
    maxReliefM: 13_000,
    roughness: 0.72,
    liquidType: 'none',
    primaryRamp: 'sand',
    secondaryRamp: 'crust',
    survivalTimerSec: 3600,
    provenance: 'REAL',
    approx: true,
  },
  sol_earth: {
    bodyId: 'sol_earth',
    recipe: 'terrestrial',
    seaLevelM: 0,
    maxReliefM: 9_000,
    roughness: 0.85,
    liquidType: 'water',
    primaryRamp: 'rock',
    secondaryRamp: 'sand',
    provenance: 'REAL',
  },
  sol_mars: {
    bodyId: 'sol_mars',
    recipe: 'mars',
    seaLevelM: -4_000,
    maxReliefM: 21_500,
    roughness: 0.92,
    liquidType: 'none',
    primaryRamp: 'dust',
    secondaryRamp: 'sand',
    provenance: 'REAL',
  },
  sol_ceres: {
    bodyId: 'sol_ceres',
    recipe: 'cratered',
    seaLevelM: -3_000,
    maxReliefM: 8_500,
    roughness: 1.15,
    liquidType: 'none',
    primaryRamp: 'regolith',
    secondaryRamp: 'ice',
    provenance: 'REAL',
  },
  sol_vesta: {
    bodyId: 'sol_vesta',
    recipe: 'irregular',
    seaLevelM: -5_000,
    maxReliefM: 22_000,
    roughness: 1.35,
    liquidType: 'none',
    primaryRamp: 'rock',
    secondaryRamp: 'crust',
    provenance: 'REAL',
    approx: true,
  },
  sol_pallas: {
    bodyId: 'sol_pallas',
    recipe: 'irregular',
    seaLevelM: -4_000,
    maxReliefM: 16_000,
    roughness: 1.3,
    liquidType: 'none',
    primaryRamp: 'rock',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
    approx: true,
  },
  sol_pluto: {
    bodyId: 'sol_pluto',
    recipe: 'pluto',
    seaLevelM: -2_000,
    maxReliefM: 6_500,
    roughness: 0.78,
    liquidType: 'none',
    primaryRamp: 'nitrogenIce',
    secondaryRamp: 'crust',
    provenance: 'REAL',
  },
  sol_haumea: {
    bodyId: 'sol_haumea',
    recipe: 'ice_cracks',
    seaLevelM: -1_500,
    maxReliefM: 4_500,
    roughness: 0.85,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'rock',
    provenance: 'REAL',
    approx: true,
  },
  sol_makemake: {
    bodyId: 'sol_makemake',
    recipe: 'pluto',
    seaLevelM: -1_500,
    maxReliefM: 5_000,
    roughness: 0.8,
    liquidType: 'none',
    primaryRamp: 'sand',
    secondaryRamp: 'ice',
    provenance: 'REAL',
    approx: true,
  },
  sol_eris: {
    bodyId: 'sol_eris',
    recipe: 'pluto',
    seaLevelM: -1_500,
    maxReliefM: 5_000,
    roughness: 0.75,
    liquidType: 'none',
    primaryRamp: 'nitrogenIce',
    secondaryRamp: 'ice',
    provenance: 'REAL',
    approx: true,
  },
  sol_halley: {
    bodyId: 'sol_halley',
    recipe: 'comet',
    seaLevelM: -300,
    maxReliefM: 850,
    roughness: 1.5,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'nitrogenIce',
    provenance: 'REAL',
    approx: true,
  },
  sol_halebopp: {
    bodyId: 'sol_halebopp',
    recipe: 'comet',
    seaLevelM: -500,
    maxReliefM: 2_400,
    roughness: 1.45,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'nitrogenIce',
    provenance: 'REAL',
    approx: true,
  },
  sol_67p: {
    bodyId: 'sol_67p',
    recipe: 'comet',
    seaLevelM: -220,
    maxReliefM: 550,
    roughness: 1.65,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'ice',
    provenance: 'REAL',
    approx: true,
  },
  moon_luna: {
    bodyId: 'moon_luna',
    recipe: 'cratered',
    seaLevelM: -3_200,
    maxReliefM: 10_500,
    roughness: 0.96,
    liquidType: 'none',
    primaryRamp: 'regolith',
    secondaryRamp: 'rock',
    provenance: 'REAL',
  },
  moon_phobos: {
    bodyId: 'moon_phobos',
    recipe: 'irregular',
    seaLevelM: -400,
    maxReliefM: 1_200,
    roughness: 1.55,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
    approx: true,
  },
  moon_deimos: {
    bodyId: 'moon_deimos',
    recipe: 'irregular',
    seaLevelM: -250,
    maxReliefM: 750,
    roughness: 1.35,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
    approx: true,
  },
  moon_io: {
    bodyId: 'moon_io',
    recipe: 'volcanic_sulfur',
    seaLevelM: -600,
    maxReliefM: 8_000,
    roughness: 0.9,
    liquidType: 'lava',
    primaryRamp: 'sulfur',
    secondaryRamp: 'lava',
    provenance: 'REAL',
  },
  moon_europa: {
    bodyId: 'moon_europa',
    recipe: 'ice_cracks',
    seaLevelM: -300,
    maxReliefM: 900,
    roughness: 0.45,
    liquidType: 'frozen_water',
    primaryRamp: 'ice',
    secondaryRamp: 'sand',
    provenance: 'REAL',
  },
  moon_ganymede: {
    bodyId: 'moon_ganymede',
    recipe: 'ice_cracks',
    seaLevelM: -1_800,
    maxReliefM: 5_200,
    roughness: 0.82,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_callisto: {
    bodyId: 'moon_callisto',
    recipe: 'cratered',
    seaLevelM: -2_200,
    maxReliefM: 6_000,
    roughness: 1.15,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'ice',
    provenance: 'REAL',
  },
  moon_mimas: {
    bodyId: 'moon_mimas',
    recipe: 'cratered',
    seaLevelM: -2_500,
    maxReliefM: 9_000,
    roughness: 1.25,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
    approx: true,
  },
  moon_enceladus: {
    bodyId: 'moon_enceladus',
    recipe: 'tiger_stripes',
    seaLevelM: -500,
    maxReliefM: 1_800,
    roughness: 0.55,
    liquidType: 'frozen_water',
    primaryRamp: 'nitrogenIce',
    secondaryRamp: 'ice',
    provenance: 'REAL',
  },
  moon_tethys: {
    bodyId: 'moon_tethys',
    recipe: 'cratered',
    seaLevelM: -2_000,
    maxReliefM: 6_500,
    roughness: 1.05,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_dione: {
    bodyId: 'moon_dione',
    recipe: 'ice_cracks',
    seaLevelM: -1_500,
    maxReliefM: 4_800,
    roughness: 0.9,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_rhea: {
    bodyId: 'moon_rhea',
    recipe: 'cratered',
    seaLevelM: -1_800,
    maxReliefM: 5_500,
    roughness: 1.08,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_titan: {
    bodyId: 'moon_titan',
    recipe: 'titan',
    seaLevelM: 0,
    maxReliefM: 2_800,
    roughness: 0.55,
    liquidType: 'methane',
    primaryRamp: 'sand',
    secondaryRamp: 'methaneLiquid',
    provenance: 'REAL',
  },
  moon_iapetus: {
    bodyId: 'moon_iapetus',
    recipe: 'cratered',
    seaLevelM: -2_000,
    maxReliefM: 15_000,
    roughness: 1.15,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'ice',
    provenance: 'REAL',
    approx: true,
  },
  moon_miranda: {
    bodyId: 'moon_miranda',
    recipe: 'ice_cracks',
    seaLevelM: -3_000,
    maxReliefM: 14_000,
    roughness: 1.38,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'rock',
    provenance: 'REAL',
    approx: true,
  },
  moon_ariel: {
    bodyId: 'moon_ariel',
    recipe: 'ice_cracks',
    seaLevelM: -1_500,
    maxReliefM: 4_500,
    roughness: 0.9,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_umbriel: {
    bodyId: 'moon_umbriel',
    recipe: 'cratered',
    seaLevelM: -1_500,
    maxReliefM: 4_500,
    roughness: 1.05,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_titania: {
    bodyId: 'moon_titania',
    recipe: 'ice_cracks',
    seaLevelM: -1_800,
    maxReliefM: 5_200,
    roughness: 0.95,
    liquidType: 'none',
    primaryRamp: 'ice',
    secondaryRamp: 'regolith',
    provenance: 'REAL',
  },
  moon_oberon: {
    bodyId: 'moon_oberon',
    recipe: 'cratered',
    seaLevelM: -1_800,
    maxReliefM: 5_500,
    roughness: 1.05,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'ice',
    provenance: 'REAL',
  },
  moon_triton: {
    bodyId: 'moon_triton',
    recipe: 'pluto',
    seaLevelM: -1_000,
    maxReliefM: 2_500,
    roughness: 0.65,
    liquidType: 'none',
    primaryRamp: 'nitrogenIce',
    secondaryRamp: 'ice',
    provenance: 'REAL',
  },
  moon_proteus: {
    bodyId: 'moon_proteus',
    recipe: 'irregular',
    seaLevelM: -1_200,
    maxReliefM: 5_500,
    roughness: 1.4,
    liquidType: 'none',
    primaryRamp: 'crust',
    secondaryRamp: 'rock',
    provenance: 'REAL',
    approx: true,
  },
  moon_charon: {
    bodyId: 'moon_charon',
    recipe: 'ice_cracks',
    seaLevelM: -2_000,
    maxReliefM: 7_500,
    roughness: 1.0,
    liquidType: 'none',
    primaryRamp: 'regolith',
    secondaryRamp: 'sand',
    provenance: 'REAL',
  },
  sol_jupiter: {
    bodyId: 'sol_jupiter',
    recipe: 'venus',
    seaLevelM: 0,
    maxReliefM: 0,
    roughness: 0,
    liquidType: 'none',
    primaryRamp: 'cloudDeck',
    secondaryRamp: 'sand',
    crushPressureBar: 120,
    provenance: 'REAL',
    approx: true,
  },
  sol_saturn: {
    bodyId: 'sol_saturn',
    recipe: 'venus',
    seaLevelM: 0,
    maxReliefM: 0,
    roughness: 0,
    liquidType: 'none',
    primaryRamp: 'cloudDeck',
    secondaryRamp: 'sand',
    crushPressureBar: 100,
    provenance: 'REAL',
    approx: true,
  },
  sol_uranus: {
    bodyId: 'sol_uranus',
    recipe: 'venus',
    seaLevelM: 0,
    maxReliefM: 0,
    roughness: 0,
    liquidType: 'none',
    primaryRamp: 'cloudDeck',
    secondaryRamp: 'ice',
    crushPressureBar: 200,
    provenance: 'REAL',
    approx: true,
  },
  sol_neptune: {
    bodyId: 'sol_neptune',
    recipe: 'venus',
    seaLevelM: 0,
    maxReliefM: 0,
    roughness: 0,
    liquidType: 'none',
    primaryRamp: 'cloudDeck',
    secondaryRamp: 'ice',
    crushPressureBar: 250,
    provenance: 'REAL',
    approx: true,
  },
};

export function getTerrainConfigForBody(desc: SurfaceBodyDescriptor): BodyTerrainConfig {
  const real = BODY_RELIEF_TABLE[desc.id];
  if (real) return real;

  // Derive procedural relief scaled by gravity & radius (small moons/asteroids get lumpy relief up to km)
  const radKm = Math.max(0.4, desc.radiusM / 1000);
  if (
    desc.kind === 'gas giant' ||
    desc.kind === 'hot Jupiter' ||
    desc.kind === 'ice giant' ||
    desc.kind === 'mini-Neptune'
  ) {
    return {
      bodyId: desc.id,
      recipe: 'venus',
      seaLevelM: 0,
      maxReliefM: 0,
      roughness: 0,
      liquidType: 'none',
      primaryRamp: 'cloudDeck',
      secondaryRamp: 'ice',
      crushPressureBar: desc.kind === 'ice giant' || desc.kind === 'mini-Neptune' ? 200 : 120,
      provenance: 'DERIVED',
      approx: true,
    };
  }

  if (desc.kind === 'comet') {
    return {
      bodyId: desc.id,
      recipe: 'comet',
      seaLevelM: -Math.min(400, radKm * 120),
      maxReliefM: Math.max(250, Math.min(3_000, radKm * 320)),
      roughness: 1.5,
      liquidType: 'none',
      primaryRamp: 'crust',
      secondaryRamp: 'nitrogenIce',
      provenance: 'PROC',
      approx: true,
    };
  }

  if (desc.isIrregular || desc.kind === 'asteroid' || radKm < 250) {
    const lump = Math.max(200, Math.min(14_000, radKm * 240));
    return {
      bodyId: desc.id,
      recipe: 'irregular',
      seaLevelM: -lump * 0.35,
      maxReliefM: lump,
      roughness: 1.4,
      liquidType: 'none',
      primaryRamp: desc.albedo > 0.35 ? 'ice' : 'rock',
      secondaryRamp: 'crust',
      provenance: 'PROC',
      approx: true,
    };
  }

  if (desc.kind === 'lava world') {
    return {
      bodyId: desc.id,
      recipe: 'lava_world',
      seaLevelM: 0,
      maxReliefM: Math.min(16_000, 6_000 + radKm * 0.9),
      roughness: 1.1,
      liquidType: 'lava',
      primaryRamp: 'crust',
      secondaryRamp: 'lava',
      provenance: 'PROC',
    };
  }

  if (desc.kind === 'ocean') {
    const frozen = desc.teqK < 255;
    return {
      bodyId: desc.id,
      recipe: 'ocean',
      seaLevelM: 0,
      maxReliefM: Math.min(11_000, 5_000 + radKm * 0.6),
      roughness: 0.8,
      liquidType: frozen ? 'frozen_water' : 'water',
      primaryRamp: frozen ? 'ice' : 'rock',
      secondaryRamp: 'water',
      provenance: 'PROC',
    };
  }

  if (desc.teqK < 155 || (desc.kind === 'moon' && desc.albedo > 0.45)) {
    return {
      bodyId: desc.id,
      recipe: 'ice_cracks',
      seaLevelM: -1_600,
      maxReliefM: Math.min(7_500, 1_500 + radKm * 1.4),
      roughness: 0.72,
      liquidType: desc.teqK < 255 ? 'frozen_water' : 'none',
      primaryRamp: 'ice',
      secondaryRamp: 'nitrogenIce',
      provenance: 'PROC',
    };
  }

  if (desc.hasAtmosphere && desc.teqK >= 225 && desc.teqK <= 365) {
    return {
      bodyId: desc.id,
      recipe: 'terrestrial',
      seaLevelM: 0,
      maxReliefM: Math.min(13_000, 4_500 + radKm * 0.7),
      roughness: 0.88,
      liquidType: desc.teqK < 255 ? 'frozen_water' : 'water',
      primaryRamp: 'rock',
      secondaryRamp: 'sand',
      provenance: 'PROC',
    };
  }

  if (desc.hasAtmosphere && desc.atmospherePressureAtm > 15) {
    return {
      bodyId: desc.id,
      recipe: 'venus',
      seaLevelM: -2_500,
      maxReliefM: 11_000,
      roughness: 0.78,
      liquidType: 'none',
      primaryRamp: 'sand',
      secondaryRamp: 'crust',
      survivalTimerSec: desc.teqK > 550 ? 3600 : undefined,
      provenance: 'PROC',
    };
  }

  return {
    bodyId: desc.id,
    recipe: 'cratered',
    seaLevelM: -3_000,
    maxReliefM: Math.min(14_000, 2_500 + radKm * 1.8),
    roughness: 1.05,
    liquidType: 'none',
    primaryRamp: desc.albedo > 0.22 ? 'sand' : 'regolith',
    secondaryRamp: 'rock',
    provenance: 'PROC',
  };
}

export interface RealLandingSite {
  id: string;
  bodyId: string;
  name: string;
  agencyYear: string;
  latDeg: number;
  lonDeg: number;
  note: string;
  provenance: ProvenanceTag;
  approx?: boolean;
}

export const REAL_LANDING_SITES: readonly RealLandingSite[] = [
  // Moon (Apollo, Luna, Chang'e)
  { id: 'site_apollo11', bodyId: 'moon_luna', name: 'Apollo 11 (Tranquility)', agencyYear: 'NASA 1969', latDeg: 0.674, lonDeg: 23.473, note: 'First crewed lunar landing (Mare Tranquillitatis)', provenance: 'REAL' },
  { id: 'site_apollo12', bodyId: 'moon_luna', name: 'Apollo 12 (Oceanus Proc.)', agencyYear: 'NASA 1969', latDeg: -3.012, lonDeg: -23.422, note: 'Precision landing near Surveyor 3 crater', provenance: 'REAL' },
  { id: 'site_apollo14', bodyId: 'moon_luna', name: 'Apollo 14 (Fra Mauro)', agencyYear: 'NASA 1971', latDeg: -3.645, lonDeg: -17.471, note: 'Fra Mauro highland ejecta blanket', provenance: 'REAL' },
  { id: 'site_apollo15', bodyId: 'moon_luna', name: 'Apollo 15 (Hadley Rille)', agencyYear: 'NASA 1971', latDeg: 26.132, lonDeg: 3.634, note: 'Apennine mountain front & Hadley Rille', provenance: 'REAL' },
  { id: 'site_apollo16', bodyId: 'moon_luna', name: 'Apollo 16 (Descartes)', agencyYear: 'NASA 1972', latDeg: -8.973, lonDeg: 15.500, note: 'Central lunar highlands near Stone Mountain', provenance: 'REAL' },
  { id: 'site_apollo17', bodyId: 'moon_luna', name: 'Apollo 17 (Taurus-Littrow)', agencyYear: 'NASA 1972', latDeg: 20.191, lonDeg: 30.772, note: 'Deep valley in Taurus-Littrow highlands', provenance: 'REAL' },
  { id: 'site_luna9', bodyId: 'moon_luna', name: 'Luna 9 (Oceanus Proc.)', agencyYear: 'USSR 1966', latDeg: 7.08, lonDeg: -64.37, note: 'First soft landing on another celestial body', provenance: 'REAL' },
  { id: 'site_change4', bodyId: 'moon_luna', name: "Chang'e 4 (Von Karman)", agencyYear: 'CNSA 2019', latDeg: -45.445, lonDeg: 177.599, note: 'First lunar far-side soft landing (SPA basin)', provenance: 'REAL' },

  // Mars
  { id: 'site_viking1', bodyId: 'sol_mars', name: 'Viking 1 (Chryse Plan.)', agencyYear: 'NASA 1976', latDeg: 22.27, lonDeg: -47.95, note: 'First sustained US Mars surface operations', provenance: 'REAL' },
  { id: 'site_viking2', bodyId: 'sol_mars', name: 'Viking 2 (Utopia Plan.)', agencyYear: 'NASA 1976', latDeg: 47.64, lonDeg: 134.29, note: 'Northern rocky plains of Utopia Planitia', provenance: 'REAL' },
  { id: 'site_pathfinder', bodyId: 'sol_mars', name: 'Pathfinder (Ares Vallis)', agencyYear: 'NASA 1997', latDeg: 19.13, lonDeg: -33.22, note: 'Outflow flood channel & Sojourner rover', provenance: 'REAL' },
  { id: 'site_spirit', bodyId: 'sol_mars', name: 'Spirit (Gusev Crater)', agencyYear: 'NASA 2004', latDeg: -14.57, lonDeg: 175.47, note: 'Columbia Hills in 166 km Gusev Crater', provenance: 'REAL' },
  { id: 'site_opportunity', bodyId: 'sol_mars', name: 'Opportunity (Meridiani)', agencyYear: 'NASA 2004', latDeg: -1.95, lonDeg: -5.53, note: 'Hematite plains of Meridiani Planum', provenance: 'REAL' },
  { id: 'site_curiosity', bodyId: 'sol_mars', name: 'Curiosity (Gale Crater)', agencyYear: 'NASA 2012', latDeg: -4.589, lonDeg: 137.442, note: 'Aeolis Palus at base of Mt. Sharp', provenance: 'REAL' },
  { id: 'site_perseverance', bodyId: 'sol_mars', name: 'Perseverance (Jezero)', agencyYear: 'NASA 2021', latDeg: 18.38, lonDeg: 77.58, note: 'Ancient lake delta fan in Jezero Crater', provenance: 'REAL' },

  // Titan, Venus, Comet 67P
  { id: 'site_huygens', bodyId: 'moon_titan', name: 'Huygens Probe (Xanadu)', agencyYear: 'ESA/NASA 2005', latDeg: -10.25, lonDeg: 167.65, note: 'First outer Solar System landing; icy pebble plain', provenance: 'REAL' },
  { id: 'site_venera13', bodyId: 'sol_venus', name: 'Venera 13 (Phoebe Regio)', agencyYear: 'USSR 1982', latDeg: -7.5, lonDeg: 303.0 - 360.0, note: 'First color panorama from Venusian basalt plains', provenance: 'REAL', approx: true },
  { id: 'site_philae', bodyId: 'sol_67p', name: 'Philae (Abydos / Agilkia)', agencyYear: 'ESA 2014', latDeg: 12.05, lonDeg: 25.0, note: 'First comet nucleus touchdown on 67P head lobe', provenance: 'REAL', approx: true },
];

export function getRealSitesForBody(bodyId: string): RealLandingSite[] {
  return REAL_LANDING_SITES.filter((s) => s.bodyId === bodyId);
}

export const LANDER_CONFIG = {
  dryMassKg: 2_200,
  initialFuelKg: 4_800,
  ispSec: 325,
  /** Base vacuum thrust in Newtons; auto-scaled up for high-g super-Earths so lander TWR >= 2.2 */
  baseThrustN: 45_000,
  minTwrDesign: 2.35,
  rcsTorqueDegPerSec2: 52,
  maxPitchRateDegS: 55,
  maxYawRateDegS: 65,
  maxRollRateDegS: 60,
  dragAreaM2: 14.0,
  dragCd: 1.25,
  chuteAreaM2: 420.0,
  chuteCd: 1.55,
  chuteMinDynamicPressurePa: 18,
  chuteMaxDynamicPressurePa: 22_000,
  heatShieldMaxPct: 100,
  /** Safe touchdown thresholds */
  maxSafeVzMs: 3.0,
  maxSafeVhMs: 1.5,
  maxSafeTiltDeg: 10.0,
  maxSafeSlopeDeg: 12.0,
  hardLandingVzMs: 8.5,
  hardLandingVhMs: 4.5,
  /** Tiny body escape velocity threshold for "ESCAPE VELOCITY TOO LOW, DON'T BOUNCE" */
  lowEscapeVelocityMs: 32.0,
  /** Reference Earth parking orbit altitude */
  earthOrbitAltM: 100_000,
  minOrbitAltM: 2_200,
  maxOrbitAltM: 220_000,
  /** Max surface tether radius from landed lander in metres */
  surfaceTetherRadiusM: 2_000,
  walkSpeedMs: 1.4,
  roverSpeedMs: 5.0,
  fastMoveMultiplier: 10.0,
  explosionFrames: 4,
  explosionFrameSec: 0.28,
} as const;

export const TERRAIN_LOD_CONFIG = {
  tileSamples: 64,
  /** Nominal base cell spacing in metres across 6 LOD rings (3200m -> 205km, 20000m -> 1280km orbital dome) */
  lodRingStepM: [5, 25, 125, 625, 3200, 20000] as readonly number[],
  cacheMaxBytes: 40 * 1024 * 1024, // ~40 MB LRU tile cache cap
  maxWorkerInFlight: 8,
  maxSyncTilesPerFrame: 2,
} as const;

export const LANDING_LOG_STORAGE_KEY = 'ascii_galaxy_landing_log_v1';

export interface TargetLandability {
  landable: boolean;
  isAtmosphericProbe: boolean;
  reason: string;
  buttonLabel: string;
}

export function classifyTargetLandability(target: SelectionTarget | null): TargetLandability {
  if (!target) {
    return {
      landable: false,
      isAtmosphericProbe: false,
      reason: 'Select a planet, moon, dwarf planet, asteroid, or comet first',
      buttonLabel: 'NO TARGET',
    };
  }
  if (target.type === 'region') {
    return {
      landable: false,
      isAtmosphericProbe: false,
      reason: `${target.region.kind.toUpperCase()}: no solid surface`,
      buttonLabel: 'REGION: no surface',
    };
  }
  if (target.type === 'companion') {
    return {
      landable: false,
      isAtmosphericProbe: false,
      reason: 'STAR: no solid surface',
      buttonLabel: 'STAR: no surface',
    };
  }
  if (target.type === 'star') {
    const label = target.star.isBlackHole || target.star.isSgrAStar || target.star.spectralLetter === 'BH'
      ? 'BLACK HOLE: no surface'
      : 'STAR: no surface';
    return {
      landable: false,
      isAtmosphericProbe: false,
      reason: label,
      buttonLabel: label,
    };
  }
  if (target.type === 'moon') {
    return {
      landable: true,
      isAtmosphericProbe: false,
      reason: `Land on ${target.moon.name}`,
      buttonLabel: '[Sh+L] LAND >>',
    };
  }
  const kind = target.planet.kind;
  if (kind === 'gas giant' || kind === 'hot Jupiter') {
    return {
      landable: true,
      isAtmosphericProbe: true,
      reason: 'GAS GIANT: no surface (Atmospheric Probe Descent)',
      buttonLabel: 'GAS GIANT: no surface',
    };
  }
  if (kind === 'ice giant' || kind === 'mini-Neptune') {
    return {
      landable: true,
      isAtmosphericProbe: true,
      reason: `${kind.toUpperCase()}: no surface (Atmospheric Probe)`,
      buttonLabel: 'ICE GIANT: no surface',
    };
  }
  return {
    landable: true,
    isAtmosphericProbe: false,
    reason: `Land on ${target.planet.name}`,
    buttonLabel: '[Sh+L] LAND >>',
  };
}
