import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ORIDER_APP_STORE_URL, ORIDER_PLAY_STORE_URL } from "../constants/appStoreLinks";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const script = read("public/about/course-link.js");

/** 정적 페이지를 읽어 주어진 기기·주소로 course-link.js 를 실행한다. */
function open(agent: string, search = "", maxTouchPoints = 0, lang = "ko") {
  const page = new DOMParser().parseFromString(read(`public/${lang}/indoor/otgeori/index.html`), "text/html");
  new Function("window", "document", script)({ navigator: { userAgent: agent, maxTouchPoints }, location: { search } }, page);
  const find = (selector: string) => page.querySelector<HTMLAnchorElement>(selector)!;
  return {
    page,
    button: find("[data-app-open]"),
    play: find("[data-play-store]").getAttribute("href")!,
    iosHint: find("[data-ios-hint]"),
    desktopHint: find("[data-desktop-hint]"),
  };
}

const ANDROID = "Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)";
const DESKTOP_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const referrerOf = (url: string) => new URL(url).searchParams.get("referrer");

describe("course link pages", () => {
  it.each(["ko", "en"])("%s keeps working store links and no inline script without JavaScript", (lang) => {
    const html = read(`public/${lang}/indoor/otgeori/index.html`);
    const page = new DOMParser().parseFromString(html, "text/html");
    expect(page.querySelector("[data-app-open]")!.hasAttribute("hidden")).toBe(true);
    expect(page.querySelector(`a[href="${ORIDER_APP_STORE_URL}"]`)).not.toBeNull();
    const play = page.querySelector("[data-play-store]")!.getAttribute("href")!;
    expect(play.startsWith(ORIDER_PLAY_STORE_URL)).toBe(true);
    expect(referrerOf(play)).toBe("indoor=otgeori");
    for (const tag of page.querySelectorAll("script")) expect(tag.getAttribute("src")).toBeTruthy();
    expect(page.querySelector('meta[property="og:image"]')!.getAttribute("content")).toMatch(/^https:\/\/orider\.co\.kr\//);
  });

  it("Android opens the app through an intent with the Play referrer as fallback", () => {
    const { button, play } = open(ANDROID, "?utm_source=cafe&utm_medium=post&utm_campaign=otgeori-1&other=1");
    expect(button.hidden).toBe(false);
    expect(play.startsWith(ORIDER_PLAY_STORE_URL)).toBe(true);
    expect(referrerOf(play)).toBe("indoor=otgeori&utm_source=cafe&utm_medium=post&utm_campaign=otgeori-1");
    expect(button.getAttribute("href")).toBe(
      `intent://indoor/otgeori#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=${encodeURIComponent(play)};end`,
    );
  });

  it("treats an Android tablet with a desktop UA as Android", () => {
    const tablet = open("Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36", "", 5);
    expect(tablet.button.getAttribute("href")).toMatch(/^intent:\/\/indoor\/otgeori#Intent;/);
    expect(tablet.desktopHint.hidden).toBe(true);
    expect(open("Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36").button.hidden).toBe(true);
  });

  it("drops utm values with unexpected characters or length", () => {
    const search = `?utm_source=${encodeURIComponent("a&invite=1;end")}&utm_medium=${"x".repeat(65)}&utm_campaign=${encodeURIComponent("<b>")}`;
    const { button, play } = open(ANDROID, search);
    expect(referrerOf(play)).toBe("indoor=otgeori");
    expect(button.getAttribute("href")!.match(/;end/g)).toHaveLength(1);
  });

  it.each([
    ["iPhone", IPHONE, 5],
    ["iPadOS with a desktop UA", DESKTOP_MAC, 5],
  ])("%s opens the app scheme and reveals the App Store path on tap", (_name, agent, touch) => {
    const { button, iosHint, desktopHint } = open(agent, "", touch, "en");
    expect(button.hidden).toBe(false);
    expect(button.getAttribute("href")).toBe("orider://indoor/otgeori");
    expect(iosHint.hidden).toBe(true);
    button.addEventListener("click", (event) => event.preventDefault());
    button.click();
    expect(iosHint.hidden).toBe(false);
    expect(iosHint.querySelector("a")!.getAttribute("href")).toBe(ORIDER_APP_STORE_URL);
    expect(desktopHint.hidden).toBe(true);
  });

  it("desktop shows the phone address instead of the app button", () => {
    const { button, desktopHint } = open(DESKTOP_MAC);
    expect(button.hidden).toBe(true);
    expect(desktopHint.hidden).toBe(false);
    expect(desktopHint.textContent).toContain("orider.co.kr/indoor/otgeori");
  });

  it("redirects the language-less ad address before the SPA fallback", () => {
    for (const file of ["firebase.json", "firebase.stage.json"]) {
      const { redirects } = JSON.parse(read(file)).hosting;
      for (const source of ["/indoor/otgeori", "/indoor/otgeori/"]) {
        expect(redirects, file).toContainEqual({ source, destination: "/ko/indoor/otgeori/", type: 302 });
      }
    }
  });
});
