import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getStorage, ref } from "firebase/storage";
import { it, expect, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { EmbeddedNavigationContext } from "../../embedded/EmbeddedNavigationContext";
import { createEmbeddedShareImage, EmbeddedShareImageContext } from "../../embedded/shareImage";
import { computeYearRecap } from "../../utils/yearRecap";
import RecapShareDialog from "./RecapShareDialog";

vi.mock("../../features/activity/share/activityShareCard", () => ({ loadShareCardImage: vi.fn() }));
vi.mock("./recapShareCanvas", async (original) => ({
  ...await original<typeof import("./recapShareCanvas")>(),
  canvasToPngBlob: async () => new Blob(["card"], { type: "image/png" }),
  drawRecapShareCard: () => document.createElement("canvas"),
  loadRecapShareFonts: async () => undefined,
}));
vi.mock("./recapBackgrounds", async (original) => ({
  ...await original<typeof import("./recapBackgrounds")>(),
  loadRecapBackground: async () => ({ width: 10, height: 10 }),
}));

it("sends only the storage path for a yearly recap with share context accepted", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recap");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const send = vi.fn();
  function EmbeddedRecap() {
    const services = useFirebaseServices();
    const share = createEmbeddedShareImage(
      ["host.shareImage.v1", "host.shareImageContext.v1"],
      { ...services, isSessionApproved: () => true },
      () => getStorage(),
      { send },
    );
    return <EmbeddedNavigationContext.Provider value={() => undefined}>
      <EmbeddedShareImageContext.Provider value={share}>
        <RecapShareDialog open onClose={() => undefined} recap={computeYearRecap([], 2026)} year={2026}
          uid="test-uid" canExport={() => true} services={services}
          labels={{ title: "2026 recap", sport: null, nickname: "Rider", distance: "Distance", time: "Time",
            elevation: "Elevation", activities: "Activities", hourUnit: "h", countUnit: "", dayUnit: "d",
            longestDistance: "Longest distance", longestDuration: "Longest duration", biggestClimb: "Biggest climb",
            longestStreak: "Longest streak", footer: "ORider" }} />
      </EmbeddedShareImageContext.Provider>
    </EmbeddedNavigationContext.Provider>;
  }

  renderWithProviders(<EmbeddedRecap />, { authenticated: true });
  const button = await screen.findByRole("button", { name: "공유하기" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith("share.image", {
    storagePath: vi.mocked(ref).mock.lastCall?.[1],
  }));
});
