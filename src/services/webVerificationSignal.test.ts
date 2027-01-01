import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BUNDLED_FUNCTIONS_BASES } from "./runtimeConfig";

const cfg = vi.hoisted(() => ({ appEnvironment: "production", deploymentProfile: "bundled-production", firebaseFunctionsBase: "" }));
vi.mock("./runtimeConfig", async load => ({
  ...await load<typeof import("./runtimeConfig")>(), getRuntimeConfig: () => cfg,
}));
const rejected = { code: "appCheck/initial-throttle", customData: { httpStatus: 403 }, message: "secret" };
const send = vi.fn().mockResolvedValue(undefined);
const base = BUNDLED_FUNCTIONS_BASES.production;
beforeEach(() => {
  vi.resetModules();
  send.mockClear();
  sessionStorage.clear();
  cfg.firebaseFunctionsBase = base;
  vi.stubGlobal("location", {origin:"https://orider.co.kr",pathname:"/ko/",search:"?code=secret"});
  vi.stubGlobal("navigator", { userAgent: "Chrome", webdriver: false });
  vi.stubGlobal("fetch", send);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); });

it.each([
  [true, "Chrome", true, "automation"],
  [false, "HeadlessChrome", true, "automation"],
  [false, "Chrome", true, "interaction"],
  [false, "Chrome", false, "unknown"],
] as const)("classifies signals without forwarding raw details %s %s %s", async (webdriver, userAgent, click, expected) => {
  vi.stubGlobal("navigator", {webdriver, userAgent});
  if (click) sessionStorage.setItem("orider:home-click-at", String(Date.now()));
  const {reportWebVerificationRefusal: report} = await import("./webVerificationSignal");
  report(rejected); report(rejected);
  vi.resetModules();
  (await import("./webVerificationSignal")).reportWebVerificationRefusal(rejected);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(base+"/readyz?web_ac403=v1_home_"+expected, {
    method:"HEAD", mode:"no-cors", credentials:"omit", referrerPolicy:"no-referrer",
    cache:"no-store", redirect:"follow", keepalive:true,
  });
});
it("skips local throttles, unrelated errors and unapproved destinations", async () => {
  const {reportWebVerificationRefusal: report} = await import("./webVerificationSignal");
  report({...rejected, code:"appCheck/throttled"});
  report({...rejected, customData:{httpStatus:429}});
  report(null);
  cfg.firebaseFunctionsBase = "https://example.org";
  report(rejected);
  expect(send).not.toHaveBeenCalled();
});
it("limits diagnostics even when storage and transport fail", async () => {
  const {reportWebVerificationRefusal: report} = await import("./webVerificationSignal");
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {throw Error("blocked");});
  send.mockRejectedValueOnce(Error("offline"));
  report(rejected); report(rejected);
  expect(send).toHaveBeenCalledTimes(1);
});
it("expires the click hint and opens a new reporting window after 30 minutes", async () => {
  const {reportWebVerificationRefusal: report} = await import("./webVerificationSignal");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  sessionStorage.setItem("orider:home-click-at", String(now - 61000));
  report(rejected);
  expect(send.mock.calls[0]?.[0]).toBe(base+"/readyz?web_ac403=v1_home_unknown");
  clock.mockReturnValue(now + 1799999);
  report(rejected);
  expect(send).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(now + 1800000);
  report(rejected);
  expect(send).toHaveBeenCalledTimes(2);
});
