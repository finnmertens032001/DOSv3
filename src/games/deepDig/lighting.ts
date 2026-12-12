import { BlockId, DAY_LENGTH, VIEW_TILES_X, VIEW_TILES_Y } from './constants';
import { BLOCKS } from './data';
import type { WorldGrid } from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — DAY/NIGHT CYCLE & DISCRETE 4-LEVEL FLOOD-FILL LIGHTING ENGINE
 * 4 exact brightness levels:
 *   3 = full color (daylight / torch distance 0..2)
 *   2 = 50% black checkerboard (dusk, night surface, torch distance 3..4)
 *   1 = 25% sparse pixels (twilight cave mouth, torch distance 5..6)
 *   0 = pitch black (unlit deep caves, torch distance 7+)
 * ============================================================================
 */

export interface DayNightState {
  phase: number; // 0..1 (0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight)
  sunLight: 0 | 1 | 2 | 3;
  dayFactor: number; // 0 night .. 1 day
  twilightFactor: number; // peak near dawn & dusk
  sunVisible: boolean;
  moonVisible: boolean;
  celestialX: number; // 0..319 screen pixel center
  celestialY: number; // 0..175 screen pixel center
  clockText: string;
  periodLabel: 'DAWN' | 'DAY' | 'DUSK' | 'NIGHT';
  isNight: boolean;
}

export function getDayNightState(worldTimeSec: number, dayLength = DAY_LENGTH): DayNightState {
  const safeLen = Math.max(10, dayLength);
  const phase = (((worldTimeSec % safeLen) + safeLen) % safeLen) / safeLen;
  const sunSin = Math.sin(phase * Math.PI * 2);
  const dayFactor = Math.max(0, Math.min(1, (sunSin + 0.24) / 1.15));

  // Surface never drops below level 2 (checkerboard) at night so player can always see outside
  let sunLight: 0 | 1 | 2 | 3 = 2;
  if (sunSin > 0.22) sunLight = 3;
  else sunLight = 2;

  const dSunrise = Math.min(phase, 1 - phase);
  const dSunset = Math.abs(phase - 0.5);
  const twilightFactor = Math.max(
    Math.exp(-(dSunrise * dSunrise) / 0.006),
    Math.exp(-(dSunset * dSunset) / 0.006)
  );

  const sunVisible = sunSin > -0.14;
  const moonVisible = !sunVisible;

  let celestialX = 160;
  let celestialY = 40;
  if (sunVisible) {
    const arcT = Math.max(0, Math.min(1, (phase + 0.05) / 0.6));
    celestialX = Math.round(24 + arcT * 272);
    celestialY = Math.round(115 - Math.sin(arcT * Math.PI) * 95);
  } else {
    const nightT = Math.max(0, Math.min(1, (phase - 0.5) / 0.5));
    celestialX = Math.round(24 + nightT * 272);
    celestialY = Math.round(112 - Math.sin(nightT * Math.PI) * 90);
  }

  const hoursFloat = (phase * 24 + 6) % 24;
  const hh = Math.floor(hoursFloat);
  const mm = Math.floor((hoursFloat - hh) * 60);
  const clockText = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  let periodLabel: DayNightState['periodLabel'] = 'DAY';
  if (phase >= 0.45 && phase < 0.56) periodLabel = 'DUSK';
  else if (phase >= 0.56 && phase < 0.92) periodLabel = 'NIGHT';
  else if (phase >= 0.92 || phase < 0.08) periodLabel = 'DAWN';

  return {
    phase,
    sunLight,
    dayFactor,
    twilightFactor,
    sunVisible,
    moonVisible,
    celestialX,
    celestialY,
    clockText,
    periodLabel,
    isNight: periodLabel === 'NIGHT',
  };
}

export class IncrementalLightingEngine {
  private readonly queue = new Int32Array(2048 * 512);
  private lastSunLight: number = -1;

  /**
   * Maps 0..7 fine light onto the 4 discrete EGA mask levels:
   *   5..7 -> 3 (full, torch dist 0..2)
   *   3..4 -> 2 (50% checker, torch dist 3..4)
   *   1..2 -> 1 (25% sparse, torch dist 5..6)
   *   0    -> 0 (black, torch dist 7+)
   */
  private fineToQuantized(fine: number): 0 | 1 | 2 | 3 {
    if (fine <= 0) return 0;
    if (fine >= 5) return 3;
    if (fine >= 3) return 2;
    return 1;
  }

  public recomputeRegion(
    world: WorldGrid,
    sunLight: 0 | 1 | 2 | 3,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    const { width, height, blocks, walls, fineLight, light, skyClearY } = world;
    const x0 = Math.max(0, minX);
    const y0 = Math.max(0, minY);
    const x1 = Math.min(width - 1, maxX);
    const y1 = Math.min(height - 1, maxY);

    // sunLight 3 -> fine 7 (full), 2 -> fine 4 (50% checker), 1 -> fine 2, 0 -> 0
    const skyFine = sunLight === 3 ? 7 : sunLight === 2 ? 4 : sunLight === 1 ? 2 : 0;
    const pad = 10;
    const seedX0 = Math.max(0, x0 - pad);
    const seedY0 = Math.max(0, y0 - pad);
    const seedX1 = Math.min(width - 1, x1 + pad);
    const seedY1 = Math.min(height - 1, y1 + pad);

    for (let y = y0; y <= y1; y++) {
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        fineLight[row + x] = 0;
        light[row + x] = 0;
      }
    }

    let head = 0;
    let tail = 0;
    const qMax = this.queue.length;

    for (let y = seedY0; y <= seedY1; y++) {
      const row = y * width;
      for (let x = seedX0; x <= seedX1; x++) {
        const idx = row + x;
        const insideInner = x >= x0 && x <= x1 && y >= y0 && y <= y1;
        const b = blocks[idx] as BlockId;
        const w = walls[idx] as BlockId;
        const emit = BLOCKS[b].lightEmit;

        let seeded = insideInner ? 0 : fineLight[idx]!;
        if (emit > 0) {
          const emitFine = emit === 3 ? 7 : emit === 2 ? 4 : 2;
          if (emitFine > seeded) seeded = emitFine;
        }
        // Sunlight illuminates tiles open to sky (no background wall and at/above skyClearY)
        if (skyFine > 0 && w === BlockId.AIR && y <= skyClearY[x]!) {
          if (skyFine > seeded) seeded = skyFine;
        }

        if (seeded > 0) {
          fineLight[idx] = seeded;
          light[idx] = this.fineToQuantized(seeded);
          if (seeded > 1 && tail < qMax) {
            this.queue[tail++] = idx;
          }
        }
      }
    }

    while (head < tail) {
      const idx = this.queue[head++];
      const cur = fineLight[idx]!;
      if (cur <= 1) continue;

      const cx = idx % width;
      const cy = (idx - cx) / width;

      for (let d = 0; d < 4; d++) {
        const nx = d === 0 ? cx - 1 : d === 1 ? cx + 1 : cx;
        const ny = d === 2 ? cy - 1 : d === 3 ? cy + 1 : cy;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;

        const nIdx = ny * width + nx;
        const nb = blocks[nIdx] as BlockId;
        const cost = BLOCKS[nb].transparent ? 1 : 3;
        const next = cur - cost;
        if (next > 0 && next > fineLight[nIdx]!) {
          fineLight[nIdx] = next;
          light[nIdx] = this.fineToQuantized(next);
          if (next > 1 && tail < qMax) {
            this.queue[tail++] = nIdx;
          }
        }
      }
    }
  }

  public updateAroundBlock(
    world: WorldGrid,
    tx: number,
    ty: number,
    sunLight: 0 | 1 | 2 | 3,
    radius = 10
  ): void {
    const minY = Math.max(0, ty - radius);
    const maxY = Math.min(world.height - 1, Math.max(ty + radius, world.skyClearY[tx]! + 4));
    this.recomputeRegion(
      world,
      sunLight,
      tx - radius,
      minY,
      tx + radius,
      Math.min(ty + radius + 10, maxY)
    );
  }

  public syncViewportSun(
    world: WorldGrid,
    camTileX: number,
    camTileY: number,
    sunLight: 0 | 1 | 2 | 3,
    force = false
  ): void {
    if (!force && sunLight === this.lastSunLight) return;
    this.lastSunLight = sunLight;
    this.recomputeRegion(
      world,
      sunLight,
      camTileX - 12,
      camTileY - 12,
      camTileX + VIEW_TILES_X + 12,
      camTileY + VIEW_TILES_Y + 12
    );
  }

  public recomputeFullWorld(world: WorldGrid, sunLight: 0 | 1 | 2 | 3): void {
    this.lastSunLight = sunLight;
    const { width, height } = world;
    if (width * height <= this.queue.length) {
      this.recomputeRegion(world, sunLight, 0, 0, width - 1, height - 1);
    } else {
      const bandW = 256;
      for (let x0 = 0; x0 < width; x0 += bandW) {
        this.recomputeRegion(world, sunLight, x0, 0, Math.min(width - 1, x0 + bandW - 1), height - 1);
      }
    }
  }
}

export function computeBrightnessFeed(
  world: WorldGrid,
  camTileX: number,
  camTileY: number,
  dayNight: DayNightState
): number {
  const { width, height, blocks, light } = world;
  let lightSum = 0;
  let emitterGlow = 0;
  let count = 0;

  const x0 = Math.max(0, camTileX);
  const y0 = Math.max(0, camTileY);
  const x1 = Math.min(width - 1, camTileX + VIEW_TILES_X);
  const y1 = Math.min(height - 1, camTileY + VIEW_TILES_Y);

  for (let y = y0; y <= y1; y += 2) {
    const row = y * width;
    for (let x = x0; x <= x1; x += 2) {
      const idx = row + x;
      lightSum += light[idx]!;
      const b = blocks[idx] as BlockId;
      if (b === BlockId.TORCH || b === BlockId.FURNACE_LIT) emitterGlow += 0.03;
      else if (b === BlockId.LAVA) emitterGlow += 0.04;
      count++;
    }
  }

  const avgLight = count > 0 ? lightSum / (count * 3) : 0;
  const skyContrib = dayNight.dayFactor * avgLight * 0.25;
  return Math.max(0.02, Math.min(0.42, skyContrib + Math.min(0.16, emitterGlow)));
}
