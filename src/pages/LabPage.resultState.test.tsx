import { screen } from "@testing-library/react";
import i18n from "i18next";
import { beforeEach, describe, expect, it } from "vitest";
import koLab from "../i18n/resources/ko/lab.json";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { setDocData } from "../__tests__/mocks/firebase";
import LabPage from "./LabPage";

const route = "/ko/lab";

describe("LabPage result slot", () => {
  beforeEach(() => { i18n.addResourceBundle("ko", "lab", koLab); });

  it("says a course is needed before any result exists", async () => {
    renderWithProviders(<LabPage />, { authenticated: true, route });

    expect(await screen.findByText("코스를 고르면 예상 기록이 나옵니다.")).toBeInTheDocument();
  });

  it("explains why a linked course without an elevation profile has no result", async () => {
    setDocData("courses/flat", { name: "평지", distance: 1000, elevationGain: 0, deletedAt: null });
    renderWithProviders(<LabPage />, { authenticated: true, route: `${route}?courseId=flat` });

    expect(await screen.findByText(/고도 프로파일이 없어/)).toBeInTheDocument();
    expect(screen.queryByText("코스를 고르면 예상 기록이 나옵니다.")).not.toBeInTheDocument();
  });

  it("reports an unavailable linked course instead of loading forever", async () => {
    renderWithProviders(<LabPage />, { authenticated: true, route: `${route}?courseId=gone` });

    expect(await screen.findByText(/이 코스를 볼 수 없습니다/)).toBeInTheDocument();
  });
});
