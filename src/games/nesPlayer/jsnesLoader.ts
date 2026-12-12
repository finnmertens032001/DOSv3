/**
 * Loader and type bindings for jsnes@3.1.0 loaded from jsDelivr CDN.
 */

export const JSNES_CDN_URL = 'https://cdn.jsdelivr.net/npm/jsnes@3.1.0/dist/jsnes.min.js';

export interface JsnesNesInstance {
  loadROM(data: Uint8Array | ArrayBuffer | string): void;
  frame(): void;
  reset(): void;
  buttonDown(controller: number, button: number): void;
  buttonUp(controller: number, button: number): void;
}

export interface JsnesGlobal {
  NES: new (opts: {
    onFrame: (frameBuffer: Int32Array | Uint32Array) => void;
    onAudioSample?: ((left: number, right: number) => void) | null;
    onStatusUpdate?: (msg: string) => void;
    emulateSound?: boolean;
    sampleRate?: number;
  }) => JsnesNesInstance;
  Controller: {
    BUTTON_A: number;
    BUTTON_B: number;
    BUTTON_SELECT: number;
    BUTTON_START: number;
    BUTTON_UP: number;
    BUTTON_DOWN: number;
    BUTTON_LEFT: number;
    BUTTON_RIGHT: number;
  };
}

let loadPromise: Promise<JsnesGlobal> | null = null;

export function getLoadedJsnes(): JsnesGlobal | null {
  const g = (globalThis as unknown as { jsnes?: JsnesGlobal }).jsnes;
  return g && typeof g.NES === 'function' ? g : null;
}

export function ensureJsnesLoaded(): Promise<JsnesGlobal> {
  const existing = getLoadedJsnes();
  if (existing) return Promise.resolve(existing);

  if (loadPromise) return loadPromise;

  loadPromise = new Promise<JsnesGlobal>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('jsnes requires a browser document to load from CDN.'));
      return;
    }

    // Check if deferred script tag from index.html is already present
    const existingScript = document.querySelector(`script[src*="jsnes"]`) as HTMLScriptElement | null;
    if (existingScript) {
      const start = Date.now();
      const poll = (): void => {
        const loaded = getLoadedJsnes();
        if (loaded) {
          resolve(loaded);
          return;
        }
        if (Date.now() - start > 8000) {
          loadPromise = null;
          reject(new Error('Timed out loading jsnes from CDN.'));
          return;
        }
        setTimeout(poll, 40);
      };
      existingScript.addEventListener('error', () => {
        loadPromise = null;
        reject(new Error('Failed to load jsnes from CDN.'));
      });
      poll();
      return;
    }

    const script = document.createElement('script');
    script.src = JSNES_CDN_URL;
    script.async = true;
    script.onload = () => {
      const loaded = getLoadedJsnes();
      if (loaded) {
        resolve(loaded);
      } else {
        loadPromise = null;
        reject(new Error('jsnes script loaded but global jsnes.NES was not found.'));
      }
    };
    script.onerror = () => {
      loadPromise = null;
      reject(new Error('Failed to load jsnes from jsDelivr CDN.'));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}
