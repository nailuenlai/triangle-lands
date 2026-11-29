import type { BiomeId } from './biome-field.ts';
import { Terrain, WATER_LEVEL, type Flatten } from './terrain.ts';

/**
 * Pure island layout definitions (zero Three.js dependency) so both the game
 * runtime and standalone Node sightline/terrain scripts inspect the exact same
 * shrines, wonders, start clearing, and terrain plateaus.
 */

export const START_POS = { x: 10, z: 70 };

export interface TowerDef {
  name: string;
  x: number;
  z: number;
}

/** Hand-placed ancient shrines nestled across distinct regions of the island. */
export const TOWER_DEFS: TowerDef[] = [
  { name: '初始之碑', x: 0, z: -95 },
  { name: '西嶺之碑', x: -195, z: -40 },
  { name: '東崖之碑', x: 175, z: -140 },
  { name: '南湖之碑', x: 150, z: 150 },
  { name: '霧林之碑', x: -130, z: 185 },
  { name: '北境之碑', x: -20, z: -235 },
];

export interface WonderDef {
  id: string;
  name: string;
  biome: BiomeId;
  biomeIndex: number;
  x: number;
  z: number;
  /** Height offset above base for line-of-sight discovery check. */
  sightY: number;
  /** Max viewing distance for "seeing = discovering". */
  sightDist: number;
  /** Poetic 1-line discovery description. */
  desc: string;
  /** Terrain flatten specification around this landmark. */
  flat: Flatten;
  /** Vegetation keep-out radius. */
  avoidR: number;
}

export const WONDER_DEFS: WonderDef[] = [
  {
    id: 'sakura',
    name: '千年古櫻',
    biome: 'meadow',
    biomeIndex: 0,
    x: -36,
    z: 22,
    sightY: 11,
    sightDist: 145,
    desc: '繁花如雲覆青丘，落英隨風滿山野',
    flat: { x: -36, z: 22, r: 15, lift: 5, minH: 18 },
    avoidR: 13,
  },
  {
    id: 'arch',
    name: '天生橋',
    biome: 'karst',
    biomeIndex: 1,
    x: -148,
    z: -58,
    sightY: 16,
    sightDist: 165,
    desc: '巨岩成拱跨碧水，流雲穿橋過石林',
    flat: { x: -148, z: -58, r: 15, targetH: WATER_LEVEL - 1.6 },
    avoidR: 18,
  },
  {
    id: 'bones',
    name: '古獸遺骨',
    biome: 'canyon',
    biomeIndex: 2,
    x: 158,
    z: -55,
    sightY: 8,
    sightDist: 155,
    desc: '蒼白巨肋破紅沙，荒谷長風訴太古',
    flat: { x: 158, z: -55, r: 18, minH: 13 },
    avoidR: 16,
  },
  {
    id: 'gate',
    name: '沉水古門',
    biome: 'maple',
    biomeIndex: 3,
    x: 92,
    z: 136,
    sightY: 9,
    sightDist: 155,
    desc: '三角石門半沒碧湖，古紋微光映秋波',
    flat: { x: 92, z: 136, r: 16, targetH: WATER_LEVEL - 2.2 },
    avoidR: 15,
  },
  {
    id: 'spirittree',
    name: '千年神木',
    biome: 'mistwood',
    biomeIndex: 4,
    x: -118,
    z: 128,
    sightY: 19,
    sightDist: 140,
    desc: '參天古幹吐幽光，萬頃濃霧繞靈根',
    flat: { x: -118, z: 128, r: 16, lift: 4, minH: 20 },
    avoidR: 15,
  },
  {
    id: 'ice_spire',
    name: '冰晶尖塔',
    biome: 'snow',
    biomeIndex: 5,
    x: 24,
    z: -198,
    sightY: 15,
    sightDist: 175,
    desc: '玄冰削玉指蒼穹，寒嶺孤峰映星河',
    flat: { x: 24, z: -198, r: 13, lift: 4, minH: 38 },
    avoidR: 13,
  },
];

/** Canonical plateau/basin flatten specs used to generate the island heightfield. */
export const ISLAND_FLATS: Flatten[] = [
  ...TOWER_DEFS.map((d) => ({ x: d.x, z: d.z, r: 13 })),
  { ...START_POS, r: 16 },
  ...WONDER_DEFS.map((w) => w.flat),
];

/** Builds the canonical island Terrain using ISLAND_FLATS (directly usable in Node scripts). */
export function createIslandTerrain(): Terrain {
  return new Terrain(ISLAND_FLATS);
}

/** Musical pitch (Hz, D Lydian / pentatonic) assigned to each of the 6 shrines for triad synthesis. */
export const TOWER_NOTES: readonly number[] = [
  293.66, // 0: 初始之碑 (D4)
  369.99, // 1: 西嶺之碑 (F#4)
  440.00, // 2: 東崖之碑 (A4)
  493.88, // 3: 南湖之碑 (B4)
  554.37, // 4: 霧林之碑 (C#5)
  659.25, // 5: 北境之碑 (E5)
];

export interface ResonanceChordDef {
  id: string;
  a: number;
  b: number;
  /** Optional Wonder ID that lies along this chord and amplifies it into a Golden Chord when discovered. */
  wonderId?: string;
}

/** Planar ley-line chords connecting adjacent shrines across the island. */
export const RESONANCE_CHORDS: readonly ResonanceChordDef[] = [
  { id: '0-1', a: 0, b: 1, wonderId: 'arch' },
  { id: '0-2', a: 0, b: 2 },
  { id: '0-3', a: 0, b: 3 },
  { id: '0-4', a: 0, b: 4, wonderId: 'sakura' },
  { id: '0-5', a: 0, b: 5 },
  { id: '1-5', a: 1, b: 5 },
  { id: '2-5', a: 2, b: 5, wonderId: 'ice_spire' },
  { id: '1-4', a: 1, b: 4, wonderId: 'spirittree' },
  { id: '2-3', a: 2, b: 3, wonderId: 'bones' },
  { id: '3-4', a: 3, b: 4, wonderId: 'gate' },
];

export interface ResonanceTriangleDef {
  id: string;
  verts: readonly [number, number, number];
  /** Geometric centroid (G = (A+B+C)/3) where the Harmonic Nexus updraft awakens. */
  cx: number;
  cz: number;
}

function makeTriangle(id: string, verts: readonly [number, number, number]): ResonanceTriangleDef {
  const a = TOWER_DEFS[verts[0]];
  const b = TOWER_DEFS[verts[1]];
  const c = TOWER_DEFS[verts[2]];
  return {
    id,
    verts,
    cx: (a.x + b.x + c.x) / 3,
    cz: (a.z + b.z + c.z) / 3,
  };
}

/** Five regional resonance triangles radiating around the central Initial Shrine. */
export const RESONANCE_TRIANGLES: readonly ResonanceTriangleDef[] = [
  makeTriangle('nw', [0, 1, 5]),
  makeTriangle('ne', [0, 2, 5]),
  makeTriangle('sw', [0, 1, 4]),
  makeTriangle('se', [0, 2, 3]),
  makeTriangle('s', [0, 3, 4]),
];

/** Twin macro triangles illuminated across the island when all 6 shrines resonate. */
export const GRAND_TRIANGLES: readonly (readonly [number, number, number])[] = [
  [0, 2, 4],
  [1, 3, 5],
];

/** Center of the twin grand triangles where the endgame Apex Sky Spire awakens. */
export const GRAND_APEX = {
  x: (TOWER_DEFS.reduce((s, d) => s + d.x, 0)) / TOWER_DEFS.length,
  z: (TOWER_DEFS.reduce((s, d) => s + d.z, 0)) / TOWER_DEFS.length,
};

/** Pure 2D point-in-triangle test using barycentric sign orientation. */
export function pointInTriangle(
  px: number, pz: number,
  ax: number, az: number,
  bx: number, bz: number,
  cx: number, cz: number,
): boolean {
  const d1 = (px - bx) * (az - bz) - (ax - bx) * (pz - bz);
  const d2 = (px - cx) * (bz - cz) - (bx - cx) * (pz - cz);
  const d3 = (px - ax) * (cz - az) - (cx - ax) * (pz - az);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/** Shortest 2D distance from point (px, pz) to segment AB, plus clamped projection t in [0, 1]. */
export function pointToSegment2D(
  px: number, pz: number,
  ax: number, az: number,
  bx: number, bz: number,
): { dist: number; t: number; dirX: number; dirZ: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) return { dist: Math.hypot(px - ax, pz - az), t: 0, dirX: 0, dirZ: 1 };
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const len = Math.sqrt(lenSq);
  return { dist: Math.hypot(px - cx, pz - cz), t, dirX: abx / len, dirZ: abz / len };
}

