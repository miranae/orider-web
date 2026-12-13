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

test('keeps three clustered nicknames visible and individually selectable', async ({page}, testInfo) => {
  await page.emulateMedia({colorScheme: testInfo.project.name === 'mobile' ? 'dark' : 'light'});
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html?state=clustered');
  const map = page.locator('.club-live-map');
  const name = '여울'.repeat(5);
  const labels = map.getByRole('button');
  await expect(labels).toHaveCount(3);
  const dots = map.locator('.mapboxgl-marker');
  const canvas = map.locator('.mapboxgl-map');
  const center = async () => {
    const [dot, bounds] = await Promise.all([dots.first().boundingBox(), canvas.boundingBox()]);
    return {x: dot!.x + dot!.width / 2 - bounds!.x, y: dot!.y + dot!.height / 2 - bounds!.y};
  };
  const labelsFit = () => labels.evaluateAll(nodes => {
    const bounds = nodes[0].closest('.mapboxgl-map')!.getBoundingClientRect();
    const boxes = nodes.map(node => node.getBoundingClientRect());
    return boxes.every((box, index) =>
      box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom &&
      boxes.slice(index + 1).every(other =>
        box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top));
  });
  await expect.poll(async () => (await center()).x).toBeGreaterThan(30);
  await expect.poll(labelsFit).toBe(true);

  // Pan the same cluster to the corner, where the original four slots collapse.
  const bounds = (await canvas.boundingBox())!;
  const dot = await center();
  const {x, y} = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12 - dot.x, y + 12 - dot.y);
  await page.waitForTimeout(200); // let Mapbox's drag inertia expire before mouseup
  await page.mouse.up();
  await expect.poll(center).toEqual({x: expect.closeTo(12, -1), y: expect.closeTo(12, -1)});
  await expect.poll(labelsFit).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path: testInfo.outputPath('clustered-nicknames.png')});

  await map.getByRole('button', {name}).click();
  await expect(page.getByRole('table').getByRole('button', {name, exact: true})).toHaveAttribute('aria-pressed', 'true');
});
