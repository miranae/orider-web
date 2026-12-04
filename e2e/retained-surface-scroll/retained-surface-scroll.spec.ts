import { expect, test, type Page } from '@playwright/test';

// 앱이 백그라운드로 갔다 돌아오면(외부 링크·앱 화면) 표면이 Activity 로 숨었다 다시 보이며 효과가 재실행된다.
// 내용이 비동기로 다시 커지는 동안 스크롤이 짧은 문서 끝(맨 아래)으로 잘리면 안 된다(#2067).
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate(next => (window as unknown as { setDocumentHidden: (v: boolean) => void }).setDocumentHidden(next), hidden);

async function openScrolled(page: Page, delay: number) {
  await page.goto(`/e2e/retained-surface-scroll/index.html?delay=${delay}`);
  await expect(page.getByTestId('row')).toHaveCount(40);
  await page.evaluate(() => window.scrollTo(0, 2000));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(2000);
}

for (const delay of [1000, 3000]) {
  test(`다시 보인 뒤 내용이 ${delay}ms 늦게 커져도 보던 위치로 돌아온다`, async ({ page }) => {
    await openScrolled(page, delay);
    await setHidden(page, true);
    await setHidden(page, false);
    // 다시 읽는 동안은 자리표시만 남아 문서가 짧다(1400px) — 원래 위치까지 내려갈 수 없다.
    await expect(page.getByTestId('skeleton')).toHaveCount(3);
    await expect(page.getByTestId('surface')).toHaveAttribute('data-loads', '2', { timeout: delay + 5000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(2000);
    // 한 번 더 숨겼다 보여도 잘린 위치가 아니라 같은 위치를 기억한다.
    await setHidden(page, true);
    await setHidden(page, false);
    await expect(page.getByTestId('surface')).toHaveAttribute('data-loads', '3', { timeout: delay + 5000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(2000);
  });
}

test('복원을 기다리는 중 사용자가 화면을 만지면 위치를 더 옮기지 않는다', async ({ page }) => {
  await openScrolled(page, 1500);
  await setHidden(page, true);
  await setHidden(page, false);
  await expect(page.getByTestId('skeleton')).toHaveCount(3);
  // 짧은 문서에서 사용자가 맨 위로 올린다.
  await page.dispatchEvent('main', 'touchstart');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByTestId('surface')).toHaveAttribute('data-loads', '2', { timeout: 6500 });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
