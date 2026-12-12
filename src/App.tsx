import { useEffect, useRef, useState } from 'react';
import { CRT_CONFIG, type PhosphorMode } from './config';
import { CrtShell } from './crt/crtShell';
import { RetroAudio } from './engine/audio';
import { CharGrid } from './engine/grid';
import { InputManager } from './engine/input';
import { DosLauncher, type ShellMode } from './engine/launcher';
import { CryptOfEchoesGame } from './games/cryptOfEchoes/game';
import { NesPlayerGame } from './games/nesPlayer/game';
import { UniverseSim1989Game } from './games/universeSim1989/game';
import { Chess3dGame } from './games/chess3d/game';
import { FlashPlayerGame } from './games/flashPlayer/game';
import { DeepDigGame } from './games/deepDig/game';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);
  const [phosphor, setPhosphor] = useState<PhosphorMode>(CRT_CONFIG.defaultPhosphor);
  const togglePhosphorRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const params = new URLSearchParams(window.location.search);
    const autoParam = params.get('autostart');
    const isAutostart =
      autoParam === '1' ||
      autoParam === 'universe' ||
      autoParam === 'chess3d' ||
      autoParam === 'flash' ||
      autoParam === 'deepdig';

    let currentPhosphor: PhosphorMode = CRT_CONFIG.defaultPhosphor;
    const grid = new CharGrid(CRT_CONFIG.gridCols, CRT_CONFIG.gridRows);
    const audio = new RetroAudio();
    audio.initOnStartup();
    const detachAudioUnlock = audio.attachUnlockListeners();

    const input = new InputManager();

    const cryptGame = new CryptOfEchoesGame();
    const nesGame = new NesPlayerGame();
    const universeGame = new UniverseSim1989Game();
    const chessGame = new Chess3dGame();
    const flashGame = new FlashPlayerGame();
    const deepDigGame = new DeepDigGame();
    const games = [cryptGame, nesGame, universeGame, chessGame, flashGame, deepDigGame];

    let shell: CrtShell | null = null;
    let launcher: DosLauncher;

    const syncDataset = (mode: ShellMode, gameId?: string | null): void => {
      const ds = document.body.dataset;
      ds.phosphor = currentPhosphor;
      ds.mode = mode;

      if (mode === 'standby' || mode === 'boot' || mode === 'launcher') {
        ds.state = mode === 'standby' ? 'standby' : 'title';
        ds.game = '';
        ds.floor = '';
        ds.phase = '';
      } else if (mode === 'game') {
        const activeId = gameId ?? launcher?.activeGame?.id ?? '';
        ds.game = activeId;
        if (activeId === 'crypt') {
          ds.floor = String(cryptGame.core.floor);
          ds.phase = cryptGame.core.phase;
          ds.state =
            cryptGame.core.phase === 'gameover' || cryptGame.core.phase === 'victory'
              ? 'gameover'
              : 'playing';
        } else if (activeId === 'nes') {
          ds.floor = nesGame.state === 'library' ? String(nesGame.romList.length) : '';
          ds.phase = nesGame.state;
          ds.state = nesGame.state === 'playing' ? 'playing' : 'title';
        } else if (activeId === 'universe') {
          ds.floor = universeGame.currentSystem.summary.name;
          ds.phase = universeGame.uiMode;
          ds.state = 'playing';
        } else if (activeId === 'chess3d') {
          ds.floor = String(Math.ceil(chessGame.moveHistory.length / 2));
          ds.phase = chessGame.phase;
          ds.state =
            chessGame.phase === 'gameover'
              ? 'gameover'
              : chessGame.phase === 'title'
                ? 'title'
                : 'playing';
        } else if (activeId === 'flash') {
          ds.floor = flashGame.state === 'library' ? String(flashGame.swfList.length) : '';
          ds.phase = flashGame.state;
          ds.state = flashGame.state === 'playing' ? 'playing' : 'title';
        } else if (activeId === 'deepdig') {
          const dSim = deepDigGame.sim;
          ds.floor = dSim ? `D${Math.floor(dSim.worldTimeSec / 720) + 1}` : 'TITLE';
          ds.phase = deepDigGame.getScreenPhase();
          ds.state = deepDigGame.getDatasetState();
        }
      }
    };

    const togglePhosphor = (): void => {
      currentPhosphor = currentPhosphor === 'green' ? 'amber' : 'green';
      shell?.setPhosphorMode(currentPhosphor);
      setPhosphor(currentPhosphor);
      document.body.dataset.phosphor = currentPhosphor;
    };
    togglePhosphorRef.current = togglePhosphor;

    launcher = new DosLauncher(
      games,
      audio,
      {
        onPhosphorToggle: togglePhosphor,
        getPhosphorMode: () => currentPhosphor,
        onModeChange: (mode, gameId) => syncDataset(mode, gameId),
        triggerPowerOn: () => shell?.triggerPowerOn(),
        triggerPowerOff: (onComplete) => shell?.triggerPowerOff(onComplete),
        clientToScreenUV: (x, y) => shell?.clientToScreenUV(x, y) ?? null,
      },
      autoParam === '1'
    );

    if (autoParam === 'universe') {
      launcher.selectedIndex = 2;
      launcher.launchSelected(true);
    } else if (autoParam === 'chess3d') {
      launcher.selectedIndex = 3;
      launcher.launchSelected(true);
    } else if (autoParam === 'flash') {
      launcher.selectedIndex = 4;
      launcher.launchSelected(true);
    } else if (autoParam === 'deepdig') {
      launcher.selectedIndex = 5;
      launcher.launchSelected(true);
    }

    syncDataset(launcher.mode, launcher.activeGame?.id ?? null);

    const handleGlobalKey = (e: KeyboardEvent): void => {
      if (e.code === 'F2' && launcher.mode !== 'standby') {
        e.preventDefault();
        togglePhosphor();
        audio.playKeyClick();
      }
    };

    const handleStandbyWakePointer = (e: Event): void => {
      if (launcher.mode !== 'standby') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button')) return;
      launcher.powerOnFromStandby();
    };

    window.addEventListener('keydown', handleGlobalKey);
    window.addEventListener('click', handleStandbyWakePointer);
    window.addEventListener('touchstart', handleStandbyWakePointer, { passive: true });

    input.attach();

    let lastFloor = '';
    let lastPhase = '';

    try {
      shell = new CrtShell({
        mountElement: container,
        phosphorMode: currentPhosphor,
        // Standby screen shows immediately on dark CRT; tube power-on expands when waking into boot
        skipPowerOn: true,
        onContextLost: () => setWebglError(true),
        onFrame: (dt: number) => {
          const frameInput = input.consumeFrame();
          launcher.update(frameInput, dt);

          const dynamicCanvas = launcher.activeGame?.getDynamicCanvas?.() ?? null;
          const framebuffer = dynamicCanvas ? null : (launcher.activeGame?.getFramebuffer?.() ?? null);
          if (!framebuffer && !dynamicCanvas) {
            launcher.render(grid);
          }

          if (launcher.mode === 'game') {
            const active = launcher.activeGame;
            const fStr =
              active?.id === 'crypt'
                ? String(cryptGame.core.floor)
                : active?.id === 'nes'
                  ? nesGame.state === 'library'
                    ? String(nesGame.romList.length)
                    : ''
                  : active?.id === 'universe'
                    ? universeGame.currentSystem.summary.name
                    : active?.id === 'chess3d'
                      ? String(Math.ceil(chessGame.moveHistory.length / 2))
                      : active?.id === 'flash'
                        ? flashGame.state === 'library'
                          ? String(flashGame.swfList.length)
                          : ''
                        : active?.id === 'deepdig'
                          ? deepDigGame.sim
                            ? `D${Math.floor(deepDigGame.sim.worldTimeSec / 720) + 1}`
                            : 'TITLE'
                          : '';
            const pStr =
              active?.id === 'crypt'
                ? cryptGame.core.phase
                : active?.id === 'nes'
                  ? nesGame.state
                  : active?.id === 'universe'
                    ? universeGame.uiMode
                    : active?.id === 'chess3d'
                      ? chessGame.phase
                      : active?.id === 'flash'
                        ? flashGame.state
                        : active?.id === 'deepdig'
                          ? deepDigGame.getScreenPhase()
                          : '';
            if (fStr !== lastFloor || pStr !== lastPhase) {
              lastFloor = fStr;
              lastPhase = pStr;
              syncDataset('game');
            }
          }
          return { grid, framebuffer, dynamicCanvas };
        },
      });
      if (isAutostart) {
        syncDataset(launcher.mode, launcher.activeGame?.id ?? null);
      }
    } catch {
      setWebglError(true);
    }

    return () => {
      window.removeEventListener('keydown', handleGlobalKey);
      window.removeEventListener('click', handleStandbyWakePointer);
      window.removeEventListener('touchstart', handleStandbyWakePointer);
      detachAudioUnlock();
      input.detach();
      launcher.activeGame?.exit();
      shell?.dispose();
      audio.dispose();
    };
  }, []);

  return (
    <main className="relative w-screen h-screen bg-black overflow-hidden">
      <div
        ref={mountRef}
        data-testid="crt-viewport"
        className="w-full h-full"
        aria-label="CRT Monitor Display"
      />
      <button
        type="button"
        onClick={() => togglePhosphorRef.current?.()}
        className="sr-only focus:not-sr-only focus:fixed focus:bottom-3 focus:right-3 focus:z-20 focus:bg-neutral-900 focus:text-neutral-100 focus:px-3 focus:py-1.5 focus:text-xs"
      >
        Switch Phosphor ({phosphor === 'green' ? 'Green' : 'Amber'})
      </button>
      {webglError && (
        <div className="fixed inset-0 flex items-center justify-center bg-black text-emerald-400 font-mono text-sm p-6 text-center">
          WebGL CRT renderer unavailable in this browser context.
        </div>
      )}
    </main>
  );
}
