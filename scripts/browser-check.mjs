import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(
  process.env.PLAYWRIGHT_PACKAGE || import.meta.url,
);
const { chromium } = require("playwright");
const bin = process.env.HEADLESS_CHROMIUM
  ? (await import(require.resolve("@sparticuz/chromium"))).default
  : null;
const browser = await chromium.launch({
  args: bin?.args.filter((x) => x !== "--disable-web-security"),
  executablePath: await bin?.executablePath(),
  headless: true,
});
try {
  const p = await browser.newPage(),
    errors = [];
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  p.on("pageerror", (e) => {
    errors.push(String(e));
    console.log(String(e));
  });
  p.on("response", async (r) => {
    if (r.status() >= 400)
      console.log(r.status(), r.url(), (await r.text()).slice(0, 500));
  });
  for (const [width, height] of [
    [320, 568],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    await p.goto("http://localhost:3000");
    await p.getByRole("button", { name: /Закрытые вопросы/ }).click();
    await p.getByText("Начать", { exact: true }).click();
    await p.locator(".option").first().click();
    await p.locator("section aside").waitFor();
    const order = await p.locator(".option").allTextContents();
    await p.reload();
    await p.getByText("Продолжить незавершённый тест").click();
    await p.locator("section aside").waitFor();
    assert.deepEqual(await p.locator(".option").allTextContents(), order);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log(width, height, "OK");
  }
  await p.getByText("← Главное меню").click();
  await p.getByRole("button", { name: /Открытые вопросы/ }).click();
  await p.getByText("Начать", { exact: true }).click();
  await p.getByRole("textbox").fill("Мой ответ");
  await p.getByText("Проверить ответ", { exact: true }).click();
  await p.getByText("Эталонный ответ", { exact: true }).waitFor();
  await p.getByText("Завершить", { exact: true }).click();
  await p.getByRole("heading", { name: "Результаты" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Offline open OK");
  async function menu(name) {
    await p.getByRole("button", { name: "← Главное меню" }).click();
    await p.getByRole("button", { name }).click();
  }
  const button = (text) => p.getByRole("button", { name: text, exact: true });
  await menu(/Экзаменационные варианты/);
  await p.getByLabel("Обратная связь").selectOption("exam");
  await p.getByLabel("Исходный вариант").selectOption("25");
  await button("Начать").click();
  await p.locator(".option").first().click();
  await p.getByText("Сохранено", { exact: true }).waitFor();
  assert.equal(await p.locator("section aside").count(), 0);
  await button("Завершить").click();
  await p.getByRole("heading", { name: "Разбор ответов" }).waitFor();
  await p.locator("main button.option").first().click();
  await p.locator("section aside").waitFor();
  assert.ok(await p.locator(".option.good").count());
  await menu(/Практические кейсы/);
  await p.getByLabel("Кейс", { exact: true }).selectOption("random");
  await button("Начать").click();
  await p.locator("details").waitFor();
  await button("Не знаю ответ").click();
  await p.getByText("Эталонный ответ", { exact: true }).waitFor();
  await menu(/Работа над ошибками/);
  await button("Начать").click();
  await p.locator("section h2").waitFor();
  await menu(/Изучение ответов/);
  await button("Начать").click();
  await button("Показать ответ").click();
  await p.locator("section aside").waitFor();
  await button("Нужно повторить").click();
  await menu(/Смешанный тест/);
  await p.getByLabel("Количество (0 — все)").fill("4");
  await p.getByLabel("Доля закрытых").fill("50");
  await button("Начать").click();
  await p.locator("section h2").waitFor();
  await p.getByRole("button", { name: "☆ В избранное" }).click();
  await button("Настройки").click();
  await button("Сменить тему").click();
  assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
  await button("Продолжить текущий тест").click();
  await menu(/Статистика/);
  await p.getByRole("heading", { name: "Статистика" }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Exam, cases, repetition, cards, mixed, favorites, theme, statistics OK",
  );
} finally {
  await browser.close();
}
