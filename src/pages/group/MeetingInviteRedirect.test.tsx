import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { buildOnboardingRedirectTarget } from "../../components/Layout";
import { clearFocusedClub, readFocusedClub } from "../../features/group/focusedClub";
import { appendMeetingInviteForExternalBrowser, clearMeetingInvite, readMeetingInvite, stashMeetingInvite } from "../../features/group/meetingInviteEntry";
import MeetingInviteRedirect from "./MeetingInviteRedirect";
afterEach(() => {
  clearFocusedClub();
  clearMeetingInvite("club");
  window.history.replaceState(null, "", "/");
});
function Target() { const p = useParams(); return <p>{p.lang}/{p.groupId}/{p.meetingId}</p>; }
it("opens the canonical meeting route from the compact invitation", async () => {
  render(<MemoryRouter initialEntries={["/en/m/club/event"]}><Routes><Route path="/:lang/m/:groupId/:meetingId" element={<MeetingInviteRedirect />} /><Route path="/:lang/club/:groupId/meetings/:meetingId" element={<Target />} /></Routes></MemoryRouter>);
  expect(await screen.findByText("en/club/event")).toBeInTheDocument();
  expect(readFocusedClub()).toMatchObject({ groupId: "club", meetingId: "event" });
});


it("scrubs the web credential before router, onboarding and analytics observe the URL", () => {
  const pathname = "/ko/m/club/event";
  window.history.replaceState({ marker: true }, "", `${pathname}?invite=ABCD2345&foo=bar&invite=LANG4321#heading`);
  stashMeetingInvite();
  const locationForAnalytics = window.location.href;
  expect(window.location.search).toBe("?foo=bar");
  expect(locationForAnalytics).toBe(`${window.location.origin}${pathname}?foo=bar#heading`);
  expect(buildOnboardingRedirectTarget(window.location.pathname, window.location.search, window.location.hash)).not.toMatch(/ABCD2345|LANG4321|invite/);
  expect(window.history.state).toEqual({ marker: true });
  expect(sessionStorage.getItem("orider:focus-club")).toBeNull();
  expect(readMeetingInvite("club", "event")).toBe("ABCD-2345");
  expect(readMeetingInvite("club", "wrong-event")).toBeNull();
});

it("ignores embedded URL credentials and preserves the remaining fragment", () => {
  window.history.replaceState(null, "", "/ko/embed/event/event/meeting/club/event?invite=ABCD2345#invite=LANG4321&heading&handoff=hand-off");
  stashMeetingInvite();
  expect(window.location.search).toBe("");
  expect(window.location.hash).toBe("#heading&handoff=hand-off");
  expect(readMeetingInvite("club", "event")).toBeNull();
});

it("reopens the compact invite link in a fresh same-origin browser and strips its query on arrival", () => {
  window.history.replaceState(null, "", "/ko/m/club/event?invite=ABCD2345");
  stashMeetingInvite();
  const destination = appendMeetingInviteForExternalBrowser(new URL("/ko/m/club/event", window.location.origin));
  expect(destination.search).toBe("?invite=ABCD2345");
  expect(destination.hash).toBe("");
  expect(window.location.hash).toBe("");
  expect(appendMeetingInviteForExternalBrowser(new URL("/ko/m/club/other", window.location.origin)).search).toBe("");
  expect(appendMeetingInviteForExternalBrowser(new URL("https://other.invalid/ko/m/club/event")).search).toBe("");

  clearMeetingInvite("club");
  window.history.replaceState(null, "", destination);
  stashMeetingInvite();
  expect(window.location.hash).toBe("");
  expect(window.location.search).toBe("");
  expect(readMeetingInvite("club", "event")).toBe("ABCD-2345");
  expect(sessionStorage.getItem("orider:focus-club")).toBeNull();
});
