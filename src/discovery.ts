import { WATER_LEVEL, smoothstep } from './terrain.ts';
import { BIOME_COUNT, sampleDominantBiomeIndex } from './biome-field.ts';
import { WONDER_DEFS } from './world-layout.ts';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type DiscoveryGameState = 'title' | 'play' | 'cinematic' | 'vista' | 'map';
export type DiscoveryPoiKind = 'none' | 'wonder';

export interface DiscoveryTerrainPort {
  height(x: number, z: number): number;
}

export interface DiscoveryShrinePort {
  readonly index: number;
  readonly def: { readonly x: number; readonly z: number };
  readonly base: number;
  readonly activated: boolean;
  discovered: boolean;
}

export interface DiscoveryWonderPort {
  readonly def: {
    readonly id: string;
    readonly x: number;
    readonly z: number;
    readonly sightY: number;
    readonly sightDist: number;
    readonly avoidR: number;
  };
  readonly baseY: number;
  readonly sightPos: Vec3Like;
  discovered: boolean;
}

export interface MomentContext {
  biomeIndex: number;
  biomeWeight: number;
  x: number;
  y: number;
  z: number;
  timeOfDay: number;
  nightFactor: number;
  sunsetFactor: number;
  lookDir: Vec3Like;
  sunDir: Vec3Like;
  moonDir: Vec3Like;
  terrain: DiscoveryTerrainPort;
}

export interface MomentDef {
  id: string;
  name: string;
  biomeIndex: number;
  desc: string;
  /** Check whether player is currently witnessing this temporal vista. */
  matches: (ctx: MomentContext) => boolean;
  /** Optional 0..1 hot/cold alignment score for harmonic fifth tuning before full capture lock. */
  alignment?: (ctx: MomentContext) => number;
}

const ICE_SPIRE_DEF = WONDER_DEFS.find((w) => w.id === 'ice_spire')!;
const ARCH_DEF = WONDER_DEFS.find((w) => w.id === 'arch')!;
const GATE_DEF = WONDER_DEFS.find((w) => w.id === 'gate')!;

function dot3(a: Vec3Like, b: Vec3Like): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function setNormalized(dx: number, dy: number, dz: number, out: Vec3Like): Vec3Like {
  const len = Math.hypot(dx, dy, dz) || 1;
  out.x = dx / len;
  out.y = dy / len;
  out.z = dz / len;
  return out;
}

/**
 * Projects the Ice Spire's 24.5m apex shadow tip onto the northern snowfield along -sunDir.
 * Returns null when the sun is below the horizon (sunDir.y <= 0.14).
 */
export function computeSpireShadowTip<T extends Vec3Like = Vec3Like>(
  terrain: DiscoveryTerrainPort,
  sunDir: Vec3Like,
  out?: T,
): T | null {
  if (sunDir.y <= 0.14) return null;
  const spireH = 24.5;
  const rawDist = spireH / sunDir.y;
  const dist = Math.min(68, Math.max(8, rawDist));
  const hLen = Math.hypot(sunDir.x, sunDir.z);
  if (hLen < 1e-4) return null;
  const sx = ICE_SPIRE_DEF.x - (sunDir.x / hLen) * dist;
  const sz = ICE_SPIRE_DEF.z - (sunDir.z / hLen) * dist;
  const sy = terrain.height(sx, sz);
  if (out) {
    out.x = sx;
    out.y = sy;
    out.z = sz;
    return out;
  }
  return { x: sx, y: sy, z: sz } as T;
}

const tmpShadowTip: Vec3Like = { x: 0, y: 0, z: 0 };
const tmpDir: Vec3Like = { x: 0, y: 0, z: 0 };

export const MOMENT_DEFS: MomentDef[] = [
  {
    id: 'aurora',
    name: '極光漫北境',
    biomeIndex: 5,
    desc: '靜立雪原夜空下，見翡翠極光垂天搖曳',
    matches: (c) => c.biomeIndex === 5 && c.biomeWeight > 0.35 && c.nightFactor > 0.52 && c.lookDir.z < 0.25,
    alignment: (c) => {
      if (c.biomeIndex !== 5 || c.biomeWeight <= 0.3 || c.nightFactor <= 0.45) return 0;
      return Math.max(0, Math.min(1, (0.55 - c.lookDir.z) / 0.85));
    },
  },
  {
    id: 'glowforest',
    name: '螢光之森',
    biomeIndex: 4,
    desc: '夜色浸染深林，菌光孢子在霧間悄然甦醒',
    matches: (c) => c.biomeIndex === 4 && c.biomeWeight > 0.38 && c.nightFactor > 0.52,
  },
  {
    id: 'cloudsea',
    name: '石林雲海',
    biomeIndex: 1,
    desc: '登高俯瞰石峰如島，或令光輪貫穿天生巨拱',
    matches: (c) => {
      if (c.biomeIndex !== 1 || c.biomeWeight <= 0.35) return false;
      if (c.y > 18.5 && c.nightFactor < 0.38) return true;
      // Alternate parallax alignment: frame the sun or moon directly through the Natural Arch crown
      const dist = Math.hypot(c.x - ARCH_DEF.x, c.z - ARCH_DEF.z);
      if (dist > 110 || dist < 12) return false;
      const celestial = c.nightFactor > 0.5 ? c.moonDir : c.sunDir;
      if (celestial.y <= 0.04) return false;
      setNormalized(ARCH_DEF.x - c.x, WATER_LEVEL + 16 - (c.y + 1.6), ARCH_DEF.z - c.z, tmpDir);
      return dot3(tmpDir, celestial) > 0.92 && dot3(c.lookDir, tmpDir) > 0.85;
    },
    alignment: (c) => {
      if (c.biomeIndex !== 1 || c.biomeWeight <= 0.3) return 0;
      if (c.y > 18.5 && c.nightFactor < 0.38) return 1;
      const dist = Math.hypot(c.x - ARCH_DEF.x, c.z - ARCH_DEF.z);
      if (dist > 110 || dist < 12) return 0;
      const celestial = c.nightFactor > 0.5 ? c.moonDir : c.sunDir;
      if (celestial.y <= 0.04) return 0;
      setNormalized(ARCH_DEF.x - c.x, WATER_LEVEL + 16 - (c.y + 1.6), ARCH_DEF.z - c.z, tmpDir);
      const align = Math.min(dot3(tmpDir, celestial), dot3(c.lookDir, tmpDir));
      return Math.max(0, Math.min(1, (align - 0.65) / 0.27));
    },
  },
  {
    id: 'redsunset',
    name: '赤谷夕照',
    biomeIndex: 2,
    desc: '落日餘暉灑滿丹崖，迎向熔金峽谷長風',
    matches: (c) => c.biomeIndex === 2 && c.biomeWeight > 0.35 && c.sunsetFactor > 0.40 && c.timeOfDay > 0.60,
    alignment: (c) => {
      if (c.biomeIndex !== 2 || c.biomeWeight <= 0.3 || c.sunsetFactor <= 0.32 || c.timeOfDay <= 0.56) return 0;
      const gazeSun = c.lookDir.x * c.sunDir.x + c.lookDir.z * c.sunDir.z;
      return Math.max(0.35, Math.min(1, (gazeSun + 0.35) / 1.15));
    },
  },
  {
    id: 'moonlake',
    name: '楓湖月影',
    biomeIndex: 3,
    desc: '明月倒映平湖秋水，遠望沉水古門雙影',
    matches: (c) =>
      c.biomeIndex === 3
      && c.biomeWeight > 0.32
      && c.nightFactor > 0.52
      && Math.hypot(c.x - 98, c.z - 138) < 105,
    alignment: (c) => {
      if (c.biomeIndex !== 3 || c.biomeWeight <= 0.3 || c.nightFactor <= 0.45) return 0;
      const d = Math.hypot(c.x - GATE_DEF.x, c.z - GATE_DEF.z);
      if (d > 115) return 0;
      setNormalized(GATE_DEF.x - c.x, WATER_LEVEL + 6 - (c.y + 1.6), GATE_DEF.z - c.z, tmpDir);
      return Math.max(0.4, Math.min(1, (dot3(c.lookDir, tmpDir) - 0.2) / 0.65));
    },
  },
  {
    id: 'sundial',
    name: '冰晶日晷',
    biomeIndex: 5,
    desc: '踏入冰晶尖塔投射的日晷影尖，以天象撥動雪原光影',
    matches: (c) => {
      const tip = computeSpireShadowTip(c.terrain, c.sunDir, tmpShadowTip);
      if (!tip) return false;
      const dTip = Math.hypot(c.x - tip.x, c.z - tip.z);
      if (dTip > 14.5) return false;
      setNormalized(
        ICE_SPIRE_DEF.x - c.x,
        (c.terrain.height(ICE_SPIRE_DEF.x, ICE_SPIRE_DEF.z) + 12) - (c.y + 1.6),
        ICE_SPIRE_DEF.z - c.z,
        tmpDir,
      );
      return dot3(c.lookDir, tmpDir) > 0.42;
    },
    alignment: (c) => {
      const tip = computeSpireShadowTip(c.terrain, c.sunDir, tmpShadowTip);
      if (!tip) return 0;
      const dTip = Math.hypot(c.x - tip.x, c.z - tip.z);
      if (dTip > 34) return 0;
      const posScore = Math.max(0, Math.min(1, (34 - dTip) / 20));
      setNormalized(
        ICE_SPIRE_DEF.x - c.x,
        (c.terrain.height(ICE_SPIRE_DEF.x, ICE_SPIRE_DEF.z) + 12) - (c.y + 1.6),
        ICE_SPIRE_DEF.z - c.z,
        tmpDir,
      );
      const gazeScore = Math.max(0, Math.min(1, (dot3(c.lookDir, tmpDir) - 0.1) / 0.45));
      return posScore * (0.45 + 0.55 * gazeScore);
    },
  },
];

export const WONDER_SHIMMER_COLORS: Record<string, string> = {
  sakura: '#ffc4da',
  arch: '#8ff5e8',
  bones: '#ffe0a8',
  gate: '#6beeff',
  spirittree: '#6cffdd',
  ice_spire: '#b6eeff',
};

export interface CameraEmphasis {
  readonly poiFocus: number;
  readonly poiKind: DiscoveryPoiKind;
  readonly poiFocusPos: Vec3Like | null;
  readonly momentFocus: number;
}

export interface DiscoveryEffects {
  onRegionEntered(biomeIndex: number, isFirst: boolean): void;
  onShrineDiscovered(shrineIndex: number, x: number, y: number, z: number): void;
  onWonderDiscovered(wonderId: string, x: number, y: number, z: number): void;
  onMomentCaptured(momentId: string, x: number, y: number, z: number): void;
  setPoiVisual(focus: number, color?: string): void;
  setMomentDwell(progress: number, alignment: number): void;
  spawnSparkle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: string,
    size: number,
    life: number,
    gravity: number,
    drag: number,
  ): void;
}

export interface DiscoveryDeps {
  terrain: DiscoveryTerrainPort;
  shrines: readonly DiscoveryShrinePort[];
  wonders: readonly DiscoveryWonderPort[];
  projectToNdc: (x: number, y: number, z: number) => Vec3Like;
  effects: DiscoveryEffects;
  random?: () => number;
}

export interface SightlineStepContext {
  state: DiscoveryGameState;
  introSwoop: boolean;
  cameraPos: Vec3Like;
  playerPos: Vec3Like;
}

export interface DiscoveryStepContext {
  state: DiscoveryGameState;
  introSwoop: boolean;
  playerPos: Vec3Like;
  playerSpeedXZ: number;
  lookDir: Vec3Like;
  sunDir: Vec3Like;
  moonDir: Vec3Like;
  timeOfDay: number;
  nightFactor: number;
  sunsetFactor: number;
}

export interface DiscoverySavedState {
  visitedBiomes?: readonly number[];
  moments?: readonly string[];
}

const DISCOVER_CADENCE = 0.25;
const MOMENT_DWELL_DURATION = 2.2;
const MOMENT_DECAY_RATE = 0.7;
const REGION_HYSTERESIS_DURATION = 0.75;
const REGION_REENTER_COOLDOWN = 28;
const WONDER_PULSE_DURATION = 4.0;

/**
 * Pure 44-step terrain line-of-sight check between two 3D points.
 * Matches CODING_STANDARDS.md: terrain heightfield only (excludes instanced vegetation).
 */
export function hasTerrainLineOfSight(
  terrain: DiscoveryTerrainPort,
  from: Vec3Like,
  toX: number,
  toY: number,
  toZ: number,
): boolean {
  const steps = 44;
  for (let i = 2; i < steps; i++) {
    const f = i / steps;
    const lx = from.x + (toX - from.x) * f;
    const ly = from.y + (toY - from.y) * f;
    const lz = from.z + (toZ - from.z) * f;
    if (terrain.height(lx, lz) > ly) return false;
  }
  return true;
}

/**
 * Owns Sightline Discovery (Shrines & Wonders), Temporal Moments (6 atmospheric/celestial
 * vistas + Ice Spire sundial), Region hysteresis tracking, and one-time Wonder Focus emphasis
 * behind a zero-DOM, zero-Three.js interface.
 */
export class DiscoveryDirector {
  /** Preserved Set references across resets for DevGame contract compatibility. */
  readonly visitedBiomes = new Set<number>();
  readonly capturedMoments = new Set<string>();

  private _currentBiome = 0;
  private pendingBiome = 0;
  private pendingBiomeT = 0;
  private readonly regionLastShown = new Map<number, number>();

  private discoverTimer = 0;

  private momentFocus = 0;
  private readonly momentDwell = new Map<string, number>();
  private sundialShimmerAcc = 0;
  private readonly sundialTip: Vec3Like = { x: 0, y: 0, z: 0 };

  private poiFocus = 0;
  private poiKind: DiscoveryPoiKind = 'none';
  private readonly poiFocusPos: Vec3Like = { x: 0, y: 0, z: 0 };
  private poiFocusHasPos = false;
  private poiPulse: { x: number; y: number; z: number; t: number; dur: number; color: string; kind: 'wonder' } | null = null;
  private poiSparkleAcc = 0;

  private readonly deps: DiscoveryDeps;
  private readonly rand: () => number;

  constructor(deps: DiscoveryDeps) {
    this.deps = deps;
    this.rand = deps.random ?? Math.random;
  }

  get currentBiome(): number {
    return this._currentBiome;
  }

  /** Read-only camera emphasis snapshot for CameraRig and DevGame.getPoiFocus(). */
  getCameraEmphasis(): CameraEmphasis {
    return {
      poiFocus: this.poiFocus,
      poiKind: this.poiKind,
      poiFocusPos: this.poiFocusHasPos ? this.poiFocusPos : null,
      momentFocus: this.momentFocus,
    };
  }

  /**
   * Scans unobstructed sightlines for undiscovered Shrines (altar or plume) and Wonders.
   * Suppressed during introSwoop. Pass `force = true` for deterministic DevGame.stepDiscovery().
   */
  checkSightlines(dt: number, ctx: SightlineStepContext, force = false): void {
    if (ctx.introSwoop) return;
    if (!force) {
      this.discoverTimer -= dt;
      if (this.discoverTimer > 0) return;
    }
    this.discoverTimer = DISCOVER_CADENCE;

    const { terrain, shrines, wonders, projectToNdc, effects } = this.deps;
    const inViewAndVisible = (x: number, y: number, z: number, maxNdc: number): boolean => {
      const ndc = projectToNdc(x, y, z);
      if (Math.abs(ndc.x) > maxNdc || Math.abs(ndc.y) > maxNdc || ndc.z <= 0 || ndc.z > 1) {
        return false;
      }
      return hasTerrainLineOfSight(terrain, ctx.cameraPos, x, y, z);
    };

    for (const t of shrines) {
      if (t.discovered) continue;
      const playerDist = Math.hypot(t.def.x - ctx.playerPos.x, t.def.z - ctx.playerPos.z);
      if (playerDist > 210) continue;
      const altarY = t.base + 3.6;
      const plumeY = t.base + 16.0;
      let seenY: number | null = null;
      if (inViewAndVisible(t.def.x, altarY, t.def.z, 0.88)) {
        seenY = altarY;
      } else if (!t.activated && inViewAndVisible(t.def.x, plumeY, t.def.z, 0.88)) {
        seenY = plumeY;
      }
      if (seenY === null) continue;
      t.discovered = true;
      effects.onShrineDiscovered(t.index, t.def.x, seenY, t.def.z);
    }

    for (const w of wonders) {
      if (w.discovered) continue;
      const dist = Math.hypot(w.def.x - ctx.playerPos.x, w.def.z - ctx.playerPos.z);
      if (dist > w.def.sightDist) continue;
      const s = w.sightPos;
      if (!inViewAndVisible(s.x, s.y, s.z, 0.86)) continue;
      w.discovered = true;
      if (ctx.state === 'play') {
        this.poiPulse = {
          x: s.x,
          y: s.y,
          z: s.z,
          t: 0,
          dur: WONDER_PULSE_DURATION,
          color: WONDER_SHIMMER_COLORS[w.def.id] ?? '#ffd685',
          kind: 'wonder',
        };
      }
      effects.onWonderDiscovered(w.def.id, s.x, s.y, s.z);
    }
  }

  /**
   * Advances Region tracking, Temporal Moments dwell/sundial, and Wonder Focus emphasis
   * according to the current game state.
   */
  step(dt: number, elapsed: number, ctx: DiscoveryStepContext): void {
    if (ctx.state === 'play') {
      this.stepRegionTracking(dt, elapsed, ctx.playerPos.x, ctx.playerPos.z);
      this.stepMoments(dt, ctx);
      this.stepPoiFocus(dt, ctx);
    } else if (ctx.state === 'vista') {
      this.stepPoiFocus(dt, ctx);
      this.stepMoments(dt, ctx);
    } else {
      this.stepPoiFocus(dt, ctx);
    }
  }

  /**
   * Immediately silences active Wonder Focus & Temporal Moment dwell visuals/audio
   * when entering map or cinematic modes.
   */
  suspendFocus(): void {
    this.poiPulse = null;
    this.poiFocus = 0;
    this.poiKind = 'none';
    this.poiFocusHasPos = false;
    this.poiSparkleAcc = 0;
    this.momentFocus = 0;
    this.deps.effects.setMomentDwell(0, 0);
    this.deps.effects.setPoiVisual(0);
  }

  /**
   * Resets all exploration state in place (preserving visitedBiomes & capturedMoments Set
   * references for DevGame) and optionally hydrates saved progress.
   */
  reset(startBiome: number, saved?: DiscoverySavedState): void {
    this.visitedBiomes.clear();
    this.capturedMoments.clear();
    this.momentDwell.clear();
    this.regionLastShown.clear();

    if (saved?.visitedBiomes) {
      for (const b of saved.visitedBiomes) {
        if (b >= 0 && b < BIOME_COUNT) this.visitedBiomes.add(b);
      }
    }
    if (saved?.moments) {
      for (const id of saved.moments) this.capturedMoments.add(id);
    }

    this._currentBiome = startBiome;
    this.pendingBiome = startBiome;
    this.pendingBiomeT = 0;
    this.visitedBiomes.add(startBiome);

    this.discoverTimer = 0;
    this.sundialShimmerAcc = 0;
    this.poiPulse = null;
    this.poiFocus = 0;
    this.poiKind = 'none';
    this.poiFocusHasPos = false;
    this.poiSparkleAcc = 0;
    this.momentFocus = 0;
    this.deps.effects.setPoiVisual(0);
    this.deps.effects.setMomentDwell(0, 1);
  }

  private stepRegionTracking(dt: number, elapsed: number, px: number, pz: number): void {
    const { index, weight } = sampleDominantBiomeIndex(px, pz);
    if (index === this._currentBiome) {
      this.pendingBiome = this._currentBiome;
      this.pendingBiomeT = 0;
      return;
    }
    if (weight < 0.42) return;
    if (index !== this.pendingBiome) {
      this.pendingBiome = index;
      this.pendingBiomeT = 0;
      return;
    }
    this.pendingBiomeT += dt;
    if (this.pendingBiomeT >= REGION_HYSTERESIS_DURATION) {
      this._currentBiome = index;
      this.pendingBiomeT = 0;
      const isFirst = !this.visitedBiomes.has(index);
      const lastT = this.regionLastShown.get(index) ?? -999;
      if (isFirst) {
        this.visitedBiomes.add(index);
        this.regionLastShown.set(index, elapsed);
        this.deps.effects.onRegionEntered(index, true);
      } else if (elapsed - lastT > REGION_REENTER_COOLDOWN) {
        this.regionLastShown.set(index, elapsed);
        this.deps.effects.onRegionEntered(index, false);
      }
    }
  }

  private stepMoments(dt: number, ctx: DiscoveryStepContext): void {
    const { terrain, effects } = this.deps;
    const { playerPos } = ctx;

    // Living wordless shimmer at the Ice Spire's moving shadow tip when exploring nearby snowfields
    if (
      !this.capturedMoments.has('sundial')
      && Math.hypot(playerPos.x - ICE_SPIRE_DEF.x, playerPos.z - ICE_SPIRE_DEF.z) < 88
    ) {
      const tip = computeSpireShadowTip(terrain, ctx.sunDir, this.sundialTip);
      if (tip) {
        this.sundialShimmerAcc += dt * 12;
        while (this.sundialShimmerAcc >= 1) {
          this.sundialShimmerAcc -= 1;
          const a = this.rand() * Math.PI * 2;
          const r = this.rand() * 2.4;
          effects.spawnSparkle(
            tip.x + Math.cos(a) * r,
            tip.y + 0.3 + this.rand() * 0.8,
            tip.z + Math.sin(a) * r,
            0,
            0.9 + this.rand() * 0.9,
            0,
            this.rand() < 0.5 ? '#ffe694' : '#94f2ff',
            0.36 + this.rand() * 0.25,
            1.1,
            0,
            0.3,
          );
        }
      }
    } else {
      this.sundialShimmerAcc = 0;
    }

    if (this.capturedMoments.size >= MOMENT_DEFS.length) {
      this.momentFocus = Math.max(0, this.momentFocus - dt * 2);
      effects.setMomentDwell(0, 1);
      return;
    }

    const { index: biomeIndex, weight: biomeWeight } = sampleDominantBiomeIndex(playerPos.x, playerPos.z);
    const calm = ctx.state === 'vista' || ctx.playerSpeedXZ < 6.5;
    const mCtx: MomentContext = {
      biomeIndex,
      biomeWeight,
      x: playerPos.x,
      y: playerPos.y,
      z: playerPos.z,
      timeOfDay: ctx.timeOfDay,
      nightFactor: ctx.nightFactor,
      sunsetFactor: ctx.sunsetFactor,
      lookDir: ctx.lookDir,
      sunDir: ctx.sunDir,
      moonDir: ctx.moonDir,
      terrain,
    };

    let maxProgress = 0;
    let maxAlign = 0;
    for (const m of MOMENT_DEFS) {
      if (this.capturedMoments.has(m.id)) continue;
      if (m.alignment) maxAlign = Math.max(maxAlign, m.alignment(mCtx));
      const prev = this.momentDwell.get(m.id) ?? 0;
      if (calm && m.matches(mCtx)) {
        maxAlign = 1;
        const next = prev + dt;
        if (next >= MOMENT_DWELL_DURATION) {
          this.capturedMoments.add(m.id);
          this.momentDwell.delete(m.id);
          effects.setMomentDwell(0, 1);
          effects.onMomentCaptured(m.id, playerPos.x, playerPos.y + 2.0, playerPos.z);
        } else {
          this.momentDwell.set(m.id, next);
          maxProgress = Math.max(maxProgress, next / MOMENT_DWELL_DURATION);
        }
      } else if (prev > 0) {
        const decayed = Math.max(0, prev - dt * MOMENT_DECAY_RATE);
        if (decayed <= 0) this.momentDwell.delete(m.id);
        else {
          this.momentDwell.set(m.id, decayed);
          maxProgress = Math.max(maxProgress, decayed / MOMENT_DWELL_DURATION);
        }
      }
    }

    this.momentFocus += (maxProgress - this.momentFocus) * Math.min(1, dt * 4);
    effects.setMomentDwell(maxProgress, maxProgress > 0 ? 1 : maxAlign);
  }

  private stepPoiFocus(dt: number, ctx: DiscoveryStepContext): void {
    const { wonders, effects } = this.deps;
    if (ctx.state !== 'play' || ctx.introSwoop) {
      this.poiPulse = null;
      this.poiFocus = Math.max(0, this.poiFocus - dt * 4.5);
      if (this.poiFocus < 0.002) {
        this.poiFocus = 0;
        this.poiKind = 'none';
        this.poiFocusHasPos = false;
      }
      effects.setPoiVisual(this.poiFocus);
      return;
    }

    let targetFocus = 0;
    let pulseColor: string | undefined;
    if (this.poiPulse) {
      this.poiPulse.t += dt;
      if (this.poiPulse.t >= this.poiPulse.dur) {
        this.poiPulse = null;
      } else {
        const pulseEase = Math.sin((this.poiPulse.t / this.poiPulse.dur) * Math.PI);
        targetFocus = pulseEase * 0.95;
        this.poiKind = this.poiPulse.kind;
        if (!this.poiFocusHasPos) {
          this.poiFocusPos.x = this.poiPulse.x;
          this.poiFocusPos.y = this.poiPulse.y;
          this.poiFocusPos.z = this.poiPulse.z;
          this.poiFocusHasPos = true;
        } else {
          const k = Math.min(1, dt * 6);
          this.poiFocusPos.x += (this.poiPulse.x - this.poiFocusPos.x) * k;
          this.poiFocusPos.y += (this.poiPulse.y - this.poiFocusPos.y) * k;
          this.poiFocusPos.z += (this.poiPulse.z - this.poiFocusPos.z) * k;
        }
        pulseColor = this.poiPulse.color;
      }
    }

    const focusRate = targetFocus > this.poiFocus ? 5.0 : 4.5;
    this.poiFocus += (targetFocus - this.poiFocus) * Math.min(1, dt * focusRate);
    if (targetFocus <= 0 && this.poiFocus < 0.005) {
      this.poiFocus = 0;
      this.poiKind = 'none';
      this.poiFocusHasPos = false;
    }
    effects.setPoiVisual(this.poiFocus, pulseColor);

    // Living ambient shimmer motes around a nearby Wonder (purely visual; no camera effect)
    let nearWonder: DiscoveryWonderPort | null = null;
    let nearWonderProx = 0;
    for (const w of wonders) {
      const d = Math.hypot(w.def.x - ctx.playerPos.x, w.def.z - ctx.playerPos.z);
      if (d > 70) continue;
      const prox = smoothstep(70, 20, d);
      if (prox > nearWonderProx) {
        nearWonderProx = prox;
        nearWonder = w;
      }
    }
    if (nearWonder && nearWonderProx > 0.15) {
      this.poiSparkleAcc += dt * (4 + nearWonderProx * 10);
      const col = WONDER_SHIMMER_COLORS[nearWonder.def.id] ?? '#ffe27a';
      while (this.poiSparkleAcc >= 1) {
        this.poiSparkleAcc -= 1;
        const a = this.rand() * Math.PI * 2;
        const rr = 3 + this.rand() * Math.max(8, nearWonder.def.avoidR * 0.85);
        effects.spawnSparkle(
          nearWonder.def.x + Math.cos(a) * rr,
          nearWonder.baseY + 1.2 + this.rand() * nearWonder.def.sightY * 1.15,
          nearWonder.def.z + Math.sin(a) * rr,
          (this.rand() - 0.5) * 0.8,
          0.9 + this.rand() * 1.5,
          (this.rand() - 0.5) * 0.8,
          col,
          0.38 + this.rand() * 0.35,
          1.5 + this.rand() * 0.9,
          0,
          0.2,
        );
      }
    } else {
      this.poiSparkleAcc = 0;
    }
  }
}
