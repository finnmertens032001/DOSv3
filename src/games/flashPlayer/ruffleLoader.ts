import { RUFFLE_CDN_URLS, RUFFLE_PUBLIC_PATH } from './constants';

/**
 * ============================================================================
 * FLASH PLAYER — RUFFLE CDN LOADER & SANDBOXED CONFIG
 * Loads @ruffle-rs/ruffle pinned to an exact version from CDN and configures
 * offline local-only playback (no splash, no context menu, networking denied).
 * ============================================================================
 */

export type RuffleRendererOption = 'canvas' | 'webgl' | 'wgpu-webgl' | 'webgpu';

export interface RuffleConfig {
  publicPath?: string;
  autoplay?: 'on' | 'off' | 'auto';
  unmuteOverlay?: 'visible' | 'hidden';
  splashScreen?: boolean;
  contextMenu?: 'on' | 'rightClickOnly' | 'off';
  warnOnUnsupportedContent?: boolean;
  allowNetworking?: 'all' | 'internal' | 'none';
  openUrlMode?: 'allow' | 'confirm' | 'deny';
  allowScriptAccess?: boolean;
  showSwfDownload?: boolean;
  preferredRenderer?: RuffleRendererOption;
  volume?: number;
}

export interface RuffleMetadata {
  width?: number;
  height?: number;
  frameRate?: number;
  numFrames?: number;
  swfVersion?: number;
  isActionScript3?: boolean;
  backgroundColor?: string | null;
}

export interface RufflePlayerElement extends HTMLElement {
  config?: RuffleConfig;
  volume?: number;
  readonly metadata?: RuffleMetadata | null;
  load(options: { data: Uint8Array | ArrayBuffer }): Promise<void>;
  pause?(): void;
  play?(): void;
}

export interface RuffleNewestApi {
  config?: RuffleConfig;
  createPlayer(): RufflePlayerElement;
}

export interface RuffleGlobal {
  newest(): RuffleNewestApi;
  config?: RuffleConfig;
}

export function buildRuffleConfig(
  preferredRenderer: RuffleRendererOption = 'canvas',
  volume = 1
): RuffleConfig {
  return {
    publicPath: RUFFLE_PUBLIC_PATH,
    autoplay: 'on',
    unmuteOverlay: 'hidden',
    splashScreen: false,
    contextMenu: 'off',
    warnOnUnsupportedContent: false,
    allowNetworking: 'none',
    openUrlMode: 'deny',
    allowScriptAccess: false,
    showSwfDownload: false,
    preferredRenderer,
    volume,
  };
}

let loadPromise: Promise<RuffleGlobal> | null = null;

export function getLoadedRuffle(): RuffleGlobal | null {
  const g = (globalThis as unknown as { RufflePlayer?: RuffleGlobal }).RufflePlayer;
  if (g && typeof g.newest === 'function') {
    return g;
  }
  return null;
}

function injectScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`Failed to load Ruffle script from ${url}`));
    };
    document.head.appendChild(script);
  });
}

export function ensureRuffleLoaded(): Promise<RuffleGlobal> {
  const existing = getLoadedRuffle();
  if (existing) {
    existing.config = buildRuffleConfig('canvas');
    return Promise.resolve(existing);
  }

  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    if (typeof document === 'undefined') {
      throw new Error('Ruffle emulator requires a browser document.');
    }

    // Seed global config before script executes so Ruffle picks up publicPath immediately
    const win = globalThis as unknown as { RufflePlayer?: { config?: RuffleConfig } };
    win.RufflePlayer = win.RufflePlayer ?? {};
    win.RufflePlayer.config = buildRuffleConfig('canvas');

    const existingScript = document.querySelector('script[src*="ruffle.js"]') as HTMLScriptElement | null;
    if (existingScript) {
      const start = Date.now();
      while (Date.now() - start < 10000) {
        const loaded = getLoadedRuffle();
        if (loaded) {
          loaded.config = buildRuffleConfig('canvas');
          return loaded;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    }

    let lastErr: Error | null = null;
    for (const url of RUFFLE_CDN_URLS) {
      try {
        await injectScript(url);
        const loaded = getLoadedRuffle();
        if (loaded) {
          loaded.config = buildRuffleConfig('canvas');
          return loaded;
        }
        lastErr = new Error('Ruffle script loaded but window.RufflePlayer.newest was missing.');
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }

    loadPromise = null;
    throw lastErr ?? new Error('Unable to load Ruffle emulator from CDN.');
  })();

  return loadPromise;
}

export function createConfiguredRufflePlayer(
  ruffle: RuffleGlobal,
  preferredRenderer: RuffleRendererOption = 'canvas',
  volume = 1
): RufflePlayerElement {
  const newest = ruffle.newest();
  const cfg = buildRuffleConfig(preferredRenderer, volume);
  newest.config = cfg;
  const player = newest.createPlayer();
  player.config = cfg;
  if (typeof player.volume === 'number') {
    player.volume = volume;
  }
  return player;
}
