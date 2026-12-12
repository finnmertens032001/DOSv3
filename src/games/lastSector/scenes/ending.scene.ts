import type { SceneDef } from '../types';
import { LayerCanvas, WalkMaskBuilder } from './artBuilder';

function buildEndingScene(): SceneDef {
  const w = 132;
  const h = 40;
  const bg = new LayerCanvas(w, h, ' ', 8);
  const mid = new LayerCanvas(w, h, ' ', 14);
  const fg = new LayerCanvas(w, h, ' ', 15);
  const walk = new WalkMaskBuilder(w, h);

  // Phosphor dome & dawn rays
  bg.box(10, 4, 112, 32, 10, true);
  bg.hLine(14, 29, 104, '═', 14);
  mid.text(56, 15, '  \\  |  /  ', 14);
  mid.text(56, 16, '───( ☼ )───', 15);
  mid.text(56, 17, '  /  |  \\  ', 14);
  mid.text(59, 27, '.o.', 11);
  mid.text(59, 28, '/|\\', 11);

  fg.text(60, 21, 'SECTOR SAVED.', 15);

  return {
    id: 'ending',
    name: 'THE LAST SECTOR',
    chapter: 11,
    size: { w, h },
    isCutscene: true,
    layers: {
      bg: bg.build(),
      mid: mid.build(),
      fg: fg.build(),
    },
    walkMask: walk.build(),
    entryPoints: { default: { x: 60, y: 28 } },
    objects: [
      {
        id: 'ember_dawn',
        x: 56,
        y: 15,
        initialState: 'glow',
        zOrder: 'fg',
        states: {
          glow: {
            fps: 4,
            loop: true,
            frames: [
              { chars: ['  \\  |  /  ', '───( ☼ )───', '  /  |  \\  '], defaultColor: 14 },
              { chars: ['  *  |  *  ', '───( ♦ )───', '  *  |  *  '], defaultColor: 15 },
            ],
          },
        },
      },
    ],
    hotspots: [],
    exits: [],
    emitters: [
      { id: 'dawn_motes', x: 16, y: 6, w: 100, h: 22, kind: 'dust', rate: 2.0, color: 14 },
    ],
    puzzleConfig: null,
  };
}

export const ENDING_SCENE: SceneDef = buildEndingScene();
