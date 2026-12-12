import test from 'node:test';
import assert from 'node:assert/strict';
import type { InputAction, InputState } from '../engine/input';
import {
  createAgingSimulationState,
  evaluateAgingUniforms,
  stepAgingSimulation,
  triggerDegaussState,
  type DosSystemSettings,
} from './agingUniforms';
import {
  computeOsdShaderParams,
  CrtOsdController,
  DEFAULT_OSD_SETTINGS,
  OSD_AUTO_CLOSE_SEC,
  OSD_BUF_HEIGHT,
  OSD_BUF_WIDTH,
  OSD_MENU_ITEMS,
} from './crtOsd';
import { DosSystemOptionsWindow } from './dosSystemOptions';
import { VGA_SCREEN_H, VGA_SCREEN_W } from './vgaFont9x16';

function makeInput(
  actions: InputAction[] = [],
  codes: string[] = []
): InputState {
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

test('Aging uniforms are strictly neutral at age = 0 (regression guard)', () => {
  const state = createAgingSimulationState(0);
  const u = evaluateAgingUniforms(state, 12.34, 0.45);
  assert.equal(u.age, 0);
  assert.equal(u.cathodeBrightness, 1.0);
  assert.equal(u.cathodeContrast, 1.0);
  assert.equal(u.cathodeGamma, 1.0);
  assert.deepEqual(u.gunBalance, [1, 1, 1]);
  assert.equal(u.focusSoftness, 0);
  assert.equal(u.burnInStrength, 0);
  assert.equal(u.convergencePx, 0);
  assert.equal(u.purityStrength, 0);
  assert.equal(u.hvSagAmount, 0);
  assert.equal(u.capWobble, 0);
  assert.equal(u.humBarStrength, 0);
  assert.equal(u.geoDrift, 0);
  assert.equal(u.sparkStrength, 0);
  assert.equal(u.glassWear, 0);
  assert.equal(u.bezelYellowing, 0);
  assert.equal(u.ambientGlowScale, 1.0);
  assert.equal(u.powerOffDurationScale, 1.0);
});

test('Aging uniforms degrade realistically at age = 1 and degauss temporarily clears purity patches', () => {
  const state = createAgingSimulationState(1.0);
  state.warmupTimer = state.warmupDuration;
  const before = evaluateAgingUniforms(state, 10.0, 0.5);
  assert.ok(before.cathodeBrightness >= 0.55 && before.cathodeBrightness <= 0.65);
  assert.ok(before.gunBalance[2] < before.gunBalance[1]);
  assert.ok(before.gunBalance[1] < before.gunBalance[0]);
  assert.ok(before.convergencePx > 1.3);
  assert.ok(before.purityStrength > 0.7);
  assert.ok(before.burnInStrength > 0.4);
  assert.ok(before.powerOffDurationScale > 2.0);

  triggerDegaussState(state);
  const rightAfter = evaluateAgingUniforms(state, 10.1, 0.5);
  assert.ok(rightAfter.degaussEnvelope > 0.8);
  assert.ok(rightAfter.purityStrength < before.purityStrength * 0.25);

  stepAgingSimulation(state, 1.0, 2.0);
  const settled = evaluateAgingUniforms(state, 12.1, 0.5);
  assert.equal(settled.degaussEnvelope, 0);
});

test('CRT OSD has all 18 items including CRT Zoom, renders 320x200 pixels, auto-closes after 15s, and launches DOS System Options', () => {
  assert.equal(OSD_MENU_ITEMS.length, 18);
  const defaults = computeOsdShaderParams(DEFAULT_OSD_SETTINGS);
  assert.equal(defaults.brightnessOffset, 0);
  assert.equal(defaults.contrastScale, 1);
  assert.equal(defaults.cameraZoom, 1);
  assert.deepEqual(defaults.colorGain, [1, 1, 1]);

  let degaussed = false;
  let openedDos = false;
  const osd = new CrtOsdController({
    onDegauss: () => {
      degaussed = true;
    },
    onOpenDosOptions: () => {
      openedDos = true;
    },
  });

  osd.open();
  osd.renderPixels(false);
  assert.equal(osd.pixels.length, OSD_BUF_WIDTH * OSD_BUF_HEIGHT * 4);
  assert.ok(osd.pixels.some((v) => v > 0));

  // Adjust contrast (index 1)
  osd.update(makeInput(['down']), 0.016, false);
  assert.equal(OSD_MENU_ITEMS[osd.selectedIndex]!.id, 'contrast');
  osd.update(makeInput(['right']), 0.016, false);
  assert.equal(osd.settings.contrast, 52);

  // Navigate to CRT Zoom & adjust up
  osd.selectedIndex = OSD_MENU_ITEMS.findIndex((i) => i.id === 'zoom');
  assert.ok(osd.selectedIndex >= 0);
  osd.update(makeInput(['right']), 0.016, false);
  assert.equal(osd.settings.zoom, 52);
  assert.ok(computeOsdShaderParams(osd.settings).cameraZoom > 1.0);

  // Navigate to Degauss & trigger
  osd.selectedIndex = OSD_MENU_ITEMS.findIndex((i) => i.id === 'degauss');
  osd.update(makeInput(['confirm']), 0.016, false);
  assert.equal(degaussed, true);

  // Navigate to Recall & reset
  osd.selectedIndex = OSD_MENU_ITEMS.findIndex((i) => i.id === 'recall');
  osd.update(makeInput(['confirm']), 0.016, false);
  assert.equal(osd.settings.contrast, 50);
  assert.equal(osd.settings.zoom, 50);

  // Auto-close after inactivity
  osd.update(makeInput(), OSD_AUTO_CLOSE_SEC + 0.1, false);
  assert.equal(osd.isOpen, false);

  // Open DOS System Options
  osd.open();
  osd.selectedIndex = OSD_MENU_ITEMS.length - 1;
  assert.equal(OSD_MENU_ITEMS[osd.selectedIndex]!.id, 'dosOptions');
  osd.update(makeInput(['confirm']), 0.016, false);
  assert.equal(openedDos, true);
  assert.equal(osd.isOpen, false);
});

test('DOS System Options renders 720x400 VGA text mode, updates age live, and restores on Cancel/Esc', () => {
  let settings: DosSystemSettings = {
    age: 0.25,
    soundEnabled: true,
    keyClickEnabled: true,
    bootSequenceEnabled: true,
    typingSpeed: 'normal',
  };
  let saved = false;
  let canceled = false;

  const win = new DosSystemOptionsWindow({
    getSettings: () => settings,
    applyLiveSettings: (s) => {
      settings = { ...s };
    },
    saveAndClose: (s) => {
      settings = { ...s };
      saved = true;
    },
    cancelAndClose: (s) => {
      settings = { ...s };
      canceled = true;
    },
    getPhosphorMode: () => 'green',
    setPhosphorMode: () => {},
  });

  win.open();
  const fb = win.getFramebuffer();
  assert.ok(fb);
  assert.equal(fb.width, VGA_SCREEN_W);
  assert.equal(fb.height, VGA_SCREEN_H);
  assert.equal(fb.crispPixels, true);
  assert.equal(fb.phosphorTint, false);

  // Top-left pixel should be exact VGA Blue #0000AA
  assert.equal(fb.data[0], 0x00);
  assert.equal(fb.data[1], 0x00);
  assert.equal(fb.data[2], 0xaa);

  // PgUp (+10%) updates live age
  win.update(makeInput([], ['PageUp']), 0.016);
  assert.ok(Math.abs(settings.age - 0.35) < 1e-6);

  // Esc cancels and restores original age (0.25)
  win.update(makeInput(['cancel']), 0.016);
  assert.equal(canceled, true);
  assert.equal(saved, false);
  assert.equal(settings.age, 0.25);

  // Re-open, End (100%), Enter (OK) saves
  win.open();
  win.update(makeInput([], ['End']), 0.016);
  assert.equal(settings.age, 1.0);
  win.update(makeInput(['confirm']), 0.016);
  assert.equal(saved, true);
  assert.equal(settings.age, 1.0);
});
