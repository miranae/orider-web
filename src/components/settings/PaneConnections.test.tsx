import { setCallableResult } from "../../__tests__/mocks/firebase";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PaneConnections } from "./PaneConnections";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  disconnectStrava: vi.fn(),
  track: vi.fn(),
  showToast: vi.fn(),
  connectStrava: vi.fn(),
  profile: { stravaConnected: true, autoUpload: false },
}));

vi.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { uid: "u1" }, profile: mocks.profile }),
}));
vi.mock("../../contexts/ToastContext", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock("../../contexts/DialogContext", () => ({
  useDialog: () => ({ confirm: mocks.confirm }),
}));
vi.mock("../../hooks/useStrava", () => ({
  useStrava: () => ({
    connectStrava: mocks.connectStrava,
    disconnectStrava: mocks.disconnectStrava,
    loading: false,
  }),
}));
vi.mock("../../services/analytics", () => ({ track: mocks.track }));

describe("PaneConnections Strava disconnect observability", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setCallableResult("stravaSummarySettings", { data: { enabled: true, lang: "ko" } });
    mocks.confirm.mockReset();
    mocks.disconnectStrava.mockReset();
    mocks.track.mockReset();
    mocks.showToast.mockReset();
    mocks.connectStrava.mockReset();
    mocks.profile.stravaConnected = true;
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "123e4567-e89b-42d3-a456-426614174000",
    );
  });

  it("does not duplicate Apple Health as a coming-soon app and collapses future services", () => {
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);
    expect(screen.queryByText("Apple Health")).not.toBeInTheDocument();
    expect(screen.getByText("Garmin Connect").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByTestId("S2-1-4").querySelector("button")).toBeNull();
  });

  it("shows past-data import as a chevron icon-only link keeping its label and destination", () => {
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);
    const link = screen.getByRole("link", { name: "가져오기" });
    expect(link).toHaveAttribute("href", "/ko/settings/data#migrate");
    expect(link).toHaveAttribute("title", "가져오기");
    expect(link).toHaveClass("ds-btn--icon-only");
    expect(link).not.toHaveClass("ds-btn--secondary");
    expect(link).not.toHaveTextContent("가져오기");
  });

  it("labels the import icon link as the report once migration is done", () => {
    const original = mocks.profile;
    mocks.profile = { ...original, migration: { status: "DONE" } } as typeof original;
    try {
      render(<MemoryRouter><PaneConnections /></MemoryRouter>);
      const link = screen.getByRole("link", { name: "리포트 보기" });
      expect(link).toHaveAttribute("title", "리포트 보기");
      expect(link).toHaveClass("ds-btn--icon-only");
    } finally {
      mocks.profile = original;
    }
  });

  it("keeps summary posting below the connection action and enables it only after loading", async () => {
    mocks.profile.stravaConnected = false;
    const pane = () => <MemoryRouter><PaneConnections /></MemoryRouter>;
    const { rerender } = render(pane());
    const summary = () => screen.getByRole("checkbox", { name: "Strava에 요약 자동 게시" });
    const action = screen.getByRole("button", { name: "연결" });
    expect(action.closest(".settings-service-card")).toContainElement(summary());
    expect(action.compareDocumentPosition(summary()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(summary()).toBeDisabled();
    mocks.profile.stravaConnected = true;
    rerender(pane());
    await waitFor(() => expect(summary()).toBeEnabled());
    expect(summary()).toBeChecked();
  });

  it("records intent and cancel without calling the backend", async () => {
    mocks.confirm.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);

    expect(screen.getByRole("checkbox", { name: "Strava에 요약 자동 게시" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "연결 해제" }));

    expect(mocks.confirm).toHaveBeenCalledWith(
      "Strava 활동 동기화와 연결된 Strava 로그인을 함께 해제하시겠습니까?",
      { destructive: true },
    );

    const params = {
      operationId: "123e4567-e89b-42d3-a456-426614174000",
      source: "web",
    };
    expect(mocks.track).toHaveBeenNthCalledWith(1, "strava_disconnect_intent", params);
    expect(mocks.track).toHaveBeenNthCalledWith(2, "strava_disconnect_cancel", params);
    expect(mocks.disconnectStrava).not.toHaveBeenCalled();
  });

  it("records confirmation and passes the same operation ID to the backend hook", async () => {
    mocks.confirm.mockResolvedValue(true);
    mocks.disconnectStrava.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);

    await user.click(screen.getByRole("button", { name: "연결 해제" }));

    const params = {
      operationId: "123e4567-e89b-42d3-a456-426614174000",
      source: "web",
    };
    expect(mocks.track).toHaveBeenNthCalledWith(1, "strava_disconnect_intent", params);
    expect(mocks.track).toHaveBeenNthCalledWith(2, "strava_disconnect_confirm", params);
    expect(mocks.disconnectStrava).toHaveBeenCalledWith(params.operationId);
    expect(mocks.showToast).toHaveBeenCalledWith("연동이 해제되었습니다");
  });

  it("shows other-login guidance when the server protects the last sign-in method", async () => {
    mocks.confirm.mockResolvedValue(true);
    mocks.disconnectStrava.mockRejectedValue({ code: "functions/failed-precondition", details: { reason: "last-login-method" } });
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);

    await userEvent.setup().click(screen.getByRole("button", { name: "연결 해제" }));

    expect(mocks.showToast).toHaveBeenCalledWith(
      "Strava가 마지막 로그인 방법입니다. 설정 > 계정에서 다른 로그인 방법을 먼저 연결하세요.", "error",
      // 알림 문구를 누르면 로그인 방법 카드의 연결 버튼으로 간다.
      { resolve: { to: "/settings/account?focus=social-links" } },
    );
    expect(mocks.showToast).not.toHaveBeenCalledWith("연동이 해제되었습니다");
  });

  it("shows a retry message for other disconnect failures", async () => {
    mocks.confirm.mockResolvedValue(true);
    mocks.disconnectStrava.mockRejectedValue({ code: "functions/unavailable" });
    render(<MemoryRouter><PaneConnections /></MemoryRouter>);

    await userEvent.setup().click(screen.getByRole("button", { name: "연결 해제" }));

    expect(mocks.showToast).toHaveBeenCalledWith("Strava 연결을 해제하지 못했습니다. 잠시 후 다시 시도하세요.", "error");
  });

  it("offers explicit activity permission setup for signup without automatically connecting or importing", async () => {
    mocks.profile.stravaConnected = false;
    render(<MemoryRouter initialEntries={["/ko/settings/connections?stravaSignup=1&returnTo=%2Fgroup%2Fabc%3Ftab%3Drides%23today"]}><PaneConnections /></MemoryRouter>);
    expect(screen.getByText("운동기록 가져오기")).toBeInTheDocument();
    expect(mocks.connectStrava).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "나중에" })).toHaveAttribute("href", "/ko/group/abc?tab=rides#today");
    await userEvent.setup().click(screen.getByRole("button", { name: "운동 기록 연동하기" }));
    expect(mocks.connectStrava).toHaveBeenCalledWith("/settings/connections?stravaSignup=1&returnTo=%2Fgroup%2Fabc%3Ftab%3Drides%23today");
  });

  it("offers existing import settings when activity sync is active instead of repeating OAuth", () => {
    render(<MemoryRouter initialEntries={["/ko/settings/connections?stravaSignup=1&returnTo=%2Fplan"]}><PaneConnections /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "기록 가져오기" })).toHaveAttribute("href", "/ko/settings/data#migrate");
    expect(screen.queryByRole("button", { name: "운동 기록 연동하기" })).not.toBeInTheDocument();
    expect(mocks.connectStrava).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "나중에" })).toHaveAttribute("href", "/ko/plan");
  });

  it("does not show signup guidance for normal settings and cannot loop Later back to the guide", () => {
    const { unmount } = render(<MemoryRouter><PaneConnections /></MemoryRouter>);
    expect(screen.queryByText("운동기록 가져오기")).not.toBeInTheDocument();
    unmount();
    render(<MemoryRouter initialEntries={["/ko/settings/connections?stravaSignup=1&returnTo=%2Fsettings%2Fconnections%3FstravaSignup%3D1"]}><PaneConnections /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "나중에" })).toHaveAttribute("href", "/ko/");
  });
});
