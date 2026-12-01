import { describe, expect, it } from "vitest";
import { segmentMedalMark, segmentMedalRankText, segmentMedals, visibleSegmentMedals } from "./segmentMedals";

const latlng = [[37.5, 127.0], [37.51, 127.01], [37.52, 127.02], null, [0, 0]];
const effort = (id: number, startIndex: number, ranks: { prRank?: number | null; komRank?: number | null }, distance = 1000) =>
  ({ id, name: `구간 ${id}`, elapsedTime: 60, distance, startIndex, endIndex: startIndex + 1, prRank: ranks.prRank ?? null, komRank: ranks.komRank ?? null });

describe("구간 성과 메달", () => {
  it("개인 기록 1~3위와 KOM 1~10위만 메달이 된다", () => {
    const medals = segmentMedals([
      effort(1, 0, { prRank: 1 }), effort(2, 1, { prRank: 4 }), effort(3, 2, { komRank: 10 }), effort(4, 0, { komRank: 11 }), effort(5, 1, {}),
    ], latlng);
    expect(medals.map(medal => [medal.effort.id, medal.kind, medal.rank])).toEqual([[1, "pr", 1], [3, "kom", 10]]);
  });
  it("순위가 높은 것, 그다음 거리가 긴 것이 앞에 온다", () => {
    const medals = segmentMedals([effort(1, 0, { prRank: 2 }), effort(2, 1, { prRank: 1 }, 500), effort(3, 2, { prRank: 1 }, 900)], latlng);
    expect(medals.map(medal => medal.effort.id)).toEqual([3, 2, 1]);
  });
  it("시작 지점이 기록 좌표에 없으면 메달을 만들지 않는다", () => {
    expect(segmentMedals([effort(1, 3, { prRank: 1 }), effort(2, 4, { prRank: 1 }), effort(3, 99, { prRank: 1 }), effort(4, -1, { prRank: 1 })], latlng)).toEqual([]);
    expect(segmentMedals([effort(1, 0, { prRank: 1 })], undefined)).toEqual([]);
  });
  it("메달의 자리는 구간이 시작하는 좌표다", () => {
    expect(segmentMedals([effort(1, 1, { prRank: 1 })], latlng)[0]?.position).toEqual([37.51, 127.01]);
  });
  it("화면에서 겹치는 메달은 앞의 것만 남긴다", () => {
    const medals = ["a", "b", "c"].map(id => ({ id }));
    expect(visibleSegmentMedals([
      { medal: medals[0]!, x: 100, y: 100 }, { medal: medals[1]!, x: 110, y: 105 }, { medal: medals[2]!, x: 200, y: 100 },
    ], 24).map(medal => medal.id)).toEqual(["a", "c"]);
  });
  it("메달 글자와 순위 표기는 구간 목록과 같다", () => {
    expect(segmentMedalMark({ kind: "pr", rank: 2 })).toBe("2");
    expect(segmentMedalMark({ kind: "kom", rank: 3 })).toBe("K");
    expect([1, 2, 3].map(rank => segmentMedalRankText({ kind: "pr", rank }))).toEqual(["PR", "2nd", "3rd"]);
    expect(segmentMedalRankText({ kind: "kom", rank: 4 })).toBe("KOM #4");
  });
});
