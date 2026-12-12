/**
 * ============================================================================
 * ASCII GALAXY — DETERMINISTIC HASHED PRNG (xoshiro128** & SplitMix32)
 * Zero-state storage: any spatial cell's star population is regenerated
 * identically from (globalSeed, tier, cx, cy, cz).
 * ============================================================================
 */

export function mixHash32(a: number, b: number, c: number, d: number): number {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ (d | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  return h >>> 0;
}

function splitmix32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x9e3779b9) | 0;
    let t = Math.imul(a ^ (a >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export class Xoshiro128ss {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed0: number, seed1 = 0, seed2 = 0, seed3 = 0) {
    const sm = splitmix32(mixHash32(seed0, seed1, seed2, seed3));
    this.s0 = sm() || 1;
    this.s1 = sm() || 2;
    this.s2 = sm() || 3;
    this.s3 = sm() || 4;
  }

  public nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5), 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return result >>> 0;
  }

  /** Uniform [0, 1) */
  public next(): number {
    return this.nextU32() / 4294967296;
  }

  /** Uniform [min, max) */
  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Integer in [min, max] inclusive */
  public int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Standard normal N(0, 1) via Box-Muller */
  public gaussian(): number {
    const u1 = Math.max(1e-12, this.next());
    const u2 = this.next();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  /** Poisson draw with mean lambda */
  public poisson(lambda: number): number {
    if (lambda <= 0) return 0;
    if (lambda < 30) {
      const L = Math.exp(-lambda);
      let k = 0;
      let p = 1;
      do {
        k++;
        p *= this.next();
      } while (p > L);
      return k - 1;
    }
    // Normal approximation for large lambda (accurate for >=30)
    const sample = Math.round(lambda + Math.sqrt(lambda) * this.gaussian());
    return Math.max(0, sample);
  }
}
