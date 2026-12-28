import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import ChallengesPage from "./ChallengesPage";

vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: "rider" } }) }));
vi.mock("../hooks/useGroup", () => ({ useMyGroups: () => ({ groups: [], loading: false }) }));
vi.mock("../components/discover/ChallengeFeed", () => ({ default: () => <h2>개인</h2> }));
vi.mock("../components/group/GroupChallengesPanel", () => ({ default: () => <h2>클럽</h2> }));

it("keeps both challenge panels and gives clubs priority only in the wide app view", () => {
  const original = window.matchMedia;
  window.matchMedia = query => ({ ...original(query), matches: query.includes("min-height: 32rem") });
  try {
    const page = (embedded: boolean) => <MemoryRouter>
      <EmbeddedNavigationContext.Provider value={embedded ? vi.fn() : null}>
        <ChallengesPage />
      </EmbeddedNavigationContext.Provider>
    </MemoryRouter>;
    const order = () => screen.getAllByRole("heading", { level: 2 }).map(item => item.textContent);
    const view = render(page(true));
    expect(order()).toEqual(["클럽", "개인"]);
    view.rerender(page(false));
    expect(order()).toEqual(["개인", "클럽"]);
  } finally { window.matchMedia = original; }
});
