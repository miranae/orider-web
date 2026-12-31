import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ScreenLoginPage from "./ScreenLoginPage";

const mocks = vi.hoisted(() => ({
  auth: { user: null as null | object, profile: null, loading: false, signIn: vi.fn(async () => {}), logout: vi.fn(async () => {}) },
  signInScreen: vi.fn(async () => {}),
  blocked: false,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../services/screenLogin", async () => ({
  readScreenLoginRequest: (params: URLSearchParams) => (params.get("state") ? { state: params.get("state"), origin: "https://screen.orider.co.kr" } : null),
  isHandoffBlocked: async () => mocks.blocked,
  signInScreen: mocks.signInScreen,
}));

const show = (query = "?state=abcdefgh12345678") => render(<MemoryRouter initialEntries={[`/screen-login${query}`]}><ScreenLoginPage /></MemoryRouter>);
const signedIn = { uid: "u1", email: null, displayName: "라이더" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = signedIn;
  mocks.blocked = false;
});

describe("PC 화면 로그인", () => {
  it("계정을 보여 주고, 누른 뒤에만 코드를 만든다", async () => {
    show();
    const confirm = await screen.findByTestId("A3-1-2");
    expect(screen.getByText("라이더")).toBeInTheDocument();
    expect(mocks.signInScreen).not.toHaveBeenCalled();
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.signInScreen).toHaveBeenCalledWith({ state: "abcdefgh12345678", origin: "https://screen.orider.co.kr" }, "u1"));
  });

  it("다른 계정 사용은 로그아웃하고 로그인 창을 연다", async () => {
    show();
    fireEvent.click(await screen.findByTestId("A3-1-3"));
    await waitFor(() => expect(mocks.auth.signIn).toHaveBeenCalledTimes(1));
    expect(mocks.auth.logout).toHaveBeenCalledTimes(1);
  });

  it("로그인하지 않았으면 로그인 창을 한 번 연다", async () => {
    mocks.auth.user = null;
    show();
    expect(await screen.findByTestId("A3-1-1")).toBeInTheDocument();
    expect(mocks.auth.signIn).toHaveBeenCalledTimes(1);
  });

  it("익명·위임 세션은 확인 버튼 없이 안내한다", async () => {
    mocks.blocked = true;
    show();
    expect(await screen.findByTestId("A3-1-4")).toBeInTheDocument();
    expect(screen.queryByTestId("A3-1-2")).not.toBeInTheDocument();
  });

  it("state 가 없으면 PC 화면에서 다시 시작하라고 안내한다", () => {
    mocks.auth.user = null;
    show("");
    expect(screen.getByTestId("A3-1-5")).toBeInTheDocument();
    expect(mocks.auth.signIn).not.toHaveBeenCalled();
  });
});

it.each(["functions/unauthenticated", "auth/user-token-expired", "functions/failed-precondition"])(
  "%s 세션은 재로그인 전까지 발급을 반복하지 않는다", async (code) => {
    mocks.signInScreen.mockRejectedValueOnce({ code });
    show();
    const confirm = await screen.findByTestId("A3-1-2");
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByTestId("A3-1-3")).toBeEnabled());
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(mocks.signInScreen).toHaveBeenCalledTimes(1);
  },
);

it("네트워크 장애에서는 사용자가 재시도할 수 있다", async () => {
  mocks.signInScreen.mockRejectedValueOnce({ code: "functions/unavailable" });
  show();
  const confirm = await screen.findByTestId("A3-1-2");
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  expect(mocks.signInScreen).toHaveBeenCalledTimes(2);
});

it("이전 세션에서 늦게 도착한 401은 새 계정 발급을 막지 않는다", async () => {
  let reject!: (reason: unknown) => void;
  mocks.signInScreen.mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
  const view = show();
  fireEvent.click(await screen.findByTestId("A3-1-2"));
  mocks.auth.user = { ...signedIn, uid: "u2" };
  view.rerender(<MemoryRouter><ScreenLoginPage /></MemoryRouter>);
  const confirm = await screen.findByTestId("A3-1-2");
  await act(async () => reject({ code: "functions/unauthenticated" }));
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.signInScreen).toHaveBeenLastCalledWith(expect.anything(), "u2"));
});

it("만료된 계정 로그아웃 실패 후 발급 버튼이 다시 열리지 않는다", async () => {
  mocks.signInScreen.mockRejectedValueOnce({ code: "functions/unauthenticated" });
  mocks.auth.logout.mockRejectedValueOnce(new Error("logout failed"));
  show();
  const confirm = await screen.findByTestId("A3-1-2");
  fireEvent.click(confirm);
  await waitFor(() => expect(screen.getByTestId("A3-1-3")).toBeEnabled());
  await act(async () => { fireEvent.click(screen.getByTestId("A3-1-3")); });
  expect(confirm).toBeDisabled();
});
