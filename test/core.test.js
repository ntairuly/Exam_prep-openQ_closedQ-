import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import XLSX from "xlsx";
import { loadBank, shuffle, check, publicQuestion } from "../backend/bank.js";
import { grade, evaluate } from "../backend/gemini.js";
const bytes = await readFile("questions.xlsx"),
  db = await loadBank(bytes),
  book = XLSX.read(bytes);
const rows = (name) =>
  XLSX.utils.sheet_to_json(book.Sheets[name], { defval: "" });
test("Полный импорт и оригинальные формулировки, порядок, контекст всех вариантов", () => {
  assert.equal(book.SheetNames.length, 6);
  assert.equal(db.cases.size, 11);
  assert.equal(db.variants.size, 25);
  const base = [...db.questions.values()].filter((q) => q.uid === q.id);
  assert.equal(base.filter((q) => q.type === "MCQ").length, 200);
  assert.equal(base.filter((q) => q.type === "OPEN").length, 74);
  const originals = rows("VARIANTS");
  assert.equal(originals.length, 325);
  assert.equal(originals.filter((r) => r.question_type === "OPEN").length, 75);
  for (const [v, ids] of db.variants) {
    const source = originals.filter((r) => String(r.variant) === v);
    assert.equal(ids.length, source.length);
    ids.forEach((id, i) => {
      const q = db.questions.get(id),
        r = source[i];
      assert.equal(q.question, r.original_question);
      assert.equal(q.number, String(r.original_question_number));
      assert.equal(q.context, db.cases.get(r.case_id)?.context || "");
      assert.equal(q.id, r.question_id);
    });
  }
  for (const q of base.filter((q) => q.type === "OPEN")) {
    assert.ok(q.reference);
    assert.equal(
      q.rubric.reduce((s, r) => s + r.points, 0),
      10,
    );
  }
});
test("Все 200 + 250 официальных ключей, каждый вариант ответа × 100 перестановок", () => {
  for (const [name, source] of [
    ["MCQ", rows("MCQ")],
    ["VARIANTS", rows("VARIANTS")],
  ]) {
    source.forEach((r, i) => {
      if (r.question_type === "OPEN") return;
      const original = name === "VARIANTS",
        q = db.questions.get(
          original ? "v:" + r.variant + ":" + (i + 2) : r.id,
        ),
        keys = JSON.parse(
          original ? r.original_correct_option_ids : r.correct_option_ids,
        );
      const opts = original
        ? JSON.parse(r.original_options)
        : [1, 2, 3, 4, 5].map((n) => ({
            id: r["option_" + n + "_id"],
            text: r["option_" + n],
          }));
      assert.equal(keys.length, 1);
      assert.deepEqual(q.options, opts);
      assert.deepEqual(q.keys, keys);
      assert.ok(!("keys" in publicQuestion(q)));
      for (let n = 0; n < 100; n++)
        for (const o of shuffle(q.options)) {
          assert.equal(o.text, opts.find((x) => x.id === o.id).text);
          assert.equal(check(q, o.id), keys.includes(o.id));
        }
    });
  }
});
const q = db.questions.get("OPEN_001");
for (const [scores, status] of [
  [[4, 3, 3], "Правильно"],
  [[3, 2, 1], "Частично правильно"],
  [[0, 0, 0], "Неправильно"],
]) {
  test("Gemini: " + status, async (t) => {
    const data = {
      criterion_scores: scores,
      strengths: [],
      missing_points: [],
      mistakes: [],
      feedback: "Тест",
    };
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }],
      }),
    );
    const s = { key: "test", enabled: true, calls: 0 };
    const res = await grade(s, q, "Учебный ответ");
    assert.equal(s.calls, 1);
    assert.equal(res.verdict, status);
  });
}
for (const status of [400, 401, 403, 404, 429, 500, 503])
  test("Google HTTP " + status, async (t) => {
    t.mock.method(
      globalThis,
      "fetch",
      async () =>
        new Response(null, { status, headers: { "Retry-After": "3" } }),
    );
    const s = { enabled: true, key: "test", calls: 0 };
    await assert.rejects(grade(s, q, "Ответ"), new RegExp(String(status)));
    assert.equal(s.calls, 1);
    if (status === 429) assert.ok(s.until > Date.now());
  });
test("Критерии, повреждённый JSON, таймаут и отсутствие ключа", async (t) => {
  for (const scores of [[1], [99, 0, 0], [-1, 0, 0]])
    assert.throws(() =>
      evaluate(
        {
          criterion_scores: scores,
          strengths: [],
          missing_points: [],
          mistakes: [],
          feedback: "",
        },
        q,
      ),
    );
  await assert.rejects(grade({}, q, "Ответ"));
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [{ content: { parts: [{ text: "broken" }] } }],
    }),
  );
  await assert.rejects(grade({ key: "test", enabled: true }, q, "Ответ"));
  mock.mock.mockImplementation(() => Promise.reject(Error("timeout")));
  await assert.rejects(
    grade({ key: "test", enabled: true }, q, "Ответ"),
    /timeout/,
  );
});
import { sessionStore, ttl } from "../backend/sessions.js";
test("Разные сессии не делят ключ и кэш; истечение уничтожает ключ", () => {
  const store = sessionStore(),
    a = store.create("model", db, 0),
    b = store.create("model", db, 1);
  a.s.key = "unit-test-only";
  a.s.cache.set("id", 1);
  assert.notEqual(a.id, b.id);
  assert.equal(b.s.key, undefined);
  assert.equal(b.s.cache.size, 0);
  assert.equal(store.lookup(a.id, ttl - 1), a.s);
  assert.equal(store.lookup(a.id, ttl), undefined);
  assert.equal(a.s.key, undefined);
  assert.equal(a.s.cache.size, 0);
});
