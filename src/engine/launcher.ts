import type { PhosphorMode } from '../config';
import type { RetroAudio } from './audio';
import type { Cp437FontKey } from './cp437Fonts';
import type { GameModule } from './gameInterface';
import type { CharGrid } from './grid';
import type { InputState } from './input';
import type { TextModeSpec } from './textMode';

import {
  DEFAULT_SYSTEM_SETTINGS,
  getTypingIntervalSec,
  type DosSystemSettings,
} from '../crt/agingUniforms';

export type ShellMode = 'standby' | 'boot' | 'launcher' | 'game';

export interface LauncherCallbacks {
  onPhosphorToggle?: () => void;
  getPhosphorMode?: () => PhosphorMode;
  onModeChange?: (mode: ShellMode, gameId: string | null) => void;
  triggerPowerOn?: () => void;
  triggerPowerOff?: (onComplete: () => void) => void;
  clientToScreenUV?: (clientX: number, clientY: number) => { u: number; v: number } | null;
  onOsdToggle?: () => void;
  getSystemSettings?: () => DosSystemSettings;
  requestTextMode?: (cols: number, rows: number, fontKey?: Cp437FontKey) => TextModeSpec | null;
}

const BOOT_DEVICE_LINES = [
  'SYSTEM BIOS VER 3.14  (C) 1987-1991 MICRO-SYSTEMS',
  'CPU: 80386DX-33MHz   FPU: NONE   VIDEO: MONOCHROME 80x25',
  '',
  'CHECKING MEMORY...',
];

const BOOT_POST_LINES = [
  'FIXED DISK 0: 42MB ST-251  [READY]',
  'KEYBOARD CONTROLLER: AT-101 [OK]',
  'SOUND ADAPTER: PC SPEAKER   [OK]',
  'HIMEM.SYS: 384KB EXTENDED MEMORY CONFIGURED',
  '',
  'MS-DOS VERSION 5.00',
];

const PROMPT_COMMAND = 'GAMES.EXE';

/**
 * LAYER 2: DOS STANDBY, BOOT SEQUENCE & GAME LAUNCHER
 * Starts in a dark CRT standby prompt ("PRESS ANY KEY TO POWER ON") so a user
 * gesture unlocks WebAudio cleanly before BIOS beeps, memory ticks, and typing run.
 */
export class DosLauncher {
  public mode: ShellMode = 'standby';
  public selectedIndex = 0;
  public activeGame: GameModule | null = null;

  private games: GameModule[];
  private audio: RetroAudio;
  private callbacks: LauncherCallbacks;

  // Boot state
  private bootElapsed = 0;
  private memoryKb = 64;
  private lastMemTickStep = 64;
  private bootBeepPlayed = false;
  private bootAudioReady = true;
  private typedChars = 0;
  private typeTimer = 0;
  private postCommandPause = 0;
  private bootStage: 'mem' | 'devices' | 'typing' | 'pause' = 'mem';
  private deviceRevealCount = 0;

  // Visual polish timers
  private clock = 0;
  private statusNotice = '';
  private statusNoticeTimer = 0;
  private galaxyDisplayMode: '132x50' | '132x60' = '132x50';

  constructor(
    games: GameModule[],
    audio: RetroAudio,
    callbacks: LauncherCallbacks = {},
    autostart = false
  ) {
    this.games = games;
    this.audio = audio;
    this.callbacks = callbacks;
    this.galaxyDisplayMode = this.loadGalaxyDisplayMode();

    if (autostart) {
      const firstAvailable = this.games.findIndex((g) => g.available);
      if (firstAvailable >= 0) {
        this.selectedIndex = firstAvailable;
        this.launchSelected(true);
      } else {
        this.mode = 'launcher';
        this.callbacks.onModeChange?.('launcher', null);
      }
    } else {
      this.mode = 'standby';
      this.callbacks.onModeChange?.('standby', null);
    }
  }

  private loadGalaxyDisplayMode(): '132x50' | '132x60' {
    try {
      const val = window.localStorage.getItem('ascii_galaxy_display_mode_v1');
      return val === '132x60' ? '132x60' : '132x50';
    } catch {
      return '132x50';
    }
  }

  private saveGalaxyDisplayMode(mode: '132x50' | '132x60'): void {
    this.galaxyDisplayMode = mode;
    try {
      window.localStorage.setItem('ascii_galaxy_display_mode_v1', mode);
    } catch {
      // ignore storage errors
    }
  }

  private getSettings(): DosSystemSettings {
    return this.callbacks.getSystemSettings?.() ?? DEFAULT_SYSTEM_SETTINGS;
  }

  private playKeyClick(): void {
    if (this.getSettings().keyClickEnabled) {
      this.audio.playKeyClick();
    }
  }

  public powerOnFromStandby(): boolean {
    if (this.mode !== 'standby') return false;

    const settings = this.getSettings();
    if (!settings.bootSequenceEnabled) {
      this.mode = 'launcher';
      if (!this.audio.hasAudioSupport() || this.audio.isRunning()) {
        this.playKeyClick();
      } else {
        void this.audio.unlock('power-on').then(() => {
          this.playKeyClick();
        });
      }
      this.callbacks.triggerPowerOn?.();
      this.callbacks.onModeChange?.('launcher', null);
      return true;
    }

    this.mode = 'boot';
    this.bootElapsed = 0;
    this.memoryKb = 64;
    this.lastMemTickStep = 64;
    this.bootBeepPlayed = false;
    this.typedChars = 0;
    this.typeTimer = 0;
    this.postCommandPause = 0;
    this.bootStage = 'mem';
    this.deviceRevealCount = 0;

    // Synchronously start boot if audio is already running or unsupported (e.g., Node tests),
    // otherwise wait for audioContext.resume() promise before playing boot ticks & beeps.
    if (!this.audio.hasAudioSupport() || this.audio.isRunning()) {
      this.bootAudioReady = true;
      this.playKeyClick();
    } else {
      this.bootAudioReady = false;
      void this.audio.unlock('power-on').then(() => {
        this.bootAudioReady = true;
        this.playKeyClick();
      });
    }

    this.callbacks.triggerPowerOn?.();
    this.callbacks.onModeChange?.('boot', null);
    return true;
  }

  public skipBoot(): void {
    if (this.mode === 'boot' || this.mode === 'standby') {
      this.mode = 'launcher';
      this.callbacks.onModeChange?.('launcher', null);
    }
  }

  public returnToLauncher(): void {
    if (this.activeGame) {
      this.activeGame.exit();
      this.activeGame = null;
    }
    this.callbacks.requestTextMode?.(80, 25, 'vga9x16');
    this.mode = 'launcher';
    this.audio.playMenuMove();
    this.callbacks.onModeChange?.('launcher', null);
  }

  public launchSelected(silent = false): boolean {
    const chosen = this.games[this.selectedIndex];
    if (!chosen) return false;
    if (!chosen.available) {
      if (!silent) this.audio.playBlocked();
      this.statusNotice = `${chosen.title} IS NOT INSTALLED ON THIS DISK.`;
      this.statusNoticeTimer = 2.4;
      return false;
    }
    if (!silent) this.audio.playMenuSelect();
    this.activeGame = chosen;
    this.mode = 'game';
    chosen.init({
      audio: this.audio,
      requestExitToLauncher: () => this.returnToLauncher(),
      triggerPowerOn: this.callbacks.triggerPowerOn,
      triggerPowerOff: this.callbacks.triggerPowerOff,
      clientToScreenUV: this.callbacks.clientToScreenUV,
      requestTextMode: this.callbacks.requestTextMode,
      getAgingValue: () => this.getSettings().age,
    });
    this.callbacks.onModeChange?.('game', chosen.id);
    return true;
  }

  public update(input: InputState, dt: number): void {
    this.clock += dt;

    if (this.statusNoticeTimer > 0) {
      this.statusNoticeTimer = Math.max(0, this.statusNoticeTimer - dt);
      if (this.statusNoticeTimer === 0) this.statusNotice = '';
    }

    if (this.mode === 'standby') {
      if (input.anyKeyJustPressed) {
        this.powerOnFromStandby();
      }
      return;
    }

    // Global OSD toggle (F10 anytime, or M when not in a game)
    if (
      this.callbacks.onOsdToggle &&
      (input.has('toggleOsd') || (input.wasCodeJustPressed('KeyM') && this.mode !== 'game'))
    ) {
      this.callbacks.onOsdToggle();
      return;
    }

    // Global phosphor / mute toggles
    if (input.has('toggleColor') && this.mode !== 'game') {
      this.callbacks.onPhosphorToggle?.();
      this.playKeyClick();
    }
    const allowGlobalMute =
      this.mode === 'game'
        ? this.activeGame?.id === 'crypt' ||
          this.activeGame?.id === 'deepdig' ||
          this.activeGame?.id === 'aquarium' ||
          this.activeGame?.id === 'lastsector'
        : !input.wasCodeJustPressed('KeyM');
    if (input.has('toggleMute') && allowGlobalMute) {
      this.audio.toggle();
    }

    if (this.mode === 'boot') {
      this.updateBoot(input, dt);
      return;
    }

    if (this.mode === 'game' && this.activeGame) {
      if (input.has('cancel')) {
        if (this.activeGame.onEscapePressed?.()) {
          return;
        }
        this.returnToLauncher();
        return;
      }
      this.activeGame.update(input, dt);
      return;
    }

    // Launcher navigation
    if (input.has('up')) {
      this.selectedIndex = (this.selectedIndex - 1 + this.games.length) % this.games.length;
      this.audio.playMenuMove();
    } else if (input.has('down')) {
      this.selectedIndex = (this.selectedIndex + 1) % this.games.length;
      this.audio.playMenuMove();
    } else if (input.has('num1') && this.games.length >= 1) {
      this.selectedIndex = 0;
      this.launchSelected();
    } else if (input.has('num2') && this.games.length >= 2) {
      this.selectedIndex = 1;
      this.launchSelected();
    } else if (input.has('num3') && this.games.length >= 3) {
      this.selectedIndex = 2;
      this.launchSelected();
    } else if (input.has('num4') && this.games.length >= 4) {
      this.selectedIndex = 3;
      this.launchSelected();
    } else if (input.has('num5') && this.games.length >= 5) {
      this.selectedIndex = 4;
      this.launchSelected();
    } else if (input.has('num6') && this.games.length >= 6) {
      this.selectedIndex = 5;
      this.launchSelected();
    } else if (input.has('num7') && this.games.length >= 7) {
      this.selectedIndex = 6;
      this.launchSelected();
    } else if (input.has('num8') && this.games.length >= 8) {
      this.selectedIndex = 7;
      this.launchSelected();
    } else if (input.has('num9') && this.games.length >= 9) {
      this.selectedIndex = 8;
      this.launchSelected();
    } else if ((input.wasCodeJustPressed('Digit0') || input.wasCodeJustPressed('Numpad0')) && this.games.length >= 10) {
      this.selectedIndex = 9;
      this.launchSelected();
    } else if (input.wasCodeJustPressed('KeyV')) {
      const next = this.galaxyDisplayMode === '132x50' ? '132x60' : '132x50';
      this.saveGalaxyDisplayMode(next);
      this.statusNotice = `DISPLAY MODE SET TO ${next} (FOR ASCII GALAXY)`;
      this.statusNoticeTimer = 2.4;
      this.playKeyClick();
    } else if (input.has('confirm')) {
      this.launchSelected();
    }
  }

  private updateBoot(input: InputState, dt: number): void {
    this.bootElapsed += dt;

    // Allow skipping boot on Enter/Space/Esc
    if (input.has('confirm') || input.has('cancel')) {
      this.playKeyClick();
      this.skipBoot();
      return;
    }

    // Wait briefly until audioContext.resume() resolves before starting BIOS ticks/beeps
    if (!this.bootAudioReady && this.bootElapsed < 0.45) {
      return;
    }

    if (this.bootStage === 'mem') {
      this.memoryKb = Math.min(640, this.memoryKb + dt * 880);
      const step = Math.floor(this.memoryKb / 64) * 64;
      if (step > this.lastMemTickStep && step < 640) {
        this.lastMemTickStep = step;
        this.audio.playMemTick();
      }
      if (this.memoryKb >= 640) {
        this.memoryKb = 640;
        if (!this.bootBeepPlayed) {
          this.bootBeepPlayed = true;
          this.audio.playBootBeep();
        }
        this.bootStage = 'devices';
        this.bootElapsed = 0;
      }
    } else if (this.bootStage === 'devices') {
      this.deviceRevealCount = Math.min(
        BOOT_POST_LINES.length,
        Math.floor(this.bootElapsed / 0.14) + 1
      );
      if (this.deviceRevealCount >= BOOT_POST_LINES.length && this.bootElapsed > 1.05) {
        this.bootStage = 'typing';
        this.typeTimer = 0;
      }
    } else if (this.bootStage === 'typing') {
      const interval = getTypingIntervalSec(this.getSettings().typingSpeed);
      if (interval <= 0) {
        this.typedChars = PROMPT_COMMAND.length;
      } else {
        this.typeTimer += dt;
        if (this.typeTimer >= interval && this.typedChars < PROMPT_COMMAND.length) {
          this.typeTimer = 0;
          this.typedChars++;
          this.playKeyClick();
        }
      }
      if (this.typedChars >= PROMPT_COMMAND.length) {
        this.bootStage = 'pause';
        this.postCommandPause = 0;
      }
    } else if (this.bootStage === 'pause') {
      this.postCommandPause += dt;
      if (this.postCommandPause >= 0.35) {
        this.audio.playMenuSelect();
        this.mode = 'launcher';
        this.callbacks.onModeChange?.('launcher', null);
      }
    }
  }

  public render(grid: CharGrid): void {
    grid.clear();

    if (this.mode === 'standby') {
      this.renderStandby(grid);
      return;
    }

    if (this.mode === 'boot') {
      this.renderBoot(grid);
      return;
    }

    if (this.mode === 'game' && this.activeGame) {
      this.activeGame.render(grid);
      return;
    }

    this.renderLauncher(grid);
  }

  private renderStandby(grid: CharGrid): void {
    const cycle = this.clock % 1.05;
    const textColor = cycle < 0.7 ? 'bright' : 'dim';
    const cursor = cycle < 0.52 ? '█' : ' ';

    grid.textCentered(11, 'PRESS ANY KEY TO POWER ON', textColor);
    grid.text(53, 11, cursor, textColor);
    grid.textCentered(13, '[CLICK OR TOUCH SCREEN TO CONTINUE]', 'dim');
  }

  private renderBoot(grid: CharGrid): void {
    let y = 2;
    for (const line of BOOT_DEVICE_LINES) {
      grid.text(3, y++, line, y === 3 ? 'bright' : 'normal');
    }

    const kbStr = `${String(Math.floor(this.memoryKb)).padStart(5, '0')} KB`;
    const memDone = this.memoryKb >= 640;
    grid.text(3, y++, `BASE MEMORY: ${kbStr} ${memDone ? 'OK' : ''}`, memDone ? 'bright' : 'normal');
    y++;

    if (this.bootStage !== 'mem') {
      for (let i = 0; i < this.deviceRevealCount; i++) {
        grid.text(3, y++, BOOT_POST_LINES[i], i === BOOT_POST_LINES.length - 1 ? 'bright' : 'normal');
      }
    }

    const blinkOn = Math.floor(this.clock * 2.4) % 2 === 0;

    if (this.bootStage === 'typing' || this.bootStage === 'pause') {
      y += 1;
      const typed = PROMPT_COMMAND.slice(0, this.typedChars);
      const cursor =
        this.bootStage === 'typing' && blinkOn
          ? '_'
          : this.bootStage === 'pause' && blinkOn
            ? '█'
            : '';
      grid.text(3, y, `C:\\>${typed}${cursor}`, 'bright');
    }

    grid.text(3, 23, '[ENTER] SKIP STARTUP', 'dim');
  }

  private renderLauncher(grid: CharGrid): void {
    const phosphorMode = this.callbacks.getPhosphorMode?.() ?? 'green';
    const phosphorLabel = phosphorMode === 'green' ? 'GREEN' : 'AMBER';
    const soundStatus = this.audio.enabled ? 'SND: ON   ' : 'SND: MUTED';
    const blinkOn = Math.floor(this.clock * 2.2) % 2 === 0;
    const barFlicker = Math.sin(this.clock * 43.0) > 0.92 ? 'inverse' : 'inverseBright';

    // Outer DOS shell double border
    grid.box(1, 0, 78, 25, { color: 'normal', double: true });

    // ASCII / Box-drawing title banner
    grid.box(4, 2, 72, 6, { color: 'bright', double: false });
    grid.textCentered(3, '╔═╗╦═╗╔═╗╔═╗╔╦╗╔═╗  ╔╦╗╔═╗╔═╗  ╔═╗╦ ╦╔═╗╦  ╦  ', 'bright');
    grid.textCentered(4, '╠═╣╠╦╝║  ╠═╣ ║║║╣    ║║║ ║╚═╗  ╚═╗╠═╣║╣ ║  ║  ', 'bright');
    grid.textCentered(5, '╩ ╩╩╚═╚═╝╩ ╩═╩╝╚═╝  ═╩╝╚═╝╚═╝  ╚═╝╩ ╩╚═╝╩═╝╩═╝', 'normal');
    grid.textCentered(6, 'C:\\GAMES\\LOADER.EXE  -  SELECT A CARTRIDGE VOLUME', 'dim');

    // Menu container (rows 8..19 fits 5 slots at spacing 2, or up to 10 slots at spacing 1)
    grid.box(8, 8, 64, 12, {
      color: 'normal',
      title: 'AVAILABLE PROGRAMS',
      titleColor: 'bright',
    });

    const rowSpacing = this.games.length > 5 ? 1 : 2;
    const startRow = this.games.length >= 10 ? 9 : this.games.length === 6 ? 11 : 10;
    this.games.forEach((game, idx) => {
      const rowY = startRow + idx * rowSpacing;
      const isSelected = idx === this.selectedIndex;
      const numLabel = idx === 9 ? '0.' : `${idx + 1}.`;
      const tag = game.available ? '[READY]' : '[COMING SOON]';
      const lineText = ` ${numLabel} ${game.title.padEnd(22, ' ')} ${game.subtitle.padEnd(17, ' ')} ${tag.padStart(14, ' ')} `;

      if (isSelected) {
        grid.fill(10, rowY, 60, 1, ' ', barFlicker);
        grid.text(10, rowY, lineText.slice(0, 60), barFlicker);
        grid.put(9, rowY, '►', 'bright');
      } else {
        const color = game.available ? 'normal' : 'dim';
        grid.text(10, rowY, lineText.slice(0, 60), color);
      }
    });

    // Selected description / status box
    const selected = this.games[this.selectedIndex];
    const promptLine = this.statusNotice
      ? this.statusNotice
      : selected?.available
        ? `READY TO EXECUTE ${selected.id.toUpperCase()}.EXE — PRESS ENTER TO BOOT`
        : 'SLOT EMPTY — RESERVED FOR FUTURE EXPANSION DISK';
    grid.text(4, 20, `C:\\GAMES>${blinkOn ? '_' : ' '}`, 'bright');
    grid.text(15, 20, promptLine.slice(0, 61), this.statusNotice ? 'bright' : 'normal');

    // Footer key hints & toggles
    grid.text(
      4,
      21,
      `[V] DISPLAY MODE: ${this.galaxyDisplayMode}  (VESA TEXT)`,
      'dim'
    );
    grid.text(3, 22, '──────────────────────────────────────────────────────────────────────────', 'dim');
    grid.text(
      4,
      23,
      `[UP/DN] MOVE  [ENTER] RUN  [C] PHOSPHOR:${phosphorLabel}  [M/F10] OSD  ${soundStatus}`,
      'normal'
    );
  }
}
