import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";

const mocks = vi.hoisted(() => ({
  getIdToken: vi.fn(async () => "token"),
  auth: { currentUser: { uid: "u1" } as { uid: string; getIdToken?: () => Promise<string> } | null },
  create: vi.fn(),
  httpsCallable: vi.fn(),
  ensureAppCheckReady: vi.fn(async () => {}),
}));
vi.mock("./firebase", () => ({ auth: mocks.auth, functions: {}, ensureAppCheckReady: mocks.ensureAppCheckReady }));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.httpsCallable }));

import { isHandoffBlocked, readScreenLoginRequest, signInScreen } from "./screenLogin";

const state = "0f8b6c1e-1111-2222-3333-444455556666";
const code = "c".repeat(43);
const read = (query: string) => readScreenLoginRequest(new URLSearchParams(query));
const user = (claims: object, isAnonymous = false) => ({ isAnonymous, getIdTokenResult: async () => ({ claims }) }) as unknown as User;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.currentUser = { uid: "u1", getIdToken: mocks.getIdToken };
  mocks.create.mockResolvedValue({ data: { code } });
  mocks.httpsCallable.mockReturnValue(mocks.create);
});

describe("PC 화면 로그인 요청", () => {
  it("state 형식이 맞지 않으면 받지 않는다", () => {
    for (const query of ["", "state=", "state=short", `state=${"a".repeat(129)}`, "state=aaaaaaaaaaaaaaaa%26x%3D1"]) {
      expect(read(query)).toBeNull();
    }
  });

  it("돌아갈 곳은 허용한 두 곳만 고른다", () => {
    expect(read(`state=${state}`)?.origin).toBe("https://screen.orider.co.kr");
    expect(read(`state=${state}&to=https://miranae-orider-g1-screen.web.app`)?.origin).toBe("https://miranae-orider-g1-screen.web.app");
    for (const to of ["https://evil.example", "https://screen.orider.co.kr.evil.example", "https://miranae-orider-g1-screen.web.app/x", "//evil.example", "javascript:alert(1)"]) {
      expect(read(`state=${state}&to=${encodeURIComponent(to)}`)?.origin).toBe("https://screen.orider.co.kr");
    }
  });

  it("익명·위임·워치 세션은 막는다", async () => {
    expect(await isHandoffBlocked(user({}, true))).toBe(true);
    for (const claims of [{ impersonated: true }, { impersonatedBy: "admin" }, { oriderWear: true }]) {
      expect(await isHandoffBlocked(user(claims))).toBe(true);
    }
    expect(await isHandoffBlocked(user({}))).toBe(false);
  });
});

describe("PC 화면으로 돌아가기", () => {
  const request = { state, origin: "https://screen.orider.co.kr" } as const;

  it("인증 토큰을 얻지 못하면 발급하지 않는다", async () => {
    mocks.getIdToken.mockRejectedValueOnce({ code: "auth/user-token-expired" });
    await expect(signInScreen(request, "u1", vi.fn())).rejects.toMatchObject({ code: "auth/user-token-expired" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("같은 계정이라도 세션이 교체되면 발급하지 않는다", async () => {
    mocks.ensureAppCheckReady.mockImplementationOnce(async () => { mocks.auth.currentUser = { uid: "u1" }; });
    await expect(signInScreen(request, "u1", vi.fn())).rejects.toThrow("account-changed");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("코드를 만들어 fragment 로 넘긴다", async () => {
    const replace = vi.fn();
    await signInScreen(request, "u1", replace);
    expect(mocks.httpsCallable).toHaveBeenCalledWith({}, "webHandoffCreateCode");
    expect(replace).toHaveBeenCalledWith(`https://screen.orider.co.kr/#handoff=${code}&state=${state}`);
  });

  it("그 사이 계정이 바뀌었거나 코드 형식이 다르면 이동하지 않는다", async () => {
    const replace = vi.fn();
    mocks.create.mockImplementationOnce(async () => {
      mocks.auth.currentUser = { uid: "u2" };
      return { data: { code } };
    });
    await expect(signInScreen(request, "u1", replace)).rejects.toThrow("account-changed");
    mocks.auth.currentUser = { uid: "u1", getIdToken: mocks.getIdToken };
    mocks.create.mockResolvedValueOnce({ data: { code: "bad&x=1" } });
    await expect(signInScreen(request, "u1", replace)).rejects.toThrow("invalid-code");
    expect(replace).not.toHaveBeenCalled();
  });
});
