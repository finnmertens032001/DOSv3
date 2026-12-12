import type { SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

function buildPowerSupplyScene(): SceneDef {
  const w = 132;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 7);
  const fg = new LayerCanvas(w, h, ' ', 7);
  const walk = new WalkMaskBuilder(w, h);

  // Outer industrial PSU chassis walls and overhead girder
  bg.box(2, 1, 128, 37, 8, true);
  bg.hLine(3, 5, 126, '─', 8);

  // Left spare-parts workbench & drawer housing
  mid.box(6, 20, 20, 9, 6, false);
  mid.text(9, 21, 'SPARE PARTS', 14);
  mid.box(9, 23, 14, 4, 7, false);
  mid.text(12, 24, '[═] DRAWER', 11);

  // Twin tall capacitor towers (left-center)
  mid.box(30, 8, 9, 14, 9, false);
  mid.text(32, 10, '═╬═', 11);
  mid.text(32, 12, '═╬═', 11);
  mid.text(31, 14, '470uF', 8);
  mid.box(41, 8, 9, 14, 9, false);
  mid.text(43, 10, '═╬═', 11);
  mid.text(43, 12, '═╬═', 11);
  mid.text(42, 14, '470uF', 8);

  // Main Humming Transformer Core (center)
  mid.box(55, 7, 26, 17, 6, true);
  for (let y = 9; y <= 21; y += 2) {
    mid.hLine(58, y, 20, '═', 14);
  }
  mid.text(63, 6, 'XFMR-220V', 14);
  // Fuse socket bay mounted on transformer left flank
  mid.box(50, 17, 7, 5, 7, false);

  // Analog meter gauge + buzzer bell above right side of transformer
  mid.box(85, 10, 13, 6, 7, false);
  mid.text(87, 11, '/  |  \\', 15);
  mid.text(88, 12, 'VOLTS', 8);

  // Conduit junction switchboard guarding East bulkhead door
  mid.box(98, 18, 14, 9, 11, true);
  mid.text(100, 19, 'ROUTE BUS', 14);
  mid.text(100, 21, '╔═╦═╗', 11);
  mid.text(100, 22, '╠═╬═╣', 11);
  mid.text(100, 23, '╚═╩═╝', 11);

  // East Exit Bulkhead Door -> Cooling Fan Forest
  mid.box(119, 18, 9, 13, 10, true);
  mid.text(121, 19, 'FAN→', 14);

  // Metal catwalk deck & lower maintenance floor
  bg.fill(4, 31, 124, 1, '═', 7);
  bg.fill(4, 32, 124, 5, '─', 8);
  bg.box(56, 26, 20, 5, 8, false); // Base plinth

  // Foreground cable struts (Nib walks behind these!)
  fg.vLine(28, 22, 15, '║', 8);
  fg.vLine(82, 23, 14, '║', 8);
  fg.hLine(4, 36, 124, '▀', 8);

  // Walkable floor strip across PSU deck
  walk.rect(7, 29, 118, 3, '#');

  return {
    id: '01_power_supply',
    name: 'POWER SUPPLY',
    chapter: 1,
    size: { w, h },
    layers: {
      bg: bg.build(),
      mid: mid.build(),
      fg: fg.build(),
    },
    walkMask: walk.build(),
    entryPoints: {
      default: { x: 14, y: 30 },
      from_east: { x: 116, y: 30 },
    },
    objects: [
      {
        id: 'cap_spark',
        x: 33,
        y: 6,
        initialState: 'idle',
        zOrder: 'fg',
        states: {
          idle: {
            fps: 8,
            loop: true,
            frames: [
              { chars: ['  *     +  '], defaultColor: 14, ticks: 2 },
              { chars: ['   \\   /   '], defaultColor: 11, ticks: 2 },
              { chars: ['           '], defaultColor: 8, ticks: 4 },
            ],
          },
          surge: {
            fps: 10,
            loop: true,
            frames: [
              { chars: [' \\*/   \\*/ '], defaultColor: 15 },
              { chars: ['--*-----*--'], defaultColor: 14 },
            ],
          },
        },
      },
      {
        id: 'fuse_socket_sprite',
        x: 51,
        y: 19,
        initialState: 'dead',
        states: {
          dead: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['[═/═]'], defaultColor: 12, ticks: 3 },
              { chars: ['[ X ]'], defaultColor: 4, ticks: 3 },
            ],
          },
          good: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['[═══]'], defaultColor: 10, ticks: 3 },
              { chars: ['[═♦═]'], defaultColor: 14, ticks: 3 },
            ],
          },
        },
      },
      {
        id: 'meter_needle',
        x: 88,
        y: 14,
        initialState: 'low',
        states: {
          low: {
            fps: 2,
            loop: true,
            frames: [
              { chars: ['\\___  '], defaultColor: 12 },
              { chars: ['|___  '], defaultColor: 12 },
            ],
          },
          high: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['  ___/'], defaultColor: 10 },
              { chars: ['  ___*'], defaultColor: 14 },
            ],
          },
        },
      },
      {
        id: 'resistor_bug',
        x: 42,
        y: 29,
        initialState: 'sleep',
        states: {
          sleep: {
            fps: 3,
            loop: true,
            frames: [
              { chars: ['-=o=- z'], defaultColor: 13, ticks: 3 },
              { chars: ['-=o=- Z'], defaultColor: 13, ticks: 3 },
            ],
          },
          hop: {
            fps: 10,
            loop: true,
            frames: [
              { chars: [' \\o/ ! '], defaultColor: 14 },
              { chars: [' -=o=- '], defaultColor: 11 },
            ],
          },
        },
      },
      {
        id: 'exit_hatch_gate',
        x: 120,
        y: 21,
        initialState: 'locked',
        states: {
          locked: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['║LOCK║', '║████║', '║████║', '║LOCK║'], defaultColor: 12 },
            ],
          },
          open: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['║ ►► ║', '║    ║', '║    ║', '║ ►► ║'], defaultColor: 10 },
              { chars: ['║  ► ║', '║    ║', '║    ║', '║  ► ║'], defaultColor: 14 },
            ],
          },
        },
      },
    ],
    hotspots: [
      {
        id: 'hs_fuse_drawer',
        kind: 'pickup',
        hoverPictogram: 'fuse_good',
        x: 8,
        y: 21,
        w: 16,
        h: 7,
        walkTo: { x: 16, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'ps_took_fuse' },
            then: [
              { type: 'playBeep', kind: 'click' },
              { type: 'showBubble', pictograms: ['hand', 'question'], anchor: 'nib' },
            ],
            else: [
              { type: 'setFlag', flag: 'ps_took_fuse', value: true },
              { type: 'giveItem', itemId: 'fuse_good' },
              { type: 'showBubble', pictograms: ['fuse_good', 'check'], anchor: 'nib' },
            ],
          },
        ],
        hintTiers: [
          { pictograms: ['hand', 'arrow_left', 'fuse_good'] },
        ],
      },
      {
        id: 'hs_fuse_socket',
        kind: 'use',
        hoverPictogram: 'fuse_dead',
        x: 49,
        y: 17,
        w: 9,
        h: 6,
        walkTo: { x: 52, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'ps_fuse_fixed' },
            then: [
              { type: 'playBeep', kind: 'chime' },
              { type: 'showBubble', pictograms: ['fuse_good', 'check'], anchor: 'hotspot' },
            ],
            else: [
              { type: 'playBeep', kind: 'blocked' },
              { type: 'showBubble', pictograms: ['fuse_dead', 'arrow_right', 'fuse_good'], anchor: 'hotspot' },
            ],
          },
        ],
        onUseItem: {
          fuse_good: [
            { type: 'removeItem', itemId: 'fuse_good' },
            { type: 'giveItem', itemId: 'fuse_dead' },
            { type: 'setFlag', flag: 'ps_fuse_fixed', value: true },
            { type: 'setObjectState', objectId: 'fuse_socket_sprite', state: 'good' },
            { type: 'setObjectState', objectId: 'meter_needle', state: 'high' },
            { type: 'playBeep', kind: 'chime' },
            { type: 'spawnParticles', x: 53, y: 19, kind: 'spark', count: 8 },
            { type: 'showBubble', pictograms: ['fuse_good', 'spark', 'check'], anchor: 'hotspot' },
          ],
        },
        hintTiers: [
          { pictograms: ['fuse_dead', 'exclaim'] },
          { pictograms: ['fuse_good', 'plus', 'plug', 'equals', 'spark'] },
        ],
      },
      {
        id: 'hs_junction_box',
        kind: 'puzzle',
        hoverPictogram: 'wire',
        x: 97,
        y: 18,
        w: 16,
        h: 10,
        walkTo: { x: 105, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'ps_fuse_fixed' },
            then: [
              {
                type: 'if',
                condition: { flag: 'ps_exit_open' },
                then: [
                  { type: 'playBeep', kind: 'chime' },
                  { type: 'showBubble', pictograms: ['wire', 'check'], anchor: 'hotspot' },
                ],
                else: [{ type: 'startPuzzle', puzzleId: 'ps_power_pipes' }],
              },
            ],
            else: [
              { type: 'playBeep', kind: 'blocked' },
              { type: 'showBubble', pictograms: ['fuse_good', 'exclaim'], anchor: 'hotspot' },
            ],
          },
        ],
        hintTiers: [
          { pictograms: ['wire', 'arrow_right', 'unlock'] },
        ],
      },
      {
        id: 'hs_cap_gag',
        kind: 'gag',
        hoverPictogram: 'spark',
        x: 30,
        y: 7,
        w: 20,
        h: 14,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'spark' },
          { type: 'playAnim', objectId: 'cap_spark', state: 'surge', duration: 1.0, thenState: 'idle' },
          { type: 'spawnParticles', x: 39, y: 8, kind: 'spark', count: 10 },
        ],
      },
      {
        id: 'hs_transformer_gag',
        kind: 'gag',
        hoverPictogram: 'bell',
        x: 56,
        y: 7,
        w: 24,
        h: 16,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'buzz' },
          { type: 'spawnParticles', x: 68, y: 12, kind: 'notes', count: 6 },
          { type: 'showBubble', pictograms: ['bell', 'spark'], anchor: 'hotspot', duration: 1.5 },
        ],
      },
      {
        id: 'hs_meter_gag',
        kind: 'gag',
        hoverPictogram: 'eye',
        x: 85,
        y: 10,
        w: 13,
        h: 7,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'click' },
          { type: 'showBubble', pictograms: ['eye', 'spark'], anchor: 'hotspot', duration: 1.4 },
        ],
      },
      {
        id: 'hs_bug_gag',
        kind: 'gag',
        hoverPictogram: 'heart',
        x: 40,
        y: 28,
        w: 9,
        h: 3,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'chime' },
          { type: 'playAnim', objectId: 'resistor_bug', state: 'hop', duration: 1.2, thenState: 'sleep' },
          { type: 'showBubble', pictograms: ['exclaim', 'heart'], anchor: 'hotspot', duration: 1.6 },
        ],
      },
    ],
    exits: [
      {
        id: 'exit_to_fans',
        x: 119,
        y: 18,
        w: 9,
        h: 13,
        targetScene: '02_cooling_fan_forest',
        entryPoint: 'from_west',
        walkTo: { x: 121, y: 30 },
        requiresFlag: 'ps_exit_open',
        lockedBubble: ['lock', 'wire'],
        hoverPictogram: 'arrow_right',
      },
    ],
    emitters: [
      { id: 'ps_dust', x: 8, y: 6, w: 110, h: 20, kind: 'dust', rate: 1.2, color: 8 },
    ],
    puzzleConfig: {
      type: 'rotatePipes',
      puzzleId: 'ps_power_pipes',
      titleIcon: 'wire',
      cols: 5,
      rows: 3,
      layout: [
        'ISLXX',
        'XXSXX',
        'XXLSO',
      ],
      initialRotations: [
        '01000',
        '00000',
        '00210',
      ],
      onSolved: [
        { type: 'setFlag', flag: 'ps_exit_open', value: true },
        { type: 'setObjectState', objectId: 'exit_hatch_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
        { type: 'spawnParticles', x: 122, y: 24, kind: 'spark', count: 10 },
        { type: 'showBubble', pictograms: ['unlock', 'arrow_right'], anchor: 'nib' },
      ],
    },
    sceneHints: [
      { pictograms: ['hand', 'fuse_good', 'arrow_right', 'plug'] },
      { pictograms: ['fuse_good', 'plus', 'plug', 'equals', 'wire'] },
      { pictograms: ['wire', 'arrow_right', 'unlock'] },
    ],
  };
}

export const SCENE_01_POWER_SUPPLY: SceneDef = buildPowerSupplyScene();
