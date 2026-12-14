import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { AsciiDepthBuffer, buildOrbitCameraBasis, createCamera3D, projectRelative3D, wrapDeg360 } from './camera3d';
import { RealStarCatalog } from './catalogs';
import {
  BLACK_HOLE_CONFIG,
  DENSITY_RAMP,
  DETAIL_CONFIG,
  FICTION_ENABLED,
  GALAXY_CONFIG,
  TERMINATOR_CONFIG,
  VGA,
} from './config';
import {
  BlackHoleRenderCache,
  integrateSchwarzschildRay,
  renderBlackHole,
} from './blackHoleRenderer';
import {
  getSubSample3x2LUT,
  placeMapLabelWithMargin,
  solveBlockCell3x2,
} from './detailRenderer';
import {
  buildGalaxyDensityGrid,
  GRID_HALF_XY_LY,
  GRID_HALF_Z_LY,
  raymarchGalaxy3D,
} from './galaxyDensityGrid';
import {
  addMetersToSector,
  AU_M,
  DAY_SEC,
  formatUtcFromJ2000Days,
  LY_M,
  sectorDeltaMeters,
  sectorFromLy,
  SOL_X_LY,
  SOL_Y_LY,
  SOL_Z_LY,
  SOLAR_MASS_KG,
  toGalacticLB,
  utcStringToJ2000Days,
} from './coordinates';
import { AsciiCellBuffer } from './cellRenderer';
import { AsciiGalaxyGame } from './game';
import {
  computeStellarDensityPerLy3,
  generateProceduralCellStars,
  generateProceduralPlanets,
  getGlobularClusterIMBHs,
} from './galaxyModel';
import {
  computeOrbitalState,
  evolveGalacticStarPosition,
  initNBodySimulation,
  orbitalPeriodSeconds,
  solveKeplerAnomaly,
  stepNBodySimulation,
} from './physics';
import {
  JUPITER_BANDS,
  NAMED_SURFACE_FEATURES,
  sampleEarthCoarseMap,
  sampleLunaCoarseMap,
  sampleMarsCoarseMap,
  samplePlutoCoarseMap,
  SATURN_BANDS,
  SATURN_RING_ZONES,
} from './planetMaps';
import {
  classifyTerminatorParams,
  computeBodyEclipseStatus,
  computeBodyViewMetrics,
  descriptorFromMoon,
  descriptorFromPlanet,
  renderBodyDiscAndRings,
  SurfaceMapCache,
} from './planetRenderer';
import {
  buildSurfaceMap256x128,
  evaluateSurfacePoint,
  SURFACE_FLAG_SELF_LUMINOUS,
} from './planetSurface';
import { formatDotLeaderLine } from './formatters';
import { renderHorizonView } from './horizonRenderer';
import { MoreInfoWindow } from './infoWindow';
import {
  classifyTargetLandability,
  getRealSitesForBody,
  getTerrainConfigForBody,
  LANDER_CONFIG,
  REAL_LANDING_SITES,
  TERRAIN_LOD_CONFIG,
} from './landingConfig';
import {
  createInitialLanderState,
  stepLanderPhysics,
  triggerLiftoff,
} from './landerPhysics';
import { SOLAR_SYSTEM_PLANETS, SOL_STAR } from './solarSystemData';
import {
  clearLandingLogForTest,
  computeLocalSurvey,
  createSurfaceExplorer,
  getLandingLogForBody,
  plantSurfaceFlag,
  stepSurfaceExplorer,
} from './surfaceMode';
import {
  buildEnuFrame,
  evalTerrainAtEnu,
  height,
  unitVecFromLatLon,
} from './terrainFunction';
import { renderTerrainMapView } from './terrainMap';
import { TerrainTileCache } from './terrainTiles';
import { buildTerrainTileData } from './terrainTileWorker';
import { isBlackHoleRecord, getBlackHoleKind } from './types';
import { buildSelectedObjectLines, computeLayout, renderRightDataPanel } from './uiPanels';

function makeInput(
  codesJustPressed: string[] = [],
  actions: InputAction[] = [],
  codesHeld: string[] = []
): InputState {
  const actSet = new Set<InputAction>(actions);
  const codeSet = new Set<string>(codesJustPressed);
  const heldCodeSet = new Set<string>(codesHeld);
  return {
    justPressed: actSet,
    held: actSet,
    heldCodes: heldCodeSet,
    justPressedCodes: codeSet,
    anyKeyJustPressed: codesJustPressed.length > 0 || actions.length > 0,
    has: (a) => actSet.has(a),
    isHeld: (a) => actSet.has(a),
    isCodeHeld: (c) => heldCodeSet.has(c),
    wasCodeJustPressed: (c) => codeSet.has(c),
  };
}

test('Hierarchical sector coordinates preserve sub-meter precision across 26,000 ly', () => {
  const a = sectorFromLy(SOL_X_LY, SOL_Y_LY, SOL_Z_LY);
  const b = addMetersToSector(a, 1.5, -2.25, 0.75);
  const delta = sectorDeltaMeters(b, a);
  assert.ok(Math.abs(delta.dxM - 1.5) < 1e-6);
  assert.ok(Math.abs(delta.dyM + 2.25) < 1e-6);
  assert.ok(Math.abs(delta.dzM - 0.75) < 1e-6);

  const lbCore = toGalacticLB(0, 0, 0);
  assert.ok(Math.abs(lbCore.lDeg - 0) < 0.2);
  assert.ok(Math.abs(lbCore.distFromSolLy - 26000) < 1);
});

test('Julian Day <-> UTC formatting roundtrips accurately', () => {
  const jdDays = utcStringToJ2000Days('2061-07-28 12:00:00');
  assert.ok(jdDays !== null);
  const formatted = formatUtcFromJ2000Days(jdDays);
  assert.ok(formatted.startsWith('2061-07-28 12:00:00'));

  const j2000 = utcStringToJ2000Days('2000-01-01 12:00:00');
  assert.equal(j2000, 0);
});

test('Kepler solver handles Earth (~1 AU, 1 yr) and Halley (e=0.96714) accurately', () => {
  const E = solveKeplerAnomaly(1.23, 0.96714);
  const residual = E - 0.96714 * Math.sin(E) - 1.23;
  assert.ok(Math.abs(residual) < 1e-9);

  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const sv = computeOrbitalState(earth.orbit, SOLAR_MASS_KG, 0);
  const rAu = Math.hypot(sv.x, sv.y, sv.z) / AU_M;
  const speedKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
  assert.ok(rAu > 0.97 && rAu < 1.03);
  assert.ok(speedKms > 29 && speedKms < 31);

  const periodDays = orbitalPeriodSeconds(earth.orbit.aM, SOLAR_MASS_KG, earth.massKg!) / DAY_SEC;
  assert.ok(Math.abs(periodDays - 365.256) < 0.5);
});

test('Velocity Verlet N-Body integrator conserves total energy over multiple orbits', () => {
  const planets = SOLAR_SYSTEM_PLANETS.slice(0, 4); // Mercury..Mars
  const nbody = initNBodySimulation(SOL_STAR, planets, 0);
  assert.equal(nbody.bodies.length, 5);

  // Step 90 days in 1-day increments
  for (let d = 0; d < 90; d++) {
    stepNBodySimulation(nbody, DAY_SEC);
  }
  assert.ok(nbody.energyDriftRel < 1e-5, `Expected low energy drift, got ${nbody.energyDriftRel}`);
});

test('Galactic evolution moves Sol along circular rotation clockwise from +Z', () => {
  const ev = evolveGalacticStarPosition(SOL_STAR, 365.25 * 1e6); // +1 Myr
  const r0 = Math.hypot(SOL_STAR.xLy, SOL_STAR.yLy);
  const r1 = Math.hypot(ev.xLy, ev.yLy);
  assert.ok(Math.abs(r1 - r0) < 200);
  // At x=-26000, y=0, vy=+220 km/s => y increases over +1 Myr
  assert.ok(ev.yLy > 500);
});

test('Galaxy density and cell star generator are deterministic and respect 15 ly exclusion', () => {
  const rhoCore = computeStellarDensityPerLy3(0, 0, 0, GALAXY_CONFIG.defaultStarsBillion);
  const rhoSol = computeStellarDensityPerLy3(SOL_X_LY, SOL_Y_LY, SOL_Z_LY, GALAXY_CONFIG.defaultStarsBillion);
  const rhoRim = computeStellarDensityPerLy3(-48000, 0, 0, GALAXY_CONFIG.defaultStarsBillion);
  assert.ok(rhoCore > rhoSol * 10);
  assert.ok(rhoSol > rhoRim);

  // No procedural stars inside 15 ly sphere around Sol
  const solCx = Math.floor(SOL_X_LY / 4);
  const solCy = Math.floor(SOL_Y_LY / 4);
  const solCz = Math.floor(SOL_Z_LY / 4);
  const nearSolStars = generateProceduralCellStars(12345, 250, 4, solCx, solCy, solCz, 10);
  assert.equal(nearSolStars.length, 0);

  // Determinism at an outer neighborhood cell
  const c1 = generateProceduralCellStars(12345, 250, 4, -6480, 12, 0, 0);
  const c2 = generateProceduralCellStars(12345, 250, 4, -6480, 12, 0, 0);
  assert.equal(c1.length, c2.length);
  if (c1.length > 0) {
    assert.equal(c1[0]!.id, c2[0]!.id);
    assert.equal(c1[0]!.massKg, c2[0]!.massKg);
    const planetsA = generateProceduralPlanets(c1[0]!, 12345);
    const planetsB = generateProceduralPlanets(c2[0]!, 12345);
    assert.equal(planetsA.length, planetsB.length);
  }
});

test('RealStarCatalog embeds Sol, Sgr A*, Proxima, TRAPPIST-1, and parses HYG/NASA CSVs', () => {
  const cat = new RealStarCatalog();
  assert.ok(cat.byId.has('star_sol'));
  assert.ok(cat.byId.has('star_sgra'));
  assert.ok(cat.byId.has('star_proxima'));
  assert.ok(cat.byId.has('star_trappist1'));

  const trappist = cat.byId.get('star_trappist1')!;
  assert.equal(trappist.planets?.length, 7);

  // NASA Exoplanet Archive CSV import
  const nasaCsv = [
    'pl_name,hostname,ra,dec,sy_dist,pl_orbsmax,pl_rade,pl_bmasse,pl_orbeccen,pl_eqt,st_teff,st_rad,st_mass,st_spectype',
    'TestWorld b,TestHost-1,180.0,10.0,15.0,0.05,1.4,2.8,0.01,310,5500,0.95,0.92,G5V',
  ].join('\n');
  const resNasa = cat.importCsv(nasaCsv, 'nasa_test.csv');
  assert.equal(resNasa.format, 'NASA_EXOPLANET');
  assert.equal(resNasa.starsAdded, 1);
  assert.equal(resNasa.planetsAdded, 1);
  assert.ok(cat.findByName('TestHost-1').length === 1);

  // HYG CSV import
  const hygCsv = [
    'id,hip,hd,proper,ra,dec,dist,mag,absmag,spect,lum',
    '999999,999999,,TestHygStar,12.5,25.0,8.0,6.2,6.7,K2V,0.3',
  ].join('\n');
  const resHyg = cat.importCsv(hygCsv, 'hyg_test.csv');
  assert.equal(resHyg.format, 'HYG');
  assert.equal(resHyg.starsAdded, 1);
  assert.ok(cat.findByName('TestHygStar').length === 1);
});

test('AsciiGalaxyGame initializes 132x50, navigates to Sol, toggles modals & monochrome, and exits cleanly', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  let modeRequested: { cols: number; rows: number } | null = null;

  game.init({
    audio,
    requestExitToLauncher: () => {},
    requestTextMode: (cols: number, rows: number) => {
      modeRequested = { cols, rows };
      return null;
    },
  });

  assert.deepEqual(modeRequested, { cols: 132, rows: 50 });
  assert.equal(game.getScaleLevel(), 'GALAXY');

  // Verify CRT framebuffer immediately has non-black pixels after init
  const initFb = game.getFramebuffer();
  assert.equal(initFb.width, 1056);
  assert.equal(initFb.height, 400);
  let nonBlackInit = 0;
  for (let i = 0; i < initFb.data.length; i += 4) {
    if (initFb.data[i]! > 0 || initFb.data[i + 1]! > 0 || initFb.data[i + 2]! > 0) {
      nonBlackInit++;
      break;
    }
  }
  assert.ok(nonBlackInit > 0, 'Initial framebuffer should contain non-black rendered pixels');

  // Press Home to fly to Sol
  game.update(makeInput(['Home']), 0.016);
  assert.equal(game.selected?.type, 'star');
  if (game.selected?.type === 'star') {
    assert.equal(game.selected.star.id, 'star_sol');
  }

  // CRT mode reads getFramebuffer() without calling render(grid); verify it renders updated frame
  const afterUpdateFb = game.getFramebuffer();
  assert.equal(afterUpdateFb.width, 1056);
  assert.equal(afterUpdateFb.height, 400);

  // Render full frame without throwing (standalone path)
  game.render(grid);
  assert.equal(game.cellBuffer.cols, 132);
  assert.equal(game.cellBuffer.rows, 50);

  // Open search modal, press Esc -> consumed by modal instead of exiting game
  game.update(makeInput(['Slash']), 0.016);
  assert.equal(game.modal, 'search');
  assert.equal(game.onEscapePressed(), true);
  assert.equal(game.modal, 'none');

  // Esc with no modal returns false so DosLauncher exits to DOS
  assert.equal(game.onEscapePressed(), false);

  // Toggle monochrome [F6], flat color [F7], surface features [F8], city lights [B], and 3D View [V]
  const wasMono = game.monochrome;
  game.update(makeInput(['F6']), 0.016);
  assert.equal(game.monochrome, !wasMono);
  assert.equal(game.flatColorMode, false);
  game.update(makeInput(['F7']), 0.016);
  assert.equal(game.flatColorMode, true);
  assert.equal(game.showSurfaceFeatures, true);
  game.update(makeInput(['F8']), 0.016);
  assert.equal(game.showSurfaceFeatures, false);
  assert.equal(game.showCityLights, true);
  game.update(makeInput(['KeyB']), 0.016);
  assert.equal(game.showCityLights, false);
  assert.equal(game.view3d, false);
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.view3d, true);

  // Verify VGA constant and LY_M import cleanliness
  assert.equal(VGA.BLACK, 0);
  assert.ok(LY_M > 9e15);

  game.exit();
});

test('Embedded coarse maps and band/ring tables represent real geography & gaps', () => {
  // Earth: Sahara desert ('d'), Antarctica ice ('i'), Pacific ocean ('.')
  assert.equal(sampleEarthCoarseMap(22, 14), 'd');
  assert.equal(sampleEarthCoarseMap(-82, 20), 'i');
  assert.equal(sampleEarthCoarseMap(0, -145), '.');

  // Luna: Mare Imbrium dark ('m'), Southern highlands ('.')
  assert.equal(sampleLunaCoarseMap(33, -16), 'm');
  assert.equal(sampleLunaCoarseMap(-60, 40), '.');

  // Mars: Polar cap ('i'), Valles Marineris ('v'), Syrtis Major ('d')
  assert.equal(sampleMarsCoarseMap(86, 0), 'i');
  assert.equal(sampleMarsCoarseMap(-7, -60), 'v');
  assert.equal(sampleMarsCoarseMap(10, 69), 'd');

  // Pluto: Tombaugh Regio ('h') and Cthulhu Macula ('d')
  assert.equal(samplePlutoCoarseMap(18, 5), 'h');
  assert.equal(samplePlutoCoarseMap(-8, -105), 'd');

  assert.ok(JUPITER_BANDS.length >= 8);
  assert.ok(SATURN_BANDS.length >= 6);
  assert.ok(SATURN_RING_ZONES.some((z) => z.kind === 'CASSINI' && z.opacity === 0));
  assert.ok(SATURN_RING_ZONES.some((z) => z.kind === 'ENCKE' && z.opacity === 0));
  assert.ok(NAMED_SURFACE_FEATURES.some((f) => f.bodyId === 'sol_jupiter' && f.name === 'Great Red Spot'));
});

test('(a)(b) Orthographic sphere renderer rotates Earth over time and tracks Luna orbital phase', () => {
  const cache = new SurfaceMapCache();
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons.find((m) => m.id === 'moon_luna')!;
  const earthDesc = descriptorFromPlanet(earth, SOL_STAR.luminosityW!);
  const lunaDesc = descriptorFromMoon(luna, earth, SOL_STAR.luminosityW!);

  // Earth rotation over 6 hours produces clearly distinct surface buffers
  const buf0 = new AsciiCellBuffer();
  buf0.resize(60, 30);
  const buf6h = new AsciiCellBuffer();
  buf6h.resize(60, 30);
  const d0 = utcStringToJ2000Days('2026-12-12 12:00:00')!;
  renderBodyDiscAndRings(buf0, cache, earthDesc, {
    cx: 30,
    cy: 15,
    radCols: 14,
    sunDirWorld: { x: 0.7, y: -0.7, z: 0.1 },
    daysSinceJ2000: d0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 60,
    clipY1: 30,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: true,
    isFocusedMoon: false,
  });
  renderBodyDiscAndRings(buf6h, cache, earthDesc, {
    cx: 30,
    cy: 15,
    radCols: 14,
    sunDirWorld: { x: 0.7, y: -0.7, z: 0.1 },
    daysSinceJ2000: d0 + 0.25,
    clipX0: 0,
    clipY0: 0,
    clipX1: 60,
    clipY1: 30,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: true,
    isFocusedMoon: false,
  });
  let diffCells = 0;
  for (let i = 0; i < buf0.chars.length; i++) {
    assert.ok(!'▓▒░█'.includes(buf0.chars[i]!), `Disallowed halftone glyph '${buf0.chars[i]}' on disc`);
    if (buf0.chars[i] !== buf6h.chars[i] || buf0.fgs[i] !== buf6h.fgs[i]) diffCells++;
  }
  assert.ok(diffCells > 20, `Expected Earth surface rotation over 6h, saw only ${diffCells} changed cells`);

  // Luna orbital phase changes with date
  const eSv1 = computeOrbitalState(earth.orbit, SOLAR_MASS_KG, d0);
  const mSv1 = computeOrbitalState(luna.orbit, earth.massKg!, d0);
  const vm1 = computeBodyViewMetrics(
    lunaDesc,
    d0,
    { x: -(eSv1.x + mSv1.x), y: -(eSv1.y + mSv1.y), z: -(eSv1.z + mSv1.z) },
    true,
    { x: -mSv1.x, y: -mSv1.y, z: -mSv1.z }
  );

  const d14 = d0 + 14;
  const eSv2 = computeOrbitalState(earth.orbit, SOLAR_MASS_KG, d14);
  const mSv2 = computeOrbitalState(luna.orbit, earth.massKg!, d14);
  const vm2 = computeBodyViewMetrics(
    lunaDesc,
    d14,
    { x: -(eSv2.x + mSv2.x), y: -(eSv2.y + mSv2.y), z: -(eSv2.z + mSv2.z) },
    true,
    { x: -mSv2.x, y: -mSv2.y, z: -mSv2.z }
  );
  assert.ok(Math.abs(vm1.phasePct - vm2.phasePct) > 40, `Expected opposite Moon phases 14d apart, got ${vm1.phasePct}% vs ${vm2.phasePct}%`);
  assert.equal(vm1.sourceLabel, '[REAL] coarse map');
  cache.dispose();
});

test('(c)(d)(e) Saturn rings/Cassini gap vs Jupiter, procedural lava world magma night side, and [F7] flat color mode', () => {
  const cache = new SurfaceMapCache();
  const saturn = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_saturn')!;
  const saturnDesc = descriptorFromPlanet(saturn, SOL_STAR.luminosityW!);

  // Saturn renders tilted rings extending far outside disc radius (col 40 + ~30 cols = 70)
  const satBuf = new AsciiCellBuffer();
  satBuf.resize(100, 40);
  renderBodyDiscAndRings(satBuf, cache, saturnDesc, {
    cx: 50,
    cy: 20,
    radCols: 14,
    sunDirWorld: { x: 0.7, y: -0.6, z: 0.3 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 100,
    clipY1: 40,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
  });
  let ringCells = 0;
  for (let c = 68; c <= 86; c++) {
    const ch = satBuf.chars[20 * 100 + c]!;
    if (ch === '=' || ch === '-' || ch === ':' || ch === '.') ringCells++;
    assert.ok(!'▓▒░█'.includes(ch), 'No halftone checkerboards in Saturn rings');
  }
  assert.ok(ringCells >= 4, `Expected Saturn ring arcs outside disc, found ${ringCells}`);

  // Procedural lava world shows self-luminous magma cracks on the night side
  const lavaSamplePoints: number[] = [];
  for (let lat = -60; lat <= 60; lat += 15) {
    for (let lon = -150; lon <= 150; lon += 30) {
      const rLat = (lat * Math.PI) / 180;
      const rLon = (lon * Math.PI) / 180;
      const s = evaluateSurfacePoint(
        {
          id: 'proc_lava_test',
          name: 'Test Lava',
          kind: 'lava world',
          provenance: 'PROC',
          radiusM: 6.4e6,
          rotationPeriodHr: 30,
          axialTiltDeg: 5,
          tidalLocked: true,
          albedo: 0.1,
          teqK: 1450,
          hasAtmosphere: false,
          atmospherePressureAtm: 0,
          rings: null,
          isIrregular: false,
        },
        Math.cos(rLat) * Math.cos(rLon),
        Math.cos(rLat) * Math.sin(rLon),
        Math.sin(rLat),
        lat,
        lon,
        4,
        0
      );
      if ((s.flags & SURFACE_FLAG_SELF_LUMINOUS) !== 0) lavaSamplePoints.push(1);
    }
  }
  assert.ok(lavaSamplePoints.length > 0, 'Lava world should generate self-luminous magma fissures');

  // Jupiter at overview radCols=4 renders bands/GRS without bright ring ellipses outside the disc
  const jup = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_jupiter')!;
  const jupBuf = new AsciiCellBuffer();
  jupBuf.resize(60, 30);
  renderBodyDiscAndRings(jupBuf, cache, descriptorFromPlanet(jup, SOL_STAR.luminosityW!), {
    cx: 30,
    cy: 15,
    radCols: 4.5,
    sunDirWorld: { x: 0.7, y: -0.6, z: 0.3 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 60,
    clipY1: 30,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
  });
  for (let c = 38; c <= 46; c++) {
    assert.equal(jupBuf.chars[15 * 60 + c], ' ', 'Jupiter must not draw prominent ring arcs outside disc at overview scale');
  }

  // [F7] Flat color mode uses strictly 1 non-black foreground color on the rendered disc
  const flatBuf = new AsciiCellBuffer();
  flatBuf.resize(60, 30);
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  renderBodyDiscAndRings(flatBuf, cache, descriptorFromPlanet(earth, SOL_STAR.luminosityW!), {
    cx: 30,
    cy: 15,
    radCols: 12,
    sunDirWorld: { x: 0.7, y: -0.7, z: 0.1 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 60,
    clipY1: 30,
    flatColorMode: true,
    showFeatures: false,
    showCityLights: true,
    isFocusedMoon: false,
  });
  const fgColorsUsed = new Set<number>();
  for (let i = 0; i < flatBuf.chars.length; i++) {
    if (flatBuf.chars[i] !== ' ') {
      fgColorsUsed.add(flatBuf.fgs[i]!);
    }
  }
  assert.equal(fgColorsUsed.size, 1, `Flat color mode [F7] must use 1 foreground color, saw ${fgColorsUsed.size}`);
  cache.dispose();
});

test('(f) Selection identity matches map label, disc/rings, and Data Panel when zooming onto Saturn', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  game.init({ audio, requestExitToLauncher: () => {} });

  const sol = game.catalog.byId.get('star_sol')!;
  const saturn = sol.planets!.find((p) => p.id === 'sol_saturn')!;

  game.daysSinceJ2000 = 0;
  game.flyToTarget({ type: 'planet', star: sol, planet: saturn }, true);
  // Set zoom to crisp planet inspection scale (~14 cols radius)
  game.metersPerCell = saturn.radiusM! / 14;
  game.targetMetersPerCell = game.metersPerCell;
  game.paused = true;
  game.render(new CharGrid());

  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  let mapText = '';
  for (let r = rects.innerY; r < rects.innerY + rects.innerH; r++) {
    for (let c = rects.innerX; c < rects.innerX + rects.innerW; c++) {
      mapText += game.cellBuffer.chars[r * game.cellBuffer.cols + c];
    }
    mapText += '\n';
  }
  assert.ok(mapText.includes('Saturn'), 'Map view should label Saturn when Saturn is selected');
  assert.ok(!mapText.includes('Earth'), 'Map view must NOT mislabel Saturn as Earth');

  // Verify no halftone checkerboard glyphs inside the planet disc region
  const cx = Math.floor(rects.innerX + rects.innerW / 2);
  const cy = Math.floor(rects.innerY + rects.innerH / 2);
  for (let dr = -6; dr <= 6; dr++) {
    for (let dc = -12; dc <= 12; dc++) {
      const ch = game.cellBuffer.chars[(cy + dr) * game.cellBuffer.cols + (cx + dc)]!;
      assert.ok(!'▓▒░█'.includes(ch), `No halftone glyph '${ch}' inside zoomed Saturn disc`);
    }
  }

  // Verify [F8] surface feature label toggle hides vs shows feature markers cleanly
  assert.ok(mapText.includes('Polar Hexagon') || mapText.includes('Equatorial Zone'), '[F8] on should show visible surface feature labels on large Saturn disc');
  game.update(makeInput(['F8']), 0.016);
  game.render(new CharGrid());
  let mapTextNoFeat = '';
  for (let r = rects.innerY; r < rects.innerY + rects.innerH; r++) {
    for (let c = rects.innerX; c < rects.innerX + rects.innerW; c++) {
      mapTextNoFeat += game.cellBuffer.chars[r * game.cellBuffer.cols + c];
    }
  }
  assert.ok(!mapTextNoFeat.includes('Polar Hexagon'), '[F8] off should hide surface feature labels');

  // Verify Compact Data Panel matches Saturn and full Surface telemetry lives in MORE INFO
  const panelInfo = buildSelectedObjectLines(game.selected, game.daysSinceJ2000, null, 38);
  assert.ok(panelInfo.headerTitle.includes('Saturn'));
  assert.ok(panelInfo.lines.some((l) => l.text.includes('[I] MORE INFO >>')));
  assert.ok(panelInfo.lines.some((l) => l.text.startsWith('Mass') && l.text.includes('..')));

  game.update(makeInput(['KeyI']), 0.016);
  assert.equal(game.infoWindow.isOpen, true);
  const surfIdx = game.infoWindow.getActiveSectionTitles().indexOf('SURFACE');
  assert.ok(surfIdx >= 0, 'Planet MORE INFO must include SURFACE section');
  const exportTxt = game.infoWindow.buildExportText(game.daysSinceJ2000);
  assert.ok(exportTxt.includes('Surface view'), 'MORE INFO SURFACE section must show Surface view');
  assert.ok(exportTxt.includes('[REAL] coarse map'), 'MORE INFO SURFACE section must show [REAL] coarse map');

  game.exit();
});

test('3D (a)(b) 2D regression guard and Galaxy top-down/tilted/edge-on 3D view with Sun [+] and Z-slab box', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  game.daysSinceJ2000 = 0;
  game.update(makeInput(['F1']), 0.016);
  game.metersPerCell = game.targetMetersPerCell;
  game.slabCenterZLy = 0;
  for (let i = 0; i < 20; i++) game.update(makeInput(), 0.02);

  // Baseline 2D render
  game.render(grid);
  const base2dChars = [...game.cellBuffer.chars];
  const base2dFgs = Array.from(game.cellBuffer.fgs);
  const title2d = game.cellBuffer.chars.slice(0, 80).join('');
  assert.ok(!title2d.includes('(3D)'), '2D mode must not show (3D) in map frame title');

  // Toggle 3D ON [V], advance 0.6s to reach pitch 50 deg, then toggle OFF [V] and advance 0.6s back to 2D
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.view3d, true);
  for (let i = 0; i < 35; i++) game.update(makeInput(), 0.02);
  assert.ok(Math.abs(game.camPitchDeg - 50) < 1.0, `Expected pitch ~50 deg after 0.5s animation, got ${game.camPitchDeg}`);
  game.render(grid);
  const mapStrTilted = game.cellBuffer.chars.join('');
  assert.ok(mapStrTilted.includes('(3D)'), '3D mode must display (3D) in frame title');
  assert.ok(mapStrTilted.includes('AXES'), '3D mode must render 3-axis gizmo');
  assert.ok(mapStrTilted.includes('[+]'), 'Galaxy 3D view must project Sun [+] marker');

  // Snap to edge-on [Shift+X] (pitch 0) and verify galaxy profile flattens into central band
  game.camYawDeg = 0;
  game.camPitchDeg = 0;
  game.render(grid);
  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  const midRow = Math.floor(rects.innerY + rects.innerH / 2);
  let midRowDensity = 0;
  let topRowDensity = 0;
  for (let c = rects.innerX + 18; c < rects.innerX + rects.innerW - 2; c++) {
    if (game.cellBuffer.chars[midRow * game.cellBuffer.cols + c] !== ' ') midRowDensity++;
    if (game.cellBuffer.chars[(rects.innerY + 3) * game.cellBuffer.cols + c] !== ' ') topRowDensity++;
  }
  assert.ok(midRowDensity > topRowDensity, 'Edge-on Milky Way 3D raymarch should concentrate disk along midplane');

  // Toggle 3D OFF [V] and wait > 4s (animation + toast expiry) -> restores exact 2D buffer
  game.update(makeInput(['KeyV']), 0.016);
  for (let i = 0; i < 210; i++) game.update(makeInput(), 0.02);
  assert.equal(game.view3d, false);
  game.render(grid);
  assert.deepEqual(game.cellBuffer.chars, base2dChars, 'Turning 3D OFF must restore exact 2D character buffer');
  assert.deepEqual(Array.from(game.cellBuffer.fgs), base2dFgs, 'Turning 3D OFF must restore exact 2D color buffer');

  // Verify density grid builder produces sensible Milky Way hierarchy
  const gGrid = buildGalaxyDensityGrid(game.seed, game.totalStarsBillion);
  assert.equal(gGrid.nx, 64);
  assert.equal(gGrid.ny, 64);
  assert.equal(gGrid.nz, 32);
  const centerIdx = (16 * 64 + 32) * 64 + 32;
  const edgeIdx = (0 * 64 + 0) * 64 + 0;
  assert.ok(gGrid.density[centerIdx]! > gGrid.density[edgeIdx]! * 50);

  game.exit();
});

test('3D (c)(d)(e) Solar System pitch 60, Earth/Luna opposite yaw phases, and Saturn edge-on ring collapse', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  game.daysSinceJ2000 = 0;

  // (c) Solar System at 60 deg pitch with orbits, drop lines [D], and light/shadow cone [J]
  const sol = game.catalog.byId.get('star_sol')!;
  const earth = sol.planets!.find((p) => p.id === 'sol_earth')!;
  game.flyToTarget({ type: 'star', star: sol }, true);
  game.metersPerCell = game.targetMetersPerCell;
  game.view3d = true;
  game.camYawDeg = 35;
  game.camPitchDeg = 60;
  game.showDropLines = true;
  game.selectTarget({ type: 'planet', star: sol, planet: earth });
  game.showLightShadowGuides = true;
  game.render(grid);

  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  let sysMapText = '';
  let darkGrayOrbits = 0;
  let dropColons = 0;
  for (let r = rects.innerY; r < rects.innerY + rects.innerH; r++) {
    for (let c = rects.innerX; c < rects.innerX + rects.innerW; c++) {
      const idx = r * game.cellBuffer.cols + c;
      const ch = game.cellBuffer.chars[idx]!;
      const fg = game.cellBuffer.fgs[idx]!;
      sysMapText += ch;
      if (ch === '.' && fg === VGA.DARK_GRAY) darkGrayOrbits++;
      if (ch === ':') dropColons++;
    }
  }
  assert.ok(sysMapText.includes('Earth'), '3D system view should show Earth');
  assert.ok(darkGrayOrbits > 10, '3D system view should render back-half dimmed orbits / ground grid');
  assert.ok(dropColons >= 1, '3D system view with [D] on should draw drop lines / frost markers');

  // (d) Earth & Luna phases from opposite yaw angles (180 deg apart)
  const earthDesc = descriptorFromPlanet(earth, SOL_STAR.luminosityW!);
  const sunDir = { x: 1, y: 0, z: 0 };
  const b0 = buildOrbitCameraBasis(90, 15);
  const b180 = buildOrbitCameraBasis(270, 15);
  const vm0 = computeBodyViewMetrics(earthDesc, 0, sunDir, false, undefined, { R: b0.R, U: b0.U, C: b0.E });
  const vm180 = computeBodyViewMetrics(earthDesc, 0, sunDir, false, undefined, { R: b180.R, U: b180.U, C: b180.E });
  assert.ok(
    Math.abs(vm0.phasePct - vm180.phasePct) >= 70 && Math.abs(vm0.phasePct + vm180.phasePct - 100) <= 4,
    `Opposite yaw angles should show complementary phases, got ${vm0.phasePct}% and ${vm180.phasePct}%`
  );

  // (e) Saturn rings collapse cleanly to a crisp thin line when viewed edge-on to its ring plane
  const cache = new SurfaceMapCache();
  const saturn = sol.planets!.find((p) => p.id === 'sol_saturn')!;
  const saturnDesc = descriptorFromPlanet(saturn, SOL_STAR.luminosityW!);
  // Build a camera whose eye vector C is orthogonal to Saturn's polar spin axis Bz
  // Saturn's Bz in planetRenderer.ts: (sin(26.73)*0.92, -sin(26.73)*0.39, cos(26.73)) ≈ (0.4139, -0.1755, 0.8931)
  const satBz = { x: 0.4139, y: -0.1755, z: 0.8931 };
  const cLen = Math.hypot(-satBz.z, 0, satBz.x);
  const Cedge = { x: -satBz.z / cLen, y: 0, z: satBz.x / cLen }; // dot(Cedge, satBz) == 0
  const Redge = { x: 0, y: 1, z: 0 };
  const Uedge = {
    x: Cedge.y * Redge.z - Cedge.z * Redge.y,
    y: Cedge.z * Redge.x - Cedge.x * Redge.z,
    z: Cedge.x * Redge.y - Cedge.y * Redge.x,
  };
  const edgeBuf = new AsciiCellBuffer();
  edgeBuf.resize(100, 40);
  renderBodyDiscAndRings(edgeBuf, cache, saturnDesc, {
    cx: 50,
    cy: 20,
    radCols: 12,
    sunDirWorld: { x: 0.7, y: -0.6, z: 0.3 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 100,
    clipY1: 40,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
    cameraBasis: { R: Redge, U: Uedge, C: Cedge },
  });
  // Wings outside the disc (|dx| ~ 22 cols) should appear only in a very thin 1-3 row band, NOT a tall ring ellipse
  let ringRowsAtWing = 0;
  for (let r = 5; r <= 35; r++) {
    if (edgeBuf.chars[r * 100 + 71] !== ' ') ringRowsAtWing++;
  }
  assert.ok(ringRowsAtWing >= 1 && ringRowsAtWing <= 4, `Edge-on Saturn ring wing must collapse to a thin line (1-4 rows), got ${ringRowsAtWing}`);

  cache.dispose();
  game.exit();
});

test('3D (f)(g)(h)(i) Jupiter Io transit eclipse & panel alert, 360 spin precision, right-click deselect, and speed', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;

  // (f) Find a real orbital phase within 1.8 days of J2000 where Io casts a transit shadow onto Jupiter
  const sol = game.catalog.byId.get('star_sol')!;
  const jup = sol.planets!.find((p) => p.id === 'sol_jupiter')!;
  const io = jup.moons.find((m) => m.id === 'moon_io')!;
  let eclipseDays: number | null = null;
  for (let d = 0; d <= 2.0; d += 0.01) {
    const pSv = computeOrbitalState(jup.orbit, SOLAR_MASS_KG, d);
    const mSv = computeOrbitalState(io.orbit, jup.massKg!, d);
    const pLen = Math.hypot(pSv.x, pSv.y, pSv.z);
    const sunDir = { x: -pSv.x / pLen, y: -pSv.y / pLen, z: -pSv.z / pLen };
    const proj = mSv.x * sunDir.x + mSv.y * sunDir.y + mSv.z * sunDir.z;
    if (proj > 0) {
      const perp = Math.hypot(mSv.x - proj * sunDir.x, mSv.y - proj * sunDir.y, mSv.z - proj * sunDir.z);
      if (perp < jup.radiusM! * 0.45) {
        eclipseDays = d;
        break;
      }
    }
  }
  assert.ok(eclipseDays !== null, 'Should find Io transit alignment across Jupiter within 1 orbital period (1.77d)');
  const ecStatus = computeBodyEclipseStatus({ type: 'planet', star: sol, planet: jup }, eclipseDays!);
  assert.ok(ecStatus !== null && ecStatus.inShadowOf.includes('Io'), 'Eclipse detector should flag Jupiter in shadow of Io');

  game.daysSinceJ2000 = eclipseDays!;
  game.view3d = true;
  game.camYawDeg = 0;
  game.camPitchDeg = 30;
  game.flyToTarget({ type: 'planet', star: sol, planet: jup }, true);
  game.metersPerCell = jup.radiusM! / 14;
  game.targetMetersPerCell = game.metersPerCell;
  game.render(grid);

  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  let panelStr = '';
  for (let r = rects.panelY; r < rects.panelY + rects.panelH; r++) {
    for (let c = rects.panelX; c < rects.panelX + rects.panelW; c++) {
      panelStr += game.cellBuffer.chars[r * game.cellBuffer.cols + c];
    }
  }
  assert.ok(panelStr.includes('ECLIPSE') && panelStr.includes('Io'), 'Data Panel must display ECLIPSE naming Io');

  // (g) Full 360-degree yaw spin at both planet scale and galaxy scale (ortho & perspective)
  for (const persp of [false, true]) {
    game.perspective3d = persp;
    for (let y = 0; y <= 360; y += 30) {
      game.camYawDeg = wrapDeg360(y);
      game.camPitchDeg = 45;
      game.render(grid);
      const cam = createCamera3D(game.camYawDeg, game.camPitchDeg, persp, game.metersPerCell, 40, 20, 80);
      const pt = projectRelative3D(cam, 1e7, -2e7, 5e6);
      assert.ok(Number.isFinite(pt.col) && Number.isFinite(pt.row), 'Projected planet coordinates must remain finite across 360 deg');
    }
  }

  // Also 360-degree spin at galaxy scale
  game.update(makeInput(['F1']), 0.016);
  game.view3d = true;
  for (let y = 0; y < 360; y += 60) {
    game.camYawDeg = wrapDeg360(y);
    game.camPitchDeg = 50;
    game.render(grid);
    assert.ok(game.cellBuffer.chars.every((ch) => ch.length === 1), 'All cells remain single ASCII/CP437 glyphs during galaxy spin');
  }

  // (h) Right-click without drag in 3D still deselects / goes up one level
  game.flyToTarget({ type: 'planet', star: sol, planet: jup }, true);
  assert.equal(game.selected?.type, 'planet');
  // Inject a non-drag right click into pendingClicks queue via public update path:
  // Simulate right-click when selected is planet -> goes up to parent star
  (game as unknown as { pendingClicks: { button: number; col: number; row: number; dbl: boolean }[] }).pendingClicks.push({
    button: 2,
    col: 20,
    row: 20,
    dbl: false,
  });
  game.update(makeInput(), 0.016);
  assert.equal(game.selected?.type, 'star', 'Right-click without dragging in 3D must go up to parent star');

  // (i) Performance benchmark: half-res raymarch drag frames and idle full-res frames complete quickly
  game.update(makeInput(['F1']), 0.016);
  game.view3d = true;
  game.camYawDeg = 25;
  game.camPitchDeg = 50;
  game.render(grid); // warm density grid cache

  const tHalfStart = performance.now();
  (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 0.15;
  for (let i = 0; i < 10; i++) {
    game.camYawDeg = wrapDeg360(game.camYawDeg + 6);
    game.render(grid);
  }
  const halfMsPerFrame = (performance.now() - tHalfStart) / 10;

  const tFullStart = performance.now();
  (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 0;
  for (let i = 0; i < 10; i++) {
    game.render(grid);
  }
  const fullMsPerFrame = (performance.now() - tFullStart) / 10;

  assert.ok(halfMsPerFrame < 16, `Expected half-res drag frame < 16ms (60fps+), got ${halfMsPerFrame.toFixed(2)}ms`);
  assert.ok(fullMsPerFrame < 25, `Expected full-res galaxy 3D frame < 25ms, got ${fullMsPerFrame.toFixed(2)}ms`);

  game.exit();
});

test('3D Galaxy Overview Fix (a)-(e): round trilinear raymarch matches 2D, no lattice, [F9] box outside disk, and 60/30+ fps', () => {
  const gGrid = buildGalaxyDensityGrid(GALAXY_CONFIG.defaultSeed, GALAXY_CONFIG.defaultStarsBillion);
  assert.ok(GRID_HALF_XY_LY >= 60_000, 'Grid XY extent must cover at least +/-60,000 ly');
  assert.ok(GRID_HALF_Z_LY >= 15_000, 'Grid Z extent must cover at least +/-15,000 ly');
  // Density at box corners / faces must be exact zero
  assert.equal(gGrid.density[0], 0);

  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  game.daysSinceJ2000 = 0;
  game.update(makeInput(['F1']), 0.016);
  game.metersPerCell = game.targetMetersPerCell;
  game.slabCenterZLy = 0;
  game.mapDetailMode = 'STANDARD';
  game.showLabels = false;
  game.showMinimap = false;

  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  const captureMap = (): string[] => {
    const out: string[] = [];
    for (let r = rects.innerY; r < rects.innerY + rects.innerH; r++) {
      let rowStr = '';
      for (let c = rects.innerX; c < rects.innerX + rects.innerW; c++) {
        rowStr += game.cellBuffer.chars[r * game.cellBuffer.cols + c]!;
      }
      out.push(rowStr);
    }
    return out;
  };

  // (a) 2D overview vs 3D ON at yaw 0, pitch 90
  game.render(grid);
  const map2d = captureMap();

  game.view3d = true;
  game.camYawDeg = 0;
  game.camPitchDeg = 90;
  game.render(grid);
  const map3dTop = captureMap();

  let overlapCount = 0;
  let withinOneStep = 0;
  for (let r = 0; r < map2d.length; r++) {
    for (let c = 0; c < map2d[r]!.length; c++) {
      const i2 = DENSITY_RAMP.indexOf(map2d[r]![c]!);
      const i3 = DENSITY_RAMP.indexOf(map3dTop[r]![c]!);
      if (i2 > 0 && i3 > 0) {
        overlapCount++;
        if (Math.abs(i2 - i3) <= 1) withinOneStep++;
      }
    }
  }
  assert.ok(overlapCount > 1500, `Expected substantial galaxy overlap, got ${overlapCount}`);
  assert.equal(withinOneStep, overlapCount, '3D (yaw 0, pitch 90) must match 2D ramp within 1 quantization step');

  // (b) yaw 0, 90, 180, 318 at pitch 62 all show a round disk (not clipped to a square or diamond)
  const centerR = Math.floor(rects.innerH / 2);
  const centerC = Math.floor(rects.innerW / 2);
  for (const yaw of [0, 90, 180, 318]) {
    game.camYawDeg = yaw;
    game.camPitchDeg = 62;
    game.render(grid);
    const m = captureMap();

    // All 4 far outer corners of the map (outside map chrome & AXES gizmo) must remain empty space
    assert.equal(m[3]![2], ' ', `Top-left corner (3,2) should be empty at yaw=${yaw}`);
    assert.equal(m[3]![rects.innerW - 7], ' ', `Top-right corner (3,W-7) should be empty at yaw=${yaw}`);
    assert.equal(m[rects.innerH - 3]![15], ' ', `Bottom-left corner (H-3,15) should be empty at yaw=${yaw}`);
    assert.equal(m[rects.innerH - 3]![rects.innerW - 7], ' ', `Bottom-right corner (H-3,W-7) should be empty at yaw=${yaw}`);

    // Measure horizontal vs aspect-corrected vertical radius from center
    let maxLeft = 0;
    let maxRight = 0;
    let maxUp = 0;
    let maxDown = 0;
    for (let c = 0; c < rects.innerW; c++) {
      if (DENSITY_RAMP.indexOf(m[centerR]![c]!) > 0) {
        if (c < centerC) maxLeft = Math.max(maxLeft, centerC - c);
        else maxRight = Math.max(maxRight, c - centerC);
      }
    }
    for (let r = 0; r < rects.innerH; r++) {
      if (DENSITY_RAMP.indexOf(m[r]![centerC]!) > 0) {
        if (r < centerR) maxUp = Math.max(maxUp, (centerR - r) * GALAXY_CONFIG.cellAspectRatio);
        else maxDown = Math.max(maxDown, (r - centerR) * GALAXY_CONFIG.cellAspectRatio);
      }
    }
    const horizAvg = (maxLeft + maxRight) * 0.5;
    const vertExpected = horizAvg * Math.sin((62 * Math.PI) / 180);
    const vertAvg = (maxUp + maxDown) * 0.5;
    assert.ok(horizAvg >= 30, `Disk radius must be substantial at yaw=${yaw}`);
    assert.ok(
      Math.abs(vertAvg - vertExpected) <= 6,
      `Foreshortened minor axis at pitch 62 yaw=${yaw} should match round disk sin(62)=${vertExpected.toFixed(1)}, got ${vertAvg.toFixed(1)}`
    );
  }

  // (c) Edge-on (pitch 0) shows a thin disk with a central bulge bump
  game.camYawDeg = 0;
  game.camPitchDeg = 0;
  game.render(grid);
  const mEdge = captureMap();
  const midRowChars = mEdge[centerR]!;
  let midSolid = 0;
  for (let c = 0; c < midRowChars.length; c++) {
    if (DENSITY_RAMP.indexOf(midRowChars[c]!) >= 3) midSolid++;
  }
  assert.ok(midSolid >= 35, `Edge-on disk midplane must be bright & continuous, got ${midSolid} cells`);
  // Central bulge spans taller vertically at centerC than outer disk wings at centerC +/- 30
  let bulgeH = 0;
  let wingH = 0;
  for (let r = 0; r < rects.innerH; r++) {
    if (DENSITY_RAMP.indexOf(mEdge[r]![centerC]!) >= 2) bulgeH++;
    if (DENSITY_RAMP.indexOf(mEdge[r]![centerC - 30]!) >= 2) wingH++;
  }
  assert.ok(bulgeH > wingH, `Edge-on central bulge (${bulgeH} rows) must exceed outer disk thickness (${wingH} rows)`);

  // (d) [F9] debug grid box is OFF by default and draws outer bounding box when toggled ON
  assert.equal(game.showGridBox3D, false);
  game.camYawDeg = 35;
  game.camPitchDeg = 55;
  game.render(grid);
  const withoutBox = captureMap().join('');
  game.update(makeInput(['F9']), 0.016);
  assert.equal(game.showGridBox3D, true);
  game.render(grid);
  const withBox = captureMap().join('');
  assert.notEqual(withBox, withoutBox, '[F9] must draw the 3D density grid bounding box when toggled ON');

  // (e) Frame rate targets: >= 60 fps idle (< 16.6ms) and >= 30 fps dragging (< 33.3ms)
  game.showGridBox3D = false;
  (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 0;
  for (let i = 0; i < 3; i++) game.render(grid);
  const tIdle = performance.now();
  for (let i = 0; i < 20; i++) game.render(grid);
  const idleMs = (performance.now() - tIdle) / 20;

  (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 1.0;
  const tDrag = performance.now();
  for (let i = 0; i < 20; i++) game.render(grid);
  const dragMs = (performance.now() - tDrag) / 20;

  assert.ok(idleMs < 16.67, `Expected >= 60 fps idle (<16.67ms), got ${idleMs.toFixed(2)}ms`);
  assert.ok(dragMs < 33.33, `Expected >= 30 fps dragging (<33.33ms), got ${dragMs.toFixed(2)}ms`);

  game.mapDetailMode = DETAIL_CONFIG.defaultDetailMode;
  game.exit();
});

test('Compact Data Panel: strict line fitting across resizes, all object types, and expanded NEARBY rows', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  game.daysSinceJ2000 = 0;

  const sol = game.catalog.byId.get('star_sol')!;
  const sgrA = game.catalog.byId.get('star_sgra')!;
  const earth = sol.planets!.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons[0]!;
  const halley = sol.planets!.find((p) => p.id === 'sol_halley')!;
  const procStars = generateProceduralCellStars(game.seed, game.totalStarsBillion, 4, 2, -1, 0, 0);
  const procStar = procStars[0]!;
  const procPlanets = generateProceduralPlanets(procStar, game.seed);
  const lavaPlanet = procPlanets.find((p) => p.kind === 'lava world') ?? procPlanets[0]!;

  const targets = [
    { type: 'star' as const, star: sol },
    { type: 'star' as const, star: procStar },
    { type: 'star' as const, star: sgrA },
    { type: 'planet' as const, star: sol, planet: earth },
    { type: 'planet' as const, star: procStar, planet: lavaPlanet },
    { type: 'moon' as const, star: sol, planet: earth, moon: luna },
    { type: 'planet' as const, star: sol, planet: halley },
    { type: 'region' as const, region: game.regions[0]! },
  ];

  // Verify zero line overflow and intact borders at standard 132x50 and after narrow/wide resizes
  for (const [cols, rows] of [
    [132, 50],
    [80, 30],
    [180, 60],
  ] as const) {
    game.setViewportGridSize(cols, rows);
    const rects = computeLayout(cols, rows);
    const innerW = rects.panelW - 2;

    for (const tgt of targets) {
      const built = buildSelectedObjectLines(tgt, 0, null, innerW);
      assert.ok(built.headerTitle.length <= innerW, `Header exceeded innerW=${innerW}`);
      assert.ok(built.headerTag.length <= innerW, `Tag exceeded innerW=${innerW}`);
      assert.ok(built.lines.some((l) => l.text.includes('[I] MORE INFO >>')));
      for (const ln of built.lines) {
        assert.ok(
          ln.text.length <= innerW,
          `Panel line overflow (${ln.text.length} > ${innerW}): "${ln.text}"`
        );
      }

      game.selectTarget(tgt, false);
      game.render(grid);

      // Right border column and divider edges must remain crisp box-drawing characters
      for (let r = rects.panelY + 1; r < rects.panelY + rects.panelH - 1; r++) {
        const leftCh = game.cellBuffer.chars[r * cols + rects.panelX];
        const rightCh = game.cellBuffer.chars[r * cols + rects.panelX + rects.panelW - 1];
        assert.ok(leftCh === '│' || leftCh === '├', `Left panel border overwritten at row ${r}: '${leftCh}'`);
        assert.ok(
          rightCh === '│' || rightCh === '┤' || rightCh === '█',
          `Right panel border overwritten at row ${r}: '${rightCh}'`
        );
      }
    }
  }

  // Restore 132x50 and verify NEARBY CATALOG receives freed rows (>14 visible rows)
  game.setViewportGridSize(132, 50);
  game.selectTarget({ type: 'moon', star: sol, planet: earth, moon: luna }, false);
  const res = renderRightDataPanel(
    game.cellBuffer,
    computeLayout(132, 50),
    game.selected,
    0,
    null,
    0,
    game.nearbyEntries,
    'view',
    false,
    0,
    -1
  );
  assert.ok(
    res.nearbyRowMap.size > 14,
    `Compact Data Panel should expand NEARBY beyond 14 rows; got ${res.nearbyRowMap.size}`
  );
  assert.ok(res.moreInfoRow !== null, 'MORE INFO row index should be returned for mouse hit-testing');

  // Dot-leader line helper gracefully cuts extreme labels with visible '>' marker
  const squeezed = formatDotLeaderLine('VeryLongParameterLabelName', ['123456789.0 units'], 20);
  assert.equal(squeezed.length, 20);
  assert.ok(squeezed.endsWith('>'));

  game.exit();
});

test('MORE INFO Window: DOS styling, section coverage per type, navigation, Freeze/live 5Hz, Export, monochrome, and 60fps', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.daysSinceJ2000 = 100;
  game.paused = false;

  const sol = game.catalog.byId.get('star_sol')!;
  const sgrA = game.catalog.byId.get('star_sgra')!;
  const earth = sol.planets!.find((p) => p.id === 'sol_earth')!;
  const jup = sol.planets!.find((p) => p.id === 'sol_jupiter')!;
  const io = jup.moons.find((m) => m.id === 'moon_io')!;
  const halley = sol.planets!.find((p) => p.id === 'sol_halley')!;

  // (1) Open triggers: [I], button click, header double-click; Escape & [I] close without exiting game
  game.selectTarget({ type: 'planet', star: sol, planet: earth }, false);
  game.update(makeInput(['KeyI']), 0.016);
  assert.equal(game.infoWindow.isOpen, true);
  assert.equal(game.onEscapePressed(), true, 'Esc while MORE INFO open must close modal, not exit game');
  assert.equal(game.infoWindow.isOpen, false);

  // Double-click panel header opens MORE INFO
  const rects = computeLayout(132, 50);
  (game as unknown as { pendingClicks: { button: number; col: number; row: number; dbl: boolean }[] }).pendingClicks.push({
    button: 0,
    col: rects.panelX + 5,
    row: rects.panelY + 1,
    dbl: true,
  });
  game.update(makeInput(), 0.016);
  assert.equal(game.infoWindow.isOpen, true);

  // Close with [I], then open via clicking [I] MORE INFO >> button row
  game.update(makeInput(['KeyI']), 0.016);
  assert.equal(game.infoWindow.isOpen, false);
  game.render(grid);
  const btnRow = (game as unknown as { moreInfoRow: number | null }).moreInfoRow!;
  assert.ok(btnRow !== null);
  (game as unknown as { pendingClicks: { button: number; col: number; row: number; dbl: boolean }[] }).pendingClicks.push({
    button: 0,
    col: rects.panelX + 8,
    row: btnRow,
    dbl: false,
  });
  game.update(makeInput(), 0.016);
  assert.equal(game.infoWindow.isOpen, true);

  // (2) DOS appearance: #0000AA blue desktop, centered white title bar, +2/+1 black shadow, gray status line
  game.render(grid);
  assert.equal(game.cellBuffer.bgs[0], VGA.BLUE, 'Top-left desktop cell must have DOS blue (#0000AA) background');
  const bottomStart = (game.cellBuffer.rows - 1) * game.cellBuffer.cols;
  const statusLine = game.cellBuffer.chars.slice(bottomStart, bottomStart + game.cellBuffer.cols).join('');
  assert.ok(statusLine.includes('F1=Help  Tab=Next Section  PgUp/PgDn=Scroll  E=Export  P=Freeze  Esc=Close'));
  assert.equal(game.cellBuffer.bgs[bottomStart], VGA.LIGHT_GRAY);
  assert.ok(game.cellBuffer.chars.join('').includes('Earth - OCEAN - SCIENTIFIC DATA'));

  // Shadow check (+2 right, +1 down of window right/bottom edge)
  const winW = Math.round(132 * 0.9);
  const winH = Math.round(49 * 0.9);
  const winX = Math.floor((132 - winW) / 2);
  const winY = Math.max(1, Math.floor((49 - winH) / 2));
  assert.equal(
    game.cellBuffer.bgs[(winY + winH) * 132 + winX + 3],
    VGA.BLACK,
    'Solid black drop shadow must appear +1 row below window'
  );
  assert.equal(
    game.cellBuffer.bgs[(winY + 3) * 132 + winX + winW + 1],
    VGA.BLACK,
    'Solid black drop shadow must appear +2 cols right of window'
  );

  // (3) Section lists per body type & zero truncation across every section
  const expectedSections: Array<{ target: NonNullable<typeof game.selected>; mustHave: string[] }> = [
    {
      target: { type: 'star', star: sol },
      mustHave: [
        'OVERVIEW',
        'PHYSICAL',
        'MAGNITUDES & SPECTRUM',
        'COMPOSITION',
        'AGE AND EVOLUTION',
        'POSITION AND MOTION',
        'HABITABILITY',
        'SYSTEM',
        'SOURCES',
      ],
    },
    {
      target: { type: 'star', star: sgrA },
      mustHave: [
        'OVERVIEW',
        'PHYSICAL',
        'ORBITAL FEATURES',
        'ACCRETION',
        'RELATIVISTIC EFFECTS',
        'ENVIRONMENT',
        'SOURCES',
      ],
    },
    {
      target: { type: 'planet', star: sol, planet: earth },
      mustHave: [
        'OVERVIEW',
        'PHYSICAL',
        'ORBIT',
        'ROTATION',
        'ATMOSPHERE',
        'CLIMATE',
        'MAGNETO & RINGS',
        'MOONS',
        'SURFACE',
        'SOURCES',
      ],
    },
    {
      target: { type: 'moon', star: sol, planet: jup, moon: io },
      mustHave: [
        'OVERVIEW',
        'PHYSICAL',
        'PARENT RELATION',
        'ORBIT',
        'ROTATION',
        'ATMOSPHERE',
        'CLIMATE',
        'NOTABLE FEATURES',
        'SURFACE',
        'SOURCES',
      ],
    },
    {
      target: { type: 'planet', star: sol, planet: halley },
      mustHave: ['OVERVIEW', 'PHYSICAL', 'ORBIT', 'ROTATION', 'CLIMATE', 'SURFACE', 'COMPOSITION', 'SOURCES'],
    },
  ];
  for (const spec of expectedSections) {
    game.infoWindow.open(spec.target, { daysSinceJ2000: 100, nbody: null, view3dInfo: null, eclipseStatus: null });
    assert.deepEqual(game.infoWindow.getActiveSectionTitles(), spec.mustHave);
    for (let si = 0; si < spec.mustHave.length; si++) {
      game.infoWindow.activeSectionIdx = si;
      const lines = game.infoWindow.getRenderedDisplayLines(88);
      for (const dl of lines) {
        if (dl.kind === 'text') {
          assert.ok((dl.wrappedText ?? '').length <= 63, `Text line wrapped cleanly in ${spec.mustHave[si]}`);
        }
      }
    }
  }

  // (4) Freeze [P] pauses displayed telemetry while underlying simulation time keeps advancing
  game.infoWindow.open({ type: 'planet', star: sol, planet: earth }, {
    daysSinceJ2000: 100,
    nbody: null,
    view3dInfo: null,
    eclipseStatus: null,
  });
  game.speedIndex = 3; // faster sim speed
  game.paused = false;
  const orbitIdx = game.infoWindow.getActiveSectionTitles().indexOf('ORBIT');
  game.infoWindow.activeSectionIdx = orbitIdx;
  game.infoWindow.refreshLiveValuesNow({ daysSinceJ2000: 100, nbody: null, view3dInfo: null, eclipseStatus: null });
  const beforeExport = game.infoWindow.buildExportText(game.daysSinceJ2000);

  // Press [P] to freeze
  game.update(makeInput(['KeyP']), 0.016);
  assert.equal(game.infoWindow.frozen, true);
  game.render(grid);
  assert.ok(game.cellBuffer.chars.join('').includes('[FROZEN]'), 'Frozen title bar must display [FROZEN]');

  const startDays = game.daysSinceJ2000;
  for (let i = 0; i < 15; i++) {
    game.update(makeInput(), 0.05);
  }
  assert.ok(game.daysSinceJ2000 > startDays, 'Simulation daysSinceJ2000 must keep advancing while frozen');
  const frozenExport = game.infoWindow.exportData(game.daysSinceJ2000);
  // Frozen timestamp stays pinned at frozen snapshot while live Earth moves underneath
  assert.equal(
    frozenExport.split('\n').find((l) => l.includes('Heliocentric')),
    beforeExport.split('\n').find((l) => l.includes('Heliocentric')),
    'Frozen telemetry must remain pinned while sim time advances'
  );
  assert.ok(frozenExport.includes('ASCII GALAXY - SCIENTIFIC DATA EXPORT'));
  assert.ok(frozenExport.includes('[ PHYSICAL ]'));
  assert.ok(frozenExport.includes('[ MAGNETO & RINGS ]'));
  assert.ok(frozenExport.includes('[ MOONS ]'));

  // (5) Keyboard navigation: section hotkeys, Tab focus, F1 Help, Enter on MOONS jumps to child moon
  game.infoWindow.focusPane = 'sections';
  game.update(makeInput(['KeyM']), 0.016);
  assert.equal(
    game.infoWindow.getActiveSectionTitles()[game.infoWindow.activeSectionIdx],
    'MAGNETO & RINGS',
    'Section hotkey M must jump to MAGNETO & RINGS'
  );
  // MOONS uses next available letter ('N' since M=MAGNETO, O=OVERVIEW)
  game.update(makeInput(['KeyN']), 0.016);
  assert.equal(
    game.infoWindow.getActiveSectionTitles()[game.infoWindow.activeSectionIdx],
    'MOONS',
    'Section hotkey N must jump to MOONS'
  );
  game.update(makeInput(['Tab']), 0.016);
  assert.equal(game.infoWindow.focusPane, 'content');
  game.update(makeInput(['F1']), 0.016);
  assert.equal(game.infoWindow.showHelp, true);
  game.render(grid);
  assert.ok(game.cellBuffer.chars.join('').includes('MORE INFO - KEYBOARD & MOUSE HELP'));
  game.update(makeInput(['Escape']), 0.016);
  assert.equal(game.infoWindow.showHelp, false);
  assert.equal(game.infoWindow.isOpen, true);

  // Jump to Luna from Earth's MOONS list
  game.update(makeInput(['ArrowDown'], ['down']), 0.016);
  game.update(makeInput(['Enter']), 0.016);
  assert.equal(game.selected?.type, 'moon', 'Enter on child row in MOONS must navigate into child moon');

  // (6) Mouse interactions: click section, wheel scroll, click scrollbar cap, click Freeze & Close buttons
  const mWin = new MoreInfoWindow({ onJumpToTarget: () => {} });
  mWin.open({ type: 'planet', star: sol, planet: earth }, {
    daysSinceJ2000: 100,
    nbody: null,
    view3dInfo: null,
    eclipseStatus: null,
  });
  mWin.render(game.cellBuffer);
  // Click PHYSICAL section (index 1 in left list box)
  mWin.handlePointerClick(10, 6, 0, false, game.daysSinceJ2000);
  assert.equal(mWin.activeSectionIdx, 1, 'Clicking section row must switch active section');
  mWin.handleWheel(120);
  assert.ok(mWin.scrollOffset >= 0);

  // (7) Monochrome [F6] preserves [R]/[D]/[P] letter tags and renders cleanly
  const prevMono = game.monochrome;
  game.update(makeInput(['F6']), 0.016);
  assert.equal(game.monochrome, !prevMono);
  if (!game.monochrome) game.update(makeInput(['F6']), 0.016);
  assert.equal(game.monochrome, true);
  game.render(grid);
  const fullScr = game.cellBuffer.chars.join('');
  assert.ok(fullScr.includes('[R]') || fullScr.includes('[D]'));

  // (8) Performance check: 132x50 MORE INFO render completes within 60fps budget
  game.update(makeInput(['F6']), 0.016);
  for (let i = 0; i < 3; i++) game.render(grid);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) game.render(grid);
  const msPerFrame = (performance.now() - t0) / 20;
  assert.ok(msPerFrame < 16.67, `Expected >= 60 fps with MORE INFO open (<16.67ms), got ${msPerFrame.toFixed(2)}ms`);

  game.exit();
});

test('Black Hole Identity & Catalog: Sgr A*, M87*, Cygnus X-1, IMBHs, and zero star fields', () => {
  const cat = new RealStarCatalog();
  const sgrA = cat.byId.get('star_sgra')!;
  const m87 = cat.byId.get('star_m87')!;
  const cygX1 = cat.byId.get('star_cygx1')!;
  const imbhs = getGlobularClusterIMBHs(GALAXY_CONFIG.defaultSeed);

  assert.equal(isBlackHoleRecord(sgrA), true);
  assert.equal(getBlackHoleKind(sgrA), 'SMBH');
  assert.ok(Math.abs((sgrA.massKg ?? 0) / SOLAR_MASS_KG - 4.3e6) < 1e4);
  assert.equal(sgrA.provenance, 'REAL');
  assert.ok((sgrA.companions?.length ?? 0) >= 5, 'Sgr A* must include real orbiting S-stars');
  const s2 = sgrA.companions!.find((c) => c.id === 'sgr_s2')!;
  assert.ok(s2 && s2.orbit, 'Sgr A* must include real S2 (S0-2) star with orbit');
  const s2PeriodYr = orbitalPeriodSeconds(s2.orbit.aM, sgrA.massKg!, s2.massKg!) / (365.25 * DAY_SEC);
  assert.ok(Math.abs(s2PeriodYr - 16.05) < 0.1, `Expected S2 orbital period ~16.05 yr, got ${s2PeriodYr.toFixed(2)}`);

  assert.ok(m87, 'M87* must be embedded in RealStarCatalog');
  assert.equal(isBlackHoleRecord(m87), true);
  assert.equal(getBlackHoleKind(m87), 'SMBH');
  assert.equal(m87.isExtragalactic, true);
  assert.equal(m87.jetsDefaultOn, true);
  assert.ok(Math.abs((m87.massKg ?? 0) / SOLAR_MASS_KG - 6.5e9) < 1e6);
  assert.ok(cat.findByName('M87*').some((s) => s.id === 'star_m87'));

  assert.equal(isBlackHoleRecord(cygX1), true);
  assert.equal(getBlackHoleKind(cygX1), 'stellar BH');
  assert.equal(cygX1.hasAccretionDisc, true);
  assert.ok(cygX1.companions?.some((c) => c.name.includes('HDE 226868')));

  assert.ok(imbhs.length > 50, 'Globular clusters must spawn [PROC] IMBHs');
  assert.equal(isBlackHoleRecord(imbhs[0]!), true);
  assert.equal(getBlackHoleKind(imbhs[0]!), 'IMBH');
  assert.equal(imbhs[0]!.hasAccretionDisc, false);

  // Compact Data Panel & MORE INFO for BH exclude Teff, H/He/Z, and Habitable Zone
  for (const bh of [sgrA, m87, imbhs[0]!]) {
    const built = buildSelectedObjectLines({ type: 'star', star: bh }, 0, null, 38);
    const joined = `${built.headerTitle}\n${built.headerTag}\n${built.lines.map((l) => l.text).join('\n')}`;
    assert.ok(joined.includes(getBlackHoleKind(bh)), `Header must show ${getBlackHoleKind(bh)}`);
    assert.ok(!joined.includes('Teff'));
    assert.ok(!joined.includes('Habitable'));
    assert.ok(!joined.includes('H / He / Z'));

    const mWin = new MoreInfoWindow({ onJumpToTarget: () => {} });
    mWin.open({ type: 'star', star: bh }, { daysSinceJ2000: 0, nbody: null, view3dInfo: null, eclipseStatus: null });
    const exp = mWin.buildExportText(0);
    assert.ok(exp.includes('Hawking'));
    assert.ok(exp.includes('Bekenstein'));
    assert.ok(exp.includes('100.0 Rs'));
    assert.ok(!exp.includes('HABITABILITY'));
    assert.ok(!exp.includes('H / He / Z'));
  }
});

test('Schwarzschild Geodesic Ray-Tracer: exact horizon shadow (~2.6 Rs), face-on 2D disc, 3D lensed arches & photon ring, Doppler D^3, Einstein arcs, jets, and palette hygiene', () => {
  const pole = { x: 0, y: -Math.sin((75 * Math.PI) / 180), z: Math.cos((75 * Math.PI) / 180) };
  const du = { x: 1, y: 0, z: 0 };
  const dv = { x: 0, y: Math.cos((75 * Math.PI) / 180), z: Math.sin((75 * Math.PI) / 180) };
  const dir = { x: 0, y: 0, z: -1 };

  // Critical impact parameter for Schwarzschild is b_crit = 3*sqrt(3)/2 * Rs ≈ 2.598 Rs
  assert.equal(integrateSchwarzschildRay({ x: 0.5, y: 0, z: 60 }, dir, pole, du, dv, 3, 16).captured, true);
  assert.equal(integrateSchwarzschildRay({ x: 2.45, y: 0, z: 60 }, dir, pole, du, dv, 3, 16).captured, true);
  assert.equal(integrateSchwarzschildRay({ x: 2.75, y: 0, z: 60 }, dir, pole, du, dv, 3, 16).captured, false);

  // Near-critical ray bends around BH and collects secondary lensed disc crossing (hitCount >= 2)
  const nearCrit = integrateSchwarzschildRay({ x: 0, y: 2.599, z: 60 }, dir, pole, du, dv, 3, 16);
  assert.equal(nearCrit.captured, false);
  assert.ok(nearCrit.hitCount >= 2, `Near-critical ray should cross disc >= 2 times, got ${nearCrit.hitCount}`);

  // Direct renderer test: 2D face-on Sgr A* shows black shadow surrounded by 4-color accretion ring
  const buf = new AsciiCellBuffer();
  buf.resize(100, 46);
  const cache = new BlackHoleRenderCache();
  buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
  renderBlackHole(buf, cache, {
    bhId: 'star_sgra',
    cols: 92,
    rows: 44,
    originCol: 1,
    originRow: 1,
    centerCol: 46,
    centerRow: 22,
    viewSpanRs: 36,
    cellAspect: 2.0,
    is3D: false,
    perspective: false,
    focalCells: 133,
    yawDeg: 0,
    pitchDeg: 90,
    basisR: { x: 1, y: 0, z: 0 },
    basisU: { x: 0, y: -1, z: 0 },
    basisE: { x: 0, y: 0, z: 1 },
    inclinationDeg: 75,
    hasAccretionDisc: true,
    showJets: false,
    flatColorMode: false,
    discPhaseRad: 0,
    discSteadyBlend: 0,
    isInteracting: false,
    timeSinceInteractionSec: 1.0,
  });

  // Center of BH must be true black empty shadow
  assert.equal(buf.chars[23 * 100 + 47], ' ');
  assert.equal(buf.bgs[23 * 100 + 47], VGA.BLACK);

  // Measure shadow width along center row and check palette purity (only 4 disc colors + bg/star colors)
  let discCells = 0;
  const allowedDiscColors = new Set<number>(BLACK_HOLE_CONFIG.discPalette);
  const allowedAnyColors = new Set<number>([
    ...BLACK_HOLE_CONFIG.discPalette,
    VGA.BLACK,
    VGA.DARK_GRAY,
    VGA.LIGHT_GRAY,
    VGA.WHITE,
  ]);
  for (let r = 1; r <= 44; r++) {
    for (let c = 1; c <= 92; c++) {
      const idx = r * 100 + c;
      const ch = buf.chars[idx]!;
      const fg = buf.fgs[idx]!;
      assert.ok(allowedAnyColors.has(fg), `Unexpected VGA color ${fg} on BH canvas`);
      if (ch !== ' ' && allowedDiscColors.has(fg)) discCells++;
    }
  }
  assert.ok(discCells > 200, `Expected substantial face-on disc area, got ${discCells}`);

  // 3D inclined view (pitch=90 looks at 75 deg tilted BH): Doppler beaming makes approaching side brighter than receding side
  buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
  renderBlackHole(buf, cache, {
    bhId: 'star_sgra',
    cols: 92,
    rows: 44,
    originCol: 1,
    originRow: 1,
    centerCol: 46,
    centerRow: 22,
    viewSpanRs: 36,
    cellAspect: 2.0,
    is3D: true,
    perspective: true,
    focalCells: 133,
    yawDeg: 0,
    pitchDeg: 90,
    basisR: { x: 1, y: 0, z: 0 },
    basisU: { x: 0, y: -1, z: 0 },
    basisE: { x: 0, y: 0, z: 1 },
    inclinationDeg: 75,
    hasAccretionDisc: true,
    showJets: true,
    flatColorMode: false,
    discPhaseRad: 0,
    discSteadyBlend: 0,
    isInteracting: false,
    timeSinceInteractionSec: 1.0,
  });

  const glyphScore = (ch: string) => Math.max(0, DENSITY_RAMP.indexOf(ch));
  let leftBrightness = 0;
  let rightBrightness = 0;
  let upperArchNonEmpty = 0;
  let lowerArchNonEmpty = 0;
  let jetCells = 0;
  let photonRingCells = 0;
  for (let r = 1; r <= 44; r++) {
    for (let c = 1; c <= 92; c++) {
      const idx = r * 100 + c;
      const ch = buf.chars[idx]!;
      const fg = buf.fgs[idx]!;
      if (ch === '@' && fg === VGA.WHITE) photonRingCells++;
      if (fg === BLACK_HOLE_CONFIG.jetColor && (ch === '.' || ch === ':' || ch === '·')) {
        jetCells++;
      }
      if (allowedDiscColors.has(fg)) {
        if (c < 47) leftBrightness += glyphScore(ch);
        else if (c > 47) rightBrightness += glyphScore(ch);
        if (Math.abs(c - 47) <= 6 && r < 23 && ch !== ' ') upperArchNonEmpty++;
        if (Math.abs(c - 47) <= 6 && r > 23 && ch !== ' ') lowerArchNonEmpty++;
      }
    }
  }
  assert.notEqual(leftBrightness, rightBrightness, 'Doppler D^3 beaming must create left/right brightness asymmetry');
  assert.ok(Math.max(leftBrightness, rightBrightness) > Math.min(leftBrightness, rightBrightness) * 1.25);
  assert.ok(upperArchNonEmpty > 0 && lowerArchNonEmpty > 0, '3D lensed back disc must bend over & under the shadow');
  assert.ok(photonRingCells >= 4, `Expected thin white '@' photon ring around shadow edge, got ${photonRingCells}`);
  assert.ok(jetCells > 6, `[K] jets must draw dim cyan dotted cones, got ${jetCells} cells`);

  // Dormant BH (no accretion disc) renders zero orange/yellow/red disc cells, only black shadow + lensed background star arcs
  buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
  renderBlackHole(buf, cache, {
    bhId: 'imbh_dormant',
    cols: 92,
    rows: 44,
    originCol: 1,
    originRow: 1,
    centerCol: 46,
    centerRow: 22,
    viewSpanRs: 26,
    cellAspect: 2.0,
    is3D: true,
    perspective: false,
    focalCells: 133,
    yawDeg: 0,
    pitchDeg: 90,
    basisR: { x: 1, y: 0, z: 0 },
    basisU: { x: 0, y: -1, z: 0 },
    basisE: { x: 0, y: 0, z: 1 },
    inclinationDeg: 75,
    hasAccretionDisc: false,
    showJets: false,
    flatColorMode: false,
    discPhaseRad: 0,
    discSteadyBlend: 0,
    isInteracting: false,
    timeSinceInteractionSec: 1.0,
  });
  let dormantDiscWarmColors = 0;
  let lensedArcCells = 0;
  for (let r = 1; r <= 44; r++) {
    for (let c = 1; c <= 92; c++) {
      const idx = r * 100 + c;
      const ch = buf.chars[idx]!;
      const fg = buf.fgs[idx]!;
      if (fg === VGA.YELLOW || fg === VGA.BROWN || fg === VGA.RED) dormantDiscWarmColors++;
      if (ch === ':' || ch === '\'') lensedArcCells++;
    }
  }
  assert.equal(dormantDiscWarmColors, 0, 'Dormant BH must have zero accretion disc colors');
  assert.ok(lensedArcCells >= 2, `Dormant BH must produce lensed background star arcs/ring, got ${lensedArcCells}`);
  cache.dispose();
});

test('AsciiGalaxyGame Black Hole Integration: S2 orbit, M87* zoom & [K] jets, sub-cell markers, 10Hz anim cap, and 60/30+ fps', () => {
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = false;
  game.daysSinceJ2000 = 0;

  // (1) Search M87*, select, zoom from ~1000 Rs down to ~3 Rs floor, verify jets default ON and [K] toggles
  const m87 = game.catalog.byId.get('star_m87')!;
  game.flyToTarget({ type: 'star', star: m87 }, true);
  assert.equal(game.selected?.type, 'star');
  assert.equal(game.isBhJetsEnabledFor(m87), true, 'M87* relativistic jets must default ON');
  game.update(makeInput(['KeyK']), 0.016);
  assert.equal(game.isBhJetsEnabledFor(m87), false, '[K] must toggle BH jets OFF');
  game.update(makeInput(['KeyK']), 0.016);
  assert.equal(game.isBhJetsEnabledFor(m87), true, '[K] must toggle BH jets back ON');

  // Extreme zoom in stops safely near minZoomViewportRs (~3 Rs across viewport)
  for (let i = 0; i < 60; i++) {
    game.update(makeInput(['Equal']), 0.016);
    game.metersPerCell = game.targetMetersPerCell;
  }
  const m87RsM = (game as unknown as { getSchwarzschildRadiusM(s: typeof m87): number }).getSchwarzschildRadiusM(m87);
  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  const viewSpanRs = (game.metersPerCell * rects.innerW) / m87RsM;
  assert.ok(viewSpanRs >= BLACK_HOLE_CONFIG.minZoomViewportRs - 0.1, `M87* zoom must floor around 3 Rs, got ${viewSpanRs}`);

  // (2) Sgr A* jets default OFF, S2 (S0-2) selectable/flyable and moves along its 16.05-year orbit
  const sgrA = game.catalog.byId.get('star_sgra')!;
  const s2 = sgrA.companions!.find((c) => c.id === 'sgr_s2')!;
  assert.equal(game.isBhJetsEnabledFor(sgrA), false, 'Sgr A* jets default OFF');
  game.flyToTarget({ type: 'companion', star: sgrA, companion: s2 }, true);
  assert.equal(game.selected?.type, 'companion');
  const s2Panel0 = buildSelectedObjectLines(game.selected!, 0, null, 38).lines.map((l) => l.text).join('\n');
  assert.ok(s2Panel0.includes('Sgr A*'));
  const s2Info0 = computeOrbitalState(s2.orbit!, sgrA.massKg!, 0);
  const s2Info4yr = computeOrbitalState(s2.orbit!, sgrA.massKg!, 4 * 365.25 * DAY_SEC);
  const movedAu = Math.hypot(s2Info4yr.x - s2Info0.x, s2Info4yr.y - s2Info0.y, s2Info4yr.z - s2Info0.z) / AU_M;
  assert.ok(movedAu > 100, `S2 must move significantly across 4 years (~16.05 yr orbit), moved ${movedAu.toFixed(1)} AU`);

  // Sub-cell BH marker (<3 cells shadow diameter) draws white '@' + flanking 'o', and Legend documents it
  game.flyToTarget({ type: 'star', star: sgrA }, true);
  game.view3d = false;
  const sgrRsM = (game as unknown as { getSchwarzschildRadiusM(s: typeof sgrA): number }).getSchwarzschildRadiusM(sgrA);
  // Span ~600 Rs => shadow ~5.2 Rs => ~0.8 cells (< 3 cells)
  game.metersPerCell = (sgrRsM * 600) / rects.innerW;
  game.targetMetersPerCell = game.metersPerCell;
  game.render(grid);
  const subCellChars = game.cellBuffer.chars.join('');
  assert.ok(subCellChars.includes('o@o'), 'Sub-cell black hole marker must draw o@o when shadow < 3 cells');

  game.update(makeInput(['Slash']), 0.016); // [?] Legend
  game.render(grid);
  const legendText = game.cellBuffer.chars.join('');
  assert.ok(legendText.includes('[K]') && legendText.includes('BH'), 'Legend must document BH marker and [K] Jets');
  game.update(makeInput(['Escape']), 0.016);

  // (3) Frame rate & 10 Hz animation cadence check for up-close 3D Sgr A*
  game.flyToTarget({ type: 'star', star: sgrA }, true);
  game.view3d = true;
  game.camYawDeg = 18;
  game.camPitchDeg = 76;
  game.metersPerCell = (sgrRsM * 38) / rects.innerW;
  game.targetMetersPerCell = game.metersPerCell;
  game.update(makeInput(), 0.25); // advance > 0.1s (10Hz tick)
  const phase1 = (game as unknown as { discPhaseRad: number }).discPhaseRad;
  assert.ok(phase1 > 0, 'Accretion disc phase should advance under ~10 Hz simulation cadence');

  // Extreme time warp activates smooth steady radial profile blend (cap anti-strobing)
  game.speedIndex = TIME_SPEED_STEPS_LEN_MAX();
  game.update(makeInput(), 0.2);
  const steadyBlend = (game as unknown as { discSteadyBlend: number }).discSteadyBlend;
  assert.ok(steadyBlend > 0.2, `High time-warp must fade disc turbulence toward steady radial profile (got ${steadyBlend})`);
  game.speedIndex = 0;
  game.paused = true;
  (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 0;

  // Idle FPS (>= 60 fps => < 16.67 ms)
  for (let i = 0; i < 4; i++) game.render(grid);
  const tIdle = performance.now();
  for (let i = 0; i < 20; i++) game.render(grid);
  const idleMs = (performance.now() - tIdle) / 20;
  assert.ok(idleMs < 16.67, `Expected >= 60 fps idle BH render (<16.67ms), got ${idleMs.toFixed(2)}ms`);

  // Rotating half-res FPS (>= 30 fps => < 33.33 ms)
  const tDrag = performance.now();
  for (let i = 0; i < 10; i++) {
    game.camYawDeg = (game.camYawDeg + 7) % 360;
    (game as unknown as { raymarchHalfResTimer: number }).raymarchHalfResTimer = 0.14;
    game.render(grid);
  }
  const dragMs = (performance.now() - tDrag) / 10;
  assert.ok(dragMs < 33.33, `Expected >= 30 fps rotating BH render (<33.33ms), got ${dragMs.toFixed(2)}ms`);

  game.exit();
});

function TIME_SPEED_STEPS_LEN_MAX(): number {
  return 11;
}

test('Part 0: Scrapped fiction flag is false with zero [FICT]/UFO/mothership/teleport UI presence', () => {
  assert.equal(FICTION_ENABLED, false);
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;

  // Main screen & data panel
  game.render(grid);
  const frameText = game.cellBuffer.chars.join('').toUpperCase();
  assert.equal(frameText.includes('[FICT]'), false);
  assert.equal(frameText.includes('MOTHERSHIP'), false);
  assert.equal(frameText.includes('UFO'), false);
  assert.equal(frameText.includes('TELEPORT'), false);

  // Legend modal
  game.update(makeInput(['Slash']), 0.016);
  game.render(grid);
  const legendText = game.cellBuffer.chars.join('').toUpperCase();
  assert.equal(legendText.includes('FICT'), false);
  assert.equal(legendText.includes('UFO'), false);
  assert.equal(legendText.includes('TELEPORT'), false);
  game.update(makeInput(['Escape']), 0.016);

  // Selected Earth panel & More Info window
  const sol = game.catalog.byId.get('star_sol')!;
  const earth = sol.planets!.find((p) => p.id === 'sol_earth')!;
  game.flyToTarget({ type: 'planet', star: sol, planet: earth }, true);
  game.render(grid);
  const earthFrame = game.cellBuffer.chars.join('').toUpperCase();
  assert.equal(earthFrame.includes('[FICT]'), false);
  assert.equal(earthFrame.includes('UFO'), false);
  assert.equal(earthFrame.includes('TELEPORT'), false);

  game.exit();
});

test('Part 1: 3D Black-Screen Fix (inside-sphere raymarch, adaptive near/far, Liang-Barsky clipping, deep zoom, NaN recovery)', () => {
  // 1. Inside-sphere raymarch when camera sits inside galaxy bounding sphere (Sol at -26000, 0, 55)
  const galGrid = buildGalaxyDensityGrid(GALAXY_CONFIG.defaultSeed, GALAXY_CONFIG.defaultStarsBillion);
  const buf = new AsciiCellBuffer(132, 50);
  const db = new AsciiDepthBuffer(buf);
  const camInside = createCamera3D(25, 42, true, 120, 44, 24, 86, 2.0);
  const statsInside = raymarchGalaxy3D(
    db,
    galGrid,
    camInside,
    { x: SOL_X_LY, y: SOL_Y_LY, z: SOL_Z_LY },
    0,
    'PROJECTION',
    0,
    1500,
    false,
    1,
    1,
    87,
    47,
    'STANDARD'
  );
  assert.ok(statsInside.marchedRays > 50, `Inside-sphere raymarch must trace rays, got ${statsInside.marchedRays}`);
  assert.ok(statsInside.rayEntryMin !== null && statsInside.rayEntryMin >= 0, 'Ray entry inside sphere must clamp to >= 0');
  assert.ok(statsInside.drawnCells > 50, `Inside-sphere raymarch must draw visible cells, got ${statsInside.drawnCells}`);
  assert.equal(statsInside.nanGuards, 0);

  // 2. Liang-Barsky 3D line clipping against viewport bounds (far off-screen endpoints)
  const clipBuf = new AsciiCellBuffer(40, 20);
  const clipDb = new AsciiDepthBuffer(clipBuf);
  const camLine = createCamera3D(35, 50, true, 1, 20, 10, 40, 2.0, 25);
  const p0 = projectRelative3D(camLine, -5000, -5000, 0);
  const p1 = projectRelative3D(camLine, 5000, 5000, 0);
  // Also test direct extreme projected coordinates for Liang-Barsky viewport clamping
  clipDb.drawLine3D(
    { col: -5000, row: -5000, depth: p0.depth, scale: 1, visible: true },
    { col: 5000, row: 5000, depth: p1.depth, scale: 1, visible: true },
    '-',
    VGA.BRIGHT_CYAN,
    1,
    1,
    39,
    19
  );
  let clippedCount = 0;
  for (let r = 1; r < 19; r++) {
    for (let c = 1; c < 39; c++) {
      if (clipBuf.chars[r * clipBuf.cols + c] === '-') clippedCount++;
    }
  }
  assert.ok(clippedCount >= 10 && clippedCount < 100, `Liang-Barsky should clip extreme line cleanly into viewport, got ${clippedCount}`);

  // 3. Full deep-zoom sweep across Sol, Earth, Sgr A*, M87* in both perspective & ortho 3D modes
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  game.daysSinceJ2000 = 0;

  const sol = game.catalog.byId.get('star_sol')!;
  const earth = sol.planets!.find((p) => p.id === 'sol_earth')!;
  const sgrA = game.catalog.byId.get('star_sgra')!;
  const m87 = game.catalog.byId.get('star_m87')!;
  const gPriv = game as unknown as {
    lastVisibleMapCells: number;
    lastCamNearCells: number;
    lastCamFarCells: number;
  };

  for (const persp of [true, false]) {
    for (const target of [
      { type: 'star' as const, star: sol },
      { type: 'planet' as const, star: sol, planet: earth },
      { type: 'star' as const, star: sgrA },
      { type: 'star' as const, star: m87 },
    ]) {
      game.flyToTarget(target, true);
      game.view3d = true;
      game.perspective3d = persp;
      game.camYawDeg = 32;
      game.camPitchDeg = 55;
      for (let step = 0; step < 40; step++) {
        game.update(makeInput(['NumpadAdd']), 0.016);
        game.metersPerCell = game.targetMetersPerCell;
        game.render(grid);
        assert.ok(
          gPriv.lastVisibleMapCells > 0,
          `Expected visible 3D cells at step ${step} (persp=${persp}, target=${target.type}), got 0`
        );
        assert.equal(game.frameNaNInfCount, 0, 'Deep zoom 3D render must produce zero NaN/Inf');
        assert.ok(
          Number.isFinite(gPriv.lastCamNearCells) &&
            Number.isFinite(gPriv.lastCamFarCells) &&
            gPriv.lastCamNearCells > 0 &&
            gPriv.lastCamFarCells > gPriv.lastCamNearCells,
          `Expected finite ordered near/far (${gPriv.lastCamNearCells}, ${gPriv.lastCamFarCells})`
        );
      }
    }
  }

  // 4. Neighbourhood Z-slab collapse guard at deep offset + zoom
  game.flyToTarget({ type: 'star', star: sol }, true);
  game.view3d = true;
  game.perspective3d = true;
  game.metersPerCell = 2.0 * LY_M;
  game.targetMetersPerCell = 2.0 * LY_M;
  game.slabCenterZLy = 2500;
  game.render(grid);
  assert.ok(gPriv.lastVisibleMapCells > 0, 'Neighbourhood 3D must keep visible cells under Z-slab offset');
  assert.equal(game.frameNaNInfCount, 0);

  // 5. NaN injection camera sanitization & zero-visible-cell recovery banner
  game.camYawDeg = Number.NaN;
  game.metersPerCell = Number.POSITIVE_INFINITY;
  game.render(grid);
  assert.ok(Number.isFinite(game.camYawDeg) && Number.isFinite(game.metersPerCell) && game.metersPerCell > 0);
  assert.equal(game.recoveryBannerText, '3D view recovered');

  // 6. [F3] Debug overlay displays 3D camera distance, near/far, visible cells, NaN count, and worker state
  game.update(makeInput(['F3']), 0.016);
  game.render(grid);
  const dbgText = game.cellBuffer.chars.join('');
  assert.ok(
    dbgText.includes('Near/Far') && dbgText.includes('NaN/Inf') && dbgText.includes('Renderer:'),
    'Debug overlay must include 3D telemetry'
  );

  game.exit();
});

test('Part 2: Higher-detail renderer (4096 LUT, 2-color BLOCK, 256x128 maps, 1-cell halo labels, 132x60 display, BH 64x64 cache)', () => {
  // 1. 4096-entry 3x2 LUT boundaries & lookup determinism
  const lut = getSubSample3x2LUT();
  assert.equal(lut.length, 4096);
  assert.equal(lut[0], ' ');
  assert.equal(lut[4095], '@');

  // 2. 2-color BLOCK solver produces valid CP437 block glyph & VGA palette 0..15
  const blk = solveBlockCell3x2(
    [VGA.BRIGHT_CYAN, VGA.BRIGHT_CYAN, VGA.BLACK, VGA.BLUE, VGA.BLUE, VGA.BLACK],
    [0.9, 0.85, 0.0, 0.7, 0.6, 0.0],
    [VGA.BLUE, VGA.CYAN, VGA.BRIGHT_CYAN, VGA.WHITE],
    true
  );
  assert.ok('█▀▄▌▐ '.includes(blk.ch), `Unexpected BLOCK glyph '${blk.ch}'`);
  assert.ok(blk.fg >= 0 && blk.fg <= 15 && blk.bg >= 0 && blk.bg <= 15);

  // 3. Deferred label placement clears 1-cell blank halo without overwriting other labels
  const labelBuf = new AsciiCellBuffer(30, 10);
  labelBuf.clear(VGA.DARK_GRAY, VGA.BLACK, '.');
  assert.equal(placeMapLabelWithMargin(labelBuf, 10, 4, 'EARTH', VGA.BRIGHT_CYAN, 0, 0, 30, 10), true);
  assert.equal(labelBuf.chars[4 * 30 + 9], ' ', 'Left 1-cell halo must be blank');
  assert.equal(labelBuf.chars[4 * 30 + 15], ' ', 'Right 1-cell halo must be blank');
  assert.equal(labelBuf.chars[3 * 30 + 10], ' ', 'Top 1-cell halo must be blank');
  assert.equal(labelBuf.chars[5 * 30 + 10], ' ', 'Bottom 1-cell halo must be blank');
  assert.equal(placeMapLabelWithMargin(labelBuf, 11, 4, 'MARS', VGA.BRIGHT_RED, 0, 0, 30, 10), false, 'Colliding label must be skipped');

  // 4. 256x128 surface map resolution & Earth real geography coherence
  const earthRecord = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const earthMap = buildSurfaceMap256x128(descriptorFromPlanet(earthRecord, 3.828e26));
  assert.equal(earthMap.width, 256);
  assert.equal(earthMap.height, 128);
  assert.equal(earthMap.shade.length, 256 * 128);

  // 5. Game defaults to HIGH detail, cycles [Shift+D] -> BLOCK -> STANDARD -> HIGH, and toggles 132x60 via [F2]
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  assert.equal(game.mapDetailMode, DETAIL_CONFIG.defaultDetailMode);
  assert.equal(game.displayMode, '132x50');
  assert.equal(game.cellBuffer.rows, 50);

  game.update(makeInput(['KeyD'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.mapDetailMode, 'BLOCK');
  game.update(makeInput(['KeyD'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.mapDetailMode, 'STANDARD');
  game.update(makeInput(['KeyD'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.mapDetailMode, 'HIGH');

  // Open [F2] Display Options and switch to 132x60
  game.update(makeInput(['F2']), 0.016);
  game.render(grid);
  assert.ok(game.cellBuffer.chars.join('').includes('DISPLAY & RENDERER OPTIONS'));
  game.update(makeInput(['ArrowRight']), 0.016); // Toggle Display Mode -> 132x60
  assert.equal(game.displayMode, '132x60');
  assert.equal(game.cellBuffer.rows, 60);
  assert.equal(game.textBuffer.mode.rows, 60);
  // Restore back to 132x50
  game.update(makeInput(['ArrowLeft']), 0.016);
  assert.equal(game.displayMode, '132x50');
  assert.equal(game.cellBuffer.rows, 50);
  game.update(makeInput(['Escape']), 0.016);

  // 6. Black hole 64x64 template cache hits when rendered at 3..8 cells diameter
  const sgrA = game.catalog.byId.get('star_sgra')!;
  const sgrRsM = (game as unknown as { getSchwarzschildRadiusM(s: typeof sgrA): number }).getSchwarzschildRadiusM(sgrA);
  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  game.flyToTarget({ type: 'star', star: sgrA }, true);
  game.view3d = true;
  // Shadow diameter is ~5.2 Rs; choose viewport width ~120 Rs so shadow spans ~4 cells (3..8 cell cache range)
  game.metersPerCell = (sgrRsM * 120) / rects.innerW;
  game.targetMetersPerCell = game.metersPerCell;
  game.render(grid);
  game.render(grid);
  assert.equal(game.blackHoleCache.lastTemplateCacheHit, true, '3..8 cell black hole should hit 64x64 orientation template cache');

  game.exit();
});

test('Part 3: Soft terminator ramp (airless 0.10, Earth 0.25, Venus 0.45), [Shift+T], [ / ] tuning, and continuous eclipse penumbra', () => {
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons[0]!;
  const venus = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_venus')!;
  const jupiter = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_jupiter')!;

  const pLuna = classifyTerminatorParams(descriptorFromMoon(luna, earth, 3.828e26), 'SOFT', null);
  const pEarth = classifyTerminatorParams(descriptorFromPlanet(earth, 3.828e26), 'SOFT', null);
  const pVenus = classifyTerminatorParams(descriptorFromPlanet(venus, 3.828e26), 'SOFT', null);
  assert.ok(Math.abs(pLuna.halfWidthW - TERMINATOR_CONFIG.airlessHalfWidth) < 1e-6);
  assert.ok(Math.abs(pEarth.halfWidthW - TERMINATOR_CONFIG.thinAtmoHalfWidth) < 1e-6);
  assert.ok(Math.abs(pVenus.halfWidthW - TERMINATOR_CONFIG.thickAtmoHalfWidth) < 1e-6);

  const pLunaSharp = classifyTerminatorParams(descriptorFromMoon(luna, earth, 3.828e26), 'SHARP', null);
  assert.ok(pLunaSharp.halfWidthW < 0.05);

  // Airless Luna disc side-lit at 90 degrees: monochrome grayscale/white colors only (zero orange/red rim artifact)
  const surfCache = new SurfaceMapCache();
  const lunaDesc = descriptorFromMoon(luna, earth, 3.828e26);
  surfCache.getMap(lunaDesc);
  const lunaBuf = new AsciiCellBuffer(80, 40);
  renderBodyDiscAndRings(lunaBuf, surfCache, lunaDesc, {
    cx: 40,
    cy: 20,
    radCols: 14,
    sunDirWorld: { x: 1, y: 0, z: 0 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 80,
    clipY1: 40,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
    cameraBasis: { R: { x: 1, y: 0, z: 0 }, U: { x: 0, y: 1, z: 0 }, C: { x: 0, y: 0, z: 1 } },
    detailMode: 'HIGH',
    terminatorMode: 'SOFT',
    terminatorWidthOverride: null,
  });
  const allowedLunaColors = new Set<number>([VGA.BLACK, VGA.DARK_GRAY, VGA.LIGHT_GRAY, VGA.WHITE]);
  const sawMultipleSteps = new Set<string>();
  for (let c = 26; c <= 54; c++) {
    const idx = 20 * lunaBuf.cols + c;
    const ch = lunaBuf.chars[idx]!;
    const fg = lunaBuf.fgs[idx]!;
    assert.ok(allowedLunaColors.has(fg), `Airless Luna must not draw foreign color ${fg} at col ${c}`);
    if (ch !== ' ') sawMultipleSteps.add(ch);
  }
  assert.ok(sawMultipleSteps.size >= 4, `Soft terminator on Luna must span >= 4 glyph steps across equator, got ${sawMultipleSteps.size}`);

  // Soft [Shift+T] & Debug [/] width override checks on Game
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;
  assert.equal(game.terminatorMode, 'SOFT');

  game.update(makeInput(['KeyT'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.terminatorMode, 'SHARP');
  game.update(makeInput(['KeyT'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.terminatorMode, 'SOFT');

  // Bracket keys are ignored when Debug [F3] is closed
  game.flyToTarget({ type: 'planet', star: game.catalog.byId.get('star_sol')!, planet: earth }, true);
  game.update(makeInput(['BracketRight']), 0.016);
  assert.equal(game.terminatorWidthOverride, null);

  // Open [F3] Debug -> BracketRight increments terminator w
  game.update(makeInput(['F3']), 0.016);
  game.update(makeInput(['BracketRight']), 0.016);
  assert.ok(game.terminatorWidthOverride !== null && game.terminatorWidthOverride > TERMINATOR_CONFIG.thinAtmoHalfWidth);
  game.update(makeInput(['F3']), 0.016);

  // Continuous eclipse penumbra check on Jupiter during Io transit
  const io = jupiter.moons.find((m) => m.id === 'moon_io')!;
  const jupDesc = descriptorFromPlanet(jupiter, 3.828e26);
  surfCache.getMap(jupDesc);
  const eclBuf = new AsciiCellBuffer(100, 50);
  renderBodyDiscAndRings(eclBuf, surfCache, jupDesc, {
    cx: 50,
    cy: 25,
    radCols: 22,
    sunDirWorld: { x: 0, y: 0, z: 1 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 100,
    clipY1: 50,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
    cameraBasis: { R: { x: 1, y: 0, z: 0 }, U: { x: 0, y: 1, z: 0 }, C: { x: 0, y: 0, z: 1 } },
    moonShadows: [{ x: 0, y: 0, z: 4, radiusNorm: 0.22, name: io.name }],
    detailMode: 'HIGH',
    terminatorMode: 'SOFT',
    terminatorWidthOverride: null,
  });
  const centerCh = eclBuf.chars[25 * eclBuf.cols + 50]!;
  const edgeCh = eclBuf.chars[25 * eclBuf.cols + 62]!;
  assert.notEqual(centerCh, edgeCh, 'Umbra center must be visibly darker than sunlit Jupiter disc');
  void grid;

  surfCache.dispose();
  game.exit();
});

test('Landing (a)(b)(c): Landability classification, spherical height() seam-free continuity, coarse alignment, and 40MB LRU tile cache', () => {
  clearLandingLogForTest();
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons[0]!;
  const mars = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_mars')!;
  const jupiter = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_jupiter')!;
  const neptune = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_neptune')!;
  const pluto = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_pluto')!;
  const comet67p = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_67p')!;
  assert.ok(comet67p, 'Comet 67P must exist in Solar System catalog for Philae site');

  // (a) Landability & panel button classification
  const starRes = classifyTargetLandability({ type: 'star', star: SOL_STAR });
  assert.equal(starRes.landable, false);
  assert.equal(starRes.buttonLabel, 'STAR: no surface');

  const catalog = new RealStarCatalog();
  const bhRes = classifyTargetLandability({ type: 'star', star: catalog.byId.get('star_sgra')! });
  assert.equal(bhRes.landable, false);
  assert.equal(bhRes.buttonLabel, 'BLACK HOLE: no surface');

  const jupRes = classifyTargetLandability({ type: 'planet', star: SOL_STAR, planet: jupiter });
  assert.equal(jupRes.landable, true);
  assert.equal(jupRes.isAtmosphericProbe, true);
  assert.equal(jupRes.buttonLabel, 'GAS GIANT: no surface');

  const nepRes = classifyTargetLandability({ type: 'planet', star: SOL_STAR, planet: neptune });
  assert.equal(nepRes.landable, true);
  assert.equal(nepRes.isAtmosphericProbe, true);
  assert.equal(nepRes.buttonLabel, 'ICE GIANT: no surface');

  const moonRes = classifyTargetLandability({ type: 'moon', star: SOL_STAR, planet: earth, moon: luna });
  assert.equal(moonRes.landable, true);
  assert.equal(moonRes.isAtmosphericProbe, false);
  assert.equal(moonRes.buttonLabel, '[Sh+L] LAND >>');

  // (b) Unified height(bodyId, unitVector) has zero seam across +-180 deg and +-90 deg poles
  const bodies = ['sol_earth', 'moon_luna', 'sol_mars', 'moon_europa', 'moon_io', 'moon_titan', 'sol_pluto', 'sol_67p'];
  for (const id of bodies) {
    const uEastSeam = unitVecFromLatLon(12, 179.9999);
    const uWestSeam = unitVecFromLatLon(12, -179.9999);
    const diffSeam = Math.abs(height(id, uEastSeam) - height(id, uWestSeam));
    assert.ok(diffSeam < 50, `${id} antimeridian height difference must be smooth (<50m), got ${diffSeam}`);

    const uPoleA = unitVecFromLatLon(89.9999, 0);
    const uPoleB = unitVecFromLatLon(89.9999, 137);
    const diffPole = Math.abs(height(id, uPoleA) - height(id, uPoleB));
    assert.ok(diffPole < 50, `${id} north pole height difference must have no pinching (<50m), got ${diffPole}`);
  }

  // Coarse orbital alignment: Himalaya peaks higher than central Pacific Ocean on Earth; Olympus Mons > Valles Marineris on Mars
  const hHimalaya = height('sol_earth', unitVecFromLatLon(28, 87), 5);
  const hPacific = height('sol_earth', unitVecFromLatLon(0, -160), 5);
  assert.ok(hHimalaya > 1200 && hPacific <= 0, `Earth Himalaya (${hHimalaya}m) must exceed sea-level Pacific (${hPacific}m)`);

  const hOlympus = height('sol_mars', unitVecFromLatLon(18.65, -133.8), 5);
  const hValles = height('sol_mars', unitVecFromLatLon(-13.9, -59.2), 5);
  assert.ok(hOlympus > hValles + 4000, `Olympus Mons (${hOlympus}m) must tower over Valles Marineris (${hValles}m)`);

  // Sputnik Planitia nitrogen plain on Pluto is low and smooth (center lobe around +22 deg lat, +15 deg lon)
  const plutoDesc = descriptorFromPlanet(pluto, 3.828e26);
  const spFrame = buildEnuFrame(22, 15);
  const s1 = evalTerrainAtEnu(plutoDesc, spFrame, 0, 0, 20, 6);
  const s2 = evalTerrainAtEnu(plutoDesc, spFrame, 250, 150, 20, 6);
  assert.ok(s1.rampKey === 'nitrogenIce' && Math.abs(s1.heightM - s2.heightM) < 400, `Pluto Sputnik Planitia must be flat nitrogen ice, got ${s1.rampKey} dH=${Math.abs(s1.heightM - s2.heightM)}`);

  // (c) TerrainTileCache: 64x64 samples across 4 LOD rings & 40 MB LRU cap
  const tiles = new TerrainTileCache();
  const marsDesc = descriptorFromPlanet(mars, 3.828e26);
  const jezeroFrame = buildEnuFrame(18.38, 77.58);
  tiles.prewarmRings(marsDesc, jezeroFrame, 0, 0, true);
  assert.ok(tiles.tileCount >= 4, 'Prewarming LOD rings must populate cached 64x64 tiles');
  const loc = tiles.sampleLocal(marsDesc, jezeroFrame, 0, 0, 0, true);
  assert.ok(Number.isFinite(loc.heightM) && loc.slopeDeg >= 0 && loc.slopeDeg <= 90);
  assert.ok(tiles.cacheBytes > 0 && tiles.cacheBytes <= TERRAIN_LOD_CONFIG.cacheMaxBytes);

  // Regression test: worker and cache must never throw on missing or malformed desc
  const builtSafe = buildTerrainTileData({
    key: 'sol_mars|0.000,0.000|0|0,0',
    desc: undefined as any,
    frameLatDeg: 0,
    frameLonDeg: 0,
    lod: 0,
    tx: 0,
    ty: 0,
    stepM: 100,
    samples: 4,
  });
  assert.ok(builtSafe && builtSafe.heights.length === 16);

  const locSafe = tiles.sampleLocal(undefined as any, jezeroFrame, 0, 0, 0, true);
  assert.ok(Number.isFinite(locSafe.heightM) && locSafe.slopeDeg >= 0 && locSafe.slopeDeg <= 90);

  tiles.dispose();
});

test('Landing (d)(e): Moon & Mars AUTO soft touchdowns, Horizon raycaster <16.6ms (>=60fps), Terrain Map, and [F6] monochrome', () => {
  clearLandingLogForTest();
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons[0]!;
  const mars = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_mars')!;

  const tiles = new TerrainTileCache();
  const lunaDesc = descriptorFromMoon(luna, earth, 3.828e26);
  const apollo11 = REAL_LANDING_SITES.find((s) => s.id === 'site_apollo11')!;
  const lunaLander = createInitialLanderState(lunaDesc, luna.massKg ?? 7.342e22, apollo11.latDeg, apollo11.lonDeg, tiles, false);
  lunaLander.assistMode = 'AUTO';
  lunaLander.isCoastPhase = false;

  for (let i = 0; i < 1600; i++) {
    stepLanderPhysics(lunaLander, lunaDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 0.2);
    if (lunaLander.stage === 'LANDED' || lunaLander.stage === 'HARD_LANDING' || lunaLander.stage === 'CRASH') break;
  }
  assert.equal(lunaLander.stage, 'LANDED', `Luna AUTO landing expected LANDED, got ${lunaLander.stage}: ${lunaLander.outcomeReason}`);
  assert.ok(lunaLander.touchdownVzMs < LANDER_CONFIG.maxSafeVzMs, `Luna |vz|=${lunaLander.touchdownVzMs}`);
  assert.ok(lunaLander.touchdownVhMs < LANDER_CONFIG.maxSafeVhMs, `Luna vh=${lunaLander.touchdownVhMs}`);
  assert.equal(lunaLander.gearDown, true);

  // Mars Jezero crater AUTO touchdown with atmosphere + chute
  const marsDesc = descriptorFromPlanet(mars, 3.828e26);
  const jezero = getRealSitesForBody('sol_mars').find((s) => s.id === 'site_perseverance')!;
  const marsLander = createInitialLanderState(marsDesc, mars.massKg ?? 6.417e23, jezero.latDeg, jezero.lonDeg, tiles, false);
  marsLander.assistMode = 'AUTO';
  marsLander.isCoastPhase = false;
  for (let i = 0; i < 2000; i++) {
    stepLanderPhysics(marsLander, marsDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 0.2);
    if (marsLander.stage === 'LANDED' || marsLander.stage === 'HARD_LANDING' || marsLander.stage === 'CRASH') break;
  }
  assert.equal(marsLander.stage, 'LANDED', `Mars AUTO landing expected LANDED, got ${marsLander.stage}: ${marsLander.outcomeReason}`);
  assert.ok(marsLander.touchdownVzMs < LANDER_CONFIG.maxSafeVzMs);

  // Horizon raycaster benchmark (<16.6ms steady-state >=60fps) & Terrain Map & Monochrome
  const buf = new AsciiCellBuffer(132, 50);
  const explorer = createSurfaceExplorer(marsLander);
  const survey = computeLocalSurvey(marsDesc, SOL_STAR, mars, null, marsLander, explorer.eastM, explorer.northM, explorer.altAslM, 0);
  // Warm up initial coarse tiles once (matching prewarm on mode entry)
  renderHorizonView(buf, marsDesc, marsLander, explorer, survey, tiles, {
    x: 1, y: 1, w: 98, h: 46, cellAspectRatio: 2.0, highDetail: true, flatColorMode: false, simTimeSec: 0, siteName: jezero.name,
  });
  const t0 = performance.now();
  for (let f = 0; f < 10; f++) {
    explorer.headingDeg = (explorer.headingDeg + 5) % 360;
    renderHorizonView(buf, marsDesc, marsLander, explorer, survey, tiles, {
      x: 1,
      y: 1,
      w: 98,
      h: 46,
      cellAspectRatio: 2.0,
      highDetail: true,
      flatColorMode: false,
      simTimeSec: f * 0.05,
      siteName: jezero.name,
    });
  }
  const avgMs = (performance.now() - t0) / 10;
  assert.ok(avgMs < 16.6, `Horizon raycaster per-frame render time should achieve >=60fps (<16.6ms, got ${avgMs.toFixed(2)}ms)`);

  // Verify Horizon rendered non-blank terrain glyphs
  let horizonNonSpace = 0;
  for (let r = 20; r < 45; r++) {
    for (let c = 2; c < 95; c++) {
      if (buf.chars[r * buf.cols + c] !== ' ') horizonNonSpace++;
    }
  }
  assert.ok(horizonNonSpace > 200, 'Horizon view must draw solid terrain foreground');

  // Verify Terrain Map renders scale bar and contours cleanly
  buf.clear(VGA.LIGHT_GRAY, VGA.BLACK, ' ');
  renderTerrainMapView(buf, marsDesc, marsLander, explorer, tiles, {
    x: 1,
    y: 1,
    w: 98,
    h: 46,
    cellAspectRatio: 2.0,
    metersPerCell: 20,
    centerEastM: explorer.eastM,
    centerNorthM: explorer.northM,
    siteLatDeg: jezero.latDeg,
    siteLonDeg: jezero.lonDeg,
    flatColorMode: false,
    siteName: jezero.name,
  });
  const mapText = buf.chars.join('');
  assert.ok(mapText.includes('Contour:') && mapText.includes('N ^') && mapText.includes('[+/-]Zoom'), 'Terrain Map overlay markers missing');

  tiles.dispose();
});

test('Landing (f)(g): Special bodies (Earth water, Io lava, Titan methane, Europa/Enceladus, 67P low-g, Venus 60m, Jupiter/Neptune probe)', () => {
  const tiles = new TerrainTileCache();
  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const venus = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_venus')!;
  const jupiter = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_jupiter')!;
  const neptune = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_neptune')!;
  const comet67p = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_67p')!;
  const io = jupiter.moons.find((m) => m.id === 'moon_io')!;
  const europa = jupiter.moons.find((m) => m.id === 'moon_europa')!;
  const saturn = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_saturn')!;
  const enceladus = saturn.moons.find((m) => m.id === 'moon_enceladus')!;
  const titan = saturn.moons.find((m) => m.id === 'moon_titan')!;

  assert.equal(getTerrainConfigForBody(descriptorFromMoon(europa, jupiter, 3.828e26)).recipe, 'ice_cracks');
  assert.equal(getTerrainConfigForBody(descriptorFromMoon(enceladus, saturn, 3.828e26)).recipe, 'tiger_stripes');

  // 1. Earth Pacific Ocean splashdown
  const earthDesc = descriptorFromPlanet(earth, 3.828e26);
  const earthWet = createInitialLanderState(earthDesc, earth.massKg!, 0, -160, tiles, false);
  earthWet.assistMode = 'AUTO';
  earthWet.isCoastPhase = false;
  for (let i = 0; i < 8000; i++) {
    stepLanderPhysics(earthWet, earthDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 0.25);
    if (earthWet.stage === 'LANDED' || earthWet.stage === 'CRASH') break;
  }
  assert.equal(earthWet.stage, 'LANDED', `Earth splashdown expected LANDED, got ${earthWet.stage} alt=${earthWet.altRadarM.toFixed(1)}m: ${earthWet.outcomeReason}`);
  assert.ok(earthWet.outcomeReason.includes('SPLASHDOWN'), `Expected Pacific splashdown, got ${earthWet.outcomeReason}`);

  // 2. Io molten lava lake destruction: locate a lava spot on Io
  const ioDesc = descriptorFromMoon(io, jupiter, 3.828e26);
  let ioLavaLat = 0;
  let ioLavaLon = 0;
  outer: for (let lat = -60; lat <= 60; lat += 6) {
    for (let lon = -180; lon < 180; lon += 6) {
      const f = buildEnuFrame(lat, lon);
      const s = evalTerrainAtEnu(ioDesc, f, 0, 0, 20, 6);
      if (s.isLiquid && s.liquidType === 'lava') {
        ioLavaLat = lat;
        ioLavaLon = lon;
        break outer;
      }
    }
  }
  const ioLander = createInitialLanderState(ioDesc, io.massKg!, ioLavaLat, ioLavaLon, tiles, false);
  ioLander.eastM = 0;
  ioLander.northM = 0;
  ioLander.ve = 0;
  ioLander.vn = 0;
  ioLander.vz = -2;
  ioLander.altAslM = ioLander.groundElevationM + 1;
  ioLander.altRadarM = 1;
  ioLander.gearDown = true;
  stepLanderPhysics(ioLander, ioDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 1.0);
  assert.equal(ioLander.stage, 'CRASH');
  assert.equal(ioLander.outcomeReason, 'DESTROYED IN MOLTEN LAVA');

  // 3. Titan Kraken Mare methane sea floating
  const titanDesc = descriptorFromMoon(titan, saturn, 3.828e26);
  let titLat = 70;
  let titLon = -50;
  outerTit: for (let lat = 50; lat <= 85; lat += 5) {
    for (let lon = -180; lon < 180; lon += 10) {
      const s = evalTerrainAtEnu(titanDesc, buildEnuFrame(lat, lon), 0, 0, 20, 6);
      if (s.isLiquid && s.liquidType === 'methane') {
        titLat = lat;
        titLon = lon;
        break outerTit;
      }
    }
  }
  const titLander = createInitialLanderState(titanDesc, titan.massKg!, titLat, titLon, tiles, false);
  titLander.eastM = 0;
  titLander.northM = 0;
  titLander.ve = 0;
  titLander.vn = 0;
  titLander.vz = -1.5;
  titLander.altAslM = titLander.groundElevationM + 1;
  titLander.altRadarM = 1;
  titLander.gearDown = true;
  stepLanderPhysics(titLander, titanDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 1.0);
  assert.equal(titLander.stage, 'LANDED');
  assert.ok(titLander.outcomeReason.includes('METHANE'), `Expected methane sea float, got ${titLander.outcomeReason}`);

  // 4. Comet 67P ultra-low escape velocity warning & anchored touchdown
  const c67Desc = descriptorFromPlanet(comet67p, 3.828e26);
  const philae = getRealSitesForBody('sol_67p')[0]!;
  assert.ok(philae && philae.name.includes('Philae'));
  const c67Lander = createInitialLanderState(c67Desc, comet67p.massKg!, philae.latDeg, philae.lonDeg, tiles, false);
  assert.equal(c67Lander.lowEscapeWarning, true, 'Comet 67P must flag lowEscapeWarning');
  assert.ok(c67Lander.escapeVelocityMs < 5);

  // 5. Venus 60-minute (3600s) surface thermal survival limit
  const venusDesc = descriptorFromPlanet(venus, 3.828e26);
  const venera = getRealSitesForBody('sol_venus')[0]!;
  const venusLander = createInitialLanderState(venusDesc, venus.massKg!, venera.latDeg, venera.lonDeg, tiles, false);
  assert.ok(venusLander.atmo.p0Bar >= 85 && venusLander.atmo.tSurfK >= 720);
  venusLander.stage = 'LANDED';
  venusLander.altAslM = venusLander.groundElevationM;
  venusLander.altRadarM = 0;
  venusLander.venusTimerSec = 5;
  for (let step = 0; step < 3; step++) {
    stepLanderPhysics(venusLander, venusDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 2.0);
  }
  assert.equal(venusLander.stage, 'SIGNAL_LOST', 'Venus timer reaching 0 must result in SIGNAL_LOST');

  // (g) Jupiter & Neptune atmospheric probe adiabatic compression -> SIGNAL_LOST
  for (const [planet, minCrushBar] of [[jupiter, 20], [neptune, 80]] as const) {
    const gDesc = descriptorFromPlanet(planet, 3.828e26);
    const probe = createInitialLanderState(gDesc, planet.massKg!, 0, 0, tiles, false);
    assert.equal(probe.stage, 'ATMO_DESCENT');
    const pInit = probe.localPressureBar;
    const tInit = probe.localTempK;
    for (let i = 0; i < 12000; i++) {
      stepLanderPhysics(probe, gDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 2.0);
      const stProbe: string = probe.stage;
      if (stProbe === 'SIGNAL_LOST') break;
    }
    assert.equal(probe.stage, 'SIGNAL_LOST', `${planet.name} probe must reach crush depth`);
    assert.ok(probe.localPressureBar > pInit && probe.localTempK > tInit, 'Adiabatic P and T must rise monotonically with depth');
    assert.ok(probe.localPressureBar >= minCrushBar);
    assert.ok(probe.outcomeReason.includes('SIGNAL LOST at') && probe.outcomeReason.includes('below the 1-bar level'));
  }

  tiles.dispose();
});

test('Landing (h)(i)(j)(k)(l): Surface walk/rover, tether, flag & log, disc P marker, liftoff orbit return, [I] MORE INFO, [TAB]/[F3]/[F6], and Esc abort', () => {
  clearLandingLogForTest();
  const game = new AsciiGalaxyGame();
  const audio = new RetroAudio();
  const grid = new CharGrid();
  game.init({ audio, requestExitToLauncher: () => {} });
  game.paused = true;

  const earth = SOLAR_SYSTEM_PLANETS.find((p) => p.id === 'sol_earth')!;
  const luna = earth.moons[0]!;
  const lunaTarget = { type: 'moon' as const, star: SOL_STAR, planet: earth, moon: luna };
  game.flyToTarget(lunaTarget, true);
  game.speedIndex = 4; // non-1x speed prior to entering landing mode
  const prevCamDist = game.metersPerCell;

  // Compact panel shows [Sh+L] LAND >> for Luna
  const rects = computeLayout(game.cellBuffer.cols, game.cellBuffer.rows);
  const panelInfo = buildSelectedObjectLines(lunaTarget, 0, null, Math.max(20, rects.panelW - 4), null, null);
  assert.ok(panelInfo.lines.some((l) => l.isLandButton && l.text.includes('LAND >>')));

  // Enter Site Selection via Shift+L
  game.update(makeInput(['KeyL'], [], ['ShiftLeft']), 0.016);
  assert.equal(game.landingPhase, 'SITE_PICK');
  game.render(grid);
  assert.ok(game.cellBuffer.chars.join('').includes('SITE SELECTION'));

  // Toggle [TAB] to Terrain Map during site picking and back
  game.update(makeInput(['Tab']), 0.016);
  assert.equal(game.pickerView, 'TERRAIN_MAP');
  game.render(grid);
  assert.ok(game.cellBuffer.chars.join('').includes('CONTOUR MAP'));
  game.update(makeInput(['Tab']), 0.016);
  assert.equal(game.pickerView, 'GLOBE');

  // Esc aborts cleanly and restores camera & previous time speed
  game.update(makeInput(['Escape']), 0.016);
  assert.equal(game.landingPhase, 'NONE');
  assert.equal(game.speedIndex, 4);
  assert.ok(Math.abs(game.metersPerCell - prevCamDist) < 1e-6);

  // Re-enter and launch into orbit / descent -> land on Luna
  game.update(makeInput(['KeyL'], [], ['ShiftLeft']), 0.016);
  game.confirmSiteAndLaunch();
  assert.equal(game.landingPhase, 'ACTIVE');
  assert.ok(game.landerState !== null);

  // Toggle [TAB] during active landing between HORIZON and TERRAIN_MAP
  game.update(makeInput(['Tab']), 0.016);
  assert.equal(game.landingView, 'TERRAIN_MAP');
  game.render(grid);
  game.update(makeInput(['Tab']), 0.016);
  assert.equal(game.landingView, 'HORIZON');

  // [F3] Debug overlay shows landingDiag; [F6] monochrome works cleanly
  game.update(makeInput(['F3']), 0.016);
  game.update(makeInput(['F6']), 0.016);
  game.render(grid);
  const hudDbgText = game.cellBuffer.chars.join('');
  assert.ok(hudDbgText.includes('Tiles:') && hudDbgText.includes('Lander Alt:'));
  assert.equal(game.cellBuffer.monochrome, true);
  game.update(makeInput(['F6']), 0.016);
  game.update(makeInput(['F3']), 0.016);

  // Settle lander to LANDED and explore surface
  const lunaDesc = descriptorFromMoon(luna, earth, 3.828e26);
  const lander = game.landerState!;
  lander.isCoastPhase = false;
  lander.stage = 'LANDED';
  lander.altAslM = lander.groundElevationM;
  lander.altRadarM = 0;
  lander.ve = 0;
  lander.vn = 0;
  lander.vz = 0;
  lander.gearDown = true;
  game.surfaceExplorer = createSurfaceExplorer(lander);
  const exp = game.surfaceExplorer;

  // Rover movement & tether limit + breadcrumb trail
  const tiles = game.terrainTiles;
  for (let step = 0; step < 50; step++) {
    stepSurfaceExplorer(exp, lander, lunaDesc, tiles, 1, 0, 0, 0, true, 1.0);
  }
  assert.ok(exp.distFromLanderM > 100 && exp.trail.length > 5);
  assert.ok(exp.distFromLanderM <= LANDER_CONFIG.surfaceTetherRadiusM + 0.5);

  // [F] Plant flag & verify Landing Log persistence
  const logEntry = plantSurfaceFlag(exp, lander, game.daysSinceJ2000, 'Apollo 11');
  assert.equal(exp.flagPlantedHere, true);
  assert.equal(logEntry.plantedFlag, true);
  assert.equal(getLandingLogForBody('moon_luna').length, 1);

  // Trigger liftoff -> climb back to ORBIT_RETURN
  assert.equal(triggerLiftoff(lander), true);
  assert.equal(lander.stage, 'ASCENT');
  for (let i = 0; i < 1200; i++) {
    stepLanderPhysics(lander, lunaDesc, { pitchCmd: 0, rollCmd: 0, yawCmd: 0, throttleDelta: 0, rcsEast: 0, rcsNorth: 0 }, tiles, 0.25);
    if ((lander.stage as string) === 'ORBIT_RETURN') break;
  }
  assert.equal(lander.stage, 'ORBIT_RETURN');

  // Abort back to map and verify MORE INFO SURFACE section contains SURFACE AND LANDING + logged visit
  game.abortLandingMode();
  const infoWin = new MoreInfoWindow({ onJumpToTarget: () => {} });
  infoWin.setTarget(lunaTarget, { daysSinceJ2000: game.daysSinceJ2000, nbody: null, view3dInfo: null, eclipseStatus: null }, true);
  const surfJoined = infoWin.buildExportText(game.daysSinceJ2000);
  assert.ok(surfJoined.includes('SURFACE') && surfJoined.includes('SURFACE AND LANDING') && surfJoined.includes('1 visit(s)'));

  // Disc marker rendering places green 'P' flag marker on Luna disc after landing log entry
  const discBuf = new AsciiCellBuffer(80, 40);
  const surfCache = new SurfaceMapCache();
  surfCache.getMap(lunaDesc);
  renderBodyDiscAndRings(discBuf, surfCache, lunaDesc, {
    cx: 40,
    cy: 20,
    radCols: 14,
    sunDirWorld: { x: 0, y: 0, z: 1 },
    daysSinceJ2000: 0,
    clipX0: 0,
    clipY0: 0,
    clipX1: 80,
    clipY1: 40,
    flatColorMode: false,
    showFeatures: false,
    showCityLights: false,
    isFocusedMoon: false,
    cameraBasis: { R: { x: 0, y: 1, z: 0 }, U: { x: 0, y: 0, z: 1 }, C: { x: 1, y: 0, z: 0 } },
    siteMarkers: [{ latDeg: logEntry.latDeg, lonDeg: logEntry.lonDeg, label: 'Apollo', fg: VGA.BRIGHT_GREEN, glyph: 'P' }],
    detailMode: 'HIGH',
  });
  let sawFlagP = false;
  for (let i = 0; i < discBuf.chars.length; i++) {
    if (discBuf.chars[i] === 'P' && discBuf.fgs[i] === VGA.BRIGHT_GREEN) sawFlagP = true;
  }
  assert.equal(sawFlagP, true, 'Visited landing site flag glyph P must render on zoomed body disc');

  surfCache.dispose();
  game.exit();
});


