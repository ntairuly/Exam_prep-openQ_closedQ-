import React from "react";
import type {Entry,Meta,Result} from "../shared/types";
  export function metrics(meta: Map<string, Meta>, rows: { id: string; e: Entry }[]) {
    const closed = rows.filter(
        (x) =>
          meta.get(x.id)?.type === "MCQ" &&
          ["Правильно", "Неправильно"].includes(x.e.status || ""),
      ),
      good = closed.filter((x) => x.e.status === "Правильно").length,
      scores = rows
        .map((x) => x.e.result?.score)
        .filter((n): n is number => typeof n === "number");
    return (
      <div className="metrics">
        {[
          [
            closed.length
              ? Math.round((good / closed.length) * 100) + "%"
              : "—",
            "верных закрытых",
          ],
          [good, "верно"],
          [closed.length - good, "ошибок в тестах"],
          [
            scores.length
              ? (scores.reduce((x, y) => x + y, 0) / scores.length).toFixed(1)
              : "—",
            "средний балл ИИ",
          ],
          [
            rows.filter((x) => x.e.status === "Не проверено ИИ").length,
            "без оценки ИИ",
          ],
          [rows.filter((x) => x.e.status === "Пропущено").length, "пропущено"],
        ].map(([n, l]) => (
          <div key={l}>
            <strong>{n}</strong>
            {l}
          </div>
        ))}
      </div>
    );
  }
  export function feedback(r: Result) {
    return (
      <aside
        className={
          r.verdict === "Правильно"
            ? "good"
            : r.verdict === "Неправильно"
              ? "bad"
              : r.verdict === "Частично правильно"
                ? "partial"
                : ""
        }
      >
        <b>
          {r.verdict}
          {typeof r.score === "number" && " · " + r.score + " / " + r.max_score}
        </b>
        <p>{r.feedback}</p>
        {([['Что получилось',r.strengths],['Что добавить',r.missing_points],['Фактические ошибки',r.mistakes]] as const).map(([label,items])=>items?.length?<div key={label}><b>{label}</b><ul>{items.map((v,i)=><li key={i}>{v}</li>)}</ul></div>:null)}
        {r.reference && (
          <>
            <h3>Эталонный ответ</h3>
            <p>{r.reference}</p>
            <p>{r.concepts}</p>
            {r.rubric?.map((c, i) => (
              <div key={i}>
                {c.criterion} — {r.criterion_scores?.[i] ?? "макс."} /{" "}
                {c.points}
              </div>
            ))}
          </>
        )}
      </aside>
    );
  }
