// Which sequence makes a mode switch take the full-commit path (read + commit) instead of the day path.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const [outDir, kind, eventXlsx, eventsArg = "3"] = process.argv.slice(2);
const EVENTS = Number(eventsArg);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(async () => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 15 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, measure, btn, closeAny, mode, menu, cards, day, waitSaved } = h;
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  await waitSaved(90000);
  for (let i = 1; i < EVENTS; i++) {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    await page.getByRole("dialog").last().getByRole("button", { name: "別名で復元", exact: true }).click();
    await day(2).waitFor({ timeout: 180000 });
    await waitSaved(180000);
    await page.waitForTimeout(1500);
  }
  await h.context.addInitScript(() => {
    const log = (window.__w = []);
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(url, opts) {
        super(url, opts);
        this.__n = String(url).split("/").pop().split("-")[0].slice(0, 24);
        this.addEventListener("message", (e) => log.push({ t: performance.now(), dir: "in", w: this.__n, id: e.data?.id }));
      }
      postMessage(msg, ...rest) {
        const t = performance.now();
        const r = super.postMessage(msg, ...rest);
        log.push({ t, dir: "out", w: this.__n, id: msg?.id, method: msg?.method ?? msg?.type });
        return r;
      }
    };
  });
  const state = async () => page.evaluate(() => {
    const g = document.querySelector('[role="group"][aria-label="モード切替"]');
    const modes = g ? [...g.querySelectorAll("button")].map((b) => `${(b.textContent || "").trim().slice(0, 2)}:${b.getAttribute("aria-pressed") ?? b.getAttribute("aria-current") ?? "-"}`) : [];
    const days = [...document.querySelectorAll("button")].filter((b) => /^[12]日目/.test((b.textContent || "").trim())).map((b) => `${(b.textContent || "").trim().slice(0, 3)}:${b.getAttribute("aria-pressed") ?? b.getAttribute("aria-selected") ?? b.getAttribute("aria-current") ?? "-"}`);
    const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].map((d) => (d.getAttribute("aria-label") || d.querySelector("h1,h2,h3")?.textContent || "").trim().slice(0, 30));
    return { modes, days, dialogs, cards: document.querySelectorAll("[data-item-id]").length };
  });
  const step = async (label, act, quiet = 3500) => {
    await page.evaluate(() => window.__w.splice(0));
    await measure(label, act, null, quiet);
    const d = await page.evaluate(() => ({ w: window.__w.splice(0), ev: window.__p.ev.map((e) => e.s), st: window.__p.st.slice() }));
    const t0 = d.ev.length ? Math.min(...d.ev) : (d.w[0]?.t ?? 0);
    const out = new Map(d.w.filter((e) => e.dir === "out").map((e) => [e.w + e.id, e]));
    const calls = d.w.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.method}+${Math.round(e.t - o.t)}ms`; });
    console.log("  CALLS", JSON.stringify(calls), "STATE", JSON.stringify(await state()));
    await closeAny().catch(() => {});
  };
  const reload = async () => {
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
  };
  const openEvent = async () => {
    await goEventList();
    await page.getByText(/（復元/).first().click();
    await cards().first().or(mode("編集モード")).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500);
    await waitSaved(30000);
    console.log("OPENED", JSON.stringify(await state()));
  };
  await reload();
  await openEvent();
  await step("1 実行モードを押す", () => mode("実行モード").click());
  await step("2 実行モードをもう一度押す（変化なし）", () => mode("実行モード").click());
  await step("3 編集モードを押す", () => mode("編集モード").click());
  await step("4 編集モードをもう一度押す（変化なし）", () => mode("編集モード").click());
  await step("5 日付 1日目へ", () => day(1).click());
  await step("6 1日目で 実行モードを押す", () => mode("実行モード").click());
  await step("7 日付 2日目へ", () => day(2).click());
  await step("8 2日目で 編集モードを押す", () => mode("編集モード").click());
  await openEvent();
  await step("9 開き直して 実行モードを押す", () => mode("実行モード").click());
  await step("10 編集モードを押す", () => mode("編集モード").click());
  await step("11 集中モードを押す", () => mode("集中モード").click());
  await step("12 実行モードを押す", () => mode("実行モード").click());
  await step("13 集中モードを押す", () => mode("集中モード").click());
  await step("14 編集モードを押す", () => mode("編集モード").click());
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  await h?.context.close().catch(() => {});
  server.kill();
}
