import test from 'node:test';
import assert from 'node:assert/strict';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { NesPlayerGame, validateNesHeader } from './game';
import { stampOsdBanner } from './osdOverlay';
import {
  cleanRomDisplayName,
  findNextRomByPrefix,
  sortRomEntries,
  type RomEntry,
} from './romLibrary';
import { entriesFromFileList } from './romStorage';

function makeCodeInput(justCodes: string[] = [], heldCodes: string[] = []): InputState {
  const jc = new Set<string>(justCodes);
  const hc = new Set<string>([...justCodes, ...heldCodes]);
  const empty = new Set<InputAction>();
  return {
    justPressed: empty,
    held: empty,
    heldCodes: hc,
    justPressedCodes: jc,
    anyKeyJustPressed: justCodes.length > 0,
    has: () => false,
    isHeld: () => false,
    isCodeHeld: (c) => hc.has(c),
    wasCodeJustPressed: (c) => jc.has(c),
  };
}

test('validateNesHeader rejects corrupt or undersized files and extracts mapper', () => {
  assert.equal(validateNesHeader(new Uint8Array(8)).valid, false);
  assert.equal(validateNesHeader(new Uint8Array(16)).valid, false);

  const valid = new Uint8Array(16 + 16384);
  valid[0] = 0x4e; // N
  valid[1] = 0x45; // E
  valid[2] = 0x53; // S
  valid[3] = 0x1a;
  valid[4] = 1;    // 1x 16KB PRG bank
  valid[6] = 0x10; // Mapper 1 (MMC1)
  const res = validateNesHeader(valid);
  assert.equal(res.valid, true);
  assert.equal(res.mapper, 1);
});

test('NesPlayerGame boots in grid-mode insert screen and reports invalid ROM errors', async () => {
  const audio = new RetroAudio();
  audio.enabled = false;
  const game = new NesPlayerGame();
  game.init({
    audio,
    requestExitToLauncher: () => {},
  });

  assert.equal(game.state, 'insert');
  assert.equal(game.getFramebuffer(), null);

  const grid = new CharGrid();
  game.render(grid);
  const text = grid.cells.map((c) => c.char).join('');
  assert.ok(text.includes('INSERT CARTRIDGE'));

  // Loading bad ROM transitions to error state & displays error on grid
  const ok = await game.loadRomBuffer(new Uint8Array([1, 2, 3, 4]).buffer, 'bad.nes');
  assert.equal(ok, false);
  assert.equal(game.state, 'error');
  game.render(grid);
  const errText = grid.cells.map((c) => c.char).join('');
  assert.ok(errText.includes('CARTRIDGE ERROR'));
  game.exit();
});

test('NesPlayerGame loads valid ROM with mock jsnes, runs framebuffer mode, toggles F/R/M, and powers off on Esc', async () => {
  let frameCalls = 0;
  let resetCalls = 0;
  let powerOnCalled = false;
  let powerOffCalled = false;
  let exitCalled = false;

  // Provide minimal mock global jsnes
  (globalThis as unknown as { jsnes: unknown }).jsnes = {
    Controller: {
      BUTTON_A: 0,
      BUTTON_B: 1,
      BUTTON_SELECT: 2,
      BUTTON_START: 3,
      BUTTON_UP: 4,
      BUTTON_DOWN: 5,
      BUTTON_LEFT: 6,
      BUTTON_RIGHT: 7,
    },
    NES: class {
      private onFrame: (buf: Int32Array) => void;
      constructor(opts: { onFrame: (buf: Int32Array) => void }) {
        this.onFrame = opts.onFrame;
      }
      loadROM() {}
      frame() {
        frameCalls++;
        const buf = new Int32Array(256 * 240);
        buf.fill(0x00ff4422); // R=0x22, G=0x44, B=0xff
        this.onFrame(buf);
      }
      reset() {
        resetCalls++;
      }
      buttonDown() {}
      buttonUp() {}
    },
  };

  const audio = new RetroAudio();
  audio.enabled = false;
  const game = new NesPlayerGame();
  game.init({
    audio,
    requestExitToLauncher: () => {
      exitCalled = true;
    },
    triggerPowerOn: () => {
      powerOnCalled = true;
    },
    triggerPowerOff: (cb) => {
      powerOffCalled = true;
      cb();
    },
  });

  const rom = new Uint8Array(16 + 16384);
  rom[0] = 0x4e;
  rom[1] = 0x45;
  rom[2] = 0x53;
  rom[3] = 0x1a;
  rom[4] = 1;

  const loaded = await game.loadRomBuffer(rom.buffer, 'TEST_DEMO.nes');
  assert.equal(loaded, true);
  assert.equal(powerOnCalled, true);
  assert.equal(game.state, 'playing');
  assert.equal(game.phosphorTint, false);

  const fb = game.getFramebuffer();
  assert.ok(fb !== null);
  assert.equal(fb.width, 256);
  assert.equal(fb.height, 240);
  assert.equal(fb.phosphorTint, false);

  // Toggle phosphor tint (F) & reset (R) & step 60fps
  game.update(makeCodeInput(['KeyF', 'KeyR']), 0.02);
  assert.equal(game.phosphorTint, true);
  assert.equal(resetCalls, 1);
  assert.ok(frameCalls >= 2);

  // Escape triggers power-off animation -> exit
  const handled = game.onEscapePressed();
  assert.equal(handled, true);
  assert.equal(powerOffCalled, true);
  assert.equal(exitCalled, true);

  game.exit();
  delete (globalThis as unknown as { jsnes?: unknown }).jsnes;
});

test('stampOsdBanner draws crisp banner pixels onto 256x240 buffer', () => {
  const buf = new Uint8ClampedArray(256 * 240 * 4);
  stampOsdBanner(buf, 256, 240, 'MARIO', 1.0);
  // Check top-left border pixel at (8,8) is non-zero
  const idx = (8 * 256 + 8) * 4;
  assert.ok(buf[idx + 1] > 100);
  assert.equal(buf[idx + 3], 255);
});

test('cleanRomDisplayName, sortRomEntries, and findNextRomByPrefix handle tags, underscores, and favorites', () => {
  assert.equal(cleanRomDisplayName('Super_Mario_Bros_(USA)_[!].nes'), 'Super Mario Bros');
  assert.equal(cleanRomDisplayName('Legend_of_Zelda,_The_(U)_(PRG1).NES'), 'Legend of Zelda, The');
  assert.equal(cleanRomDisplayName('contra_[h1].nes'), 'contra');

  const mk = (raw: string): RomEntry => ({
    key: raw,
    rawFileName: raw,
    displayName: cleanRomDisplayName(raw),
    relativePath: raw,
    getFile: async () => new File([new Uint8Array(16)], raw),
  });

  const list = [mk('Zelda_(USA).nes'), mk('Castlevania_[!].nes'), mk('Arkanoid_(USA).nes')];
  const sorted = sortRomEntries(list, new Set(['Zelda_(USA).nes']));
  assert.deepEqual(
    sorted.map((e) => e.displayName),
    ['Zelda', 'Arkanoid', 'Castlevania']
  );

  assert.equal(findNextRomByPrefix(sorted, 0, 'c'), 2);
  assert.equal(findNextRomByPrefix(sorted, 2, 'z'), 0);
  assert.equal(findNextRomByPrefix(sorted, 0, 'q'), -1);
});

test('entriesFromFileList filters .nes files recursively up to depth 3', () => {
  const mkFile = (rel: string): File => {
    const f = new File([new Uint8Array(0)], rel.split('/').pop() || rel);
    Object.defineProperty(f, 'webkitRelativePath', { value: rel });
    return f;
  };

  const parsed = entriesFromFileList([
    mkFile('ROMS/readme.txt'),
    mkFile('ROMS/Mario_(USA).nes'),
    mkFile('ROMS/Sub1/Sub2/Sub3/Metroid_[!].nes'),
    mkFile('ROMS/Sub1/Sub2/Sub3/TooDeep/Hidden.nes'),
  ]);
  assert.equal(parsed.folderName, 'ROMS');
  assert.deepEqual(
    parsed.entries.map((e) => e.displayName),
    ['Mario', 'Metroid']
  );
});

test('NesPlayerGame handles empty folder, scrollable library navigation, favorites, error recovery, and Esc back to library', async () => {
  const validRom = new Uint8Array(16 + 16384);
  validRom[0] = 0x4e;
  validRom[1] = 0x45;
  validRom[2] = 0x53;
  validRom[3] = 0x1a;
  validRom[4] = 1;

  (globalThis as unknown as { jsnes: unknown }).jsnes = {
    Controller: {
      BUTTON_A: 0,
      BUTTON_B: 1,
      BUTTON_SELECT: 2,
      BUTTON_START: 3,
      BUTTON_UP: 4,
      BUTTON_DOWN: 5,
      BUTTON_LEFT: 6,
      BUTTON_RIGHT: 7,
    },
    NES: class {
      private onFrame: (buf: Int32Array) => void;
      constructor(opts: { onFrame: (buf: Int32Array) => void }) {
        this.onFrame = opts.onFrame;
      }
      loadROM() {}
      frame() {
        const buf = new Int32Array(256 * 240);
        buf.fill(0x001188ff);
        this.onFrame(buf);
      }
      reset() {}
      buttonDown() {}
      buttonUp() {}
    },
  };

  let exitCalled = false;
  const audio = new RetroAudio();
  audio.enabled = false;
  const game = new NesPlayerGame();
  game.init({
    audio,
    requestExitToLauncher: () => {
      exitCalled = true;
    },
    triggerPowerOn: () => {},
    triggerPowerOff: (cb) => cb(),
  });

  // Empty folder shows "NO .NES FILES FOUND IN THIS FOLDER"
  game.setLibrary('EMPTY_DIR', []);
  assert.equal(game.state, 'empty');
  const grid = new CharGrid();
  game.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('NO .NES FILES FOUND IN THIS FOLDER'));

  // Populate 20 ROMs (lazy: only Z_Zelda gets read when launched)
  let readCount = 0;
  const names = [
    'Alpha_Quest_(USA).nes',
    'Balloon_Fight_[!].nes',
    'Contra_(USA).nes',
    'Donkey_Kong.nes',
    'Excitebike.nes',
    'Festers_Quest.nes',
    'Gauntlet.nes',
    'Hogan_Alley.nes',
    'Ice_Climber.nes',
    'Joust.nes',
    'Kid_Icarus.nes',
    'Life_Force.nes',
    'Metroid_(USA)_[!].nes',
    'Ninja_Gaiden.nes',
    'Othello.nes',
    'Punch_Out.nes',
    'Qbert.nes',
    'Rygar.nes',
    'Spy_Hunter.nes',
    'Zelda_Adventure_(USA).nes',
  ];
  const entries: RomEntry[] = names.map((raw) => ({
    key: `NES_ROMS/${raw}`,
    rawFileName: raw,
    displayName: cleanRomDisplayName(raw),
    relativePath: `NES_ROMS/${raw}`,
    getFile: async () => {
      readCount++;
      return new File([raw.startsWith('Bad') ? new Uint8Array(4) : validRom], raw);
    },
  }));

  game.setLibrary('NES_ROMS', entries);
  assert.equal(game.state, 'library');
  assert.equal(readCount, 0); // Must NOT read files while listing

  game.render(grid);
  const libText = grid.cells.map((c) => c.char).join('');
  assert.ok(libText.includes('NES LIBRARY'));
  assert.ok(libText.includes('NES_ROMS'));
  const listRowsText = grid.cells.slice(4 * 80, 20 * 80).map((c) => c.char).join('');
  assert.ok(listRowsText.includes('Alpha Quest'));
  assert.ok(!listRowsText.includes('(USA)'));

  // Navigation: Down, PageDown, End, Home, Letter jump (Z -> Zelda)
  game.update(makeCodeInput(['ArrowDown']), 0.016);
  assert.equal(game.selectedIndex, 1);
  game.update(makeCodeInput(['End']), 0.016);
  assert.equal(game.selectedIndex, 19);
  game.update(makeCodeInput(['Home']), 0.016);
  assert.equal(game.selectedIndex, 0);
  game.update(makeCodeInput(['KeyZ']), 0.016);
  assert.equal(game.romList[game.selectedIndex].displayName, 'Zelda Adventure');

  // Toggle favorite with Space -> Zelda moves to top (index 0) with star
  game.update(makeCodeInput(['Space']), 0.016);
  assert.equal(game.selectedIndex, 0);
  assert.equal(game.romList[0].displayName, 'Zelda Adventure');
  game.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('★'));

  // Launch selected ROM lazily (only 1 file read!)
  const launched = await game.launchSelectedLibraryRom();
  assert.equal(launched, true);
  assert.equal(readCount, 1);
  assert.equal(game.state, 'playing');

  // Esc while playing returns to game list (NOT main launcher)
  assert.equal(game.onEscapePressed(), true);
  assert.equal(game.state, 'library');
  assert.equal(exitCalled, false);

  // Error modal returns to library cleanly
  await game.loadRomBuffer(new Uint8Array([0, 1, 2]).buffer, 'Broken.nes');
  assert.equal(game.state, 'error');
  assert.equal(game.onEscapePressed(), true);
  assert.equal(game.state, 'library');

  // Esc on game list returns false so DosLauncher returns to main launcher
  assert.equal(game.onEscapePressed(), false);

  game.exit();
  delete (globalThis as unknown as { jsnes?: unknown }).jsnes;
});
