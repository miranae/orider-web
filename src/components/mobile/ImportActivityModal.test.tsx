import { expectVisibilityChoices, setVisibilityTestLocale } from "../../__tests__/fixtures/activityVisibilityCopy";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { RetainedHubPages } from "../RetainedHubPages";
import { getActiveHub } from "../../config/navHubs";
import ImportActivityModal from "./ImportActivityModal";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";

const mocks = vi.hoisted(() => {
  const token = vi.fn().mockResolvedValue("test-only-token");
  const user = { uid: "test", isAnonymous: false, getIdToken: token };
  return { navigate: vi.fn(), toast: vi.fn(), token, user,
    services: { auth: { currentUser: user, app: { name: "test" } } },
    listeners: new Set<(user: unknown) => void>() };
});
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => mocks.services }));
vi.mock("firebase/auth", () => ({ onAuthStateChanged: (_auth: unknown, callback: (user: unknown) => void) => {
  mocks.listeners.add(callback); return () => mocks.listeners.delete(callback);
} }));
vi.mock("../../contexts/ToastContext", () => ({ useToast: () => ({showToast: mocks.toast}) }));
vi.mock("../../hooks/useLocalizedNavigate", async (importOriginal) => ({ ...await importOriginal<typeof import("../../hooks/useLocalizedNavigate")>(), useLocalizedNavigate: () => mocks.navigate }));

beforeEach(() => {
  mocks.navigate.mockClear(); mocks.toast.mockClear(); mocks.listeners.clear();
  mocks.token.mockReset().mockResolvedValue("test-only-token");
  mocks.user = { uid: "test", isAnonymous: false, getIdToken: mocks.token };
  mocks.services = { auth: { currentUser: mocks.user, app: { name: "test" } } };
});
afterEach(() => { vi.unstubAllGlobals(); resetRuntimeConfigForTests(); });

it("suspends the retained owner's portalled upload and scroll lock until returning", () => {
  function Shell() {
    const { pathname } = useLocation(); const navigate = useNavigate();
    return <><button onClick={() => navigate("/")}>Leave owner</button><button onClick={() => navigate("/athlete/me/activities")}>Return owner</button>
      <RetainedHubPages path={pathname} hub={getActiveHub(pathname)} owner="test">{pathname === "/" ? <p>Home owner</p> : <ImportActivityModal open onClose={vi.fn()} />}</RetainedHubPages></>;
  }
  const previousPosition = document.body.style.position;
  render(<MemoryRouter initialEntries={["/athlete/me/activities"]}><Shell /></MemoryRouter>);
  expect(screen.getByRole("dialog")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", {name:"활동 이름"}), {target:{value:"Retained draft"}});
  fireEvent.click(screen.getByText("Leave owner"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.style.position).toBe(previousPosition);
  screen.getByText("Leave owner").focus();
  expect(screen.getByText("Leave owner")).toHaveFocus();
  fireEvent.click(screen.getByText("Return owner"));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("textbox", {name:"활동 이름"})).toHaveValue("Retained draft");
  expect(screen.getByRole("button", {name:"닫기"})).toHaveFocus();
});

it("portals upload above its caller, traps focus, and closes safely with Escape", () => {
  const close = vi.fn();
  const view = render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  const dialog = screen.getByRole("dialog");
  expect(dialog.parentElement).toBe(document.body);
  expect(view.container).not.toContainElement(dialog);
  expect(screen.getByRole("button", {name: "닫기"})).toHaveFocus();
  fireEvent.keyDown(document, {key: "Escape"});
  expect(close).toHaveBeenCalledOnce();
});

it.each(["ko", "en"] as const)("shows the four ordered upload choices in %s", async locale => {
  await setVisibilityTestLocale(locale);
  try {
    render(<MemoryRouter><ImportActivityModal open onClose={vi.fn()} /></MemoryRouter>);
    expectVisibilityChoices(screen.getByRole("dialog"), locale, true);
  } finally {
    await setVisibilityTestLocale("ko");
  }
});

it("submits the chosen file and privacy through the unchanged endpoint, then presents a focused completion", async () => {
  const close = vi.fn();
  let resolveFetch!: (response: Response) => void;
  const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>(resolve => {resolveFetch = resolve;}));
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  const file = new File(["mock-fit"], "run.fit", {type: "application/octet-stream"});
  fireEvent.change(screen.getByTestId("P1-3-1"), {target: {files: [file]}});
  fireEvent.click(screen.getByRole("radio", {name: "비공개"}));
  fireEvent.click(screen.getByRole("button", {name: "가져오기"}));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const [endpoint, request] = fetchMock.mock.calls[0]!;
  expect(endpoint).toBe("/api/v1/import/activity");
  expect(request.body.get("file")).toBe(file);
  expect(request.body.get("visibility")).toBe("private");
  fireEvent.keyDown(document, {key: "Escape"});
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("button", {name: "닫기"})).toBeDisabled();
  expect(screen.queryByRole("link", {name: "설정"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("설정"));
  expect(close).not.toHaveBeenCalled();
  expect(mocks.navigate).not.toHaveBeenCalled();
  resolveFetch({ok: true, json: async () => ({data: {activityId: "result-1"}})} as Response);
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveAccessibleName("처리 완료"));
  fireEvent.click(screen.getByRole("button", {name: "가져온 기록 보기"}));
  expect(mocks.navigate).toHaveBeenCalledWith("/activity/result-1");
  expect(close).toHaveBeenCalledOnce();
});

it("completion coach navigation clears the form without referencing an uninitialized reset callback", async () => {
  const close = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok: true, json: async () => ({data: {activityId: "result-2"}})}));
  render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  fireEvent.change(screen.getByTestId("P1-3-1"), {target: {files: [new File(["sample"], "run.fit")]}});
  fireEvent.click(screen.getByRole("button", {name: "가져오기"}));
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveAccessibleName("처리 완료"));
  const coachLink = screen.getByRole("link", {name: /코치에서 보기/});
  expect(coachLink).toHaveAttribute("href", "/ko/coach/condition");
  fireEvent.click(coachLink);
  expect(close).toHaveBeenCalledOnce();
});

it.each([["run.fit", "activity"], ["activities.zip", "batch"]])("uploads %s to the configured production API with the existing user token", async (filename, route) => {
  resetRuntimeConfigForTests({ appEnvironment: "production", personalApiBase: "https://orider.co.kr/" });
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { activityId: "result", created: 1 } }) });
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryRouter><ImportActivityModal open onClose={vi.fn()} /></MemoryRouter>);
  fireEvent.change(screen.getByTestId("P1-3-1"), { target: { files: [new File(["synthetic"], filename)] } });
  fireEvent.click(screen.getByRole("button", { name: "가져오기" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledWith(`https://orider.co.kr/api/v1/import/${route}`, expect.objectContaining({ method: "POST", headers: { Authorization: "Bearer test-only-token" } }));
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveAccessibleName("처리 완료"));
});

it.each(["ride.fit", "rides.zip"])("imports %s privately by default in the app", async filename => {
  Object.assign(mocks.services, { scope: "embedded", isSessionApproved: () => true });
  const fetchMock = vi.fn(async (_input: string, _request: RequestInit) => ({
    ok: true, json: async () => ({ data: { activityId: "result", created: 1 } }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryRouter><ImportActivityModal open onClose={vi.fn()} /></MemoryRouter>);
  fireEvent.change(screen.getByTestId("P1-3-1"), { target: { files: [new File(["synthetic"], filename)] } });
  fireEvent.click(screen.getByRole("button", { name: "가져오기" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect((fetchMock.mock.calls[0]![1].body as FormData).get("visibility")).toBe("private");
});


it("locks only while open and restores the previous body styles and scroll position on close", () => {
  const previousPosition = document.body.style.position;
  const previousOverflow = document.body.style.overflow;
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const close = vi.fn();
  const view = render(<MemoryRouter><ImportActivityModal open={false} onClose={close} /></MemoryRouter>);
  try {
    expect(document.body.style.position).toBe(previousPosition);
    expect(document.body.style.overflow).toBe(previousOverflow);
    view.rerender(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
    expect(document.body.style.position).toBe("fixed");
    expect(document.body.style.overflow).toBe("hidden");
    view.rerender(<MemoryRouter><ImportActivityModal open={false} onClose={close} /></MemoryRouter>);
    expect(document.body.style.position).toBe(previousPosition);
    expect(document.body.style.overflow).toBe(previousOverflow);
    expect(scrollTo).toHaveBeenCalled();
  } finally {
    view.unmount();
    scrollTo.mockRestore();
  }
});

function selectFileAndUpload() {
  fireEvent.change(screen.getByTestId("P1-3-1"), { target: { files: [new File(["synthetic"], "ride.fit")] } });
  fireEvent.click(screen.getByRole("button", { name: "가져오기" }));
}

it.each(["different-user", "same-user-new-session", "app", "close", "host-approval"])("prevents dispatch after token wait when %s changes", async change => {
  let resolveToken!: (token: string) => void;
  let approved = true;
  if (change === "host-approval") Object.assign(mocks.services, { scope: "embedded", isSessionApproved: () => approved });
  mocks.token.mockImplementation(() => new Promise<string>(resolve => { resolveToken = resolve; }));
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  const view = render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  selectFileAndUpload();
  if (change === "close") view.rerender(<MemoryRouter><ImportActivityModal open={false} onClose={close} /></MemoryRouter>);
  else if (change === "host-approval") approved = false;
  else if (change === "app") {
    mocks.services = { auth: { currentUser: mocks.user, app: { name: "replacement" } } };
    view.rerender(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  } else {
    mocks.services.auth.currentUser = { ...mocks.user, uid: change === "different-user" ? "other" : "test" };
    // AuthContext 렌더보다 SDK 교체가 먼저 일어나도 dispatch 하면 안 된다.
  }
  await act(async () => resolveToken("old-session-token"));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["success", "failure", "json"])("drops late %s and aborts transport on account change without touching the new form", async outcome => {
  let resolveFetch!: (response: Response) => void;
  let rejectFetch!: (error: Error) => void;
  let resolveJson!: (value: unknown) => void;
  const fetchMock = vi.fn(() => new Promise<Response>((resolve, reject) => { resolveFetch = resolve; rejectFetch = reject; }));
  vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  const view = render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  selectFileAndUpload();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const signal = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].signal!;
  if (outcome === "json") {
    await act(async () => resolveFetch({ ok: true, json: () => new Promise(resolve => { resolveJson = resolve; }) } as Response));
  }
  mocks.user = { ...mocks.user, uid: "next" };
  mocks.services.auth.currentUser = mocks.user;
  view.rerender(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  expect(signal.aborted).toBe(true);
  const nextFile = new File(["next"], "next.gpx");
  fireEvent.change(screen.getByTestId("P1-3-1"), { target: { files: [nextFile] } });
  await act(async () => {
    if (outcome === "failure") rejectFetch(new Error("old failure"));
    else if (outcome === "json") resolveJson({ data: { activityId: "old-private-id" } });
    else resolveFetch({ ok: true, json: async () => ({ data: { activityId: "old-private-id" } }) } as Response);
  });
  expect(screen.getByText("next.gpx")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "가져온 기록 보기" })).not.toBeInTheDocument();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "가져오기" })).toBeEnabled();
});

it("clears the form and aborts immediately on SDK logout before context rerenders", async () => {
  const fetchMock = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  selectFileAndUpload();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const signal = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].signal!;
  act(() => { mocks.listeners.forEach(listener => listener(null)); });
  expect(signal.aborted).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  expect(screen.queryByText("ride.fit")).not.toBeInTheDocument();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("keeps the new session upload busy when the old session finally settles", async () => {
  const responses: Array<(response: Response) => void> = [];
  const fetchMock = vi.fn(() => new Promise<Response>(resolve => { responses.push(resolve); }));
  vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  const view = render(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  selectFileAndUpload();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  mocks.user = { ...mocks.user };
  mocks.services.auth.currentUser = mocks.user;
  view.rerender(<MemoryRouter><ImportActivityModal open onClose={close} /></MemoryRouter>);
  selectFileAndUpload();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await act(async () => responses[0]({ ok: true, json: async () => ({ data: { activityId: "old" } }) } as Response));
  expect(screen.getByRole("button", { name: "닫기" })).toBeDisabled();
  expect(mocks.toast).not.toHaveBeenCalled();
  await act(async () => responses[1]({ ok: true, json: async () => ({ data: { activityId: "new" } }) } as Response));
  fireEvent.click(screen.getByRole("button", { name: "가져온 기록 보기" }));
  expect(mocks.navigate).toHaveBeenCalledWith("/activity/new");
});

it("preserves the chosen file for a real network failure and retries in the same session", async () => {
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network failure"))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { activityId: "retry" } }) });
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryRouter><ImportActivityModal open onClose={vi.fn()} /></MemoryRouter>);
  selectFileAndUpload();
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("network failure"));
  expect(screen.getByText("ride.fit")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "가져오기" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "가져온 기록 보기" })).toBeInTheDocument());
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
