import * as THREE from 'three';
import { CRT_CONFIG } from '../config';
import type { BezelProceduralMaps } from './crtTextures';

/**
 * LAYER 1: PROCEDURAL CHUNKY BEVELED CRT PLASTIC BEZEL
 * Models ONLY the beveled frame around the 4:3 screen (no monitor body, no room).
 * Lit exclusively by the CRT screen's blurred light map, average brightness,
 * dominant color, and glossy inner-lip specular reflections.
 */

export const SCREEN_WIDTH = 4.0;
export const SCREEN_HEIGHT = 3.0;

/**
 * Computes a point on a rounded rectangle perimeter at normalized parameter t in [0, 1).
 */
function sampleRoundedRect(
  halfW: number,
  halfH: number,
  radius: number,
  t: number
): [number, number] {
  const r = Math.min(radius, halfW * 0.45, halfH * 0.45);
  const straightW = Math.max(0.001, (halfW - r) * 2);
  const straightH = Math.max(0.001, (halfH - r) * 2);
  const arcLen = 0.5 * Math.PI * r;
  const total = straightW * 2 + straightH * 2 + arcLen * 4;

  let d = (((t % 1) + 1) % 1) * total;

  // Start at top-center? Easier: start at top-left straight start, go clockwise
  // Segment 1: Top edge (left -> right)
  if (d < straightW) {
    return [-halfW + r + d, halfH];
  }
  d -= straightW;

  // Segment 2: Top-right corner
  if (d < arcLen) {
    const a = (Math.PI / 2) * (1 - d / arcLen);
    return [halfW - r + Math.cos(a) * r, halfH - r + Math.sin(a) * r];
  }
  d -= arcLen;

  // Segment 3: Right edge (top -> bottom)
  if (d < straightH) {
    return [halfW, halfH - r - d];
  }
  d -= straightH;

  // Segment 4: Bottom-right corner
  if (d < arcLen) {
    const a = -(Math.PI / 2) * (d / arcLen);
    return [halfW - r + Math.cos(a) * r, -halfH + r + Math.sin(a) * r];
  }
  d -= arcLen;

  // Segment 5: Bottom edge (right -> left)
  if (d < straightW) {
    return [halfW - r - d, -halfH];
  }
  d -= straightW;

  // Segment 6: Bottom-left corner
  if (d < arcLen) {
    const a = -Math.PI / 2 - (Math.PI / 2) * (d / arcLen);
    return [-halfW + r + Math.cos(a) * r, -halfH + r + Math.sin(a) * r];
  }
  d -= arcLen;

  // Segment 7: Left edge (bottom -> top)
  if (d < straightH) {
    return [-halfW, -halfH + r + d];
  }
  d -= straightH;

  // Segment 8: Top-left corner
  const a = Math.PI - (Math.PI / 2) * (d / arcLen);
  return [-halfW + r + Math.cos(a) * r, halfH - r + Math.sin(a) * r];
}

function buildBezelGeometry(): THREE.BufferGeometry {
  const perimeterSegments = 176;
  const innerHalfW = SCREEN_WIDTH * 0.5;
  const innerHalfH = SCREEN_HEIGHT * 0.5;

  const thickness = CRT_CONFIG.bezelThickness;
  const chinExtra = CRT_CONFIG.bezelChinExtra;
  const depth = CRT_CONFIG.bezelDepth;

  const outerHalfW = innerHalfW + thickness;
  const outerHalfH = innerHalfH + thickness + chinExtra * 0.5;
  const outerOffsetY = -chinExtra * 0.35;

  // Cross-section profile: [radialBlend s (0=inner glass lip, 1=outer edge), zOffset, lipHighlightWeight]
  const profile: Array<[number, number, number]> = [
    [0.00, -0.145, 0.2],  // Deep edge meeting curved CRT glass
    [0.02, -0.075, 0.75], // Inner lip lower slope
    [0.08,  0.035, 1.00], // Inner lip mid bevel (catches glossy screen streak)
    [0.14,  0.115, 0.90], // Inner lip upper bevel
    [0.20,  0.145, 0.45], // Inner crest rounded shoulder
    [0.36,  0.162, 0.08], // Softly crowned front face
    [0.58,  0.158, 0.02], // Outer front face
    [0.78,  0.125, 0.00], // Outer bevel shoulder
    [0.90,  0.045, 0.00], // Outer rounded drop
    [0.97, -0.055, 0.00], // Outer side curve
    [1.00, -depth * 0.65, 0.00], // Rear edge fading into black
  ];

  const profCount = profile.length;
  const vertCount = perimeterSegments * profCount;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const screenUVs = new Float32Array(vertCount * 2);
  const edgeDists = new Float32Array(vertCount);
  const lipFactors = new Float32Array(vertCount);

  for (let i = 0; i < perimeterSegments; i++) {
    const t = i / perimeterSegments;
    const [ix, iy] = sampleRoundedRect(
      innerHalfW,
      innerHalfH,
      CRT_CONFIG.bezelInnerRadius,
      t
    );
    const [oxRaw, oyRaw] = sampleRoundedRect(
      outerHalfW,
      outerHalfH,
      CRT_CONFIG.bezelOuterRadius,
      t
    );
    const ox = oxRaw;
    const oy = oyRaw + outerOffsetY;

    // Slight CRT screen curvature Z match along inner lip
    const nx = ix / innerHalfW;
    const ny = iy / innerHalfH;
    const cornerDrop = 0.035 * (nx * nx + ny * ny) * 0.5;

    for (let j = 0; j < profCount; j++) {
      const [s, zBase, lipW] = profile[j];
      const vIdx = i * profCount + j;

      const px = ix + (ox - ix) * s;
      const py = iy + (oy - iy) * s;
      const pz = zBase - cornerDrop * (1 - s);

      positions[vIdx * 3] = px;
      positions[vIdx * 3 + 1] = py;
      positions[vIdx * 3 + 2] = pz;

      // World-scaled UVs for crisp tiling plastic grain
      uvs[vIdx * 2] = px * 0.75 + 0.5;
      uvs[vIdx * 2 + 1] = py * 0.75 + 0.5;

      // Nearest normalized coordinate on the 4:3 CRT screen
      screenUVs[vIdx * 2] = Math.min(1, Math.max(0, ix / SCREEN_WIDTH + 0.5));
      screenUVs[vIdx * 2 + 1] = Math.min(1, Math.max(0, iy / SCREEN_HEIGHT + 0.5));

      edgeDists[vIdx] = s;
      lipFactors[vIdx] = lipW;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < perimeterSegments; i++) {
    const nextI = (i + 1) % perimeterSegments;
    for (let j = 0; j < profCount - 1; j++) {
      const a = i * profCount + j;
      const b = nextI * profCount + j;
      const c = nextI * profCount + (j + 1);
      const d = i * profCount + (j + 1);

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aScreenUV', new THREE.BufferAttribute(screenUVs, 2));
  geometry.setAttribute('aEdgeDist', new THREE.BufferAttribute(edgeDists, 1));
  geometry.setAttribute('aLipFactor', new THREE.BufferAttribute(lipFactors, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return geometry;
}

export interface CrtBezelObject {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  dispose: () => void;
}

export function createCrtBezel(
  maps: BezelProceduralMaps,
  lightMap: THREE.Texture
): CrtBezelObject {
  const geometry = buildBezelGeometry();

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uLightMap: { value: lightMap },
      uAlbedoMap: { value: maps.albedoMap },
      uRoughnessMap: { value: maps.roughnessMap },
      uBumpMap: { value: maps.bumpMap },
      uAvgBrightness: { value: 0.0 },
      uDominantColor: { value: new THREE.Color(0.2, 1.0, 0.4) },
      uGlossiness: { value: CRT_CONFIG.bezelGlossiness },
      uLightReach: { value: CRT_CONFIG.bezelLightReach },
      uPowerOn: { value: 0.0 },
      uBezelYellowing: { value: 0.0 },
      uAmbientGlowScale: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aScreenUV;
      attribute float aEdgeDist;
      attribute float aLipFactor;

      varying vec2 vUv;
      varying vec2 vScreenUV;
      varying float vEdgeDist;
      varying float vLipFactor;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vScreenUV = aScreenUV;
        vEdgeDist = aEdgeDist;
        vLipFactor = aLipFactor;

        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLightMap;
      uniform sampler2D uAlbedoMap;
      uniform sampler2D uRoughnessMap;
      uniform sampler2D uBumpMap;
      uniform float uAvgBrightness;
      uniform vec3 uDominantColor;
      uniform float uGlossiness;
      uniform float uLightReach;
      uniform float uPowerOn;
      uniform float uBezelYellowing;
      uniform float uAmbientGlowScale;

      varying vec2 vUv;
      varying vec2 vScreenUV;
      varying float vEdgeDist;
      varying float vLipFactor;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        // Sample procedural plastic albedo, roughness, and fine surface micro-bump
        vec3 plasticAlbedo = texture2D(uAlbedoMap, vUv * 2.2).rgb;
        float roughSample = texture2D(uRoughnessMap, vUv * 2.2).r;
        // Subtle plastic yellowing/darkening & matte wear with age (material only)
        vec3 agedPlastic = plasticAlbedo * vec3(1.06, 1.01, 0.80) * 0.88 + vec3(0.035, 0.024, 0.004);
        plasticAlbedo = mix(plasticAlbedo, agedPlastic, uBezelYellowing);
        roughSample = mix(roughSample, min(0.92, roughSample + 0.14), uBezelYellowing);
        float bumpC = texture2D(uBumpMap, vUv * 3.5).r;
        float bumpX = texture2D(uBumpMap, vUv * 3.5 + vec2(0.004, 0.0)).r;
        float bumpY = texture2D(uBumpMap, vUv * 3.5 + vec2(0.0, 0.004)).r;

        vec3 N = normalize(vNormalWorld + vec3((bumpC - bumpX) * 0.25, (bumpC - bumpY) * 0.25, 0.0));
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Local screen light from nearest edge + wider screen area samples
        vec3 edgeLight = texture2D(uLightMap, vScreenUV).rgb;
        vec3 midLight = texture2D(uLightMap, mix(vScreenUV, vec2(0.5), 0.30)).rgb;
        vec3 farLight = texture2D(uLightMap, mix(vScreenUV, vec2(0.5), 0.65)).rgb;

        // Boost sparse text screen energy smoothly so dark text-only frames still softly kiss the bezel
        vec3 screenGlow = uDominantColor * uAvgBrightness;

        vec3 nearestScreenPos = vec3(
          (vScreenUV.x - 0.5) * 4.0,
          (vScreenUV.y - 0.5) * 3.0,
          -0.06
        );
        vec3 centerScreenPos = vec3(0.0, 0.0, 0.12);

        vec3 L1 = normalize(nearestScreenPos - vWorldPos);
        vec3 L2 = normalize(centerScreenPos - vWorldPos);

        float distToEdge = length(nearestScreenPos - vWorldPos);
        float attenEdge = 1.0 / (1.0 + distToEdge * distToEdge * 1.4);
        float outerFalloff = pow(1.0 - smoothstep(0.02, 1.0, vEdgeDist), 1.15);

        // Soft wrap diffuse for realistic plastic scatter from the glass
        float ndl1 = max(dot(N, L1) * 0.55 + 0.45, 0.0);
        float ndl2 = max(dot(N, L2) * 0.45 + 0.55, 0.0);

        vec3 localIrradiance =
          edgeLight * ndl1 * attenEdge * 3.8 +
          midLight * ndl2 * 1.65 +
          farLight * 0.85 +
          screenGlow * 1.15;

        // Diffuse plastic shading driven ONLY by screen light
        vec3 diffuse = plasticAlbedo * localIrradiance * outerFalloff * uLightReach;

        // Glossy specular highlights + dedicated inner-lip specular streak
        float roughness = clamp(roughSample, 0.14, 0.82);
        float shininess = mix(10.0, 72.0, (1.0 - roughness) * uGlossiness);

        vec3 H1 = normalize(L1 + V);
        vec3 H2 = normalize(L2 + V);
        float spec1 = pow(max(dot(N, H1), 0.0), shininess);
        float spec2 = pow(max(dot(N, H2), 0.0), shininess * 0.55);

        // Fresnel grazing boost on glossy plastic
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);

        // Inner lip catches a sharp, glossy specular streak aligned to screen edge brightness
        vec3 lipSpecular = (edgeLight * 1.8 + screenGlow * 0.7) * spec1 * (0.35 + vLipFactor * 2.2) * uGlossiness * attenEdge;
        vec3 faceSpecular = (midLight * 0.9 + screenGlow * 1.2) * spec2 * 0.42 * uGlossiness * outerFalloff;
        vec3 rimBounce = (edgeLight * 0.5 + screenGlow) * fresnel * outerFalloff * 0.45;
        vec3 innerRimGlow = edgeLight * (0.24 + 0.56 * vLipFactor) * exp(-vEdgeDist * 13.0) * 0.42;

        vec3 color = (diffuse + lipSpecular + faceSpecular + rimBounce + innerRimGlow) * uPowerOn * uAmbientGlowScale;

        // Smooth fade to pure black at outer edge so no hard silhouette cuts against #000
        float outerMask = 1.0 - smoothstep(0.84, 1.0, vEdgeDist);
        color *= outerMask;

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CRTBezel';

  return {
    mesh,
    material,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
