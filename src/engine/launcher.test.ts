import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from './audio';
import type { GameContext, GameModule } from './gameInterface';
import { CharGrid } from './grid';
import type { InputAction, InputState } from './input';
import { DosLauncher } from './launcher';

function makeInput(...actions: InputAction[]): InputState {
  const set = new Set<InputAction>(actions);
  const emptyCodes = new Set<string>();
  return {
    justPressed: set,
    held: set,
    heldCodes: emptyCodes,
    justPressedCodes: emptyCodes,
    anyKeyJustPressed: actions.length > 0,
    has: (a) => set.has(a),
    isHeld: (a) => set.has(a),
    isCodeHeld: () => false,
    wasCodeJustPressed: () => false,
  };
}

function makeMockGame(id: string, available: boolean): GameModule & { exited: boolean; inited: boolean } {
  const mod = {
    id,
    title: id.toUpperCase(),
    subtitle: 'TEST',
    available,
    inited: false,
    exited: false,
    init(_ctx: GameContext) {
      mod.inited = true;
    },
    update() {},
    render(grid: CharGrid) {
      grid.text(0, 0, id, 'bright');
    },
    exit() {
      mod.exited = true;
    },
  };
  return mod;
}

test('DosLauncher starts in standby, boots on key press, skips on confirm, shows SND: ON/MUTED, and exits on Esc', () => {
  const audio = new RetroAudio();
  audio.enabled = true;
  const g1 = makeMockGame('crypt', true);
  const g2 = makeMockGame('soon', false);
  const grid = new CharGrid();

  const launcher = new DosLauncher([g1, g2], audio);
  assert.equal(launcher.mode, 'standby');

  launcher.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('PRESS ANY KEY TO POWER ON'));

  // Any key powers on into boot sequence
  launcher.update(makeInput('up'), 0.016);
  assert.equal(launcher.mode, 'boot');

  // Press Enter to skip boot
  launcher.update(makeInput('confirm'), 0.016);
  assert.equal(launcher.mode, 'launcher');

  // Launcher footer displays SND: ON and switches to SND: MUTED on M
  launcher.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('SND: ON'));

  launcher.update(makeInput('toggleMute'), 0.016);
  launcher.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('SND: MUTED'));

  launcher.update(makeInput('toggleMute'), 0.016);
  launcher.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('SND: ON'));

  // Try selecting unavailable slot 2
  launcher.update(makeInput('down'), 0.016);
  assert.equal(launcher.selectedIndex, 1);
  launcher.update(makeInput('confirm'), 0.016);
  assert.equal(launcher.mode, 'launcher');
  assert.equal(g2.inited, false);

  // Move back up and launch game 1
  launcher.update(makeInput('up'), 0.016);
  assert.equal(launcher.selectedIndex, 0);
  launcher.update(makeInput('confirm'), 0.016);
  assert.equal(launcher.mode, 'game');
  assert.equal(g1.inited, true);

  // Esc returns to launcher
  launcher.update(makeInput('cancel'), 0.016);
  assert.equal(launcher.mode, 'launcher');
  assert.equal(g1.exited, true);
});

test('DosLauncher autostart jumps straight into first available game', () => {
  const audio = new RetroAudio();
  audio.enabled = false;
  const g1 = makeMockGame('crypt', true);
  const launcher = new DosLauncher([g1], audio, {}, true);
  assert.equal(launcher.mode, 'game');
  assert.equal(g1.inited, true);
});
