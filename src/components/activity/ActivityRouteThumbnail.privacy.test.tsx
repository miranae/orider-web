import { act, render, screen } from "@testing-library/react";
import { onSnapshot } from "firebase/firestore";
import { mockCallableInvocations, setCallableImplementation, setCallableResult, simulateLogin } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import ActivityRouteThumbnail from "./ActivityRouteThumbnail";

const subscribeWorld = vi.hoisted(() => vi.fn(() => () => {}));
vi.mock("../../features/ride-world/activityMapSignalPool", () => ({
  activityMapWorldEndpoint: () => "wss://world.test/activity-map-signals",
  subscribeActivityMapSignals: subscribeWorld,
}));
vi.mock("../RouteMap", () => ({
  default: ({ polyline, previewOnly }: { polyline: string; previewOnly?: boolean }) => (
    <div data-testid={previewOnly ? "route-preview" : "tile-map"}>{polyline}</div>
  ),
}));

const privatePreview = {
  activityId: "a",
  userId: "owner",
  polyline: "RAW_PRIVATE_ROUTE",
  mapImageUrl: "https://raw.test/private.png",
  visibility: "everyone" as const,
};

function expectNoPrivatePreview(container: HTMLElement) {
  expect(container.querySelector("img,canvas")).toBeNull();
  expect(container.innerHTML).not.toContain(privatePreview.polyline);
  expect(container.innerHTML).not.toContain(privatePreview.mapImageUrl);
}

beforeEach(() => {
  vi.mocked(onSnapshot).mockClear();
  subscribeWorld.mockClear();
});

it("never renders cached raw geometry or image of a hidden-endpoint activity while public map is unverified", () => {
  const { container } = render(<ActivityRouteThumbnail {...privatePreview} mapPrivacyEnabled />);
  expectNoPrivatePreview(container);
  expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
});

it.each([
  { failed: false, mapPrivacyEnabled: false },
  { failed: false, mapPrivacyEnabled: true },
  { failed: true, mapPrivacyEnabled: true },
])("resolved unavailable/failed=$failed (hidden endpoints=$mapPrivacyEnabled) becomes an accessible notice without cached geometry", async ({ failed, mapPrivacyEnabled }) => {
  if (failed) setCallableImplementation("getActivityPublicMaps", () => { throw Error("offline"); });
  else setCallableResult("getActivityPublicMaps", { data: { items: [{ activityId: "a", unavailable: true }] } });
  const { container, rerender } = render(<ActivityRouteThumbnail {...privatePreview} mapPrivacyEnabled={mapPrivacyEnabled} />);
  expect(await screen.findByRole("status")).toBeInTheDocument();
  expectNoPrivatePreview(container);

  rerender(<ActivityRouteThumbnail {...privatePreview} activityId="next" mapPrivacyEnabled />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
});

it("mounts the visible approved feed map without a callable or signal subscription", async () => {
  const activity = {
    ...privatePreview,
    polyline: "37.5665,126.9780;37.5670,126.9790",
    mapImageUrl: null,
    feedPreviewApproval: { uid: "viewer" },
  };
  renderWithProviders(
    <ActivityRouteThumbnail {...activity} />,
    { authenticated: true, user: { uid: "viewer" } },
  );
  expect(await screen.findByTestId("tile-map")).toHaveTextContent(activity.polyline);
  const publicMapCalls = () => mockCallableInvocations.filter(({ name }) => name === "getActivityPublicMaps");
  const signalPaths = () => vi.mocked(onSnapshot).mock.calls.flatMap(([ref]) =>
    "path" in ref && typeof ref.path === "string" && ref.path.startsWith("activity_map_") ? [ref.path] : [],
  );
  expect(signalPaths()).toEqual([]);
  expect(subscribeWorld).not.toHaveBeenCalled();
  expect(publicMapCalls()).toEqual([]);

  setCallableResult("getActivityPublicMaps", { data: { items: [{ activityId: "a", unavailable: true }] } });
  act(() => simulateLogin({ uid: "new-viewer" }));
  expect(await screen.findByRole("status")).toBeInTheDocument();
  expect(screen.queryByTestId("tile-map")).not.toBeInTheDocument();
  expect(signalPaths()).toEqual(["activity_map_signals/a", "activity_map_viewer_signals/new-viewer"]);
  expect(subscribeWorld).toHaveBeenCalledOnce();
  expect(publicMapCalls()).toHaveLength(1);
});
