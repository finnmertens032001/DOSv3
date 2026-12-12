import { CRT_CONFIG } from '../../config';
import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { ensureJsnesLoaded, type JsnesGlobal, type JsnesNesInstance } from './jsnesLoader';
import { NesAudioSink } from './nesAudio';
import { stampOsdBanner } from './osdOverlay';
import {
  findNextRomByPrefix,
  loadFavorites,
  saveFavorites,
  sortRomEntries,
  type RomEntry,
} from './romLibrary';
import {
  entriesFromFileList,
  loadLastFolderHandle,
  requestDirectoryPermission,
  saveLastFolderHandle,
  scanDataTransferItems,
  scanDirectoryHandle,
  type StoredFolderInfo,
} from './romStorage';

export type NesPlayerScreenState =
  | 'insert'
  | 'scanning'
  | 'library'
  | 'empty'
  | 'loading'
  | 'playing'
  | 'error'
  | 'powering_off';

const NES_WIDTH = CRT_CONFIG.framebufferWidth;   // 256
const NES_HEIGHT = CRT_CONFIG.framebufferHeight; // 240
const NES_FRAME_STEP = 1 / 60;
const VISIBLE_LIBRARY_ROWS = 16;

/**
 * Pure validation helper for .nes iNES ROM headers (unit-testable).
 */
export function validateNesHeader(bytes: Uint8Array): { valid: boolean; mapper?: number; error?: string } {
  if (bytes.length < 16) {
    return { valid: false, error: 'INVALID ROM: FILE TOO SMALL (< 16 BYTES).' };
  }
  if (bytes[0] !== 0x4e || bytes[1] !== 0x45 || bytes[2] !== 0x53 || bytes[3] !== 0x1a) {
    return { valid: false, error: 'INVALID ROM: MISSING iNES HEADER (NES\\x1A).' };
  }
  const mapper = ((bytes[6] >> 4) & 0x0f) | (bytes[7] & 0xf0);
  if (bytes[4] === 0) {
    return { valid: false, error: 'INVALID ROM: ZERO 16KB PRG-ROM BANKS.' };
  }
  return { valid: true, mapper };
}

/**
 * LAYER 3: NES PLAYER GAME MODULE
 * Supports single .nes files, recursive ROM folder browsing with IndexedDB recall,
 * DOS-style scrollable ROM library with Favorites & type-ahead jump, and
 * 256x240 RGBA framebuffer output via jsnes.
 */
export class NesPlayerGame implements GameModule {
  public readonly id = 'nes';
  public readonly title = 'NES PLAYER';
  public readonly subtitle = '8-BIT CARTRIDGE';
  public readonly available = true;

  public state: NesPlayerScreenState = 'insert';
  public errorMessage = '';
  public romName = '';
  public phosphorTint = false; // Default OFF for NES so real colors show
  public dragHover = false;

  // Library / folder state
  public folderName = '';
  public romList: RomEntry[] = [];
  public selectedIndex = 0;
  public scrollOffset = 0;
  public favorites: Set<string> = new Set<string>();
  public lastFolder: StoredFolderInfo | null = null;

  private ctx: GameContext | null = null;
  private initTimestamp = 0;

  private jsnesMod: JsnesGlobal | null = null;
  private nes: JsnesNesInstance | null = null;
  private audioSink = new NesAudioSink();

  // 256x240 RGBA output buffer (raw + composited with transient OSD banner)
  private rawRgba = new Uint8ClampedArray(NES_WIDTH * NES_HEIGHT * 4);
  private outRgba = new Uint8ClampedArray(NES_WIDTH * NES_HEIGHT * 4);

  private frameAccumulator = 0;
  private osdText = '';
  private osdTimer = 0;
  private clock = 0;
  private navRepeatTimer = 0;
  private navHoldDir: -1 | 0 | 1 = 0;

  private prevButtons = new Array<boolean>(8).fill(false);

  private singleFileInput: HTMLInputElement | null = null;
  private folderInput: HTMLInputElement | null = null;

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.initTimestamp = typeof performance !== 'undefined' ? performance.now() : 0;
    this.state = 'insert';
    this.errorMessage = '';
    this.romName = '';
    this.folderName = '';
    this.romList = [];
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.favorites = loadFavorites();
    this.lastFolder = null;
    this.phosphorTint = false;
    this.dragHover = false;
    this.frameAccumulator = 0;
    this.osdText = '';
    this.osdTimer = 0;
    this.navRepeatTimer = 0;
    this.navHoldDir = 0;
    this.prevButtons.fill(false);
    this.rawRgba.fill(0);
    this.outRgba.fill(0);

    this.audioSink.setMuted(!ctx.audio.enabled);
    void ctx.audio.unlock('nes-enter');
    this.attachBrowserHooks();

    void loadLastFolderHandle().then((info) => {
      if (this.ctx && info) {
        this.lastFolder = info;
      }
    });

    void ensureJsnesLoaded()
      .then((mod) => {
        this.jsnesMod = mod;
      })
      .catch(() => {
        // Error surfaced cleanly if user tries to insert a cartridge without CDN access
      });
  }

  private attachBrowserHooks(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const single = document.createElement('input');
    single.type = 'file';
    single.accept = '.nes';
    single.className = 'sr-only';
    single.setAttribute('aria-label', 'Select single NES ROM file');
    single.addEventListener('change', this.handleSingleFilePicked);
    document.body.appendChild(single);
    this.singleFileInput = single;

    const folder = document.createElement('input');
    folder.type = 'file';
    folder.multiple = true;
    folder.setAttribute('webkitdirectory', '');
    folder.setAttribute('directory', '');
    folder.className = 'sr-only';
    folder.setAttribute('aria-label', 'Select NES ROM folder');
    folder.addEventListener('change', this.handleFolderFallbackPicked);
    document.body.appendChild(folder);
    this.folderInput = folder;

    window.addEventListener('keydown', this.handleWindowKeyDown);
    window.addEventListener('click', this.handleWindowClick);
    window.addEventListener('dragover', this.handleDragOver);
    window.addEventListener('dragleave', this.handleDragLeave);
    window.addEventListener('drop', this.handleDrop);
  }

  private detachBrowserHooks(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleWindowKeyDown);
      window.removeEventListener('click', this.handleWindowClick);
      window.removeEventListener('dragover', this.handleDragOver);
      window.removeEventListener('dragleave', this.handleDragLeave);
      window.removeEventListener('drop', this.handleDrop);
    }
    if (this.singleFileInput) {
      this.singleFileInput.removeEventListener('change', this.handleSingleFilePicked);
      this.singleFileInput.remove();
      this.singleFileInput = null;
    }
    if (this.folderInput) {
      this.folderInput.removeEventListener('change', this.handleFolderFallbackPicked);
      this.folderInput.remove();
      this.folderInput = null;
    }
  }

  private handleWindowKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;

    if (this.state === 'insert') {
      if (e.code === 'KeyF') {
        e.preventDefault();
        this.audioSink.unlock();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
        return;
      }
      if (e.code === 'KeyO') {
        e.preventDefault();
        this.audioSink.unlock();
        this.ctx?.audio.playKeyClick();
        this.singleFileInput?.click();
        return;
      }
      if (e.code === 'Enter') {
        if (now - this.initTimestamp < 160) return;
        e.preventDefault();
        this.audioSink.unlock();
        if (this.lastFolder) {
          this.ctx?.audio.playMenuSelect();
          void this.reopenLastFolder();
        } else {
          this.ctx?.audio.playKeyClick();
          this.singleFileInput?.click();
        }
      }
      return;
    }

    if (this.state === 'library') {
      if (e.code === 'KeyF' && !e.shiftKey) {
        e.preventDefault();
        this.audioSink.unlock();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
      }
      return;
    }

    if (this.state === 'empty') {
      if (e.code === 'KeyF' || e.code === 'Enter') {
        e.preventDefault();
        this.audioSink.unlock();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
      }
    }
  };

  private handleWindowClick = (e: MouseEvent): void => {
    if (this.state !== 'insert' && this.state !== 'empty') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input')) return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now - this.initTimestamp < 160) return;
    this.audioSink.unlock();
    if (this.state === 'empty') {
      void this.openFolderPicker();
    } else {
      this.singleFileInput?.click();
    }
  };

  private handleSingleFilePicked = (): void => {
    const file = this.singleFileInput?.files?.[0];
    if (this.singleFileInput) this.singleFileInput.value = '';
    if (file) {
      void this.loadRomFile(file);
    }
  };

  private handleFolderFallbackPicked = (): void => {
    const files = this.folderInput?.files;
    if (files && files.length > 0) {
      const { folderName, entries } = entriesFromFileList(files, 3);
      this.setLibrary(folderName, entries);
    }
    if (this.folderInput) this.folderInput.value = '';
  };

  private handleDragOver = (e: DragEvent): void => {
    if (this.state === 'playing' || this.state === 'powering_off') return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    this.dragHover = true;
  };

  private handleDragLeave = (e: DragEvent): void => {
    if (e.relatedTarget === null) {
      this.dragHover = false;
    }
  };

  private handleDrop = (e: DragEvent): void => {
    if (this.state === 'playing' || this.state === 'powering_off') return;
    e.preventDefault();
    this.dragHover = false;
    this.audioSink.unlock();

    const items = e.dataTransfer?.items;
    const files = e.dataTransfer?.files;
    this.state = 'scanning';

    void scanDataTransferItems(items, files, 3).then((scanned) => {
      if (scanned.isFolderOrMulti) {
        this.setLibrary(scanned.folderName, scanned.entries);
      } else if (scanned.entries.length === 1) {
        void scanned.entries[0].getFile().then((f) => this.loadRomFile(f));
      } else if (files && files.length === 1) {
        void this.loadRomFile(files[0]);
      } else {
        this.setLibrary(scanned.folderName, []);
      }
    });
  };

  public async openFolderPicker(): Promise<void> {
    const win =
      typeof window !== 'undefined'
        ? (window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> })
        : null;

    if (win && typeof win.showDirectoryPicker === 'function') {
      try {
        const handle = await win.showDirectoryPicker();
        this.state = 'scanning';
        this.folderName = handle.name || 'ROM FOLDER';
        await saveLastFolderHandle(handle);
        this.lastFolder = { name: this.folderName, handle };
        const entries = await scanDirectoryHandle(handle, 3);
        this.setLibrary(this.folderName, entries);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.state = this.romList.length > 0 ? 'library' : 'insert';
          return;
        }
        // SecurityError (e.g., sandboxed iframe) or unsupported -> fall back to webkitdirectory input
      }
    }

    this.folderInput?.click();
  }

  public async reopenLastFolder(): Promise<void> {
    const stored = this.lastFolder;
    if (!stored) {
      await this.openFolderPicker();
      return;
    }
    this.state = 'scanning';
    this.folderName = stored.name;
    try {
      const granted = await requestDirectoryPermission(stored.handle);
      if (!granted) {
        await this.openFolderPicker();
        return;
      }
      const entries = await scanDirectoryHandle(stored.handle, 3);
      this.setLibrary(stored.name, entries);
    } catch {
      await this.openFolderPicker();
    }
  }

  public setLibrary(folderName: string, entries: readonly RomEntry[]): void {
    this.folderName = folderName || 'ROM FOLDER';
    this.errorMessage = '';

    if (entries.length === 0) {
      this.romList = [];
      this.selectedIndex = 0;
      this.scrollOffset = 0;
      this.state = 'empty';
      this.ctx?.audio.playBlocked();
      return;
    }

    this.romList = sortRomEntries(entries, this.favorites);
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.state = 'library';
    this.ctx?.audio.playMenuSelect();
  }

  private ensureSelectionVisible(): void {
    if (this.selectedIndex < this.scrollOffset) {
      this.scrollOffset = this.selectedIndex;
    } else if (this.selectedIndex >= this.scrollOffset + VISIBLE_LIBRARY_ROWS) {
      this.scrollOffset = this.selectedIndex - VISIBLE_LIBRARY_ROWS + 1;
    }
    const maxOffset = Math.max(0, this.romList.length - VISIBLE_LIBRARY_ROWS);
    this.scrollOffset = Math.max(0, Math.min(maxOffset, this.scrollOffset));
  }

  public moveLibrarySelection(delta: number): void {
    if (this.romList.length === 0) return;
    if (delta === -1 && this.selectedIndex === 0) {
      this.selectedIndex = this.romList.length - 1;
    } else if (delta === 1 && this.selectedIndex === this.romList.length - 1) {
      this.selectedIndex = 0;
    } else {
      this.selectedIndex = Math.max(0, Math.min(this.romList.length - 1, this.selectedIndex + delta));
    }
    this.ensureSelectionVisible();
    this.ctx?.audio.playMenuMove();
  }

  public toggleFavoriteSelected(): void {
    const entry = this.romList[this.selectedIndex];
    if (!entry) return;
    if (this.favorites.has(entry.key)) {
      this.favorites.delete(entry.key);
    } else {
      this.favorites.add(entry.key);
    }
    saveFavorites(this.favorites);

    const targetKey = entry.key;
    this.romList = sortRomEntries(this.romList, this.favorites);
    const nextIdx = this.romList.findIndex((r) => r.key === targetKey);
    this.selectedIndex = nextIdx >= 0 ? nextIdx : 0;
    this.ensureSelectionVisible();
    this.ctx?.audio.playKeyClick();
  }

  public async launchSelectedLibraryRom(): Promise<boolean> {
    const entry = this.romList[this.selectedIndex];
    if (!entry) return false;
    this.state = 'loading';
    this.errorMessage = '';
    try {
      const file = await entry.getFile();
      const buffer = await file.arrayBuffer();
      return await this.loadRomBuffer(buffer, entry.displayName || entry.rawFileName);
    } catch (err) {
      this.state = 'error';
      this.errorMessage = err instanceof Error ? err.message.toUpperCase() : 'FAILED TO READ ROM FILE.';
      this.ctx?.audio.playBlocked();
      return false;
    }
  }

  public async loadRomFile(file: File): Promise<void> {
    this.state = 'loading';
    this.errorMessage = '';
    try {
      const buffer = await file.arrayBuffer();
      await this.loadRomBuffer(buffer, file.name);
    } catch (err) {
      this.state = 'error';
      this.errorMessage = err instanceof Error ? err.message : 'FAILED TO READ ROM FILE.';
      this.ctx?.audio.playBlocked();
    }
  }

  public async loadRomBuffer(buffer: ArrayBuffer, fileName = 'CARTRIDGE.NES'): Promise<boolean> {
    const bytes = new Uint8Array(buffer);
    const check = validateNesHeader(bytes);
    if (!check.valid) {
      this.state = 'error';
      this.errorMessage = check.error ?? 'INVALID .NES ROM FILE.';
      this.ctx?.audio.playBlocked();
      return false;
    }

    try {
      const jsnes = this.jsnesMod ?? (await ensureJsnesLoaded());
      this.jsnesMod = jsnes;

      await this.audioSink.init(this.ctx?.audio);
      this.audioSink.clear();
      this.audioSink.setMuted(!this.ctx?.audio.enabled);

      const nes = new jsnes.NES({
        onFrame: (frameBuffer) => {
          this.writeFrameBuffer(frameBuffer);
        },
        onAudioSample: (left, right) => {
          this.audioSink.pushSample(left, right);
        },
        emulateSound: true,
        sampleRate: this.audioSink.sampleRate,
      });

      nes.loadROM(bytes);

      this.nes = nes;
      this.romName = fileName.replace(/\.nes$/i, '').slice(0, 28) || 'NES CARTRIDGE';
      this.state = 'playing';
      this.errorMessage = '';
      this.frameAccumulator = 0;
      this.prevButtons.fill(false);

      // Step 1 initial frame immediately so first framebuffer is populated
      try {
        nes.frame();
        this.audioSink.flush();
      } catch {
        // Ignore single-frame startup glitch if ROM runs cleanly on next ticks
      }

      this.showOverlay(this.romName, 2.0);
      this.ctx?.triggerPowerOn?.();
      this.ctx?.audio.playMenuSelect();
      return true;
    } catch (err) {
      this.nes = null;
      this.state = 'error';
      const msg = err instanceof Error ? err.message : 'UNSUPPORTED MAPPER OR CORRUPT ROM.';
      this.errorMessage = msg.toUpperCase();
      this.ctx?.audio.playBlocked();
      return false;
    }
  }

  private writeFrameBuffer(frameBuffer: Int32Array | Uint32Array): void {
    const len = Math.min(NES_WIDTH * NES_HEIGHT, frameBuffer.length);
    for (let i = 0; i < len; i++) {
      const pixel = frameBuffer[i];
      const o = i * 4;
      this.rawRgba[o] = pixel & 0xff;
      this.rawRgba[o + 1] = (pixel >> 8) & 0xff;
      this.rawRgba[o + 2] = (pixel >> 16) & 0xff;
      this.rawRgba[o + 3] = 255;
    }
  }

  public showOverlay(text: string, duration = 2.0): void {
    this.osdText = text;
    this.osdTimer = duration;
  }

  private dismissError(): void {
    this.errorMessage = '';
    this.state = this.romList.length > 0 ? 'library' : 'insert';
    this.ctx?.audio.playMenuMove();
  }

  public onEscapePressed(): boolean {
    if (this.state === 'powering_off') {
      return true;
    }
    if (this.state === 'playing') {
      const returnToLibrary = this.romList.length > 0;
      this.nes = null;
      this.audioSink.clear();
      this.audioSink.setMuted(true);

      if (this.ctx?.triggerPowerOff) {
        this.state = 'powering_off';
        this.ctx.triggerPowerOff(() => {
          if (returnToLibrary) {
            this.state = 'library';
            this.audioSink.setMuted(!this.ctx?.audio.enabled);
            this.ctx?.audio.playMenuMove();
          } else {
            this.ctx?.requestExitToLauncher();
          }
        });
      } else if (returnToLibrary) {
        this.state = 'library';
      } else {
        this.ctx?.requestExitToLauncher();
      }
      return true;
    }
    if (this.state === 'error') {
      this.dismissError();
      return true;
    }
    if (this.state === 'empty') {
      this.state = 'insert';
      this.ctx?.audio.playMenuMove();
      return true;
    }
    // Esc on game list ('library') or 'insert' returns to main launcher
    return false;
  }

  public update(input: InputState, dt: number): void {
    this.clock += dt;

    if (this.osdTimer > 0) {
      this.osdTimer = Math.max(0, this.osdTimer - dt);
    }

    if (this.state === 'powering_off' || this.state === 'scanning' || this.state === 'loading') {
      return;
    }

    if (this.state === 'error') {
      if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
        this.dismissError();
      }
      return;
    }

    if (this.state === 'library') {
      this.updateLibraryInput(input, dt);
      return;
    }

    if (this.state !== 'playing' || !this.nes || !this.jsnesMod) {
      return;
    }

    // Extra hotkeys while cartridge is active
    if (input.wasCodeJustPressed('KeyF')) {
      this.phosphorTint = !this.phosphorTint;
      this.showOverlay(`PHOSPHOR TINT: ${this.phosphorTint ? 'ON' : 'OFF'}`, 1.4);
      this.ctx?.audio.playKeyClick();
    }
    if (input.wasCodeJustPressed('KeyR')) {
      this.nes.reset();
      this.audioSink.clear();
      this.showOverlay('CONSOLE RESET', 1.4);
      this.ctx?.audio.playMenuMove();
    }
    if (input.wasCodeJustPressed('KeyM')) {
      const enabled = this.ctx ? this.ctx.audio.toggle() : !this.audioSink.toggleMute();
      this.audioSink.setMuted(!enabled);
      this.showOverlay(`AUDIO: ${enabled ? 'ON' : 'MUTED'}`, 1.4);
    }

    this.syncControllerInputs(input);

    // Proper 60 FPS frame accumulator (clamped to avoid spiral of death)
    this.frameAccumulator += Math.min(dt, 0.05);
    let steps = 0;
    while (this.frameAccumulator >= NES_FRAME_STEP && steps < 2) {
      try {
        this.nes.frame();
        this.audioSink.flush();
      } catch (err) {
        this.state = 'error';
        this.nes = null;
        this.audioSink.clear();
        this.errorMessage =
          err instanceof Error ? err.message.toUpperCase() : 'EMULATOR CPU FAULT.';
        this.ctx?.audio.playBlocked();
        return;
      }
      this.frameAccumulator -= NES_FRAME_STEP;
      steps++;
    }
  }

  private updateLibraryInput(input: InputState, dt: number): void {
    const upJust = input.wasCodeJustPressed('ArrowUp');
    const downJust = input.wasCodeJustPressed('ArrowDown');
    const upHeld = input.isCodeHeld('ArrowUp');
    const downHeld = input.isCodeHeld('ArrowDown');

    if (upJust) {
      this.moveLibrarySelection(-1);
      this.navHoldDir = -1;
      this.navRepeatTimer = 0.32;
      return;
    }
    if (downJust) {
      this.moveLibrarySelection(1);
      this.navHoldDir = 1;
      this.navRepeatTimer = 0.32;
      return;
    }

    if ((upHeld && this.navHoldDir === -1) || (downHeld && this.navHoldDir === 1)) {
      this.navRepeatTimer -= dt;
      if (this.navRepeatTimer <= 0) {
        this.moveLibrarySelection(this.navHoldDir);
        this.navRepeatTimer = 0.06;
      }
      return;
    }
    this.navHoldDir = 0;

    if (input.wasCodeJustPressed('PageUp')) {
      this.moveLibrarySelection(-VISIBLE_LIBRARY_ROWS);
      return;
    }
    if (input.wasCodeJustPressed('PageDown')) {
      this.moveLibrarySelection(VISIBLE_LIBRARY_ROWS);
      return;
    }
    if (input.wasCodeJustPressed('Home')) {
      if (this.romList.length > 0) {
        this.selectedIndex = 0;
        this.ensureSelectionVisible();
        this.ctx?.audio.playMenuMove();
      }
      return;
    }
    if (input.wasCodeJustPressed('End')) {
      if (this.romList.length > 0) {
        this.selectedIndex = this.romList.length - 1;
        this.ensureSelectionVisible();
        this.ctx?.audio.playMenuMove();
      }
      return;
    }
    if (input.wasCodeJustPressed('Space')) {
      this.toggleFavoriteSelected();
      return;
    }
    if (input.wasCodeJustPressed('Enter')) {
      void this.launchSelectedLibraryRom();
      return;
    }

    // Type-ahead letter/digit jump (plain KeyF is reserved for opening another folder; Shift+F jumps to F)
    const shiftHeld = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    for (const code of input.justPressedCodes) {
      if (code === 'KeyF' && !shiftHeld) continue;
      let ch = '';
      if (/^Key[A-Z]$/.test(code)) {
        ch = code.slice(3);
      } else if (/^Digit[0-9]$/.test(code)) {
        ch = code.slice(5);
      }
      if (ch) {
        const hit = findNextRomByPrefix(this.romList, this.selectedIndex, ch);
        if (hit >= 0) {
          this.selectedIndex = hit;
          this.ensureSelectionVisible();
          this.ctx?.audio.playKeyClick();
        } else {
          this.ctx?.audio.playBlocked();
        }
        break;
      }
    }
  }

  private syncControllerInputs(input: InputState): void {
    if (!this.nes || !this.jsnesMod) return;
    const C = this.jsnesMod.Controller;

    const next = [
      input.isCodeHeld('KeyX'),          // 0: A
      input.isCodeHeld('KeyZ'),          // 1: B
      input.isCodeHeld('ShiftRight'),    // 2: Select
      input.isCodeHeld('Enter'),         // 3: Start
      input.isCodeHeld('ArrowUp'),       // 4: Up
      input.isCodeHeld('ArrowDown'),     // 5: Down
      input.isCodeHeld('ArrowLeft'),     // 6: Left
      input.isCodeHeld('ArrowRight'),    // 7: Right
    ];

    // Gamepad API polling (standard mapping)
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        const b = gp.buttons;
        const axX = gp.axes[0] ?? 0;
        const axY = gp.axes[1] ?? 0;

        if (b[0]?.pressed || b[1]?.pressed) next[0] = true; // A
        if (b[2]?.pressed || b[3]?.pressed) next[1] = true; // B
        if (b[8]?.pressed) next[2] = true;                  // Select
        if (b[9]?.pressed) next[3] = true;                  // Start
        if (b[12]?.pressed || axY < -0.35) next[4] = true;  // Up
        if (b[13]?.pressed || axY > 0.35) next[5] = true;   // Down
        if (b[14]?.pressed || axX < -0.35) next[6] = true;  // Left
        if (b[15]?.pressed || axX > 0.35) next[7] = true;   // Right
        break;
      }
    }

    const buttonIds = [
      C.BUTTON_A,
      C.BUTTON_B,
      C.BUTTON_SELECT,
      C.BUTTON_START,
      C.BUTTON_UP,
      C.BUTTON_DOWN,
      C.BUTTON_LEFT,
      C.BUTTON_RIGHT,
    ];

    for (let idx = 0; idx < 8; idx++) {
      if (next[idx] !== this.prevButtons[idx]) {
        if (next[idx]) {
          this.nes.buttonDown(1, buttonIds[idx]);
        } else {
          this.nes.buttonUp(1, buttonIds[idx]);
        }
        this.prevButtons[idx] = next[idx];
      }
    }
  }

  public getFramebuffer(): FramebufferFrame | null {
    if (this.state !== 'playing' && this.state !== 'powering_off') {
      return null;
    }

    this.outRgba.set(this.rawRgba);
    if (this.osdTimer > 0 && this.osdText) {
      const fade = Math.min(1, this.osdTimer / 0.35);
      stampOsdBanner(this.outRgba, NES_WIDTH, NES_HEIGHT, this.osdText, fade);
    }

    return {
      width: NES_WIDTH,
      height: NES_HEIGHT,
      data: this.outRgba,
      phosphorTint: this.phosphorTint,
    };
  }

  public render(grid: CharGrid): void {
    grid.clear();

    if (this.state === 'library') {
      this.renderLibrary(grid);
      return;
    }

    if (this.state === 'error') {
      if (this.romList.length > 0) {
        this.renderLibrary(grid);
      } else {
        this.renderInsertScreen(grid);
      }
      this.renderErrorModal(grid);
      return;
    }

    if (this.state === 'empty') {
      this.renderEmptyFolder(grid);
      return;
    }

    this.renderInsertScreen(grid);
  }

  private renderInsertScreen(grid: CharGrid): void {
    const blinkOn = Math.floor(this.clock * 2.2) % 2 === 0;

    grid.box(2, 1, 76, 23, {
      color: 'normal',
      double: true,
      title: 'NES PLAYER ─ 8-BIT CARTRIDGE DECK',
      titleColor: 'bright',
    });

    grid.textCentered(3, '╔═╗ ╔═╗ ╔══   ╔═╗ ╦   ╔═╗ ╦ ╦ ╔═╗ ╦═╗', 'bright');
    grid.textCentered(4, '║ ║ ║╣  ╚═╗   ╠═╝ ║   ╠═╣ ╚╦╝ ║╣  ╠╦╝', 'bright');
    grid.textCentered(5, '╝ ╚ ╚═╝ ══╝   ╩   ╩═╝ ╩ ╩  ╩  ╚═╝ ╩╚═', 'normal');

    const promptColor = this.dragHover ? 'inverseBright' : 'normal';
    grid.box(5, 7, 70, 7, { color: promptColor });

    if (this.state === 'scanning') {
      grid.textCentered(10, 'SCANNING FOLDER FOR .NES CARTRIDGES...', 'bright');
    } else if (this.state === 'loading') {
      grid.textCentered(10, 'LOADING CARTRIDGE INTO MEMORY...', 'bright');
    } else if (this.dragHover) {
      grid.textCentered(10, 'DROP ROM FOLDER OR .NES FILES HERE TO LOAD', 'inverseBright');
    } else if (this.lastFolder) {
      grid.textCentered(9, 'INSERT CARTRIDGE OR REOPEN SAVED ROM LIBRARY', 'bright');
      const lastLine = `LAST FOLDER: ${this.lastFolder.name.slice(0, 26)}  [Enter] to reopen`;
      grid.textCentered(10, lastLine, 'inverseBright');
      grid.textCentered(
        12,
        '[F] Open ROM folder   [O] Open single .nes file   or Drag & Drop',
        'normal'
      );
    } else {
      grid.textCentered(9, 'INSERT CARTRIDGE: press Enter or drag a .nes file here', 'bright');
      grid.text(68, 9, blinkOn ? '█' : ' ', 'bright');
      grid.textCentered(
        11,
        '[F] Open ROM folder (scans subfolders)   or Drag & Drop folder/files',
        'normal'
      );
    }

    grid.textCentered(15, 'LOCAL MEMORY ONLY — NO FILES ARE UPLOADED OR STORED ON SERVER', 'dim');

    grid.text(10, 17, 'D-PAD  : ARROW KEYS / GAMEPAD', 'normal');
    grid.text(10, 18, 'BUTTONS: [Z] B   [X] A   [ENTER] START   [R-SHIFT] SELECT', 'normal');
    grid.text(10, 19, 'SYSTEM : [F] PHOSPHOR TINT   [R] RESET   [M] MUTE   [ESC] BACK', 'dim');
    grid.text(10, 21, '[ESC] RETURN TO DOS LAUNCHER', 'dim');
  }

  private renderLibrary(grid: CharGrid): void {
    const favCount = this.romList.reduce((acc, r) => acc + (this.favorites.has(r.key) ? 1 : 0), 0);
    const barFlicker = Math.sin(this.clock * 43.0) > 0.92 ? 'inverse' : 'inverseBright';

    grid.box(1, 0, 78, 25, {
      color: 'normal',
      double: true,
      title: 'NES LIBRARY',
      titleColor: 'bright',
    });

    grid.text(3, 2, `FOLDER: ${this.folderName.slice(0, 32)}`, 'bright');
    const countsTxt = `GAMES:${String(this.romList.length).padStart(4, ' ')}  FAV:${String(favCount).padStart(3, ' ')}`;
    grid.text(54, 2, countsTxt, 'normal');
    grid.text(2, 3, '─'.repeat(76), 'dim');

    // Scrollbar along x = 76 for rows 4..19
    const maxOffset = Math.max(1, this.romList.length - VISIBLE_LIBRARY_ROWS);
    const thumbRow =
      this.romList.length <= VISIBLE_LIBRARY_ROWS
        ? 4
        : 4 + Math.round((this.scrollOffset / maxOffset) * (VISIBLE_LIBRARY_ROWS - 1));

    for (let r = 0; r < VISIBLE_LIBRARY_ROWS; r++) {
      const idx = this.scrollOffset + r;
      const rowY = 4 + r;
      if (this.romList.length > VISIBLE_LIBRARY_ROWS) {
        grid.put(76, rowY, rowY === thumbRow ? '█' : '│', rowY === thumbRow ? 'bright' : 'dim');
      }
      if (idx >= this.romList.length) continue;

      const entry = this.romList[idx];
      const isSelected = idx === this.selectedIndex;
      const isFav = this.favorites.has(entry.key);
      const star = isFav ? '★ ' : '  ';
      const label = entry.displayName.slice(0, 66).padEnd(66, ' ');

      if (isSelected) {
        grid.fill(4, rowY, 70, 1, ' ', barFlicker);
        grid.put(3, rowY, '►', 'bright');
        grid.text(5, rowY, `${star}${label}`, barFlicker);
      } else {
        grid.text(5, rowY, star, isFav ? 'bright' : 'normal');
        grid.text(7, rowY, label, isFav ? 'bright' : 'normal');
      }
    }

    grid.text(2, 20, '─'.repeat(76), 'dim');
    const selected = this.romList[this.selectedIndex];
    if (selected) {
      grid.text(3, 21, `FILE: ${selected.rawFileName.slice(0, 52)}`, 'dim');
    }
    const posStr = `${this.selectedIndex + 1}/${this.romList.length}`;
    grid.text(77 - posStr.length, 21, posStr, 'bright');

    grid.text(3, 22, '[UP/DN] MOVE [PGUP/DN] PAGE [HOME/END] [A-Z] JUMP [SPACE] ★ FAV', 'normal');
    grid.text(3, 23, '[ENTER] PLAY CARTRIDGE   [F] OPEN FOLDER   [ESC] DOS LAUNCHER', 'bright');
  }

  private renderEmptyFolder(grid: CharGrid): void {
    grid.box(2, 1, 76, 23, {
      color: 'normal',
      double: true,
      title: 'NES LIBRARY ─ EMPTY FOLDER',
      titleColor: 'bright',
    });

    grid.box(8, 7, 64, 9, { color: 'bright' });
    grid.textCentered(9, 'NO .NES FILES FOUND IN THIS FOLDER', 'bright');
    grid.textCentered(11, `FOLDER: ${this.folderName.slice(0, 48)}`, 'normal');
    grid.textCentered(13, 'DROP A FOLDER CONTAINING .NES ROMS OR PICK ANOTHER.', 'dim');

    grid.textCentered(19, '[F] OR [ENTER] OPEN ANOTHER FOLDER      [ESC] BACK', 'bright');
  }

  private renderErrorModal(grid: CharGrid): void {
    grid.box(8, 8, 64, 8, {
      color: 'bright',
      title: 'CARTRIDGE ERROR',
      titleColor: 'bright',
    });
    for (let y = 9; y <= 14; y++) {
      grid.fill(9, y, 62, 1, ' ', 'normal');
    }
    grid.textCentered(10, (this.errorMessage || 'ROM LOAD FAILED.').slice(0, 58), 'inverseBright');
    grid.textCentered(12, 'UNABLE TO RUN ROM OR UNSUPPORTED NES MAPPER.', 'dim');
    const prompt =
      this.romList.length > 0
        ? '[ENTER] OR [ESC] RETURN TO GAME LIST'
        : '[ENTER] OR [ESC] RETURN TO DECK';
    grid.textCentered(14, prompt, 'bright');
  }

  public exit(): void {
    this.detachBrowserHooks();
    this.nes = null;
    this.audioSink.dispose();
    this.audioSink = new NesAudioSink();
    this.ctx = null;
    this.state = 'insert';
  }
}
