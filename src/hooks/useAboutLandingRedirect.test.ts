import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const logClientError = vi.fn();
vi.mock("../services/errorLogger", () => ({ logClientError: (...args: unknown[]) => logClientError(...args) }));

import { act, renderHook } from "@testing-library/react";
const visitor = vi.hoisted(() => ({ loading: true }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: null, loading: visitor.loading }) }));
vi.mock("react-router-dom", async (load) => ({
  ...await load<typeof import("react-router-dom")>(),
  useLocation: () => ({ pathname: "/ko/", search: "" }),
}));
vi.mock("../services/initialUrl", () => ({ getInitialUrl: () => window.location.href }));
import { readAboutSeen, useAboutLandingRedirect } from "./useAboutLandingRedirect";
import { ABOUT_SEEN_KEY } from "../utils/aboutLandingRedirect";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

afterEach(() => {
  vi.restoreAllMocks();
  logClientError.mockReset();
  window.sessionStorage.clear();
});

describe("readAboutSeen", () => {
  it("reads the flag the static about pages set", () => {
    expect(readAboutSeen()).toBe(false);
    window.sessionStorage.setItem(ABOUT_SEEN_KEY, "1");
    expect(readAboutSeen()).toBe(true);
  });

  it("logs a blocked session storage and keeps the visitor on the home", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(readAboutSeen()).toBe(true);
    expect(logClientError).toHaveBeenCalledWith("useAboutLandingRedirect.readAboutSeen", expect.any(DOMException));
  });
});

describe("about landing wiring", () => {
  it("captures the initial URL before boot code strips handoff, invite and impersonation params", () => {
    const main = read("src/main.tsx");
    const capture = main.indexOf("captureInitialUrl();");
    expect(capture).toBeGreaterThan(-1);
    for (const strip of ["stashMeetingInvite();", "stashStageQaAppCheckGrant();", "stashHandoffCode();", "stashImpersonationToken();"]) {
      expect(main.indexOf(strip), strip).toBeGreaterThan(capture);
    }
  });

  it("loads the about-seen script on every static about page, and the script writes the key the home reads", () => {
    const script = read("public/about/landing-seen.js");
    expect(script).toContain(`"${ABOUT_SEEN_KEY}"`);
    for (const lang of ["ko", "en"]) {
      const pages = readdirSync(join(process.cwd(), "public", lang, "about")).filter((f) => f.endsWith(".html"));
      expect(pages.length).toBeGreaterThan(0);
      for (const page of pages) {
        expect(read(`public/${lang}/about/${page}`), `${lang}/about/${page}`).toContain('<script src="/about/landing-seen.js"></script>');
      }
    }
  });
});

it("keeps dashboard effects unmounted during auth resolution and static navigation", () => {
  vi.useFakeTimers();
  const original = window.location.href;
  try {
    window.history.replaceState(null, "", "/ko/");
    const replace = vi.fn();
    const { result, rerender } = renderHook(() => useAboutLandingRedirect(replace));
    expect(result.current).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    visitor.loading = false;
    rerender();
    rerender();
    expect(replace).toHaveBeenCalledExactlyOnceWith("/ko/about/");
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(8000));
    expect(result.current).toBe(true);
    expect(replace).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    visitor.loading = true;
    window.history.replaceState(null, "", original);
  }
});
