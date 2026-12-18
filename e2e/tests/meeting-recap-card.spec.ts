import { expect, test } from "@playwright/test";
import type { ClubMeetingRecap } from "../../src/services/clubMeetings";
import { encodePolyline } from "../../src/utils/polyline";

test("crew PNGs are deterministic and fall back to initials when images can't load", async ({ page }) => {
  await page.route("**/crew-card-canvas-fixture", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Crew canvas fixture</title>" }));
  let rejectedImages = 0;
  await page.route("https://avatars.invalid/**", route => {
    rejectedImages++;
    return route.fulfill({ status: 403 });
  });
  const mapRequests: string[] = [];
  page.on("request", request => {
    if (/mapbox|maps\.googleapis|tile\.openstreetmap/i.test(request.url())) mapRequests.push(request.url());
  });
  await page.goto("/crew-card-canvas-fixture");
  const recap: ClubMeetingRecap = {
    state: "ready", resultRevision: 3, club: { name: "River Crew", logo: null },
    meeting: { title: "Sunday Loop", date: "2026-12-06" },
    verifiedCount: 10, hiddenCount: 2,
    publicRiders: [
      { uid: "a", name: "Alex", avatar: null, activityId: "orider_a", encodedPolyline: encodePolyline([[37.5, 127], [37.51, 127.01], [37.53, 127.005]]) },
      { uid: "b", name: "Blair", avatar: null, activityId: "orider_b", encodedPolyline: null },
    ],
    nameOnlyRiders: ["Chris", "Dee", "Ellis", "Fran", "Gia", "Haru"].map(name => ({ uid: name, name, avatar: null })),
  };
  const result = await page.evaluate(async ({ recap, moduleUrl }) => {
    const { drawMeetingRecapCard, meetingRecapRiderStrip }: typeof import("../../src/features/club-preparation/share/meetingRecapCard") = await import(moduleUrl);
    const labels = { date: "December 6, 2026", together: "10 riders together", basis: "Median from 2 public rides" };
    async function render(ratio: "square" | "story", input = recap) {
      const canvas = await drawMeetingRecapCard(input, labels, ratio, null);
      const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(pixels));
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      return { hash: Array.from(new Uint8Array(hash)), width: canvas.width, height: canvas.height, type: png?.type };
    }
    const brokenImages = {
      ...recap, club: { ...recap.club, logo: "https://avatars.invalid/logo" },
      publicRiders: recap.publicRiders.map(rider => ({ ...rider, avatar: "https://avatars.invalid/rider" })),
    };
    const strip = meetingRecapRiderStrip(recap);
    return {
      square: await render("square"),
      repeat: await render("square"),
      fallback: await render("square", brokenImages),
      story: await render("story"),
      strip: { names: strip.visible.map(rider => rider.name), extra: strip.extra },
    };
  }, { recap, moduleUrl: "/src/features/club-preparation/share/meetingRecapCard.ts" });
  expect(result.square).toMatchObject({ width: 1080, height: 1080, type: "image/png" });
  expect(result.story).toMatchObject({ width: 1080, height: 1920, type: "image/png" });
  expect(result.repeat).toEqual(result.square);
  expect(result.fallback).toEqual(result.square);
  expect(result.strip).toEqual({ names: ["Alex", "Blair", "Chris", "Dee", "Ellis", "Fran"], extra: 2 });
  expect(rejectedImages).toBeGreaterThan(0);
  expect(mapRequests).toEqual([]);
});
