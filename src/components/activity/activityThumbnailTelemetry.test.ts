import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import { createActivityThumbnailTelemetry } from "./activityThumbnailTelemetry";

const { track, trackEmbedded } = vi.hoisted(() => ({ track: vi.fn(), trackEmbedded: vi.fn() }));
vi.mock("../../services/analytics", () => ({ track, trackEmbedded }));

afterEach(() => {
  resetRuntimeConfigForTests();
  vi.clearAllMocks();
});

it.each(["stored", "captured", "live", "fallback"] as const)("emits one %s decision without an activity identifier", async outcome => {
  resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
  const telemetry = createActivityThumbnailTelemetry("square", "mobile_feed");
  telemetry.start();
  telemetry.begin("previewMs");
  telemetry.end("previewMs");
  telemetry.begin("imageMs");
  telemetry.end("imageMs");
  telemetry.finish(outcome, "stored_url_failed", true);
  telemetry.finish("fallback", "no_route");
  expect(track).not.toHaveBeenCalled();

  await vi.waitFor(() => expect(track).toHaveBeenCalledOnce());
  expect(track).toHaveBeenCalledWith("activity_map_thumbnail", {
    outcome, reason: "stored_url_failed", storedUrlFailed: 1, surface: "mobile_feed", shape: "square", embedded: 0,
    previewMs: expect.any(Number), imageMs: expect.any(Number), totalMs: expect.any(Number),
    page_location: location.origin, page_referrer: location.origin, page_title: "ORider",
  });
});

it("does not send or start analytics at a zero sample rate", async () => {
  resetRuntimeConfigForTests({ activityThumbnailSampleRate: 0 });
  const telemetry = createActivityThumbnailTelemetry("wide", "embed");
  expect(telemetry.start()).toBe(false);
  telemetry.finish("fallback", "no_route");
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(track).not.toHaveBeenCalled();
  expect(trackEmbedded).not.toHaveBeenCalled();
});
