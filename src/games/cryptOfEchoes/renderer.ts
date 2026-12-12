import { CharGrid, type CellColor } from '../../engine/grid';
import type { Facing, MonsterDef } from './data';

/**
 * Pure dungeon state snapshot passed to the ASCII renderer.
 */
export interface DungeonRenderState {
  phase: 'explore' | 'combat' | 'victory' | 'gameover';
  floor: number;
  floorName: string;
  map: string[][];
  visited: boolean[][];
  player: {
    x: number;
    y: number;
    facing: Facing;
    hp: number;
    maxHp: number;
    atk: number;
    def: number;
    gold: number;
    potions: number;
    hasKey: boolean;
    keyName: string;
    weaponName: string;
    armorName: string;
    slainCount: number;
  };
  transition: {
    active: boolean;
    kind: 'forward' | 'back' | 'turnLeft' | 'turnRight' | 'strafeLeft' | 'strafeRight' | 'none';
    progress: number; // 0..1 over ~120ms
  };
  combat: {
    monster: MonsterDef;
    monsterHp: number;
    monsterMaxHp: number;
    selectedAction: number; // 0..3
    defending: boolean;
    hitShakeTimer: number;
    turnMessage: string;
  } | null;
  logs: string[];
  clock: number;
}

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

// Viewport dimensions inside the 80x25 grid
const VP_X = 1;
const VP_Y = 1;
const VP_W = 42;
const VP_H = 20;

const PANEL_X = 44;
const PANEL_W = 35;

/**
 * Depth step rectangles (inner opening [x0, y0, x1, y1] in viewport local coords)
 * Looking up to 4 cells ahead!
 */
const DEPTH_RECTS: Array<{ x0: number; y0: number; x1: number; y1: number; shade: string; color: CellColor }> = [
  { x0: 0, y0: 0, x1: 41, y1: 19, shade: '█', color: 'bright' },   // depth 0 (player's cell walls)
  { x0: 5, y0: 2, x1: 36, y1: 17, shade: '█', color: 'bright' },   // depth 1
  { x0: 10, y0: 4, x1: 31, y1: 15, shade: '▓', color: 'normal' },  // depth 2
  { x0: 14, y0: 6, x1: 27, y1: 13, shade: '▒', color: 'normal' },  // depth 3
  { x0: 17, y0: 8, x1: 24, y1: 11, shade: '░', color: 'dim' },     // depth 4
  { x0: 19, y0: 9, x1: 22, y1: 10, shade: ':', color: 'dim' },     // far horizon
];

function tileAt(map: string[][], x: number, y: number): string {
  if (y < 0 || y >= map.length || x < 0 || x >= map[0].length) return '#';
  return map[y][x];
}

function isBlockingTile(ch: string): boolean {
  return ch === '#' || ch === 'D';
}

/**
 * Renders Crypt of Echoes onto the 80x25 CharGrid.
 */
export function renderDungeon(grid: CharGrid, state: DungeonRenderState): void {
  grid.clear();

  // Outer header bar
  const titleBar = ` CRYPT OF ECHOES ─ FL.${state.floor}: ${state.floorName} `;
  grid.text(1, 0, titleBar, 'bright');
  grid.text(56, 0, '[ESC] EXIT TO DOS', 'dim');

  if (state.phase === 'victory' || state.phase === 'gameover') {
    renderEndScreen(grid, state);
    return;
  }

  // Main viewport frame
  grid.box(VP_X, VP_Y, VP_W, VP_H + 2, {
    color: 'normal',
    title: state.combat ? `ENCOUNTER: ${state.combat.monster.name}` : 'CORRIDOR VIEW',
    titleColor: 'bright',
  });

  if (state.phase === 'combat' && state.combat) {
    renderCombatViewport(grid, state);
  } else {
    renderFirstPersonCorridor(grid, state);
  }

  // Right panel: Minimap + Stats + Message Log
  renderRightPanel(grid, state);

  // Bottom controls line
  if (state.phase === 'combat') {
    grid.text(
      2,
      23,
      '[UP/DN or 1-4] CHOOSE ACTION   [ENTER] EXECUTE   [ESC] QUIT TO DOS',
      'dim'
    );
  } else {
    grid.text(
      2,
      23,
      '[W/UP] FWD  [S/DN] BACK  [A/D] TURN  [Q/E] STRAFE  [1] POTION  [ESC] DOS',
      'dim'
    );
  }
}

function renderFirstPersonCorridor(grid: CharGrid, state: DungeonRenderState): void {
  const vx = VP_X + 1;
  const vy = VP_Y + 1;
  const vw = VP_W - 2; // 40
  const vh = VP_H;     // 20

  // Subtle torchlight flicker shifts shading slightly
  const flickerPulse = Math.sin(state.clock * 7.3) * 0.5 + Math.sin(state.clock * 13.7) * 0.5;
  const torchBright: CellColor = flickerPulse > 0.35 ? 'bright' : 'normal';
  const torchMid: CellColor = flickerPulse < -0.45 ? 'dim' : 'normal';

  // Smooth ~120ms transition horizontal/vertical subtle offset
  let panX = 0;
  let bobY = 0;
  if (state.transition.active) {
    const t = 1 - state.transition.progress;
    if (state.transition.kind === 'turnLeft') panX = Math.round(t * 4);
    else if (state.transition.kind === 'turnRight') panX = -Math.round(t * 4);
    else if (state.transition.kind === 'strafeLeft') panX = Math.round(t * 2);
    else if (state.transition.kind === 'strafeRight') panX = -Math.round(t * 2);
    else if (state.transition.kind === 'forward' || state.transition.kind === 'back') {
      bobY = Math.round(Math.sin(state.transition.progress * Math.PI) * 1);
    }
  }

  const putVP = (lx: number, ly: number, ch: string, col: CellColor): void => {
    const px = lx + panX;
    const py = ly + bobY;
    if (px < 0 || px >= vw || py < 0 || py >= vh) return;
    grid.put(vx + px, vy + py, ch, col);
  };

  const f = state.player.facing;
  const fx = DX[f];
  const fy = DY[f];
  const lxDir = DX[(f + 3) % 4];
  const lyDir = DY[(f + 3) % 4];
  const rxDir = DX[(f + 1) % 4];
  const ryDir = DY[(f + 1) % 4];

  // Clear viewport interior with faint floor dots & ceiling depth markers
  for (let y = 0; y < vh; y++) {
    for (let x = 0; x < vw; x++) {
      if (y > 11 && (x + y) % 5 === 0) {
        putVP(x, y, '.', 'dim');
      } else if (y < 7 && (x + y) % 7 === 0) {
        putVP(x, y, '·', 'dim');
      }
    }
  }

  // Find max visible depth (up to 4 cells ahead)
  let maxDepth = 4;
  for (let d = 1; d <= 4; d++) {
    const tx = state.player.x + fx * d;
    const ty = state.player.y + fy * d;
    const cell = tileAt(state.map, tx, ty);
    if (isBlockingTile(cell)) {
      maxDepth = d;
      break;
    }
  }

  // Draw from farthest visible depth back to depth 0 (painter's order)
  for (let d = maxDepth; d >= 0; d--) {
    const cx = state.player.x + fx * d;
    const cy = state.player.y + fy * d;
    const frontTile = tileAt(state.map, cx, cy);

    const outer = DEPTH_RECTS[d];
    const inner = DEPTH_RECTS[d + 1];
    const wallShade =
      d === 0 ? '▓' : d === 1 ? '▓' : d === 2 ? '▒' : d === 3 ? '░' : ':';
    const wallCol: CellColor =
      d === 0 ? torchBright : d === 1 ? torchBright : d === 2 ? torchMid : d === 3 ? 'normal' : 'dim';

    // If this cell ahead is a blocking wall or locked door (and d > 0)
    if (d > 0 && isBlockingTile(frontTile)) {
      for (let y = outer.y0; y <= outer.y1; y++) {
        for (let x = outer.x0; x <= outer.x1; x++) {
          const isBorder =
            x === outer.x0 || x === outer.x1 || y === outer.y0 || y === outer.y1;
          putVP(x, y, isBorder && d <= 2 ? '▓' : wallShade, wallCol);
        }
      }

      // Draw framed door if tile is 'D'
      if (frontTile === 'D') {
        const doorW = Math.max(4, Math.floor((outer.x1 - outer.x0) * 0.48));
        const doorH = Math.max(4, Math.floor((outer.y1 - outer.y0) * 0.72));
        const dx0 = Math.floor((outer.x0 + outer.x1 - doorW) / 2);
        const dy0 = outer.y1 - doorH + 1;
        for (let y = dy0; y <= outer.y1; y++) {
          for (let x = dx0; x < dx0 + doorW; x++) {
            const top = y === dy0;
            const side = x === dx0 || x === dx0 + doorW - 1;
            const ch = top && side ? (x === dx0 ? '╔' : '╗') : top ? '═' : side ? '║' : '░';
            putVP(x, y, ch, 'bright');
          }
        }
        if (d <= 2 && doorW >= 6) {
          const lockLabel = state.player.hasKey ? 'OPEN' : 'LOCK';
          const lx = dx0 + Math.floor((doorW - lockLabel.length) / 2);
          const ly = dy0 + Math.floor(doorH / 2);
          for (let i = 0; i < lockLabel.length; i++) {
            putVP(lx + i, ly, lockLabel[i], 'inverseBright');
          }
        }
      }
      continue;
    }

    // Open corridor cell at depth d: draw left & right side walls (or side passage openings!)
    const leftTile = tileAt(state.map, cx + lxDir, cy + lyDir);
    const rightTile = tileAt(state.map, cx + rxDir, cy + ryDir);
    const leftBlocked = isBlockingTile(leftTile);
    const rightBlocked = isBlockingTile(rightTile);

    // Left wall perspective slice
    for (let x = outer.x0; x < inner.x0; x++) {
      const t = (x - outer.x0) / Math.max(1, inner.x0 - outer.x0);
      const topY = Math.round(outer.y0 + t * (inner.y0 - outer.y0));
      const botY = Math.round(outer.y1 - t * (outer.y1 - inner.y1));

      if (leftBlocked) {
        for (let y = topY; y <= botY; y++) {
          const edge = y === topY || y === botY;
          const ch = edge ? (y === topY ? '\\' : '/') : wallShade;
          putVP(x, y, ch, wallCol);
        }
      } else {
        // Side passage gap: flat recessed ceiling/floor wall edges
        for (let y = inner.y0; y <= inner.y1; y++) {
          const isGapEdge = y === inner.y0 || y === inner.y1;
          const isBackPillar = x === inner.x0 - 1;
          if (isGapEdge) {
            putVP(x, y, '─', wallCol);
          } else if (isBackPillar) {
            putVP(x, y, '│', wallCol);
          } else {
            putVP(x, y, ' ', 'dim');
          }
        }
      }
    }

    // Right wall perspective slice
    for (let x = inner.x1 + 1; x <= outer.x1; x++) {
      const t = (outer.x1 - x) / Math.max(1, outer.x1 - inner.x1);
      const topY = Math.round(outer.y0 + t * (inner.y0 - outer.y0));
      const botY = Math.round(outer.y1 - t * (outer.y1 - inner.y1));

      if (rightBlocked) {
        for (let y = topY; y <= botY; y++) {
          const edge = y === topY || y === botY;
          const ch = edge ? (y === topY ? '/' : '\\') : wallShade;
          putVP(x, y, ch, wallCol);
        }
      } else {
        // Open right side passage
        for (let y = inner.y0; y <= inner.y1; y++) {
          const isGapEdge = y === inner.y0 || y === inner.y1;
          const isBackPillar = x === inner.x1 + 1;
          if (isGapEdge) {
            putVP(x, y, '─', wallCol);
          } else if (isBackPillar) {
            putVP(x, y, '│', wallCol);
          } else {
            putVP(x, y, ' ', 'dim');
          }
        }
      }
    }

    // Draw visible objects on floor inside open corridor (keys, chests, stairs, monsters, events)
    if (d > 0) {
      drawCorridorProp(putVP, frontTile, d, inner, outer, state.clock);
    }
  }

  // Far vanishing horizon if maxDepth === 4 and cell 4 was open
  const endTile = tileAt(state.map, state.player.x + fx * 4, state.player.y + fy * 4);
  if (!isBlockingTile(endTile)) {
    const far = DEPTH_RECTS[5];
    for (let y = far.y0; y <= far.y1; y++) {
      for (let x = far.x0; x <= far.x1; x++) {
        putVP(x, y, (x + y) % 2 === 0 ? ':' : '.', 'dim');
      }
    }
  }
}

function drawCorridorProp(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  tile: string,
  depth: number,
  inner: { x0: number; y0: number; x1: number; y1: number },
  outer: { x0: number; y0: number; x1: number; y1: number },
  clock: number
): void {
  const cx = Math.floor((inner.x0 + inner.x1) / 2);
  const floorY = outer.y1 - 1;
  const glint = Math.floor(clock * 3.5) % 2 === 0;

  if (tile === 'S') {
    // Distinct stepped stairs / crown altar pattern
    const steps = depth <= 2 ? 4 : 2;
    const widthBase = depth === 1 ? 12 : depth === 2 ? 8 : 5;
    for (let s = 0; s < steps; s++) {
      const w = widthBase - s * 2;
      const sx = cx - Math.floor(w / 2);
      const sy = floorY - s;
      for (let i = 0; i < w; i++) {
        putVP(sx + i, sy, s % 2 === 0 ? '═' : '─', glint ? 'bright' : 'normal');
      }
    }
    if (depth <= 2) {
      const tag = 'STAIRS';
      for (let i = 0; i < tag.length; i++) {
        putVP(cx - 3 + i, floorY - steps - 1, tag[i], 'bright');
      }
    }
  } else if (tile === 'K') {
    const label = depth <= 2 ? '[KEY]' : '*';
    const sx = cx - Math.floor(label.length / 2);
    for (let i = 0; i < label.length; i++) {
      putVP(sx + i, floorY - 1, label[i], glint ? 'bright' : 'normal');
    }
  } else if (tile === 'C') {
    if (depth <= 2) {
      const w = depth === 1 ? 7 : 5;
      const sx = cx - Math.floor(w / 2);
      for (let i = 0; i < w; i++) {
        putVP(sx + i, floorY - 2, i === 0 ? '┌' : i === w - 1 ? '┐' : '─', 'bright');
        putVP(sx + i, floorY - 1, i === 0 || i === w - 1 ? '│' : '▄', 'bright');
      }
    } else {
      putVP(cx, floorY - 1, '■', 'normal');
    }
  } else if (tile === 'E') {
    putVP(cx, floorY - 2, '*', glint ? 'bright' : 'normal');
    putVP(cx, floorY - 1, '┴', 'normal');
  } else if (tile === '1' || tile === '2' || tile === '3' || tile === 'B') {
    // Distant monster silhouette in corridor
    const sym = tile === 'B' ? 'Ψ' : tile === '3' ? 'G' : tile === '2' ? 'S' : 'r';
    const midY = Math.floor((inner.y0 + inner.y1) / 2) + 1;
    if (depth <= 2) {
      putVP(cx - 1, midY - 1, '/', 'bright');
      putVP(cx, midY - 1, sym, 'bright');
      putVP(cx + 1, midY - 1, '\\', 'bright');
      putVP(cx - 1, midY, '|', 'normal');
      putVP(cx + 1, midY, '|', 'normal');
    } else {
      putVP(cx, midY, sym, 'normal');
    }
  }
}

function renderCombatViewport(grid: CharGrid, state: DungeonRenderState): void {
  const combat = state.combat;
  if (!combat) return;

  const vx = VP_X + 1;
  const vy = VP_Y + 1;
  const vw = VP_W - 2; // 40

  // Subtle hit shake on monster art
  const shakeX =
    combat.hitShakeTimer > 0 ? Math.round(Math.sin(combat.hitShakeTimer * 85) * 2) : 0;

  // Draw large ASCII monster art centered
  const art = combat.monster.art;
  const startY = vy + 2;
  for (let r = 0; r < art.length; r++) {
    const line = art[r];
    const xPos = vx + Math.floor((vw - line.length) / 2) + shakeX;
    grid.text(xPos, startY + r, line, combat.hitShakeTimer > 0 ? 'inverseBright' : 'bright');
  }

  // Enemy HP bar
  const hpY = vy + 13;
  const barW = 22;
  const ratio = Math.max(0, combat.monsterHp / Math.max(1, combat.monsterMaxHp));
  const filled = Math.round(ratio * barW);
  const hpBar = '█'.repeat(filled) + '░'.repeat(barW - filled);
  grid.textCentered(hpY, `${combat.monster.name}`, 'bright', vx, vw);
  grid.textCentered(
    hpY + 1,
    `HP [${hpBar}] ${combat.monsterHp}/${combat.monsterMaxHp}`,
    'normal',
    vx,
    vw
  );

  // Combat action menu (2x2 clean grid)
  const actions = ['1. ATTACK', '2. DEFEND', `3. POTION (${state.player.potions})`, '4. FLEE'];
  const menuY = vy + 16;
  grid.text(vx + 2, menuY - 1, '────────────────────────────────────', 'dim');
  actions.forEach((label, idx) => {
    const col = idx % 2 === 0 ? vx + 3 : vx + 21;
    const row = menuY + Math.floor(idx / 2) * 2;
    const selected = idx === combat.selectedAction;
    const text = selected ? `► ${label}` : `  ${label}`;
    grid.text(col, row, text.padEnd(16, ' '), selected ? 'inverseBright' : 'normal');
  });
}

function wrapLogLines(messages: string[], maxWidth: number, maxLines: number): string[] {
  const out: string[] = [];
  for (let m = Math.max(0, messages.length - 3); m < messages.length; m++) {
    const words = messages[m].split(' ');
    let line = '';
    for (const w of words) {
      if (line.length === 0) {
        line = w;
      } else if (line.length + 1 + w.length <= maxWidth) {
        line += ' ' + w;
      } else {
        out.push(line);
        line = w;
      }
    }
    if (line.length > 0) out.push(line);
  }
  return out.slice(-maxLines);
}

function renderRightPanel(grid: CharGrid, state: DungeonRenderState): void {
  // 1. Minimap with fog of war (top right: rows 1..14)
  grid.box(PANEL_X, 1, PANEL_W, 14, {
    color: 'normal',
    title: 'AUTOMAP',
    titleColor: 'bright',
  });

  const mapH = state.map.length;
  const mapW = state.map[0].length;
  const mapStartX = PANEL_X + Math.floor((PANEL_W - mapW * 2) / 2);
  const mapStartY = 2;
  const facingGlyph = ['▲', '►', '▼', '◄'][state.player.facing];

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const gx = mapStartX + x * 2;
      const gy = mapStartY + y;
      if (x === state.player.x && y === state.player.y) {
        grid.put(gx, gy, facingGlyph, 'inverseBright');
        grid.put(gx + 1, gy, ' ', 'normal');
        continue;
      }

      if (!state.visited[y][x]) {
        grid.put(gx, gy, '·', 'dim');
        continue;
      }

      const cell = state.map[y][x];
      let ch = ' ';
      let col: CellColor = 'normal';
      if (cell === '#') {
        ch = '▓';
        col = 'dim';
      } else if (cell === 'D') {
        ch = '╬';
        col = 'bright';
      } else if (cell === 'S') {
        ch = '≡';
        col = 'bright';
      } else if (cell === 'K') {
        ch = 'k';
        col = 'bright';
      } else if (cell === 'C') {
        ch = 'c';
        col = 'normal';
      } else if (cell === '1' || cell === '2' || cell === '3' || cell === 'B') {
        ch = cell === 'B' ? 'B' : '!';
        col = 'bright';
      } else {
        ch = '·';
        col = 'normal';
      }
      grid.put(gx, gy, ch, col);
    }
  }

  // Map legend line cleanly inside row 13 above bottom border (row 14)
  grid.text(PANEL_X + 2, 13, '▓WALL ╬DOOR ≡EXIT kKEY !FOE', 'dim');

  // 2. Stats box (rows 15..18)
  grid.box(PANEL_X, 15, PANEL_W, 4, {
    color: 'normal',
    title: 'STATUS',
    titleColor: 'bright',
  });

  const hpText = `HP:${String(state.player.hp).padStart(2, ' ')}/${String(state.player.maxHp).padEnd(2, ' ')}`;
  const atkDef = `ATK:${String(state.player.atk).padStart(2, ' ')} DEF:${String(state.player.def).padStart(2, ' ')}`;
  grid.text(PANEL_X + 2, 16, `${hpText}  ${atkDef}`, 'bright');

  const keyStr = state.player.hasKey ? 'YES' : 'NO ';
  grid.text(
    PANEL_X + 2,
    17,
    `GOLD:${String(state.player.gold).padStart(3, ' ')} POT:${state.player.potions} KEY:${keyStr}`,
    'normal'
  );

  // 3. Message log box (rows 19..22)
  grid.box(PANEL_X, 19, PANEL_W, 4, {
    color: 'normal',
    title: 'CHRONICLE',
    titleColor: 'bright',
  });
  const lines = wrapLogLines(state.logs, PANEL_W - 4, 2);
  lines.forEach((line, idx) => {
    grid.text(PANEL_X + 2, 20 + idx, line, idx === lines.length - 1 ? 'bright' : 'normal');
  });
}

function renderEndScreen(grid: CharGrid, state: DungeonRenderState): void {
  const isWin = state.phase === 'victory';
  grid.box(12, 4, 56, 16, {
    color: 'bright',
    double: true,
    title: isWin ? 'VICTORY' : 'FALLEN IN THE CRYPT',
    titleColor: 'bright',
  });

  if (isWin) {
    grid.textCentered(7, 'THE ECHO LICH CRUMBLES TO ANCIENT DUST', 'bright');
    grid.textCentered(9, 'You claim the Iron Crown and ascend from the crypt.', 'normal');
  } else {
    grid.textCentered(7, 'THE TORCH EXTINGUISHES IN THE DARK', 'bright');
    grid.textCentered(9, 'Another wanderer lost beneath the sunken stone.', 'normal');
  }

  grid.text(22, 12, `FLOOR REACHED  : ${state.floor} / 3`, 'normal');
  grid.text(22, 13, `FOES VANQUISHED: ${state.player.slainCount}`, 'normal');
  grid.text(22, 14, `GOLD RECOVERED : ${state.player.gold}`, 'normal');

  grid.textCentered(17, '[ENTER] NEW EXPEDITION    [ESC] DOS LAUNCHER', 'inverseBright');
}
