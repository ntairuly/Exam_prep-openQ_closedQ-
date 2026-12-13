import { randomBytes } from "node:crypto";
export const ttl = 4 * 3600000;
export function sessionStore() {
  const sessions = new Map();
  function purge(now = Date.now()) {
    for (const [id, s] of sessions)
      if (s.exp <= now) {
        delete s.key;
        s.cache.clear();
        sessions.delete(id);
      }
  }
  function lookup(id, now = Date.now()) {
    const s = sessions.get(id);
    if (s?.exp > now) return s;
    if (s) purge(now);
  }
  function create(model, db, now = Date.now()) {
    if (sessions.size >= 2000) purge(now);
    if (sessions.size >= 2000) throw Error("Сервер занят");
    const id = randomBytes(32).toString("hex"),
      s = {
        exp: now + ttl,
        db,
        enabled: true,
        model,
        calls: 0,
        state: "Нет ключа",
        cache: new Map(),
        window: 0,
        requests: 0,
      };
    sessions.set(id, s);
    return { id, s };
  }
  return { create, lookup, purge };
}
