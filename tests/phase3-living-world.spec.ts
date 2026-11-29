import { test, expect, type Page } from '@playwright/test';

async function startGame(page: Page) {
  await page.route('**fonts.googleapis.com**', (route) => route.abort());
  await page.route('**fonts.gstatic.com**', (route) => route.abort());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#btn-start');
  await page.waitForFunction(() => Boolean(window.__game), null, {
    polling: 100,
    timeout: 45_000,
  });
  await page.locator('#btn-start').dispatchEvent('click');
  await expect(page.locator('#hud')).toBeVisible({ timeout: 15_000 });
}

test.describe('Phase 3: Living Temperamental Wonders, Origami Map Pins, Echo-Butterfly & Echo-Forge', () => {
  test.setTimeout(90_000);

  test('all 6 Wonders respond to player temperament with wordless near-field interactions and blessings', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;
      const findW = (id: string) => g.wonders.find((w) => w.def.id === id)!;

      // 1. Spirit Tree: sprinting startles lanterns; calm presence coaxes Spore Thermal
      const tree = findW('spirittree');
      g.snapAt(tree.def.x + 10, tree.def.z + 10, 0, 0.2, 0.39);
      g.player.sprinting = true;
      g.player.vel.set(0, 0, -11);
      g.stepSystems(3, 1 / 60);
      const treeStartled = tree.getInteractionState().startled;
      // Wait for startle recovery, then stand calmly looking away to build trust
      g.player.sprinting = false;
      g.player.vel.set(0, 0, 0);
      g.setYaw(Math.PI);
      g.stepSystems(320, 1 / 60);
      const treeStateAfter = tree.getInteractionState();
      const treeThermal = g.world.updraft(tree.def.x, tree.baseY + 10, tree.def.z);

      // 2. Ancient Bones: reckless sprint at skull pushes back; threading 5 ribs completes organ
      const bones = findW('bones');
      g.snapAt(bones.def.x + 0.4, bones.def.z - 12.2, 0, 0.2, 0.39);
      g.player.sprinting = true;
      g.player.vel.set(0, 0, -12);
      g.stepSystems(2, 1 / 60);
      const skullPushVz = g.player.vel.z;
      g.player.sprinting = false;
      g.player.vel.set(0, 0, 0);
      for (let i = 0; i < 6; i++) {
        const node = bones.getInteractionState().activeNodePos;
        if (!node) break;
        g.player.pos.set(node[0], node[1], node[2]);
        g.stepSystems(2, 1 / 60);
      }
      const bonesAwakened = bones.getInteractionState().awakened;

      // 3. Ancient Sakura: tagging 3 petal-wisp hideouts grants 18s Petal Grace
      const sakura = findW('sakura');
      for (let i = 0; i < 3; i++) {
        const node = sakura.getInteractionState().activeNodePos!;
        g.player.pos.set(node[0], node[1], node[2]);
        g.stepSystems(40, 1 / 60); // advance past 0.55s tag cooldown
      }
      const petalGraceT = g.player.petalGraceT;

      // 4. Ice Spire: matching 3 harmonic crystal nodes grants 18s Ice Glaze
      const spire = findW('ice_spire');
      for (let i = 0; i < 3; i++) {
        const node = spire.getInteractionState().activeNodePos!;
        g.player.pos.set(node[0], node[1], node[2]);
        g.stepSystems(35, 1 / 60);
      }
      const iceGlazeT = g.player.iceGlazeT;

      // 5. Natural Arch: gliding under the span triggers slipstream surge
      const arch = findW('arch');
      g.player.mode = 'glide';
      g.player.pos.set(arch.def.x, arch.baseY + 8, arch.def.z);
      g.player.vel.set(0, -1, -10);
      g.stepSystems(2, 1 / 60);
      const archSurgeVy = g.player.vel.y;

      // 6. Sunken Gate: swimming makes capstone rise shyly; gliding through portal heart launches upward
      const gate = findW('gate');
      g.player.mode = 'swim';
      g.player.pos.set(gate.def.x, gate.baseY, gate.def.z + 7);
      g.stepSystems(35, 1 / 60);
      const gateShyWhenSwimming = gate.getInteractionState().startled;
      g.player.mode = 'glide';
      g.player.pos.set(gate.def.x, gate.baseY + 6.5, gate.def.z);
      g.player.vel.set(0, -1, -10);
      g.stepSystems(2, 1 / 60);
      const gateLaunchVy = g.player.vel.y;

      return {
        treeStartled,
        treeAwakened: treeStateAfter.awakened,
        treeThermal,
        skullPushVz,
        bonesAwakened,
        petalGraceT,
        iceGlazeT,
        archSurgeVy,
        gateShyWhenSwimming,
        gateLaunchVy,
        rewards: [...g.wonderRewards].sort(),
      };
    });

    expect(report.treeStartled).toBe(true);
    expect(report.treeAwakened).toBe(true);
    expect(report.treeThermal).toBeGreaterThan(0.8);
    expect(report.skullPushVz).toBeGreaterThan(0);
    expect(report.bonesAwakened).toBe(true);
    expect(report.petalGraceT).toBeGreaterThan(15);
    expect(report.iceGlazeT).toBeGreaterThan(15);
    expect(report.archSurgeVy).toBeGreaterThan(5);
    expect(report.gateShyWhenSwimming).toBe(true);
    expect(report.gateLaunchVy).toBeGreaterThan(10);
    expect(report.rewards).toEqual(['arch', 'bones', 'gate', 'ice_spire', 'sakura', 'spirittree']);
    expect(errors).toEqual([]);
  });

  test('parchment map supports up to 3 vermilion Origami Pins with FIFO cap, toggle removal, and compass projection', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;
      g.snapAt(0, 60, 0, 0.2, 0.39); // Facing North (-Z)
      g.gameMap.clearPins();

      // Place 3 pins to form a survey triangle north of player
      const p1 = g.gameMap.togglePinAtWorld(0, -40);
      const p2 = g.gameMap.togglePinAtWorld(-75, -10);
      const p3 = g.gameMap.togglePinAtWorld(75, -10);
      // 4th pin FIFO-replaces oldest (0, -40), keeping max 3
      const p4 = g.gameMap.togglePinAtWorld(0, -110);
      const after4 = g.gameMap.getPins().map((p) => [Math.round(p.x), Math.round(p.z)]);

      // Render map with 3-pin survey triangle + centroid crosshair
      g.openMap(false);
      g.stepSystems(3, 1 / 60);
      g.closeMap();

      // Check compass .c-pin visibility when facing North toward (0, -110)
      g.stepSystems(2, 1 / 60);
      const pinEls = [...document.querySelectorAll<HTMLElement>('#compass-strip .c-pin')];
      const visibleCompassPins = pinEls.filter((el) => parseFloat(el.style.opacity || '0') > 0.5).length;

      // Tapping near an existing pin lifts/removes it
      const lifted = g.gameMap.togglePinAtWorld(2, -108);

      return {
        p1,
        p2,
        p3,
        p4,
        after4,
        pinElCount: pinEls.length,
        visibleCompassPins,
        lifted,
      };
    });

    expect(report.p1).toEqual({ placed: true, count: 1 });
    expect(report.p3).toEqual({ placed: true, count: 3 });
    expect(report.p4).toEqual({ placed: true, count: 3 });
    expect(report.after4).toEqual([[-75, -10], [75, -10], [0, -110]]);
    expect(report.pinElCount).toBe(3);
    expect(report.visibleCompassPins).toBeGreaterThanOrEqual(1);
    expect(report.lifted).toEqual({ placed: false, count: 2 });
    expect(errors).toEqual([]);
  });

  test('BirdFlocks crane slipstreams, Echo-Butterfly recording/drafting, and Echo-Forge self-forged reverse gates work end-to-end', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;

      // 1. BirdFlocks Crane slipstream drafting
      const birdPos = g.birdFlocks.getBirdPos(6); // Karst white crane
      g.snapAt(birdPos.x, birdPos.z, 0, 0.2, 0.39);
      g.player.pos.set(birdPos.x, birdPos.y, birdPos.z);
      g.player.mode = 'glide';
      g.player.vel.set(0, -1, -12);
      g.stepSystems(2, 1 / 60);
      const craneSlipstream = g.player.slipstream;

      // 2. Echo-Butterfly drafting + cross-session glide recording
      const bfPos = g.echoButterfly.pos.clone();
      g.player.pos.set(bfPos.x, bfPos.y, bfPos.z);
      g.player.mode = 'glide';
      g.stepSystems(2, 1 / 60);
      const butterflySlipstream = g.player.slipstream;

      // Record a sustained 3.5s custom glide (> 24m) and land to persist
      g.snapAt(0, 40, 0, 0.2, 0.39);
      g.player.pos.y = g.terrain.height(0, 40) + 45;
      g.player.mode = 'glide';
      g.player.vel.set(0, -1.2, -13);
      g.sim(180, 0, 1, -1, false);
      g.player.mode = 'ground';
      g.stepSystems(2, 1 / 60);
      const recordedDist = g.echoButterfly.getRecordedDistance();

      // 3. Echo-Forge self-forged 5-gate reverse course
      g.echoForge.reset();
      const a = g.echoForge.anchor;
      g.snapAt(a.x, a.z, 0, 0.2, 0.39);
      g.player.pos.set(a.x, a.y + 4, a.z);
      g.player.mode = 'glide';
      g.player.vel.set(0, -0.5, -14);
      g.stepSystems(2, 1 / 60);
      const phaseAfterIgnite = g.echoForge.phase;

      // Glide outward ~4.8s to forge all 5 amber gates & trigger turnaround
      for (let i = 0; i < 310 && g.echoForge.phase === 'forging'; i++) {
        g.player.mode = 'glide';
        g.player.pos.z -= 0.22;
        g.player.pos.y = Math.max(g.player.pos.y, g.terrain.height(g.player.pos.x, g.player.pos.z) + 12);
        g.stepSystems(1, 1 / 60);
      }
      const phaseAfterForge = g.echoForge.phase;
      const forgedGateCoords = g.echoForge.getGatePositions();

      // Thread back through forged gates in reverse order (4 -> 0)
      for (let idx = forgedGateCoords.length - 1; idx >= 0; idx--) {
        const [gx, gy, gz] = forgedGateCoords[idx];
        g.player.pos.set(gx, gy, gz);
        g.player.mode = 'glide';
        g.stepSystems(2, 1 / 60);
      }

      return {
        craneSlipstream,
        butterflySlipstream,
        recordedDist,
        phaseAfterIgnite,
        phaseAfterForge,
        forgedGateCount: forgedGateCoords.length,
        forgeCompletedCount: g.echoForge.completedCount,
        forgePhaseEnd: g.echoForge.phase,
      };
    });

    expect(report.craneSlipstream).toBeGreaterThan(0.5);
    expect(report.butterflySlipstream).toBeGreaterThan(0.5);
    expect(report.recordedDist).toBeGreaterThan(24);
    expect(report.phaseAfterIgnite).toBe('forging');
    expect(report.phaseAfterForge).toBe('returning');
    expect(report.forgedGateCount).toBe(5);
    expect(report.forgeCompletedCount).toBe(1);
    expect(report.forgePhaseEnd).toBe('idle');
    expect(errors).toEqual([]);
  });
});
