// Follow-up to survey4: (A) the first save after an event is opened, with the worker calls timed;
// (B) CPU profiles of the candidates survey4 pointed at. Nothing is written into the repository.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(pathToFileURL(path.join(art, "profsum.mjs")).href);
const [outDir, kind, eventXlsx, eventsArg = "3"] = process.argv.slice(2);
const EVENTS = Number(eventsArg);
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(async () => { console.log("WATCHDOG"); try { h?.save(); } catch {} server.kill(); process.exit(2); }, 30 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, phone, measure, shot, btn, closeAny, mode, menu, cards, day, waitSaved, longPressCard, save } = h;
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  const throttle = Number(process.env.CPU ?? (phone ? 4 : 1));
  let pn = 0;
  const prof = async (name, act, done, quiet = 1500) => {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
    try { return await measure(name, act, done, quiet); } finally {
      const { profile } = await cdp.send("Profiler.stop");
      summarize(outDir, `${kind}${EVENTS}-p` + String(++pn).padStart(2, "0"), name, profile);
    }
  };
  const section = async (name, fn) => {
    if (!want(name)) return;
    console.log("SECTION", name);
    try { await fn(); } catch (e) { console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220)); await shot("failsection-" + name); }
    await closeAny().catch(() => {});
    await waitSaved(60000);
    save();
  };
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const approve = async (name, quiet = 4000, profiled = false) => {
    await page.waitForTimeout(400);
    const ok = page.getByRole("button", { name: "確認して保存", exact: true });
    if (!(await ok.count())) return false;
    await (profiled ? prof : measure)(name + " → 確認して保存", () => ok.first().click(), null, quiet);
    return true;
  };

  await waitSaved(90000);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  for (let i = 1; i < EVENTS; i++) {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    await page.getByRole("dialog").last().getByRole("button", { name: "別名で復元", exact: true }).click();
    await day(2).waitFor({ timeout: 180000 });
    await waitSaved(180000);
    await page.waitForTimeout(1500);
  }
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });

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
    const calls = d.w.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.method}@${Math.round(o.t - t0)}+${Math.round(e.t - o.t)}ms`; });
    console.log("WORKER", label, JSON.stringify({ calls, status: d.st.map((s) => [Math.round(s.t - t0), s.label.slice(0, 5)]) }));
  };
  const reopen = async (nth = 0) => {
    await goEventList();
    await page.getByText(/（復元/).nth(nth).click();
    await cards().first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500);
    await waitSaved(30000);
    await page.evaluate(() => window.__w.splice(0));
  };
  const step = async (label, act, quiet = 3500) => { await measure(label, act, null, quiet); await workerLog(label); };

  await section("firstsave", async () => {
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
    await workerLog("起動");
    const tag = `[${EVENTS}件]`;
    await reopen(0);
    await step(`${tag} 開いた直後 モード 実行へ`, () => mode("実行モード").click());
    await step(`${tag} 続けて モード 編集へ`, () => mode("編集モード").click());
    await step(`${tag} 日付 1日目へ`, () => day(1).click());
    await step(`${tag} 1日目で モード 実行へ`, () => mode("実行モード").click());
    await step(`${tag} 日付 2日目へ`, () => day(2).click());
    await step(`${tag} 2日目で モード 編集へ`, () => mode("編集モード").click());
    await reopen(0);
    await step(`${tag} 同じイベントを開き直した直後 モード 実行へ`, () => mode("実行モード").click());
    const status = page.getByRole("button", { name: /^Current status/ });
    await step(`${tag} 購入状態を押す`, () => status.nth(3).click());
    await closeAny();
    await step(`${tag} モード 編集へ`, () => mode("編集モード").click());
    if (EVENTS > 1) {
      await reopen(1);
      await step(`${tag} 別のイベントを開いた直後 購入状態（実行モードのまま）/モード切替`, async () => { const s = page.getByRole("button", { name: /^Current status/ }); if (await s.count()) await s.nth(3).click(); else await mode("実行モード").click(); });
      await closeAny();
      await step(`${tag} 別のイベントで モード切替`, async () => { const e = mode("編集モード"); await e.click(); });
      await step(`${tag} 別のイベントで モード 実行へ`, () => mode("実行モード").click());
      await step(`${tag} 別のイベントで モード 編集へ`, () => mode("編集モード").click());
    }
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
    await reopen(0);
    await step(`${tag} 再読み込みの後 開いた直後 購入状態/モード`, async () => { const s = page.getByRole("button", { name: /^Current status/ }); if (await s.count()) await s.nth(4).click(); else await mode("実行モード").click(); });
    await closeAny();
  });

  await section("profiles", async () => {
    await reopen(0);
    await day(2).click().catch(() => {});
    await page.waitForTimeout(800);
    await mode("実行モード").click(); await page.waitForTimeout(1500);
    await prof("モード 編集へ", () => mode("編集モード").click());
    await mode("実行モード").click(); await page.waitForTimeout(1500);
    await prof("全て折りたたむ", () => btn("全て折りたたむ").click());
    await prof("全て展開", () => page.getByRole("button", { name: /全て(展開|開く)/ }).first().click());
    await mode("編集モード").click(); await page.waitForTimeout(1500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await longPressCard(1);
    await prof("アイテム編集を開く", () => btn("編集").first().click(), null, 1000);
    const d = page.locator('[aria-modal="true"]').last();
    const num = d.getByLabel("ナンバー", { exact: false }).first();
    await num.click(); await page.keyboard.press("End");
    await prof("編集ダイアログ ナンバーに1文字", () => page.keyboard.insertText("1"), null, 1000);
    await page.keyboard.press("Backspace"); await page.waitForTimeout(600);
    await closeAny();
    // add an item: the confirmation, then the save
    await btn("アイテム追加").first().click(); await page.waitForTimeout(800);
    const f = async (ph, text) => { const el = page.getByPlaceholder(ph, { exact: true }).first(); await el.click(); if (text) await page.keyboard.insertText(text); };
    await f("サークル名", "測定用サークル");
    await f("新刊セット", "測定用タイトル");
    await page.locator("select").filter({ hasText: "任意の値を入力" }).first().selectOption({ index: 1 });
    await page.getByPlaceholder("A-01a", { exact: true }).first().click();
    await page.keyboard.insertText("ヤ-10a");
    await prof("アイテム追加 リストに追加", () => btn("リストに追加").click(), null, 2500);
    await approve("アイテム追加", 4000, true);
    await waitSaved();
    await day(2).click().catch(() => {}); await page.waitForTimeout(1000);
    // map <-> list
    await page.getByTitle("マップ表示に切り替え", { exact: true }).first().click();
    await page.locator("canvas").first().waitFor(); await page.waitForTimeout(2500);
    const c = await page.locator("canvas").first().boundingBox();
    const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
    await prof("マップ ドラッグで移動", async () => {
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let i = 1; i <= 20; i++) { await page.mouse.move(cx - i * 12, cy - i * 6); await page.waitForTimeout(16); }
      await page.mouse.up();
    }, null, 1500);
    await prof("リスト表示へ戻る", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 1500);
    // layout switch in the settings
    await menu(); await page.waitForTimeout(400);
    await btn("表示項目の設定").click(); await page.waitForTimeout(800);
    const layout = page.getByRole("group", { name: "レイアウト" }).or(page.getByRole("radiogroup", { name: "レイアウト" }));
    const lb = layout.first().getByRole("button").or(layout.first().getByRole("radio"));
    const pressed = await lb.evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-checked") === "true" || e.checked));
    const other = pressed === 0 ? 1 : 0;
    await prof("設定 レイアウトを切替", () => lb.nth(other).click({ force: true }), null, 2000);
    await prof("設定 レイアウトを戻す", () => lb.nth(pressed < 0 ? 0 : pressed).click({ force: true }), null, 2000);
    await btn("設定を閉じる").click(); await page.waitForTimeout(600);
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
