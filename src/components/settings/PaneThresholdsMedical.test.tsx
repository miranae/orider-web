import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneThresholds } from "./PaneThresholds";
import { ProfileBodyEditor } from "./ProfileBodyEditor";
import { PaneMedical } from "./PaneMedical";

const mocks = vi.hoisted(() => ({
  units: "metric",
  bikes: [] as { id: string }[], confirm: vi.fn(), syncBikes: vi.fn(),
  profile: { ftp: 250, maxHr: 190, lthr: 165 } as Record<string, unknown>,
  metricCommand: vi.fn(), syncDevices: vi.fn(), getDoc: vi.fn(), updateDoc: vi.fn(), setDoc: vi.fn(), persist: vi.fn(), toast: vi.fn(),
}));
vi.mock("../LocalizedLink", () => ({ LocalizedLink: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => <a href={to} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, string>) => key === "training.bodyReference" ? `${values?.height} ${values?.heightUnit} · ${values?.weight} ${values?.weightUnit}` : key }) }));
vi.mock("firebase/firestore", () => ({ doc: (_db: unknown, ...parts: string[]) => parts.join("/"),
  getDoc: (...args: unknown[]) => mocks.getDoc(...args), updateDoc: (...args: unknown[]) => mocks.updateDoc(...args),
  setDoc: (...args: unknown[]) => mocks.setDoc(...args) }));
vi.mock("../../services/firebase", () => ({ firestore: {}, functions: {} }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => mocks.metricCommand }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../services/syncRiderMetrics", () => ({ persistRiderMetrics: (...args: unknown[]) => mocks.persist(...args), syncRiderWeightToBikeProfiles: (...args: unknown[]) => mocks.syncBikes(...args), syncRiderMetricsToDevices: (...args: unknown[]) => mocks.syncDevices(...args) }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: "u1" }, profile: mocks.profile }) }));
vi.mock("../../contexts/LocaleContext", () => ({ useLocale: () => ({ units: mocks.units }) }));
vi.mock("../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock("../../contexts/DialogContext", () => ({ useDialog: () => ({ confirm: mocks.confirm }) }));
vi.mock("../../hooks/useBikeProfiles", () => ({ useBikeProfiles: () => ({ profiles: mocks.bikes }) }));
vi.mock("./ThresholdSuggestionBanner", () => ({ ThresholdSuggestionBanner: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.units = "metric";
  mocks.bikes = [];
  mocks.confirm.mockResolvedValue(true);
  mocks.syncBikes.mockResolvedValue(undefined);
  mocks.profile = { ftp: 250, maxHr: 190, lthr: 165 };
  mocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ ftp: 250, maxHr: 190, lthr: 165, weightKg: 70, bloodType: "A+", medications: "old", emergencyContact: { name: "Incomplete", phone: "" } }) });
  mocks.updateDoc.mockResolvedValue(undefined); mocks.setDoc.mockResolvedValue(undefined);
  mocks.persist.mockResolvedValue({ failures: [] });
  mocks.metricCommand.mockResolvedValue({ data: { revision: "confirmed-r1" } });
  mocks.syncDevices.mockResolvedValue({ failures: [] });
});
afterEach(cleanup);

describe("cycling calorie profile inputs", () => {
  const utcYear = new Date().getUTCFullYear();

  it("saves alongside weight, reloads the saved values, and clears only the calorie fields", async () => {
    const first = render(<ProfileBodyEditor />);
    const year = screen.getByRole("textbox", { name: "profile.birthYear" });
    const gender = screen.getByRole("combobox", { name: "profile.gender" });
    await waitFor(() => expect(year).toBeEnabled());
    expect(year).toHaveAccessibleDescription("profile.calorieDefaults");
    fireEvent.change(year, { target: { value: String(utcYear - 120) } });
    fireEvent.change(gender, { target: { value: "female" } });
    fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "68" } });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("personal.saved"));
    expect(mocks.metricCommand).toHaveBeenLastCalledWith({
      mutationId: expect.any(String), patch: { weightKg: 68, birthYear: utcYear - 120, gender: "female" },
      expectedRevisions: { weightKg: null, birthYear: null, gender: null },
    });
    expect(mocks.syncDevices).toHaveBeenCalledWith("u1", { weightKg: 68 });

    first.unmount();
    mocks.getDoc.mockResolvedValue({ data: () => ({
      weightKg: 68, weightRevision: "confirmed-r1",
      birthYear: utcYear - 120, birthYearRevision: "confirmed-r1",
      gender: "female", genderRevision: "confirmed-r1",
    }) });
    render(<ProfileBodyEditor />);
    const loadedYear = screen.getByRole("textbox", { name: "profile.birthYear" });
    const loadedGender = screen.getByRole("combobox", { name: "profile.gender" });
    await waitFor(() => expect(loadedYear).toHaveValue(String(utcYear - 120)));
    expect(loadedGender).toHaveValue("female");
    expect(loadedYear).not.toHaveAccessibleDescription();
    fireEvent.change(loadedYear, { target: { value: "" } });
    fireEvent.change(loadedGender, { target: { value: "" } });
    expect(loadedGender).toHaveAccessibleDescription("profile.calorieDefaults");
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(2));
    expect(mocks.metricCommand).toHaveBeenLastCalledWith({
      mutationId: expect.any(String), patch: { birthYear: null, gender: null },
      expectedRevisions: { birthYear: "confirmed-r1", gender: "confirmed-r1" },
    });
    expect(mocks.syncDevices).toHaveBeenCalledTimes(1);
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });

  it("rejects years outside the UTC range and non-integer input before saving", async () => {
    render(<ProfileBodyEditor />);
    const year = screen.getByRole("textbox", { name: "profile.birthYear" });
    const save = screen.getByRole("button", { name: "training.btnSave" });
    await waitFor(() => expect(save).toBeEnabled());
    for (const [index, invalidYear] of [utcYear + 1, utcYear, utcYear - 121, utcYear - 20.5].entries()) {
      fireEvent.change(year, { target: { value: String(invalidYear) } });
      fireEvent.click(save);
      expect(mocks.toast).toHaveBeenCalledTimes(index + 1);
      expect(year).toBeInvalid();
    }
    expect(mocks.metricCommand).not.toHaveBeenCalled();
  });

  it("keeps weight and demographics unsynced when their revision check fails", async () => {
    mocks.getDoc.mockResolvedValue({ data: () => ({
      weightKg: 68, weightRevision: "weight-r1", gender: "male", genderRevision: "gender-r2",
    }) });
    mocks.metricCommand.mockRejectedValueOnce({ code: "functions/aborted" });
    render(<ProfileBodyEditor />);
    const gender = screen.getByRole("combobox", { name: "profile.gender" });
    await waitFor(() => expect(gender).toHaveValue("male"));
    fireEvent.change(gender, { target: { value: "female" } });
    fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "69" } });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("profile.bodyInfoConflict", "error"));
    expect(mocks.metricCommand).toHaveBeenCalledWith({
      mutationId: expect.any(String), patch: { weightKg: 69, gender: "female" },
      expectedRevisions: { weightKg: "weight-r1", gender: "gender-r2" },
    });
    expect(gender).toHaveValue("female");
    expect(mocks.syncDevices).not.toHaveBeenCalled();
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
});

describe("separate threshold and private medical writes", () => {
  it("LTHR-only save leaves FTP/device/medical untouched and ignores invalid emergency data", async () => {
    render(<PaneThresholds />);
    await waitFor(() => expect(screen.getByLabelText(/LTHR/)).toHaveValue("165"));
    fireEvent.change(screen.getByLabelText(/LTHR/), { target: { value: "170" } });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.updateDoc).toHaveBeenCalledWith("users/u1", { lthr: 170 }));
    expect(mocks.persist).not.toHaveBeenCalled(); expect(mocks.setDoc).not.toHaveBeenCalled();
  });
  it("FTP edit syncs only FTP once and a subsequent save is a no-op", async () => {
    render(<PaneThresholds />);
    const input = screen.getByLabelText(/FTP.*training.fieldFtpHint/);
    await waitFor(() => expect(input).toHaveValue("250"));
    fireEvent.change(input, { target: { value: "260" } });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("training.saved"));
    expect(mocks.persist).toHaveBeenCalledWith("u1", { ftp: 260, maxHr: undefined, weightKg: undefined }, { ftpHistorySource: "manual" });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    expect(mocks.persist).toHaveBeenCalledTimes(1); expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
  /** 경고·알림 → 해결: 기기 반영 일부 실패 알림을 누르면 기기 설정 화면으로 간다. */
  it("FTP save with device sync failures makes the partial-failure toast open device settings", async () => {
    mocks.persist.mockResolvedValueOnce({ failures: [{ deviceId: "d1", deviceName: "Phone" }] });
    render(<PaneThresholds />);
    const input = screen.getByLabelText(/FTP.*training.fieldFtpHint/);
    await waitFor(() => expect(input).toHaveValue("250"));
    fireEvent.change(input, { target: { value: "260" } });
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("training.syncPartialFail", "error", { resolve: { to: "/settings/device" } }));
    expect(mocks.toast).not.toHaveBeenCalledWith("training.saved");
  });
  it("an explicit clear writes only that field and profile snapshots preserve a draft", async () => {
    const { rerender } = render(<PaneThresholds />);
    const input = screen.getByLabelText(/LTHR/);
    await waitFor(() => expect(input).toHaveValue("165"));
    fireEvent.change(input, { target: { value: "" } });
    mocks.profile = { ftp: 300, lthr: 175 }; rerender(<PaneThresholds />);
    expect(input).toHaveValue(""); expect(mocks.getDoc).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
    await waitFor(() => expect(mocks.updateDoc).toHaveBeenCalledWith("users/u1", { lthr: null }));
    expect(mocks.persist).not.toHaveBeenCalled();
  });
  it("load failure prevents an empty medical overwrite", async () => {
    mocks.getDoc.mockRejectedValueOnce(new Error("offline"));
    render(<PaneMedical />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    screen.getAllByRole("button", { name: "training.btnSave" }).forEach(button => expect(button).toBeDisabled());
    expect(mocks.setDoc).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "common:button.retry" })).not.toBeInTheDocument();
  });
  it("tapping the medical load failure message reads again", async () => {
    mocks.getDoc.mockRejectedValueOnce(new Error("offline"));
    render(<PaneMedical />);
    const message = await screen.findByRole("button", { name: "training.medicalLoadFailed" });
    const reads = mocks.getDoc.mock.calls.length;
    fireEvent.click(message);
    await waitFor(() => expect(screen.getByLabelText(/training.fieldMedications/)).toHaveValue("old"));
    expect(mocks.getDoc.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("tapping the body info load failure message unlocks the fields", async () => {
    mocks.getDoc.mockRejectedValueOnce(new Error("offline"));
    render(<ProfileBodyEditor />);
    fireEvent.click(await screen.findByRole("button", { name: "profile.bodyInfoLoadFailed" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "training.btnSave" })).toBeEnabled());
    expect(mocks.getDoc).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("blocks both medical saves until private data is loaded, preserving existing fields", async () => {
    let resolve!: (value: unknown) => void;
    mocks.getDoc.mockReturnValue(new Promise(value => { resolve = value; }));
    render(<PaneMedical />);
    screen.getAllByRole("button", { name: "training.btnSave" }).forEach(button => expect(button).toBeDisabled());
    resolve({ exists: () => true, data: () => ({ bloodType: "B+", medications: "preserved" }) });
    await waitFor(() => expect(screen.getByLabelText(/training.fieldMedications/)).toHaveValue("preserved"));
    expect(mocks.setDoc).not.toHaveBeenCalled();
  });
  it("medical saves don't validate or write emergency; profile snapshot doesn't replace drafts", async () => {
    const { rerender } = render(<PaneMedical />);
    const medication = screen.getByLabelText(/training.fieldMedications/);
    await waitFor(() => expect(medication).toHaveValue("old"));
    fireEvent.change(medication, { target: { value: "new" } });
    mocks.profile = { medications: "snapshot" }; rerender(<PaneMedical />);
    expect(medication).toHaveValue("new"); expect(mocks.getDoc).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getAllByRole("button", { name: "training.btnSave" })[0]);
    await waitFor(() => expect(mocks.setDoc).toHaveBeenCalledWith("users/u1/private/medical", { bloodType: "A+", medications: "new", allergies: null }, { merge: true }));
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
  it("partial migration reads legacy contact from root while respecting explicit private clears", async () => {
    mocks.profile = {};
    mocks.getDoc.mockImplementation(async (path: string) => ({ exists: () => true, data: () => path.endsWith("private/medical")
      ? { bloodType: null, medications: null, allergies: null }
      : { bloodType: "B+", medications: "legacy", emergencyContact: { name: "Legacy", phone: "123" } } }));
    render(<PaneMedical />);
    await waitFor(() => expect(screen.getByLabelText("training.fieldEmergencyName")).toHaveValue("Legacy"));
    expect(screen.getByLabelText(/training.fieldMedications/)).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "training.fieldBloodType" })).toHaveTextContent("training.bloodTypeNone");
  });
  it("emergency save writes only contact and validates the pair independently", async () => {
    render(<PaneMedical />);
    const phone = screen.getByLabelText("training.fieldEmergencyPhone");
    await waitFor(() => expect(phone).not.toBeDisabled());
    fireEvent.click(screen.getAllByRole("button", { name: "training.btnSave" })[1]);
    expect(mocks.toast).toHaveBeenCalledWith("personal.phoneRequired"); expect(mocks.setDoc).not.toHaveBeenCalled();
    fireEvent.change(phone, { target: { value: "01012345678" } });
    fireEvent.click(screen.getAllByRole("button", { name: "training.btnSave" })[1]);
    await waitFor(() => expect(mocks.setDoc).toHaveBeenCalledWith("users/u1/private/medical", { emergencyContact: { name: "Incomplete", phone: "01012345678" } }, { merge: true }));
  });
});

 it("confirms the unchanged 70kg through the revision command without an automatic write on open", async () => {
   render(<ProfileBodyEditor />);
   await waitFor(() => expect(screen.getByRole("button", { name: "training.confirmWeight" })).toBeEnabled());
   const confirmWeight = screen.getByRole("button", { name: "training.confirmWeight" });
   expect(confirmWeight).toHaveClass("ds-btn--icon-only");
   expect(confirmWeight).toHaveAttribute("title", "training.confirmWeight");
   expect(confirmWeight.textContent).toBe("");
   expect(confirmWeight.parentElement).toContainElement(screen.getByLabelText("training.fieldWeight"));
   expect(mocks.metricCommand).not.toHaveBeenCalled();
   fireEvent.click(screen.getByRole("button", { name: "training.confirmWeight" }));
   await waitFor(() => expect(mocks.metricCommand).toHaveBeenCalledWith({ mutationId: expect.any(String), patch: { weightKg: 70 },
     expectedRevisions: { weightKg: null } }));
   await waitFor(() => expect(screen.queryByRole("button", { name: "training.confirmWeight" })).not.toBeInTheDocument());
   expect(mocks.updateDoc).not.toHaveBeenCalled();
 });

it.each([
  { field: "ftp", value: 200, label: /FTP.*training.fieldFtpHint/ },
  { field: "thresholdPace", value: 275, label: /training.fieldThresholdPace/ },
])("명시 확인은 같은 $field 기본값도 저장하며 폼을 열기만 해서는 확인하지 않는다", async ({ field, value, label }) => {
  mocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({
    ftp: 250, maxHr: 190, lthr: 165, weightKg: 68, thresholdPace: 260, css: 100, [field]: value,
  }) });
  render(<PaneThresholds />);
  await waitFor(() => expect(screen.getByRole("button", { name: "training.confirmThreshold" })).toBeEnabled());
  expect(screen.getByLabelText(label)).toBeInTheDocument();
  const confirmThreshold = screen.getByRole("button", { name: "training.confirmThreshold" });
  expect(confirmThreshold).toHaveClass("ds-btn--icon-only");
  expect(confirmThreshold).toHaveAttribute("title", "training.confirmThreshold");
  expect(confirmThreshold.textContent).toBe("");
  expect(confirmThreshold.parentElement).toContainElement(screen.getByLabelText(label));
  expect(mocks.persist).not.toHaveBeenCalled();
  expect(mocks.metricCommand).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "training.confirmThreshold" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "training.confirmThreshold" })).toBeNull());
  if (field === "ftp") {
    expect(mocks.persist).toHaveBeenCalledWith("u1", { ftp: 200, maxHr: undefined, weightKg: undefined }, expect.any(Object));
    expect(mocks.metricCommand).not.toHaveBeenCalled();
  } else {
    expect(mocks.metricCommand).toHaveBeenCalledWith({ mutationId: expect.any(String), patch: { [field]: value },
      expectedRevisions: { thresholdPace: null, css: null } });
    expect(mocks.persist).not.toHaveBeenCalled();
  }
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  expect(field === "ftp" ? mocks.persist : mocks.metricCommand).toHaveBeenCalledTimes(1);
  expect(mocks.updateDoc).not.toHaveBeenCalled();
});


describe("compact body reference beside FTP settings", () => {
  it.each([
    { units: "metric", weightKg: 76, heightCm: 181, summary: "181 cm · 76 kg" },
    { units: "imperial", weightKg: 76, heightCm: 181, summary: "71.3 in · 167.6 lb" },
    { units: "metric", weightKg: undefined, heightCm: undefined, summary: "— cm · — kg" },
  ])("keeps $units body reference compact and editing explicit ($summary)", async ({ units, weightKg, heightCm, summary }) => {
    mocks.units = units;
    mocks.getDoc.mockResolvedValue({ data: () => ({ ftp: 250, weightKg, heightCm }) });
    render(<PaneThresholds />);
    await waitFor(() => expect(screen.getByText(summary)).toBeInTheDocument());
    const reference = screen.getByTestId("K1-5-6");
    expect(screen.getByTestId("K1-5-3")).toContainElement(reference);
    expect(reference.querySelector("input")).toBeNull();
    expect(screen.getByRole("link", { name: "training.editBody" })).toHaveAttribute("href", "/settings/account#body-info");
    // 신체 정보 수정은 글자 없는 연필 아이콘 링크
    expect(screen.getByRole("link", { name: "training.editBody" })).toHaveClass("ds-btn--icon-only");
    expect(screen.getByRole("link", { name: "training.editBody" })).toHaveAttribute("title", "training.editBody");
    expect(screen.getByRole("link", { name: "training.editBody" }).textContent).toBe("");
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.metricCommand).not.toHaveBeenCalled();
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
});


it.each([["24", "25"], ["251", "250"]])("rejects %s kg and saves at the %s kg boundary", async (invalid, boundary) => {
  render(<ProfileBodyEditor />);
  const weight = screen.getByRole("textbox", { name: "training.fieldWeight" });
  const save = screen.getByRole("button", { name: "training.btnSave" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.change(weight, { target: { value: invalid } });
  fireEvent.click(save);
  expect(mocks.toast).toHaveBeenCalledWith("personal.weightRange");
  expect(mocks.metricCommand).not.toHaveBeenCalled();

  fireEvent.change(weight, { target: { value: boundary } });
  fireEvent.click(save);
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("personal.saved"));
  expect(mocks.metricCommand).toHaveBeenCalledOnce();
  expect(mocks.metricCommand).toHaveBeenCalledWith(expect.objectContaining({ patch: { weightKg: Number(boundary) } }));
});

it("profile body editing saves only body fields and preserves revision after partial height failure", async () => {
  mocks.getDoc.mockResolvedValue({ data: () => ({ weightKg: 68, heightCm: 172, weightRevision: "r0" }) });
  render(<ProfileBodyEditor />);
  await waitFor(() => expect(screen.getByLabelText("training.fieldWeight")).toHaveValue("68"));
  fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "69" } });
  fireEvent.change(screen.getByLabelText("training.fieldHeight"), { target: { value: "173" } });
  mocks.updateDoc.mockRejectedValueOnce(new Error("height offline"));
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining("training.saveFailed")));
  expect(mocks.metricCommand).toHaveBeenCalledWith({ mutationId: expect.any(String), patch: { weightKg: 69 }, expectedRevisions: { weightKg: "r0" } });
  expect(mocks.persist).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("personal.saved"));
  expect(mocks.metricCommand).toHaveBeenCalledTimes(1);
  expect(mocks.updateDoc).toHaveBeenLastCalledWith("users/u1", { heightCm: 173 });
});

it("live body profile refresh updates FTP reference without discarding FTP draft", async () => {
  const { rerender } = render(<PaneThresholds />);
  await waitFor(() => expect(screen.getByLabelText(/FTP.*training.fieldFtpHint/)).toHaveValue("250"));
  fireEvent.change(screen.getByLabelText(/FTP.*training.fieldFtpHint/), { target: { value: "260" } });
  mocks.profile = { ...mocks.profile, weightKg: 65, heightCm: 175 };
  rerender(<PaneThresholds />);
  expect(screen.getByText("175 cm · 65 kg")).toBeInTheDocument();
  expect(screen.getByLabelText(/FTP.*training.fieldFtpHint/)).toHaveValue("260");
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.persist).toHaveBeenCalled());
  expect(mocks.metricCommand).not.toHaveBeenCalled();
  expect(mocks.updateDoc).not.toHaveBeenCalled();
});


it("profile imperial editor labels and converts only the edited measurement", async () => {
  mocks.units = "imperial";
  mocks.getDoc.mockResolvedValue({ data: () => ({ weightKg: 76, heightCm: 181, weightRevision: "r0" }) });
  render(<ProfileBodyEditor />);
  await waitFor(() => expect(screen.getByLabelText("training.fieldWeightLb")).toHaveValue("167.6"));
  expect(screen.getByLabelText("training.fieldHeightIn")).toHaveValue("71.3");
  fireEvent.change(screen.getByLabelText("training.fieldWeightLb"), { target: { value: "150" } });
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.metricCommand).toHaveBeenCalledWith({ mutationId: expect.any(String), patch: { weightKg: 68 }, expectedRevisions: { weightKg: "r0" } }));
  expect(mocks.updateDoc).not.toHaveBeenCalled();
});


it("a weight revision conflict prevents height writes and downstream sync", async () => {
  mocks.metricCommand.mockRejectedValueOnce(new Error("revision conflict"));
  render(<ProfileBodyEditor />);
  await waitFor(() => expect(screen.getByLabelText("training.fieldWeight")).toHaveValue("70"));
  fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "72" } });
  fireEvent.change(screen.getByLabelText("training.fieldHeight"), { target: { value: "175" } });
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining("revision conflict")));
  expect(mocks.updateDoc).not.toHaveBeenCalled();
  expect(mocks.syncDevices).not.toHaveBeenCalled();
  expect(mocks.syncBikes).not.toHaveBeenCalled();
});

it("reports a device sync partial failure after body profile commit", async () => {
  mocks.syncDevices.mockResolvedValueOnce({ failures: [{ deviceId: "d1", deviceName: "Bike computer" }] });
  render(<ProfileBodyEditor />);
  await waitFor(() => expect(screen.getByLabelText("training.fieldWeight")).toHaveValue("70"));
  fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "72" } });
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("training.syncPartialFail", "error", { resolve: { to: "/settings/device" } }));
  expect(mocks.metricCommand).toHaveBeenCalledTimes(1);
  expect(mocks.syncDevices).toHaveBeenCalledWith("u1", { weightKg: 72 });
  expect(mocks.toast).not.toHaveBeenCalledWith("personal.saved");
});

it("declining multi-bike weight sync preserves bikes after profile and device updates", async () => {
  mocks.bikes = [{ id: "b1" }, { id: "b2" }];
  mocks.confirm.mockResolvedValueOnce(false);
  render(<ProfileBodyEditor />);
  await waitFor(() => expect(screen.getByLabelText("training.fieldWeight")).toHaveValue("70"));
  fireEvent.change(screen.getByLabelText("training.fieldWeight"), { target: { value: "72" } });
  fireEvent.click(screen.getByRole("button", { name: "training.btnSave" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("personal.saved"));
  expect(mocks.confirm).toHaveBeenCalledWith("training.syncBikeConfirm");
  expect(mocks.syncDevices).toHaveBeenCalledWith("u1", { weightKg: 72 });
  expect(mocks.syncBikes).not.toHaveBeenCalled();
});


it("running thresholds appear before cycling while retaining all fields and run HR preview", async () => {
  render(<PaneThresholds discipline="run" />);
  await waitFor(() => expect(screen.getByLabelText(/FTP.*training.fieldFtpHint/)).toHaveValue("250"));
  const pace = screen.getByLabelText(/training.fieldThresholdPace/);
  const ftp = screen.getByLabelText(/FTP.*training.fieldFtpHint/);
  expect(pace.compareDocumentPosition(ftp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByLabelText(/^CSS/)).not.toBeInTheDocument();
  expect(screen.getByText("training.cardHrZones · training.settingsSport.run")).toBeInTheDocument();
});

describe("training profile unset thresholds", () => {
  it("says a threshold is unset only after loading and only while nothing is entered", async () => {
    render(<PaneThresholds />);
    const pace = screen.getByRole("textbox", { name: "training.fieldThresholdPace" });
    expect(screen.queryByText("training.valueUnset")).toBeNull();
    await waitFor(() => expect(pace).toHaveAccessibleDescription("training.valueUnset"));
    fireEvent.change(pace, { target: { value: "4:10" } });
    expect(pace).not.toHaveAccessibleDescription();
    fireEvent.change(pace, { target: { value: "" } });
    expect(pace).toHaveAccessibleDescription("training.valueUnset");
  });

  it("does not claim a value is unset when loading failed", async () => {
    mocks.getDoc.mockRejectedValue(new Error("offline"));
    render(<PaneThresholds />);
    await screen.findByRole("alert");
    expect(screen.queryByText("training.valueUnset")).toBeNull();
  });
});
