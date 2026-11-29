import * as THREE from 'three';
import { HALF, WATER_LEVEL, smoothstep, type SurfaceProfile } from './terrain';
import { createCelMaterial, createSubtleOutlineMaterial } from './cel';

export interface WorldQuery {
  ground(x: number, z: number, y: number): number;
  collide(p: THREE.Vector3): void;
  /** 0..1 upward wind strength at a point (rising air columns). */
  updraft(x: number, y: number, z: number): number;
  /** Optional surface gradient, arête convexity, and biome snow/canyon weights. */
  surface?(x: number, z: number, facingX: number, facingZ: number, out?: SurfaceProfile): SurfaceProfile;
  /** Optional 0..1.5 ley-line tailwind corridor strength along resonated shrine chords; writes chord unit XZ into out. */
  tailwind?(x: number, y: number, z: number, out: THREE.Vector2): number;
}

export type Mode = 'ground' | 'air' | 'glide' | 'climb' | 'swim';
export type SurfKind = 'none' | 'snow' | 'scree';

export interface PlayerControls {
  move: { x: number; y: number };
  jump: boolean;   // pressed this frame
  sprint: boolean; // held
}

export interface PlayerEvents {
  jump?(): void;
  land?(impact: number): void;
  glideOpen?(): void;
  glideClose?(): void;
  climbStart?(): void;
  climbLeap?(): void;
  mantle?(): void;
  exhausted?(): void;
  recovered?(): void;
  splash?(impact: number): void;
  sonicSnap?(isSweet: boolean): void;
  wingStall?(): void;
  hydroSkip?(count: number): void;
  vault?(): void;
  surfTick?(kind: 'snow' | 'scree', intensity: number): void;
}

const GRAVITY = 28;
const JUMP_V = 10.5;
const RUN = 8.5;
const SPRINT = 13.5;
const SWIM = 4.2;
const SWIM_DASH = 8;
const CLIMB = 3.6;
const GLIDE_SPEED = 11.8;
const GLIDE_SINK = 2.0;
const DIVE_SPEED = 29.5;
const DIVE_SINK = 13.5;
const UPDRAFT_RISE = 14.5;
const MAX_CLIMB_RATIO = 1.35; // rise/run above this blocks walking (cliffs)
const MANTLE_SLOPE = 0.9;     // gradient below this = you can stand here again
const SWIM_FLOOR = WATER_LEVEL - 1.1;

// Aeroelastic Wing-Tension & Ground-Effect Skimming (Phase 1 — Aeroelastic Edge)
const AERO_CHARGE_RATE = 0.74;
const AERO_DECAY_RATE = 0.26;
export const AERO_SWEET_MIN = 0.80;
export const AERO_SWEET_MAX = 1.18;
export const AERO_STALL_THRESHOLD = 1.24;
const AERO_STALL_DUR = 0.92;
const GLIDE_PULL_SPEED_SCALE = 14.0;
const GLIDE_PULL_LIFT = 9.2;
const GLIDE_SWEET_BONUS_SPEED = 5.5;
const GLIDE_SWEET_BONUS_LIFT = 3.6;
const GLIDE_DRAG = 0.42;

const SKIM_HEIGHT = 3.1;
const SKIM_TARGET_SPEED = 26.0;
const SKIM_STAMINA_REGEN = 15.0;
const SKIM_AERO_GAIN = 0.16;

// Biome Steep-Slope Surfing & Arête Knife-Edge
const SURF_MIN_SLOPE = 0.38;
const SURF_MAX_SPEED = 24.5;
const SURF_ACCEL = 20.0;
const SURF_TURN_RATE = 3.6;
const CREST_POP_VY = 5.5;
const ARETE_MIN_CONVEXITY = 0.72;
const ARETE_SPEED_BOOST = 0.38;

// Hydro-Skipping & Landing Momentum Vault
const SKIP_MIN_SPEED = 13.2;
const SKIP_MAX_DOWN_VY = -17.5;
const SKIP_CARRY = 0.90;
const SKIP_BASE_BOUNCE = 5.8;
const SKIP_ESCALATION = 0.6;
const SKIP_MAX_COUNT = 6;
const LAND_CARRY = 0.76;
const VAULT_WINDOW = 0.36;
const VAULT_VY = 13.4;
const VAULT_SPEED_MUL = 1.08;

// Wind Trial Dive-Thread Ring Boost
const RING_BOOST_SPEED = 10.0;
const RING_BOOST_LIFT = 4.8;
const RING_BOOST_STAMINA = 24;

// Stamina costs (per second unless noted)
const COST_SPRINT = 15;
const COST_SWIM_DASH = 17;
const COST_CLIMB = 8;
const COST_HANG = 0.8;
const COST_LEAP = 20; // one-off
const COST_GLIDE = 4.2;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Player {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly model = new THREE.Group();
  readonly shadow: THREE.Mesh;
  mode: Mode = 'ground';
  facing = 0;
  events: PlayerEvents = {};

  stamina = 100;
  staminaMax = 100;
  exhausted = false;
  sprinting = false;
  diving = false;
  /** Height above the terrain (0 when standing). */
  airHeight = 0;
  /** Uphill direction while climbing (wall normal, flattened & inverted). */
  readonly wallDir = new THREE.Vector2(0, 1);

  /** Aeroelastic wing load (0..1.32); sweet spot 0.80..1.18, stall >= 1.24. */
  aeroLoad = 0;
  /** 0..1 proximity strength of low-altitude ground-effect skimming. */
  skimFactor = 0;
  /** Active biome steep-slope surf type ('snow' | 'scree' | 'none'). */
  surfKind: SurfKind = 'none';
  /** True while riding a sharp triangular mountain arête ridge. */
  areteActive = false;
  /** Consecutive water hydro-skips in the current air chain. */
  skipCount = 0;
  /** Remaining duration (s) of dive-thread wind ring boost. */
  ringBoostT = 0;
  /** 0..1.5 active ley-line chord tailwind strength while gliding along resonated shrine chords. */
  chordTailwind = 0;
  /** Remaining duration (s) of Ancient Sakura Petal Grace blessing (halved glide sink rate). */
  petalGraceT = 0;
  /** Remaining duration (s) of Ice Spire Glaze blessing (boosted downhill surf & run speed). */
  iceGlazeT = 0;
  /** 0..1 active Crane or Echo-Butterfly wingtip slipstream drafting strength. */
  slipstream = 0;

  private readonly tmpTailwind = new THREE.Vector2();

  private regenDelay = 0;
  private airTime = 0;
  private jumpBuffer = 0;
  private usedAirJump = false;
  private leapT = 0;
  private climbAnim = 0;
  private bob = 0;
  private squash = 0;
  private squashV = 0;
  private gliderS = 0;
  private gliderV = 0;
  private roll = 0;
  private lastFacing = 0;
  private climbSlope = 1.5;

  // Aeroelastic, surfing, hydro-skip & vault internal timers
  private wasDiving = false;
  private stallT = 0;
  private zoomBoostT = 0;
  private prevSurfSlope = 0;
  private areteSway = 0;
  private skipCooldown = 0;
  private lastAirSpeedXZ = 0;
  private vaultWindow = 0;
  private surfAudioAcc = 0;
  private animTime = 0;

  private readonly surfTmp: SurfaceProfile = { gx: 0, gz: 0, slope: 0, arete: 0, snowW: 0, canyonW: 0 };
  private readonly colStrBase = new THREE.Color('#5a4630');
  private readonly colStrWarn = new THREE.Color('#ff8c38');
  private readonly colStrCrit = new THREE.Color('#ff2e1a');
  private readonly colStrTmp = new THREE.Color();

  private body: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private footL: THREE.Mesh;
  private footR: THREE.Mesh;
  private tail: THREE.Mesh;
  private glider: THREE.Group;
  private gliderStringsMat: THREE.LineBasicMaterial;

  constructor() {
    const cloak = createCelMaterial({
      color: '#2e78b5', shadowTint: '#5974a8', rimStrength: 0.46, rimPower: 2.5, cacheKey: 'cel_player_v1',
    });
    const cloakDark = createCelMaterial({
      color: '#235e91', shadowTint: '#526a9c', rimStrength: 0.4, rimPower: 2.6, cacheKey: 'cel_player_v1',
    });
    const skin = createCelMaterial({
      color: '#f5cfa9', shadowTint: '#9b87a8', rimStrength: 0.42, rimPower: 2.6, cacheKey: 'cel_player_v1',
    });
    const hair = createCelMaterial({
      color: '#473222', shadowTint: '#5c6687', rimStrength: 0.36, rimPower: 2.8, cacheKey: 'cel_player_v1',
    });
    const scarf = createCelMaterial({
      color: '#e8653c', shadowTint: '#8d6c96', rimStrength: 0.5, rimPower: 2.4, cacheKey: 'cel_player_v1',
    });
    const boot = createCelMaterial({
      color: '#543c2b', shadowTint: '#5c6a8a', rimStrength: 0.25, cacheKey: 'cel_player_v1',
    });
    const eye = new THREE.MeshBasicMaterial({ color: '#1b1b1b', fog: false });
    const outlineMat = createSubtleOutlineMaterial(0.02, '#2d354c');

    const withOutline = (mesh: THREE.Mesh) => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const hull = new THREE.Mesh(mesh.geometry, outlineMat);
      hull.renderOrder = 2;
      mesh.add(hull);
      return mesh;
    };

    this.body = new THREE.Group();
    const torso = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.25, 12), cloak));
    torso.position.y = 0.72;
    const head = withOutline(new THREE.Mesh(new THREE.IcosahedronGeometry(0.33, 1), skin));
    head.position.y = 1.55;
    const hairM = withOutline(new THREE.Mesh(new THREE.IcosahedronGeometry(0.355, 1), hair));
    hairM.position.set(0, 1.63, -0.06);
    hairM.scale.set(1, 0.82, 1);
    const sc = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.18, 12), scarf));
    sc.position.y = 1.25;
    const tailGeo = new THREE.BoxGeometry(0.14, 0.52, 0.06);
    tailGeo.translate(0, -0.26, 0);
    this.tail = withOutline(new THREE.Mesh(tailGeo, scarf));
    this.tail.position.set(0.12, 1.25, -0.3);
    this.tail.rotation.x = 0.35;
    const e1 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.02), eye);
    e1.position.set(0.11, 1.57, 0.31);
    const e2 = e1.clone(); e2.position.x = -0.11;

    const armGeo = new THREE.CylinderGeometry(0.068, 0.075, 0.56, 8);
    armGeo.translate(0, -0.26, 0);
    const handGeo = new THREE.IcosahedronGeometry(0.09, 1);
    handGeo.translate(0, -0.56, 0);
    const mkArm = (x: number) => {
      const g = new THREE.Group();
      g.position.set(x, 1.2, 0);
      const sleeve = new THREE.Mesh(armGeo, cloakDark);
      const hand = new THREE.Mesh(handGeo, skin);
      sleeve.castShadow = true;
      hand.castShadow = true;
      g.add(sleeve, hand);
      return g;
    };
    this.armL = mkArm(0.36);
    this.armR = mkArm(-0.36);
    const footGeo = new THREE.BoxGeometry(0.17, 0.13, 0.3);
    footGeo.translate(0, 0.065, 0.04);
    this.footL = new THREE.Mesh(footGeo, boot);
    this.footR = new THREE.Mesh(footGeo, boot);
    this.footL.castShadow = true;
    this.footR.castShadow = true;
    this.footL.position.x = 0.17;
    this.footR.position.x = -0.17;

    // Triangle paraglider (fitting the land's motif)
    this.glider = new THREE.Group();
    const wing = new THREE.BufferGeometry();
    const nose = [0, 0.12, 1.15], lt = [-1.9, -0.2, -0.65], rt = [1.9, -0.2, -0.65], back = [0, 0.28, -0.4];
    wing.setAttribute('position', new THREE.Float32BufferAttribute([...nose, ...lt, ...back, ...nose, ...back, ...rt], 3));
    wing.computeVertexNormals();
    const cloth = createCelMaterial({
      color: '#fbf3e0', side: THREE.DoubleSide, shadowTint: '#8da3c4', rimStrength: 0.45, cacheKey: 'cel_glider_v1',
    });
    const stripe = createCelMaterial({
      color: '#e5653c', side: THREE.DoubleSide, shadowTint: '#8e6d94', rimStrength: 0.45, cacheKey: 'cel_glider_v1',
    });
    const wingMesh = new THREE.Mesh(wing, cloth);
    wingMesh.castShadow = true;
    const inner = new THREE.Mesh(wing, stripe);
    inner.scale.setScalar(0.5);
    inner.position.set(0, 0.03, 0.12);
    this.gliderStringsMat = new THREE.LineBasicMaterial({ color: '#5a4630', transparent: true, opacity: 0.72 });
    const strings = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-1.85, -0.2, -0.62), new THREE.Vector3(-0.3, -1.3, 0),
        new THREE.Vector3(1.85, -0.2, -0.62), new THREE.Vector3(0.3, -1.3, 0),
        new THREE.Vector3(0, 0.1, 1.1), new THREE.Vector3(0, -1.3, 0.05),
      ]),
      this.gliderStringsMat,
    );
    this.glider.add(wingMesh, inner, strings);
    this.glider.position.set(0, 2.55, 0);
    this.glider.scale.setScalar(0.001);
    this.glider.visible = false;

    this.body.add(torso, head, hairM, sc, this.tail, e1, e2, this.armL, this.armR, this.footL, this.footR);
    this.model.add(this.body, this.glider);

    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(32,52,88,0.28)');
    g.addColorStop(1, 'rgba(32,52,88,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false }),
    );
  }

  get grounded() { return this.mode === 'ground'; }
  get swimming() { return this.mode === 'swim'; }
  get gliding() { return this.mode === 'glide'; }
  get climbing() { return this.mode === 'climb'; }
  get stalled() { return this.stallT > 0; }
  get speedXZ() { return Math.hypot(this.vel.x, this.vel.z); }

  /** Reset to a standing state (used on load / respawn). */
  place(x: number, y: number, z: number) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.mode = 'ground';
    this.leapT = 0;
    this.gliderS = 0;
    this.stamina = this.staminaMax;
    this.exhausted = false;
    this.aeroLoad = 0;
    this.wasDiving = false;
    this.stallT = 0;
    this.zoomBoostT = 0;
    this.skimFactor = 0;
    this.ringBoostT = 0;
    this.chordTailwind = 0;
    this.petalGraceT = 0;
    this.iceGlazeT = 0;
    this.slipstream = 0;
    this.surfKind = 'none';
    this.prevSurfSlope = 0;
    this.areteActive = false;
    this.skipCount = 0;
    this.skipCooldown = 0;
    this.lastAirSpeedXZ = 0;
    this.vaultWindow = 0;
    this.gliderStringsMat.color.copy(this.colStrBase);
    this.glider.rotation.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
  }

  /** Apply an external wind gust or Wonder/Echo-Forge launch impulse cleanly. */
  applyImpulse(vx: number, vy: number, vz: number, launchToAir = false) {
    this.vel.x += vx;
    this.vel.z += vz;
    if (vy > 0) {
      this.vel.y = Math.max(this.vel.y + vy * 0.5, vy);
      if (launchToAir && this.mode === 'ground') {
        this.mode = 'air';
        this.airTime = 0;
        this.usedAirJump = true;
      }
    }
    this.stamina = Math.min(this.staminaMax, this.stamina + (vy > 6 ? 26 : 0));
    if (vy > 6) this.exhausted = false;
  }

  /** Surge forward & refill stamina when threading a wind trial ring while diving. */
  applyRingBoost(isDiveThread: boolean): boolean {
    if (!isDiveThread) return false;
    const fx = Math.sin(this.facing);
    const fz = Math.cos(this.facing);
    const boosted = Math.max(this.speedXZ + RING_BOOST_SPEED, 18.5);
    this.vel.x = fx * boosted;
    this.vel.z = fz * boosted;
    this.vel.y = Math.max(this.vel.y, RING_BOOST_LIFT);
    this.stamina = Math.min(this.staminaMax, this.stamina + RING_BOOST_STAMINA);
    this.exhausted = false;
    this.ringBoostT = 0.95;
    this.aeroLoad = Math.min(AERO_SWEET_MAX * 0.9, this.aeroLoad * 0.45);
    return true;
  }

  private canUseStamina() { return !this.exhausted && this.stamina > 0; }

  /** Spend stamina; returns false (and becomes exhausted) when it runs out. */
  private spend(amount: number): boolean {
    if (this.exhausted) return false;
    this.stamina -= amount;
    this.regenDelay = 0.6;
    if (this.stamina <= 0) {
      this.stamina = 0;
      this.exhausted = true;
      this.events.exhausted?.();
      return false;
    }
    return true;
  }

  private gradient(world: WorldQuery, x: number, z: number): [number, number] {
    const e = 0.6;
    const gx = (world.ground(x + e, z, this.pos.y) - world.ground(x - e, z, this.pos.y)) / (2 * e);
    const gz = (world.ground(x, z + e, this.pos.y) - world.ground(x, z - e, this.pos.y)) / (2 * e);
    return [gx, gz];
  }

  private enterClimb() {
    this.mode = 'climb';
    this.vel.set(0, 0, 0);
    this.leapT = 0;
    this.surfKind = 'none';
    this.areteActive = false;
    this.skimFactor = 0;
    this.wasDiving = false;
    this.skipCount = 0;
    this.events.climbStart?.();
  }

  private toAir(vy = 0) {
    if (this.mode === 'glide') this.events.glideClose?.();
    this.mode = 'air';
    this.vel.y = vy;
    this.airTime = 0;
    this.usedAirJump = false;
    this.wasDiving = false;
    this.skimFactor = 0;
  }

  update(dt: number, c: PlayerControls, camYaw: number, world: WorldQuery) {
    this.animTime += dt;
    const sinY = Math.sin(camYaw), cosY = Math.cos(camYaw);
    const dx = -sinY * c.move.y + cosY * c.move.x;
    const dz = -cosY * c.move.y - sinY * c.move.x;
    const mag = Math.min(1, Math.hypot(dx, dz));
    const nx = mag > 1e-4 ? dx / mag : 0, nz = mag > 1e-4 ? dz / mag : 0;
    this.sprinting = false;
    this.diving = false;
    this.chordTailwind = 0;
    this.lastFacing = this.facing;

    if (this.stallT > 0) this.stallT = Math.max(0, this.stallT - dt);
    if (this.zoomBoostT > 0) this.zoomBoostT = Math.max(0, this.zoomBoostT - dt);
    if (this.ringBoostT > 0) this.ringBoostT = Math.max(0, this.ringBoostT - dt);
    if (this.petalGraceT > 0) this.petalGraceT = Math.max(0, this.petalGraceT - dt);
    if (this.iceGlazeT > 0) this.iceGlazeT = Math.max(0, this.iceGlazeT - dt);
    if (this.skipCooldown > 0) this.skipCooldown = Math.max(0, this.skipCooldown - dt);
    if (this.vaultWindow > 0) this.vaultWindow = Math.max(0, this.vaultWindow - dt);

    if (this.mode === 'air' || this.mode === 'glide') {
      this.lastAirSpeedXZ = Math.max(this.lastAirSpeedXZ * (1 - dt * 0.5), this.speedXZ);
    }

    if (c.jump) this.jumpBuffer = 0.14;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    switch (this.mode) {
      case 'ground': this.updateGround(dt, c, mag, nx, nz, world); break;
      case 'swim': this.updateSwim(dt, c, mag, nx, nz, world); break;
      case 'climb': this.updateClimb(dt, c, cosY, sinY, world); break;
      default: this.updateAir(dt, c, mag, nx, nz, world); break;
    }

    // Island boundary
    const r = Math.hypot(this.pos.x, this.pos.z);
    const maxR = HALF - 12;
    if (r > maxR) { this.pos.x *= maxR / r; this.pos.z *= maxR / r; }

    // Stamina regeneration (standing/surfing on solid ground when not sprinting)
    if (this.mode === 'ground' && !this.sprinting) {
      this.regenDelay -= dt;
      if (this.regenDelay <= 0) {
        this.stamina = Math.min(this.staminaMax, this.stamina + (this.exhausted ? 30 : 46) * dt);
        if (this.stamina >= this.staminaMax && this.exhausted) {
          this.exhausted = false;
          this.events.recovered?.();
        }
      }
    }

    const g = world.ground(this.pos.x, this.pos.z, this.pos.y);
    this.airHeight = Math.max(0, this.pos.y - Math.max(g, SWIM_FLOOR));
    this.syncModel(mag, g, dt);
  }

  // ---------------------------------------------------------------- Ground & Biome Slope Surfing
  private updateGround(dt: number, c: PlayerControls, mag: number, nx: number, nz: number, world: WorldQuery) {
    this.aeroLoad = Math.max(0, this.aeroLoad - dt * 1.4);
    this.skimFactor = 0;
    this.wasDiving = false;

    // Momentum Vault Jump within short window after fast landing
    if (this.jumpBuffer > 0 && this.vaultWindow > 0 && this.speedXZ > 10.5) {
      this.jumpBuffer = 0;
      this.vaultWindow = 0;
      this.surfKind = 'none';
      this.areteActive = false;
      this.toAir(VAULT_VY);
      this.vel.x *= VAULT_SPEED_MUL;
      this.vel.z *= VAULT_SPEED_MUL;
      this.usedAirJump = true;
      this.squash = -0.4; this.squashV = 0;
      this.events.vault?.();
      return;
    }

    // Surface profile for snow/sandstone steep-slope surfing and knife-edge arête ridges
    const surf = world.surface?.(this.pos.x, this.pos.z, Math.sin(this.facing), Math.cos(this.facing), this.surfTmp);
    if (surf) {
      const isSnow = surf.snowW > 0.32;
      const isCanyon = surf.canyonW > 0.32;
      const canSurf = (isSnow || isCanyon) && surf.slope >= SURF_MIN_SLOPE && surf.slope < 1.38;

      if (canSurf) {
        const downX = -surf.gx / Math.max(surf.slope, 1e-4);
        const downZ = -surf.gz / Math.max(surf.slope, 1e-4);
        const moveX = mag > 1e-4 ? nx : Math.sin(this.facing);
        const moveZ = mag > 1e-4 ? nz : Math.cos(this.facing);
        const downhillDot = moveX * downX + moveZ * downZ;
        if (downhillDot > 0.18 || (this.surfKind !== 'none' && this.speedXZ > 9.5)) {
          this.updateSlopeSurf(dt, c, mag, moveX, moveZ, downX, downZ, surf, isSnow ? 'snow' : 'scree', world);
          return;
        }
      }

      // Crest Pop when launching out of fast slope surf over a convex ridge drop
      if (this.surfKind !== 'none' && this.speedXZ > 13.5 && this.prevSurfSlope - surf.slope > 0.25) {
        this.surfKind = 'none';
        this.areteActive = false;
        this.toAir(CREST_POP_VY);
        this.usedAirJump = true;
        this.events.vault?.();
        return;
      }
    }

    this.surfKind = 'none';

    // Knife-edge triangular arête ridge boost (free sprint stamina + extra speed)
    const onArete = !!surf && surf.arete > ARETE_MIN_CONVEXITY && this.speedXZ > 5.5;
    this.areteActive = onArete;
    if (onArete) this.areteSway += dt * 7.5;

    let speed = RUN;
    if (this.exhausted) speed = RUN * 0.55;
    else if (c.sprint && mag > 0.2 && (onArete || this.spend(COST_SPRINT * dt))) {
      speed = SPRINT;
      this.sprinting = true;
    }
    if (onArete && !this.exhausted) speed *= 1 + ARETE_SPEED_BOOST;
    if (this.iceGlazeT > 0 && !this.exhausted) speed *= 1.22;

    const k = Math.min(1, dt * (mag > 0.05 ? 12 : 16));
    // Preserve high landing carry momentum gracefully during the short vault window
    const targetVx = nx * speed * mag;
    const targetVz = nz * speed * mag;
    const decelK = this.vaultWindow > 0 && this.speedXZ > speed ? Math.min(1, dt * 2.2) : k;
    this.vel.x += (targetVx - this.vel.x) * decelK;
    this.vel.z += (targetVz - this.vel.z) * decelK;

    const v = Math.hypot(this.vel.x, this.vel.z);
    if (v > 0.02) {
      const mx = this.vel.x / v, mz = this.vel.z / v;
      const stepLen = v * dt;
      let blocked = false;
      const tryMove = (ax: number, az: number): boolean => {
        const tx = this.pos.x + ax * stepLen, tz = this.pos.z + az * stepLen;
        const gT = world.ground(tx, tz, this.pos.y);
        const rise = gT - this.pos.y;
        if (rise / Math.max(stepLen, 1e-4) > MAX_CLIMB_RATIO && rise > 0.05) return false;
        if (rise > 0) {
          const slow = 1 - Math.min(0.55, (rise / stepLen) * 0.4);
          this.pos.x += ax * stepLen * slow; this.pos.z += az * stepLen * slow;
        } else { this.pos.x = tx; this.pos.z = tz; }
        return true;
      };
      if (!tryMove(mx, mz)) {
        blocked = true;
        if (!tryMove(mx, 0)) { this.vel.x *= 0.5; if (!tryMove(0, mz)) this.vel.z *= 0.5; }
      }
      if (mag > 0.05) {
        const diff = wrapAngle(Math.atan2(nx, nz) - this.facing);
        this.facing += diff * Math.min(1, dt * 12);
      }
      this.bob += dt * v * 1.6;

      // Pushing into a cliff -> grab on and climb
      if (blocked && mag > 0.3 && this.canUseStamina()) {
        const [gx, gz] = this.gradient(world, this.pos.x + mx * 0.5, this.pos.z + mz * 0.5);
        const slope = Math.hypot(gx, gz);
        const into = (gx * nx + gz * nz) / Math.max(slope, 1e-4);
        if (slope > MANTLE_SLOPE + 0.1 && into > 0.35) { this.enterClimb(); return; }
      }
    }

    world.collide(this.pos);

    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      this.toAir(JUMP_V);
      this.usedAirJump = true;
      this.squash = -0.35; this.squashV = 0;
      this.events.jump?.();
      return;
    }

    const g = world.ground(this.pos.x, this.pos.z, this.pos.y);
    if (g < SWIM_FLOOR) { this.mode = 'swim'; this.pos.y = Math.max(g, SWIM_FLOOR); this.vel.y = 0; return; }
    if (this.pos.y - g > 0.7) { this.toAir(0); return; } // walked off a ledge
    this.pos.y = g;
    this.vel.y = 0;
  }

  private updateSlopeSurf(
    dt: number,
    c: PlayerControls,
    mag: number,
    nx: number,
    nz: number,
    downX: number,
    downZ: number,
    surf: SurfaceProfile,
    kind: 'snow' | 'scree',
    world: WorldQuery,
  ) {
    this.surfKind = kind;
    this.prevSurfSlope = surf.slope;
    this.areteActive = false;

    const steerX = downX * 0.72 + nx * 0.45 * (mag > 0.1 ? mag : 0);
    const steerZ = downZ * 0.72 + nz * 0.45 * (mag > 0.1 ? mag : 0);
    const slen = Math.max(1e-4, Math.hypot(steerX, steerZ));
    const txDir = steerX / slen;
    const tzDir = steerZ / slen;

    const targetSp = Math.min(SURF_MAX_SPEED, 12.5 + surf.slope * 15.5 + (c.sprint ? 2.5 : 0));
    const curSp = Math.max(9.5, this.speedXZ);
    const nextSp = Math.min(SURF_MAX_SPEED, curSp + (targetSp - curSp) * Math.min(1, dt * (SURF_ACCEL * 0.14)));

    const curYaw = this.speedXZ > 0.5 ? Math.atan2(this.vel.x, this.vel.z) : Math.atan2(txDir, tzDir);
    const steerYaw = curYaw + wrapAngle(Math.atan2(txDir, tzDir) - curYaw) * Math.min(1, dt * SURF_TURN_RATE);
    this.vel.x = Math.sin(steerYaw) * nextSp;
    this.vel.z = Math.cos(steerYaw) * nextSp;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    world.collide(this.pos);

    const sp = this.speedXZ;
    if (sp > 0.5) {
      const diff = wrapAngle(Math.atan2(this.vel.x, this.vel.z) - this.facing);
      this.facing += diff * Math.min(1, dt * 8);
    }

    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      this.surfKind = 'none';
      this.toAir(11.4 + Math.min(4.0, sp * 0.14));
      this.usedAirJump = true;
      this.squash = -0.35; this.squashV = 0;
      this.events.vault?.();
      return;
    }

    const g = world.ground(this.pos.x, this.pos.z, this.pos.y);
    if (g < WATER_LEVEL - 0.15) {
      if (sp >= SKIP_MIN_SPEED && this.skipCount < SKIP_MAX_COUNT) {
        this.surfKind = 'none';
        this.performHydroSkip(false);
      } else if (g < SWIM_FLOOR) {
        this.surfKind = 'none';
        this.mode = 'swim';
        this.pos.y = SWIM_FLOOR;
        this.vel.y = 0;
      } else {
        this.pos.y = g;
        this.vel.y = 0;
      }
      return;
    }
    if (this.pos.y - g > 1.35) {
      this.surfKind = 'none';
      this.toAir(0);
      return;
    }

    this.pos.y = g;
    this.vel.y = 0;

    this.surfAudioAcc += dt;
    if (this.surfAudioAcc > 0.11) {
      this.surfAudioAcc = 0;
      this.events.surfTick?.(kind, Math.min(1, sp / 20));
    }
  }

  // ---------------------------------------------------------------- Swim
  private updateSwim(dt: number, c: PlayerControls, mag: number, nx: number, nz: number, world: WorldQuery) {
    this.surfKind = 'none';
    this.areteActive = false;
    this.skimFactor = 0;
    this.wasDiving = false;
    this.skipCount = 0;
    this.aeroLoad = Math.max(0, this.aeroLoad - dt * 1.2);

    let speed = this.exhausted ? SWIM * 0.6 : SWIM;
    if (c.sprint && mag > 0.2 && !this.exhausted && this.spend(COST_SWIM_DASH * dt)) { speed = SWIM_DASH; this.sprinting = true; }
    const k = Math.min(1, dt * 5);
    this.vel.x += (nx * speed * mag - this.vel.x) * k;
    this.vel.z += (nz * speed * mag - this.vel.z) * k;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    if (mag > 0.05) {
      const diff = wrapAngle(Math.atan2(nx, nz) - this.facing);
      this.facing += diff * Math.min(1, dt * 8);
      this.bob += dt * speed * 1.2;
    }
    world.collide(this.pos);
    // Gentle regen while floating still
    if (mag < 0.05 && !this.exhausted) this.stamina = Math.min(this.staminaMax, this.stamina + 8 * dt);

    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      this.toAir(JUMP_V * 0.75);
      this.usedAirJump = true;
      this.events.jump?.();
      return;
    }
    const g = world.ground(this.pos.x, this.pos.z, this.pos.y);
    if (g >= SWIM_FLOOR) { this.mode = 'ground'; this.pos.y = g; return; }
    this.pos.y = SWIM_FLOOR;
    this.vel.y = 0;
  }

  // ---------------------------------------------------------------- Air, Aeroelastic Glide & Hydro-Skip
  private performHydroSkip(fromGlide: boolean) {
    if (fromGlide) {
      this.events.glideClose?.();
      this.mode = 'air';
      this.diving = false;
      this.wasDiving = false;
      this.skimFactor = 0;
    } else {
      this.mode = 'air';
    }
    this.skipCount += 1;
    this.skipCooldown = 0.16;
    this.airTime = 0;
    this.usedAirJump = true;
    this.pos.y = WATER_LEVEL + 0.3;
    this.vel.x *= SKIP_CARRY;
    this.vel.z *= SKIP_CARRY;
    this.vel.y = SKIP_BASE_BOUNCE + SKIP_ESCALATION * (this.skipCount - 1);
    this.events.hydroSkip?.(this.skipCount);
  }

  private updateAir(dt: number, c: PlayerControls, mag: number, nx: number, nz: number, world: WorldQuery) {
    this.airTime += dt;
    this.surfKind = 'none';
    this.areteActive = false;
    const gHere = world.ground(this.pos.x, this.pos.z, this.pos.y);
    const height = Math.max(0, this.pos.y - Math.max(gHere, WATER_LEVEL));

    if (this.mode === 'glide') {
      const dive = c.sprint;
      this.diving = dive;
      const fx = mag > 0.1 ? nx : Math.sin(this.facing);
      const fz = mag > 0.1 ? nz : Math.cos(this.facing);
      const curSp = Math.max(10.5, this.speedXZ);

      // 1. Pull-up momentum conversion (dive -> glide release)
      if (this.wasDiving && !dive && this.aeroLoad > 0.22) {
        const inSweet = this.aeroLoad >= AERO_SWEET_MIN && this.aeroLoad <= AERO_SWEET_MAX;
        const pullSp = curSp + this.aeroLoad * GLIDE_PULL_SPEED_SCALE * 0.38 + (inSweet ? GLIDE_SWEET_BONUS_SPEED : 0);
        const cappedSp = Math.min(DIVE_SPEED + 5, Math.max(curSp, pullSp));
        this.vel.x = fx * cappedSp;
        this.vel.z = fz * cappedSp;
        this.vel.y = Math.max(this.vel.y, this.aeroLoad * GLIDE_PULL_LIFT + (inSweet ? GLIDE_SWEET_BONUS_LIFT : 0));
        this.zoomBoostT = inSweet ? 1.1 : 0.72;
        this.aeroLoad *= 0.28;
        this.events.sonicSnap?.(inSweet);
      }
      this.wasDiving = dive;

      // 2. Diving charge & aeroelastic overload stall collapse
      if (dive) {
        this.aeroLoad = Math.min(1.32, this.aeroLoad + AERO_CHARGE_RATE * dt);
        const diveSp = curSp + (DIVE_SPEED - curSp) * Math.min(1, dt * 2.1);
        const curYaw = this.speedXZ > 0.5 ? Math.atan2(this.vel.x, this.vel.z) : this.facing;
        const steerYaw = curYaw + wrapAngle(Math.atan2(fx, fz) - curYaw) * Math.min(1, dt * 2.8);
        this.vel.x = Math.sin(steerYaw) * diveSp;
        this.vel.z = Math.cos(steerYaw) * diveSp;
        this.vel.y += (-DIVE_SINK - this.vel.y) * Math.min(1, dt * 3.1);
        this.skimFactor = 0;

        if (this.aeroLoad >= AERO_STALL_THRESHOLD) {
          this.stallT = AERO_STALL_DUR;
          this.aeroLoad = 0;
          this.diving = false;
          this.toAir(Math.min(this.vel.y, -5));
          this.events.wingStall?.();
          return;
        }
      } else {
        // 3. Ground-effect skimming (< SKIM_HEIGHT) & momentum-preserving cruise
        const isSkim = height < SKIM_HEIGHT && curSp > 9.5;
        const rawSkim = isSkim ? smoothstep(SKIM_HEIGHT, 0.65, height) : 0;
        this.skimFactor += (rawSkim - this.skimFactor) * Math.min(1, dt * 7);

        if (this.skimFactor > 0.08) {
          this.aeroLoad = Math.min(AERO_SWEET_MAX * 0.94, this.aeroLoad + SKIM_AERO_GAIN * this.skimFactor * dt);
        } else {
          this.aeroLoad = Math.max(0, this.aeroLoad - AERO_DECAY_RATE * dt);
        }

        // Ley-line tailwind corridor along resonated shrine chords (bidirectional along chord axis)
        let chordBoost = 0;
        if (world.tailwind) {
          const rawTw = world.tailwind(this.pos.x, this.pos.y, this.pos.z, this.tmpTailwind);
          if (rawTw > 0.01) {
            const align = Math.abs(fx * this.tmpTailwind.x + fz * this.tmpTailwind.y);
            chordBoost = rawTw * smoothstep(0.35, 0.85, align);
          }
        }
        this.chordTailwind = chordBoost;

        const skimSp = GLIDE_SPEED
          + (SKIM_TARGET_SPEED - GLIDE_SPEED) * this.skimFactor
          + chordBoost * 5.8
          + this.slipstream * 4.8;
        const desiredSp = curSp < skimSp
          ? curSp + (skimSp - curSp) * Math.min(1, dt * 3.2)
          : curSp - (curSp - skimSp) * Math.min(1, dt * GLIDE_DRAG);
        const curYaw = this.speedXZ > 0.5 ? Math.atan2(this.vel.x, this.vel.z) : this.facing;
        const steerYaw = curYaw + wrapAngle(Math.atan2(fx, fz) - curYaw) * Math.min(1, dt * (3.0 + this.skimFactor * 1.4));
        this.vel.x = Math.sin(steerYaw) * desiredSp;
        this.vel.z = Math.cos(steerYaw) * desiredSp;

        const up = world.updraft(this.pos.x, this.pos.y, this.pos.z);
        let targetVy = this.petalGraceT > 0 ? -GLIDE_SINK * 0.48 : -GLIDE_SINK;
        if (this.skimFactor > 0.1) targetVy = -0.35 + this.skimFactor * 0.65;
        if (chordBoost > 0.2) targetVy = Math.max(targetVy, -1.25);
        if (this.slipstream > 0.08) targetVy = Math.max(targetVy, 0.8 + this.slipstream * 3.2);
        if (this.ringBoostT > 0) targetVy = Math.max(targetVy, 2.2);
        if (up > 0.01) targetVy = Math.max(targetVy, UPDRAFT_RISE * up);

        if (this.vel.y > targetVy && this.zoomBoostT > 0) {
          this.vel.y -= 11.5 * dt;
        } else {
          this.vel.y += (targetVy - this.vel.y) * Math.min(1, dt * (up > 0.01 ? 2.5 : 3.4));
        }

        // Ground-effect skimming is stamina-free and actively regenerates stamina; chords, slipstream & Petal Grace ease glide cost
        if (this.skimFactor > 0.2) {
          if (!this.exhausted) {
            this.stamina = Math.min(this.staminaMax, this.stamina + SKIM_STAMINA_REGEN * this.skimFactor * dt);
          }
        } else {
          const relief = Math.min(0.72, chordBoost * 0.45 + this.slipstream * 0.5 + (this.petalGraceT > 0 ? 0.35 : 0));
          if (!this.spend(COST_GLIDE * (1 - relief) * dt)) {
            this.toAir(this.vel.y);
          }
        }

        if (this.mode === 'glide' && c.jump) {
          this.jumpBuffer = 0;
          this.toAir(this.vel.y);
        }
      }

      const diff = wrapAngle(Math.atan2(fx, fz) - this.facing);
      this.facing += diff * Math.min(1, dt * 3.8);
    } else {
      // Freefall / Air control keeps horizontal momentum
      this.aeroLoad = Math.max(0, this.aeroLoad - dt * 0.9);
      this.skimFactor = 0;
      if (mag > 0.1) {
        const cur = Math.hypot(this.vel.x, this.vel.z);
        const sp = Math.max(RUN, cur);
        const k = Math.min(1, dt * 3);
        this.vel.x += (nx * sp * mag - this.vel.x) * k;
        this.vel.z += (nz * sp * mag - this.vel.z) * k;
        const diff = wrapAngle(Math.atan2(nx, nz) - this.facing);
        this.facing += diff * Math.min(1, dt * 6);
      }
      this.vel.y -= GRAVITY * dt;
      if (this.vel.y < -40) this.vel.y = -40;

      if (c.jump && this.stallT <= 0) {
        if (!this.usedAirJump && this.airTime < 0.13) {
          // Coyote-time jump after walking off a ledge
          this.vel.y = JUMP_V; this.usedAirJump = true; this.jumpBuffer = 0;
          this.events.jump?.();
        } else if (height > 1.6 && this.canUseStamina()) {
          this.jumpBuffer = 0;
          this.mode = 'glide';
          this.vel.y = Math.max(this.vel.y, -3);
          this.gliderV = 6;
          this.events.glideOpen?.();
        }
      }
    }

    // Horizontal motion with wall handling
    const tx = this.pos.x + this.vel.x * dt, tz = this.pos.z + this.vel.z * dt;
    const gT = world.ground(tx, tz, this.pos.y);
    if (gT > this.pos.y + 0.45) {
      const [gx, gz] = this.gradient(world, tx, tz);
      const slope = Math.hypot(gx, gz);
      const v = Math.hypot(this.vel.x, this.vel.z);
      const into = v > 0.1 ? (gx * this.vel.x + gz * this.vel.z) / (v * Math.max(slope, 1e-4)) : 0;
      if (slope > MANTLE_SLOPE + 0.1 && into > 0.3 && this.canUseStamina() && this.vel.y < 6) {
        // Find the wall surface between here and the target (binary search)
        let a = 0, b = 1;
        for (let i = 0; i < 8; i++) {
          const m = (a + b) / 2;
          const h = world.ground(this.pos.x + this.vel.x * dt * m, this.pos.z + this.vel.z * dt * m, this.pos.y);
          if (h > this.pos.y) b = m; else a = m;
        }
        this.pos.x += this.vel.x * dt * a;
        this.pos.z += this.vel.z * dt * a;
        this.pos.y = world.ground(this.pos.x, this.pos.z, this.pos.y);
        if (this.mode === 'glide') this.events.glideClose?.();
        this.enterClimb();
        return;
      }
      // Bonk: slide along whichever axis is free
      const gX = world.ground(tx, this.pos.z, this.pos.y);
      const gZ = world.ground(this.pos.x, tz, this.pos.y);
      if (gX <= this.pos.y + 0.45) this.pos.x = tx; else this.vel.x *= -0.1;
      if (gZ <= this.pos.y + 0.45) this.pos.z = tz; else this.vel.z *= -0.1;
    } else {
      this.pos.x = tx; this.pos.z = tz;
    }
    world.collide(this.pos);

    this.pos.y += this.vel.y * dt;
    const g = world.ground(this.pos.x, this.pos.z, this.pos.y);

    // Water contact: high-speed shallow impact triggers hydro-skipping
    if (g < WATER_LEVEL - 0.15 && this.pos.y <= WATER_LEVEL + 0.32 && this.vel.y < 0) {
      if (
        this.skipCooldown <= 0
        && this.speedXZ >= SKIP_MIN_SPEED
        && this.vel.y > SKIP_MAX_DOWN_VY
        && this.skipCount < SKIP_MAX_COUNT
      ) {
        this.performHydroSkip(this.mode === 'glide');
        return;
      }
    }

    if (g < SWIM_FLOOR && this.pos.y <= SWIM_FLOOR) {
      const impact = -this.vel.y;
      if (this.mode === 'glide') this.events.glideClose?.();
      this.mode = 'swim';
      this.pos.y = SWIM_FLOOR;
      this.vel.y = 0;
      this.vel.x *= 0.4; this.vel.z *= 0.4;
      this.skipCount = 0;
      this.events.splash?.(impact);
      return;
    }
    if (this.pos.y <= g) {
      const impact = -this.vel.y;
      if (this.mode === 'glide') this.events.glideClose?.();
      this.mode = 'ground';
      this.pos.y = g;
      this.vel.y = 0;
      this.skipCount = 0;
      this.skimFactor = 0;
      this.wasDiving = false;

      // Carry horizontal landing momentum & open the Vault-Jump window
      if (this.lastAirSpeedXZ > 10.5) {
        const carry = this.lastAirSpeedXZ * LAND_CARRY;
        const curSp = Math.hypot(this.vel.x, this.vel.z);
        if (carry > curSp) {
          this.vel.x = Math.sin(this.facing) * carry;
          this.vel.z = Math.cos(this.facing) * carry;
        }
        this.vaultWindow = VAULT_WINDOW;
      }
      this.lastAirSpeedXZ = 0;

      this.squash = Math.min(0.55, impact / 38); this.squashV = 0;
      this.events.land?.(impact);
      if (this.jumpBuffer > 0 && impact < 30) {
        this.jumpBuffer = 0;
        if (this.vaultWindow > 0 && this.speedXZ > 10.5) {
          this.vaultWindow = 0;
          this.toAir(VAULT_VY);
          this.vel.x *= VAULT_SPEED_MUL;
          this.vel.z *= VAULT_SPEED_MUL;
          this.usedAirJump = true;
          this.events.vault?.();
        } else {
          this.toAir(JUMP_V);
          this.usedAirJump = true;
          this.events.jump?.();
        }
      }
    }
  }

  // ---------------------------------------------------------------- Climb
  private updateClimb(dt: number, c: PlayerControls, cosY: number, sinY: number, world: WorldQuery) {
    this.aeroLoad = Math.max(0, this.aeroLoad - dt * 1.2);
    const [gx, gz] = this.gradient(world, this.pos.x, this.pos.z);
    const slope = Math.hypot(gx, gz);
    if (slope < MANTLE_SLOPE) { this.mode = 'ground'; return; }
    const ux = gx / slope, uz = gz / slope;
    this.wallDir.set(ux, uz);
    this.climbSlope = slope;
    this.facing = Math.atan2(ux, uz);

    // Sideways along the contour, oriented to match the camera's right
    let cx = uz, cz = -ux;
    if (cx * cosY + cz * -sinY < 0) { cx = -cx; cz = -cz; }

    if (c.jump) {
      if (c.move.y < -0.5) {
        // Kick off the wall
        this.facing += Math.PI;
        this.toAir(7);
        this.vel.x = -ux * 6; this.vel.z = -uz * 6;
        this.events.jump?.();
        return;
      }
      if (this.leapT <= 0) {
        if (this.spend(COST_LEAP)) { this.leapT = 0.4; this.events.climbLeap?.(); }
      }
    }

    let up = c.move.y, side = c.move.x;
    if (this.leapT > 0) { this.leapT -= dt; up = 2.4; side *= 0.3; }
    const inten = Math.min(1, Math.hypot(up, side));
    if (this.leapT <= 0) {
      if (!this.spend((inten > 0.1 ? COST_CLIMB * inten : COST_HANG) * dt)) {
        // Exhausted: lose grip and fall
        this.toAir(0);
        this.vel.x = -ux * 2.5; this.vel.z = -uz * 2.5;
        return;
      }
    }

    const cs = CLIMB * dt;
    const upH = (up * cs) / Math.sqrt(1 + slope * slope);
    const sideH = side * cs;
    const oy = this.pos.y;
    const tx = this.pos.x + ux * upH + cx * sideH;
    const tz = this.pos.z + uz * upH + cz * sideH;
    const ty = world.ground(tx, tz, this.pos.y);
    this.pos.set(tx, ty, tz);
    this.climbAnim += dt * inten * 7;

    if (ty < SWIM_FLOOR) { this.mode = 'swim'; this.pos.y = SWIM_FLOOR; return; }

    // Reached a ledge / ridge top -> mantle up
    const [ngx, ngz] = this.gradient(world, tx, tz);
    const nslope = Math.hypot(ngx, ngz);
    const ridge = up > 0.1 && world.ground(tx + ux * 0.6, tz + uz * 0.6, ty) < ty + 0.05;
    if ((nslope < MANTLE_SLOPE || ridge) && up > 0.1) {
      this.mode = 'air';
      this.airTime = 0;
      this.usedAirJump = true;
      this.vel.set(ux * 3.5, 6, uz * 3.5);
      this.leapT = 0;
      this.events.mantle?.();
      return;
    }
    if (nslope < MANTLE_SLOPE && ty < oy) { this.mode = 'ground'; return; }
  }

  // ---------------------------------------------------------------- Visuals
  syncModel(mag: number, groundY: number, dt = 0.016) {
    const t = this.animTime;
    const climbing = this.mode === 'climb';
    const gliding = this.mode === 'glide';
    const swimming = this.mode === 'swim';
    const surfing = this.surfKind !== 'none' && this.mode === 'ground';
    const moving = mag > 0.05 && this.mode === 'ground' && !surfing;

    // Springs
    this.squashV += (-180 * this.squash - 13 * this.squashV) * dt;
    this.squash += this.squashV * dt;
    const gTarget = gliding ? 1 : 0;
    this.gliderV += ((gTarget - this.gliderS) * 160 - 16 * this.gliderV) * dt;
    this.gliderS = Math.max(0, this.gliderS + this.gliderV * dt);
    this.glider.visible = this.gliderS > 0.02;
    this.glider.scale.setScalar(Math.max(0.001, this.gliderS));

    // Aeroelastic wing flex, high-frequency flutter & rigging tension color (wordless cue)
    if (gliding) {
      const load = this.aeroLoad;
      const nearStall = load > AERO_SWEET_MIN;
      const flutterAmp = load > 0.45 ? (load - 0.45) * (nearStall ? 0.16 : 0.06) : 0;
      this.glider.rotation.z = Math.sin(t * 54) * flutterAmp;
      this.glider.rotation.x = this.diving ? 0.34 : -Math.min(0.24, Math.max(0, this.vel.y) * 0.025);
      if (load > AERO_SWEET_MIN) {
        const kStr = smoothstep(AERO_SWEET_MIN, AERO_STALL_THRESHOLD, load);
        this.colStrTmp.copy(this.colStrWarn).lerp(this.colStrCrit, kStr);
        this.gliderStringsMat.color.copy(this.colStrTmp);
      } else {
        this.colStrTmp.copy(this.colStrBase).lerp(this.colStrWarn, smoothstep(0.25, AERO_SWEET_MIN, load));
        this.gliderStringsMat.color.copy(this.colStrTmp);
      }
    } else {
      this.glider.rotation.set(0, 0, 0);
      this.gliderStringsMat.color.copy(this.colStrBase);
    }

    // Bank into turns while gliding
    const turn = wrapAngle(this.facing - this.lastFacing) / Math.max(dt, 1e-3);
    const rollTarget = gliding ? Math.max(-0.6, Math.min(0.6, -turn * 0.35)) : 0;
    this.roll += (rollTarget - this.roll) * Math.min(1, dt * 5);

    this.model.position.copy(this.pos);
    if (climbing) {
      this.model.position.x -= this.wallDir.x * 0.32;
      this.model.position.z -= this.wallDir.y * 0.32;
    }
    if (swimming) this.model.position.y += 0.3 + Math.sin(t * 2.2) * 0.05;
    this.model.rotation.set(0, this.facing, this.roll);

    const sq = this.squash;
    this.body.scale.set(1 + sq * 0.35, 1 - sq * 0.5, 1 + sq * 0.35);

    let lean = 0, bodyY = 0;
    let bodyYaw = 0, bodyRoll = 0;
    let aL = 0, aR = 0, aLz = 0, aRz = 0, fL = 0, fR = 0;
    if (this.stallT > 0) {
      // Dramatic stall tumble flailing until recovery
      lean = 0.65 + Math.sin(t * 22) * 0.4;
      bodyRoll = Math.cos(t * 18) * 0.45;
      aL = -2.0 + Math.sin(t * 30) * 1.1;
      aR = -2.0 - Math.sin(t * 30) * 1.1;
      aLz = 0.65; aRz = -0.65;
    } else if (surfing) {
      bodyYaw = 0.46;
      bodyY = -0.1;
      lean = 0.28;
      aL = -0.35; aR = 0.35;
      aLz = 0.92; aRz = -0.92;
      fL = 0.14; fR = -0.14;
    } else if (moving) {
      const s = Math.sin(this.bob);
      bodyY = Math.abs(s) * (this.sprinting ? 0.16 : 0.12);
      lean = (this.sprinting ? 0.28 : 0.12) * mag;
      if (this.areteActive) bodyRoll = Math.sin(this.areteSway) * 0.24;
      const sw = (this.sprinting ? 1.25 : 0.85) * mag;
      aL = s * sw; aR = -s * sw;
      fL = -s * 0.22 * mag; fR = s * 0.22 * mag;
    } else if (climbing) {
      // Lie parallel to the rock face
      lean = Math.max(0.1, Math.min(1.1, Math.PI / 2 - Math.atan(this.climbSlope)));
      const s = Math.sin(this.climbAnim);
      aL = -2.6 + s * 0.5; aR = -2.6 - s * 0.5;
      fL = s * 0.15; fR = -s * 0.15;
    } else if (gliding) {
      aL = -2.9; aR = -2.9; aLz = 0.25; aRz = -0.25;
      lean = this.diving ? 0.9 : 0.18;
    } else if (swimming) {
      const s = Math.sin(this.bob);
      lean = 0.75 * Math.max(0.3, mag);
      aL = -1.6 + s * 1.2; aR = -1.6 - s * 1.2;
    } else if (this.mode === 'air') {
      aL = -0.9; aR = -0.9; aLz = 0.5; aRz = -0.5;
      fL = 0.2; fR = -0.2;
      lean = this.vel.y > 0 ? -0.05 : 0.08;
    } else if (this.exhausted) {
      const pant = Math.sin(t * 5.8);
      lean = 0.28 + pant * 0.05;
      bodyY = -0.04 + pant * 0.025;
      aL = 0.22 + pant * 0.08; aR = 0.22 + pant * 0.08;
      aLz = 0.14; aRz = -0.14;
    } else {
      const br = Math.sin(t * 1.8) * 0.04;
      aL = br; aR = -br; aLz = 0.08; aRz = -0.08;
    }
    const k = Math.min(1, dt * 14);
    this.body.position.y += (bodyY - this.body.position.y) * k;
    this.body.rotation.x += (lean - this.body.rotation.x) * k;
    this.body.rotation.y += (bodyYaw - this.body.rotation.y) * Math.min(1, dt * 10);
    this.body.rotation.z += (bodyRoll - this.body.rotation.z) * Math.min(1, dt * 10);
    this.armL.rotation.x += (aL - this.armL.rotation.x) * k;
    this.armR.rotation.x += (aR - this.armR.rotation.x) * k;
    this.armL.rotation.z += (aLz - this.armL.rotation.z) * k;
    this.armR.rotation.z += (aRz - this.armR.rotation.z) * k;
    this.footL.position.z += (fL - this.footL.position.z) * k;
    this.footR.position.z += (fR - this.footR.position.z) * k;

    // Scarf flutters with speed
    const sp = this.speedXZ + Math.abs(this.vel.y) * 0.5;
    this.tail.rotation.x = 0.35 + Math.min(1.25, sp * 0.08) + Math.sin(t * (6 + sp)) * Math.min(0.25, sp * 0.02);

    this.shadow.position.set(this.pos.x, Math.max(groundY, WATER_LEVEL) + 0.06, this.pos.z);
    const h = Math.max(0, this.pos.y - groundY);
    this.shadow.scale.setScalar(Math.max(0.3, 1 - h * 0.03));
    this.shadow.visible = !swimming && !climbing;
  }
}
