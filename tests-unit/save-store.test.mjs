import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createIslandTerrain, START_POS, TOWER_DEFS, WONDER_DEFS } from '../src/world-layout.ts';
import { WATER_LEVEL } from '../src/terrain.ts';
import {
  SaveStore,
  SAVE_KEY,
  MUTE_KEY,
  QUALITY_KEY,
  sanitizeSaveData,
  computeStaminaMax,
} from '../src/save-store.ts';

function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function makeFakeWorld() {
  const terrain = createIslandTerrain();
  const shrines = TOWER_DEFS.map((def, index) => ({
    index,
    def,
    discovered: false,
    activated: false,
    setActivated(v) { this.activated = v; },
  }));
  const wonders = WONDER_DEFS.map((def) => ({ def, discovered: false }));
  const updrafts = [
    { towerIndex: 0, nexusTag: '', active: false },
    { towerIndex: -1, nexusTag: 'tri:nw', active: false },
    { towerIndex: -1, nexusTag: '', active: true }, // natural ambient updraft must remain active on reset
  ];

  const orbs = {
    defs: [
      { kind: 'trail' },
      { kind: 'peak' },
      { kind: 'reward' },
      { kind: 'field' },
      { kind: 'sky' },
      { kind: 'reward' },
    ],
    collected: [false, false, false, false, false, false],
    hidden: [false, false, true, false, false, true],
    get count() { return this.collected.filter(Boolean).length; },
    get total() { return this.defs.length; },
    setCollected(i, v) { this.collected[i] = v; },
    hide(i) { this.hidden[i] = true; },
  };

  const courses = [
    { id: 0, discovered: false, done: false, everDone: false, setDone(v) { this.done = v; if (v) this.everDone = true; } },
    { id: 1, discovered: false, done: false, everDone: false, setDone(v) { this.done = v; if (v) this.everDone = true; } },
  ];

  const tipsShown = new Set();
  const calls = [];

  const mapState = {
    reveals: [],
    trail: '',
    pins: [],
    explored: [],
    reset() {
      this.reveals = [];
      this.trail = '';
      this.pins = [];
      calls.push('map.reset');
    },
    addReveal(x, z, r, p) { this.reveals.push({ x, z, r, p }); },
    loadTrail(enc) { this.trail = enc ?? ''; },
    serializeTrail() { return this.trail; },
    getPins() { return this.pins; },
    setPins(p) { this.pins = p.map((x) => ({ ...x })); },
    explore(x, z) { this.explored.push([x, z]); },
  };

  const player = {
    pos: { x: 0, y: 0, z: 0 },
    facing: 0,
    staminaMax: 100,
    place(x, y, z) {
      this.pos.x = x;
      this.pos.y = y;
      this.pos.z = z;
    },
  };

  const discovery = {
    visitedBiomes: new Set(),
    capturedMoments: new Set(),
    reset(startBiome, saved) {
      this.visitedBiomes.clear();
      this.capturedMoments.clear();
      for (const b of saved?.visitedBiomes ?? []) this.visitedBiomes.add(b);
      for (const m of saved?.moments ?? []) this.capturedMoments.add(m);
      this.visitedBiomes.add(startBiome);
      calls.push({ op: 'discovery.reset', startBiome, saved });
    },
  };

  const resonance = {
    reset() { calls.push('resonance.reset'); },
    syncNexuses(announce) { calls.push({ op: 'resonance.syncNexuses', announce }); },
  };

  const camera = {
    reset(yaw) { calls.push({ op: 'camera.reset', yaw }); },
  };

  const world = {
    terrain,
    sampleGround: (x, z) => terrain.height(x, z),
    revealRadius: 120,
    shrines,
    wonders,
    updrafts,
    orbs,
    courses,
    tipsShown,
    map: mapState,
    player,
    discovery,
    resonance,
    camera,
    onResetTransient: () => calls.push('onResetTransient'),
    onHydrated: (x, z) => calls.push({ op: 'onHydrated', x, z }),
  };

  return { world, calls, mapState };
}

describe('SaveStore', () => {
  it('round-trips full world progress cleanly through serializeWorld/hydrateWorld and computes staminaMax', () => {
    const storage = makeMemoryStorage();
    const store = new SaveStore(storage);
    const { world, calls, mapState } = makeFakeWorld();

    // Populate progress across every subsystem
    world.shrines[0].discovered = true;
    world.shrines[0].setActivated(true);
    world.shrines[1].discovered = true;
    world.wonders[0].discovered = true;
    for (let i = 0; i < 5; i++) world.orbs.setCollected(i, true);
    world.courses[0].discovered = true;
    world.courses[0].setDone(true);
    world.tipsShown.add('glide');
    world.discovery.visitedBiomes.add(0);
    world.discovery.visitedBiomes.add(5);
    world.discovery.capturedMoments.add('sundial');
    mapState.trail = 'trail-encoded-v2';
    mapState.setPins([{ x: -20, z: 30 }, { x: 40, z: -50 }]);
    world.player.place(15, 22, -45);

    store.saveWorld(world);
    assert.ok(storage.map.has(SAVE_KEY));

    // Hydrate into a brand-new world instance
    const fresh = makeFakeWorld();
    const applied = store.hydrateWorld(fresh.world);
    assert.ok(applied !== null);
    assert.equal(fresh.world.shrines[0].activated, true);
    assert.equal(fresh.world.shrines[0].discovered, true);
    assert.equal(fresh.world.shrines[1].discovered, true);
    assert.equal(fresh.world.shrines[1].activated, false);
    assert.equal(fresh.world.updrafts[0].active, true);
    assert.equal(fresh.world.wonders[0].discovered, true);
    assert.equal(fresh.world.orbs.count, 5);
    assert.equal(fresh.world.courses[0].done, true);
    assert.equal(fresh.world.courses[0].discovered, true);
    assert.equal(fresh.world.tipsShown.has('glide'), true);
    assert.equal(fresh.world.discovery.visitedBiomes.has(5), true);
    assert.equal(fresh.world.discovery.capturedMoments.has('sundial'), true);
    assert.equal(fresh.mapState.trail, 'trail-encoded-v2');
    assert.deepEqual(fresh.mapState.pins, [{ x: -20, z: 30 }, { x: 40, z: -50 }]);
    assert.equal(fresh.world.player.pos.x, 15);
    assert.equal(fresh.world.player.pos.z, -45);
    assert.ok(fresh.world.player.pos.y >= WATER_LEVEL - 1.1);
    assert.equal(fresh.world.player.staminaMax, computeStaminaMax(1, 5)); // 100 + 15 + 10 = 125
    assert.equal(
      fresh.calls.some((c) => typeof c === 'object' && c.op === 'resonance.syncNexuses' && c.announce === false),
      true,
    );
    assert.ok(calls.length === 0);
  });

  it('clears all state cleanly on reset while preserving natural ambient updrafts', () => {
    const storage = makeMemoryStorage();
    const store = new SaveStore(storage);
    const { world, calls, mapState } = makeFakeWorld();

    world.shrines[0].setActivated(true);
    world.shrines[0].discovered = true;
    world.wonders[0].discovered = true;
    world.updrafts[0].active = true;
    world.updrafts[1].active = true;
    world.orbs.setCollected(2, true);
    world.orbs.hidden[2] = false; // revealed reward orb
    world.courses[0].setDone(true);
    world.tipsShown.add('updraft');
    mapState.setPins([{ x: 12, z: -34 }]);
    world.player.place(88, 30, -99);

    store.saveWorld(world);
    store.clear();
    assert.equal(storage.map.has(SAVE_KEY), false);

    const applied = store.hydrateWorld(world);
    assert.equal(applied, null);
    assert.equal(world.shrines[0].activated, false);
    assert.equal(world.shrines[0].discovered, false);
    assert.equal(world.wonders[0].discovered, false);
    assert.equal(world.updrafts[0].active, false);
    assert.equal(world.updrafts[1].active, false);
    assert.equal(world.updrafts[2].active, true, 'ambient natural updraft must stay active');
    assert.equal(world.orbs.count, 0);
    assert.equal(world.orbs.hidden[2], true, 'reward orbs must re-hide on reset');
    assert.equal(world.courses[0].done, false);
    assert.equal(world.tipsShown.size, 0);
    assert.deepEqual(mapState.pins, []);
    assert.equal(world.player.pos.x, START_POS.x);
    assert.equal(world.player.pos.z, START_POS.z);
    assert.equal(world.player.facing, Math.PI);
    assert.equal(world.player.staminaMax, 100);
    assert.ok(calls.includes('onResetTransient'));
    assert.ok(calls.includes('resonance.reset'));
    assert.ok(calls.some((c) => typeof c === 'object' && c.op === 'camera.reset' && c.yaw === 0));
  });

  it('sanitizes corrupt, partial, and NaN save payloads without throwing', () => {
    assert.equal(sanitizeSaveData(null), null);
    assert.equal(sanitizeSaveData([]), null);
    assert.equal(sanitizeSaveData('corrupt'), null);

    // Partial legacy object missing discovered/activated arrays & containing bad entries
    const clean = sanitizeSaveData({
      activated: [0, -2, 1.5, 'bad', 3],
      pos: [10, Number.NaN, 20],
      pins: [{ x: 5, z: 6 }, { x: Infinity, z: 1 }, null],
      wonders: ['sakura', '', 42],
    });
    assert.deepEqual(clean, {
      discovered: [],
      activated: [0, 3],
      pins: [{ x: 5, z: 6 }],
      wonders: ['sakura'],
    });

    const storage = makeMemoryStorage();
    storage.setItem(SAVE_KEY, '{not valid json');
    const store = new SaveStore(storage);
    assert.equal(store.load(), null);
  });

  it('persists MUTE_KEY and QUALITY_KEY with URL query precedence and survives throwing Storage', () => {
    const storage = makeMemoryStorage();
    const store = new SaveStore(storage);

    assert.equal(store.isMuted(), false);
    store.setMuted(true);
    assert.equal(storage.getItem(MUTE_KEY), '1');
    assert.equal(store.isMuted(), true);
    store.setMuted(false);
    assert.equal(storage.getItem(MUTE_KEY), '0');

    assert.equal(store.resolveQuality(''), 'standard');
    store.setQuality('ultra');
    assert.equal(storage.getItem(QUALITY_KEY), 'ultra');
    assert.equal(store.resolveQuality(''), 'ultra');
    assert.equal(store.resolveQuality('?quality=standard'), 'standard');
    assert.equal(store.resolveQuality('?quality=bogus'), 'ultra');
    assert.equal(store.resolveQuality('?foo=1&quality=ultra'), 'ultra');

    // Throwing storage (Safari private mode / quota exceeded) never crashes
    const brokenStore = new SaveStore({
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); },
      removeItem() { throw new Error('SecurityError'); },
    });
    assert.equal(brokenStore.load(), null);
    assert.equal(brokenStore.isMuted(), false);
    assert.equal(brokenStore.resolveQuality(''), 'standard');
    assert.doesNotThrow(() => {
      brokenStore.write({ discovered: [], activated: [] });
      brokenStore.clear();
      brokenStore.setMuted(true);
      brokenStore.setQuality('ultra');
    });
  });
});
