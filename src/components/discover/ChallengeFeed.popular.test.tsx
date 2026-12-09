import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockCallableInvocations, setCallableResult } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import ChallengeFeed from "./ChallengeFeed";

describe("popular course request bounds", () => {
  it("requests the four server-sorted popular courses and renders their navigation", async () => {
    setCallableResult("listPublicCourses", {
      data: {
        rows: [{ id: "course", data: { name: "Popular course", visibility: "public", distance: 1000, likeCount: 10 } }],
        nextCursor: null,
      },
    });
    renderWithProviders(<ChallengeFeed part="courses" />);
    expect(await screen.findByRole("link", { name: /Popular course/ })).toHaveAttribute("href", "/ko/course/course");
    expect(mockCallableInvocations.filter(call => call.name === "listPublicCourses")).toEqual([
      { name: "listPublicCourses", data: { mode: "popular", limit: 4, cursor: null } },
    ]);
  });
});
