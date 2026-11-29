import { WATER_LEVEL } from './terrain.ts';
import { sampleDominantBiomeIndex } from './biome-field.ts';
import { START_POS } from './world-layout.ts';

export const SAVE_KEY = 'triangle-explorer-v2';
export const MUTE_KEY = 'triangle-explorer-muted';
export const QUALITY_KEY = 'triangle-explorer-quality';

export type SaveQualityMode = 'standard' | 'ultra';

export interface SavePin {
  x: number;
  z: number;
}

export interface SaveData {
  discovered: number[];
  activated: number[];
  pos?: [number, number, number];
  orbs?: number[];
  courses?: number[];
  discoveredCourses?: number[];
  tips?: string[];
  explored?: string;
  visitedBiomes?: number[];
  wonders?: string[];
  moments?: string[];
  pins?: SavePin[];
}

export interface StoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveShrinePort {
  readonly index: number;
  readonly def: { readonly x: number; readonly z: number };
  discovered: boolean;
  readonly activated: boolean;
  setActivated(v: boolean): void;
}

export interface SaveWonderPort {
  readonly def: { readonly id: string };
  discovered: boolean;
}

export interface SaveUpdraftPort {
  readonly towerIndex: number;
  readonly nexusTag: string;
  active: boolean;
}

export interface SaveOrbsPort {
  readonly defs: readonly { readonly kind: string }[];
  readonly collected: readonly boolean[];
  readonly count: number;
  readonly total: number;
  setCollected(index: number, collected: boolean): void;
  hide(index: number): void;
}

export interface SaveCoursePort {
  readonly id: number;
  discovered: boolean;
  readonly done: boolean;
  readonly everDone: boolean;
  setDone(done: boolean): void;
}

export interface SaveMapPort {
  reset(): void;
  addReveal(x: number, z: number, r: number, initialP?: number): void;
  loadTrail(encoded?: string): void;
  serializeTrail(): string;
  getPins(): readonly SavePin[];
  setPins(pins: readonly SavePin[]): void;
  explore(x: number, z: number): void;
}

export interface SavePlayerPort {
  readonly pos: { readonly x: number; readonly y: number; readonly z: number };
  facing: number;
  staminaMax: number;
  place(x: number, y: number, z: number): void;
}

export interface SaveDiscoveryPort {
  readonly visitedBiomes: ReadonlySet<number>;
  readonly capturedMoments: ReadonlySet<string>;
  reset(startBiome: number, saved?: { visitedBiomes?: readonly number[]; moments?: readonly string[] }): void;
}

export interface SaveResonancePort {
  reset(): void;
  syncNexuses(announce: boolean): void;
}

export interface SaveCameraPort {
  reset(yaw?: number): void;
}

export interface SaveWorldPorts {
  readonly terrain: { height(x: number, z: number): number };
  readonly sampleGround: (x: number, z: number) => number;
  readonly revealRadius: number;
  readonly shrines: readonly SaveShrinePort[];
  readonly wonders: readonly SaveWonderPort[];
  readonly updrafts: readonly SaveUpdraftPort[];
  readonly orbs: SaveOrbsPort;
  readonly courses: readonly SaveCoursePort[];
  readonly tipsShown: Set<string>;
  readonly map: SaveMapPort;
  readonly player: SavePlayerPort;
  readonly discovery: SaveDiscoveryPort;
  readonly resonance: SaveResonancePort;
  readonly camera: SaveCameraPort;
  readonly onResetTransient: () => void;
  readonly onHydrated: (x: number, z: number) => void;
}

function toNonNegIntArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const v of raw) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out.push(v);
  }
  return out;
}

function toStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === 'string' && v.length > 0) out.push(v);
  }
  return out;
}

function toPosTuple(raw: unknown): [number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 3) return undefined;
  const [x, y, z] = raw;
  if (
    typeof x === 'number' && Number.isFinite(x)
    && typeof y === 'number' && Number.isFinite(y)
    && typeof z === 'number' && Number.isFinite(z)
  ) {
    return [x, y, z];
  }
  return undefined;
}

function toPinsArray(raw: unknown): SavePin[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SavePin[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const x = (item as { x?: unknown }).x;
    const z = (item as { z?: unknown }).z;
    if (typeof x === 'number' && Number.isFinite(x) && typeof z === 'number' && Number.isFinite(z)) {
      out.push({ x, z });
    }
  }
  return out;
}

/** Validates and clamps raw parsed JSON into a safe SaveData structure (or null if invalid). */
export function sanitizeSaveData(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const data: SaveData = {
    discovered: toNonNegIntArray(obj.discovered),
    activated: toNonNegIntArray(obj.activated),
  };

  const pos = toPosTuple(obj.pos);
  if (pos) data.pos = pos;
  if (Array.isArray(obj.orbs)) data.orbs = toNonNegIntArray(obj.orbs);
  if (Array.isArray(obj.courses)) data.courses = toNonNegIntArray(obj.courses);
  if (Array.isArray(obj.discoveredCourses)) data.discoveredCourses = toNonNegIntArray(obj.discoveredCourses);
  if (Array.isArray(obj.tips)) data.tips = toStringArray(obj.tips);
  if (typeof obj.explored === 'string') data.explored = obj.explored;
  if (Array.isArray(obj.visitedBiomes)) data.visitedBiomes = toNonNegIntArray(obj.visitedBiomes);
  if (Array.isArray(obj.wonders)) data.wonders = toStringArray(obj.wonders);
  if (Array.isArray(obj.moments)) data.moments = toStringArray(obj.moments);
  const pins = toPinsArray(obj.pins);
  if (pins) data.pins = pins;

  return data;
}

/** Canonical stamina capacity formula: 100 base + 15 per activated Shrine + 10 per 5 Spirit Orbs. */
export function computeStaminaMax(activatedShrines: number, collectedOrbs: number): number {
  return 100 + activatedShrines * 15 + Math.floor(collectedOrbs / 5) * 10;
}

function defaultBrowserStorage(): StoragePort {
  return {
    getItem(key: string): string | null {
      try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
      } catch {
        /* ignore storage restrictions or quota errors */
      }
    },
    removeItem(key: string): void {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
      } catch {
        /* ignore storage restrictions */
      }
    },
  };
}

/**
 * Authoritative persistence store for world progress (SAVE_KEY), audio mute (MUTE_KEY),
 * graphics quality (QUALITY_KEY), defensive schema validation, and ordered full-world
 * reset/hydration behind an injectable two-adapter StoragePort seam.
 */
export class SaveStore {
  private readonly storage: StoragePort;

  constructor(storage?: StoragePort) {
    this.storage = storage ?? defaultBrowserStorage();
  }

  load(): SaveData | null {
    try {
      const raw = this.storage.getItem(SAVE_KEY);
      if (!raw) return null;
      return sanitizeSaveData(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  write(data: SaveData): void {
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      /* ignore storage restrictions or quota errors */
    }
  }

  clear(): void {
    try {
      this.storage.removeItem(SAVE_KEY);
    } catch {
      /* ignore storage restrictions */
    }
  }

  isMuted(): boolean {
    try {
      return this.storage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  setMuted(muted: boolean): void {
    try {
      this.storage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      /* ignore storage restrictions */
    }
  }

  resolveQuality(searchQuery = ''): SaveQualityMode {
    if (searchQuery) {
      const qParam = new URLSearchParams(searchQuery).get('quality');
      if (qParam === 'ultra' || qParam === 'standard') return qParam;
    }
    try {
      return this.storage.getItem(QUALITY_KEY) === 'ultra' ? 'ultra' : 'standard';
    } catch {
      return 'standard';
    }
  }

  setQuality(mode: SaveQualityMode): void {
    try {
      this.storage.setItem(QUALITY_KEY, mode);
    } catch {
      /* ignore storage restrictions */
    }
  }

  serializeWorld(world: SaveWorldPorts): SaveData {
    return {
      discovered: world.shrines.filter((t) => t.discovered).map((t) => t.index),
      activated: world.shrines.filter((t) => t.activated).map((t) => t.index),
      pos: [world.player.pos.x, world.player.pos.y, world.player.pos.z],
      orbs: world.orbs.collected.flatMap((c, i) => (c ? [i] : [])),
      courses: world.courses.filter((c) => c.done || c.everDone).map((c) => c.id),
      discoveredCourses: world.courses.filter((c) => c.discovered).map((c) => c.id),
      tips: [...world.tipsShown],
      explored: world.map.serializeTrail(),
      visitedBiomes: [...world.discovery.visitedBiomes],
      wonders: world.wonders.filter((w) => w.discovered).map((w) => w.def.id),
      moments: [...world.discovery.capturedMoments],
      pins: [...world.map.getPins()],
    };
  }

  saveWorld(world: SaveWorldPorts): SaveData {
    const data = this.serializeWorld(world);
    this.write(data);
    return data;
  }

  /**
   * Resets all world subsystems to a clean baseline, then hydrates saved progress if present.
   * Returns the validated SaveData that was applied, or null for a fresh session.
   */
  hydrateWorld(world: SaveWorldPorts): SaveData | null {
    const s = this.load();

    world.map.reset();
    world.resonance.reset();
    for (const t of world.shrines) {
      t.discovered = false;
      t.setActivated(false);
    }
    for (const w of world.wonders) w.discovered = false;
    for (const u of world.updrafts) {
      if (u.towerIndex >= 0 || u.nexusTag) u.active = false;
    }
    world.orbs.defs.forEach((d, i) => {
      world.orbs.setCollected(i, false);
      if (d.kind === 'reward') world.orbs.hide(i);
    });
    for (const c of world.courses) {
      c.discovered = false;
      c.setDone(false);
    }
    world.tipsShown.clear();
    world.onResetTransient();

    if (s) {
      for (const i of s.discovered) {
        if (world.shrines[i]) world.shrines[i].discovered = true;
      }
      for (const i of s.activated) {
        const t = world.shrines[i];
        if (!t) continue;
        t.setActivated(true);
        t.discovered = true;
        world.map.addReveal(t.def.x, t.def.z, world.revealRadius, 1);
        const u = world.updrafts.find((x) => x.towerIndex === i);
        if (u) u.active = true;
      }
      for (const i of s.orbs ?? []) {
        if (i < world.orbs.total) world.orbs.setCollected(i, true);
      }
      for (const i of s.discoveredCourses ?? []) {
        if (world.courses[i]) world.courses[i].discovered = true;
      }
      for (const i of s.courses ?? []) {
        world.courses[i]?.setDone(true);
      }
      for (const tip of s.tips ?? []) world.tipsShown.add(tip);
      for (const id of s.wonders ?? []) {
        const w = world.wonders.find((x) => x.def.id === id);
        if (w) w.discovered = true;
      }
      world.map.loadTrail(s.explored);
      world.map.setPins(s.pins ?? []);
      world.resonance.syncNexuses(false);
    }

    const activatedCount = world.shrines.filter((t) => t.activated).length;
    world.player.staminaMax = computeStaminaMax(activatedCount, world.orbs.count);
    world.player.place(START_POS.x, world.terrain.height(START_POS.x, START_POS.z), START_POS.z);
    world.player.facing = Math.PI;
    world.camera.reset(0);

    if (s?.pos) {
      const gx = s.pos[0];
      const gz = s.pos[2];
      const gy = Math.max(world.sampleGround(gx, gz), WATER_LEVEL - 1.1);
      world.player.place(gx, gy, gz);
    }

    const startBio = sampleDominantBiomeIndex(world.player.pos.x, world.player.pos.z).index;
    world.discovery.reset(startBio, s ? { visitedBiomes: s.visitedBiomes, moments: s.moments } : undefined);
    world.onHydrated(world.player.pos.x, world.player.pos.z);
    world.map.explore(world.player.pos.x, world.player.pos.z);
    return s;
  }
}
