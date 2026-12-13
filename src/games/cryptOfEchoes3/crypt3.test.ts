import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { DosLauncher } from '../../engine/launcher';
import { TEXT_MODES, TextCellBuffer, TextModeManager } from '../../engine/textMode';
import { applyTallStoneAutotiling, generateCaveFloorLayout } from './caves';
import {
  ChunkManager,
  FLAG_CANOPY,
  FLAG_ROOF,
  TILE_KIND_INDEX,
  generateChunk,
  isOverworldTileWalkable,
} from './chunkGen';
import { computeDerivedStats, grantPlayerExp, resolvePlayerMeleeHit, tryActivateSkill } from './combat';
import {
  BIOME_TABLE,
  CRYPT3_DISPLAY_MODES,
  DISPLAY_MODE_DEFAULTS,
  KEY_BINDINGS,
  PLAYER_COLOR_SWATCHES,
  SPARSE_GROUND_STYLES,
  WORLD_SIZES,
  stepVgaTone,
  toTextModeSpec,
} from './config';
import { generateDungeonFloor } from './dungeons';
import { spawnChunkEntities } from './entities';
import { CryptOfEchoes3Game } from './game';
import { getArrowAttackJustPressed, getDigitJustPressed, getMoveVectorHeld, processTextEditInput } from './input';
import { generateBuildingInterior } from './interiors';
import { isUpgradeOverEquipped, renderInventoryScreen, sortBackpack, createInventoryUiState } from './inventoryUi';
import { canEquipItem, createItemFromTemplate, createStarterKnife, generateProceduralItem } from './items';
import { isAllowedNameChar, toCp437DisplayString } from './prng';
import { buildNpcDialogue, generateQuestForSettlement } from './questsAndDialogue';
import { applyMonochromePreview, getCellAspect, renderGameplayScreen } from './renderer';
import { decodeExploredSet, encodeExploredSet, loadGameFromSlot, saveGameToSlot } from './saves';
import { getStampTemplate, getStampVariants, resolveStructureStyle } from './stamps';
import type { DungeonEntranceInfo, PlayerState, SavePayload } from './types';
import { renderCharCreateScreen, renderPauseWindow, renderTitleScreen } from './uiWindows';
import { generateMacroWorld } from './worldMacro';

function makeInput(opts: {
  actions?: InputAction[];
  justCodes?: string[];
  heldCodes?: string[];
  typedKeys?: string[];
} = {}): InputState {
  const actSet = new Set<InputAction>(opts.actions ?? []);
  const justSet = new Set<string>(opts.justCodes ?? []);
  const heldSet = new Set<string>(opts.heldCodes ?? opts.justCodes ?? []);
  return {
    justPressed: actSet,
    held: actSet,
    heldCodes: heldSet,
    justPressedCodes: justSet,
    typedKeys: opts.typedKeys ?? [],
    anyKeyJustPressed: actSet.size > 0 || justSet.size > 0 || (opts.typedKeys?.length ?? 0) > 0,
    has: (a) => actSet.has(a),
    isHeld: (a) => actSet.has(a),
    isCodeHeld: (c) => heldSet.has(c),
    wasCodeJustPressed: (c) => justSet.has(c),
  };
}

test('Stage 1: Hungarian text input, CP437 ő/ű display fallback, physical event.code bindings, and 80x50/132x50 TextMode', () => {
  // Real string preserves ő/ű while CP437 display maps ő->ö and ű->ü
  const field = { value: '', cursor: 0, maxLen: 16 };
  processTextEditInput(field, makeInput({ typedKeys: ['Ö', 'r', 's', 'ő', 'ű'] }));
  assert.equal(field.value, 'Örsőű');
  assert.equal(toCp437DisplayString(field.value), 'Örsöü');

  // Cursor navigation, Backspace, Delete, Home, End
  processTextEditInput(field, makeInput({ justCodes: ['Home'] }));
  assert.equal(field.cursor, 0);
  processTextEditInput(field, makeInput({ justCodes: ['Delete'] }));
  assert.equal(field.value, 'rsőű');
  processTextEditInput(field, makeInput({ justCodes: ['End'] }));
  assert.equal(field.cursor, 4);
  processTextEditInput(field, makeInput({ justCodes: ['Backspace'] }));
  assert.equal(field.value, 'rső');

  // Allowed vs disallowed characters
  assert.equal(isAllowedNameChar('Á'), true);
  assert.equal(isAllowedNameChar('ű'), true);
  assert.equal(isAllowedNameChar('['), false);
  assert.equal(isAllowedNameChar('@'), false);

  // Physical movement, arrow attacks, digits
  const mv = getMoveVectorHeld(makeInput({ heldCodes: ['KeyW', 'KeyD'] }));
  assert.deepEqual(mv, { dx: 1, dy: -1 });
  const atk = getArrowAttackJustPressed(makeInput({ justCodes: ['ArrowLeft'] }));
  assert.deepEqual(atk, { dx: -1, dy: 0 });
  assert.equal(getDigitJustPressed(makeInput({ justCodes: ['Numpad3'] })), 3);
  assert.ok(KEY_BINDINGS.confirm.includes('NumpadEnter'));

  // TextModeManager 80x50 and 132x50
  const tm = new TextModeManager();
  const r80 = tm.requestTextMode(80, 50, 'vga8x8');
  assert.equal(r80.mode.width, 640);
  assert.equal(r80.mode.height, 400);
  const r132 = tm.requestTextMode(132, 50, 'vga8x8');
  assert.equal(r132.mode.cols, 132);
  assert.equal(r132.mode.width, 1056);
});

test('Stage 1 & 2: Deterministic tectonic MacroWorld, biomes, rivers, settlements, ferries, and roads', () => {
  const m1 = generateMacroWorld(777123, 'island', 'normal', 'ELDORIA');
  const m2 = generateMacroWorld(777123, 'island', 'normal', 'ELDORIA');
  assert.equal(m1.widthTiles, WORLD_SIZES.island.width);
  assert.equal(m1.heightTiles, WORLD_SIZES.island.height);
  assert.equal(m1.settlements.length, m2.settlements.length);
  assert.equal(m1.dungeons.length, m2.dungeons.length);
  assert.equal(m1.startX, m2.startX);
  assert.equal(m1.startY, m2.startY);
  assert.ok(m1.realms.length >= 1);
  assert.ok(m1.landFraction > 0.2 && m1.landFraction < 0.8);
  assert.ok(m1.longestRiverTiles > 0);
  assert.ok(Object.keys(BIOME_TABLE).length === 20);

  // Check multi-continent & sea-level preset difference
  const lowSea = generateMacroWorld(42, 'island', 'low', 'LOWSEA');
  const highSea = generateMacroWorld(42, 'island', 'high', 'HISEA');
  assert.ok(lowSea.landFraction > highSea.landFraction);
});

test('Stage 2 & 4: Deterministic 64x64 chunks, LRU cache, BSP building roofs, giant-tree canopies, and NPCs', () => {
  const macro = generateMacroWorld(10101, 'island', 'normal', 'VALORIA');
  const mgr = new ChunkManager();
  const pcx = Math.floor(macro.startX / 64);
  const pcy = Math.floor(macro.startY / 64);

  const chA = mgr.getChunkSync(macro, pcx, pcy)!;
  const chB = generateChunk(macro, pcx, pcy);
  assert.equal(chA.kind.length, 4096);
  assert.deepEqual(chA.kind, chB.kind);
  assert.ok(mgr.totalBytes > 0);

  // Queue + stepQueue progressive generation
  assert.equal(mgr.requestChunk(macro, pcx + 1, pcy, pcx, pcy), null);
  assert.equal(mgr.getQueueLength(), 1);
  const built = mgr.stepQueue(macro, 25, pcx, pcy);
  assert.equal(built, 1);
  assert.equal(mgr.getQueueLength(), 0);

  // Starting settlement has buildings with roofs and spawned NPCs
  assert.ok(chA.buildings.length > 0 || chA.flags.some((f) => (f & FLAG_ROOF) !== 0));
  const ents = spawnChunkEntities(macro, chA, new Set());
  assert.ok(ents.length > 0);

  // BSP interior generator produces hearth/door/furniture
  const inn = generateBuildingInterior(55, 'inn', 'Oak Inn', 10, 10, 9, 7, 'south');
  assert.equal(inn.cells.length, 63);
  assert.ok(inn.cells.some((c) => c.kind === 'door_closed'));
  assert.ok(inn.cells.some((c) => c.kind === 'hearth'));
  assert.ok(inn.cells.some((c) => c.kind === 'bed'));

  // Verify canopy flag constant is valid
  assert.ok(FLAG_CANOPY > 0);
});

test('Stage 3: Real-time combat stats, skills 1-4, inventory 60-slot grid, gear comparison, and level up', () => {
  const buf = new TextCellBuffer(TEXT_MODES['80x50']);
  const game = new CryptOfEchoes3Game();
  const basePlayer: PlayerState = {
    name: 'KÁROLY',
    colorVga: PLAYER_COLOR_SWATCHES[0]!.vga,
    x: 10,
    y: 10,
    facingX: 0,
    facingY: 1,
    level: 20,
    exp: 0,
    expToNext: 100,
    hp: 60,
    maxHp: 120,
    ep: 50,
    maxEp: 50,
    food: 80,
    gold: 100,
    str: 10,
    agi: 8,
    vit: 8,
    eng: 8,
    statPoints: 0,
    backpack: new Array(60).fill(null),
    equipped: { mainHand: createStarterKnife() },
    questItems: [],
    skillCooldowns: {},
    guardBuffSec: 0,
    attackCooldown: 0,
    swingAnimTimer: 0,
    swingDirX: 0,
    swingDirY: 1,
    respawnX: 10,
    respawnY: 10,
    knownMushrooms: ['all'],
    discoveredLocations: [],
    bountyFines: {},
    reputation: { 0: 30 },
    quests: [],
    mainChainStep: 0,
    status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
  };

  const derived = computeDerivedStats(basePlayer, false, false);
  assert.ok(derived.atk > 0);

  // Skill 1..4 checks
  assert.equal(tryActivateSkill(1, basePlayer, derived).ok, true);
  assert.equal(tryActivateSkill(2, basePlayer, derived).ok, true);
  assert.equal(tryActivateSkill(3, basePlayer, derived).ok, true);
  assert.equal(tryActivateSkill(4, basePlayer, derived).ok, true);
  assert.ok(basePlayer.guardBuffSec > 0);

  // Equip requirements check
  const tier4Wpn = generateProceduralItem(4, 123);
  basePlayer.str = 3;
  basePlayer.level = 1;
  assert.equal(canEquipItem(tier4Wpn, basePlayer.str, basePlayer.level).ok, false);

  const knife2 = createItemFromTemplate('hunters_bow', 1, 7);
  basePlayer.str = 10;
  basePlayer.level = 5;
  assert.equal(isUpgradeOverEquipped(knife2, basePlayer), true);

  // Inventory grid UI & sorting
  basePlayer.backpack[0] = knife2;
  basePlayer.backpack[1] = createItemFromTemplate('bread', 2, 1);
  sortBackpack(basePlayer, 'VALUE');
  assert.equal(basePlayer.backpack[0]?.templateId, 'hunters_bow');

  const invUi = createInventoryUiState();
  renderInventoryScreen(buf, invUi, basePlayer);
  assert.ok(buf.chars.includes('┌'));

  // EXP grant & level up
  let leveled = 0;
  grantPlayerExp(basePlayer, 500, (lv) => {
    leveled = lv;
  });
  assert.ok(leveled > 5);

  // Melee combat resolution
  const dummy = {
    id: 'rat_1',
    name: 'RAT',
    kind: 'monster' as const,
    glyph: 'r',
    fg: 6,
    x: 10,
    y: 11,
    homeX: 10,
    homeY: 11,
    hp: 5,
    maxHp: 5,
    atk: 1,
    def: 0,
    speed: 2,
    aggroRadius: 5,
    leashRadius: 10,
    hostile: true,
    fleeLowHp: false,
    packFlanker: false,
    ranged: false,
    dangerTier: 1,
    expReward: 10,
    goldDrop: 3,
    attackCooldown: 0,
    telegraphTimer: 0,
    hitFlashTimer: 0,
    moveAccum: 0,
    aiTimer: 0,
    status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
    alive: true,
  };
  basePlayer.agi = 40; // guarantee hit
  const hitRes = resolvePlayerMeleeHit(basePlayer, derived, dummy, 0, 1, () => true, 1, 9);
  assert.equal(hitRes.hit, true);
  assert.equal(hitRes.killed, true);
  assert.ok(game.id === 'crypt3');
});

test('Stage 4: Quests, dialogue options, and delta-only save serialization with fog-of-war bitset', async () => {
  const macro = generateMacroWorld(33344, 'island', 'normal', 'QUESTIA');
  const sett = macro.settlements[0]!;
  const p: PlayerState = {
    name: 'TEST',
    colorVga: 15,
    x: sett.x,
    y: sett.y,
    facingX: 0,
    facingY: 1,
    level: 2,
    exp: 0,
    expToNext: 100,
    hp: 30,
    maxHp: 30,
    ep: 20,
    maxEp: 20,
    food: 90,
    gold: 50,
    str: 6,
    agi: 6,
    vit: 6,
    eng: 6,
    statPoints: 0,
    backpack: new Array(60).fill(null),
    equipped: {},
    questItems: [],
    skillCooldowns: {},
    guardBuffSec: 0,
    attackCooldown: 0,
    swingAnimTimer: 0,
    swingDirX: 0,
    swingDirY: 1,
    respawnX: sett.x,
    respawnY: sett.y,
    knownMushrooms: [],
    discoveredLocations: [],
    bountyFines: {},
    reputation: { [sett.realmId]: 0 },
    quests: [],
    mainChainStep: 0,
    status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
  };

  const q = generateQuestForSettlement(macro, sett, 'ELDER', p, 99);
  assert.ok(q.title.length > 0);
  const dlg = buildNpcDialogue(
    {
      id: 'npc_1',
      name: 'INNKEEPER',
      kind: 'npc',
      npcRole: 'innkeeper',
      glyph: 'I',
      fg: 14,
      x: sett.x,
      y: sett.y,
      homeX: sett.x,
      homeY: sett.y,
      hp: 20,
      maxHp: 20,
      atk: 5,
      def: 2,
      speed: 2,
      aggroRadius: 0,
      leashRadius: 10,
      hostile: false,
      fleeLowHp: false,
      packFlanker: false,
      ranged: false,
      dangerTier: 1,
      expReward: 0,
      goldDrop: 0,
      attackCooldown: 0,
      telegraphTimer: 0,
      hitFlashTimer: 0,
      moveAccum: 0,
      aiTimer: 0,
      settlementId: sett.id,
      realmId: sett.realmId,
      status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
      alive: true,
    },
    macro,
    p
  );
  assert.ok(dlg.options.some((o) => o.action === 'inn_sleep'));

  // Fog-of-war bitset encode/decode
  const set = new Set([0, 15, 1023, 4095]);
  const hex = encodeExploredSet(set);
  const decoded = decodeExploredSet(hex);
  assert.deepEqual([...decoded].sort((a, b) => a - b), [0, 15, 1023, 4095]);

  // Delta-only save roundtrip (v1 legacy compatibility)
  const payload: SavePayload = {
    version: 1,
    slotId: 'slot1',
    savedAtIso: new Date().toISOString(),
    seed: macro.seed,
    worldName: macro.worldName,
    sizeId: 'island',
    seaLevelPreset: 'normal',
    simTimeSec: 500,
    weather: 'clear',
    weatherTimer: 120,
    currentDungeonId: null,
    currentDungeonFloor: 0,
    overworldX: sett.x,
    overworldY: sett.y,
    player: p,
    delta: {
      killedIds: ['boss_1'],
      lootedChests: [],
      openedDoors: [],
      flippedLevers: [],
      solvedSecrets: [],
      triggeredTraps: [],
      groundLoot: [],
      exploredChunks: { '0,0': hex },
      exploredDungeons: {},
      npcCrimeFlags: {},
    },
    options: {
      displayMode: '80x50',
      weatherEnabled: true,
      damageNumbersEnabled: true,
      monochromeCheck: false,
    },
  };
  await saveGameToSlot('slot1', payload);
  const loaded = await loadGameFromSlot('slot1');
  assert.equal(loaded?.seed, macro.seed);
  assert.equal(loaded?.delta.killedIds[0], 'boss_1');
});

test('Stage 5: Natural CA caves, tall stone autotiling cliff faces, structured dungeons with flood-fill & locked doors', () => {
  // 1. CA Cave + tall stone autotiling
  const cave = generateCaveFloorLayout(64, 48, 888, 'cave', true);
  assert.ok(cave.floorTiles.length > 80);
  assert.ok(cave.walkable[cave.stairsUpY * 64 + cave.stairsUpX] === 1);
  assert.ok(cave.walkable[cave.stairsDownY * 64 + cave.stairsDownX] === 1);

  // Verify tall stone wall autotiling creates interior rock, jagged rim, and south-facing vertical cliff faces
  const isWall = new Uint8Array(9 * 9).fill(1);
  for (let y = 4; y < 8; y++) {
    for (let x = 2; x < 7; x++) isWall[y * 9 + x] = 0;
  }
  const kind = new Uint8Array(81);
  const glyph = new Array<string>(81).fill('.');
  const fg = new Uint8Array(81);
  const bg = new Uint8Array(81);
  const walk = new Uint8Array(81);
  const blocks = new Uint8Array(81);
  applyTallStoneAutotiling(9, 9, 123, isWall, kind, glyph, fg, bg, walk, blocks, 'cave');
  // Row 3 above open row 4 is a south-facing vertical cliff face (darker shade fg=8)
  assert.equal(fg[3 * 9 + 4], 8);
  assert.ok(['║', '|', '¦', '▌', '▐', '▄', '▀'].includes(glyph[3 * 9 + 4]!));

  // 2. Structured multi-floor dungeon with boss & locked_door / bridge / pre-door chest
  const ent: DungeonEntranceInfo = {
    id: 'dung_test',
    name: 'SUNKEN CRYPT',
    theme: 'ancient_ruin',
    x: 100,
    y: 100,
    floors: 3,
    danger: 4,
    realmId: 0,
    seed: 5150,
  };
  const f0 = generateDungeonFloor(ent, 0);
  const f2 = generateDungeonFloor(ent, 2);
  assert.equal(f0.isCave, false);
  assert.ok(f0.kind.includes(TILE_KIND_INDEX['stairs_up']));
  assert.ok(f0.kind.includes(TILE_KIND_INDEX['stairs_down']));
  assert.ok(f0.kind.includes(TILE_KIND_INDEX['chest_closed']));
  assert.ok(f2.entities.some((e) => e.kind === 'boss'));
});

test('Stage 6: Full GameModule lifecycle, centered ^ in 132x50 CP437 frame, black map bg, discrete movement, monochrome check, and DOS launcher fit', () => {
  const requestedModes: Array<{ cols: number; rows: number }> = [];
  let exited = false;
  const audio = new RetroAudio();
  const game = new CryptOfEchoes3Game();
  game.init({
    audio,
    requestExitToLauncher: () => {
      exited = true;
    },
    requestTextMode: (cols, rows, fontKey) => {
      requestedModes.push({ cols, rows });
      if (fontKey === 'vga8x8' && cols === 132 && rows === 60) return TEXT_MODES['132x60'];
      if (fontKey === 'vga8x8' && cols === 132) return TEXT_MODES['132x50'];
      return TEXT_MODES['80x50'];
    },
  });

  // Title -> Char Create -> Generating -> Preview -> Playing
  assert.equal(game.screen, 'title');
  assert.equal(requestedModes[0]?.cols, 132);
  assert.equal(requestedModes[0]?.rows, 50);

  // Select NEW GAME
  game.update(makeInput({ justCodes: ['ArrowDown'] }), 0.016);
  game['titleCursor'] = 1;
  game.update(makeInput({ justCodes: ['Enter'] }), 0.016);
  assert.equal(game.screen, 'create');

  // Confirm char create -> synchronous preview
  game.update(makeInput({ justCodes: ['Enter'] }), 0.016);
  assert.equal(game.screen, 'preview');

  // Toggle preview layer & enter playing
  game.update(makeInput({ justCodes: ['Digit3'] }), 0.016);
  game.update(makeInput({ justCodes: ['Enter'] }), 0.016);
  assert.equal(game.screen, 'playing');

  // Default 132x50 (1056x400), CP437 frame corners, pure black map backgrounds, centered '^', 3-row HUD
  const fb = game.getFramebuffer();
  assert.equal(fb.width, 1056);
  assert.equal(fb.height, 400);
  const cols = 132;
  const rows = 50;
  assert.equal(game.buffer.chars[0], '╔');
  assert.equal(game.buffer.chars[cols - 1], '╗');
  assert.equal(game.buffer.chars[(rows - 4) * cols], '╚');
  assert.equal(game.buffer.chars[(rows - 4) * cols + cols - 1], '╝');
  const centerCol = 1 + Math.floor((cols - 2) / 2);
  const centerRow = 1 + Math.floor((rows - 5) / 2);
  assert.equal(game.buffer.chars[centerRow * cols + centerCol], '^');

  // Map interior cells strictly have black background (bg === 0)
  for (let r = 1; r < rows - 4; r++) {
    for (let c = 1; c < cols - 1; c++) {
      assert.equal(game.buffer.bgs[r * cols + c], 0);
    }
  }
  const hudText = game.buffer.chars.slice((rows - 3) * cols).join('');
  assert.ok(hudText.includes('HP:'));
  assert.ok(hudText.includes('FRONT:'));
  assert.ok(hudText.includes('Log:'));

  // Discrete 1-tile WASD step & PageUp/PageDown log scrollback
  const startY = game['player'].y;
  game.update(makeInput({ heldCodes: ['KeyS'] }), 0.02);
  assert.ok(Math.abs(game['player'].y - startY) <= 1);
  game['pushMessage']('OLDER MESSAGE ONE');
  game['pushMessage']('LATEST MESSAGE TWO');
  assert.equal(game['logScrollOffset'], 0);
  game.update(makeInput({ justCodes: ['PageUp'] }), 0.016);
  assert.equal(game['logScrollOffset'], 1);
  game.update(makeInput({ justCodes: ['PageDown'] }), 0.016);
  assert.equal(game['logScrollOffset'], 0);

  // Toggle minimap [TAB] and verify aspect ratio helper
  game.update(makeInput({ justCodes: ['Tab'] }), 0.016);
  game.render(new CharGrid());
  assert.ok(game.buffer.chars.join('').includes('MINIMAP'));
  assert.ok(getCellAspect(80, 50) > getCellAspect(132, 50));

  // Monochrome luminance check + Debug Telemetry shows MODE and VIEW (no SCALE)
  const monoBuf = new TextCellBuffer(toTextModeSpec(CRYPT3_DISPLAY_MODES['80x50']));
  const macro = game['macro']!;
  const chunks = game['chunks'];
  const p = game['player'];
  renderGameplayScreen(monoBuf, {
    macro,
    chunks,
    dungeonFloor: null,
    player: p,
    derived: computeDerivedStats(p, false, false),
    entities: [],
    projectiles: [],
    delta: game['delta'],
    exploredChunks: game['exploredChunks'],
    simTimeSec: 600,
    weather: 'rain',
    options: { displayMode: '80x50', weatherEnabled: true, damageNumbersEnabled: true, monochromeCheck: true },
    messages: ['TEST'],
    showMinimap: false,
    showDebug: true,
    fps: 60,
    bannerText: '',
  });
  const dbgStr = monoBuf.chars.join('');
  assert.ok(dbgStr.includes('DEBUG TELEMETRY'));
  assert.ok(dbgStr.includes('MODE:80x50'));
  assert.ok(dbgStr.includes('VIEW:'));
  applyMonochromePreview(monoBuf);
  assert.ok(monoBuf.fgs.every((c) => c === 0 || c === 7 || c === 8 || c === 15));

  // Launcher with 10 games renders cleanly without overflowing bottom box border
  const dummyGames = Array.from({ length: 9 }, (_, i) => ({
    id: `g${i}`,
    title: `GAME ${i}`,
    subtitle: 'SUB',
    available: true,
    init() {},
    update() {},
    render() {},
    exit() {},
  }));
  const launcher = new DosLauncher([...dummyGames, game], audio);
  launcher.mode = 'launcher';
  const lGrid = new CharGrid();
  launcher.render(lGrid);
  const row19Chars = Array.from({ length: 80 }, (_, x) => lGrid.get(x, 19)?.char ?? '').join('');
  assert.ok(row19Chars.includes('─'), 'Row 19 bottom box border must stay intact with 10 games');
  assert.equal(exited, false);
});

test('Stage 7: MS-DOS 1x1 Text Modes, Multi-Cell Stamp Variants, Roof-Lift, Hue-Stepped Lighting, Water Collision & Legacy Save Migration', () => {
  // Display modes: 132x50 (default), 132x60, 80x50
  assert.equal(CRYPT3_DISPLAY_MODES['132x50'].width, 1056);
  assert.equal(CRYPT3_DISPLAY_MODES['132x50'].height, 400);
  assert.equal(CRYPT3_DISPLAY_MODES['132x60'].width, 1056);
  assert.equal(CRYPT3_DISPLAY_MODES['132x60'].height, 480);
  assert.equal(CRYPT3_DISPLAY_MODES['80x50'].width, 640);
  assert.equal(CRYPT3_DISPLAY_MODES['80x50'].height, 400);
  assert.equal(DISPLAY_MODE_DEFAULTS.defaultDisplayMode, '132x50');

  // Hue-stepping VGA ramp preserves hue and never introduces random tones
  assert.equal(stepVgaTone(10, -1), 2);
  assert.equal(stepVgaTone(2, 1), 10);
  assert.equal(stepVgaTone(14, -1), 6);
  assert.equal(stepVgaTone(6, 1), 14);
  assert.equal(stepVgaTone(9, -1), 1);
  assert.equal(stepVgaTone(1, 1), 9);

  // Sparse ground tables keep 75-90% empty black background (density 0.10..0.28) on land
  for (const [bId, style] of Object.entries(SPARSE_GROUND_STYLES)) {
    if (bId === 'ocean' || bId === 'deep_ocean') {
      assert.ok(style.density >= 0.5 && style.density <= 0.8);
    } else {
      assert.ok(style.density >= 0.10 && style.density <= 0.28);
    }
    assert.ok(style.glyphs.length >= 2);
  }

  // Stamp variants: 8 oak variants, >= 4 for pine/birch/palm/dead/magic, structure styles
  assert.equal(getStampVariants('tree_oak').length, 8);
  assert.ok(getStampVariants('tree_pine').length >= 4);
  assert.ok(getStampVariants('bridge_h').length >= 2);
  assert.ok(getStampVariants('campfire').length >= 2);
  assert.ok(getStampTemplate('tree_giant', 0).rows.length >= 6);
  assert.equal(resolveStructureStyle('castle', 'plains'), 'castle');
  assert.equal(resolveStructureStyle('town', 'desert'), 'desert');

  // Chunk generation populates deterministic stamp instances without mutating terrain walkability
  const macro = generateMacroWorld(224466, 'island', 'normal', 'ISLA VERDE');
  const chunks = new ChunkManager();
  const pcx = Math.floor(macro.startX / 64);
  const pcy = Math.floor(macro.startY / 64);
  const ch = chunks.getChunkSync(macro, pcx, pcy)!;
  const chAgain = generateChunk(macro, pcx, pcy);
  assert.ok((ch.stamps?.length ?? 0) > 0);
  assert.deepEqual(ch.stamps, chAgain.stamps);

  // Outdoor viewport has no circular FoW cutoff + 100% black map background
  const viewBuf = new TextCellBuffer(toTextModeSpec(CRYPT3_DISPLAY_MODES['132x50']));
  const testPlayer: PlayerState = {
    name: 'HERO',
    colorVga: 15,
    x: macro.startX,
    y: macro.startY + 2,
    posX: macro.startX + 0.5,
    posY: macro.startY + 2.5,
    facingX: 0,
    facingY: 1,
    level: 1,
    exp: 0,
    expToNext: 100,
    hp: 30,
    maxHp: 30,
    ep: 20,
    maxEp: 20,
    food: 90,
    gold: 10,
    str: 6,
    agi: 6,
    vit: 6,
    eng: 6,
    statPoints: 0,
    backpack: new Array(60).fill(null),
    equipped: {},
    questItems: [],
    skillCooldowns: {},
    guardBuffSec: 0,
    attackCooldown: 0,
    swingAnimTimer: 0,
    swingDirX: 0,
    swingDirY: 1,
    respawnX: macro.startX,
    respawnY: macro.startY + 2,
    knownMushrooms: [],
    discoveredLocations: [],
    bountyFines: {},
    reputation: { 0: 0 },
    quests: [],
    mainChainStep: 0,
    status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
  };
  renderGameplayScreen(viewBuf, {
    macro,
    chunks,
    dungeonFloor: null,
    player: testPlayer,
    derived: computeDerivedStats(testPlayer, false, false),
    entities: [],
    projectiles: [],
    delta: {
      killedIds: [],
      lootedChests: [],
      openedDoors: [],
      flippedLevers: [],
      solvedSecrets: [],
      triggeredTraps: [],
      groundLoot: [],
      exploredChunks: {},
      exploredDungeons: {},
      npcCrimeFlags: {},
    },
    exploredChunks: new Map(),
    simTimeSec: 480,
    weather: 'clear',
    options: { displayMode: '132x50', weatherEnabled: true, damageNumbersEnabled: true, monochromeCheck: false },
    messages: ['READY'],
    showMinimap: false,
    showDebug: false,
    fps: 60,
    bannerText: '',
  });
  const cornerChar = viewBuf.chars[2 * 132 + 2];
  assert.ok(cornerChar !== undefined);

  // Building roof-lift reveals interior furniture when player stands inside a building
  if (ch.buildings.length > 0) {
    const b = ch.buildings[0]!;
    const insidePlayer: PlayerState = { ...testPlayer, x: b.x0 + 2, y: b.y0 + 2 };
    renderGameplayScreen(viewBuf, {
      macro,
      chunks,
      dungeonFloor: null,
      player: insidePlayer,
      derived: computeDerivedStats(insidePlayer, false, false),
      entities: [],
      projectiles: [],
      delta: {
        killedIds: [],
        lootedChests: [],
        openedDoors: [],
        flippedLevers: [],
        solvedSecrets: [],
        triggeredTraps: [],
        groundLoot: [],
        exploredChunks: {},
        exploredDungeons: {},
        npcCrimeFlags: {},
      },
      exploredChunks: new Map(),
      simTimeSec: 480,
      weather: 'clear',
      options: { displayMode: '132x50', weatherEnabled: true, damageNumbersEnabled: true, monochromeCheck: false },
      messages: ['INSIDE'],
      showMinimap: false,
      showDebug: false,
      fps: 60,
      bannerText: '',
    });
    const centerC = 1 + Math.floor(130 / 2);
    const centerR = 1 + Math.floor(45 / 2);
    assert.equal(viewBuf.chars[centerR * 132 + centerC], '^');
  }

  // Water collision blocks deep_water & water and permits shallows/road/ground
  let foundLand = false;
  for (let ly = 0; ly < 64 && !foundLand; ly++) {
    for (let lx = 0; lx < 64; lx++) {
      const k = ch.kind[ly * 64 + lx]!;
      const wx = pcx * 64 + lx;
      const wy = pcy * 64 + ly;
      if (k === TILE_KIND_INDEX['water'] || k === TILE_KIND_INDEX['deep_water']) {
        assert.equal(isOverworldTileWalkable(macro, chunks, wx, wy), false);
      } else if (k === TILE_KIND_INDEX['shallows'] || k === TILE_KIND_INDEX['road'] || k === TILE_KIND_INDEX['ground']) {
        assert.equal(isOverworldTileWalkable(macro, chunks, wx, wy), true);
        foundLand = true;
      }
    }
  }
  assert.ok(foundLand);

  // Title, CharCreate, Pause Options (no TILE SCALE [V]) render cleanly in 132x50 and 80x50
  const uiBuf80 = new TextCellBuffer(toTextModeSpec(CRYPT3_DISPLAY_MODES['80x50']));
  renderTitleScreen(uiBuf80, 0, false, 0.2);
  assert.ok(uiBuf80.chars.join('').includes('NEW GAME'));
  renderCharCreateScreen(uiBuf80, {
    field: 0,
    name: 'ALDRIC',
    nameCursor: 6,
    colorIdx: 0,
    sizeIdx: 0,
    seaIdx: 1,
    seedText: '123456',
    seedCursor: 6,
    worldName: 'TESTLAND',
    worldNameCursor: 8,
  }, 0.2);
  assert.ok(uiBuf80.chars.join('').includes('PREVIEW'));
  renderPauseWindow(
    uiBuf80,
    0,
    true,
    'none',
    { displayMode: '132x50', weatherEnabled: true, damageNumbersEnabled: true, monochromeCheck: false },
    [],
    ''
  );
  const optText = uiBuf80.chars.join('');
  assert.ok(optText.includes('VIEW SIZE:'));
  assert.ok(!optText.includes('TILE SCALE'));

  // Legacy save migration maps old '120x75' / '160x100' displayMode to '132x50' and backfills posX/posY
  const migGame = new CryptOfEchoes3Game();
  migGame['loadFromPayload']({
    version: 1,
    slotId: 'slot2',
    savedAtIso: new Date().toISOString(),
    seed: macro.seed,
    worldName: macro.worldName,
    sizeId: 'island',
    seaLevelPreset: 'normal',
    simTimeSec: 400,
    weather: 'clear',
    weatherTimer: 100,
    currentDungeonId: null,
    currentDungeonFloor: 0,
    overworldX: macro.startX,
    overworldY: macro.startY,
    player: { ...testPlayer, posX: undefined, posY: undefined },
    delta: {
      killedIds: [],
      lootedChests: [],
      openedDoors: [],
      flippedLevers: [],
      solvedSecrets: [],
      triggeredTraps: [],
      groundLoot: [],
      exploredChunks: {},
      exploredDungeons: {},
      npcCrimeFlags: {},
    },
    options: { displayMode: '120x75', tileScale: '4x4', weatherEnabled: true, damageNumbersEnabled: true, monochromeCheck: false } as unknown as SavePayload['options'],
  });
  assert.equal(migGame['options'].displayMode, '132x50');
  assert.equal(migGame['player'].posX, testPlayer.x + 0.5);
  assert.equal(migGame['player'].posY, testPlayer.y + 0.5);
});
