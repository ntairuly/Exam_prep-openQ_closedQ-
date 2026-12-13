import XLSX from "xlsx";
import { createHash } from "node:crypto";
const slots = [1, 2, 3, 4, 5];
const headers = {
  MCQ: [
    "id",
    "topic",
    "question",
    ...slots.map((i) => "option_" + i),
    ...slots.map((i) => "option_" + i + "_id"),
    "correct_option_ids",
    "explanation",
    "verification_status",
    "source_variants",
  ],
  OPEN: "id topic case_id case_context question reference_answer grading_rubric key_concepts max_score verification_status source_variants".split(
    " ",
  ),
  CASES: "case_id title topic case_context question_ids source_variants".split(
    " ",
  ),
  VARIANTS:
    "variant original_question_number question_type question_id case_id original_question original_options original_correct_option_ids".split(
      " ",
    ),
  REVIEW:
    "question_id source_variant issue_type source_answer verified_answer explanation reference".split(
      " ",
    ),
  SUMMARY: ["metric", "value"],
};
export async function loadBank(buffer) {
  const book = XLSX.read(buffer, { type: "buffer" });
  const questions = new Map(),
    cases = new Map(),
    variants = new Map(),
    summary = new Map(),
    links = [];
  for (const [name, fields] of Object.entries(headers)) {
    const sheet = book.Sheets[name];
    if (!sheet) throw Error("Нет листа " + name);
    const bounds = XLSX.utils.decode_range(sheet["!ref"] || "A1");
    if (bounds.e.r > 30000 || bounds.e.c > 150)
      throw Error(name + ": слишком большая область данных");
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
    });
    if (!rows.length) throw Error(name + "!A1: отсутствуют заголовки");
    const cols = new Map(rows[0]?.map((c, i) => [c, i]));
    for (const f of fields)
      if (!cols.has(f)) throw Error(name + "!1: нет " + f);
    rows.slice(1).forEach((row, index) => {
      const n = index + 2;
      if (row.every((c) => c === "")) return;
      const r = Object.fromEntries(
        fields.map((f) => [f, String(row[cols.get(f)] ?? "")]),
      );
      const fail = (f) => {
        throw Error(
          name +
            "!" +
            XLSX.utils.encode_cell({ r: n - 1, c: cols.get(f) }) +
            ": неверное значение " +
            f,
        );
      };
      const array = (f) => {
        try {
          const a = JSON.parse(r[f]);
          if (Array.isArray(a)) return a;
        } catch {}
        fail(f);
      };
      const need = (f) => {
        if (!r[f].trim()) fail(f);
        return r[f];
      };
      const closed = (options, keys, f) => {
        if (
          options.length < 2 || options.length > slots.length ||
          new Set(options.map((o) => o?.id)).size !== options.length ||
          options.some(
            (o) =>
              typeof o?.id !== "string" ||
              typeof o?.text !== "string" ||
              !o.id ||
              !o.text,
          ) ||
          !keys.length ||
          keys.some((k) => !options.some((o) => o.id === k))
        )
          fail(f);
        return { options, keys };
      };
      if (name === "MCQ" || name === "OPEN") {
        const id = need("id");
        if (id.startsWith("v:")) fail("id");
        if (questions.has(id)) fail("id");
        const q = {
          id,
          uid: id,
          type: name,
          topic: need("topic"),
          question: need("question"),
          sources: array("source_variants"),
          case_id: r.case_id || "",
          context: r.case_context || "",
        };
        if (q.sources.some((v) => !Number.isSafeInteger(v) || v < 1))
          fail("source_variants");
        if (q.case_id)
          links.push({
            id: q.case_id,
            at:
              name +
              "!" +
              XLSX.utils.encode_cell({ r: n - 1, c: cols.get("case_id") }),
          });
        if (name === "MCQ")
          Object.assign(
            q,
            closed(
              slots.filter((i) => r["option_" + i] || r["option_" + i + "_id"]).map((i) => ({
                id: need("option_" + i + "_id"),
                text: need("option_" + i),
              })),
              array("correct_option_ids"),
              "correct_option_ids",
            ),
            { explanation: r.explanation },
          );
        else {
          const rubric = array("grading_rubric"),
            max = Number(r.max_score);
          if (
            !rubric.length ||
            rubric.some(
              (c) =>
                typeof c?.criterion !== "string" ||
                !c.criterion ||
                !Number.isInteger(c.points) ||
                c.points < 0,
            ) ||
            rubric.reduce((s, c) => s + c.points, 0) !== max ||
            max <= 0
          )
            fail("grading_rubric");
          Object.assign(q, {
            reference: need("reference_answer"),
            rubric,
            max,
            concepts: r.key_concepts,
          });
        }
        questions.set(id, q);
      } else if (name === "CASES") {
        array("source_variants");
        const ids = array("question_ids");
        if (
          !ids.length ||
          new Set(ids).size !== ids.length ||
          ids.some((id) => questions.get(id)?.type !== "OPEN")
        )
          fail("question_ids");
        if (cases.has(r.case_id)) fail("case_id");
        cases.set(need("case_id"), {
          id: r.case_id,
          title: need("title"),
          topic: r.topic,
          context: r.case_context,
          ids,
        });
      } else if (name === "VARIANTS") {
        const base = questions.get(r.question_id);
        if (!base || base.uid !== base.id || base.type !== r.question_type)
          fail("question_id");
        if (r.case_id && !cases.has(r.case_id)) fail("case_id");
        const v = need("variant"),
          uid = "v:" + v + ":" + n;
        const q = {
          ...base,
          uid,
          number: need("original_question_number"),
          question: need("original_question"),
          case_id: r.case_id,
          context: cases.get(r.case_id)?.context || "",
          sources: [Number(v)],
        };
        if (q.type === "MCQ")
          Object.assign(
            q,
            closed(
              array("original_options"),
              array("original_correct_option_ids"),
              "original_correct_option_ids",
            ),
          );
        questions.set(uid, q);
        if (!variants.has(v)) variants.set(v, []);
        variants.get(v).push(uid);
      } else if (name === "SUMMARY") {
        summary.set(r.metric, r.value);
      } else if (name === "REVIEW" && !questions.has(r.question_id)) {
        fail("question_id");
      }
    });
  }
  for (const link of links)
    if (!cases.has(link.id))
      throw Error(link.at + ": неизвестный кейс " + link.id);
  const counts = {
    "Уникальные закрытые вопросы": 0,
    "Уникальные открытые задания": 0,
    "Исходные закрытые вопросы": 0,
    "Исходные открытые задания": 0,
    "Уникальные кейсы": cases.size,
    Варианты: variants.size,
  };
  for (const q of questions.values()) {
    const unique = q.id === q.uid;
    const key =
      q.type === "MCQ"
        ? unique
          ? "Уникальные закрытые вопросы"
          : "Исходные закрытые вопросы"
        : unique
          ? "Уникальные открытые задания"
          : "Исходные открытые задания";
    counts[key]++;
  }
  for (const [metric, value] of Object.entries(counts))
    if (summary.has(metric) && Number(summary.get(metric)) !== value)
      throw Error(
        "SUMMARY: " +
          metric +
          " не совпадает с фактическим количеством " +
          value,
      );

  return {
    questions,
    cases,
    variants,
    version: createHash("sha256").update(buffer).digest("hex"),
  };
}
export { shuffle } from "../shared/shuffle.ts";
export function check(q, id) {
  return q.keys.includes(id);
}
export function publicQuestion(q) {
  const { keys, reference, rubric, explanation, concepts, ...safe } = q;
  return safe;
}
