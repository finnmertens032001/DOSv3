import type { SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

function buildCoolingFanScene(): SceneDef {
  const w = 160;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 7);
  const fg = new LayerCanvas(w, h, ' ', 7);
  const walk = new WalkMaskBuilder(w, h);

  // Wind tunnel cavern walls
  bg.box(1, 1, 158, 37, 8, true);
  for (let x = 20; x < 150; x += 28) {
    bg.vLine(x, 2, 34, '│', 8);
  }

  // West door back to Power Supply
  mid.box(3, 21, 8, 10, 11, false);
  mid.text(4, 22, '◄PSU', 11);

  // Salvage toolbox on catwalk left
  mid.box(22, 24, 14, 6, 6, false);
  mid.text(24, 25, 'TOOL CHEST', 14);

  // Fan Tower #1 (jam-able bridge fan)
  mid.box(50, 12, 22, 18, 7, false);
  mid.text(55, 13, 'FAN UNIT-01', 11);

  // Chasm & Windmill Bridge spanning Fan #1, Fan #2, Fan #3 (cols 74..128)
  bg.fill(72, 31, 58, 6, ' ', 8);
  bg.hLine(72, 33, 58, '~', 8);
  mid.box(80, 10, 18, 19, 8, false);
  mid.text(85, 11, 'FAN-02', 11);
  mid.box(106, 10, 18, 19, 8, false);
  mid.text(111, 11, 'FAN-03', 11);

  // Heat-sink wind chime fins overhead
  mid.text(40, 6, '││││││││││││', 11);
  mid.text(40, 7, '└┴┴┴┴┴┴┴┴┴┴┘', 7);

  // East platform & Motherboard Trace exit
  bg.fill(4, 31, 48, 1, '═', 7);
  bg.fill(130, 31, 26, 1, '═', 10);
  mid.box(144, 20, 11, 11, 10, true);
  mid.text(146, 21, 'TRACE→', 14);

  // Foreground shroud pillars (occlude Nib!)
  fg.vLine(48, 16, 20, '║', 8);
  fg.vLine(132, 16, 20, '║', 8);
  fg.hLine(3, 36, 154, '▀', 8);

  walk.rect(10, 29, 44, 3, '#');
  walk.rect(130, 29, 24, 3, '#');

  return {
    id: '02_cooling_fan_forest',
    name: 'COOLING FAN FOREST',
    chapter: 2,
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
        id: 'fan_01_blades',
        x: 54,
        y: 16,
        initialState: 'spinning',
        states: {
          spinning: {
            fps: 8,
            loop: true,
            frames: [
              { chars: ['   \\   |   /   ', '───────O───────', '   /   |   \\   '], defaultColor: 11 },
              { chars: ['     \\ | /     ', '  ─────O─────  ', '     / | \\     '], defaultColor: 7 },
              { chars: ['   |   /   \\   ', '  ═══──O──═══  ', '   \\   /   |   '], defaultColor: 15 },
            ],
          },
          jammed: {
            fps: 2,
            loop: true,
            frames: [
              { chars: ['  /_│          ', '═══════O═══════', '       ║       '], defaultColor: 10 },
            ],
          },
        },
      },
      {
        id: 'fan_02_blades',
        x: 84,
        y: 16,
        initialState: 'spinning',
        states: {
          spinning: {
            fps: 6,
            loop: true,
            frames: [
              { chars: [' \\   |   / ', '─────O─────', ' /   |   \\ '], defaultColor: 11 },
              { chars: ['   |   /   ', '  ───O───  ', '   /   |   '], defaultColor: 7 },
            ],
          },
        },
      },
      {
        id: 'fan_03_blades',
        x: 110,
        y: 16,
        initialState: 'spinning',
        states: {
          spinning: {
            fps: 7,
            loop: true,
            frames: [
              { chars: [' \\   |   / ', '─────O─────', ' /   |   \\ '], defaultColor: 11 },
              { chars: ['   /   |   ', '  ───O───  ', '   |   \\   '], defaultColor: 7 },
            ],
          },
        },
      },
      {
        id: 'dust_mite',
        x: 38,
        y: 29,
        initialState: 'sleep',
        states: {
          sleep: {
            fps: 3,
            loop: true,
            frames: [
              { chars: ['(°·°) z'], defaultColor: 7, ticks: 3 },
              { chars: ['(°·°) Z'], defaultColor: 11, ticks: 3 },
            ],
          },
          startled: {
            fps: 8,
            loop: true,
            frames: [
              { chars: ['(O_O)! '], defaultColor: 14 },
              { chars: ['(o_o)  '], defaultColor: 15 },
            ],
          },
        },
      },
      {
        id: 'bridge_plank',
        x: 56,
        y: 30,
        initialState: 'gap',
        states: {
          gap: {
            fps: 2,
            loop: true,
            frames: [
              { chars: ['[GAP — CROSS AT TIMING TERMINAL ►]'], defaultColor: 12 },
            ],
          },
          crossed: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['══════════════════════════════════════════════════════════════════════════'], defaultColor: 10 },
            ],
          },
        },
      },
      {
        id: 'cf_exit_gate',
        x: 145,
        y: 23,
        initialState: 'locked',
        states: {
          locked: { fps: 2, loop: true, frames: [{ chars: ['║LOCKED║', '║██████║'], defaultColor: 12 }] },
          open: { fps: 4, loop: true, frames: [{ chars: ['║ ►►►► ║', '║      ║'], defaultColor: 10 }] },
        },
      },
    ],
    hotspots: [
      {
        id: 'hs_tool_chest',
        kind: 'pickup',
        hoverPictogram: 'wedge',
        x: 22,
        y: 24,
        w: 14,
        h: 6,
        walkTo: { x: 28, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'cf_took_wedge' },
            then: [
              { type: 'playBeep', kind: 'click' },
              { type: 'showBubble', pictograms: ['wedge', 'wire'], anchor: 'nib' },
            ],
            else: [
              { type: 'setFlag', flag: 'cf_took_wedge', value: true },
              { type: 'giveItem', itemId: 'rubber_wedge' },
              { type: 'giveItem', itemId: 'copper_wire' },
              { type: 'showBubble', pictograms: ['wedge', 'plus', 'wire'], anchor: 'nib' },
            ],
          },
        ],
        hintTiers: [
          { pictograms: ['hand', 'wedge'] },
        ],
      },
      {
        id: 'hs_fan_01_jam',
        kind: 'use',
        hoverPictogram: 'fan',
        x: 50,
        y: 12,
        w: 22,
        h: 17,
        walkTo: { x: 47, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'cf_fan_jammed' },
            then: [
              { type: 'startPuzzle', puzzleId: 'cf_fan_bridge' },
            ],
            else: [
              { type: 'playBeep', kind: 'fan' },
              { type: 'showBubble', pictograms: ['fan', 'exclaim', 'wedge'], anchor: 'hotspot' },
            ],
          },
        ],
        onUseItem: {
          rubber_wedge: [
            { type: 'removeItem', itemId: 'rubber_wedge' },
            { type: 'setFlag', flag: 'cf_fan_jammed', value: true },
            { type: 'setObjectState', objectId: 'fan_01_blades', state: 'jammed' },
            { type: 'playBeep', kind: 'click' },
            { type: 'spawnParticles', x: 60, y: 17, kind: 'spark', count: 8 },
            { type: 'showBubble', pictograms: ['wedge', 'equals', 'check'], anchor: 'hotspot' },
          ],
        },
        hintTiers: [
          { pictograms: ['wedge', 'plus', 'fan', 'equals', 'check'] },
          { pictograms: ['clock', 'arrow_right', 'fan'] },
        ],
      },
      {
        id: 'hs_crossing_chasm',
        kind: 'puzzle',
        hoverPictogram: 'clock',
        x: 74,
        y: 20,
        w: 54,
        h: 12,
        walkTo: { x: 52, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: 'cf_fan_jammed' },
            then: [
              {
                type: 'if',
                condition: { flag: 'cf_exit_open' },
                then: [
                  { type: 'walkTo', x: 136, y: 30 },
                ],
                else: [{ type: 'startPuzzle', puzzleId: 'cf_fan_bridge' }],
              },
            ],
            else: [
              { type: 'playBeep', kind: 'blocked' },
              { type: 'showBubble', pictograms: ['wedge', 'arrow_left', 'fan'], anchor: 'nib' },
            ],
          },
        ],
      },
      {
        id: 'hs_chimes_gag',
        kind: 'gag',
        hoverPictogram: 'ear',
        x: 39,
        y: 5,
        w: 14,
        h: 4,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'chime' },
          { type: 'spawnParticles', x: 45, y: 7, kind: 'notes', count: 6 },
        ],
      },
      {
        id: 'hs_mite_gag',
        kind: 'gag',
        hoverPictogram: 'zzz',
        x: 37,
        y: 28,
        w: 8,
        h: 3,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'buzz' },
          { type: 'playAnim', objectId: 'dust_mite', state: 'startled', duration: 1.1, thenState: 'sleep' },
          { type: 'showBubble', pictograms: ['zzz', 'exclaim'], anchor: 'hotspot', duration: 1.5 },
        ],
      },
      {
        id: 'hs_dust_pile_gag',
        kind: 'gag',
        hoverPictogram: 'fan',
        x: 14,
        y: 27,
        w: 7,
        h: 4,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'fan' },
          { type: 'spawnParticles', x: 17, y: 27, kind: 'dust', count: 12 },
        ],
      },
      {
        id: 'hs_rpm_dial_gag',
        kind: 'gag',
        hoverPictogram: 'clock',
        x: 82,
        y: 10,
        w: 14,
        h: 5,
        noWalk: true,
        onClick: [
          { type: 'playBeep', kind: 'click' },
          { type: 'showBubble', pictograms: ['fan', 'clock'], anchor: 'hotspot', duration: 1.5 },
        ],
      },
    ],
    exits: [
      {
        id: 'exit_back_psu',
        x: 3,
        y: 21,
        w: 8,
        h: 10,
        targetScene: '01_power_supply',
        entryPoint: 'from_east',
        walkTo: { x: 10, y: 30 },
        hoverPictogram: 'arrow_left',
      },
      {
        id: 'exit_to_traces',
        x: 144,
        y: 20,
        w: 11,
        h: 11,
        targetScene: '03_motherboard_traces',
        entryPoint: 'from_west',
        walkTo: { x: 145, y: 30 },
        requiresFlag: 'cf_exit_open',
        lockedBubble: ['lock', 'fan'],
        hoverPictogram: 'arrow_right',
      },
    ],
    emitters: [
      { id: 'wind_dust', x: 4, y: 8, w: 140, h: 20, kind: 'dust', rate: 4.5, color: 7 },
    ],
    puzzleConfig: {
      type: 'timingCrossing',
      puzzleId: 'cf_fan_bridge',
      titleIcon: 'fan',
      width: 56,
      lanes: [
        {
          id: 'lane_fan_1',
          type: 'hazard',
          cycleLength: 10,
          safeStart: 0,
          safeEnd: 0,
          phaseOffset: 0,
          safeWhenFlag: 'cf_fan_jammed',
          glyphSafe: '═',
          glyphDanger: 'X',
        },
        {
          id: 'lane_catwalk',
          type: 'safe',
          cycleLength: 1,
          safeStart: 0,
          safeEnd: 1,
          phaseOffset: 0,
          glyphSafe: '═',
          glyphDanger: 'X',
        },
        {
          id: 'lane_fan_2',
          type: 'hazard',
          cycleLength: 12,
          safeStart: 0,
          safeEnd: 6,
          phaseOffset: 2,
          glyphSafe: ' ',
          glyphDanger: '/',
        },
        {
          id: 'lane_fan_3',
          type: 'hazard',
          cycleLength: 12,
          safeStart: 4,
          safeEnd: 10,
          phaseOffset: 5,
          glyphSafe: ' ',
          glyphDanger: '\\',
        },
      ],
      onSolved: [
        { type: 'setFlag', flag: 'cf_exit_open', value: true },
        { type: 'setObjectState', objectId: 'bridge_plank', state: 'crossed' },
        { type: 'setObjectState', objectId: 'cf_exit_gate', state: 'open' },
        { type: 'walkTo', x: 140, y: 30 },
        { type: 'playBeep', kind: 'solve' },
        { type: 'showBubble', pictograms: ['check', 'arrow_right'], anchor: 'nib' },
      ],
    },
    sceneHints: [
      { pictograms: ['hand', 'wedge'] },
      { pictograms: ['wedge', 'plus', 'fan', 'equals', 'check'] },
      { pictograms: ['clock', 'arrow_right', 'fan'] },
    ],
  };
}

export const SCENE_02_COOLING_FAN: SceneDef = buildCoolingFanScene();
