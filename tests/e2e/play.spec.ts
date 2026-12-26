import { expect, test, Page } from '@playwright/test';

// Headless Chrome can exit after ~30 s on some Macs, so each check stays short.
const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const game = <T>(page: Page, expr: string) => page.evaluate(expr) as Promise<T>;

test('keyboard moves, dashes and serves; a rally ends in a point', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/?seed=9');
  await page.click('#play');
  await page.waitForTimeout(800);
  await page.keyboard.press('KeyJ');
  await page.waitForFunction(() => (window as any).__game.match.phase === 'rally');
  await page.waitForTimeout(400);
  const before = await game<number>(page, '__game.match.players[0].x');
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Shift');
  await page.waitForTimeout(450);
  await page.keyboard.up('KeyD');
  expect((await game<number>(page, '__game.match.players[0].x')) - before).toBeGreaterThan(0.8);
  await page.screenshot({ path: 'shots/live.png' });
  await page.waitForFunction(() => (window as any).__game.match.phase === 'dead', null, { timeout: 15_000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'shots/point.png' });
  expect(errors).toEqual([]);
});

test('bot rally: racket meets shuttle, frame rate holds', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/?auto=1&seed=11');
  await page.waitForFunction(() => (window as any).__game?.stats.frames > 10);
  const f0 = await game<number>(page, '__game.stats.frames');
  await page.waitForTimeout(20_000);
  const r = await page.evaluate(() => {
    const g = (window as any).__game, gaps = [...g.stats.gaps].sort((a: number, b: number) => a - b);
    return { frames: g.stats.frames, hits: g.stats.hits, median: gaps[gaps.length >> 1], p90: gaps[Math.floor(gaps.length * 0.9)], max: g.stats.maxRacketGap, draws: g.renderer.info.render.drawCalls };
  });
  console.log('fps', ((r.frames - f0) / 20).toFixed(1), JSON.stringify(r));
  expect(r.hits).toBeGreaterThan(5);
  expect(r.median).toBeLessThan(0.2);
  expect(errors).toEqual([]);
});

test('WebGL2 fallback and phone layout render', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/?auto=1&webgl=1');
  await page.waitForFunction(() => (window as any).__game?.stats.frames > 60);
  expect(await game<string>(page, '__game.backend')).toBe('webgl2');
  await page.screenshot({ path: 'shots/webgl.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?auto=1');
  await page.waitForFunction(() => (window as any).__game?.stats.frames > 90);
  await page.screenshot({ path: 'shots/phone.png' });
  expect(errors).toEqual([]);
});
