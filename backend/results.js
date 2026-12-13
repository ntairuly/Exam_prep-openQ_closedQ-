import { check } from "./bank.js";
export function reference(q) {
  if (q.type === "MCQ") return { correct: q.keys, feedback: q.explanation };
  return {
    reference: q.reference,
    concepts: q.concepts,
    rubric: q.rubric,
    max_score: q.max,
    score: null,
  };
}
export function finalResult(q, entry) {
  const base = reference(q),
    skipped = !entry.answer || entry.status === "Пропущено";
  if (
    !skipped &&
    q.type === "MCQ" &&
    !q.options.some((o) => o.id === entry.answer)
  )
    throw Error("Неизвестный вариант ответа");
  const status =
    entry.status === "Не знал ответ"
      ? entry.status
      : skipped
        ? "Пропущено"
        : q.type === "OPEN"
          ? "Не проверено ИИ"
          : check(q, entry.answer)
            ? "Правильно"
            : "Неправильно";
  return { ...base, verdict: status };
}
