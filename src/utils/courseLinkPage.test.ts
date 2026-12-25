import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ORIDER_APP_STORE_URL, ORIDER_PLAY_STORE_URL } from "../constants/appStoreLinks";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const script = read("public/about/course-link.js");
const parse = (lang: string) => new DOMParser().parseFromString(read(`public/${lang}/indoor/otgeori/index.html`), "text/html");

/** 정적 페이지를 읽어 주어진 기기·주소로 course-link.js 를 실행한다. */
function open(agent: string, search = "", maxTouchPoints = 0, lang = "ko") {
  const page = parse(lang);
  new Function("window", "document", script)({ navigator: { userAgent: agent, maxTouchPoints }, location: { search } }, page);
  const find = (selector: string) => page.querySelector<HTMLAnchorElement>(selector)!;
  return { page, button: find("[data-app-open]"), play: find("[data-play-store]").getAttribute("href")! };
}

/** 화면에 보이는 기기별 요소 이름. */
function visible(page: Document) {
  const parts: Record<string, string> = {
    open: "[data-app-open]",
    appStore: `.course-store[href="${ORIDER_APP_STORE_URL}"]`,
    playStore: "[data-play-store]",
    iosSteps: '.course-note[data-show="ios"]',
    androidNote: '.course-note[data-show="android"]',
    inApp: '[data-show="inapp"]',
    browserTip: '[data-show="browser"]',
    external: '[data-show="kakao"]',
    qr: ".course-qr",
  };
  return Object.keys(parts).filter((name) => !page.querySelector<HTMLElement>(parts[name]!)!.hidden);
}

const ANDROID = "Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)";
const DESKTOP_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const referrerOf = (url: string) => new URL(url).searchParams.get("referrer");

const IOS_PARTS = ["open", "appStore", "iosSteps", "browserTip"];
const ANDROID_PARTS = ["open", "playStore", "androidNote", "browserTip"];

describe("course link pages", () => {
  it.each(["ko", "en"])("%s shows both stores and no app button without JavaScript", (lang) => {
    const page = parse(lang);
    expect(visible(page)).toEqual(["appStore", "playStore"]);
    const play = page.querySelector("[data-play-store]")!.getAttribute("href")!;
    expect(play.startsWith(ORIDER_PLAY_STORE_URL)).toBe(true);
    expect(referrerOf(play)).toBe("indoor=otgeori");
    for (const tag of page.querySelectorAll("script")) expect(tag.getAttribute("src")).toBeTruthy();
    expect(page.querySelectorAll("style, [style]")).toHaveLength(0);
    expect(page.querySelector('meta[property="og:image"]')!.getAttribute("content")).toBe("https://orider.co.kr/about/hero-ride.jpg");
    expect(page.querySelector("video")!.getAttribute("poster")).toBe("/about/hero-ride.jpg");
  });

  it.each(["ko", "en"])("%s links riders without a sensor to an existing indoor section", (lang) => {
    const [path, anchor] = parse(lang).querySelector(".course-need a")!.getAttribute("href")!.split("#");
    const file = `public${path}${path!.endsWith("/") ? "index.html" : ""}`;
    expect(read(file)).toContain(`id="${anchor}"`);
  });

  it("Android shows only Google Play and opens the app through an intent with the Play referrer as fallback", () => {
    const { page, button, play } = open(ANDROID, "?utm_source=cafe&utm_medium=post&utm_campaign=otgeori-1&other=1");
    expect(visible(page)).toEqual(ANDROID_PARTS);
    expect(play.startsWith(ORIDER_PLAY_STORE_URL)).toBe(true);
    expect(referrerOf(play)).toBe("indoor=otgeori&utm_source=cafe&utm_medium=post&utm_campaign=otgeori-1");
    expect(button.getAttribute("href")).toBe(
      `intent://indoor/otgeori#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=${encodeURIComponent(play)};end`,
    );
  });

  it("treats an Android tablet with a desktop UA as Android", () => {
    const agent = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36";
    const tablet = open(agent, "", 5);
    expect(visible(tablet.page)).toEqual(ANDROID_PARTS);
    expect(tablet.button.getAttribute("href")).toMatch(/^intent:\/\/indoor\/otgeori#Intent;/);
    expect(visible(open(agent).page)).toEqual(["appStore", "playStore", "qr"]);
  });

  it("drops utm values with unexpected characters or length", () => {
    const search = `?utm_source=${encodeURIComponent("a&invite=1;end")}&utm_medium=${"x".repeat(65)}&utm_campaign=${encodeURIComponent("<b>")}`;
    const { button, play } = open(ANDROID, search);
    expect(referrerOf(play)).toBe("indoor=otgeori");
    expect(button.getAttribute("href")!.match(/;end/g)).toHaveLength(1);
  });

  it.each([
    ["iPhone", IPHONE],
    ["iPadOS with a desktop UA", DESKTOP_MAC],
  ])("%s shows only the App Store with the two install steps", (_name, agent) => {
    const { page, button } = open(agent, "", 5, "en");
    expect(visible(page)).toEqual(IOS_PARTS);
    expect(button.getAttribute("href")).toBe("orider://indoor/otgeori");
  });

  it.each([
    ["Naver on Android", `${ANDROID} NAVER(inapp; search; 2000; 12.0.0)`, ANDROID_PARTS],
    ["Instagram on iPhone", `${IPHONE} Instagram 400.0.0`, IOS_PARTS],
    ["an Android WebView", "Mozilla/5.0 (Linux; Android 16; wv) Chrome/140 Mobile", ANDROID_PARTS],
  ])("%s gets the in-app browser notice instead of the small tip", (_name, agent, parts) => {
    expect(visible(open(agent).page)).toEqual(parts.map((part) => (part === "browserTip" ? "inApp" : part)));
  });

  it.each([
    ["ko", `${IPHONE} KAKAOTALK 25.0.0`, "?utm_source=cafe&utm_campaign=otgeori-1&other=1", "?utm_source=cafe&utm_campaign=otgeori-1", ["open", "external", "appStore", "iosSteps"]],
    ["en", `${ANDROID} KAKAOTALK 25.0.0`, `?utm_source=${encodeURIComponent("a&url=https://evil.example")}&utm_medium=${"x".repeat(65)}`, "", ["open", "external", "playStore", "androidNote"]],
  ])("%s KakaoTalk offers a button to the fixed page in the external browser", (lang, agent, search, query, parts) => {
    const { page } = open(agent, search, 0, lang);
    expect(visible(page).sort()).toEqual([...parts].sort());
    expect(page.querySelector('[data-show="kakao"]')!.getAttribute("href")).toBe(
      `kakaotalk://web/openExternal?url=${encodeURIComponent(`https://orider.co.kr/${lang}/indoor/otgeori/${query}`)}`,
    );
  });

  it("desktop shows the QR code and both stores without the app button", () => {
    const { page } = open(DESKTOP_MAC);
    expect(visible(page)).toEqual(["appStore", "playStore", "qr"]);
    expect(page.querySelector(".course-qr")!.textContent).toContain("orider.co.kr/indoor/otgeori");
    expect(read("public/about/course-otgeori-qr.svg")).toContain("<svg xmlns=");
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
