import { expect, test } from "@playwright/test";
import { createTestUser } from "../fixtures/auth";

test("restores a private meeting request after reload and offers onboarding after the result", async ({ page }, info) => {
  const email = `invite-${info.project.name}@example.test`;
  const password = "invite-password";
  const { localId } = await createTestUser(email, password, "New rider");
  const profile = await fetch(`http://localhost:8080/v1/projects/orider-g1/databases/(default)/documents/users/${localId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields: {
      nickname: { stringValue: "New rider" },
      onboardingStep: { stringValue: "discipline" },
    } }),
  });
  expect(profile.ok).toBe(true);

  const invite = "A_z-" + "b".repeat(39);
  const requests: unknown[] = [];
  await page.route("**/getClubMeetingInviteSummary", route => route.fulfill({ json: { result: {
    status: "open", title: "주말 모임", clubName: "테스트 클럽",
    startTimeMs: Date.UTC(2030, 4, 1, 10), course: { venue: "outdoor", distanceKm: 42, elevationGainM: 530 },
  } } }));
  await page.route("**/joinGroupAndAttendMeeting", route => {
    requests.push(route.request().postDataJSON().data);
    return route.fulfill({ json: { result: { membership: "pending", attendance: "pending_approval", joinRequestId: "request" } } });
  });
  await page.goto(`/ko/m/invite-club/invite-meeting?invite=${invite}`);
  const meetingPath = "/ko/club/invite-club/meetings/invite-meeting";
  await expect(page).toHaveURL(new RegExp(meetingPath + "$"));
  await expect(page.getByText("주말 모임")).toBeVisible();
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
