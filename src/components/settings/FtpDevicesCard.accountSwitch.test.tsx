import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DialogProvider } from "../../contexts/DialogContext";
import { FtpDevicesCard } from "./FtpDevicesCard";

const mocks = vi.hoisted(() => ({ list: vi.fn(), retire: vi.fn(), services: {} }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => mocks.services }));
vi.mock("../../services/ftpDeviceRegistrations", () => ({ listActiveFtpDevices: mocks.list, retireFtpRegistration: mocks.retire }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue([{ id: "a-registration", platform: "android", lastSeenAt: 1000 }]);
});

function Settings({ uid }: { uid: string }) {
  return <DialogProvider><FtpDevicesCard key={uid} uid={uid} names={new Map([["a-registration", "A의 태블릿"]])} /></DialogProvider>;
}

it("계정이 바뀌면 이전 계정의 등록 해제 확인창을 닫고 기기 이름·등록 ID 를 보이지 않는다", async () => {
  const { rerender } = render(<Settings uid="account-a" />);
  fireEvent.click(screen.getByRole("button", { name: "등록 기기 보기" }));
  fireEvent.click(await screen.findByRole("button", { name: "등록 해제" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("A의 태블릿");

  act(() => rerender(<Settings uid="account-b" />));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("A의 태블릿");
  expect(document.body).not.toHaveTextContent("a-registration");
  await act(async () => {});
  expect(mocks.retire).not.toHaveBeenCalled();
});
