import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const [outDir, kind, eventXlsx] = process.argv.slice(2);
const phone = kind === "phone";
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const throttle = Number(process.env.CPU || (phone ? 4 : 1));
fs.mkdirSync(outDir, { recursive: true });
const profile = path.join(outDir, "profile-" + kind);
fs.rmSync(profile, { recursive: true, force: true });
const context = await chromium.launchPersistentContext(
  profile,
  phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block" }
    : { viewport: { width: 1280, height: 800 }, serviceWorkers: "block" },
);
await context.addInitScript(() => {
  const p = (window.__p = { ev: [], lt: [], laf: [], st: [] });
  const ob = (type, fn, extra = {}) => {
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...extra });
    } catch {}
  };
  ob("event", (e) => p.ev.push({ n: e.name, s: e.startTime, d: e.duration, wait: e.processingStart - e.startTime, run: e.processingEnd - e.processingStart }), { durationThreshold: 16 });
  ob("longtask", (e) => p.lt.push({ s: e.startTime, d: e.duration }));
  ob("long-animation-frame", (e) => p.laf.push({ s: e.startTime, d: e.duration, block: e.blockingDuration }));
  let last = null;
  setInterval(() => {
    const el = document.querySelector('[role="status"][aria-label]');
    const label = el ? el.getAttribute("aria-label") : "none";
    if (label !== last) {
      last = label;
      p.st.push({ t: performance.now(), label });
    }
  }, 16);
});
const page = context.pages()[0] ?? (await context.newPage());
page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 200)));
page.setDefaultTimeout(5000);
const cdp = await context.newCDPSession(page);
const results = [];
const settle = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now())))));
const reset = () =>
  page.evaluate(() => {
    const p = window.__p;
    p.ev.length = 0;
    p.lt.length = 0;
    p.laf.length = 0;
    p.st.length = 0;
    return performance.now();
  });
const dump = async (label) => {
  const list = await page.getByRole("button").evaluateAll((els) =>
    els
      .filter((e) => e.offsetParent !== null)
      .slice(0, 70)
      .map((e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").trim().slice(0, 24)),
  );
  console.log("DUMP", label, JSON.stringify(list));
};
// name: label. act: the user input. done: optional wait for the result. quiet: ms to keep collecting afterwards.
const measure = async (name, act, done, quiet = 500) => {
  try {
    const p0 = await reset();
    const n0 = performance.now();
    await act();
    if (done) await done();
    const pDone = await settle();
    const n1 = performance.now();
    await page.waitForTimeout(quiet);
    const d = await page.evaluate(() => window.__p);
    const firstEv = d.ev.length ? Math.min(...d.ev.map((e) => e.s)) : null;
    const evMax = d.ev.length ? Math.max(...d.ev.map((e) => e.d)) : 0;
    const worst = d.ev.slice().sort((a, b) => b.d - a.d)[0];
    const ends = [...d.ev.map((e) => e.s + e.d), ...d.laf.map((e) => e.s + e.d), ...d.lt.map((e) => e.s + e.d)];
    const busyEnd = ends.length ? Math.max(...ends) : null;
    const lafMax = d.laf.length ? Math.max(...d.laf.map((e) => e.d)) : 0;
    const lafSum = d.laf.reduce((a, e) => a + e.d, 0);
    const saving = d.st.find((s) => s.label !== "保存済み" && s.label !== "none" && !s.label.startsWith("保存済み"));
    const saved = saving ? d.st.find((s) => s.t > saving.t && (s.label.startsWith("保存済み") || s.label === "none")) : null;
    const r = {
      name,
      evMax: Math.round(evMax),
      evName: worst?.n ?? "",
      evRun: worst ? Math.round(worst.run) : 0,
      lafMax: Math.round(lafMax),
      lafSum: Math.round(lafSum),
      busy: firstEv != null && busyEnd != null ? Math.round(busyEnd - firstEv) : 0,
      node: Math.round(n1 - n0),
      page: Math.round(pDone - p0),
      save: saving && saved && firstEv != null ? Math.round(saved.t - firstEv) : saving ? "unfinished" : "",
    };
    results.push(r);
    console.log("M", JSON.stringify(r));
    return r;
  } catch (e) {
    console.log("FAILSTEP", name, String(e).split("\n")[0].slice(0, 220));
    results.push({ name, fail: String(e).split("\n")[0].slice(0, 160) });
    await page.screenshot({ path: path.join(outDir, `${kind}-fail-${results.length}.png`) }).catch(() => {});
    await dump(name);
    return null;
  }
};
const section = async (name, fn) => {
  if (!want(name)) return;
  console.log("SECTION", name);
  try {
    await fn();
  } catch (e) {
    console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220));
  }
};
const btn = (name, exact = true) => page.getByRole("button", { name, exact });
const esc = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
};
const closeAny = async () => {
  for (let i = 0; i < 3; i++) {
    if (!(await page.locator('[aria-modal="true"]').count())) break;
    if (i === 0) console.log("OPENDIALOG", JSON.stringify(await page.locator('[aria-modal="true"]').last().getByRole("button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 20)))));
    await esc();
    const dis = page.getByRole("button", { name: /^破棄/ });
    if (await dis.count()) await dis.first().click({ timeout: 2000 }).catch(() => {});
    const c = page.locator('[aria-modal="true"]').last().getByRole("button", { name: /^(キャンセル|閉じる|破棄|×)/ });
    if (await c.count()) await c.first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
};
const mode = (m) => page.getByRole("group", { name: "モード切替" }).getByRole("button", { name: m, exact: true });
const menu = () => btn("メインメニュー").click();
const cards = () => page.locator("[data-item-id]");

try {
  // ---- setup -------------------------------------------------------------
  let n0 = performance.now();
  await page.goto("http://127.0.0.1:4190/");
  await page.locator("#loading-screen").waitFor({ state: "hidden" });
  console.log("T cold-start(empty)", Math.round(performance.now() - n0));
  await page.waitForTimeout(800);
  await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
  const restore = page.getByRole("dialog").last();
  n0 = performance.now();
  await restore.getByRole("button", { name: "別名で復元", exact: true }).click();
  await page.getByRole("button", { name: /^2日目/ }).first().waitFor({ timeout: 90000 });
  console.log("T restore-xlsx", Math.round(performance.now() - n0));
  await page.waitForTimeout(3000);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  console.log("CPU", throttle);

  await section("start", async () => {
    n0 = performance.now();
    await page.reload();
    await page.locator("#loading-screen").waitFor({ state: "hidden" });
    const tHidden = Math.round(performance.now() - n0);
    await page.getByText(/（復元）/).first().waitFor({ timeout: 60000 });
    console.log("T reload: loading-hidden", tHidden, "event-list", Math.round(performance.now() - n0));
    await page.waitForTimeout(1000);
    await measure("イベントを開く", () => page.getByText(/（復元）/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 1500);
    const laf = await page.evaluate(() => window.__p.laf.map((e) => Math.round(e.d)).filter((d) => d > 100));
    console.log("T reload long frames", JSON.stringify(laf));
    await page.waitForTimeout(1500);
  });
  console.log("INFO", JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, nodes: document.querySelectorAll("*").length, h: document.documentElement.scrollHeight }))));
  await dump("home");

  const day = (n) => page.getByRole("button", { name: new RegExp("^" + n + "日目") }).first();
  const dlgCancel = async () => {
    const d = page.locator('[aria-modal="true"], [role="dialog"], [role="alertdialog"]').last();
    if (await d.count()) {
      const c = d.getByRole("button", { name: /^(キャンセル|閉じる)$/ });
      if (await c.count()) { await c.first().click().catch(() => {}); await page.waitForTimeout(300); return true; }
    }
    return false;
  };
  const longPress = async (loc) => {
    const b = await loc.boundingBox();
    const x = b.x + Math.min(b.width / 2, 200), y = b.y + b.height / 2;
    if (phone) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await page.waitForTimeout(900);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
    }
  };

  await section("days", async () => {
    await measure("日付 2日目へ", () => day(2).click());
    await measure("日付 1日目へ", () => day(1).click());
    await measure("日付 2日目へ(2回目)", () => day(2).click());
  });
  await day(2).click().catch(() => {});
  await page.waitForTimeout(800);

  await section("modes", async () => {
    await measure("モード 実行へ", () => mode("実行モード").click());
    await measure("モード 編集へ", () => mode("編集モード").click());
    await measure("モード 実行へ(2回目)", () => mode("実行モード").click());
    await measure("モード 編集へ(2回目)", () => mode("編集モード").click());
    console.log("INFO edit", JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, nodes: document.querySelectorAll("*").length, h: document.documentElement.scrollHeight }))));
  });

  await section("scroll", async () => {
    for (const m of ["編集モード", "実行モード"]) {
      await mode(m).click();
      await page.waitForTimeout(800);
      await measure(`スクロール ${m} 下へ40回`, async () => {
        await page.mouse.move(phone ? 195 : 400, 500);
        for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(30); }
      }, null, 600);
      await measure(`スクロール ${m} 先頭へ`, () => page.evaluate(() => window.scrollTo(0, 0)), null, 600);
    }
  });

  await section("execute", async () => {
    await mode("実行モード").click();
    await page.waitForTimeout(800);
    console.log("INFO exec", JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, nodes: document.querySelectorAll("*").length, h: document.documentElement.scrollHeight }))));
    const status = page.getByRole("button", { name: /^Current status/ });
    for (let i = 0; i < 4; i++) {
      const s = status.nth(2);
      const before = await s.getAttribute("aria-label");
      await measure(`購入状態を押す(${i + 1}) ${before.slice(16, 20)}`, () => s.click(), null, 2500);
      if (await dlgCancel()) console.log("NOTE dialog after status", i);
    }
    await measure("購入状態を長押し(メニュー)", () => longPress(status.nth(2)), null, 800);
    await dump("status-longpress");
    const opt = page.getByRole("button", { name: /に変更$/ });
    console.log("OPTS", JSON.stringify(await opt.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))));
    if (await opt.count()) await measure("メニューから購入状態を選ぶ", () => opt.first().click(), null, 2500);
    await dlgCancel(); await esc();
    const qty = page.getByLabel("購入予定数量").nth(2);
    await measure("数量を2に変更", () => qty.selectOption({ index: 2 }), null, 2500);
    await dump("qty-changed");
    await dlgCancel();
    await measure("数量を戻す", () => qty.selectOption({ index: 1 }), null, 2500);
    await dlgCancel();
    const price = page.getByLabel("購入金額").nth(2);
    await measure("金額欄にフォーカス", () => price.click());
    await measure("金額を3文字入力", () => page.keyboard.type("123", { delay: 80 }), null, 2500);
    await measure("金額を3文字削除", async () => { for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace", { delay: 60 }); }, null, 2500);
    await measure("金額欄からフォーカスを外す", () => page.keyboard.press("Tab"), null, 2500);
    const memo = page.getByLabel("利用者メモ").nth(2);
    await measure("メモ欄にフォーカス", () => memo.click());
    await measure("メモを5文字入力", () => page.keyboard.type("abcde", { delay: 80 }), null, 2500);
    await measure("メモを5文字削除", async () => { for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace", { delay: 60 }); }, null, 2500);
    await measure("メモ欄からフォーカスを外す", () => page.keyboard.press("Tab"), null, 2500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await measure("スペースの一括 全購入", () => btn("全購入").first().click(), null, 2500);
    await dlgCancel();
    await measure("スペースの一括 全購入(戻す)", () => btn("全購入").first().click(), null, 2500);
    await dlgCancel();
    await measure("次のスペースを展開", () => btn("スペースを閉じて次のスペースを展開").first().click(), null, 1500);
    await measure("スペースにアイテムを追加(開く)", () => btn("このスペースにアイテムを追加").first().click(), null, 800);
    await measure("スペースにアイテムを追加(閉じる)", () => closeAny(), null, 600);
    await measure("スペース見出しを折りたたむ", () => page.getByText(/^▼/).first().click(), null, 800);
    await measure("全て折りたたむ", () => btn("全て折りたたむ").click(), null, 1500);
    await dump("collapsed");
    await measure("全て展開", () => page.getByRole("button", { name: /全て(展開|開く)/ }).first().click(), null, 1500);
    await measure("巡回順へ切替", () => btn("巡回順").click(), null, 1500);
    await dump("route-order");
    await measure("スペース別へ切替", () => btn("スペース別").click(), null, 1500);
  });
  await closeAny();

  await section("edit", async () => {
    await mode("編集モード").click();
    await page.waitForTimeout(800);
    await page.evaluate(() => window.scrollTo(0, 0));
    await dump("edit");
    const boxes = page.locator('[data-item-id] input[type="checkbox"]');
    console.log("BOXES", await boxes.count());
    await measure("選択 1件目", () => boxes.nth(0).click({ force: true }));
    await measure("選択 2件目", () => boxes.nth(1).click({ force: true }));
    await measure("範囲選択 Shift+8件目", () => boxes.nth(7).click({ force: true, modifiers: ["Shift"] }));
    await dump("edit-selected");
    const sort = page.locator('button[title^="ナンバーで"]').first();
    if (await sort.count()) { await measure("番号で並べ替え", () => sort.click(), null, 3000); await dlgCancel(); }
    const clear = page.locator('button[title="選択を解除"]').first();
    if (await clear.count()) await measure("選択を解除", () => clear.click(), null, 800);
    await measure("カードを長押し(メニュー)", () => longPress(cards().nth(1)), null, 800);
    await dump("card-menu");
    const edit = btn("編集");
    if (await edit.count()) {
      await measure("アイテム編集を開く", () => edit.first().click(), null, 800);
      const d = page.locator('[aria-modal="true"]').last();
      const tb = d.getByRole("textbox").first();
      if (await tb.count()) { await tb.click(); await measure("編集ダイアログで5文字入力", () => page.keyboard.type("abcde", { delay: 80 }), null, 600); }
      await measure("アイテム編集を閉じる", async () => { await dlgCancel(); await page.waitForTimeout(300); const x = btn("破棄する").or(btn("破棄")); if (await x.count()) await x.first().click(); }, null, 800);
    }
    await closeAny(); await esc();
    await longPress(cards().nth(2));
    await measure("アイテム編集を開く(2回目)", () => btn("編集").first().click(), null, 800);
    await measure("アイテム編集を閉じる(2回目)", () => closeAny(), null, 600);
    await longPress(cards().nth(3));
    await measure("アイテム編集を開く(3回目)", () => btn("編集").first().click(), null, 800);
    await measure("アイテム編集を閉じる(3回目)", () => closeAny(), null, 600);
    await measure("アイテム追加の画面を開く", () => btn("アイテム追加").first().click(), null, 800);
    await measure("アイテム追加から2日目へ戻る", () => day(2).click(), null, 800);
  });
  await closeAny();

  await section("search", async () => {
    await measure("検索を開く", () => btn("検索").click());
    const box = page.getByPlaceholder("検索...");
    await box.click();
    await measure("検索に1文字目", () => page.keyboard.type("a"), null, 1200);
    await measure("検索に2〜4文字目", () => page.keyboard.type("bcd", { delay: 100 }), null, 1200);
    await measure("検索を全部消す", async () => { for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace", { delay: 80 }); }, null, 1200);
    await measure("検索に日本語を貼り付け", () => page.keyboard.insertText("お姉"), null, 1200);
    await dump("search");
    const next = page.getByRole("button", { name: /次を検索|次へ/ });
    if (await next.count()) { for (let i = 0; i < 3; i++) await measure(`次を検索(${i + 1})`, () => next.first().click(), null, 800); }
    await measure("検索を閉じる", async () => { await box.fill(""); await btn("検索").click(); }, null, 600);
  });

  await section("menu", async () => {
    await measure("メインメニューを開く", () => menu(), null, 600);
    await dump("menu");
    await measure("メインメニューを閉じる", () => btn("メインメニューを閉じる").click(), null, 600);
    await menu();
    await measure("設定を開く", () => btn("表示項目の設定").click(), null, 800);
    await dump("settings");
    const theme = page.getByRole("group", { name: "テーマ" }).or(page.getByRole("radiogroup", { name: "テーマ" }));
    console.log("THEME", JSON.stringify(await theme.getByRole("button").or(theme.getByRole("radio")).evaluateAll((els) => els.map((e) => e.textContent.trim()))));
    const tb = theme.getByRole("button").or(theme.getByRole("radio"));
    if (await tb.count()) {
      await measure("テーマ ダークへ", () => theme.getByText("ダーク").first().click(), null, 1500);
      await measure("テーマ ライトへ", () => theme.getByText("ライト").first().click(), null, 1500);
    }
    await measure("設定を閉じる", () => btn("設定を閉じる").click(), null, 600);
  });
  await closeAny();

  await section("map", async () => {
    await measure("マップ表示へ", () => page.getByTitle("マップ表示に切り替え", { exact: true }).first().click(), () => page.locator("canvas").first().waitFor(), 2500);
    await dump("map");
    await measure("マップ全体を表示", () => btn("マップ全体を表示").click(), null, 1200);
    const c = await page.locator("canvas").first().boundingBox();
    const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
    await page.mouse.move(cx, cy);
    await measure("マップ 拡大10回", async () => { for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(40); } }, null, 1000);
    await measure("マップ ドラッグで移動", async () => {
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let i = 1; i <= 20; i++) { await page.mouse.move(cx - i * 12, cy - i * 6); await page.waitForTimeout(16); }
      await page.mouse.up();
    }, null, 1000);
    await measure("マップ 縮小10回", async () => { for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 200); await page.waitForTimeout(40); } }, null, 1000);
    await measure("マップのセルを押す", () => page.mouse.click(cx, cy), null, 1000);
    await dump("map-cell");
    await closeAny(); await esc();
    for (const [label, name] of [["訪問リスト", /^訪問(先)?リスト/], ["ブロック定義", /^ブロック定義/], ["ホール定義", /^ホール定義/], ["ホール間移動順序", /^ホール間移動順序/], ["マップ取り込み", /マップ.*取り込み|マップデータ/]]) {
      await menu(); await page.waitForTimeout(400);
      const side = page.getByTestId("app-side-menu");
      const b = side.getByRole("button", { name });
      if (!(await b.count())) { console.log("NOSIDE", label); await dump("side-" + label); await btn("メインメニューを閉じる").click().catch(() => {}); continue; }
      await measure(`${label}を開く`, () => b.first().click(), null, 1500);
      await measure(`${label}を閉じる`, async () => {
        const d = page.locator('[role="dialog"]').last();
        const x = d.getByRole("button", { name: /閉じる|キャンセル/ }).first();
        if (await x.count()) await x.click(); else await esc();
      }, null, 800);
      await closeAny();
    }
    await measure("マップで 1日目へ", () => day(1).click(), null, 2000);
    await measure("マップで 2日目へ", () => day(2).click(), null, 2000);
    await dump("map-before-back");
    await measure("リスト表示へ戻る", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 1500);
    await measure("マップ表示へ(2回目)", () => page.getByTitle("マップ表示に切り替え", { exact: true }).first().click(), () => page.locator("canvas").first().waitFor(), 2500);
    await measure("リスト表示へ戻る(2回目)", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 1500);
  });
  await closeAny();

  await section("focus", async () => {
    await measure("モード 集中へ", () => mode("集中モード").click(), null, 1500);
    const resume = page.getByRole("dialog", { name: "集中モードを再開しますか？" });
    if (await resume.count()) { await dump("resume"); await measure("集中モードの再開を選ぶ", () => resume.getByRole("button").last().click(), null, 1500); }
    await dump("focus");
    const status = page.getByRole("button", { name: /^Current status/ });
    if (await status.count()) { await measure("集中 購入状態を押す", () => status.first().click(), null, 2500); await dlgCancel(); await measure("集中 購入状態を押す(2)", () => status.first().click(), null, 2500); await dlgCancel(); }
    await measure("集中 全購入", () => page.getByRole("button", { name: /^全購入/ }).first().click(), null, 2500); await dlgCancel();
    await measure("集中 全購入(戻す)", () => page.getByRole("button", { name: /^全購入/ }).first().click(), null, 2500); await dlgCancel();
    for (let i = 0; i < 3; i++) await measure(`集中 次の訪問先へ(${i + 1})`, () => btn("次の訪問先へ移動").click(), null, 1500);
    await measure("集中 前の訪問先へ", () => btn("前の訪問先へ移動").click(), null, 1500);
    await measure("集中 スペース一覧を開く", () => page.getByRole("button", { name: "スペース一覧を開く" }).click(), null, 1000);
    await measure("集中 スペース一覧を閉じる", () => page.getByRole("button", { name: "スペース一覧を閉じる" }).click(), null, 800);
    await measure("集中 マップを表示", () => page.locator('button[title="マップを表示"]').first().click(), null, 2500);
    await dump("focus-map");
    for (let i = 0; i < 2; i++) await measure(`集中(マップ) 次の訪問先へ(${i + 1})`, () => btn("次の訪問先へ移動").click(), null, 2000);
    await measure("集中 マップを非表示", () => page.locator('button[title="マップを非表示"]').first().click(), null, 1500);
    await measure("集中 新規アイテム追加を開く", () => page.locator('button[title="新規アイテム追加"]').first().click(), null, 800);
    await measure("集中 新規アイテム追加を閉じる", () => closeAny(), null, 600);
    await measure("モード 集中→編集", () => mode("編集モード").click(), null, 1500);
  });
  await closeAny();

  await section("detail", async () => {
    const trans = async (label) => {
      const d = await page.evaluate(() => window.__p);
      const first = d.ev.length ? Math.min(...d.ev.map((e) => e.s)) : d.st[0]?.t;
      console.log("TRANS", label, JSON.stringify(d.st.map((s) => [Math.round(s.t - first), s.label])));
    };
    await mode("実行モード").click();
    await page.waitForTimeout(1000);
    const status = page.getByRole("button", { name: /^Current status/ });
    for (let i = 0; i < 3; i++) {
      await measure(`[詳細] 購入状態を押す(${i + 1})`, () => status.nth(3).click(), null, 3000);
      await trans("status" + i);
      await dlgCancel();
    }
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    const synthPress = async (n) => {
      const pt = await cards().nth(n).evaluate((el) => {
        const r = el.getBoundingClientRect();
        for (let y = r.top + 6; y < r.bottom - 4; y += 6)
          for (let x = r.left + 30; x < r.right - 10; x += 12) {
            const t = document.elementFromPoint(x, y);
            if (t && el.contains(t) && !t.closest("[data-drag-handle], button, input, select, a, label, [data-no-long-press]")) return { x, y };
          }
        return null;
      });
      console.log("PT", JSON.stringify(pt));
      await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
      await page.waitForTimeout(300);
    };
    for (let i = 1; i <= 2; i++) {
      await synthPress(i);
      await measure(`[詳細] アイテム編集を開く(${i})`, () => btn("編集").first().click(), null, 1000);
      await closeAny();
    }
    await synthPress(2);
    await measure("[詳細] アイテム編集を開く(3)", () => btn("編集").first().click(), null, 1000);
    const d = page.locator('[aria-modal="true"]').last();
    console.log("LABELS", JSON.stringify(await d.locator("label").evaluateAll((els) => els.map((e) => e.textContent.trim().slice(0, 12)))));
    for (const [label, key] of [["サークル名", "x"], ["タイトル", "x"], ["ナンバー", "1"], ["ブロック", "あ"], ["備考", "x"]]) {
      const field = d.getByLabel(label, { exact: false }).first();
      if (!(await field.count())) { console.log("NOFIELD", label); continue; }
      await field.click();
      await page.keyboard.press("End");
      await measure(`[詳細] 編集ダイアログ ${label}に1文字`, () => page.keyboard.insertText(key), null, 1200);
      await measure(`[詳細] 編集ダイアログ ${label}を1文字削除`, () => page.keyboard.press("Backspace"), null, 1200);
    }
    await closeAny();
    await menu(); await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click(); await page.waitForTimeout(600);
    await btn("メニュー").first().click(); await page.waitForTimeout(300);
    await measure("[詳細] 出力オプションを開く", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), null, 1500);
    const x = page.locator('[aria-modal="true"]').last();
    console.log("EXPORT", JSON.stringify(await x.locator("label, button").evaluateAll((els) => els.map((e) => e.textContent.trim().slice(0, 16)))));
    const cbs = x.getByRole("checkbox");
    const n = await cbs.count();
    for (let i = 0; i < Math.min(n, 3); i++) {
      await measure(`[詳細] 出力オプション チェック${i + 1}を切替`, () => cbs.nth(i).click({ force: true }), null, 1200);
      await measure(`[詳細] 出力オプション チェック${i + 1}を戻す`, () => cbs.nth(i).click({ force: true }), null, 1200);
    }
    const radios = x.getByRole("radio");
    if (await radios.count() > 1) {
      await measure("[詳細] 出力形式を切替", () => radios.nth(1).click({ force: true }), null, 1200);
      await measure("[詳細] 出力形式を戻す", () => radios.nth(0).click({ force: true }), null, 1200);
    }
    await closeAny();
    await page.getByText(/（復元）/).first().click();
    await cards().first().waitFor({ timeout: 60000 });
  });

  await section("events", async () => {
    await menu(); await page.waitForTimeout(400);
    await measure("イベント一覧画面へ", () => btn("イベント一覧画面へ").click(), null, 1000);
    await measure("イベントの操作メニューを開く", () => btn("メニュー").first().click(), null, 600);
    await dump("event-menu");
    await measure("出力オプションを開く", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), null, 1500);
    await measure("出力オプションを閉じる", () => btn("閉じる").first().click(), null, 600);
    await btn("メニュー").first().click();
    await measure("出力オプションを開く(2回目)", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), null, 1500);
    await measure("出力オプションを閉じる(2回目)", () => btn("閉じる").first().click(), null, 600);
    await closeAny();
    await measure("新規リスト作成へ", () => btn("新規リスト作成").click(), null, 800);
    await measure("イベント一覧へ", () => btn("イベント一覧").click(), null, 800);
    await measure("イベントを開く(2回目)", () => page.getByText(/（復元）/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 1500);
  });
  fs.writeFileSync(path.join(outDir, `${kind}-results.json`), JSON.stringify(results, null, 1));
} catch (e) {
  console.log("FAIL", String(e).slice(0, 600));
  await page.screenshot({ path: path.join(outDir, `${kind}-fail.png`) }).catch(() => {});
}
await context.close();
