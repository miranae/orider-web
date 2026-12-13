import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ActivityIntensityRouteRanges } from "@shared/types/activity-intensity-locations";
import { savedActivityMetricsState } from "../../../services/savedActivityMetrics";
import { encodePolyline } from "../../../utils/polyline";
import type { RoutePosition } from "../../../utils/routeGeometry";
import ActivityIntensityTiles, { type IntensityTile } from "./ActivityIntensityTiles";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";

const mocks = vi.hoisted(() => ({
  detail: vi.fn(), evidence: vi.fn(), map: vi.fn(),
  services: { auth: { currentUser: null as { uid: string; isAnonymous: boolean } | null } },
}));
vi.mock("../../../contexts/FirebaseServicesContext", async original => ({
  ...await original<typeof import("../../../contexts/FirebaseServicesContext")>(),
  useFirebaseServices: () => mocks.services,
}));
vi.mock("../../../services/publicActivityDetail", () => ({ createPublicActivityClient: () => ({ load: mocks.detail }) }));
vi.mock("../../../services/activityRouteEvidence", () => ({ loadIntensityRouteEvidence: mocks.evidence }));
vi.mock("../../../services/analysisCapability", () => ({ matchesAnalysisCapability: () => true }));
vi.mock("../../../components/RouteMap", () => ({ default: ({ routeParts }: { routeParts: RoutePosition[][] }) => {
  mocks.map(routeParts);
  return <div>Effort route</div>;
} }));

const tiles: IntensityTile[] = [
  ["FTP 초과 구간", "2회", undefined, "matches"],
  ["120% FTP 초과", "40초", undefined, "anaerobic"],
  ["최장 Z4+", "90초", undefined, "longestZ4Plus"],
  ["최장 매치", "45초", undefined, "longestMatch"],
];
const parts: RoutePosition[][] = [[[37, 127], [37, 129]], [[39, 127], [39, 129]]];
const activity = { id: "ride", userId: "owner", thumbnailTrack: "" };
const ranges: ActivityIntensityRouteRanges = {
  axis: "route_vertex_index", routeRevision: "a".repeat(64), routeKind: "published_polyline",
  publishedPolylines: parts.map(encodePolyline),
  matches: [[{ part: 0, start: 0.5, end: 1 }, { part: 1, start: 0, end: 0.5 }]],
  anaerobic: [], longestZ4Plus: [{ part: 1, start: 0, end: 0.5 }], longestMatch: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.services.auth.currentUser = null;
});

it("uses only the matching published geometry and keeps clipped efforts in separate route fragments", async () => {
  const metrics = savedActivityMetricsState({ intensityRouteRangesV1: ranges }).metrics;
  const { rerender } = renderWithProviders(<ActivityIntensityTiles tiles={tiles} activity={{ ...activity, parts }} metrics={metrics} isOwner={false} />);
  expect(screen.getByText("40초")).toBeVisible();
  expect(screen.queryByRole("button", { name: /120% FTP/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "FTP 초과 구간 지도에서 보기" }));
  expect(within(screen.getByRole("region", { name: "FTP 초과 구간 지도에서 보기" })).getByText("Effort route")).toBeVisible();
  expect(mocks.map).toHaveBeenLastCalledWith([[[37, 128], [37, 129]], [[39, 127], [39, 128]]]);
  fireEvent.click(screen.getByRole("button", { name: "최장 Z4+ 지도에서 보기" }));
  expect(mocks.map).toHaveBeenLastCalledWith([[[39, 127], [39, 128]]]);
  rerender(<ActivityIntensityTiles tiles={tiles} activity={activity} metrics={metrics} isOwner={false} />);
  expect(screen.getByText("90초")).toBeVisible();
  expect(screen.queryByRole("button", { name: /지도에서 보기/ })).toBeNull();
  expect(screen.queryByText("Effort route")).toBeNull();
  expect(mocks.evidence).not.toHaveBeenCalled();
});

it("keeps legacy and owner-only projections as static values for visitors", () => {
  const { rerender } = renderWithProviders(<ActivityIntensityTiles tiles={tiles} activity={{ ...activity, parts }} isOwner={false} />);
  expect(screen.getByText("2회")).toBeVisible();
  expect(screen.queryByRole("button", { name: /지도에서 보기/ })).toBeNull();
  const metrics = savedActivityMetricsState({ intensityRouteRangesV1: { ...ranges, routeKind: "owner_route_evidence" } }).metrics;
  rerender(<ActivityIntensityTiles tiles={tiles} activity={{ ...activity, parts }} metrics={metrics} isOwner={false} />);
  expect(screen.queryByRole("button", { name: /지도에서 보기/ })).toBeNull();
  expect(mocks.detail).not.toHaveBeenCalled();
  expect(mocks.evidence).not.toHaveBeenCalled();
});

it("requires the current owner projection to match the saved analysis and route revisions", async () => {
  const revision = "b".repeat(64);
  const metrics = savedActivityMetricsState({
    metricsRevision: revision, intensityLocationsV1: { axis: "activity_elapsed_seconds" },
  }).metrics;
  const ownerRanges = { ...ranges, routeKind: "owner_route_evidence", publishedPolylines: undefined };
  mocks.services.auth.currentUser = { uid: "owner", isAnonymous: false };
  mocks.detail.mockResolvedValue({ activity, metrics: { schemaVersion: 3, status: "final", metricsRevision: revision, metrics: { intensityRouteRangesV1: ownerRanges } } });
  mocks.evidence.mockResolvedValue({ state: "available", route: { routeInputRevision: "c".repeat(64), points: [] } });
  const { rerender } = renderWithProviders(<ActivityIntensityTiles tiles={tiles} activity={activity} metrics={metrics} isOwner />, { authenticated: true, user: { uid: "owner" } });
  fireEvent.click(await screen.findByRole("button", { name: "FTP 초과 구간 지도에서 보기" }));
  await waitFor(() => expect(mocks.evidence).toHaveBeenCalledWith(mocks.services, "owner", "ride", ranges.routeRevision));
  expect(await screen.findByText("이 노력 구간을 지도에 표시할 수 없어요.")).toBeVisible();
  expect(mocks.map).not.toHaveBeenCalled();
  const points = parts.flatMap((part, partIndex) => part.map(([lat, lon], pointIndex) => ({ lat, lon, segmentBreakBefore: partIndex > 0 && pointIndex === 0 })));
  mocks.evidence.mockResolvedValue({ state: "available", route: { routeInputRevision: ranges.routeRevision, points } });
  fireEvent.click(screen.getByRole("button", { name: "FTP 초과 구간 지도에서 보기" }));
  fireEvent.click(screen.getByRole("button", { name: "최장 Z4+ 지도에서 보기" }));
  expect(await screen.findByText("Effort route")).toBeVisible();
  expect(mocks.map).toHaveBeenLastCalledWith([[[39, 127], [39, 128]]]);
  rerender(<ActivityIntensityTiles tiles={tiles} activity={activity} metrics={{ ...metrics!, metricsRevision: "d".repeat(64) }} isOwner />);
  await waitFor(() => expect(mocks.detail).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", { name: /지도에서 보기/ })).toBeNull();
  expect(screen.queryByText("Effort route")).toBeNull();
});
