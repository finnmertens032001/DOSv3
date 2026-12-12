import { type BhGeodesicRequest, traceBlackHolePatch } from './blackHoleRenderer';

self.onmessage = (ev: MessageEvent<BhGeodesicRequest>) => {
  const patch = traceBlackHolePatch(ev.data);
  (self as unknown as { postMessage(msg: unknown, transfer?: Transferable[]): void }).postMessage(
    patch,
    [
      patch.captured.buffer,
      patch.hitCount.buffer,
      patch.hitR.buffer,
      patch.hitTh.buffer,
      patch.hitDoppler.buffer,
      patch.hitGrav.buffer,
      patch.outDir.buffer,
      patch.bRs.buffer,
    ]
  );
};
