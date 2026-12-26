import { expect, test } from '@playwright/test';

test('studio: the racket reaches the target in every swing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/studio.html');
  await page.waitForFunction(() => (window as any).__studio);
  for (const name of ['Overhead', 'Jump', 'Side', 'Low', 'Serve']) {
    const gap = await page.evaluate((n) => (window as any).__studio.pose(n, 1), name);
    expect(gap, name).toBeLessThan(0.15);
  }
  expect(errors).toEqual([]);
});
