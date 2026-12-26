/**
 * 카메라가 따라갈 사람. undefined 면 마지막 자리에 머문다.
 * 고른 사람이 화면에 없으면(완주·끊김) 지금 보던 사람, 그다음 첫 사람을 따라간다. 보던 그 사람이 사라진 것이면 머문다.
 */
export function pickTarget(targetUid: string | null, anchorUid: string | undefined, has: (uid: string) => boolean,
  first: string | undefined) {
  if (targetUid !== null && has(targetUid)) return targetUid;
  if (targetUid !== null && anchorUid === targetUid) return undefined;
  return anchorUid !== undefined && has(anchorUid) ? anchorUid : first;
}
