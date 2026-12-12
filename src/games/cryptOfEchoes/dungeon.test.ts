import test from 'node:test';
import assert from 'node:assert/strict';
import type { InputAction, InputState } from '../../engine/input';
import { CharGrid } from '../../engine/grid';
import { FLOORS, generateProceduralFloor } from './data';
import { CryptOfEchoesCore } from './game';
import { renderDungeon } from './renderer';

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

test('All handmade floors spawn player facing >= 3 clear corridor cells', () => {
  const dx = [0, 1, 0, -1];
  const dy = [-1, 0, 1, 0];

  for (const floor of FLOORS) {
    for (let step = 1; step <= 3; step++) {
      const tx = floor.spawn.x + dx[floor.spawn.facing] * step;
      const ty = floor.spawn.y + dy[floor.spawn.facing] * step;
      const ch = floor.layout[ty]?.[tx];
      assert.notEqual(ch, '#', `Floor ${floor.floor} blocked at step ${step}`);
      assert.notEqual(ch, 'D', `Floor ${floor.floor} door at step ${step}`);
    }
  }
});

test('Movement, turning, strafing, and wall blocking behave correctly', () => {
  const core = new CryptOfEchoesCore();
  assert.equal(core.floor, 1);
  assert.equal(core.player.x, 1);
  assert.equal(core.player.y, 4);
  assert.equal(core.player.facing, 0);

  // Step North into (1,3)
  core.update(makeInput('up'), 0.016);
  assert.equal(core.player.x, 1);
  assert.equal(core.player.y, 3);
  assert.equal(core.transition.active, true);

  // Turn West (left) -> facing 3 -> wall at (0,3) blocks forward movement
  core.update(makeInput('left'), 0.016);
  assert.equal(core.player.facing, 3);
  core.update(makeInput('up'), 0.016);
  assert.equal(core.player.x, 1);
  assert.equal(core.player.y, 3);
});

test('Key unlocks locked door and stairs advance floor', () => {
  const core = new CryptOfEchoesCore();
  // Door on Floor 1 is at (7,7), Stairs at (9,7)
  core.player.x = 6;
  core.player.y = 7;
  core.player.facing = 1; // East

  // Without key, door blocks
  core.update(makeInput('up'), 0.016);
  assert.equal(core.player.x, 6);
  assert.equal(core.map[7][7], 'D');

  // With key, door unlocks and player steps onto (7,7)
  core.player.hasKey = true;
  core.update(makeInput('up'), 0.016);
  assert.equal(core.player.x, 7);
  assert.equal(core.map[7][7], '.');
  assert.equal(core.player.hasKey, false);

  // Walk East to (9,7) Stairs -> advances to Floor 2
  core.update(makeInput('up'), 0.016);
  core.update(makeInput('up'), 0.016);
  assert.equal(core.floor, 2);
});

test('Combat encounter reduces monster HP, awards gold, and clears tile', () => {
  const core = new CryptOfEchoesCore();
  // Rat '1' on Floor 1 is at (4,1)
  core.player.x = 3;
  core.player.y = 1;
  core.player.facing = 1;

  core.update(makeInput('up'), 0.016);
  assert.equal(core.phase, 'combat');
  assert.equal(core.combat?.monster.id, 'rat');

  const startGold = core.player.gold;
  for (let i = 0; i < 6 && core.phase === 'combat'; i++) {
    core.update(makeInput('num1'), 0.016);
  }
  assert.equal(core.phase, 'explore');
  assert.equal(core.player.slainCount, 1);
  assert.ok(core.player.gold > startGold);
  assert.equal(core.map[1][4], '.');
});

test('Procedural floor generator creates valid 12x11 layout and renderer outputs cleanly', () => {
  const proc = generateProceduralFloor(4, 12345);
  assert.equal(proc.layout.length, 11);
  assert.equal(proc.layout[0].length, 12);
  assert.equal(proc.layout[9][7], 'D');
  assert.equal(proc.layout[9][9], 'S');

  const core = new CryptOfEchoesCore();
  const grid = new CharGrid();
  renderDungeon(grid, core.getRenderState());
  const header = grid.cells.slice(0, 40).map((c) => c.char).join('');
  assert.ok(header.includes('CRYPT OF ECHOES'));
});
