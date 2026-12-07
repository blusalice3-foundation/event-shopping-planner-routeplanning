// Main-thread CPU profiles of the operations that get slower with the number of items. Phone width, 500 items.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(new URL("./profsum2.mjs", import.meta.url).href);
const [outDir, kind, eventXlsx] = process.argv.slice(2);
const only = (process.env.ONLY || "").split(",").filter(Boolean);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, Number(process.env.WATCHDOG_MIN || 12) * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, btn, closeAny, menu, cards, day, waitSaved, mode } = h;
  let pn = 0;
  const prof = async (name, act, done, quiet = 800) => {
    const id = "r" + String(++pn).padStart(2, "0");
    if (only.length && !only.some((o) => name.includes(o))) { await act().catch(() => {}); if (done) await done().catch(() => {}); await page.waitForTimeout(600); return; }
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const noprof = !!process.env.NOPROF;
    if (!noprof) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    const m0 = await metrics();
    try { return await h.measure(name, act, done, quiet); } finally {
      const m1 = await metrics();
      const d = (k) => Math.round((m1[k] - m0[k]) * 1000);
      console.log("METRIC", name, JSON.stringify({ script: d("ScriptDuration"), style: d("RecalcStyleDuration"), layout: d("LayoutDuration"), task: d("TaskDuration"), styleCount: m1.RecalcStyleCount - m0.RecalcStyleCount, layoutCount: m1.LayoutCount - m0.LayoutCount, nodes: m1.Nodes }));
      if (!noprof) { const { profile } = await cdp.send("Profiler.stop"); summarize(outDir, id, name, profile); }
    }
  };
  await waitSaved(60000);
  await day(2).click().catch(() => {});
  await page.waitForTimeout(1500);
  await cdp.send("Performance.enable");
  const state = async (label) => console.log("STATE", label, JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, dom: document.querySelectorAll("*").length, height: document.documentElement.scrollHeight }))));
  const toggles = async (tag) => {
    await state(tag);
    await prof(`[${tag}] メインメニューを開く`, () => menu());
    await prof(`[${tag}] メインメニューを閉じる`, () => btn("メインメニューを閉じる").click());
    await prof(`[${tag}] 検索を開く`, () => btn("検索").click());
    await prof(`[${tag}] 検索を閉じる`, () => btn("検索").click());
    await menu();
    await page.waitForTimeout(500);
    await prof(`[${tag}] 設定を開く`, () => btn("表示項目の設定").click());
    const theme = page.getByRole("group", { name: "テーマ" }).or(page.getByRole("radiogroup", { name: "テーマ" }));
    if (await theme.count()) {
      await prof(`[${tag}] テーマ ダークへ`, () => theme.getByText("ダーク").first().click(), null, 1500);
      await prof(`[${tag}] テーマ ライトへ`, () => theme.getByText("ライト").first().click(), null, 1500);
    }
    await prof(`[${tag}] 設定を閉じる`, () => btn("設定を閉じる").click());
    await closeAny();
    await btn("メインメニューを閉じる").click().catch(() => {});
    await page.waitForTimeout(400);
  };
  await toggles("編集・初期");
  await prof("実行モードへ", () => mode("実行モード").click(), null, 2500);
  await waitSaved(30000);
  await state("実行・初期");
  const expand = page.getByRole("button", { name: /全て(展開|開く)/ }).first();
  if (!(await expand.count())) { await btn("全て折りたたむ").click(); await page.waitForTimeout(1500); await state("実行・全て折りたたみ"); }
  await prof("全て展開", () => expand.click(), null, 2500);
  await toggles("実行・全て展開");
  const status = page.getByRole("button", { name: /^Current status/ });
  await prof("[実行・全て展開] 購入状態を押す(1)", () => status.nth(3).click(), null, 5000);
  await closeAny();
  await waitSaved(30000);
  await prof("[実行・全て展開] 購入状態を押す(2)", () => status.nth(4).click(), null, 5000);
  await closeAny();
  await waitSaved(30000);
  const qty = page.getByLabel("購入予定数量").nth(2);
  await prof("[実行・全て展開] 数量を変更", () => qty.selectOption({ index: 2 }), null, 5000);
  await waitSaved(30000);
  await prof("[実行・全て展開] 日付を1日目へ", () => day(1).click(), null, 1200);
  await prof("[実行・全て展開] 日付を2日目へ", () => day(2).click(), null, 1200);
  await prof("編集モードへ", () => mode("編集モード").click(), null, 2500);
  await waitSaved(30000);
  await state("編集・戻った後");
  await prof("実行モードへ(2回目)", () => mode("実行モード").click(), null, 2500);
  await waitSaved(30000);
  await state("実行・戻った後");
  await prof("マップ表示へ", () => page.getByTitle("マップ表示に切り替え", { exact: true }).first().click(), () => page.locator("canvas").first().waitFor(), 2500);
  await prof("リスト表示へ戻る", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 1500);
  await state("最後");
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
