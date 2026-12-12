import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { GearTrainConfig, PictogramId, PuzzleConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

type GearSize = 'small' | 'medium' | 'large';

const GEAR_RADIUS: Record<GearSize, number> = {
  small: 1,
  medium: 2,
  large: 3,
};

export class GearTrainPuzzle implements PuzzleModule {
  public id = 'gearTrain';
  private config!: GearTrainConfig;
  private socketGears: (GearSize | null)[] = [];
  private tray: GearSize[] = [];
  private spinDir: number[] = [];
  private selectedSocketIdx = 0;
  private selectedTrayIdx = 0;
  private solved = false;
  private clock = 0;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'gearTrain') {
      throw new Error(`Invalid config for GearTrainPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    this.socketGears = this.config.sockets.map((s) => s.initialGear ?? null);
    this.tray = [...this.config.trayGears];
    this.spinDir = new Array<number>(this.config.sockets.length).fill(0);
    this.selectedSocketIdx = Math.max(
      0,
      this.config.sockets.findIndex((s) => s.role === 'slot')
    );
    this.selectedTrayIdx = 0;
    this.recomputeSpin();
  }

  private recomputeSpin(): void {
    const sockets = this.config.sockets;
    this.spinDir.fill(0);
    const q: number[] = [];
    for (let i = 0; i < sockets.length; i++) {
      if (sockets[i]!.role === 'drive' && this.socketGears[i]) {
        this.spinDir[i] = 1;
        q.push(i);
      }
    }

    while (q.length > 0) {
      const cur = q.shift()!;
      const sa = sockets[cur]!;
      const ga = this.socketGears[cur];
      if (!ga) continue;
      const ra = GEAR_RADIUS[ga];

      for (let j = 0; j < sockets.length; j++) {
        if (j === cur || this.spinDir[j] !== 0) continue;
        const sb = sockets[j]!;
        const gb = this.socketGears[j];
        if (!gb) continue;
        const rb = GEAR_RADIUS[gb];
        const dist = Math.hypot(sa.x - sb.x, sa.y - sb.y);
        // Mesh when radii sum spans socket gap cleanly
        if (dist <= ra + rb + 0.6 && dist >= Math.max(ra, rb) - 0.5) {
          this.spinDir[j] = -this.spinDir[cur]!;
          q.push(j);
        }
      }
    }

    this.solved = sockets.some((s, idx) => s.role === 'target' && this.spinDir[idx] !== 0);
  }

  private interactSocket(idx: number, audio: RetroAudio): void {
    const sock = this.config.sockets[idx];
    if (!sock || sock.role !== 'slot') {
      audio.playBlocked();
      return;
    }

    const existing = this.socketGears[idx];
    if (existing) {
      this.tray.push(existing);
      this.socketGears[idx] = null;
      this.recomputeSpin();
      audio.playTurn();
      return;
    }

    if (this.tray.length > 0) {
      const tIdx = Math.max(0, Math.min(this.tray.length - 1, this.selectedTrayIdx));
      const chosen = this.tray.splice(tIdx, 1)[0]!;
      this.socketGears[idx] = chosen;
      this.selectedTrayIdx = Math.min(this.selectedTrayIdx, Math.max(0, this.tray.length - 1));
      this.recomputeSpin();
      audio.playKeyClick();
    } else {
      audio.playBlocked();
    }
  }

  public update(dt: number): void {
    this.clock += dt;
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio
  ): boolean {
    const sockets = this.config.sockets;
    const scaleX = rect.w >= 70 ? 5 : 3;
    const scaleY = rect.h >= 24 ? 3 : 2;
    const ox = rect.x + Math.floor((rect.w - this.config.cols * scaleX) / 2);
    const oy = rect.y + 2;

    if (clickCell) {
      // Check tray click on bottom row of modal
      const trayY = oy + this.config.rows * scaleY + 1;
      if (clickCell.row >= trayY && clickCell.row <= trayY + 2) {
        const ti = Math.floor((clickCell.col - (rect.x + 4)) / 10);
        if (ti >= 0 && ti < this.tray.length) {
          this.selectedTrayIdx = ti;
          audio.playMenuMove();
          return true;
        }
      }
      // Check socket click
      for (let i = 0; i < sockets.length; i++) {
        const s = sockets[i]!;
        const sx = ox + s.x * scaleX;
        const sy = oy + s.y * scaleY;
        if (Math.abs(clickCell.col - sx) <= 3 && Math.abs(clickCell.row - sy) <= 1) {
          this.selectedSocketIdx = i;
          this.interactSocket(i, audio);
          return true;
        }
      }
    }

    if (input.has('left') || input.has('up')) {
      this.selectedSocketIdx = (this.selectedSocketIdx - 1 + sockets.length) % sockets.length;
      audio.playMenuMove();
      return true;
    }
    if (input.has('right') || input.has('down')) {
      this.selectedSocketIdx = (this.selectedSocketIdx + 1) % sockets.length;
      audio.playMenuMove();
      return true;
    }
    if (input.wasCodeJustPressed('Tab') && this.tray.length > 0) {
      this.selectedTrayIdx = (this.selectedTrayIdx + 1) % this.tray.length;
      audio.playMenuMove();
      return true;
    }
    if (input.has('confirm')) {
      this.interactSocket(this.selectedSocketIdx, audio);
      return true;
    }
    if (input.wasCodeJustPressed('KeyR')) {
      this.reset();
      audio.playTurn();
      return true;
    }
    return false;
  }

  public render(buf: TextCellBuffer, rect: PuzzleModalRect): void {
    const scaleX = rect.w >= 70 ? 5 : 3;
    const scaleY = rect.h >= 24 ? 3 : 2;
    const ox = rect.x + Math.floor((rect.w - this.config.cols * scaleX) / 2);
    const oy = rect.y + 2;
    const phase = Math.floor(this.clock * 6) % 2;

    for (let i = 0; i < this.config.sockets.length; i++) {
      const s = this.config.sockets[i]!;
      const sx = ox + s.x * scaleX;
      const sy = oy + s.y * scaleY;
      const gear = this.socketGears[i];
      const spin = this.spinDir[i]!;
      const sel = i === this.selectedSocketIdx;
      const col =
        s.role === 'drive'
          ? 14
          : s.role === 'target'
            ? spin !== 0
              ? 10
              : 12
            : spin !== 0
              ? 11
              : 7;
      const bg = sel ? 1 : 0;

      if (!gear) {
        buf.text(sx - 1, sy, '( )', sel ? 15 : 8, bg);
        continue;
      }

      const tooth = spin === 0 ? '+' : phase === 0 ? '+' : 'x';
      if (gear === 'small') {
        buf.text(sx - 1, sy, `${tooth}o${tooth}`, col, bg);
      } else if (gear === 'medium') {
        buf.text(sx - 2, sy, `${tooth}(O)${tooth}`, col, bg);
      } else {
        buf.text(sx - 2, sy - 1, ` ${tooth}─${tooth} `, col, bg);
        buf.text(sx - 3, sy, `${tooth}((♦))${tooth}`, col, bg);
        buf.text(sx - 2, sy + 1, ` ${tooth}─${tooth} `, col, bg);
      }
    }

    // Tray display
    const trayY = oy + this.config.rows * scaleY + 1;
    if (trayY < rect.y + rect.h - 2) {
      buf.text(rect.x + 2, trayY, 'TRAY:', 8, 0);
      this.tray.forEach((g, idx) => {
        const tx = rect.x + 8 + idx * 10;
        const sel = idx === this.selectedTrayIdx;
        const tag = g === 'small' ? '[o]' : g === 'medium' ? '[(O)]' : '[((♦))]';
        buf.text(tx, trayY, tag, sel ? 14 : 7, sel ? 1 : 0);
      });
    }
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['gear', 'plus', 'gear'];
  }
}
