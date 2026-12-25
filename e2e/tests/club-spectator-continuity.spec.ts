import { expect, test } from '@playwright/test';
test('find a friend once, return, and switch cameras without losing them', async ({page}, testInfo) => {
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  const venue = testInfo.project.name === 'desktop' ? 'outdoor' : 'indoor';
  await page.goto(`/e2e/fixtures/club-spectator.html?venue=${venue}`);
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
    const dot = label.closest('.observer-map-rider, .mapboxgl-marker')!.getBoundingClientRect();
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
  await page.goto('/e2e/fixtures/club-spectator.html?diagnostics=1&auto=0');
  const rendered = page.getByTestId('rendered-rider-sample');
  await expect(rendered).toHaveText('-3000');
  await page.getByRole('button', {name: 'Move test rider'}).click();
  await expect(rendered).toHaveText('0');
});

test('keeps three clustered nicknames visible and individually selectable', async ({page}, testInfo) => {
  await page.emulateMedia({colorScheme: testInfo.project.name === 'mobile' ? 'dark' : 'light'});
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html?state=clustered&auto=0');
  const map = page.locator('.club-live-map');
  const name = '여울'.repeat(5);
  const labels = map.getByRole('button');
  await expect(labels).toHaveCount(3);
  const dots = map.locator('.observer-map-rider');
  const canvas = map.locator('.mapboxgl-map');
  const center = async () => {
    const [dot, bounds] = await Promise.all([dots.first().boundingBox(), canvas.boundingBox()]);
    return {x: dot!.x + dot!.width / 2 - bounds!.x, y: dot!.y + dot!.height / 2 - bounds!.y};
  };
  const labelsFit = () => labels.evaluateAll(nodes => {
    const bounds = nodes[0].closest('.mapboxgl-map')!.getBoundingClientRect();
    const boxes = nodes.map(node => node.getBoundingClientRect());
    return nodes.every(node => getComputedStyle(node).visibility === 'visible') && boxes.every((box, index) =>
      box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom &&
      boxes.slice(index + 1).every(other =>
        box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top));
  });
  // 중계 오버레이가 모서리의 이름표를 덮으므로 지도 동작만 볼 때는 숨긴다.
  await page.addStyleTag({content: '.observer-hud { display: none; }'});
  await expect.poll(async () => (await center()).x).toBeGreaterThan(30);
  await expect.poll(labelsFit).toBe(true);

  // Wait out the initial course fit before measuring the drag distance.
  await page.waitForTimeout(650);
  // Pan the same cluster to the corner, where the original four slots collapse.
  const bounds = (await canvas.boundingBox())!;
  const dot = await center();
  const {x, y} = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12 - dot.x, y + 12 - dot.y);
  // 지형이 있으면 끈 거리와 점이 옮겨지는 거리가 몇 px 다르다. 모서리에 닿았는지만 본다.
  const fromCorner = async () => { const at = await center(); return Math.max(Math.abs(at.x - 12), Math.abs(at.y - 12)); };
  await expect.poll(fromCorner).toBeLessThan(10);
  await page.waitForTimeout(200); // Let inertia expire after Mapbox has rendered the drag.
  await page.mouse.up();
  await expect.poll(fromCorner).toBeLessThan(10);
  await expect.poll(labelsFit).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path: testInfo.outputPath('clustered-nicknames.png')});

  await map.getByRole('button', {name}).click();
  await expect(page.getByRole('table').getByRole('button', {name, exact: true})).toHaveAttribute('aria-pressed', 'true');
});

test('frames the first outdoor riders once, then preserves manual camera and rider tracking', async ({page}, testInfo) => {
  test.skip(testInfo.project.name === 'tablet', 'The viewport regression is covered at 390px and 1280px.');
  if (testInfo.project.name === 'desktop') await page.setViewportSize({width: 1280, height: 900});
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html?state=free-ride&venue=outdoor&auto=0');
  const table = page.getByRole('table');
  const map = page.locator('.mapboxgl-map');
  const marker = (name: string) => map.getByRole('button', {name, exact: true});
  const point = (name: string) => marker(name).evaluate(label => {
    const dot = label.closest('.observer-map-rider, .mapboxgl-marker')!.getBoundingClientRect();
    const bounds = label.closest('.mapboxgl-map')!.getBoundingClientRect();
    return {x: dot.x + dot.width / 2 - bounds.x - bounds.width / 2,
      y: dot.y + dot.height / 2 - bounds.y - bounds.height / 2, width: bounds.width, height: bounds.height};
  });
  const inView = async () => {
    const positions = await Promise.all(['나래', '솔바람', '여울'].map(point));
    return positions.every(({x, y, width, height}) => Math.abs(x) < width / 2 && Math.abs(y) < height / 2);
  };
  await expect(map).toHaveCount(0);
  await page.getByRole('button', {name: 'Send first positions'}).click();
  const sentAt = Date.now();
  await expect.poll(inView).toBe(true);
  await expect(page.getByTestId('rendered-riders')).toHaveText('rider-one,rider-three,rider-two');
  await expect(table.getByRole('rowheader')).toHaveText(['나래', '새벽', '솔바람', '여울']);
  await page.waitForTimeout(Math.max(0, 3800 - (Date.now() - sentAt)));
  expect(await inView()).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('first-outdoor-positions.png'),
    style: '[data-testid="position-fixture-controls"] { display: none; }',
  });

  const beforeDrag = await point('솔바람');
  const bounds = (await map.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 55, bounds.y + bounds.height / 2 + 30);
  await expect.poll(async () => (await point('솔바람')).x - beforeDrag.x).toBeGreaterThan(40);
  await page.waitForTimeout(200);
  await page.mouse.up();
  const separation = async () => Math.abs((await point('솔바람')).x - (await point('나래')).x);
  const beforeZoom = await separation();
  await page.mouse.wheel(0, -200);
  await expect.poll(separation).toBeGreaterThan(beforeZoom + 1);
  await page.waitForTimeout(500); // Let Mapbox wheel easing finish before measuring.
  const manual = await point('솔바람');
  const beforeUpdate = await point('나래');
  const update = page.getByRole('button', {name: 'Send updated positions'});
  await update.click();
  await expect.poll(async () => (await point('나래')).x).toBeGreaterThan(beforeUpdate.x + 1);
  const switchSource = page.getByRole('button', {name: 'Switch location source'});
  await switchSource.click();
  await switchSource.click();
  const afterSourceChange = await point('나래');
  await update.click();
  await expect.poll(async () => (await point('나래')).x).toBeGreaterThan(afterSourceChange.x + 1);
  expect(await point('솔바람')).toEqual(manual);

  const centerDistance = async (name: string) => {
    const {x, y} = await point(name);
    return Math.hypot(x, y);
  };
  await table.getByRole('button', {name: '나래', exact: true}).click();
  await expect.poll(() => centerDistance('나래')).toBeLessThan(3);
  // 따라보기는 가까이 기울인 카메라라 멀리 있는 사람은 화면 밖이다. 대상이 움직여도 가운데에 있는지로 확인한다.
  await update.click();
  await page.waitForTimeout(3000);
  await expect.poll(() => centerDistance('나래')).toBeLessThan(3);
  await table.getByRole('button', {name: '솔바람', exact: true}).click();
  await expect.poll(() => centerDistance('솔바람')).toBeLessThan(3);
});

test('removes a withdrawn rider from the guide map and reframes it', async ({page}) => {
  await page.route('https://api.mapbox.com/styles/**', route => route.fulfill({json: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#e6f0ea'}}]}}));
  await page.goto('/e2e/fixtures/club-spectator.html?state=guide');
  const friend = page.getByRole('table').getByRole('button', {name: '나래', exact: true});
  const map = page.locator('.club-live-map');
  const marker = map.getByRole('button', {name: '나래', exact: true});
  await friend.click();
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', {name: 'Withdraw test rider'}).click();
  await expect(marker).toHaveCount(0);
  await expect(map.getByRole('button', {name: '솔바람', exact: true})).toBeInViewport();
  await expect(friend).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('선택한 참가자의 위치를 기다리고 있어요.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
