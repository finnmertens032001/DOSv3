import {
  buildGalaxyDensityGrid,
  type GalaxyGridWorkerRequest,
  type GalaxyGridWorkerResponse,
} from './galaxyDensityGrid';

/**
 * Web Worker that builds the coarse 64x64x32 Milky Way 3D density grid off-thread.
 */
self.onmessage = (ev: MessageEvent<GalaxyGridWorkerRequest>) => {
  const { key, seed, totalStarsBillion } = ev.data;
  const built = buildGalaxyDensityGrid(seed, totalStarsBillion);
  const resp: GalaxyGridWorkerResponse = {
    key,
    density: built.density,
    regionClass: built.regionClass,
    armPacked: built.armPacked,
    hiiPacked: built.hiiPacked,
    dustPacked: built.dustPacked,
  };
  (self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }).postMessage(
    resp,
    [
      built.density.buffer,
      built.regionClass.buffer,
      built.armPacked.buffer,
      built.hiiPacked.buffer,
      built.dustPacked.buffer,
    ]
  );
};
