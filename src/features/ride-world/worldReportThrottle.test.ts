import { expect, it, vi } from "vitest";
import { throttleWorldReports } from "./worldReportThrottle";

it("같은 실패는 10분에 한 번만 보고하고 다른 close 코드는 따로 보고한다(#1938)", () => {
  let now = 0;
  const report = vi.fn();
  const throttled = throttleWorldReports(report, () => now);
  const closed = new Error("World signal socket closed");
  throttled("RideWorld.signalClosed", closed, { code: 1013 });
  now = 5_000;
  throttled("RideWorld.signalClosed", closed, { code: 1013 });
  throttled("RideWorld.signalClosed", closed, { code: 1005 });
  expect(report).toHaveBeenCalledTimes(2);
  now = 10 * 60_000;
  throttled("RideWorld.signalClosed", closed, { code: 1013 });
  expect(report).toHaveBeenCalledTimes(3);
});
