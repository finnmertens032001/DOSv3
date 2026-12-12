import { generateProceduralCellStars } from './galaxyModel';

export interface StarWorkerRequest {
  key: string;
  seed: number;
  totalStarsBillion: number;
  tierLy: number;
  cx: number;
  cy: number;
  cz: number;
  realStarsInCell: number;
}

export interface StarWorkerResponse {
  key: string;
  stars: ReturnType<typeof generateProceduralCellStars>;
}

self.onmessage = (ev: MessageEvent<StarWorkerRequest>) => {
  const { key, seed, totalStarsBillion, tierLy, cx, cy, cz, realStarsInCell } = ev.data;
  const stars = generateProceduralCellStars(
    seed,
    totalStarsBillion,
    tierLy,
    cx,
    cy,
    cz,
    realStarsInCell
  );
  const res: StarWorkerResponse = { key, stars };
  self.postMessage(res);
};
