import type { PuzzleConfig, SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

interface StubSpec {
  id: string;
  name: string;
  chapter: number;
  prevScene: string;
  nextScene: string;
  accentColor: number;
  motifRows: readonly string[];
  puzzleConfig: PuzzleConfig;
  darkMask?: { radiusX: number; radiusY: number; disabledWhenFlag?: string };
}

function buildStubScene(spec: StubSpec): SceneDef {
  const w = 132;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 7);
  const fg = new LayerCanvas(w, h, ' ', 7);
  const walk = new WalkMaskBuilder(w, h);

  bg.box(2, 1, 128, 37, 8, true);
  bg.hLine(3, 6, 126, '─', 8);
  bg.fill(4, 31, 124, 1, '═', spec.accentColor);
  bg.fill(4, 32, 124, 5, '─', 8);

  // Decorative architectural silhouette motif in background/midground
  const startY = 10;
  for (let i = 0; i < spec.motifRows.length; i++) {
    mid.text(28, startY + i, spec.motifRows[i]!, spec.accentColor);
  }

  // West door back
  mid.box(4, 21, 9, 10, 11, false);
  mid.text(5, 22, '◄BACK', 11);

  // Centerpiece planned puzzle terminal
  mid.box(56, 20, 20, 9, 14, true);
  mid.text(59, 22, `[${spec.name.slice(0, 12)}]`, 14);
  mid.text(60, 24, 'PUZZLE NODE', 11);

  // East exit portal
  mid.box(118, 20, 10, 11, 10, true);
  mid.text(120, 21, 'NEXT►', 14);

  // Foreground vertical girder
  fg.vLine(44, 14, 22, '║', 8);
  fg.vLine(88, 14, 22, '║', 8);

  walk.rect(10, 29, 112, 3, '#');

  const solvedFlag = `${spec.id}_done`;

  return {
    id: spec.id,
    name: spec.name,
    chapter: spec.chapter,
    size: { w, h },
    isStub: true,
    layers: {
      bg: bg.build(),
      mid: mid.build(),
      fg: fg.build(),
    },
    walkMask: walk.build(),
    entryPoints: {
      default: { x: 18, y: 30 },
      from_west: { x: 18, y: 30 },
      from_east: { x: 112, y: 30 },
    },
    objects: [
      {
        id: `${spec.id}_gate`,
        x: 119,
        y: 23,
        initialState: 'locked',
        states: {
          locked: { fps: 2, loop: true, frames: [{ chars: ['║LOCK║', '║████║'], defaultColor: 12 }] },
          open: { fps: 4, loop: true, frames: [{ chars: ['║ ►► ║', '║    ║'], defaultColor: 10 }] },
        },
      },
    ],
    hotspots: [
      {
        id: `hs_${spec.id}_puzzle`,
        kind: 'puzzle',
        hoverPictogram: spec.puzzleConfig.titleIcon,
        x: 56,
        y: 20,
        w: 20,
        h: 9,
        walkTo: { x: 66, y: 29 },
        onClick: [
          {
            type: 'if',
            condition: { flag: solvedFlag },
            then: [
              { type: 'playBeep', kind: 'chime' },
              { type: 'showBubble', pictograms: [spec.puzzleConfig.titleIcon, 'check'], anchor: 'hotspot' },
            ],
            else: [{ type: 'startPuzzle', puzzleId: spec.puzzleConfig.puzzleId }],
          },
        ],
        hintTiers: [{ pictograms: [spec.puzzleConfig.titleIcon, 'arrow_right', 'unlock'] }],
      },
    ],
    exits: [
      {
        id: `${spec.id}_prev`,
        x: 4,
        y: 21,
        w: 9,
        h: 10,
        targetScene: spec.prevScene,
        entryPoint: 'from_east',
        walkTo: { x: 12, y: 30 },
        hoverPictogram: 'arrow_left',
      },
      {
        id: `${spec.id}_next`,
        x: 118,
        y: 20,
        w: 10,
        h: 11,
        targetScene: spec.nextScene,
        entryPoint: 'from_west',
        walkTo: { x: 118, y: 30 },
        requiresFlag: solvedFlag,
        lockedBubble: ['lock', spec.puzzleConfig.titleIcon],
        hoverPictogram: 'arrow_right',
      },
    ],
    emitters: [{ id: `${spec.id}_dust`, x: 10, y: 7, w: 110, h: 20, kind: 'dust', rate: 1.0, color: 8 }],
    puzzleConfig: spec.puzzleConfig,
    darkMask: spec.darkMask,
  };
}

export const STUB_SCENES: readonly SceneDef[] = [
  buildStubScene({
    id: '04_memory_banks',
    name: 'MEMORY BANKS',
    chapter: 4,
    prevScene: '03_motherboard_traces',
    nextScene: '05_the_cache',
    accentColor: 9,
    motifRows: [
      '┌────────┐  ┌────────┐  ┌────────┐  ┌────────┐  ┌────────┐',
      '│ [■][ ] │  │ [ ][■] │  │ [■][■] │  │ [■][ ] │  │ [ ][■] │',
      '│ [■][■] │  │ [■][ ] │  │ [ ][■] │  │ [ ][■] │  │ [■][■] │',
      '└────────┘  └────────┘  └────────┘  └────────┘  └────────┘',
    ],
    puzzleConfig: {
      type: 'patternMatch',
      puzzleId: 'mem_pins',
      titleIcon: 'key',
      pins: 5,
      maxLevel: 3,
      targetPattern: [2, 1, 3, 0, 2],
      initialPattern: [0, 1, 1, 2, 0],
      onSolved: [
        { type: 'setFlag', flag: '04_memory_banks_done', value: true },
        { type: 'setObjectState', objectId: '04_memory_banks_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '05_the_cache',
    name: 'THE CACHE',
    chapter: 5,
    prevScene: '04_memory_banks',
    nextScene: '06_disk_platter_sea',
    accentColor: 11,
    motifRows: [
      '╔══════════════════════════════════════════════════════════╗',
      '║  [A] ──► [B] ──► [E] ──► [ ] ──► [C] ──► [D] ──► [OUT]   ║',
      '╚══════════════════════════════════════════════════════════╝',
    ],
    puzzleConfig: {
      type: 'slidingSort',
      puzzleId: 'cache_queue',
      titleIcon: 'ember',
      cols: 5,
      rows: 3,
      initialBoard: [
        '#.#.#',
        'EA.B.',
        '#.#.#',
      ],
      goalCells: [{ x: 4, y: 1, ch: 'E' }],
      onSolved: [
        { type: 'setFlag', flag: '05_the_cache_done', value: true },
        { type: 'setObjectState', objectId: '05_the_cache_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '06_disk_platter_sea',
    name: 'PLATTER SEA',
    chapter: 6,
    prevScene: '05_the_cache',
    nextScene: '07_keyboard_buffer',
    accentColor: 3,
    motifRows: [
      '      ________________________________________________      ',
      '  ___/              MAGNETIC PLATTER HORIZON          \\___  ',
      '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    ],
    puzzleConfig: {
      type: 'gearTrain',
      puzzleId: 'platter_gears',
      titleIcon: 'gear',
      cols: 8,
      rows: 4,
      sockets: [
        { id: 'drv', x: 1, y: 2, role: 'drive', initialGear: 'medium' },
        { id: 's1', x: 3, y: 2, role: 'slot', initialGear: null },
        { id: 's2', x: 5, y: 2, role: 'slot', initialGear: null },
        { id: 'tgt', x: 7, y: 2, role: 'target', initialGear: 'medium' },
      ],
      trayGears: ['medium', 'medium', 'small'],
      onSolved: [
        { type: 'setFlag', flag: '06_disk_platter_sea_done', value: true },
        { type: 'setObjectState', objectId: '06_disk_platter_sea_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '07_keyboard_buffer',
    name: 'KEY BUFFER',
    chapter: 7,
    prevScene: '06_disk_platter_sea',
    nextScene: '08_pc_speaker_cavern',
    accentColor: 7,
    motifRows: [
      '┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐',
      '│ ESC │ │  Q  │ │  W  │ │  E  │ │  R  │ │  T  │ │ RET │',
      '└─────┘ └─────┘ └─────┘ └─────┘ └─────┘ └─────┘ └─────┘',
    ],
    puzzleConfig: {
      type: 'sequenceLock',
      puzzleId: 'key_chimes',
      titleIcon: 'bell',
      padCount: 4,
      rounds: [
        [0, 2],
        [0, 2, 1, 3],
      ],
      padSymbols: ['▲', '■', '♦', '*'],
      padColors: [14, 11, 10, 13],
      padFreqs: [440, 523, 659, 784],
      onSolved: [
        { type: 'setFlag', flag: '07_keyboard_buffer_done', value: true },
        { type: 'setObjectState', objectId: '07_keyboard_buffer_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '08_pc_speaker_cavern',
    name: 'SPEAKER CAVERN',
    chapter: 8,
    prevScene: '07_keyboard_buffer',
    nextScene: '09_video_cable_tunnel',
    accentColor: 13,
    motifRows: [
      '         (( ( (   ╔═══════════╗   ) ) ))          ',
      '        (( ( (    ║  (  O  )  ║    ) ) ))         ',
      '         (( ( (   ╚═══════════╝   ) ) ))          ',
    ],
    puzzleConfig: {
      type: 'sequenceLock',
      puzzleId: 'speaker_echo',
      titleIcon: 'ear',
      padCount: 4,
      rounds: [
        [1, 3, 0],
        [1, 3, 0, 2],
      ],
      padSymbols: ['♪', '♫', '♦', '○'],
      padColors: [11, 14, 13, 10],
      padFreqs: [330, 440, 554, 659],
      onSolved: [
        { type: 'setFlag', flag: '08_pc_speaker_cavern_done', value: true },
        { type: 'setObjectState', objectId: '08_pc_speaker_cavern_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '09_video_cable_tunnel',
    name: 'VIDEO CABLE',
    chapter: 9,
    prevScene: '08_pc_speaker_cavern',
    nextScene: '10_inside_crt',
    accentColor: 14,
    motifRows: [
      '════════════════════════════════════════════════════════════',
      '  RED ──  GREEN ──  BLUE ──  HSYNC ──  VSYNC ──►  [CRT]    ',
      '════════════════════════════════════════════════════════════',
    ],
    darkMask: { radiusX: 20, radiusY: 9, disabledWhenFlag: '09_video_cable_tunnel_done' },
    puzzleConfig: {
      type: 'darkRadius',
      puzzleId: 'cable_beacons',
      titleIcon: 'eye',
      radiusX: 6,
      radiusY: 3,
      beacons: [
        { id: 'b1', x: 8, y: 2, flag: 'vc_b1' },
        { id: 'b2', x: 18, y: 8, flag: 'vc_b2' },
      ],
      onSolved: [
        { type: 'setFlag', flag: '09_video_cable_tunnel_done', value: true },
        { type: 'setObjectState', objectId: '09_video_cable_tunnel_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
      ],
    },
  }),
  buildStubScene({
    id: '10_inside_crt',
    name: 'INSIDE THE CRT',
    chapter: 10,
    prevScene: '09_video_cable_tunnel',
    nextScene: 'ending',
    accentColor: 10,
    motifRows: [
      '       \\   |   /     PHOSPHOR DOME     \\   |   /       ',
      '   ───────( * )─────────────────────────( * )───────   ',
      '       /   |   \\                       /   |   \\       ',
    ],
    puzzleConfig: {
      type: 'patternMatch',
      puzzleId: 'crt_guns',
      titleIcon: 'crt',
      pins: 4,
      maxLevel: 3,
      targetPattern: [3, 2, 3, 1],
      initialPattern: [1, 0, 1, 2],
      onSolved: [
        { type: 'setFlag', flag: '10_inside_crt_done', value: true },
        { type: 'setObjectState', objectId: '10_inside_crt_gate', state: 'open' },
        { type: 'playBeep', kind: 'solve' },
        { type: 'triggerEnding' },
      ],
    },
  }),
];
