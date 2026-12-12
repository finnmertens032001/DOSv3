import type { PhosphorMode } from '../config';
import type { FramebufferFrame } from '../engine/gameInterface';
import type { InputState } from '../engine/input';
import {
  clamp01,
  type DosSystemSettings,
  type TypingSpeedMode,
} from './agingUniforms';
import {
  drawVgaCell,
  VGA_COLS,
  VGA_ROWS,
  VGA_SCREEN_H,
  VGA_SCREEN_W,
} from './vgaFont9x16';

/**
 * LAYER 2: MS-DOS EDIT.COM-FAITHFUL "DOS SYSTEM OPTIONS" WINDOW
 * True 80x25 VGA text mode (720x400, 9x16 cells, crispPixels: true) with
 * exact 16-color VGA palette, solid 2x1 drop shadow, white-hotkey labels,
 * list boxes with scrollbars, half-block shadowed buttons, blinking underscore
 * cursor, real-time Monitor Age slider, and optional block mouse cursor.
 */

type FocusField =
  | 'age'
  | 'options'
  | 'typing'
  | 'default'
  | 'ok'
  | 'cancel'
  | 'help';

const FOCUS_ORDER: readonly FocusField[] = [
  'age',
  'options',
  'typing',
  'default',
  'ok',
  'cancel',
  'help',
];

const TYPING_OPTIONS: readonly { mode: TypingSpeedMode; label: string }[] = [
  { mode: 'slow', label: 'Slow (8088)' },
  { mode: 'normal', label: 'Normal (386)' },
  { mode: 'fast', label: 'Fast (486)' },
  { mode: 'instant', label: 'Instant' },
];

interface VgaCell {
  ch: string;
  fg: number;
  bg: number;
  cursor?: boolean;
}

export interface DosOptionsCallbacks {
  getSettings: () => DosSystemSettings;
  applyLiveSettings: (settings: DosSystemSettings) => void;
  saveAndClose: (settings: DosSystemSettings) => void;
  cancelAndClose: (restoredSettings: DosSystemSettings, restoredPhosphor: PhosphorMode) => void;
  getPhosphorMode: () => PhosphorMode;
  setPhosphorMode: (mode: PhosphorMode) => void;
  onBlip?: () => void;
}

export class DosSystemOptionsWindow {
  public isOpen = false;
  public showHelp = false;

  private focus: FocusField = 'age';
  private optionsRow = 0; // 0=Sound, 1=KeyClick, 2=BootPOST, 3=Phosphor
  private typingRow = 1; // index into TYPING_OPTIONS

  private snapshotSettings: DosSystemSettings | null = null;
  private snapshotPhosphor: PhosphorMode = 'green';
  private draftSettings: DosSystemSettings = {
    age: 0,
    soundEnabled: true,
    keyClickEnabled: true,
    bootSequenceEnabled: true,
    typingSpeed: 'normal',
  };

  private frameCounter = 0;
  private cursorCell: { col: number; row: number } | null = null;

  private readonly cells: VgaCell[] = new Array(VGA_COLS * VGA_ROWS);
  public readonly pixels = new Uint8Array(VGA_SCREEN_W * VGA_SCREEN_H * 4);
  private callbacks: DosOptionsCallbacks;

  constructor(callbacks: DosOptionsCallbacks) {
    this.callbacks = callbacks;
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = { ch: ' ', fg: 15, bg: 1 };
    }
  }

  public open(): void {
    const cur = this.callbacks.getSettings();
    this.snapshotSettings = { ...cur };
    this.snapshotPhosphor = this.callbacks.getPhosphorMode();
    this.draftSettings = { ...cur };
    this.focus = 'age';
    this.showHelp = false;
    this.optionsRow = 0;
    this.typingRow = Math.max(
      0,
      TYPING_OPTIONS.findIndex((t) => t.mode === cur.typingSpeed)
    );
    this.frameCounter = 0;
    this.isOpen = true;
  }

  public close(): void {
    this.isOpen = false;
    this.showHelp = false;
  }

  public handlePointerMove(u: number, v: number): void {
    if (!this.isOpen) return;
    const col = Math.max(0, Math.min(VGA_COLS - 1, Math.floor(u * VGA_COLS)));
    const row = Math.max(0, Math.min(VGA_ROWS - 1, Math.floor(v * VGA_ROWS)));
    this.cursorCell = { col, row };
  }

  public handlePointerClick(u: number, v: number): void {
    if (!this.isOpen) return;
    const col = Math.max(0, Math.min(VGA_COLS - 1, Math.floor(u * VGA_COLS)));
    const row = Math.max(0, Math.min(VGA_ROWS - 1, Math.floor(v * VGA_ROWS)));
    this.cursorCell = { col, row };

    if (this.showHelp) {
      this.showHelp = false;
      this.callbacks.onBlip?.();
      return;
    }

    // Monitor age slider track (row 5, cols 10..69)
    if (row === 5 && col >= 10 && col <= 69) {
      this.focus = 'age';
      if (col === 10) {
        this.adjustAge(-0.01);
      } else if (col === 69) {
        this.adjustAge(0.01);
      } else {
        const frac = (col - 11) / 57;
        this.draftSettings.age = clamp01(Math.round(frac * 100) / 100);
        this.callbacks.applyLiveSettings({ ...this.draftSettings });
      }
      this.callbacks.onBlip?.();
      return;
    }

    // Options list box rows (rows 10..13, cols 11..39)
    if (row >= 10 && row <= 13 && col >= 11 && col <= 39) {
      this.focus = 'options';
      this.optionsRow = row - 10;
      this.toggleCurrentOption();
      return;
    }

    // Typing speed list box rows (rows 10..13, cols 44..68)
    if (row >= 10 && row <= 13 && col >= 44 && col <= 68) {
      this.focus = 'typing';
      this.typingRow = row - 10;
      this.draftSettings.typingSpeed = TYPING_OPTIONS[this.typingRow]!.mode;
      this.callbacks.applyLiveSettings({ ...this.draftSettings });
      this.callbacks.onBlip?.();
      return;
    }

    // Buttons row (row 18)
    if (row === 18) {
      if (col >= 12 && col <= 22) {
        this.focus = 'default';
        this.resetDefaults();
      } else if (col >= 26 && col <= 36) {
        this.focus = 'ok';
        this.confirmOk();
      } else if (col >= 40 && col <= 50) {
        this.focus = 'cancel';
        this.cancel();
      } else if (col >= 54 && col <= 64) {
        this.focus = 'help';
        this.showHelp = true;
        this.callbacks.onBlip?.();
      }
    }
  }

  public update(input: InputState, _dt: number): void {
    if (!this.isOpen) return;
    this.frameCounter++;

    if (this.showHelp) {
      if (input.has('cancel') || input.has('confirm') || input.wasCodeJustPressed('F1')) {
        this.showHelp = false;
        this.callbacks.onBlip?.();
      }
      return;
    }

    if (input.wasCodeJustPressed('F1')) {
      this.showHelp = true;
      this.callbacks.onBlip?.();
      return;
    }

    if (input.has('cancel')) {
      this.cancel();
      return;
    }

    // Tab / Shift+Tab cycling
    if (input.wasCodeJustPressed('Tab')) {
      const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
      const idx = FOCUS_ORDER.indexOf(this.focus);
      const next = shift
        ? (idx - 1 + FOCUS_ORDER.length) % FOCUS_ORDER.length
        : (idx + 1) % FOCUS_ORDER.length;
      this.focus = FOCUS_ORDER[next]!;
      this.callbacks.onBlip?.();
      return;
    }

    // Direct EDIT.COM hotkey letters (when not in a game)
    if (input.wasCodeJustPressed('KeyD')) {
      this.focus = 'default';
      this.resetDefaults();
      return;
    }
    if (input.wasCodeJustPressed('KeyO')) {
      this.focus = 'options';
      this.callbacks.onBlip?.();
      return;
    }
    if (input.wasCodeJustPressed('KeyT')) {
      this.focus = 'typing';
      this.callbacks.onBlip?.();
      return;
    }
    if (input.wasCodeJustPressed('KeyH')) {
      this.focus = 'help';
      this.showHelp = true;
      this.callbacks.onBlip?.();
      return;
    }

    // Field-specific navigation & adjustment
    if (this.focus === 'age') {
      if (input.has('left')) {
        this.adjustAge(-0.01);
        this.callbacks.onBlip?.();
      } else if (input.has('right')) {
        this.adjustAge(0.01);
        this.callbacks.onBlip?.();
      } else if (input.wasCodeJustPressed('PageUp')) {
        this.adjustAge(0.1);
        this.callbacks.onBlip?.();
      } else if (input.wasCodeJustPressed('PageDown')) {
        this.adjustAge(-0.1);
        this.callbacks.onBlip?.();
      } else if (input.wasCodeJustPressed('Home')) {
        this.setAge(0);
        this.callbacks.onBlip?.();
      } else if (input.wasCodeJustPressed('End')) {
        this.setAge(1);
        this.callbacks.onBlip?.();
      } else if (input.has('down')) {
        this.focus = 'options';
        this.callbacks.onBlip?.();
      } else if (input.has('confirm')) {
        this.confirmOk();
      }
      return;
    }

    if (this.focus === 'options') {
      if (input.has('up')) {
        if (this.optionsRow > 0) this.optionsRow--;
        else this.focus = 'age';
        this.callbacks.onBlip?.();
      } else if (input.has('down')) {
        if (this.optionsRow < 3) this.optionsRow++;
        else this.focus = 'ok';
        this.callbacks.onBlip?.();
      } else if (input.has('right')) {
        this.focus = 'typing';
        this.callbacks.onBlip?.();
      } else if (input.has('left') || input.wasCodeJustPressed('Space') || input.has('confirm')) {
        this.toggleCurrentOption();
      }
      return;
    }

    if (this.focus === 'typing') {
      if (input.has('up')) {
        if (this.typingRow > 0) {
          this.typingRow--;
          this.draftSettings.typingSpeed = TYPING_OPTIONS[this.typingRow]!.mode;
          this.callbacks.applyLiveSettings({ ...this.draftSettings });
        } else {
          this.focus = 'age';
        }
        this.callbacks.onBlip?.();
      } else if (input.has('down')) {
        if (this.typingRow < TYPING_OPTIONS.length - 1) {
          this.typingRow++;
          this.draftSettings.typingSpeed = TYPING_OPTIONS[this.typingRow]!.mode;
          this.callbacks.applyLiveSettings({ ...this.draftSettings });
        } else {
          this.focus = 'ok';
        }
        this.callbacks.onBlip?.();
      } else if (input.has('left')) {
        this.focus = 'options';
        this.callbacks.onBlip?.();
      } else if (input.has('confirm')) {
        this.confirmOk();
      }
      return;
    }

    // Buttons row ('default' | 'ok' | 'cancel' | 'help')
    const btnOrder: FocusField[] = ['default', 'ok', 'cancel', 'help'];
    const bIdx = btnOrder.indexOf(this.focus);
    if (bIdx >= 0) {
      if (input.has('left')) {
        this.focus = btnOrder[(bIdx + 3) % 4]!;
        this.callbacks.onBlip?.();
      } else if (input.has('right')) {
        this.focus = btnOrder[(bIdx + 1) % 4]!;
        this.callbacks.onBlip?.();
      } else if (input.has('up')) {
        this.focus = 'options';
        this.callbacks.onBlip?.();
      } else if (input.has('confirm') || input.wasCodeJustPressed('Space')) {
        if (this.focus === 'default') this.resetDefaults();
        else if (this.focus === 'ok') this.confirmOk();
        else if (this.focus === 'cancel') this.cancel();
        else if (this.focus === 'help') {
          this.showHelp = true;
          this.callbacks.onBlip?.();
        }
      }
    }
  }

  private adjustAge(delta: number): void {
    const nextPct = Math.max(0, Math.min(100, Math.round((this.draftSettings.age + delta) * 100)));
    this.setAge(nextPct / 100);
  }

  private setAge(age: number): void {
    this.draftSettings.age = clamp01(age);
    this.callbacks.applyLiveSettings({ ...this.draftSettings });
  }

  private toggleCurrentOption(): void {
    if (this.optionsRow === 0) {
      this.draftSettings.soundEnabled = !this.draftSettings.soundEnabled;
    } else if (this.optionsRow === 1) {
      this.draftSettings.keyClickEnabled = !this.draftSettings.keyClickEnabled;
    } else if (this.optionsRow === 2) {
      this.draftSettings.bootSequenceEnabled = !this.draftSettings.bootSequenceEnabled;
    } else if (this.optionsRow === 3) {
      const next = this.callbacks.getPhosphorMode() === 'green' ? 'amber' : 'green';
      this.callbacks.setPhosphorMode(next);
    }
    this.callbacks.applyLiveSettings({ ...this.draftSettings });
    this.callbacks.onBlip?.();
  }

  private resetDefaults(): void {
    this.draftSettings = {
      age: 0,
      soundEnabled: true,
      keyClickEnabled: true,
      bootSequenceEnabled: true,
      typingSpeed: 'normal',
    };
    this.typingRow = 1;
    this.callbacks.applyLiveSettings({ ...this.draftSettings });
    this.callbacks.onBlip?.();
  }

  private confirmOk(): void {
    this.isOpen = false;
    this.showHelp = false;
    this.callbacks.saveAndClose({ ...this.draftSettings });
  }

  private cancel(): void {
    const restored = this.snapshotSettings
      ? { ...this.snapshotSettings }
      : { ...this.draftSettings };
    this.isOpen = false;
    this.showHelp = false;
    this.callbacks.cancelAndClose(restored, this.snapshotPhosphor);
  }

  private setCell(col: number, row: number, ch: string, fg: number, bg: number, cursor = false): void {
    if (col < 0 || col >= VGA_COLS || row < 0 || row >= VGA_ROWS) return;
    const c = this.cells[row * VGA_COLS + col]!;
    c.ch = ch;
    c.fg = fg;
    c.bg = bg;
    c.cursor = cursor;
  }

  private fillCells(x: number, y: number, w: number, h: number, ch: string, fg: number, bg: number): void {
    for (let r = y; r < y + h; r++) {
      for (let c = x; c < x + w; c++) {
        this.setCell(c, r, ch, fg, bg);
      }
    }
  }

  private drawText(col: number, row: number, text: string, fg: number, bg: number): void {
    for (let i = 0; i < text.length; i++) {
      this.setCell(col + i, row, text[i]!, fg, bg);
    }
  }

  private drawSingleBox(x: number, y: number, w: number, h: number, fg: number, bg: number): void {
    this.setCell(x, y, '┌', fg, bg);
    this.setCell(x + w - 1, y, '┐', fg, bg);
    this.setCell(x, y + h - 1, '└', fg, bg);
    this.setCell(x + w - 1, y + h - 1, '┘', fg, bg);
    for (let c = x + 1; c < x + w - 1; c++) {
      this.setCell(c, y, '─', fg, bg);
      this.setCell(c, y + h - 1, '─', fg, bg);
    }
    for (let r = y + 1; r < y + h - 1; r++) {
      this.setCell(x, r, '│', fg, bg);
      this.setCell(x + w - 1, r, '│', fg, bg);
    }
  }

  private drawButton(
    col: number,
    row: number,
    label: string,
    hotkeyIndex: number,
    isDefaultOrFocused: boolean,
    blinkCursor: boolean,
    hasFocus: boolean
  ): void {
    const w = 11;
    // White (#FFFFFF = 15) background, Black (0) text, Red (4/12) hotkey
    this.fillCells(col, row, w, 1, ' ', 0, 15);

    const textStart = col + Math.floor((w - label.length) / 2);
    for (let i = 0; i < label.length; i++) {
      const isHotkey = i === hotkeyIndex;
      const fg = isHotkey ? 4 : 0; // Classic EDIT.COM red accelerator on white button
      this.setCell(textStart + i, row, label[i]!, fg, 15, hasFocus && isHotkey && blinkCursor);
    }

    if (isDefaultOrFocused) {
      this.setCell(col, row, '►', 0, 15);
      this.setCell(col + w - 1, row, '◄', 0, 15);
    }

    // Authentic EDIT.COM half-block black shadow (▄ on right, ▀ across bottom +1)
    this.setCell(col + w, row, '▄', 0, 7);
    for (let c = col + 1; c <= col + w; c++) {
      this.setCell(c, row + 1, '▀', 0, 7);
    }
  }

  private getHelpBannerText(): string {
    switch (this.focus) {
      case 'age':
        return 'Adjust CRT monitor age from NEW (1989) to 35 YEARS';
      case 'options':
        return 'Toggle DOS sound, key click, POST, or phosphor';
      case 'typing':
        return 'Choose DOS startup command typing speed';
      case 'default':
        return 'Reset monitor age to 0% and restore defaults';
      case 'ok':
        return 'Save DOS system options and return';
      case 'cancel':
        return 'Cancel and restore previous monitor age';
      case 'help':
        return 'View keyboard shortcuts and help';
    }
  }

  public getFramebuffer(): FramebufferFrame | null {
    if (!this.isOpen) return null;

    const blinkOn = Math.floor(this.frameCounter / 16) % 2 === 0;

    // 1. Full blue (#0000AA = 1) screen background (NO top menu bar)
    this.fillCells(0, 0, VGA_COLS, VGA_ROWS - 1, ' ', 15, 1);

    // 2. Bottom row (row 24): light gray (#AAAAAA = 7) status line with black text
    this.fillCells(0, 24, VGA_COLS, 1, ' ', 0, 7);
    this.drawText(1, 24, 'F1=Help  Enter=Execute  Esc=Cancel  Tab=Next Field', 0, 7);

    // 3. Main dialog box (cols 6..73, rows 2..21) + solid black drop shadow (+2 cols, +1 row)
    const dlgX = 6;
    const dlgY = 2;
    const dlgW = 68;
    const dlgH = 20;

    // Solid black drop shadow offset exactly 2 cols right and 1 row down
    this.fillCells(dlgX + 2, dlgY + 1, dlgW, dlgH, ' ', 0, 0);

    // Dialog body (#AAAAAA = 7)
    this.fillCells(dlgX, dlgY + 1, dlgW, dlgH - 1, ' ', 0, 7);

    // White title bar (#FFFFFF = 15) with centered black text
    this.fillCells(dlgX, dlgY, dlgW, 1, ' ', 0, 15);
    const title = 'DOS System Options';
    this.drawText(dlgX + Math.floor((dlgW - title.length) / 2), dlgY, title, 0, 15);

    // 4. Monitor Age Slider (rows 4..6)
    const pct = Math.round(this.draftSettings.age * 100);
    const years = Math.round(this.draftSettings.age * 35);
    const ageDesc =
      pct === 0
        ? 'NEW (1989) (0%)'
        : pct === 100
          ? '35 YEARS (100%)'
          : `${years} years (${pct}%)`;

    this.drawText(10, 4, `Monitor age: ${ageDesc}`, 0, 7);
    this.setCell(10, 4, 'M', 15, 7); // white hotkey letter

    // Horizontal scrollbar ◄░░░░░▒░░░░░░► across cols 10..69
    const trackLen = 58;
    const thumbCol = 11 + Math.round((pct / 100) * (trackLen - 1));
    this.setCell(10, 5, '◄', 15, 0);
    for (let c = 11; c < 11 + trackLen; c++) {
      if (c === thumbCol) {
        this.setCell(c, 5, '▒', 0, 15, this.focus === 'age' && blinkOn);
      } else {
        this.setCell(c, 5, '░', 8, 7);
      }
    }
    this.setCell(69, 5, '►', 15, 0);

    this.drawText(10, 6, 'NEW (1989)', 8, 7);
    this.drawText(36, 6, 'Left/Right +-1%  PgUp/Dn +-10%', 8, 7);
    this.drawText(62, 6, '35 YEARS', 8, 7);

    // 5. Left List Box: Options (cols 10..40, rows 8..14)
    this.drawText(10, 8, 'Options:', 0, 7);
    this.setCell(10, 8, 'O', 15, 7);
    this.drawSingleBox(10, 9, 31, 6, 0, 7);
    // Vertical scrollbar on col 40
    this.setCell(40, 10, '↑', 15, 0);
    this.setCell(40, 11, this.optionsRow <= 1 ? '▒' : ' ', 0, 15);
    this.setCell(40, 12, this.optionsRow >= 2 ? '▒' : ' ', 0, 15);
    this.setCell(40, 13, '↓', 15, 0);

    const phosphorLabel = this.callbacks.getPhosphorMode().toUpperCase();
    const optionLines = [
      `[${this.draftSettings.soundEnabled ? 'X' : ' '}] Sound Effects`,
      `[${this.draftSettings.keyClickEnabled ? 'X' : ' '}] Keyboard Click`,
      `[${this.draftSettings.bootSequenceEnabled ? 'X' : ' '}] Boot/POST Sequence`,
      `Phosphor: ${phosphorLabel}`,
    ];
    for (let i = 0; i < optionLines.length; i++) {
      const sel = i === this.optionsRow;
      const bg = sel ? 0 : 7;
      const fg = sel ? (this.focus === 'options' ? 15 : 7) : 0;
      const row = 10 + i;
      this.fillCells(11, row, 29, 1, ' ', fg, bg);
      this.drawText(12, row, optionLines[i]!, fg, bg);
      if (sel && this.focus === 'options' && blinkOn) {
        this.setCell(12, row, optionLines[i]![0]!, fg, bg, true);
      }
    }

    // 6. Right List Box: Typing Speed (cols 43..69, rows 8..14)
    this.drawText(43, 8, 'Typing Speed:', 0, 7);
    this.setCell(43, 8, 'T', 15, 7);
    this.drawSingleBox(43, 9, 27, 6, 0, 7);
    // Vertical scrollbar on col 69
    this.setCell(69, 10, '↑', 15, 0);
    this.setCell(69, 11, this.typingRow <= 1 ? '▒' : ' ', 0, 15);
    this.setCell(69, 12, this.typingRow >= 2 ? '▒' : ' ', 0, 15);
    this.setCell(69, 13, '↓', 15, 0);

    for (let i = 0; i < TYPING_OPTIONS.length; i++) {
      const sel = i === this.typingRow;
      const bg = sel ? 0 : 7;
      const fg = sel ? (this.focus === 'typing' ? 15 : 7) : 0;
      const row = 10 + i;
      this.fillCells(44, row, 25, 1, ' ', fg, bg);
      this.drawText(45, row, TYPING_OPTIONS[i]!.label, fg, bg);
      if (sel && this.focus === 'typing' && blinkOn) {
        this.setCell(45, row, TYPING_OPTIONS[i]!.label[0]!, fg, bg, true);
      }
    }

    // 7. Blue contextual help banner inside dialog (row 16)
    const msg = this.getHelpBannerText();
    this.fillCells(12, 16, 56, 1, ' ', 7, 1);
    this.drawText(12 + Math.floor((56 - msg.length) / 2), 16, msg, 7, 1);

    // 8. Buttons row (rows 18..19)
    const btnFocused =
      this.focus === 'default' ||
      this.focus === 'ok' ||
      this.focus === 'cancel' ||
      this.focus === 'help';
    this.drawButton(12, 18, 'Default', 0, this.focus === 'default', blinkOn, this.focus === 'default');
    this.drawButton(
      26,
      18,
      'OK',
      0,
      this.focus === 'ok' || !btnFocused,
      blinkOn,
      this.focus === 'ok'
    );
    this.drawButton(40, 18, 'Cancel', 0, this.focus === 'cancel', blinkOn, this.focus === 'cancel');
    this.drawButton(54, 18, 'Help', 0, this.focus === 'help', blinkOn, this.focus === 'help');

    // 9. Optional Help Modal
    if (this.showHelp) {
      const hx = 14;
      const hy = 6;
      const hw = 52;
      const hh = 13;
      this.fillCells(hx + 2, hy + 1, hw, hh, ' ', 0, 0);
      this.fillCells(hx, hy + 1, hw, hh - 1, ' ', 0, 7);
      this.fillCells(hx, hy, hw, 1, ' ', 0, 15);
      const hTitle = 'DOS System Options - Help';
      this.drawText(hx + Math.floor((hw - hTitle.length) / 2), hy, hTitle, 0, 15);

      const helpLines = [
        'Tab / Shift+Tab : Move between fields',
        'Left / Right    : Adjust Monitor Age (+-1%)',
        'PgUp / PgDn     : Adjust Monitor Age (+-10%)',
        'Home / End      : Set Age to 0% or 100%',
        'Space / Enter   : Toggle option or confirm',
        'F10             : Toggle CRT Monitor OSD',
        'Esc             : Cancel and restore age',
      ];
      for (let i = 0; i < helpLines.length; i++) {
        this.drawText(hx + 3, hy + 2 + i, helpLines[i]!, 0, 7);
      }
      this.drawButton(hx + 20, hy + 10, 'OK', 0, true, blinkOn, true);
    }

    // Render all 80x25 cells to 720x400 RGBA buffer
    for (let row = 0; row < VGA_ROWS; row++) {
      for (let col = 0; col < VGA_COLS; col++) {
        const cell = this.cells[row * VGA_COLS + col]!;
        const isMouse =
          this.cursorCell !== null &&
          this.cursorCell.col === col &&
          this.cursorCell.row === row;
        const fg = isMouse ? cell.bg : cell.fg;
        const bg = isMouse ? cell.fg : cell.bg;
        drawVgaCell(this.pixels, col, row, cell.ch, fg, bg, Boolean(cell.cursor));
      }
    }

    return {
      width: VGA_SCREEN_W,
      height: VGA_SCREEN_H,
      data: this.pixels,
      phosphorTint: false,
      crispPixels: true,
      bloomScale: 0.72,
    };
  }
}
