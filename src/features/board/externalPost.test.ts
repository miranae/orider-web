import { describe, expect, it } from "vitest";
import { formatBoardDateTime, formatPostDate, formatPostDateTime, postAuthorName } from "./externalPost";

const kstMidnight = Date.parse("2026-03-05T00:00:00+09:00");

describe("external board posts", () => {
  it("shows the source instead of the original author's name", () => {
    expect(postAuthorName({ sourceSite: "clien", nickname: "원글쓴이" })).toBe("clien");
    expect(postAuthorName({ sourceSite: null, nickname: "Rider" })).toBe("Rider");
  });

  it("shows only the Korean source date, whatever the viewer's time zone", () => {
    const post = { sourceSite: "clien", createdAt: kstMidnight };
    expect(formatPostDateTime(post, "en-US")).toBe("3/5/2026");
    expect(formatPostDate(post, "en-US")).toBe("3/5/2026");
  });

  it("keeps minutes and drops seconds for user posts, including midnight", () => {
    const createdAt = new Date(2026, 2, 5, 0, 0, 37).getTime();
    expect(formatPostDateTime({ sourceSite: null, createdAt }, "en-US")).toMatch(/^3\/5\/2026, 12:00\sAM$/);
  });

  it("returns an empty string for a missing timestamp", () => {
    expect(formatBoardDateTime(Number.NaN, "en-US")).toBe("");
  });
});
