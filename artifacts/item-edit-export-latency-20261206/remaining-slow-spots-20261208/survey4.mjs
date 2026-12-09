// Fourth survey: the broad set of operations under heavier data (500 items, several stored events),
// plus operations the earlier surveys never pressed. Works on restored copies in a throwaway browser profile.
// Nothing is written into the repository.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const [outDir, kind, eventXlsx, eventsArg = "3"] = process.argv.slice(2);
const EVENTS = Number(eventsArg);
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(async () => { console.log("WATCHDOG"); try { h?.save(); } catch {} server.kill(); process.exit(2); }, Number(process.env.WATCHDOG_MIN || 50) * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, phone, measure, dump, shot, btn, esc, closeAny, mode, menu, cards, day, waitSaved, longPressCard, save } = h;
  page.on("dialog", (d) => { console.log("NATIVE DIALOG", d.type(), d.message().replace(/\s+/g, " ").slice(0, 120)); d.accept().catch(() => {}); });
  const panelSel = '[role="dialog"], [aria-modal="true"]';
  const throttle = Number(process.env.CPU ?? (phone ? 4 : 1));
  const info = async (label) => console.log("INFO", label, JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, nodes: document.querySelectorAll("*").length, h: document.documentElement.scrollHeight }))));
  // measure, then if the save had not finished inside the quiet time, wait for it and report how long it took.
  const m = async (name, act, done, quiet = 500) => {
    const n0 = performance.now();
    const r = await measure(name, act, done, quiet);
    if (r && r.save === "unfinished" && !(await page.getByRole("button", { name: "確認して保存", exact: true }).count())) {
      await waitSaved(90000);
      console.log("SAVELATE", JSON.stringify({ name, approxMs: Math.round(performance.now() - n0) }));
    }
    return r;
  };
  const section = async (name, fn) => {
    if (!want(name)) return;
    console.log("SECTION", name);
    try { await fn(); } catch (e) { console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220)); await shot("failsection-" + name); }
    await closeAny().catch(() => {});
    await waitSaved(60000);
    save();
  };
  const approve = async (name, quiet = 4000) => {
    await page.waitForTimeout(400);
    const ok = page.getByRole("button", { name: "確認して保存", exact: true });
    if (!(await ok.count())) return false;
    await m(name + " → 確認して保存", () => ok.first().click(), null, quiet);
    return true;
  };
  const dlgCancel = async () => {
    const d = page.locator('[aria-modal="true"], [role="dialog"], [role="alertdialog"]').last();
    if (await d.count()) {
      const c = d.getByRole("button", { name: /^(キャンセル|閉じる)$/ });
      if (await c.count()) { await c.first().click().catch(() => {}); await page.waitForTimeout(300); return true; }
    }
    return false;
  };
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const side = async (name) => {
    await menu();
    await page.waitForTimeout(400);
    await page.getByTestId("app-side-menu").getByRole("button", { name }).first().click();
  };
  const toMap = async () => {
    const b = page.getByTitle("マップ表示に切り替え", { exact: true });
    if (await b.count()) { await b.first().click(); await page.locator("canvas").first().waitFor(); await page.waitForTimeout(1500); }
  };
  const toList = async () => {
    const b = page.locator('button[title*="リスト表示"]');
    if (await b.count()) { await b.first().click(); await cards().first().waitFor(); await page.waitForTimeout(800); }
  };
  const home = async () => { await closeAny().catch(() => {}); await toList().catch(() => {}); await day(2).click().catch(() => {}); await page.waitForTimeout(800); };
  const longPress = async (loc) => {
    const b = await loc.boundingBox();
    const x = b.x + Math.min(b.width / 2, 200), y = b.y + b.height / 2;
    if (phone) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await page.waitForTimeout(900);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else { await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up(); }
  };

  // ---- more stored events (restored at full speed) ----
  await waitSaved(90000);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  for (let i = 1; i < EVENTS; i++) {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    const d = page.getByRole("dialog").last();
    const n0 = performance.now();
    await d.getByRole("button", { name: "別名で復元", exact: true }).click();
    await day(2).waitFor({ timeout: 180000 });
    await waitSaved(180000);
    console.log("T extra-restore", i, Math.round(performance.now() - n0));
    await page.waitForTimeout(1500);
  }
  await goEventList();
  console.log("STORED EVENTS", await btn("メニュー").count());
  await page.getByText(/（復元/).first().click();
  await cards().first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await home();
  await info("start");

  await section("days", async () => {
    await m("日付 1日目へ", () => day(1).click(), null, 2500);
    await m("日付 2日目へ", () => day(2).click(), null, 2500);
    await m("日付 1日目へ(2回目)", () => day(1).click(), null, 2500);
    await m("日付 2日目へ(2回目)", () => day(2).click(), null, 2500);
  });

  await section("modes", async () => {
    await m("モード 実行へ", () => mode("実行モード").click(), null, 2500);
    await info("exec");
    await m("モード 編集へ", () => mode("編集モード").click(), null, 2500);
    await info("edit");
    await m("モード 実行へ(2回目)", () => mode("実行モード").click(), null, 2500);
    await m("モード 編集へ(2回目)", () => mode("編集モード").click(), null, 2500);
  });

  await section("scroll", async () => {
    for (const md of ["編集モード", "実行モード"]) {
      await mode(md).click();
      await page.waitForTimeout(1000);
      await m(`スクロール ${md} 下へ40回`, async () => {
        await page.mouse.move(phone ? 195 : 400, 500);
        for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(30); }
      }, null, 600);
      await m(`スクロール ${md} 末尾へ飛ぶ`, () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)), null, 800);
      await m(`スクロール ${md} 先頭へ`, () => page.evaluate(() => window.scrollTo(0, 0)), null, 800);
    }
  });

  await section("execute", async () => {
    await mode("実行モード").click();
    await page.waitForTimeout(1000);
    const status = page.getByRole("button", { name: /^Current status/ });
    for (let i = 0; i < 3; i++) { await m(`購入状態を押す(${i + 1})`, () => status.nth(2).click(), null, 2500); await dlgCancel(); }
    await m("購入状態を長押し(メニュー)", () => longPress(status.nth(2)), null, 800);
    const opt = page.getByRole("button", { name: /に変更$/ });
    if (await opt.count()) await m("メニューから購入状態を選ぶ", () => opt.first().click(), null, 2500);
    await dlgCancel(); await esc();
    const qty = page.getByLabel("購入予定数量").nth(2);
    await m("数量を2に変更", () => qty.selectOption({ index: 2 }), null, 2500); await dlgCancel();
    await m("数量を戻す", () => qty.selectOption({ index: 1 }), null, 2500); await dlgCancel();
    const price = page.getByLabel("購入金額").nth(2);
    await m("金額欄にフォーカス", () => price.click());
    await m("金額を3文字入力", () => page.keyboard.type("123", { delay: 80 }), null, 2500);
    await m("金額を3文字削除", async () => { for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace", { delay: 60 }); }, null, 2500);
    await m("金額欄からフォーカスを外す", () => page.keyboard.press("Tab"), null, 2500);
    const memo = page.getByLabel("利用者メモ").nth(2);
    await m("メモ欄にフォーカス", () => memo.click());
    await m("メモを5文字入力", () => page.keyboard.type("abcde", { delay: 80 }), null, 2500);
    await m("メモを5文字削除", async () => { for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace", { delay: 60 }); }, null, 2500);
    await m("メモ欄からフォーカスを外す", () => page.keyboard.press("Tab"), null, 2500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await m("スペースの一括 全購入", () => btn("全購入").first().click(), null, 2500); await dlgCancel();
    await m("スペースの一括 全購入(戻す)", () => btn("全購入").first().click(), null, 2500); await dlgCancel();
    await m("次のスペースを展開", () => btn("スペースを閉じて次のスペースを展開").first().click(), null, 1500);
    await m("スペース見出しを折りたたむ", () => page.getByText(/^▼/).first().click(), null, 1500);
    await m("全て折りたたむ", () => btn("全て折りたたむ").click(), null, 2500);
    await m("全て展開", () => page.getByRole("button", { name: /全て(展開|開く)/ }).first().click(), null, 2500);
    await m("巡回順へ切替", () => btn("巡回順").click(), null, 2500);
    await m("スペース別へ切替", () => btn("スペース別").click(), null, 2500);
  });

  await section("filter", async () => {
    await mode("実行モード").click();
    await page.waitForTimeout(1000);
    const f = page.getByTitle("購入状態フィルタ切替");
    console.log("FILTER count", await f.count());
    for (let i = 0; i < ((await f.count()) ? 5 : 0); i++) {
      const label = ((await f.first().getAttribute("aria-label")) || "").slice(-12);
      await m(`購入状態フィルタ切替(${i + 1}) ${label}`, () => f.first().click(), null, 2000);
    }
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    console.log("FILTER count(edit)", await f.count());
    if (await f.count()) for (let i = 0; i < 5; i++) await m(`[編集] 購入状態フィルタ切替(${i + 1})`, () => f.first().click(), null, 2000);
  });

  await section("spacenav", async () => {
    await home();
    const setNav = async (on) => {
      await menu(); await page.waitForTimeout(400);
      await btn("表示項目の設定").click(); await page.waitForTimeout(600);
      const boxes = page.locator('[id$="-navigator"] input[type="checkbox"]');
      const k = await boxes.count();
      console.log("NAV settings", k, JSON.stringify(await boxes.evaluateAll((els) => els.map((e) => [(e.closest("label")?.textContent || "").trim().slice(0, 20), e.checked]))));
      for (let i = 0; i < k; i++) if ((await boxes.nth(i).isChecked()) !== on) { await boxes.nth(i).scrollIntoViewIfNeeded().catch(() => {}); await m(`スペースナビの設定 ${i + 1} を${on ? "入れる" : "切る"}`, () => boxes.nth(i).click({ force: true }), null, 1500); }
      await btn("設定を閉じる").click(); await page.waitForTimeout(600);
    };
    await setNav(true);
    for (const md of ["実行モード", "編集モード"]) {
      await mode(md).click();
      await page.waitForTimeout(1200);
      const rail = page.getByLabel("スペースナビゲーション", { exact: true });
      const n = (await rail.count()) ? await rail.first().getByRole("button").count() : 0;
      console.log("SPACENAV", md, "rail", await rail.count(), "buttons", n);
      if (n > 3) {
        const b = rail.first().getByRole("button");
        await m(`[${md}] スペースナビ 中ほどを押す`, () => b.nth(Math.floor(n / 2)).click({ force: true }), null, 1500); await closeAny();
        await m(`[${md}] スペースナビ 末尾を押す`, () => b.nth(n - 1).click({ force: true }), null, 1500); await closeAny();
        await m(`[${md}] スペースナビ 2番目を押す`, () => b.nth(1).click({ force: true }), null, 1500); await closeAny();
      }
      const open = page.getByRole("button", { name: "スペース一覧を開く" });
      console.log("PICKER button", md, await open.count());
      if (await open.count()) {
        await m(`[${md}] スペース一覧を開く`, () => open.first().click(), null, 1200);
        const list = page.getByLabel("スペース一覧", { exact: true });
        const eb = list.getByRole("button");
        const en = await eb.count();
        console.log("PICKER entries", en);
        if (en > 6) { await m(`[${md}] スペース一覧 中ほどを選ぶ`, () => eb.nth(Math.floor(en / 2)).click({ force: true }), null, 1500); await closeAny(); }
        const close = page.getByRole("button", { name: "スペース一覧を閉じる" });
        if (await close.count()) await m(`[${md}] スペース一覧を閉じる`, () => close.click(), null, 800);
      }
    }
    await mode("編集モード").click(); await page.waitForTimeout(800);
    await setNav(false);
    await page.evaluate(() => window.scrollTo(0, 0));
  });

  await section("groupmove", async () => {
    await home();
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.scrollTo(0, 0));
    const fold = btn("全て折りたたむ");
    console.log("FOLD(edit)", await fold.count());
    if (await fold.count()) await m("[編集] 全て折りたたむ", () => fold.click(), null, 2500);
    const down = page.getByRole("button", { name: "グループを下に移動", exact: true });
    const up = page.getByRole("button", { name: "グループを上に移動", exact: true });
    console.log("GROUPMOVE", await down.count(), await up.count());
    if ((await down.count()) > 3) {
      await m("[編集] グループを下に移動", () => down.nth(1).click(), null, 3000); await approve("group-down"); await waitSaved();
      await m("[編集] グループを上に移動", () => up.nth(2).click(), null, 3000); await approve("group-up"); await waitSaved();
    }
    const unfold = page.getByRole("button", { name: /全て(展開|開く)/ });
    if (await unfold.count()) await m("[編集] 全て展開", () => unfold.first().click(), null, 2500);
  });

  await section("edit", async () => {
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.scrollTo(0, 0));
    const boxes = page.locator('[data-item-id] input[type="checkbox"]');
    console.log("BOXES", await boxes.count());
    await m("選択 1件目", () => boxes.nth(0).click({ force: true }));
    await m("選択 2件目", () => boxes.nth(1).click({ force: true }));
    await m("範囲選択 Shift+8件目", () => boxes.nth(7).click({ force: true, modifiers: ["Shift"] }));
    const far = Math.min((await boxes.count()) - 1, 60);
    await m(`範囲選択 Shift+${far + 1}件目`, () => boxes.nth(far).click({ force: true, modifiers: ["Shift"] }), null, 1200);
    const sort = page.locator('button[title^="ナンバーで"]').first();
    if (await sort.count()) { await m("番号で並べ替え", () => sort.click(), null, 3000); await dlgCancel(); await approve("sort"); await waitSaved(); }
    const clear = page.locator('button[title="選択を解除"]').first();
    if (await clear.count()) await m("選択を解除", () => clear.click(), null, 1200);
    await longPressCard(1);
    await m("アイテム編集を開く", () => btn("編集").first().click(), null, 1000);
    const d = page.locator('[aria-modal="true"]').last();
    for (const [label, key] of [["タイトル", "x"], ["ナンバー", "1"], ["ブロック", "あ"]]) {
      const field = d.getByLabel(label, { exact: false }).first();
      if (!(await field.count())) { console.log("NOFIELD", label); continue; }
      await field.click();
      await page.keyboard.press("End");
      await m(`編集ダイアログ ${label}に1文字`, () => page.keyboard.insertText(key), null, 1200);
      await m(`編集ダイアログ ${label}を1文字削除`, () => page.keyboard.press("Backspace"), null, 1200);
    }
    await closeAny();
    for (const i of [2, 3]) {
      await longPressCard(i);
      await m(`アイテム編集を開く(${i})`, () => btn("編集").first().click(), null, 1000);
      await closeAny();
    }
  });

  await section("itemsave", async () => {
    await home();
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    const openEdit = async (n) => { await longPressCard(n); await btn("編集").first().click(); await page.waitForTimeout(700); return page.locator('[aria-modal="true"]').last(); };
    const saveBtn = (d) => d.getByRole("button", { name: "保存", exact: true });
    for (const i of [1, 2]) {
      const d = await openEdit(i);
      await d.getByLabel("タイトル", { exact: false }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("x");
      await m(`アイテム編集 保存（タイトルだけ変更）(${i})`, () => saveBtn(d).click(), null, 3000);
      await approve("title-save"); await waitSaved();
    }
    {
      const d = await openEdit(2);
      await d.getByLabel("ナンバー", { exact: false }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("1");
      await m("アイテム編集 保存（ナンバー変更）", () => saveBtn(d).click(), null, 3000);
      await approve("number-save"); await closeAny(); await waitSaved();
    }
    {
      const d = await openEdit(3);
      const pr = d.locator("select").filter({ hasText: "最優先" }).first();
      await m("アイテム編集 優先度を選ぶ", () => pr.selectOption({ index: 1 }), null, 800);
      await m("アイテム編集 保存（優先度変更）", () => saveBtn(d).click(), null, 3000);
      await approve("priority-save"); await closeAny(); await waitSaved();
    }
  });

  await section("move", async () => {
    await home();
    await mode("編集モード").click();
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.scrollTo(0, 0));
    const down = page.getByRole("button", { name: "下に移動", exact: true });
    const up = page.getByRole("button", { name: "上に移動", exact: true });
    await m("カードを下に移動(1)", () => down.nth(1).click(), null, 2500);
    await m("カードを下に移動(2)", () => down.nth(2).click(), null, 2500);
    await m("カードを上に移動", () => up.nth(3).click(), null, 2500);
    const boxes = page.locator('[data-item-id] input[type="checkbox"]');
    await boxes.nth(4).click({ force: true });
    await boxes.nth(5).click({ force: true });
    await page.waitForTimeout(300);
    const back = page.getByRole("button", { name: /^選択したアイテムを実行列から戻す/ });
    if (await back.count()) { await m("選択2件を実行列から候補列へ戻す", () => back.first().click(), null, 3000); await approve("back"); await waitSaved(); }
    const clear = page.locator('button[title="選択を解除"]').first();
    if (await clear.count()) await clear.click().catch(() => {});
    await waitSaved();
    if (!phone) {
      const handle = page.locator("[data-item-id] [data-drag-handle]");
      if (await handle.count()) {
        const a = await handle.nth(1).boundingBox();
        const b = await handle.nth(5).boundingBox();
        await m("カードをドラッグで4件下へ（掴む〜落とす）", async () => {
          await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
          await page.mouse.down();
          for (let i = 1; i <= 15; i++) { await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + ((b.y - a.y + 30) * i) / 15); await page.waitForTimeout(30); }
          await page.mouse.up();
        }, null, 3000);
        await waitSaved();
      }
    }
  });

  await section("delete", async () => {
    await home();
    await longPressCard(6);
    await m("カードメニューの削除を押す", () => btn("削除").first().click(), null, 800);
    await m("削除を確定", () => btn("Yes").first().click(), null, 3000);
    await approve("delete"); await waitSaved();
  });

  await section("add", async () => {
    await home();
    await m("アイテム追加の画面を開く", () => btn("アイテム追加").first().click(), null, 1000);
    const f = async (ph, text) => { const el = page.getByPlaceholder(ph, { exact: true }).first(); await el.click(); if (text) await page.keyboard.insertText(text); };
    await f("サークル名", "測定用サークル");
    await f("新刊セット", "測定用タイトル");
    await page.locator("select").filter({ hasText: "任意の値を入力" }).first().selectOption({ index: 1 });
    await m("アイテム追加 ブロック-ナンバーを3文字入力", async () => { await page.getByPlaceholder("A-01a", { exact: true }).first().click(); await page.keyboard.type("ヤ-1", { delay: 80 }); }, null, 800);
    await page.keyboard.insertText("0a");
    await m("アイテム追加 リストに追加", () => btn("リストに追加").click(), null, 3500);
    await approve("add"); await waitSaved();
    await m("アイテム追加から2日目へ戻る", () => day(2).click(), null, 1500);
  });

  await section("search", async () => {
    await home();
    await m("検索を開く", () => btn("検索").click(), null, 800);
    const box = page.getByPlaceholder("検索...");
    await box.click();
    await m("検索に1文字目", () => page.keyboard.type("a"), null, 1200);
    await m("検索に2〜4文字目", () => page.keyboard.type("bcd", { delay: 100 }), null, 1200);
    await m("検索を全部消す", async () => { for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace", { delay: 80 }); }, null, 1200);
    await m("検索に日本語を貼り付け", () => page.keyboard.insertText("測定"), null, 1500);
    const next = page.getByRole("button", { name: /次を検索|次へ/ });
    if (await next.count()) for (let i = 0; i < 3; i++) await m(`次を検索(${i + 1})`, () => next.first().click(), null, 1000);
    await m("検索を閉じる", async () => { await box.fill(""); await btn("検索").click(); }, null, 800);
  });

  await section("menu", async () => {
    await home();
    await m("メインメニューを開く", () => menu(), null, 800);
    await m("メインメニューを閉じる", () => btn("メインメニューを閉じる").click(), null, 800);
    await menu();
    await m("設定を開く", () => btn("表示項目の設定").click(), null, 1000);
    const scope = page.locator('nav[aria-label="設定の分類"] + div');
    const lab = (e) => (e.getAttribute("aria-label") || e.closest("label")?.textContent || e.id || "").trim().replace(/\s+/g, " ").slice(0, 26);
    const toggles = scope.locator('input[type="checkbox"]');
    const n = await toggles.count();
    console.log("SETTINGS checkboxes", n, JSON.stringify(await toggles.evaluateAll((els, f) => els.map((e) => (e.getAttribute("aria-label") || e.closest("label")?.textContent || e.id || "").trim().replace(/\s+/g, " ").slice(0, 26)))));
    for (let i = 0; i < Math.min(n, 40); i++) {
      const label = await toggles.nth(i).evaluate(lab);
      await toggles.nth(i).scrollIntoViewIfNeeded().catch(() => {});
      await m(`設定 切替 ${i + 1} ${label}`, () => toggles.nth(i).click({ force: true }), null, 1200);
      await m(`設定 戻す ${i + 1} ${label}`, () => toggles.nth(i).click({ force: true }), null, 1200);
    }
    const radios = scope.locator('input[type="radio"]');
    const rn = await radios.count();
    const rinfo = await radios.evaluateAll((els) => els.map((e) => ({ name: e.name, checked: e.checked, label: (e.getAttribute("aria-label") || e.closest("label")?.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 20) })));
    console.log("SETTINGS radios", rn, JSON.stringify(rinfo));
    for (let i = 0; i < rn; i++) {
      if (rinfo[i].checked) continue;
      const back = rinfo.findIndex((r) => r.name === rinfo[i].name && r.checked);
      await radios.nth(i).scrollIntoViewIfNeeded().catch(() => {});
      await m(`設定 選択 ${rinfo[i].name}=${rinfo[i].label}`, () => radios.nth(i).click({ force: true }), null, 1500);
      if (back >= 0) await m(`設定 選択を戻す ${rinfo[i].name}`, () => radios.nth(back).click({ force: true }), null, 1500);
    }
    const selects = scope.locator("select");
    for (let i = 0; i < (await selects.count()); i++) {
      const cur = await selects.nth(i).evaluate((e) => ({ i: e.selectedIndex, n: e.options.length, label: (e.getAttribute("aria-label") || e.id || "").slice(0, 20) }));
      if (cur.n < 2) continue;
      await m(`設定 一覧 ${cur.label} を変更`, () => selects.nth(i).selectOption({ index: (cur.i + 1) % cur.n }), null, 1500);
      await m(`設定 一覧 ${cur.label} を戻す`, () => selects.nth(i).selectOption({ index: cur.i }), null, 1500);
    }
    const layout = page.getByRole("group", { name: "レイアウト" }).or(page.getByRole("radiogroup", { name: "レイアウト" }));
    if (await layout.count()) {
      const lb = layout.first().getByRole("button").or(layout.first().getByRole("radio"));
      const ln = await lb.count();
      const pressed = await lb.evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-checked") === "true" || e.checked));
      console.log("LAYOUT", ln, pressed);
      for (let i = 0; i < ln; i++) if (i !== pressed) await m(`設定 レイアウト ${i + 1}へ`, () => lb.nth(i).click({ force: true }), null, 2000);
      if (pressed >= 0) await m("設定 レイアウトを戻す", () => lb.nth(pressed).click({ force: true }), null, 2000);
    }
    const theme = page.getByRole("group", { name: "テーマ" }).or(page.getByRole("radiogroup", { name: "テーマ" }));
    if (await theme.count()) {
      await m("テーマ ダークへ", () => theme.getByText("ダーク").first().click(), null, 1500);
      await m("テーマ ライトへ", () => theme.getByText("ライト").first().click(), null, 1500);
    }
    await m("設定を閉じる", () => btn("設定を閉じる").click(), null, 800);
  });

  await section("map", async () => {
    await home();
    await m("マップ表示へ", () => page.getByTitle("マップ表示に切り替え", { exact: true }).first().click(), () => page.locator("canvas").first().waitFor(), 2500);
    await m("マップ全体を表示", () => btn("マップ全体を表示").click(), null, 1200);
    const c = await page.locator("canvas").first().boundingBox();
    const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
    await page.mouse.move(cx, cy);
    await m("マップ 拡大10回", async () => { for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(40); } }, null, 1000);
    await m("マップ ドラッグで移動", async () => {
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let i = 1; i <= 20; i++) { await page.mouse.move(cx - i * 12, cy - i * 6); await page.waitForTimeout(16); }
      await page.mouse.up();
    }, null, 1500);
    await m("マップ 縮小10回", async () => { for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 200); await page.waitForTimeout(40); } }, null, 1000);
    await m("マップのセルを押す", () => page.mouse.click(cx, cy), null, 1000);
    await closeAny(); await esc();
    await m("マップで 1日目へ", () => day(1).click(), null, 2500);
    await m("マップで 2日目へ", () => day(2).click(), null, 2500);
    await m("リスト表示へ戻る", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 2000);
    await m("マップ表示へ(2回目)", () => page.getByTitle("マップ表示に切り替え", { exact: true }).first().click(), () => page.locator("canvas").first().waitFor(), 2500);
    await m("リスト表示へ戻る(2回目)", () => page.locator('button[title*="リスト表示"]').first().click(), () => cards().first().waitFor(), 2000);
  });

  await section("visit", async () => {
    await home();
    await toMap();
    await m("訪問先リストを開く", () => side(/^訪問(先)?リスト/), null, 2000);
    const rows = page.locator('[draggable="true"]');
    console.log("ROWS", await rows.count());
    const grab = async (i) => { const b = await rows.nth(i).boundingBox(); return { x: b.x + 62, y: b.y + b.height / 2, h: b.height }; };
    const a = await grab(1), b = await grab(4);
    await m("訪問先リスト ドラッグで3件下へ", async () => {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      for (let i = 1; i <= 15; i++) { await page.mouse.move(a.x, a.y + ((b.y - a.y + b.h * 0.4) * i) / 15); await page.waitForTimeout(30); }
      await page.mouse.up();
    }, null, 2000);
    const undo = page.locator('button[title^="元に戻す"]').first();
    const redo = page.locator('button[title^="やり直す"]').first();
    console.log("UNDO enabled", await undo.isEnabled().catch(() => "?"));
    if (await undo.isEnabled().catch(() => false)) {
      await m("訪問先リスト 元に戻す", () => undo.click(), null, 1500);
      await m("訪問先リスト やり直す", () => redo.click(), null, 1500);
    }
    await m("訪問先リスト 入れ替えモードを押す", () => btn("入れ替え").click(), null, 800);
    await m("訪問先リスト 入れ替えモードを戻す", () => btn("入れ替え").click(), null, 800);
    await m("訪問先リスト 範囲選択を押す", () => btn("範囲選択").click(), null, 800);
    await m("訪問先リスト 範囲選択を戻す", () => btn("範囲選択").click(), null, 800);
    await m("訪問先リスト 優先度を変更を押す", () => btn("優先度を変更").nth(2).click(), null, 800);
    await m("訪問先リスト 優先度を選ぶ", () => page.getByRole("button", { name: "優先", exact: true }).last().click(), null, 1500);
    await m("訪問先リスト 確定", () => btn("確定").click(), null, 4000);
    await approve("visit-confirm"); await waitSaved();
  });

  await section("block", async () => {
    await home();
    await toMap();
    await m("ブロック定義を開く", () => side(/^ブロック定義/), null, 1500);
    const panel = page.locator(panelSel).last();
    await m("ブロック定義 絞り込み ア–ン", () => panel.getByRole("button", { name: /^ア–ン/ }).click(), null, 800);
    await m("ブロック定義 絞り込み すべて", () => panel.getByRole("button", { name: /^すべて/ }).click(), null, 800);
    await m("ブロック定義 ブロックを選ぶ", () => panel.getByRole("button", { name: /^b 46セル/ }).click(), null, 1200);
    await m("ブロック定義 編集を押す", () => panel.getByRole("button", { name: "編集", exact: true }).click(), null, 1200);
    const name = panel.getByRole("textbox").first();
    if (await name.count()) { await name.click(); await page.keyboard.press("End"); await m("ブロック定義 名前に1文字", () => page.keyboard.insertText("2"), null, 800); }
    const done = panel.getByRole("button", { name: /^(確定|適用|OK|完了)$/ });
    if (await done.count()) await m("ブロック定義 編集を確定", () => done.first().click(), null, 1500);
    await m("ブロック定義 保存", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), null, 5000);
    await approve("ブロック定義 保存"); await waitSaved();
    const x = page.getByRole("button", { name: "ブロック定義を閉じる" });
    if (await x.count()) await m("ブロック定義を閉じる", () => x.click(), null, 800);
  });

  await section("hall", async () => {
    await home();
    await toMap();
    await m("ホール定義を開く", () => side(/^ホール定義/), null, 1500);
    const panel = page.locator(panelSel).last();
    for (const [k, nm, pts] of [[1, "東1", phone ? [[0.2, 0.35], [0.5, 0.35], [0.5, 0.5], [0.2, 0.5]] : [[0.234, 0.45], [0.4, 0.45], [0.4, 0.6], [0.234, 0.6]]], [2, "東2", phone ? [[0.55, 0.55], [0.8, 0.55], [0.8, 0.7], [0.55, 0.7]] : [[0.45, 0.65], [0.594, 0.65], [0.594, 0.8], [0.45, 0.8]]]]) {
      await m(`ホール定義 新規を押す(${k})`, () => page.locator(panelSel).last().getByRole("button", { name: "+ 新規" }).click(), null, 1000);
      const name = page.locator(panelSel).last().getByRole("textbox").first();
      await name.click();
      await page.keyboard.type(nm, { delay: 60 });
      await m(`ホール定義 マップ上で頂点を選択を押す(${k})`, () => page.locator(panelSel).last().getByRole("button", { name: "マップ上で頂点を選択" }).click(), null, 1000);
      await page.waitForTimeout(800);
      const vp = page.viewportSize();
      for (const [i, [dx, dy]] of pts.entries()) await m(`ホール定義 頂点を押す(${k}-${i + 1})`, () => page.mouse.click(vp.width * dx, vp.height * dy), null, 600);
      await m(`ホール定義 頂点の選択を確定(${k})`, () => page.getByRole("button", { name: "確定", exact: true }).first().click(), null, 1500);
      const ok = page.locator(panelSel).last().getByRole("button", { name: "確定", exact: true });
      if (await ok.count()) await m(`ホール定義 編集を確定(${k})`, () => ok.click(), null, 1500);
    }
    await m("ホール定義 保存", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), null, 5000);
    await approve("ホール定義 保存"); await waitSaved();
    await shot("hall-after-save");
    const x = page.getByRole("button", { name: "ホール定義エリア設定を閉じる" });
    if (await x.count()) await x.click().catch(() => {});
    await closeAny();
    await m("ホール間移動順序を開く（ホールあり）", () => side(/^ホール間移動順序/), null, 1500);
    await dump("hallorder", panelSel);
    const mv = page.getByRole("button", { name: /を下へ移動$/ });
    console.log("HALLORDER move buttons", await mv.count());
    if (await mv.count()) {
      await m("ホール間移動順序 下へ移動", () => mv.first().click(), null, 3000);
      const sv = page.locator(panelSel).last().getByRole("button", { name: /^(保存|確定|適用)$/ });
      if (await sv.count()) { await m("ホール間移動順序 保存", () => sv.last().click(), null, 4000); await approve("ホール間移動順序"); }
      await waitSaved();
    }
    await closeAny();
    await m("訪問先リストを開く（ホールあり）", () => side(/^訪問(先)?リスト/), null, 2000);
    await m("訪問先リストを閉じる（ホールあり）", () => btn("閉じる").first().click(), null, 1000);
    await toList();
    await m("モード 実行へ（ホールあり）", () => mode("実行モード").click(), null, 2500);
    await m("巡回順へ切替（ホールあり）", () => btn("巡回順").click(), null, 2500);
    await m("スペース別へ切替（ホールあり）", () => btn("スペース別").click(), null, 2500);
    await m("モード 編集へ（ホールあり）", () => mode("編集モード").click(), null, 2500);
  });

  await section("maptools", async () => {
    await home();
    await toMap();
    await m("ルート表示を切る", () => page.getByRole("button", { name: /^ルート表示/ }).click(), null, 1500);
    await m("ルート表示を戻す", () => page.getByRole("button", { name: /^ルート表示/ }).click(), null, 2500);
    await m("スマート挿入を切る", () => page.getByRole("button", { name: /^スマート挿入/ }).click(), null, 1500);
    await m("スマート挿入を戻す", () => page.getByRole("button", { name: /^スマート挿入/ }).click(), null, 1500);
    await m("回転操作を展開", () => btn("回転操作を展開").click(), null, 800);
    await m("マップを+45°回転", () => page.getByRole("button", { name: /45°/ }).click({ force: true }), null, 2500);
    await m("マップの回転を0°へ戻す", () => page.getByRole("button", { name: /初期角度/ }).click({ force: true }), null, 2500);
    await toList();
  });

  await section("focus", async () => {
    await home();
    await m("モード 集中へ", () => mode("集中モード").click(), null, 2000);
    const resume = page.getByRole("dialog", { name: "集中モードを再開しますか？" });
    if (await resume.count()) await m("集中モードの再開を選ぶ", () => resume.getByRole("button").last().click(), null, 1500);
    const status = page.getByRole("button", { name: /^Current status/ });
    if (await status.count()) { await m("集中 購入状態を押す", () => status.first().click(), null, 2500); await dlgCancel(); await m("集中 購入状態を押す(2)", () => status.first().click(), null, 2500); await dlgCancel(); }
    await m("集中 全購入", () => page.getByRole("button", { name: /^全購入/ }).first().click(), null, 2500); await dlgCancel();
    await m("集中 全購入(戻す)", () => page.getByRole("button", { name: /^全購入/ }).first().click(), null, 2500); await dlgCancel();
    for (let i = 0; i < 3; i++) await m(`集中 次の訪問先へ(${i + 1})`, () => btn("次の訪問先へ移動").click(), null, 1500);
    await m("集中 前の訪問先へ", () => btn("前の訪問先へ移動").click(), null, 1500);
    await m("集中 スペース一覧を開く", () => page.getByRole("button", { name: "スペース一覧を開く" }).click(), null, 1000);
    await m("集中 スペース一覧を閉じる", () => page.getByRole("button", { name: "スペース一覧を閉じる" }).click(), null, 800);
    await m("集中 マップを表示", () => page.locator('button[title="マップを表示"]').first().click(), null, 2500);
    for (let i = 0; i < 2; i++) await m(`集中(マップ) 次の訪問先へ(${i + 1})`, () => btn("次の訪問先へ移動").click(), null, 2000);
    await m("集中 マップを非表示", () => page.locator('button[title="マップを非表示"]').first().click(), null, 1500);
    await m("モード 集中→編集", () => mode("編集モード").click(), null, 2000);
  });

  await section("events", async () => {
    await home();
    await menu(); await page.waitForTimeout(400);
    await m("イベント一覧画面へ", () => btn("イベント一覧画面へ").click(), null, 1500);
    await m("イベントの操作メニューを開く", () => btn("メニュー").first().click(), null, 600);
    await m("出力オプションを開く", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), null, 2000);
    const x = page.locator('[aria-modal="true"]').last();
    const cbs = x.getByRole("checkbox");
    for (let i = 0; i < Math.min(await cbs.count(), 3); i++) {
      await m(`出力オプション チェック${i + 1}を切替`, () => cbs.nth(i).click({ force: true }), null, 1200);
      await m(`出力オプション チェック${i + 1}を戻す`, () => cbs.nth(i).click({ force: true }), null, 1200);
    }
    const dl = page.waitForEvent("download", { timeout: 120000 });
    await m("Excel 出力を実行（完全版）", () => x.getByRole("button", { name: "エクスポート", exact: true }).click(), async () => { await dl; }, 2000);
    await closeAny();
    await m("イベントを開く", () => page.getByText(/（復元/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
    await goEventList();
    await m("イベントを開く(2回目)", () => page.getByText(/（復元/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
    await goEventList();
    await m("別のイベントを開く", () => page.getByText(/（復元/).nth(1).click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
