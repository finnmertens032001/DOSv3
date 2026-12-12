import type { SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

function buildMotherboardTracesScene(): SceneDef {
  const w = 160;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 2);
  const fg = new LayerCanvas(w, h, ' ', 7);
  const walk = new WalkMaskBuilder(w, h);

  // Solder-mask green PCB backdrop traces
  bg.box(1, 1, 158, 37, 2, true);
  for (let y = 5; y <= 14; y += 3) {
    bg.hLine(4, y, 150, '─', 2);
  }

  // West portal back to Fan Forest
  mid.box(3, 21, 9, 10, 11, false);
  mid.text(4, 22, '◄FANS', 11);

  // Resistor Towers standing along the copper highway
  mid.box(28, 7, 10, 22, 6, false);
  mid.hLine(29, 11, 8, '█', 12);
  mid.hLine(29, 14, 8, '█', 14);
  mid.hLine(29, 17, 8, '█', 10);

  mid.box(52, 9, 10, 20, 6, false);
  mid.hLine(53, 13, 8, '█', 14);
  mid.hLine(53, 16, 8, '█', 11);

  // Salvage Crate (holds jumper_cap + magnet_core)
  mid.box(39, 25, 11, 5, 14, false);
  mid.text(41, 26, 'PIN BIN', 14);

  // Bus-Station Shelter + Creature + Jumper Pedestal
  mid.box(74, 15, 24, 15, 7, false);
  mid.text(78, 16, 'BUS STOP 0x80', 11);
  mid.box(89, 21, 7, 5, 14, false); // Jumper pin socket

  // Northbridge Trace Matrix Switchboard
  mid.box(108, 15, 22, 13, 11, true);
  mid.text(111, 16, 'NORTHBRIDGE', 14);
  mid.text(112, 19, '╔═╦═╦═╗', 11);
  mid.text(112, 20, '╠═╬═╬═╣', 11);
  mid.text(112, 21, '╚═╩═╩═╝', 11);

  // East Gold-Finger Connector -> Memory Banks
  mid.box(144, 19, 12, 12, 14, true);
  mid.text(146, 20, 'MEM→', 14);

  // Copper Road deck
  bg.fill(4, 31, 152, 1, '═', 14);
  bg.fill(4, 32, 152, 5, '─', 6);

  // Tall Foreground resistor strut & bus pole
  fg.vLine(49, 12, 24, '║', 6);
  fg.vLine(103, 14, 22, '║', 6);
  fg.hLine(3, 36, 154, '▀', 2);

  walk.rect(10, 29, 138, 3, '#');

  return {
    id: '03_motherboard_traces',
    name: 'TRACE ROADS',
    chapter: 3,
    size: { w, h },
    layers: {
      bg: bg.build(),
      mid: mid.build(),
      fg: fg.build(),
    },
    walkMask: walk.build(),
    entryPoints: {
      default: { x: 14, y: 30 },
      from_west: { x: 14, y: 30 },
      from_east: { x: 140, y: 30 },
    },
    objects: [
      {
        id: 'bus_creature',
        x: 78,
        y: 26,
        initialState: 'waiting',
        states: {
          waiting: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['[o_o]', '/|||\\'], defaultColor: 13, ticks: 3 },
              { chars: ['[-_-]', '/|||\\'], defaultColor: 13, ticks: 3 },
            ],
          },
          happy: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['[^_^]', '\\|||/'], defaultColor: 10, ticks: 2 },
              { chars: ['[*_*]', '/|||\\'], defaultColor: 14, ticks: 2 },
            ],
          },
        },
      },
      {
        id: 'jumper_socket',
        x: 90,
        y: 23,
        initialState: 'missing',
        states: {
          missing: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['· ·'], defaultColor: 12 },
              { chars: ['? ?'], defaultColor: 14 },
            ],
          },
          installed: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['┌■┐'], defaultColor: 10 },
            ],
          },
        },
      },
      {
        id: 'bus_sign_arrow',
        x: 80,
        y: 19,
        initialState: 'stopped',
        states: {
          stopped: { fps: 2, loop: true, frames: [{ chars: ['──X──'], defaultColor: 12 }] },
          running: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['──►──'], defaultColor: 10 },
              { chars: ['───►─'], defaultColor: 14 },
            ],
          },
        },
      },
      {
        id: 'mb_exit_gate',
        x: 145,
        y: 22,
        initialState: 'locked',
        states: {
          locked: { fps: 2, loop: true, frames: [{ chars: ['║BLOCKED║', '║███████║'], defaultColor: 12 }] },
          open: { fps: 4, loop: true, frames: [{ chars: ['║ ►►►►► ║', '║       ║'], defaultColor: 10 }] },
        },
      },
    ],
    hotspots: [
      {
        id: 'hs_pin_bin',
        kind: 'pickup',
        hoverPictogram: 'jumper',
        x: 39,
        y: 25,
        w: 11,
        h: 5,
        walkTo: { x: 44, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'mb_took_parts' },
            then: [
              { type: 'playBeep', kind: 'click' },
              { type: 'showBubble', pictograms: ['hand', 'question'], anchor: 'nib' },
            ],
            else: [
              { type: 'setFlag', flag: 'mb_took_parts', value: true },
              { type: 'giveItem', itemId: 'jumper_cap' },
              { type: 'giveItem', itemId: 'magnet_core' },
              { type: 'showBubble', pictograms: ['jumper', 'plus', 'magnet'], anchor: 'nib' },
            ],
          },
        ],
        hintTiers: [{ pictograms: ['hand', 'jumper'] }],
      },
      {
        id: 'hs_bus_creature',
        kind: 'inspect',
        hoverPictogram: 'boat',
        x: 75,
        y: 22,
        w: 11,
        h: 7,
        walkTo: { x: 76, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'mb_jumper_placed' },
            then: [
              { type: 'playBeep', kind: 'chime' },
              { type: 'showBubble', pictograms: ['heart', 'wire'], anchor: 'hotspot' },
            ],
            else: [
              { type: 'playBeep', kind: 'buzz' },
              { type: 'showBubble', pictograms: ['jumper', 'question'], anchor: 'hotspot' },
            ],
          },
        ],
      },
      {
        id: 'hs_jumper_pedestal',
        kind: 'use',
        hoverPictogram: 'jumper',
        x: 88,
        y: 21,
        w: 9,
        h: 6,
        walkTo: { x: 91, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'mb_jumper_placed' },
            then: [
              { type: 'playBeep', kind: 'chime' },
              { type: 'showBubble', pictograms: ['jumper', 'check'], anchor: 'hotspot' },
            ],
            else: [
              { type: 'playBeep', kind: 'blocked' },
              { type: 'showBubble', pictograms: ['jumper', 'arrow_down', 'plug'], anchor: 'hotspot' },
            ],
          },
        ],
        onUseItem: {
          jumper_cap: [
            { type: 'removeItem', itemId: 'jumper_cap' },
            { type: 'setFlag', flag: 'mb_jumper_placed', value: true },
            { type: 'setObjectState', objectId: 'jumper_socket', state: 'installed' },
            { type: 'setObjectState', objectId: 'bus_creature', state: 'happy' },
            { type: 'setObjectState', objectId: 'bus_sign_arrow', state: 'running' },
            { type: 'playBeep', kind: 'chime' },
            { type: 'spawnParticles', x: 92, y: 23, kind: 'notes', count: 8 },
            { type: 'showBubble', pictograms: ['jumper', 'equals', 'heart'], anchor: 'hotspot' },
          ],
        },
        hintTiers: [{ pictograms: ['jumper', 'plus', 'plug', 'equals', 'check'] }],
      },
      {
        id: 'hs_northbridge_panel',
        kind: 'puzzle',
        hoverPictogram: 'chip',
        x: 108,
        y: 15,
        w: 22,
        h: 13,
        walkTo: { x: 118, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'mb_jumper_placed' },
            then: [
              {
                type: 'if',
                condition: { flag: 'mb_exit_open' },
                then: [
                  { type: 'playBeep', kind: 'chime' },
                  { type: 'showBubble', pictograms: ['chip', 'check'], anchor: 'hotspot' },
                ],
                else: [{ type: 'startPuzzle', puzzleId: 'mb_trace_route' }],
              },
            ],
            else: [
              { type: 'playBeep', kind: 'blocked' },
              { type: 'showBubble', pictograms: ['jumper', 'exclaim'], anchor: 'hotspot' },
            ],
          },
        ],
        hintTiers: [{ pictograms: ['chip', 'arrow_right', 'unlock'] }],
      },
      {
        id: 'hs_resistor_tower_gag',
        kind: 'gag',
        hoverPictogram: 'spark',
        x: 28,
        y: 7,
        w: 10,
        h: 20,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'spark' },
          { type: 'spawnParticles', x: 33, y: 8, kind: 'spark', count: 8 },
        ],
      },
      {
        id: 'hs_tower_2_gag',
        kind: 'gag',
        hoverPictogram: 'ear',
        x: 52,
        y: 9,
        w: 10,
        h: 18,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'chime' },
          { type: 'spawnParticles', x: 57, y: 10, kind: 'notes', count: 5 },
        ],
      },
      {
        id: 'hs_bus_sign_gag',
        kind: 'gag',
        hoverPictogram: 'arrow_right',
        x: 78,
        y: 17,
        w: 11,
        h: 4,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'click' },
          { type: 'showBubble', pictograms: ['arrow_right', 'boat'], anchor: 'hotspot', duration: 1.5 },
        ],
      },
    ],
    exits: [
      {
        id: 'exit_back_fans',
        x: 3,
        y: 21,
        w: 9,
        h: 10,
        targetScene: '02_cooling_fan_forest',
        entryPoint: 'from_east',
        walkTo: { x: 10, y: 30 },
        hoverPictogram: 'arrow_left',
      },
      {
        id: 'exit_to_memory',
        x: 144,
        y: 19,
        w: 12,
        h: 12,
        targetScene: '04_memory_banks',
        entryPoint: 'from_west',
        walkTo: { x: 145, y: 30 },
        requiresFlag: 'mb_exit_open',
        lockedBubble: ['lock', 'chip'],
        hoverPictogram: 'arrow_right',
      },
    ],
    emitters: [
      { id: 'pcb_dust', x: 12, y: 5, w: 136, h: 20, kind: 'dust', rate: 1.0, color: 2 },
    ],
    puzzleConfig: {
      type: 'rotatePipes',
      puzzleId: 'mb_trace_route',
      titleIcon: 'chip',
      cols: 5,
      rows: 4,
      layout: [
        'ISTSO',
        'XXSXX',
        'XXLSO',
        'XXXXX',
      ],
      initialRotations: [
        '01010',
        '00000',
        '00210',
        '00000',
      ],
      onSolved: [
        { type: 'setFlag', flag: 'mb_exit_open', value: true },
        { type: 'setObjectState', objectId: 'mb_exit_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
        { type: 'spawnParticles', x: 148, y: 24, kind: 'spark', count: 12 },
        { type: 'showBubble', pictograms: ['unlock', 'arrow_right'], anchor: 'nib' },
      ],
    },
    sceneHints: [
      { pictograms: ['hand', 'jumper'] },
      { pictograms: ['jumper', 'plus', 'plug', 'equals', 'heart'] },
      { pictograms: ['chip', 'arrow_right', 'unlock'] },
    ],
  };
}

export const SCENE_03_MOTHERBOARD_TRACES: SceneDef = buildMotherboardTracesScene();
