import type { RetroAudio } from '../../engine/audio';
import type { AnimationManager } from './animation';
import { ITEMS } from './items';
import type { InventoryController } from './inventory';
import { evaluateCondition, evaluateConditions } from './sceneLoader';
import type {
  ExitDef,
  HotspotDef,
  LastSectorSaveData,
  PictogramId,
  Point2D,
  SceneAction,
  SceneDef,
} from './types';

const WALK_STEP_INTERVAL = 0.065; // ~15 cells/sec

export function isWalkable(scene: SceneDef, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= scene.size.w || y >= scene.size.h) return false;
  return scene.walkMask[y]?.[x] === '#';
}

export function findNearestWalkable(
  scene: SceneDef,
  target: Point2D,
  maxRadius = 12
): Point2D | null {
  const tx = Math.max(0, Math.min(scene.size.w - 1, Math.round(target.x)));
  const ty = Math.max(0, Math.min(scene.size.h - 1, Math.round(target.y)));
  if (isWalkable(scene, tx, ty)) return { x: tx, y: ty };

  let best: Point2D | null = null;
  let bestDist = Infinity;
  for (let dy = -maxRadius; dy <= maxRadius; dy++) {
    for (let dx = -maxRadius; dx <= maxRadius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (!isWalkable(scene, nx, ny)) continue;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = { x: nx, y: ny };
      }
    }
  }
  return best;
}

/**
 * Grid BFS pathfinder over `scene.walkMask` `'#'` cells.
 * Uses 4-way + safe diagonal steps (no corner cutting).
 */
export function findWalkPath(
  scene: SceneDef,
  start: Point2D,
  goal: Point2D
): Point2D[] {
  const sx = Math.max(0, Math.min(scene.size.w - 1, Math.round(start.x)));
  const sy = Math.max(0, Math.min(scene.size.h - 1, Math.round(start.y)));
  const resolvedGoal = findNearestWalkable(scene, goal);
  if (!resolvedGoal) return [];

  const gx = resolvedGoal.x;
  const gy = resolvedGoal.y;
  if (sx === gx && sy === gy) return [];

  const w = scene.size.w;
  const h = scene.size.h;
  const total = w * h;
  const visited = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue = new Int32Array(total);

  let head = 0;
  let tail = 0;
  const startIdx = sy * w + sx;
  const goalIdx = gy * w + gx;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const;

  let found = false;
  while (head < tail) {
    const cur = queue[head++]!;
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const cx = cur % w;
    const cy = Math.floor(cur / w);

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (scene.walkMask[ny]?.[nx] !== '#') continue;
      if (dx !== 0 && dy !== 0) {
        if (scene.walkMask[cy]?.[nx] !== '#' || scene.walkMask[ny]?.[cx] !== '#') continue;
      }
      const nIdx = ny * w + nx;
      if (visited[nIdx]) continue;
      visited[nIdx] = 1;
      parent[nIdx] = cur;
      queue[tail++] = nIdx;
    }
  }

  if (!found) return [];

  const path: Point2D[] = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    path.push({ x: trace % w, y: Math.floor(trace / w) });
    trace = parent[trace]!;
  }
  path.reverse();
  return path;
}

export class NibWalker {
  public x = 20;
  public y = 28;
  public facing: -1 | 1 = 1;
  public path: Point2D[] = [];
  public stepFrame = 0;
  private stepTimer = 0;
  private onArrive?: () => void;

  public placeAt(pt: Point2D): void {
    this.x = pt.x;
    this.y = pt.y;
    this.path = [];
    this.stepFrame = 0;
    this.stepTimer = 0;
    this.onArrive = undefined;
  }

  public walkTo(scene: SceneDef, goal: Point2D, onArrive?: () => void): boolean {
    const start = isWalkable(scene, this.x, this.y)
      ? { x: this.x, y: this.y }
      : findNearestWalkable(scene, { x: this.x, y: this.y }, 16) ?? { x: this.x, y: this.y };
    const p = findWalkPath(scene, start, goal);
    if (p.length === 0) {
      const resolved = findNearestWalkable(scene, goal);
      if (resolved && resolved.x === start.x && resolved.y === start.y) {
        onArrive?.();
        return true;
      }
      this.path = [];
      this.onArrive = undefined;
      return false;
    }
    this.path = p;
    this.stepTimer = 0;
    this.onArrive = onArrive;
    return true;
  }

  public isWalking(): boolean {
    return this.path.length > 0;
  }

  public update(dt: number, audio?: RetroAudio): void {
    if (this.path.length === 0) {
      this.stepFrame = 0;
      return;
    }
    this.stepTimer += dt;
    while (this.stepTimer >= WALK_STEP_INTERVAL && this.path.length > 0) {
      this.stepTimer -= WALK_STEP_INTERVAL;
      const next = this.path.shift()!;
      if (next.x > this.x) this.facing = 1;
      else if (next.x < this.x) this.facing = -1;
      this.x = next.x;
      this.y = next.y;
      this.stepFrame = (this.stepFrame + 1) % 3;
      if (this.stepFrame === 1) {
        audio?.playStep();
      }
      if (this.path.length === 0) {
        const cb = this.onArrive;
        this.onArrive = undefined;
        cb?.();
      }
    }
  }
}

export interface ActionCallbacks {
  scene: SceneDef;
  save: LastSectorSaveData;
  audio: RetroAudio;
  anim: AnimationManager;
  inventory: InventoryController;
  nib: NibWalker;
  hotspotAnchor?: Point2D;
  changeScene: (sceneId: string, entryPoint?: string) => void;
  startPuzzle: (puzzleId: string) => void;
  panCamera: (targetX: number, targetY: number, duration: number) => void;
  triggerEnding: () => void;
  autosave: () => void;
}

export class ActionRunner {
  private queue: SceneAction[] = [];
  private waitTimer = 0;
  private waitForWalk = false;
  private cb: ActionCallbacks | null = null;

  public isBusy(): boolean {
    return this.queue.length > 0 || this.waitTimer > 0 || this.waitForWalk;
  }

  public clear(): void {
    this.queue = [];
    this.waitTimer = 0;
    this.waitForWalk = false;
  }

  public enqueue(actions: readonly SceneAction[], cb: ActionCallbacks): void {
    this.cb = cb;
    this.queue.push(...actions);
    this.pump();
  }

  public update(dt: number): void {
    if (this.waitTimer > 0) {
      this.waitTimer -= dt;
      if (this.waitTimer > 0) return;
      this.waitTimer = 0;
    }
    if (this.waitForWalk) {
      if (this.cb?.nib.isWalking()) return;
      this.waitForWalk = false;
    }
    if (this.queue.length > 0) {
      this.pump();
    }
  }

  private pump(): void {
    const cb = this.cb;
    if (!cb) return;
    while (this.queue.length > 0) {
      if (this.waitTimer > 0 || this.waitForWalk) break;
      const act = this.queue.shift()!;
      this.execOne(act, cb);
    }
  }

  private execOne(act: SceneAction, cb: ActionCallbacks): void {
    switch (act.type) {
      case 'if': {
        const branch = evaluateCondition(act.condition, cb.save) ? act.then : act.else;
        if (branch && branch.length > 0) {
          this.queue.unshift(...branch);
        }
        break;
      }
      case 'giveItem': {
        if (cb.inventory.addItem(cb.save, act.itemId)) {
          cb.audio.playPickup();
          cb.autosave();
        }
        break;
      }
      case 'removeItem': {
        cb.inventory.removeItem(cb.save, act.itemId);
        cb.autosave();
        break;
      }
      case 'setFlag': {
        cb.save.flags[act.flag] = act.value ?? true;
        cb.autosave();
        break;
      }
      case 'setObjectState': {
        cb.anim.setObjectState(cb.scene.id, act.objectId, act.state, cb.save);
        break;
      }
      case 'playAnim': {
        if (act.duration !== undefined) {
          cb.anim.playTemporaryAnim(act.objectId, act.state, act.duration, act.thenState);
        } else {
          cb.anim.setObjectState(cb.scene.id, act.objectId, act.state, cb.save);
        }
        break;
      }
      case 'showBubble': {
        const anchor = act.anchor ?? 'nib';
        const ax = anchor === 'hotspot' && cb.hotspotAnchor ? cb.hotspotAnchor.x : cb.nib.x + 2;
        const ay = anchor === 'hotspot' && cb.hotspotAnchor ? cb.hotspotAnchor.y : cb.nib.y - 1;
        cb.inventory.showBubble(act.pictograms, anchor, ax, ay, act.duration ?? 2.6);
        break;
      }
      case 'spawnParticles': {
        cb.anim.spawnBurst(act.x, act.y, act.kind, act.count ?? 6);
        break;
      }
      case 'playBeep': {
        playEffectBeep(cb.audio, act.kind);
        break;
      }
      case 'wait': {
        this.waitTimer = Math.max(0.01, act.seconds);
        break;
      }
      case 'panCamera': {
        cb.panCamera(act.targetX, act.targetY, act.duration);
        break;
      }
      case 'walkTo': {
        const started = cb.nib.walkTo(cb.scene, { x: act.x, y: act.y });
        if (started) this.waitForWalk = true;
        break;
      }
      case 'startPuzzle': {
        cb.startPuzzle(act.puzzleId);
        break;
      }
      case 'changeScene': {
        this.clear();
        cb.changeScene(act.sceneId, act.entryPoint ?? 'default');
        break;
      }
      case 'triggerEnding': {
        this.clear();
        cb.triggerEnding();
        break;
      }
    }
  }
}

export function playEffectBeep(
  audio: RetroAudio,
  kind: 'pickup' | 'click' | 'spark' | 'buzz' | 'chime' | 'solve' | 'blocked' | 'fan' | 'step'
): void {
  switch (kind) {
    case 'pickup':
      audio.playPickup();
      break;
    case 'click':
      audio.playKeyClick();
      break;
    case 'spark':
      audio.playStaticCrackle();
      audio.playTone(980, 0.04, 'sawtooth', 0.1, 420);
      break;
    case 'buzz':
      audio.playTone(110, 0.14, 'sawtooth', 0.14, 92);
      break;
    case 'chime':
      audio.playTone(784, 0.09, 'sine', 0.13);
      audio.playTone(1046, 0.14, 'sine', 0.12, undefined, 0.08);
      break;
    case 'solve':
      audio.playVictory();
      break;
    case 'blocked':
      audio.playBlocked();
      break;
    case 'fan':
      audio.playTone(180, 0.12, 'triangle', 0.1, 130);
      break;
    case 'step':
      audio.playStep();
      break;
  }
}

export function findHotspotAt(
  scene: SceneDef,
  worldX: number,
  worldY: number,
  save: LastSectorSaveData
): HotspotDef | null {
  for (let i = scene.hotspots.length - 1; i >= 0; i--) {
    const hs = scene.hotspots[i]!;
    if (!evaluateConditions(hs.enabledWhen, save)) continue;
    if (worldX >= hs.x && worldX < hs.x + hs.w && worldY >= hs.y && worldY < hs.y + hs.h) {
      return hs;
    }
  }
  return null;
}

export function findExitAt(
  scene: SceneDef,
  worldX: number,
  worldY: number
): ExitDef | null {
  for (const ex of scene.exits) {
    if (worldX >= ex.x && worldX < ex.x + ex.w && worldY >= ex.y && worldY < ex.y + ex.h) {
      return ex;
    }
  }
  return null;
}

export function resolveHotspotTrigger(
  hs: HotspotDef,
  save: LastSectorSaveData
): { actions: readonly SceneAction[]; mismatchBubble?: readonly PictogramId[] } {
  const selected = save.selectedItem;
  if (selected) {
    const custom = hs.onUseItem?.[selected];
    if (custom) {
      return { actions: custom };
    }
    const itemIcon = ITEMS[selected]?.pictogram ?? 'question';
    return {
      actions: [],
      mismatchBubble: [itemIcon, 'plus', hs.hoverPictogram, 'equals', 'cross_x'],
    };
  }
  return { actions: hs.onClick ?? [] };
}
