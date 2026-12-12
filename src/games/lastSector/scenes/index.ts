import { SceneRegistry } from '../sceneLoader';
import type { SceneDef } from '../types';
import { SCENE_01_POWER_SUPPLY } from './01_power_supply.scene';
import { SCENE_02_COOLING_FAN } from './02_cooling_fan_forest.scene';
import { SCENE_03_MOTHERBOARD_TRACES } from './03_motherboard_traces.scene';
import { ENDING_SCENE } from './ending.scene';
import { INTRO_SCENE } from './intro.scene';
import { STUB_SCENES } from './stubScenes';

export const LAST_SECTOR_SCENES: readonly SceneDef[] = [
  INTRO_SCENE,
  SCENE_01_POWER_SUPPLY,
  SCENE_02_COOLING_FAN,
  SCENE_03_MOTHERBOARD_TRACES,
  ...STUB_SCENES,
  ENDING_SCENE,
];

export function createLastSectorRegistry(): SceneRegistry {
  return new SceneRegistry(LAST_SECTOR_SCENES);
}
