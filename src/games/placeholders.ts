import type { GameContext, GameModule } from '../engine/gameInterface';
import type { CharGrid } from '../engine/grid';
import type { InputState } from '../engine/input';

/**
 * Placeholder slots in the DOS launcher demonstrating clean Layer 3 extensibility.
 */
export function createComingSoonGame(id: string, title: string, subtitle: string): GameModule {
  return {
    id,
    title,
    subtitle,
    available: false,
    init(_ctx: GameContext): void {},
    update(_input: InputState, _dt: number): void {},
    render(_grid: CharGrid): void {},
    exit(): void {},
  };
}
