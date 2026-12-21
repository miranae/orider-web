import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { callExternalNotice } from "../../services/externalMeetingNotices";
import type { PublicNotice } from "./contract";
import { usePublicNotice } from "./usePublicNotice";

vi.mock("../../services/externalMeetingNotices", () => ({
  callExternalNotice: vi.fn(),
  noticeErrorCode: (error: { code: string }) => error.code,
}));

it("clears the previous publication and discards a late response following withdrawal", async () => {
  const published: PublicNotice = {
    title: "Demo", placeText: "Gate", startsAtMs: 1800000000000,
    registration: "open", decision: "proceed", updatedAtMs: 1799900000000,
  };
  let finishPrevious!: (notice: PublicNotice) => void;
  const previousRequest = new Promise<PublicNotice>(resolve => { finishPrevious = resolve; });
  const request = vi.mocked(callExternalNotice);
  request.mockResolvedValueOnce(published)
    .mockReturnValueOnce(previousRequest)
    .mockRejectedValueOnce({ code: "functions/not-found" });
  const { result } = renderHook(() => usePublicNotice("a".repeat(43)));
  await waitFor(() => expect(result.current.state.status).toBe("available"));

  act(() => { window.dispatchEvent(new Event("pageshow")); });
  expect(result.current.state).toEqual({ status: "loading" });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));

  window.dispatchEvent(new Event("pagehide"));
  act(() => { window.dispatchEvent(new Event("pageshow")); });
  await waitFor(() => expect(result.current.state).toEqual({ status: "unavailable" }));
  await act(async () => { finishPrevious(published); });
  expect(result.current.state).toEqual({ status: "unavailable" });
});
