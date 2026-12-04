import { act, renderHook } from "@testing-library/react";
import JSZip from "jszip";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { setCallableResult, setCollectionDocs, setDocData, resetAllMocks } from "../__tests__/mocks/firebase";
import { getActivityStreams } from "../services/personalDataApi";
import { debugLog, logClientError } from "../services/errorLogger";
import { filterExportableActivities, useExport } from "./useExport";

vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { uid: "test-uid", displayName: "Rider", email: "rider@example.com" }, profile: null }),
}));
vi.mock("../services/personalDataApi", () => ({ getActivityStreams: vi.fn() }));
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn(), debugLog: vi.fn() }));

const activity = (id: string, source = "orider") => ({
  id,
  userId: "test-uid",
  source,
  stravaActivityId: source === "strava" ? 123 : undefined,
  description: id,
  startTime: 1_700_000_000_000,
  summary: { distance: 1000, ridingTimeMillis: 60_000, elevationGain: 0 },
});

let exportedBlob: Blob | null;

beforeEach(() => {
  resetAllMocks();
  vi.mocked(getActivityStreams).mockReset();
  vi.mocked(logClientError).mockClear();
  vi.mocked(debugLog).mockClear();
  exportedBlob = null;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    exportedBlob = blob as Blob;
    return "blob:export-test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function runExport() {
  const { result } = renderHook(() => useExport());
  await act(async () => { await result.current.exportData(); });
  expect(result.current.error).toBeNull();
  expect(exportedBlob).not.toBeNull();
  const zip = await JSZip.loadAsync(exportedBlob!);
  return { zip, progress: result.current.progress };
}

function readFitRecords(fit: Uint8Array) {
  expect(new TextDecoder().decode(fit.subarray(8, 12))).toBe(".FIT");
  const bytes = new DataView(fit.buffer, fit.byteOffset, fit.byteLength);
  // Skip the initial file ID definition and data using their field sizes.
  const fileIdStart = fit[0]!;
  const fileIdFields = fit[fileIdStart + 5]!;
  let recordDefinition = fileIdStart + 6 + fileIdFields * 3 + 1;
  for (let field = 0; field < fileIdFields; field++) recordDefinition += fit[fileIdStart + 7 + field * 3]!;
  expect(bytes.getUint16(recordDefinition + 3, true)).toBe(20);
  const fieldCount = fit[recordDefinition + 5]!;
  let offset = recordDefinition + 6 + fieldCount * 3;
  const records: Map<number, number>[] = [];
  // The next definition ends the sequence of uncompressed local record messages.
  while (fit[offset++] === 0) {
    const values = new Map<number, number>();
    for (let field = 0; field < fieldCount; field++) {
      const definition = recordDefinition + 6 + field * 3;
      const number = fit[definition]!;
      const size = fit[definition + 1]!;
      if (size === 1) values.set(number, bytes.getUint8(offset));
      if (size === 2) values.set(number, bytes.getUint16(offset, true));
      if (size === 4) values.set(number, bytes.getUint32(offset, true));
      offset += size;
    }
    records.push(values);
  }
  return records;
}

describe("filterExportableActivities", () => {
  it("drops partial activity docs without summary so one bad record cannot fail the export", () => {
    const activities = [
      { id: "ok", summary: { distance: 1000 } },
      { id: "partial" },
      { id: "null-summary", summary: null },
    ];

    expect(filterExportableActivities(activities).map((activity) => activity.id)).toEqual(["ok"]);
  });
});

describe("useExport activity files", () => {
  it("includes GPX and FIT for a native GCS stream with GPS", async () => {
    setCollectionDocs("activities", [activity("native")]);
    setDocData("activity_streams/native", { storage: "gcs" });
    vi.mocked(getActivityStreams).mockResolvedValue({ userId: "test-uid", latlng: [[37.5, 127.0]], time: [0] });

    const { zip, progress } = await runExport();
    expect(getActivityStreams).toHaveBeenCalledWith("native");
    expect(await zip.file("activities/2023-11-14_native/track.gpx")?.async("string")).toContain("<trkpt");
    expect(zip.file("activities/2023-11-14_native/activity.fit")).not.toBeNull();
    expect(JSON.parse(await zip.file("metadata.json")!.async("string"))).toMatchObject({
      trackCount: 1, missingTrackCount: 0, fitCount: 1, missingStreamExportCount: 0,
    });
    expect(progress?.label).not.toContain("GPX");
  });

  it("preserves indoor sensor records without GPS or a time array", async () => {
    setCollectionDocs("activities", [{ ...activity("indoor"), type: "VirtualRide" }]);
    setDocData("activity_streams/indoor", { userId: "test-uid", heartrate: [142], cadence: [91], watts: [280] });

    const { zip, progress } = await runExport();
    const folder = "activities/2023-11-14_indoor";
    expect(zip.file(`${folder}/track.gpx`)).toBeNull();
    const fit = await zip.file(`${folder}/activity.fit`)!.async("uint8array");
    const [record] = readFitRecords(fit);
    expect([record?.get(3), record?.get(4), record?.get(7)]).toEqual([142, 91, 280]);
    expect(JSON.parse(await zip.file("metadata.json")!.async("string"))).toMatchObject({
      trackCount: 0, missingTrackCount: 1, fitCount: 1, missingStreamExportCount: 0,
    });
    expect(progress?.label).not.toContain("GPX");
  });

  it("exports native V1 measurements on their own clock and retains independently timed cadence", async () => {
    const start = activity("mixed").startTime;
    const sensorStreamsV1 = {
      version: 1, timeUnit: "relative_seconds", resolutionSeconds: 1, timeOriginEpochMs: start + 1000,
      time: [0, 1], heartrate: [null, 145], watts: [0, 275],
    };
    setCollectionDocs("activities", [activity("sensor-only"), activity("mixed")]);
    setDocData("activity_streams/sensor-only", { userId: "test-uid", sensorStreamsV1 });
    setDocData("activity_streams/mixed", {
      userId: "test-uid", time: [start + 1000, start + 3000], cadence: [91, 93], sensorStreamsV1,
    });

    const { zip } = await runExport();
    const startTimestamp = (start - Date.UTC(1989, 11, 31)) / 1000;
    const sensorOnly = await zip.file("activities/2023-11-14_sensor-only/activity.fit")!.async("uint8array");
    expect(readFitRecords(sensorOnly).map(record => [record.get(253), record.get(3), record.get(7)])).toEqual([
      [startTimestamp + 1, 0xFF, 0],
      [startTimestamp + 2, 145, 275],
    ]);
    const mixed = await zip.file("activities/2023-11-14_mixed/activity.fit")!.async("uint8array");
    expect(readFitRecords(mixed).map(record => [record.get(253), record.get(3), record.get(4), record.get(7)])).toEqual([
      [startTimestamp + 1, 0xFF, 91, 0],
      [startTimestamp + 2, 145, 0xFF, 275],
      [startTimestamp + 3, 0xFF, 93, 0xFFFF],
    ]);
  });

  it("continues to load Strava GCS streams through the callable", async () => {
    setCollectionDocs("activities", [activity("strava-ride", "strava")]);
    setDocData("activity_streams/strava_123", { storage: "gcs" });
    setCallableResult("stravaGetActivityStreams", { data: { userId: "test-uid", latlng: [[37.5, 127.0]] } });

    const { zip } = await runExport();
    expect(getActivityStreams).not.toHaveBeenCalled();
    expect(zip.file("activities/2023-11-14_strava-ride/track.gpx")).not.toBeNull();
  });

  it("continues to export inline stream tracks", async () => {
    setCollectionDocs("activities", [activity("inline")]);
    setDocData("activity_streams/inline", { json: JSON.stringify({ userId: "test-uid", latlng: [[37.5, 127.0]] }) });

    const { zip } = await runExport();
    expect(getActivityStreams).not.toHaveBeenCalled();
    expect(zip.file("activities/2023-11-14_inline/track.gpx")).not.toBeNull();
  });

  it("keeps the ZIP and reports activities without either file when GCS loading fails", async () => {
    setCollectionDocs("activities", [activity("native")]);
    setDocData("activity_streams/native", { storage: "gcs" });
    vi.mocked(getActivityStreams).mockRejectedValue(new Error("Stream unavailable"));

    const { zip, progress } = await runExport();
    expect(zip.file("activities/2023-11-14_native/activity.json")).not.toBeNull();
    expect(zip.file("activities/2023-11-14_native/track.gpx")).toBeNull();
    expect(JSON.parse(await zip.file("metadata.json")!.async("string"))).toMatchObject({ trackCount: 0, missingTrackCount: 1 });
    expect(progress?.label).toContain("활동 1개는 GPX와 FIT 파일 없이");
    expect(logClientError).toHaveBeenCalledWith("useExport.loadGcsStream", expect.any(Error), { activityId: "native" });
    expect(debugLog).toHaveBeenCalledWith("useExport.missingTracks", { activityCount: 1, missingTrackCount: 1 });
  });

  it("counts missing and empty stream documents without producing FIT files", async () => {
    setCollectionDocs("activities", [activity("no-stream"), activity("empty-stream")]);
    setDocData("activity_streams/empty-stream", { userId: "test-uid", time: [], watts: [] });

    const { zip, progress } = await runExport();
    expect(zip.file("activities/2023-11-14_no-stream/activity.json")).not.toBeNull();
    expect(zip.file("activities/2023-11-14_no-stream/activity.fit")).toBeNull();
    expect(zip.file("activities/2023-11-14_empty-stream/activity.fit")).toBeNull();
    expect(JSON.parse(await zip.file("metadata.json")!.async("string"))).toMatchObject({
      missingTrackCount: 2, fitCount: 0, missingStreamExportCount: 2,
    });
    expect(progress?.label).toContain("활동 2개는 GPX와 FIT 파일 없이");
  });
});
