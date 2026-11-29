import { describe, expect, it } from "vitest";
import { spectatorFixture } from "./fixtures";
import { liveRiders, retainNewerSamples } from "./presentation";
import { spectatorPeople, spectatorStatus } from "./people";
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

it("위치 비공개 주행자는 남은 좌표가 있어도 지도·목록 위치에서 빼고 '위치 비공개'로 둔다 (#1953)", () => {
  const snapshot = spectatorFixture(100000);
  snapshot.participants = snapshot.participants!.map(p => p.uid === "rider-two" ? {...p, locationHidden: true as const} : p);
  expect(liveRiders(snapshot, 100000).map(r => r.uid)).toEqual(["rider-one", "rider-three"]);
  const people = spectatorPeople(snapshot, 100000);
  expect(people.find(p => p.uid === "rider-two")).toMatchObject({state: "LOCATION_HIDDEN", rider: undefined});
  expect(spectatorStatus("LOCATION_HIDDEN", false)).toBe("위치 비공개");
  // 필드가 없는 구 서버 응답은 기존처럼 위치 대기다.
  snapshot.participants = snapshot.participants!.map(({uid, displayName, status}) => ({uid, displayName, status}));
  snapshot.locations = snapshot.locations.filter(r => r.uid !== "rider-two");
  expect(spectatorPeople(snapshot, 100000).find(p => p.uid === "rider-two")?.state).toBe("LOCATION_PENDING");
});

it("코스 모임은 서버 진행값 순으로 세우고 순위를 붙이며, 진행값이 없으면 뒤에 둔다. 코스 없는 모임은 받은 순서다 (#1957)", () => {
  const snapshot = spectatorFixture(100000);
  // 서버가 준 순서를 일부러 뒤집는다.
  snapshot.participants = [...snapshot.participants!].reverse();
  snapshot.locations = snapshot.locations.map(r => r.uid === "rider-two" ? {...r, progressM: 2600} : r);
  expect(spectatorPeople(snapshot, 100000).map(p => [p.uid, p.rank])).toEqual([
    ["rider-two", 1], ["rider-one", 2], ["rider-four", null], ["rider-three", null]]);
  const free = {...snapshot, course: null, locations: snapshot.locations.map(r => ({...r, courseId: null}))};
  expect(spectatorPeople(free, 100000).map(p => [p.uid, p.rank])).toEqual([
    ["rider-four", null], ["rider-three", null], ["rider-two", null], ["rider-one", null]]);
});
