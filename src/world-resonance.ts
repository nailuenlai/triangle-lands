import { WATER_LEVEL, smoothstep } from './terrain.ts';
import {
  RESONANCE_CHORDS,
  RESONANCE_TRIANGLES,
  TOWER_NOTES,
  pointInTriangle,
  pointToSegment2D,
} from './world-layout.ts';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface Vec2Writer {
  set(x: number, y: number): unknown;
}

export type ResonancePlayerMode = 'ground' | 'air' | 'glide' | 'climb' | 'swim';

export interface ResonanceTerrainPort {
  height(x: number, z: number): number;
}

export interface ResonanceShrinePort {
  readonly def: { readonly x: number; readonly z: number };
  readonly activated: boolean;
}

export interface ResonanceUpdraftPort {
  readonly x: number;
  readonly z: number;
  readonly base: number;
  readonly nexusTag: string;
  active: boolean;
  strength(x: number, y: number, z: number): number;
}

export interface ResonanceWonderPlayerContext {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speedXZ: number;
  mode: ResonancePlayerMode;
  sprint: boolean;
  lookDirX: number;
  lookDirZ: number;
}

export interface ResonanceWonderEvent {
  wonderId: string;
  biomeIndex: number;
  noteStep?: number;
  completed?: boolean;
  impulse?: [number, number, number];
  blessing?: 'petalGrace' | 'iceGlaze' | 'sporeThermal' | 'bonesThermal' | 'archSurge' | 'gateLaunch';
  gust?: 'soft' | 'bright';
  startled?: boolean;
  thermalLift?: number;
  burstPos?: [number, number, number];
  burstColor?: string;
}

export interface ResonanceWonderPort {
  readonly def: { readonly id: string };
  readonly discovered: boolean;
  sampleThermal(x: number, y: number, z: number): number;
  updateInteraction(dt: number, t: number, ctx: ResonanceWonderPlayerContext): ResonanceWonderEvent | null;
}

export interface ResonanceBirdFlocksPort {
  sampleSlipstream(px: number, py: number, pz: number): number;
}

export interface ResonanceEchoButterflyPort<TVec extends Vec3Like = Vec3Like> {
  update(dt: number, t: number, playerPos: TVec, isGliding: boolean): { slipstream: number };
}

export interface ResonanceEchoForgeEvent {
  gateIndex?: number;
  reverse?: boolean;
  turnaroundImpulse?: [number, number, number];
  boostImpulse?: [number, number, number];
  completed?: boolean;
  failed?: boolean;
  burstPos?: [number, number, number];
}

export interface ResonanceEchoForgePort<TVec extends Vec3Like = Vec3Like> {
  update(
    dt: number,
    t: number,
    playerPos: TVec,
    playerVel: TVec,
    isAirborne: boolean,
    isGliding: boolean,
  ): ResonanceEchoForgeEvent | null;
  reset(): void;
}

export interface ResonancePlayerPort<TVec extends Vec3Like = Vec3Like> {
  readonly pos: TVec;
  readonly vel: TVec;
  readonly speedXZ: number;
  readonly mode: ResonancePlayerMode;
  readonly sprinting: boolean;
  readonly gliding: boolean;
  slipstream: number;
  stamina: number;
  readonly staminaMax: number;
  exhausted: boolean;
  petalGraceT: number;
  iceGlazeT: number;
  applyImpulse(vx: number, vy: number, vz: number, launchToAir?: boolean): void;
}

export interface WorldResonanceEffects {
  playTriangleTriad(notes: readonly number[], subtle: boolean): void;
  playSlipstreamChime(step: number): void;
  playCourseDone(): void;
  playCourseFail(): void;
  playForgeGate(gateIndex: number, reverse: boolean): void;
  playWonderGust(bright: boolean): void;
  playShyStartle(): void;
  playWonderNote(noteStep: number, biomeIndex: number, completed: boolean): void;
  burst(
    x: number,
    y: number,
    z: number,
    count: number,
    color: string,
    speed: number,
    size: number,
    life: number,
    gravity: number,
  ): void;
}

export interface WorldResonanceDeps<TVec extends Vec3Like = Vec3Like> {
  terrain: ResonanceTerrainPort;
  shrines: readonly ResonanceShrinePort[];
  wonders: readonly ResonanceWonderPort[];
  updrafts: readonly ResonanceUpdraftPort[];
  birdFlocks: ResonanceBirdFlocksPort;
  echoButterfly: ResonanceEchoButterflyPort<TVec>;
  echoForge: ResonanceEchoForgePort<TVec>;
  farPos: TVec;
  effects: WorldResonanceEffects;
}

export interface WorldResonanceStepContext<TVec extends Vec3Like = Vec3Like> {
  player: ResonancePlayerPort<TVec>;
  interactive: boolean;
  introSwoop: boolean;
  lookDirX: number;
  lookDirZ: number;
}

const TRIAD_ANNOUNCE_DELAY = 0.95;
const TRIAD_RECHIME_COOLDOWN = 24;
const SLIPSTREAM_CHIME_COOLDOWN = 0.85;

/**
 * Unifies island-wide Shrine triangulation (Resonance Chords, Resonance Triangles,
 * Centroid Nexuses) with near-field living ecology (Wonders, Echo-Butterfly,
 * Echo-Forge, and crane slipstreams) behind a zero-DOM, zero-Three.js interface.
 */
export class WorldResonance<TVec extends Vec3Like = Vec3Like> {
  /** Preserved Set reference across resets for DevGame contract compatibility. */
  readonly wonderRewards = new Set<string>();

  private activeTriangleId: string | null = null;
  private readonly triLastChimed = new Map<string, number>();
  private readonly pendingTriadChimes: { delay: number; notes: number[] }[] = [];
  private slipChimeCd = 0;
  private slipChimeStep = 0;

  private readonly wonderCtx: ResonanceWonderPlayerContext = {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    speedXZ: 0,
    mode: 'ground',
    sprint: false,
    lookDirX: 0,
    lookDirZ: -1,
  };

  private readonly deps: WorldResonanceDeps<TVec>;

  constructor(deps: WorldResonanceDeps<TVec>) {
    this.deps = deps;
  }

  /** Pure spatial query blending updraft columns and Wonder thermals at (x, y, z). */
  sampleUpdraft(x: number, y: number, z: number): number {
    let s = 0;
    for (const u of this.deps.updrafts) s = Math.max(s, u.strength(x, y, z));
    for (const w of this.deps.wonders) s = Math.max(s, w.sampleThermal(x, y, z));
    return s;
  }

  /**
   * Pure spatial query for Resonance Chord gliding tailwind corridors.
   * Discovered Wonders lying on a chord amplify it into a gilded chord (1.45x).
   */
  sampleTailwind(x: number, y: number, z: number, out: Vec2Writer): number {
    const h = this.deps.terrain.height(x, z);
    const agl = y - Math.max(h, WATER_LEVEL);
    if (agl < 4.5 || agl > 95) return 0;
    let best = 0;
    for (const chord of RESONANCE_CHORDS) {
      const ta = this.deps.shrines[chord.a];
      const tb = this.deps.shrines[chord.b];
      if (!ta?.activated || !tb?.activated) continue;
      const seg = pointToSegment2D(x, z, ta.def.x, ta.def.z, tb.def.x, tb.def.z);
      if (seg.dist > 22) continue;
      const gilded =
        !!chord.wonderId &&
        this.deps.wonders.some((w) => w.def.id === chord.wonderId && w.discovered);
      const s = smoothstep(22, 5, seg.dist) * (gilded ? 1.45 : 1.0);
      if (s > best) {
        best = s;
        out.set(seg.dirX, seg.dirZ);
      }
    }
    return best;
  }

  /** Activates Centroid Nexus updrafts for closed Resonance Triangles and the Grand Apex spire. */
  syncNexuses(announce: boolean): void {
    const { shrines, updrafts, effects } = this.deps;
    let newlyCompletedNotes: number[] | null = null;

    for (const tri of RESONANCE_TRIANGLES) {
      const [ia, ib, ic] = tri.verts;
      const closed = shrines[ia]?.activated && shrines[ib]?.activated && shrines[ic]?.activated;
      if (!closed) continue;
      const nexus = updrafts.find((u) => u.nexusTag === `tri:${tri.id}`);
      if (nexus && !nexus.active) {
        nexus.active = true;
        if (announce) {
          newlyCompletedNotes = [TOWER_NOTES[ia], TOWER_NOTES[ib], TOWER_NOTES[ic]];
          effects.burst(nexus.x, nexus.base + 8, nexus.z, 48, '#ffe27a', 11, 0.7, 1.8, 0.5);
        }
      }
    }

    if (shrines.length > 0 && shrines.every((t) => t.activated)) {
      const apex = updrafts.find((u) => u.nexusTag === 'grand');
      if (apex && !apex.active) {
        apex.active = true;
        if (announce) {
          effects.burst(apex.x, apex.base + 12, apex.z, 90, '#ffe89c', 14, 0.85, 2.2, 0.2);
        }
      }
    }

    if (newlyCompletedNotes) {
      this.pendingTriadChimes.push({ delay: TRIAD_ANNOUNCE_DELAY, notes: newlyCompletedNotes });
    }
  }

  /**
   * Advances delayed triad chimes, Resonance Triangle entry harmonics, Echo-Butterfly & crane
   * slipstreams, Echo-Forge gates, and Living Wonder near-field interactions.
   */
  step(dt: number, elapsed: number, ctx: WorldResonanceStepContext<TVec>): void {
    const { birdFlocks, echoButterfly, echoForge, wonders, farPos, effects } = this.deps;
    const { player, interactive, introSwoop } = ctx;

    // 0. Advance dt-driven delayed triad announcements (runs across cinematic / play / vista)
    for (let i = this.pendingTriadChimes.length - 1; i >= 0; i--) {
      const item = this.pendingTriadChimes[i];
      item.delay -= dt;
      if (item.delay <= 0) {
        this.pendingTriadChimes.splice(i, 1);
        effects.playTriangleTriad(item.notes, false);
      }
    }

    if (this.slipChimeCd > 0) this.slipChimeCd = Math.max(0, this.slipChimeCd - dt);

    // 1. Resonance Triangle interior triad chime
    if (interactive) {
      this.stepTriangleTriad(elapsed, player.pos.x, player.pos.z);
    }

    // 2. Echo-Butterfly cross-session glide ghost & BirdFlocks Crane slipstreams
    const bf = echoButterfly.update(dt, elapsed, player.pos, interactive && player.gliding);
    let slip = bf.slipstream;
    if (interactive && player.gliding) {
      const birdSlip = birdFlocks.sampleSlipstream(player.pos.x, player.pos.y, player.pos.z);
      slip = Math.max(slip, birdSlip);
    }
    player.slipstream = interactive && player.gliding ? slip : 0;
    if (interactive && player.gliding && slip > 0.25 && this.slipChimeCd <= 0) {
      this.slipChimeCd = SLIPSTREAM_CHIME_COOLDOWN;
      effects.playSlipstreamChime(this.slipChimeStep++);
      effects.burst(
        player.pos.x,
        player.pos.y + 1.2,
        player.pos.z,
        12,
        bf.slipstream > 0.25 ? '#ffe288' : '#7fffe6',
        5.2,
        0.42,
        0.75,
        0,
      );
    }

    // 3. Echo-Forge self-forged reverse wind-gate course
    const isAirborne = player.mode === 'air' || player.mode === 'glide';
    const forgeEv = echoForge.update(
      dt,
      elapsed,
      interactive ? player.pos : farPos,
      player.vel,
      interactive && isAirborne,
      interactive && player.gliding,
    );
    if (forgeEv && interactive) {
      if (forgeEv.burstPos) {
        const [bx, by, bz] = forgeEv.burstPos;
        effects.burst(
          bx,
          by,
          bz,
          forgeEv.completed ? 65 : 24,
          forgeEv.reverse ? '#72fff0' : '#ffbe55',
          forgeEv.completed ? 11 : 6.5,
          0.55,
          1.1,
          0.2,
        );
      }
      if (forgeEv.completed) {
        effects.playCourseDone();
        player.stamina = player.staminaMax;
        player.exhausted = false;
      } else if (forgeEv.failed) {
        effects.playCourseFail();
      } else if (forgeEv.gateIndex !== undefined) {
        effects.playForgeGate(forgeEv.gateIndex, !!forgeEv.reverse);
      }
      if (forgeEv.turnaroundImpulse) {
        const [ix, iy, iz] = forgeEv.turnaroundImpulse;
        player.applyImpulse(ix, iy, iz, true);
        effects.playWonderGust(true);
      }
      if (forgeEv.boostImpulse) {
        const [ix, iy, iz] = forgeEv.boostImpulse;
        player.applyImpulse(ix, iy, iz, false);
      }
    }

    // 4. Six Living Temperamental Wonders near-field ecology
    if (!interactive || introSwoop) return;
    const fLen = Math.hypot(ctx.lookDirX, ctx.lookDirZ) || 1;
    const wCtx = this.wonderCtx;
    wCtx.x = player.pos.x;
    wCtx.y = player.pos.y;
    wCtx.z = player.pos.z;
    wCtx.vx = player.vel.x;
    wCtx.vz = player.vel.z;
    wCtx.speedXZ = player.speedXZ;
    wCtx.mode = player.mode;
    wCtx.sprint = player.sprinting;
    wCtx.lookDirX = ctx.lookDirX / fLen;
    wCtx.lookDirZ = ctx.lookDirZ / fLen;

    for (const w of wonders) {
      const ev = w.updateInteraction(dt, elapsed, wCtx);
      if (!ev) continue;
      if (ev.startled) effects.playShyStartle();
      if (ev.gust) effects.playWonderGust(ev.gust === 'bright');
      if (ev.noteStep !== undefined) {
        effects.playWonderNote(ev.noteStep, ev.biomeIndex, !!ev.completed);
      }
      if (ev.impulse) {
        const [ix, iy, iz] = ev.impulse;
        player.applyImpulse(ix, iy, iz, iy > 4);
      }
      if (ev.blessing === 'petalGrace') player.petalGraceT = 18;
      else if (ev.blessing === 'iceGlaze') player.iceGlazeT = 18;
      if (ev.completed) this.wonderRewards.add(ev.wonderId);
      if (ev.burstPos) {
        const [bx, by, bz] = ev.burstPos;
        effects.burst(
          bx,
          by,
          bz,
          ev.completed ? 44 : 18,
          ev.burstColor ?? '#ffe27a',
          ev.completed ? 9.5 : 5.5,
          0.5,
          1.05,
          0.35,
        );
      }
    }
  }

  /**
   * Resets all in-session resonance & ecology state while preserving the wonderRewards
   * Set reference and Echo-Butterfly's cross-session glide replay path.
   */
  reset(): void {
    this.wonderRewards.clear();
    this.activeTriangleId = null;
    this.triLastChimed.clear();
    this.pendingTriadChimes.length = 0;
    this.slipChimeCd = 0;
    this.slipChimeStep = 0;
    this.deps.echoForge.reset();
  }

  private stepTriangleTriad(elapsed: number, px: number, pz: number): void {
    const { shrines, effects } = this.deps;
    let insideId: string | null = null;
    let insideVerts: readonly [number, number, number] | null = null;

    for (const tri of RESONANCE_TRIANGLES) {
      const [ia, ib, ic] = tri.verts;
      if (!shrines[ia]?.activated || !shrines[ib]?.activated || !shrines[ic]?.activated) continue;
      const ta = shrines[ia].def;
      const tb = shrines[ib].def;
      const tc = shrines[ic].def;
      if (pointInTriangle(px, pz, ta.x, ta.z, tb.x, tb.z, tc.x, tc.z)) {
        insideId = tri.id;
        insideVerts = tri.verts;
        break;
      }
    }

    if (insideId && insideId !== this.activeTriangleId && insideVerts) {
      const last = this.triLastChimed.get(insideId) ?? -999;
      if (elapsed - last > TRIAD_RECHIME_COOLDOWN) {
        this.triLastChimed.set(insideId, elapsed);
        effects.playTriangleTriad(
          insideVerts.map((i) => TOWER_NOTES[i]),
          true,
        );
      }
    }
    this.activeTriangleId = insideId;
  }
}
