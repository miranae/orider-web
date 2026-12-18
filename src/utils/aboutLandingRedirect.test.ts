import { describe, expect, it } from "vitest";
import { aboutLandingTarget, type AboutLandingInput } from "./aboutLandingRedirect";

const base: AboutLandingInput = {
  lang: "ko",
  path: "/",
  search: "",
  landingUrl: "https://orider.co.kr/ko",
  currentUrl: "https://orider.co.kr/ko",
  referrer: "",
  authLoading: false,
  signedIn: false,
  aboutSeen: false,
};

describe("aboutLandingTarget", () => {
  it("sends a signed-out visitor who lands on the home straight to the static about page", () => {
    expect(aboutLandingTarget(base)).toBe("/ko/about/");
  });

  it("treats a trailing slash on the landing URL as the same home", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/ko/", currentUrl: "https://orider.co.kr/ko/" })).toBe("/ko/about/");
  });

  it("redirects English home visitors to the English about page", () => {
    expect(aboutLandingTarget({ ...base, lang: "en", landingUrl: "https://orider.co.kr/en", currentUrl: "https://orider.co.kr/en" })).toBe("/en/about/");
  });

  it("redirects visitors who opened the bare root, which the locale redirect sent to the home", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/" })).toBe("/ko/about/");
  });

  it("redirects visitors arriving from a search engine", () => {
    expect(aboutLandingTarget({ ...base, referrer: "https://www.google.com/" })).toBe("/ko/about/");
  });

  it("waits until auth has settled", () => {
    expect(aboutLandingTarget({ ...base, authLoading: true })).toBeNull();
  });

  it("never redirects a signed-in user, guests included", () => {
    expect(aboutLandingTarget({ ...base, signedIn: true })).toBeNull();
  });

  it("keeps the home when the visitor came from the about page's 'browse on the web' link", () => {
    expect(aboutLandingTarget({ ...base, referrer: "https://orider.co.kr/ko/about/" })).toBeNull();
  });

  it("keeps the home when returning from the sign-in handler on an orider subdomain or firebaseapp.com", () => {
    expect(aboutLandingTarget({ ...base, referrer: "https://auth.orider.co.kr/" })).toBeNull();
    expect(aboutLandingTarget({ ...base, referrer: "https://miranae-orider-g1.firebaseapp.com/__/auth/handler" })).toBeNull();
  });

  it("redirects visitors coming from an unrelated Firebase Hosting site", () => {
    expect(aboutLandingTarget({ ...base, referrer: "https://example.firebaseapp.com/" })).toBe("/ko/about/");
  });

  it("keeps the home when the about page was already seen in this tab, even without a referrer", () => {
    expect(aboutLandingTarget({ ...base, aboutSeen: true })).toBeNull();
  });

  it("keeps the home when the landing URL carried a query that boot code stripped before mount", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/ko?handoff=expired" })).toBeNull();
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/ko?q=seoul" })).toBeNull();
  });

  it("keeps the home when the landing URL carried a fragment (app handoff, impersonation)", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/ko#handoff=expired" })).toBeNull();
  });

  it("keeps the home when the referrer is the same site on another host (stage, preview)", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://stage.example.dev/ko", currentUrl: "https://stage.example.dev/ko", referrer: "https://stage.example.dev/ko/about/" })).toBeNull();
  });

  it("keeps the home when the page was not the first page loaded in this tab", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: "https://orider.co.kr/ko/explore" })).toBeNull();
  });

  it("keeps the home when the landing URL is unknown", () => {
    expect(aboutLandingTarget({ ...base, landingUrl: null })).toBeNull();
  });

  it("keeps the home when the URL carries a query (search, feed scope, share links)", () => {
    expect(aboutLandingTarget({ ...base, search: "?q=seoul", landingUrl: "https://orider.co.kr/ko?q=seoul", currentUrl: "https://orider.co.kr/ko?q=seoul" })).toBeNull();
  });

  it("keeps non-home paths", () => {
    expect(aboutLandingTarget({ ...base, path: "/explore" })).toBeNull();
  });

  it("keeps languages that have no static about page", () => {
    expect(aboutLandingTarget({ ...base, lang: "ja", landingUrl: "https://orider.co.kr/ja", currentUrl: "https://orider.co.kr/ja" })).toBeNull();
  });
});
