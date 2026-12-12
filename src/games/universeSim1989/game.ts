import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { UniverseAudio } from './audio';
import { UNIVERSE_CONFIG } from './constants';
import {
  generateSystem,
  getSystemSummary,
  type CelestialBody,
  type StarSystemData,
  type StarSystemSummary,
} from './galaxy';
import {
  applyLocalRotation,
  AU_METERS,
  formatDistance,
  formatSpeed,
  getCameraBasis,
  LY_METERS,
  quatConjugate,
  quatFromAxisAngle,
  quatIdentity,
  quatMultiply,
  quatNormalize,
  quatRotateVec,
  vec3,
  vec3AddScaled,
  vec3Cross,
  vec3Distance,
  vec3Length,
  vec3Normalize,
  vec3Sub,
  type Quatd,
  type Vec3d,
} from './mathUnits';
import { computeSystemBodyPositions, sampleOrbitArc } from './orbits';
import {
  drawFlightHud,
  drawScanPanel,
  drawStarCatalogMap,
  renderLandingPlaceholder,
  type UniverseUiMode,
} from './ui';
import { VgaRasterizer } from './vgaRasterizer';

/**
 * ============================================================================
 * UNIVERSE SIM 1989 — GAME MODULE (LAYER 3)
 * 1:1 double-precision space simulator rendering to a 320x200 256-color VGA
 * framebuffer fed to the CRT shell.
 * ============================================================================
 */

export function computeLandingAllowed(body: CelestialBody, distCenterM: number): {
  allowed: boolean;
  altitudeM: number;
} {
  const altitudeM = Math.max(0, distCenterM - body.radiusM);
  if (body.kind === 'star' || body.kind === 'blackhole' || body.kind === 'gas_giant') {
    return { allowed: false, altitudeM };
  }
  const threshold = Math.max(
    UNIVERSE_CONFIG.landMaxAltitudeMeters,
    body.radiusM * UNIVERSE_CONFIG.landMaxRadiusRatio
  );
  return { allowed: altitudeM <= threshold, altitudeM };
}

export function computeAdaptiveSpeed(nearestSurfaceDistM: number, manualScale: number): number {
  const base = Math.max(
    UNIVERSE_CONFIG.baseSurfaceSpeedMps,
    nearestSurfaceDistM * UNIVERSE_CONFIG.distanceSpeedFactor
  );
  return Math.max(
    UNIVERSE_CONFIG.minTravelSpeedMps,
    Math.min(UNIVERSE_CONFIG.maxInterstellarSpeedMps, base * manualScale)
  );
}

/**
 * Orbits ship position and orientation around a selected target point in double precision
 * using the camera's current up and right axes.
 */
export function orbitAroundPoint(
  shipPos: Vec3d,
  shipQuat: Quatd,
  targetPos: Vec3d,
  dx: number,
  dy: number
): { pos: Vec3d; quat: Quatd } {
  const offset = vec3Sub(shipPos, targetPos);
  if (vec3Length(offset) < 1) {
    return { pos: { ...shipPos }, quat: { ...shipQuat } };
  }
  const { right, up } = getCameraBasis(shipQuat);
  const azim = -dx * 0.0065;
  const elev = -dy * 0.0065;
  const qYaw = quatFromAxisAngle(up.x, up.y, up.z, azim);
  const qPitch = quatFromAxisAngle(right.x, right.y, right.z, elev);
  const qOrbit = quatMultiply(qYaw, qPitch);
  const rotatedOffset = quatRotateVec(qOrbit, offset);
  return {
    pos: {
      x: targetPos.x + rotatedOffset.x,
      y: targetPos.y + rotatedOffset.y,
      z: targetPos.z + rotatedOffset.z,
    },
    quat: quatMultiply(qOrbit, shipQuat),
  };
}

export class UniverseSim1989Game implements GameModule {
  public readonly id = 'universe';
  public readonly title = 'UNIVERSE SIM 1989';
  public readonly subtitle = '1:1 VGA GALAXY';
  public readonly available = true;

  public uiMode: UniverseUiMode = 'flight';
  public activeSystemIndex = UNIVERSE_CONFIG.homeSystemIndex;
  public currentSystem: StarSystemData;
  public targetBodyIndex = 2; // Terra Nova in Solaris-0
  public targetSystemIndex: number | null = null;
  public wireframe = false;
  public timeWarpIdx = 0;
  public simTimeSec = 0;

  // Ship state in DOUBLE PRECISION meters
  // galaxyOriginM is the active system's center; shipSystemPosM is ship position relative to activeSystem
  public shipSystemPosM: Vec3d = vec3();
  public shipQuat: Quatd = quatIdentity();
  public velocityMps: Vec3d = vec3();
  public manualScale = 1.0;
  public currentSpeedMps = 0;

  // Autopilot warp state
  public autopilotActive = false;
  private autopilotMode: 'system' | 'body' = 'system';
  private autopilotDestSystemIdx = 0;
  private autopilotDestBodyIdx = 0;

  // Catalog / Map UI state
  public systemsCatalog: StarSystemSummary[] = [];
  public catalogCursor = 0;
  private mapSpin = 0;

  // Landing stub state
  private landingBody: CelestialBody | null = null;
  private landingAltitudeM = 0;

  // Status banner
  private statusBanner = '';
  private statusTimer = 0;

  // Mouse steering state: LMB = look, RMB = orbit around selected object, Wheel = speed
  private dragButton: 0 | 2 | null = null;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private pendingLookDx = 0;
  private pendingLookDy = 0;
  private pendingOrbitDx = 0;
  private pendingOrbitDy = 0;
  private pendingWheelFactor = 1.0;
  private speedKeyHoldTimer = 0;

  private ctx: GameContext | null = null;
  private rasterizer = new VgaRasterizer();
  private audio = new UniverseAudio();
  private bodyPositions: Vec3d[] = [];

  constructor() {
    for (let i = 0; i < UNIVERSE_CONFIG.galaxySystemCount; i++) {
      this.systemsCatalog.push(getSystemSummary(i));
    }
    this.currentSystem = generateSystem(UNIVERSE_CONFIG.homeSystemIndex);
  }

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.uiMode = 'flight';
    this.wireframe = false;
    this.timeWarpIdx = 0;
    this.simTimeSec = 0;
    this.manualScale = 1.0;
    this.velocityMps = vec3();
    this.currentSpeedMps = 0;
    this.autopilotActive = false;
    this.targetSystemIndex = null;
    this.catalogCursor = 0;
    this.statusBanner = '';
    this.statusTimer = 0;
    this.dragButton = null;
    this.pendingLookDx = 0;
    this.pendingLookDy = 0;
    this.pendingOrbitDx = 0;
    this.pendingOrbitDy = 0;
    this.pendingWheelFactor = 1.0;
    this.speedKeyHoldTimer = 0;

    this.activeSystemIndex = UNIVERSE_CONFIG.homeSystemIndex;
    this.currentSystem = generateSystem(this.activeSystemIndex);
    this.bodyPositions = computeSystemBodyPositions(this.currentSystem.bodies, this.simTimeSec);

    // Spawn near Terra Nova (index 2) on its sunlit side facing the planet + Selene
    this.targetBodyIndex = Math.min(2, this.currentSystem.bodies.length - 1);
    this.spawnNearBody(this.targetBodyIndex, 2.8);

    this.audio.unlock(ctx.audio);
    this.attachPointerHooks();
  }

  private spawnNearBody(bodyIdx: number, radiusMult = 2.8): void {
    const body = this.currentSystem.bodies[bodyIdx] ?? this.currentSystem.bodies[0];
    const bPos = this.bodyPositions[bodyIdx] ?? vec3();
    const starPos = this.bodyPositions[0] ?? vec3();

    // Sunlit offset vector toward star + slight oblique angle for dramatic crescent lighting
    const toStar = vec3Normalize(vec3Sub(starPos, bPos));
    const side = vec3Normalize(vec3Cross(toStar, { x: 0, y: 1, z: 0 }));
    const offsetDir = vec3Normalize({
      x: toStar.x * 0.72 + side.x * 0.65,
      y: 0.18,
      z: toStar.z * 0.72 + side.z * 0.65,
    });

    const spawnDist = Math.max(body.radiusM * radiusMult, body.radiusM + 4_000_000);
    this.shipSystemPosM = {
      x: bPos.x + offsetDir.x * spawnDist,
      y: bPos.y + offsetDir.y * spawnDist,
      z: bPos.z + offsetDir.z * spawnDist,
    };

    this.faceWorldPoint(bPos);
  }

  private faceWorldPoint(targetPos: Vec3d): void {
    const dir = vec3Normalize(vec3Sub(targetPos, this.shipSystemPosM));
    // Build camera rotation where -Z = dir, +Y ≈ world up
    const worldUp: Vec3d = Math.abs(dir.y) > 0.96 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
    const right = vec3Normalize(vec3Cross(dir, worldUp));
    const up = vec3Normalize(vec3Cross(right, dir));

    // Rotation matrix columns: right (+X), up (+Y), -dir (+Z)
    const m00 = right.x, m01 = up.x, m02 = -dir.x;
    const m10 = right.y, m11 = up.y, m12 = -dir.y;
    const m20 = right.z, m21 = up.z, m22 = -dir.z;

    const trace = m00 + m11 + m22;
    let qx = 0, qy = 0, qz = 0, qw = 1;
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1.0);
      qw = 0.25 / s;
      qx = (m21 - m12) * s;
      qy = (m02 - m20) * s;
      qz = (m10 - m01) * s;
    } else if (m00 > m11 && m00 > m22) {
      const s = 2.0 * Math.sqrt(1.0 + m00 - m11 - m22);
      qw = (m21 - m12) / s;
      qx = 0.25 * s;
      qy = (m01 + m10) / s;
      qz = (m02 + m20) / s;
    } else if (m11 > m22) {
      const s = 2.0 * Math.sqrt(1.0 + m11 - m00 - m22);
      qw = (m02 - m20) / s;
      qx = (m01 + m10) / s;
      qy = 0.25 * s;
      qz = (m12 + m21) / s;
    } else {
      const s = 2.0 * Math.sqrt(1.0 + m22 - m00 - m11);
      qw = (m10 - m01) / s;
      qx = (m02 + m20) / s;
      qy = (m12 + m21) / s;
      qz = 0.25 * s;
    }

    this.shipQuat = quatNormalize({ x: qx, y: qy, z: qz, w: qw });
  }

  private attachPointerHooks(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('contextmenu', this.onContextMenu, true);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private detachPointerHooks(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('contextmenu', this.onContextMenu, true);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  private onContextMenu = (e: MouseEvent): void => {
    if (!this.ctx) return;
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.uiMode !== 'flight') return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    this.audio.unlock(this.ctx?.audio);
    if (e.button === 0 || e.button === 2) {
      this.dragButton = e.button;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.uiMode !== 'flight' || this.dragButton === null) return;
    // Also check live buttons bitmask in case mouseup occurred outside iframe
    if (this.dragButton === 0 && (e.buttons & 1) === 0) {
      this.dragButton = null;
      return;
    }
    if (this.dragButton === 2 && (e.buttons & 2) === 0) {
      this.dragButton = null;
      return;
    }

    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;

    if (this.dragButton === 0) {
      this.pendingLookDx += dx;
      this.pendingLookDy += dy;
    } else if (this.dragButton === 2) {
      this.pendingOrbitDx += dx;
      this.pendingOrbitDy += dy;
    }
  };

  private onPointerUp = (): void => {
    this.dragButton = null;
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.ctx || this.uiMode !== 'flight') return;
    e.preventDefault();
    if (e.deltaY === 0) return;
    const notches = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
    const dir = e.deltaY < 0 ? 1 : -1;
    this.pendingWheelFactor *= Math.pow(UNIVERSE_CONFIG.wheelSpeedStepRatio, dir * notches);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab' && this.ctx) {
      e.preventDefault();
    }
  };

  public getShipGalaxyPos(): Vec3d {
    const origin = this.currentSystem.summary.positionM;
    return {
      x: origin.x + this.shipSystemPosM.x,
      y: origin.y + this.shipSystemPosM.y,
      z: origin.z + this.shipSystemPosM.z,
    };
  }

  private findNearestBody(): { index: number; surfaceDistM: number; centerDistM: number } {
    let bestIdx = 0;
    let bestSurf = Infinity;
    let bestCenter = Infinity;

    for (let i = 0; i < this.currentSystem.bodies.length; i++) {
      const b = this.currentSystem.bodies[i];
      const pos = this.bodyPositions[i];
      const dCenter = vec3Distance(this.shipSystemPosM, pos);
      const dSurf = Math.max(0, dCenter - b.radiusM);
      if (dSurf < bestSurf) {
        bestSurf = dSurf;
        bestIdx = i;
        bestCenter = dCenter;
      }
    }
    return { index: bestIdx, surfaceDistM: bestSurf, centerDistM: bestCenter };
  }

  private setStatus(msg: string, duration = 2.2): void {
    this.statusBanner = msg;
    this.statusTimer = duration;
  }

  public onEscapePressed(): boolean {
    if (this.uiMode !== 'flight') {
      this.uiMode = 'flight';
      this.audio.playBlip(520, 0.04);
      return true;
    }
    return false;
  }

  /**
   * Clearly marked LAND stub entry point — checks altitude against targeted/nearest solid body
   * and enters the landing placeholder screen when close enough.
   */
  public enterLandingStub(bodyIndex: number): boolean {
    const body = this.currentSystem.bodies[bodyIndex];
    const pos = this.bodyPositions[bodyIndex];
    if (!body || !pos) return false;

    const dCenter = vec3Distance(this.shipSystemPosM, pos);
    const check = computeLandingAllowed(body, dCenter);
    if (body.kind === 'star' || body.kind === 'blackhole' || body.kind === 'gas_giant') {
      this.audio.playBlocked();
      this.setStatus(`CANNOT LAND ON ${body.kind.toUpperCase()}`, 2.2);
      return false;
    }
    if (!check.allowed) {
      this.audio.playBlocked();
      this.setStatus(`TOO FAR TO LAND (${formatDistance(check.altitudeM)})`, 2.4);
      return false;
    }

    this.landingBody = body;
    this.landingAltitudeM = check.altitudeM;
    this.uiMode = 'landing';
    this.velocityMps = vec3();
    this.currentSpeedMps = 0;
    this.autopilotActive = false;
    this.audio.playScanChirp();
    return true;
  }

  public adjustTravelSpeedScale(factor: number, nearestSurfaceDistM: number, showBanner = true): number {
    const base = Math.max(
      UNIVERSE_CONFIG.baseSurfaceSpeedMps,
      nearestSurfaceDistM * UNIVERSE_CONFIG.distanceSpeedFactor
    );
    const minScale = Math.max(UNIVERSE_CONFIG.minManualScale, UNIVERSE_CONFIG.minTravelSpeedMps / base);
    const maxScale = Math.min(UNIVERSE_CONFIG.maxManualScale, UNIVERSE_CONFIG.maxInterstellarSpeedMps / base);
    this.manualScale = Math.max(minScale, Math.min(maxScale, this.manualScale * factor));
    const effective = computeAdaptiveSpeed(nearestSurfaceDistM, this.manualScale);
    if (showBanner) {
      const label =
        effective >= UNIVERSE_CONFIG.maxInterstellarSpeedMps * 0.995
          ? 'SPEED: 100MPC/S (326MLY/S)'
          : `SPEED: ${formatSpeed(effective)}`;
      this.setStatus(label, 1.4);
    }
    return effective;
  }

  public engageSystemAutopilot(systemIdx: number): void {
    if (systemIdx === this.activeSystemIndex) {
      this.uiMode = 'flight';
      this.targetSystemIndex = null;
      this.autopilotActive = true;
      this.autopilotMode = 'body';
      this.autopilotDestBodyIdx = this.targetBodyIndex;
      this.audio.playWarpEngage();
      this.setStatus(`AUTOPILOT: ${this.currentSystem.bodies[this.targetBodyIndex]?.name ?? 'STAR'}`, 2.0);
      return;
    }
    this.targetSystemIndex = systemIdx;
    this.autopilotDestSystemIdx = systemIdx;
    this.autopilotMode = 'system';
    this.autopilotActive = true;
    this.uiMode = 'flight';
    this.audio.playWarpEngage();
    this.setStatus(`WARP LOCKED: ${this.systemsCatalog[systemIdx].name}`, 2.4);
  }

  public update(input: InputState, dt: number): void {
    const safeDt = Math.min(dt, 0.05);

    if (this.statusTimer > 0) {
      this.statusTimer = Math.max(0, this.statusTimer - safeDt);
      if (this.statusTimer === 0) this.statusBanner = '';
    }

    // Advance "on rails" Keplerian orbits
    const warp = UNIVERSE_CONFIG.timeWarpSteps[this.timeWarpIdx] ?? 1;
    this.simTimeSec += safeDt * warp;
    this.bodyPositions = computeSystemBodyPositions(this.currentSystem.bodies, this.simTimeSec);

    // Mute toggle [U]
    if (input.wasCodeJustPressed('KeyU')) {
      const enabled = this.ctx ? this.ctx.audio.toggle() : true;
      this.setStatus(`AUDIO: ${enabled ? 'ON' : 'MUTED'}`, 1.5);
      this.audio.playBlip(660, 0.04);
    }

    // Mode toggles: [M] / [Tab] Star Catalog & 3D Map
    if (input.wasCodeJustPressed('KeyM') || input.wasCodeJustPressed('Tab')) {
      this.uiMode = this.uiMode === 'map' ? 'flight' : 'map';
      if (this.uiMode === 'map') {
        this.catalogCursor = this.targetSystemIndex ?? this.activeSystemIndex;
      }
      this.audio.playBlip(760, 0.04);
    }

    // [I] Scan Panel (moved from S so WASD works for 6DOF flight)
    if (input.wasCodeJustPressed('KeyI') && this.uiMode !== 'landing') {
      this.uiMode = this.uiMode === 'scan' ? 'flight' : 'scan';
      this.audio.playScanChirp();
    }

    // [V] Wireframe Toggle (moved from W so WASD works for 6DOF flight)
    if (input.wasCodeJustPressed('KeyV')) {
      this.wireframe = !this.wireframe;
      this.setStatus(`WIREFRAME: ${this.wireframe ? 'ON' : 'OFF'}`, 1.5);
      this.audio.playBlip(840, 0.04);
    }

    // [T] Cycle Time Warp
    if (input.wasCodeJustPressed('KeyT')) {
      this.timeWarpIdx = (this.timeWarpIdx + 1) % UNIVERSE_CONFIG.timeWarpSteps.length;
      this.audio.playBlip(980, 0.04);
    }

    // Landing placeholder handling
    if (this.uiMode === 'landing') {
      if (input.wasCodeJustPressed('KeyL') || input.wasCodeJustPressed('Enter')) {
        this.uiMode = 'flight';
        this.audio.playBlip(540, 0.04);
      }
      this.audio.updateEngineHum(0, false);
      return;
    }

    // [L] Land when close to target or nearest body
    if (input.wasCodeJustPressed('KeyL') && this.uiMode === 'flight') {
      const nearest = this.findNearestBody();
      const targetIdx =
        nearest.surfaceDistM < UNIVERSE_CONFIG.landMaxAltitudeMeters * 3
          ? nearest.index
          : this.targetBodyIndex;
      if (this.enterLandingStub(targetIdx)) return;
    }

    // Map navigation & warp confirm
    if (this.uiMode === 'map') {
      this.mapSpin += safeDt * 0.45;
      if (input.has('up')) {
        this.catalogCursor = (this.catalogCursor - 1 + this.systemsCatalog.length) % this.systemsCatalog.length;
        this.audio.playBlip(620, 0.025);
      } else if (input.has('down')) {
        this.catalogCursor = (this.catalogCursor + 1) % this.systemsCatalog.length;
        this.audio.playBlip(560, 0.025);
      } else if (input.wasCodeJustPressed('PageUp')) {
        this.catalogCursor = Math.max(0, this.catalogCursor - 10);
        this.audio.playBlip(680, 0.025);
      } else if (input.wasCodeJustPressed('PageDown')) {
        this.catalogCursor = Math.min(this.systemsCatalog.length - 1, this.catalogCursor + 10);
        this.audio.playBlip(520, 0.025);
      } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('KeyG')) {
        this.engageSystemAutopilot(this.catalogCursor);
      }
      this.audio.updateEngineHum(0, true);
      return;
    }

    // Cycle system targets with [N] / [P]
    if (input.wasCodeJustPressed('KeyN')) {
      this.targetBodyIndex = (this.targetBodyIndex + 1) % this.currentSystem.bodies.length;
      this.targetSystemIndex = null;
      this.audio.playBlip(720, 0.03);
    } else if (input.wasCodeJustPressed('KeyP')) {
      this.targetBodyIndex =
        (this.targetBodyIndex - 1 + this.currentSystem.bodies.length) % this.currentSystem.bodies.length;
      this.targetSystemIndex = null;
      this.audio.playBlip(660, 0.03);
    }

    // [C] Center / Face Target (moved from F so R/F work for up/down)
    if (input.wasCodeJustPressed('KeyC')) {
      if (this.targetSystemIndex !== null && this.targetSystemIndex !== this.activeSystemIndex) {
        const galShip = this.getShipGalaxyPos();
        const dest = this.systemsCatalog[this.targetSystemIndex].positionM;
        const rel = vec3Sub(dest, galShip);
        this.faceWorldPoint(vec3AddScaled({ ...this.shipSystemPosM }, rel, 1));
      } else {
        const bPos = this.bodyPositions[this.targetBodyIndex] ?? this.bodyPositions[0];
        this.faceWorldPoint(bPos);
      }
      this.audio.playBlip(920, 0.04);
    }

    // [G] Engage Autopilot to target body / system
    if (input.wasCodeJustPressed('KeyG')) {
      if (this.autopilotActive) {
        this.autopilotActive = false;
        this.setStatus('AUTOPILOT DISENGAGED', 1.4);
        this.audio.playBlip(440, 0.04);
      } else if (this.targetSystemIndex !== null && this.targetSystemIndex !== this.activeSystemIndex) {
        this.engageSystemAutopilot(this.targetSystemIndex);
      } else {
        this.autopilotActive = true;
        this.autopilotMode = 'body';
        this.autopilotDestBodyIdx = this.targetBodyIndex;
        this.audio.playWarpEngage();
        this.setStatus(`APPROACHING ${this.currentSystem.bodies[this.targetBodyIndex]?.name ?? 'TARGET'}`, 2.0);
      }
    }

    const nearest = this.findNearestBody();

    // Travel Speed Adjustment: Mouse Wheel OR Numpad +/- (and = / -), up to 100 Mpc/s
    if (this.pendingWheelFactor !== 1.0) {
      this.adjustTravelSpeedScale(this.pendingWheelFactor, nearest.surfaceDistM);
      this.pendingWheelFactor = 1.0;
    }

    const speedUpJust = input.wasCodeJustPressed('Equal') || input.wasCodeJustPressed('NumpadAdd');
    const speedDownJust = input.wasCodeJustPressed('Minus') || input.wasCodeJustPressed('NumpadSubtract');
    const speedUpHeld = input.isCodeHeld('Equal') || input.isCodeHeld('NumpadAdd');
    const speedDownHeld = input.isCodeHeld('Minus') || input.isCodeHeld('NumpadSubtract');

    if (speedUpJust) {
      this.adjustTravelSpeedScale(UNIVERSE_CONFIG.manualSpeedStepRatio, nearest.surfaceDistM);
      this.audio.playBlip(780, 0.03);
      this.speedKeyHoldTimer = 0;
    } else if (speedDownJust) {
      this.adjustTravelSpeedScale(1 / UNIVERSE_CONFIG.manualSpeedStepRatio, nearest.surfaceDistM);
      this.audio.playBlip(540, 0.03);
      this.speedKeyHoldTimer = 0;
    } else if (speedUpHeld || speedDownHeld) {
      this.speedKeyHoldTimer += safeDt;
      if (this.speedKeyHoldTimer > 0.2) {
        const rate = Math.pow(32, safeDt * (speedUpHeld ? 1 : -1));
        this.adjustTravelSpeedScale(rate, nearest.surfaceDistM);
      }
    } else {
      this.speedKeyHoldTimer = 0;
    }

    // Look / Rotate (LMB drag + Arrow keys) & Roll (Q/E)
    const turnRate = 1.45;
    let yaw = 0;
    let pitch = 0;
    let roll = 0;
    if (input.isCodeHeld('ArrowLeft')) yaw += turnRate * safeDt;
    if (input.isCodeHeld('ArrowRight')) yaw -= turnRate * safeDt;
    if (input.isCodeHeld('ArrowUp')) pitch += turnRate * safeDt;
    if (input.isCodeHeld('ArrowDown')) pitch -= turnRate * safeDt;
    if (input.isCodeHeld('KeyQ')) roll += turnRate * 1.15 * safeDt;
    if (input.isCodeHeld('KeyE')) roll -= turnRate * 1.15 * safeDt;

    if (this.pendingLookDx !== 0 || this.pendingLookDy !== 0) {
      yaw -= this.pendingLookDx * 0.0055;
      pitch -= this.pendingLookDy * 0.0055;
      this.pendingLookDx = 0;
      this.pendingLookDy = 0;
    }

    if (yaw !== 0 || pitch !== 0 || roll !== 0) {
      applyLocalRotation(this.shipQuat, pitch, yaw, roll);
      if (this.autopilotActive && (Math.abs(yaw) > 0.01 || Math.abs(pitch) > 0.01)) {
        this.autopilotActive = false;
      }
    }

    // Orbit around selected object (RMB hold + drag)
    if (this.pendingOrbitDx !== 0 || this.pendingOrbitDy !== 0) {
      const orbitCenter =
        this.bodyPositions[this.targetBodyIndex] ?? this.bodyPositions[nearest.index] ?? vec3();
      const orbited = orbitAroundPoint(
        this.shipSystemPosM,
        this.shipQuat,
        orbitCenter,
        this.pendingOrbitDx,
        this.pendingOrbitDy
      );
      this.shipSystemPosM = orbited.pos;
      this.shipQuat = orbited.quat;
      this.pendingOrbitDx = 0;
      this.pendingOrbitDy = 0;
      this.autopilotActive = false;
    }

    // 6-DOF Translation: W/S (forward/back), A/D (left/right), R/F (up/down), Space (brake)
    const moveFwd = (input.isCodeHeld('KeyW') ? 1 : 0) - (input.isCodeHeld('KeyS') ? 1 : 0);
    const moveRight = (input.isCodeHeld('KeyD') ? 1 : 0) - (input.isCodeHeld('KeyA') ? 1 : 0);
    const moveUp = (input.isCodeHeld('KeyR') ? 1 : 0) - (input.isCodeHeld('KeyF') ? 1 : 0);
    const brakeHeld = input.isCodeHeld('Space');

    if (brakeHeld) {
      this.velocityMps = vec3();
      this.currentSpeedMps = 0;
      this.autopilotActive = false;
    } else if (this.autopilotActive && moveFwd === 0 && moveRight === 0 && moveUp === 0) {
      this.stepAutopilot(safeDt);
    } else {
      if (moveFwd !== 0 || moveRight !== 0 || moveUp !== 0) {
        this.autopilotActive = false;
      }
      const travelSpeed = computeAdaptiveSpeed(nearest.surfaceDistM, this.manualScale);
      const { forward, right, up } = getCameraBasis(this.shipQuat);
      let desired = {
        x: forward.x * moveFwd + right.x * moveRight + up.x * moveUp,
        y: forward.y * moveFwd + right.y * moveRight + up.y * moveUp,
        z: forward.z * moveFwd + right.z * moveRight + up.z * moveUp,
      };
      const mag = vec3Length(desired);
      if (mag > 1e-6) {
        desired = {
          x: (desired.x / mag) * travelSpeed,
          y: (desired.y / mag) * travelSpeed,
          z: (desired.z / mag) * travelSpeed,
        };
      }
      const damp = Math.min(1, safeDt * (mag > 0 ? 12 : 9));
      this.velocityMps.x += (desired.x - this.velocityMps.x) * damp;
      this.velocityMps.y += (desired.y - this.velocityMps.y) * damp;
      this.velocityMps.z += (desired.z - this.velocityMps.z) * damp;
      if (mag === 0 && vec3Length(this.velocityMps) < travelSpeed * 0.005) {
        this.velocityMps = vec3();
      }
      this.currentSpeedMps = vec3Length(this.velocityMps);
      vec3AddScaled(this.shipSystemPosM, this.velocityMps, safeDt);
    }

    // Prevent tunneling inside solid body core (keep minimum 120m above surface)
    const afterNearest = this.findNearestBody();
    const bNearest = this.currentSystem.bodies[afterNearest.index];
    if (bNearest && afterNearest.centerDistM < bNearest.radiusM + 120) {
      const pushDir = vec3Normalize(vec3Sub(this.shipSystemPosM, this.bodyPositions[afterNearest.index]));
      const safeDist = bNearest.radiusM + 120;
      this.shipSystemPosM = {
        x: this.bodyPositions[afterNearest.index].x + pushDir.x * safeDist,
        y: this.bodyPositions[afterNearest.index].y + pushDir.y * safeDist,
        z: this.bodyPositions[afterNearest.index].z + pushDir.z * safeDist,
      };
      this.velocityMps = vec3();
      this.currentSpeedMps = 0;
    }

    this.audio.updateEngineHum(this.currentSpeedMps, true);
  }

  private stepAutopilot(dt: number): void {
    if (this.autopilotMode === 'system') {
      const destSys = this.systemsCatalog[this.autopilotDestSystemIdx];
      if (!destSys) {
        this.autopilotActive = false;
        return;
      }
      const shipGal = this.getShipGalaxyPos();
      const toDest = vec3Sub(destSys.positionM, shipGal);
      const distM = vec3Length(toDest);

      if (distM < Math.max(120 * AU_METERS, 0.002 * LY_METERS)) {
        // Transition seamlessly into destination star system!
        this.activeSystemIndex = destSys.index;
        this.currentSystem = generateSystem(this.activeSystemIndex);
        this.bodyPositions = computeSystemBodyPositions(this.currentSystem.bodies, this.simTimeSec);
        this.targetBodyIndex = Math.min(1, this.currentSystem.bodies.length - 1);
        this.targetSystemIndex = null;
        this.autopilotActive = false;
        this.velocityMps = vec3();
        this.currentSpeedMps = 0;
        this.spawnNearBody(this.targetBodyIndex, 3.2);
        this.setStatus(`ARRIVED: ${destSys.name}`, 2.6);
        this.audio.playScanChirp();
        return;
      }

      const dir = vec3Normalize(toDest);
      this.faceWorldPoint(vec3AddScaled({ ...this.shipSystemPosM }, dir, 1e12));

      const maxWarpMps = UNIVERSE_CONFIG.autopilotMaxWarpLyPerSec * LY_METERS;
      const speed = Math.min(maxWarpMps, Math.max(40 * LY_METERS, distM * 3.5));
      this.currentSpeedMps = speed;
      vec3AddScaled(this.shipSystemPosM, dir, Math.min(distM, speed * dt));
      return;
    }

    // Intra-system body approach
    const body = this.currentSystem.bodies[this.autopilotDestBodyIdx];
    const bPos = this.bodyPositions[this.autopilotDestBodyIdx];
    if (!body || !bPos) {
      this.autopilotActive = false;
      return;
    }

    const toBody = vec3Sub(bPos, this.shipSystemPosM);
    const distCenter = vec3Length(toBody);
    const stopRadius = Math.max(body.radiusM * 2.8, body.radiusM + 1_200_000);
    if (distCenter <= stopRadius) {
      this.autopilotActive = false;
      this.velocityMps = vec3();
      this.currentSpeedMps = 0;
      this.faceWorldPoint(bPos);
      this.setStatus(`IN ORBIT: ${body.name}`, 2.0);
      this.audio.playScanChirp();
      return;
    }

    const dir = vec3Normalize(toBody);
    this.faceWorldPoint(bPos);
    const speed = Math.max(25_000, (distCenter - stopRadius) * 1.45);
    this.currentSpeedMps = speed;
    vec3AddScaled(this.shipSystemPosM, dir, Math.min(distCenter - stopRadius, speed * dt));
  }

  public getFramebuffer(): FramebufferFrame {
    const ras = this.rasterizer;

    if (this.uiMode === 'landing' && this.landingBody) {
      renderLandingPlaceholder(ras, this.landingBody, this.landingAltitudeM);
      return {
        width: ras.width,
        height: ras.height,
        data: ras.flushToRgba(),
        phosphorTint: false,
      };
    }

    ras.clear(ras.cBlack);

    const invQuat = quatConjugate(this.shipQuat);
    const shipGal = this.getShipGalaxyPos();

    // Layer 1: Distant seeded galaxy star dots
    ras.renderStarfield(
      shipGal,
      invQuat,
      this.systemsCatalog,
      this.activeSystemIndex,
      this.targetSystemIndex
    );

    // Clear depth buffer before rendering active system's bodies
    ras.clearDepth();

    // Thin vector orbit ellipses behind/around bodies
    const bodies = this.currentSystem.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (!body.orbit || body.kind === 'moon') continue;
      const parentPos = body.parentIndex >= 0 ? this.bodyPositions[body.parentIndex] : vec3();
      const pts = sampleOrbitArc(body, parentPos, 40);
      const col = i === this.targetBodyIndex ? ras.cAmber : ras.cCyanDim;

      for (let s = 0; s < pts.length - 1; s++) {
        const v0 = ras.worldOffsetToView(vec3Sub(pts[s], this.shipSystemPosM), invQuat);
        const v1 = ras.worldOffsetToView(vec3Sub(pts[s + 1], this.shipSystemPosM), invQuat);
        if (v0.z < 100 || v1.z < 100) continue;
        const p0 = ras.projectViewPoint(v0.x, v0.y, v0.z);
        const p1 = ras.projectViewPoint(v1.x, v1.y, v1.z);
        if (p0 && p1) {
          ras.drawLineDepth(
            p0.sx,
            p0.sy,
            ras.logDepth(v0.z),
            p1.sx,
            p1.sy,
            ras.logDepth(v1.z),
            col
          );
        }
      }
    }

    // Layer 2: Render all bodies in active system using double-precision camera subtraction
    const starPos = this.bodyPositions[0] ?? vec3();
    let crosshairTargetOffset: { dx: number; dy: number; inFront: boolean } | null = null;

    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      const bPos = this.bodyPositions[i];
      const relPos = vec3Sub(bPos, this.shipSystemPosM);
      const lightDir = vec3Normalize(vec3Sub(starPos, bPos));

      const res = ras.renderBody(
        body,
        relPos,
        invQuat,
        [lightDir],
        this.wireframe,
        this.simTimeSec,
        i === this.targetBodyIndex
      );

      // Thin vector bracket + label for planets/stars (and target)
      if (res.visible && (body.kind !== 'moon' || i === this.targetBodyIndex || res.distM < AU_METERS * 0.05)) {
        const lx = Math.round(res.sx);
        const ly = Math.round(res.sy);
        if (lx >= 8 && lx < ras.width - 8 && ly >= 18 && ly < ras.height - 20) {
          if (i === this.targetBodyIndex) {
            ras.drawBox(lx - 4, ly - 4, 9, 9, ras.cAmber);
          }
          const pxRad = (body.radiusM / Math.max(1, res.distM)) * 180;
          if (pxRad < 32) {
            const label = body.name.slice(0, 10);
            const labelW = label.length * 5;
            const textX = lx + 6 + labelW <= ras.width - 4 ? lx + 6 : Math.max(4, lx - 6 - labelW);
            ras.drawText(textX, ly - 3, label, i === this.targetBodyIndex ? ras.cAmber : ras.cCyan);
          }
        }
      }

      if (i === this.targetBodyIndex && this.targetSystemIndex === null) {
        const vp = ras.worldOffsetToView(relPos, invQuat);
        const proj = ras.projectViewPoint(vp.x, vp.y, Math.abs(vp.z) + 1);
        if (proj) {
          crosshairTargetOffset = {
            dx: proj.sx - ras.width * 0.5,
            dy: proj.sy - ras.height * 0.5,
            inFront: vp.z > 0,
          };
        }
      }
    }

    // If targeting a distant galaxy star system, route target indicator toward it
    if (this.targetSystemIndex !== null) {
      const sys = this.systemsCatalog[this.targetSystemIndex];
      const vp = ras.worldOffsetToView(vec3Sub(sys.positionM, shipGal), invQuat);
      const proj = ras.projectViewPoint(vp.x, vp.y, Math.abs(vp.z) + 1);
      if (proj) {
        crosshairTargetOffset = {
          dx: proj.sx - ras.width * 0.5,
          dy: proj.sy - ras.height * 0.5,
          inFront: vp.z > 0,
        };
      }
    }

    // Telemetry + Overlays
    const nearest = this.findNearestBody();
    const nearestBody = bodies[nearest.index];
    const targetBody = this.targetSystemIndex === null ? bodies[this.targetBodyIndex] ?? null : null;
    const targetSys =
      this.targetSystemIndex !== null ? this.systemsCatalog[this.targetSystemIndex] ?? null : null;

    const targetDistM = targetSys
      ? vec3Distance(shipGal, targetSys.positionM)
      : targetBody
        ? vec3Distance(this.shipSystemPosM, this.bodyPositions[this.targetBodyIndex])
        : nearest.centerDistM;

    const landCheck = nearestBody
      ? computeLandingAllowed(nearestBody, nearest.centerDistM)
      : { allowed: false, altitudeM: Infinity };

    drawFlightHud(
      ras,
      {
        systemName: this.currentSystem.summary.name,
        simTimeSec: this.simTimeSec,
        timeWarp: UNIVERSE_CONFIG.timeWarpSteps[this.timeWarpIdx] ?? 1,
        speedMps: this.currentSpeedMps,
        cruiseSpeedMps: computeAdaptiveSpeed(nearest.surfaceDistM, this.manualScale),
        manualScale: this.manualScale,
        nearestName: nearestBody?.name ?? 'VOID',
        nearestSurfaceDistM: nearest.surfaceDistM,
        targetName: targetSys ? targetSys.name : targetBody?.name ?? 'NONE',
        targetDistM,
        targetBody,
        targetSystem: targetSys,
        autopilotActive: this.autopilotActive,
        wireframe: this.wireframe,
        muted: this.audio.muted,
        canLand: landCheck.allowed,
        statusBanner: this.statusBanner,
      },
      crosshairTargetOffset
    );

    if (this.uiMode === 'map') {
      drawStarCatalogMap(
        ras,
        this.systemsCatalog,
        shipGal,
        this.activeSystemIndex,
        this.catalogCursor,
        this.mapSpin
      );
    } else if (this.uiMode === 'scan') {
      drawScanPanel(ras, targetBody ?? nearestBody ?? null, targetDistM);
    }

    return {
      width: ras.width,
      height: ras.height,
      data: ras.flushToRgba(),
      phosphorTint: false,
    };
  }

  public render(_grid: CharGrid): void {
    // Framebuffer-mode module: renders exclusively via getFramebuffer()
  }

  public exit(): void {
    this.detachPointerHooks();
    this.audio.updateEngineHum(0, false);
    this.audio.dispose();
    this.audio = new UniverseAudio();
    this.ctx = null;
  }
}
