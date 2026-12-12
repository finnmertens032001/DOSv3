import * as THREE from 'three';
import { CRT_CONFIG, type PhosphorMode } from '../config';
import type { DynamicCanvasFrame, FramebufferFrame } from '../engine/gameInterface';
import type { CharGrid } from '../engine/grid';
import { createCrtBezel, SCREEN_HEIGHT, SCREEN_WIDTH } from './crtBezel';
import {
  createCrtScreen,
  type CrtOsdRenderInput,
  type CrtPowerRenderState,
} from './crtScreen';
import type { ComputedAgingUniforms } from './agingUniforms';
import {
  createBezelProceduralMaps,
  renderGridToCanvas,
  ScreenLightSampler,
} from './crtTextures';

/**
 * LAYER 1: CRT SHELL ORCHESTRATOR
 * Owns the Three.js WebGLRenderer, fixed front camera (with subtle breathing),
 * 640x400 offscreen canvas + framebuffer + dynamic canvas textures, curved CRT screen,
 * power-on / power-off collapse animations, and screen-lit plastic bezel.
 */

export interface CrtFrameOutput {
  grid: CharGrid;
  framebuffer: FramebufferFrame | null;
  dynamicCanvas?: DynamicCanvasFrame | null;
  osd?: CrtOsdRenderInput | null;
  aging?: ComputedAgingUniforms | null;
}

export interface CrtShellOptions {
  mountElement: HTMLElement;
  phosphorMode: PhosphorMode;
  skipPowerOn?: boolean;
  onFrame: (dt: number) => CrtFrameOutput;
  onContextLost?: () => void;
}

function detectSoftwareGl(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export class CrtShell {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;

  private gameCanvas: HTMLCanvasElement;
  private gameCtx: CanvasRenderingContext2D;
  private lightSampler: ScreenLightSampler;
  private bezelMaps: ReturnType<typeof createBezelProceduralMaps>;
  private bezel: ReturnType<typeof createCrtBezel>;
  private screen: ReturnType<typeof createCrtScreen>;

  private crtGroup: THREE.Group;
  private phosphorMode: PhosphorMode;
  private onFrame: (dt: number) => CrtFrameOutput;

  private frameId = 0;
  private disposed = false;
  private lastTime = performance.now();
  private elapsed = 0;

  private powerMode: 'on' | 'powering_on' | 'powering_off' = 'powering_on';
  private powerTimer = 0;
  private powerOffCallback: (() => void) | null = null;
  private powerOffDurationScale = 1.0;

  private mountElement: HTMLElement;
  private resizeObserver: ResizeObserver | null = null;
  private baseCameraZ = 9.2;
  private currentCameraZoom = 1.0;
  private cameraPanX = 0;
  private cameraPanY = 0;

  constructor(opts: CrtShellOptions) {
    this.mountElement = opts.mountElement;
    this.phosphorMode = opts.phosphorMode;
    this.onFrame = opts.onFrame;
    if (opts.skipPowerOn) {
      this.powerMode = 'on';
      this.powerTimer = CRT_CONFIG.powerOnDuration;
    }

    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setClearColor(0x000000, 1);

    opts.mountElement.appendChild(this.renderer.domElement);

    // Pure black void outside the bezel; NO scene lights (only the CRT screen lights the bezel)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    // Narrow-FOV front view for subtle real depth with zero perspective drama
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.1, 40);
    this.camera.position.set(0, 0, this.baseCameraZ);
    this.camera.lookAt(0, 0, 0);

    // Offscreen 640x400 2D game canvas
    this.gameCanvas = document.createElement('canvas');
    this.gameCanvas.width = CRT_CONFIG.canvasWidth;
    this.gameCanvas.height = CRT_CONFIG.canvasHeight;
    this.gameCtx = this.gameCanvas.getContext('2d')!;

    this.lightSampler = new ScreenLightSampler();
    this.bezelMaps = createBezelProceduralMaps();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.bezelMaps.albedoMap.anisotropy = maxAniso;
    this.bezelMaps.roughnessMap.anisotropy = maxAniso;
    this.bezelMaps.bumpMap.anisotropy = maxAniso;

    this.bezel = createCrtBezel(this.bezelMaps, this.lightSampler.texture);
    this.screen = createCrtScreen(this.gameCanvas);

    this.crtGroup = new THREE.Group();
    this.crtGroup.add(this.screen.mesh);
    this.crtGroup.add(this.bezel.mesh);
    this.scene.add(this.crtGroup);

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.mountElement);
    }
    window.addEventListener('mousemove', this.handleZoomPanMouseMove);

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      opts.onContextLost?.();
    });

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastTime = performance.now();
    this.tick();
  }

  public setPhosphorMode(mode: PhosphorMode): void {
    this.phosphorMode = mode;
  }

  public getPhosphorMode(): PhosphorMode {
    return this.phosphorMode;
  }

  public getAvgBrightness(): number {
    return this.lightSampler.avgBrightness;
  }

  public triggerPowerOn(): void {
    this.powerOffCallback = null;
    this.powerMode = 'powering_on';
    this.powerTimer = 0;
  }

  public triggerPowerOff(onComplete: () => void): void {
    if (this.powerMode === 'powering_off') return;
    this.powerMode = 'powering_off';
    this.powerTimer = 0;
    this.powerOffCallback = onComplete;
  }

  private computePowerState(dt: number): CrtPowerRenderState {
    if (this.powerMode === 'powering_on') {
      this.powerTimer = Math.min(CRT_CONFIG.powerOnDuration, this.powerTimer + dt);
      const p =
        CRT_CONFIG.powerOnDuration <= 0 ? 1 : this.powerTimer / CRT_CONFIG.powerOnDuration;
      if (p >= 1) {
        this.powerMode = 'on';
      }
      const ease = p * p * (3 - 2 * p);
      return {
        apertureX: 0.52,
        apertureY: 0.006 + 0.514 * Math.pow(ease, 1.35),
        beamGlow: 1 - Math.min(1, Math.max(0, (ease - 0.35) / 0.5)),
        tubeLit: ease,
      };
    }

    if (this.powerMode === 'powering_off') {
      this.powerTimer += dt;
      const baseDur = Math.max(0.1, CRT_CONFIG.powerOffDuration);
      const scale = Math.max(1.0, this.powerOffDurationScale);
      const dur = baseDur * scale;
      const p = Math.min(1, this.powerTimer / dur);

      if (p >= 1) {
        const cb = this.powerOffCallback;
        this.powerOffCallback = null;
        this.powerMode = 'powering_on';
        this.powerTimer = 0;
        cb?.();
        return {
          apertureX: 0.52,
          apertureY: 0.006,
          beamGlow: 0.8,
          tubeLit: 0.0,
        };
      }

      // Collapse timeline: on aged tubes, the center dot lingers longer after collapse
      const collapseEnd = 1.0 / scale;
      const lineEnd = collapseEnd * 0.52;

      // Phase 1: vertical collapses to a horizontal line
      if (p < lineEnd) {
        const t = p / lineEnd;
        const ease = t * t;
        return {
          apertureX: 0.52,
          apertureY: 0.52 * (1 - ease) + 0.007 * ease,
          beamGlow: ease,
          tubeLit: 1 - ease * 0.65,
        };
      }

      // Phase 2: horizontal line shrinks to a center dot
      if (p < collapseEnd) {
        const t = (p - lineEnd) / Math.max(0.001, collapseEnd - lineEnd);
        const ease = t * t;
        return {
          apertureX: 0.52 * (1 - ease) + 0.006 * ease,
          apertureY: 0.007,
          beamGlow: 1 - t * 0.55,
          tubeLit: 0.35 * (1 - t),
        };
      }

      // Phase 3 (aged tubes only): center phosphor dot lingers and slowly fades
      const lingerT = (p - collapseEnd) / Math.max(0.001, 1.0 - collapseEnd);
      return {
        apertureX: 0.006,
        apertureY: 0.006,
        beamGlow: 0.45 * Math.pow(1 - lingerT, 1.4),
        tubeLit: 0.0,
      };
    }

    return {
      apertureX: 0.52,
      apertureY: 0.52,
      beamGlow: 0,
      tubeLit: 1,
    };
  }

  private handleZoomPanMouseMove = (e: MouseEvent): void => {
    if (this.currentCameraZoom <= 1.02 || !e.altKey) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, -((e.clientY - rect.top) / rect.height) * 2 + 1));
    const maxPanX = SCREEN_WIDTH * 0.48 * (1 - 1 / this.currentCameraZoom);
    const maxPanY = SCREEN_HEIGHT * 0.48 * (1 - 1 / this.currentCameraZoom);
    this.cameraPanX = nx * maxPanX;
    this.cameraPanY = ny * maxPanY;
  };

  private handleResize = (): void => {
    const w = Math.max(1, this.mountElement.clientWidth || window.innerWidth);
    const h = Math.max(1, this.mountElement.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, true);

    const totalW = SCREEN_WIDTH + CRT_CONFIG.bezelThickness * 2 + 0.14;
    const totalH =
      SCREEN_HEIGHT + CRT_CONFIG.bezelThickness * 2 + CRT_CONFIG.bezelChinExtra + 0.14;

    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalfV = Math.tan(vFovRad * 0.5);
    const tanHalfH = tanHalfV * this.camera.aspect;

    const distForH = (totalH * 0.5) / (tanHalfV * 0.97);
    const distForW = (totalW * 0.5) / (tanHalfH * 0.97);
    this.baseCameraZ = Math.max(distForH, distForW);
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = (): void => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private rayOrigin = new THREE.Vector3();
  private rayDir = new THREE.Vector3();

  public clientToScreenUV(clientX: number, clientY: number): { u: number; v: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.camera.updateMatrixWorld();
    this.rayOrigin.copy(this.camera.position);
    this.rayDir.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(this.rayOrigin).normalize();

    if (Math.abs(this.rayDir.z) < 1e-5) return null;
    const t = (-0.08 - this.rayOrigin.z) / this.rayDir.z;
    const wx = this.rayOrigin.x + this.rayDir.x * t;
    const wy = this.rayOrigin.y + this.rayDir.y * t;

    const u = Math.max(0, Math.min(1, wx / SCREEN_WIDTH + 0.5));
    const v = Math.max(0, Math.min(1, 0.5 - wy / SCREEN_HEIGHT));
    return { u, v };
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.08);
    this.elapsed += dt;

    const powerState = this.computePowerState(dt);

    // Step Layer 2/3 game & render to DynamicCanvas, Framebuffer, or CharGrid
    const {
      grid,
      framebuffer,
      dynamicCanvas = null,
      osd = null,
      aging = null,
    } = this.onFrame(dt);
    grid.decayFlash(dt);

    if (aging) {
      this.powerOffDurationScale = aging.powerOffDurationScale;
    } else {
      this.powerOffDurationScale = 1.0;
    }

    const desiredCursor = dynamicCanvas?.hideCursor ? 'none' : '';
    if (this.renderer.domElement.style.cursor !== desiredCursor) {
      this.renderer.domElement.style.cursor = desiredCursor;
    }

    const fbFlash = framebuffer?.flash ? Math.max(0, Math.min(1, framebuffer.flash)) : 0;
    const dynFlash = dynamicCanvas?.flash ? Math.max(0, Math.min(1, dynamicCanvas.flash)) : 0;

    if (dynamicCanvas && dynamicCanvas.width > 0 && dynamicCanvas.height > 0) {
      this.lightSampler.update(dynamicCanvas.canvas, dt);
    } else if (framebuffer) {
      this.lightSampler.updateFromPixels(
        framebuffer.data,
        framebuffer.width,
        framebuffer.height,
        dt,
        framebuffer.phosphorTint ? this.phosphorMode : null,
        fbFlash
      );
    } else {
      renderGridToCanvas(this.gameCtx, grid, this.phosphorMode);
      this.lightSampler.update(this.gameCanvas, dt);
    }

    // Update CRT screen shader + persistence + burn-in + OSD + aging uniforms
    const activeFlash = dynamicCanvas
      ? dynFlash
      : framebuffer
        ? fbFlash
        : grid.flashIntensity;
    this.screen.updateTexture(
      this.renderer,
      dt,
      this.elapsed,
      powerState,
      this.phosphorMode,
      activeFlash,
      framebuffer,
      dynamicCanvas,
      osd,
      aging,
      this.lightSampler.avgBrightness
    );

    // Feed real-time screen light & subtle material aging to plastic bezel (the ONLY light source)
    const bezelUniforms = this.bezel.material.uniforms;
    bezelUniforms.uAvgBrightness.value = this.lightSampler.avgBrightness;
    bezelUniforms.uDominantColor.value.copy(this.lightSampler.dominantColor);
    bezelUniforms.uPowerOn.value = Math.min(1, powerState.tubeLit * 1.4);
    bezelUniforms.uBezelYellowing.value = aging ? aging.bezelYellowing : 0.0;
    bezelUniforms.uAmbientGlowScale.value = aging ? aging.ambientGlowScale : 1.0;

    // Very subtle front-camera breathing/sway (a few pixels at most), scaled by OSD CRT Zoom
    const cameraZoom = Math.max(0.5, osd?.params?.cameraZoom ?? 1.0);
    this.currentCameraZoom = cameraZoom;
    if (cameraZoom <= 1.02) {
      this.cameraPanX = 0;
      this.cameraPanY = 0;
    } else {
      const maxPanX = SCREEN_WIDTH * 0.48 * (1 - 1 / cameraZoom);
      const maxPanY = SCREEN_HEIGHT * 0.48 * (1 - 1 / cameraZoom);
      this.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, this.cameraPanX));
      this.cameraPanY = Math.max(-maxPanY, Math.min(maxPanY, this.cameraPanY));
    }

    const sway = CRT_CONFIG.cameraSwayAmount / Math.max(1, cameraZoom);
    const spd = CRT_CONFIG.cameraSwaySpeed;
    const lookChinY =
      -CRT_CONFIG.bezelChinExtra * 0.14 * Math.max(0, 1 - (cameraZoom - 1) * 1.6);

    this.camera.position.x = this.cameraPanX + Math.sin(this.elapsed * spd) * sway;
    this.camera.position.y = this.cameraPanY + Math.cos(this.elapsed * spd * 0.77) * sway * 0.7;
    this.camera.position.z =
      this.baseCameraZ / cameraZoom + Math.sin(this.elapsed * spd * 0.5) * sway * 1.5;
    this.camera.lookAt(this.cameraPanX, this.cameraPanY + lookChinY, 0);

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('mousemove', this.handleZoomPanMouseMove);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.screen.dispose();
    this.bezel.dispose();
    this.bezelMaps.dispose();
    this.lightSampler.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
