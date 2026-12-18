import { expect, it } from "vitest";
import { feedSessionKey } from "./feedSessionKey";

it("keys separate viewer objects independently", () => {
  const first = { uid: "viewer" };
  const second = { uid: "viewer" };
  expect(feedSessionKey(first)).toBe(feedSessionKey(first));
  expect(feedSessionKey(second)).not.toBe(feedSessionKey(first));
});
