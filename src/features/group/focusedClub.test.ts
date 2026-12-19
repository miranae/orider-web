import { afterEach, describe, expect, it } from "vitest";
import { clearFocusedClub, focusClub, isFocusedClubPath, meetingAppLink, readFocusedClub } from "./focusedClub";
import { meetingRidePath } from "../../embedded/meetingRideBridge";

afterEach(clearFocusedClub);

describe("meeting link navigation", () => {
  it("keeps focus for the same club, its meetings, joining and onboarding", () => {
    focusClub("club-1", "event_2");
    const focus = readFocusedClub()!;
    expect(focus).toEqual({ groupId: "club-1", meetingId: "event_2", at: expect.any(Number) });
    for (const path of [
      "/ko/club/club-1", "/en/club/club-1/news", "/ko/club/club-1/meetings/event_2",
      "/club/club-1/meetings/event_3/live", "/club/join/ABCD-2345", "/group/join/ABCD-2345", "/onboarding",
    ]) expect(isFocusedClubPath(path, focus)).toBe(true);
    for (const path of ["/", "/clubs", "/club/other/news", "/club/club-1/meetings/new", "/club/club-1/meetings/event_2/edit"]) {
      expect(isFocusedClubPath(path, focus)).toBe(false);
    }
  });

  it("validates both IDs before constructing native and store links", () => {
    const android = meetingAppLink("club-1", "event_2", "Android")!;
    expect(android.href).toContain("intent://meeting/club-1/event_2#Intent;scheme=orider;package=com.miranae.orider;");
    const play = new URL(decodeURIComponent(android.href.split("S.browser_fallback_url=")[1]!.split(";")[0]!));
    expect(play.origin).toBe("https://play.google.com");
    expect(play.searchParams.get("id")).toBe("com.miranae.orider");
    expect(play.searchParams.get("referrer")).toBe("m=club-1/event_2");
    const token = "aB_-" + "a".repeat(39);
    const withToken = meetingAppLink("club-1", "event_2", "Android", token)!;
    const install = new URL(decodeURIComponent(withToken.href.split("S.browser_fallback_url=")[1]!.split(";")[0]!));
    expect(install.searchParams.get("referrer")).toBe(`m=club-1/event_2&invite=${token}`);
    const ios = meetingAppLink("club-1", "event_2", "iPhone")!;
    expect(ios.href).toBe("orider://meeting/club-1/event_2");
    expect(new URL(ios.fallback!).origin).toBe("https://apps.apple.com");
    for (const injected of ["", "id?invite=ABCD2345", "id;S.browser_fallback_url=https://other.invalid", "%2F", "../id", "a".repeat(129)]) {
      expect(meetingAppLink(injected, "event", "Android")).toBeNull();
      expect(meetingAppLink("club", injected, "iPhone")).toBeNull();
    }
    expect(meetingRidePath("club/a", "event?b")).toBe("/club/club%2Fa/meetings/event%3Fb/ride");
  });
});
