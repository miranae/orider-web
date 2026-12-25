import { expect, it } from "vitest";
import { observerPackEnv } from "./observerTransport";

it("임베드 화면과 로그아웃 상태에서는 3D 팩을 공급하지 않는다", () => {
  type Services = Parameters<typeof observerPackEnv>[0];
  expect(observerPackEnv({scope: "embedded", auth: {currentUser: {uid: "u"}}} as unknown as Services, "event")).toBeNull();
  expect(observerPackEnv({auth: {currentUser: null}} as unknown as Services, "event")).toBeNull();
});
