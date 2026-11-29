import { WATER_LEVEL, smoothstep } from './terrain.ts';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type CameraGameState = 'title' | 'play' | 'cinematic' | 'vista' | 'map';

export interface CameraTerrainPort {
  height(x: number, z: number): number;
}

export interface CameraTargetPort {
  setPosition(x: number, y: number, z: number): void;
  lookAt(x: number, y: number, z: number): void;
  getFov(): number;
  setFov(fov: number): void;
}

export interface CameraCinematicUpdraft {
  readonly x: number;
  readonly z: number;
  readonly base: number;
  readonly r: number;
}

export interface CameraEmphasisInput {
  readonly poiFocus: number;
  readonly poiFocusPos: Vec3Like | null;
  readonly momentFocus: number;
}

export interface CameraPlayerSnapshot {
  readonly pos: Vec3Like;
  readonly velY: number;
  readonly facing: number;
  readonly speedXZ: number;
  readonly gliding: boolean;
  readonly diving: boolean;
  readonly climbing: boolean;
  readonly sprinting: boolean;
}

export interface CameraUpdateContext {
  state: CameraGameState;
  lookX: number;
  lookY: number;
  activeMoveInput: boolean;
  player: CameraPlayerSnapshot;
  emphasis: CameraEmphasisInput;
}

export interface CameraRigEffects {
  setSpeedlines(opacity: number): void;
  onFirstLook(): void;
  onCinematicUpgrade(): void;
  onCinematicUpdraft(updraft: CameraCinematicUpdraft): void;
  onCinematicDone(): void;
}

export interface CameraRigDeps {
  terrain: CameraTerrainPort;
  camera: CameraTargetPort;
  effects: CameraRigEffects;
  random?: () => number;
}

interface IntroSwoopState {
  fromPos: Vec3Like;
  fromLook: Vec3Like;
  t: number;
  dur: number;
}

interface ShrineCinematicState {
  updraft: CameraCinematicUpdraft | null;
  t: number;
  upgradePlayed: boolean;
  updraftPlayed: boolean;
}

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Encapsulates third-person orbit framing, terrain-floor clamping, dynamic FOV kicks,
 * Intro Swoop, Aerial Vista, Shrine Resonance 3-phase cinematic choreography, and dev
 * camera overrides behind a zero-DOM, zero-Three.js interface.
 */
export class CameraRig {
  private _yaw = Math.PI;
  private _pitch = 0.32;
  private dist = 10;
  private distTarget = 10;
  private lift = 0;
  private liftTarget = 0;
  private _baseFov = 62;
  private fovKick = 0;
  private shake = 0;
  private lookIdle = 0;
  private vistaBreath = 0;

  private readonly target: Vec3Like = { x: 0, y: 0, z: 0 };
  private readonly look: Vec3Like = { x: 0, y: 0, z: 0 };

  private introSwoop: IntroSwoopState | null = null;
  private cine: ShrineCinematicState | null = null;
  private override: { pos: Vec3Like; look: Vec3Like } | null = null;

  private readonly deps: CameraRigDeps;
  private readonly rand: () => number;

  constructor(deps: CameraRigDeps) {
    this.deps = deps;
    this.rand = deps.random ?? Math.random;
  }

  get yaw(): number {
    return this._yaw;
  }

  setYaw(yaw: number): void {
    this._yaw = yaw;
  }

  get pitch(): number {
    return this._pitch;
  }

  setPitch(pitch: number): void {
    this._pitch = pitch;
  }

  get baseFov(): number {
    return this._baseFov;
  }

  get isIntroSwooping(): boolean {
    return this.introSwoop !== null;
  }

  getOverridePos(): Vec3Like | null {
    return this.override ? this.override.pos : null;
  }

  setOverride(pos: [number, number, number] | null, look?: [number, number, number]): void {
    if (!pos || !look) {
      this.override = null;
      return;
    }
    this.override = {
      pos: { x: pos[0], y: pos[1], z: pos[2] },
      look: { x: look[0], y: look[1], z: look[2] },
    };
  }

  onResize(width: number, height: number): number {
    this._baseFov = width < height ? 72 : 62;
    this.deps.camera.setFov(this._baseFov + this.fovKick);
    return this._baseFov;
  }

  addFovKick(delta: number): void {
    this.fovKick += delta;
  }

  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  triggerVistaBreath(): void {
    this.vistaBreath = 1.0;
  }

  enterVista(): void {
    this.liftTarget = 28;
    this.distTarget = 40;
    this._pitch = Math.max(0.28, this._pitch);
  }

  exitVista(): void {
    this.liftTarget = 0;
    this.distTarget = 10;
  }

  resetFollowTargets(): void {
    this.distTarget = 10;
    this.liftTarget = 0;
  }

  beginIntroSwoop(fromPos: Vec3Like, playerPos: Vec3Like): void {
    this.lift = 0;
    this.liftTarget = 0;
    this.dist = 10;
    this.distTarget = 10;
    this._pitch = 0.24;
    this.target.x = playerPos.x;
    this.target.y = playerPos.y + 1.6;
    this.target.z = playerPos.z;
    this.introSwoop = {
      fromPos: { x: fromPos.x, y: fromPos.y, z: fromPos.z },
      fromLook: { x: 0, y: 20, z: 0 },
      t: 0,
      dur: 2.1,
    };
  }

  startShrineCinematic(updraft: CameraCinematicUpdraft | null): void {
    this.cine = {
      updraft,
      t: 0,
      upgradePlayed: false,
      updraftPlayed: false,
    };
  }

  /**
   * 3-phase Shrine Resonance choreography:
   * 1) 0.55s: Stamina wheel expansion visual beside explorer.
   * 2) 1.50s: Newly awakened updraft eruption while gaze swings toward it.
   * 3) 4.40s: Complete choreography and open parchment map to clear fog.
   */
  stepCinematic(dt: number): void {
    if (!this.cine) return;
    this.cine.t += dt;
    this.liftTarget = 24;
    this.distTarget = 40;
    this._pitch += (0.36 - this._pitch) * Math.min(1, dt * 1.5);
    this._yaw += dt * 0.34;

    if (!this.cine.upgradePlayed && this.cine.t >= 0.55) {
      this.cine.upgradePlayed = true;
      this.deps.effects.onCinematicUpgrade();
    }

    if (!this.cine.updraftPlayed && this.cine.updraft && this.cine.t >= 1.5) {
      this.cine.updraftPlayed = true;
      this.deps.effects.onCinematicUpdraft(this.cine.updraft);
    }

    if (this.cine.t > 4.4) {
      this.cine = null;
      this.deps.effects.onCinematicDone();
    }
  }

  snap(x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.override = null;
    this.introSwoop = null;
    this._yaw = yaw;
    this._pitch = pitch;
    this.target.x = x;
    this.target.y = y + 1.6;
    this.target.z = z;
  }

  reset(yaw = 0): void {
    this._yaw = yaw;
    this.distTarget = 10;
    this.liftTarget = 0;
    this.fovKick = 0;
    this.shake = 0;
    this.vistaBreath = 0;
    this.lookIdle = 0;
    this.cine = null;
    this.override = null;
  }

  updateTitle(elapsed: number): void {
    const a = elapsed * 0.04;
    this.deps.camera.setPosition(Math.sin(a) * 250, 125, Math.cos(a) * 250);
    this.deps.camera.lookAt(0, 20, 0);
  }

  update(dt: number, ctx: CameraUpdateContext): void {
    const { camera, terrain, effects } = this.deps;

    if (this.override) {
      const { pos, look } = this.override;
      camera.setPosition(pos.x, pos.y, pos.z);
      camera.lookAt(look.x, look.y, look.z);
      return;
    }

    const { state, player, emphasis } = ctx;
    const hasLook = Math.abs(ctx.lookX) + Math.abs(ctx.lookY) > 0.5;
    if (state === 'play' || state === 'vista') {
      this._yaw -= ctx.lookX * 0.0055;
      this._pitch = Math.min(1.25, Math.max(-0.32, this._pitch + ctx.lookY * 0.0045));
    }
    if (hasLook && state === 'play') effects.onFirstLook();
    this.lookIdle = hasLook ? 0 : this.lookIdle + dt;

    if (this.vistaBreath > 0) this.vistaBreath = Math.max(0, this.vistaBreath - dt * 0.42);
    const breathEase = Math.sin(Math.min(1, this.vistaBreath) * Math.PI);

    if (state === 'play') {
      const baseDist = player.gliding
        ? (player.diving ? 14.5 : 12.5)
        : player.climbing
          ? 9
          : player.sprinting
            ? 11
            : 10;
      const poiDistPull = emphasis.poiFocus * 1.1;
      this.distTarget = Math.max(6.8, baseDist + breathEase * 2.6 - poiDistPull);

      // While gliding, ease the camera behind flight direction; otherwise softly guide toward
      // a newly discovered Wonder only when the explorer is not actively turning (Camera Sovereignty).
      if (player.gliding && this.lookIdle > 1.2) {
        const behind = player.facing + Math.PI;
        this._yaw += wrapAngle(behind - this._yaw) * Math.min(1, dt * 0.9);
      } else if (!player.gliding && emphasis.poiFocus > 0.14 && emphasis.poiFocusPos && this.lookIdle > 0.45) {
        const dx = emphasis.poiFocusPos.x - player.pos.x;
        const dz = emphasis.poiFocusPos.z - player.pos.z;
        if (Math.hypot(dx, dz) > 4.5) {
          const targetYaw = Math.atan2(-dx, -dz);
          this._yaw += wrapAngle(targetYaw - this._yaw) * Math.min(1, dt * 0.55 * emphasis.poiFocus);
        }
      }
    }

    const kick = state === 'play'
      ? (player.sprinting ? 6 : 0)
        + (player.gliding ? 5 + Math.min(10, player.speedXZ * 0.35) + (player.diving ? 8 : 0) : 0)
        + breathEase * 4.5
        - emphasis.momentFocus * 4.5
        - emphasis.poiFocus * 11.5
      : state === 'vista'
        ? -emphasis.momentFocus * 4.5
        : 0;
    this.fovKick += (kick - this.fovKick) * Math.min(1, dt * 3.4);
    const fov = this._baseFov + this.fovKick;
    if (Math.abs(camera.getFov() - fov) > 0.05) {
      camera.setFov(fov);
    }

    this.dist += (this.distTarget - this.dist) * Math.min(1, dt * 2.6);
    this.lift += (this.liftTarget - this.lift) * Math.min(1, dt * 2.2);
    const followRate = Math.min(1, dt * (player.gliding ? 14 : 10));
    this.target.x += (player.pos.x - this.target.x) * followRate;
    this.target.y += (player.pos.y + 1.6 + this.lift - this.target.y) * followRate;
    this.target.z += (player.pos.z - this.target.z) * followRate;

    if (state === 'cinematic' && this.cine?.updraft) {
      const u = this.cine.updraft;
      const w = smoothstep(1.3, 2.0, this.cine.t) * (1 - smoothstep(3.3, 4.1, this.cine.t)) * 0.68;
      this.look.x = this.target.x + (u.x - this.target.x) * w;
      this.look.y = this.target.y + (u.base + 14 - this.target.y) * w;
      this.look.z = this.target.z + (u.z - this.target.z) * w;
    } else if (state === 'play' && emphasis.poiFocus > 0.005 && emphasis.poiFocusPos) {
      let ox = emphasis.poiFocusPos.x - this.target.x;
      let oy = emphasis.poiFocusPos.y - this.target.y;
      let oz = emphasis.poiFocusPos.z - this.target.z;
      const d = Math.hypot(ox, oy, oz);
      if (d > 24) {
        const s = 24 / d;
        ox *= s;
        oy *= s;
        oz *= s;
      }
      const w = emphasis.poiFocus * 0.46;
      this.look.x = this.target.x + ox * w;
      this.look.y = this.target.y + oy * w;
      this.look.z = this.target.z + oz * w;
    } else {
      this.look.x = this.target.x;
      this.look.y = this.target.y;
      this.look.z = this.target.z;
    }

    const cp = Math.cos(this._pitch);
    let posX = this.target.x + Math.sin(this._yaw) * cp * this.dist;
    let posY = this.target.y + Math.sin(this._pitch) * this.dist;
    let posZ = this.target.z + Math.cos(this._yaw) * cp * this.dist;
    const floor = Math.max(terrain.height(posX, posZ), WATER_LEVEL) + 0.8;
    if (posY < floor) posY = floor;

    let finalLookX = this.look.x;
    let finalLookY = this.look.y;
    let finalLookZ = this.look.z;

    if (this.introSwoop && state === 'play') {
      const activeInput = hasLook || ctx.activeMoveInput;
      this.introSwoop.t += dt * (activeInput ? 2.6 : 1.0);
      const p = Math.min(1, this.introSwoop.t / this.introSwoop.dur);
      const e = 1 - Math.pow(1 - p, 3);
      posX = this.introSwoop.fromPos.x + (posX - this.introSwoop.fromPos.x) * e;
      posY = this.introSwoop.fromPos.y + (posY - this.introSwoop.fromPos.y) * e;
      posZ = this.introSwoop.fromPos.z + (posZ - this.introSwoop.fromPos.z) * e;
      finalLookX = this.introSwoop.fromLook.x + (finalLookX - this.introSwoop.fromLook.x) * e;
      finalLookY = this.introSwoop.fromLook.y + (finalLookY - this.introSwoop.fromLook.y) * e;
      finalLookZ = this.introSwoop.fromLook.z + (finalLookZ - this.introSwoop.fromLook.z) * e;
      if (p >= 1) this.introSwoop = null;
    }

    if (this.shake > 0.001) {
      posX += (this.rand() - 0.5) * this.shake;
      posY += (this.rand() - 0.5) * this.shake;
      this.shake *= Math.pow(0.002, dt);
    }

    camera.setPosition(posX, posY, posZ);
    camera.lookAt(finalLookX, finalLookY, finalLookZ);

    const sl = state === 'play'
      ? (player.gliding ? smoothstep(11, 22, player.speedXZ - player.velY * 0.5) : 0) + (player.sprinting ? 0.22 : 0)
      : 0;
    effects.setSpeedlines(Math.min(0.85, sl));
  }
}
