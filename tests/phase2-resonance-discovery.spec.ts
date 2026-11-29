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

test.describe('Phase 2: Shrine Triangulation, Shy/Echo Orbs, and Celestial Sundial', () => {
  test.setTimeout(90_000);

  test('resonating shrines unlocks ley-line chord tailwinds, Centroid Nexus updrafts, and the Grand Apex Sky Spire', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;
      const twOut = {
        x: 0,
        y: 0,
        set(a: number, b: number) {
          this.x = a;
          this.y = b;
          return this;
        },
      } as Parameters<NonNullable<typeof g.world.tailwind>>[3];

      // Midpoint along chord 0-1 (Initial Shrine (0,-95) <-> West Karst Shrine (-195,-40))
      const mx = (g.towers[0].def.x + g.towers[1].def.x) * 0.5;
      const mz = (g.towers[0].def.z + g.towers[1].def.z) * 0.5;
      const my = g.terrain.height(mx, mz) + 22;

      // Before activation: no tailwind and Centroid Nexus is dormant
      const twBefore = g.world.tailwind!(mx, my, mz, twOut);
      const nwNexus = g.updrafts.find((u) => u.nexusTag === 'tri:nw')!;
      const grandApex = g.updrafts.find((u) => u.nexusTag === 'grand')!;
      const nwBefore = nwNexus.active;
      const grandBefore = grandApex.active;

      // Activate shrines 0 & 1 -> chord 0-1 becomes active tailwind
      g.activate(g.towers[0]);
      g.activate(g.towers[1]);
      const twStandard = g.world.tailwind!(mx, my, mz, twOut);

      // Discovering Wonder 'arch' along chord 0-1 gilds & amplifies the tailwind
      const arch = g.wonders.find((w) => w.def.id === 'arch')!;
      arch.discovered = true;
      const twGilded = g.world.tailwind!(mx, my, mz, twOut);

      // Gliding along chord 0-1 sets player.chordTailwind > 0.5 and boosts speed
      g.snapAt(mx, mz, Math.atan2(-twOut.x, -twOut.y), 0.15, 0.39);
      g.player.pos.y = my;
      g.player.mode = 'glide';
      g.player.vel.set(twOut.x * 12, -1, twOut.y * 12);
      g.sim(35, 0, 1, -1, false);
      const glideChordTailwind = g.player.chordTailwind;
      const glideChordSpeed = g.player.speedXZ;

      // Activate shrine 5 -> closes triangle 'nw' ([0,1,5]) and awakens Centroid Nexus updraft
      g.activate(g.towers[5]);
      const nwAfter = nwNexus.active;
      const grandStillDormant = grandApex.active;

      // Activate remaining shrines (2, 3, 4) -> awakens Grand Hexagram Apex Sky Spire
      g.activate(g.towers[2]);
      g.activate(g.towers[3]);
      g.activate(g.towers[4]);
      const grandAfter = grandApex.active;

      // Open parchment map and verify it renders triangulation without error
      g.openMap(false);
      g.stepSystems(2, 1 / 60);
      g.closeMap();

      return {
        twBefore,
        twStandard,
        twGilded,
        glideChordTailwind,
        glideChordSpeed,
        nwBefore,
        nwAfter,
        grandBefore,
        grandStillDormant,
        grandAfter,
      };
    });

    expect(report.twBefore).toBe(0);
    expect(report.twStandard).toBeGreaterThan(0.8);
    expect(report.twGilded).toBeGreaterThan(report.twStandard + 0.3);
    expect(report.glideChordTailwind).toBeGreaterThan(0.5);
    expect(report.glideChordSpeed).toBeGreaterThan(15);
    expect(report.nwBefore).toBe(false);
    expect(report.nwAfter).toBe(true);
    expect(report.grandBefore).toBe(false);
    expect(report.grandStillDormant).toBe(false);
    expect(report.grandAfter).toBe(true);
    expect(errors).toEqual([]);
  });

  test('Shy orbs flee from sprinting and hop into calm players; Echo orbs hide when stared at and yield peripherally', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;

      // 1. Shy Orb test
      const shyIdx = g.orbs.defs.findIndex((d) => d.kind === 'shy');
      const shyDef = g.orbs.defs[shyIdx];
      // Approach within 10m and sprint -> shy orb startles and flees away from home
      g.snapAt(shyDef.x, shyDef.z + 9, 0, 0.14, 0.39);
      g.sim(30, 0, 1, -1, true);
      const liveAfterSprint = g.orbs.getLivePos(shyIdx);
      const fledDist = Math.hypot(liveAfterSprint.x - shyDef.x, liveAfterSprint.z - shyDef.z);
      const shyStartled = g.orbs.shyState[shyIdx] !== 0;

      // Reset orb, stand still 7m away for ~1.6s -> curiosity draws shy orb in and collects it
      g.orbs.setCollected(shyIdx, false);
      g.snapAt(shyDef.x, shyDef.z + 7, 0, 0.14, 0.39);
      g.sim(120, 0, 0, -1, false);
      const shyCollectedCalmly = g.orbs.collected[shyIdx];

      // 2. Echo Orb test
      const echoIdx = g.orbs.defs.findIndex((d) => d.kind === 'echo');
      const echoDef = g.orbs.defs[echoIdx];
      // Stand 4.2m away staring dead-center at Echo orb -> visibility suppressed & NOT collected
      g.snapAt(echoDef.x, echoDef.z + 4.2, 0, 0.02, 0.39);
      g.sim(15, 0, 0, -1, false);
      const echoVisStared = g.orbs.visibility[echoIdx];
      const echoCollectedStared = g.orbs.collected[echoIdx];

      // Turn camera 75 degrees sideways (peripheral vision) -> Echo orb blooms and magnetizes in!
      g.snapAt(echoDef.x, echoDef.z + 4.2, 1.3, 0.08, 0.39);
      g.sim(1, 0, 0, -1, false);
      const echoVisPeripheral = g.orbs.visibility[echoIdx];
      g.sim(45, 0, 0, -1, false);
      const echoCollectedPeripheral = g.orbs.collected[echoIdx];

      return {
        shyIdx,
        fledDist,
        shyStartled,
        shyCollectedCalmly,
        echoIdx,
        echoVisStared,
        echoCollectedStared,
        echoVisPeripheral,
        echoCollectedPeripheral,
      };
    });

    expect(report.shyIdx).toBeGreaterThanOrEqual(0);
    expect(report.shyStartled).toBe(true);
    expect(report.fledDist).toBeGreaterThan(2.5);
    expect(report.shyCollectedCalmly).toBe(true);

    expect(report.echoIdx).toBeGreaterThanOrEqual(0);
    expect(report.echoVisStared).toBeLessThan(0.15);
    expect(report.echoCollectedStared).toBe(false);
    expect(report.echoVisPeripheral).toBeGreaterThan(0.9);
    expect(report.echoCollectedPeripheral).toBe(true);
    expect(errors).toEqual([]);
  });

  test('Ice Spire Sundial Temporal Moment projects live shadow tip and captures when standing at the shadow apex', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(async () => {
      const g = window.__game!;
      const { computeSpireShadowTip } = await import('/src/landmarks.ts');
      const { celUniforms } = await import('/src/cel.ts');

      // Set bright morning sun (tod = 0.39) so sunDir.y is well above horizon
      g.setTime(0.39);
      const tipMorning = computeSpireShadowTip(g.terrain, celUniforms.uSunDir.value);

      // Shift to late afternoon (tod = 0.67) and verify the shadow tip moves dramatically across the snowfield
      g.setTime(0.67);
      const tipAfternoon = computeSpireShadowTip(g.terrain, celUniforms.uSunDir.value);
      const shadowShift = tipMorning && tipAfternoon
        ? Math.hypot(tipMorning.x - tipAfternoon.x, tipMorning.z - tipAfternoon.z)
        : 0;

      // Return to morning, stand at tipMorning looking toward the Ice Spire (24, -198), and dwell 2.5s
      g.setTime(0.39);
      const tip = computeSpireShadowTip(g.terrain, celUniforms.uSunDir.value)!;
      const yawToSpire = Math.atan2(-(24 - tip.x), -(-198 - tip.z));
      g.snapAt(tip.x, tip.z, yawToSpire, -0.1, 0.39);
      g.stepSystems(160, 1 / 60); // 2.66s > 2.2s dwell threshold

      return {
        hasTip: Boolean(tip),
        shadowShift,
        capturedSundial: g.capturedMoments.has('sundial'),
      };
    });

    expect(report.hasTip).toBe(true);
    expect(report.shadowShift).toBeGreaterThan(10);
    expect(report.capturedSundial).toBe(true);
    expect(errors).toEqual([]);
  });
});
