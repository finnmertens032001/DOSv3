import test from 'node:test';
import assert from 'node:assert/strict';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { compareGearItem } from './compare';
import {
  DEFAULT_LAYOUT_MODE,
  DUNGEON_GEN_CONFIG,
  GAME2_CONFIG,
  OVERWORLD_MONSTER_CONFIG,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  RESPAWN_TIMER_MINUTES,
  computeHudLayout,
  type PanelRect,
} from './config';
import {
  MAPS_CONFIG,
  QUESTS_CONFIG,
  SKILLS,
  TOWN_MAP_HEIGHT,
  TOWN_MAP_LEGEND,
  TOWN_MAP_ROWS,
  TOWN_MAP_WIDTH,
  TRINKETS_BY_MAP,
  generateGear,
  generateTrinket,
  getItemSellValue,
} from './data';
import { CryptOfEchoes2Core, DX, DY } from './engine';
import {
  EMBERFALL_REGION_ROWS,
  TOWN_ORIGIN_X,
  TOWN_ORIGIN_Y,
  getQuestHabitatInfo,
  isForestSlowAt,
  isNearEmberfallCity,
  isWalkable,
} from './emberfallRegion';
import { CryptOfEchoes2Game } from './game';
import { generateFloorState } from './mapGen';
import { renderCryptOfEchoes2 } from './renderer';
import { clearSaveData, hasSaveData, writeSaveData } from './saveSystem';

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

function gridText(grid: CharGrid): string {
  return grid.cells.map((c) => c.char).join('');
}

test('All 8 maps generate 3 valid coarse-grid floors with >=7 rooms, doors, reachable keys, locked Sanctum, and Floor 3 bosses', () => {
  assert.equal(MAPS_CONFIG.length, 8);
  for (const mapCfg of MAPS_CONFIG) {
    for (let floor = 1; floor <= GAME2_CONFIG.floorsPerMap; floor++) {
      const fl = generateFloorState(mapCfg, floor, 42, true);
      assert.equal(fl.floor, floor);
      assert.equal(fl.width, DUNGEON_GEN_CONFIG.width);
      assert.equal(fl.height, DUNGEON_GEN_CONFIG.height);
      assert.equal(fl.tiles.length, fl.height);
      assert.equal(fl.tiles[0]!.length, fl.width);
      assert.ok(fl.rooms.length >= DUNGEON_GEN_CONFIG.minRooms);

      // Verify rooms live inside non-overlapping 4x3 coarse grid cells
      const seenCells = new Set<string>();
      for (const r of fl.rooms) {
        const key = `${r.col},${r.row}`;
        assert.equal(seenCells.has(key), false, `Duplicate coarse cell ${key}`);
        seenCells.add(key);
        const ox = DUNGEON_GEN_CONFIG.cellOriginsX[r.col]!;
        const oy = DUNGEON_GEN_CONFIG.cellOriginsY[r.row]!;
        assert.ok(r.x >= ox && r.x + r.w <= ox + DUNGEON_GEN_CONFIG.cellMaxW);
        assert.ok(r.y >= oy && r.y + r.h <= oy + DUNGEON_GEN_CONFIG.cellMaxH);
      }

      let keys = 0;
      let lockedDoors = 0;
      let stairsDown = 0;
      let stairsUp = 0;
      for (let y = 0; y < fl.height; y++) {
        for (let x = 0; x < fl.width; x++) {
          const t = fl.tiles[y]![x];
          if (t === 'K') keys++;
          if (t === 'D') lockedDoors++;
          if (t === '>') stairsDown++;
          if (t === '<') stairsUp++;
        }
      }
      assert.equal(keys, 1, `${mapCfg.id} floor ${floor} missing key`);
      assert.equal(lockedDoors, 1, `${mapCfg.id} floor ${floor} missing locked door`);
      if (floor < 3) {
        assert.equal(stairsDown, 1, `${mapCfg.id} floor ${floor} missing stairs down`);
      } else {
        assert.ok(
          fl.monsters.some((m) => m.isBoss),
          `${mapCfg.id} floor 3 missing boss`
        );
      }
      if (floor > 1) {
        assert.equal(stairsUp, 1, `${mapCfg.id} floor ${floor} missing stairs up`);
      }
    }
  }
});

test('Character creation supports typing, symbol/color choice, empty->HERO default, Esc back, and save migration', () => {
  clearSaveData();
  const core = new CryptOfEchoes2Core();
  core.startNewGame(true);
  assert.equal(core.screen, 'charCreate');

  // Type 'a', delete with Backspace, then type 'Ren'
  core.update(makeInput([], ['KeyA']), 0.016);
  assert.equal(core.charCreateNameDraft, 'a');
  core.update(makeInput([], ['Backspace']), 0.016);
  assert.equal(core.charCreateNameDraft, '');
  core.update(
    {
      ...makeInput([], ['KeyR']),
      isCodeHeld: (c) => c === 'ShiftLeft',
    },
    0.016
  );
  core.update(makeInput([], ['KeyE']), 0.016);
  core.update(makeInput([], ['KeyN']), 0.016);
  assert.equal(core.charCreateNameDraft, 'Ren');

  // Backspace clears and Enter with empty fills HERO
  core.charCreateNameDraft = '   ';
  core.update(makeInput([], ['Enter']), 0.016);
  assert.equal(core.charCreateNameDraft, 'HERO');
  assert.equal(core.charCreateField, 1);

  // Pick symbol index 2 ('☻') and color index 3
  core.update(makeInput([], ['ArrowRight']), 0.016);
  core.update(makeInput([], ['ArrowRight']), 0.016);
  assert.equal(PLAYER_SYMBOLS[core.charCreateSymbolIdx], '☻');
  core.update(makeInput([], ['Tab']), 0.016);
  core.update(makeInput([], ['ArrowRight']), 0.016);
  const pickedColor = PLAYER_COLOR_SWATCHES[core.charCreateColorIdx]!;

  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core);
  const txt = gridText(grid);
  assert.ok(txt.includes('PREVIEW'));
  assert.ok(txt.includes('PLAYER SYMBOL'));
  assert.ok(txt.includes('PLAYER COLOR'));
  assert.equal(/[░▒▓]/.test(txt), false);

  // Confirm to Intro -> Town
  core.update(makeInput([], ['Tab']), 0.016);
  core.update(makeInput([], ['Enter']), 0.016);
  assert.equal(core.screen, 'intro');
  assert.equal(core.heroName, 'HERO');
  assert.equal(core.playerSymbol, '☻');
  assert.equal(core.playerColorId, pickedColor.id);

  // Save migration: old save missing playerSymbol/playerColorId prompts charCreate once & keeps gold/level
  writeSaveData({
    version: 1,
    heroName: 'OLDKNIGHT',
    level: 7,
    exp: 50,
    hp: 60,
    ep: 30,
    gold: 777,
    stats: { str: 10, agi: 8, vit: 9, ene: 6 },
    unspentPoints: 2,
    equipped: { weapon: null, armor: null, charm: null },
    inventory: [],
    activeQuests: [],
    completedQuestIds: ['q1_rats'],
    defeatedBossMapIds: ['dungeon'],
    highestMapIndex: 1,
    location: 'town',
    currentMapIndex: 0,
    currentFloor: 1,
    visitSeed: 12,
    slainCount: 15,
    savedAt: Date.now(),
  });
  const migrated = new CryptOfEchoes2Core();
  assert.equal(migrated.loadFromSave(), true);
  assert.equal(migrated.screen, 'charCreate');
  assert.equal(migrated.charCreateMode, 'migrate');
  migrated.charCreateField = 3;
  migrated.update(makeInput([], ['Enter']), 0.016);
  assert.equal(migrated.screen, 'town');
  assert.equal(migrated.level, 7);
  assert.equal(migrated.gold, 777);
  assert.equal(migrated.hasProfile, true);
});

test('Walkable Emberfall Town supports movement, doors, Esc exit positioning, NPCs, Inn restyle, and Gate', () => {
  clearSaveData();
  const core = new CryptOfEchoes2Core(true);
  assert.equal(TOWN_MAP_ROWS.length, TOWN_MAP_HEIGHT);
  assert.equal(TOWN_MAP_ROWS[0]!.length, TOWN_MAP_WIDTH);
  assert.equal(core.screen, 'town');
  assert.equal(core.townSubMode, 'menu');

  // Render Town Walk view (3D viewport + TOWN MAP + STATUS + CHRONICLE + Legend)
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core);
  const txt = gridText(grid);
  assert.ok(txt.includes('EMBERFALL PLAZA'));
  assert.ok(txt.includes('TOWN MAP'));
  assert.ok(txt.includes('STATUS'));
  assert.ok(txt.includes('[TAB] MAP'));
  assert.ok(txt.includes('[H] HELP'));
  assert.equal(/[░▒▓]/.test(txt), false);

  // Walk in front of Blacksmith door (4, 5) facing North (0) and step onto B (4, 4)
  core.townPos = { x: 4, y: 5, facing: 0 };
  core.update(makeInput(['up']), 0.016);
  assert.equal(core.townSubMode, 'blacksmith');

  // Esc exits building menu & places hero cleanly in front of door (4, 5)
  assert.equal(core.handleEscapePressed(), true);
  assert.equal(core.townSubMode, 'menu');
  assert.equal(core.townPos.x, 4);
  assert.equal(core.townPos.y, 5);

  // Bump NPC Guard Harlan at (9, 5) from (9, 6) facing North
  core.townPos = { x: 9, y: 6, facing: 0 };
  core.update(makeInput(['up']), 0.016);
  assert.ok(core.townNotice.includes('Guard'));

  // Enter Hearth Inn -> Rename/Restyle -> Esc returns to Inn
  core.activateTownBuilding('inn');
  assert.equal(core.townSubMode, 'inn');
  core.update(makeInput(['num2']), 0.016);
  assert.equal(core.screen, 'charCreate');
  assert.equal(core.charCreateMode, 'restyle');
  assert.equal(core.handleEscapePressed(), true);
  assert.equal(core.screen, 'town');
  assert.equal(core.townSubMode, 'inn');

  // Exit Inn and open [TAB] Full Map overlay
  assert.equal(core.handleEscapePressed(), true);
  core.update(makeInput([], ['Tab']), 0.016);
  assert.equal(core.screen, 'fullMap');
  renderCryptOfEchoes2(grid, core);
  assert.ok(gridText(grid).includes('TOWN ATLAS'));
  core.update(makeInput([], ['Tab']), 0.016);
  assert.equal(core.screen, 'town');
});

test('Leveling grants +5 stat points, skills unlock at 1/5/10, and stat allocation updates HP/EP', () => {
  const core = new CryptOfEchoes2Core(true);
  assert.equal(SKILLS.length, 3);
  assert.equal(SKILLS[0]!.unlockLevel, 1);
  assert.equal(SKILLS[1]!.unlockLevel, 5);
  assert.equal(SKILLS[2]!.unlockLevel, 10);

  const oldMaxHp = core.maxHp;
  core.grantExp(GAME2_CONFIG.expToNextLevel(1));
  assert.equal(core.level, 2);
  assert.equal(core.unspentPoints, 5);
  assert.ok(core.maxHp > oldMaxHp);

  core.update(makeInput([], ['KeyC']), 0.016);
  assert.equal(core.screen, 'charScreen');
  core.update(makeInput(['down']), 0.016); // agi
  core.update(makeInput(['down']), 0.016); // vit
  core.update(makeInput(['right']), 0.016);
  core.update(makeInput(['right']), 0.016);
  core.update(makeInput(['confirm']), 0.016);
  assert.equal(core.stats.vit, 7);
  assert.equal(core.unspentPoints, 3);
});

test('Live gear comparison, Inventory [I] equip/unequip/drop/town-sell, and Blacksmith COMPARE work accurately', () => {
  const core = new CryptOfEchoes2Core(true);
  const weak = generateGear(1, 'weapon', () => 0.1);
  const strong = generateGear(4, 'weapon', () => 0.8);
  core.inventory.push(weak, strong);

  const cmpWeak = compareGearItem(weak, core.equipped, core.stats, core.level);
  const cmpStrong = compareGearItem(strong, core.equipped, core.stats, core.level);
  assert.equal(cmpStrong.canEquip, false);
  assert.equal(cmpStrong.verdict, 'locked');
  assert.ok(cmpWeak.atkDelta >= 0);

  // Open Inventory [I] and verify EQUIPPED + COMPARE boxes render
  core.update(makeInput([], ['KeyI']), 0.016);
  assert.equal(core.screen, 'invScreen');
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core);
  const invText = gridText(grid);
  assert.ok(invText.includes('EQUIPPED'));
  assert.ok(invText.includes('COMPARE'));
  assert.equal(/[░▒▓]/.test(invText), false);

  // Drop item with [D] and sell item with [S] (since returnScreen === 'town')
  const countBefore = core.inventory.length;
  core.invCursor = 1;
  core.update(makeInput([], ['KeyD']), 0.016);
  assert.equal(core.inventory.length, countBefore - 1);

  const goldBefore = core.gold;
  core.invCursor = 0;
  core.update(makeInput([], ['KeyS']), 0.016);
  assert.ok(core.gold > goldBefore);

  // Unequip weapon via [TAB] -> [ENTER]
  core.update(makeInput([], ['Tab']), 0.016);
  assert.equal(core.invFocus, 'equipped');
  core.invEquipCursor = 0;
  core.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(core.equipped.weapon, null);
});

test('Dungeon movement, room reveal, compass, dying frame, [TAB] full map, and flat-ASCII rendering work cleanly', () => {
  const core = new CryptOfEchoes2Core(true);
  assert.equal(core.acceptQuest('q1_rats'), true);

  core.enterDungeonMap(0, 1, true);
  assert.equal(core.screen, 'dungeon');

  // Verify entrance room was fully revealed
  const fl = core.activeFloor!;
  const entryRoom = fl.rooms[0]!;
  for (let ry = entryRoom.y; ry < entryRoom.y + entryRoom.h; ry++) {
    for (let rx = entryRoom.x; rx < entryRoom.x + entryRoom.w; rx++) {
      assert.equal(fl.visited[ry]![rx], true);
    }
  }

  // Place a rat right in front of player and defeat it -> triggers brief dying pose
  const fx = core.playerPos.x + DX[core.playerPos.facing]!;
  const fy = core.playerPos.y + DY[core.playerPos.facing]!;
  fl.tiles[fy]![fx] = '.';
  fl.monsters = [
    {
      uid: 'test_rat',
      templateId: 'rat',
      def: {
        id: 'rat',
        name: 'CRYPT RAT',
        shortGlyph: 'r',
        hp: 4,
        atk: 2,
        def: 0,
        exp: 12,
        goldMin: 5,
        goldMax: 5,
        special: 'none',
        spriteNear: [' r '],
        spriteMid: ['r'],
        spriteFar: 'r',
        spriteDeath: [' x '],
      },
      x: fx,
      y: fy,
      hp: 4,
      maxHp: 4,
      awake: true,
      dead: false,
      turnCounter: 0,
      isBoss: false,
    },
  ];

  core.stats.agi = 30;
  for (let i = 0; i < 6 && !fl.monsters[0]!.dead; i++) {
    core.update(makeInput(['confirm'], ['Space']), 0.016);
  }
  assert.equal(fl.monsters[0]!.dead, true);
  assert.equal(core.monsterAt(fx, fy), null);
  assert.ok(core.dyingMonsters.length > 0);
  assert.equal(core.activeQuests[0]!.progress, 1);

  // Render dungeon & [TAB] fullMap and verify zero ░▒▓
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core);
  const fullText = gridText(grid);
  assert.ok(fullText.includes('3D [') || fullText.includes('ROOM VIEW ['));
  assert.ok(fullText.includes('FL.1 MAP') || fullText.includes('AUTOMAP'));
  assert.ok(fullText.includes('STATUS'));
  assert.ok(fullText.includes('CHRONICLE'));
  assert.equal(/[░▒▓]/.test(fullText), false);

  core.update(makeInput([], ['Tab']), 0.016);
  assert.equal(core.screen, 'fullMap');
  renderCryptOfEchoes2(grid, core);
  const atlasText = gridText(grid);
  assert.ok(atlasText.includes('EXPLORED FLOOR ATLAS'));
  assert.equal(/[░▒▓]/.test(atlasText), false);
  core.update(makeInput([], ['Tab']), 0.016);

  // Town portal via T completes after ~0.45s
  core.update(makeInput([], ['KeyT']), 0.016);
  assert.ok(core.portalTimer > 0);
  core.update(makeInput(), 0.5);
  assert.equal(core.screen, 'town');

  // GameModule contract check
  const mod = new CryptOfEchoes2Game();
  assert.equal(mod.id, 'crypt2');
  assert.equal(mod.title, 'CRYPT OF ECHOES II');
  assert.equal(mod.available, true);
  assert.equal(hasSaveData(), true);
});

function buildControlledFloor(rows: string[], roomRect?: { x: number; y: number; w: number; h: number; name: string }): ReturnType<typeof generateFloorState> {
  const height = rows.length;
  const width = rows[0]!.length;
  const tiles = rows.map((r) => r.split(''));
  const visited = tiles.map((r) => r.map(() => true));
  const roomIdGrid = tiles.map((r, y) =>
    r.map((_, x) =>
      roomRect &&
      x >= roomRect.x &&
      x < roomRect.x + roomRect.w &&
      y >= roomRect.y &&
      y < roomRect.y + roomRect.h
        ? 0
        : -1
    )
  );
  return {
    floor: 1,
    width,
    height,
    tiles,
    visited,
    roomIdGrid,
    rooms: roomRect
      ? [
          {
            id: 0,
            col: 0,
            row: 0,
            x: roomRect.x,
            y: roomRect.y,
            w: roomRect.w,
            h: roomRect.h,
            cx: roomRect.x + Math.floor(roomRect.w / 2),
            cy: roomRect.y + Math.floor(roomRect.h / 2),
            name: roomRect.name,
            flavorId: 'test',
            role: 'normal',
            bfsDist: 0,
          },
        ]
      : [],
    monsters: [],
    monsterSpawns: [],
    spawnUp: { x: 1, y: 1, facing: 0 },
    stairsDownPos: null,
    stairsUpPos: null,
    hasKey: false,
    bossDefeated: false,
    areaName: 'Test Vault',
    propSeed: 7,
  };
}

function viewportRowSlice(grid: CharGrid, vpInnerRow: number, rect: PanelRect = { x: 1, y: 1, w: 42, h: 22 }): string {
  let s = '';
  const gy = rect.y + 1 + vpInnerRow;
  for (let gx = rect.x + 1; gx < rect.x + rect.w - 1; gx++) {
    s += grid.get(gx, gy)?.char ?? ' ';
  }
  return s;
}

function viewportAllText(grid: CharGrid, rect: PanelRect): string {
  const rows: string[] = [];
  for (let r = 0; r < rect.h - 2; r++) {
    rows.push(viewportRowSlice(grid, r, rect));
  }
  return rows.join('\n');
}

test('FIX 1: Tile-accurate 3D view handles (a) rooms all 4 facings, (b) corridors, (c) doorways, (d) side openings, (e) against wall, and [F2] debug grid', () => {
  const core = new CryptOfEchoes2Core(true);
  core.layoutMode = 'viewMain'; // Test exact 40x20 classic geometry
  const grid = new CharGrid();

  // (a) Large 7x7 open room surrounded by walls: standing in center (4,4) facing N, E, S, W
  const roomRows = [
    '#########',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#########',
  ];
  const roomFloor = buildControlledFloor(roomRows, { x: 1, y: 1, w: 7, h: 7, name: 'Grand Rotunda' });
  core.currentMapIndex = 0;
  core.currentFloor = 1;
  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = roomFloor;
  core.screen = 'dungeon';
  core.returnScreen = 'dungeon';
  core.transition.active = false;

  for (const facing of [0, 1, 2, 3] as const) {
    core.playerPos = { x: 4, y: 4, facing };
    renderCryptOfEchoes2(grid, core);
    const full = gridText(grid);
    assert.ok(full.includes('ROOM VIEW ['));
    assert.ok(full.includes('Grand Rotunda'));
    // In center of a 7x7 room, depth 0 and depth 1 side lanes are open floor (NO close side wall slashes in top/bottom outer slices)
    const row1 = viewportRowSlice(grid, 1);
    const row18 = viewportRowSlice(grid, 18);
    assert.equal(row1[1] === '\\' || row1[38] === '/', false, `False close side wall on ceiling row 1 facing ${facing}`);
    assert.equal(row18[1] === '/' || row18[38] === '\\', false, `False close side wall on floor row 18 facing ${facing}`);
    // Far wall at d=4 spans across x=0..39 on rows y=7..12 with top/bottom edges
    const row7 = viewportRowSlice(grid, 7);
    assert.ok(row7.includes('_____'), `Expected far room wall across middle facing ${facing}`);
    assert.equal(/[░▒▓]/.test(full), false);
  }

  // Off-center monster in left lane of room is rendered without clipping behind non-existent side wall
  roomFloor.monsters.push({
    uid: 'offcenter_foe',
    templateId: 'rat',
    def: {
      id: 'rat',
      name: 'CAVE RAT',
      shortGlyph: 'r',
      hp: 8,
      atk: 2,
      def: 0,
      exp: 10,
      goldMin: 2,
      goldMax: 2,
      special: 'none',
      spriteNear: ['(r)'],
      spriteMid: ['[r]'],
      spriteFar: 'r',
    },
    x: 3, // left of player at (4,4) facing North
    y: 2, // d = 2 ahead
    hp: 8,
    maxHp: 8,
    awake: true,
    dead: false,
    turnCounter: 0,
    isBoss: false,
  });
  core.playerPos = { x: 4, y: 4, facing: 0 };
  renderCryptOfEchoes2(grid, core);
  const roomRowsRendered = Array.from({ length: 20 }, (_, y) => viewportRowSlice(grid, y)).join('\n');
  assert.ok(roomRowsRendered.includes('[r]'), 'Expected off-center monster sprite in open room');

  // (b) Standing in a narrow 1-wide corridor: continuous side walls on both left and right
  const corridorRows = [
    '#####',
    '##.##',
    '##.##',
    '##.##',
    '##.##',
    '##.##',
    '##.##',
    '#####',
  ];
  const corridorFloor = buildControlledFloor(corridorRows);
  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = corridorFloor;
  core.playerPos = { x: 2, y: 6, facing: 0 };
  renderCryptOfEchoes2(grid, core);
  const corrFull = gridText(grid);
  assert.ok(corrFull.includes('CORRIDOR VIEW [N]'));
  assert.equal(viewportRowSlice(grid, 0)[0], '\\');
  assert.equal(viewportRowSlice(grid, 0)[39], '/');
  assert.equal(viewportRowSlice(grid, 19)[0], '/');
  assert.equal(viewportRowSlice(grid, 19)[39], '\\');

  // (c) Standing in a doorway: side walls/jambs at d=0 on both sides, wide open room ahead (no d=1 close side walls)
  const doorwayRows = [
    '#########',
    '#.......#',
    '#.......#',
    '#.......#',
    '####+####',
    '####.####',
    '#########',
  ];
  const doorwayFloor = buildControlledFloor(doorwayRows, { x: 1, y: 1, w: 7, h: 3, name: 'Vault' });
  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = doorwayFloor;
  core.playerPos = { x: 4, y: 4, facing: 0 }; // standing right in '+' doorway facing North into Vault
  renderCryptOfEchoes2(grid, core);
  assert.equal(viewportRowSlice(grid, 0)[0], '\\'); // d=0 left doorway wall
  assert.equal(viewportRowSlice(grid, 0)[39], '/'); // d=0 right doorway wall
  assert.equal(viewportRowSlice(grid, 2)[4], ' '); // d=1 open room ceiling (no d=1 close side wall)
  assert.equal(viewportRowSlice(grid, 7)[5], '_'); // d=4 far room left wall visible past doorway jamb
  assert.equal(viewportRowSlice(grid, 7)[34], '_'); // d=4 far room right wall visible past doorway jamb

  // (d) Corridor with a side opening on the left at d=1: side wall at d=0 ends with '|', d=1 has open gap, d=2 resumes with '|'
  const sideOpeningRows = [
    '######',
    '###.##',
    '###.##',
    '#...##', // d=1 relative to (3,4) facing North: x=2 is '.', x=1 is '.'
    '###.##', // d=0: (3,4) -> left(0)='#'
    '######',
  ];
  const sideFloor = buildControlledFloor(sideOpeningRows);
  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = sideFloor;
  core.playerPos = { x: 3, y: 4, facing: 0 };
  renderCryptOfEchoes2(grid, core);
  // At x=3 (end of d=0 left wall), vertical '|' corner marks start of side opening; x=4..7 stays open overhead/underfoot (no d=1 side wall), d=2 resumes with '|' at x=8
  assert.equal(viewportRowSlice(grid, 8)[3], '|');
  assert.equal(viewportRowSlice(grid, 2)[5], ' ');
  assert.equal(viewportRowSlice(grid, 8)[8], '|');

  // (e) Standing against a wall: front wall at d=1 drawn cleanly, NO false d=0 side walls
  const againstWallRows = [
    '#####',
    '#####',
    '#...#',
    '#...#',
    '#####',
  ];
  const wallFloor = buildControlledFloor(againstWallRows, { x: 1, y: 2, w: 3, h: 2, name: 'Alcove' });
  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = wallFloor;
  core.playerPos = { x: 2, y: 2, facing: 0 }; // wall directly 1 step ahead, open left/right at d=0
  renderCryptOfEchoes2(grid, core);
  assert.equal(viewportRowSlice(grid, 0)[0] === '\\', false, 'No false d=0 left side wall when open on left');
  assert.equal(viewportRowSlice(grid, 0)[39] === '/', false, 'No false d=0 right side wall when open on right');
  assert.equal(viewportRowSlice(grid, 2)[10], '_'); // continuous front wall top edge at d=1

  // Hidden [F2] debug 3x6 overlay defaults off and omits [F2] from UI hints, toggles on/off with F2
  assert.equal(core.debugView, false);
  assert.equal(gridText(grid).includes('F2'), false);
  assert.equal(gridText(grid).includes('DBG 3x6'), false);
  core.update(makeInput([], ['F2']), 0.016);
  assert.equal(core.debugView, true);
  renderCryptOfEchoes2(grid, core);
  assert.ok(gridText(grid).includes('DBG 3x6'));
  core.update(makeInput([], ['F2']), 0.016);
  assert.equal(core.debugView, false);
});

test('FIX 2: floorStates persist across stairs, Town portal/map switching, death, save/load, and reset only via Map Selector [R]', () => {
  clearSaveData();
  const core = new CryptOfEchoes2Core(true);
  assert.equal(core.acceptQuest('q1_rats'), true);

  // Enter Map 0 Floor 1
  core.enterDungeonMap(0, 1, true);
  const f1 = core.activeFloor!;
  assert.ok(f1);

  // Pick up key if present & open a chest / mutate tile & slay a monster on Floor 1
  let chestPos: { x: number; y: number } | null = null;
  for (let y = 0; y < f1.height; y++) {
    for (let x = 0; x < f1.width; x++) {
      if (f1.tiles[y]![x] === 'C') {
        chestPos = { x, y };
        break;
      }
    }
    if (chestPos) break;
  }
  if (chestPos) {
    f1.tiles[chestPos.y]![chestPos.x] = '.';
  }
  f1.hasKey = true;
  core.floorHasKey = true;

  // Kill first non-boss monster on Floor 1
  const firstFoe = f1.monsters[0]!;
  firstFoe.x = core.playerPos.x + DX[core.playerPos.facing]!;
  firstFoe.y = core.playerPos.y + DY[core.playerPos.facing]!;
  firstFoe.def = { ...firstFoe.def, id: 'rat', hp: 2, def: 0 };
  firstFoe.hp = 2;
  core.stats.agi = 30;
  for (let i = 0; i < 6 && !firstFoe.dead; i++) {
    core.update(makeInput(['confirm'], ['Space']), 0.016);
  }
  assert.equal(firstFoe.dead, true);
  const killsAfterOne = core.activeQuests[0]!.progress;
  assert.equal(killsAfterOne, 1);

  // Take stairs down '>' to Floor 2 -> check landing on Floor 2 '<' stairs facing open direction
  assert.ok(f1.stairsDownPos);
  core.enterFloor(2, 'up');
  const f2 = core.activeFloor!;
  assert.equal(core.currentFloor, 2);
  if (f2.stairsUpPos) {
    assert.equal(core.playerPos.x, f2.stairsUpPos.x);
    assert.equal(core.playerPos.y, f2.stairsUpPos.y);
    const fx = core.playerPos.x + DX[core.playerPos.facing]!;
    const fy = core.playerPos.y + DY[core.playerPos.facing]!;
    assert.notEqual(f2.tiles[fy]?.[fx], '#');
  }

  // Return up '<' to Floor 1 -> exact same FloorState instance, dead monster still dead, key still held, lands on '>' stairs
  core.enterFloor(1, 'down');
  assert.equal(core.activeFloor, f1);
  assert.equal(firstFoe.dead, true);
  assert.equal(core.monsterAt(firstFoe.x, firstFoe.y), null);
  assert.equal(core.floorHasKey, true);
  assert.equal(core.playerPos.x, f1.stairsDownPos!.x);
  assert.equal(core.playerPos.y, f1.stairsDownPos!.y);
  if (chestPos) {
    assert.equal(f1.tiles[chestPos.y]![chestPos.x], '.');
  }

  // Teleport to Town and re-enter Map 0: floorStates preserved & dead monsters stay dead (RESPAWN_MONSTERS_ON_MAP_REENTRY=false)
  core.update(makeInput([], ['KeyT']), 0.016);
  core.update(makeInput(), 0.5);
  assert.equal(core.screen, 'town');
  core.enterDungeonMap(0, 1, true);
  assert.equal(core.activeFloor, f1);
  assert.equal(firstFoe.dead, true);
  assert.equal(core.activeQuests[0]!.progress, killsAfterOne);

  // Save & Load round-trips floorStates and playerPos cleanly
  core.playerPos = { x: f1.spawnUp.x, y: f1.spawnUp.y, facing: 2 };
  core.autosave();
  const reloaded = new CryptOfEchoes2Core();
  assert.equal(reloaded.loadFromSave(), true);
  assert.equal(reloaded.screen, 'dungeon');
  assert.equal(reloaded.playerPos.x, f1.spawnUp.x);
  assert.equal(reloaded.playerPos.y, f1.spawnUp.y);
  assert.equal(reloaded.playerPos.facing, 2);
  const reloadedF1 = reloaded.activeFloor!;
  assert.equal(reloadedF1.monsters.find((m) => m.uid === firstFoe.uid)?.dead, true);
  assert.equal(reloadedF1.hasKey, true);
  if (chestPos) {
    assert.equal(reloadedF1.tiles[chestPos.y]![chestPos.x], '.');
  }

  // Death keeps floorStates intact (simulate lethal monster strike in dungeon)
  reloaded.hp = 1;
  reloaded.stats.agi = 1;
  const killer = reloadedF1.monsters.find((m) => !m.dead);
  if (killer) {
    const kfx = reloaded.playerPos.x + DX[reloaded.playerPos.facing]!;
    const kfy = reloaded.playerPos.y + DY[reloaded.playerPos.facing]!;
    reloadedF1.tiles[kfy]![kfx] = '.';
    killer.x = kfx;
    killer.y = kfy;
    killer.awake = true;
    killer.hp = 999;
    killer.def = { ...killer.def, atk: 999, def: 999 };
    for (let t = 0; t < 5 && (reloaded.screen as string) !== 'deathScreen'; t++) {
      reloaded.update(makeInput(['confirm'], ['Space']), 0.016);
    }
  }
  assert.equal(reloaded.screen, 'deathScreen');
  reloaded.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(reloaded.screen, 'town');
  assert.ok(reloaded.hasMapState(MAPS_CONFIG[0]!.id));
  assert.equal(
    reloaded.floorStates[reloaded.floorKey(MAPS_CONFIG[0]!.id, 1)]?.monsters.find(
      (m) => m.uid === firstFoe.uid
    )?.dead,
    true
  );

  // Map Selector [R] NEW EXPEDITION wipes ONLY selected map's floorStates while keeping other maps
  reloaded.level = 10;
  reloaded.enterDungeonMap(1, 1, true); // create floorStates for Map 1 too
  assert.ok(reloaded.hasMapState(MAPS_CONFIG[0]!.id));
  assert.ok(reloaded.hasMapState(MAPS_CONFIG[1]!.id));
  reloaded.update(makeInput([], ['KeyM']), 0.016);
  assert.equal(reloaded.screen, 'mapSelect');
  reloaded.mapCursor = 1; // Map 0
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, reloaded);
  assert.ok(gridText(grid).includes('[R] NEW EXPEDITION'));
  reloaded.update(makeInput([], ['KeyR']), 0.016);
  assert.equal(reloaded.mapConfirmReset, true);
  renderCryptOfEchoes2(grid, reloaded);
  assert.ok(gridText(grid).includes('NEW EXPEDITION'));
  reloaded.update(makeInput([], ['KeyY']), 0.016);
  assert.equal(reloaded.screen, 'dungeon');
  assert.equal(reloaded.currentMapIndex, 0);
  // Map 0 floor 1 was freshly regenerated (old dead test monster uid is gone), Map 1 remains untouched
  assert.equal(reloaded.activeFloor!.monsters.some((m) => m.uid === firstFoe.uid), false);
  assert.ok(reloaded.hasMapState(MAPS_CONFIG[1]!.id));

  // Old save without floorStates migrates cleanly with empty floorStates and regenerates fresh dungeon
  writeSaveData({
    version: 1,
    heroName: 'LEGACY',
    playerSymbol: '@',
    playerColorId: 'white',
    hasProfile: true,
    level: 3,
    exp: 0,
    hp: 30,
    ep: 20,
    gold: 50,
    stats: { str: 6, agi: 6, vit: 6, ene: 6 },
    unspentPoints: 0,
    equipped: { weapon: null, armor: null, charm: null },
    inventory: [],
    activeQuests: [],
    completedQuestIds: [],
    defeatedBossMapIds: [],
    highestMapIndex: 0,
    location: 'town',
    currentMapIndex: 0,
    currentFloor: 1,
    visitSeed: 55,
    slainCount: 0,
    savedAt: Date.now(),
  });
  const legacyCore = new CryptOfEchoes2Core();
  assert.equal(legacyCore.loadFromSave(), true);
  assert.deepEqual(legacyCore.floorStates, {});
  legacyCore.enterDungeonMap(0, 1, true);
  assert.ok(legacyCore.activeFloor);
});

test('Cracked Seal and themed TRINKET junk loot: floor spawns, Chronicle log, Inventory display, selling at shops, dropping, and no quest linkage', () => {
  // 1. Verify no quest linkage to Cracked Seal and every map has 5 themed trinkets
  for (const mapCfg of MAPS_CONFIG) {
    assert.ok(!mapCfg.questItemName.toLowerCase().includes('seal'));
    const pool = TRINKETS_BY_MAP[mapCfg.id]!;
    assert.ok(pool && pool.length >= 5, `Missing 5 trinkets for ${mapCfg.id}`);
  }
  for (const q of QUESTS_CONFIG) {
    assert.equal(q.title.toLowerCase().includes('seal'), false);
    assert.equal(q.targetName.toLowerCase().includes('seal'), false);
  }

  // 2. Verify Cracked Seal worth 12g on Tier 1 and trinket values scale with higher map tiers
  const crackedSeal = generateTrinket(MAPS_CONFIG[0]!, () => 0, 'CRACKED SEAL');
  assert.equal(crackedSeal.kind, 'trinket');
  assert.equal(crackedSeal.name, 'CRACKED SEAL');
  assert.equal(crackedSeal.value, 12);
  assert.equal(getItemSellValue(crackedSeal), 12);

  const tier8Trinket = generateTrinket(MAPS_CONFIG[7]!, () => 0);
  assert.ok(tier8Trinket.value > crackedSeal.value * 4);

  // 3. Floor generation places 'o' trinket glyphs and 3D view/automap render flat 'o'
  const core = new CryptOfEchoes2Core(true);
  core.enterDungeonMap(0, 1, true);
  const fl = core.activeFloor!;
  let oPos: { x: number; y: number } | null = null;
  for (let y = 0; y < fl.height; y++) {
    for (let x = 0; x < fl.width; x++) {
      if (fl.tiles[y]![x] === 'o') {
        oPos = { x, y };
        break;
      }
    }
    if (oPos) break;
  }
  assert.ok(oPos, 'Expected at least one floor trinket tile o');

  // Stand 1 tile south of an 'o' tile facing North -> verify 3D viewport renders 'o' and stepping picks it up
  fl.monsters = fl.monsters.filter((m) => m.x !== oPos!.x || m.y !== oPos!.y);
  const px = oPos.x;
  const py = oPos.y + 1;
  fl.tiles[py]![px] = '.';
  core.playerPos = { x: px, y: py, facing: 0 };
  core.transition.active = false;
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core);
  const vpRect = computeHudLayout(80, 25, core.layoutMode).view3d;
  assert.ok(viewportAllText(grid, vpRect).includes('o'), 'Expected small flat glyph o on dungeon floor');

  const bagBefore = core.inventory.length;
  core.update(makeInput(['up']), 0.016);
  assert.equal(fl.tiles[oPos.y]![oPos.x], '.');
  assert.equal(core.inventory.length, bagBefore + 1);
  const picked = core.inventory[core.inventory.length - 1]!;
  assert.equal(picked.kind, 'trinket');
  assert.ok(
    core.logs.some((l) => /^Found .+ \(worth \d+g\)$/.test(l)),
    `Expected Chronicle log "Found <NAME> (worth Ng)", got: ${core.logs.join(' | ')}`
  );

  // 4. Inventory displays "TRINKET - sell value Ng", Enter has no effect, [D] drops cleanly
  core.inventory.push(crackedSeal);
  core.update(makeInput([], ['KeyI']), 0.016);
  assert.equal(core.screen, 'invScreen');
  core.invCursor = core.inventory.length - 1;
  renderCryptOfEchoes2(grid, core);
  const invText = gridText(grid);
  assert.ok(invText.includes('CRACKED SEAL'));
  assert.ok(invText.includes('TRINKET - sell value 12g'));
  assert.ok(invText.includes('TRK'));
  assert.equal(/[░▒▓]/.test(invText), false);

  // Pressing Enter on a trinket does not equip/consume it
  assert.equal(core.useOrEquipInventoryItem(core.invCursor), false);
  assert.ok(core.inventory.includes(crackedSeal));

  // Dropping removes it
  const lenBeforeDrop = core.inventory.length;
  core.invCursor = core.inventory.length - 2;
  core.update(makeInput([], ['KeyD']), 0.016);
  assert.equal(core.inventory.length, lenBeforeDrop - 1);

  // Close inventory, return to Town, and sell Cracked Seal at Alchemist and Blacksmith ([S])
  core.update(makeInput([], ['KeyI']), 0.016);
  core.update(makeInput([], ['KeyT']), 0.016);
  core.update(makeInput(), 0.5);
  assert.equal(core.screen, 'town');

  core.activateTownBuilding('alchemist');
  core.update(makeInput([], ['KeyS']), 0.016); // switch to Sell mode
  assert.equal(core.shopMode, 'sell');
  const sealIdx = core.inventory.findIndex((i) => i.uid === crackedSeal.uid);
  assert.ok(sealIdx >= 0);
  core.shopCursor = sealIdx;
  renderCryptOfEchoes2(grid, core);
  assert.ok(gridText(grid).includes('TRINKET - sell value 12g'));
  const goldBefore = core.gold;
  core.update(makeInput([], ['KeyS']), 0.016);
  assert.equal(core.gold, goldBefore + 12);
  assert.equal(
    core.inventory.some((i) => i.uid === crackedSeal.uid),
    false
  );

  // Also test selling a second trinket at Blacksmith
  core.handleEscapePressed();
  const coin = generateTrinket(MAPS_CONFIG[0]!, () => 0, 'RUSTY COIN');
  core.inventory.push(coin);
  core.activateTownBuilding('blacksmith');
  core.update(makeInput([], ['KeyS']), 0.016);
  core.shopCursor = core.inventory.length - 1;
  const goldBeforeCoin = core.gold;
  core.update(makeInput(['confirm'], ['Enter']), 0.016);
  assert.equal(core.gold, goldBeforeCoin + coin.value);
});

test('Layout Swap: MAP MAIN default geometry, [V] toggle in Title/Town/Dungeon, modifier guard, persistence & old save migration', () => {
  clearSaveData();

  // Exact panel dimensions check for 80x25 in both modes with zero overlap
  const mapMain = computeHudLayout(80, 25, 'mapMain');
  assert.deepEqual(mapMain.map, { x: 1, y: 1, w: 51, h: 11 });
  assert.deepEqual(mapMain.view3d, { x: 52, y: 1, w: 27, h: 8 });
  assert.deepEqual(mapMain.status, { x: 52, y: 9, w: 27, h: 7 });
  assert.deepEqual(mapMain.chronicle, { x: 1, y: 16, w: 51, h: 8 });
  assert.deepEqual(mapMain.skills, { x: 1, y: 12, w: 51, h: 3 });
  assert.deepEqual(mapMain.questJournal, { x: 52, y: 16, w: 27, h: 8 });

  const viewMain = computeHudLayout(80, 25, 'viewMain');
  assert.deepEqual(viewMain.view3d, { x: 1, y: 1, w: 42, h: 22 });
  assert.deepEqual(viewMain.map, { x: 44, y: 1, w: 35, h: 10 });
  assert.deepEqual(viewMain.status, { x: 44, y: 11, w: 35, h: 7 });
  assert.deepEqual(viewMain.chronicle, { x: 44, y: 18, w: 35, h: 5 });

  // Title defaults to MAP MAIN and toggles via KeyV (ignored when Ctrl/Alt/Meta held)
  const titleCore = new CryptOfEchoes2Core(false);
  assert.equal(titleCore.screen, 'title');
  assert.equal(titleCore.layoutMode, DEFAULT_LAYOUT_MODE);
  assert.equal(titleCore.layoutMode, 'mapMain');

  titleCore.update(
    {
      ...makeInput([], ['KeyV']),
      isCodeHeld: (c) => c === 'ControlLeft',
    },
    0.016
  );
  assert.equal(titleCore.layoutMode, 'mapMain');

  titleCore.update(makeInput([], ['KeyV']), 0.016);
  assert.equal(titleCore.layoutMode, 'viewMain');
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, titleCore);
  assert.ok(gridText(grid).includes('3D VIEW MAIN'));

  // Town toggles via KeyV and persists in save
  const core = new CryptOfEchoes2Core(true);
  assert.equal(core.screen, 'town');
  assert.equal(core.layoutMode, 'mapMain');
  renderCryptOfEchoes2(grid, core);
  let townTxt = gridText(grid);
  assert.ok(townTxt.includes('EMBERFALL TOWN MAP'));
  assert.ok(townTxt.includes('EMBERFALL SQUARE'));
  assert.ok(townTxt.includes('[V] VIEW'));
  assert.equal(/[░▒▓]/.test(townTxt), false);

  // Switch to viewMain in Town, save & reload -> remembers 'viewMain'
  core.update(makeInput([], ['KeyV']), 0.016);
  assert.equal(core.layoutMode, 'viewMain');
  core.autosave();
  const reloaded = new CryptOfEchoes2Core();
  assert.equal(reloaded.loadFromSave(), true);
  assert.equal(reloaded.layoutMode, 'viewMain');

  // Switch back to mapMain in Dungeon
  reloaded.enterDungeonMap(0, 1, true);
  reloaded.update(makeInput([], ['KeyV']), 0.016);
  assert.equal(reloaded.layoutMode, 'mapMain');
  renderCryptOfEchoes2(grid, reloaded);
  const dngTxt = gridText(grid);
  assert.ok(dngTxt.includes('FL.1 MAP'));
  assert.ok(dngTxt.includes('3D ['));
  assert.ok(dngTxt.includes('KEY:'));
  assert.ok(dngTxt.includes('?QST'));
  assert.equal(/[░▒▓]/.test(dngTxt), false);

  // Old save without layoutMode migrates to default 'mapMain'
  writeSaveData({
    version: 1,
    heroName: 'MIGRATE',
    playerSymbol: '@',
    playerColorId: 'yellow',
    hasProfile: true,
    level: 2,
    exp: 10,
    hp: 30,
    ep: 20,
    gold: 50,
    stats: { str: 5, agi: 5, vit: 5, ene: 5 },
    unspentPoints: 0,
    equipped: { weapon: null, armor: null, charm: null },
    inventory: [],
    activeQuests: [],
    completedQuestIds: [],
    defeatedBossMapIds: [],
    highestMapIndex: 0,
    location: 'town',
    currentMapIndex: 0,
    currentFloor: 1,
    visitSeed: 10,
    slainCount: 0,
    savedAt: Date.now(),
  });
  const legacy = new CryptOfEchoes2Core();
  assert.equal(legacy.loadFromSave(), true);
  assert.equal(legacy.layoutMode, 'mapMain');
});

test('Layout Swap: Compact 30x10 3D viewport & upgraded Main Map dim-vs-bright rooms, whole Town Y fit, and sprite fallback work cleanly', () => {
  const core = new CryptOfEchoes2Core(true);
  assert.equal(core.layoutMode, 'mapMain');
  const layout = computeHudLayout(80, 25, 'mapMain');
  const grid = new CharGrid();

  // Town Map 28x13 renders whole vertically without scrolling & shows Guild quest cue
  renderCryptOfEchoes2(grid, core);
  assert.equal(grid.get(layout.map.x, layout.map.y)?.char, '┌');
  assert.equal(grid.get(layout.view3d.x, layout.view3d.y)?.char, '┌');
  assert.ok(gridText(grid).includes('[!]GUILD'));

  // Room vs Corridor in 30x10 3D viewport + compact monster sprite fallback without clipping box border
  const roomRows = [
    '#######',
    '#.....#',
    '#.....#',
    '#.....#',
    '#.....#',
    '#######',
  ];
  const fl = buildControlledFloor(roomRows, { x: 1, y: 1, w: 5, h: 4, name: 'Vault' });
  fl.visited[1]![1] = true;
  fl.visited[5]![6] = false; // unexplored tile
  fl.monsters.push({
    uid: 'giant_test',
    templateId: 'boss_test',
    def: {
      id: 'boss_test',
      name: 'OVERSIZED WYRM',
      shortGlyph: 'W',
      hp: 40,
      atk: 5,
      def: 1,
      exp: 50,
      goldMin: 10,
      goldMax: 10,
      special: 'none',
      // Intentionally huge spriteNear (wider/taller than 28x8) -> must fall back to compact spriteMid!
      spriteNear: Array.from({ length: 12 }, () => 'WWWWWWWWWWWWWWWWWWWWWW'),
      spriteMid: [' /W\\ ', '<[W]>'],
      spriteFar: 'W',
    },
    x: 3,
    y: 3,
    hp: 40,
    maxHp: 40,
    awake: true,
    dead: false,
    turnCounter: 0,
    isBoss: true,
  });

  core.floorStates[core.floorKey(core.currentMapConfig.id, 1)] = fl;
  core.screen = 'dungeon';
  core.returnScreen = 'dungeon';
  core.transition.active = false;
  core.playerPos = { x: 3, y: 4, facing: 0 }; // monster 1 tile ahead at (3,3)

  renderCryptOfEchoes2(grid, core);
  // Check 3D box frame borders remain completely intact (not overwritten by oversized spriteNear)
  assert.equal(grid.get(layout.view3d.x, layout.view3d.y + 4)?.char, '│');
  assert.equal(grid.get(layout.view3d.x + layout.view3d.w - 1, layout.view3d.y + 4)?.char, '│');
  assert.equal(grid.get(layout.view3d.x + 1, layout.view3d.y + layout.view3d.h - 1)?.char, '─');
  assert.ok(viewportAllText(grid, layout.view3d).includes('<[W]>'));
  assert.ok(gridText(grid).includes('POS:(03,04) N VAULT'));
  assert.equal(/[░▒▓]/.test(gridText(grid)), false);
});

function makeHeldInput(
  justPressedActions: InputAction[] = [],
  heldActions: InputAction[] = [],
  codes: string[] = []
): InputState {
  const jp = new Set<InputAction>(justPressedActions);
  const hd = new Set<InputAction>([...justPressedActions, ...heldActions]);
  const cs = new Set<string>(codes);
  return {
    justPressed: jp,
    held: hd,
    heldCodes: cs,
    justPressedCodes: cs,
    anyKeyJustPressed: jp.size > 0 || cs.size > 0,
    has: (a) => jp.has(a),
    isHeld: (a) => hd.has(a),
    isCodeHeld: (c) => cs.has(c),
    wasCodeJustPressed: (c) => cs.has(c),
  };
}

test('Polishing: held-forward keeps moving when turning left/right, forests are walkable with slowdown, and kill quests show habitat + blinking TAB indicator', () => {
  const core = new CryptOfEchoes2Core(true);

  // 1. Holding forward while pressing right/left does NOT stop walking
  // Stand in open plains north of bridge: region (99, 30)
  core.townPos = { x: 99 - TOWN_ORIGIN_X, y: 30 - TOWN_ORIGIN_Y, facing: 0 };
  core.overworldMonsters = [];
  // Step north once with initial press
  core.update(makeHeldInput(['up'], ['up']), 0.016);
  const afterStep1Y = core.townPos.y;
  assert.equal(afterStep1Y, 29 - TOWN_ORIGIN_Y);

  // Tap 'right' mid-stride while ONLY holding 'up' (no 'up' justPressed event, as in browsers)
  const beforeTurnStepX = core.townPos.x;
  const beforeTurnStepY = core.townPos.y;
  core.update(makeHeldInput(['right'], ['up']), 0.016);
  assert.equal(core.townPos.facing, 1);
  // Continuing to hold 'up' without re-pressing keeps walking East in the new direction
  core.update(makeHeldInput([], ['up']), 0.16);
  assert.equal(core.townPos.x, beforeTurnStepX + 1);
  assert.equal(core.townPos.y, beforeTurnStepY);

  // Also works in dungeon
  core.enterDungeonMap(0, 1, true);
  const fl = core.activeFloor!;
  fl.monsters = [];
  fl.tiles[2]![2] = '.';
  fl.tiles[2]![3] = '.';
  fl.tiles[1]![2] = '.';
  core.playerPos = { x: 2, y: 3, facing: 0 };
  core.update(makeHeldInput(['up'], ['up']), 0.016);
  assert.equal(core.playerPos.y, 2);
  core.update(makeHeldInput(['right'], ['up']), 0.2);
  assert.equal(core.playerPos.facing, 1);
  assert.equal(core.playerPos.x, 3);

  // 2. Forest tiles '&' and '%' are walkable (while '|' stays unwalkable) and slow movement down
  assert.equal(isWalkable('&'), true);
  assert.equal(isWalkable('%'), true);
  assert.equal(isWalkable('|'), false);

  const core2 = new CryptOfEchoes2Core(true);
  core2.overworldMonsters = [];
  // Find a pine/oak tree inside Whispering Woods (west forest)
  let treeRX = -1;
  let treeRY = -1;
  for (let ry = 55; ry < 80 && treeRX < 0; ry++) {
    for (let rx = 38; rx < 65; rx++) {
      const t = EMBERFALL_REGION_ROWS[ry]![rx]!;
      const nextT = EMBERFALL_REGION_ROWS[ry - 1]![rx]!;
      if ((t === '&' || t === '%') && (nextT === '&' || nextT === '%' || isWalkable(nextT))) {
        treeRX = rx;
        treeRY = ry;
        break;
      }
    }
  }
  assert.ok(treeRX > 0, 'Expected walkable tree inside Whispering Woods');
  assert.equal(isForestSlowAt(treeRX, treeRY), true);

  // Stepping into forest sets slower cooldown (> 0.20s so 0.16s wait does NOT step yet, 0.25s later does)
  core2.townPos = { x: treeRX - TOWN_ORIGIN_X, y: treeRY + 1 - TOWN_ORIGIN_Y, facing: 0 };
  core2.update(makeHeldInput(['up'], ['up']), 0.016);
  const onTreeY = core2.townPos.y;
  assert.equal(onTreeY, treeRY - TOWN_ORIGIN_Y);
  // After 0.16s (enough on normal ground), still on forest tile because forest slows player down
  core2.update(makeHeldInput([], ['up']), 0.16);
  assert.equal(core2.townPos.y, onTreeY);
  // After another 0.22s (total 0.38s), advances onto next tile
  core2.update(makeHeldInput([], ['up']), 0.22);
  assert.equal(core2.townPos.y, onTreeY - 1);

  // 3. Kill-monster quests show where most are found & [TAB] map displays blinking current quest indicator
  const core3 = new CryptOfEchoes2Core(true);
  const wolfQuest = QUESTS_CONFIG.find((q) => q.id === 'sq_wolves')!;
  const wolfHab = getQuestHabitatInfo(core3.overworldMonsters, wolfQuest);
  assert.ok(wolfHab.primaryHotspot !== null);
  assert.ok(
    wolfHab.shortLabel.includes('WHISPER') || wolfHab.shortLabel.includes('GROVE'),
    `Expected forest habitat label, got ${wolfHab.shortLabel}`
  );

  // Guild panel shows FIND: habitat hint for kill quests
  core3.activateTownBuilding('guild');
  const wolfIdx = core3.getAllGuildQuests('all').findIndex((q) => q.def.id === 'sq_wolves');
  assert.ok(wolfIdx >= 0);
  core3.guildCursor = wolfIdx;
  const grid = new CharGrid();
  renderCryptOfEchoes2(grid, core3);
  const guildTxt = gridText(grid);
  assert.ok(guildTxt.includes('FIND:'));
  assert.ok(guildTxt.includes('WHISPER') || guildTxt.includes('GROVE'));

  // Accept wolf quest -> shows habitat in log & blinking indicator on [TAB] Town Atlas
  assert.equal(core3.acceptQuest('sq_wolves'), true);
  assert.ok(core3.logs.some((l) => l.includes('MOST FOUND:')));

  core3.handleEscapePressed(); // exit guild
  core3.update(makeInput([], ['Tab']), 0.016);
  assert.equal(core3.screen, 'fullMap');

  core3.clock = 0.0; // blink phase A (inverseBright)
  renderCryptOfEchoes2(grid, core3);
  const mapTxt = gridText(grid);
  assert.ok(mapTxt.includes('QUEST: Hunt Timber Wolves'));
  assert.ok(mapTxt.includes('?=QUEST(BLINK)'));
  const invQuestCellsA = grid.cells.filter((c) => c.char === '?' && c.color === 'inverseBright').length;
  assert.ok(invQuestCellsA >= 1, 'Expected blinking inverseBright ? quest marker in phase A');

  core3.clock = 0.4; // blink phase B (non-inverse)
  renderCryptOfEchoes2(grid, core3);
  const invQuestCellsB = grid.cells.filter((c) => c.char === '?' && c.color === 'inverseBright').length;
  assert.equal(invQuestCellsB, 0, 'Expected quest marker to toggle off inverseBright in phase B');
});

test('Respawn & Density: monsters respawn on timer, outer region density is high with quest targets, and city perimeter remains monster-free', () => {
  clearSaveData();
  const core = new CryptOfEchoes2Core(true);

  // 1. Overworld respawn config is fast & responsive, and outer monster count is plentiful
  assert.ok(OVERWORLD_MONSTER_CONFIG.respawnMinutes <= 2);
  assert.ok(OVERWORLD_MONSTER_CONFIG.respawnMinPlayerDist <= 10);
  assert.ok(core.overworldMonsters.length >= 90, `Expected >= 90 outer monsters, got ${core.overworldMonsters.length}`);

  // Zero monsters spawn inside or near Emberfall City perimeter
  const nearCitySpawns = core.overworldMonsters.filter((m) => isNearEmberfallCity(m.rx, m.ry));
  assert.equal(nearCitySpawns.length, 0, 'Expected no monsters near Emberfall City');

  // Quest targets appear in healthy quantities (never just 1)
  const ratCount = core.overworldMonsters.filter((m) => m.templateId === 'rat').length;
  const wolfCount = core.overworldMonsters.filter((m) => m.templateId === 'wolf').length;
  const skelCount = core.overworldMonsters.filter((m) => m.templateId === 'skeleton').length;
  assert.ok(ratCount >= 6, `Expected >= 6 rats, got ${ratCount}`);
  assert.ok(wolfCount >= 5, `Expected >= 5 wolves, got ${wolfCount}`);
  assert.ok(skelCount >= 4, `Expected >= 4 skeletons, got ${skelCount}`);

  // 2. Killing an overworld monster sets deadAt and it respawns automatically via update() once timer elapses
  const target = core.overworldMonsters.find((m) => m.templateId === 'wolf')!;
  target.dead = true;
  target.hp = 0;
  target.deadAt = Date.now() - OVERWORLD_MONSTER_CONFIG.respawnMinutes * 60_000 - 1000;
  // Player is in Emberfall Town (farther than respawnMinPlayerDist from forest)
  core.update(makeInput(), 1.1);
  assert.equal(target.dead, false);
  assert.equal(target.hp, target.maxHp);

  // 3. Dungeon non-boss monsters record deadAt and respawn after RESPAWN_TIMER_MINUTES when player is away
  assert.ok(RESPAWN_TIMER_MINUTES > 0);
  core.enterDungeonMap(0, 1, true);
  const fl = core.activeFloor!;
  const dFoe = fl.monsters.find((m) => !m.isBoss)!;
  dFoe.x = core.playerPos.x + DX[core.playerPos.facing]!;
  dFoe.y = core.playerPos.y + DY[core.playerPos.facing]!;
  dFoe.hp = 1;
  dFoe.def = { ...dFoe.def, def: 0 };
  core.stats.agi = 30;
  for (let i = 0; i < 6 && !dFoe.dead; i++) {
    core.update(makeInput(['confirm'], ['Space']), 0.016);
  }
  assert.equal(dFoe.dead, true);
  assert.ok((dFoe.deadAt ?? 0) > 0);

  // Move dFoe spawn far enough away or simulate elapsed respawn time while player is at spawn (>6 tiles from anchor)
  const spIdx = fl.monsters.indexOf(dFoe);
  const anchor = fl.monsterSpawns[spIdx]!;
  if (Math.hypot(core.playerPos.x - anchor.x, core.playerPos.y - anchor.y) < 6) {
    anchor.x = fl.width - 2;
    anchor.y = fl.height - 2;
    fl.tiles[anchor.y]![anchor.x] = '.';
  }
  dFoe.deadAt = Date.now() - RESPAWN_TIMER_MINUTES * 60_000 - 1000;
  core.update(makeInput(), 1.1);
  assert.equal(dFoe.dead, false);
  assert.equal(dFoe.hp, dFoe.maxHp);
});





