import * as THREE from 'three';
import { CRT_CONFIG, PHOSPHOR_PALETTES, type PhosphorMode } from '../config';
import type { DynamicCanvasFrame, DynamicFitMode, FramebufferFrame } from '../engine/gameInterface';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from './crtBezel';
import { createGlassWearMap, type ComputedAgingUniforms } from './agingUniforms';
import { OSD_BUF_HEIGHT, OSD_BUF_WIDTH, type OsdShaderParams } from './crtOsd';

/**
 * LAYER 1: CRT SCREEN GLASS, PERSISTENCE, BURN-IN, OSD & AGING SHADER
 * Supports 640x400 character-grid canvas mode, fixed-size RGBA framebuffer
 * mode (e.g. 256x240 NES / 320x200 VGA / 720x400 VGA text), and dynamic canvas mode,
 * plus crisp microcontroller OSD overlay, offscreen phosphor burn-in accumulation,
 * OSD geometry/color controls, and realistic 35-year CRT aging.
 */

export function computeContentBounds(
  srcWidth: number,
  srcHeight: number,
  fitMode: DynamicFitMode
): [number, number, number, number] {
  if (fitMode === 'stretch' || srcWidth <= 0 || srcHeight <= 0) {
    return [0, 0, 1, 1];
  }
  const crtAspect = SCREEN_WIDTH / SCREEN_HEIGHT;
  const srcAspect = srcWidth / srcHeight;
  if (Math.abs(srcAspect - crtAspect) < 1e-4) {
    return [0, 0, 1, 1];
  }
  if (srcAspect > crtAspect) {
    const hFrac = crtAspect / srcAspect;
    const pad = (1 - hFrac) * 0.5;
    return [0, pad, 1, 1 - pad];
  }
  const wFrac = srcAspect / crtAspect;
  const pad = (1 - wFrac) * 0.5;
  return [pad, 0, 1 - pad, 1];
}

export interface CrtPowerRenderState {
  apertureX: number; // 0.004 .. 0.52
  apertureY: number; // 0.004 .. 0.52
  beamGlow: number; // Horizontal line / dot glow intensity 0..1
  tubeLit: number; // Overall tube glow 0..1
}

export interface CrtOsdRenderInput {
  visible: boolean;
  pixels: Uint8Array;
  canvas?: HTMLCanvasElement | null;
  dirty: boolean;
  params: OsdShaderParams;
}

export interface CrtScreenObject {
  mesh: THREE.Mesh;
  updateTexture: (
    renderer: THREE.WebGLRenderer,
    dt: number,
    elapsed: number,
    power: CrtPowerRenderState,
    phosphorMode: PhosphorMode,
    flashIntensity: number,
    framebuffer: FramebufferFrame | null,
    dynamicCanvas?: DynamicCanvasFrame | null,
    osd?: CrtOsdRenderInput | null,
    aging?: ComputedAgingUniforms | null,
    avgBrightness?: number
  ) => void;
  dispose: () => void;
}

export function createCrtScreen(
  sourceCanvas: HTMLCanvasElement,
  lightMap?: THREE.Texture
): CrtScreenObject {
  let fallbackLightMap: THREE.DataTexture | null = null;
  let activeLightMap = lightMap;
  if (!activeLightMap) {
    fallbackLightMap = new THREE.DataTexture(
      new Uint8Array([0, 0, 0, 255]),
      1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    fallbackLightMap.needsUpdate = true;
    activeLightMap = fallbackLightMap;
  }

  // 1. Source 640x400 CanvasTexture (grid mode) with LINEAR filtering
  const rawTexture = new THREE.CanvasTexture(sourceCanvas);
  rawTexture.minFilter = THREE.LinearFilter;
  rawTexture.magFilter = THREE.LinearFilter;
  rawTexture.wrapS = THREE.ClampToEdgeWrapping;
  rawTexture.wrapT = THREE.ClampToEdgeWrapping;
  rawTexture.generateMipmaps = false;
  rawTexture.colorSpace = THREE.NoColorSpace;

  // 2. Dedicated DataTexture (framebuffer mode)
  let fbWidth = CRT_CONFIG.framebufferWidth;
  let fbHeight = CRT_CONFIG.framebufferHeight;
  let fbBytes = new Uint8Array(fbWidth * fbHeight * 4);
  const makeFbTexture = (bytes: Uint8Array, w: number, h: number): THREE.DataTexture => {
    const tex = new THREE.DataTexture(bytes, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.flipY = true;
    tex.needsUpdate = true;
    return tex;
  };
  let fbTexture = makeFbTexture(fbBytes, fbWidth, fbHeight);

  // 2c. Dedicated crisp texture for monitor OSD (NearestFilter, no mipmaps, no anisotropy)
  const osdBytes = new Uint8Array(OSD_BUF_WIDTH * OSD_BUF_HEIGHT * 4);
  const osdTexture = new THREE.DataTexture(
    osdBytes,
    OSD_BUF_WIDTH,
    OSD_BUF_HEIGHT,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  osdTexture.minFilter = THREE.NearestFilter;
  osdTexture.magFilter = THREE.NearestFilter;
  osdTexture.wrapS = THREE.ClampToEdgeWrapping;
  osdTexture.wrapT = THREE.ClampToEdgeWrapping;
  osdTexture.generateMipmaps = false;
  osdTexture.anisotropy = 1;
  osdTexture.flipY = true;
  osdTexture.colorSpace = THREE.NoColorSpace;
  osdTexture.needsUpdate = true;

  let osdCanvasRef: HTMLCanvasElement | null = null;
  let osdCanvasTexture: THREE.CanvasTexture | null = null;

  // 2d. Deterministic glass surface wear map (dust, scratches, smudges, anti-glare wear)
  const glassWearMap = createGlassWearMap();

  // 3. Ping-pong render targets for subtle phosphor persistence/ghosting
  const rtOpts: THREE.RenderTargetOptions = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
  };
  let gridRtA = new THREE.WebGLRenderTarget(CRT_CONFIG.canvasWidth, CRT_CONFIG.canvasHeight, rtOpts);
  let gridRtB = new THREE.WebGLRenderTarget(CRT_CONFIG.canvasWidth, CRT_CONFIG.canvasHeight, rtOpts);

  let fbRtA = new THREE.WebGLRenderTarget(fbWidth, fbHeight, rtOpts);
  let fbRtB = new THREE.WebGLRenderTarget(fbWidth, fbHeight, rtOpts);

  // 3b. Offscreen phosphor burn-in accumulation buffer (never cleared on age=0)
  const burnW = 256;
  const burnH = 192;
  let burnInRtA = new THREE.WebGLRenderTarget(burnW, burnH, rtOpts);
  let burnInRtB = new THREE.WebGLRenderTarget(burnW, burnH, rtOpts);
  let firstBurnFrame = true;

  const burnInScene = new THREE.Scene();
  const burnInCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const burnInMat = new THREE.ShaderMaterial({
    uniforms: {
      uSignalTex: { value: rawTexture },
      uPrevBurnTex: { value: burnInRtA.texture },
      uBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uPhosphorColor: { value: new THREE.Color(...PHOSPHOR_PALETTES.green.rgb) },
      uPhosphorTintStrength: { value: 0.0 },
      uRate: { value: 0.0 },
      uDecay: { value: 0.0005 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSignalTex;
      uniform sampler2D uPrevBurnTex;
      uniform vec4 uBounds;
      uniform vec3 uPhosphorColor;
      uniform float uPhosphorTintStrength;
      uniform float uRate;
      uniform float uDecay;
      varying vec2 vUv;

      void main() {
        vec2 prev = texture2D(uPrevBurnTex, vUv).rg; // r = accum exposure, g = fast EMA
        vec2 bSize = max(vec2(0.0001), uBounds.zw - uBounds.xy);
        vec2 sigUv = (vUv - uBounds.xy) / bSize;
        float inside = step(uBounds.x, vUv.x) * step(vUv.x, uBounds.z) *
                       step(uBounds.y, vUv.y) * step(vUv.y, uBounds.w);
        vec3 s = texture2D(uSignalTex, clamp(sigUv, 0.0, 1.0)).rgb * inside;
        float lum = dot(s, vec3(0.299, 0.587, 0.114));
        // Only static high-contrast bright elements burn in strongly; moving content averages down
        float fastEma = mix(prev.g, lum, min(1.0, uRate * 4.5));
        float staticMatch = 1.0 - smoothstep(0.05, 0.35, abs(lum - fastEma));
        float accum = clamp(prev.r * (1.0 - uDecay) + lum * staticMatch * uRate, 0.0, 1.0);
        gl_FragColor = vec4(accum, fastEma, 0.0, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const burnInQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), burnInMat);
  burnInScene.add(burnInQuad);

  // 2b. Dedicated dynamic CanvasTexture & persistence buffers (Flash / variable-size canvases)
  let dynCanvasRef: HTMLCanvasElement | null = null;
  let dynTexW = 0;
  let dynTexH = 0;
  let dynTexture: THREE.CanvasTexture | null = null;
  let dynRtA: THREE.WebGLRenderTarget | null = null;
  let dynRtB: THREE.WebGLRenderTarget | null = null;
  let firstDynFrame = true;

  const persistScene = new THREE.Scene();
  const persistCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const persistMat = new THREE.ShaderMaterial({
    uniforms: {
      uCurrTex: { value: rawTexture },
      uPrevTex: { value: gridRtA.texture },
      uDecay: { value: CRT_CONFIG.phosphorPersistence },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uCurrTex;
      uniform sampler2D uPrevTex;
      uniform float uDecay;
      varying vec2 vUv;

      void main() {
        vec3 curr = texture2D(uCurrTex, vUv).rgb;
        vec3 prev = texture2D(uPrevTex, vUv).rgb;
        vec3 ghost = max(vec3(0.0), prev * uDecay - vec3(0.004));
        gl_FragColor = vec4(max(curr, ghost), 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const persistQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), persistMat);
  persistScene.add(persistQuad);

  // 4. Curved CRT glass mesh tucked slightly behind the bezel's inner lip (GEOMETRY UNTOUCHED)
  const screenGeo = new THREE.PlaneGeometry(SCREEN_WIDTH * 1.012, SCREEN_HEIGHT * 1.012, 36, 28);
  const posAttr = screenGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const nx = x / (SCREEN_WIDTH * 0.5);
    const ny = y / (SCREEN_HEIGHT * 0.5);
    const r2 = nx * nx + ny * ny;
    const z = -0.145 + 0.065 * (1.0 - r2 * 0.5);
    posAttr.setZ(i, z);
  }
  screenGeo.computeVertexNormals();

  const screenMat = new THREE.ShaderMaterial({
    uniforms: {
      uScreenTex: { value: gridRtB.texture },
      uOsdTex: { value: osdTexture },
      uBurnInTex: { value: burnInRtA.texture },
      uGlassWearMap: { value: glassWearMap },
      uLightMap: { value: activeLightMap },
      uOsdVisible: { value: 0.0 },

      uTime: { value: 0 },
      uAperture: { value: new THREE.Vector2(0.52, 0.52) },
      uBeamGlow: { value: 0 },
      uTubeLit: { value: 1 },
      uFlash: { value: 0 },
      uPhosphorColor: { value: new THREE.Color(...PHOSPHOR_PALETTES.green.rgb) },
      uPhosphorTintStrength: { value: 0.0 },
      uCurvature: { value: CRT_CONFIG.curvature },
      uScanlineStrength: { value: CRT_CONFIG.scanlineStrength },
      uTriadStrength: { value: CRT_CONFIG.triadStrength },
      uChromaticAberration: { value: CRT_CONFIG.chromaticAberration },
      uBloomStrength: { value: CRT_CONFIG.bloomStrength },
      uBeamBleedStrength: { value: CRT_CONFIG.beamBleedStrength },
      uGlassHazeStrength: { value: CRT_CONFIG.glassHazeStrength },
      uInnerHaloStrength: { value: CRT_CONFIG.innerHaloStrength },
      uVignetteStrength: { value: CRT_CONFIG.vignetteStrength },
      uFlickerAmount: { value: CRT_CONFIG.flickerAmount },
      uRollingBandStrength: { value: CRT_CONFIG.rollingBandStrength },
      uGlassReflectionStrength: { value: CRT_CONFIG.glassReflectionStrength },
      uResolution: { value: new THREE.Vector2(CRT_CONFIG.canvasWidth, CRT_CONFIG.canvasHeight) },
      uContentBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uScanlineCount: { value: 0 },

      // OSD raster & color controls (neutral at factory default)
      uOsdBrightness: { value: 0.0 },
      uOsdContrast: { value: 1.0 },
      uOsdPos: { value: new THREE.Vector2(0.0, 0.0) },
      uOsdSize: { value: new THREE.Vector2(1.0, 1.0) },
      uOsdPincushion: { value: 0.0 },
      uOsdPinBalance: { value: 0.0 },
      uOsdTrapezoid: { value: 0.0 },
      uOsdParallelogram: { value: 0.0 },
      uOsdRotation: { value: 0.0 },
      uOsdColorGain: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
      uOsdMoire: { value: 0.0 },

      // Aging uniforms (all strictly neutral when age === 0)
      uAge: { value: 0.0 },
      uCathodeBrightness: { value: 1.0 },
      uCathodeContrast: { value: 1.0 },
      uCathodeGamma: { value: 1.0 },
      uGunBalance: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
      uFocusSoftness: { value: 0.0 },
      uExtraHalation: { value: 0.0 },
      uBurnInStrength: { value: 0.0 },
      uConvergencePx: { value: 0.0 },
      uPurityStrength: { value: 0.0 },
      uHvSagAmount: { value: 0.0 },
      uAvgBrightness: { value: 0.0 },
      uCapWobble: { value: 0.0 },
      uHumBarStrength: { value: 0.0 },
      uSyncHiccup: { value: 0.0 },
      uGeoDrift: { value: 0.0 },
      uSparkStrength: { value: 0.0 },
      uGlassWear: { value: 0.0 },
      uWarmupDim: { value: 1.0 },
      uWarmupShrink: { value: 0.0 },
      uWarmupSoftness: { value: 0.0 },
      uDegaussEnv: { value: 0.0 },
      uDegaussPhase: { value: 0.0 },
      uBlanking: { value: 0.0 },
      uSyncRoll: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uScreenTex;
      uniform sampler2D uOsdTex;
      uniform sampler2D uBurnInTex;
      uniform sampler2D uGlassWearMap;
      uniform sampler2D uLightMap;
      uniform float uOsdVisible;

      uniform float uTime;
      uniform vec2 uAperture;
      uniform float uBeamGlow;
      uniform float uTubeLit;
      uniform float uFlash;
      uniform vec3 uPhosphorColor;
      uniform float uPhosphorTintStrength;
      uniform float uCurvature;
      uniform float uScanlineStrength;
      uniform float uTriadStrength;
      uniform float uChromaticAberration;
      uniform float uBloomStrength;
      uniform float uBeamBleedStrength;
      uniform float uGlassHazeStrength;
      uniform float uInnerHaloStrength;
      uniform float uVignetteStrength;
      uniform float uFlickerAmount;
      uniform float uRollingBandStrength;
      uniform float uGlassReflectionStrength;
      uniform vec2 uResolution;
      uniform vec4 uContentBounds;
      uniform float uScanlineCount;

      uniform float uOsdBrightness;
      uniform float uOsdContrast;
      uniform vec2 uOsdPos;
      uniform vec2 uOsdSize;
      uniform float uOsdPincushion;
      uniform float uOsdPinBalance;
      uniform float uOsdTrapezoid;
      uniform float uOsdParallelogram;
      uniform float uOsdRotation;
      uniform vec3 uOsdColorGain;
      uniform float uOsdMoire;

      uniform float uAge;
      uniform float uCathodeBrightness;
      uniform float uCathodeContrast;
      uniform float uCathodeGamma;
      uniform vec3 uGunBalance;
      uniform float uFocusSoftness;
      uniform float uExtraHalation;
      uniform float uBurnInStrength;
      uniform float uConvergencePx;
      uniform float uPurityStrength;
      uniform float uHvSagAmount;
      uniform float uAvgBrightness;
      uniform float uCapWobble;
      uniform float uHumBarStrength;
      uniform float uSyncHiccup;
      uniform float uGeoDrift;
      uniform float uSparkStrength;
      uniform float uGlassWear;
      uniform float uWarmupDim;
      uniform float uWarmupShrink;
      uniform float uWarmupSoftness;
      uniform float uDegaussEnv;
      uniform float uDegaussPhase;
      uniform float uBlanking;
      uniform float uSyncRoll;

      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      float roundedRectMask(vec2 uv, vec2 halfSize, float radius) {
        vec2 p = abs(uv - 0.5) - (halfSize - vec2(radius));
        float dist = length(max(p, 0.0)) + min(max(p.x, p.y), 0.0) - radius;
        return 1.0 - smoothstep(-0.005, 0.005, dist);
      }

      vec2 barrelDistort(vec2 uv, float k) {
        vec2 centered = uv * 2.0 - 1.0;
        float r2 = dot(centered, centered);
        vec2 warped = centered * ((1.0 + k * r2) / (1.0 + k * 0.94));
        return warped * 0.5 + 0.5;
      }

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        // 1. Subtle barrel distortion (identical to base pipeline at all ages)
        vec2 uv = barrelDistort(vUv, uCurvature);

        // Tube-level magnetic wobble during Degauss (affects both signal & OSD)
        vec2 tubeUv = uv;
        if (uDegaussEnv > 0.001) {
          float wx = sin(uv.y * 14.0 + uDegaussPhase) * 0.022 * uDegaussEnv;
          float wy = cos(uv.x * 11.0 - uDegaussPhase * 0.8) * 0.015 * uDegaussEnv;
          tubeUv += vec2(wx, wy);
        }

        // Power-on / Power-off CRT aperture window
        float winX = 1.0 - smoothstep(uAperture.x - 0.012, uAperture.x + 0.012, abs(uv.x - 0.5));
        float winY = 1.0 - smoothstep(uAperture.y - 0.012, uAperture.y + 0.012, abs(uv.y - 0.5));
        float powerWindow = winX * winY;

        // Horizontal line / collapsing dot electron beam flare
        float lineBeam = exp(-abs(uv.y - 0.5) * 90.0) * winX;
        float dotBeam = exp(-dot(uv - 0.5, uv - 0.5) * 320.0);
        float collapseFactor = 1.0 - smoothstep(0.01, 0.14, uAperture.x);
        float beamFlare = mix(lineBeam, dotBeam * 1.45, collapseFactor) * uBeamGlow;

        // Rounded glass mask matching bezel inner lip
        float glassMask = roundedRectMask(uv, vec2(0.502, 0.502), 0.022);

        // 2. Deflection geometry transforms (OSD controls + age drift + HV sag + cap wobble + resync roll)
        vec2 sigUv = tubeUv;

        // Rolling mains hum bar (50/60 Hz beat moving up screen)
        float humPos = fract(-uTime * 0.14);
        float humDist = abs(fract(tubeUv.y - humPos + 0.5) - 0.5);
        float humBand = smoothstep(0.16, 0.0, humDist) * uHumBarStrength;

        // Failing capacitors horizontal wobble + sync hiccup
        if (uCapWobble > 0.001 || uSyncHiccup > 0.001 || humBand > 0.001) {
          float lineWobble = sin(tubeUv.y * 92.0 + uTime * 34.0) * 0.0022 * uCapWobble;
          float humPull = sin(tubeUv.y * 36.0 + uTime * 11.0) * 0.0045 * humBand;
          float hiccup = sin(tubeUv.y * 120.0 + uTime * 67.0) * 0.009 * uSyncHiccup;
          sigUv.x += lineWobble + humPull + hiccup;
          sigUv.y += uSyncHiccup * 0.012;
        }

        // Video-mode change vertical roll/settle
        if (abs(uSyncRoll) > 0.0001) {
          sigUv.y = fract(sigUv.y + uSyncRoll);
        }

        // Raster deflection space centered at (0.5, 0.5)
        vec2 d = sigUv - 0.5;

        // HV sag & bright-scene blooming + width breathing + warmup shrink
        float hvBreath = sin(uTime * 0.72) * 0.009 * uHvSagAmount;
        float hvBloom = (uAvgBrightness * 0.024 - 0.010) * uHvSagAmount;
        vec2 sizeWithSag = uOsdSize * vec2(1.0 + hvBreath + hvBloom - uWarmupShrink, 1.0 + hvBloom * 0.75 - uWarmupShrink);

        // Apply OSD Position & Size (inverse map from screen to raster source)
        d = (d - uOsdPos) / max(vec2(0.25), sizeWithSag);

        // OSD Rotation + subtle age tilt drift
        float totalRot = uOsdRotation + uGeoDrift * 0.014;
        if (abs(totalRot) > 0.0001) {
          float cr = cos(totalRot);
          float sr = sin(totalRot);
          d = vec2(d.x * cr - d.y * sr, d.x * sr + d.y * cr);
        }

        // OSD Parallelogram, Trapezoid, Pincushion, Pin Balance + subtle age geometry drift
        float pinK = uOsdPincushion - uGeoDrift * 0.036;
        float pinBal = uOsdPinBalance + uGeoDrift * 0.012;
        float trapK = uOsdTrapezoid + uGeoDrift * 0.018;
        float paraK = uOsdParallelogram;

        d.x += d.y * paraK;
        d.x /= max(0.35, 1.0 + d.y * trapK);
        d.x *= 1.0 + (d.y * d.y) * pinK;
        d.x += (d.y * d.y) * pinBal;
        // Subtle deflection non-linearity at high age
        d.x += d.x * (d.x * d.x) * (uGeoDrift * 0.055);

        sigUv = d + 0.5;
        float inRaster =
          step(0.0, sigUv.x) * step(sigUv.x, 1.0) *
          step(0.0, sigUv.y) * step(sigUv.y, 1.0);

        // Map screen-space sigUv into active content rect (for fit letterboxing/pillarboxing)
        vec2 boundsSize = max(vec2(0.0001), uContentBounds.zw - uContentBounds.xy);
        vec2 contentUv = (sigUv - uContentBounds.xy) / boundsSize;
        float inContent =
          inRaster *
          step(uContentBounds.x, sigUv.x) * step(sigUv.x, uContentBounds.z) *
          step(uContentBounds.y, sigUv.y) * step(sigUv.y, uContentBounds.w);

        // 3. Radial chromatic aberration + age convergence drift (up to ~1.5px at corners) + degauss swirl
        vec2 radial = uv - 0.5;
        float edgeR2 = dot(radial, radial);
        vec2 caOffset = radial * (uChromaticAberration * (0.4 + edgeR2 * 3.2));

        vec2 texel = 1.0 / uResolution;
        vec2 convDrift = vec2(
          radial.x * 0.85 + radial.y * 0.55,
          radial.y * 0.85 - radial.x * 0.45
        ) * (uConvergencePx * 2.1 * edgeR2 * texel * 1.45);
        vec2 degaussSwirl = vec2(
          cos(uv.y * 8.0 + uDegaussPhase),
          sin(uv.x * 8.0 - uDegaussPhase)
        ) * (0.007 * uDegaussEnv);

        vec2 rShift = caOffset + convDrift + degaussSwirl;
        vec2 bShift = -caOffset - convDrift * 0.9 - degaussSwirl;

        float rSample = texture2D(uScreenTex, clamp(contentUv + rShift, 0.0, 1.0)).r;
        float gSample = texture2D(uScreenTex, clamp(contentUv, 0.0, 1.0)).g;
        float bSample = texture2D(uScreenTex, clamp(contentUv + bShift, 0.0, 1.0)).b;
        vec3 baseColor = vec3(rSample, gSample, bSample);

        // Focus loss & warm-up softness (larger beam spot, worse in corners) + Moire filter
        float totalSoft = uFocusSoftness * (0.55 + edgeR2 * 2.2) + uWarmupSoftness + uOsdMoire * 0.45;
        if (totalSoft > 0.001) {
          float radPx = totalSoft * 1.85;
          vec3 blurCol = vec3(0.0);
          blurCol += texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * radPx, 0.0), 0.0, 1.0)).rgb;
          blurCol += texture2D(uScreenTex, clamp(contentUv - vec2(texel.x * radPx, 0.0), 0.0, 1.0)).rgb;
          blurCol += texture2D(uScreenTex, clamp(contentUv + vec2(0.0, texel.y * radPx), 0.0, 1.0)).rgb;
          blurCol += texture2D(uScreenTex, clamp(contentUv - vec2(0.0, texel.y * radPx), 0.0, 1.0)).rgb;
          blurCol *= 0.25;
          baseColor = mix(baseColor, blurCol, clamp(totalSoft * 0.65, 0.0, 0.78));
        }

        // 4. Soft multi-tap bloom + electron-beam scanline bleed + high-contrast pixel halo
        float bloomSpread = 1.0 + uFocusSoftness * 0.85 + uExtraHalation * 0.6;
        vec3 h0 = texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 1.45 * bloomSpread, 0.0), 0.0, 1.0)).rgb;
        vec3 h1 = texture2D(uScreenTex, clamp(contentUv - vec2(texel.x * 1.45 * bloomSpread, 0.0), 0.0, 1.0)).rgb;
        vec3 v0 = texture2D(uScreenTex, clamp(contentUv + vec2(0.0, texel.y * 1.15 * bloomSpread), 0.0, 1.0)).rgb;
        vec3 v1 = texture2D(uScreenTex, clamp(contentUv - vec2(0.0, texel.y * 1.15 * bloomSpread), 0.0, 1.0)).rgb;
        vec3 d0 = texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 2.4 * bloomSpread, texel.y * 2.1 * bloomSpread), 0.0, 1.0)).rgb;
        vec3 d1 = texture2D(uScreenTex, clamp(contentUv - vec2(texel.x * 2.4 * bloomSpread, texel.y * 2.1 * bloomSpread), 0.0, 1.0)).rgb;
        vec3 d2 = texture2D(uScreenTex, clamp(contentUv + vec2(-texel.x * 2.4 * bloomSpread, texel.y * 2.1 * bloomSpread), 0.0, 1.0)).rgb;
        vec3 d3 = texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 2.4 * bloomSpread, -texel.y * 2.1 * bloomSpread), 0.0, 1.0)).rgb;

        vec3 bloom = (h0 + h1 + v0 + v1 + (d0 + d1 + d2 + d3) * 0.6) / 6.4;

        // Bright white/cyan/green electron-beam bleed horizontally and into adjacent scanlines
        vec3 hBleed = (h0 + h1) * 0.5;
        vec3 vBleed = (v0 + v1) * 0.5;
        vec3 beamBleed = (
          pow(max(hBleed, 0.0), vec3(1.55)) * 0.65 +
          pow(max(vBleed, 0.0), vec3(1.65)) * 0.55
        ) * uBeamBleedStrength;

        // Natural halo around high-contrast bright pixels without lifting black background
        vec3 tightHalo = pow(max(bloom, 0.0), vec3(1.55)) * 0.36;
        float effectiveBloom = uBloomStrength * 0.72 + uExtraHalation * 0.34;
        vec3 phosphorGlow = (baseColor + beamBleed + (bloom + tightHalo) * effectiveBloom) * inContent;

        // Optional monochrome phosphor tint (used in framebuffer monochrome modes)
        float monoLum = dot(phosphorGlow, vec3(0.2126, 0.7152, 0.0722));
        vec3 monoTinted = uPhosphorColor * (monoLum * 1.15);
        phosphorGlow = mix(phosphorGlow, monoTinted, uPhosphorTintStrength);

        // Apply OSD Brightness / Contrast / Color Temp + Cathode Wear / Gun Imbalance to signal
        phosphorGlow = max(vec3(0.0), (phosphorGlow - 0.5) * (uOsdContrast * uCathodeContrast) + 0.5 + uOsdBrightness);
        if (uCathodeGamma > 1.001) {
          phosphorGlow = pow(max(phosphorGlow, vec3(0.0001)), vec3(uCathodeGamma));
        }
        phosphorGlow *= uOsdColorGain * uGunBalance * uCathodeBrightness * uWarmupDim;
        phosphorGlow *= (1.0 - uBlanking);

        // 5. Composite Monitor OSD through the same CRT beam, focus & bloom pipeline
        if (uOsdVisible > 0.5) {
          vec2 osdTexel = vec2(1.0 / 640.0, 1.0 / 400.0);
          vec3 osdGunScale = mix(vec3(1.0), uGunBalance * uCathodeBrightness, 0.45) * uWarmupDim * (1.0 - uBlanking);

          vec4 osdR = texture2D(uOsdTex, clamp(tubeUv + rShift, 0.0, 1.0));
          vec4 osdG = texture2D(uOsdTex, clamp(tubeUv, 0.0, 1.0));
          vec4 osdB = texture2D(uOsdTex, clamp(tubeUv + bShift, 0.0, 1.0));

          vec3 osdBase = vec3(
            mix(phosphorGlow.r, osdR.r * osdGunScale.r, osdR.a),
            mix(phosphorGlow.g, osdG.g * osdGunScale.g, osdG.a),
            mix(phosphorGlow.b, osdB.b * osdGunScale.b, osdB.a)
          );

          if (totalSoft > 0.001) {
            float radPx = totalSoft * 1.85;
            vec4 t0 = texture2D(uOsdTex, clamp(tubeUv + vec2(osdTexel.x * radPx, 0.0), 0.0, 1.0));
            vec4 t1 = texture2D(uOsdTex, clamp(tubeUv - vec2(osdTexel.x * radPx, 0.0), 0.0, 1.0));
            vec4 t2 = texture2D(uOsdTex, clamp(tubeUv + vec2(0.0, osdTexel.y * radPx), 0.0, 1.0));
            vec4 t3 = texture2D(uOsdTex, clamp(tubeUv - vec2(0.0, osdTexel.y * radPx), 0.0, 1.0));
            vec3 osdBlur = (
              mix(phosphorGlow, t0.rgb * osdGunScale, t0.a) +
              mix(phosphorGlow, t1.rgb * osdGunScale, t1.a) +
              mix(phosphorGlow, t2.rgb * osdGunScale, t2.a) +
              mix(phosphorGlow, t3.rgb * osdGunScale, t3.a)
            ) * 0.25;
            osdBase = mix(osdBase, osdBlur, clamp(totalSoft * 0.65, 0.0, 0.78));
          }

          vec3 osdBloom = vec3(0.0);
          vec4 b0 = texture2D(uOsdTex, clamp(tubeUv + vec2(osdTexel.x * 1.6 * bloomSpread, 0.0), 0.0, 1.0));
          vec4 b1 = texture2D(uOsdTex, clamp(tubeUv - vec2(osdTexel.x * 1.6 * bloomSpread, 0.0), 0.0, 1.0));
          vec4 b2 = texture2D(uOsdTex, clamp(tubeUv + vec2(0.0, osdTexel.y * 1.5 * bloomSpread), 0.0, 1.0));
          vec4 b3 = texture2D(uOsdTex, clamp(tubeUv - vec2(0.0, osdTexel.y * 1.5 * bloomSpread), 0.0, 1.0));
          vec4 b4 = texture2D(uOsdTex, clamp(tubeUv + vec2(osdTexel.x * 2.4 * bloomSpread, osdTexel.y * 2.1 * bloomSpread), 0.0, 1.0));
          vec4 b5 = texture2D(uOsdTex, clamp(tubeUv - vec2(osdTexel.x * 2.4 * bloomSpread, osdTexel.y * 2.1 * bloomSpread), 0.0, 1.0));
          vec4 b6 = texture2D(uOsdTex, clamp(tubeUv + vec2(-osdTexel.x * 2.4 * bloomSpread, osdTexel.y * 2.1 * bloomSpread), 0.0, 1.0));
          vec4 b7 = texture2D(uOsdTex, clamp(tubeUv + vec2(osdTexel.x * 2.4 * bloomSpread, -osdTexel.y * 2.1 * bloomSpread), 0.0, 1.0));
          osdBloom += (b0.rgb * b0.a + b1.rgb * b1.a + b2.rgb * b2.a + b3.rgb * b3.a);
          osdBloom += (b4.rgb * b4.a + b5.rgb * b5.a + b6.rgb * b6.a + b7.rgb * b7.a) * 0.6;
          osdBloom = (osdBloom / 6.4) * osdGunScale;

          phosphorGlow = osdBase + osdBloom * effectiveBloom;
        }

        // 6. Organic horizontal scanlines with bright-beam spot expansion & dark inter-scanline gaps
        float pixelLum = clamp(dot(phosphorGlow, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
        float isDynamicScan = step(0.5, uScanlineCount);
        float scanRows = mix(uResolution.y, uScanlineCount, isDynamicScan);
        float scanStr = mix(uScanlineStrength, min(uScanlineStrength, 0.13), isDynamicScan);
        scanStr *= (1.0 - clamp(uFocusSoftness * 0.55 + uOsdMoire * 0.35, 0.0, 0.72));
        float rowCoord = uv.y * scanRows;
        float rowDeriv = fwidth(rowCoord);
        float scanAA = 1.0 - smoothstep(0.42, 0.88, rowDeriv);
        float rawWave = 0.5 + 0.5 * cos(rowCoord * 6.2831853);
        float beamProfile = pow(clamp(rawWave, 0.0, 1.0), mix(1.38, 0.72, pixelLum));
        float dynScanStr = scanStr * mix(1.06, 0.64, pixelLum);
        float scanFactor = 1.0 - dynScanStr * (1.0 - beamProfile) * scanAA;
        phosphorGlow *= scanFactor * (1.0 + dynScanStr * 0.28);

        // 7. Microscopic staggered RGB slot-mask / triad phosphor texture & fine grain (Nyquist-safe)
        float triadCols = 380.0;
        float slotRows = 285.0;
        float colCoord = uv.x * triadCols;
        float rowSlotCoord = uv.y * slotRows;
        float triadAA = 1.0 - smoothstep(0.45, 0.90, fwidth(colCoord));
        float slotAA = 1.0 - smoothstep(0.45, 0.90, fwidth(rowSlotCoord));
        float phase = colCoord * 6.2831853;
        vec3 rgbWave = 0.5 + 0.5 * vec3(
          cos(phase),
          cos(phase - 2.0943951),
          cos(phase - 4.1887902)
        );
        float stagger = 0.5 * (0.5 + 0.5 * sin(colCoord * 3.14159265));
        float slotBridge = mix(1.0, 0.88 + 0.12 * cos((rowSlotCoord + stagger) * 6.2831853), slotAA);
        float phosphorGrain = (hash21(floor(uv * vec2(760.0, 570.0))) - 0.5) * 0.042 * triadAA;
        float maskVisibility = uTriadStrength * triadAA * mix(0.65, 1.32, pixelLum);
        vec3 triadMask = mix(vec3(1.0), (0.88 + 0.28 * rgbWave) * slotBridge + vec3(phosphorGrain), maskVisibility);
        phosphorGlow *= triadMask;

        // 8. Gentle flicker + faint slow rolling brightness band + failing cap hum bar darkening
        float flicker = 1.0 + uFlickerAmount * (
          sin(uTime * 19.3) * 0.55 +
          sin(uTime * 37.1) * 0.30 +
          sin(uTime * 7.7) * 0.15
        );
        float rollPos = fract(uTime * 0.11);
        float rollDist = abs(fract(uv.y - rollPos + 0.5) - 0.5);
        float rollingBand = 1.0 + uRollingBandStrength * smoothstep(0.24, 0.0, rollDist);
        float humDark = 1.0 - humBand * 0.24;
        phosphorGlow *= flicker * rollingBand * humDark;

        // 9. Persistent Phosphor Burn-In (accumulated offscreen buffer, hidden at age=0)
        if (uBurnInStrength > 0.001) {
          float burnVal = texture2D(uBurnInTex, clamp(uv, 0.0, 1.0)).r;
          // Exhausted phosphor dims bright areas slightly and leaves faint ghost stain
          phosphorGlow *= (1.0 - burnVal * 0.24 * uBurnInStrength);
          vec3 ghostTint = mix(vec3(0.78, 0.82, 0.68), uPhosphorColor, uPhosphorTintStrength);
          phosphorGlow += ghostTint * (burnVal * 0.095 * uBurnInStrength);
        }

        // 10. Colour purity patches (magnetised greenish/magenta edge blotches, reduced by Degauss)
        if (uPurityStrength > 0.001) {
          float cornerMask = smoothstep(0.08, 0.48, edgeR2);
          float pA = sin(uv.x * 7.3 + uv.y * 5.1 + 0.8) * cos(uv.x * 4.2 - uv.y * 6.4);
          float pB = cos(uv.x * 6.1 - uv.y * 4.7 + 2.1) * sin(uv.x * 3.8 + uv.y * 7.2);
          vec3 purityShift = vec3(
            1.0 + (pA * 0.22 - pB * 0.14) * cornerMask * uPurityStrength,
            1.0 + (-pA * 0.18 + pB * 0.24) * cornerMask * uPurityStrength,
            1.0 + (pB * 0.22 + pA * 0.10) * cornerMask * uPurityStrength
          );
          phosphorGlow *= clamp(purityShift, 0.55, 1.45);
        }

        // 11. Arcing / dust crackle sparks near edges at high age
        if (uSparkStrength > 0.001) {
          float edgeBand = smoothstep(0.22, 0.48, edgeR2);
          vec2 sparkCell = floor(uv * vec2(120.0, 80.0));
          float tSlot = floor(uTime * 18.0);
          float rnd = hash21(sparkCell + vec2(tSlot * 13.7, tSlot * 7.3));
          float spark = step(1.0 - uSparkStrength * 0.0014 * edgeBand, rnd);
          phosphorGlow += vec3(0.95, 0.98, 1.0) * spark * 0.85;
        }

        // Apply power window, collapse beam flare, and flash glow
        vec3 beamHue = mix(vec3(0.85, 0.92, 1.0), uPhosphorColor, 0.55);
        phosphorGlow = phosphorGlow * powerWindow + beamHue * beamFlare * 1.5;
        vec3 flashHue = mix(vec3(1.0, 0.88, 0.65), uPhosphorColor, 0.0);
        phosphorGlow += flashHue * uFlash * 0.14 * powerWindow;

        // Subtle dark glass base phosphor tint
        vec3 tubeBase = vec3(0.012, 0.015, 0.013);
        vec3 screenLit = tubeBase * (0.2 + 0.8 * uTubeLit) + phosphorGlow;

        // 12. Slight corner vignette
        float vig = 1.0 - uVignetteStrength * pow(edgeR2 * 2.1, 1.35);
        screenLit *= clamp(vig, 0.45, 1.0);

        // 12b. Volumetric CRT glass haze & internal curved-edge halo glow (single uLightMap sample pair)
        float activeLight = powerWindow * uTubeLit * (1.0 - uBlanking);
        vec3 wideLight = texture2D(uLightMap, clamp(uv, 0.0, 1.0)).rgb;
        vec3 inwardEdgeLight = texture2D(uLightMap, clamp(mix(uv, vec2(0.5), 0.07), 0.0, 1.0)).rgb;
        float edgeFrame = smoothstep(0.18, 0.495, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
        vec3 glassHaze = wideLight * (uGlassHazeStrength * (0.72 + 0.68 * edgeR2));
        vec3 innerEdgeHalo = inwardEdgeLight * edgeFrame * uInnerHaloStrength;
        screenLit += (glassHaze + innerEdgeHalo) * activeLight;

        // 13. Glass surface wear: dust/grime film, micro-scratches, fingerprints/smudges, anti-glare wear
        vec4 wear = texture2D(uGlassWearMap, uv);
        if (uGlassWear > 0.001) {
          float dust = wear.r * uGlassWear;
          float scratches = wear.g * uGlassWear;
          float smudge = wear.b * uGlassWear;
          // Dust gently reduces contrast and scatters ambient light
          screenLit = screenLit * (1.0 - dust * 0.22) + vec3(0.045, 0.044, 0.040) * dust * (0.35 + uAvgBrightness * 0.9);
          // Micro-scratches & oily smudges catch screen glow
          screenLit += vec3(0.14, 0.15, 0.14) * scratches * (0.12 + uAvgBrightness * 0.65);
          screenLit += vec3(0.07, 0.075, 0.068) * smudge * (0.18 + uAvgBrightness * 0.55);
        }

        // 14. Subtle curved glass room reflections, window glint & Fresnel edge sheen (capped ~2-4%)
        vec3 glassN = normalize(vNormalWorld);
        vec3 glassV = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(dot(glassN, glassV), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.8);
        vec3 reflDir = reflect(-glassV, glassN);

        float windowPane =
          smoothstep(-0.34, 0.06, -reflDir.x) * smoothstep(-0.04, 0.34, reflDir.y) *
          smoothstep(0.72, 0.24, -reflDir.x) * smoothstep(0.78, 0.32, reflDir.y);
        float windowMullion = 1.0 - 0.35 * exp(-pow((reflDir.y - 0.24) * 28.0, 2.0));
        float roomCeiling = smoothstep(-0.25, 0.55, reflDir.y) * 0.42 + 0.14;
        float curveSweep =
          exp(-pow((uv.x * 0.68 + (1.0 - uv.y) * 1.05) - 0.26, 2.0) * 32.0) *
          smoothstep(0.45, 0.96, uv.y) * smoothstep(0.65, 0.04, uv.x);

        float agMod = 1.0 + wear.a * uGlassWear * 1.45;
        float ambientRefl =
          windowPane * windowMullion * 0.58 +
          roomCeiling * 0.24 +
          curveSweep * 0.34 +
          fresnel * 0.55;
        float screenLuma = clamp(dot(screenLit, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
        float reflFade = 1.0 - screenLuma * 0.45;
        vec3 reflColor = mix(vec3(0.74, 0.80, 0.86), vec3(0.84, 0.90, 0.96), windowPane);
        vec3 glassReflect = reflColor * min(0.04, ambientRefl * uGlassReflectionStrength * agMod * reflFade);
        screenLit += glassReflect;

        screenLit *= glassMask;

        gl_FragColor = vec4(screenLit, 1.0);
      }
    `,
    extensions: {
      derivatives: true,
    } as unknown as THREE.ShaderMaterialParameters['extensions'],
  });

  const mesh = new THREE.Mesh(screenGeo, screenMat);
  mesh.name = 'CRTScreenGlass';

  let firstGridFrame = true;
  let firstFbFrame = true;

  return {
    mesh,
    updateTexture: (
      renderer,
      dt,
      elapsed,
      power,
      phosphorMode,
      flashIntensity,
      framebuffer,
      dynamicCanvas = null,
      osd = null,
      aging = null,
      avgBrightness = 0
    ) => {
      const prevTarget = renderer.getRenderTarget();
      let activeRawTex: THREE.Texture = rawTexture;
      let activeBounds: [number, number, number, number] = [0, 0, 1, 1];
      let activeTint = 0.0;

      if (dynamicCanvas && dynamicCanvas.width > 0 && dynamicCanvas.height > 0) {
        const dw = Math.max(1, Math.round(dynamicCanvas.width));
        const dh = Math.max(1, Math.round(dynamicCanvas.height));
        if (
          !dynTexture ||
          dynCanvasRef !== dynamicCanvas.canvas ||
          dw !== dynTexW ||
          dh !== dynTexH
        ) {
          dynCanvasRef = dynamicCanvas.canvas;
          dynTexW = dw;
          dynTexH = dh;
          dynTexture?.dispose();
          dynTexture = new THREE.CanvasTexture(dynamicCanvas.canvas);
          dynTexture.minFilter = THREE.LinearFilter;
          dynTexture.magFilter = THREE.LinearFilter;
          dynTexture.wrapS = THREE.ClampToEdgeWrapping;
          dynTexture.wrapT = THREE.ClampToEdgeWrapping;
          dynTexture.generateMipmaps = false;
          dynTexture.colorSpace = THREE.NoColorSpace;

          dynRtA?.dispose();
          dynRtB?.dispose();
          dynRtA = new THREE.WebGLRenderTarget(dw, dh, rtOpts);
          dynRtB = new THREE.WebGLRenderTarget(dw, dh, rtOpts);
          firstDynFrame = true;
        }
        dynTexture.needsUpdate = true;
        if (firstDynFrame) {
          firstDynFrame = false;
          renderer.setRenderTarget(dynRtA);
          renderer.clearColor();
          renderer.setRenderTarget(dynRtB);
          renderer.clearColor();
        }
        persistMat.uniforms.uCurrTex.value = dynTexture;
        persistMat.uniforms.uPrevTex.value = dynRtA!.texture;
        persistMat.uniforms.uDecay.value = CRT_CONFIG.phosphorPersistence * 0.25;
        renderer.setRenderTarget(dynRtB);
        renderer.render(persistScene, persistCam);
        renderer.setRenderTarget(prevTarget);

        const tmp = dynRtA!;
        dynRtA = dynRtB!;
        dynRtB = tmp;

        const bounds = computeContentBounds(dw, dh, dynamicCanvas.fitMode);
        activeBounds = bounds;
        activeRawTex = dynTexture;
        activeTint = dynamicCanvas.phosphorTint ? 1.0 : 0.0;

        screenMat.uniforms.uScreenTex.value = dynRtA.texture;
        screenMat.uniforms.uResolution.value.set(dw, dh);
        screenMat.uniforms.uContentBounds.value.set(bounds[0], bounds[1], bounds[2], bounds[3]);
        screenMat.uniforms.uScanlineCount.value = dynamicCanvas.scanlineCount ?? 360;
        screenMat.uniforms.uBloomStrength.value = CRT_CONFIG.bloomStrength;
        screenMat.uniforms.uPhosphorTintStrength.value = activeTint;
      } else if (framebuffer) {
        if (framebuffer.width !== fbWidth || framebuffer.height !== fbHeight) {
          fbWidth = framebuffer.width;
          fbHeight = framebuffer.height;
          fbBytes = new Uint8Array(fbWidth * fbHeight * 4);
          fbTexture.dispose();
          fbTexture = makeFbTexture(fbBytes, fbWidth, fbHeight);
          fbRtA.dispose();
          fbRtB.dispose();
          fbRtA = new THREE.WebGLRenderTarget(fbWidth, fbHeight, rtOpts);
          fbRtB = new THREE.WebGLRenderTarget(fbWidth, fbHeight, rtOpts);
          firstFbFrame = true;
        }
        if (framebuffer.data.length === fbBytes.length) {
          fbBytes.set(framebuffer.data);
          fbTexture.needsUpdate = true;
        }
        if (firstFbFrame) {
          firstFbFrame = false;
          renderer.setRenderTarget(fbRtA);
          renderer.clearColor();
          renderer.setRenderTarget(fbRtB);
          renderer.clearColor();
        }
        persistMat.uniforms.uCurrTex.value = fbTexture;
        persistMat.uniforms.uPrevTex.value = fbRtA.texture;
        persistMat.uniforms.uDecay.value = CRT_CONFIG.phosphorPersistence * 0.35;
        renderer.setRenderTarget(fbRtB);
        renderer.render(persistScene, persistCam);
        renderer.setRenderTarget(prevTarget);

        const tmp = fbRtA;
        fbRtA = fbRtB;
        fbRtB = tmp;

        const wantedFilter = framebuffer.crispPixels ? THREE.NearestFilter : THREE.LinearFilter;
        if (
          fbTexture.magFilter !== wantedFilter ||
          fbRtA.texture.magFilter !== wantedFilter ||
          fbRtB.texture.magFilter !== wantedFilter
        ) {
          fbTexture.minFilter = wantedFilter;
          fbTexture.magFilter = wantedFilter;
          fbTexture.needsUpdate = true;
          fbRtA.texture.minFilter = wantedFilter;
          fbRtA.texture.magFilter = wantedFilter;
          fbRtA.texture.needsUpdate = true;
          fbRtB.texture.minFilter = wantedFilter;
          fbRtB.texture.magFilter = wantedFilter;
          fbRtB.texture.needsUpdate = true;
        }

        activeRawTex = fbTexture;
        activeBounds = [0, 0, 1, 1];
        activeTint = framebuffer.phosphorTint ? 1.0 : 0.0;

        screenMat.uniforms.uScreenTex.value = fbRtA.texture;
        screenMat.uniforms.uResolution.value.set(framebuffer.width, framebuffer.height);
        screenMat.uniforms.uContentBounds.value.set(0, 0, 1, 1);
        screenMat.uniforms.uScanlineCount.value = 0;
        screenMat.uniforms.uBloomStrength.value =
          CRT_CONFIG.bloomStrength * (framebuffer.bloomScale ?? 1.0);
        screenMat.uniforms.uPhosphorTintStrength.value = activeTint;
      } else {
        rawTexture.needsUpdate = true;
        if (firstGridFrame) {
          firstGridFrame = false;
          renderer.setRenderTarget(gridRtA);
          renderer.clearColor();
          renderer.setRenderTarget(gridRtB);
          renderer.clearColor();
        }
        persistMat.uniforms.uCurrTex.value = rawTexture;
        persistMat.uniforms.uPrevTex.value = gridRtA.texture;
        persistMat.uniforms.uDecay.value = CRT_CONFIG.phosphorPersistence;
        renderer.setRenderTarget(gridRtB);
        renderer.render(persistScene, persistCam);
        renderer.setRenderTarget(prevTarget);

        const tmp = gridRtA;
        gridRtA = gridRtB;
        gridRtB = tmp;

        activeRawTex = rawTexture;
        activeBounds = [0, 0, 1, 1];
        activeTint = 0.0;

        screenMat.uniforms.uScreenTex.value = gridRtA.texture;
        screenMat.uniforms.uResolution.value.set(
          CRT_CONFIG.canvasWidth,
          CRT_CONFIG.canvasHeight
        );
        screenMat.uniforms.uContentBounds.value.set(0, 0, 1, 1);
        screenMat.uniforms.uScanlineCount.value = 0;
        screenMat.uniforms.uBloomStrength.value = CRT_CONFIG.bloomStrength;
        screenMat.uniforms.uPhosphorTintStrength.value = 0.0;
      }

      // Accumulate static phosphor exposure into offscreen burn-in buffer (never cleared on age=0)
      if (firstBurnFrame) {
        firstBurnFrame = false;
        renderer.setRenderTarget(burnInRtA);
        renderer.clearColor();
        renderer.setRenderTarget(burnInRtB);
        renderer.clearColor();
      }
      burnInMat.uniforms.uSignalTex.value = activeRawTex;
      burnInMat.uniforms.uPrevBurnTex.value = burnInRtA.texture;
      burnInMat.uniforms.uBounds.value.set(
        activeBounds[0],
        activeBounds[1],
        activeBounds[2],
        activeBounds[3]
      );
      burnInMat.uniforms.uPhosphorTintStrength.value = activeTint;
      burnInMat.uniforms.uRate.value = power.tubeLit > 0.2 ? Math.min(0.05, dt * 0.022) : 0.0;
      burnInMat.uniforms.uDecay.value = dt * 0.0004;
      renderer.setRenderTarget(burnInRtB);
      renderer.render(burnInScene, burnInCam);
      renderer.setRenderTarget(prevTarget);
      const tmpBurn = burnInRtA;
      burnInRtA = burnInRtB;
      burnInRtB = tmpBurn;
      screenMat.uniforms.uBurnInTex.value = burnInRtA.texture;

      // Update OSD overlay texture when dirty
      if (osd) {
        screenMat.uniforms.uOsdVisible.value = osd.visible ? 1.0 : 0.0;
        if (osd.canvas) {
          if (osdCanvasRef !== osd.canvas) {
            osdCanvasRef = osd.canvas;
            osdCanvasTexture?.dispose();
            osdCanvasTexture = new THREE.CanvasTexture(osd.canvas);
            osdCanvasTexture.minFilter = THREE.NearestFilter;
            osdCanvasTexture.magFilter = THREE.NearestFilter;
            osdCanvasTexture.wrapS = THREE.ClampToEdgeWrapping;
            osdCanvasTexture.wrapT = THREE.ClampToEdgeWrapping;
            osdCanvasTexture.generateMipmaps = false;
            osdCanvasTexture.anisotropy = 1;
            osdCanvasTexture.colorSpace = THREE.NoColorSpace;
          }
          if (osd.dirty && osdCanvasTexture) {
            osdCanvasTexture.needsUpdate = true;
          }
          if (osdCanvasTexture) {
            screenMat.uniforms.uOsdTex.value = osdCanvasTexture;
          }
        } else {
          screenMat.uniforms.uOsdTex.value = osdTexture;
          if (osd.dirty && osd.pixels.length === osdBytes.length) {
            osdBytes.set(osd.pixels);
            osdTexture.needsUpdate = true;
          }
        }
        const p = osd.params;
        screenMat.uniforms.uOsdBrightness.value = p.brightnessOffset;
        screenMat.uniforms.uOsdContrast.value = p.contrastScale;
        screenMat.uniforms.uOsdPos.value.set(p.posOffset[0], p.posOffset[1]);
        screenMat.uniforms.uOsdSize.value.set(p.sizeScale[0], p.sizeScale[1]);
        screenMat.uniforms.uOsdPincushion.value = p.pincushion;
        screenMat.uniforms.uOsdPinBalance.value = p.pinBalance;
        screenMat.uniforms.uOsdTrapezoid.value = p.trapezoid;
        screenMat.uniforms.uOsdParallelogram.value = p.parallelogram;
        screenMat.uniforms.uOsdRotation.value = p.rotation;
        screenMat.uniforms.uOsdColorGain.value.set(
          p.colorGain[0],
          p.colorGain[1],
          p.colorGain[2]
        );
        screenMat.uniforms.uOsdMoire.value = p.moireAmount;
      } else {
        screenMat.uniforms.uOsdVisible.value = 0.0;
      }

      // Update Aging uniforms (strictly neutral when aging is null or age === 0)
      if (aging) {
        screenMat.uniforms.uAge.value = aging.age;
        screenMat.uniforms.uCathodeBrightness.value = aging.cathodeBrightness;
        screenMat.uniforms.uCathodeContrast.value = aging.cathodeContrast;
        screenMat.uniforms.uCathodeGamma.value = aging.cathodeGamma;
        screenMat.uniforms.uGunBalance.value.set(
          aging.gunBalance[0],
          aging.gunBalance[1],
          aging.gunBalance[2]
        );
        screenMat.uniforms.uFocusSoftness.value = aging.focusSoftness;
        screenMat.uniforms.uExtraHalation.value = aging.extraHalation;
        screenMat.uniforms.uBurnInStrength.value = aging.burnInStrength;
        screenMat.uniforms.uConvergencePx.value = aging.convergencePx;
        screenMat.uniforms.uPurityStrength.value = aging.purityStrength;
        screenMat.uniforms.uHvSagAmount.value = aging.hvSagAmount;
        screenMat.uniforms.uAvgBrightness.value = avgBrightness;
        screenMat.uniforms.uCapWobble.value = aging.capWobble;
        screenMat.uniforms.uHumBarStrength.value = aging.humBarStrength;
        screenMat.uniforms.uSyncHiccup.value = aging.syncHiccup;
        screenMat.uniforms.uGeoDrift.value = aging.geoDrift;
        screenMat.uniforms.uSparkStrength.value = aging.sparkStrength;
        screenMat.uniforms.uGlassWear.value = aging.glassWear;
        screenMat.uniforms.uWarmupDim.value = aging.warmupDim;
        screenMat.uniforms.uWarmupShrink.value = aging.warmupShrink;
        screenMat.uniforms.uWarmupSoftness.value = aging.warmupSoftness;
        screenMat.uniforms.uDegaussEnv.value = aging.degaussEnvelope;
        screenMat.uniforms.uDegaussPhase.value = aging.degaussPhase;
        screenMat.uniforms.uBlanking.value = aging.blanking;
        screenMat.uniforms.uSyncRoll.value = aging.syncRoll;
      }

      screenMat.uniforms.uTime.value = elapsed;
      screenMat.uniforms.uAperture.value.set(power.apertureX, power.apertureY);
      screenMat.uniforms.uBeamGlow.value = power.beamGlow;
      screenMat.uniforms.uTubeLit.value = power.tubeLit;
      screenMat.uniforms.uFlash.value = flashIntensity;

      const pal = PHOSPHOR_PALETTES[phosphorMode];
      screenMat.uniforms.uPhosphorColor.value.setRGB(pal.rgb[0], pal.rgb[1], pal.rgb[2]);
      burnInMat.uniforms.uPhosphorColor.value.setRGB(pal.rgb[0], pal.rgb[1], pal.rgb[2]);
    },
    dispose: () => {
      rawTexture.dispose();
      fbTexture.dispose();
      osdTexture.dispose();
      osdCanvasTexture?.dispose();
      glassWearMap.dispose();
      fallbackLightMap?.dispose();
      dynTexture?.dispose();
      gridRtA.dispose();
      gridRtB.dispose();
      fbRtA.dispose();
      fbRtB.dispose();
      burnInRtA.dispose();
      burnInRtB.dispose();
      dynRtA?.dispose();
      dynRtB?.dispose();
      persistQuad.geometry.dispose();
      persistMat.dispose();
      burnInQuad.geometry.dispose();
      burnInMat.dispose();
      screenGeo.dispose();
      screenMat.dispose();
    },
  };
}
