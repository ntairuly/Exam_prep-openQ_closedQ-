import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  Attempt,
  Catalog,
  Entry,
  Meta,
  Question,
  Result,
  Saved,
  Settings,
} from "../shared/types";
import { shuffle as shuffled } from "../shared/shuffle";
import {metrics,feedback} from "./feedback";
import "./style.css";
const modes = [
  "Закрытые вопросы",
  "Открытые вопросы",
  "Смешанный тест",
  "Практические кейсы",
  "Экзаменационные варианты",
  "Работа над ошибками",
  "Изучение ответов",
  "Статистика",
];
const descriptions = [
  "Выбор официального ответа",
  "Развёрнутый ответ по критериям",
  "Оба типа заданий",
  "Ситуации и расчёты",
  "Оригинальные билеты",
  "Повтор трудных заданий",
  "Карточки с эталонами",
  "Динамика подготовки",
];
const icons = ["◉", "✎", "⇄", "▤", "▦", "↺", "▣", "▥"];
const empty = (): Saved => ({ history: [], star: [], repeat: [], dark: false });
let dbVersion = "";
async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(
    "/api/" + path,
    body === undefined
      ? { headers: { "x-exam-db": dbVersion }, signal }
      : {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-exam": "1",
            "x-exam-db": dbVersion,
          },
          body: JSON.stringify(body),
        },
  );
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    throw Error(err.error || "Ошибка запроса: " + r.status);
  }
  return r.json();
}
function App({ db, initial }: { db: Catalog; initial: Settings }) {
  const storage = "logistics:v1:" + db.version;
  const [saved, save] = useState<Saved>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storage) || "null");
      if (
        !stored ||
        !Array.isArray(stored.history) ||
        !Array.isArray(stored.star) ||
        !Array.isArray(stored.repeat)
      )
        return empty();
      const valid = (v: Attempt) =>
        v &&
        Array.isArray(v.ids) &&
        v.ids.length &&
        v.entries &&
        Number.isInteger(v.pos) &&
        v.pos >= 0 &&
        v.pos < v.ids.length;
      return {
        ...empty(),
        ...stored,
        history: stored.history.filter(valid).slice(-100),
        active: valid(stored.active) ? stored.active : undefined,
      };
    } catch {
      return empty();
    }
  });
  const [reviewLast, lastOnly] = useState(false);
  const [page, go] = useState("home"),
    [mode, setMode] = useState(0),
    [settings, setSettings] = useState(initial),
    [err, setError] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [key, setKey] = useState(""),
    [visible, setVisible] = useState(false),
    [q, setQuestion] = useState<Question>(),
    [topic, setTopic] = useState(""),
    [variant, setVariant] = useState(""),
    [kind, setKind] = useState(""),
    [filter, setFilter] = useState(""),
    [caseId, setCaseId] = useState(""),
    [count, setCount] = useState(10),
    [ratio, setRatio] = useState(75),
    [exam, setExam] = useState(false),
    [original, setOriginal] = useState(false),
    [mins, setMinutes] = useState(0),
    [search, setSearch] = useState(""),
    [matches, setMatches] = useState<string[] | null>(null),
    [clock, setClock] = useState(Date.now());
  const a = saved.active,
    uid = a?.ids[a.pos],
    entry = a && uid ? a.entries[uid] || {} : {},
    study = a?.mode === modes[6];
  const base = useMemo(()=>db.questions.filter((x) => x.id === x.uid),[db]),
    meta = useMemo(()=>new Map(db.questions.map((x) => [x.uid, x])),[db]);
 const queueGeneration=useRef(0);useEffect(()=>()=>{queueGeneration.current++},[page,a?.id]);
  const history = [
    ...saved.history,
    ...(a && !saved.history.some((h) => h.id === a.id) ? [a] : []),
  ].filter((h) => h.mode !== modes[6]);
  const records = history
    .flatMap((h) => Object.entries(h.entries).map(([id, e]) => ({ id, e })))
    .filter((x) => x.e.status || x.e.result);
  const learned = new Set(
    records
      .filter((x) => x.e.status !== "Пропущено")
      .map((x) => meta.get(x.id)?.id),
  );
  const latest = new Map(records.map((x) => [x.id, x.e]));
  const wrong = (e: Entry) =>
    [
      "Неправильно",
      "Частично правильно",
      "Не проверено ИИ",
      "Не знал ответ",
      "Пропущено",
    ].includes(e.status || "");
  const repeats = new Set([
    ...saved.repeat,
    ...[...latest]
      .filter(([id, e]) => wrong(e) && !saved.dismissed?.includes(id))
      .map(([id]) => id),
  ]);
  const latestSaved = useRef(saved);
  latestSaved.current = saved;
  useEffect(() => {
    const persist = () => {
      try {
        localStorage.setItem(storage, JSON.stringify(latestSaved.current));
      } catch {
        setError("Браузер не смог сохранить прогресс");
      }
    };
    const timer = setTimeout(persist, 160);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", persist);
    };
  }, [saved, storage]);
  useEffect(() => {
    document.documentElement.dataset.theme = saved.dark ? "dark" : "light";
  }, [saved.dark]);
  useEffect(() => {
    if (!a?.deadline || a.end) return;
    const i = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(i);
  }, [a?.deadline, a?.end]);
  useEffect(() => {
    if (a?.deadline && !a.end && clock >= a.deadline) finish();
  }, [clock, a?.deadline]);
  useEffect(() => {
    if (!uid || page !== "quiz") return;
    let live = true;
    setQuestion(undefined);
    const controller=new AbortController();
    api<Question>("question?uid=" + encodeURIComponent(uid),undefined,controller.signal)
      .then((v) => {
        if (!live) return;
        setQuestion(v);
        if (v.options && !a?.entries[uid]?.order)
          patch(
            {
              order: (a?.original ? v.options : shuffled(v.options)).map(
                (o) => o.id,
              ),
            },
            uid,
          );
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false; controller.abort();
    };
  }, [uid, page, a?.id]);
  useEffect(() => {
    if (!search.trim()) {
      setMatches(null);
      return;
    }
    let live = true;
    const timer = setTimeout(
      () =>
        api<string[]>("search?q=" + encodeURIComponent(search))
          .then((ids) => live && setMatches(ids))
          .catch((e) => live && setError(e.message)),
      220,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search]);
  function modify(fn: (v: Attempt) => Attempt) {
    save((s) => (s.active ? { ...s, active: fn(s.active) } : s));
  }
  function patch(changes: Entry, id = uid) {
    if (id)
      save((s) => {
        const v = s.active;
        if (!v || v.id !== a?.id) return s;
        return {
          ...s,
          dismissed: changes.status
            ? (s.dismissed || []).filter((k) => k !== id)
            : s.dismissed,
          active: {
            ...v,
            entries: { ...v.entries, [id]: { ...v.entries[id], ...changes } },
          },
        };
      });
  }
  function move(pos: number) {
    if (a && pos >= 0 && pos < a.ids.length) modify((v) => ({ ...v, pos }));
  }
  function toggle(k: "star" | "repeat", id: string) {
    save((s) => ({
      ...s,
      [k]: s[k].includes(id) ? s[k].filter((i) => i !== id) : [...s[k], id],
    }));
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function finish() {
    if (!a) return;
    modify((v) => ({ ...v, end: v.end || Date.now() }));
    go("results");
  }
  function start(
    ids: string[],
    asExam = exam,
    keep = original,
    title = modes[mode],
  ) {
    if (!ids.length) return;
    const fresh: Attempt = {
      id: crypto.randomUUID(),
      mode: title,
      ids,
      pos: 0,
      entries: {},
      exam: title !== modes[6] && asExam,
      original: keep,
      start: Date.now(),
      deadline:
        title !== modes[6] && mins > 0 ? Date.now() + mins * 60000 : undefined,
    };
    save((s) => ({
      ...s,
      history: s.active ? [...s.history, s.active].slice(-100) : s.history,
      active: fresh,
    }));
    go("quiz");
    setError("");
  }
  function menu(i: number) {
    lastOnly(false);
    setMode(i);
    const f = saved.config?.[i];
    setTopic(f?.topic || "");
    setVariant(f?.variant || "");
    setKind(f?.kind || "");
    setFilter(f?.filter || "");
    setCaseId(f?.caseId || "");
    setCount(f?.count ?? 10);
    setRatio(f?.ratio ?? 75);
    setExam(f?.exam ?? false);
    setOriginal(f?.original ?? false);
    setMinutes(f?.mins ?? 0);
    setSearch("");
    setMatches(null);
    go(i === 7 ? "stats" : "setup");
  }
  useEffect(() => {
    if (page === "setup")
      save((s) => ({
        ...s,
        config: {
          ...s.config,
          [mode]: {
            topic,
            variant,
            kind,
            filter,
            caseId,
            count,
            ratio,
            exam,
            original,
            mins,
          },
        },
      }));
  }, [
    page,
    mode,
    topic,
    variant,
    kind,
    filter,
    caseId,
    count,
    ratio,
    exam,
    original,
    mins,
  ]);
  const topics = [...new Set(base.map((q) => q.topic))];
  let pool = (
    mode === 5
      ? [...repeats].map((id) => meta.get(id)).filter((v): v is Meta => !!v)
      : base
  ).filter(
    (v) =>
      (mode !== 0 || v.type === "MCQ") &&
      (mode !== 1 || v.type === "OPEN") &&
      (!topic || v.topic === topic) &&
      (!variant || mode === 4 || v.sources.includes(+variant)) &&
      (!kind ||
        kind === v.type ||
        (kind === "case"
          ? !!v.case_id
          : kind === "theory" && v.type === "OPEN" && !v.case_id)) &&
      (!matches || matches.includes(v.uid)),
  );
  if (mode === 6 && variant)
    pool = (db.variants[variant] || [])
      .map((id) => meta.get(id)!)
      .filter(
        (v) =>
          (!topic || v.topic === topic) &&
          (!matches || matches.includes(v.uid)) &&
          (!kind ||
            kind === v.type ||
            (kind === "case"
              ? !!v.case_id
              : kind === "theory" && v.type === "OPEN" && !v.case_id)),
      );
  if (mode === 5 && reviewLast) {
    const last = history.at(-1);
    pool = pool.filter((v) => last?.ids.includes(v.uid));
  }
  pool = pool.filter(
    (v) =>
      !filter ||
      (filter === "Избранное"
        ? saved.star.includes(v.uid)
        : filter === "Не изученные"
          ? !learned.has(v.id)
          : latest.get(v.uid)?.status === filter),
  );
  const availableCases = db.cases.filter((c) => !topic || c.topic === topic);
  if (mode === 3) {
    const ids = new Set(
      availableCases
        .filter(
          (c) =>
            !caseId ||
            caseId === "random" ||
            caseId === "several" ||
            c.id === caseId,
        )
        .flatMap((c) => c.ids),
    );
    pool = pool.filter((q) => ids.has(q.id));
  }
  if (mode === 5) {
    const seen = new Set<string>();
    pool = pool.filter((v) => {
      if (seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    });
  }
  const amount = Math.min(count || pool.length, pool.length);
  const mc = pool.filter((v) => v.type === "MCQ"),
    op = pool.filter((v) => v.type === "OPEN");
  const numMC = Math.max(
    amount - op.length,
    Math.min(mc.length, Math.round((amount * ratio) / 100)),
  );
  function variantStats(v: string) {
    const ids = db.variants[v],
      runs = history.filter((h) => h.mode === modes[4] && h.ids[0] === ids[0]),
      finished = runs.filter((h) => h.end);
    const closed = ids.filter((id) => meta.get(id)?.type === "MCQ").length;
    const scores = finished.map(
      (h) =>
        ids.filter(
          (id) =>
            meta.get(id)?.type === "MCQ" &&
            h.entries[id]?.status === "Правильно",
        ).length,
    );
    return (
      <div>
        <strong>Вариант {v}</strong>
        <small>
          {closed} закрытых · {ids.length - closed} открытых
          {ids.some((id) => meta.get(id)?.case_id) ? " · Есть кейс" : ""}
        </small>
        <small>
          {finished.length
            ? "Завершён · последний " +
              scores.at(-1) +
              " / " +
              closed +
              " · лучший " +
              Math.max(...scores) +
              " / " +
              closed
            : runs.length
              ? "Начат"
              : "Не пройден"}
        </small>
      </div>
    );
  }
  function launch() {
    if (mode === 4) {
      const v = variant || shuffled(Object.keys(db.variants))[0];
      start(db.variants[v], exam, original);
      return;
    }
    if (mode === 3) {
      let cases = shuffled(availableCases);
      if (caseId === "random") cases = cases.slice(0, 1);
      else if (caseId === "several")
        cases = cases.slice(0, Math.min(cases.length, Math.max(1, count)));
      else if (caseId) cases = cases.filter((c) => c.id === caseId);
      start([...new Set(cases.flatMap((c) => c.ids))], exam, false);
      return;
    }
    const pick =
      mode === 2
        ? shuffled([
            ...shuffled(mc).slice(0, numMC),
            ...shuffled(op).slice(0, amount - numMC),
          ])
        : shuffled(pool).slice(0, amount);
    start(
      pick.map((q) => q.uid),
      exam,
      false,
    );
  }
  async function result(id: string, answer: string, action: string) {
    return api<Result>("result", { uid: id, answer, attempt: a!.id, action });
  }
  async function submit(answer: string, action = "check", status?: string) {
    if (!uid || !a) return;
    if (a.exam && !a.end) {
      patch({ answer, status: status || "Сохранено" });
      return;
    }
    await run(async () => {
      const r = await result(uid, answer, action);
      patch({ answer, result: r, status: status || r.verdict });
      if (q?.type === "OPEN" && action !== "reference")
        setSettings(await api<Settings>("settings"));
    });
  }
  async function reviewAll(ai: boolean) {
 const generation=queueGeneration.current;
    if (!a) return;
    await run(async () => {
      if (!ai) {
        const ids = a.ids.filter((id) => !a.entries[id]?.result);
        for (let offset = 0; offset < ids.length; offset += 80) {
          const rows = ids.slice(offset, offset + 80).map((uid) => {
            const e = a.entries[uid] || {};
            return {
              uid,
              status: e.status,
              answer:
                meta.get(uid)?.type === "MCQ"
                  ? e.answer || ""
                  : e.answer?.trim()
                    ? "введён"
                    : "",
            };
          });
          const results = await api<Record<string, Result>>("finish", { rows });
          modify((v) => {
            if (v.id !== a.id) return v;
            const entries = { ...v.entries };
            for (const [uid, result] of Object.entries(results))
              entries[uid] = {
                ...entries[uid],
                result,
                status: result.verdict,
              };
            return { ...v, entries };
          });
        }
        return;
      }
      for (const id of a.ids) {
        if(generation!==queueGeneration.current)break;
        const e = a.entries[id] || {},
          open = meta.get(id)?.type === "OPEN";
        if (
          e.result &&
          !(
            ai &&
            open &&
            e.answer &&
            e.status === "Не проверено ИИ" &&
            e.result.score == null
          )
        )
          continue;
        const action =
          !e.answer || e.status === "Пропущено" || (open && !ai)
            ? "reference"
            : e.result
              ? "retry"
              : "check";
        const r = await result(id, e.answer || "", action);
        patch(
          {
            result: r,
            status:
              action === "reference"
                ? e.status === "Сохранено"
                  ? "Не проверено ИИ"
                  : e.status || "Пропущено"
                : r.verdict,
          },
          id,
        );
        if (ai && r.verdict === "Не проверено ИИ") break;
      }
      setSettings(await api<Settings>("settings"));
    });
  }
  useEffect(() => {
    if (
      !busy &&
      page === "results" &&
      a?.end &&
      a.ids.some((id) => !a.entries[id]?.result)
    )
      void reviewAll(false);
  }, [page, a?.end]);
  function select(
    label: string,
    value: string,
    on: (v: string) => void,
    opts: [string, string][],
  ) {
    return (
      <label>
        {label}
        <select
          aria-label={label}
          value={value}
          onChange={(e) => on(e.target.value)}
        >
          {opts.map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const values = (items: string[]): [string, string][] =>
    items.map((v) => [v, v]);
  const bank = db.banks.find((item) => item.selected)!;
  const current = q?.uid === uid ? q : undefined;
  return (
    <>
      <header>
        <button
          aria-label="Настройки"
          onClick={() => go(page === "settings" ? "home" : "settings")}
        >
          ⚙
        </button>
        <button className="brand" onClick={() => go("home")}>
          Главное меню
        </button>
        <small
          className={
            "indicator " +
            (!settings.hasKey || !settings.enabled
              ? "off"
              : settings.state === "Подключено"
                ? "on"
                : settings.state.includes("Ошибка")
                  ? "error"
                  : "pending")
          }
        >
          {busy && page === "settings" ? "Проверка…" : settings.state} ·{" "}
          {settings.calls}
        </small>
      </header>
      <main>
        {err && (
          <aside role="alert">
            {err} <button onClick={() => setError("")}>Закрыть</button>
          </aside>
        )}
        {page === "home" && (
          <>
            <section className="study-overview">
              <label className="bank-picker">Выберите тест
                <select value={bank.id} disabled={busy} onChange={(event) => {
                  const id = event.target.value;
                  run(async () => {
                    await api("bank", { id });
                    location.reload();
                  });
                }}>
                  {db.banks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>
              </label>
              <h1>{bank.id === "logistics" ? "Планирование и контроллинг в логистике" : bank.title}</h1>
            <div className="summary">
              {base.length} вопросов ·{" "}
              {base.filter((q) => q.type === "MCQ").length} закрытых ·{" "}
              {base.filter((q) => q.type === "OPEN").length} открытых ·{" "}
              {db.cases.length} кейсов · {Object.keys(db.variants).length}{" "}
              вариантов
            </div>
            <p>
              Изучено {learned.size} из {base.length} · Для повторения:{" "}
              {repeats.size}
            </p>
            <progress aria-label="Изучено вопросов" value={learned.size} max={base.length} />
            {a && (
              <button
                className="primary"
                onClick={() => go(a.end ? "results" : "quiz")}
              >
                {a.end
                  ? "Последний результат"
                  : "Продолжить незавершённый тест"}
              </button>
            )}
            </section>
            <h2>Режим подготовки</h2>
            <div className="grid">
              {modes.map((m, i) => (
                (i !== 3 || db.cases.length > 0) && <button className="tile" key={m} onClick={() => menu(i)}>
                  <i>{icons[i]}</i>
                  <strong>{m}</strong>
                  <small>{descriptions[i]}</small>
                </button>
              ))}
            </div>
            {metrics(meta, records)}
          </>
        )}
        {page === "setup" && (
          <>
            <h1>{modes[mode]}</h1>
            <section>
              <div className="fields">
                {mode !== 4 &&
                  select("Тема", topic, setTopic, [
                    ["", "Все темы"],
                    ...values(topics),
                  ])}
                {mode !== 3 &&
                  select("Исходный вариант", variant, setVariant, [
                    ["", mode === 4 ? "Случайный вариант" : "Все варианты"],
                    ...values(Object.keys(db.variants)),
                  ])}
                {mode === 3 &&
                  select("Кейс", caseId, setCaseId, [
                    ["", "Все кейсы"],
                    ["random", "Случайный кейс"],
                    ["several", "Несколько случайных"],
                    ...availableCases.map(
                      (c) => [c.id, c.title] as [string, string],
                    ),
                  ])}
                {![3, 4].includes(mode) && (
                  <>
                    {mode !== 0 &&
                      select("Тип задания", kind, setKind, [
                        ["", "Все"],
                        ...(mode === 1
                          ? []
                          : ([
                              ["MCQ", "Закрытые"],
                              ["OPEN", "Открытые"],
                            ] as [string, string][])),
                        ["theory", "Без кейса"],
                        ["case", "Задания кейсов"],
                      ])}
                    {select("Отбор", filter, setFilter, [
                      ["", "Без ограничений"],
                      ...values([
                        "Избранное",
                        "Не изученные",
                        "Неправильно",
                        "Не знал ответ",
                        "Пропущено",
                        "Частично правильно",
                        "Не проверено ИИ",
                      ]),
                    ])}
                  </>
                )}
                {((mode !== 3 && mode !== 4) ||
                  (mode === 3 && caseId === "several")) && (
                  <label>
                    Количество (0 — все)
                    <input
                      type="number"
                      list="sizes"
                      min="0"
                      value={count}
                      onChange={(e) =>
                        setCount(Math.max(0, Math.floor(+e.target.value)))
                      }
                    />
                    <datalist id="sizes">
                      {[0, 10, 25, 50, 100, 150, 200]
                        .filter((n) => n <= pool.length)
                        .map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                    </datalist>
                  </label>
                )}
                {mode === 2 && (
                  <label>
                    Доля закрытых, %
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={ratio}
                      onChange={(e) =>
                        setRatio(Math.max(0, Math.min(100, +e.target.value)))
                      }
                    />
                  </label>
                )}
                {mode === 6 ? (
                  <label>
                    Поиск по вопросам и ответам
                    <input value={search} onChange={(e) => setSearch(e.target.value)} />
                  </label>
                ) : (
                  <>
                    {select(
                      "Обратная связь",
                      exam ? "exam" : "learn",
                      (v) => setExam(v === "exam"),
                      [
                        ["learn", "Обучение"],
                        ["exam", "Экзамен"],
                      ],
                    )}
                    <label>
                      Таймер, минут (0 — выкл.)
                      <input
                        type="number"
                        min="0"
                        value={mins}
                        onChange={(e) => setMinutes(Math.max(0, +e.target.value))}
                      />
                    </label>
                  </>
                )}
              </div>
              {mode === 4 && (
                <label>
                  <input
                    type="checkbox"
                    checked={original}
                    onChange={(e) => setOriginal(e.target.checked)}
                  />{" "}
                  Сохранить оригинальный порядок вариантов ответа
                </label>
              )}
              {mode !== 4 && (
                <p>
                  Доступно: {pool.length}
                  {mode === 2 &&
                    " · В тесте: " +
                      numMC +
                      " закрытых и " +
                      (amount - numMC) +
                      " открытых"}
                  {count > pool.length &&
                    " · Будут использованы только доступные задания."}
                </p>
              )}
              {mode === 5 && (
                <label>
                  <input
                    type="checkbox"
                    checked={reviewLast}
                    onChange={(e) => lastOnly(e.target.checked)}
                  />{" "}
                  Только из последнего теста
                </label>
              )}
              <button
                className="primary"
                disabled={mode !== 4 && !pool.length}
                onClick={launch}
              >
                Начать
              </button>
              {mode === 4 && (
                <>
                  <button
                    onClick={() =>
                      start(
                        db.variants[shuffled(Object.keys(db.variants))[0]],
                        exam,
                        original,
                      )
                    }
                  >
                    Случайный вариант
                  </button>
                  <div className="grid">
                    {Object.keys(db.variants).map((v) => (
                      <button
                        key={v}
                        className="tile"
                        onClick={() => start(db.variants[v], exam, original)}
                      >
                        {variantStats(v)}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>
          </>
        )}
        {page === "quiz" && a && (
          <>
            <p>
              {a.mode} · {a.pos + 1} из {a.ids.length}
              {a.deadline && !a.end
                ? " · Осталось " +
                  Math.max(0, Math.ceil((a.deadline - clock) / 60000)) +
                  " мин"
                : ""}
            </p>
            <progress value={a.pos + 1} max={a.ids.length} />
            {current && (
              <section>
                <small>{current.topic}</small>
                <button className="star" onClick={() => toggle("star", uid!)}>
                  {saved.star.includes(uid!)
                    ? "★ В избранном"
                    : "☆ В избранное"}
                </button>
                {current.context && (
                  <details open>
                    <summary>
                      {db.cases.find((c) => c.id === current.case_id)?.title ||
                        "Условие кейса"}
                    </summary>
                    <p>{current.context}</p>
                  </details>
                )}
                <h2>
                  {current.number && current.number + ". "}
                  {current.question}
                </h2>
                {current.options
                  ? current.options
                      .slice()
                      .sort(
                        (x, y) =>
                          (entry.order || []).indexOf(x.id) -
                          (entry.order || []).indexOf(y.id),
                      )
                      .map((o) => (
                        <button
                          key={o.id}
                          className={
                            "option " +
                            (entry.result?.correct?.includes(o.id)
                              ? "good"
                              : entry.answer === o.id
                                ? entry.result
                                  ? "bad"
                                  : "selected"
                                : "")
                          }
                          disabled={
                            busy ||
                            study ||
                            !!entry.result ||
                            ["Сохранено", "Не знал ответ"].includes(
                              entry.status || "",
                            ) ||
                            !!a.end
                          }
                          onClick={() => submit(o.id)}
                        >
                          {o.text}
                        </button>
                      ))
                  : !study && (
                      <>
                        <textarea
                          aria-label="Ваш ответ"
                          maxLength={12000}
                          disabled={
                            !!entry.result ||
                            !!a.end ||
                            ["Сохранено", "Не знал ответ"].includes(
                              entry.status || "",
                            ) ||
                            busy
                          }
                          value={entry.answer || ""}
                          onChange={(e) => patch({ answer: e.target.value })}
                        />
                        <small>{entry.answer?.length || 0} / 12000</small>
                      </>
                    )}
                {entry.result &&
                  feedback({
                    ...entry.result,
                    verdict: entry.status || entry.result.verdict,
                  })}
                {entry.result && current.options && (
                  <p>
                    Ваш ответ:{" "}
                    {current.options.find((o) => o.id === entry.answer)?.text ||
                      "Не выбран"}
                  </p>
                )}
                {study && (
                  <small>Исходные варианты: {current.sources.join(", ")}</small>
                )}
                {current.case_id && (
                  <small>
                    Задание кейса{" "}
                    {
                      a.ids
                        .slice(0, a.pos + 1)
                        .filter((k) => meta.get(k)?.case_id === current.case_id)
                        .length
                    }{" "}
                    из{" "}
                    {
                      a.ids.filter(
                        (k) => meta.get(k)?.case_id === current.case_id,
                      ).length
                    }
                  </small>
                )}
                {!study && (
                  <button
                    onClick={() =>
                      save((s) =>
                        repeats.has(uid!)
                          ? {
                              ...s,
                              repeat: s.repeat.filter((k) => k !== uid),
                              dismissed: [...(s.dismissed || []), uid!],
                            }
                          : { ...s, repeat: [...s.repeat, uid!] },
                      )
                    }
                  >
                    {repeats.has(uid!)
                      ? "Убрать из повторения"
                      : "Оставить для повторения"}
                  </button>
                )}
                {entry.result?.reference && !study && (
                  <div>
                    {select(
                      "Самооценка",
                      entry.self || "",
                      (v) => patch({ self: v }),
                      [
                        ["", "Не выбрана"],
                        ...values(["Знал", "Знал частично", "Не знал"]),
                      ],
                    )}
                  </div>
                )}
                <nav>
                  {study ? (
                    <>
                      <button onClick={() => submit("", "reference")}>
                        Показать ответ
                      </button>
                      <button
                        onClick={() => {
                          save((s) => ({
                            ...s,
                            repeat: s.repeat.filter((k) => k !== uid),
                            dismissed: [
                              ...new Set([...(s.dismissed || []), uid!]),
                            ],
                          }));
                          move(a.pos + 1);
                        }}
                      >
                        Знаю
                      </button>
                      <button
                        onClick={() => {
                          if (!saved.repeat.includes(uid!))
                            toggle("repeat", uid!);
                          move(a.pos + 1);
                        }}
                      >
                        Нужно повторить
                      </button>
                    </>
                  ) : (
                    !current.options &&
                    !entry.result &&
                    !["Сохранено", "Не знал ответ"].includes(
                      entry.status || "",
                    ) &&
                    !a.end && (
                      <>
                        <button
                          className="primary"
                          disabled={busy || !entry.answer?.trim()}
                          onClick={() => submit(entry.answer!)}
                        >
                          {busy
                            ? "ИИ проверяет ваш ответ…"
                            : a.exam
                              ? "Сохранить ответ"
                              : "Проверить ответ"}
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            submit("", "reference", "Не знал ответ")
                          }
                        >
                          Не знаю ответ
                        </button>
                      </>
                    )
                  )}
                  {entry.status === "Не проверено ИИ" && entry.answer && (
                    <button
                      disabled={busy}
                      onClick={() => submit(entry.answer!, "retry")}
                    >
                      Повторить проверку
                    </button>
                  )}
                  {!study &&
                    !entry.result &&
                    !a.end &&
                    !["Сохранено", "Не знал ответ"].includes(
                      entry.status || "",
                    ) && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          patch({ status: "Пропущено" });
                          move(a.pos + 1);
                        }}
                      >
                        Пропустить
                      </button>
                    )}
                </nav>
                {entry.status && !entry.result && <p>{entry.status}</p>}
              </section>
            )}
            <nav>
              <button
                disabled={busy || a.pos === 0}
                onClick={() => move(a.pos - 1)}
              >
                Назад
              </button>
              <button
                disabled={busy || a.pos === a.ids.length - 1}
                onClick={() => move(a.pos + 1)}
              >
                Следующий вопрос
              </button>
              <button disabled={busy} onClick={finish}>
                {a.end ? "К результатам" : "Завершить"}
              </button>
            </nav>
          </>
        )}
        {page === "results" && a && (
          <>
            <h1>Результаты</h1>
            <p>
              {a.ids.length} заданий · выполнено{" "}
              {
                Object.values(a.entries).filter(
                  (e) => e.status && e.status !== "Пропущено",
                ).length
              }{" "}
              · оценено ИИ{" "}
              {
                Object.values(a.entries).filter(
                  (e) => typeof e.result?.score === "number",
                ).length
              }{" "}
              · {Math.ceil(((a.end || Date.now()) - a.start) / 60000)} мин
            </p>
            {metrics(meta, Object.entries(a.entries).map(([id, e]) => ({ id, e })))}
            <nav>
              <button disabled={busy} onClick={() => reviewAll(true)}>
                Проверить оставшиеся открытые ответы
              </button>
              <button
                onClick={() =>
                  start(
                    a.mode === modes[4] ? a.ids : shuffled(a.ids),
                    a.exam,
                    false,
                    a.mode,
                  )
                }
              >
                Повторить тест
              </button>
              <button onClick={() => menu(2)}>Новый случайный тест</button>
              {["Неправильно", "Частично правильно", "Пропущено"].map(
                (status) => {
                  const subset = a.ids.filter(
                    (id) => a.entries[id]?.status === status,
                  );
                  return (
                    subset.length > 0 && (
                      <button
                        key={status}
                        onClick={() =>
                          start(shuffled(subset), false, false, modes[5])
                        }
                      >
                        Повторить: {status} ({subset.length})
                      </button>
                    )
                  );
                },
              )}
            </nav>
            <h2>По темам</h2>
            {[...new Set(a.ids.map((id) => meta.get(id)?.topic))].map((t) => (
              <div key={t}>
                {t} ·{" "}
                {
                  a.ids.filter(
                    (id) =>
                      meta.get(id)?.topic === t &&
                      a.entries[id]?.status === "Правильно",
                  ).length
                }{" "}
                верных из{" "}
                {a.ids.filter((id) => meta.get(id)?.topic === t).length}
              </div>
            ))}
            <h2>Разбор ответов</h2><button onClick={()=>{move(0);go("quiz")}}>Посмотреть все ответы</button>
            {a.ids.map((id, i) => (
              <button
                key={id}
                className="option"
                onClick={() => {
                  move(i);
                  go("quiz");
                }}
              >
                {i + 1}. {meta.get(id)?.topic} —{" "}
                {a.entries[id]?.status || "Пропущено"}{" "}
                {typeof a.entries[id]?.result?.score === "number" &&
                  " · " + a.entries[id].result?.score + " балл."}
              </button>
            ))}
          </>
        )}
        {page === "stats" && (
          <>
            <h1>Статистика</h1>
            <p>
              {learned.size} изучено · {base.length - learned.size} осталось ·{" "}
              {records.length} ответов · {history.filter((h) => h.end).length}{" "}
              завершённых тестов
            </p>
            {metrics(meta, records)}
            <p>
              Для повторения: {repeats.size} · Освоено{" "}
              {Math.round((100 * learned.size) / (base.length || 1))}% ·
              Запросов Gemini: {settings.calls}
            </p>
            <section>
              <h2>Открытые ответы</h2>
              {[
                "Правильно",
                "Частично правильно",
                "Неправильно",
                "Не проверено ИИ",
              ].map((status) => (
                <p key={status}>
                  {status}:{" "}
                  {
                    records.filter(
                      (x) =>
                        meta.get(x.id)?.type === "OPEN" &&
                        x.e.status === status,
                    ).length
                  }
                </p>
              ))}
              <h3>Самооценка</h3>
              {["Знал", "Знал частично", "Не знал"].map((k) => (
                <p key={k}>
                  {k}: {records.filter((x) => x.e.self === k).length}
                </p>
              ))}
            </section>
            <section>
              <h2>Последние результаты</h2>
              {history
                .filter((h) => h.end)
                .slice(-5)
                .reverse()
                .map((h) => (
                  <p key={h.id}>
                    {h.mode} · {new Date(h.start).toLocaleDateString("ru")} ·{" "}
                    {
                      Object.values(h.entries).filter(
                        (e) => e.status === "Правильно",
                      ).length
                    }{" "}
                    верных
                  </p>
                ))}
              <h3>Лучший результат закрытой части</h3>
              {history.some((h) => h.end)
                ? Math.max(
                    0,
                    ...history
                      .filter((h) => h.end)
                      .map((h) => {
                        const rows = Object.entries(h.entries).filter(
                          ([id, e]) =>
                            meta.get(id)?.type === "MCQ" &&
                            ["Правильно", "Неправильно"].includes(
                              e.status || "",
                            ),
                        );
                        return Math.round(
                          (100 *
                            rows.filter(([, e]) => e.status === "Правильно")
                              .length) /
                            (rows.length || 1),
                        );
                      }),
                  ) + "%"
                : "Нет завершённых тестов"}
            </section>
            <section>
              <h2>Освоение по темам и вариантам</h2>
              {[...topics, ...Object.keys(db.variants)].map((k) => {
                const list = base.filter(
                  (q) => q.topic === k || q.sources.includes(+k),
                );
                return (
                  <p key={k}>
                    {topics.includes(k) ? k : "Вариант " + k} ·{" "}
                    {list.filter((q) => learned.has(q.id)).length} /{" "}
                    {list.length}
                  </p>
                );
              })}
            </section>
          </>
        )}
        {page === "settings" && (
          <>
            <h1>Настройки</h1>
            <section>
              <h2>Gemini API</h2>
              <p>
                Ключ временно хранится в памяти доверенного сервера. После
                перезапуска введите его заново. Google может использовать данные
                бесплатного тарифа для улучшения продуктов. Не вводите
                конфиденциальные сведения.
              </p>
              <a href="https://aistudio.google.com/apikey">Получить ключ</a> ·{" "}
              <a href="https://aistudio.google.com/rate-limit">
                Лимиты проекта
              </a>
              <label>
                Новый API-ключ
                <input
                  type={visible ? "text" : "password"}
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <nav>
                <button onClick={() => setVisible(!visible)}>
                  {visible ? "Скрыть" : "Показать"}
                </button>
                <button
                  disabled={!key.trim() || busy}
                  onClick={() =>
                    run(async () => {
                      setSettings(await api("settings", { key: key.trim() }));
                      setKey("");
                      setVisible(false);
                    })
                  }
                >
                  Сохранить ключ
                </button>
                <button
                  disabled={busy || !settings.hasKey}
                  onClick={() =>
                    run(async () => {
                      setSettings(await api("settings", { key: "" }));
                      setKey("");
                    })
                  }
                >
                  Удалить ключ
                </button>
              </nav>
              {select(
                "Модель",
                settings.model,
                (model) => run(async () => setSettings(await api("settings", { model }))),
                values(settings.models),
              )}
              <label>
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  onChange={(e) =>
                    run(async () =>
                      setSettings(await api("settings", { enabled: e.target.checked })),
                    )
                  }
                />{" "}
                ИИ-проверка
              </label>
              <button
                disabled={busy || !settings.hasKey}
                onClick={() => run(async () => setSettings(await api("connect", {})))}
              >
                Проверить подключение
              </button>
              <p>
                {settings.state} · Отправлено запросов: {settings.calls}
              </p>
            </section>
            <section>
              <button
                onClick={() =>
                  menu(Math.max(0, modes.indexOf(a?.mode || modes[0])))
                }
              >
                Настройки тестирования
              </button>
              <button onClick={() => save((s) => ({ ...s, dark: !s.dark }))}>
                Сменить тему
              </button>
              <button
                onClick={() => {
                  if (confirm("Удалить прогресс и статистику этой базы?"))
                    save(empty());
                }}
              >
                Сбросить статистику
              </button>
              <label>
                Личная база XLSX, до 2 МБ
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file)
                      run(async () => {
                        if (file.size > 2097152)
                          throw Error("Файл больше 2 МБ");
                        const r = await fetch("/api/import", {
                          method: "POST",
                          headers: {
                            "x-exam": "1",
                            "Content-Type": "application/octet-stream",
                          },
                          body: file,
                        });
                        if (!r.ok) throw Error((await r.json()).error);
                        location.reload();
                      });
                  }}
                />
              </label>
            </section>
            {a && (
              <button onClick={() => go(a.end ? "results" : "quiz")}>
                Продолжить текущий тест
              </button>
            )}
          </>
        )}
        {page !== "home" && (
          <footer>
            <button onClick={() => go("home")}>← Главное меню</button>
          </footer>
        )}
      </main>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
api<Catalog>("catalog")
  .then(async (db) => {
    dbVersion = db.version;
    root.render(<App db={db} initial={await api("settings")} />);
  })
  .catch(() =>
    root.render(<p>Не удалось загрузить базу. Обновите страницу.</p>),
  );
