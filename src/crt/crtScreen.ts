import * as THREE from 'three';
import { CRT_CONFIG, PHOSPHOR_PALETTES, type PhosphorMode } from '../config';
import type { DynamicCanvasFrame, DynamicFitMode, FramebufferFrame } from '../engine/gameInterface';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from './crtBezel';

/**
 * LAYER 1: CRT SCREEN GLASS, PERSISTENCE & POST-PROCESSING SHADER
 * Supports 640x400 character-grid canvas mode, fixed-size RGBA framebuffer
 * mode (e.g. 256x240 NES / 320x200 VGA), and arbitrary-size dynamic canvas mode
 * with 4:3 fit/stretch aspect mapping and fixed screen-space scanlines.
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
  beamGlow: number;  // Horizontal line / dot glow intensity 0..1
  tubeLit: number;   // Overall tube glow 0..1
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
    dynamicCanvas?: DynamicCanvasFrame | null
  ) => void;
  dispose: () => void;
}

export function createCrtScreen(sourceCanvas: HTMLCanvasElement): CrtScreenObject {
  // 1. Source 640x400 CanvasTexture (grid mode) with LINEAR filtering
  const rawTexture = new THREE.CanvasTexture(sourceCanvas);
  rawTexture.minFilter = THREE.LinearFilter;
  rawTexture.magFilter = THREE.LinearFilter;
  rawTexture.wrapS = THREE.ClampToEdgeWrapping;
  rawTexture.wrapT = THREE.ClampToEdgeWrapping;
  rawTexture.generateMipmaps = false;
  rawTexture.colorSpace = THREE.NoColorSpace;

  // 2. Dedicated DataTexture (framebuffer mode, resized dynamically to 256x240 or 320x200) with LINEAR filtering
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

  // 4. Curved CRT glass mesh tucked slightly behind the bezel's inner lip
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
      uVignetteStrength: { value: CRT_CONFIG.vignetteStrength },
      uFlickerAmount: { value: CRT_CONFIG.flickerAmount },
      uRollingBandStrength: { value: CRT_CONFIG.rollingBandStrength },
      uGlassReflectionStrength: { value: CRT_CONFIG.glassReflectionStrength },
      uResolution: { value: new THREE.Vector2(CRT_CONFIG.canvasWidth, CRT_CONFIG.canvasHeight) },
      uContentBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uScanlineCount: { value: 0 },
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
      uniform float uVignetteStrength;
      uniform float uFlickerAmount;
      uniform float uRollingBandStrength;
      uniform float uGlassReflectionStrength;
      uniform vec2 uResolution;
      uniform vec4 uContentBounds;
      uniform float uScanlineCount;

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
        // Normalize at edge midpoints so [0,1] stretches cleanly up to the bezel inner lip
        vec2 warped = centered * ((1.0 + k * r2) / (1.0 + k * 0.94));
        return warped * 0.5 + 0.5;
      }

      void main() {
        // 1. Subtle barrel distortion
        vec2 uv = barrelDistort(vUv, uCurvature);

        // Power-on / Power-off CRT aperture window (collapses vertically then horizontally to a dot)
        float winX = 1.0 - smoothstep(uAperture.x - 0.012, uAperture.x + 0.012, abs(uv.x - 0.5));
        float winY = 1.0 - smoothstep(uAperture.y - 0.012, uAperture.y + 0.012, abs(uv.y - 0.5));
        float powerWindow = winX * winY;

        // Horizontal line / collapsing dot electron beam flare
        float lineBeam = exp(-abs(uv.y - 0.5) * 90.0) * winX;
        float dotBeam = exp(-dot(uv - 0.5, uv - 0.5) * 320.0);
        float collapseFactor = 1.0 - smoothstep(0.01, 0.14, uAperture.x);
        float beamFlare = mix(lineBeam, dotBeam * 1.45, collapseFactor) * uBeamGlow;

        // Rounded glass mask matching bezel inner lip (seamless edge fit)
        float glassMask = roundedRectMask(uv, vec2(0.502, 0.502), 0.022);

        // Map screen-space uv into active content rect (for fit letterboxing/pillarboxing)
        vec2 boundsSize = max(vec2(0.0001), uContentBounds.zw - uContentBounds.xy);
        vec2 contentUv = (uv - uContentBounds.xy) / boundsSize;
        float inContent =
          step(uContentBounds.x, uv.x) * step(uv.x, uContentBounds.z) *
          step(uContentBounds.y, uv.y) * step(uv.y, uContentBounds.w);

        // 2. Tiny radial chromatic aberration growing toward screen edges
        vec2 radial = uv - 0.5;
        float edgeR2 = dot(radial, radial);
        vec2 caOffset = radial * (uChromaticAberration * (0.4 + edgeR2 * 3.2));

        float rSample = texture2D(uScreenTex, clamp(contentUv + caOffset, 0.0, 1.0)).r;
        float gSample = texture2D(uScreenTex, clamp(contentUv, 0.0, 1.0)).g;
        float bSample = texture2D(uScreenTex, clamp(contentUv - caOffset, 0.0, 1.0)).b;
        vec3 baseColor = vec3(rSample, gSample, bSample);

        // 3. Soft multi-tap bloom on bright pixels
        vec2 texel = 1.0 / uResolution;
        vec3 bloom = vec3(0.0);
        bloom += texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 1.6, 0.0), 0.0, 1.0)).rgb;
        bloom += texture2D(uScreenTex, clamp(contentUv - vec2(texel.x * 1.6, 0.0), 0.0, 1.0)).rgb;
        bloom += texture2D(uScreenTex, clamp(contentUv + vec2(0.0, texel.y * 1.5), 0.0, 1.0)).rgb;
        bloom += texture2D(uScreenTex, clamp(contentUv - vec2(0.0, texel.y * 1.5), 0.0, 1.0)).rgb;
        bloom += texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 2.4, texel.y * 2.1), 0.0, 1.0)).rgb * 0.6;
        bloom += texture2D(uScreenTex, clamp(contentUv - vec2(texel.x * 2.4, texel.y * 2.1), 0.0, 1.0)).rgb * 0.6;
        bloom += texture2D(uScreenTex, clamp(contentUv + vec2(-texel.x * 2.4, texel.y * 2.1), 0.0, 1.0)).rgb * 0.6;
        bloom += texture2D(uScreenTex, clamp(contentUv + vec2(texel.x * 2.4, -texel.y * 2.1), 0.0, 1.0)).rgb * 0.6;
        bloom /= 6.4;

        vec3 phosphorGlow = (baseColor + bloom * (uBloomStrength * 0.72)) * inContent;

        // Optional monochrome phosphor tint (used when F toggles tint ON in framebuffer mode)
        float monoLum = dot(phosphorGlow, vec3(0.2126, 0.7152, 0.0722));
        vec3 monoTinted = uPhosphorColor * (monoLum * 1.15);
        phosphorGlow = mix(phosphorGlow, monoTinted, uPhosphorTintStrength);

        // 4. Soft sine-based horizontal scanlines:
        //    Fixed screen-space density when uScanlineCount > 0 (zero moire at any SWF size),
        //    otherwise locked to source rows (400 grid or 240 NES).
        float isDynamicScan = step(0.5, uScanlineCount);
        float scanRows = mix(uResolution.y, uScanlineCount, isDynamicScan);
        float scanStr = mix(uScanlineStrength, min(uScanlineStrength, 0.11), isDynamicScan);
        float rowCoord = uv.y * scanRows;
        float rowDeriv = fwidth(rowCoord);
        float scanAA = 1.0 - smoothstep(0.42, 0.88, rowDeriv);
        float scanWave = 0.5 + 0.5 * cos(rowCoord * 6.2831853);
        float scanFactor = 1.0 - scanStr * (1.0 - scanWave) * scanAA;
        phosphorGlow *= scanFactor;

        // 5. Very faint soft RGB triad mask (5-8% max, Nyquist-safe)
        float triadCols = mix(uResolution.x * 0.65, 480.0 * 0.65, isDynamicScan);
        float colCoord = uv.x * triadCols;
        float triadAA = 1.0 - smoothstep(0.4, 0.85, fwidth(colCoord));
        float phase = colCoord * 6.2831853;
        vec3 triad = 1.0 - uTriadStrength * triadAA * (0.5 - 0.5 * vec3(
          cos(phase),
          cos(phase - 2.0943951),
          cos(phase - 4.1887902)
        ));
        phosphorGlow *= triad;

        // 6. Gentle flicker (1-2%) + faint wide slow rolling brightness band
        float flicker = 1.0 + uFlickerAmount * (
          sin(uTime * 19.3) * 0.55 +
          sin(uTime * 37.1) * 0.30 +
          sin(uTime * 7.7) * 0.15
        );
        float rollPos = fract(uTime * 0.11);
        float rollDist = abs(fract(uv.y - rollPos + 0.5) - 0.5);
        float rollingBand = 1.0 + uRollingBandStrength * smoothstep(0.24, 0.0, rollDist);
        phosphorGlow *= flicker * rollingBand;

        // Apply power window, collapse beam flare, and flash glow
        vec3 beamHue = mix(vec3(0.85, 0.92, 1.0), uPhosphorColor, 0.55);
        phosphorGlow = phosphorGlow * powerWindow + beamHue * beamFlare * 1.5;
        vec3 flashHue = mix(vec3(1.0, 0.88, 0.65), uPhosphorColor, max(uPhosphorTintStrength, step(uResolution.x, 300.0) < 0.0 ? 0.0 : 0.0));
        phosphorGlow += flashHue * uFlash * 0.14 * powerWindow;

        // Subtle dark glass base phosphor tint
        vec3 tubeBase = vec3(0.012, 0.015, 0.013);
        vec3 screenLit = tubeBase * (0.2 + 0.8 * uTubeLit) + phosphorGlow;

        // 7. Slight corner vignette
        float vig = 1.0 - uVignetteStrength * pow(edgeR2 * 2.1, 1.35);
        screenLit *= clamp(vig, 0.45, 1.0);

        // 8. Faint glass reflection highlight in upper-left corner
        vec2 reflPos = uv - vec2(0.16, 0.84);
        float reflShape = exp(-dot(reflPos * vec2(1.4, 2.3), reflPos * vec2(1.4, 2.3)) * 18.0);
        float reflStreak = exp(-pow((uv.x * 0.7 + (1.0 - uv.y) * 1.1) - 0.24, 2.0) * 55.0) * smoothstep(0.55, 0.95, uv.y) * smoothstep(0.55, 0.05, uv.x);
        float glassReflect = (reflShape * 0.65 + reflStreak * 0.55) * uGlassReflectionStrength;
        screenLit += vec3(0.75, 0.85, 0.80) * glassReflect;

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
      _dt,
      elapsed,
      power,
      phosphorMode,
      flashIntensity,
      framebuffer,
      dynamicCanvas = null
    ) => {
      const prevTarget = renderer.getRenderTarget();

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

        const [bx0, by0, bx1, by1] = computeContentBounds(dw, dh, dynamicCanvas.fitMode);
        screenMat.uniforms.uScreenTex.value = dynRtA.texture;
        screenMat.uniforms.uResolution.value.set(dw, dh);
        screenMat.uniforms.uContentBounds.value.set(bx0, by0, bx1, by1);
        screenMat.uniforms.uScanlineCount.value = dynamicCanvas.scanlineCount ?? 360;
        screenMat.uniforms.uBloomStrength.value = CRT_CONFIG.bloomStrength;
        screenMat.uniforms.uPhosphorTintStrength.value = dynamicCanvas.phosphorTint ? 1.0 : 0.0;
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
        screenMat.uniforms.uScreenTex.value = fbRtA.texture;
        screenMat.uniforms.uResolution.value.set(framebuffer.width, framebuffer.height);
        screenMat.uniforms.uContentBounds.value.set(0, 0, 1, 1);
        screenMat.uniforms.uScanlineCount.value = 0;
        screenMat.uniforms.uBloomStrength.value =
          CRT_CONFIG.bloomStrength * (framebuffer.bloomScale ?? 1.0);
        screenMat.uniforms.uPhosphorTintStrength.value = framebuffer.phosphorTint ? 1.0 : 0.0;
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

      screenMat.uniforms.uTime.value = elapsed;
      screenMat.uniforms.uAperture.value.set(power.apertureX, power.apertureY);
      screenMat.uniforms.uBeamGlow.value = power.beamGlow;
      screenMat.uniforms.uTubeLit.value = power.tubeLit;
      screenMat.uniforms.uFlash.value = flashIntensity;

      const pal = PHOSPHOR_PALETTES[phosphorMode];
      screenMat.uniforms.uPhosphorColor.value.setRGB(pal.rgb[0], pal.rgb[1], pal.rgb[2]);
    },
    dispose: () => {
      rawTexture.dispose();
      fbTexture.dispose();
      dynTexture?.dispose();
      gridRtA.dispose();
      gridRtB.dispose();
      fbRtA.dispose();
      fbRtB.dispose();
      dynRtA?.dispose();
      dynRtB?.dispose();
      persistQuad.geometry.dispose();
      persistMat.dispose();
      screenGeo.dispose();
      screenMat.dispose();
    },
  };
}
