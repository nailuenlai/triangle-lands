import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPASS_SPAN,
  wrapAngle,
  bearingTo,
  projectCompassMarker,
  shrineMarkerAlpha,
  trialMarkerAlpha,
  pinMarkerAlpha,
} from '../src/compass.ts';
import {
  computeOrbRingLitCount,
  computeStaminaRadius,
  computeActionControlState,
  stepTrialUrgency,
} from '../src/hud.ts';

test('wrapAngle and bearingTo follow world-space cardinal convention (North=-Z, East=+X)', () => {
  assert.ok(Math.abs(wrapAngle(0)) < 1e-12);
  assert.ok(Math.abs(wrapAngle(Math.PI * 2)) < 1e-12);
  assert.ok(Math.abs(wrapAngle(Math.PI * 1.5) - (-Math.PI / 2)) < 1e-12);
  assert.ok(Math.abs(wrapAngle(-Math.PI * 1.5) - (Math.PI / 2)) < 1e-12);

  // North (-Z) = 0, East (+X) = +pi/2, West (-X) = -pi/2, South (+Z) = ±pi
  assert.ok(Math.abs(bearingTo(0, 0, 0, -50)) < 1e-12);
  assert.ok(Math.abs(bearingTo(0, 0, 50, 0) - Math.PI / 2) < 1e-12);
  assert.ok(Math.abs(bearingTo(0, 0, -50, 0) - (-Math.PI / 2)) < 1e-12);
  assert.ok(Math.abs(Math.abs(bearingTo(0, 0, 0, 50)) - Math.PI) < 1e-12);
});

test('projectCompassMarker centers aligned targets and fades with cubic edge falloff', () => {
  const center = projectCompassMarker(0, 0, 0.9);
  assert.equal(center.visible, true);
  assert.ok(Math.abs(center.leftPct - 50) < 1e-12);
  assert.ok(Math.abs(center.opacity - 0.9) < 1e-12);

  // Half-span to the right => leftPct = 75%, opacity = base * (1 - 0.5^3) = base * 0.875
  const halfRight = projectCompassMarker(COMPASS_SPAN * 0.5, 0, 0.8);
  assert.equal(halfRight.visible, true);
  assert.ok(Math.abs(halfRight.leftPct - 75) < 1e-9);
  assert.ok(Math.abs(halfRight.opacity - 0.8 * 0.875) < 1e-9);

  // Beyond ±span => hidden with opacity 0
  const outside = projectCompassMarker(COMPASS_SPAN + 0.05, 0, 1);
  assert.equal(outside.visible, false);
  assert.equal(outside.opacity, 0);

  // Sub-threshold baseAlpha <= 0.01 => hidden even when centered
  const dim = projectCompassMarker(0, 0, 0.01);
  assert.equal(dim.visible, false);
  assert.equal(dim.opacity, 0);
});

test('shrine, trial, and pin marker alpha curves match distance & discovery gates', () => {
  // Shrine: hidden until discovered, full alpha unactivated, proximity-faded once activated
  assert.equal(shrineMarkerAlpha(false, false, 10), 0);
  assert.equal(shrineMarkerAlpha(true, false, 300), 1);
  assert.ok(Math.abs(shrineMarkerAlpha(true, true, 50) - 0.55) < 1e-9);
  assert.equal(shrineMarkerAlpha(true, true, 220), 0);
  const midShrine = shrineMarkerAlpha(true, true, 145);
  assert.ok(midShrine > 0.2 && midShrine < 0.35);

  // Wind Trial: hidden when completed or undiscovered, proximity-faded when discovered & unfinished
  assert.equal(trialMarkerAlpha(false, false, 40), 0);
  assert.equal(trialMarkerAlpha(true, true, 40), 0);
  assert.ok(Math.abs(trialMarkerAlpha(true, false, 80) - 0.9) < 1e-9);
  assert.equal(trialMarkerAlpha(true, false, 280), 0);

  // Origami Pin: dims near destination (< 6m), bright beyond 6m
  assert.equal(pinMarkerAlpha(3), 0.25);
  assert.equal(pinMarkerAlpha(6), 0.96);
  assert.equal(pinMarkerAlpha(120), 0.96);
});

test('WordlessHud pure helpers: orb ring count, stamina radius, contextual buttons & cues', () => {
  assert.equal(computeOrbRingLitCount(0), 0);
  assert.equal(computeOrbRingLitCount(3), 3);
  assert.equal(computeOrbRingLitCount(5), 0);
  assert.equal(computeOrbRingLitCount(5, true), 5);

  assert.equal(computeStaminaRadius(100), 15);
  assert.ok(Math.abs(computeStaminaRadius(200) - 22) < 1e-9);
  assert.equal(computeStaminaRadius(500), 29); // clamped at +14

  const base = {
    playing: true,
    mode: 'ground',
    stalled: false,
    airHeight: 0,
    velY: 0,
    exhausted: false,
    climbing: false,
    gliding: false,
    inUpdraft: false,
    glideTipShown: false,
    updraftTipShown: false,
  };

  // High fall in air before glide tip: morph jump -> glide, ready pulse, show glide silhouette cue
  const highFall = computeActionControlState({ ...base, mode: 'air', airHeight: 8, velY: -5 });
  assert.equal(highFall.showJump, false);
  assert.equal(highFall.showGlide, true);
  assert.equal(highFall.glideReady, true);
  assert.equal(highFall.showGlideCue, true);
  assert.equal(highFall.showUpdraftCue, false);

  // Once glide tip is shown, cue suppresses while button morph stays active
  const highFallAfterTip = computeActionControlState({
    ...base,
    mode: 'air',
    airHeight: 8,
    velY: -5,
    glideTipShown: true,
    inUpdraft: true,
  });
  assert.equal(highFallAfterTip.showGlideCue, false);
  assert.equal(highFallAfterTip.showUpdraftCue, true);

  // Climbing morphs jump -> leap; gliding morphs sprint -> dive
  const climb = computeActionControlState({ ...base, climbing: true });
  assert.equal(climb.showJump, false);
  assert.equal(climb.showLeap, true);

  const glide = computeActionControlState({ ...base, gliding: true, inUpdraft: true });
  assert.equal(glide.showSprint, false);
  assert.equal(glide.showDive, true);
  assert.equal(glide.showUpdraftCue, false);

  // Non-play states hide cues and restore default icons
  const paused = computeActionControlState({ ...base, playing: false, mode: 'air', airHeight: 12, velY: -6 });
  assert.equal(paused.showJump, true);
  assert.equal(paused.showGlide, false);
  assert.equal(paused.showGlideCue, false);
});

test('stepTrialUrgency paces normal (<2.2s) and fast (<1.1s) urgent audio ticks', () => {
  // Calm timer (>2.2s): not urgent, resets accumulator
  const calm = stepTrialUrgency(true, 4.0, 0.3, 0.1);
  assert.equal(calm.urgent, false);
  assert.equal(calm.emitTick, false);
  assert.equal(calm.nextAcc, 0);

  // Urgent (<2.2s, >=1.1s): ticks every 0.52s with fast=false
  const u1 = stepTrialUrgency(true, 1.8, 0, 0.3);
  assert.equal(u1.urgent, true);
  assert.equal(u1.emitTick, false);
  assert.ok(Math.abs(u1.nextAcc - 0.3) < 1e-9);

  const u2 = stepTrialUrgency(true, 1.5, u1.nextAcc, 0.25);
  assert.equal(u2.urgent, true);
  assert.equal(u2.emitTick, true);
  assert.equal(u2.fast, false);
  assert.equal(u2.nextAcc, 0);

  // Final sprint (<1.1s): ticks every 0.34s with fast=true
  const f1 = stepTrialUrgency(true, 0.9, 0.2, 0.15);
  assert.equal(f1.urgent, true);
  assert.equal(f1.emitTick, true);
  assert.equal(f1.fast, true);
  assert.equal(f1.nextAcc, 0);

  // Hidden trial suppresses audio tick and resets accumulator
  const hidden = stepTrialUrgency(false, 0.8, 0.3, 0.1);
  assert.equal(hidden.urgent, true);
  assert.equal(hidden.emitTick, false);
  assert.equal(hidden.nextAcc, 0);
});
