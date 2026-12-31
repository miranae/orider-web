import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import StravaSummarySettings from "./StravaSummarySettings";

const mocks = vi.hoisted(() => ({ settings: vi.fn(), ready: vi.fn(), functions: {} }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => mocks.settings }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => ({ functions: mocks.functions, ensureAppCheckReady: mocks.ready }) }));
beforeEach(() => {
  mocks.settings.mockReset().mockResolvedValue({ data: { enabled: true, lang: "en", enabledAt: 123 } });
  mocks.ready.mockReset().mockResolvedValue(undefined);
});

it("shows a disabled checkbox until connected and drops the loaded value on disconnect", async () => {
  const { rerender } = render(<StravaSummarySettings connected={false} />);
  const checkbox = () => screen.getByRole("checkbox");
  expect(checkbox()).toBeDisabled();
  expect(screen.queryByRole("button")).toBeNull();
  expect(mocks.ready).not.toHaveBeenCalled();
  rerender(<StravaSummarySettings connected />);
  expect(checkbox()).toBeDisabled();
  await waitFor(() => expect(checkbox()).toBeChecked());
  expect(checkbox()).toBeEnabled();
  rerender(<StravaSummarySettings connected={false} />);
  expect(checkbox()).toBeDisabled();
  expect(checkbox()).not.toBeChecked();
  expect(mocks.settings.mock.calls).toEqual([[{}]]);
});

it("reads the existing setting on mount and saves only an explicit toggle, preserving its language", async () => {
  render(<StravaSummarySettings connected />);
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  expect(mocks.settings.mock.calls).toEqual([[{}]]);
  mocks.settings.mockResolvedValue({ data: { enabled: false, lang: "en", enabledAt: 123 } });
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
  expect(mocks.settings.mock.calls).toEqual([[{}], [{ enabled: false, lang: "en" }]]);
});

it("retries a failed read without resetting the existing opt-in and preserves it after save failure", async () => {
  mocks.settings.mockRejectedValueOnce(new Error("offline"));
  render(<StravaSummarySettings connected />);
  await screen.findByText("stravaSummary.settingsError");
  expect(screen.getByRole("checkbox")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "stravaSummary.loadSettings" }));
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  expect(mocks.settings.mock.calls).toEqual([[{}], [{}]]);
  mocks.settings.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("checkbox"));
  await screen.findByText("stravaSummary.settingsError");
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(screen.getByRole("checkbox")).toBeEnabled();
});

it("discards a late save response after the connected account changes", async () => {
  const { rerender } = render(<StravaSummarySettings connected key="owner" />);
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  let finish!: (value: unknown) => void;
  mocks.settings.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(mocks.settings).toHaveBeenCalledWith({ enabled: false, lang: "en" }));
  rerender(<StravaSummarySettings connected key="other" />);
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  await act(async () => { finish({ data: { enabled: false, lang: "en" } }); });
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(screen.queryByText("stravaSummary.autoDisabled")).not.toBeInTheDocument();
});

it("shows the reload action as an icon-only button beside the toggle", async () => {
  mocks.settings.mockRejectedValueOnce(new Error("offline"));
  render(<StravaSummarySettings connected />);
  await screen.findByText("stravaSummary.settingsError");
  const reload = screen.getByRole("button", { name: "stravaSummary.loadSettings" });
  expect(reload).toHaveClass("ds-btn--icon-only");
  expect(reload).toHaveAttribute("title", "stravaSummary.loadSettings");
  expect(reload.textContent).toBe("");
  expect(reload.parentElement).toContainElement(screen.getByRole("checkbox"));
});
