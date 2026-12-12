import { evaluateConditions } from './sceneLoader';
import type {
  AmbientEmitterDef,
  AsciiFrame,
  LastSectorSaveData,
  SceneDef,
  SceneObjectDef,
} from './types';

export interface ActiveParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  ch: string;
  color: number;
}

export interface ObjectRuntimeState {
  state: string;
  elapsed: number;
  tempTimer: number;
  thenState?: string;
}

export class AnimationManager {
  public clock = 0;
  public tick10Hz = 0;
  public particles: ActiveParticle[] = [];
  private objectStates = new Map<string, ObjectRuntimeState>();
  private emitterAccum = new Map<string, number>();
  private ageSeed = 1337;

  public resetForScene(scene: SceneDef, save: LastSectorSaveData): void {
    this.particles = [];
    this.objectStates.clear();
    this.emitterAccum.clear();
    const persisted = save.objectStates[scene.id] ?? {};
    for (const obj of scene.objects) {
      const st = persisted[obj.id] && obj.states[persisted[obj.id]!] ? persisted[obj.id]! : obj.initialState;
      this.objectStates.set(obj.id, {
        state: st,
        elapsed: 0,
        tempTimer: 0,
      });
    }
  }

  public setObjectState(
    sceneId: string,
    objectId: string,
    state: string,
    save: LastSectorSaveData
  ): void {
    const rt = this.objectStates.get(objectId) ?? { state, elapsed: 0, tempTimer: 0 };
    rt.state = state;
    rt.elapsed = 0;
    rt.tempTimer = 0;
    rt.thenState = undefined;
    this.objectStates.set(objectId, rt);
    if (!save.objectStates[sceneId]) save.objectStates[sceneId] = {};
    save.objectStates[sceneId]![objectId] = state;
  }

  public playTemporaryAnim(
    objectId: string,
    state: string,
    duration: number,
    thenState?: string
  ): void {
    const rt = this.objectStates.get(objectId);
    if (!rt) return;
    rt.state = state;
    rt.elapsed = 0;
    rt.tempTimer = Math.max(0.05, duration);
    rt.thenState = thenState;
  }

  public spawnBurst(
    x: number,
    y: number,
    kind: 'spark' | 'dust' | 'notes',
    count = 6
  ): void {
    const sparkChars = ['*', '+', '\'', '`', '^'];
    const noteChars = ['♪', '♫', '·'];
    const dustChars = ['.', ',', '\''];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / Math.max(1, count) + (this.nextRand() - 0.5) * 0.5;
      const speed = kind === 'spark' ? 10 + this.nextRand() * 14 : 3 + this.nextRand() * 5;
      const ch =
        kind === 'spark'
          ? sparkChars[i % sparkChars.length]!
          : kind === 'notes'
            ? noteChars[i % noteChars.length]!
            : dustChars[i % dustChars.length]!;
      const color =
        kind === 'spark'
          ? i % 2 === 0
            ? 14
            : 12
          : kind === 'notes'
            ? i % 2 === 0
              ? 11
              : 13
            : 7;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * (kind === 'notes' ? -0.7 : 0.45),
        life: 0,
        maxLife: kind === 'spark' ? 0.38 + this.nextRand() * 0.2 : 0.75 + this.nextRand() * 0.4,
        ch,
        color,
      });
    }
  }

  private nextRand(): number {
    this.ageSeed = (this.ageSeed * 1664525 + 1013904223) >>> 0;
    return this.ageSeed / 4294967296;
  }

  public update(
    dt: number,
    scene: SceneDef,
    save: LastSectorSaveData,
    crtAging01: number
  ): void {
    this.clock += dt;
    this.tick10Hz = Math.floor(this.clock * 10);

    // Advance object timelines and restore temporary click-gag anims
    for (const obj of scene.objects) {
      const rt = this.objectStates.get(obj.id);
      if (!rt) continue;
      rt.elapsed += dt;
      if (rt.tempTimer > 0) {
        rt.tempTimer -= dt;
        if (rt.tempTimer <= 0) {
          rt.tempTimer = 0;
          const fallback = rt.thenState ?? obj.initialState;
          rt.state = fallback;
          rt.elapsed = 0;
          rt.thenState = undefined;
          if (!save.objectStates[scene.id]) save.objectStates[scene.id] = {};
          save.objectStates[scene.id]![obj.id] = fallback;
        }
      }
    }

    // Update ambient emitters (CRT aging lightly boosts dust specks decoratively, read-only)
    const emitters: readonly AmbientEmitterDef[] = scene.emitters ?? [];
    const agingBoost = 1 + Math.max(0, Math.min(1, crtAging01)) * 1.4;
    for (const em of emitters) {
      const prev = this.emitterAccum.get(em.id) ?? 0;
      const rate = em.kind === 'dust' ? em.rate * agingBoost : em.rate;
      let acc = prev + dt * rate;
      while (acc >= 1) {
        acc -= 1;
        const px = em.x + this.nextRand() * Math.max(1, em.w);
        const py = em.y + this.nextRand() * Math.max(1, em.h);
        if (em.kind === 'dust') {
          this.particles.push({
            x: px,
            y: py,
            vx: 2.2 + this.nextRand() * 3.0,
            vy: (this.nextRand() - 0.5) * 0.8,
            life: 0,
            maxLife: 1.4 + this.nextRand() * 1.1,
            ch: this.nextRand() > 0.5 ? '.' : '·',
            color: em.color,
          });
        } else if (em.kind === 'spark') {
          this.particles.push({
            x: px,
            y: py,
            vx: (this.nextRand() - 0.5) * 8,
            vy: -2 - this.nextRand() * 5,
            life: 0,
            maxLife: 0.28 + this.nextRand() * 0.2,
            ch: this.nextRand() > 0.5 ? '*' : '+',
            color: this.nextRand() > 0.4 ? 14 : 12,
          });
        } else {
          this.particles.push({
            x: px,
            y: py,
            vx: 0,
            vy: 4 + this.nextRand() * 3,
            life: 0,
            maxLife: 0.7,
            ch: '|',
            color: em.color,
          });
        }
      }
      this.emitterAccum.set(em.id, acc);
    }

    // Step particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
  }

  public getObjectFrame(
    obj: SceneObjectDef,
    save: LastSectorSaveData
  ): { frame: AsciiFrame; overForeground: boolean; opaqueSpace: boolean } | null {
    if (!evaluateConditions(obj.visibleWhen, save)) return null;
    const rt = this.objectStates.get(obj.id);
    const stateName = rt?.state ?? obj.initialState;
    const st = obj.states[stateName] ?? obj.states[obj.initialState];
    if (!st || st.frames.length === 0) return null;

    const fps = st.fps ?? 10;
    const elapsed = rt?.elapsed ?? this.clock;
    let totalTicks = 0;
    for (const f of st.frames) totalTicks += f.ticks ?? 1;
    const rawTick = Math.floor(elapsed * fps);
    const targetTick = st.loop !== false ? rawTick % Math.max(1, totalTicks) : Math.min(totalTicks - 1, rawTick);

    let accum = 0;
    let chosen = st.frames[0]!;
    for (const f of st.frames) {
      accum += f.ticks ?? 1;
      if (targetTick < accum) {
        chosen = f;
        break;
      }
    }

    return {
      frame: chosen,
      overForeground: Boolean(st.overForeground || obj.zOrder === 'fg'),
      opaqueSpace: Boolean(st.opaqueSpace),
    };
  }
}
