import { describe, expect, it } from "vitest";
import { mockCallableInvocations, setCallableImplementation } from "../../__tests__/mocks/firebase";
import { parseRaceGoing, RaceGoingContractError, saveRaceGoing } from "./raceGoing";

describe("parseRaceGoing", () => {
  it("모양이 틀린 사람·거리는 버리고 나머지를 읽는다", () => {
    const summary = parseRaceGoing({
      total: 5,
      byDistance: [{ label: "하프", count: 3 }, { label: "", count: 1 }, { label: "10K", count: -1 }, null],
      mine: { distanceLabel: "하프" },
      people: [
        { uid: "u1", displayName: "김민준", photoUrl: null, distanceLabel: "하프", relation: "friend" },
        { uid: "u2", displayName: "이서연", relation: "stranger" },
        { uid: 3, displayName: "x", relation: "club" },
      ],
      hiddenCount: 2,
    });
    expect(summary).toEqual({
      total: 5,
      byDistance: [{ label: "하프", count: 3 }],
      mine: { distanceLabel: "하프" },
      people: [{ uid: "u1", displayName: "김민준", photoUrl: null, distanceLabel: "하프", relation: "friend" }],
      hiddenCount: 2,
    });
  });

  it("전체 수가 보이는 사람과 나보다 적게 오면 그쪽에 맞춘다", () => {
    const summary = parseRaceGoing({ total: 0, mine: { distanceLabel: null }, people: [{ uid: "u1", displayName: "a", relation: "club" }] });
    expect(summary.total).toBe(2);
    expect(summary.mine).toEqual({ distanceLabel: null });
  });

  it("본체가 없으면 계약 오류", () => {
    expect(() => parseRaceGoing(null)).toThrow(RaceGoingContractError);
  });
});

describe("saveRaceGoing", () => {
  it("취소는 거리를 보내지 않는다", async () => {
    setCallableImplementation("setRaceGoing", () => ({ data: { total: 0 } }));
    await saveRaceGoing({} as never, "r1", false, "하프");
    expect(mockCallableInvocations.at(-1)).toEqual({ name: "setRaceGoing", data: { raceId: "r1", going: false, distanceLabel: null } });
  });
});
