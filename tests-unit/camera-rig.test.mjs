import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WATER_LEVEL } from '../src/terrain.ts';
import { CameraRig } from '../src/camera-rig.ts';

function makeRig(opts = {}) {
  const terrain = opts.terrain ?? { height: () => 10 };
  const cam = {
    pos: { x: 0, y: 0, z: 0 },
    look: { x: 0, y: 0, z: 0 },
    fov: 62,
    fovUpdates: 0,
    setPosition(x, y, z) {
      this.pos.x = x;
      this.pos.y = y;
      this.pos.z = z;
    },
    lookAt(x, y, z) {
      this.look.x = x;
      this.look.y = y;
      this.look.z = z;
    },
    getFov() {
      return this.fov;
    },
    setFov(fov) {
      this.fov = fov;
      this.fovUpdates++;
    },
  };

  const events = [];
  let lastSpeedlines = 0;
  const effects = {
    setSpeedlines: (op) => {
      lastSpeedlines = op;
    },
    onFirstLook: () => events.push({ type: 'firstLook' }),
    onCinematicUpgrade: () => events.push({ type: 'upgrade' }),
    onCinematicUpdraft: (u) => events.push({ type: 'updraft', u }),
    onCinematicDone: () => events.push({ type: 'done' }),
  };

  const rig = new CameraRig({
    terrain,
    camera: cam,
    effects,
    random: () => 0.75,
  });

  const makeCtx = (overrides = {}) => ({
    state: 'play',
    lookX: 0,
    lookY: 0,
    activeMoveInput: false,
    ...overrides,
    player: {
      pos: { x: 0, y: 10, z: 0 },
      velY: 0,
      facing: 0,
      speedXZ: 0,
      gliding: false,
      diving: false,
      climbing: false,
      sprinting: false,
      ...(overrides.player ?? {}),
    },
    emphasis: {
      poiFocus: 0,
      poiFocusPos: null,
      momentFocus: 0,
      ...(overrides.emphasis ?? {}),
    },
  });

  return { rig, cam, events, getLastSpeedlines: () => lastSpeedlines, makeCtx };
}

describe('CameraRig', () => {
  it('clamps camera height above terrain and water floor on negative pitch', () => {
    const hillTerrain = { height: () => 25 };
    const { rig, cam, makeCtx } = makeRig({ terrain: hillTerrain });
    rig.snap(0, 10, 0, 0, -0.32);
    rig.update(1 / 60, makeCtx());
    assert.ok(cam.pos.y >= 25.8 - 1e-6, `expected y >= 25.8, got ${cam.pos.y}`);

    const deepWaterTerrain = { height: () => WATER_LEVEL - 10 };
    const sea = makeRig({ terrain: deepWaterTerrain });
    sea.rig.snap(0, WATER_LEVEL - 2, 0, 0, -0.32);
    sea.rig.update(1 / 60, sea.makeCtx({ player: { pos: { x: 0, y: WATER_LEVEL - 2, z: 0 } } }));
    assert.ok(sea.cam.pos.y >= WATER_LEVEL + 0.8 - 1e-6, `expected y >= water+0.8, got ${sea.cam.pos.y}`);
  });

  it('enforces Camera Sovereignty: manual look overrides Wonder Focus yaw pull and clamps pitch', () => {
    const { rig, events, makeCtx } = makeRig();
    rig.snap(0, 10, 0, 0, 0.2);

    const wonderEmphasis = {
      poiFocus: 0.9,
      poiFocusPos: { x: 40, y: 15, z: 0 },
      momentFocus: 0,
    };

    // Active manual look rotates yaw cleanly and does NOT get overridden by Wonder pull
    const yawBefore = rig.yaw;
    rig.update(0.1, makeCtx({ lookX: 100, lookY: 5000, emphasis: wonderEmphasis }));
    assert.ok(Math.abs(rig.yaw - (yawBefore - 100 * 0.0055)) < 1e-6);
    assert.equal(rig.pitch, 1.25);
    assert.equal(events.filter((e) => e.type === 'firstLook').length, 1);

    // After lookIdle > 0.45s without manual look, Wonder Focus gently guides yaw toward Wonder
    const yawIdleStart = rig.yaw;
    for (let i = 0; i < 40; i++) {
      rig.update(1 / 30, makeCtx({ emphasis: wonderEmphasis }));
    }
    assert.notEqual(rig.yaw, yawIdleStart);
  });

  it('accelerates Intro Swoop on active input and clears isIntroSwooping on completion', () => {
    const { rig, cam, makeCtx } = makeRig();
    rig.beginIntroSwoop({ x: 250, y: 125, z: 0 }, { x: 0, y: 10, z: 0 });
    assert.equal(rig.isIntroSwooping, true);

    // Passive 0.5s still swooping
    rig.update(0.5, makeCtx({ activeMoveInput: false }));
    assert.equal(rig.isIntroSwooping, true);
    assert.ok(cam.pos.x > 50, 'camera should still be partway from title orbit');

    // Active input accelerates swoop 2.6x and completes within ~0.65s more
    rig.update(0.7, makeCtx({ activeMoveInput: true }));
    assert.equal(rig.isIntroSwooping, false);
  });

  it('drives 3-phase Shrine Resonance cinematic events and gaze swing toward updraft', () => {
    const { rig, cam, events, makeCtx } = makeRig();
    rig.snap(0, 10, 0, 0, 0.25);
    const updraft = { x: 30, z: -20, base: 10, r: 5 };
    rig.startShrineCinematic(updraft);

    // Step to 0.6s -> Phase 1 upgrade fires, updraft not yet
    for (let i = 0; i < 6; i++) {
      rig.stepCinematic(0.1);
      rig.update(0.1, makeCtx({ state: 'cinematic' }));
    }
    assert.deepEqual(events.map((e) => e.type), ['upgrade']);

    // Step to 2.2s -> Phase 2 updraft fires and camera gaze swings toward updraft x > 5
    for (let i = 0; i < 16; i++) {
      rig.stepCinematic(0.1);
      rig.update(0.1, makeCtx({ state: 'cinematic' }));
    }
    assert.deepEqual(events.map((e) => e.type), ['upgrade', 'updraft']);
    assert.ok(cam.look.x > 5, `expected gaze swung toward updraft x=30, got ${cam.look.x}`);

    // Step past 4.4s -> Phase 3 completion fires
    for (let i = 0; i < 24; i++) {
      rig.stepCinematic(0.1);
      rig.update(0.1, makeCtx({ state: 'cinematic' }));
    }
    assert.deepEqual(events.map((e) => e.type), ['upgrade', 'updraft', 'done']);
  });

  it('computes dynamic FOV, resize portrait/landscape baseFov, speedlines, overrides, and reset hygiene', () => {
    const { rig, cam, getLastSpeedlines, makeCtx } = makeRig();

    assert.equal(rig.onResize(390, 844), 72);
    assert.equal(rig.baseFov, 72);
    assert.equal(rig.onResize(1280, 720), 62);
    assert.equal(rig.baseFov, 62);

    // Wonder Focus zooms FOV in; fast diving glide raises speedlines
    rig.snap(0, 10, 0, 0, 0.2);
    for (let i = 0; i < 60; i++) {
      rig.update(1 / 30, makeCtx({ emphasis: { poiFocus: 0.9, poiFocusPos: { x: 0, y: 12, z: -20 }, momentFocus: 0 } }));
    }
    assert.ok(cam.fov < 54, `expected zoomed-in FOV < 54, got ${cam.fov}`);

    rig.update(1 / 30, makeCtx({ player: { gliding: true, diving: true, speedXZ: 24, velY: -10 } }));
    assert.ok(getLastSpeedlines() > 0.7, `expected strong speedlines, got ${getLastSpeedlines()}`);

    // Non-play state clears speedlines
    rig.enterVista();
    rig.update(1 / 30, makeCtx({ state: 'vista' }));
    assert.equal(getLastSpeedlines(), 0);
    rig.exitVista();

    // Override takes immediate precedence and reset() clears override/shake/kick cleanly
    rig.setOverride([100, 50, -80], [0, 10, 0]);
    assert.deepEqual(rig.getOverridePos(), { x: 100, y: 50, z: -80 });
    rig.update(1 / 60, makeCtx());
    assert.deepEqual(cam.pos, { x: 100, y: 50, z: -80 });
    assert.deepEqual(cam.look, { x: 0, y: 10, z: 0 });

    rig.addFovKick(12);
    rig.addShake(0.4);
    rig.triggerVistaBreath();
    rig.reset(0);
    assert.equal(rig.getOverridePos(), null);
    assert.equal(rig.yaw, 0);
  });
});
