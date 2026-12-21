import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { NoticeContent } from "../../src/features/external-meeting-notices/contract";

const club = "/en/club/fixture";
const noticeId = "A".repeat(43);
const publicPath = `/en/external-notices/${noticeId}`;
const editPath = `${club}/external-notices/${noticeId}/edit`;
const secret = "Original text sentinel: private notes";
const selection = { name: "I confirm that the selected details may be published." };
const open = { name: "Open external registration" };

async function setupContract(author: BrowserContext, participant: BrowserContext) {
  let lifecycle: "published" | "cancelled" | "revoked" | undefined;
  let version = 0;
  let lost = false;
  let failConflictRead = false;
  let content: NoticeContent;
  let cancelledAtMs = 0;
  let previousPublication: { content: NoticeContent; updatedAtMs: number; version: number } | undefined;
  let returnPreviousPublication = false;
  const createdAtMs = 1800000000000;
  const updated = () => createdAtMs + version * 1000;
  const receipts = new Map<string, { body: unknown; version: number }>();
  const publishInputs: unknown[] = [];
  const publicActions: string[] = [];

  for (const [context, isParticipant] of [[author, false], [participant, true]] as const) {
    await context.route("**/notice-contract/*", async route => {
      const method = new URL(route.request().url()).pathname.split("/").at(-1)!;
      const { data } = route.request().postDataJSON();
      const success = (result: unknown) => route.fulfill({ json: { result } });
      const fail = (status: number, code: string) => route.fulfill({ status, json: { error: { status: code, message: code } } });
      if (isParticipant) publicActions.push(method);
      const summary = () => ({
        groupId: "fixture", noticeId, lifecycle, version, createdAtMs, updatedAtMs: updated(), editable: lifecycle === "published",
        ...(lifecycle === "published" ? { title: content.title } : lifecycle === "cancelled" ? { cancelledAtMs } : { revokedAtMs: updated() }),
      });
      if (method === "getPublicExternalNotice") {
        if (!isParticipant && returnPreviousPublication && previousPublication) {
          return success({ ...previousPublication.content, updatedAtMs: previousPublication.updatedAtMs });
        }
        if (lifecycle === "published") return success({ ...content, updatedAtMs: updated() });
        if (lifecycle === "cancelled") return success({ decision: "cancelled", cancelledAtMs });
        return fail(404, "NOT_FOUND");
      }
      if (isParticipant) return fail(401, "UNAUTHENTICATED");
      if (method === "getExternalNoticeDeparture" || method === "listMyDelegatedExternalNotices") {
        return fail(400, "FAILED_PRECONDITION");
      }
      if (method === "updateMyClubHome" || method === "logClientError") return success({});
      if (method === "getMyExternalNotice") {
        if (failConflictRead) {
          failConflictRead = false;
          return fail(503, "UNAVAILABLE");
        }
        if (returnPreviousPublication && previousPublication) {
          return success({
            ...summary(), version: previousPublication.version, updatedAtMs: previousPublication.updatedAtMs,
            content: previousPublication.content,
          });
        }
        if (!lifecycle) return fail(404, "NOT_FOUND");
        return success({ ...summary(), ...(lifecycle === "published" ? { content } : {}) });
      }
      if (method === "listMyExternalNotices") return success({ notices: lifecycle ? [summary()] : [], nextCursor: null });
      if (method === "publishExternalNotice") publishInputs.push(data);
      const receipt = receipts.get(data.requestId);
      if (receipt) {
        if (JSON.stringify(receipt.body) !== JSON.stringify(data)) return fail(409, "ALREADY_EXISTS");
        return success({ noticeId, version: receipt.version });
      }
      if (method === "publishExternalNotice") {
        lifecycle = "published";
        content = data.content;
      } else if (["updateExternalNotice", "revokeExternalNotice"].includes(method)) {
        if (data.expectedVersion !== version) {
          failConflictRead = true;
          return fail(409, "ABORTED");
        }
        if (method === "revokeExternalNotice") lifecycle = "revoked";
        else if (data.content.decision === "cancelled") {
          expect(data.content).toEqual({ decision: "cancelled" });
          lifecycle = "cancelled";
          cancelledAtMs = updated() + 1000;
        } else {
          previousPublication = { content, updatedAtMs: updated(), version };
          content = data.content;
        }
      } else {
        throw new Error(`Unexpected callable ${method}`);
      }
      version += 1;
      receipts.set(data.requestId, { body: data, version });
      if (method === "publishExternalNotice" && !lost) {
        lost = true;
        return route.abort("failed");
      }
      return success({ noticeId, version });
    });
  }
  return {
    publishInputs, publicActions,
    get version() { return version; },
    usePreviousPublication(value: boolean) { returnPreviousPublication = value; },
  };
}

async function previewAndSave(page: Page, button: string) {
  await page.getByRole("button", { name: "Public preview", exact: true }).click();
  await expect(page.getByRole("button", { name: button })).toBeDisabled();
  await page.getByRole("checkbox", selection).check();
  await page.getByRole("button", { name: button }).click();
}

async function restore(page: Page) {
  await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
}

test("one link serves the latest saved notice through retries, conflict, cancellation and withdrawal", async ({
  page, context, browser,
}, info) => {
  await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: {
      writeText: (value: string) => {
        sessionStorage.setItem("clipboardAttempt", value);
        return Promise.reject(new DOMException("Denied", "NotAllowedError"));
      },
    },
  }));
  const visitor = await browser.newContext({ viewport: page.viewportSize() ?? undefined, isMobile: info.project.name === "mobile" });
  const publicPage = await visitor.newPage();
  const contract = await setupContract(context, visitor);

  await page.goto(`${club}/events`);
  await expect(page.getByRole("link", { name: "Create a meeting", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "External registration only" }).click();
  await page.getByText("Find draft fields in a recruitment post", { exact: true }).click();
  await page.getByLabel("Recruitment post", { exact: true }).fill(`2030-10-26 08:00\nMeeting place: Demo gate\n${secret}`);
  await page.getByRole("button", { name: "Find candidates" }).click();
  await page.getByLabel("Departure", { exact: true }).selectOption("2030-10-26T08:00");
  await page.getByLabel("Meeting place", { exact: true }).filter({ visible: true }).first().selectOption("Demo gate");
  await page.getByLabel("Title", { exact: true }).fill("Demo ride");
  await page.getByLabel("Meeting decision").selectOption("proceed");
  const includeReturn = { name: "Publish the expected return" };
  await page.getByRole("checkbox", includeReturn).check();
  await page.getByLabel(/Expected return · Korea Standard Time/).fill("2030-10-26T13:00");
  await page.getByRole("checkbox", { name: "Publish the external registration link" }).check();
  await page.getByLabel("External registration link", { exact: true }).fill("https://cafe.naver.com/f-e/cafes/123/articles/456");
  await page.getByRole("checkbox", { name: "Publish the external registration link" }).uncheck();
  await previewAndSave(page, "Publish notice");
  await page.getByRole("button", { name: "Retry the same request" }).click();
  await page.getByRole("button", { name: "Copy public link" }).click();
  await expect(page.getByLabel("Text to copy manually")).toHaveValue(new RegExp(publicPath));
  expect(contract.publishInputs).toHaveLength(2);
  expect(contract.publishInputs[0]).toEqual(contract.publishInputs[1]);
  expect(contract.version).toBe(1);
  expect(JSON.stringify(contract.publishInputs)).not.toMatch(/private notes|sourceUrl/);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(secret);
  await page.getByRole("link", { name: "My external notices", exact: true }).click();
  await expect(page.getByRole("link", { name: "Demo ride", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "External registration only", exact: true }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("");

  await publicPage.goto(publicPath);
  await expect(publicPage.getByRole("heading", { name: "Demo ride" })).toBeVisible();
  await expect(publicPage.getByText("Registration closed")).toBeVisible();
  await expect(publicPage.getByText("Demo gate")).toBeVisible();
  await expect(publicPage.getByRole("link", { name: "Find meeting place on map" })).toBeVisible();
  await expect(publicPage.getByRole("link", open)).toHaveCount(0);
  await publicPage.screenshot({ path: info.outputPath("public-notice.png"), fullPage: true });

  const otherAuthor = await context.newPage();
  await otherAuthor.goto(editPath);
  await page.goto(editPath);
  await expect(page.getByRole("button", { name: "Copy public link" })).toBeVisible();
  await expect(otherAuthor.getByRole("button", { name: "Copy public link" })).toBeVisible();
  await page.getByRole("textbox", { name: "Meeting place", exact: true }).fill("New gate");
  await page.getByLabel("Registration", { exact: true }).selectOption("open");
  await page.getByRole("checkbox", includeReturn).uncheck();
  await page.getByRole("checkbox", { name: "Publish the external registration link" }).check();
  await page.getByLabel("External registration link", { exact: true }).fill("https://cafe.naver.com/f-e/cafes/123/articles/456");
  await previewAndSave(page, "Save changes");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await restore(page);
  await page.getByRole("button", { name: "Check again" }).click();
  await page.getByRole("button", { name: "Copy correction for a text message" }).click();
  await expect(page.getByLabel("Text to copy manually")).toHaveValue(/Expected return · Removed/);
  const copyCorrection = page.getByRole("button", { name: "Copy correction for a text message" });
  await page.evaluate(() => sessionStorage.removeItem("clipboardAttempt"));
  contract.usePreviousPublication(true);
  await copyCorrection.click();
  const retry = page.getByRole("button", { name: "Check again" });
  await expect(retry).toBeVisible();
  await expect(copyCorrection).toHaveCount(0);
  await expect(page.getByLabel("Text to copy manually")).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("clipboardAttempt"))).toBeNull();
  await page.screenshot({ path: info.outputPath("stale-correction-blocked.png"), fullPage: true });
  contract.usePreviousPublication(false);
  await retry.click();
  await copyCorrection.click();
  await expect(page.getByLabel("Text to copy manually")).toHaveValue(/New gate/);
  await expect(page.getByLabel("Text to copy manually")).not.toHaveValue(/Demo gate/);
  await restore(publicPage);
  await expect(publicPage.getByText("New gate")).toBeVisible();
  await expect(publicPage.getByRole("link", open)).toBeVisible();

  await otherAuthor.getByRole("textbox", { name: "Meeting place", exact: true }).fill("Conflicting gate");
  await previewAndSave(otherAuthor, "Save changes");
  await expect(otherAuthor.getByText("Could not verify the latest notice.")).toBeVisible();
  await otherAuthor.getByRole("button", { name: "Check again" }).click();
  await expect(otherAuthor.getByText(/Another edit was saved first/)).toBeVisible();
  await expect(otherAuthor.getByRole("cell", { name: "New gate" })).toBeVisible();
  await expect(otherAuthor.getByRole("cell", { name: "Conflicting gate" })).toBeVisible();
  await expect(otherAuthor.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(contract.version).toBe(2);
  await otherAuthor.screenshot({ path: info.outputPath("conflict-preview.png"), fullPage: true });

  await page.getByRole("button", { name: "Cancel meeting" }).click();
  await page.getByRole("button", { name: "Cancel meeting" }).click();
  await page.getByRole("button", { name: "Copy latest public correction" }).click();
  const manual = page.getByLabel("Text to copy manually");
  await expect(manual).toHaveValue(/Meeting cancelled[\s\S]+external-notices/);
  await expect(manual).not.toHaveValue(/New gate|Departure|cafe\.naver/);
  await restore(publicPage);
  await expect(publicPage.getByRole("heading", { name: "Meeting cancelled" })).toBeVisible();
  await expect(publicPage.getByText("New gate")).toHaveCount(0);
  await expect(publicPage.getByText("Departure", { exact: true })).toHaveCount(0);
  await expect(publicPage.getByRole("link", { name: "Find meeting place on map" })).toHaveCount(0);
  await expect(publicPage.getByRole("link", open)).toHaveCount(0);
  await visitor.setOffline(true);
  await expect(publicPage.getByText(/You’re offline/)).toBeVisible();
  await expect(publicPage.getByRole("heading", { name: "Meeting cancelled" })).toHaveCount(0);
  await visitor.setOffline(false);
  await expect(publicPage.getByRole("heading", { name: "Meeting cancelled" })).toBeVisible();

  await page.getByRole("button", { name: "Withdraw notice" }).click();
  await page.getByRole("button", { name: "Withdraw notice" }).click();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  await publicPage.goto("/e2e/fixtures/external-meeting-notice.html");
  await publicPage.goBack();
  await expect(publicPage.getByText("This notice is unavailable.")).toBeVisible();
  expect(publicPage.url()).toContain(publicPath);
  await expect(publicPage.getByRole("link", open)).toHaveCount(0);
  expect(contract.publicActions.length).toBeGreaterThan(0);
  expect([...new Set(contract.publicActions)]).toEqual(["getPublicExternalNotice"]);
  await visitor.close();
});

test("an assigned rider can hold and cancel without seeing the editor or leaking private details", async ({ page, context, browser }, info) => {
  const viewport = page.viewportSize() ?? undefined;
  const isMobile = info.project.name !== "desktop";
  const delegateContext = await browser.newContext({ viewport, isMobile });
  const visitorContext = await browser.newContext({ viewport, isMobile });
  const delegate = await delegateContext.newPage();
  const visitor = await visitorContext.newPage();
  const departurePath = `${club}/external-notices/${noticeId}/departure`;
  const startsAtMs = Date.parse("2030-11-20T00:00:00Z");
  const nextDecisionAtMs = Date.parse("2030-11-19T23:30:00Z");
  const cancelledAtMs = startsAtMs - 1_000;
  const content: NoticeContent = {
    title: "Fixture departure", startsAtMs, placeText: "Old route gate", registration: "open", decision: "proceed",
  };
  let version = 1, decisionVersion = 0, delegationVersion = 0;
  let assignment: { delegateUid: string; allowCancel: boolean; expiresAtMs: number } | null = null;
  let cancelled = false;
  let lost = false;
  let cancellationInput: unknown;
  const writes: string[] = [];
  const receipt = () => ({
    noticeId, lifecycle: cancelled ? "cancelled" : "published", version, decisionVersion, delegationVersion,
    decision: cancelled ? "cancelled" : content.decision, nextDecisionAtMs: cancelled ? null : content.nextDecisionAtMs ?? null,
  });

  for (const [session, actor] of [[context, "owner"], [delegateContext, "delegate"], [visitorContext, "visitor"]] as const) {
    await session.route("**/notice-contract/*", async route => {
      const method = new URL(route.request().url()).pathname.split("/").at(-1);
      const { data } = route.request().postDataJSON();
      const success = (result: unknown) => route.fulfill({ json: { result } });
      const denied = () => route.fulfill({ status: 404, json: { error: { status: "NOT_FOUND", message: "Unavailable" } } });
      const owner = actor === "owner";
      const assigned = actor === "delegate" && !!assignment;
      const detail = () => ({
        ...receipt(), groupId: "fixture", startsAtMs: cancelled ? null : startsAtMs,
        ...(cancelled ? {} : { title: content.title }),
        delegation: owner ? assignment : assignment && { assignedToMe: true, expiresAtMs: assignment.expiresAtMs },
        allowedActions: cancelled ? [] : ["proceed", "pending",
          ...(owner || assignment?.allowCancel ? ["cancel"] : []),
          ...(owner ? ["setDelegate", ...(assignment ? ["clearDelegate"] : [])] : [])],
      });
      if (method === "getPublicExternalNotice") return success(cancelled
        ? { decision: "cancelled", cancelledAtMs }
        : { ...content, updatedAtMs: startsAtMs - 10_000 + version });
      if (method === "getMyExternalNotice" && owner) return success({
        noticeId, groupId: "fixture", version, createdAtMs: startsAtMs - 10_000,
        updatedAtMs: startsAtMs - 10_000 + version, editable: !cancelled,
        lifecycle: cancelled ? "cancelled" : "published",
        ...(cancelled ? { cancelledAtMs } : { title: content.title, content }),
      });
      if (method === "listMyExternalNotices") return success({ notices: [], nextCursor: null });
      if (method === "listMyDelegatedExternalNotices") return success({ notices: assigned ? [detail()] : [], nextCursor: null });
      if (method === "getExternalNoticeDeparture") return owner || assigned ? success(detail()) : denied();
      if (method === "logClientError") return success({});
      if (method === "decideExternalNoticeDeparture" && lost && data.decision === "cancelled") {
        expect(data).toEqual(cancellationInput);
        return success(receipt());
      }
      if (!owner && !assigned) return denied();
      expect(data).toMatchObject({
        noticeId, expectedVersion: version, expectedDecisionVersion: decisionVersion, expectedDelegationVersion: delegationVersion,
      });
      decisionVersion += 1;
      if (method === "setExternalNoticeDelegate" && owner) {
        writes.push(`set:${data.allowCancel}`);
        assignment = { delegateUid: data.delegateUid, allowCancel: data.allowCancel, expiresAtMs: startsAtMs };
        delegationVersion += 1;
      } else if (method === "clearExternalNoticeDelegate" && owner) {
        writes.push("clear");
        assignment = null;
        delegationVersion += 1;
      } else if (method === "decideExternalNoticeDeparture") {
        writes.push(data.decision);
        version += 1;
        if (data.decision === "pending") {
          expect(data.nextDecisionAtMs).toBe(nextDecisionAtMs);
          content.decision = "pending";
          content.nextDecisionAtMs = nextDecisionAtMs;
        } else {
          expect(data.reason).toBe("Rain");
          expect(assignment?.allowCancel).toBe(true);
          cancelled = true;
          assignment = null;
          delegationVersion += 1;
          cancellationInput = data;
          lost = true;
          return route.abort("failed");
        }
      } else throw new Error(`Unexpected callable ${method}`);
      return success(receipt());
    });
  }
  await delegateContext.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async () => { throw new Error("Clipboard unavailable"); } },
  }));
  await page.goto(`${editPath}?role=leader&decision`);
  await delegate.goto(departurePath);
  await expect(delegate.getByRole("button", { name: "Proceed", exact: true })).toHaveCount(0);

  async function assign(allowCancel: boolean) {
    await page.getByLabel("Select an active club member").selectOption("fixture-member");
    await expect(page.getByLabel("Allow cancellation of the entire departure")).not.toBeChecked();
    if (allowCancel) await page.getByLabel("Allow cancellation of the entire departure").check();
    await page.getByRole("button", { name: /^(Assign|Replace) delegate$/ }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.getByText(/Assigned delegate/)).toBeVisible();
  }

  await assign(false);
  await delegate.goto(`${club}/external-notices`);
  await delegate.getByRole("link", { name: content.title }).click();
  await expect(delegate.getByRole("button", { name: "Cancel meeting", exact: true })).toHaveCount(0);
  await expect(delegate.getByLabel("Select an active club member")).toHaveCount(0);
  await delegate.getByRole("button", { name: "Decision pending", exact: true }).click();
  await delegate.getByLabel("Next decision", { exact: true }).fill("2030-11-20T08:30");
  await delegate.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(delegate.getByText(/Next decision ·/)).toBeVisible();
  await restore(page);
  await expect(page.getByText(/Next decision · Nov 20/)).toBeVisible();
  await assign(true);

  await restore(delegate);
  await delegate.getByRole("button", { name: "Cancel meeting", exact: true }).click();
  await delegate.getByLabel("Cancellation reason").fill("Rain");
  await page.getByRole("button", { name: "Remove delegate" }).click();
  await expect(page.getByRole("button", { name: "Assign delegate", exact: true })).toBeVisible();
  await delegate.getByRole("button", { name: "Cancel meeting", exact: true }).click();
  await expect(delegate.getByText("This notice is unavailable.").first()).toBeVisible();
  await expect(delegate.getByRole("button", { name: "Copy latest public correction" })).toHaveCount(0);

  await assign(true);
  await restore(delegate);
  await delegate.getByRole("button", { name: "Cancel meeting", exact: true }).click();
  await delegate.getByLabel("Cancellation reason").fill("Rain");
  await delegate.screenshot({ path: info.outputPath("delegate-confirmation.png") });
  await delegate.getByRole("button", { name: "Cancel meeting", exact: true }).click();
  await delegate.getByRole("button", { name: "Retry the same request", exact: true }).click();
  await delegate.getByRole("button", { name: "Copy latest public correction" }).click();
  await expect(delegate.getByLabel("Text to copy manually")).toHaveValue(/cancelled/i);
  await expect(delegate.getByLabel("Text to copy manually")).not.toHaveValue(/Rain|Old route gate|fixture-member/i);

  await restore(page);
  await expect(page.getByText("Old route gate", { exact: true })).toHaveCount(0);
  await visitor.goto(publicPath);
  await expect(visitor.getByRole("heading", { name: /cancelled/i })).toBeVisible();
  await expect(visitor.getByText(/Rain|Old route gate|fixture-member/i)).toHaveCount(0);
  await expect(visitor.getByRole("link", { name: /map/i })).toHaveCount(0);
  expect(writes).toEqual(["set:false", "pending", "set:true", "clear", "set:true", "cancelled"]);
  await delegateContext.close();
  await visitorContext.close();
});
