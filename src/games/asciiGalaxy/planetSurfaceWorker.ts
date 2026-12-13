import { buildSurfaceMap256x128, type SurfaceBodyDescriptor } from './planetSurface';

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

self.onmessage = (ev: MessageEvent<SurfaceWorkerRequest>) => {
  const { key, desc } = ev.data;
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
};
