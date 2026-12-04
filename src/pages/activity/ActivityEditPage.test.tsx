import { expectVisibilityChoices, setVisibilityTestLocale } from "../../__tests__/fixtures/activityVisibilityCopy";
import i18n from "i18next";
import enActivity from "../../i18n/resources/en/activity.json";
import enGlossary from "../../i18n/resources/en/termGlossary.json";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { mockUpdateDoc, setDocData, simulateLogin } from "../../__tests__/mocks/firebase";
import { getDoc } from "firebase/firestore";
import { act } from "@testing-library/react";
import ActivityEditPage from "./ActivityEditPage";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";

vi.mock("react-router-dom", async importOriginal => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  useParams: () => ({ activityId: "edit-gear" }),
}));

const originalGear = { name: "Road bike", type: "bike", totalDistanceKm: 1234, maxDistanceKm: 5000, provider: { id: "provider-gear" } };
function show(gear: unknown, locale = "ko", services?: FirebaseServices, visibility: unknown = "everyone") {
  setDocData("activities/edit-gear", {
    userId: "test-uid", type: "Ride", name: "Morning Ride", description: "Morning Ride",
    visibility, startTime: Date.UTC(2026, 9, 11, 0), gear, gearId: "canonical-provider-id",
  });
  return renderWithProviders(services ? <FirebaseServicesProvider services={services}><ActivityEditPage /></FirebaseServicesProvider> : <ActivityEditPage />, { authenticated: true, route: `/${locale}/activity/edit-gear/edit` });
}

beforeEach(() => { mockUpdateDoc.mockClear(); });

describe("activity edit login gate", () => {
  it("로그인 전 관문 문구를 누르면 로그인 창을 열고, 새 버튼은 만들지 않는다", async () => {
    renderWithProviders(<ActivityEditPage />, { route: "/ko/activity/edit-gear/edit" });
    expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("로그인이 필요합니다"));
    expect(await screen.findByRole("dialog", { name: "로그인" })).toBeInTheDocument();
  });

  it("로그인 전 권한 거부로 실패했어도, 같은 화면에서 로그인하면 다시 읽어 편집 화면을 연다", async () => {
    setDocData("activities/edit-gear", { userId: "test-uid", type: "Ride", name: "Private Ride", description: "", visibility: "only_me", startTime: Date.UTC(2026, 9, 11, 0) });
    vi.mocked(getDoc).mockRejectedValueOnce(Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" }));
    renderWithProviders(<ActivityEditPage />, { route: "/ko/activity/edit-gear/edit" });
    await screen.findByText("로그인이 필요합니다");
    await act(async () => { simulateLogin({ uid: "test-uid" }); });
    expect(await screen.findByDisplayValue("Private Ride")).toBeInTheDocument();
  });
});

describe("activity equipment editing", () => {
  it("임베드 계정이 App Check 대기 중 바뀌면 저장하지 않는다", async () => {
    const services = { scope: "embedded", auth: { app: { name: "editor" }, currentUser: { uid: "test-uid" } },
      firestore: {}, functions: {}, ensureAppCheckReady: vi.fn(async () => { services.auth.currentUser = { uid: "other" };
      }) } as unknown as FirebaseServices;
    show(originalGear, "ko", services);
    await screen.findByRole("textbox", { name: "사용한 자전거" });
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(services.ensureAppCheckReady).toHaveBeenCalledOnce());
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });
  it.each(["ko", "en"])("explains RPE without selecting or saving an exertion value in %s", async language => {
    i18n.addResourceBundle("en", "activity", enActivity, true, true);
    i18n.addResourceBundle("en", "termGlossary", enGlossary, true, true);
    await i18n.changeLanguage(language);
    try {
      const user = userEvent.setup();
      show(originalGear, language);
      expect(await screen.findByRole("textbox", { name: language === "en" ? enActivity.edit.fieldName : "활동 이름" })).toHaveValue("Morning Ride");
      const term = await screen.findByRole("button", { name: language === "en" ? "About RPE" : "RPE 설명" });
      await user.click(term);
      const tooltip = await screen.findByRole("tooltip");
      expect(term.isConnected).toBe(true);
      expect(screen.getByRole("button", { name: language === "en" ? "About RPE" : "RPE 설명" })).toBe(term);
      expect(term).toHaveAttribute("aria-describedby", tooltip.id);
      expect(screen.getByRole("button", { name: "7", exact: true })).toHaveAttribute("aria-pressed", "false");
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    } finally { await i18n.changeLanguage("ko"); }
  });

  it("displays the canonical object name and preserves all equipment fields when unchanged", async () => {
    show(originalGear);
    expect(await screen.findByRole("textbox", { name: "사용한 자전거" })).toHaveValue("Road bike");
    fireEvent.change(screen.getByRole("textbox", { name: "활동 이름" }), { target: { value: "Renamed ride" } });
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledOnce());
    const update = mockUpdateDoc.mock.calls[0][1];
    expect(update).toMatchObject({ name: "Renamed ride" });
    expect(update).not.toHaveProperty("gear");
    expect(update).not.toHaveProperty("gear.name");
    expect(update).not.toHaveProperty("gearId");
  });

  it("renames only the canonical gear name using a field path, retaining metadata and provider identity", async () => {
    show(originalGear);
    const input = await screen.findByRole("textbox", { name: "사용한 자전거" });
    fireEvent.change(input, { target: { value: "  New bike name  " } });
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledOnce());
    const update = mockUpdateDoc.mock.calls[0][1];
    expect(update["gear.name"]).toBe("New bike name");
    expect(update).not.toHaveProperty("gear");
    expect(update).not.toHaveProperty("gearId");
    expect(originalGear).toEqual({ name: "Road bike", type: "bike", totalDistanceKm: 1234, maxDistanceKm: 5000, provider: { id: "provider-gear" } });
  });

  it("supports keyboard radio selection and opens a labeled date picker without changing equipment", async () => {
    show(originalGear);
    await screen.findByRole("textbox", { name: "사용한 자전거" });
    const workouts = within(screen.getByRole("radiogroup", { name: "운동 유형" })).getAllByRole("radio");
    workouts[0]!.focus();
    fireEvent.keyDown(workouts[0]!, { key: "ArrowRight" });
    expect(workouts[1]).toHaveFocus();
    expect(workouts[1]).toHaveAttribute("aria-checked", "true");
    expect(workouts[0]).toHaveAttribute("tabindex", "-1");
    const visibility = within(screen.getByRole("group", { name: "공개 범위" })).getAllByRole("radio");
    fireEvent.keyDown(visibility[0]!, { key: "End" });
    expect(visibility[2]).toHaveFocus();
    expect(visibility[2]).toBeChecked();
    const date = screen.getByRole("button", { name: "날짜" });
    expect(date.querySelector("svg")).not.toBeNull();
    fireEvent.click(date);
    expect(date).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });

  it.each([false, true])("preserves legacy string compatibility, rename=%s", async rename => {
    show("Legacy bike");
    const input = await screen.findByRole("textbox", { name: "사용한 자전거" });
    expect(input).toHaveValue("Legacy bike");
    if (rename) fireEvent.change(input, { target: { value: " Legacy renamed " } });
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledOnce());
    const update = mockUpdateDoc.mock.calls[0][1];
    if (rename) expect(update.gear).toBe("Legacy renamed");
    else expect(update).not.toHaveProperty("gear");
    expect(update).not.toHaveProperty("gear.name");
    expect(update).not.toHaveProperty("gearId");
  });
});


describe("activity visibility editing", () => {
  it.each(["ko", "en"] as const)("uses the three choices and a read-only follower value in the embedded form in %s", async locale => {
    await setVisibilityTestLocale(locale);
    try {
      const services = {
        scope: "embedded", auth: { app: { name: "editor" }, currentUser: { uid: "test-uid" } },
        firestore: {}, functions: {}, ensureAppCheckReady: vi.fn(),
      } as unknown as FirebaseServices;
      const view = show(originalGear, locale, services, "followers");
      const group = await screen.findByRole("group", { name: locale === "ko" ? "공개 범위" : "Visibility" });
      expectVisibilityChoices(group, locale, false);
      expect(within(group).getByText(locale === "ko" ? "팔로워만" : "Followers only")).toBeVisible();
      expect(within(group).queryByRole("radio", { checked: true })).toBeNull();
      view.unmount();
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    } finally {
      await setVisibilityTestLocale("ko");
    }
  });

  it.each([["followers", "팔로워만"], ["only_me", "알 수 없음"]])("preserves %s when saving changes to other fields", async (value, name) => {
    show(originalGear, "ko", undefined, value);
    const group = await screen.findByRole("group", { name: "공개 범위" });
    expect(within(group).getByText(name)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledOnce());
    expect(mockUpdateDoc.mock.calls[0][1]).not.toHaveProperty("visibility");
  });

  it("saves an explicit selection from an unknown stored value", async () => {
    show(originalGear, "ko", undefined, "only_me");
    fireEvent.click(await screen.findByRole("radio", { name: "친구만" }));
    fireEvent.click(screen.getByRole("button", { name: "변경사항 저장" }));
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ visibility: "friends" })));
  });
});
