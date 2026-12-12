import test from 'node:test';
import assert from 'node:assert/strict';
import { CharGrid } from './grid';

test('CharGrid initializes 80x25 cells and writes text cleanly', () => {
  const grid = new CharGrid();
  assert.equal(grid.cols, 80);
  assert.equal(grid.rows, 25);
  assert.equal(grid.cells.length, 2000);

  grid.text(2, 1, 'HELLO', 'bright');
  assert.equal(grid.get(2, 1)?.char, 'H');
  assert.equal(grid.get(6, 1)?.char, 'O');
  assert.equal(grid.get(2, 1)?.color, 'bright');

  // Out-of-bounds writes safely clip
  grid.put(-1, 0, 'X');
  grid.put(80, 0, 'X');
  assert.equal(grid.get(79, 0)?.char, ' ');
});

test('CharGrid box draws corners, edges, and optional title', () => {
  const grid = new CharGrid();
  grid.box(0, 0, 10, 4, { color: 'normal', double: true, title: 'TEST' });
  assert.equal(grid.get(0, 0)?.char, '╔');
  assert.equal(grid.get(9, 0)?.char, '╗');
  assert.equal(grid.get(0, 3)?.char, '╚');
  assert.equal(grid.get(9, 3)?.char, '╝');
  assert.equal(grid.get(3, 0)?.char, 'T');
});

test('CharGrid flash triggers and decays to zero', () => {
  const grid = new CharGrid();
  grid.triggerFlash(0.8);
  assert.equal(grid.flashIntensity, 0.8);
  grid.decayFlash(0.5);
  assert.equal(grid.flashIntensity, 0);
});
