import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CP437_CHAR_SET,
  DOS_FONT_8X16,
  VGA16_PALETTE,
  VGA_FB_HEIGHT_400,
  VGA_FB_WIDTH_640,
} from '../../engine/dosFont';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import {
  AQUARIUM_CONFIG,
  ASCII_AQUARIUM_TITLE,
  DECORATION_DEFS,
  SPECIES_DEFS,
  runCp437SelfCheck,
} from './data';
import { AquariumCore, type AquariumAudioEvents } from './engine';
import { AsciiAquariumGame } from './game';
import {
  clearAquariumSave,
  createStarterSave,
  decodeSaveExportCode,
  encodeSaveExportCode,
  simulateElapsedTime,
} from './saveSystem';

function makeInput(actions: InputAction[] = [], codes: string[] = []): InputState {
  const actSet = new Set<InputAction>(actions);
  const codeSet = new Set<string>(codes);
  return {
    justPressed: actSet,
    held: actSet,
    heldCodes: codeSet,
    justPressedCodes: codeSet,
    anyKeyJustPressed: actSet.size > 0 || codeSet.size > 0,
    has: (a) => actSet.has(a),
    isHeld: (a) => actSet.has(a),
    isCodeHeld: (c) => codeSet.has(c),
    wasCodeJustPressed: (c) => codeSet.has(c),
  };
}

function makeSilentAudio(): AquariumAudioEvents & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    playBubbleBlip: () => calls.push('bubble'),
    playFeedPlip: () => calls.push('feed'),
    playCoinJingle: () => calls.push('coin'),
    playHungryTune: () => calls.push('hungry'),
    playTapThump: () => calls.push('tap'),
    playPurchaseBeep: () => calls.push('buy'),
    playCleanSweep: () => calls.push('clean'),
    playMenuMove: () => calls.push('move'),
    playMenuSelect: () => calls.push('select'),
    playBlocked: () => calls.push('blocked'),
  };
}

test('CP437 self-check passes with zero warnings and all sprite glyphs exist in DOS_FONT_8X16', () => {
  const warnings = runCp437SelfCheck(true);
  assert.deepEqual(warnings, []);
  assert.equal(ASCII_AQUARIUM_TITLE, 'ASCII AQUARIUM');
  assert.equal(VGA16_PALETTE.length, 16);

  // Verify every sprite glyph is in CP437, exists in DOS_FONT_8X16, and matches dimensions/masks
  for (const sp of Object.values(SPECIES_DEFS)) {
    for (const f of [...sp.framesRight, ...sp.framesLeft]) {
      assert.equal(f.rows.length, sp.height, `${sp.id} height mismatch`);
      assert.equal(f.mask.length, f.rows.length, `${sp.id} mask row count mismatch`);
      for (let r = 0; r < f.rows.length; r++) {
        assert.equal(f.rows[r]!.length, sp.width, `${sp.id} row ${r} width mismatch`);
        assert.equal(f.mask[r]!.length, f.rows[r]!.length, `${sp.id} mask row ${r} length mismatch`);
      }
    }
    const allFrames = [
      ...sp.framesRight,
      ...sp.framesLeft,
      ...(sp.fryRight ?? []),
      ...(sp.fryLeft ?? []),
      ...(sp.puffedRight ?? []),
      ...(sp.puffedLeft ?? []),
    ];
    for (const f of allFrames) {
      assert.equal(f.mask.length, f.rows.length, `${sp.id} variant mask row count mismatch`);
      for (let r = 0; r < f.rows.length; r++) {
        assert.equal(f.mask[r]!.length, f.rows[r]!.length, `${sp.id} variant mask length mismatch`);
        for (const ch of f.rows[r]!) {
          assert.ok(CP437_CHAR_SET.has(ch), `Char ${ch} must be CP437`);
          assert.ok(DOS_FONT_8X16[ch], `Char ${ch} missing from DOS_FONT_8X16`);
        }
      }
    }
  }
  for (const dec of Object.values(DECORATION_DEFS)) {
    for (const f of dec.frames) {
      assert.equal(f.rows.length, dec.height, `${dec.id} height mismatch`);
      assert.equal(f.mask.length, f.rows.length, `${dec.id} mask row count mismatch`);
      for (let r = 0; r < f.rows.length; r++) {
        assert.equal(f.rows[r]!.length, dec.width, `${dec.id} row ${r} width mismatch`);
        assert.equal(f.mask[r]!.length, f.rows[r]!.length, `${dec.id} mask row ${r} length mismatch`);
        for (const ch of f.rows[r]!) {
          assert.ok(CP437_CHAR_SET.has(ch), `Char ${ch} must be CP437`);
          assert.ok(DOS_FONT_8X16[ch], `Char ${ch} missing from DOS_FONT_8X16`);
        }
      }
    }
  }
});

test('Bios 18.2Hz tick advances creatures cleanly on integer cells and tap puffs pufferfish', () => {
  clearAquariumSave();
  const audio = makeSilentAudio();
  const core = new AquariumCore(audio, () => new Date(2026, 5, 1, 14, 0, 0).getTime());

  // Finish setup -> tank
  core.setupFocus = 'start';
  core.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(core.screen, 'tank');
  assert.equal(core.save.fish.length, 2);
  assert.equal(core.save.coins, 100);

  // Add a pufferfish and tap glass
  core.save.fish.push({
    ...core.save.fish[0]!,
    id: 'puff_1',
    species: 'pufferfish',
    name: 'PUFFY',
    x: 20,
    y: 10,
  });

  core.update(makeInput([], ['KeyT']), 0.016);
  assert.ok(audio.calls.includes('tap'));
  const puff = core.save.fish.find((f) => f.species === 'pufferfish')!;
  assert.ok(puff.puffedTicks > 0);
  assert.ok(puff.scaredTicks > 0);

  // Advance ~2 seconds at 18.2 Hz
  for (let i = 0; i < 40; i++) {
    core.update(makeInput(), 0.055);
  }
  assert.ok(core.biosTick >= 35);
  for (const f of core.save.fish) {
    assert.equal(f.x, Math.floor(f.x));
    assert.equal(f.y, Math.floor(f.y));
  }
});

test('Real-time care rules: feeding reward, overfeeding penalty, sickness, Normal death vs Peaceful safety', () => {
  const t0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
  const save = createStarterSave('REEF LAB', 'normal', t0);
  assert.equal(save.coins, 100);

  // Feed when 15h since last meal -> earns coins, resets hunger
  clearAquariumSave();
  let fakeNow = t0;
  const audio = makeSilentAudio();
  const core = new AquariumCore(audio, () => fakeNow);
  core.save = save;
  core.screen = 'tank';

  core.update(makeInput([], ['KeyF']), 0.016);
  assert.ok(core.save.coins > 100, 'Feeding hungry fish should award coins');
  assert.equal(core.save.fish[0]!.hungerHours, 0);

  // Feed immediately again (< 12h) -> overfeeding penalty (no coins, dirtiness up)
  const coinsAfterMeal = core.save.coins;
  const dirtBefore = core.save.dirtiness;
  core.update(makeInput([], ['KeyF']), 0.016);
  assert.equal(core.save.coins, coinsAfterMeal);
  assert.ok(core.save.dirtiness > dirtBefore);

  // Advance 52 hours -> hungry & sick
  fakeNow += 52 * 3_600_000;
  const away52 = simulateElapsedTime(core.save, fakeNow);
  assert.ok(away52);
  assert.equal(away52.becameHungry, true);
  assert.ok(away52.becameSickCount > 0);
  assert.ok(core.save.fish.every((f) => f.sick));

  // Peaceful mode protects fish even after 200h
  const peacefulSave = createStarterSave('SAFE TANK', 'peaceful', t0);
  simulateElapsedTime(peacefulSave, t0 + 200 * 3_600_000);
  assert.equal(peacefulSave.fish.length, 2);
  assert.ok(peacefulSave.fish[0]!.health >= 15);

  // Normal mode causes death & tombstone after ~7 days (168h) neglect
  const normalSave = createStarterSave('HARD TANK', 'normal', t0);
  const awayDead = simulateElapsedTime(normalSave, t0 + 180 * 3_600_000);
  assert.ok(awayDead);
  assert.equal(awayDead.diedNames.length, 2);
  assert.equal(normalSave.fish.length, 0);
  assert.equal(normalSave.tombstones.length, 2);
});

test('Shop, placement, night dark lighting, save export/import, and 640x400 VGA output work end-to-end', () => {
  clearAquariumSave();
  const mod = new AsciiAquariumGame();
  const retroAudio = new RetroAudio();
  retroAudio.enabled = false;
  let exited = false;
  mod.init({
    audio: retroAudio,
    requestExitToLauncher: () => {
      exited = true;
    },
  });

  // Switch into tank directly at night (22:30)
  const nightMs = new Date(2026, 5, 1, 22, 30, 0).getTime();
  mod.core.nowProvider = () => nightMs;
  mod.core.setupFocus = 'start';
  mod.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(mod.core.screen, 'tank');
  assert.equal(mod.core.isLampOn(nightMs), false);

  // Render framebuffer & grid at night (lamp off)
  const grid = new CharGrid(80, 25);
  mod.render(grid);
  const fbNight = mod.getFramebuffer();
  assert.equal(fbNight.width, VGA_FB_WIDTH_640);
  assert.equal(fbNight.height, VGA_FB_HEIGHT_400);
  assert.equal(fbNight.crispPixels, true);
  assert.ok(grid.cells.map((c) => c.char).join('').includes(AQUARIUM_CONFIG.defaultTankName));
  assert.ok(grid.cells.map((c) => c.char).join('').includes('LMP:OFF'));

  // Toggle lamp ON via L
  mod.update(makeInput([], ['KeyL']), 0.016);
  assert.equal(mod.core.isLampOn(nightMs), true);

  // Open Shop, buy a Guppy (25 coins), then verify Export/Import save roundtrip
  mod.update(makeInput([], ['KeyS']), 0.016);
  assert.equal(mod.core.screen, 'shop');
  mod.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(mod.core.save.fish.length, 3);
  assert.equal(mod.core.save.coins, 75);

  const exportCode = encodeSaveExportCode(mod.core.save);
  assert.match(exportCode, /^[A-Z0-9]+$/);
  const restored = decodeSaveExportCode(exportCode);
  assert.ok(restored);
  assert.equal(restored.fish.length, 3);
  assert.equal(restored.coins, 75);

  // Esc from shop returns to tank; Esc from tank opens Menu; selecting Exit leaves cleanly
  assert.equal(mod.onEscapePressed(), true);
  assert.equal(mod.core.screen, 'tank');
  assert.equal(mod.onEscapePressed(), true);
  assert.equal(mod.core.screen, 'menu');
  mod.core.menuIdx = 6;
  mod.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(exited, true);
  mod.exit();
});
