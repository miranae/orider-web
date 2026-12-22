import { test, expect, type Page } from "@playwright/test";
import { reviewFields, type SourceApplyRequest } from "../../src/services/clubMeetingSourceReview";


// 날짜는 오늘부터 한 주를 보여주므로 시각을 고정한다.
test.beforeEach(async ({ page }) => { await page.clock.setFixedTime("2030-10-20T09:00:00+09:00"); });

async function pickMeetingDay(page: Page, day: string, picker = "#meeting-date") {
  await page.locator(picker).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: day, exact: true }).click();
  await sheet.getByRole("button", { name: "정하기", exact: true }).click();
  await expect(sheet).toHaveCount(0);
}
test("mobile: keyboard-sized viewport keeps the focused meeting field uncovered", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Mobile keyboard layout");
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader");
  await page.getByRole("link", { name: /주말 라이더/ }).click();
  await page.getByRole("link", { name: "모임 만들기", exact: true }).click();
  const field = page.getByRole("textbox", { name: "집결 장소", exact: true });
  await field.focus();
  // Android resize 방식으로 키보드가 차지한 높이를 제외한다.
  await page.setViewportSize({ width: 390, height: 300 });
  await field.fill("반포 한강공원");
  await field.evaluate(node => node.scrollIntoView({ block: "end" }));
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("반포 한강공원");
  await expect.poll(() => field.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node;
  })).toBe(true);
  await page.screenshot({ path: info.outputPath("keyboard-input.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  const preview = page.getByRole("button", { name: "모집글 미리보기", exact: true });
  await preview.focus();
  await expect(preview).toBeInViewport();
});

for (const lang of ["ko", "en"]) {
  test(`${lang}: one coherent club-to-meeting flow`, async ({ page }, info) => {
    await page.goto(`/e2e/fixtures/club-meeting-entry.html?lang=${lang}&long=1&role=leader`);
    const clubName = lang === "ko" ? "주말마다 한강을 함께 달리는 라이더와 친구들의 클럽" : "Weekend Riverside Riders and Friends Cycling Club";
    await expect(page.getByRole("link", { name: lang === "ko" ? "모임 만들기" : "Create a meeting", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: new RegExp(clubName) }).click();
    await expect(page.getByTestId("flow-location")).toHaveText(`/${lang}/club/fixture`);
    const create = page.getByRole("link", { name: lang === "ko" ? "모임 만들기" : "Create a meeting", exact: true });
    await expect(create).toHaveCount(1);
    await expect(create).toBeInViewport();
    await expect(page.getByRole("link", { name: lang === "ko" ? "모임" : "Meetings", exact: true })).toHaveAttribute("aria-current", "page");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`${lang}-meetings.png`), fullPage: true, animations: "disabled" });
    await create.click();
    await expect(page.getByTestId("flow-location")).toHaveText(`/${lang}/club/fixture/meetings/new`);
    await expect(page.locator(".cp-form-panel form")).toBeVisible();
    await expect(page.getByRole("link", { name: lang === "ko" ? "모임 만들기" : "Create a meeting", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: lang === "ko" ? "닫고 나중에 계속" : "Continue later", exact: true }).click();
    await expect(page.getByTestId("flow-location")).toHaveText(`/${lang}/club/fixture`);
    await expect(create).toBeVisible();
  });
}

test("ko: 실내·실외를 먼저 고르고 그에 맞는 코스만 고른다 (#1779)", async ({ page }, info) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader");
  await page.getByRole("link", { name: /주말 라이더/ }).click();
  await page.getByRole("link", { name: "모임 만들기", exact: true }).click();
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled" });
  const tabs = page.getByRole("tab");
  // 신규 모임은 실외를 기본 선택한다.
  await expect(page.getByRole("radio", { name: /실외/ })).toBeChecked();
  await expect(tabs).toHaveText(["기존 코스 가져오기", "GPX로 준비하기", "세그먼트로 준비하기"]);
  await shot("01-venue-first");

  await page.getByRole("radio", { name: /실내/ }).check();
  await expect(tabs).toHaveText(["앱 실내 코스"]);
  await expect(page.getByRole("textbox", { name: "집결 장소", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "출발 일시 (필수)", exact: true })).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "한강 자전거길" }).getByRole("button", { name: "이 코스 가져오기" }).click();
  await expect(page.locator(".cp-imported-summary")).toContainText("한강 자전거길");
  // 빈 모임 이름은 코스 이름으로 채운다.
  await expect(page.getByRole("textbox", { name: "모임 이름", exact: true })).toHaveValue("한강 자전거길");
  await shot("02-indoor-course");

  // 실외로 바꾸면 내장 코스는 쓸 수 없다 — 확인을 받고 비운다.
  await page.getByRole("radio", { name: /실외/ }).click();
  const confirm = page.getByRole("region", { name: "실내·실외 변경 확인" });
  await expect(confirm).toContainText("한강 자전거길");
  await shot("03-venue-switch-confirm");
  await confirm.getByRole("button", { name: "실외로 바꾸고 코스 비우기" }).click();
  await expect(tabs).toHaveText(["기존 코스 가져오기", "GPX로 준비하기", "세그먼트로 준비하기"]);
  await expect(page.locator(".cp-imported-summary")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "집결 장소", exact: true })).toBeVisible();
  await shot("04-outdoor");

  // 다시 실내로 — 코스가 없으니 묻지 않는다. 코스 없이 미리보기를 누르면 넘어가지 않고 이유를 알린다.
  await page.getByRole("radio", { name: /실내/ }).check();
  // 코스 이름으로 채워 둔 모임 이름은 코스와 함께 비워졌다. 주최자가 적은 이름은 코스를 골라도 그대로다.
  const title = page.getByRole("textbox", { name: "모임 이름", exact: true });
  await expect(title).toHaveValue("");
  await title.fill("토요 실내 번개");
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
  await expect(page.getByRole("alert").first()).toContainText("실내 모임은 코스 경로가 필요해요");
  await expect(page.getByRole("button", { name: "모집 시작", exact: true })).toHaveCount(0);
  await page.getByRole("listitem").filter({ hasText: "남산 순환로" }).getByRole("button", { name: "이 코스 가져오기" }).click();
  await expect(page.locator(".cp-imported-summary")).toContainText("남산 순환로");
  await expect(title).toHaveValue("토요 실내 번개");
  await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
  const start = page.getByRole("button", { name: "모집 시작", exact: true });
  await expect(start).toBeDisabled();
  await expect(page.getByText("2030-10-25 (금) 20:00에 개최하는 모임이 맞습니다.")).toBeVisible();
  // 코스가 확정으로 게시된다 — 「최종 코스 준비 중」 칩이 없다.
  await expect(page.getByText("최종 코스 준비 중")).toHaveCount(0);
  await expect(page.locator(".cp-review-summary")).not.toContainText("안내 없음");
  await expect(page.locator(".cp-review-summary")).not.toContainText("집결 장소");
  await page.getByRole("checkbox").check();
  await expect(start).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot("05-preview");
  expect(pageErrors).toEqual([]);
});

test("ko: 실외 GPX의 실제 출발 장소를 집결 장소와 미리보기에 반영한다 (#1779)", async ({ page }) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader");
  await page.getByRole("link", { name: /주말 라이더/ }).click();
  await page.getByRole("link", { name: "모임 만들기", exact: true }).click();
  await page.getByRole("radio", { name: /실외/ }).check();
  await page.getByRole("tab", {name: "GPX로 준비하기"}).click();
  const track = Array.from({ length: 60 }, (_, i) => `<trkpt lat="${37.5 + i * .00018}" lon="127"/>`).join("");
  await page.locator('input[type="file"]').setInputFiles({
    name: "start-point.gpx", mimeType: "application/gpx+xml",
    buffer: Buffer.from(`<gpx><wpt lat="37.5" lon="127.0001"><name>근처 카페</name></wpt><wpt lat="37.5" lon="127"><name>강변공원 북문</name></wpt><trk><name>강변 코스</name><trkseg>${track}</trkseg></trk></gpx>`),
  });
  const courseStart = page.getByRole("checkbox", { name: "코스 출발 지점에서 모여요" });
  await expect(courseStart).toBeChecked();
  await expect(courseStart).toHaveAccessibleDescription("강변공원 북문");
  await expect(page.locator(".cp-place-fixed").getByText("강변공원 북문", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "카카오맵", exact: true })).toHaveAttribute("href", /37\.5,127$/);
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
  await expect(page.locator(".cp-review-summary")).toContainText("강변공원 북문");
});

test("실외 모임의 고도표를 터치한 뒤 생성한 모임 상세를 연다 (#2362)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && message.text().includes("Maximum update depth")) errors.push(message.text());
  });
  const embedded = info.project.name === "mobile";
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko" + (embedded ? "&embed" : ""));
  if (!embedded) {
    await page.getByRole("link", { name: /주말 라이더/ }).click();
    await page.getByRole("link", { name: "모임 만들기", exact: true }).click();
  }
  await page.getByRole("radio", { name: /실외/ }).check();
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("textbox", { name: "집결 장소", exact: true }).fill("광장");
  await page.getByRole("textbox", { name: "모임 이름", exact: true }).fill("테스트 라이딩");
  await page.getByRole("button", { name: "이 코스 가져오기" }).click();
  await expect(page.locator(".cp-imported-summary")).toContainText("강변 한 바퀴");
  await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
  // 스크롤을 시작한 손가락이 고도표에 닿는다. Chart.js는 갱신할 때 마지막 터치를 다시 전달한다.
  const chart = page.locator(".cp-elevation-profile canvas");
  await chart.scrollIntoViewIfNeeded();
  await chart.evaluate(canvas => {
    const box = canvas.getBoundingClientRect();
    const touch = new Touch({ identifier: 0, target: canvas, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
    canvas.dispatchEvent(new TouchEvent("touchstart", { touches: [touch], bubbles: true }));
  });
  await page.getByRole("checkbox").check();
  await page.screenshot({ path: info.outputPath("preview.png") });
  await page.getByRole("button", { name: "모집 시작", exact: true }).click();
  const detail = embedded ? "/ko/embed/event/meeting/fixture/created" : "/ko/club/fixture/meetings/created";
  await expect(page).toHaveURL(detail);
  await expect(page.getByTestId("flow-location")).toHaveText(detail);
  await expect(page.getByRole("heading", { level: 1, name: "테스트 라이딩" })).toBeVisible();
  await expect(page.getByText("모집 중", { exact: true })).toBeVisible();
  await expect(page.getByText("게시 전 미리보기")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "모집 시작", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath("detail.png"), animations: "disabled" });
});

test("끝난 실외 모임을 코스 없이 새 날짜로 다시 연다", async ({ page }, info) => {
  const embedded = info.project.name === "mobile";
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&past" + (embedded ? "&embed" : ""));
  await expect(page.getByText("표시할 공동 기록이 없어요.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("closed-meeting.png"), fullPage: true });
  await page.getByRole("link", { name: "다음 모임 열기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "지난 강변 모임" })).toBeVisible();
  const publish = page.getByRole("button", { name: "모집 시작" });
  await expect(publish).toBeDisabled();
  await pickMeetingDay(page, "10월 25일 (금)", "#reopen-date");
  await expect(page.getByText("2030-10-25 (금) 06:45", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("reopen.png"), fullPage: true });
  await publish.click();
  await expect(page).toHaveURL(embedded ? "/ko/embed/event/meeting/fixture/created" : "/ko/club/fixture/meetings/created");
  await expect(page.getByRole("heading", { level: 1, name: "지난 강변 모임" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "등록된 코스가 없어요" })).toBeVisible();
  await expect(page.getByText("최종 코스 준비 중")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outdoor-without-course.png"), fullPage: true });
});

test.describe("Mobile date confirmation", () => {
  test.use({ hasTouch: true });

  for (const { name, width, height, lang, embedded } of [
    { name: "web", width: 390, height: 844, lang: "ko", embedded: false },
    { name: "embedded", width: 390, height: 844, lang: "ko", embedded: true },
    { name: "small-english", width: 320, height: 568, lang: "en", embedded: false },
  ]) {
    test(`mobile: long meeting preview keeps date confirmation beside publish (${name})`, async ({ page }, info) => {
      test.skip(info.project.name !== "mobile", "Mobile preview layout");
      await page.setViewportSize({ width, height });
      const shell = embedded ? "embed" : "mobile-shell";
      const failure = name === "web" ? "&fail-first-create" : "";
      await page.goto(`/e2e/fixtures/club-meeting-entry.html?lang=${lang}&role=leader&${shell}${failure}`);
      const ko = lang === "ko";
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      if (!embedded) {
        await page.getByRole("link", { name: ko ? /주말 라이더/ : /Weekend/ }).click();
        await page.getByRole("link", { name: ko ? "모임 만들기" : "Create a meeting", exact: true }).click();
      }

      await page.getByRole("radio", { name: ko ? "실내" : "Indoor", exact: true }).check();
      await page.getByRole("listitem").filter({ hasText: /남산 순환로|Namsan/ })
        .getByRole("button", { name: ko ? "이 코스 가져오기" : "Import this course" }).click();
      if (ko) {
        await pickMeetingDay(page, "10월 25일 (금)");
      } else {
        await button("Start date and time").click();
        await page.getByRole("dialog").getByRole("button", { name: /Oct.*25|25.*Oct/ }).click();
        await button("Set").click();
      }
      await page.getByText(ko ? "자세한 설정" : "More settings", { exact: true }).click();
      await page.getByRole("textbox", { name: ko ? "모집 소개" : "Invitation", exact: true })
        .fill((ko ? "실내 코스에서 함께 달립니다. 출발 전에 앱에서 트레이너 연결을 확인해 주세요. "
          : "We will ride the indoor course together. Before the start, check your trainer connection in the app. ").repeat(40));
      await button(ko ? "모집글 미리보기" : "Preview invitation").click();

      const check = page.getByRole("checkbox", { name: /2030-10-25/ });
      const label = page.getByText(ko ? /에 개최하는 모임이 맞습니다/ : /is the correct date and time/);
      const edit = button(ko ? "더 수정하기" : "Keep editing");
      const publish = button(ko ? "모집 시작" : "Publish meeting");
      await expect(check).not.toBeChecked();
      await expect(publish).toBeDisabled();
      await page.screenshot({ path: info.outputPath("before-confirmation.png"), animations: "disabled" });

      const scroller = page.locator(embedded ? "html" : ".site-main");
      expect(await scroller.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(height);
      const limit = embedded ? height - 34 : (await page.locator(".mobile-tab-bar").boundingBox())!.y;
      for (const control of [check, label, edit, publish]) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(limit);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      if (embedded) {
        const box = (await publish.boundingBox())!;
        expect(limit - box.y - box.height).toBeLessThan(34);
      }
      for (const control of [check, label]) {
        expect(await control.evaluate(node => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

      await label.tap();
      await expect(check).toBeChecked();
      await expect(publish).toBeEnabled();
      await scroller.evaluate(node => node.scrollTo(0, node.scrollHeight));
      const details = page.getByRole("region", { name: ko ? "모집 운영 안내" : "Registration details" });
      const detailsBox = (await details.boundingBox())!;
      expect(detailsBox.y + detailsBox.height).toBeLessThanOrEqual((await label.boundingBox())!.y);
      await page.screenshot({ path: info.outputPath("end-of-preview.png"), animations: "disabled" });

      if (name === "web") {
        await edit.click();
        await pickMeetingDay(page, "10월 24일 (목)");
        await button("모집글 미리보기").click();
        const changedCheck = page.getByRole("checkbox", { name: /2030-10-24/ });
        await expect(changedCheck).not.toBeChecked();
        await expect(publish).toBeDisabled();
        await changedCheck.focus();
        await page.keyboard.press("Space");
        await expect(publish).toBeEnabled();

        // Submit while the end of the long preview is outside the scrollport.
        await scroller.evaluate(node => node.scrollTo(0, 0));
        await publish.tap();
        const error = page.getByRole("alert").filter({ hasText: "저장 또는 최신 상태 확인에 실패했어요." });
        await expect(error).toBeInViewport({ ratio: 1 });
        const errorBox = (await error.boundingBox())!;
        expect(errorBox.y + errorBox.height).toBeLessThanOrEqual((await label.boundingBox())!.y);
        await expect(changedCheck).toBeChecked();
        await expect(publish).toBeEnabled();
        await publish.tap();
        await expect(page).toHaveURL("/ko/club/fixture/meetings/created");
      }
    });
  }
});

test("departure details keep attendance visible and link to the saved meetup editor", async ({ page }, info) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?departure");
  await expect(page.getByText("강변공원 광장", { exact: true })).toBeInViewport();
  await expect(page.getByText("2030-10-26", { exact: false })).toBeInViewport();
  await expect(page.getByRole("button", { name: "참석 취소" })).toBeInViewport();
  await expect(page.getByText("내 합류 · 08:30 · 방아교")).toBeVisible();
  await expect(page.getByText("내 조 · 1조 · 내가 조장")).toBeVisible();
  await expect(page.getByText("자리 제안 응답 대기")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: info.outputPath("departure-summary.png"), animations: "disabled" });

  const change = page.getByRole("link", { name: "합류 변경" });
  await change.press("Enter");
  const select = page.getByRole("combobox", { name: "합류 지점" });
  await expect(select).toBeFocused();
  await expect(select).toHaveValue("bridge");
  await change.press("Enter");
  await expect(select).toBeFocused();
});

test("host can open pending offers by keyboard and sees them expire", async ({ page }) => {
  await page.clock.install({ time: "2030-10-20T09:00:00+09:00" });
  await page.goto("/e2e/fixtures/club-meeting-entry.html?departure&role=leader");
  const manage = page.locator("#meeting-host-tools");
  await expect(manage).toHaveJSProperty("open", false);
  await expect(page.getByRole("link", { name: "현재 페이지 공지 미확인 1" })).toBeVisible();
  await page.getByRole("link", { name: "자리 제안 응답 대기 1" }).press("Enter");
  await expect(manage).toHaveJSProperty("open", true);
  await expect(page.locator("#meeting-offers")).toBeFocused();
  await expect(page.locator("#meeting-offers").getByText(/제안받은 회원/)).toBeVisible();
  await page.clock.fastForward(60_000);
  await expect(page.locator("#meeting-offers")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "자리 제안 응답 대기 1" })).toHaveCount(0);
});

for (const outcome of ["open", "cancelled"]) {
  test(`lost cancellation response keeps departure hidden until a fresh ${outcome} detail`, async ({ page }, info) => {
    await page.goto(`/e2e/fixtures/club-meeting-entry.html?departure&role=leader&lost-cancellation-response=${outcome}#meeting-host-tools`);
    const maps = page.getByRole("link", { name: /카카오맵|네이버 지도/ });
    const actions = page.getByRole("button", { name: /참석 취소|캘린더에 추가/ });
    await expect(maps).toHaveCount(2);
    await expect(actions).toHaveCount(2);

    const cancel = page.getByRole("button", { name: "모임 전체 취소", exact: true });
    await cancel.press("Enter");
    await page.getByLabel("취소 사유").fill("우천");
    await page.getByRole("button", { name: "전체 취소 확정" }).press("Enter");

    const retry = page.getByRole("alert").getByRole("button", { name: "최신 상태 다시 확인" });
    await expect(retry).toBeEnabled();
    await expect(cancel).toBeDisabled();
    await expect(maps).toHaveCount(0);
    await expect(actions).toHaveCount(0);
    await retry.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("cancellation-unconfirmed.png"), animations: "disabled" });

    await retry.press("Enter");
    await expect(retry).toHaveCount(0);
    await expect(maps).toHaveCount(outcome === "open" ? 2 : 0);
    await expect(actions).toHaveCount(outcome === "open" ? 2 : 0);
    if (outcome === "cancelled") {
      await expect(page.getByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
      await expect(page.getByText("우천", { exact: true })).toBeVisible();
    }
  });
}

test("cancelled departure retains the notice and place without directions", async ({ page }, info) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?departure&cancelled");
  await expect(page.getByText("강변공원 광장", { exact: true })).toBeInViewport();
  await expect(page.getByRole("link", { name: /카카오맵|네이버 지도/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /참석 취소|캘린더에 추가/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "우천으로 전체 취소" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("departure-cancelled.png"), animations: "disabled" });
});

test("an outdoor conversion creates a separate indoor meeting and recovers the same saved request from another tab", async ({ page, context }, info) => {
  const entry = "/e2e/fixtures/club-meeting-entry.html?lang=ko&departure=1&converted=lara&cancelled=1&fail-first-create=1";
  await page.goto(entry);
  await expect(page.getByText("우천으로 전체 취소")).toBeVisible();
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  await expect(page.getByRole("radio", { name: /실외/ })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveText(["앱 실내 코스"]);
  await page.getByRole("listitem").filter({ hasText: "남산 순환로" })
    .getByRole("button", { name: "이 코스 가져오기" }).click();
  await expect(page.locator(".cp-imported-summary")).toContainText("남산 순환로");
  await page.getByRole("spinbutton", { name: "예상 주행 시간(분)" }).fill("45");
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("button", { name: "모집글 미리보기" }).click();
  await expect(page.getByText(/예상 주행 시간 45분/)).toBeVisible();
  await expect(page.getByText(/실내 자전거와 트레이너를 연결/)).toBeVisible();
  await expect(page.getByText(/강변공원 광장|방아교/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("indoor-follow-up-preview.png"), fullPage: true });
  await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
  await page.getByRole("button", { name: "모집 시작" }).click();
  await expect(page.getByRole("button", { name: "저장 결과 확인" })).toBeVisible();

  const other = await context.newPage();
  await other.clock.setFixedTime("2030-10-20T09:00:00+09:00");
  await other.goto(entry + "&follow-up=1&role=leader");
  await expect(other.getByRole("textbox", { name: "모임 이름" })).toBeVisible();
  await expect(other.getByRole("button", { name: "저장 결과 확인" })).toHaveCount(0);
  await other.goto(entry + "&follow-up=1");
  await other.getByRole("button", { name: "저장 결과 확인" }).click();
  await expect(other.getByTestId("flow-location")).toHaveText("/ko/club/fixture/meetings/created");
  await expect(other.getByRole("heading", { name: "주말 강변 라이딩 · 가상라이딩" })).toBeVisible();
  await expect(other.getByText(/예상 주행 시간 45분/)).toBeVisible();
  await expect(other.getByText(/강변공원 광장|방아교/)).toHaveCount(0);
  await page.bringToFront();
  await page.getByRole("button", { name: "저장 결과 확인" }).click();
  await expect(page.getByTestId("flow-location")).toHaveText("/ko/club/fixture/meetings/created");
  await page.goto(entry);
  await expect(page.getByText("우천으로 전체 취소")).toBeVisible();
  await expect(page.getByText("강변공원 광장", { exact: true }).first()).toBeVisible();
});

test("the converted-source action is offered to members for open and finished outdoor meetings only with provenance", async ({ page }) => {
  const entry = "/e2e/fixtures/club-meeting-entry.html?lang=ko&departure=1";
  await page.goto(entry);
  await expect(page.getByRole("link", { name: "가상라이딩 새로 만들기" })).toHaveCount(0);
  await page.goto(entry + "&follow-up=1");
  await expect(page.getByText("이 모임에서 가상라이딩을 개설할 수 없어요.")).toBeVisible();
  await page.goto(entry + "&converted=workshop");
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  await expect(page.getByText(/진행 예정/)).toBeVisible();
  const otherAccount = entry + "&converted=workshop&finished=1&mapped-course=1&role=leader";
  await page.goto(otherAccount);
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  await expect(page.getByText(/· 종료/)).toBeVisible();
  await expect(page.locator(".cp-imported-summary")).toContainText("한강 자전거길");
});

test("converted follow-ups stay in the club and event embeds and open the new native detail", async ({ page }, info) => {
  const inEvent = info.project.name === "desktop";
  const entry = "/e2e/fixtures/club-meeting-entry.html?lang=ko&embed&departure&converted=workshop&mapped-course";
  await page.goto(inEvent ? entry + "&event-embed" : entry);
  const originalPath = inEvent ? "/ko/embed/event/departure/meeting/fixture/departure" : "/ko/embed/clubs/fixture/meetings/departure";
  await expect(page.getByTestId("flow-location")).toHaveText(originalPath);
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  const draft = new URL(page.url());
  expect(draft.pathname).toBe(inEvent ? originalPath + "/indoor" : "/ko/embed/clubs/fixture/meetings/new");
  expect([...draft.searchParams]).toEqual([["from", "departure"], ["purpose", "indoor"]]);
  await expect(page.locator(".cp-imported-summary")).toContainText("한강 자전거길");
  await page.goBack();
  await expect(page.getByTestId("flow-location")).toHaveText(originalPath);
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  await page.getByRole("spinbutton", { name: "예상 주행 시간(분)" }).fill("45");
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("button", { name: "모집글 미리보기" }).click();
  await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
  await page.screenshot({ path: info.outputPath("converted-indoor-embed.png"), fullPage: true });
  await page.getByRole("button", { name: "모집 시작" }).click();
  await expect(page).toHaveURL(/\/embed\/event\/(?:created\/)?meeting\/fixture\/created$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "주말 강변 라이딩 · 가상라이딩" })).toBeVisible();
});

test("a definitive indoor creation rejection restores an editable draft", async ({ page }) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&departure=1&converted=lara&mapped-course=1&reject-first-create=1");
  await page.getByRole("link", { name: "가상라이딩 새로 만들기" }).click();
  await expect(page.locator(".cp-imported-summary")).toContainText("한강 자전거길");
  await page.getByRole("textbox", { name: "모임 이름" }).fill("우천 대체 실내 모임");
  await page.getByRole("spinbutton", { name: "예상 주행 시간(분)" }).fill("45");
  await pickMeetingDay(page, "10월 25일 (금)");
  await page.getByRole("button", { name: "모집글 미리보기" }).click();
  await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
  await page.getByRole("button", { name: "모집 시작" }).click();
  await expect(page.getByRole("textbox", { name: "모임 이름" })).toHaveValue("우천 대체 실내 모임");
  await expect(page.getByRole("spinbutton", { name: "예상 주행 시간(분)" })).toHaveValue("45");
  await expect(page.getByRole("button", { name: "저장 결과 확인" })).toHaveCount(0);
  await pickMeetingDay(page, "10월 26일 (토)");
  await page.getByRole("button", { name: "모집글 미리보기" }).click();
  await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
  await page.getByRole("button", { name: "모집 시작" }).click();
  await expect(page.getByTestId("flow-location")).toHaveText("/ko/club/fixture/meetings/created");
});

test("Lara list and calendar open the same recovery draft", async ({ page }, info) => {
  const modern = info.project.name === "mobile";
  await page.goto(`/e2e/fixtures/club-meeting-entry.html?lang=ko&lara${modern ? "&modern" : ""}`);
  const newMeeting = page.getByRole("link", { name: "모임 만들기", exact: true });
  await newMeeting.click();
  await page.getByRole("textbox", { name: "모임 이름", exact: true }).fill("기존 일반 초안");
  await page.getByRole("button", { name: "닫고 나중에 계속", exact: true }).click();
  const title = page.getByRole("link", { name: "강변 투어", exact: true }).first();
  await expect(title).toHaveAttribute("href", modern
    ? "https://cafe.naver.com/f-e/cafes/30162577/articles/31371?menuid=47"
    : "https://cafe.naver.com/clublara/31371");
  const convert = page.getByRole("button", { name: "오라이더 모임으로 만들기", exact: true });
  await convert.first().click();
  await expect(page).toHaveURL(/laraArticle=31371/);
  const name = page.getByRole("textbox", { name: "모임 이름", exact: true });
  await expect(name).toHaveValue("강변 투어");
  await name.fill("작성 중인 투어");
  const pasted = "집결 시간: 오전 7:10\n집결 장소: 잠수교 북단\n거리: 75 km\n평속: 27 km/h\n정원: 17명\n전문 비저장 확인";
  await page.getByRole("textbox", { name: "원문 본문 붙여넣기" }).fill(pasted);
  await page.getByRole("button", { name: "2030-10-25", exact: true }).click();
  await page.getByRole("button", { name: "07:10", exact: true }).click();
  await page.getByRole("button", { name: "잠수교 북단", exact: true }).click();
  await page.getByRole("button", { name: "17", exact: true }).click();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("전문 비저장 확인");
  await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
  await expect(page.getByRole("button", { name: "모임 만들기", exact: true })).toBeDisabled();
  await expect(page.getByLabel("참가 신청 방식")).toHaveValue("external");
  await expect(page.getByText("외부 모집 마감", { exact: true })).not.toHaveCount(0);
  await page.screenshot({ path: info.outputPath("lara-preview.png"), fullPage: true, animations: "disabled" });
  await page.getByRole("link", { name: "← 모임 목록", exact: true }).click();
  await page.getByRole("button", { name: "달력", exact: true }).click();
  const selectedDay = page.getByRole("button", { name: /10월 26일.*1개 일정/ });
  await selectedDay.click();
  await expect(selectedDay).toHaveAttribute("aria-pressed", "true");
  await expect(convert).toHaveCount(1);
  await convert.click();
  await expect(page).toHaveURL(/sourceDate=2030-10-26/);
  await expect(name).toHaveValue("작성 중인 투어");
  await expect(page.getByRole("textbox", { name: "원문 본문 붙여넣기" })).toHaveValue("");
  await page.getByRole("link", { name: "← 모임 목록", exact: true }).click();
  await expect(page.getByRole("button", { name: "달력", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /10월 26일.*1개 일정/ })).toHaveAttribute("aria-pressed", "true");
  await newMeeting.click();
  await expect(name).toHaveValue("기존 일반 초안");
});

for (const scenario of ["save", "lose-source-response", "cancel-before-save", "denied-before-save"] as const) {
  test(`Lara source conversion: ${scenario}`, async ({ page }, info) => {
    await page.goto(`/e2e/fixtures/club-meeting-entry.html?lang=ko&lara&modern&${scenario}`);
    await page.getByRole("button", { name: "오라이더 모임으로 만들기", exact: true }).first().click();
    await page.getByRole("textbox", { name: "원문 본문 붙여넣기" }).fill("집결 시간: 07:10\n집결 장소: 잠수교 북단");
    await page.getByRole("button", { name: "2030-10-25", exact: true }).click();
    await page.getByRole("button", { name: "07:10", exact: true }).click();
    await page.getByRole("button", { name: "잠수교 북단", exact: true }).click();
    await page.getByRole("button", { name: "모집글 미리보기", exact: true }).click();
    await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
    const submit = page.getByRole("button", { name: "모임 만들기", exact: true });
    await expect(submit).toBeEnabled();
    await submit.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    if (scenario === "denied-before-save") {
      await expect(page.getByText("모임을 만들 권한을 확인할 수 없어요.", { exact: true })).toBeVisible();
      await expect(submit).toHaveCount(0);
      await expect(page).toHaveURL(/meetings\/new/);
      expect(await page.evaluate(() => localStorage.getItem("fixture.lara.created"))).toBeNull();
      expect(await page.evaluate(() => JSON.stringify(localStorage))).toContain("잠수교 북단");
      return;
    }
    if (scenario === "cancel-before-save") {
      await expect(page.getByRole("alert").filter({ hasText: "저장 전에 원문에 취소" })).toBeVisible();
      await expect(submit).toBeDisabled();
      await expect(page).toHaveURL(/meetings\/new/);
      expect(await page.evaluate(() => localStorage.getItem("fixture.lara.created"))).toBeNull();
      return;
    }
    if (scenario === "lose-source-response") {
      const retry = page.getByRole("button", { name: "저장 결과 확인" });
      await expect(retry).toBeVisible();
      const location = new URL(page.url());
      location.searchParams.set("sourceDate", "2030-10-26");
      await page.goto(`/e2e/fixtures/club-meeting-entry.html?lang=ko&lara&modern&${scenario}&resume=${encodeURIComponent(location.pathname + location.search)}`);
      await retry.click();
      await expect(page.getByRole("status").filter({ hasText: "이미 연결된 모임" })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "강변 투어", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "외부 신청처" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "내 참석" })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("fixture.lara.calls"))).toBe(scenario === "save" ? "1" : "2");
    await page.screenshot({ path: info.outputPath("lara-external-detail.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("link", { name: "← 모임 목록", exact: true }).click();
    await expect(page.getByRole("button", { name: "모임 보기", exact: true }).first()).toBeVisible();
  });
}

test("Lara embedded conversion returns to the selected schedule without leaving the club surface", async ({ page }) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&lara&embed&cancelled");
  const calendar = page.getByRole("button", { name: "달력", exact: true });
  const selectedDay = page.getByRole("button", { name: /10월 25일.*1개 일정/ });
  await calendar.click();
  await selectedDay.click();
  await expect(selectedDay).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "오라이더 모임으로 만들기", exact: true }).click();
  await expect(page).toHaveURL(/\/embed\/clubs\/club-lara\/meetings\/new\?laraArticle=31371/);
  await expect(page.getByRole("status").filter({ hasText: "원문에 취소로 표시된 모임" })).toBeVisible();
  await page.getByRole("button", { name: "닫고 나중에 계속", exact: true }).click();
  await expect(page).toHaveURL(/\/embed\/clubs\/club-lara\?[^/]*cafeDate=2030-10-25/);
  await expect(selectedDay).toHaveAttribute("aria-pressed", "true");
});

test("마감 후 기존 제안을 보존하고 증원과 재개 후 기존 조를 검토한다", async ({ page }, info) => {
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&departure&replacement#meeting-host-tools");
  const tools = page.locator("#meeting-host-tools");
  const recruitment = tools.locator("#meeting-recruitment");
  await recruitment.selectOption("closed");
  await tools.getByRole("button", { name: "모집 변경 저장" }).click();
  await expect(recruitment).toHaveValue("closed");
  await tools.getByRole("button", { name: "최종 마감", exact: true }).click();
  await expect(tools.getByText(/유효 제안 1건/)).toBeVisible();
  await tools.screenshot({ path: info.outputPath("final-close-review.png"), animations: "disabled" });
  await tools.getByRole("button", { name: "모집 변경 저장" }).click();
  await expect(tools.getByRole("button", { name: "기존 대기자 충원만 재개" })).toBeVisible();

  await page.getByRole("button", { name: "모임 수정", exact: true }).click();
  await page.getByText("자세한 설정", { exact: true }).click();
  await page.getByRole("spinbutton", { name: "정원", exact: true }).fill("16");
  await page.getByRole("button", { name: /미리보기/ }).click();
  const capacity = page.getByRole("region", { name: "정원 변경 영향 미리보기" });
  await expect(capacity.getByText(/확정 참석 9명 · 유효 제안 1건 · 제안 전 대기 6명/)).toBeVisible();
  await expect(capacity.getByText("잔여석 0석 → 6석")).toBeVisible();
  await capacity.screenshot({ path: info.outputPath("capacity-review.png") });
  await page.getByRole("button", { name: "변경 내용 저장" }).click();

  await page.getByText("모임 관리", { exact: true }).click();
  await tools.getByRole("button", { name: "기존 대기자 충원만 재개" }).click();
  await tools.getByRole("button", { name: "모집 변경 저장" }).click();
  await expect(tools.getByRole("status").filter({ hasText: /자리 제안 6건/ })).toBeVisible();
  await tools.getByRole("link", { name: "조 편성 검토" }).click();
  const teams = page.locator("#meeting-teams");
  await expect(teams.getByRole("heading", { name: "3조", exact: true })).toBeVisible();
  await expect(teams.getByText(/미배정/).first()).toBeVisible();
});

for (const concurrent of [false, true]) {
  test(concurrent ? "동시 정원 변경을 감지하고 편집 초안을 보존한다"
    : "같은 revision의 상세 재조회 도중 제안이 만료되면 증원을 다시 확인한다", async ({ page }, info) => {
    const now = new Date("2030-10-19T00:00:00Z");
    await page.clock.setFixedTime(now);
    await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&departure&replacement&delay-capacity-read"
      + (concurrent ? "&concurrent-capacity-edit" : ""));
    await page.getByRole("button", { name: "모임 수정", exact: true }).click();
    await page.getByRole("textbox", { name: "모임 이름", exact: true }).fill("증원 검토용 모임");
    await page.getByText("자세한 설정", { exact: true }).click();
    await page.getByRole("spinbutton", { name: "정원", exact: true }).fill("16");
    await page.getByRole("button", { name: /미리보기/ }).click();
    const capacity = page.getByRole("region", { name: "정원 변경 영향 미리보기" });
    await expect(capacity.getByText("잔여석 0석 → 6석")).toBeVisible();
    const save = page.getByRole("button", { name: "변경 내용 저장" });
    await save.click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("fixture.capacity.read"))).toBe("pending");
    await expect(save).toBeDisabled();
    await page.clock.setFixedTime(new Date(+now + 30 * 60_000));
    await page.evaluate(() => window.dispatchEvent(new Event("fixture:release-capacity-read")));

    if (concurrent) {
      await expect(save).toBeDisabled();
      await page.getByRole("button", { name: "최신 버전으로 변경 내용 검토" }).click();
      await expect(page.getByRole("alert").filter({ hasText: /같은 항목이 변경/ })).toBeVisible();
      await expect(capacity.getByText("잔여석 3석 → 7석")).toBeVisible();
      await expect(page.getByText("증원 검토용 모임").first()).toBeVisible();
      expect(await page.evaluate(() => sessionStorage.getItem("fixture.capacity.saved"))).toBeNull();
      return;
    }
    const warning = page.getByRole("alert").filter({ hasText: /최신 정원 미리보기를 확인/ });
    await expect(warning).toBeVisible();
    await expect(capacity.getByText(/유효 제안 0건/)).toBeVisible();
    await expect(capacity.getByText("잔여석 1석 → 7석")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("fixture.capacity.saved"))).toBeNull();
    await expect(page.getByText("증원 검토용 모임").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("capacity-expiry.png") });
    await save.click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("fixture.capacity.saved"))).toBe("16");
  });
}

for (const historical of [true, false]) {
  test(`Tour08 departure ${historical ? "historical preview" : "save recovery and detail"}`, async ({ page }, info) => {
    // The clock makes the fixed sample historical while keeping the synthetic departure in the future.
    await page.clock.setFixedTime(new Date("2030-10-20T00:00:00Z"));
    const date = historical ? "2026-12-27" : "2099-12-27";
    const base = "/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&tour08&lose-source-response" + (historical ? "&historical" : "&reject-first-source-save");
    const create = "/ko/club/fixture/meetings/new";
    const open = (path: string) => page.goto(base + "&resume=" + encodeURIComponent(path));
    await open(create);
    await page.getByRole("link", { name: "여행공방 상품에서 만들기" }).click();
    const url = "https://www.tour08.co.kr/home/goods_view/index.asp?ts=goods_day&strApart=E&strBpart=1&strCpart=1&goodsNum=6654";
    const sourceUrl = page.getByLabel("여행공방 상품 또는 회차 URL");
    await sourceUrl.fill(url);
    await page.goBack();
    await page.getByRole("link", { name: "여행공방 상품에서 만들기" }).click();
    await expect(sourceUrl).toHaveValue(url);
    await page.getByRole("button", { name: "여행공방 조회" }).click();
    await expect(page.getByRole("button", { name: "선택 회차 확인" })).toBeDisabled();
    await page.getByLabel("출발 회차", { exact: true }).selectOption("265727");
    await page.getByRole("button", { name: "선택 회차 확인" }).click();
    await page.getByLabel("확인한 일정표").fill("영주역 광장에서 자전거를 인수합니다.");
    await page.getByLabel("가는 열차 도착").fill(date + "T15:34");
    await page.getByLabel("라이딩 시작", { exact: true }).fill(date + "T15:40");
    await page.getByLabel("라이딩 출발 장소").fill("영주역 광장");
    await page.getByLabel("라이딩 복귀").fill(date + "T18:10");
    await page.getByLabel("재집결 장소").fill("영주역 자전거 승차장");
    await page.getByLabel("귀경 열차 출발").fill(date + "T18:38");
    await page.getByRole("button", { name: "공통 미리보기로" }).click();
    const introduction = page.getByLabel("모집 소개", { exact: true });
    const introText = "안내 데스크에서 출발 전에 모입니다.";
    await page.getByText("자세한 설정", { exact: true }).click();
    await introduction.fill(introText);
    await page.getByRole("button", { name: "닫고 나중에 계속" }).click();
    await expect(page.getByLabel("라이딩 시작", { exact: true })).toHaveValue(date + "T15:40");
    if (!historical) {
      await page.getByLabel("라이딩 시작", { exact: true }).fill(date + "T15:43");
      await page.getByLabel("라이딩 출발 장소").fill("영주역 동쪽 광장");
    }
    await page.getByRole("button", { name: "공통 미리보기로" }).click();
    await expect(introduction).toHaveValue(introText);
    const preview = page.getByRole("button", { name: "모집글 미리보기" });
    await preview.click();
    await expect(page.getByRole("paragraph").filter({ hasText: "영주역 광장에서 자전거를 인수합니다." })).toBeVisible();
    await expect(page.getByText(/열차 도착.*15:34/)).toBeVisible();
    await expect(page.getByText(/라이딩 복귀.*18:10/)).toBeVisible();
    await expect(page.getByText(/귀경 열차.*18:38/)).toBeVisible();
    await expect(page.getByText(/추천 코스 후보.*22 km.*170 m/)).toBeVisible();
    await expect(page.getByText("외부 모집 유지")).toBeVisible();
    const save = page.getByRole("button", { name: "모임 만들기", exact: true });
    if (historical) {
      await page.getByRole("checkbox", { name: /15:40/ }).check();
      await expect(save).toBeDisabled();
      await expect(page.getByText("출발 시각이 지난 모임입니다.")).toBeVisible();
      await page.screenshot({ path: info.outputPath("tour08-preview.png"), fullPage: true, animations: "disabled" });
      return;
    }
    await page.getByRole("checkbox", { name: /개최하는 모임이 맞습니다/ }).check();
    await expect(page.getByRole("checkbox", { name: /15:43/ })).toBeChecked();
    await save.click();
    await expect(page.getByText(/원문이나 입력값이 바뀌어 저장하지 못했어요/)).toBeVisible();
    await page.getByRole("button", { name: "여행공방 조회" }).click();
    await page.getByRole("button", { name: "공통 미리보기로" }).click();
    await expect(introduction).toHaveValue(introText);
    await preview.click();
    await page.getByRole("checkbox", { name: /15:43/ }).check();
    await save.click();
    await expect(page.getByRole("button", { name: "저장 결과 확인" })).toBeVisible();
    await open(create + "?source=tour08");
    await page.getByRole("button", { name: "저장 결과 확인" }).click();
    await expect(page).toHaveURL(/tour08-created$/);
    await open(create.replace(/new$/, "tour08-created"));
    await page.getByText("모집 소개 전체보기", { exact: true }).click();
    await expect(page.getByText(/라이딩 복귀.*18:10/)).toBeVisible();
    await expect(page.getByText(/재집결 장소.*영주역 자전거 승차장/)).toBeVisible();
    await expect(page.getByText(/영주역 광장에서 자전거를 인수합니다/)).toBeVisible();
    await expect(page.getByText("영주역 동쪽 광장", { exact: true })).toBeVisible();
    await expect(page.getByText("15:43", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "내 참석" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("tour08-detail.png"), fullPage: true, animations: "disabled" });
  });
}

test("a delegated rider can defer and cancel only after the host permits cancellation", async ({ page }, info) => {
  const host = "/e2e/fixtures/club-meeting-entry.html?role=leader&departure&decision";
  const delegate = "/e2e/fixtures/club-meeting-entry.html?delegate-list&departure&decision";
  const openManagement = async () => {
    await page.goto(host, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "모임 관리", exact: true }).click();
  };
  const openDelegated = async () => {
    await page.goto(delegate, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "주말 강변 라이딩" }).click();
    await expect(page.getByRole("button", { name: "보류", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "모임 관리", exact: true })).toHaveCount(0);
  };

  await openManagement();
  await page.getByLabel("클럽 회원 선택").selectOption("fixture-member");
  await expect(page.getByRole("checkbox", { name: "모임 전체 취소 허용" })).not.toBeChecked();
  await page.getByRole("button", { name: "대리 지정" }).click();
  await expect(page.getByText(/대리 라이더 ·/)).toBeVisible();
  await openDelegated();
  await expect(page.getByRole("button", { name: "모임 전체 취소", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "보류", exact: true }).click();
  await page.getByLabel(/다음 판단 일시/).fill("2030-10-26T06:00");
  await page.getByRole("button", { name: "확정", exact: true }).click();
  await expect(page.getByText("출발 판단 보류")).toBeVisible();

  await openManagement();
  await page.getByLabel("클럽 회원 선택").selectOption("fixture-member");
  await page.getByRole("checkbox", { name: "모임 전체 취소 허용" }).check();
  await page.getByRole("button", { name: "대리 교체" }).click();
  await expect(page.getByText("모임 전체 취소 허용", { exact: true }).first()).toBeVisible();
  await openDelegated();
  await page.getByRole("button", { name: "모임 전체 취소", exact: true }).click();
  await page.getByRole("textbox", { name: "취소 사유" }).fill("우천으로 취소합니다.");
  await page.screenshot({ path: info.outputPath("delegate-cancellation.png"), fullPage: true });
  await page.getByRole("button", { name: "확정", exact: true }).click();
  await expect(page.getByText("출발 취소", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "진행", exact: true })).toHaveCount(0);
  await page.goto(host, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("출발 취소", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /길찾기|지도/ })).toHaveCount(0);
});

test("source review selects a single field and recovers a lost response across reload", async ({ page, browser }, info) => {
  const otherContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const other = await otherContext.newPage();
    const entry = "/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&departure&source-review#meeting-host-tools";
    const checkedAt = "2030-10-20T00:00:00.000Z";
    const publicNotice = { linked: false, noticeId: null };
    const observations = {
      time: ["09:00", "09:00", "08:00"],
      meetingPlace: ["강변공원", "강변공원 광장", "잠실대교 북단"],
      scheduleStatus: [null, null, "cancellation_reported"],
    } as Record<string, Array<string | null>>;
    let compares = 0;
    let writes = 0;
    let committed: SourceApplyRequest | undefined;
    let lost = false;
    const result = {
      revision: 2, linkRevision: 2, baselineOnly: [],
      changes: [{ field: "meetingPlace", before: "강변공원 광장", after: "잠실대교 북단" }],
      schedule: { startChanged: false, returnChanged: false, scheduleRevision: 1 },
      departure: { decisionReset: false, delegateCleared: false }, publicNotice,
    };
    for (const client of [page, other]) {
      await client.clock.setFixedTime("2030-10-20T09:00:00+09:00");
      await client.route("**/e2e/source-review/compare", async route => {
        compares++;
        expect(route.request().postDataJSON()).toMatchObject({ contractVersion: 2, sourceKey: "lara:30162577:31371" });
        const items = Object.fromEntries(reviewFields.map(field => {
          const [baseline, current, candidate] = observations[field] ?? [null, null, null];
          return [field, {
            current, baseline: baseline ? { value: baseline, origin: "source", checkedAt } : null,
            candidate: { value: candidate, origin: "source", observedAt: candidate ? checkedAt : null, confirmed: !!candidate },
            changed: !!candidate, allowedActions: !candidate ? [] : field === "scheduleStatus" ? ["keep"] : ["apply", "keep"],
            manualAllowed: false,
          }];
        }));
        await route.fulfill({ json: {
          items, meetingRevision: 1, linkRevision: 1, comparisonToken: "a".repeat(64),
          publicNotice, manual: { allowed: false, reason: "FULL" },
        } });
      });
      await client.route("**/e2e/source-review/apply", async route => {
        const request = route.request().postDataJSON() as SourceApplyRequest;
        if (committed?.requestId === request.requestId) {
          expect(request).toEqual(committed);
          await route.fulfill({ json: result });
        } else if (committed) {
          await route.fulfill({ status: 409, json: { code: "functions/aborted" } });
        } else {
          expect(request).toMatchObject({ meetingRevision: 1, linkRevision: 1, selections: [
            { field: "meetingPlace", action: "apply", origin: "source" },
          ] });
          committed = request;
          writes++;
          lost = true;
          await route.fulfill({ status: 504, json: { code: "functions/deadline-exceeded" } });
        }
      });
      await client.goto(entry, { waitUntil: "domcontentloaded" });
      await expect(client.getByRole("button", { name: "원문 변경 확인" })).toBeVisible();
    }
    expect(compares).toBe(0);
    for (const client of [page, other]) {
      await client.getByRole("button", { name: "원문 변경 확인" }).click();
      await expect(client.getByRole("button", { name: "선택한 항목 저장" })).toBeDisabled();
      await expect(client.getByText("오라이더 값과 원문이 모두 변경되었습니다.")).toBeVisible();
      await client.getByRole("combobox", { name: "집결지 처리 방법" }).selectOption("apply");
    }
    await page.getByRole("combobox", { name: "집결지 처리 방법" }).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("source-review.png"), animations: "disabled" });
    await page.getByRole("button", { name: "선택한 항목 저장" }).click();
    await expect(page.getByRole("button", { name: "저장 결과 확인" })).toBeVisible();
    expect(lost).toBe(true);
    await other.getByRole("button", { name: "선택한 항목 저장" }).click();
    await expect(other.getByRole("alert").filter({ hasText: /다시 비교하고/ })).toBeVisible();
    await expect(other.getByRole("textbox", { name: "모임 변경 정정문" })).toHaveCount(0);
    await page.goto(entry.replace("#", "&finished#"), { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "저장 결과 확인" }).click();
    const correction = page.getByRole("textbox", { name: "모임 변경 정정문" });
    await expect(correction).toHaveValue("모임 변경 정정문\n집결지 · 강변공원 광장 → 잠실대교 북단");
    expect(writes).toBe(1);
    expect(compares).toBe(2);

    await other.getByRole("button", { name: "원문 변경 확인" }).click();
    await other.getByRole("button", { name: "모임 취소 검토" }).click();
    await expect(other.locator("#cancel-reason")).toBeFocused();
    expect(writes).toBe(1);
  } finally {
    await otherContext.close();
  }
});

test("source review keeps the meeting open when only pasted candidates can be checked", async ({ page }) => {
  const publicNotice = { linked: false, noticeId: null };
  await page.route("**/e2e/source-review/compare", route => route.fulfill({ json: {
    meetingRevision: 1, linkRevision: 4, comparisonToken: "b".repeat(64),
    items: Object.fromEntries(reviewFields.map(field => [field, {
      current: field === "meetingPlace" ? "강변공원 광장" : null,
      baseline: null, candidate: { value: null, origin: "source", observedAt: null, confirmed: false },
      changed: false, allowedActions: [], manualAllowed: field === "meetingPlace",
    }])),
    snapshot: null, manual: { allowed: true, reason: "UPSTREAM_FAILURE" }, publicNotice,
  } }));
  await page.route("**/e2e/source-review/apply", async route => {
    expect(route.request().postDataJSON()).toMatchObject({
      manualSource: { kind: "lara", cafeId: "30162577", articleId: "31371" },
      selections: [{ field: "meetingPlace", action: "keep", origin: "manual", value: "잠실대교 북단" }],
    });
    expect(route.request().postData()).not.toContain("우천 취소");
    await route.fulfill({ json: {
      revision: 1, linkRevision: 5, changes: [], baselineOnly: ["meetingPlace"],
      schedule: { startChanged: false, returnChanged: false, scheduleRevision: 1 },
      departure: { decisionReset: false, delegateCleared: false }, publicNotice,
    } });
  });
  await page.goto("/e2e/fixtures/club-meeting-entry.html?lang=ko&role=leader&departure&source-review#meeting-host-tools");
  await page.getByRole("button", { name: "원문 변경 확인" }).click();
  await page.getByRole("textbox", { name: "같은 글 또는 출발 회차의 본문 붙여넣기" })
    .fill("집결 장소: 잠실대교 북단\n우천 취소");
  await expect(page.getByRole("button", { name: "선택한 항목 저장" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "연결된 글 또는 출발 회차의 본문을 확인했습니다." }).check();
  await page.getByRole("combobox", { name: "본문에서 찾은 후보" }).selectOption("잠실대교 북단");
  await page.getByRole("combobox", { name: "집결지 처리 방법" }).selectOption("keep");
  await expect(page.getByRole("button", { name: "모임 취소 검토" })).toHaveCount(0);
  await page.getByRole("button", { name: "선택한 항목 저장" }).click();
  await expect(page.getByText("원문 확인 기준을 저장했습니다.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "모임 변경 정정문" })).toHaveCount(0);
});
