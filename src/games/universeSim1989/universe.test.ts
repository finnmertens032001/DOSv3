import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from '../../engine/audio';
import type { InputAction, InputState } from '../../engine/input';
import { UNIVERSE_CONFIG } from './constants';
import { generateSystem, getSystemSummary } from './galaxy';
import {
  AU_METERS,
  formatDistance,
  formatLightTime,
  formatSimDate,
  formatSpeed,
  getCameraBasis,
  LY_METERS,
  MPC_METERS,
  vec3Distance,
} from './mathUnits';
import { computeSystemBodyPositions } from './orbits';
import {
  computeAdaptiveSpeed,
  computeLandingAllowed,
  orbitAroundPoint,
  UniverseSim1989Game,
} from './game';

function makeInput(codes: string[] = [], actions: InputAction[] = []): InputState {
  const actSet = new Set<InputAction>(actions);
  const codeSet = new Set<string>(codes);
  return {
    justPressed: actSet,
    held: actSet,
    heldCodes: codeSet,
    justPressedCodes: codeSet,
    anyKeyJustPressed: codes.length > 0 || actions.length > 0,
    has: (a) => actSet.has(a),
    isHeld: (a) => actSet.has(a),
    isCodeHeld: (c) => codeSet.has(c),
    wasCodeJustPressed: (c) => codeSet.has(c),
  };
}

test('Double-precision formatting scales cleanly from meters to light-years', () => {
  assert.equal(formatDistance(850), '850M');
  assert.equal(formatDistance(125_000), '125KM');
  assert.equal(formatDistance(AU_METERS), '1.000AU');
  assert.equal(formatDistance(4.2 * LY_METERS), '4.20LY');

  assert.equal(formatSpeed(250), '250M/S');
  assert.equal(formatSpeed(299_792_458), '1.00C');
  assert.equal(formatSpeed(100 * MPC_METERS), '100MPC/S');
  assert.equal(formatLightTime(AU_METERS), '8M19S');
  assert.equal(formatSimDate(0), '1989-07-20');
});

test('Seeded galaxy generates deterministic Home System, Binary, and Black Hole systems', () => {
  const home = generateSystem(0);
  const home2 = generateSystem(0);
  assert.equal(home.summary.name, 'SOLARIS-0');
  assert.deepEqual(home.bodies.map((b) => b.name), home2.bodies.map((b) => b.name));
  assert.ok(home.bodies.some((b) => b.hasRings && b.kind === 'gas_giant'));
  assert.ok(home.bodies.some((b) => b.kind === 'moon'));

  const binary = generateSystem(2);
  assert.equal(binary.summary.kind, 'binary');
  assert.equal(binary.bodies.filter((b) => b.kind === 'star').length, 2);

  const bh = generateSystem(4);
  assert.equal(bh.summary.kind, 'blackhole');
  assert.equal(bh.bodies[0].kind, 'blackhole');
  assert.equal(getSystemSummary(4).spectral, 'BH');
});

test('Keplerian orbits move planets smoothly around parent star and moons around parent planet', () => {
  const home = generateSystem(0);
  const t0 = computeSystemBodyPositions(home.bodies, 0);
  const t1 = computeSystemBodyPositions(home.bodies, 86400 * 30); // +30 days

  // Star stays at barycenter
  assert.equal(t0[0].x, 0);
  assert.equal(t0[0].z, 0);

  // Terra Nova (idx 2) moves ~30 degrees in 30 days at ~1 AU
  const r0 = Math.hypot(t0[2].x, t0[2].y, t0[2].z);
  assert.ok(r0 > 0.95 * AU_METERS && r0 < 1.05 * AU_METERS);
  const moved = Math.hypot(t1[2].x - t0[2].x, t1[2].y - t0[2].y, t1[2].z - t0[2].z);
  assert.ok(moved > 5e10);

  // Selene (idx 3) stays within lunar orbital radius of Terra Nova
  const moonDist = Math.hypot(t1[3].x - t1[2].x, t1[3].y - t1[2].y, t1[3].z - t1[2].z);
  assert.ok(moonDist > 340_000_000 && moonDist < 430_000_000);
});

test('Adaptive flight speed scales with surface distance and LAND checks surface proximity', () => {
  const slowNear = computeAdaptiveSpeed(500, 1);
  const fastDeep = computeAdaptiveSpeed(10 * AU_METERS, 1);
  assert.ok(slowNear < 1_000);
  assert.ok(fastDeep > 1e11);

  const home = generateSystem(0);
  const terra = home.bodies[2];
  const star = home.bodies[0];
  assert.equal(computeLandingAllowed(terra, terra.radiusM + 1_000_000).allowed, true);
  assert.equal(computeLandingAllowed(terra, terra.radiusM + 50_000_000).allowed, false);
  assert.equal(computeLandingAllowed(star, star.radiusM + 1_000_000).allowed, false);
});

test('UniverseSim1989Game renders 320x200 VGA framebuffer and handles map, scan, wireframe, warp, and landing stub', () => {
  const audio = new RetroAudio();
  audio.enabled = false;
  const game = new UniverseSim1989Game();
  game.init({ audio, requestExitToLauncher: () => {} });

  const fb = game.getFramebuffer();
  assert.equal(fb.width, UNIVERSE_CONFIG.width);
  assert.equal(fb.height, UNIVERSE_CONFIG.height);
  assert.equal(fb.data.length, 320 * 200 * 4);

  // Non-black pixels drawn on initial frame (planet + HUD + stars)
  let nonBlack = 0;
  for (let i = 0; i < fb.data.length; i += 4) {
    if (fb.data[i] > 10 || fb.data[i + 1] > 10 || fb.data[i + 2] > 10) nonBlack++;
  }
  assert.ok(nonBlack > 4000);

  // Verify sunlit front-hemisphere pixel brightness near center of Terra Nova
  let centerLit = 0;
  for (let y = 85; y < 115; y++) {
    for (let x = 145; x < 175; x++) {
      const idx = (y * 320 + x) * 4;
      if (fb.data[idx] > 35 || fb.data[idx + 1] > 35 || fb.data[idx + 2] > 50) centerLit++;
    }
  }
  assert.ok(centerLit > 300, `Expected sunlit front hemisphere on Terra Nova, got ${centerLit} lit center pixels`);

  // Toggle wireframe (V) & Scan (I)
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.wireframe, true);
  const fbWire = game.getFramebuffer();
  assert.equal(fbWire.data.length, 320 * 200 * 4);
  game.update(makeInput(['KeyV']), 0.016);
  assert.equal(game.wireframe, false);

  // Cycle time warp (T)
  game.update(makeInput(['KeyT']), 0.016);
  assert.equal(game.timeWarpIdx, 1);

  // Toggle Scan (I) & Star Map (M)
  game.update(makeInput(['KeyI']), 0.016);
  assert.equal(game.uiMode, 'scan');
  assert.equal(game.getFramebuffer().width, 320);

  game.update(makeInput(['KeyM']), 0.016);
  assert.equal(game.uiMode, 'map');
  assert.equal(game.getFramebuffer().width, 320);

  // Esc closes map overlay back to flight first
  assert.equal(game.onEscapePressed(), true);
  assert.equal(game.uiMode, 'flight');

  // Test 6-DOF WASD + R/F movement relative to camera basis
  const basis0 = getCameraBasis(game.shipQuat);
  const pos0 = { ...game.shipSystemPosM };
  game.update(makeInput(['KeyW']), 0.05);
  const movedFwd = {
    x: game.shipSystemPosM.x - pos0.x,
    y: game.shipSystemPosM.y - pos0.y,
    z: game.shipSystemPosM.z - pos0.z,
  };
  const dotFwd = movedFwd.x * basis0.forward.x + movedFwd.y * basis0.forward.y + movedFwd.z * basis0.forward.z;
  assert.ok(dotFwd > 0, 'KeyW should move forward along camera forward vector');

  game.update(makeInput(['Space']), 0.016); // brake
  const pos1 = { ...game.shipSystemPosM };
  game.update(makeInput(['KeyD', 'KeyR']), 0.05);
  const movedDiag = {
    x: game.shipSystemPosM.x - pos1.x,
    y: game.shipSystemPosM.y - pos1.y,
    z: game.shipSystemPosM.z - pos1.z,
  };
  const dotRight = movedDiag.x * basis0.right.x + movedDiag.y * basis0.right.y + movedDiag.z * basis0.right.z;
  const dotUp = movedDiag.x * basis0.up.x + movedDiag.y * basis0.up.y + movedDiag.z * basis0.up.z;
  assert.ok(dotRight > 0 && dotUp > 0, 'KeyD + KeyR should move right and up');

  // Test Right-Mouse orbitAroundPoint preserves radius & keeps target centered
  const terraPosNow = computeSystemBodyPositions(game.currentSystem.bodies, game.simTimeSec)[2];
  const distBefore = vec3Distance(game.shipSystemPosM, terraPosNow);
  const orb = orbitAroundPoint(game.shipSystemPosM, game.shipQuat, terraPosNow, 120, -60);
  const distAfter = vec3Distance(orb.pos, terraPosNow);
  assert.ok(Math.abs(distBefore - distAfter) / distBefore < 1e-9, 'Orbit must preserve radius');
  assert.ok(vec3Distance(orb.pos, game.shipSystemPosM) > 1000, 'Orbit must rotate ship around target');

  // Test speed cap reaches 100 Mpc/s (~326.16 million ly/s) and decreases cleanly
  const capSpeed = game.adjustTravelSpeedScale(1e22, 10_000_000, false);
  assert.equal(capSpeed, UNIVERSE_CONFIG.maxInterstellarSpeedMps);
  assert.equal(formatSpeed(capSpeed), '100MPC/S');
  const slowerSpeed = game.adjustTravelSpeedScale(0.5, 10_000_000, false);
  assert.ok(slowerSpeed < capSpeed);

  // Autopilot warp to CYGNUS-X1989 (system 4) arrives within <= 30 frames (~1.5s)
  game.engageSystemAutopilot(4);
  for (let step = 0; step < 30 && game.autopilotActive; step++) {
    game.update(makeInput([]), 0.05);
  }
  assert.equal(game.activeSystemIndex, 4);
  assert.equal(game.currentSystem.summary.name, 'CYGNUS-X1989');

  // Switch back to Solaris-0 and move close to Terra Nova to test [L] LAND placeholder stub
  game.activeSystemIndex = 0;
  game.currentSystem = generateSystem(0);
  const terraPos = computeSystemBodyPositions(game.currentSystem.bodies, game.simTimeSec)[2];
  const terraRadius = game.currentSystem.bodies[2].radiusM;
  game.shipSystemPosM = { x: terraPos.x + terraRadius + 500_000, y: terraPos.y, z: terraPos.z };
  game.update(makeInput(['KeyL']), 0.016);
  assert.equal(game.uiMode, 'landing');
  assert.equal(game.getFramebuffer().width, 320);

  // Press L to return to orbit, then Esc exits to launcher
  game.update(makeInput(['KeyL']), 0.016);
  assert.equal(game.uiMode, 'flight');
  assert.equal(game.onEscapePressed(), false);

  game.exit();
});
