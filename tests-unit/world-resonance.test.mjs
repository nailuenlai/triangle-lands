import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createIslandTerrain, TOWER_DEFS, RESONANCE_TRIANGLES, TOWER_NOTES } from '../src/world-layout.ts';
import { WorldResonance } from '../src/world-resonance.ts';

function makeHarness(overrides = {}) {
  const terrain = createIslandTerrain();
  const shrines = TOWER_DEFS.map((def) => ({ def, activated: false }));
  const wonders = [
    {
      def: { id: 'arch' },
      discovered: false,
      thermal: 0,
      nextEvent: null,
      lastCtx: null,
      sampleThermal() {
        return this.thermal;
      },
      updateInteraction(_dt, _t, ctx) {
        this.lastCtx = { ...ctx };
        const ev = this.nextEvent;
        this.nextEvent = null;
        return ev;
      },
    },
    {
      def: { id: 'sakura' },
      discovered: false,
      thermal: 0,
      nextEvent: null,
      lastCtx: null,
      sampleThermal() {
        return this.thermal;
      },
      updateInteraction(_dt, _t, ctx) {
        this.lastCtx = { ...ctx };
        const ev = this.nextEvent;
        this.nextEvent = null;
        return ev;
      },
    },
  ];

  const updrafts = [
    ...RESONANCE_TRIANGLES.map((tri) => ({
      x: tri.cx,
      z: tri.cz,
      base: terrain.height(tri.cx, tri.cz),
      nexusTag: `tri:${tri.id}`,
      active: false,
      fixedStrength: 0,
      strength() {
        return this.active ? this.fixedStrength : 0;
      },
    })),
    {
      x: 0,
      z: 0,
      base: 10,
      nexusTag: 'grand',
      active: false,
      fixedStrength: 0,
      strength() {
        return this.active ? this.fixedStrength : 0;
      },
    },
  ];

  const birdFlocks = {
    slip: 0,
    sampleSlipstream() {
      return this.slip;
    },
  };

  const echoButterfly = {
    slip: 0,
    calls: [],
    update(dt, t, playerPos, isGliding) {
      this.calls.push({ dt, t, playerPos, isGliding });
      return { slipstream: this.slip };
    },
  };

  const echoForge = {
    nextEvent: null,
    calls: [],
    resetCount: 0,
    update(dt, t, playerPos, playerVel, isAirborne, isGliding) {
      this.calls.push({ dt, t, playerPos, playerVel, isAirborne, isGliding });
      const ev = this.nextEvent;
      this.nextEvent = null;
      return ev;
    },
    reset() {
      this.resetCount++;
    },
  };

  const log = [];
  const effects = {
    playTriangleTriad: (notes, subtle) => log.push({ type: 'triad', notes: [...notes], subtle }),
    playSlipstreamChime: (step) => log.push({ type: 'slipChime', step }),
    playCourseDone: () => log.push({ type: 'courseDone' }),
    playCourseFail: () => log.push({ type: 'courseFail' }),
    playForgeGate: (gateIndex, reverse) => log.push({ type: 'forgeGate', gateIndex, reverse }),
    playWonderGust: (bright) => log.push({ type: 'wonderGust', bright }),
    playShyStartle: () => log.push({ type: 'shyStartle' }),
    playWonderNote: (noteStep, biomeIndex, completed) =>
      log.push({ type: 'wonderNote', noteStep, biomeIndex, completed }),
    burst: (x, y, z, count, color) => log.push({ type: 'burst', x, y, z, count, color }),
  };

  const player = {
    pos: { x: 0, y: 30, z: 0 },
    vel: { x: 0, y: 0, z: -10 },
    speedXZ: 10,
    mode: 'glide',
    sprinting: false,
    gliding: true,
    slipstream: 0,
    stamina: 40,
    staminaMax: 120,
    exhausted: true,
    petalGraceT: 0,
    iceGlazeT: 0,
    impulses: [],
    applyImpulse(vx, vy, vz, launchToAir = false) {
      this.impulses.push({ vx, vy, vz, launchToAir });
    },
  };

  const farPos = { x: 0, y: -9999, z: 0 };
  const resonance = new WorldResonance({
    terrain,
    shrines,
    wonders,
    updrafts,
    birdFlocks,
    echoButterfly,
    echoForge,
    farPos,
    effects,
    ...overrides,
  });

  return { terrain, shrines, wonders, updrafts, birdFlocks, echoButterfly, echoForge, effects, log, player, farPos, resonance };
}

describe('WorldResonance', () => {
  it('blends updraft columns and Wonder thermals in sampleUpdraft', () => {
    const { resonance, updrafts, wonders } = makeHarness();
    assert.equal(resonance.sampleUpdraft(0, 20, 0), 0);

    updrafts[0].active = true;
    updrafts[0].fixedStrength = 0.6;
    assert.equal(resonance.sampleUpdraft(0, 20, 0), 0.6);

    wonders[0].thermal = 0.92;
    assert.equal(resonance.sampleUpdraft(0, 20, 0), 0.92);
  });

  it('computes Resonance Chord tailwinds with AGL gating and gilded Wonder amplification', () => {
    const { terrain, shrines, wonders, resonance } = makeHarness();
    const out = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } };

    // Midpoint of chord 0-1 (Shrine 0 <-> Shrine 1, Wonder 'arch')
    const mx = (TOWER_DEFS[0].x + TOWER_DEFS[1].x) * 0.5;
    const mz = (TOWER_DEFS[0].z + TOWER_DEFS[1].z) * 0.5;
    const groundY = terrain.height(mx, mz);

    assert.equal(resonance.sampleTailwind(mx, groundY + 20, mz, out), 0);

    shrines[0].activated = true;
    shrines[1].activated = true;

    // Below AGL floor (< 4.5m) or above ceiling (> 95m) returns 0
    assert.equal(resonance.sampleTailwind(mx, groundY + 2, mz, out), 0);
    assert.equal(resonance.sampleTailwind(mx, groundY + 120, mz, out), 0);

    const standard = resonance.sampleTailwind(mx, groundY + 20, mz, out);
    assert.ok(standard > 0.95 && standard <= 1.0, `expected ~1.0 standard tailwind, got ${standard}`);
    assert.ok(Math.abs(Math.hypot(out.x, out.y) - 1) < 1e-6);

    wonders[0].discovered = true; // 'arch'
    const gilded = resonance.sampleTailwind(mx, groundY + 20, mz, out);
    assert.ok(gilded > 1.4, `expected ~1.45 gilded tailwind, got ${gilded}`);
  });

  it('awakens Centroid Nexuses, Grand Apex spire, and fires dt-driven delayed triad announcement', () => {
    const { shrines, updrafts, log, player, resonance } = makeHarness();
    const nwNexus = updrafts.find((u) => u.nexusTag === 'tri:nw');
    const grandApex = updrafts.find((u) => u.nexusTag === 'grand');

    // Close NW triangle [0, 1, 5]
    shrines[0].activated = true;
    shrines[1].activated = true;
    shrines[5].activated = true;
    resonance.syncNexuses(true);

    assert.equal(nwNexus.active, true);
    assert.equal(grandApex.active, false);
    assert.equal(log.filter((e) => e.type === 'burst').length, 1);
    assert.equal(log.filter((e) => e.type === 'triad').length, 0);

    // Delayed 0.95s triad chime advances even while non-interactive (shrine cinematic)
    resonance.step(0.5, 1.0, { player, interactive: false, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad').length, 0);

    resonance.step(0.5, 1.5, { player, interactive: false, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    const triads = log.filter((e) => e.type === 'triad');
    assert.equal(triads.length, 1);
    assert.deepEqual(triads[0].notes, [TOWER_NOTES[0], TOWER_NOTES[1], TOWER_NOTES[5]]);
    assert.equal(triads[0].subtle, false);

    // Activate all remaining shrines -> Grand Apex spire awakens
    shrines[2].activated = true;
    shrines[3].activated = true;
    shrines[4].activated = true;
    resonance.syncNexuses(true);
    assert.equal(grandApex.active, true);
  });

  it('chimes subtly on entering a closed Resonance Triangle with a 24s cooldown', () => {
    const { shrines, log, player, resonance } = makeHarness();
    shrines[0].activated = true;
    shrines[1].activated = true;
    shrines[5].activated = true;
    const nw = RESONANCE_TRIANGLES.find((t) => t.id === 'nw');

    player.pos = { x: nw.cx, y: 30, z: nw.cz };
    resonance.step(0.1, 10, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad' && e.subtle).length, 1);

    // Staying inside does not re-chime
    resonance.step(0.1, 11, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad' && e.subtle).length, 1);

    // Leaving and re-entering within 24s respects cooldown
    player.pos = { x: 250, y: 30, z: 250 };
    resonance.step(0.1, 15, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    player.pos = { x: nw.cx, y: 30, z: nw.cz };
    resonance.step(0.1, 20, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad' && e.subtle).length, 1);

    // Leaving and re-entering after 24s chimes again
    player.pos = { x: 250, y: 30, z: 250 };
    resonance.step(0.1, 30, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    player.pos = { x: nw.cx, y: 30, z: nw.cz };
    resonance.step(0.1, 35, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad' && e.subtle).length, 2);
  });

  it('blends Echo-Butterfly & crane slipstreams with 0.85s chime cooldown and routes Echo-Forge events', () => {
    const { birdFlocks, echoButterfly, echoForge, log, player, farPos, resonance } = makeHarness();

    birdFlocks.slip = 0.7;
    echoButterfly.slip = 0.2;
    resonance.step(0.1, 1, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(player.slipstream, 0.7);
    assert.deepEqual(log.find((e) => e.type === 'slipChime'), { type: 'slipChime', step: 0 });
    assert.equal(log.find((e) => e.type === 'burst').color, '#7fffe6');

    // Second step within 0.85s does not emit another chime
    resonance.step(0.3, 1.3, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'slipChime').length, 1);

    // Echo-Forge completion refills stamina, clears exhausted, applies impulses
    echoForge.nextEvent = {
      completed: true,
      reverse: true,
      burstPos: [1, 2, 3],
      turnaroundImpulse: [0, 8, 0],
      boostImpulse: [2, 0, -4],
    };
    resonance.step(0.6, 1.9, { player, interactive: true, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(player.stamina, player.staminaMax);
    assert.equal(player.exhausted, false);
    assert.equal(log.some((e) => e.type === 'courseDone'), true);
    assert.deepEqual(player.impulses, [
      { vx: 0, vy: 8, vz: 0, launchToAir: true },
      { vx: 2, vy: 0, vz: -4, launchToAir: false },
    ]);

    // Non-interactive passes farPos to echoForge and zeroes slipstream
    resonance.step(0.1, 2.0, { player, interactive: false, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(player.slipstream, 0);
    assert.equal(echoForge.calls.at(-1).playerPos, farPos);
  });

  it('routes Wonder events, suppresses them during introSwoop, and cleans up cleanly on reset()', () => {
    const { shrines, wonders, echoForge, log, player, resonance } = makeHarness();
    const rewardSetRef = resonance.wonderRewards;

    // Suppressed during introSwoop
    wonders[1].nextEvent = {
      wonderId: 'sakura',
      biomeIndex: 0,
      completed: true,
      blessing: 'petalGrace',
      impulse: [0, 6, 0],
      noteStep: 2,
      gust: 'bright',
      burstPos: [5, 10, 15],
    };
    resonance.step(0.1, 1, { player, interactive: true, introSwoop: true, lookDirX: 3, lookDirZ: 4 });
    assert.equal(resonance.wonderRewards.size, 0);
    assert.equal(wonders[1].lastCtx, null);

    // Fires when introSwoop ends and normalizes lookDirXZ
    resonance.step(0.1, 2, { player, interactive: true, introSwoop: false, lookDirX: 3, lookDirZ: 4 });
    assert.ok(Math.abs(wonders[1].lastCtx.lookDirX - 0.6) < 1e-6);
    assert.ok(Math.abs(wonders[1].lastCtx.lookDirZ - 0.8) < 1e-6);
    assert.equal(player.petalGraceT, 18);
    assert.equal(resonance.wonderRewards.has('sakura'), true);
    assert.deepEqual(player.impulses[0], { vx: 0, vy: 6, vz: 0, launchToAir: true });
    assert.equal(log.some((e) => e.type === 'wonderNote' && e.completed), true);

    // Queue a pending triad chime, then reset() -> cancels pending chime, clears rewards in place, resets echoForge
    shrines[0].activated = true;
    shrines[1].activated = true;
    shrines[5].activated = true;
    resonance.syncNexuses(true);
    log.length = 0;

    resonance.reset();
    assert.equal(resonance.wonderRewards, rewardSetRef, 'wonderRewards Set reference must remain stable for DevGame');
    assert.equal(resonance.wonderRewards.size, 0);
    assert.equal(echoForge.resetCount, 1);

    // Advancing past 0.95s after reset must NOT fire the cancelled pending triad chime
    resonance.step(1.5, 5, { player, interactive: false, introSwoop: false, lookDirX: 0, lookDirZ: -1 });
    assert.equal(log.filter((e) => e.type === 'triad').length, 0);
  });
});
