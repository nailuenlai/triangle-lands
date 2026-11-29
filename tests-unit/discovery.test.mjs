import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createIslandTerrain, TOWER_DEFS, WONDER_DEFS } from '../src/world-layout.ts';
import { BIOME_SEEDS } from '../src/biome-field.ts';
import {
  DiscoveryDirector,
  computeSpireShadowTip,
  hasTerrainLineOfSight,
  MOMENT_DEFS,
} from '../src/discovery.ts';

function makeHarness(overrides = {}) {
  const terrain = createIslandTerrain();
  const shrines = TOWER_DEFS.map((def, index) => ({
    index,
    def,
    base: terrain.height(def.x, def.z),
    activated: false,
    discovered: false,
  }));
  const wonders = WONDER_DEFS.map((def) => {
    const baseY = terrain.height(def.x, def.z);
    return {
      def,
      baseY,
      sightPos: { x: def.x, y: baseY + def.sightY, z: def.z },
      discovered: false,
    };
  });

  const log = [];
  let lastPoiVisual = { focus: 0, color: undefined };
  let lastDwell = { progress: 0, alignment: 1 };
  let sparkleCount = 0;

  const effects = {
    onRegionEntered: (biomeIndex, isFirst) => log.push({ type: 'region', biomeIndex, isFirst }),
    onShrineDiscovered: (shrineIndex, x, y, z) => log.push({ type: 'shrine', shrineIndex, x, y, z }),
    onWonderDiscovered: (wonderId, x, y, z) => log.push({ type: 'wonder', wonderId, x, y, z }),
    onMomentCaptured: (momentId, x, y, z) => log.push({ type: 'moment', momentId, x, y, z }),
    setPoiVisual: (focus, color) => {
      lastPoiVisual = { focus, color: color ?? lastPoiVisual.color };
    },
    setMomentDwell: (progress, alignment) => {
      lastDwell = { progress, alignment };
    },
    spawnSparkle: () => {
      sparkleCount++;
    },
  };

  // Default projection: everything visible dead-center inside NDC frustum
  const projectToNdc = overrides.projectToNdc ?? (() => ({ x: 0, y: 0, z: 0.5 }));

  const director = new DiscoveryDirector({
    terrain,
    shrines,
    wonders,
    projectToNdc,
    effects,
    random: () => 0.5,
    ...overrides,
  });

  return {
    terrain,
    shrines,
    wonders,
    log,
    director,
    getLastPoiVisual: () => lastPoiVisual,
    getLastDwell: () => lastDwell,
    getSparkleCount: () => sparkleCount,
  };
}

describe('DiscoveryDirector', () => {
  it('enforces introSwoop gating, 0.25s throttling, terrain LOS occlusion, and Shrine plume fallback', () => {
    // Custom flat terrain with a tall wall at z = -50 blocking low altar sightline but not high plume
    const wallTerrain = {
      height(_x, z) {
        return Math.abs(z + 50) < 4 ? 14 : 5;
      },
    };
    const shrine = {
      index: 0,
      def: { x: 0, z: -95 },
      base: 5,
      activated: false,
      discovered: false,
    };
    const { director, log } = makeHarness({
      terrain: wallTerrain,
      shrines: [shrine],
      wonders: [],
    });

    const cam = { x: 0, y: 10, z: 0 };
    const player = { x: 0, y: 8, z: 0 };

    // Altar at y=8.6 is blocked by z=-50 wall (h=14), while plume at y=21 is above wall
    assert.equal(hasTerrainLineOfSight(wallTerrain, cam, 0, 8.6, -95), false);
    assert.equal(hasTerrainLineOfSight(wallTerrain, cam, 0, 21.0, -95), true);

    // Suppressed during introSwoop even when forced
    director.checkSightlines(0.3, { state: 'play', introSwoop: true, cameraPos: cam, playerPos: player }, true);
    assert.equal(shrine.discovered, false);

    // Unactivated shrine discovered via plume sightline when introSwoop ends
    director.checkSightlines(0.3, { state: 'play', introSwoop: false, cameraPos: cam, playerPos: player }, false);
    assert.equal(shrine.discovered, true);
    assert.equal(log.filter((e) => e.type === 'shrine').length, 1);
    assert.equal(log[0].y, 21.0);

    // Shrine discovery must NEVER trigger Wonder Focus
    const em = director.getCameraEmphasis();
    assert.equal(em.poiKind, 'none');
    assert.equal(em.poiFocus, 0);

    // Reset shrine as activated -> plume fallback disabled, so wall blocks discovery
    shrine.discovered = false;
    shrine.activated = true;
    // Also verify 0.25s throttle blocks immediate non-forced check
    director.checkSightlines(0.05, { state: 'play', introSwoop: false, cameraPos: cam, playerPos: player }, false);
    assert.equal(shrine.discovered, false);
    // Forced check still blocked because shrine is activated (no plume) and wall blocks altar
    director.checkSightlines(0.05, { state: 'play', introSwoop: false, cameraPos: cam, playerPos: player }, true);
    assert.equal(shrine.discovered, false);
  });

  it('triggers a single ~4s Wonder Focus pulse on first sight in play and never repeats on revisit', () => {
    const { director, wonders, log, getLastPoiVisual } = makeHarness();
    const sakura = wonders.find((w) => w.def.id === 'sakura');
    // Only project sakura inside NDC; everything else outside frustum
    const solo = makeHarness({
      projectToNdc: (x, _y, z) =>
        Math.hypot(x - sakura.def.x, z - sakura.def.z) < 2 ? { x: 0, y: 0, z: 0.5 } : { x: 2, y: 2, z: 0.5 },
    });
    const target = solo.wonders.find((w) => w.def.id === 'sakura');
    const playerPos = { x: target.def.x, y: target.baseY + 2, z: target.def.z + 24 };
    const cameraPos = { x: playerPos.x, y: playerPos.y + 4, z: playerPos.z + 8 };

    solo.director.checkSightlines(0.3, { state: 'play', introSwoop: false, cameraPos, playerPos }, true);
    assert.equal(target.discovered, true);
    assert.equal(solo.log.filter((e) => e.type === 'wonder').length, 1);

    const stepCtx = {
      state: 'play',
      introSwoop: false,
      playerPos,
      playerSpeedXZ: 0,
      lookDir: { x: 0, y: 0, z: -1 },
      sunDir: { x: 0.4, y: 0.6, z: 0.3 },
      moonDir: { x: -0.4, y: -0.6, z: -0.3 },
      timeOfDay: 0.39,
      nightFactor: 0,
      sunsetFactor: 0,
    };

    // Step 2.0s to peak of ~4.0s pulse
    for (let i = 0; i < 120; i++) solo.director.step(1 / 60, i / 60, stepCtx);
    const peak = solo.director.getCameraEmphasis();
    assert.equal(peak.poiKind, 'wonder');
    assert.ok(peak.poiFocus > 0.75, `expected peak focus > 0.75, got ${peak.poiFocus}`);
    assert.ok(peak.poiFocusPos !== null);
    assert.ok(solo.getLastPoiVisual().focus > 0.75);
    assert.ok(solo.getSparkleCount() > 0, 'expected ambient Wonder shimmer sparkles nearby');

    // Step another 4.0s -> settles cleanly to 0
    for (let i = 0; i < 240; i++) solo.director.step(1 / 60, 2 + i / 60, stepCtx);
    const after = solo.director.getCameraEmphasis();
    assert.equal(after.poiKind, 'none');
    assert.equal(after.poiFocus, 0);
    assert.equal(after.poiFocusPos, null);

    // Re-running sightlines never re-triggers the pulse
    solo.director.checkSightlines(0.3, { state: 'play', introSwoop: false, cameraPos, playerPos }, true);
    for (let i = 0; i < 60; i++) solo.director.step(1 / 60, 6 + i / 60, stepCtx);
    assert.equal(solo.director.getCameraEmphasis().poiFocus, 0);

    // Unused variable silence
    assert.ok(director && log && getLastPoiVisual);
  });

  it('captures the Ice Spire Sundial Temporal Moment after 2.2s calm dwell and decays when moving fast', () => {
    const { terrain, director, log, getSparkleCount } = makeHarness();
    const lowSun = { x: 0.7, y: 0.1, z: 0.7 };
    assert.equal(computeSpireShadowTip(terrain, lowSun), null);

    const morningSun = { x: 0.48, y: 0.58, z: 0.36 };
    const afternoonSun = { x: -0.65, y: 0.35, z: -0.25 };
    const tipMorning = computeSpireShadowTip(terrain, morningSun);
    const tipAfternoon = computeSpireShadowTip(terrain, afternoonSun);
    assert.ok(tipMorning && tipAfternoon);
    assert.ok(Math.hypot(tipMorning.x - tipAfternoon.x, tipMorning.z - tipAfternoon.z) > 10);

    const iceSpire = WONDER_DEFS.find((w) => w.id === 'ice_spire');
    const dx = iceSpire.x - tipMorning.x;
    const dz = iceSpire.z - tipMorning.z;
    const len = Math.hypot(dx, dz);
    const lookAtSpire = { x: dx / len, y: 0.25, z: dz / len };

    const baseCtx = {
      state: 'play',
      introSwoop: false,
      playerPos: { x: tipMorning.x, y: tipMorning.y, z: tipMorning.z },
      playerSpeedXZ: 0,
      lookDir: lookAtSpire,
      sunDir: morningSun,
      moonDir: { x: 0, y: -1, z: 0 },
      timeOfDay: 0.39,
      nightFactor: 0,
      sunsetFactor: 0,
    };

    // Dwell 1.5s calmly (not yet captured), then sprint 1.0s (decays dwell)
    for (let i = 0; i < 90; i++) director.step(1 / 60, i / 60, baseCtx);
    assert.equal(director.capturedMoments.has('sundial'), false);
    assert.ok(director.getCameraEmphasis().momentFocus > 0.4);
    assert.ok(getSparkleCount() > 0, 'expected sundial shadow tip shimmer');

    for (let i = 0; i < 60; i++) director.step(1 / 60, 1.5 + i / 60, { ...baseCtx, playerSpeedXZ: 10 });
    assert.equal(director.capturedMoments.has('sundial'), false);

    // Dwell calmly for 2.3s -> captures 'sundial'
    for (let i = 0; i < 140; i++) director.step(1 / 60, 3 + i / 60, baseCtx);
    assert.equal(director.capturedMoments.has('sundial'), true);
    assert.equal(log.filter((e) => e.type === 'moment' && e.momentId === 'sundial').length, 1);
    assert.equal(MOMENT_DEFS.length, 6);
  });

  it('tracks Region entry with 0.75s hysteresis and 28s re-entry cooldown', () => {
    const { director, log } = makeHarness();
    director.reset(0); // Start in meadow (0)
    const snowSeed = BIOME_SEEDS[5];
    const meadowSeed = BIOME_SEEDS[0];

    const makeCtx = (seed) => ({
      state: 'play',
      introSwoop: false,
      playerPos: { x: seed.cx, y: 20, z: seed.cz },
      playerSpeedXZ: 8,
      lookDir: { x: 0, y: 0, z: -1 },
      sunDir: { x: 0.4, y: 0.6, z: 0.3 },
      moonDir: { x: 0, y: -1, z: 0 },
      timeOfDay: 0.39,
      nightFactor: 0,
      sunsetFactor: 0,
    });

    // Frame 1 latches pendingBiome=5; 0.5s later (< 0.75s hysteresis) still does not switch
    director.step(0.016, 0.5, makeCtx(snowSeed));
    director.step(0.5, 1.0, makeCtx(snowSeed));
    assert.equal(director.currentBiome, 0);
    assert.equal(director.visitedBiomes.has(5), false);

    // Another 0.3s completes 0.75s hysteresis -> first-time entry
    director.step(0.3, 1.3, makeCtx(snowSeed));
    assert.equal(director.currentBiome, 5);
    assert.equal(director.visitedBiomes.has(5), true);
    assert.deepEqual(log.at(-1), { type: 'region', biomeIndex: 5, isFirst: true });

    // Return to meadow (already visited at reset, lastShown unset -> triggers non-first chime)
    director.step(0.016, 1.6, makeCtx(meadowSeed));
    director.step(0.4, 2.0, makeCtx(meadowSeed));
    director.step(0.4, 2.4, makeCtx(meadowSeed));
    assert.equal(director.currentBiome, 0);
    assert.deepEqual(log.at(-1), { type: 'region', biomeIndex: 0, isFirst: false });

    // Re-enter snow within 28s -> updates currentBiome silently without chime
    const countBefore = log.length;
    director.step(0.016, 4.6, makeCtx(snowSeed));
    director.step(0.4, 5.0, makeCtx(snowSeed));
    director.step(0.4, 5.4, makeCtx(snowSeed));
    assert.equal(director.currentBiome, 5);
    assert.equal(log.length, countBefore);

    // Return to meadow, then re-enter snow after > 28s -> chimes non-first
    director.step(0.016, 34.0, makeCtx(meadowSeed));
    director.step(0.8, 35.0, makeCtx(meadowSeed));
    director.step(0.016, 35.5, makeCtx(snowSeed));
    director.step(0.4, 36.0, makeCtx(snowSeed));
    director.step(0.4, 36.4, makeCtx(snowSeed));
    assert.deepEqual(log.at(-1), { type: 'region', biomeIndex: 5, isFirst: false });
  });

  it('suspendFocus() silences active focus and reset() preserves Set references while hydrating cleanly', () => {
    const { director, wonders, getLastPoiVisual, getLastDwell } = makeHarness();
    const visitedRef = director.visitedBiomes;
    const momentsRef = director.capturedMoments;

    const sakura = wonders.find((w) => w.def.id === 'sakura');
    const playerPos = { x: sakura.def.x, y: sakura.baseY + 2, z: sakura.def.z + 20 };
    director.checkSightlines(
      0.3,
      { state: 'play', introSwoop: false, cameraPos: { x: playerPos.x, y: playerPos.y + 3, z: playerPos.z + 6 }, playerPos },
      true,
    );
    director.step(0.5, 1.0, {
      state: 'play',
      introSwoop: false,
      playerPos,
      playerSpeedXZ: 0,
      lookDir: { x: 0, y: 0, z: -1 },
      sunDir: { x: 0.4, y: 0.6, z: 0.3 },
      moonDir: { x: 0, y: -1, z: 0 },
      timeOfDay: 0.39,
      nightFactor: 0,
      sunsetFactor: 0,
    });
    assert.ok(director.getCameraEmphasis().poiFocus > 0.1);

    // suspendFocus immediately clears focus visuals and emphasis
    director.suspendFocus();
    assert.equal(director.getCameraEmphasis().poiFocus, 0);
    assert.equal(director.getCameraEmphasis().poiKind, 'none');
    assert.equal(getLastPoiVisual().focus, 0);
    assert.equal(getLastDwell().progress, 0);

    // reset preserves Set refs, clamps invalid biome indices, hydrates valid saved progress
    director.reset(2, { visitedBiomes: [0, 4, 99, -1], moments: ['aurora'] });
    assert.equal(director.visitedBiomes, visitedRef);
    assert.equal(director.capturedMoments, momentsRef);
    assert.equal(director.currentBiome, 2);
    assert.deepEqual([...director.visitedBiomes].sort(), [0, 2, 4]);
    assert.deepEqual([...director.capturedMoments], ['aurora']);
  });
});
