import { test, expect } from '../fixtures/test-fixtures';

// 지도 타일과 공개 메타데이터 검색을 각각 응답해 목록·검색·필터 UI를 검증합니다.
const segments = [
  { id: 'seg-climb-001', name: '북한산 우이령길', distance: 4200, climbCategory: 3 },
  { id: 'seg-climb-002', name: '남산 순환도로', distance: 3600, climbCategory: 2 },
  { id: 'seg-flat-001', name: '한강 잠실-여의도', distance: 18000, climbCategory: 0 },
].map(item => ({ ...item, averageGrade: item.climbCategory ? 5 : 0, maximumGrade: 8,
  elevationHigh: 400, elevationLow: 20, startLatlng: [37.55, 127.0], gh: 'wyd', discipline: 'bike' }));

test.describe('Explore / Segments', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/segments/tiles/overview.json*', route => route.fulfill({ json: { v: 2, ts: Date.now(), count: segments.length, segments } }));
    await page.route('**/segments/tiles/regions/*.json', route => route.fulfill({ json: { v: 2, ts: Date.now(), polylines: {} } }));
    await page.route('**/getPublicSegmentMetadata', route => {
      const { mode, keyword } = route.request().postDataJSON().data;
      expect(mode).toBe('search');
      return route.fulfill({ json: { result: { items: segments.filter(item => item.name.includes(keyword)), cursor: null, hasMore: false } } });
    });
  });

  test('shows the canonical segment page', async ({ seededPage: page }) => {
    await page.goto('/ko/explore/segments', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('link', { name: '세그먼트', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('searchbox', { name: '세그먼트 이름 또는 지역' })).toBeVisible();
  });

  test('continues an empty public search page only after load more', async ({ seededPage: page }) => {
    const requests: unknown[] = [];
    await page.route('**/getPublicSegmentMetadata', route => {
      const { data } = route.request().postDataJSON();
      requests.push(data);
      const result = data.cursor
        ? { items: [segments[0]], cursor: null, hasMore: false }
        : { items: [], cursor: 'next', hasMore: true };
      return route.fulfill({ json: { result } });
    });
    await page.goto('/ko/explore/segments');
    const input = page.getByRole('searchbox', { name: '세그먼트 이름 또는 지역' });
    const list = page.getByTestId('E2-2');
    await input.fill('북한산 우이령길');
    expect(requests).toEqual([]);
    await input.press('Enter');
    const more = list.getByRole('button', { name: '더보기', exact: true });
    await expect(more).toBeVisible();
    expect(requests).toEqual([{ mode: 'search', keyword: '북한산' }]);
    await more.click();
    await expect(list.getByRole('link', { name: '북한산 우이령길', exact: true })).toBeVisible();
    await expect(list.getByText('한강 잠실-여의도', { exact: true })).toHaveCount(0);
    expect(requests).toEqual([
      { mode: 'search', keyword: '북한산' },
      { mode: 'search', keyword: '북한산', cursor: 'next' },
    ]);
  });

  test('category filtering excludes non-matching segments', async ({ seededPage: page }) => {
    await page.goto('/ko/explore/segments');
    await page.getByRole('button', { name: '평지', exact: true }).click();
    await expect(page.getByRole('button', { name: '평지', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // 검색 모드는 지도 범위와 독립적으로 필터된 전체 목록을 표시합니다.
    await page.getByRole('searchbox', { name: '세그먼트 이름 또는 지역' }).fill('한강');
    await page.getByRole('button', { name: '세그먼트 검색', exact: true }).click();
    await expect(page.getByText('한강 잠실-여의도', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('북한산 우이령길', { exact: true })).toHaveCount(0);
  });
});

test('anonymous visitors can page through public course lists and searches', async ({ page }) => {
  const requests: unknown[] = [];
  const headers: Array<string | undefined> = [];
  await page.route('**/listPublicCourses', route => {
    const request = route.request();
    const { data } = request.postDataJSON();
    if (data.limit === 4) return route.fulfill({ json: { result: { rows: [], nextCursor: null } } });
    requests.push(data);
    headers.push(request.headers().authorization);
    const name = data.keyword ? '남산 업힐 코스' : '공개 강변 코스';
    const result = data.cursor
      ? { rows: [{ id: 'public-course', data: { name, startLat: 37.55, startLon: 127, createdAt: 100 } }], nextCursor: null }
      : { rows: [], nextCursor: data.keyword ? 'search-next' : 'list-next' };
    return route.fulfill({ json: { result } });
  });
  await page.route('**/getPublicSegmentMetadata', route => route.fulfill({
    json: { result: { items: [], cursor: null, hasMore: false } },
  }));
  await page.goto('/ko/explore/courses');

  const list = page.getByTestId('course-results');
  const more = list.getByRole('button', { name: '더보기', exact: true });
  await expect(more).toBeVisible();
  expect(requests).toEqual([{ mode: 'latest', limit: 20, cursor: null }]);
  await more.click();
  await expect(list.getByText('공개 강변 코스', { exact: true })).toBeVisible();
  await expect(more).toHaveCount(0);

  const input = page.getByRole('searchbox', { name: '코스 검색...' });
  await input.fill('남산 업힐');
  await input.press('Enter');
  await expect(more).toBeVisible();
  await more.click();
  await expect(list.getByText('남산 업힐 코스', { exact: true })).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(requests).toEqual([
    { mode: 'latest', limit: 20, cursor: null },
    { mode: 'latest', limit: 20, cursor: 'list-next' },
    { mode: 'latest', limit: 20, cursor: null, keyword: '남산' },
    { mode: 'latest', limit: 20, cursor: 'search-next', keyword: '남산' },
  ]);
  expect(headers).toEqual([undefined, undefined, undefined, undefined]);
});

test.describe('Explore / touch scroll chaining', () => {
  test.use({ hasTouch: true });

  for (const { route, listId, pageScrollWidths, panelScrollWidths } of [
    { route: 'courses', listId: 'course-results', pageScrollWidths: [411], panelScrollWidths: [768, 1100] },
    { route: 'segments', listId: 'E2-2', pageScrollWidths: [411, 768], panelScrollWidths: [1100] },
  ]) {
    test(`${route} lets vertical swipes reach the page only in the flowing layout`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'mobile', 'Requires a mobile Chromium touch context');
      await page.route('**/segments/tiles/overview.json*', request => request.fulfill({
        json: { v: 2, ts: 0, count: segments.length, segments },
      }));
      await page.route('**/listPublicCourses', request => request.fulfill({ json: { result: { rows: [], nextCursor: null } } }));
      await page.setViewportSize({ width: 411, height: 780 });
      await page.goto(`/ko/explore/${route}`);
      const list = page.getByTestId(listId);
      await expect(list).toBeVisible();
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

      for (const width of pageScrollWidths) {
        await page.setViewportSize({ width, height: 780 });
        await expect(list).toHaveCSS('overscroll-behavior-y', 'auto');
      }
      for (const width of panelScrollWidths) {
        await page.setViewportSize({ width, height: 780 });
        await expect(list).toHaveCSS('overflow-y', 'auto');
        await expect(list).toHaveCSS('overscroll-behavior-y', 'contain');
      }
    });
  }
});
