import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 글자 단계 덮어쓰기 회귀 검사 (theme/README "글자 단계 사용 기준").
 *
 * 글자 크기는 휴대폰(iOS)·데스크톱(M3) 두 벌이고, 단계 이름(`<Text variant>`, `--fs-*`)만 쓰면 모드에 맞는 크기가 나온다.
 * 단계에 다른 크기를 덮어쓰면 같은 단계가 화면마다 달라지고 데스크톱 모드도 따라가지 않는다 — 코치 탭만 글자가 달랐던 원인.
 * 데이터 수치(`data*`·`num`·`unit`·`mono`)는 앱 비례를 따르는 별도 체계라 검사하지 않는다.
 */

const SRC = join(process.cwd(), "src");
const TEXT_ROLE_VARIANTS = ["caption", "eyebrow", "label", "status", "bodySmall", "body", "bodyMedium", "bodyLarge", "subtitle", "title", "pageTitle"];
const TEXT_ROLE_CLASSES = TEXT_ROLE_VARIANTS.map((v) => v.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
/** 단계 정의 자체와 앱 임베드(legacy 체계)는 제외한다. */
const CSS_OWNERS = new Set(["src/theme/components/components.css"]);
/** 16px(--fs-base)은 대응 단계가 없다 — 정의(index.css·theme)와 앱 임베드만 남긴다. */
const FS_BASE_ALLOWED = new Set(["src/index.css", "src/embedded/embedded.css", "src/features/training/plan/MobilePlanContent.css"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(css|tsx)$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(path);
  }
  return out;
}

const files = walk(SRC).map((path) => ({ rel: relative(process.cwd(), path), text: readFileSync(path, "utf8") }));
const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** `<Text ...>` 여는 태그를 중괄호 깊이를 세며 찾는다 — 정규식 역추적 없이 `{...}` 안의 `>`·`=>` 를 건너뛴다. */
function* textTags(text: string): Generator<{ tag: string; index: number }> {
  for (const start of text.matchAll(/<Text\b/g)) {
    const from = start.index ?? 0;
    let depth = 0;
    for (let i = from + start[0].length; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
      else if (depth === 0 && c === "<") break;
      else if (depth === 0 && c === ">" && text[i - 1] !== "=") {
        yield { tag: text.slice(from, i + 1), index: from };
        break;
      }
    }
  }
}

describe("글자 단계 덮어쓰기", () => {
  it("CSS 에서 글자 단계 클래스의 font-size 를 바꾸지 않는다", () => {
    const classPattern = new RegExp(`\\.ds-text--(?:${TEXT_ROLE_CLASSES.join("|")})(?![\\w-])`);
    const hits: string[] = [];
    for (const { rel, text } of files.filter((f) => f.rel.endsWith(".css") && !CSS_OWNERS.has(f.rel))) {
      for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        // `:not(.ds-text--x)` 는 그 단계를 빼는 선택자라 덮어쓰기가 아니다.
        const selector = rule[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/:not\([^)]*\)/g, "");
        if (selector.includes("data-type-scale=\"legacy\"")) continue;
        if (classPattern.test(selector) && /(^|;)\s*font-size\s*:/.test(rule[2])) hits.push(`${rel}:${lineOf(text, rule.index ?? 0)} ${selector.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("글자 단계 <Text> 에 인라인 fontSize 를 주지 않는다", () => {
    const variant = new RegExp(`\\bvariant="(?:${TEXT_ROLE_VARIANTS.join("|")})"`);
    const hits: string[] = [];
    for (const { rel, text } of files.filter((f) => f.rel.endsWith(".tsx"))) {
      for (const { tag, index } of textTags(text)) {
        if (variant.test(tag) && /\bfontSize\s*:/.test(tag)) hits.push(`${rel}:${lineOf(text, index)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("16px(--fs-base)을 새로 쓰지 않는다", () => {
    const hits = files.filter((f) => !f.rel.startsWith("src/theme/") && !FS_BASE_ALLOWED.has(f.rel) && f.text.includes("--fs-base")).map((f) => f.rel);
    expect(hits).toEqual([]);
  });
});
