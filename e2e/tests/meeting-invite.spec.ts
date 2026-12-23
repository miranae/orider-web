import { expect, test } from "@playwright/test";
import { createTestUser } from "../fixtures/auth";

async function seedProfile(uid: string) {
  const profile = await fetch(`http://localhost:8080/v1/projects/orider-g1/databases/(default)/documents/users/${uid}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields: {
      nickname: { stringValue: "New rider" },
      onboardingStep: { stringValue: "discipline" },
    } }),
  });
  expect(profile.ok).toBe(true);
}

const invite = "A_z-" + "b".repeat(39);
const meetingPath = "/ko/club/invite-club/meetings/invite-meeting";
const summary = { status: "open", title: "주말 모임", clubName: "테스트 클럽",
  startTimeMs: Date.UTC(2030, 4, 1, 10), course: { venue: "outdoor", distanceKm: 42, elevationGainM: 530 } };

test("restores a private meeting request after reload and offers onboarding after the result", async ({ page }, info) => {
  const email = `invite-${info.project.name}@example.test`;
  const password = "invite-password";
  const { localId } = await createTestUser(email, password, "New rider");
  await seedProfile(localId);
  const requests: unknown[] = [];
  await page.route("**/getClubMeetingInviteSummary", route => route.fulfill({ json: { result: summary } }));
  await page.route("**/joinGroupAndAttendMeeting", route => {
    requests.push(route.request().postDataJSON().data);
    return route.fulfill({ json: { result: { membership: "pending", attendance: "pending_approval", joinRequestId: "request" } } });
  });
  await page.goto(`/ko/m/invite-club/invite-meeting?invite=${invite}`);
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await expect(page.getByRole("heading", { name: summary.title })).toBeVisible({ timeout: 15_000 });
  const installHint = page.getByText(/처음 공유받은 모임 링크/);
  if (info.project.name === "mobile") {
    await expect(page.getByRole("button", { name: "앱에서 열기" })).toBeVisible();
    await expect(installHint).toBeVisible();
  } else {
    await expect(installHint).toHaveCount(0);
  }
  expect(requests).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("meeting-invite.png"), animations: "disabled" });
  const attend = page.getByRole("button", { name: "참석하기", exact: true });
  await attend.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.reload();
  await expect(attend).toBeVisible();
  await page.waitForFunction(() => typeof Reflect.get(window, "__e2eSignIn") === "function");
  await page.evaluate(({ email, password }) => Reflect.get(window, "__e2eSignIn")(email, password), { email, password });
  // An auth state change unrelated to the original dialog cannot authorize attendance.
  await expect(attend).toBeEnabled();
  if (info.project.name === "mobile") await expect(installHint).toBeVisible();
  expect(requests).toHaveLength(0);
  await attend.click();
  await expect(page.getByText("승인되면 자동으로 참석 처리돼요.")).toBeVisible();
  expect(requests).toEqual([{ groupId: "invite-club", meetingId: "invite-meeting",
    requestId: expect.any(String), route: "meeting_link", token: invite }]);
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await page.getByRole("button", { name: "초기 설정 계속하기" }).click();
  await expect(page).toHaveURL(/\/ko\/onboarding\?returnTo=/);
  expect(page.url()).not.toContain(invite);
  await page.getByRole("button", { name: "나중에", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await expect(page.getByText("승인되면 자동으로 참석 처리돼요.")).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("joins and attends immediately after the login started by the invite button", async ({ page }, info) => {
  const email = `invite-popup-${info.project.name}@example.test`;
  const requests: unknown[] = [];
  // The Auth emulator widget works without its optional CDN assets.
  await page.context().route("https://unpkg.com/material-components-web@10/**", route => route.abort());
  await page.context().route("https://fonts.googleapis.com/**", route => route.abort());
  await page.route("**/getClubMeetingInviteSummary", route => {
    expect(route.request().postDataJSON().data).toEqual({ groupId: "invite-club", meetingId: "invite-meeting" });
    return route.fulfill({ json: { result: summary } });
  });
  await page.route("**/joinGroupAndAttendMeeting", async route => {
    requests.push(route.request().postDataJSON().data);
    const idToken = route.request().headers().authorization?.replace(/^Bearer /, "");
    expect(idToken).toBeTruthy();
    const lookup = await fetch("http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:lookup?key=fake-api-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    expect(lookup.ok).toBe(true);
    const { users: [viewer] } = await lookup.json();
    expect(viewer.email).toBe(email);
    await seedProfile(viewer.localId);
    return route.fulfill({ json: { result: { membership: "active", attendance: "attending" } } });
  });

  await page.goto(`/ko/m/invite-club/invite-meeting?invite=${invite}`);
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await expect(page.getByRole("heading", { name: summary.title })).toBeVisible({ timeout: 15_000 });
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "참석하기", exact: true }).click();
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Google로 계속하기" }).click();
  const popup = await popupPromise;
  await expect(popup.locator("#title .js-provider-id")).toHaveText(/^Google(?:\.com)?$/i);
  await popup.getByRole("button", { name: "Add new account" }).click();
  await popup.locator("#email-input").fill(email);
  await popup.locator("#display-name-input").fill("New rider");
  await popup.getByRole("button", { name: /Sign in with Google/i }).click();

  await expect(page.getByText("참석이 확정됐어요.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  expect(requests).toEqual([{ groupId: "invite-club", meetingId: "invite-meeting",
    requestId: expect.any(String), route: "meeting_link", token: invite }]);
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, state: history.state }))).not.toContain(invite);
  await page.getByRole("button", { name: "초기 설정 계속하기" }).click();
  await expect(page).toHaveURL(/\/ko\/onboarding\?returnTo=/);
  await page.getByRole("button", { name: "나중에", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await expect(page.getByText("참석이 확정됐어요.")).toBeVisible();
  expect(requests).toHaveLength(1);
});
