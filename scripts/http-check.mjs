// Run against the listening app; all requests use temporary independent sessions.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const origin = process.env.EXAM_URL || "http://127.0.0.1:3000";
async function client() {
  const init = await fetch(origin + "/api/settings");
  const cookie = init.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const headers = {
    Cookie: cookie.split(";")[0],
    Origin: origin,
    "X-Exam": "1",
    "Content-Type": "application/json",
  };
  return {
    async get(path) {
      return (await fetch(origin + "/api/" + path, { headers })).json();
    },
    post(path, body, override = {}) {
      return fetch(origin + "/api/" + path, {
        method: "POST",
        headers: { ...headers, ...override },
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
      });
    },
  };
}
const a = await client(),
  b = await client(),
  db = await a.get("catalog");
const health = await fetch(origin + "/health");
assert.equal(health.status, 200);
assert.deepEqual(await health.json(), { status: "ok" });
assert.equal(health.headers.get("set-cookie"), null);
assert.equal(db.questions.length, 599);
assert.equal((await a.post("bank", { id: "se" })).status, 200);
const se = await a.get("catalog");
assert.equal(se.banks.find(bank => bank.selected).id, "se");
assert.equal(se.questions.filter(q => q.id === q.uid).length, 390);
assert.equal((await b.get("catalog")).version, db.version);
assert.equal((await a.post("bank", { id: "logistics" })).status, 200);
assert.equal((await a.get("catalog")).version, db.version);
const fake = "session-test-not-a-real-key";
const response = await a.post("settings", { key: fake });
assert.equal(response.status, 200);
assert.ok(!(await response.text()).includes(fake));
assert.equal((await b.get("settings")).hasKey, false);
assert.equal(
  (await a.post("settings", { key: "" }, { Origin: "https://other.invalid" }))
    .status,
  403,
);
assert.equal(
  (await a.post("settings", { key: "" }, { "X-Exam": "" })).status,
  403,
);
assert.equal(
  (
    await a.post("settings", {}, { "X-Exam": "", "setExam-Exam": "1" })
  ).status,
  403,
);
assert.equal((await a.post("settings", { key: "" })).status, 200);
assert.equal((await a.get("settings")).hasKey, false);
const mc = await a.get("question?uid=MCQ_001"),
  open = await a.get("question?uid=OPEN_001");
assert.equal(mc.keys, undefined);
assert.equal(open.reference, undefined);
const base = { attempt: "http-check", action: "check" };
const closed = await (
  await a.post("result", { ...base, uid: mc.uid, answer: mc.options[0].id })
).json();
assert.equal(closed.correct.length, 1);
assert.equal((await a.get("settings")).calls, 0);
assert.equal(
  (await a.post("result", { ...base, uid: open.uid, answer: " " })).status,
  400,
);
const payload = {
  ...base,
  uid: open.uid,
  answer: "Мой ответ",
  reference: "forged",
  rubric: [],
  max_score: 10000,
};
const [first, second] = await Promise.all([
  a.post("result", payload),
  a.post("result", payload),
]);
const ungraded = await first.json();
assert.equal(ungraded.score, null);
assert.notEqual(ungraded.reference, "forged");
assert.equal(ungraded.max_score, 10);
assert.deepEqual(await second.json(), ungraded);
const file = await readFile(new URL("../questions.xlsx", import.meta.url));
assert.equal(
  (await a.post("import", file, { "Content-Type": "application/octet-stream" }))
    .status,
  200,
);
assert.equal(
  (
    await a.post("import", Buffer.from("invalid"), {
      "Content-Type": "application/octet-stream",
    })
  ).status,
  400,
);
assert.equal((await b.get("catalog")).version, db.version);
for (const path of [
  "/questions.xlsx",
  "/@fs/" + process.cwd() + "/questions.xlsx",
]) {
  const r = await fetch(origin + path);
  assert.ok(
    !Buffer.from(await r.arrayBuffer())
      .subarray(0, 2)
      .equals(Buffer.from("PK")),
  );
}
let limited = false;
for (let i = 0; i < 305; i++) {
  const r = await b.post("settings", {});
  await r.text();
  if (r.status === 429) {
    limited = true;
    break;
  }
}
assert.ok(limited);
console.log(
  "HTTP: сессии, CSRF, удаление ключа, лимит, импорт, отсутствие публичной книги, проверки MCQ и OPEN — OK",
);
