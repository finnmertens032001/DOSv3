import assert from 'node:assert/strict';
import test from 'node:test';
import { RetroAudio } from '../../engine/audio';
import { vgaColorLuminance } from '../../engine/cp437Fonts';
import type { InputAction, InputState } from '../../engine/input';
import { DosLauncher } from '../../engine/launcher';
import { TEXT_MODES, TextCellBuffer, TextModeManager } from '../../engine/textMode';
import { LastSectorGame } from './game';
import { findWalkPath } from './hotspots';
import { InventoryController } from './inventory';
import { PICTOGRAMS } from './pictograms';
import { createPuzzleModule } from './puzzles/puzzleModal';
import { RotatePipesPuzzle } from './puzzles/rotatePipes';
import { TimingCrossingPuzzle } from './puzzles/timingCrossing';
import { createDefaultSave } from './saveSystem';
import { createLastSectorRegistry } from './scenes';

function makeInput(
  justPressed: InputAction[] = [],
  justPressedCodes: string[] = [],
  heldCodes: string[] = []
): InputState {
  const jp = new Set<InputAction>(justPressed);
  const jpc = new Set<string>(justPressedCodes);
  const hc = new Set<string>(heldCodes);
  return {
    justPressed: jp,
    held: new Set<InputAction>(),
    heldCodes: hc,
    justPressedCodes: jpc,
    anyKeyJustPressed: jp.size > 0 || jpc.size > 0,
    has: (a) => jp.has(a),
    isHeld: () => false,
    isCodeHeld: (c) => hc.has(c),
    wasCodeJustPressed: (c) => jpc.has(c),
  };
}

test('TextModeManager supports all 4 DOS/VESA modes and triggers mode-change callback', () => {
  let changes = 0;
  const mgr = new TextModeManager(() => {
    changes++;
  });
  assert.equal(mgr.getCurrentMode().id, '80x25');

  const m132x50 = mgr.requestTextMode(132, 50, 'vga8x8');
  assert.equal(m132x50.changed, true);
  assert.equal(m132x50.mode.width, 1056);
  assert.equal(m132x50.mode.height, 400);
  assert.equal(m132x50.mode.hSyncKhz, 31.5);
  assert.equal(m132x50.mode.vSyncHz, 70.0);

  const m80x50 = mgr.requestTextMode(80, 50, 'vga8x8');
  assert.equal(m80x50.mode.width, 640);
  assert.equal(m80x50.mode.height, 400);

  const m132x25 = mgr.requestTextMode(132, 25, 'vga8x16');
  assert.equal(m132x25.mode.width, 1056);
  assert.equal(m132x25.mode.height, 400);

  const m80x25 = mgr.requestTextMode(80, 25, 'vga9x16');
  assert.equal(m80x25.mode.width, 720);
  assert.equal(m80x25.mode.height, 400);
  assert.equal(changes, 4);

  const buf = new TextCellBuffer(TEXT_MODES['132x50']);
  buf.text(2, 2, 'NIB', 14, 0);
  const fb = buf.toFramebuffer(false);
  assert.equal(fb.width, 1056);
  assert.equal(fb.height, 400);
  assert.equal(fb.crispPixels, true);
  assert.ok(vgaColorLuminance(15) > vgaColorLuminance(7));
  assert.ok(vgaColorLuminance(14) > vgaColorLuminance(1));
});

test('All Last Sector scenes validate cleanly and contain zero shade glyphs (░▒▓)', () => {
  const registry = createLastSectorRegistry();
  const res = registry.validateAll();
  assert.deepEqual(res.errors, []);
  assert.equal(res.valid, true);

  const shadeRegex = /[░▒▓]/;
  for (const scene of registry.getAll()) {
    for (const row of scene.layers.bg.chars) assert.equal(shadeRegex.test(row), false, `${scene.id} bg`);
    for (const row of scene.layers.mid.chars) assert.equal(shadeRegex.test(row), false, `${scene.id} mid`);
    for (const row of scene.layers.fg.chars) assert.equal(shadeRegex.test(row), false, `${scene.id} fg`);
    for (const obj of scene.objects) {
      for (const st of Object.values(obj.states)) {
        for (const f of st.frames) {
          for (const line of f.chars) {
            assert.equal(shadeRegex.test(line), false, `${scene.id} obj ${obj.id}`);
          }
        }
      }
    }
  }
  for (const p of Object.values(PICTOGRAMS)) {
    for (const row of p.rows) {
      assert.equal(shadeRegex.test(row), false, `pictogram ${p.id}`);
    }
  }
});

test('BFS walk pathfinding, inventory combine table, and wrong-combo cross_x', () => {
  const registry = createLastSectorRegistry();
  const s1 = registry.get('01_power_supply')!;
  const path = findWalkPath(s1, { x: 14, y: 30 }, { x: 118, y: 30 });
  assert.ok(path.length > 50);
  assert.deepEqual(path[path.length - 1], { x: 118, y: 30 });

  const inv = new InventoryController();
  const save = createDefaultSave();
  inv.addItem(save, 'copper_wire');
  inv.addItem(save, 'magnet_core');
  inv.addItem(save, 'fuse_good');

  // Select copper_wire (0), mismatch with fuse_good (2)
  assert.equal(inv.activateSlot(save, 0, 10, 10), 'selected');
  assert.equal(inv.activateSlot(save, 2, 10, 10), 'mismatch');
  assert.ok(inv.activeBubble?.pictograms.includes('cross_x'));

  // Combine copper_wire (0) + magnet_core (1) -> mag_hook
  assert.equal(inv.activateSlot(save, 0, 10, 10), 'selected');
  assert.equal(inv.activateSlot(save, 1, 10, 10), 'combined');
  assert.equal(save.inventory.includes('mag_hook'), true);
});

test('All 7 puzzle modules solve deterministically', () => {
  const registry = createLastSectorRegistry();
  const save = createDefaultSave();

  // 1. RotatePipes (Scene 1)
  const psPipes = new RotatePipesPuzzle();
  psPipes.init(registry.get('01_power_supply')!.puzzleConfig!);
  assert.equal(psPipes.isSolved(), false);
  psPipes.rotateCell(1, 0);
  psPipes.rotateCell(1, 0);
  psPipes.rotateCell(1, 0);
  psPipes.rotateCell(2, 0);
  psPipes.rotateCell(2, 0);
  psPipes.rotateCell(2, 1);
  psPipes.rotateCell(2, 2);
  psPipes.rotateCell(2, 2);
  psPipes.rotateCell(3, 2);
  assert.equal(psPipes.isSolved(), true);

  // 2. TimingCrossing (Scene 2 — requires cf_fan_jammed flag on lane 0)
  const audio = new RetroAudio();
  const timing = new TimingCrossingPuzzle();
  timing.init(registry.get('02_cooling_fan_forest')!.puzzleConfig!);
  timing.stepForward(audio, save);
  assert.equal(timing.isSolved(), false);
  save.flags['cf_fan_jammed'] = true;
  assert.equal(timing.isLaneSafeAtTick(0, 0, save), true);

  // 3. PatternMatch (Scene 4)
  const patCfg = registry.get('04_memory_banks')!.puzzleConfig!;
  assert.equal(patCfg.type, 'patternMatch');
  const pat = createPuzzleModule(patCfg);
  pat.init(patCfg, save);
  assert.equal(pat.isSolved(), false);
  // Target: [2,1,3,0,2], Initial: [0,1,1,2,0]
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  pat.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  assert.equal(pat.isSolved(), true);

  // 4. SlidingSort (Scene 5)
  const slideCfg = registry.get('05_the_cache')!.puzzleConfig!;
  const slide = createPuzzleModule(slideCfg);
  slide.init(slideCfg, save);
  assert.equal(slide.isSolved(), false);
  // Board: ['#.#.#', 'EA.B.', '#.#.#'], goal E at (4,1)
  // Move A (1,1) right->(2,1) right? B is at (3,1), empty at (2,1) and (4,1):
  // Push B(3,1) right->(4,1) no goal is E at (4,1), so move A(1,1) up->(1,0), B(3,1) up->(3,0), then slide E right to (4,1)!
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // to A(1,1)
  slide.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // grab A
  slide.handleInput(makeInput(['up']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // A->(1,0)
  slide.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // release
  slide.handleInput(makeInput(['down']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // to B(3,1)
  slide.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // grab B
  slide.handleInput(makeInput(['up']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // B->(3,0)
  slide.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // release
  slide.handleInput(makeInput(['down']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['left']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['left']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['left']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // back to E(0,1)
  slide.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // grab E
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  slide.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  assert.equal(slide.isSolved(), true);

  // 5. GearTrain (Scene 6)
  const gearCfg = registry.get('06_disk_platter_sea')!.puzzleConfig!;
  const gear = createPuzzleModule(gearCfg);
  gear.init(gearCfg, save);
  assert.equal(gear.isSolved(), false);
  gear.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  gear.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  gear.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  assert.equal(gear.isSolved(), true);

  // 6. SequenceLock (Scene 7): rounds [0, 2] then [0, 2, 1, 3]
  const seqCfg = registry.get('07_keyboard_buffer')!.puzzleConfig!;
  const seq = createPuzzleModule(seqCfg);
  seq.init(seqCfg, save);
  assert.equal(seq.isSolved(), false);
  for (let i = 0; i < 12; i++) seq.update(0.25, audio, save); // show round 1
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 0
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save);
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 2
  for (let i = 0; i < 20; i++) seq.update(0.25, audio, save); // pause + show round 2
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 3
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 0
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 0
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 1
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 2
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 2
  seq.handleInput(makeInput(['left']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 1
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 1
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 2
  seq.handleInput(makeInput(['right']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 3
  seq.handleInput(makeInput(['confirm']), null, { x: 0, y: 0, w: 72, h: 24 }, audio, save); // 3
  assert.equal(seq.isSolved(), true);

  // 7. DarkRadius (Scene 9): beacons at (8,2) and (18,8)
  const darkCfg = registry.get('09_video_cable_tunnel')!.puzzleConfig!;
  const dark = createPuzzleModule(darkCfg);
  dark.init(darkCfg, save);
  assert.equal(dark.isSolved(), false);
  dark.handleInput(makeInput(), { col: 10, row: 4 }, { x: 0, y: 0, w: 28, h: 15 }, audio, save);
  dark.handleInput(makeInput(), { col: 20, row: 10 }, { x: 0, y: 0, w: 28, h: 15 }, audio, save);
  assert.equal(dark.isSolved(), true);

  // Also verify Scene 3 RotatePipes dual-drain puzzle solves
  const mbPipes = new RotatePipesPuzzle();
  mbPipes.init(registry.get('03_motherboard_traces')!.puzzleConfig!);
  assert.equal(mbPipes.isSolved(), false);
  mbPipes.rotateCell(1, 0);
  mbPipes.rotateCell(2, 0);
  mbPipes.rotateCell(2, 0);
  mbPipes.rotateCell(3, 0);
  mbPipes.rotateCell(2, 1);
  mbPipes.rotateCell(2, 2);
  mbPipes.rotateCell(2, 2);
  mbPipes.rotateCell(3, 2);
  assert.equal(mbPipes.isSolved(), true);
});

test('LastSectorGame boots in 132x50, launches from launcher, and restores 80x25 on exit', () => {
  const modeMgr = new TextModeManager();
  const game = new LastSectorGame();
  const audio = new RetroAudio();

  const launcher = new DosLauncher([game], audio, {
    requestTextMode: (cols: number, rows: number, fontKey?: any) => modeMgr.requestTextMode(cols, rows, fontKey).mode,
  });

  launcher.skipBoot();
  assert.equal(modeMgr.getCurrentMode().id, '80x25');

  assert.equal(launcher.launchSelected(true), true);
  assert.equal(modeMgr.getCurrentMode().id, '132x50');

  // titleIdx starts on NEW GAME (1); press down once to select DISPLAY MODE (2)
  game.update(makeInput(['down']), 0.016);
  game.update(makeInput(['left']), 0.016);
  assert.equal(modeMgr.getCurrentMode().id, '80x25');
  game.update(makeInput(['right']), 0.016);
  assert.equal(modeMgr.getCurrentMode().id, '132x50');

  // Exit from title screen restores 80x25
  launcher.update(makeInput(['cancel']), 0.016);
  assert.equal(launcher.mode, 'launcher');
  assert.equal(modeMgr.getCurrentMode().id, '80x25');
});
