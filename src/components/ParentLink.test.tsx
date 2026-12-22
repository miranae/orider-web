import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import ParentLink from "./ParentLink";

function renderLink(embedded: boolean, showInEmbed?: boolean) {
  return render(
    <MemoryRouter initialEntries={["/ko/athlete/me/friends"]}>
      <EmbeddedNavigationContext.Provider value={embedded ? () => {} : null}>
        <ParentLink to="/athlete/me" label="프로필" showInEmbed={showInEmbed} />
      </EmbeddedNavigationContext.Provider>
    </MemoryRouter>,
  );
}

describe("ParentLink", () => {
  it("goes to the fixed parent even when the screen was opened directly", () => {
    renderLink(false);
    expect(screen.getByRole("link", { name: "프로필" })).toHaveAttribute("href", "/ko/athlete/me");
  });

  it("leaves back navigation to the app in an embed", () => {
    renderLink(true);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("stays in an embed whose host cannot go back", () => {
    renderLink(true, true);
    expect(screen.getByRole("link", { name: "프로필" })).toBeInTheDocument();
  });
});
