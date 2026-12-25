import { describe, expect, it } from "vitest";
import { spectatorFixture } from "./fixtures";
import { liveRiders, retainNewerSamples } from "./presentation";
import { spectatorPeople } from "./people";
describe("코스 위 관전 표시", () => {
  it("같은 코스만 진행순으로 정렬하고 0W와 만료를 구분한다", () => {
    const snapshot = spectatorFixture(100000);
    snapshot.locations.push({...snapshot.locations[0], uid: "wrong", courseId: "other"});
    expect(liveRiders(snapshot, 100000).map(r => r.uid)).toEqual(["rider-one", "rider-two", "rider-three"]);
    expect(liveRiders(snapshot, 100000)[1].powerWatts).toBe(0);
    expect(liveRiders(snapshot, 120000)[0].powerWatts).toBeNull();
  });
  it("새 서버 응답 시각으로 개별 위치를 신선하게 만들지 않는다", () => {
    const snapshot = spectatorFixture(100000);
    expect(liveRiders(snapshot, 140000).every(r => r.progressM === null && r.speedMps === null && r.powerWatts === null && r.status === "LOST_SIGNAL")).toBe(true);
    snapshot.locations[0].status = "FINISHED";
    expect(liveRiders(snapshot, 140000).find(r => r.uid === "rider-one")?.status).toBe("FINISHED");
  });
});

it("역순 위치를 되돌리지 않고 현재 응답에서 빠진 탈퇴 멤버를 부활시키지 않는다", () => {
  const previous = spectatorFixture(100000);
  const next = spectatorFixture(100100);
  next.locations = [{...next.locations[0], sampledAtMs: 90000, progressM: 10}];
  const merged = retainNewerSamples(previous, next);
  expect(merged.locations).toHaveLength(1);
  expect(merged.locations[0].progressM).toBe(2400);
  expect(merged.locations[0].sampledAtMs).toBe(98000);
});


it("실내 모임은 서버 순위순으로 세워 공동 순위를 그대로 두고, 순위 없는 사람은 뒤에 둔다 (#2562)", () => {
  const snapshot = spectatorFixture(100000);
  // 진행거리 순서와 달라도 서버 순위를 따른다.
  snapshot.locations = snapshot.locations.map(r => ({...r, rank: r.uid === "rider-one" ? 3 : 1}));
  expect(spectatorPeople(snapshot, 100000, "ko").map(p => [p.uid, p.rank])).toEqual([
    ["rider-two", 1], ["rider-one", 3], ["rider-three", null], ["rider-four", null]]);
});

it("선두의 위치가 끊겨도 뒷사람 순위를 올리지 않고, 서버가 순위를 주지 않으면 계산하지 않는다 (#2562)", () => {
  const snapshot = spectatorFixture(100000);
  expect(spectatorPeople(snapshot, 100000, "ko").every(p => p.rank === null)).toBe(true);
  snapshot.locations = snapshot.locations.map(r => r.uid === "rider-one" ? {...r, rank: 1, sampledAtMs: 60000} : {...r, rank: 2});
  expect(spectatorPeople(snapshot, 100000, "ko").map(p => [p.uid, p.rank]).slice(0, 2)).toEqual([
    ["rider-two", 2], ["rider-one", null]]);
});

it("야외 모임은 순위 없이 닉네임순으로 세우고 응답 순서가 바뀌어도 동명이인의 순서를 유지한다", () => {
  const snapshot = spectatorFixture(100000);
  const participants = snapshot.participants!.map(p => p.uid === "rider-three" ? {...p, displayName: "나래"} : p);
  const free = {...snapshot, course: null, locations: snapshot.locations.map(r => ({...r, courseId: null})), participants};
  const order = [["rider-three", null], ["rider-two", null], ["rider-four", null], ["rider-one", null]];
  expect(spectatorPeople(free, 100000, "ko").map(p => [p.uid, p.rank])).toEqual(order);
  expect(spectatorPeople({...free, participants: [...participants].reverse()}, 100000, "ko").map(p => [p.uid, p.rank])).toEqual(order);
});
