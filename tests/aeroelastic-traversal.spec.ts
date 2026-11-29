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

test.describe('Aeroelastic Edge traversal & replayable wind trials', () => {
  test.setTimeout(90_000);

  test('dive-to-glide momentum conservation, sweet-spot zoom-climb, and aeroelastic stall collapse', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;

      // 1. Dive 1.25s from North Snow Peak into sweet-spot aeroLoad, then pull up
      g.snapAt(-67, -180, Math.PI, 0.22, 0.39);
      g.sim(5, 0, 1, 0, false);       // jump
      g.sim(18, 0, 1, 14, false);     // open glider
      g.sim(75, 0, 1, -1, true);      // dive 1.25s -> builds aeroLoad ~0.92 & speed >26 m/s
      const diveSpeed = g.player.speedXZ;
      const diveLoad = g.player.aeroLoad;

      g.sim(6, 0, 1, -1, false);      // pull up -> sonic-snap zoom-climb
      const pullVy = g.player.vel.y;
      const pullSpeedEarly = g.player.speedXZ;

      g.sim(54, 0, 1, -1, false);     // 1s later -> preserves high horizontal speed
      const pullSpeed1s = g.player.speedXZ;

      // 2. Over-dive past stall threshold -> glider collapses into stall tumble
      g.snapAt(-67, -180, Math.PI, 0.22, 0.39);
      g.sim(5, 0, 1, 0, false);
      g.sim(18, 0, 1, 14, false);
      let stalled = false;
      let modeAtStall = '';
      for (let k = 0; k < 140; k++) {
        g.sim(1, 0, 1, -1, true);
        if (g.player.stalled) {
          stalled = true;
          modeAtStall = g.player.mode;
          break;
        }
      }

      // 3. Low-altitude ground-effect skimming regenerates stamina instead of draining it
      g.snapAt(92, 136, 0, 0.2, 0.39);
      g.player.pos.y = 3.2; // 1.7m above WATER_LEVEL (1.5)
      g.player.mode = 'glide';
      g.player.vel.set(0, -0.5, -18);
      g.player.stamina = 60;
      let maxSkim = 0;
      for (let k = 0; k < 40; k++) {
        g.sim(1, 0, 1, -1, false);
        if (g.player.skimFactor > maxSkim) maxSkim = g.player.skimFactor;
      }
      const staminaAfterSkim = g.player.stamina;

      return {
        diveSpeed,
        diveLoad,
        pullVy,
        pullSpeedEarly,
        pullSpeed1s,
        stalled,
        modeAtStall,
        maxSkim,
        staminaAfterSkim,
      };
    });

    expect(report.diveSpeed).toBeGreaterThan(24);
    expect(report.diveLoad).toBeGreaterThan(0.8);
    expect(report.pullVy).toBeGreaterThan(7);
    expect(report.pullSpeedEarly).toBeGreaterThan(24);
    expect(report.pullSpeed1s).toBeGreaterThan(19);
    expect(report.stalled).toBe(true);
    expect(report.modeAtStall).toBe('air');
    expect(report.maxSkim).toBeGreaterThan(0.45);
    expect(report.staminaAfterSkim).toBeGreaterThan(60);
    expect(errors).toEqual([]);
  });

  test('biome steep-slope snow surfing, hydro-skipping over lake water, and replayable dive-thread wind trials', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await startGame(page);

    const report = await page.evaluate(() => {
      const g = window.__game!;

      // 1. Snow steep-slope surfing accelerates far beyond normal run (8.5 m/s)
      g.snapAt(-67, -172, Math.PI, 0.22, 0.39);
      let maxSurfSpeed = 0;
      let surfKindSeen = 'none';
      for (let k = 0; k < 120; k++) {
        g.sim(1, 0, 1, -1, false);
        if (g.player.speedXZ > maxSurfSpeed) maxSurfSpeed = g.player.speedXZ;
        if (g.player.surfKind !== 'none') surfKindSeen = g.player.surfKind;
      }

      // 2. High-speed shallow water contact skips across Maple Lake instead of sinking immediately
      g.snapAt(92, 136, 0, 0.2, 0.39);
      g.player.pos.y = 5.0;
      g.player.mode = 'air';
      g.player.vel.set(0, -6, -21);
      let maxSkip = 0;
      for (let k = 0; k < 140; k++) {
        g.sim(1, 0, 1, -1, false);
        if (g.player.skipCount > maxSkip) maxSkip = g.player.skipCount;
      }

      // 3. Dive-thread ring boost increases speed & refills stamina, and completed trial can re-arm for replay
      g.snapAt(10, 70, 0, 0.2, 0.39);
      g.player.mode = 'glide';
      g.player.diving = true;
      g.player.vel.set(0, -4, -14);
      g.player.stamina = 50;
      const boostApplied = g.player.applyRingBoost(true);
      const boostedSpeed = g.player.speedXZ;
      const boostedStamina = g.player.stamina;

      const c = g.courses[0];
      c.setDone(true);
      const wasEverDone = c.everDone;
      c.rearmReplay();
      const rearmedDone = c.done;
      const stillEverDone = c.everDone;

      return {
        maxSurfSpeed,
        surfKindSeen,
        maxSkip,
        boostApplied,
        boostedSpeed,
        boostedStamina,
        wasEverDone,
        rearmedDone,
        stillEverDone,
      };
    });

    expect(report.surfKindSeen).toBe('snow');
    expect(report.maxSurfSpeed).toBeGreaterThan(16);
    expect(report.maxSkip).toBeGreaterThanOrEqual(2);
    expect(report.boostApplied).toBe(true);
    expect(report.boostedSpeed).toBeGreaterThan(22);
    expect(report.boostedStamina).toBe(74);
    expect(report.wasEverDone).toBe(true);
    expect(report.rearmedDone).toBe(false);
    expect(report.stillEverDone).toBe(true);
    expect(errors).toEqual([]);
  });
});
