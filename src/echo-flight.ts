import * as THREE from 'three';
import { Terrain, WATER_LEVEL, smoothstep } from './terrain';
import { createCelMaterial } from './cel';

const ECHO_STORAGE_KEY = 'triangle-lands-echo-glide-v1';
const MAX_RECORD_SAMPLES = 60; // 15s at 0.25s cadence (~450 bytes JSON)
const SAMPLE_INTERVAL = 0.25;

export interface EchoButterflyUpdate {
  slipstream: number;
  dirX: number;
  dirZ: number;
  savedNewRecord: boolean;
}

/**
 * Vermilion-gold origami butterfly replaying the player's finest 15-second glide across sessions.
 * Gliding within its wake grants gentle slipstream lift and canon-chime harmonics.
 */
export class EchoButterfly {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  private readonly wingL: THREE.Mesh;
  private readonly wingR: THREE.Mesh;
  private readonly coreMat: THREE.MeshBasicMaterial;

  private path: [number, number, number][] = [];
  private recordBuf: [number, number, number][] = [];
  private recordTimer = 0;
  private recordDist = 0;
  private bestDist = 0;
  private wasGliding = false;
  private playTime = 0;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  constructor(terrain: Terrain) {
    // Stylized origami twin-triangle butterfly wings
    const wingGeo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      0, 0, 0.35,   -0.95, 0.12, 0.22,   -0.55, 0.04, -0.42,
      0, 0, 0.35,   -0.55, 0.04, -0.42,   0, 0, -0.25,
    ]);
    wingGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    wingGeo.computeVertexNormals();

    const wingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff8e52').multiplyScalar(1.38),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      fog: false,
    });
    this.wingL = new THREE.Mesh(wingGeo, wingMat);
    this.wingR = new THREE.Mesh(wingGeo, wingMat);
    this.wingR.scale.x = -1;

    this.coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffe592').multiplyScalar(1.55),
      fog: false,
    });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), this.coreMat);
    core.scale.set(0.7, 0.7, 1.9);

    this.group.add(this.wingL, this.wingR, core);

    if (!this.loadFromStorage()) {
      this.seedScenicLoop(terrain);
    }
    this.sampleAt(0, this.pos);
    this.group.position.copy(this.pos);
  }

  private seedScenicLoop(terrain: Terrain) {
    // Graceful default soaring figure-8 sweeping across the central meadow basin & northern overlook
    this.path = [];
    const n = 48;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = 18 + Math.sin(a) * 68;
      const z = -12 + Math.sin(a * 2) * 34;
      const g = Math.max(WATER_LEVEL, terrain.height(x, z));
      const y = g + 16 + Math.cos(a) * 7;
      this.path.push([Math.round(x), Math.round(y), Math.round(z)]);
    }
    this.bestDist = 0;
  }

  private loadFromStorage(): boolean {
    try {
      const raw = localStorage.getItem(ECHO_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { d?: number; p?: [number, number, number][] };
      if (!Array.isArray(parsed.p) || parsed.p.length < 8) return false;
      this.path = parsed.p.slice(0, MAX_RECORD_SAMPLES);
      this.bestDist = typeof parsed.d === 'number' ? parsed.d : 0;
      return true;
    } catch {
      return false;
    }
  }

  private saveToStorage() {
    try {
      const payload = JSON.stringify({ d: Math.round(this.bestDist), p: this.path });
      if (payload.length <= 900) localStorage.setItem(ECHO_STORAGE_KEY, payload);
    } catch {
      /* storage unavailable */
    }
  }

  private sampleAt(u: number, out: THREE.Vector3): THREE.Vector3 {
    const n = this.path.length;
    if (n === 0) return out.set(0, 30, 0);
    const f = (((u % n) + n) % n);
    const i0 = Math.floor(f);
    const i1 = (i0 + 1) % n;
    const frac = f - i0;
    const p0 = this.path[i0];
    const p1 = this.path[i1];
    return out.set(
      p0[0] + (p1[0] - p0[0]) * frac,
      p0[1] + (p1[1] - p0[1]) * frac,
      p0[2] + (p1[2] - p0[2]) * frac,
    );
  }

  /** Returns number of points in the active replay path (for tests/diagnostics). */
  getPathLength(): number {
    return this.path.length;
  }

  /** Returns the total recorded distance of the active replay path (0 for default scenic loop). */
  getRecordedDistance(): number {
    return this.bestDist;
  }

  update(dt: number, t: number, playerPos: THREE.Vector3, isGliding: boolean): EchoButterflyUpdate {
    let savedNewRecord = false;

    // 1. Record current continuous glide; commit if >= 8 samples (~2s) and >= 24m distance
    if (isGliding) {
      if (!this.wasGliding) {
        this.recordBuf.length = 0;
        this.recordTimer = SAMPLE_INTERVAL;
        this.recordDist = 0;
      }
      this.recordTimer += dt;
      if (this.recordTimer >= SAMPLE_INTERVAL && this.recordBuf.length < MAX_RECORD_SAMPLES) {
        this.recordTimer -= SAMPLE_INTERVAL;
        const rx = Math.round(playerPos.x);
        const ry = Math.round(playerPos.y + 0.8);
        const rz = Math.round(playerPos.z);
        if (this.recordBuf.length > 0) {
          const prev = this.recordBuf[this.recordBuf.length - 1];
          this.recordDist += Math.hypot(rx - prev[0], ry - prev[1], rz - prev[2]);
        }
        this.recordBuf.push([rx, ry, rz]);
      }
    } else if (this.wasGliding) {
      if (this.recordBuf.length >= 8 && this.recordDist >= 24 && (this.bestDist === 0 || this.recordDist >= this.bestDist * 0.85)) {
        this.path = this.recordBuf.slice();
        this.bestDist = Math.max(this.bestDist, this.recordDist);
        this.playTime = 0;
        this.saveToStorage();
        savedNewRecord = true;
      }
      this.recordBuf.length = 0;
    }
    this.wasGliding = isGliding;

    // 2. Replay butterfly smoothly along recorded spline
    const n = this.path.length;
    this.playTime = (this.playTime + dt / SAMPLE_INTERVAL) % Math.max(1, n);
    this.sampleAt(this.playTime, this.tmpA);
    this.sampleAt(this.playTime + 0.45, this.tmpB);
    this.pos.copy(this.tmpA);
    this.group.position.copy(this.pos);

    const dx = this.tmpB.x - this.tmpA.x;
    const dz = this.tmpB.z - this.tmpA.z;
    const dLen = Math.hypot(dx, dz) || 1;
    const dirX = dx / dLen;
    const dirZ = dz / dLen;
    this.group.rotation.y = Math.atan2(dirX, dirZ);

    const flap = Math.sin(t * 11.5) * 0.62;
    this.wingL.rotation.z = flap;
    this.wingR.rotation.z = -flap;
    const pulse = 1.35 + Math.sin(t * 4.5) * 0.2;
    this.coreMat.color.set('#ffe592').multiplyScalar(pulse);

    // 3. Slipstream check when player glides near the Echo-Butterfly
    let slipstream = 0;
    if (isGliding) {
      const dist = this.pos.distanceTo(playerPos);
      if (dist < 15) {
        slipstream = smoothstep(15, 3.5, dist);
      }
    }
    return { slipstream, dirX, dirZ, savedNewRecord };
  }
}

// ---------------------------------------------------------------- Echo-Forge Self-Forged Reverse Course
export type ForgePhase = 'idle' | 'forging' | 'returning';

export interface EchoForgeEvent {
  phase: ForgePhase;
  gateIndex?: number;
  reverse?: boolean;
  turnaroundImpulse?: [number, number, number];
  boostImpulse?: [number, number, number];
  completed?: boolean;
  failed?: boolean;
  burstPos?: [number, number, number];
}

const FORGE_GATE_COUNT = 5;
const FORGE_DROP_CADENCE = 0.9;
const FORGE_RETURN_WINDOW = 20.0;

/**
 * Infinitely replayable Echo-Forge summit cairn:
 * Gliding past the amber triangular cairn crystallizes your own 4.5s 3D flight path into
 * 5 luminous amber triangular wind-gates, launches a turnaround updraft, and invites you to
 * thread your own self-forged aerial ribbon in reverse before the gates melt away.
 */
export class EchoForge {
  readonly group = new THREE.Group();
  readonly anchor: THREE.Vector3;
  phase: ForgePhase = 'idle';
  completedCount = 0;

  private readonly cairnGroup = new THREE.Group();
  private readonly cairnCrystalMat: THREE.MeshBasicMaterial;
  private readonly gates: {
    group: THREE.Group;
    mat: THREE.MeshBasicMaterial;
    pos: THREE.Vector3;
    cleared: boolean;
  }[] = [];

  private forgeTimer = 0;
  private forgedCount = 0;
  private returnTimer = 0;
  private nextReturnIdx = FORGE_GATE_COUNT - 1;
  private cooldownT = 0;

  constructor(terrain: Terrain, x = 58, z = -114) {
    const y = terrain.height(x, z);
    this.anchor = new THREE.Vector3(x, y, z);

    // Minimalist stone-and-amber summit cairn (emerges smoothly on proximity to keep distant ridge clean)
    const stoneMat = createCelMaterial({
      color: '#9b9182',
      flatShading: true,
      shadowTint: '#55687d',
      rimStrength: 0.3,
      cacheKey: 'cel_forge_cairn_v1',
    });
    const base = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.2, 3), stoneMat);
    base.position.y = 1.0;
    base.castShadow = true;
    this.cairnGroup.add(base);

    this.cairnCrystalMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffbe55').multiplyScalar(1.35),
      transparent: true,
      opacity: 0.9,
      fog: false,
    });
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), this.cairnCrystalMat);
    crystal.position.y = 3.2;
    crystal.scale.set(0.85, 1.5, 0.85);
    this.cairnGroup.add(crystal);
    this.cairnGroup.position.copy(this.anchor);
    this.group.add(this.cairnGroup);

    // Shared triangular torus geometry (radialSegments = 3 -> crisp origami triangle gate!)
    const gateGeo = new THREE.TorusGeometry(4.4, 0.24, 6, 3);
    for (let i = 0; i < FORGE_GATE_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffbe55').multiplyScalar(1.45),
        transparent: true,
        opacity: 0,
        fog: false,
      });
      const mesh = new THREE.Mesh(gateGeo, mat);
      const g = new THREE.Group();
      g.add(mesh);
      g.visible = false;
      this.group.add(g);
      this.gates.push({ group: g, mat, pos: new THREE.Vector3(), cleared: false });
    }
  }

  getGatePositions(): [number, number, number][] {
    return this.gates.slice(0, this.forgedCount).map((g) => [g.pos.x, g.pos.y, g.pos.z]);
  }

  getNextReturnIndex(): number {
    return this.phase === 'returning' ? this.nextReturnIdx : -1;
  }

  reset() {
    this.phase = 'idle';
    this.forgeTimer = 0;
    this.forgedCount = 0;
    this.returnTimer = 0;
    this.nextReturnIdx = FORGE_GATE_COUNT - 1;
    for (const g of this.gates) {
      g.group.visible = false;
      g.cleared = false;
    }
  }

  update(
    dt: number,
    t: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    isAirborne: boolean,
    isGliding: boolean,
  ): EchoForgeEvent | null {
    if (this.cooldownT > 0) this.cooldownT = Math.max(0, this.cooldownT - dt);

    const distToAnchor = this.anchor.distanceTo(playerPos);
    // Clean horizon visibility: cairn crystal brightens softly inside 55m
    const prox = smoothstep(60, 22, distToAnchor);
    this.cairnGroup.visible = prox > 0.02 || this.phase !== 'idle';
    this.cairnCrystalMat.opacity = 0.2 + prox * 0.78;
    const crystal = this.cairnGroup.children[1];
    if (crystal) {
      crystal.position.y = 3.2 + Math.sin(t * 2.4) * 0.25;
      crystal.rotation.y = t * 1.1;
    }

    // Idle: ignite forging when player leaps/glides past the summit cairn
    if (this.phase === 'idle') {
      if (this.cooldownT <= 0 && isAirborne && distToAnchor < 11.5) {
        this.phase = 'forging';
        this.forgeTimer = FORGE_DROP_CADENCE * 0.55; // drop first gate quickly
        this.forgedCount = 0;
        for (const g of this.gates) {
          g.group.visible = false;
          g.cleared = false;
        }
        return {
          phase: 'forging',
          gateIndex: 0,
          reverse: false,
          burstPos: [this.anchor.x, this.anchor.y + 3.2, this.anchor.z],
        };
      }
      return null;
    }

    // Phase 1: Crystallize player's own 3D flight trail into 5 amber triangular gates
    if (this.phase === 'forging') {
      if (!isAirborne && this.forgedCount < 2) {
        this.reset();
        this.cooldownT = 1.5;
        return { phase: 'idle', failed: true };
      }
      this.forgeTimer += dt;
      if (this.forgeTimer >= FORGE_DROP_CADENCE && this.forgedCount < FORGE_GATE_COUNT) {
        this.forgeTimer -= FORGE_DROP_CADENCE;
        const idx = this.forgedCount++;
        const gate = this.gates[idx];
        gate.pos.set(playerPos.x, playerPos.y + 1.2, playerPos.z);
        gate.group.position.copy(gate.pos);
        const yaw = Math.atan2(playerVel.x, playerVel.z);
        gate.group.rotation.set(0, yaw, Math.PI / 6);
        gate.group.scale.setScalar(1);
        gate.group.visible = true;
        gate.cleared = false;
        gate.mat.color.set('#ffbe55').multiplyScalar(1.45);
        gate.mat.opacity = 0.92;

        if (this.forgedCount >= FORGE_GATE_COUNT) {
          // Turnaround updraft burst! Reverse gates from 4 -> 0
          this.phase = 'returning';
          this.returnTimer = FORGE_RETURN_WINDOW;
          this.nextReturnIdx = FORGE_GATE_COUNT - 1;
          // Pre-clear gate 4 if we literally just spawned on top of it? No, give turnaround lift above it so 4 -> 0 are all playable!
          return {
            phase: 'returning',
            gateIndex: idx,
            reverse: false,
            turnaroundImpulse: [-playerVel.x * 0.65, 13.5, -playerVel.z * 0.65],
            burstPos: [gate.pos.x, gate.pos.y, gate.pos.z],
          };
        }
        return {
          phase: 'forging',
          gateIndex: idx,
          reverse: false,
          burstPos: [gate.pos.x, gate.pos.y, gate.pos.z],
        };
      }
      // Subtle spin on forged gates
      for (let i = 0; i < this.forgedCount; i++) {
        this.gates[i].group.children[0].rotation.z = t * 0.6 + i * 0.5;
      }
      return null;
    }

    // Phase 2: Thread back through self-forged gates in reverse order (4 -> 0) before they melt
    if (this.phase === 'returning') {
      this.returnTimer -= dt;
      if (this.returnTimer <= 0) {
        this.reset();
        this.cooldownT = 2.0;
        return { phase: 'idle', failed: true };
      }

      const meltRatio = Math.min(1, this.returnTimer / 4.0);
      for (let i = 0; i < FORGE_GATE_COUNT; i++) {
        const g = this.gates[i];
        if (g.cleared) {
          g.group.visible = false;
          continue;
        }
        const isNext = i === this.nextReturnIdx;
        const pulse = isNext ? 1.12 + Math.sin(t * 7) * 0.08 : 0.85;
        g.group.scale.setScalar(pulse);
        g.group.children[0].rotation.z = t * (isNext ? 1.6 : 0.5) + i * 0.5;
        g.mat.color.set(isNext ? '#72fff0' : '#ffbe55').multiplyScalar(isNext ? 1.65 : 1.05);
        g.mat.opacity = (isNext ? 0.95 : 0.45) * meltRatio;
      }

      const target = this.gates[this.nextReturnIdx];
      if (target && !target.cleared && target.pos.distanceTo(playerPos) < 6.4) {
        target.cleared = true;
        target.group.visible = false;
        const clearedIdx = this.nextReturnIdx;
        this.nextReturnIdx--;
        const vLen = Math.max(1, Math.hypot(playerVel.x, playerVel.z));
        const boost: [number, number, number] = [
          (playerVel.x / vLen) * (isGliding ? 5.5 : 3.5),
          4.2,
          (playerVel.z / vLen) * (isGliding ? 5.5 : 3.5),
        ];
        if (this.nextReturnIdx < 0) {
          this.completedCount++;
          this.reset();
          this.cooldownT = 2.5;
          return {
            phase: 'idle',
            gateIndex: clearedIdx,
            reverse: true,
            completed: true,
            boostImpulse: boost,
            burstPos: [target.pos.x, target.pos.y, target.pos.z],
          };
        }
        return {
          phase: 'returning',
          gateIndex: clearedIdx,
          reverse: true,
          boostImpulse: boost,
          burstPos: [target.pos.x, target.pos.y, target.pos.z],
        };
      }
    }

    return null;
  }
}
