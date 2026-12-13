import { buildSurfaceMap256x128, type SurfaceBodyDescriptor } from './planetSurface';
import { getFallbackDescriptorById } from './terrainFunction';

export interface SurfaceWorkerRequest {
  key: string;
  desc: SurfaceBodyDescriptor;
}

export interface SurfaceWorkerResponse {
  key: string;
  width: number;
  height: number;
  shade: Float32Array;
  color: Uint8Array;
  flags: Uint8Array;
  glyphHint: Uint8Array;
}

if (typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function') {
  self.onmessage = (ev: MessageEvent<SurfaceWorkerRequest>) => {
    if (!ev || !ev.data || typeof ev.data !== 'object') return;
    const { key } = ev.data;
    let { desc } = ev.data;
    if (!key) return;
    if (!desc || typeof desc !== 'object') {
      const candidateId = typeof key === 'string' ? key.split('|')[0] ?? 'sol_mars' : 'sol_mars';
      desc = getFallbackDescriptorById(candidateId);
    }
    try {
      const map = buildSurfaceMap256x128(desc);
      const res: SurfaceWorkerResponse = {
        key,
        width: map.width,
        height: map.height,
        shade: map.shade,
        color: map.color,
        flags: map.flags,
        glyphHint: map.glyphHint,
      };
      (self as unknown as { postMessage(msg: unknown, transfer?: Transferable[]): void }).postMessage(
        res,
        [map.shade.buffer, map.color.buffer, map.flags.buffer, map.glyphHint.buffer]
      );
    } catch (err) {
      console.warn('[PlanetSurfaceWorker] buildSurfaceMap256x128 failed:', err);
    }
  };
}
