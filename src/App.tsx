import { useEffect, useRef, useState } from 'react';
import { CRT_CONFIG, type PhosphorMode } from './config';
import {
  createAgingSimulationState,
  evaluateAgingUniforms,
  loadSystemSettings,
  saveSystemSettings,
  stepAgingSimulation,
  triggerDegaussState,
  triggerModeResyncState,
  triggerWarmupState,
  type DosSystemSettings,
} from './crt/agingUniforms';
import { computeOsdShaderParams, CrtOsdController } from './crt/crtOsd';
import { CrtShell } from './crt/crtShell';
import { DosSystemOptionsWindow } from './crt/dosSystemOptions';
import { RetroAudio } from './engine/audio';
import { CharGrid } from './engine/grid';
import { InputManager } from './engine/input';
import { DosLauncher, type ShellMode } from './engine/launcher';
import { TextModeManager } from './engine/textMode';
import { CryptOfEchoesGame } from './games/cryptOfEchoes/game';
import { CryptOfEchoes2Game } from './games/cryptOfEchoes2/game';
import { NesPlayerGame } from './games/nesPlayer/game';
import { UniverseSim1989Game } from './games/universeSim1989/game';
import { Chess3dGame } from './games/chess3d/game';
import { FlashPlayerGame } from './games/flashPlayer/game';
import { AsciiAquariumGame } from './games/asciiAquarium/game';
import { LastSectorGame } from './games/lastSector/game';
import { AsciiGalaxyGame } from './games/asciiGalaxy/game';
import { presentToCanvas } from './games/asciiGalaxy/cellRenderer';
import { CryptOfEchoes3Game } from './games/cryptOfEchoes3/game';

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
    const isStandalone = params.get('standalone') === '1';
    const isAutostart =
      autoParam === '1' ||
      autoParam === 'universe' ||
      autoParam === 'chess3d' ||
      autoParam === 'flash' ||
      autoParam === 'aquarium' ||
      autoParam === 'lastsector' ||
      autoParam === 'asciigalaxy' ||
      autoParam === 'crypt3';

    let currentPhosphor: PhosphorMode = CRT_CONFIG.defaultPhosphor;
    let systemSettings: DosSystemSettings = loadSystemSettings();
    const agingState = createAgingSimulationState(systemSettings.age);

    const grid = new CharGrid(CRT_CONFIG.gridCols, CRT_CONFIG.gridRows);
    const audio = new RetroAudio();
    audio.setMuted(!systemSettings.soundEnabled);
    audio.initOnStartup();
    const detachAudioUnlock = audio.attachUnlockListeners();

    const input = new InputManager();

    const cryptGame = new CryptOfEchoesGame();
    const crypt2Game = new CryptOfEchoes2Game();
    const nesGame = new NesPlayerGame();
    const universeGame = new UniverseSim1989Game();
    const chessGame = new Chess3dGame();
    const flashGame = new FlashPlayerGame();
    const aquariumGame = new AsciiAquariumGame();
    const lastSectorGame = new LastSectorGame();
    const asciiGalaxyGame = new AsciiGalaxyGame();
    const crypt3Game = new CryptOfEchoes3Game();
    const games = [
      cryptGame,
      crypt2Game,
      nesGame,
      universeGame,
      chessGame,
      flashGame,
      aquariumGame,
      lastSectorGame,
      asciiGalaxyGame,
      crypt3Game,
    ];

    if (isStandalone) {
      const canvas = document.createElement('canvas');
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.style.imageRendering = 'pixelated';
      container.innerHTML = '';
      container.appendChild(canvas);

      const cellW = 8;
      const cellH = 16;
      const updateGridSize = () => {
        const w = Math.max(640, container.clientWidth || Math.floor(window.innerHeight * (4 / 3)));
        const h = Math.max(480, container.clientHeight || window.innerHeight);
        const cols = Math.max(80, Math.floor(w / cellW));
        const rows = Math.max(30, Math.floor(h / cellH));
        asciiGalaxyGame.setViewportGridSize(cols, rows);
      };

      asciiGalaxyGame.init({
        audio,
        requestExitToLauncher: () => {},
      });
      asciiGalaxyGame.setStandaloneCanvas(canvas);
      updateGridSize();
      window.addEventListener('resize', updateGridSize);
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateGridSize) : null;
      ro?.observe(container);
      input.attach();

      let rafId = 0;
      let prevTs = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(0.1, Math.max(0.001, (now - prevTs) / 1000));
        prevTs = now;
        const frameInput = input.consumeFrame();
        asciiGalaxyGame.update(frameInput, dt);
        asciiGalaxyGame.render(grid);
        presentToCanvas(asciiGalaxyGame.cellBuffer, canvas, cellW, cellH);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);

      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', updateGridSize);
        ro?.disconnect();
        detachAudioUnlock();
        input.detach();
        asciiGalaxyGame.exit();
        audio.dispose();
      };
    }

    const textModeManager = new TextModeManager(() => {
      triggerModeResyncState(agingState);
      audio.playModeRelayClick();
    });

    let shell: CrtShell | null = null;
    let launcher: DosLauncher;

    const setPhosphorModeDirect = (next: PhosphorMode): void => {
      currentPhosphor = next;
      shell?.setPhosphorMode(currentPhosphor);
      setPhosphor(currentPhosphor);
      document.body.dataset.phosphor = currentPhosphor;
    };

    const togglePhosphor = (): void => {
      setPhosphorModeDirect(currentPhosphor === 'green' ? 'amber' : 'green');
    };
    togglePhosphorRef.current = togglePhosphor;

    const dosOptions = new DosSystemOptionsWindow({
      getSettings: () => systemSettings,
      applyLiveSettings: (s) => {
        systemSettings = { ...s };
        audio.setMuted(!s.soundEnabled);
        agingState.age = s.age;
      },
      saveAndClose: (s) => {
        systemSettings = { ...s };
        audio.setMuted(!s.soundEnabled);
        agingState.age = s.age;
        saveSystemSettings(systemSettings);
        triggerModeResyncState(agingState);
        audio.playModeRelayClick();
      },
      cancelAndClose: (restored, restoredPhosphor) => {
        systemSettings = { ...restored };
        audio.setMuted(!restored.soundEnabled);
        agingState.age = restored.age;
        if (restoredPhosphor !== currentPhosphor) {
          setPhosphorModeDirect(restoredPhosphor);
        }
        triggerModeResyncState(agingState);
        audio.playModeRelayClick();
      },
      getPhosphorMode: () => currentPhosphor,
      setPhosphorMode: (mode) => setPhosphorModeDirect(mode),
      onBlip: () => {
        if (systemSettings.keyClickEnabled) {
          audio.playOsdBlip();
        }
      },
    });

    const isCurrentMode640x480 = (): boolean => {
      if (dosOptions.isOpen) return false;
      if (launcher?.mode !== 'game' || !launcher.activeGame) return false;
      const dyn = launcher.activeGame.getDynamicCanvas?.();
      if (dyn && dyn.height >= 480) return true;
      const fb = launcher.activeGame.getFramebuffer?.();
      if (fb && fb.height >= 480) return true;
      return false;
    };

    const osd = new CrtOsdController({
      onDegauss: () => {
        triggerDegaussState(agingState);
        audio.playDegaussThunk();
      },
      onOpenDosOptions: () => {
        triggerModeResyncState(agingState);
        audio.playModeRelayClick();
        dosOptions.open();
      },
      onBlip: () => audio.playOsdBlip(),
    });

    const syncDataset = (mode: ShellMode, gameId?: string | null): void => {
      const ds = document.body.dataset;
      ds.phosphor = currentPhosphor;
      ds.mode = mode;
      ds.age = String(Math.round(systemSettings.age * 100));
      ds.osd = osd.isOpen ? 'open' : 'closed';
      ds.dosOptions = dosOptions.isOpen ? 'open' : 'closed';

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
        } else if (activeId === 'crypt2') {
          ds.floor = String(crypt2Game.core.currentFloor);
          ds.phase = crypt2Game.core.screen;
          ds.state =
            crypt2Game.core.screen === 'deathScreen'
              ? 'gameover'
              : crypt2Game.core.screen === 'title'
                ? 'title'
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
        } else if (activeId === 'aquarium') {
          ds.floor = String(aquariumGame.core.save.fish.length);
          ds.phase = aquariumGame.core.screen;
          ds.state = aquariumGame.core.screen === 'setup' ? 'title' : 'playing';
        } else if (activeId === 'lastsector') {
          ds.floor = lastSectorGame.save.currentScene;
          ds.phase = lastSectorGame.screen;
          ds.state = lastSectorGame.screen === 'playing' ? 'playing' : 'title';
        } else if (activeId === 'asciigalaxy') {
          ds.floor = asciiGalaxyGame.getScaleLevel();
          ds.phase = asciiGalaxyGame.modal;
          ds.state = 'playing';
        } else if (activeId === 'crypt3') {
          ds.floor = crypt3Game.buffer.mode.id;
          ds.phase = crypt3Game.screen;
          ds.state =
            crypt3Game.screen === 'title' || crypt3Game.screen === 'create' || crypt3Game.screen === 'preview'
              ? 'title'
              : 'playing';
        }
      }
    };

    launcher = new DosLauncher(
      games,
      audio,
      {
        onPhosphorToggle: togglePhosphor,
        getPhosphorMode: () => currentPhosphor,
        onModeChange: (mode, gameId) => syncDataset(mode, gameId),
        triggerPowerOn: () => {
          triggerWarmupState(agingState);
          shell?.triggerPowerOn();
        },
        triggerPowerOff: (onComplete) => shell?.triggerPowerOff(onComplete),
        clientToScreenUV: (x, y) => shell?.clientToScreenUV(x, y) ?? null,
        onOsdToggle: () => {
          osd.toggle();
          if (osd.isOpen) {
            osd.renderPixels(isCurrentMode640x480());
          }
          syncDataset(launcher.mode, launcher.activeGame?.id ?? null);
        },
        getSystemSettings: () => systemSettings,
        requestTextMode: (cols, rows, fontKey) =>
          textModeManager.requestTextMode(cols, rows, fontKey).mode,
      },
      autoParam === '1'
    );

    if (autoParam === 'universe') {
      launcher.selectedIndex = games.indexOf(universeGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'chess3d') {
      launcher.selectedIndex = games.indexOf(chessGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'flash') {
      launcher.selectedIndex = games.indexOf(flashGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'crypt2') {
      launcher.selectedIndex = games.indexOf(crypt2Game);
      launcher.launchSelected(true);
    } else if (autoParam === 'aquarium') {
      launcher.selectedIndex = games.indexOf(aquariumGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'lastsector') {
      launcher.selectedIndex = games.indexOf(lastSectorGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'asciigalaxy') {
      launcher.selectedIndex = games.indexOf(asciiGalaxyGame);
      launcher.launchSelected(true);
    } else if (autoParam === 'crypt3') {
      launcher.selectedIndex = games.indexOf(crypt3Game);
      launcher.launchSelected(true);
    }

    syncDataset(launcher.mode, launcher.activeGame?.id ?? null);

    const handleGlobalKey = (e: KeyboardEvent): void => {
      if (e.code === 'F2' && launcher.mode !== 'standby' && launcher.activeGame?.id !== 'asciigalaxy') {
        e.preventDefault();
        togglePhosphor();
        if (systemSettings.keyClickEnabled) {
          audio.playKeyClick();
        }
      }
    };

    const handleStandbyWakePointer = (e: Event): void => {
      if (launcher.mode !== 'standby') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button')) return;
      launcher.powerOnFromStandby();
    };

    const handleDosMouseMove = (e: MouseEvent): void => {
      if (!dosOptions.isOpen || osd.isOpen) return;
      const uv = shell?.clientToScreenUV(e.clientX, e.clientY);
      if (uv) dosOptions.handlePointerMove(uv.u, uv.v);
    };

    const handleDosMouseClick = (e: MouseEvent): void => {
      if (!dosOptions.isOpen || osd.isOpen) return;
      const uv = shell?.clientToScreenUV(e.clientX, e.clientY);
      if (uv) dosOptions.handlePointerClick(uv.u, uv.v);
    };

    window.addEventListener('keydown', handleGlobalKey);
    window.addEventListener('click', handleStandbyWakePointer);
    window.addEventListener('touchstart', handleStandbyWakePointer, { passive: true });
    container.addEventListener('mousemove', handleDosMouseMove);
    container.addEventListener('click', handleDosMouseClick);

    input.attach();

    let lastFloor = '';
    let lastPhase = '';
    let lastOsdOpen = false;
    let lastDosOpen = false;
    let lastAgePct = -1;
    let simElapsed = 0;

    try {
      shell = new CrtShell({
        mountElement: container,
        phosphorMode: currentPhosphor,
        // Standby screen shows immediately on dark CRT; tube power-on expands when waking into boot
        skipPowerOn: true,
        onContextLost: () => setWebglError(true),
        onFrame: (dt: number) => {
          simElapsed += dt;
          const frameInput = input.consumeFrame();

          // Step aging curves, degauss decay, mode resync, warmup, and rare edge sparks
          const { sparkFired } = stepAgingSimulation(agingState, systemSettings.age, dt);
          if (sparkFired && launcher.mode !== 'standby') {
            audio.playStaticCrackle();
          }

          // Input priority: Standby -> OSD -> DOS System Options -> Launcher / Active Game
          if (launcher.mode === 'standby') {
            launcher.update(frameInput, dt);
          } else if (osd.isOpen) {
            osd.update(frameInput, dt, isCurrentMode640x480());
          } else if (dosOptions.isOpen) {
            if (frameInput.has('toggleOsd')) {
              osd.open();
              osd.renderPixels(false);
            } else {
              dosOptions.update(frameInput, dt);
            }
          } else {
            launcher.update(frameInput, dt);
          }

          const dosFb = dosOptions.isOpen ? dosOptions.getFramebuffer() : null;
          const dynamicCanvas = dosFb
            ? null
            : (launcher.activeGame?.getDynamicCanvas?.() ?? null);
          const framebuffer = dosFb
            ? dosFb
            : dynamicCanvas
              ? null
              : (launcher.activeGame?.getFramebuffer?.() ?? null);
          if (!framebuffer && !dynamicCanvas) {
            launcher.render(grid);
          }

          if (osd.isOpen && osd.dirty) {
            osd.renderPixels(isCurrentMode640x480());
          }

          const avgBright = shell?.getAvgBrightness() ?? 0;
          const aging = evaluateAgingUniforms(agingState, simElapsed, avgBright);
          audio.updateFlybackHum(aging.flybackAudioLevel, launcher.mode !== 'standby');

          const agePct = Math.round(systemSettings.age * 100);
          if (
            osd.isOpen !== lastOsdOpen ||
            dosOptions.isOpen !== lastDosOpen ||
            agePct !== lastAgePct
          ) {
            lastOsdOpen = osd.isOpen;
            lastDosOpen = dosOptions.isOpen;
            lastAgePct = agePct;
            syncDataset(launcher.mode, launcher.activeGame?.id ?? null);
          }

          if (launcher.mode === 'game') {
            const active = launcher.activeGame;
            const fStr =
              active?.id === 'crypt'
                ? String(cryptGame.core.floor)
                : active?.id === 'crypt2'
                  ? String(crypt2Game.core.currentFloor)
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
                            : active?.id === 'aquarium'
                              ? String(aquariumGame.core.save.fish.length)
                              : active?.id === 'lastsector'
                                ? lastSectorGame.save.currentScene
                                : active?.id === 'asciigalaxy'
                                  ? asciiGalaxyGame.getScaleLevel()
                                  : active?.id === 'crypt3'
                                    ? crypt3Game.buffer.mode.id
                                    : '';
            const pStr =
              active?.id === 'crypt'
                ? cryptGame.core.phase
                : active?.id === 'crypt2'
                  ? crypt2Game.core.screen
                  : active?.id === 'nes'
                    ? nesGame.state
                    : active?.id === 'universe'
                      ? universeGame.uiMode
                      : active?.id === 'chess3d'
                        ? chessGame.phase
                        : active?.id === 'flash'
                          ? flashGame.state
                          : active?.id === 'aquarium'
                            ? aquariumGame.core.screen
                            : active?.id === 'lastsector'
                              ? lastSectorGame.screen
                              : active?.id === 'asciigalaxy'
                                ? asciiGalaxyGame.modal
                                : active?.id === 'crypt3'
                                  ? crypt3Game.screen
                                  : '';
            if (fStr !== lastFloor || pStr !== lastPhase) {
              lastFloor = fStr;
              lastPhase = pStr;
              syncDataset('game');
            }
          }

          const wasDirty = osd.gpuDirty;
          osd.gpuDirty = false;

          return {
            grid,
            framebuffer,
            dynamicCanvas,
            osd: {
              visible: osd.isOpen,
              pixels: osd.pixels,
              canvas: osd.scaledCanvas,
              dirty: wasDirty,
              params: computeOsdShaderParams(osd.settings),
            },
            aging,
          };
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
      container.removeEventListener('mousemove', handleDosMouseMove);
      container.removeEventListener('click', handleDosMouseClick);
      detachAudioUnlock();
      input.detach();
      launcher.activeGame?.exit();
      shell?.dispose();
      audio.dispose();
    };
  }, []);

  return (
    <main className="relative w-screen h-screen bg-black overflow-hidden flex items-center justify-center">
      <div
        ref={mountRef}
        data-testid="crt-viewport"
        className="relative bg-black overflow-hidden"
        style={{
          width: 'min(100vw, calc(100vh * 4 / 3))',
          height: 'min(100vh, calc(100vw * 3 / 4))',
        }}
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
