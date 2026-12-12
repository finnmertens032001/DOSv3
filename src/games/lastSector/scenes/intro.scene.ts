import type { SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

function buildIntroScene(): SceneDef {
  const w = 132;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 7);
  const fg = new LayerCanvas(w, h, ' ', 7);
  const walk = new WalkMaskBuilder(w, h);

  // Old hard drive platter bay silhouettes & faint power rail
  bg.box(22, 6, 88, 28, 8, true);
  bg.box(30, 9, 34, 18, 8, false);
  bg.text(42, 16, '( ( O ) )', 8);
  bg.text(41, 17, 'PLATTER-0', 8);

  // Power conduit running downward to Nib's cradle
  mid.vLine(86, 6, 16, '║', 6);
  mid.box(74, 21, 24, 7, 7, false);
  mid.text(77, 23, 'CRADLE', 8);

  // Foreground cable beam
  fg.hLine(22, 33, 88, '═', 8);

  return {
    id: 'intro',
    name: 'FAILING DRIVE',
    chapter: 0,
    size: { w, h },
    isCutscene: true,
    layers: {
      bg: bg.build(),
      mid: mid.build(),
      fg: fg.build(),
    },
    walkMask: walk.build(),
    entryPoints: { default: { x: 85, y: 25 } },
    objects: [
      {
        id: 'drive_head',
        x: 42,
        y: 12,
        initialState: 'jerk',
        states: {
          jerk: {
            fps: 6,
            loop: true,
            frames: [
              { chars: ['──► [ ]'], defaultColor: 12 },
              { chars: ['─►  [ ]'], defaultColor: 8 },
              { chars: ['──► [X]'], defaultColor: 12 },
            ],
          },
        },
      },
      {
        id: 'sleeping_nib',
        x: 82,
        y: 24,
        initialState: 'wake',
        states: {
          wake: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['  .o.  ', '  /|\\  '], defaultColor: 11 },
              { chars: [' *^.^* ', '  /|\\  '], defaultColor: 14 },
            ],
          },
        },
      },
    ],
    hotspots: [],
    exits: [],
    emitters: [
      { id: 'intro_sparks', x: 40, y: 12, w: 12, h: 4, kind: 'spark', rate: 2.5, color: 14 },
    ],
    puzzleConfig: null,
    onEnter: [
      { type: 'playBeep', kind: 'buzz' },
      { type: 'wait', seconds: 0.7 },
      { type: 'showBubble', pictograms: ['crt', 'spark', 'exclaim'], anchor: 'hud', duration: 1.8 },
      { type: 'wait', seconds: 1.6 },
      { type: 'playBeep', kind: 'chime' },
      { type: 'showBubble', pictograms: ['nib', 'ember', 'arrow_right'], anchor: 'hud', duration: 1.6 },
      { type: 'wait', seconds: 1.5 },
      { type: 'changeScene', sceneId: '01_power_supply', entryPoint: 'default' },
    ],
  };
}

export const INTRO_SCENE: SceneDef = buildIntroScene();
