/**
 * ============================================================================
 * CRYPT OF ECHOES III — WEB WORKER FOR MACRO MAP & ASYNC CHUNK GENERATION
 * Keeps 60 fps smooth while generating worlds and 64x64 chunks off-thread.
 * ============================================================================
 */

import { generateMacroWorld } from './worldMacro';
import type { MacroWorldData } from './types';
import type { SeaLevelPreset, WorldSizeId } from './config';

type WorkerRequest =
  | {
      type: 'generate_macro';
      reqId: number;
      seed: number;
      sizeId: WorldSizeId;
      seaLevelPreset: SeaLevelPreset;
      worldName: string;
    }
  | {
      type: 'set_macro';
      macro: MacroWorldData;
    };

let cachedMacro: MacroWorldData | null = null;

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'generate_macro') {
    const macro = generateMacroWorld(
      msg.seed,
      msg.sizeId,
      msg.seaLevelPreset,
      msg.worldName,
      (pct, stage) => {
        self.postMessage({ type: 'macro_progress', reqId: msg.reqId, pct, stage });
      }
    );
    cachedMacro = macro;
    self.postMessage({ type: 'macro_done', reqId: msg.reqId, macro });
  } else if (msg.type === 'set_macro') {
    cachedMacro = msg.macro;
    void cachedMacro;
  }
};
