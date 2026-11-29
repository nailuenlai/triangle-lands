import * as THREE from 'three';
import { Terrain, WATER_LEVEL } from './terrain';
import { createCelMaterial, celUniforms } from './cel';
import { WONDER_DEFS, type WonderDef } from './world-layout';

export { WONDER_DEFS, type WonderDef };

export interface MomentContext {
  biomeIndex: number;
  biomeWeight: number;
  x: number;
  y: number;
  z: number;
  timeOfDay: number;
  nightFactor: number;
  sunsetFactor: number;
  lookDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  terrain: Terrain;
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

/**
 * Projects the Ice Spire's 24.5m apex shadow tip onto the northern snowfield along -sunDir.
 * Returns null when the sun is below the horizon (sunDir.y <= 0.14).
 */
export function computeSpireShadowTip(
  terrain: Terrain,
  sunDir: THREE.Vector3,
  out = new THREE.Vector3(),
): THREE.Vector3 | null {
  if (sunDir.y <= 0.14) return null;
  const spireH = 24.5;
  const rawDist = spireH / sunDir.y;
  const dist = Math.min(68, Math.max(8, rawDist));
  const hLen = Math.hypot(sunDir.x, sunDir.z);
  if (hLen < 1e-4) return null;
  const sx = ICE_SPIRE_DEF.x - (sunDir.x / hLen) * dist;
  const sz = ICE_SPIRE_DEF.z - (sunDir.z / hLen) * dist;
  const sy = terrain.height(sx, sz);
  return out.set(sx, sy, sz);
}

const tmpShadowTip = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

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
      tmpDir.set(ARCH_DEF.x - c.x, WATER_LEVEL + 16 - (c.y + 1.6), ARCH_DEF.z - c.z).normalize();
      return tmpDir.dot(celestial) > 0.92 && c.lookDir.dot(tmpDir) > 0.85;
    },
    alignment: (c) => {
      if (c.biomeIndex !== 1 || c.biomeWeight <= 0.3) return 0;
      if (c.y > 18.5 && c.nightFactor < 0.38) return 1;
      const dist = Math.hypot(c.x - ARCH_DEF.x, c.z - ARCH_DEF.z);
      if (dist > 110 || dist < 12) return 0;
      const celestial = c.nightFactor > 0.5 ? c.moonDir : c.sunDir;
      if (celestial.y <= 0.04) return 0;
      tmpDir.set(ARCH_DEF.x - c.x, WATER_LEVEL + 16 - (c.y + 1.6), ARCH_DEF.z - c.z).normalize();
      const align = Math.min(tmpDir.dot(celestial), c.lookDir.dot(tmpDir));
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
      tmpDir.set(GATE_DEF.x - c.x, WATER_LEVEL + 6 - (c.y + 1.6), GATE_DEF.z - c.z).normalize();
      return Math.max(0.4, Math.min(1, (c.lookDir.dot(tmpDir) - 0.2) / 0.65));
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
      tmpDir.set(ICE_SPIRE_DEF.x - c.x, (c.terrain.height(ICE_SPIRE_DEF.x, ICE_SPIRE_DEF.z) + 12) - (c.y + 1.6), ICE_SPIRE_DEF.z - c.z).normalize();
      return c.lookDir.dot(tmpDir) > 0.42;
    },
    alignment: (c) => {
      const tip = computeSpireShadowTip(c.terrain, c.sunDir, tmpShadowTip);
      if (!tip) return 0;
      const dTip = Math.hypot(c.x - tip.x, c.z - tip.z);
      if (dTip > 34) return 0;
      const posScore = Math.max(0, Math.min(1, (34 - dTip) / 20));
      tmpDir.set(ICE_SPIRE_DEF.x - c.x, (c.terrain.height(ICE_SPIRE_DEF.x, ICE_SPIRE_DEF.z) + 12) - (c.y + 1.6), ICE_SPIRE_DEF.z - c.z).normalize();
      const gazeScore = Math.max(0, Math.min(1, (c.lookDir.dot(tmpDir) - 0.1) / 0.45));
      return posScore * (0.45 + 0.55 * gazeScore);
    },
  },
];

export interface Collider {
  x: number;
  z: number;
  r: number;
}

export interface WonderPlayerContext {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speedXZ: number;
  mode: 'ground' | 'air' | 'glide' | 'climb' | 'swim';
  sprint: boolean;
  lookDirX: number;
  lookDirZ: number;
}

export interface WonderInteractionEvent {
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

export interface WonderInteractionSnapshot {
  id: string;
  progress: number;
  target: number;
  awakened: boolean;
  startled: boolean;
  activeNodePos: [number, number, number] | null;
}

export class Wonder {
  readonly group = new THREE.Group();
  readonly baseY: number;
  readonly sightPos: THREE.Vector3;
  readonly colliders: Collider[] = [];
  discovered = false;

  private animatedMats: { mat: THREE.MeshBasicMaterial; base: THREE.Color; dayMul: number; nightMul: number }[] = [];
  private floaters: { obj: THREE.Object3D; baseY: number; phase: number; amp: number }[] = [];

  // Phase 3: Living temperamental near-field ecology state
  private wispMesh: THREE.Mesh | null = null;
  private wispTargets: THREE.Vector3[] = [];
  private wispStep = 0;
  private ribGems: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; localX: number; localZ: number; lit: boolean }[] = [];
  private iceNodes: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; localX: number; localZ: number; localY: number }[] = [];
  private iceStep = 0;
  private calmTrust = 0;
  private startledT = 0;
  private awakenedT = 0;
  private cooldownT = 0;
  private gustCooldownT = 0;
  private gateShyLift = 0;

  constructor(public readonly def: WonderDef, terrain: Terrain) {
    this.baseY = def.id === 'gate' || def.id === 'arch' ? WATER_LEVEL : terrain.height(def.x, def.z);
    this.group.position.set(def.x, this.baseY, def.z);
    this.sightPos = new THREE.Vector3(def.x, this.baseY + def.sightY, def.z);

    switch (def.id) {
      case 'sakura': this.buildSakura(); break;
      case 'arch': this.buildArch(); break;
      case 'bones': this.buildBones(); break;
      case 'gate': this.buildSunkenGate(); break;
      case 'spirittree': this.buildSpiritTree(); break;
      case 'ice_spire': this.buildIceSpire(); break;
    }
  }

  private addCollider(lx: number, lz: number, r: number) {
    this.colliders.push({ x: this.def.x + lx, z: this.def.z + lz, r });
  }

  private buildSakura() {
    const bark = createCelMaterial({
      color: '#523b34', shadowTint: '#444b75', rimStrength: 0.24, cacheKey: 'cel_wonder_bark_v1',
    });
    const blossomMain = createCelMaterial({
      color: '#ffb7cc', shadowTint: '#8b6e9e', rimStrength: 0.52, highlight: 0.24,
      wind: { amp: 0.22, freq: 1.4, heightOffset: 6.0 },
      cacheKey: 'cel_wonder_sakura_v1',
    });
    const blossomLight = createCelMaterial({
      color: '#ffe4ee', shadowTint: '#9a7dab', rimStrength: 0.56, highlight: 0.28,
      wind: { amp: 0.26, freq: 1.6, heightOffset: 6.0 },
      cacheKey: 'cel_wonder_sakura_hi_v1',
    });
    const stone = createCelMaterial({
      color: '#9c9689', flatShading: true, shadowTint: '#62789c', mossTop: 0.4, cacheKey: 'cel_wonder_stone_v1',
    });

    // Sweeping gnarled trunk + thick roots
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 2.35, 9.5, 8), bark);
    trunk.position.y = 4.6;
    trunk.rotation.z = 0.08;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    this.group.add(trunk);

    const boughs: [number, number, number, number, number, number][] = [
      [2.6, 8.8, 0.8, 0.52, -0.58, 0.2],
      [-2.8, 9.2, -0.7, 0.48, 0.62, -0.18],
      [0.4, 9.4, -2.5, 0.46, 0.1, -0.56],
      [-0.8, 8.6, 2.4, 0.44, -0.15, 0.55],
    ];
    for (const [x, y, z, r, rz, rx] of boughs) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r, 6.2, 6), bark);
      b.position.set(x, y, z);
      b.rotation.set(rx, 0, rz);
      b.castShadow = true;
      this.group.add(b);
    }

    // Lush layered cloud-like sakura blossom domes
    const puffs: [number, number, number, number, number, boolean][] = [
      [0, 14.5, 0, 5.8, 3.2, false],
      [4.8, 12.2, 1.4, 4.4, 2.6, true],
      [-4.9, 12.6, -1.2, 4.6, 2.7, false],
      [0.9, 12.8, -4.6, 4.3, 2.5, true],
      [-1.5, 11.8, 4.4, 4.2, 2.4, false],
      [2.8, 15.6, -2.1, 3.6, 2.2, true],
      [-2.6, 15.4, 2.0, 3.5, 2.1, true],
      [6.8, 10.6, -0.8, 3.0, 1.8, false],
      [-6.6, 11.0, 1.6, 3.1, 1.9, true],
    ];
    for (const [x, y, z, rx, ry, isLight] of puffs) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), isLight ? blossomLight : blossomMain);
      m.scale.set(rx, ry, rx * 0.94);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }

    // Mossy stone ring around the ancient roots
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), stone);
      st.position.set(Math.cos(a) * 4.5, 0.3, Math.sin(a) * 4.5);
      st.scale.set(1.2, 0.55, 0.9);
      st.rotation.y = a;
      this.group.add(st);
    }

    // Playful petal-whirl wisp that plays a 3-tag game around the Ancient Sakura
    this.wispTargets = [
      new THREE.Vector3(6.2, 2.2, 3.8),
      new THREE.Vector3(-6.4, 2.8, -4.6),
      new THREE.Vector3(1.2, 5.4, -7.2),
    ];
    const wispMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff9cc4').multiplyScalar(1.45),
      transparent: true,
      opacity: 0.9,
      fog: false,
    });
    const wisp = new THREE.Mesh(new THREE.OctahedronGeometry(0.52, 0), wispMat);
    wisp.position.copy(this.wispTargets[0]);
    this.group.add(wisp);
    this.wispMesh = wisp;
    this.addCollider(0, 0, 2.5);
  }

  private buildArch() {
    const limestone = createCelMaterial({
      color: '#a3b8b0', flatShading: true, shadowTint: '#3e6e7a', rimStrength: 0.34, mossTop: 0.62,
      cacheKey: 'cel_wonder_karst_v1',
    });
    const limestoneDark = createCelMaterial({
      color: '#7c948e', flatShading: true, shadowTint: '#355f6b', rimStrength: 0.28, mossTop: 0.45,
      cacheKey: 'cel_wonder_karst_dark_v1',
    });

    // Dramatic natural stone arch spanning 28m across turquoise lagoon water
    const segs = 13;
    const span = 29;
    const archH = 22;
    for (let i = 0; i < segs; i++) {
      const t = i / (segs - 1); // 0..1
      const ang = t * Math.PI;
      const x = -Math.cos(ang) * (span * 0.5);
      const y = Math.sin(ang) * archH - 2.5;
      // Thicker piers at the water base, graceful sculptural span at the crown
      const pier = 1 - Math.sin(ang) * 0.42;
      const rx = 3.6 * pier;
      const ry = 3.2 * pier;
      const rz = 4.2 * pier;
      const block = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), i % 2 === 0 ? limestone : limestoneDark);
      block.scale.set(rx, ry, rz);
      block.position.set(x, y, Math.sin(t * Math.PI * 2) * 1.4);
      block.rotation.set(0.15 * i, 0.3 * i, ang - Math.PI * 0.5);
      block.castShadow = true;
      block.receiveShadow = true;
      this.group.add(block);
    }

    // Two anchored limestone base cliffs plunging into the lagoon
    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 5.8, 8.5, 7), limestoneDark);
      base.position.set(side * (span * 0.5 + 1.2), 1.4, 0);
      base.castShadow = true;
      base.receiveShadow = true;
      this.group.add(base);
      this.addCollider(side * (span * 0.5 + 1.2), 0, 5.2);
    }
  }

  private buildBones() {
    const bone = createCelMaterial({
      color: '#eee2c8', flatShading: true, shadowTint: '#7a5c72', rimStrength: 0.40,
      cacheKey: 'cel_wonder_bone_v1',
    });
    const boneShade = createCelMaterial({
      color: '#d4c2a3', flatShading: true, shadowTint: '#6b4e63', rimStrength: 0.32,
      cacheKey: 'cel_wonder_bone_dark_v1',
    });

    // Colossal ancient leviathan spine & 7 pairs of sweeping curved ribs emerging from red sands
    const count = 7;
    const ribGemGeo = new THREE.OctahedronGeometry(0.42, 0);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1); // 0..1
      const z = (t - 0.5) * 24;
      const curveX = Math.sin(t * Math.PI) * 3.0;
      const archSize = 0.62 + Math.sin(t * Math.PI) * 0.55; // tallest in the middle (~12m high)

      // Vertebra block along the desert floor
      const vert = new THREE.Mesh(new THREE.CylinderGeometry(1.1 * archSize, 1.35 * archSize, 2.2, 6), boneShade);
      vert.rotation.x = Math.PI / 2;
      vert.position.set(curveX, 0.75 * archSize, z);
      vert.castShadow = true;
      vert.receiveShadow = true;
      this.group.add(vert);

      // Subtle wind-organ crystal suspended above each vertebra (blooms gold when threaded)
      const gemMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#c88b48').multiplyScalar(0.55),
        transparent: true,
        opacity: 0.78,
        fog: false,
      });
      const gem = new THREE.Mesh(ribGemGeo, gemMat);
      gem.position.set(curveX, 2.5 + archSize * 1.4, z);
      this.group.add(gem);
      this.ribGems.push({ mesh: gem, mat: gemMat, localX: curveX, localZ: z, lit: false });

      // Left & right sweeping curved ribs (tapered segments curving gracefully inward at crown)
      for (const side of [-1, 1]) {
        const ribGroup = new THREE.Group();
        ribGroup.position.set(curveX + side * 1.1 * archSize, 0.3, z);
        let px = 0, py = 0;
        const segLen = 3.2 * archSize;
        for (let s = 0; s < 4; s++) {
          const ang = (0.42 - s * 0.38) * side;
          const rThick = (0.62 - s * 0.12) * archSize;
          const geo = s === 3
            ? new THREE.ConeGeometry(rThick, segLen * 1.1, 6)
            : new THREE.CylinderGeometry(rThick * 0.78, rThick, segLen, 6);
          const seg = new THREE.Mesh(geo, bone);
          const nx = px + Math.sin(ang) * segLen * 0.5;
          const ny = py + Math.cos(ang) * segLen * 0.5;
          seg.position.set(nx, ny, 0);
          seg.rotation.z = -ang;
          seg.castShadow = true;
          seg.receiveShadow = true;
          ribGroup.add(seg);
          px += Math.sin(ang) * segLen * 0.90;
          py += Math.cos(ang) * segLen * 0.90;
        }
        this.group.add(ribGroup);
      }
    }

    // Weathered horned skull half-buried at the north end
    const skull = new THREE.Mesh(new THREE.ConeGeometry(3.4, 8.2, 5), bone);
    skull.rotation.x = -Math.PI * 0.44;
    skull.position.set(0.4, 1.8, -14.5);
    skull.scale.set(1.15, 1, 0.65);
    skull.castShadow = true;
    this.group.add(skull);
    this.addCollider(0.4, -14.5, 3.2);
  }

  private buildSunkenGate() {
    const stone = createCelMaterial({
      color: '#7d857e', flatShading: true, shadowTint: '#48607d', rimStrength: 0.34, mossTop: 0.55,
      cacheKey: 'cel_wonder_gate_stone_v1',
    });
    const runeBase = new THREE.Color('#4be5ff');
    const runeMat = new THREE.MeshBasicMaterial({
      color: runeBase.clone().multiplyScalar(1.35),
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.animatedMats.push({ mat: runeMat, base: runeBase, dayMul: 1.25, nightMul: 2.1 });

    // Monumental half-submerged triangular stone gate (2 leaning monoliths joined by a carved apex)
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 1.85, 18.8, 5), stone);
      leg.position.set(side * 4.2, 6.2, 0);
      leg.rotation.z = side * 0.34;
      leg.castShadow = true;
      leg.receiveShadow = true;
      this.group.add(leg);

      // Glowing inlaid rune ribbon along the inner edge
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 13.5, 0.22), runeMat);
      strip.position.set(side * 3.3, 6.6, 0);
      strip.rotation.z = side * 0.34;
      this.group.add(strip);
      this.addCollider(side * 6.4, 0, 2.2);
    }

    // Carved triangular stone apex joining the twin pillars cleanly at the summit
    const apex = new THREE.Mesh(new THREE.ConeGeometry(2.45, 3.8, 4), stone);
    apex.position.set(0, 15.6, 0);
    apex.rotation.y = Math.PI / 4;
    apex.scale.set(1.15, 1, 0.68);
    apex.castShadow = true;
    this.group.add(apex);

    // Floating sacred triangular keystone suspended inside the portal
    const capstone = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 0), runeMat);
    capstone.position.set(0, 7.2, 0);
    capstone.scale.set(1.0, 1.55, 1.0);
    this.group.add(capstone);
    this.floaters.push({ obj: capstone, baseY: 7.2, phase: 0.4, amp: 0.55 });

    // Half-submerged weathered outer stepping stones
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 2.2, 6), stone);
      st.position.set(Math.cos(a) * 9.5, -0.35 + (i % 2) * 0.45, Math.sin(a) * 9.5);
      st.rotation.set(0.08 * (i % 3 - 1), a, 0.06);
      this.group.add(st);
    }
  }

  private buildSpiritTree() {
    const bark = createCelMaterial({
      color: '#433e3a', shadowTint: '#284d5c', rimStrength: 0.30, mossTop: 0.48,
      cacheKey: 'cel_wonder_spirit_bark_v1',
    });
    const canopy = createCelMaterial({
      color: '#217865', shadowTint: '#2b5c6e', rimStrength: 0.46, highlight: 0.18,
      wind: { amp: 0.20, freq: 1.0, heightOffset: 14.0 },
      cacheKey: 'cel_wonder_spirit_canopy_v1',
    });
    const glowBase = new THREE.Color('#42f5d8');
    const glowMat = new THREE.MeshBasicMaterial({
      color: glowBase.clone().multiplyScalar(1.35),
      fog: false,
    });
    this.animatedMats.push({ mat: glowMat, base: glowBase, dayMul: 1.15, nightMul: 2.35 });

    // Colossal millennial trunk + 5 graceful sweeping buttress roots flaring outward into the earth
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 4.4, 22, 8), bark);
    trunk.position.y = 10.5;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    this.group.add(trunk);

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const root = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.75, 8.2, 6), bark);
      // Tilt inward toward the trunk at the top so the wide base flares naturally out into the hill
      root.position.set(Math.cos(a) * 3.5, 2.5, Math.sin(a) * 3.5);
      root.rotation.set(-Math.sin(a) * 0.44, 0, Math.cos(a) * 0.44);
      root.castShadow = true;
      root.receiveShadow = true;
      this.group.add(root);

      // Luminous sap vein climbing the ancient trunk
      const vein = new THREE.Mesh(new THREE.BoxGeometry(0.24, 15.5, 0.24), glowMat);
      vein.position.set(Math.cos(a) * 2.55, 9.8, Math.sin(a) * 2.55);
      vein.rotation.y = -a;
      this.group.add(vein);
    }

    // Vast tiered canopy piercing above the Mistwood fog
    const tiers: [number, number, number, number, number][] = [
      [0, 23.5, 0, 10.4, 4.4],
      [6.6, 20.5, 2.8, 6.6, 3.3],
      [-6.4, 21.0, 2.4, 6.8, 3.5],
      [1.2, 20.8, -6.4, 6.7, 3.2],
      [-1.5, 27.6, -0.5, 7.2, 3.6],
      [0, 31.2, 0, 4.9, 2.9],
    ];
    for (const [x, y, z, rx, ry] of tiers) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), canopy);
      m.scale.set(rx, ry, rx);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = false;
      this.group.add(m);
    }

    // Floating bioluminescent spirit lanterns hanging beneath the great boughs
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const r = 5.5 + (i % 2) * 2.4;
      const y = 13.5 + (i % 3) * 2.2;
      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), glowMat);
      orb.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      this.group.add(orb);
      this.floaters.push({ obj: orb, baseY: y, phase: i * 1.1, amp: 0.45 });
    }
    this.addCollider(0, 0, 4.4);
  }

  private buildIceSpire() {
    const iceBody = createCelMaterial({
      color: '#a8e2ff', flatShading: true, shadowTint: '#3a6aa8', rimStrength: 0.68, rimPower: 2.0, highlight: 0.35,
      cacheKey: 'cel_wonder_ice_v1',
    });
    const iceCoreBase = new THREE.Color('#7ee8ff');
    const iceCoreMat = new THREE.MeshBasicMaterial({
      color: iceCoreBase.clone().multiplyScalar(1.3),
      transparent: true,
      opacity: 0.85,
      fog: false,
    });
    this.animatedMats.push({ mat: iceCoreMat, base: iceCoreBase, dayMul: 1.15, nightMul: 2.0 });

    // Central soaring hexagonal glacier spire + 6 angled crystal shards
    const main = new THREE.Mesh(new THREE.ConeGeometry(3.4, 24.5, 6), iceBody);
    main.position.y = 11.8;
    main.castShadow = true;
    main.receiveShadow = true;
    this.group.add(main);

    const shards: [number, number, number, number, number, number][] = [
      [3.6, 7.2, 1.2, 2.0, 15.5, -0.22],
      [-3.4, 6.8, -1.5, 1.9, 14.5, 0.24],
      [0.8, 6.0, -3.8, 1.7, 13.0, 0.18],
      [-1.4, 5.5, 3.6, 1.8, 12.2, -0.20],
      [4.5, 3.8, -2.8, 1.4, 8.8, -0.35],
      [-4.2, 3.6, 2.5, 1.3, 8.2, 0.34],
    ];
    for (const [x, y, z, r, h, tilt] of shards) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), iceBody);
      m.position.set(x, y, z);
      m.rotation.set(tilt * 0.7, x, tilt);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }

    // Floating crystalline resonance shard hovering above the glacier crown
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), iceCoreMat);
    crown.position.set(0, 26.2, 0);
    crown.scale.set(0.8, 1.8, 0.8);
    this.group.add(crown);
    this.floaters.push({ obj: crown, baseY: 26.2, phase: 0, amp: 0.65 });

    // Three harmonic chime crystals ringing the glacier base (mimicking call-and-response melody)
    const chimeCoords: [number, number, number][] = [
      [7.4, 2.2, 2.2],
      [-6.8, 2.2, -3.2],
      [1.2, 2.2, 7.6],
    ];
    const chimeGeo = new THREE.OctahedronGeometry(0.48, 0);
    for (const [cx, cy, cz] of chimeCoords) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#8beeff').multiplyScalar(0.65),
        transparent: true,
        opacity: 0.82,
        fog: false,
      });
      const node = new THREE.Mesh(chimeGeo, mat);
      node.position.set(cx, cy, cz);
      node.scale.set(0.85, 1.45, 0.85);
      this.group.add(node);
      this.iceNodes.push({ mesh: node, mat, localX: cx, localZ: cz, localY: cy });
    }
    this.addCollider(0, 0, 4.2);
  }

  update(t: number) {
    const night = celUniforms.uNightFactor.value;
    const spiritMul = this.def.id === 'spirittree'
      ? (this.startledT > 0 ? 0.25 : 0.72 + this.calmTrust * 0.68)
      : 1;
    for (const a of this.animatedMats) {
      const pulse = 0.92 + 0.08 * Math.sin(t * 2.2 + this.def.biomeIndex);
      const mul = (a.dayMul + (a.nightMul - a.dayMul) * night) * pulse * spiritMul;
      a.mat.color.copy(a.base).multiplyScalar(mul);
    }
    for (const f of this.floaters) {
      let yOff = 0;
      let sc = 1;
      if (this.def.id === 'spirittree') {
        // Shy lanterns cower high when startled, descend gently & brighten when coaxed calmly
        if (this.startledT > 0) {
          yOff = 2.6;
          sc = 0.35;
        } else {
          yOff = -this.calmTrust * 4.5;
          sc = 0.85 + this.calmTrust * 0.55;
        }
      } else if (this.def.id === 'gate') {
        yOff = this.gateShyLift;
        sc = this.awakenedT > 0 ? 1.35 : 1.0;
      }
      f.obj.position.y = f.baseY + yOff + Math.sin(t * 1.5 + f.phase) * f.amp;
      f.obj.rotation.y = t * 0.55 + f.phase;
      f.obj.scale.setScalar(sc * (this.def.id === 'gate' ? 1 : 1));
      if (this.def.id === 'gate') f.obj.scale.set(sc, sc * 1.55, sc);
      else if (this.def.id === 'ice_spire') f.obj.scale.set(0.8, 1.8, 0.8);
    }

    if (this.wispMesh && this.wispTargets.length > 0) {
      const target = this.wispTargets[this.wispStep % this.wispTargets.length];
      this.wispMesh.position.lerp(target, 0.14);
      this.wispMesh.position.y += Math.sin(t * 3.8) * 0.03;
      this.wispMesh.rotation.y = t * 2.4;
      const wScale = this.awakenedT > 0 ? 1.55 + Math.sin(t * 8) * 0.2 : 0.9 + Math.sin(t * 4) * 0.14;
      this.wispMesh.scale.setScalar(wScale);
    }

    if (this.ribGems.length > 0) {
      for (let i = 0; i < this.ribGems.length; i++) {
        const g = this.ribGems[i];
        g.mesh.rotation.y = t * (g.lit ? 2.1 : 0.7) + i * 0.6;
        const glow = g.lit ? 1.55 + Math.sin(t * 5 + i) * 0.2 : 0.45 + Math.sin(t * 1.8 + i) * 0.08;
        g.mat.color.set(g.lit ? '#ffd872' : '#c88b48').multiplyScalar(glow);
        g.mesh.scale.setScalar(g.lit ? 1.25 : 0.72);
      }
    }

    if (this.iceNodes.length > 0) {
      for (let i = 0; i < this.iceNodes.length; i++) {
        const n = this.iceNodes[i];
        const isCurrent = i === this.iceStep && this.awakenedT <= 0;
        const isDone = i < this.iceStep || this.awakenedT > 0;
        n.mesh.position.y = n.localY + Math.sin(t * (isCurrent ? 4.4 : 1.7) + i * 1.3) * (isCurrent ? 0.35 : 0.14);
        n.mesh.rotation.y = t * (isCurrent ? 2.4 : 0.8) + i;
        const mul = isDone ? 1.55 : isCurrent ? 1.35 + Math.sin(t * 6.5) * 0.35 : 0.45;
        n.mat.color.set(isDone ? '#a8fff2' : isCurrent ? '#7cf0ff' : '#7ea8cc').multiplyScalar(mul);
        const s = isCurrent ? 1.28 : isDone ? 1.15 : 0.78;
        n.mesh.scale.set(0.85 * s, 1.45 * s, 0.85 * s);
      }
    }
  }

  /**
   * Steps each Wonder's wordless near-field ecology / temperament when the player approaches (< 34m).
   * Returns a lightweight event when the player triggers a note, gust, thermal, or blessing.
   */
  updateInteraction(dt: number, _t: number, ctx: WonderPlayerContext): WonderInteractionEvent | null {
    if (this.startledT > 0) this.startledT = Math.max(0, this.startledT - dt);
    if (this.awakenedT > 0) this.awakenedT = Math.max(0, this.awakenedT - dt);
    if (this.cooldownT > 0) this.cooldownT = Math.max(0, this.cooldownT - dt);
    if (this.gustCooldownT > 0) this.gustCooldownT = Math.max(0, this.gustCooldownT - dt);

    const lx = ctx.x - this.def.x;
    const ly = ctx.y - this.baseY;
    const lz = ctx.z - this.def.z;
    const distXZ = Math.hypot(lx, lz);
    if (distXZ > 36) {
      // Gently reset shy lift when far away
      this.gateShyLift += (0 - this.gateShyLift) * Math.min(1, dt * 2.5);
      return null;
    }

    const id = this.def.id;
    const bio = this.def.biomeIndex;

    // 1. Spirit Tree (霧林神木): Shy & curious — sprinting startles lanterns, calm stroll / looking away coaxes spore thermal
    if (id === 'spirittree') {
      if (distXZ < 23) {
        if (ctx.sprint && ctx.speedXZ > 9.5) {
          const wasCalm = this.startledT <= 0;
          this.startledT = 2.6;
          this.calmTrust = Math.max(0, this.calmTrust - dt * 0.9);
          if (wasCalm) {
            return {
              wonderId: id,
              biomeIndex: bio,
              startled: true,
              burstPos: [this.def.x, this.baseY + 12, this.def.z],
              burstColor: '#42f5d8',
            };
          }
        } else if (this.startledT <= 0) {
          const len = Math.max(0.01, distXZ);
          const toTreeDot = (-lx / len) * ctx.lookDirX + (-lz / len) * ctx.lookDirZ;
          const calmPace = !ctx.sprint && ctx.speedXZ < 6.8;
          const glancingAway = toTreeDot < 0.25;
          if (calmPace || glancingAway) {
            const prev = this.calmTrust;
            this.calmTrust = Math.min(1, this.calmTrust + dt * (glancingAway ? 0.52 : 0.36));
            const prevStep = Math.floor(prev * 3);
            const nextStep = Math.floor(this.calmTrust * 3);
            if (this.calmTrust >= 0.99 && this.awakenedT <= 0) {
              this.awakenedT = 16;
              return {
                wonderId: id,
                biomeIndex: bio,
                noteStep: 4,
                completed: true,
                blessing: 'sporeThermal',
                gust: 'bright',
                thermalLift: 1.0,
                burstPos: [this.def.x, this.baseY + 8, this.def.z],
                burstColor: '#56ffdc',
              };
            }
            if (nextStep > prevStep) {
              return { wonderId: id, biomeIndex: bio, noteStep: nextStep };
            }
          }
        }
      }
      if (this.awakenedT > 0 && distXZ < 15 && ly > -1 && ly < 42) {
        return { wonderId: id, biomeIndex: bio, thermalLift: 0.95 };
      }
      return null;
    }

    // 2. Ancient Bones (古獸遺骨): Cantankerous wind organ — rushing the skull gusts you back, threading ribs plays D-Dorian organ
    if (id === 'bones') {
      // Reckless rush into north skull triggers playful soft red-sand pushback
      if (ctx.sprint && ctx.speedXZ > 9.5 && lz < -10.5 && lz > -19 && Math.abs(lx) < 6.5 && this.gustCooldownT <= 0) {
        this.gustCooldownT = 1.8;
        return {
          wonderId: id,
          biomeIndex: bio,
          gust: 'soft',
          impulse: [lx * 0.4, 3.2, 13.5],
          burstPos: [this.def.x + 0.4, this.baseY + 2.5, this.def.z - 13.5],
          burstColor: '#f08b54',
        };
      }
      let litCount = 0;
      let newlyLit = -1;
      for (let i = 0; i < this.ribGems.length; i++) {
        const g = this.ribGems[i];
        if (!g.lit && Math.hypot(lx - g.localX, lz - g.localZ) < 4.2 && ly > -1 && ly < 11) {
          g.lit = true;
          newlyLit = i;
        }
        if (g.lit) litCount++;
      }
      if (newlyLit >= 0) {
        if (litCount >= 5 && this.awakenedT <= 0) {
          this.awakenedT = 18;
          for (const g of this.ribGems) g.lit = true;
          return {
            wonderId: id,
            biomeIndex: bio,
            noteStep: 6,
            completed: true,
            blessing: 'bonesThermal',
            gust: 'bright',
            thermalLift: 1.0,
            burstPos: [this.def.x, this.baseY + 5, this.def.z],
            burstColor: '#ffd872',
          };
        }
        return {
          wonderId: id,
          biomeIndex: bio,
          noteStep: litCount,
          burstPos: [this.def.x + this.ribGems[newlyLit].localX, this.baseY + 3.2, this.def.z + this.ribGems[newlyLit].localZ],
          burstColor: '#ffca6b',
        };
      }
      if (this.awakenedT > 0 && Math.abs(lx) < 8 && Math.abs(lz) < 14 && ly < 36) {
        return { wonderId: id, biomeIndex: bio, thermalLift: 0.9 };
      }
      if (this.awakenedT <= 0 && litCount === this.ribGems.length) {
        for (const g of this.ribGems) g.lit = false;
      }
      return null;
    }

    // 3. Natural Arch (天生橋): Territorial slipstream surge when gliding/vaulting cleanly under the stone span
    if (id === 'arch') {
      if (this.cooldownT <= 0 && Math.abs(lx) < 12.5 && Math.abs(lz) < 5.5 && ly > 0.8 && ly < 19.5 && ctx.mode !== 'swim') {
        this.cooldownT = 3.2;
        this.awakenedT = 4.0;
        const speed = Math.max(1, Math.hypot(ctx.vx, ctx.vz));
        const dx = speed > 1.2 ? ctx.vx / speed : ctx.lookDirX;
        const dz = speed > 1.2 ? ctx.vz / speed : ctx.lookDirZ;
        return {
          wonderId: id,
          biomeIndex: bio,
          noteStep: 4,
          completed: true,
          blessing: 'archSurge',
          gust: 'bright',
          impulse: [dx * 8.5, 6.2, dz * 8.5],
          burstPos: [ctx.x, ctx.y + 1.2, ctx.z],
          burstColor: '#7fffe6',
        };
      }
      return null;
    }

    // 4. Sunken Gate (沉水古門): Coy when approached swimming, rewards clean aerial glide through the diamond heart
    if (id === 'gate') {
      const shyTarget = ctx.mode === 'swim' && distXZ < 12 ? 3.2 : 0;
      this.gateShyLift += (shyTarget - this.gateShyLift) * Math.min(1, dt * 4.5);
      if (this.cooldownT <= 0 && Math.abs(lx) < 4.6 && Math.abs(lz) < 3.8 && ly > 4.2 && ly < 13.8 && ctx.mode === 'glide') {
        this.cooldownT = 3.5;
        this.awakenedT = 6.0;
        return {
          wonderId: id,
          biomeIndex: bio,
          noteStep: 5,
          completed: true,
          blessing: 'gateLaunch',
          gust: 'bright',
          impulse: [ctx.vx * 0.25, 13.5, ctx.vz * 0.25],
          burstPos: [this.def.x, this.baseY + 7.2, this.def.z],
          burstColor: '#56f0ff',
        };
      }
      return null;
    }

    // 5. Ancient Sakura (千年古櫻): Playful 3-tag petal wisp rewarding 18s Petal Grace light gliding
    if (id === 'sakura' && this.wispMesh && this.wispTargets.length > 0) {
      if (this.cooldownT <= 0) {
        const target = this.wispTargets[this.wispStep % this.wispTargets.length];
        const dWisp = Math.hypot(lx - target.x, lz - target.z);
        const dyWisp = Math.abs(ly - target.y);
        if (dWisp < 4.8 && dyWisp < 5.0) {
          this.wispStep++;
          this.cooldownT = 0.55;
          const worldBurst: [number, number, number] = [this.def.x + target.x, this.baseY + target.y, this.def.z + target.z];
          if (this.wispStep >= this.wispTargets.length) {
            this.wispStep = 0;
            this.awakenedT = 18;
            this.cooldownT = 2.0;
            return {
              wonderId: id,
              biomeIndex: bio,
              noteStep: 5,
              completed: true,
              blessing: 'petalGrace',
              gust: 'bright',
              burstPos: worldBurst,
              burstColor: '#ffb7d5',
            };
          }
          return {
            wonderId: id,
            biomeIndex: bio,
            noteStep: this.wispStep,
            burstPos: worldBurst,
            burstColor: '#ffd4e6',
          };
        }
      }
      return null;
    }

    // 6. Ice Spire (冰晶尖塔): Mimicking 3-pillar harmonic crystal duet rewarding 18s Ice Glaze downhill speed
    if (id === 'ice_spire' && this.iceNodes.length > 0) {
      if (this.awakenedT <= 0 && this.cooldownT <= 0) {
        const cur = this.iceNodes[this.iceStep];
        if (cur && Math.hypot(lx - cur.localX, lz - cur.localZ) < 5.2 && Math.abs(ly - cur.localY) < 6.0) {
          const hitPos: [number, number, number] = [this.def.x + cur.localX, this.baseY + cur.localY, this.def.z + cur.localZ];
          this.iceStep++;
          this.cooldownT = 0.45;
          if (this.iceStep >= this.iceNodes.length) {
            this.iceStep = 0;
            this.awakenedT = 18;
            this.cooldownT = 2.0;
            return {
              wonderId: id,
              biomeIndex: bio,
              noteStep: 6,
              completed: true,
              blessing: 'iceGlaze',
              gust: 'bright',
              burstPos: hitPos,
              burstColor: '#9cf6ff',
            };
          }
          return {
            wonderId: id,
            biomeIndex: bio,
            noteStep: this.iceStep,
            burstPos: hitPos,
            burstColor: '#7ee8ff',
          };
        }
      }
      return null;
    }

    return null;
  }

  /** Pure spatial query (0..1) for awakened Wonder thermals (Spirit Tree spore column & Bones rib corridor). */
  sampleThermal(x: number, y: number, z: number): number {
    if (this.awakenedT <= 0) return 0;
    const lx = x - this.def.x;
    const ly = y - this.baseY;
    const lz = z - this.def.z;
    if (this.def.id === 'spirittree') {
      return Math.hypot(lx, lz) < 17 && ly > -8 && ly < 46 ? 0.95 : 0;
    }
    if (this.def.id === 'bones') {
      return Math.abs(lx) < 9 && Math.abs(lz) < 15 && ly > -5 && ly < 38 ? 0.9 : 0;
    }
    return 0;
  }

  getInteractionState(): WonderInteractionSnapshot {
    const id = this.def.id;
    if (id === 'spirittree') {
      return { id, progress: this.calmTrust, target: 1, awakened: this.awakenedT > 0, startled: this.startledT > 0, activeNodePos: [this.def.x, this.baseY + 8, this.def.z] };
    }
    if (id === 'bones') {
      const lit = this.ribGems.filter((g) => g.lit).length;
      const next = this.ribGems.find((g) => !g.lit);
      return {
        id,
        progress: lit,
        target: 5,
        awakened: this.awakenedT > 0,
        startled: this.gustCooldownT > 0,
        activeNodePos: next ? [this.def.x + next.localX, this.baseY + 3, this.def.z + next.localZ] : null,
      };
    }
    if (id === 'sakura') {
      const tgt = this.wispTargets[this.wispStep % this.wispTargets.length];
      return {
        id,
        progress: this.wispStep,
        target: this.wispTargets.length,
        awakened: this.awakenedT > 0,
        startled: false,
        activeNodePos: tgt ? [this.def.x + tgt.x, this.baseY + tgt.y, this.def.z + tgt.z] : null,
      };
    }
    if (id === 'ice_spire') {
      const cur = this.iceNodes[this.iceStep % this.iceNodes.length];
      return {
        id,
        progress: this.iceStep,
        target: this.iceNodes.length,
        awakened: this.awakenedT > 0,
        startled: false,
        activeNodePos: cur ? [this.def.x + cur.localX, this.baseY + cur.localY, this.def.z + cur.localZ] : null,
      };
    }
    return {
      id,
      progress: this.awakenedT > 0 ? 1 : 0,
      target: 1,
      awakened: this.awakenedT > 0,
      startled: this.gateShyLift > 0.5,
      activeNodePos: [this.def.x, this.baseY + (id === 'gate' ? 7.2 : 10), this.def.z],
    };
  }
}
