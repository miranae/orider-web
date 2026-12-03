import { test, expect } from '../fixtures/test-fixtures';

test('draws monthly distance bars on a shared baseline', async ({ authenticatedPage: page }) => {
  await page.goto('/ko/athlete/me/records');

  const chart = page.getByTestId('P2.monthly');
  const bars = chart.locator('[title$=" km"]');

  await expect(bars).toHaveCount(12);
  const measurements = await bars.evaluateAll(elements =>
    elements.map(element => {
      const { height, bottom } = element.getBoundingClientRect();
      return { height, bottom, empty: element.getAttribute('title') === '0 km' };
    }),
  );
  const emptyBars = measurements.filter(bar => bar.empty);
  const activeBars = measurements.filter(bar => !bar.empty);

  expect(emptyBars.length).toBeGreaterThan(0);
  expect(activeBars.length).toBeGreaterThan(0);
  expect(Math.min(...emptyBars.map(bar => bar.height))).toBeGreaterThan(0);
  expect(Math.min(...activeBars.map(bar => bar.height))).toBeGreaterThan(Math.max(...emptyBars.map(bar => bar.height)));
  for (const bar of measurements) expect(bar.bottom).toBeCloseTo(measurements[0]!.bottom);
});
