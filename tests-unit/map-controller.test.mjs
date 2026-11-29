import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MapController } from '../src/map-controller.ts';

function makeHarness() {
  let nowMs = 1000;
  let nextTimerId = 1;
  const scheduled = new Map();

  const timers = {
    now: () => nowMs,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      scheduled.set(id, { fn, at: nowMs + ms });
      return id;
    },
    clearTimeout(id) {
      scheduled.delete(id);
    },
  };

  function advanceTime(ms) {
    nowMs += ms;
    for (const [id, item] of [...scheduled.entries()]) {
      if (item.at <= nowMs) {
        scheduled.delete(id);
        item.fn();
      }
    }
  }

  let open = false;
  let zoom = 1;
  let targetZoom = 1;
  let centerX = 0;
  let centerZ = 0;
  let targetCenterX = 0;
  let targetCenterZ = 0;
  let revealRemaining = 2;

  const mapCalls = [];
  const map = {
    minZoom: 1,
    maxZoom: 4,
    regionalZoom: 2.6,
    getView: () => ({ zoom, centerX, centerZ }),
    getTargetView: () => ({ zoom: targetZoom, centerX: targetCenterX, centerZ: targetCenterZ }),
    isZoomed: () => targetZoom > 1.05,
    resetView(immediate = false) {
      mapCalls.push({ op: 'resetView', immediate });
      targetZoom = 1;
      targetCenterX = 0;
      targetCenterZ = 0;
      if (immediate) {
        zoom = 1;
        centerX = 0;
        centerZ = 0;
      }
    },
    zoomStepIn(x, z) {
      mapCalls.push({ op: 'zoomStepIn', x, z });
      targetZoom = targetZoom <= 1.05 ? 2.6 : Math.min(4, targetZoom * 1.45);
      zoom = targetZoom;
    },
    zoomStepOut() {
      mapCalls.push({ op: 'zoomStepOut' });
      targetZoom = targetZoom <= 2.0 ? 1 : targetZoom / 1.45;
      zoom = targetZoom;
    },
    toggleLocate(x, z) {
      mapCalls.push({ op: 'toggleLocate', x, z });
      targetZoom = targetZoom <= 1.05 ? 2.6 : 1;
      zoom = targetZoom;
    },
    panByCanvasDelta(dx, dy) {
      mapCalls.push({ op: 'pan', dx, dy });
    },
    zoomAroundClientPoint(cx, cy, nextZoom, immediate = false) {
      mapCalls.push({ op: 'zoomAround', cx, cy, nextZoom, immediate });
      targetZoom = Math.max(1, Math.min(4, nextZoom));
      if (immediate) zoom = targetZoom;
    },
    togglePinAtClient(cx, cy) {
      mapCalls.push({ op: 'togglePin', cx, cy });
      return { placed: true, count: 1 };
    },
    advance(dt) {
      mapCalls.push({ op: 'advance', dt });
      revealRemaining -= 1;
      return revealRemaining > 0;
    },
    finishReveals() {
      mapCalls.push({ op: 'finishReveals' });
      revealRemaining = 0;
    },
    stepView(dt) {
      mapCalls.push({ op: 'stepView', dt });
      zoom = targetZoom;
      centerX = targetCenterX;
      centerZ = targetCenterZ;
    },
  };

  const uiState = {
    zoomInDisabled: false,
    zoomOutDisabled: true,
    locateActive: false,
    panning: false,
    visible: false,
    openClass: false,
    stats: null,
  };
  const ui = {
    setControlsState(zi, zo, loc) {
      uiState.zoomInDisabled = zi;
      uiState.zoomOutDisabled = zo;
      uiState.locateActive = loc;
    },
    setStats(s) {
      uiState.stats = s;
    },
    setPanning(active) {
      uiState.panning = active;
    },
    showOverlay() {
      uiState.visible = true;
      uiState.openClass = true;
    },
    startCloseOverlay() {
      uiState.openClass = false;
    },
    hideOverlay() {
      uiState.visible = false;
    },
  };

  const events = [];
  const controller = new MapController({
    map,
    ui,
    timers,
    callbacks: {
      isOpen: () => open,
      getExplorerXZ: () => ({ x: 10, z: 70 }),
      getElapsed: () => 42,
      getStats: () => ({
        towersActivated: 2,
        towersTotal: 6,
        orbsCollected: 9,
        orbsTotal: 30,
        wondersDiscovered: 1,
        wondersTotal: 6,
        momentsCaptured: 1,
        momentsTotal: 6,
        trialsCompleted: 0,
        trialsTotal: 5,
      }),
      draw: (t) => events.push({ type: 'draw', t }),
      onOpen: () => {
        open = true;
        events.push({ type: 'open' });
      },
      onClose: () => {
        open = false;
        events.push({ type: 'close' });
      },
      onPinToggled: (placed) => events.push({ type: 'pin', placed }),
    },
  });

  return {
    controller,
    map,
    mapCalls,
    uiState,
    events,
    advanceTime,
    setZoom: (z) => { zoom = targetZoom = z; },
    getScheduledCount: () => scheduled.size,
  };
}

describe('MapController', () => {
  it('drops Origami Pin after 270ms single-tap and cancels single-tap on double-tap zoom', () => {
    const { controller, mapCalls, events, advanceTime } = makeHarness();
    controller.open(false);

    // Single tap -> delayed 270ms pin drop
    controller.handlePointerDown(1, 200, 150);
    advanceTime(40);
    controller.handlePointerEnd(1, 200, 150);
    assert.equal(events.filter((e) => e.type === 'pin').length, 0);

    advanceTime(270);
    assert.equal(events.filter((e) => e.type === 'pin').length, 1);
    assert.deepEqual(mapCalls.at(-1), { op: 'togglePin', cx: 200, cy: 150 });

    // Double-tap within 360ms & <36px cancels pending pin timer and zooms to regionalZoom
    advanceTime(500);
    mapCalls.length = 0;
    events.length = 0;

    controller.handlePointerDown(2, 120, 140);
    advanceTime(30);
    controller.handlePointerEnd(2, 120, 140);

    advanceTime(120);
    controller.handlePointerDown(3, 125, 142);
    advanceTime(30);
    controller.handlePointerEnd(3, 125, 142);

    advanceTime(400);
    assert.equal(events.filter((e) => e.type === 'pin').length, 0, 'double-tap must cancel single-tap pin');
    assert.equal(mapCalls.some((c) => c.op === 'zoomAround' && c.nextZoom === 2.6), true);

    // Double-tapping again while zoomed resets view
    advanceTime(500);
    mapCalls.length = 0;
    controller.handlePointerDown(4, 120, 140);
    advanceTime(20);
    controller.handlePointerEnd(4, 120, 140);
    advanceTime(100);
    controller.handlePointerDown(5, 120, 140);
    advanceTime(20);
    controller.handlePointerEnd(5, 120, 140);
    assert.equal(mapCalls.some((c) => c.op === 'resetView' && c.immediate === false), true);
  });

  it('right-click cancels pending tap and drops pin immediately; drag pans without dropping pin', () => {
    const { controller, mapCalls, events, uiState, advanceTime, setZoom } = makeHarness();
    controller.open(false);
    setZoom(2.6);

    // Drag > 8px pans canvas and suppresses tap pin drop
    controller.handlePointerDown(1, 100, 100);
    assert.equal(uiState.panning, true);
    controller.handlePointerMove(1, 140, 120);
    controller.handlePointerEnd(1, 140, 120);
    assert.equal(uiState.panning, false);
    advanceTime(400);
    assert.equal(mapCalls.some((c) => c.op === 'pan' && c.dx === 40 && c.dy === 20), true);
    assert.equal(events.filter((e) => e.type === 'pin').length, 0);

    // Pending single-tap followed by immediate right-click -> exactly 1 pin drop
    controller.handlePointerDown(2, 80, 80);
    advanceTime(20);
    controller.handlePointerEnd(2, 80, 80);
    controller.handleContextMenu(80, 80);
    advanceTime(400);
    assert.equal(events.filter((e) => e.type === 'pin').length, 1);
  });

  it('handles two-finger pinch-to-zoom + pan and never drops a pin when lifting fingers', () => {
    const { controller, mapCalls, events, uiState, advanceTime } = makeHarness();
    controller.open(false);

    controller.handlePointerDown(1, 100, 100);
    controller.handlePointerDown(2, 200, 100); // start dist = 100, mid = (150, 100)
    assert.equal(uiState.panning, true);

    // Spread fingers to dist = 200 (2x zoom) and shift midpoint by (+10, +5)
    controller.handlePointerMove(2, 320, 110); // mid = (210, 105), dist = hypot(220, 10)
    assert.equal(mapCalls.some((c) => c.op === 'pan'), true);
    const zoomCall = mapCalls.find((c) => c.op === 'zoomAround');
    assert.ok(zoomCall && zoomCall.immediate === true && zoomCall.nextZoom > 2.0);

    // Lift one finger then the other -> must NOT trigger single-tap pin drop
    controller.handlePointerEnd(2, 320, 110);
    advanceTime(30);
    controller.handlePointerEnd(1, 100, 100);
    assert.equal(uiState.panning, false);
    advanceTime(400);
    assert.equal(events.filter((e) => e.type === 'pin').length, 0);
  });

  it('syncs controls on wheel/buttons and cancels pending tap & hide timers cleanly on open/close', () => {
    const { controller, mapCalls, uiState, events, advanceTime, getScheduledCount } = makeHarness();
    controller.open(true);
    assert.equal(controller.isAnimating, true);
    assert.equal(uiState.visible, true);
    assert.equal(uiState.zoomOutDisabled, true);
    assert.equal(uiState.stats.towersActivated, 2);

    // Wheel zoom in + button controls update disabled/active states
    controller.handleWheel(150, 150, -120);
    assert.equal(uiState.zoomOutDisabled, false);
    assert.equal(uiState.locateActive, true);

    controller.zoomIn();
    controller.zoomOut();
    controller.toggleLocate();
    assert.equal(mapCalls.some((c) => c.op === 'zoomStepIn' && c.x === 10 && c.z === 70), true);
    assert.equal(mapCalls.some((c) => c.op === 'zoomStepOut'), true);
    assert.equal(mapCalls.some((c) => c.op === 'toggleLocate' && c.x === 10 && c.z === 70), true);

    // Unified step() advances reveal animation, view, controls, and draws
    controller.step(1 / 60, 50);
    assert.equal(controller.isAnimating, true);
    assert.equal(mapCalls.some((c) => c.op === 'advance'), true);
    assert.equal(mapCalls.some((c) => c.op === 'stepView'), true);

    // Tap then immediately close() before 270ms -> cancels pin timer, finishes reveals
    controller.handlePointerDown(9, 100, 100);
    advanceTime(20);
    controller.handlePointerEnd(9, 100, 100);
    controller.close();
    assert.equal(controller.isAnimating, false);
    assert.equal(mapCalls.some((c) => c.op === 'finishReveals'), true);
    assert.equal(uiState.openClass, false);
    assert.equal(uiState.visible, true);

    // Reopening before 250ms cancels hideTimer so overlay stays visible
    advanceTime(100);
    controller.open(false);
    advanceTime(300);
    assert.equal(uiState.visible, true);
    assert.equal(events.filter((e) => e.type === 'pin').length, 0, 'cancelled tap must never fire');

    // Final close hides overlay after 250ms with zero lingering timers
    controller.close();
    advanceTime(250);
    assert.equal(uiState.visible, false);
    assert.equal(getScheduledCount(), 0);
  });
});
