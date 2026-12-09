// Third survey: start-up, item update from a spreadsheet (the request is answered locally), creating a list from CSV,
// start-up with several stored events. Works on restored copies in a throwaway browser profile.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(pathToFileURL(path.join(art, "profsum.mjs")).href);
const [outDir, kind, eventXlsx, backupJson] = process.argv.slice(2);
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(async () => { console.log("WATCHDOG"); try { h?.save(); } catch {} server.kill(); process.exit(2); }, Number(process.env.WATCHDOG_MIN || 14) * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, dump, shot, btn, closeAny, menu, cards, day, waitSaved } = h;
  let pn = 0;
  const measure = !process.env.PROFILE ? h.measure : async (name, act, done, quiet) => { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); try { return await h.measure(name, act, done, Math.min(quiet ?? 500, 4000)); } finally { const { profile } = await cdp.send("Profiler.stop"); summarize(outDir, "p" + String(++pn).padStart(2, "0"), name, profile); } };
  page.on("dialog", (d) => { console.log("NATIVE DIALOG", d.type(), d.message().replace(/\s+/g, " ").slice(0, 200)); d.accept().catch(() => {}); });
  const panelSel = '[role="dialog"], [aria-modal="true"]';
  const section = async (name, fn) => {
    if (!want(name)) return;
    console.log("SECTION", name);
    try { await fn(); } catch (e) { console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220)); await shot("failsection-" + name); await dump("failsection-" + name); }
    await closeAny().catch(() => {});
    h.save();
  };
  const startup = async (label, profile) => {
    if (profile) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    const n0 = performance.now();
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    const hidden = Math.round(performance.now() - n0);
    await cards().first().or(btn("Excel取り込み")).first().waitFor({ timeout: 180000 });
    const ready = Math.round(performance.now() - n0);
    await page.waitForTimeout(3000);
    if (profile) { const { profile: prof } = await cdp.send("Profiler.stop"); summarize(outDir, profile, label, prof); }
    const d = await page.evaluate(() => ({
      laf: window.__p.laf.map((e) => [Math.round(e.s), Math.round(e.d)]),
      fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
    }));
    console.log("STARTUP", label, JSON.stringify({ hidden, ready, fcp: d.fcp, lafMax: Math.max(0, ...d.laf.map((e) => e[1])), lafSum: d.laf.reduce((a, e) => a + e[1], 0), long: d.laf.filter((e) => e[1] > 100) }));
  };
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const approve = async (name, quiet = 5000) => {
    await page.waitForTimeout(500);
    const ok = page.getByRole("button", { name: "確認して保存", exact: true });
    if (!(await ok.count())) return false;
    await measure(name + " → 確認して保存", () => ok.first().click(), null, quiet);
    return true;
  };
  const items = backupJson ? Object.values(JSON.parse(fs.readFileSync(backupJson, "utf8")).data.eventLists)[0] : [];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

  // Records when each request goes to a worker and when its answer comes back (method names and times only).
  await h.context.addInitScript(() => {
    const log = (window.__w = []);
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(url, opts) {
        super(url, opts);
        this.__n = String(url).split("/").pop().split("-")[0].slice(0, 24);
        this.addEventListener("message", (e) => log.push({ t: performance.now(), dir: "in", w: this.__n, id: e.data?.id, err: e.data?.error?.name }));
      }
      postMessage(msg, ...rest) {
        const t = performance.now();
        const r = super.postMessage(msg, ...rest);
        log.push({ t, dir: "out", w: this.__n, id: msg?.id, method: msg?.method ?? msg?.type, post: performance.now() - t });
        return r;
      }
    };
  });
  const workerLog = async (label) => {
    const d = await page.evaluate(() => ({ w: window.__w.splice(0), ev: window.__p.ev.map((e) => e.s), st: window.__p.st.slice() }));
    const t0 = d.ev.length ? Math.min(...d.ev) : (d.w[0]?.t ?? 0);
    const out = new Map(d.w.filter((e) => e.dir === "out").map((e) => [e.w + e.id, e]));
    const calls = d.w.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.method}@${Math.round(o.t - t0)}+${Math.round(e.t - o.t)}ms(post ${Math.round(o.post)})`; });
    const open = d.w.filter((e) => e.dir === "out" && !d.w.some((i) => i.dir === "in" && i.w + i.id === e.w + e.id)).map((o) => `${o.method}@${Math.round(o.t - t0)}(no answer yet)`);
    console.log("WORKER", label, JSON.stringify({ calls, open, status: d.st.map((s) => [Math.round(s.t - t0), s.label.slice(0, 5)]) }));
  };

  await waitSaved(60000);
  const Q = Number(process.env.QUIET || 3500);
  const saveTimes = async (tag) => {
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    await page.waitForTimeout(2000);
    await workerLog("起動");
    await page.getByText(/（復元/).first().click();
    await cards().first().waitFor({ timeout: 60000 });
    await day(2).click().catch(() => {});
    await page.waitForTimeout(1000);
    await h.mode("実行モード").click();
    await page.waitForTimeout(1500);
    await waitSaved(20000);
    await workerLog("モード切替まで");
    const status = page.getByRole("button", { name: /^Current status/ });
    for (let i = 0; i < 3; i++) {
      await measure(`[保存の内訳${tag}] 購入状態を押す(${i + 1})`, () => status.nth(3 + i).click(), null, Q);
      await workerLog("購入状態" + (i + 1));
      await closeAny();
    }
    const qty = page.getByLabel("購入予定数量").nth(2);
    await measure(`[保存の内訳${tag}] 数量を変更`, () => qty.selectOption({ index: 2 }), null, Q);
    await workerLog("数量");
    await measure(`[保存の内訳${tag}] 数量を戻す`, () => qty.selectOption({ index: 1 }), null, Q);
    await workerLog("数量を戻す");
    const memo = page.getByLabel("利用者メモ").nth(2);
    await memo.click();
    await measure(`[保存の内訳${tag}] メモを5文字入力`, () => page.keyboard.type("abcde", { delay: 80 }), null, Q);
    await workerLog("メモ");
    await measure(`[保存の内訳${tag}] メモを5文字削除`, async () => { for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace", { delay: 60 }); }, null, Q);
    await workerLog("メモ削除");
    await h.mode("編集モード").click();
    await page.waitForTimeout(1500);
    await closeAny();
  };
  await section("savetime", () => saveTimes(""));
  await section("startup", async () => {
    await startup("1件 (1)");
    await startup("1件 (2)");
    if (kind === "pc") await startup("1件 (プロファイル)", "startup-1");
    await goEventList();
    await measure("イベントを開く（再読み込み直後）", () => page.getByText(/（復元/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
  });

  await section("update", async () => {
    const rows = items.map((it) => ({ ...it }));
    for (let i = 0; i < 5; i++) rows[i].title = rows[i].title + "改";
    rows.splice(rows.length - 5, 5);
    for (let i = 0; i < 5; i++) rows.push({ ...items[i], circle: "追加サークル" + i, title: "追加タイトル" + i, number: "99a" });
    const head = Array(27).fill("");
    Object.assign(head, { 12: "サークル名", 13: "参加日", 14: "ブロック", 15: "ナンバー", 16: "タイトル", 17: "頒布価格", 22: "備考", 24: "URL", 26: "数量" });
    const csv = [head, ...rows.map((it) => { const c = Array(27).fill(""); Object.assign(c, { 12: it.circle, 13: it.eventDate, 14: it.block, 15: it.number, 16: it.title, 17: it.price ?? "", 22: it.remarks ?? "", 24: it.url ?? "", 26: it.quantity ?? 1 }); return c; })].map((r) => r.map(q).join(",")).join("\r\n");
    let hits = 0;
    await page.route("**/api/google-sheets-csv", (route) => { hits++; route.fulfill({ status: 200, contentType: "text/csv; charset=utf-8", body: csv }); });
    await goEventList();
    await btn("メニュー").first().click();
    await page.waitForTimeout(400);
    // The restored event already has an update source, so the app fetches at once and shows the differences.
    await measure("アイテム更新を押す（差分の表示まで）", () => page.getByRole("button", { name: /アイテム更新/ }).click(), () => btn("更新を実行").waitFor({ timeout: 60000 }), 3000);
    console.log("CSV requests", hits);
    await shot("update-diff");
    await measure("アイテム更新「更新を実行」", () => btn("更新を実行").click(), null, 6000);
    await shot("update-after");
    await dump("update-after", panelSel);
    await approve("アイテム更新");
    await waitSaved(60000);
    await shot("update-end");
  });

  await section("newlist", async () => {
    const head = ["サークル名", "参加日", "ブロック", "ナンバー", "タイトル", "頒布価格", "数量", "", "備考", "列", "順", "URL"];
    const csv = [head, ...items.map((it) => [it.circle, it.eventDate, it.block, it.number, it.title, it.price ?? "", it.quantity ?? 1, "", it.remarks ?? "", "", "", it.url ?? ""])].map((r) => r.map(q).join(",")).join("\r\n");
    const file = path.join(outDir, "newlist.csv");
    fs.writeFileSync(file, "﻿" + csv);
    await goEventList();
    await measure("新規リスト作成へ", () => btn("新規リスト作成").click(), null, 800);
    await page.locator("#eventName").fill("測定新規");
    await page.getByRole("tab", { name: "ファイル" }).click();
    await page.getByLabel("CSVの列形式").selectOption("legacy-header");
    await measure(`新規リスト作成 CSV ${items.length}行を取り込む`, () => page.locator("#csvFile").setInputFiles(file), () => cards().first().or(page.getByRole("button", { name: "確認して保存", exact: true })).first().waitFor({ timeout: 90000 }), 5000);
    await shot("newlist-after");
    await dump("newlist-after");
    await approve("新規リスト作成");
    await waitSaved(60000);
  });

  await section("three", async () => {
    for (let i = 0; i < 2; i++) {
      await goEventList();
      await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
      const d = page.getByRole("dialog").last();
      await measure(`Excel 復元（別名）（既存${(await btn("メニュー").count())}件）`, () => d.getByRole("button", { name: "別名で復元", exact: true }).click(), () => day(2).waitFor({ timeout: 120000 }), 4000);
      await waitSaved(90000);
    }
    await goEventList();
    const n = await btn("メニュー").count();
    await startup(`${n}件 (1)`);
    await startup(`${n}件 (2)`);
    if (kind === "pc") await startup(`${n}件 (プロファイル)`, "startup-n");
    await goEventList();
    await saveTimes(`・${n}件`);
    await goEventList();
    await measure(`イベントを開く（${n}件・再読み込み直後）`, () => page.getByText(/（復元/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
