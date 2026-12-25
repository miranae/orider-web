// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import IndoorCourseCard from "./IndoorCourseCard";
import { loadIndoorCatalog } from "./indoorCourseCatalog";

const chart = vi.hoisted(() => ({ fails: false }));
const callables = vi.hoisted(() => ({ getIndoorCourseCatalog: vi.fn(), getIndoorContent: vi.fn() }));
vi.mock("firebase/functions", async importOriginal => ({
  ...await importOriginal<typeof import("firebase/functions")>(),
  getFunctions: () => ({}),
  httpsCallable: (_: unknown, name: keyof typeof callables) => async (data: unknown) => ({ data: await callables[name](data) }),
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../components/ElevationChart", () => ({ default: () => {
  if (chart.fails) throw new Error("chunk load failed");
  return <canvas />;
} }));

const services = {
  auth: { currentUser: { uid: "owner" } }, functions: { app: { options: { storageBucket: "bucket" } } }, ensureAppCheckReady: async () => {},
} as unknown as FirebaseServices;
const sha256 = "b".repeat(64);
const two = (ko: string) => ({ ko, en: ko });

async function show(intro?: object) {
  callables.getIndoorCourseCatalog.mockResolvedValue({ unchanged: false, digest: "a".repeat(64), courses: [{
    id: "hill", courseId: "builtin_hill", order: 1, listed: true, names: two("언덕"), descriptions: two("설명"),
    distanceMeters: 1500, ...(intro && { intro: { headline: two("한 줄 소개"), cover: { sha256 } } }),
  }] });
  callables.getIndoorContent.mockResolvedValue({ packJson: JSON.stringify({ courseId: "builtin_hill", intro, points: [
    { latitude: 37, longitude: 127, elevationM: 10 }, { latitude: 37.01, longitude: 127.01, elevationM: 80 },
  ] }) });
  const [course] = (await loadIndoorCatalog(services)).courses;
  const onImport = vi.fn();
  const view = render(<FirebaseServicesProvider services={services}><ul>
    <IndoorCourseCard course={course!} language="ko" loading={false} disabled={false} onImport={onImport} />
  </ul></FirebaseServicesProvider>);
  return { ...view, onImport };
}
const open = (container: HTMLElement) => {
  const details = container.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
};

afterEach(() => { cleanup(); vi.resetAllMocks(); chart.fails = false; });

describe("실내 코스 카드", () => {
  it("reads the course body only when expanded, once", async () => {
    const { container } = await show({ headline: two("한 줄 소개"), story: two("긴 소개"), spots: [{ atMeters: 500, name: two("전망대") }] });
    expect(screen.getByText("한 줄 소개")).toBeTruthy();
    expect(callables.getIndoorContent).not.toHaveBeenCalled();
    open(container);
    expect(await screen.findByText("긴 소개")).toBeTruthy();
    expect(screen.getByText("전망대")).toBeTruthy();
    open(container);
    expect(callables.getIndoorContent).toHaveBeenCalledTimes(1);
  });

  it("drops a photo that fails to load and keeps the text and button", async () => {
    const { container, onImport } = await show({ headline: two("한 줄 소개") });
    const photo = container.querySelector("img")!;
    expect(photo.src).toContain(`indoor-course-images%2F${sha256}.webp`);
    fireEvent.error(photo);
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "이 코스 가져오기" }));
    expect(onImport).toHaveBeenCalled();
  });

  it("shows a course without an intro and retries a failed body read", async () => {
    const { container } = await show();
    expect(screen.getByText("설명")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    callables.getIndoorContent.mockRejectedValueOnce(new Error("unavailable"));
    open(container);
    fireEvent.click(await screen.findByRole("button", { name: "코스 소개 다시 불러오기" }));
    await waitFor(() => expect(screen.getByText("오르막")).toBeTruthy());
  });

  it("keeps the intro and import button when the elevation chart fails", async () => {
    chart.fails = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container, onImport } = await show({ headline: two("한 줄 소개"), story: two("긴 소개") });
    open(container);
    expect(await screen.findByText("긴 소개")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("img", { name: /고도표/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "이 코스 가져오기" }));
    expect(onImport).toHaveBeenCalled();
  });
});
