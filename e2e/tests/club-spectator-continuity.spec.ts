import { expect, test } from '@playwright/test';
test('find a friend once, return, and switch cameras without losing them', async ({page}) => {
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html');
  const table = page.getByRole('table');
  const map = page.locator('.club-live-map');
  const friend = table.getByRole('button', {name: '나래', exact: true});
  const marker = map.getByRole('button', {name: '나래', exact: true});
  await expect(marker).toBeVisible();
  await map.getByRole('button', {name: '솔바람', exact: true}).click();
  await expect(table.getByRole('button', {name: '솔바람', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await friend.click();
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => marker.evaluate(label => {
    const dot = label.closest('.mapboxgl-marker')!.getBoundingClientRect();
    const canvas = label.closest('.mapboxgl-map')!.getBoundingClientRect();
    return Math.hypot(dot.x + dot.width / 2 - (canvas.x + canvas.width / 2),
      dot.y + dot.height / 2 - (canvas.y + canvas.height / 2));
  })).toBeLessThan(3);
  await expect(page.locator('.mapboxgl-popup')).toHaveCount(0);
  await table.getByRole('button', {name: '나래 팔로우', exact: true}).click();
  await page.getByRole('button', {name: /팔로우만 보기/}).click();
  await page.getByRole('textbox').fill('나래');
  await page.reload();
  await expect(friend).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox')).toHaveValue('나래');
  await expect(page.getByRole('button', {name: /팔로우만 보기/})).toHaveAttribute('aria-pressed', 'true');
  await expect(table.getByRole('button', {name: '솔바람', exact: true})).toHaveCount(0);
  await expect(page.locator('.mapboxgl-popup')).toHaveCount(0);
  await page.getByRole('button', {name: '코스 전체 보기', exact: true}).click();
  await expect(friend).toHaveAttribute('aria-pressed', 'true');
  await expect(marker).toHaveAttribute('aria-pressed', 'false');
  await friend.click();
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (page.viewportSize()?.width === 390) {
    expect((await table.boundingBox())!.y).toBeGreaterThan((await map.boundingBox())!.y + (await map.boundingBox())!.height);
  }
});

test('acknowledges the first and changed rider sample drawn on the map', async ({page}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'One real Mapbox canvas is enough to verify the render callback.');
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html?diagnostics=1');
  const rendered = page.getByTestId('rendered-rider-sample');
  await expect(rendered).toHaveText('-3000');
  await page.getByRole('button', {name: 'Move test rider'}).click();
  await expect(rendered).toHaveText('0');
});
