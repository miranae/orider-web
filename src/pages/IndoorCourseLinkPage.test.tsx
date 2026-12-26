import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ORIDER_APP_STORE_URL } from "../constants/appStoreLinks";
import { INDOOR_COURSE_SLUGS } from "../features/indoor-link/links";
import { SUPPORTED_LANGS } from "../i18n/detector";
import IndoorCourseLinkPage from "./IndoorCourseLinkPage";

const open = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/:lang/indoor/:slug?" element={<IndoorCourseLinkPage />} /></Routes>
  </MemoryRouter>,
);
const agent = (userAgent: string) => vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
const hrefs = () => screen.getAllByRole("link").map((link) => link.getAttribute("href")!);
const appLinks = () => hrefs().filter((href) => /^(orider|intent):/.test(href));
const playLinks = () => hrefs()
  .filter((href) => new URL(href, "https://orider.co.kr").origin === "https://play.google.com");
const referrers = () => playLinks().map((href) => new URL(href).searchParams.get("referrer"));

afterEach(() => vi.restoreAllMocks());

describe("indoor course link page", () => {
  it.each(SUPPORTED_LANGS.flatMap((lang) => INDOOR_COURSE_SLUGS.map((slug) => [lang, slug])))(
    "%s/%s shows the course with both stores and carries it in the Play referrer", (lang, slug) => {
      open(`/${lang}/indoor/${slug}`);
      const names = JSON.parse(readFileSync(`src/i18n/resources/${lang}/indoorLink.json`, "utf8")).courses;
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(names[slug].name);
      expect(hrefs()).toContain(ORIDER_APP_STORE_URL);
      expect(referrers()).toEqual([`indoor=${slug}`]);
      expect(appLinks()).toEqual([]);
    });

  it("opens the app on iPhone without offering Google Play", () => {
    agent("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)");
    open("/ja/indoor/namsan");
    expect(appLinks()).toEqual(["orider://indoor/namsan"]);
    expect(referrers()).toEqual([]);
  });

  it("falls back to Google Play with the course and checked utm values on Android", () => {
    agent("Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile");
    open("/ko/indoor/bukak?utm_source=cafe&utm_medium=a%26b");
    expect(referrers()).toEqual(["indoor=bukak&utm_source=cafe"]);
    const play = playLinks()[0]!;
    expect(appLinks()).toEqual([
      `intent://indoor/bukak#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=${encodeURIComponent(play)};end`,
    ]);
    expect(hrefs()).not.toContain(ORIDER_APP_STORE_URL);
  });

  it.each(["/ko/indoor/unknown", "/ko/indoor"])("%s still guides to every course without a referrer", (path) => {
    agent("Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile");
    open(path);
    expect(appLinks()).toEqual([]);
    expect(referrers()).toEqual([null]);
    for (const slug of INDOOR_COURSE_SLUGS) expect(hrefs()).toContain(`/ko/indoor/${slug}`);
  });

  it("registers the ad address for iOS app links in every supported language", () => {
    const { paths } = JSON.parse(readFileSync("public/.well-known/apple-app-site-association", "utf8")).applinks.details[0];
    expect(paths).toEqual(expect.arrayContaining(["/indoor/*", ...SUPPORTED_LANGS.map((lang) => `/${lang}/indoor/*`)]));
  });
});
