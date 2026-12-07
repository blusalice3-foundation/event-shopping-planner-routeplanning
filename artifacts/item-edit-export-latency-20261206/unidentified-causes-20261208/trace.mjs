// Browser trace (style recalculation / layout / script) of single operations. Prints durations, element counts and
// what invalidated the styles. No item names are printed.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const [outDir, kind, eventXlsx] = process.argv.slice(2);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, Number(process.env.WATCHDOG_MIN || 12) * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, btn, closeAny, menu, cards, day, waitSaved, mode } = h;
  const events = [];
  cdp.on("Tracing.dataCollected", (e) => events.push(...e.value));
  const traced = async (name, act, quiet = 800) => {
    events.length = 0;
    await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.invalidationTracking"], excludedCategories: ["*"] } });
    const r = await h.measure(name, act, null, quiet);
    const done = new Promise((res) => cdp.once("Tracing.tracingComplete", res));
    await cdp.send("Tracing.end");
    await done;
    const t0 = Math.min(...events.filter((e) => e.ts > 0).map((e) => e.ts));
    const big = events.filter((e) => e.ph === "X" && ["UpdateLayoutTree", "Layout", "FunctionCall", "EventDispatch", "Paint", "PrePaint", "Layerize", "Commit", "TimerFire", "FireAnimationFrame", "RunMicrotasks", "EvaluateScript", "HitTest", "IntersectionObserverController::computeIntersections"].includes(e.name) && e.dur >= 8000);
    const line = (e) => `${e.name}@${Math.round((e.ts - t0) / 1000)}ms dur=${Math.round(e.dur / 1000)}` + (e.name === "UpdateLayoutTree" ? ` elements=${e.args?.elementCount}` : "") + (e.name === "Layout" ? ` dirty=${e.args?.beginData?.dirtyObjects}/${e.args?.beginData?.totalObjects}` : "") + (e.name === "EventDispatch" ? ` type=${e.args?.data?.type}` : "") + (e.name === "FunctionCall" ? ` fn=${(e.args?.data?.functionName || "").slice(0, 20)}@${path.basename(e.args?.data?.url || "").slice(0, 24)}:${e.args?.data?.lineNumber}:${e.args?.data?.columnNumber}` : "");
    console.log("TRACE", name, JSON.stringify(r && { lafMax: r.lafMax, lafSum: r.lafSum, save: r.save }));
    for (const e of big.sort((a, b) => a.ts - b.ts)) console.log("  ", line(e));
    const sum = (n) => Math.round(events.filter((e) => e.ph === "X" && e.name === n).reduce((a, e) => a + e.dur, 0) / 1000);
    const styles = events.filter((e) => e.ph === "X" && e.name === "UpdateLayoutTree");
    console.log("   TOTAL style", sum("UpdateLayoutTree"), "layout", sum("Layout"), "paint", sum("Paint"), "prepaint", sum("PrePaint"), "styleEvents", styles.length, "elementsRestyled", styles.reduce((a, e) => a + (e.args?.elementCount || 0), 0));
    const agg = (list, keyOf) => { const m = new Map(); for (const e of list) { const k = keyOf(e); m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${v}x ${k}`); };
    const sched = events.filter((e) => e.name === "ScheduleStyleInvalidationTracking");
    console.log("   SCHEDULED", JSON.stringify(agg(sched, (e) => { const d = e.args?.data || {}; return `${d.nodeName?.slice(0, 40)} ${d.changedClass ? "class=" + d.changedClass : ""}${d.changedAttribute ? "attr=" + d.changedAttribute : ""}${d.changedId ? "id=" + d.changedId : ""}${d.changedPseudo ? "pseudo=" + d.changedPseudo : ""} ${(d.invalidationSet !== undefined ? "set" : "")}`.trim(); })));
    const recalc = events.filter((e) => e.name === "StyleRecalcInvalidationTracking");
    console.log("   RECALC", recalc.length, JSON.stringify(agg(recalc, (e) => { const d = e.args?.data || {}; return `${d.reason}${d.extraData ? "/" + d.extraData : ""}`; })));
    console.log("   RECALC-NODES", JSON.stringify(agg(recalc.filter((e) => (e.args?.data?.reason || "").length), (e) => `${e.args.data.reason}: ${(e.args.data.nodeName || "").replace(/[^\x00-\x7f]+/g, "*").slice(0, 60)}`)));
    console.log("   SUBTREE", JSON.stringify(agg(recalc.filter((e) => e.args?.data?.subtree), (e) => `${e.args.data.reason}${e.args.data.extraData ? "/" + e.args.data.extraData : ""}: ${(e.args.data.nodeName || "").replace(/[^\x00-\x7f]+/g, "*").slice(0, 90)} | ${(e.args.data.stackTrace || []).slice(0, 3).map((f) => `${(f.functionName || "").slice(0, 16)}@${f.lineNumber}:${f.columnNumber}`).join(" < ")}`)));
    if (process.env.DUMP_KEYS && recalc[0]) console.log("   KEYS", JSON.stringify(Object.keys(recalc[0].args.data)), JSON.stringify(recalc.slice(0, 3).map((e) => ({ ...e.args.data, stackTrace: undefined }))).slice(0, 600));
    const sel = events.filter((e) => e.name === "StyleInvalidatorInvalidationTracking");
    console.log("   INVALIDATOR", sel.length, JSON.stringify(agg(sel, (e) => { const d = e.args?.data || {}; return `${d.reason} ${(d.selectors || []).map((s) => s.selector).join(" | ").slice(0, 120)}`; })));
  };
  const state = async (label) => console.log("STATE", label, JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, dom: document.querySelectorAll("*").length, height: document.documentElement.scrollHeight }))));
  await waitSaved(60000);
  await day(2).click().catch(() => {});
  await page.waitForTimeout(1500);
  const toggles = async (tag) => {
    await state(tag);
    await traced(`[${tag}] メインメニューを開く`, () => menu());
    await traced(`[${tag}] メインメニューを閉じる`, () => btn("メインメニューを閉じる").click());
    await traced(`[${tag}] 検索を開く`, () => btn("検索").click());
    await traced(`[${tag}] 検索を閉じる`, () => btn("検索").click());
    await menu();
    await page.waitForTimeout(500);
    await btn("表示項目の設定").click();
    await page.waitForTimeout(600);
    const theme = page.getByRole("group", { name: "テーマ" }).or(page.getByRole("radiogroup", { name: "テーマ" }));
    if (await theme.count()) await traced(`[${tag}] テーマ ダークへ`, () => theme.getByText("ダーク").first().click(), 1500);
    if (await theme.count()) await traced(`[${tag}] テーマ ライトへ`, () => theme.getByText("ライト").first().click(), 1500);
    await traced(`[${tag}] 設定を閉じる`, () => btn("設定を閉じる").click());
    await closeAny();
    await btn("メインメニューを閉じる").click().catch(() => {});
    await page.waitForTimeout(400);
  };
  if (process.env.DROP_HAS) console.log("DROPPED", await page.evaluate((needles) => { let n = 0; const walk = (rules) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.cssRules && r.cssRules.length && !r.selectorText) walk(r.cssRules); else if (needles.some((x) => (r.selectorText || "").includes(x))) { r.parentRule ? r.parentRule.deleteRule(i) : r.parentStyleSheet.deleteRule(i); n++; } } }; for (const s of document.styleSheets) { try { walk(s.cssRules); } catch {} } return n; }, process.env.DROP_HAS.split("|")));
  if (process.env.EDIT_FIRST) { await mode("編集モード").click(); await page.waitForTimeout(2500); await waitSaved(30000); }
  await toggles(process.env.EDIT_FIRST ? "編集" : "実行");
  if (process.env.SHORT) throw new Error("short run finished");
  const status = page.getByRole("button", { name: /^Current status/ });
  await traced("[実行] 購入状態を押す(1)", () => status.nth(3).click(), 5000);
  await closeAny();
  await waitSaved(30000);
  await traced("[実行] 購入状態を押す(2)", () => status.nth(4).click(), 5000);
  await closeAny();
  await waitSaved(30000);
  const qty = page.getByLabel("購入予定数量").nth(2);
  await traced("[実行] 数量を変更", () => qty.selectOption({ index: 2 }), 5000);
  await waitSaved(30000);
  await traced("編集モードへ", () => mode("編集モード").click(), 2500);
  await waitSaved(30000);
  await toggles("編集");
  await traced("実行モードへ", () => mode("実行モード").click(), 2500);
  await waitSaved(30000);
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
