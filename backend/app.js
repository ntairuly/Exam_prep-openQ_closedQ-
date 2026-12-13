import express from "express";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { loadBank, publicQuestion, check } from "./bank.js";
import { sessionStore, ttl } from "./sessions.js";
import { reference, finalResult } from "./results.js";
import { grade, models } from "./gemini.js";
const main = await loadBank(await readFile("questions.xlsx"));
const builtins = new Map([
  ["logistics", { title: "Логистика", db: main }],
  ["se", { title: "SE", db: await loadBank(await readFile("questions_SE.xlsx")) }],
]);
function banksFor(session) {
  const banks = new Map(builtins);
  if (session.imported) banks.set("custom", { title: "Личная база", db: session.imported });
  return banks;
}
const app = express(),
  server = createServer(app),
  sessions = sessionStore();
setInterval(() => sessions.purge(), 60000).unref();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
  });
  next();
});
app.get("/health", (req, res) => res.status(200).json({ status: "ok" }));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const proxyOrigin = process.env.CODESPACE_NAME
    ? "https://" +
      process.env.CODESPACE_NAME +
      "-3000." +
      (process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || "app.github.dev")
    : null;
  const origin = req.headers.origin;
  if (
    req.method !== "GET" &&
    (!origin ||
      (origin !== req.protocol + "://" + req.get("host") &&
        origin !== proxyOrigin) ||
      req.get("x-exam") !== "1")
  )
    return res.sendStatus(403);
  let id = req.headers.cookie?.match(/(?:^|; )exam=([a-f0-9]{64})(?:;|$)/)?.[1],
    s = sessions.lookup(id);
  if (!s || s.exp < Date.now()) {
    ({ id, s } = sessions.create(
      models.includes(process.env.GEMINI_MODEL)
        ? process.env.GEMINI_MODEL
        : models[0],
      main,
    ));
    res.cookie("exam", id, {
      httpOnly: true,
      sameSite: "strict",
      secure: req.secure || !!proxyOrigin,
      maxAge: ttl,
    });
  }
  if (Date.now() > s.window) {
    s.requests = 0;
    s.window = Date.now() + 60000;
  }
  if (++s.requests > 300)
    return res.status(429).json({ error: "Слишком много запросов" });
  if (req.get("x-exam-db") && req.get("x-exam-db") !== s.db.version)
    return res
      .status(409)
      .json({
        error:
          "Версия базы изменилась. Обновите страницу или снова импортируйте личную книгу.",
      });
  req.s = s;
  next();
});
app.use("/api", express.json({ limit: "40kb" }));
const settings = (s) => ({
  hasKey: !!s.key,
  state: s.enabled ? s.state : "ИИ отключён",
  enabled: s.enabled,
  model: s.model,
  models,
  calls: s.calls,
});
app.get("/api/settings", (req, res) => res.json(settings(req.s)));
app.post("/api/settings", (req, res) => {
  const s = req.s,
    { key, model, enabled } = req.body;
  if (
    (model !== undefined && !models.includes(model)) ||
    (key !== undefined && (typeof key !== "string" || key.length > 256)) ||
    (enabled !== undefined && typeof enabled !== "boolean")
  )
    return res.sendStatus(400);
  if (key !== undefined) {
    s.key = key;
    s.state = key ? "Не проверено" : "Нет ключа";
    s.until = 0;
  }
  if (model) {
    s.model = model;
    if (s.key) s.state = "Не проверено";
  }
  if (enabled !== undefined) s.enabled = enabled;
  res.json(settings(s));
});
app.post("/api/connect", async (req, res) => {
  const s = req.s;
  if (!s.enabled)
    return res.status(400).json({ error: "ИИ-проверка отключена" });
  if (!s.key) return res.status(400).json({ error: "Сначала сохраните ключ" });
  try {
    s.calls++;
    const r = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + s.model,
      {
        headers: { "x-goog-api-key": s.key },
        signal: AbortSignal.timeout(12000),
      },
    );
    s.state = r.ok ? "Подключено" : "Ошибка Google: " + r.status;
  } catch {
    s.state = "Ошибка соединения";
  }
  res.json(settings(s));
});
app.post(
  "/api/import",
  express.raw({ type: "application/octet-stream", limit: "2mb" }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);
    // Bound decompression before passing untrusted archives to ExcelJS.
    const { default: JSZip } = await import("jszip");
    const archive = await JSZip.loadAsync(req.body);
    const entries = Object.values(archive.files);
    if (
      entries.length > 200 ||
      entries.reduce((sum, e) => sum + (e._data?.uncompressedSize || 0), 0) >
        16000000
    )
      return res.status(413).json({ error: "Слишком большой архив" });
    const db = await loadBank(req.body);
    req.s.imported = db;
    req.s.db = db;
    req.s.cache.clear();
    res.json({ version: db.version });
  },
);
app.post("/api/bank", (req, res) => {
  const bank = banksFor(req.s).get(req.body?.id);
  if (!bank) return res.status(400).json({ error: "Неизвестный тест" });
  req.s.db = bank.db;
  req.s.cache.clear();
  res.json({ version: bank.db.version });
});
app.get("/api/catalog", (req, res) => {
  const db = req.s.db;
  res.json({
    version: db.version,
    banks: [...banksFor(req.s)].map(([id, bank]) => ({ id, title: bank.title, selected: bank.db === db })),
    cases: [...db.cases.values()].map(({ context, ...rest }) => rest),
    variants: Object.fromEntries(db.variants),
    questions: [...db.questions.values()].map(
      ({ uid, id, type, topic, sources, case_id }) => ({
        uid,
        id,
        type,
        topic,
        sources,
        case_id,
      }),
    ),
  });
});
app.get("/api/search", (req, res) => {
  const t = String(req.query.q || "")
    .slice(0, 250)
    .toLocaleLowerCase();
  res.json(
    [...req.s.db.questions.values()]
      .filter((q) =>
        [
          q.question,
          q.reference,
          q.explanation,
          q.context,
          ...(q.options || [])
            .filter((o) => q.keys.includes(o.id))
            .map((o) => o.text),
        ].some((v) => v?.toLocaleLowerCase().includes(t)),
      )
      .map((q) => q.uid),
  );
});
app.get("/api/question", (req, res) => {
  const q = req.s.db.questions.get(req.query.uid);
  if (!q) return res.sendStatus(404);
  res.json(publicQuestion(q));
});
app.post("/api/finish", (req, res) => {
  const rows = req.body.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 300)
    return res.sendStatus(400);
  const results = Object.fromEntries(
    rows.map(({ uid, answer, status }) => {
      const q = req.s.db.questions.get(uid);
      if (!q || typeof answer !== "string" || answer.length > 180)
        throw Error("Некорректное задание");
      return [uid, finalResult(q, { answer, status })];
    }),
  );
  res.json(results);
});
app.post("/api/result", async (req, res) => {
  const { uid, answer = "", action, attempt } = req.body,
    q = req.s.db.questions.get(uid),
    s = req.s;
  if (
    !q ||
    typeof answer !== "string" ||
    answer.length > 12000 ||
    typeof attempt !== "string" ||
    attempt.length > 100 ||
    !["check", "reference", "retry"].includes(action)
  )
    return res.sendStatus(400);
  if (q.type === "MCQ") {
    if (action !== "reference" && !q.options.some((o) => o.id === answer))
      return res.sendStatus(400);
    return res.json({
      verdict:
        action === "reference"
          ? "Эталон"
          : check(q, answer)
            ? "Правильно"
            : "Неправильно",
      correct: q.keys,
      feedback: q.explanation,
    });
  }
  const base = reference(q);
  if (action === "reference") return res.json({ ...base, verdict: "Эталон" });
  if (!answer.trim()) return res.status(400).json({ error: "Введите ответ" });
  const cacheKey = createHash("sha256")
    .update(JSON.stringify([s.db.version, attempt, uid, answer]))
    .digest("hex");
  let job = s.cache.get(cacheKey);
  if (action === "retry" && job?.failed) s.cache.delete(cacheKey);
  if (!s.cache.has(cacheKey)) {
    if (s.busy)
      return res.status(429).json({ error: "Дождитесь текущей проверки" });
    s.busy = true;
    job = { failed: false };
    s.cache.set(cacheKey, job);
    job.promise = (async () => {
      try {
        const result = await grade(s, q, answer);
        s.state = "Подключено";
        return { ...base, ...result };
      } catch (e) {
        job.failed = true;
        if (s.key && s.enabled) s.state = "Ошибка проверки";
        return {
          ...base,
          verdict: "Не проверено ИИ",
          feedback:
            (e.message.startsWith("Google API:") ||
            [
              "ИИ отключён или ключ отсутствует",
              "Лимит запросов. Попробуйте позднее.",
              "Некорректный формат ответа модели",
            ].includes(e.message)
              ? e.message + ". "
              : e.name === "TimeoutError"
                ? "Время ожидания истекло. "
                : e instanceof TypeError
                  ? "Не удалось получить ответ Google. "
                  : "Некорректный ответ модели. ") +
            "ИИ-проверка недоступна. Сравните свой ответ с эталоном самостоятельно.",
        };
      } finally {
        s.busy = false;
      }
    })();
    if (s.cache.size > 500) s.cache.delete(s.cache.keys().next().value);
  }
  res.json(await job.promise);
});
app.use("/api", (req, res) => res.sendStatus(404));
app.use((err, req, res, next) =>
  res
    .status(err.status || 400)
    .json({
      error:
        req.path === "/api/import"
          ? String(err.message).slice(0, 300)
          : "Некорректный запрос",
    }),
);
if (process.env.NODE_ENV === "production")
  app.use(
    (req, res, next) => {
      res.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      );
      next();
    },
    express.static(resolve("dist")),
    (req, res) => res.sendFile(resolve("dist/index.html")),
  );
else {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    server: { middlewareMode: true, hmr: { server } },
  });
  app.use(vite.middlewares);
}
server.listen(Number(process.env.PORT ?? 3000), "0.0.0.0", () =>
  console.log("Logistics Exam: порт " + server.address().port),
);
