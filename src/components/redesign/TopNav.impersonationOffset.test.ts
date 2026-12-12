import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// 위임 로그인 중에는 상단 막대가 배너 높이만큼 내려오는데(TopNav.tsx sticky top), 더보기 메뉴는 막대 높이만
// 반영해 첫 검색 줄이 막대에 가려지고 검색 버튼 클릭을 막대가 받았다(#2212).
// 막대 아래에 붙는 고정 위치 메뉴는 모든 화면 폭에서 배너 높이를 더한다(배너가 없으면 0).
describe("위임 배너가 있을 때 상단 막대 아래 메뉴 위치", () => {
  const css = readFileSync(resolve(import.meta.dirname, "TopNav.css"), "utf8");
  const tsx = readFileSync(resolve(import.meta.dirname, "TopNav.tsx"), "utf8");
  const banner = "var(--impersonation-banner-height, 0px)";

  it("상단 막대는 배너 높이만큼 내려온다(이 전제가 바뀌면 메뉴 규칙도 다시 본다)", () => {
    expect(tsx).toContain(`top: "${banner}"`);
  });

  it("더보기 메뉴의 top 은 기본·넓은 화면·좁은 화면 모두 배너 높이를 더한다", () => {
    const tops = [...css.matchAll(/\.mobile-navigation \{[^}]*?\btop: ([^;]+);/g)].map((m) => m[1]!);
    expect(tops).toHaveLength(3);
    for (const top of tops) expect(top).toContain(banner);
  });

  it("좁은 화면에서 고정 위치가 되는 프로필 메뉴도 배너 높이를 더하고 그만큼 높이를 줄인다", () => {
    const fixed = css.match(/\.top-nav-profile-menu \{ position: fixed;([^}]*)\}/);
    expect(fixed).not.toBeNull();
    expect(fixed![1]).toMatch(new RegExp(`top: calc\\([^;]*${banner.replace(/[()]/g, "\\$&")}\\)`));
    expect(fixed![1]).toMatch(/max-height: calc\(100dvh - [^;]*- var\(--impersonation-banner-height, 0px\)\)/);
  });
});
