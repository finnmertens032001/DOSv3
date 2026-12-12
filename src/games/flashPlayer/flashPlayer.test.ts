import test from 'node:test';
import assert from 'node:assert/strict';
import { computeContentBounds } from '../../crt/crtScreen';
import { RetroAudio } from '../../engine/audio';
import { CharGrid } from '../../engine/grid';
import type { InputAction, InputState } from '../../engine/input';
import { DosLauncher } from '../../engine/launcher';
import { MAX_SCAN_DEPTH, RUFFLE_CDN_URLS, RUFFLE_VERSION } from './constants';
import { FlashPlayerGame } from './game';
import {
  dispatchMouseToRuffle,
  isSyntheticBridgedEvent,
  mapScreenUvToStage,
  patchSyntheticPointerCapture,
} from './inputBridge';
import {
  buildPortalTabs,
  computePlaceholderStyle,
  filterPortalEntries,
} from './portalRenderer';
import { buildRuffleConfig } from './ruffleLoader';
import {
  cleanSwfDisplayName,
  extractFolderTag,
  findNextSwfByPrefix,
  formatSizeKb,
  sortSwfEntries,
  validateSwfHeader,
  type SwfEntry,
} from './swfLibrary';
import { swfEntriesFromFileList } from './swfStorage';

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

function makeFakeSwfEntry(name: string, relPath = name, sizeBytes = 102400): SwfEntry {
  return {
    key: relPath,
    rawFileName: name,
    displayName: cleanSwfDisplayName(name),
    sizeBytes,
    sizeKb: Math.max(1, Math.round(sizeBytes / 1024)),
    folderTag: extractFolderTag(relPath),
    relativePath: relPath,
    getFile: async () => new File([new Uint8Array([0x46, 0x57, 0x53, 0x08, 0x08, 0, 0, 0])], name),
  };
}

test('Ruffle loader pins exact version and configures offline local playback', () => {
  assert.ok(RUFFLE_CDN_URLS.every((u) => u.includes(`@${RUFFLE_VERSION}/`)));
  const cfg = buildRuffleConfig('canvas', 1);
  assert.equal(cfg.autoplay, 'on');
  assert.equal(cfg.unmuteOverlay, 'hidden');
  assert.equal(cfg.splashScreen, false);
  assert.equal(cfg.contextMenu, 'off');
  assert.equal(cfg.warnOnUnsupportedContent, false);
  assert.equal(cfg.allowNetworking, 'none');
  assert.equal(cfg.openUrlMode, 'deny');
  assert.equal(cfg.allowScriptAccess, false);
  assert.equal(cfg.showSwfDownload, false);
  assert.equal(cfg.preferredRenderer, 'canvas');
});

test('SWF header validation accepts FWS/CWS/ZWS and rejects invalid bytes', () => {
  assert.equal(validateSwfHeader(new Uint8Array([0x46, 0x57, 0x53, 9, 10, 0, 0, 0])).valid, true);
  assert.equal(validateSwfHeader(new Uint8Array([0x43, 0x57, 0x53, 10, 10, 0, 0, 0])).compression, 'CWS');
  assert.equal(validateSwfHeader(new Uint8Array([0x5a, 0x57, 0x53, 11, 10, 0, 0, 0])).compression, 'ZWS');
  assert.equal(validateSwfHeader(new Uint8Array([0x4e, 0x45, 0x53, 0x1a, 1, 0, 0, 0])).valid, false);
  assert.equal(validateSwfHeader(new Uint8Array([0x46, 0x57, 0x53])).valid, false);
});

test('SWF library display name cleanup, KB sizing, sorting, and prefix jump work', () => {
  assert.equal(cleanSwfDisplayName('alien_hominid-v1.2_(Newgrounds)[2002].swf'), 'alien hominid v1.2');
  assert.equal(formatSizeKb(256 * 1024), '256 KB');
  assert.equal(extractFolderTag('Action/StickWar.swf'), 'ACTION');
  assert.equal(extractFolderTag('RootGame.swf'), '');

  const entries = [
    makeFakeSwfEntry('Zuma.swf'),
    makeFakeSwfEntry('Alien_Hominid.swf'),
    makeFakeSwfEntry('Bloons_TD.swf'),
  ];
  const sorted = sortSwfEntries(entries, new Set(['Zuma.swf']));
  assert.equal(sorted[0].rawFileName, 'Zuma.swf');
  assert.equal(sorted[1].rawFileName, 'Alien_Hominid.swf');
  assert.equal(findNextSwfByPrefix(sorted, 0, 'B'), 2);
});

test('swfEntriesFromFileList respects depth 4 and skips non-SWF files', () => {
  const makeMockFile = (name: string, webkitRelativePath: string, size = 4096): File => {
    const f = new File([new Uint8Array(8)], name);
    Object.defineProperty(f, 'webkitRelativePath', { value: webkitRelativePath });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  const files = [
    makeMockFile('readme.txt', 'Arcade/readme.txt'),
    makeMockFile('root.swf', 'Arcade/root.swf'),
    makeMockFile('d4.swf', 'Arcade/a/b/c/d/d4.swf'),
    makeMockFile('d5.swf', 'Arcade/a/b/c/d/e/d5.swf'),
  ];

  const scanned = swfEntriesFromFileList(files, MAX_SCAN_DEPTH);
  assert.equal(MAX_SCAN_DEPTH, 4);
  assert.equal(scanned.folderName, 'Arcade');
  assert.deepEqual(
    scanned.entries.map((e) => e.rawFileName),
    ['root.swf', 'd4.swf']
  );
});

test('CRT dynamic canvas computeContentBounds and barrel-distorted stage mouse mapping match', () => {
  // 550x400 is wider than 4:3 (1.375 vs 1.333), so fit produces slight vertical padding
  const fitBounds = computeContentBounds(550, 400, 'fit');
  assert.equal(fitBounds[0], 0);
  assert.equal(fitBounds[2], 1);
  assert.ok(fitBounds[1] > 0 && fitBounds[1] < 0.05);

  // Stretch fills full [0,0,1,1]
  assert.deepEqual(computeContentBounds(550, 400, 'stretch'), [0, 0, 1, 1]);

  // Center of CRT glass always maps exactly to center of stage
  const centerFit = mapScreenUvToStage(0.5, 0.5, 550, 400, 'fit');
  assert.ok(Math.abs(centerFit.x - 275) < 1e-6);
  assert.ok(Math.abs(centerFit.y - 200) < 1e-6);
  assert.equal(centerFit.inBounds, true);

  // Narrow 400x400 stage has pillarbox bars at u=0.02 and u=0.98
  const barLeft = mapScreenUvToStage(0.02, 0.5, 400, 400, 'fit');
  assert.equal(barLeft.inBounds, false);
});

test('Portal renderer tabs, live search filtering, and placeholder tile hashing behave deterministically', () => {
  const entries = [
    makeFakeSwfEntry('Fancy_Pants.swf', 'Platformer/Fancy_Pants.swf', 512000),
    makeFakeSwfEntry('Dad_n_Me.swf', 'Brawler/Dad_n_Me.swf', 320000),
    makeFakeSwfEntry('Line_Rider.swf', 'Line_Rider.swf', 120000),
  ];
  const tabs = buildPortalTabs(entries);
  assert.deepEqual(tabs, ['ALL', 'FAVORITES', 'RECENT', 'BRAWLER', 'PLATFORMER']);

  const favs = new Set(['Line_Rider.swf']);
  assert.equal(filterPortalEntries(entries, 'FAVORITES', '', favs, []).length, 1);
  assert.equal(filterPortalEntries(entries, 'ALL', 'fancy', favs, [])[0].rawFileName, 'Fancy_Pants.swf');

  const p1 = computePlaceholderStyle('Fancy Pants');
  const p2 = computePlaceholderStyle('Fancy Pants');
  assert.equal(p1.hue, p2.hue);
  assert.equal(p1.initials, 'FP');
});

test('FlashPlayerGame renders DOS UI, handles navigation/favorites/help, and integrates with DosLauncher slot 5', () => {
  const audio = new RetroAudio();
  audio.enabled = true;
  const flash = new FlashPlayerGame();
  const launcher = new DosLauncher(
    [flash],
    audio,
    {},
    true
  );
  assert.equal(launcher.mode, 'game');
  assert.equal(flash.state, 'insert');

  const grid = new CharGrid();
  flash.render(grid);
  assert.ok(grid.cells.map((c) => c.char).join('').includes('FLASH PLAYER'));

  flash.setLibrary('SWF_ARCADE', [
    makeFakeSwfEntry('Zelda_Flash.swf', 'Zelda_Flash.swf', 48000),
    makeFakeSwfEntry('Alpha_Shooter.swf', 'Action/Alpha_Shooter.swf', 96000),
  ]);
  assert.equal(flash.state, 'library');

  flash.render(grid);
  const libText = grid.cells.map((c) => c.char).join('');
  assert.ok(libText.includes('FLASH ARCADE'));
  assert.ok(libText.includes('Alpha Shooter'));
  assert.ok(libText.includes('94 KB'));

  // Space stars selected game
  flash.update(makeInput(['Space']), 0.016);
  assert.equal(flash.favorites.has('Action/Alpha_Shooter.swf'), true);

  // Esc on library returns to DOS launcher cleanly
  assert.equal(flash.onEscapePressed(), false);
  launcher.update(makeInput([], ['cancel']), 0.016);
  assert.equal(launcher.mode, 'launcher');
});

test('dispatchMouseToRuffle sets explicit offsetX/offsetY, composed bubbling, and prevents NotFoundError on setPointerCapture', () => {
  const g = globalThis as unknown as {
    MouseEvent?: typeof MouseEvent;
    PointerEvent?: typeof PointerEvent;
  };
  const origMouse = g.MouseEvent;
  const origPointer = g.PointerEvent;

  class MockMouseEvent extends Event {
    public clientX: number;
    public clientY: number;
    public button: number;
    public buttons: number;
    public offsetX = 0;
    public offsetY = 0;
    constructor(type: string, init: MouseEventInit = {}) {
      super(type, { bubbles: init.bubbles, cancelable: init.cancelable, composed: init.composed });
      this.clientX = init.clientX ?? 0;
      this.clientY = init.clientY ?? 0;
      this.button = init.button ?? 0;
      this.buttons = init.buttons ?? 0;
    }
  }
  class MockPointerEvent extends MockMouseEvent {
    public pointerId: number;
    public pointerType: string;
    public isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
      this.isPrimary = init.isPrimary ?? true;
    }
  }

  g.MouseEvent = MockMouseEvent as unknown as typeof MouseEvent;
  g.PointerEvent = MockPointerEvent as unknown as typeof PointerEvent;

  try {
    const capturedCalls: string[] = [];
    const received: Array<{
      type: string;
      offsetX: number;
      offsetY: number;
      button: number;
      buttons: number;
      composed: boolean;
    }> = [];

    const fakeTarget = {
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 550, height: 400 }),
      setPointerCapture: (_id: number) => {
        throw new Error('No active pointer with the given id is found');
      },
      releasePointerCapture: (_id: number) => {
        throw new Error('No active pointer with the given id is found');
      },
      hasPointerCapture: () => false,
      dispatchEvent: (evt: Event) => {
        assert.equal(isSyntheticBridgedEvent(evt), true);
        if (evt.type === 'pointerdown') {
          fakeTarget.setPointerCapture((evt as PointerEvent).pointerId);
          capturedCalls.push(
            'set:' + String(fakeTarget.hasPointerCapture((evt as PointerEvent).pointerId))
          );
        }
        if (evt.type === 'pointerup') {
          fakeTarget.releasePointerCapture((evt as PointerEvent).pointerId);
          capturedCalls.push(
            'rel:' + String(fakeTarget.hasPointerCapture((evt as PointerEvent).pointerId))
          );
        }
        const me = evt as MouseEvent;
        received.push({
          type: evt.type,
          offsetX: me.offsetX,
          offsetY: me.offsetY,
          button: me.button,
          buttons: me.buttons,
          composed: evt.composed,
        });
        return true;
      },
    } as unknown as HTMLElement;

    patchSyntheticPointerCapture(fakeTarget);

    dispatchMouseToRuffle(fakeTarget, 'move', 275, 200, 550, 400, 0, 0);
    dispatchMouseToRuffle(fakeTarget, 'down', 275, 200, 550, 400, 0, 1);
    dispatchMouseToRuffle(fakeTarget, 'up', 275, 200, 550, 400, 0, 0);

    assert.deepEqual(capturedCalls, ['set:true', 'rel:false']);
    assert.deepEqual(
      received.map((r) => r.type),
      ['pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']
    );
    assert.equal(received[0].button, -1);
    assert.equal(received[2].button, 0);
    assert.equal(received[2].buttons, 1);
    for (const r of received) {
      assert.equal(r.offsetX, 275);
      assert.equal(r.offsetY, 200);
      assert.equal(r.composed, true);
    }
  } finally {
    g.MouseEvent = origMouse;
    g.PointerEvent = origPointer;
  }
});
