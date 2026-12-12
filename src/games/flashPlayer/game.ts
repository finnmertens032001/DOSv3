import { CRT_CONFIG } from '../../config';
import type {
  DynamicCanvasFrame,
  DynamicFitMode,
  GameContext,
  GameModule,
} from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import {
  BLANK_CAPTURE_FALLBACK_FRAMES,
  DEFAULT_FIT_MODE,
  DEFAULT_STAGE_HEIGHT,
  DEFAULT_STAGE_WIDTH,
  DYNAMIC_SCANLINE_COUNT,
  MAX_SCAN_DEPTH,
  PORTAL_HEIGHT,
  PORTAL_WIDTH,
  THUMBNAIL_CAPTURE_DELAY_SEC,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  VISIBLE_DOS_ROWS,
} from './constants';
import {
  dispatchMouseToRuffle,
  drawCustomArrowCursor,
  forwardKeyboardToRuffle,
  isFlashGamePreventDefaultCode,
  isSyntheticBridgedEvent,
  mapScreenUvToStage,
  patchSyntheticPointerCapture,
} from './inputBridge';
import {
  buildPortalTabs,
  filterPortalEntries,
  PORTAL_VISIBLE_CARDS,
  PortalRenderer,
  type PortalTabId,
} from './portalRenderer';
import {
  createConfiguredRufflePlayer,
  ensureRuffleLoaded,
  type RuffleGlobal,
  type RufflePlayerElement,
} from './ruffleLoader';
import {
  findNextSwfByPrefix,
  formatSizeKb,
  loadFlashFavorites,
  loadRecentGames,
  pushRecentGame,
  saveFlashFavorites,
  sortSwfEntries,
  validateSwfHeader,
  type SwfEntry,
} from './swfLibrary';
import {
  loadAllCachedThumbnails,
  loadLastFlashFolderHandle,
  requestFlashDirectoryPermission,
  saveCachedThumbnail,
  saveLastFlashFolderHandle,
  scanSwfDataTransferItems,
  scanSwfDirectoryHandle,
  swfEntriesFromFileList,
  type StoredFlashFolderInfo,
} from './swfStorage';

/**
 * ============================================================================
 * FLASH PLAYER — MAIN GAME MODULE
 * Section 1: State types & Pause Menu model
 * Section 2: Lifecycle (init / exit / Ruffle teardown)
 * Section 3: Folder, single-file & drag-and-drop SWF loading
 * Section 4: Ruffle playback, Canvas2D -> captureStream() capture & thumbnails
 * Section 5: Input routing (DOS list, Portal UI, SWF stage & Pause menu)
 * Section 6: Rendering (DOS 80x25 grid, Portal 640x480, SWF dynamic canvas)
 * ============================================================================
 */

export type FlashPlayerScreenState =
  | 'insert'
  | 'scanning'
  | 'library'
  | 'empty'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'help'
  | 'error'
  | 'powering_off';

export type FlashLibrarySkin = 'dos' | 'portal';
export type CaptureMethod = 'drawImage' | 'captureStream';

const PAUSE_ITEMS = [
  'RESUME',
  'RESET GAME',
  'MUTE',
  'FIT / STRETCH',
  'BACK TO LIST',
  'QUIT TO LAUNCHER',
] as const;

export class FlashPlayerGame implements GameModule {
  public readonly id = 'flash';
  public readonly title = 'FLASH PLAYER';
  public readonly subtitle = 'SWF ARCADE DECK';
  public readonly available = true;

  public state: FlashPlayerScreenState = 'insert';
  public skin: FlashLibrarySkin = 'dos';
  public fitMode: DynamicFitMode = DEFAULT_FIT_MODE;
  public phosphorTint = false;
  public errorMessage = '';
  public gameTitle = '';
  public dragHover = false;

  // Library & metadata state
  public folderName = '';
  public swfList: SwfEntry[] = [];
  public selectedIndex = 0;
  public scrollOffset = 0;
  public favorites: Set<string> = new Set<string>();
  public recentKeys: string[] = [];
  public lastFolder: StoredFlashFolderInfo | null = null;
  public thumbnails = new Map<string, string>();

  // Portal UI state
  public portalTab: PortalTabId = 'ALL';
  public portalSearch = '';
  public portalSearchActive = false;
  public portalScrollRow = 0;
  private portalRenderer: PortalRenderer | null = null;

  // Pause & Help state
  public pauseSelected = 0;
  private helpReturnState: FlashPlayerScreenState = 'library';
  private errorReturnState: FlashPlayerScreenState = 'library';

  // Active SWF & Ruffle state
  private ctx: GameContext | null = null;
  private initTimestamp = 0;
  private clock = 0;
  private ruffleGlobal: RuffleGlobal | null = null;
  private ruffleHost: HTMLDivElement | null = null;
  private rufflePlayer: RufflePlayerElement | null = null;
  private ruffleCanvas: HTMLCanvasElement | null = null;

  private activeSwfKey = '';
  private activeSwfName = '';
  private activeSwfBytes: Uint8Array | null = null;
  private stageWidth = DEFAULT_STAGE_WIDTH;
  private stageHeight = DEFAULT_STAGE_HEIGHT;

  // Capture pipeline (offscreen 2D canvas + captureStream video fallback)
  private captureCanvas: HTMLCanvasElement | null = null;
  private captureCtx: CanvasRenderingContext2D | null = null;
  private probeCanvas: HTMLCanvasElement | null = null;
  private probeCtx: CanvasRenderingContext2D | null = null;
  private captureMethod: CaptureMethod = 'drawImage';
  private blankFramesCount = 0;
  private captureLogged = false;
  private streamHandle: MediaStream | null = null;
  private captureVideo: HTMLVideoElement | null = null;
  private hasDrawnValidFrame = false;

  // Thumbnail capture timer (3s after game starts)
  private playElapsed = 0;
  private thumbnailCapturedForRun = false;

  // OSD banner & cursor state
  private osdText = '';
  private osdTimer = 0;
  private cursorStageX = DEFAULT_STAGE_WIDTH * 0.5;
  private cursorStageY = DEFAULT_STAGE_HEIGHT * 0.5;
  private cursorPortalX = PORTAL_WIDTH * 0.5;
  private cursorPortalY = PORTAL_HEIGHT * 0.5;
  private pointerDown = false;
  private cursorVisible = true;

  // List navigation repeat
  private navRepeatTimer = 0;
  private navHoldDir: -1 | 0 | 1 = 0;

  // Hidden file pickers
  private singleFileInput: HTMLInputElement | null = null;
  private folderInput: HTMLInputElement | null = null;

  // --------------------------------------------------------------------------
  // SECTION 2: LIFECYCLE (INIT / EXIT / CLEANUP)
  // --------------------------------------------------------------------------

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.initTimestamp = typeof performance !== 'undefined' ? performance.now() : 0;
    this.state = 'insert';
    this.skin = 'dos';
    this.fitMode = DEFAULT_FIT_MODE;
    this.phosphorTint = false;
    this.errorMessage = '';
    this.gameTitle = '';
    this.dragHover = false;
    this.folderName = '';
    this.swfList = [];
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.favorites = loadFlashFavorites();
    this.recentKeys = loadRecentGames();
    this.lastFolder = null;
    this.portalTab = 'ALL';
    this.portalSearch = '';
    this.portalSearchActive = false;
    this.portalScrollRow = 0;
    this.pauseSelected = 0;
    this.osdText = '';
    this.osdTimer = 0;
    this.clock = 0;
    this.activeSwfKey = '';
    this.activeSwfName = '';
    this.activeSwfBytes = null;

    if (typeof document !== 'undefined') {
      this.portalRenderer = new PortalRenderer();
      this.ensureCaptureSurfaces(DEFAULT_STAGE_WIDTH, DEFAULT_STAGE_HEIGHT);
    }

    void ctx.audio.unlock('flash-enter');
    this.attachBrowserHooks();

    void loadLastFlashFolderHandle().then((info) => {
      if (this.ctx && info) {
        this.lastFolder = info;
      }
    });

    void loadAllCachedThumbnails().then((map) => {
      if (!this.ctx) return;
      for (const [k, v] of Object.entries(map)) {
        this.thumbnails.set(k, v);
      }
    });

    void ensureRuffleLoaded()
      .then((g) => {
        this.ruffleGlobal = g;
      })
      .catch(() => {
        // Error surfaced cleanly when user launches an SWF without CDN reachability
      });
  }

  public exit(): void {
    this.destroyRuffleInstance();
    this.detachBrowserHooks();
    this.activeSwfBytes = null;
    this.activeSwfKey = '';
    this.portalRenderer = null;
    this.captureCanvas = null;
    this.captureCtx = null;
    this.probeCanvas = null;
    this.probeCtx = null;
    this.ctx = null;
    this.state = 'insert';
  }

  private destroyRuffleInstance(): void {
    if (this.streamHandle) {
      for (const track of this.streamHandle.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.streamHandle = null;
    }
    if (this.captureVideo) {
      try {
        this.captureVideo.pause();
        this.captureVideo.srcObject = null;
        this.captureVideo.remove();
      } catch {
        // ignore
      }
      this.captureVideo = null;
    }
    if (this.rufflePlayer) {
      try {
        this.rufflePlayer.pause?.();
        this.rufflePlayer.remove();
      } catch {
        // ignore
      }
      this.rufflePlayer = null;
    }
    if (this.ruffleHost) {
      try {
        this.ruffleHost.remove();
      } catch {
        // ignore
      }
      this.ruffleHost = null;
    }
    this.ruffleCanvas = null;
    this.captureMethod = 'drawImage';
    this.blankFramesCount = 0;
    this.captureLogged = false;
    this.hasDrawnValidFrame = false;
  }

  private ensureCaptureSurfaces(width: number, height: number): void {
    if (typeof document === 'undefined') return;
    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));

    if (!this.captureCanvas) {
      this.captureCanvas = document.createElement('canvas');
      this.captureCtx = this.captureCanvas.getContext('2d');
    }
    if (this.captureCanvas.width !== w || this.captureCanvas.height !== h) {
      this.captureCanvas.width = w;
      this.captureCanvas.height = h;
    }

    if (!this.probeCanvas) {
      this.probeCanvas = document.createElement('canvas');
      this.probeCanvas.width = 16;
      this.probeCanvas.height = 16;
      this.probeCtx = this.probeCanvas.getContext('2d', { willReadFrequently: true });
    }
  }

  // --------------------------------------------------------------------------
  // SECTION 3: FOLDER, SINGLE FILE & DRAG-AND-DROP HOOKS
  // --------------------------------------------------------------------------

  private attachBrowserHooks(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const single = document.createElement('input');
    single.type = 'file';
    single.accept = '.swf';
    single.className = 'sr-only';
    single.setAttribute('aria-label', 'Select single SWF Flash game');
    single.addEventListener('change', this.handleSingleFilePicked);
    document.body.appendChild(single);
    this.singleFileInput = single;

    const folder = document.createElement('input');
    folder.type = 'file';
    folder.multiple = true;
    folder.setAttribute('webkitdirectory', '');
    folder.setAttribute('directory', '');
    folder.className = 'sr-only';
    folder.setAttribute('aria-label', 'Select SWF folder');
    folder.addEventListener('change', this.handleFolderFallbackPicked);
    document.body.appendChild(folder);
    this.folderInput = folder;

    window.addEventListener('keydown', this.handleWindowKeyDown, true);
    window.addEventListener('keyup', this.handleWindowKeyUp, true);
    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerdown', this.handleWindowPointerDown);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
    window.addEventListener('wheel', this.handleWindowWheel, { passive: true });
    window.addEventListener('click', this.handleWindowClick);
    window.addEventListener('dragover', this.handleDragOver);
    window.addEventListener('dragleave', this.handleDragLeave);
    window.addEventListener('drop', this.handleDrop);
  }

  private detachBrowserHooks(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleWindowKeyDown, true);
      window.removeEventListener('keyup', this.handleWindowKeyUp, true);
      window.removeEventListener('pointermove', this.handleWindowPointerMove);
      window.removeEventListener('pointerdown', this.handleWindowPointerDown);
      window.removeEventListener('pointerup', this.handleWindowPointerUp);
      window.removeEventListener('wheel', this.handleWindowWheel);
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

  private handleSingleFilePicked = (): void => {
    const file = this.singleFileInput?.files?.[0];
    if (this.singleFileInput) this.singleFileInput.value = '';
    if (file) {
      void this.loadSwfFile(file);
    }
  };

  private handleFolderFallbackPicked = (): void => {
    const files = this.folderInput?.files;
    if (files && files.length > 0) {
      const { folderName, entries } = swfEntriesFromFileList(files, MAX_SCAN_DEPTH);
      this.setLibrary(folderName, entries);
    }
    if (this.folderInput) this.folderInput.value = '';
  };

  private handleDragOver = (e: DragEvent): void => {
    if (this.state === 'playing' || this.state === 'paused' || this.state === 'powering_off') {
      return;
    }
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
    if (this.state === 'playing' || this.state === 'paused' || this.state === 'powering_off') {
      return;
    }
    e.preventDefault();
    this.dragHover = false;
    const items = e.dataTransfer?.items;
    const files = e.dataTransfer?.files;
    this.state = 'scanning';

    void scanSwfDataTransferItems(items, files, MAX_SCAN_DEPTH).then((scanned) => {
      if (scanned.isFolderOrMulti) {
        this.setLibrary(scanned.folderName, scanned.entries);
      } else if (scanned.entries.length === 1) {
        void scanned.entries[0].getFile().then((f) => this.loadSwfFile(f));
      } else if (files && files.length === 1) {
        void this.loadSwfFile(files[0]);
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
        this.folderName = handle.name || 'FLASH ARCADE';
        await saveLastFlashFolderHandle(handle);
        this.lastFolder = { name: this.folderName, handle };
        const entries = await scanSwfDirectoryHandle(handle, MAX_SCAN_DEPTH);
        this.setLibrary(this.folderName, entries);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.state = this.swfList.length > 0 ? 'library' : 'insert';
          return;
        }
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
      const granted = await requestFlashDirectoryPermission(stored.handle);
      if (!granted) {
        await this.openFolderPicker();
        return;
      }
      const entries = await scanSwfDirectoryHandle(stored.handle, MAX_SCAN_DEPTH);
      this.setLibrary(stored.name, entries);
    } catch {
      await this.openFolderPicker();
    }
  }

  public setLibrary(folderName: string, entries: readonly SwfEntry[]): void {
    this.folderName = folderName || 'FLASH ARCADE';
    this.errorMessage = '';

    if (entries.length === 0) {
      this.swfList = [];
      this.selectedIndex = 0;
      this.scrollOffset = 0;
      this.portalScrollRow = 0;
      this.state = 'empty';
      this.ctx?.audio.playBlocked();
      return;
    }

    this.swfList = sortSwfEntries(entries, this.favorites);
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.portalScrollRow = 0;
    this.portalTab = 'ALL';
    this.portalSearch = '';
    this.portalSearchActive = false;
    this.state = 'library';
    this.ctx?.audio.playMenuSelect();
  }

  // --------------------------------------------------------------------------
  // SECTION 4: RUFFLE INSTANTIATION, SWF LAUNCH & CAPTURE PIPELINE
  // --------------------------------------------------------------------------

  private getFilteredPortalEntries(): SwfEntry[] {
    return filterPortalEntries(
      this.swfList,
      this.portalTab,
      this.portalSearch,
      this.favorites,
      this.recentKeys
    );
  }

  public async launchEntry(entry: SwfEntry): Promise<boolean> {
    this.state = 'loading';
    this.errorMessage = '';
    try {
      const file = await entry.getFile();
      const buffer = await file.arrayBuffer();
      const ok = await this.loadSwfBuffer(
        buffer,
        entry.displayName || entry.rawFileName,
        entry.key
      );
      if (ok) {
        this.recentKeys = pushRecentGame(this.recentKeys, entry.key);
      }
      return ok;
    } catch (err) {
      this.showError(
        err instanceof Error ? err.message.toUpperCase() : 'FAILED TO READ SWF FILE.',
        this.swfList.length > 0 ? 'library' : 'insert'
      );
      return false;
    }
  }

  public async loadSwfFile(file: File): Promise<boolean> {
    this.state = 'loading';
    this.errorMessage = '';
    try {
      const buffer = await file.arrayBuffer();
      return await this.loadSwfBuffer(buffer, file.name, file.name);
    } catch (err) {
      this.showError(
        err instanceof Error ? err.message.toUpperCase() : 'FAILED TO READ SWF FILE.',
        this.swfList.length > 0 ? 'library' : 'insert'
      );
      return false;
    }
  }

  public async loadSwfBuffer(
    buffer: ArrayBuffer,
    displayName = 'FLASH GAME',
    key = displayName
  ): Promise<boolean> {
    const bytes = new Uint8Array(buffer);
    const check = validateSwfHeader(bytes);
    if (!check.valid) {
      this.showError(
        check.error ?? 'INVALID .SWF FILE.',
        this.swfList.length > 0 ? 'library' : 'insert'
      );
      return false;
    }

    this.destroyRuffleInstance();
    this.activeSwfKey = key;
    this.activeSwfName = displayName.replace(/\.swf$/i, '').slice(0, 32) || 'FLASH GAME';
    this.activeSwfBytes = bytes;
    this.gameTitle = this.activeSwfName;
    this.stageWidth = DEFAULT_STAGE_WIDTH;
    this.stageHeight = DEFAULT_STAGE_HEIGHT;
    this.playElapsed = 0;
    this.thumbnailCapturedForRun = false;

    try {
      const ruffle = this.ruffleGlobal ?? (await ensureRuffleLoaded());
      this.ruffleGlobal = ruffle;

      await this.mountAndLoadPlayer(ruffle, bytes, 'canvas');
      this.state = 'playing';
      this.showOverlay(this.activeSwfName, 2.0);
      this.ctx?.triggerPowerOn?.();
      this.ctx?.audio.playMenuSelect();
      return true;
    } catch (err) {
      // Retry once with WebGL renderer if Canvas2D creation/load rejected
      if (this.ruffleGlobal) {
        try {
          this.destroyRuffleInstance();
          await this.mountAndLoadPlayer(this.ruffleGlobal, bytes, 'webgl');
          this.state = 'playing';
          this.showOverlay(this.activeSwfName, 2.0);
          this.ctx?.triggerPowerOn?.();
          this.ctx?.audio.playMenuSelect();
          return true;
        } catch (webglErr) {
          this.destroyRuffleInstance();
          const msg =
            webglErr instanceof Error
              ? webglErr.message.toUpperCase()
              : 'UNSUPPORTED SWF OR EMULATOR ERROR.';
          this.showError(msg, this.swfList.length > 0 ? 'library' : 'insert');
          return false;
        }
      }

      this.destroyRuffleInstance();
      const msg =
        err instanceof Error ? err.message.toUpperCase() : 'FAILED TO LOAD RUFFLE EMULATOR.';
      this.showError(msg, this.swfList.length > 0 ? 'library' : 'insert');
      return false;
    }
  }

  private async mountAndLoadPlayer(
    ruffle: RuffleGlobal,
    bytes: Uint8Array,
    renderer: 'canvas' | 'webgl'
  ): Promise<void> {
    if (typeof document === 'undefined') {
      throw new Error('Browser DOM required to run Ruffle.');
    }

    const host = document.createElement('div');
    host.style.position = 'fixed';
    host.style.left = '0px';
    host.style.top = '0px';
    host.style.width = `${DEFAULT_STAGE_WIDTH}px`;
    host.style.height = `${DEFAULT_STAGE_HEIGHT}px`;
    host.style.opacity = '0.001';
    host.style.pointerEvents = 'none';
    host.style.zIndex = '-1';
    host.style.overflow = 'hidden';

    const volume = this.ctx?.audio.enabled === false ? 0 : 1;
    const player = createConfiguredRufflePlayer(ruffle, renderer, volume);
    player.style.display = 'block';
    player.style.width = `${DEFAULT_STAGE_WIDTH}px`;
    player.style.height = `${DEFAULT_STAGE_HEIGHT}px`;
    player.tabIndex = -1;

    host.appendChild(player);
    document.body.appendChild(host);

    this.ruffleHost = host;
    this.rufflePlayer = player;
    patchSyntheticPointerCapture(player);
    this.captureMethod = 'drawImage';
    this.blankFramesCount = 0;
    this.captureLogged = false;
    this.hasDrawnValidFrame = false;

    const applyMetadataSize = (): void => {
      const metaW = player.metadata?.width;
      const metaH = player.metadata?.height;
      if (metaW && metaH && metaW > 0 && metaH > 0) {
        this.resizeStage(metaW, metaH);
      }
      this.refreshRuffleInnerCanvas();
    };

    player.addEventListener('loadedmetadata', applyMetadataSize);
    player.addEventListener('loadeddata', applyMetadataSize);

    await player.load({ data: bytes });
    applyMetadataSize();
    this.syncRuffleVolume();
    this.logCaptureMethodOnce();
  }

  private resizeStage(w: number, h: number): void {
    const stageW = Math.max(64, Math.min(2048, Math.round(w)));
    const stageH = Math.max(64, Math.min(2048, Math.round(h)));
    if (stageW === this.stageWidth && stageH === this.stageHeight) return;
    this.stageWidth = stageW;
    this.stageHeight = stageH;
    this.cursorStageX = Math.min(stageW, Math.max(0, this.cursorStageX));
    this.cursorStageY = Math.min(stageH, Math.max(0, this.cursorStageY));

    if (this.ruffleHost) {
      this.ruffleHost.style.width = `${stageW}px`;
      this.ruffleHost.style.height = `${stageH}px`;
    }
    if (this.rufflePlayer) {
      this.rufflePlayer.style.width = `${stageW}px`;
      this.rufflePlayer.style.height = `${stageH}px`;
    }
    this.ensureCaptureSurfaces(stageW, stageH);
  }

  private refreshRuffleInnerCanvas(): HTMLCanvasElement | null {
    if (!this.rufflePlayer) return null;
    const container = this.rufflePlayer.shadowRoot?.getElementById('container');
    if (container) {
      patchSyntheticPointerCapture(container);
    }
    const found =
      (this.rufflePlayer.shadowRoot?.querySelector('canvas') as HTMLCanvasElement | null) ??
      (this.rufflePlayer.querySelector('canvas') as HTMLCanvasElement | null);
    if (found) {
      patchSyntheticPointerCapture(found);
      this.ruffleCanvas = found;
    }
    return this.ruffleCanvas;
  }

  private logCaptureMethodOnce(): void {
    if (this.captureLogged) return;
    this.captureLogged = true;
    console.log(`[FlashPlayer] Capture method active: ${this.captureMethod}`);
  }

  private activateCaptureStreamFallback(canvas: HTMLCanvasElement): void {
    if (this.captureMethod === 'captureStream') return;
    if (typeof (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream !== 'function') {
      return;
    }
    try {
      const stream = (
        canvas as HTMLCanvasElement & { captureStream: (fps?: number) => MediaStream }
      ).captureStream(60);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;
      video.style.position = 'fixed';
      video.style.left = '0px';
      video.style.top = '0px';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0.001';
      video.style.pointerEvents = 'none';
      video.style.zIndex = '-1';
      document.body.appendChild(video);
      void video.play().catch(() => {});

      this.streamHandle = stream;
      this.captureVideo = video;
      this.captureMethod = 'captureStream';
      console.log('[FlashPlayer] Capture method active: captureStream (<video> fallback)');
    } catch {
      // Keep drawImage attempt if stream unavailable
    }
  }

  private probeSourceBlank(source: CanvasImageSource): boolean {
    if (!this.probeCtx || !this.probeCanvas) return false;
    this.probeCtx.clearRect(0, 0, 16, 16);
    try {
      this.probeCtx.drawImage(source, 0, 0, 16, 16);
      const data = this.probeCtx.getImageData(0, 0, 16, 16).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  private captureRuffleFrame(): void {
    const inner = this.refreshRuffleInnerCanvas();
    this.ensureCaptureSurfaces(this.stageWidth, this.stageHeight);
    const ctx = this.captureCtx;
    const outCanvas = this.captureCanvas;
    if (!ctx || !outCanvas) return;

    if (!inner || inner.width === 0 || inner.height === 0) {
      if (!this.hasDrawnValidFrame) {
        ctx.fillStyle = '#080b10';
        ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
        ctx.fillStyle = '#d4e2f7';
        ctx.font = 'bold 14px "Courier New", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('LOADING FLASH STAGE...', outCanvas.width * 0.5, outCanvas.height * 0.5);
      }
      return;
    }

    if (this.captureMethod === 'drawImage') {
      this.logCaptureMethodOnce();
      const blank = this.probeSourceBlank(inner);
      if (blank) {
        this.blankFramesCount++;
        if (this.blankFramesCount >= BLANK_CAPTURE_FALLBACK_FRAMES) {
          this.activateCaptureStreamFallback(inner);
        }
      } else {
        this.blankFramesCount = 0;
        this.hasDrawnValidFrame = true;
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
        ctx.drawImage(inner, 0, 0, outCanvas.width, outCanvas.height);
      }
    } else if (this.captureVideo && this.captureVideo.readyState >= 2) {
      this.hasDrawnValidFrame = true;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
      ctx.drawImage(this.captureVideo, 0, 0, outCanvas.width, outCanvas.height);
    }

    // Draw transient OSD banner (e.g. title, mute, fit/stretch)
    if (this.osdTimer > 0 && this.osdText) {
      const alpha = Math.min(1, this.osdTimer / 0.35);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(10, 14, 22, 0.88)';
      ctx.fillRect(10, 10, Math.min(outCanvas.width - 20, this.osdText.length * 9 + 22), 24);
      ctx.strokeStyle = '#ff8c24';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(10, 10, Math.min(outCanvas.width - 20, this.osdText.length * 9 + 22), 24);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.osdText, 20, 22);
      ctx.restore();
    }

    // Capture small JPEG thumbnail 3s after game starts
    if (
      !this.thumbnailCapturedForRun &&
      this.hasDrawnValidFrame &&
      this.playElapsed >= THUMBNAIL_CAPTURE_DELAY_SEC &&
      this.activeSwfKey
    ) {
      this.thumbnailCapturedForRun = true;
      this.captureAndStoreThumbnail(this.activeSwfKey, outCanvas);
    }

    // Draw crisp custom arrow cursor after thumbnail snapshot so saved thumbs stay clean
    if (this.state === 'playing' && this.cursorVisible) {
      drawCustomArrowCursor(ctx, this.cursorStageX, this.cursorStageY);
    }
  }

  private captureAndStoreThumbnail(key: string, source: HTMLCanvasElement): void {
    try {
      const thumb = document.createElement('canvas');
      thumb.width = THUMBNAIL_WIDTH;
      thumb.height = THUMBNAIL_HEIGHT;
      const tCtx = thumb.getContext('2d');
      if (!tCtx) return;
      tCtx.fillStyle = '#000000';
      tCtx.fillRect(0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
      tCtx.drawImage(source, 0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
      const dataUrl = thumb.toDataURL('image/jpeg', 0.72);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        this.thumbnails.set(key, dataUrl);
        void saveCachedThumbnail(key, dataUrl);
      }
    } catch {
      // Ignore tainted/blocked canvas export
    }
  }

  private syncRuffleVolume(): void {
    if (!this.rufflePlayer) return;
    const enabled = this.ctx?.audio.enabled ?? true;
    try {
      if ('volume' in this.rufflePlayer) {
        this.rufflePlayer.volume = enabled ? 1 : 0;
      }
    } catch {
      // Ignore if Ruffle hasn't finished initializing volume property
    }
  }

  private resetCurrentGame(): void {
    if (!this.activeSwfBytes || !this.ruffleGlobal) return;
    const bytes = this.activeSwfBytes;
    const ruffle = this.ruffleGlobal;
    this.destroyRuffleInstance();
    this.playElapsed = 0;
    this.thumbnailCapturedForRun = false;
    this.state = 'playing';
    void this.mountAndLoadPlayer(ruffle, bytes, 'canvas')
      .then(() => {
        this.showOverlay('GAME RESET', 1.4);
      })
      .catch(() => {
        if (this.ruffleGlobal) {
          this.destroyRuffleInstance();
          void this.mountAndLoadPlayer(this.ruffleGlobal, bytes, 'webgl');
        }
      });
  }

  // --------------------------------------------------------------------------
  // SECTION 5: INPUT HANDLING (DOS LIST, PORTAL UI, SWF STAGE & PAUSE MENU)
  // --------------------------------------------------------------------------

  private handleWindowKeyDown = (e: KeyboardEvent): void => {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;

    if (this.state === 'playing') {
      if (e.code === 'Escape') {
        if (!e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          this.openPauseMenu();
        }
        return;
      }
      if (e.code === 'KeyM') {
        if (!e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          this.toggleAudioMute();
        }
        return;
      }
      if (isFlashGamePreventDefaultCode(e.code)) {
        e.preventDefault();
      }
      const target = this.refreshRuffleInnerCanvas() ?? this.rufflePlayer;
      if (target) {
        forwardKeyboardToRuffle(target, 'keydown', e);
      }
      return;
    }

    if (e.repeat) return;

    if (this.state === 'paused') {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.resumeFromPause();
      }
      return;
    }

    if (this.state === 'help') {
      if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyH') {
        e.preventDefault();
        this.state = this.helpReturnState;
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    if (this.state === 'insert') {
      if (e.code === 'KeyF') {
        e.preventDefault();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
      } else if (e.code === 'KeyO') {
        e.preventDefault();
        this.ctx?.audio.playKeyClick();
        this.singleFileInput?.click();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        this.helpReturnState = 'insert';
        this.state = 'help';
        this.ctx?.audio.playKeyClick();
      } else if (e.code === 'Enter') {
        if (now - this.initTimestamp < 160) return;
        e.preventDefault();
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

    if (this.state === 'empty') {
      if (e.code === 'KeyF' || e.code === 'Enter') {
        e.preventDefault();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
      }
      return;
    }

    if (this.state === 'library') {
      // Portal live search typing mode
      if (this.skin === 'portal' && this.portalSearchActive) {
        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (this.portalSearch.length > 0) {
            this.portalSearch = '';
            this.portalScrollRow = 0;
            this.selectedIndex = 0;
          } else {
            this.portalSearchActive = false;
          }
          this.ctx?.audio.playKeyClick();
          return;
        }
        if (e.code === 'Enter') {
          e.preventDefault();
          this.portalSearchActive = false;
          this.ctx?.audio.playKeyClick();
          return;
        }
        if (e.code === 'Backspace') {
          e.preventDefault();
          this.portalSearch = this.portalSearch.slice(0, -1);
          this.portalScrollRow = 0;
          this.selectedIndex = 0;
          this.ctx?.audio.playKeyClick();
          return;
        }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (this.portalSearch.length < 24) {
            this.portalSearch += e.key;
            this.portalScrollRow = 0;
            this.selectedIndex = 0;
            this.ctx?.audio.playKeyClick();
          }
          return;
        }
      }

      if (e.code === 'KeyF' && !e.shiftKey) {
        e.preventDefault();
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
        return;
      }
      if (e.code === 'KeyS') {
        e.preventDefault();
        this.toggleSkin();
        return;
      }
      if (e.code === 'KeyH') {
        e.preventDefault();
        this.helpReturnState = 'library';
        this.state = 'help';
        this.ctx?.audio.playKeyClick();
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        this.toggleAudioMute();
        return;
      }
      if (this.skin === 'portal' && (e.code === 'Slash' || e.key === '/')) {
        e.preventDefault();
        this.portalSearchActive = true;
        this.ctx?.audio.playKeyClick();
        return;
      }
      if (this.skin === 'portal' && e.code === 'Tab') {
        e.preventDefault();
        const tabs = buildPortalTabs(this.swfList);
        const curIdx = Math.max(0, tabs.indexOf(this.portalTab));
        this.portalTab = tabs[(curIdx + 1) % tabs.length];
        this.selectedIndex = 0;
        this.portalScrollRow = 0;
        this.ctx?.audio.playMenuMove();
      }
    }
  };

  private handleWindowKeyUp = (e: KeyboardEvent): void => {
    if (this.state !== 'playing') return;
    if (e.code === 'Escape' || e.code === 'KeyM') return;
    const target = this.refreshRuffleInnerCanvas() ?? this.rufflePlayer;
    if (target) {
      forwardKeyboardToRuffle(target, 'keyup', e);
    }
  };

  private getMappedStagePointer(
    clientX: number,
    clientY: number,
    targetW: number,
    targetH: number,
    fitMode: DynamicFitMode
  ): { x: number; y: number; inBounds: boolean } | null {
    const uv = this.ctx?.clientToScreenUV?.(clientX, clientY);
    if (!uv) return null;
    const mapped = mapScreenUvToStage(uv.u, uv.v, targetW, targetH, fitMode);
    return { x: mapped.x, y: mapped.y, inBounds: mapped.inBounds };
  }

  private handleWindowPointerMove = (e: PointerEvent): void => {
    if (isSyntheticBridgedEvent(e)) return;
    if (this.state === 'playing') {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        this.stageWidth,
        this.stageHeight,
        this.fitMode
      );
      if (!pt) return;
      this.cursorStageX = pt.x;
      this.cursorStageY = pt.y;
      this.cursorVisible = true;

      const target = this.refreshRuffleInnerCanvas() ?? this.rufflePlayer;
      if (target) {
        dispatchMouseToRuffle(
          target,
          'move',
          pt.x,
          pt.y,
          this.stageWidth,
          this.stageHeight,
          -1,
          this.pointerDown ? 1 : 0
        );
      }
      return;
    }

    if (this.state === 'paused') {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        this.stageWidth,
        this.stageHeight,
        this.fitMode
      );
      if (!pt) return;
      this.cursorStageX = pt.x;
      this.cursorStageY = pt.y;
      const hitIdx = this.hitTestPauseMenu(pt.x, pt.y);
      if (hitIdx >= 0 && hitIdx !== this.pauseSelected) {
        this.pauseSelected = hitIdx;
        this.ctx?.audio.playMenuMove();
      }
      return;
    }

    if (this.state === 'library' && this.skin === 'portal') {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        PORTAL_WIDTH,
        PORTAL_HEIGHT,
        'fit'
      );
      if (!pt) return;
      this.cursorPortalX = pt.x;
      this.cursorPortalY = pt.y;
      this.cursorVisible = true;
    }
  };

  private handleWindowPointerDown = (e: PointerEvent): void => {
    if (isSyntheticBridgedEvent(e)) return;
    if (this.state === 'playing') {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        this.stageWidth,
        this.stageHeight,
        this.fitMode
      );
      if (!pt || !pt.inBounds) return;
      this.pointerDown = true;
      this.cursorStageX = pt.x;
      this.cursorStageY = pt.y;

      const target = this.refreshRuffleInnerCanvas() ?? this.rufflePlayer;
      if (target) {
        dispatchMouseToRuffle(
          target,
          'down',
          pt.x,
          pt.y,
          this.stageWidth,
          this.stageHeight,
          e.button,
          e.buttons || 1
        );
      }
      return;
    }

    if (this.state === 'paused') {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        this.stageWidth,
        this.stageHeight,
        this.fitMode
      );
      if (!pt) return;
      const hitIdx = this.hitTestPauseMenu(pt.x, pt.y);
      if (hitIdx >= 0) {
        this.pauseSelected = hitIdx;
        this.activatePauseOption(hitIdx);
      }
      return;
    }

    if (this.state === 'library' && this.skin === 'portal' && this.portalRenderer) {
      const pt = this.getMappedStagePointer(
        e.clientX,
        e.clientY,
        PORTAL_WIDTH,
        PORTAL_HEIGHT,
        'fit'
      );
      if (!pt) return;
      this.cursorPortalX = pt.x;
      this.cursorPortalY = pt.y;

      const hit = this.portalRenderer.hitTest(pt.x, pt.y);
      this.portalSearchActive = hit?.kind === 'search';
      if (!hit) return;

      if (hit.kind === 'tab') {
        this.portalTab = hit.tab;
        this.selectedIndex = 0;
        this.portalScrollRow = 0;
        this.ctx?.audio.playMenuMove();
      } else if (hit.kind === 'search') {
        this.portalSearchActive = true;
        this.ctx?.audio.playKeyClick();
      } else if (hit.kind === 'skin') {
        this.toggleSkin();
      } else if (hit.kind === 'folder') {
        this.ctx?.audio.playKeyClick();
        void this.openFolderPicker();
      } else if (hit.kind === 'help') {
        this.helpReturnState = 'library';
        this.state = 'help';
        this.ctx?.audio.playKeyClick();
      } else if (hit.kind === 'featured') {
        const entry = this.swfList.find((item) => item.key === hit.entryKey);
        if (entry) void this.launchEntry(entry);
      } else if (hit.kind === 'fav') {
        const filtered = this.getFilteredPortalEntries();
        const entry = filtered[hit.index];
        if (entry) {
          this.toggleFavoriteEntry(entry);
        }
      } else if (hit.kind === 'card') {
        const filtered = this.getFilteredPortalEntries();
        const entry = filtered[hit.index];
        if (entry) {
          this.selectedIndex = hit.index;
          void this.launchEntry(entry);
        }
      }
    }
  };

  private handleWindowPointerUp = (e: PointerEvent): void => {
    if (isSyntheticBridgedEvent(e)) return;
    if (this.state !== 'playing') {
      this.pointerDown = false;
      return;
    }
    this.pointerDown = false;
    const pt = this.getMappedStagePointer(
      e.clientX,
      e.clientY,
      this.stageWidth,
      this.stageHeight,
      this.fitMode
    );
    if (!pt) return;
    this.cursorStageX = pt.x;
    this.cursorStageY = pt.y;

    const target = this.refreshRuffleInnerCanvas() ?? this.rufflePlayer;
    if (target) {
      dispatchMouseToRuffle(
        target,
        'up',
        pt.x,
        pt.y,
        this.stageWidth,
        this.stageHeight,
        e.button,
        0
      );
    }
  };

  private handleWindowWheel = (e: WheelEvent): void => {
    if (this.state !== 'library' || this.skin !== 'portal') return;
    const filtered = this.getFilteredPortalEntries();
    const totalRows = Math.ceil(filtered.length / 3);
    const maxScrollRow = Math.max(0, totalRows - 2);
    if (e.deltaY > 0) {
      this.portalScrollRow = Math.min(maxScrollRow, this.portalScrollRow + 1);
    } else if (e.deltaY < 0) {
      this.portalScrollRow = Math.max(0, this.portalScrollRow - 1);
    }
  };

  private handleWindowClick = (e: MouseEvent): void => {
    if (this.state !== 'insert' && this.state !== 'empty') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input')) return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now - this.initTimestamp < 160) return;
    if (this.state === 'empty') {
      void this.openFolderPicker();
    } else {
      this.singleFileInput?.click();
    }
  };

  private toggleSkin(): void {
    this.skin = this.skin === 'dos' ? 'portal' : 'dos';
    this.portalSearchActive = false;
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.portalScrollRow = 0;
    this.ctx?.audio.playKeyClick();
  }

  private toggleAudioMute(): void {
    const enabled = this.ctx ? this.ctx.audio.toggle() : true;
    this.syncRuffleVolume();
    this.showOverlay(`AUDIO: ${enabled ? 'ON' : 'MUTED'}`, 1.4);
    this.ctx?.audio.playKeyClick();
  }

  private openPauseMenu(): void {
    if (this.state !== 'playing') return;
    this.pauseSelected = 0;
    this.state = 'paused';
    this.pointerDown = false;
    try {
      this.rufflePlayer?.pause?.();
    } catch {
      // ignore
    }
    this.ctx?.audio.playMenuMove();
  }

  private resumeFromPause(): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    try {
      this.rufflePlayer?.play?.();
    } catch {
      // ignore
    }
    this.ctx?.audio.playMenuSelect();
  }

  private returnToLibraryFromGame(): void {
    const hasLibrary = this.swfList.length > 0;
    this.destroyRuffleInstance();

    if (this.ctx?.triggerPowerOff) {
      this.state = 'powering_off';
      this.ctx.triggerPowerOff(() => {
        if (hasLibrary) {
          this.state = 'library';
          this.ctx?.audio.playMenuMove();
        } else {
          this.state = 'insert';
        }
      });
    } else {
      this.state = hasLibrary ? 'library' : 'insert';
    }
  }

  private activatePauseOption(index: number): void {
    const opt = PAUSE_ITEMS[index];
    if (!opt) return;
    if (opt === 'RESUME') {
      this.resumeFromPause();
    } else if (opt === 'RESET GAME') {
      this.resetCurrentGame();
    } else if (opt === 'MUTE') {
      this.toggleAudioMute();
    } else if (opt === 'FIT / STRETCH') {
      this.fitMode = this.fitMode === 'fit' ? 'stretch' : 'fit';
      this.showOverlay(
        this.fitMode === 'fit' ? 'DISPLAY: FIT TO 4:3' : 'DISPLAY: STRETCH TO 4:3',
        1.4
      );
      this.ctx?.audio.playKeyClick();
    } else if (opt === 'BACK TO LIST') {
      this.returnToLibraryFromGame();
    } else if (opt === 'QUIT TO LAUNCHER') {
      this.destroyRuffleInstance();
      this.ctx?.requestExitToLauncher();
    }
  }

  public onEscapePressed(): boolean {
    if (this.state === 'powering_off') return true;
    if (this.state === 'playing') {
      this.openPauseMenu();
      return true;
    }
    if (this.state === 'paused') {
      this.resumeFromPause();
      return true;
    }
    if (this.state === 'help') {
      this.state = this.helpReturnState;
      this.ctx?.audio.playMenuMove();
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
    if (this.state === 'library' && this.skin === 'portal' && this.portalSearchActive) {
      return true;
    }
    return false;
  }

  private showError(msg: string, returnTo: FlashPlayerScreenState): void {
    this.errorMessage = msg;
    this.errorReturnState = returnTo;
    this.state = 'error';
    this.ctx?.audio.playBlocked();
  }

  private dismissError(): void {
    this.errorMessage = '';
    this.state = this.swfList.length > 0 ? this.errorReturnState : 'insert';
    this.ctx?.audio.playMenuMove();
  }

  public showOverlay(text: string, duration = 2.0): void {
    this.osdText = text;
    this.osdTimer = duration;
  }

  private toggleFavoriteEntry(entry: SwfEntry): void {
    if (this.favorites.has(entry.key)) {
      this.favorites.delete(entry.key);
    } else {
      this.favorites.add(entry.key);
    }
    saveFlashFavorites(this.favorites);

    const targetKey = entry.key;
    this.swfList = sortSwfEntries(this.swfList, this.favorites);
    if (this.skin === 'dos') {
      const nextIdx = this.swfList.findIndex((r) => r.key === targetKey);
      this.selectedIndex = nextIdx >= 0 ? nextIdx : 0;
      this.ensureDosSelectionVisible();
    }
    this.ctx?.audio.playKeyClick();
  }

  private ensureDosSelectionVisible(): void {
    if (this.selectedIndex < this.scrollOffset) {
      this.scrollOffset = this.selectedIndex;
    } else if (this.selectedIndex >= this.scrollOffset + VISIBLE_DOS_ROWS) {
      this.scrollOffset = this.selectedIndex - VISIBLE_DOS_ROWS + 1;
    }
    const maxOffset = Math.max(0, this.swfList.length - VISIBLE_DOS_ROWS);
    this.scrollOffset = Math.max(0, Math.min(maxOffset, this.scrollOffset));
  }

  public moveDosSelection(delta: number): void {
    if (this.swfList.length === 0) return;
    if (delta === -1 && this.selectedIndex === 0) {
      this.selectedIndex = this.swfList.length - 1;
    } else if (delta === 1 && this.selectedIndex === this.swfList.length - 1) {
      this.selectedIndex = 0;
    } else {
      this.selectedIndex = Math.max(0, Math.min(this.swfList.length - 1, this.selectedIndex + delta));
    }
    this.ensureDosSelectionVisible();
    this.ctx?.audio.playMenuMove();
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

    if (this.state === 'paused') {
      this.updatePauseInput(input);
      return;
    }

    if (this.state === 'playing') {
      this.playElapsed += dt;
      this.captureRuffleFrame();
      return;
    }

    if (this.state === 'library') {
      if (this.skin === 'portal') {
        this.updatePortalInput(input);
      } else {
        this.updateDosLibraryInput(input, dt);
      }
    }
  }

  private updatePauseInput(input: InputState): void {
    if (input.wasCodeJustPressed('ArrowUp') || input.wasCodeJustPressed('KeyW')) {
      this.pauseSelected = (this.pauseSelected - 1 + PAUSE_ITEMS.length) % PAUSE_ITEMS.length;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowDown') || input.wasCodeJustPressed('KeyS')) {
      this.pauseSelected = (this.pauseSelected + 1) % PAUSE_ITEMS.length;
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
      this.activatePauseOption(this.pauseSelected);
    }
  }

  private updatePortalInput(input: InputState): void {
    if (this.portalSearchActive) return;
    const filtered = this.getFilteredPortalEntries();
    if (filtered.length === 0) return;

    this.selectedIndex = Math.max(0, Math.min(filtered.length - 1, this.selectedIndex));

    if (input.wasCodeJustPressed('ArrowRight')) {
      this.selectedIndex = Math.min(filtered.length - 1, this.selectedIndex + 1);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowLeft')) {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowDown')) {
      this.selectedIndex = Math.min(filtered.length - 1, this.selectedIndex + 3);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('ArrowUp')) {
      this.selectedIndex = Math.max(0, this.selectedIndex - 3);
      this.ctx?.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('Space')) {
      const entry = filtered[this.selectedIndex];
      if (entry) this.toggleFavoriteEntry(entry);
    } else if (input.wasCodeJustPressed('Enter')) {
      const entry = filtered[this.selectedIndex];
      if (entry) void this.launchEntry(entry);
    }

    const row = Math.floor(this.selectedIndex / 3);
    if (row < this.portalScrollRow) {
      this.portalScrollRow = row;
    } else if (row >= this.portalScrollRow + 2) {
      this.portalScrollRow = row - 1;
    }
  }

  private updateDosLibraryInput(input: InputState, dt: number): void {
    const upJust = input.wasCodeJustPressed('ArrowUp');
    const downJust = input.wasCodeJustPressed('ArrowDown');
    const upHeld = input.isCodeHeld('ArrowUp');
    const downHeld = input.isCodeHeld('ArrowDown');

    if (upJust) {
      this.moveDosSelection(-1);
      this.navHoldDir = -1;
      this.navRepeatTimer = 0.32;
      return;
    }
    if (downJust) {
      this.moveDosSelection(1);
      this.navHoldDir = 1;
      this.navRepeatTimer = 0.32;
      return;
    }

    if ((upHeld && this.navHoldDir === -1) || (downHeld && this.navHoldDir === 1)) {
      this.navRepeatTimer -= dt;
      if (this.navRepeatTimer <= 0) {
        this.moveDosSelection(this.navHoldDir);
        this.navRepeatTimer = 0.06;
      }
      return;
    }
    this.navHoldDir = 0;

    if (input.wasCodeJustPressed('PageUp')) {
      this.moveDosSelection(-VISIBLE_DOS_ROWS);
      return;
    }
    if (input.wasCodeJustPressed('PageDown')) {
      this.moveDosSelection(VISIBLE_DOS_ROWS);
      return;
    }
    if (input.wasCodeJustPressed('Home')) {
      if (this.swfList.length > 0) {
        this.selectedIndex = 0;
        this.ensureDosSelectionVisible();
        this.ctx?.audio.playMenuMove();
      }
      return;
    }
    if (input.wasCodeJustPressed('End')) {
      if (this.swfList.length > 0) {
        this.selectedIndex = this.swfList.length - 1;
        this.ensureDosSelectionVisible();
        this.ctx?.audio.playMenuMove();
      }
      return;
    }
    if (input.wasCodeJustPressed('Space')) {
      const entry = this.swfList[this.selectedIndex];
      if (entry) this.toggleFavoriteEntry(entry);
      return;
    }
    if (input.wasCodeJustPressed('Enter')) {
      const entry = this.swfList[this.selectedIndex];
      if (entry) void this.launchEntry(entry);
      return;
    }

    // Type-ahead letter jump (F, S, H, M reserved unless Shift held)
    const shiftHeld = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    for (const code of input.justPressedCodes) {
      if (!shiftHeld && (code === 'KeyF' || code === 'KeyS' || code === 'KeyH' || code === 'KeyM')) {
        continue;
      }
      let ch = '';
      if (/^Key[A-Z]$/.test(code)) {
        ch = code.slice(3);
      } else if (/^Digit[0-9]$/.test(code)) {
        ch = code.slice(5);
      }
      if (ch) {
        const hit = findNextSwfByPrefix(this.swfList, this.selectedIndex, ch);
        if (hit >= 0) {
          this.selectedIndex = hit;
          this.ensureDosSelectionVisible();
          this.ctx?.audio.playKeyClick();
        } else {
          this.ctx?.audio.playBlocked();
        }
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // SECTION 6: RENDERING (DYNAMIC CANVAS, PAUSE OVERLAY, PORTAL & DOS GRID)
  // --------------------------------------------------------------------------

  private getPauseMenuLayout(w: number, h: number): {
    boxX: number;
    boxY: number;
    boxW: number;
    boxH: number;
    itemY0: number;
    rowH: number;
  } {
    const boxW = Math.min(w - 32, 300);
    const rowH = 28;
    const boxH = 54 + PAUSE_ITEMS.length * rowH + 14;
    const boxX = Math.round((w - boxW) * 0.5);
    const boxY = Math.round((h - boxH) * 0.5);
    return { boxX, boxY, boxW, boxH, itemY0: boxY + 46, rowH };
  }

  private hitTestPauseMenu(x: number, y: number): number {
    const layout = this.getPauseMenuLayout(this.stageWidth, this.stageHeight);
    if (x < layout.boxX + 14 || x > layout.boxX + layout.boxW - 14) return -1;
    for (let i = 0; i < PAUSE_ITEMS.length; i++) {
      const ry = layout.itemY0 + i * layout.rowH;
      if (y >= ry && y <= ry + layout.rowH - 4) {
        return i;
      }
    }
    return -1;
  }

  private drawPauseOverlayOnCapture(): void {
    const ctx = this.captureCtx;
    const canvas = this.captureCanvas;
    if (!ctx || !canvas) return;

    const w = canvas.width;
    const h = canvas.height;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 9, 14, 0.72)';
    ctx.fillRect(0, 0, w, h);

    const layout = this.getPauseMenuLayout(w, h);
    ctx.fillStyle = '#131924';
    ctx.fillRect(layout.boxX, layout.boxY, layout.boxW, layout.boxH);
    ctx.strokeStyle = '#ff8c24';
    ctx.lineWidth = 2;
    ctx.strokeRect(layout.boxX, layout.boxY, layout.boxW, layout.boxH);

    ctx.fillStyle = '#ffbe66';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FLASH PAUSED', layout.boxX + layout.boxW * 0.5, layout.boxY + 22);

    const muted = this.ctx?.audio.enabled === false;
    const labels = [
      'RESUME',
      'RESET GAME',
      `MUTE: ${muted ? 'ON' : 'OFF'}`,
      `VIEW: ${this.fitMode === 'fit' ? 'FIT TO 4:3' : 'STRETCH TO 4:3'}`,
      'BACK TO LIST',
      'QUIT TO LAUNCHER',
    ];

    for (let i = 0; i < labels.length; i++) {
      const ry = layout.itemY0 + i * layout.rowH;
      const selected = i === this.pauseSelected;
      if (selected) {
        ctx.fillStyle = '#ff7700';
        ctx.fillRect(layout.boxX + 14, ry, layout.boxW - 28, layout.rowH - 4);
      }
      ctx.fillStyle = selected ? '#0d1118' : '#dde6f5';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        selected ? `► ${labels[i]}` : labels[i],
        layout.boxX + layout.boxW * 0.5,
        ry + (layout.rowH - 4) * 0.5
      );
    }

    drawCustomArrowCursor(ctx, this.cursorStageX, this.cursorStageY);
    ctx.restore();
  }

  public getDynamicCanvas(): DynamicCanvasFrame | null {
    if (this.state === 'playing' || this.state === 'paused' || this.state === 'powering_off') {
      if (!this.captureCanvas) return null;
      if (this.state === 'paused') {
        // Re-capture last inner frame cleanly then paint pause overlay on top
        this.captureRuffleFrame();
        this.drawPauseOverlayOnCapture();
      }
      return {
        canvas: this.captureCanvas,
        width: this.captureCanvas.width,
        height: this.captureCanvas.height,
        fitMode: this.fitMode,
        phosphorTint: this.phosphorTint,
        hideCursor: true,
        scanlineCount: DYNAMIC_SCANLINE_COUNT,
      };
    }

    if (this.state === 'library' && this.skin === 'portal' && this.portalRenderer) {
      const filtered = this.getFilteredPortalEntries();
      const clampedIdx =
        filtered.length > 0 ? Math.max(0, Math.min(filtered.length - 1, this.selectedIndex)) : 0;
      const totalRows = Math.ceil(filtered.length / 3);
      const maxScrollRow = Math.max(0, totalRows - 2);
      this.portalScrollRow = Math.min(maxScrollRow, Math.max(0, this.portalScrollRow));

      this.portalRenderer.render({
        folderName: this.folderName,
        entries: this.swfList,
        filteredEntries: filtered,
        favorites: this.favorites,
        recentKeys: this.recentKeys,
        thumbnails: this.thumbnails,
        tabs: buildPortalTabs(this.swfList),
        activeTab: this.portalTab,
        searchQuery: this.portalSearch,
        searchActive: this.portalSearchActive,
        selectedIndex: clampedIdx,
        scrollRow: this.portalScrollRow,
        cursorX: this.cursorPortalX,
        cursorY: this.cursorPortalY,
        cursorVisible: this.cursorVisible,
        clock: this.clock,
      });

      return {
        canvas: this.portalRenderer.canvas,
        width: PORTAL_WIDTH,
        height: PORTAL_HEIGHT,
        fitMode: 'fit',
        phosphorTint: false,
        hideCursor: true,
        scanlineCount: DYNAMIC_SCANLINE_COUNT,
      };
    }

    return null;
  }

  public render(grid: CharGrid): void {
    grid.clear();

    if (this.state === 'help') {
      this.renderHelpModal(grid);
      return;
    }

    if (this.state === 'library') {
      this.renderDosLibrary(grid);
      return;
    }

    if (this.state === 'error') {
      if (this.swfList.length > 0) {
        this.renderDosLibrary(grid);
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
      title: 'FLASH PLAYER ─ SWF ARCADE DECK',
      titleColor: 'bright',
    });

    grid.textCentered(3, '╔═╗ ╦   ╔═╗ ╔══ ╦ ╦   ╔═╗ ╦   ╔═╗ ╦ ╦ ╔═╗ ╦═╗', 'bright');
    grid.textCentered(4, '╠═╝ ║   ╠═╣ ╚═╗ ╠═╣   ╠═╝ ║   ╠═╣ ╚╦╝ ║╣  ╠╦╝', 'bright');
    grid.textCentered(5, '╩   ╩═╝ ╩ ╩ ══╝ ╩ ╩   ╩   ╩═╝ ╩ ╩  ╩  ╚═╝ ╩╚═', 'normal');

    const promptColor = this.dragHover ? 'inverseBright' : 'normal';
    grid.box(5, 7, 70, 7, { color: promptColor });

    if (this.state === 'scanning') {
      grid.textCentered(10, 'SCANNING FOLDER FOR .SWF FLASH GAMES...', 'bright');
    } else if (this.state === 'loading') {
      grid.textCentered(10, 'BOOTING RUFFLE WASM & LOADING SWF...', 'bright');
    } else if (this.dragHover) {
      grid.textCentered(10, 'DROP SWF FOLDER OR .SWF FILE HERE TO PLAY', 'inverseBright');
    } else if (this.lastFolder) {
      grid.textCentered(9, 'INSERT .SWF GAME OR REOPEN SAVED FLASH ARCADE FOLDER', 'bright');
      const lastLine = `LAST FOLDER: ${this.lastFolder.name.slice(0, 26)}  [Enter] to reopen`;
      grid.textCentered(10, lastLine, 'inverseBright');
      grid.textCentered(
        12,
        '[F] Open SWF folder   [O] Open single .swf file   or Drag & Drop',
        'normal'
      );
    } else {
      grid.textCentered(9, 'INSERT DISKETTE: press Enter or drag a .swf file here', 'bright');
      grid.text(68, 9, blinkOn ? '█' : ' ', 'bright');
      grid.textCentered(
        11,
        '[F] Open SWF folder (depth 4)   [O] Open single .swf   or Drag & Drop',
        'normal'
      );
    }

    grid.textCentered(15, '100% LOCAL BROWSER PLAYBACK — FILES NEVER LEAVE YOUR PC', 'dim');
    grid.textCentered(16, 'GAME SAVES (LSO) STAY IN BROWSER STORAGE (CLEARING DATA ERASES SAVES)', 'dim');

    grid.text(10, 18, 'CONTROLS : MOUSE + ARROWS / WASD / SPACE / LETTERS', 'normal');
    grid.text(10, 19, 'SYSTEM   : [ESC] PAUSE MENU   [M] MUTE   [H] HELP / COMPAT', 'normal');
    grid.text(10, 21, '[ESC] RETURN TO DOS LAUNCHER', 'dim');
  }

  private renderDosLibrary(grid: CharGrid): void {
    const favCount = this.swfList.reduce((acc, r) => acc + (this.favorites.has(r.key) ? 1 : 0), 0);
    const lastPlayedKey = this.recentKeys[0] ?? '';
    const barFlicker = Math.sin(this.clock * 43.0) > 0.92 ? 'inverse' : 'inverseBright';

    grid.box(1, 0, 78, 25, {
      color: 'normal',
      double: true,
      title: 'FLASH ARCADE',
      titleColor: 'bright',
    });

    grid.text(3, 2, `FOLDER: ${this.folderName.slice(0, 32)}`, 'bright');
    const countsTxt = `SWF:${String(this.swfList.length).padStart(4, ' ')}  FAV:${String(favCount).padStart(3, ' ')}`;
    grid.text(55, 2, countsTxt, 'normal');
    grid.text(2, 3, '─'.repeat(76), 'dim');

    // Scrollbar along x = 76 for rows 4..17
    const maxOffset = Math.max(1, this.swfList.length - VISIBLE_DOS_ROWS);
    const thumbRow =
      this.swfList.length <= VISIBLE_DOS_ROWS
        ? 4
        : 4 + Math.round((this.scrollOffset / maxOffset) * (VISIBLE_DOS_ROWS - 1));

    for (let r = 0; r < VISIBLE_DOS_ROWS; r++) {
      const idx = this.scrollOffset + r;
      const rowY = 4 + r;
      if (this.swfList.length > VISIBLE_DOS_ROWS) {
        grid.put(76, rowY, rowY === thumbRow ? '█' : '│', rowY === thumbRow ? 'bright' : 'dim');
      }
      if (idx >= this.swfList.length) continue;

      const entry = this.swfList[idx];
      const isSelected = idx === this.selectedIndex;
      const isFav = this.favorites.has(entry.key);
      const isLast = entry.key === lastPlayedKey;
      const star = isFav ? '★' : ' ';
      const lastTag = isLast ? ' [LAST]' : '       ';
      const kbStr = formatSizeKb(entry.sizeBytes).padStart(8, ' ');
      const titleStr = entry.displayName.slice(0, 48).padEnd(48, ' ');
      const rowLine = `${star} ${titleStr}${lastTag} ${kbStr}`;

      if (isSelected) {
        grid.fill(4, rowY, 70, 1, ' ', barFlicker);
        grid.put(3, rowY, '►', 'bright');
        grid.text(5, rowY, rowLine.slice(0, 68), barFlicker);
      } else {
        grid.text(5, rowY, rowLine.slice(0, 68), isFav ? 'bright' : isLast ? 'accent' : 'normal');
      }
    }

    grid.text(2, 18, '─'.repeat(76), 'dim');
    const selected = this.swfList[this.selectedIndex];
    if (selected) {
      grid.text(3, 19, `FILE: ${selected.rawFileName.slice(0, 52)}`, 'dim');
    }
    const posStr = `${this.selectedIndex + 1}/${this.swfList.length}`;
    grid.text(77 - posStr.length, 19, posStr, 'bright');

    grid.text(3, 20, 'NOTE: GAME SAVES (LSO) ARE STORED IN BROWSER DATA (CLEARING DATA ERASES)', 'dim');
    grid.text(3, 21, '[UP/DN] MOVE [PGUP/DN] [HOME/END] [A-Z] JUMP [SPACE] ★ FAV  [H] HELP', 'normal');
    grid.text(3, 22, '[ENTER] PLAY SWF   [S] PORTAL SKIN   [F] OPEN FOLDER   [ESC] LAUNCHER', 'bright');
  }

  private renderEmptyFolder(grid: CharGrid): void {
    grid.box(2, 1, 76, 23, {
      color: 'normal',
      double: true,
      title: 'FLASH ARCADE ─ EMPTY FOLDER',
      titleColor: 'bright',
    });

    grid.box(8, 7, 64, 9, { color: 'bright' });
    grid.textCentered(9, 'NO .SWF FILES FOUND IN THIS FOLDER', 'bright');
    grid.textCentered(11, `FOLDER: ${this.folderName.slice(0, 48)}`, 'normal');
    grid.textCentered(13, 'DROP A FOLDER CONTAINING .SWF FILES OR PICK ANOTHER.', 'dim');
    grid.textCentered(19, '[F] OR [ENTER] OPEN ANOTHER FOLDER      [ESC] BACK', 'bright');
  }

  private renderHelpModal(grid: CharGrid): void {
    grid.box(4, 2, 72, 21, {
      color: 'bright',
      double: true,
      title: 'FLASH PLAYER ─ HELP & COMPATIBILITY',
      titleColor: 'bright',
    });
    grid.text(7, 5, 'EMULATOR : RUFFLE WEBASSEMBLY (LOCAL OFFLINE MODE)', 'bright');
    grid.text(7, 7, 'COMPAT   : AS1 / AS2 GAMES RUN BEST. AS3 GAMES MAY NOT ALL WORK.', 'normal');
    grid.text(7, 9, 'SAVES    : FLASH LOCAL SHARED OBJECTS (SOL) ARE SAVED IN THIS', 'normal');
    grid.text(7, 10, '           BROWSER ONLY. CLEARING BROWSER SITE DATA ERASES SAVES.', 'dim');
    grid.text(7, 12, 'SKINS    : PRESS [S] ON GAME LIST TO SWITCH DOS / 2000s PORTAL UI.', 'normal');
    grid.text(7, 14, 'IN-GAME  : [ESC] PAUSE MENU (RESUME / RESET / MUTE / FIT-STRETCH)', 'normal');
    grid.text(7, 15, '           [M] MUTE AUDIO   MOUSE & KEYBOARD FORWARDED TO STAGE.', 'normal');
    grid.text(7, 17, 'THUMBNAIL: CAPTURED AUTOMATICALLY 3 SECONDS AFTER LAUNCHING A GAME.', 'dim');
    grid.textCentered(20, '[ENTER] OR [ESC] CLOSE HELP', 'inverseBright');
  }

  private renderErrorModal(grid: CharGrid): void {
    grid.box(8, 8, 64, 8, {
      color: 'bright',
      title: 'FLASH LOAD ERROR',
      titleColor: 'bright',
    });
    for (let y = 9; y <= 14; y++) {
      grid.fill(9, y, 62, 1, ' ', 'normal');
    }
    grid.textCentered(10, (this.errorMessage || 'SWF LOAD FAILED.').slice(0, 58), 'inverseBright');
    grid.textCentered(12, 'NOTE: AS3 GAMES MAY NOT ALL WORK IN RUFFLE.', 'dim');
    const prompt =
      this.swfList.length > 0
        ? '[ENTER] OR [ESC] RETURN TO GAME LIST'
        : '[ENTER] OR [ESC] RETURN TO DECK';
    grid.textCentered(14, prompt, 'bright');
  }
}
