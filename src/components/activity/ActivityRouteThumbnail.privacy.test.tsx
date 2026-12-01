import { render, screen } from "@testing-library/react";
import ActivityRouteThumbnail from "./ActivityRouteThumbnail";
const m = vi.hoisted(() => ({ maps: {} as Record<string, null>, failed: false }));
beforeEach(() => { m.maps = {}; m.failed = false; });
vi.mock("../../hooks/usePublicActivityMaps", () => ({ usePublicActivityMaps: () => m }));
// 시작·끝 숨김 활동은 받은 미리보기를 먼저 그리지 않는다. 숨김 설정이 없는 활동의 피드 미리보기 표시는
// ActivityRouteThumbnail.component.test.tsx 가 고정한다.
it("never renders cached raw geometry or image of a hidden-endpoint activity while public map is unverified", () => {
 const { container } = render(<ActivityRouteThumbnail activityId="a" userId="owner" polyline="RAW_PRIVATE_ROUTE" mapImageUrl="https://raw.test/private.png" visibility="everyone" mapPrivacyEnabled />);
 expect(container.querySelector("img,canvas")).toBeNull(); expect(container.innerHTML).not.toContain("RAW_PRIVATE_ROUTE"); expect(container.innerHTML).not.toContain("raw.test"); expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
});

it.each([
 { failed: false, mapPrivacyEnabled: false },
 { failed: false, mapPrivacyEnabled: true },
 { failed: true, mapPrivacyEnabled: true },
])("resolved unavailable/failed=$failed (hidden endpoints=$mapPrivacyEnabled) becomes an accessible notice without cached geometry", ({ failed, mapPrivacyEnabled }) => {
 m.failed = failed; m.maps = failed ? {} : { a: null };
 const { container, rerender } = render(<ActivityRouteThumbnail activityId="a" userId="owner" polyline="RAW_PRIVATE_ROUTE" mapImageUrl="https://raw.test/private.png" mapPrivacyEnabled={mapPrivacyEnabled} />);
 expect(screen.getByRole("status")).toBeInTheDocument();
 expect(screen.queryByRole("img")).not.toBeInTheDocument();
 expect(container.querySelector("img,canvas")).toBeNull();
 expect(container.innerHTML).not.toContain("RAW_PRIVATE_ROUTE");
 expect(container.innerHTML).not.toContain("raw.test");
 // A new request/offscreen state reserves layout again; old resolution must not survive it.
 m.maps = {}; m.failed = false;
 rerender(<ActivityRouteThumbnail activityId="a" userId="owner" polyline="RAW_PRIVATE_ROUTE" mapPrivacyEnabled />);
 expect(screen.queryByRole("status")).not.toBeInTheDocument();
 expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
});
