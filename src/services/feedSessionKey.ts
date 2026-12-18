const sessions = new WeakMap<object, number>();
let nextSession = 0;
export function feedSessionKey(user: object | null | undefined): string {
  if (!user) return "guest";
  let id = sessions.get(user);
  if (!id) { id = ++nextSession; sessions.set(user, id); }
  return `session-${id}`;
}
