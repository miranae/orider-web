// 앱 임베드 모임 결과 주소의 동선(orider-web#2404, orider-qa#584). 모임 조회는 모의하지 않고 실제 Functions 를 쓴다.
// Functions 에뮬레이터가 있는 demo- 환경(E2E Lab)에서만 돈다. `npm run e2e`(Auth·Firestore 만)에서는 건너뛴다.
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

const PROJECT = process.env.GCLOUD_PROJECT ?? "";
const FUNCTIONS_PORT = process.env.VITE_FUNCTIONS_EMULATOR_PORT;
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const DOCUMENTS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const FUNCTIONS = `http://127.0.0.1:${FUNCTIONS_PORT}/${PROJECT}/asia-northeast3`;
const OWNER = { Authorization: "Bearer owner" };
const PASSWORD = "synthetic-password-584";

const WAITING = /아직 모임이 진행 중이에요/;
const AGGREGATING = /모임 요약을 집계 중입니다|결과를 집계하고 있으니/;

type Account = { uid: string; token: string };
type Meeting = { eventId: string; path: string; finisher: Account };

function value(v: unknown): Record<string, unknown> {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { integerValue: String(v) };
  if (typeof v === "object") return { mapValue: { fields: fieldsOf(v as Record<string, unknown>) } };
  return { stringValue: String(v) };
}
function fieldsOf(data: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(data).map(([key, item]) => [key, value(item)]));
}

/** 문서를 쓴다. mask 를 주면 그 필드만 바꾼다. */
async function put(request: APIRequestContext, path: string, data: Record<string, unknown>, mask: string[] = []) {
  const query = mask.map(field => `updateMask.fieldPaths=${field}`).join("&");
  const response = await request.patch(`${DOCUMENTS}/${path}${query ? `?${query}` : ""}`,
    { headers: OWNER, data: { fields: fieldsOf(data) } });
  expect(response.ok(), `합성 문서 저장: ${response.status()}`).toBeTruthy();
}

async function invoke(request: APIRequestContext, user: Account, name: string, data: Record<string, unknown>) {
  const response = await request.post(`${FUNCTIONS}/${name}`, {
    headers: { Authorization: `Bearer ${user.token}`, "X-Firebase-AppCheck": process.env.E2E_LAB_APPCHECK ?? "" },
    data: { data },
  });
  const body = await response.json();
  expect(body.error?.status ?? null, `${name} 호출`).toBeNull();
  return body.result;
}

/** 합성 활성 클럽, 회원 2명, 두 명이 참석한 직접 접수 모임. 한 명만 완주 기록을 저장하고 모임은 LIVE 다. */
async function seedLiveMeeting(request: APIRequestContext): Promise<Meeting> {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const groupId = `results-${run}`;
  const group = { name: "합성 클럽 584", isActive: true, visibility: "public", memberCount: 2 };
  await put(request, `groups/${groupId}`, { ...group, creatorId: "pending" });
  const account = async (role: "leader" | "member"): Promise<Account> => {
    const signUp = await request.post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
      { data: { email: `results-${run}-${role}@example.com`, password: PASSWORD, returnSecureToken: true } });
    expect(signUp.ok(), "합성 계정 생성").toBeTruthy();
    const { localId: uid, idToken: token } = await signUp.json();
    const profile = { nickname: `합성 ${role}`, displayName: `합성 ${role}` };
    await put(request, `users/${uid}`, { ...profile, onboardingStep: "done", discipline: "bike", currentGroupId: groupId });
    await put(request, `users_public/${uid}`, { ...profile, primaryDiscipline: "bike" });
    await put(request, `groups/${groupId}/members/${uid}`,
      { userId: uid, role, status: "active", joinedAt: new Date(Date.now() - 3_600_000) });
    return { uid, token };
  };
  const host = await account("leader");
  const finisher = await account("member");
  await put(request, `groups/${groupId}`, { ...group, creatorId: host.uid });
  const date = new Date(Date.now() + 30 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
  const { eventId } = await invoke(request, host, "createClubMeeting", { groupId,
    meeting: { title: `합성모임584-${run}`, kindId: "tour", venue: "outdoor", date, time: "20:00", place: "합성 집결지", capacity: 5 } });
  // 개설자가 이미 참석 상태여도 join 은 그 상태를 돌려준다.
  for (const user of [host, finisher]) await invoke(request, user, "clubMeetingAttendance", { eventId, action: "join" });
  const participants = await request.get(`${DOCUMENTS}/events/${eventId}/participants`, { headers: OWNER });
  expect((await participants.json()).documents, "참석자 2명").toHaveLength(2);

  // 완주 판정에 쓰는 서버 기록 필드와 그 기록이 가리키는 활동.
  const activityId = `orider_results_${run}`;
  await put(request, `activities/${activityId}`, {
    userId: finisher.uid, source: "orider", visibility: "everyone", contentSelectedRevision: 4,
    startTime: Date.now() - 3_600_000, thumbnailTrack: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
    summary: { distance: 3000, elevationGain: 28, ridingTimeMillis: 3_540_000 },
  });
  const record = { status: "FINISHED", resultVerified: true, rideClaimVersion: 3,
    rideSessionClaimedAt: Date.now() - 3_600_000, finishedAt: Date.now() - 60_000,
    verifiedActivityId: activityId, verifiedActivityRevision: 4 };
  await put(request, `events/${eventId}/participants/${finisher.uid}`, record, Object.keys(record));
  await put(request, `events/${eventId}`, { info: { status: "LIVE" } }, ["info.status"]);
  return { eventId, finisher, path: `/ko/embed/clubs/${groupId}/meetings/${eventId}` };
}

/** 앱 WebView 처럼 호스트 메시지를 주고받고, 일회용 인계 코드로 회원이 로그인한 결과 주소를 연다. */
async function openResults(page: Page, request: APIRequestContext, meeting: Meeting) {
  const { code } = await invoke(request, meeting.finisher, "webHandoffCreateCode", {});
  await page.addInitScript((uid) => {
    const send = (type: string, payload: unknown) =>
      setTimeout(() => window.postMessage(JSON.stringify({ version: 1, type, payload }), window.location.origin), 0);
    let authorized = false;
    (window as any).ReactNativeWebView = {
      postMessage(raw: string) {
        const { type, payload } = JSON.parse(raw);
        if (type === "bootstrap.ready" && !authorized) {
          authorized = true;
          send("host.authorize", { expectedUid: uid, contractVersion: 1 });
        }
        if (type === "auth.state" && payload.uid === uid) {
          send("host.sessionAccepted", { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } });
        }
      },
    };
  }, meeting.finisher.uid);
  await page.goto(`${meeting.path}#meeting-results&handoff=${code}`, { waitUntil: "domcontentloaded" });
  const card = page.locator("#results");
  await expect(card.getByRole("heading", { name: "모임 결과" })).toBeInViewport({ timeout: 60_000 });
  await expect(card.getByText(WAITING)).toBeVisible();
  await expect(card.getByRole("button", { name: "결과 새로고침" })).toBeVisible();
  return card;
}

async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: "image/png" });
}

/** 버튼을 누르기 전에 화면이 스스로 바뀌었는지 적는다. */
async function noteAutoRefresh(info: TestInfo, step: string, changed: Promise<unknown>) {
  const auto = await changed.then(() => true, () => false);
  const description = `${step}: 버튼을 누르기 전 자동 갱신 ${auto ? "됨" : "안 됨"}`;
  info.annotations.push({ type: "note", description });
  console.log(`[증거] ${description}`);
}

/** '결과 새로고침'을 누르면 실제 모임 조회가 새로 나가는지 보고 그 응답을 돌려준다. */
async function refresh(page: Page) {
  const button = page.locator("#results").getByRole("button", { name: "결과 새로고침" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const response = page.waitForResponse(r => r.url().endsWith("/getClubMeetingSnapshot") && r.request().method() === "POST");
  await button.click();
  const snapshot = await (await response).json();
  expect(snapshot.error?.status ?? null, "모임 조회").toBeNull();
  return snapshot.result;
}

test.describe("meeting results embed", () => {
  test.beforeEach(async ({}, info) => {
    test.skip(!PROJECT.startsWith("demo-") || !FUNCTIONS_PORT, "Functions 에뮬레이터(demo- 프로젝트)가 필요");
    test.skip(info.project.name !== "mobile", "휴대폰 화면 전용");
    test.setTimeout(240_000);
  });

  test("LIVE notice, then aggregating, then results and crew card", async ({ page, request }, info) => {
    const meeting = await seedLiveMeeting(request);
    const card = await openResults(page, request, meeting);
    await shot(page, info, "1-live");

    // 종료 트리거가 요약을 바로 만들지 않게, 결과 재조정 잠금을 시험이 먼저 잡는다.
    await put(request, `event_result_reconcile/${meeting.eventId}`, { token: "e2e-584", expiresAt: Date.now() + 600_000 });
    await put(request, `events/${meeting.eventId}`, { info: { status: "FINISHED" } }, ["info.status"]);
    await noteAutoRefresh(info, "종료", expect(card.getByText(WAITING)).toBeHidden({ timeout: 10_000 }));
    const processing = await refresh(page);
    expect(processing.completion).toMatchObject({ state: "processing", summary: null });
    await expect(card.getByText(WAITING)).toHaveCount(0);
    await expect(card.getByText(AGGREGATING)).toBeVisible();
    const text = await card.getByText(AGGREGATING).innerText();
    info.annotations.push({ type: "note", description: `집계 중 문구: ${text}` });
    console.log(`[증거] 집계 중 문구: ${text}`);
    await shot(page, info, "2-aggregating");

    const event = await (await request.get(`${DOCUMENTS}/events/${meeting.eventId}`, { headers: OWNER })).json();
    const resultRevision = Number(event.fields.info.mapValue.fields.resultRevision?.integerValue ?? 0);
    await put(request, `events/${meeting.eventId}/summary/stats`,
      { totalParticipants: 2, finishedCount: 1, dnfCount: 0, pendingCount: 1, resultRevision });
    await noteAutoRefresh(info, "요약 저장", expect(card.getByText(AGGREGATING)).toBeHidden({ timeout: 10_000 }));
    expect((await refresh(page)).completion).toMatchObject({ state: "ready" });
    await expect(card.getByText(/완료 1명/)).toBeVisible();
    await expect(card.getByText(/내 기록/)).toBeVisible();
    await shot(page, info, "3-results");
    await page.getByRole("button", { name: "크루 카드 공유" }).click();
    const dialog = page.getByRole("dialog", { name: "크루 카드 공유" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("CM-CC-1").locator("img")).toBeVisible({ timeout: 30_000 });
    await shot(page, info, "3-crew-card");
  });

  test("keeps the result card on a network error and recovers", async ({ page, request }, info) => {
    const meeting = await seedLiveMeeting(request);
    const card = await openResults(page, request, meeting);
    const snapshot = "**/getClubMeetingSnapshot";
    await page.route(snapshot, route => route.abort("internetdisconnected"));
    await card.getByRole("button", { name: "결과 새로고침" }).click();
    const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "최신 상태 다시 확인" }) });
    await expect(alert).toBeVisible({ timeout: 30_000 });
    await expect(card.getByRole("heading", { name: "모임 결과" })).toBeVisible();
    await expect(card.getByText(WAITING)).toBeVisible();
    await alert.scrollIntoViewIfNeeded();
    await shot(page, info, "4-network-error");

    await page.unroute(snapshot);
    await alert.getByRole("button", { name: "최신 상태 다시 확인" }).click();
    await expect(alert).toHaveCount(0, { timeout: 30_000 });
    await expect(card.getByText(WAITING)).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await shot(page, info, "5-recovered");
  });
});
