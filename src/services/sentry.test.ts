import type { ErrorEvent, BrowserOptions } from "@sentry/react";
import { loadSentry } from "./sentry";

const { init, replay } = vi.hoisted(() => ({ init: vi.fn(), replay: vi.fn() }));

vi.mock("@sentry/react", () => ({
  init,
  replayIntegration: replay,
  browserTracingIntegration: vi.fn(),
}));

it("restricts the profile verification event and excludes it from error replay sampling", async () => {
  await loadSentry();
  const options = init.mock.calls[0]![0] as BrowserOptions;
  const tags = { source: "publicProfiles.appCheck", reason: "network", retryable: "true", surface: "web" };
  const event: ErrorEvent = {
    type: undefined,
    tags: { ...tags, replayId: "fixture-replay" },
    user: { id: "fixture-user", email: "fixture@example.invalid" },
    request: { url: "https://example.invalid/fixture-user", headers: { authorization: "fixture-token" } },
    breadcrumbs: [{ message: "fixture-token" }],
    contexts: { trace: { trace_id: "fixture-trace" } },
    extra: { providerError: "fixture-token" },
    exception: { values: [{ value: "fixture-token" }] },
  };
  const recorded = options.beforeSend!(event, {});
  expect(recorded).toMatchObject({ tags, exception: { values: [{ type: "PublicProfileAppCheckError" }] } });
  expect(JSON.stringify(recorded)).not.toContain("fixture-");
  expect(replay.mock.calls[0]![0].beforeErrorSampling(event)).toBe(false);
});

it("redacts external notice IDs from global error path metadata", async () => {
  await loadSentry();
  const options = init.mock.calls[0]![0] as BrowserOptions;
  const id = "a".repeat(43);
  const event: ErrorEvent = {
    type: undefined,
    request: { url: `https://example.invalid/en/External-Notices/${id}` },
    extra: { pathname: `/en/External-Notices/${id}` },
  };
  expect(JSON.stringify(options.beforeSend!(event, {}))).not.toContain(id);
});
