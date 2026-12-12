import { ITEMS } from './items';
import type {
  FlagCondition,
  LastSectorSaveData,
  SceneAction,
  SceneDef,
  SceneValidationResult,
} from './types';

export function evaluateCondition(cond: FlagCondition, save: LastSectorSaveData): boolean {
  if ('flag' in cond) {
    const val = save.flags[cond.flag];
    if (cond.equals === undefined) {
      return Boolean(val);
    }
    return val === cond.equals;
  }
  if ('notFlag' in cond) {
    return !save.flags[cond.notFlag];
  }
  if ('hasItem' in cond) {
    return save.inventory.includes(cond.hasItem);
  }
  if ('puzzleSolved' in cond) {
    return save.solvedPuzzles.includes(cond.puzzleSolved);
  }
  return false;
}

export function evaluateConditions(
  conds: readonly FlagCondition[] | undefined,
  save: LastSectorSaveData
): boolean {
  if (!conds || conds.length === 0) return true;
  for (const c of conds) {
    if (!evaluateCondition(c, save)) return false;
  }
  return true;
}

function collectActionRefs(
  actions: readonly SceneAction[] | undefined,
  itemRefs: Set<string>,
  puzzleRefs: Set<string>,
  sceneRefs: Set<string>
): void {
  if (!actions) return;
  for (const act of actions) {
    if (act.type === 'giveItem' || act.type === 'removeItem') {
      itemRefs.add(act.itemId);
    } else if (act.type === 'startPuzzle') {
      puzzleRefs.add(act.puzzleId);
    } else if (act.type === 'changeScene') {
      sceneRefs.add(act.sceneId);
    } else if (act.type === 'if') {
      if ('hasItem' in act.condition) itemRefs.add(act.condition.hasItem);
      if ('puzzleSolved' in act.condition) puzzleRefs.add(act.condition.puzzleSolved);
      collectActionRefs(act.then, itemRefs, puzzleRefs, sceneRefs);
      collectActionRefs(act.else, itemRefs, puzzleRefs, sceneRefs);
    }
  }
}

export function validateScene(
  scene: SceneDef,
  knownItems: Record<string, unknown> = ITEMS,
  knownScenes?: Set<string>,
  knownPuzzles?: Set<string>
): SceneValidationResult {
  const errors: string[] = [];
  const { w, h } = scene.size;

  if (!scene.id || scene.id.trim() === '') {
    errors.push('Scene missing id');
  }
  if (w < 80 || h < 20) {
    errors.push(`Scene "${scene.id}": size ${w}x${h} is smaller than minimum 80x20`);
  }

  // Validate layers match exact dimensions
  for (const layerName of ['bg', 'mid', 'fg'] as const) {
    const layer = scene.layers[layerName];
    if (layer.chars.length !== h) {
      errors.push(`Scene "${scene.id}": layer ${layerName}.chars has ${layer.chars.length} rows, expected ${h}`);
    } else {
      for (let r = 0; r < h; r++) {
        if (layer.chars[r]!.length !== w) {
          errors.push(
            `Scene "${scene.id}": layer ${layerName}.chars[${r}] length is ${layer.chars[r]!.length}, expected ${w}`
          );
          break;
        }
      }
    }
    if (layer.colors.length !== h) {
      errors.push(`Scene "${scene.id}": layer ${layerName}.colors has ${layer.colors.length} rows, expected ${h}`);
    } else {
      for (let r = 0; r < h; r++) {
        if (layer.colors[r]!.length !== w) {
          errors.push(
            `Scene "${scene.id}": layer ${layerName}.colors[${r}] length is ${layer.colors[r]!.length}, expected ${w}`
          );
          break;
        }
      }
    }
    if (layer.bgs) {
      if (layer.bgs.length !== h) {
        errors.push(`Scene "${scene.id}": layer ${layerName}.bgs has ${layer.bgs.length} rows, expected ${h}`);
      } else {
        for (let r = 0; r < h; r++) {
          if (layer.bgs[r]!.length !== w) {
            errors.push(
              `Scene "${scene.id}": layer ${layerName}.bgs[${r}] length is ${layer.bgs[r]!.length}, expected ${w}`
            );
            break;
          }
        }
      }
    }
  }

  // Validate walkMask
  if (scene.walkMask.length !== h) {
    errors.push(`Scene "${scene.id}": walkMask has ${scene.walkMask.length} rows, expected ${h}`);
  } else {
    for (let r = 0; r < h; r++) {
      if (scene.walkMask[r]!.length !== w) {
        errors.push(`Scene "${scene.id}": walkMask[${r}] length is ${scene.walkMask[r]!.length}, expected ${w}`);
        break;
      }
    }
  }

  // Validate entryPoints
  if (!scene.isCutscene && !scene.entryPoints.default) {
    errors.push(`Scene "${scene.id}": missing 'default' entryPoint`);
  }
  for (const [epKey, pt] of Object.entries(scene.entryPoints)) {
    if (pt.x < 0 || pt.x >= w || pt.y < 0 || pt.y >= h) {
      errors.push(`Scene "${scene.id}": entryPoint "${epKey}" (${pt.x},${pt.y}) out of bounds`);
    }
  }

  // Unique hotspot IDs
  const hsIds = new Set<string>();
  const itemRefs = new Set<string>();
  const puzzleRefs = new Set<string>();
  const sceneRefs = new Set<string>();

  for (const hs of scene.hotspots) {
    if (hsIds.has(hs.id)) {
      errors.push(`Scene "${scene.id}": duplicate hotspot id "${hs.id}"`);
    }
    hsIds.add(hs.id);
    if (hs.w <= 0 || hs.h <= 0) {
      errors.push(`Scene "${scene.id}": hotspot "${hs.id}" has non-positive dimensions`);
    }
    collectActionRefs(hs.onClick, itemRefs, puzzleRefs, sceneRefs);
    if (hs.onUseItem) {
      for (const [itemId, acts] of Object.entries(hs.onUseItem)) {
        itemRefs.add(itemId);
        collectActionRefs(acts, itemRefs, puzzleRefs, sceneRefs);
      }
    }
  }

  // Unique exit IDs + target refs
  const exitIds = new Set<string>();
  for (const ex of scene.exits) {
    if (exitIds.has(ex.id)) {
      errors.push(`Scene "${scene.id}": duplicate exit id "${ex.id}"`);
    }
    exitIds.add(ex.id);
    sceneRefs.add(ex.targetScene);
  }

  // Unique object IDs
  const objIds = new Set<string>();
  for (const obj of scene.objects) {
    if (objIds.has(obj.id)) {
      errors.push(`Scene "${scene.id}": duplicate object id "${obj.id}"`);
    }
    objIds.add(obj.id);
    if (!obj.states[obj.initialState]) {
      errors.push(
        `Scene "${scene.id}": object "${obj.id}" missing initialState "${obj.initialState}"`
      );
    }
  }

  collectActionRefs(scene.onEnter, itemRefs, puzzleRefs, sceneRefs);
  if (scene.puzzleConfig) {
    collectActionRefs(scene.puzzleConfig.onSolved, itemRefs, puzzleRefs, sceneRefs);
    if (scene.puzzleConfig.type === 'rotatePipes') {
      const rp = scene.puzzleConfig;
      if (rp.layout.length !== rp.rows || rp.layout.some((row) => row.length !== rp.cols)) {
        errors.push(`Scene "${scene.id}": rotatePipes layout dimensions do not match ${rp.cols}x${rp.rows}`);
      }
      if (
        rp.initialRotations.length !== rp.rows ||
        rp.initialRotations.some((row) => row.length !== rp.cols)
      ) {
        errors.push(
          `Scene "${scene.id}": rotatePipes initialRotations dimensions do not match ${rp.cols}x${rp.rows}`
        );
      }
    }
  }

  for (const itemId of itemRefs) {
    if (!(itemId in knownItems)) {
      errors.push(`Scene "${scene.id}": unknown item reference "${itemId}"`);
    }
  }

  if (knownPuzzles) {
    for (const pId of puzzleRefs) {
      if (!knownPuzzles.has(pId) && scene.puzzleConfig?.puzzleId !== pId) {
        errors.push(`Scene "${scene.id}": unknown puzzle reference "${pId}"`);
      }
    }
  }

  if (knownScenes) {
    for (const sId of sceneRefs) {
      if (!knownScenes.has(sId)) {
        errors.push(`Scene "${scene.id}": unknown scene reference "${sId}"`);
      }
    }
  }

  if (errors.length > 0 && typeof console !== 'undefined') {
    for (const err of errors) {
      console.error(`[LastSector SceneValidator] ${err}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export class SceneRegistry {
  private scenes: Map<string, SceneDef>;

  constructor(sceneList: readonly SceneDef[]) {
    this.scenes = new Map();
    for (const s of sceneList) {
      this.scenes.set(s.id, s);
    }
  }

  public get(id: string): SceneDef | undefined {
    return this.scenes.get(id);
  }

  public getAll(): SceneDef[] {
    return Array.from(this.scenes.values());
  }

  public getIds(): Set<string> {
    return new Set(this.scenes.keys());
  }

  public validateAll(): SceneValidationResult {
    const knownScenes = this.getIds();
    const knownPuzzles = new Set<string>();
    for (const s of this.scenes.values()) {
      if (s.puzzleConfig) knownPuzzles.add(s.puzzleConfig.puzzleId);
    }
    const allErrors: string[] = [];
    for (const s of this.scenes.values()) {
      const res = validateScene(s, ITEMS, knownScenes, knownPuzzles);
      allErrors.push(...res.errors);
    }
    return { valid: allErrors.length === 0, errors: allErrors };
  }
}
