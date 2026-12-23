import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import i18n from "i18next";
import { afterEach, expect, it, vi } from "vitest";
import { callExternalNotice } from "../../services/externalMeetingNotices";
import ko from "../../i18n/resources/ko/externalMeetingNotice.json";
import en from "../../i18n/resources/en/externalMeetingNotice.json";
import ja from "../../i18n/resources/ja/externalMeetingNotice.json";
import zhTW from "../../i18n/resources/zh-TW/externalMeetingNotice.json";
import ptBR from "../../i18n/resources/pt-BR/externalMeetingNotice.json";
import es from "../../i18n/resources/es/externalMeetingNotice.json";
import { departureDetailSchema, detailSchema } from "./contract";
import NoticeEditor from "./NoticeEditor";
import { externalNoticeDepartureEnabled } from "./paths";

vi.mock("./paths", async importOriginal => ({
  ...await importOriginal<typeof import("./paths")>(),
  externalNoticeDepartureEnabled: vi.fn(),
}));

vi.mock("../../contexts/FirebaseServicesContext", () => {
  const services = { auth: { currentUser: { uid: "owner" } } };
  return { useFirebaseServices: () => services };
});
vi.mock("../../hooks/useGroup", () => ({ useGroupMembers: () => ({ members: [] }) }));
vi.mock("../../services/externalMeetingNotices", () => ({
  callExternalNotice: vi.fn(),
  noticeErrorCode: (error: { code?: string }) => error.code,
}));

const noticeId = "A".repeat(43);
const groupId = "club";
const createdAtMs = 1_800_000_000_000;
const startsAtMs = 1_900_000_000_000;
const content = {
  title: "Morning ride", placeText: "Gate", startsAtMs,
  decision: "proceed", registration: "closed",
} as const;
const common = { groupId, noticeId, createdAtMs };
const published = detailSchema.parse({
  ...common, updatedAtMs: createdAtMs, version: 1, lifecycle: "published", editable: true, title: content.title, content,
});
const cancelledAtMs = createdAtMs + 1000;
const cancelled = detailSchema.parse({
  ...common, updatedAtMs: cancelledAtMs, version: 2, lifecycle: "cancelled", editable: false, cancelledAtMs,
});
const receipt = {
  noticeId, version: 2, decisionVersion: 1, delegationVersion: 0,
  lifecycle: "cancelled", decision: "cancelled", nextDecisionAtMs: null,
} as const;
const departure = departureDetailSchema.parse({
  ...receipt, groupId, title: content.title, startsAtMs, allowedActions: ["cancel"], delegation: null,
  lifecycle: "published", decision: "proceed", version: 1, decisionVersion: 0,
});
const calls = vi.mocked(callExternalNotice);
const button = (name: string) => screen.getByRole("button", { name, exact: true });

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("ko");
  vi.resetAllMocks();
});

it.each(["newer detail", "precondition", "rejected replay"])("recovers a lost cancellation response after %s", async read => {
  vi.mocked(externalNoticeDepartureEnabled).mockReturnValue(true);
  let applied = false;
  let revoked = false;
  let publicCurrent = true;
  const cancel = vi.fn()
    .mockImplementationOnce(() => { applied = true; throw { code: "functions/unavailable" }; })
    .mockImplementationOnce(() => {
      if (read === "rejected replay") {
        publicCurrent = false;
        throw { code: "functions/aborted" };
      }
      return receipt;
    });
  const revoke = vi.fn<(input: unknown) => { noticeId: string; version: number }>(() => {
    revoked = true;
    return { noticeId, version: 3 };
  });
  calls.mockImplementation(async (_services, route, input) => {
    switch (route) {
      case "getMyExternalNotice":
        return revoked ? detailSchema.parse({
          ...common, updatedAtMs: cancelledAtMs + 1, version: 3, lifecycle: "revoked",
          editable: false, revokedAtMs: cancelledAtMs + 1,
        }) : applied ? cancelled : published;
      case "getPublicExternalNotice":
        return applied && publicCurrent ? { decision: "cancelled", cancelledAtMs } : { ...content, updatedAtMs: createdAtMs };
      case "getExternalNoticeDeparture":
        if (!applied) return departure;
        if (read !== "newer detail") throw { code: "functions/failed-precondition" };
        return { ...departure, ...receipt, allowedActions: [] };
      case "decideExternalNoticeDeparture": return cancel(input);
      case "revokeExternalNotice": return revoke(input);
      default: throw new Error(`Unexpected route ${route}`);
    }
  });
  const writeText = vi.fn().mockResolvedValue(undefined);
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    render(<NoticeEditor groupId={groupId} id={noticeId} />);
    await screen.findByText(ko.departureHeading);
    await waitFor(() => expect(button(ko.cancel)).toBeEnabled());
    fireEvent.click(button(ko.cancel));
    fireEvent.change(screen.getByLabelText(ko.departureReason), { target: { value: "Rain" } });
    fireEvent.click(button(ko.cancel));
    if (read === "newer detail") {
      await waitFor(() => expect(calls.mock.calls.filter(([, route]) => route === "getPublicExternalNotice")).toHaveLength(2));
    }
    expect(await screen.findByRole("button", { name: ko.retryWrite })).toBeEnabled();
    expect(screen.queryByRole("button", { name: ko.departureCopy })).toBeNull();
    expect(button(ko.revoke)).toBeDisabled();

    fireEvent.click(button(ko.retryWrite));
    if (read === "rejected replay") {
      await screen.findByText(ko.error);
      expect(screen.queryByRole("button", { name: ko.departureCopy })).toBeNull();
      expect(writeText).not.toHaveBeenCalled();
      publicCurrent = true;
      fireEvent.click(button(ko.retry));
    }
    await waitFor(() => expect(button(ko.departureCopy)).toBeEnabled());
    expect(cancel.mock.calls).toHaveLength(2);
    expect(cancel.mock.calls[1]).toEqual(cancel.mock.calls[0]);
    fireEvent.click(button(ko.departureCopy));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`/ko/external-notices/${noticeId}`)));
    fireEvent.click(button(ko.revoke));
    fireEvent.click(button(ko.revoke));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 2 })));
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("updates the published link and copy actions when the selected language changes", async () => {
  vi.mocked(externalNoticeDepartureEnabled).mockReturnValue(false);
  calls.mockImplementation(async (_services, route) => {
    if (route === "getMyExternalNotice") return published;
    if (route === "getPublicExternalNotice") return { ...content, updatedAtMs: createdAtMs };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<NoticeEditor groupId={groupId} id={noticeId} />);
  for (const [language, canonical, text] of [
    ["ko", "ko", ko], ["en-US", "en", en], ["ja", "ja", ja], ["zh-tw", "zh-TW", zhTW],
    ["pt-BR", "pt-BR", ptBR], ["es", "es", es], ["fr", "ko", ko],
  ] as const) {
    await act(() => i18n.changeLanguage(language));
    expect(await screen.findByRole("link", { name: text.openNotice })).toHaveAttribute(
      "href", `${location.origin}/${canonical}/external-notices/${noticeId}`,
    );
    fireEvent.click(button(text.copyCafe));
    await waitFor(() => expect(vi.mocked(navigator.clipboard.writeText)).toHaveBeenLastCalledWith(
      expect.stringContaining(`[${text.proceed}] ${content.title}`),
    ));
    expect(vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0]).toContain(`/${canonical}/external-notices/${noticeId}`);
  }
  expect(calls.mock.calls.some(([, route]) => route === "getExternalNoticeDeparture")).toBe(false);
});
