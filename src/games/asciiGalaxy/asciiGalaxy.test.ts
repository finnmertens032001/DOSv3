import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { RealStarCatalog } from './catalogs';
import { GALAXY_CONFIG, VGA } from './config';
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
  computeBodyViewMetrics,
  descriptorFromMoon,
  descriptorFromPlanet,
  renderBodyDiscAndRings,
  SurfaceMapCache,
} from './planetRenderer';
import { evaluateSurfacePoint, SURFACE_FLAG_SELF_LUMINOUS } from './planetSurface';
import { SOLAR_SYSTEM_PLANETS, SOL_STAR } from './solarSystemData';
import { buildSelectedObjectLines, computeLayout } from './uiPanels';

function makeInput(codesJustPressed: string[] = [], actions: InputAction[] = []): InputState {
  const actSet = new Set<InputAction>(actions);
  const codeSet = new Set<string>(codesJustPressed);
  return {
    justPressed: actSet,
    held: actSet,
    heldCodes: new Set<string>(),
    justPressedCodes: codeSet,
    anyKeyJustPressed: codesJustPressed.length > 0 || actions.length > 0,
    has: (a) => actSet.has(a),
    isHeld: (a) => actSet.has(a),
    isCodeHeld: () => false,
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
    requestTextMode: (cols, rows) => {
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

  // Toggle monochrome [F6], flat color [F7], surface features [F8], city lights [V]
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
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.showCityLights, false);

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

  // Verify Data Panel matches Saturn and includes Surface view telemetry
  const panelInfo = buildSelectedObjectLines(game.selected, game.daysSinceJ2000, null, 38);
  assert.ok(panelInfo.headerTitle.includes('Saturn'));
  assert.ok(panelInfo.lines.some((l) => l.text.startsWith('Surface view')));
  assert.ok(panelInfo.lines.some((l) => l.text.includes('[REAL] coarse map')));

  game.exit();
});

