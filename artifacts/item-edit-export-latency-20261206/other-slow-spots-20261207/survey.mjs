// Survey of operations that perfscan.mjs does not cover. Works on a restored copy in a throwaway browser profile.
import { startPreview, open } from "./lib.mjs";

const [outDir, kind, eventXlsx] = process.argv.slice(2);
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const server = await startPreview();
let h;
try {
  h = await open({ outDir, kind, eventXlsx });
  const { page, phone, measure, dump, shot, btn, esc, closeAny, mode, menu, cards, day, waitSaved, longPressCard, save } = h;
  const section = async (name, fn) => {
    if (!want(name)) return;
    console.log("SECTION", name);
    try {
      await fn();
    } catch (e) {
      console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220));
      await shot("failsection-" + name);
    }
    await closeAny().catch(() => {});
    save();
  };
  const approve = async (name) => {
    await page.waitForTimeout(400);
    const ok = page.getByRole("button", { name: "確認して保存", exact: true });
    if (!(await ok.count())) return false;
    await shot("asked-" + name);
    await measure(name + " → 確認して保存", () => ok.first().click(), null, 4000);
    return true;
  };
  const side = async (name) => {
    await menu();
    await page.waitForTimeout(400);
    await page.getByTestId("app-side-menu").getByRole("button", { name }).first().click();
  };
  const toMap = async () => {
    const b = page.getByTitle("マップ表示に切り替え", { exact: true });
    if (await b.count()) {
      await b.first().click();
      await page.locator("canvas").first().waitFor();
      await page.waitForTimeout(1500);
    }
  };
  const toList = async () => {
    const b = page.locator('button[title*="リスト表示"]');
    if (await b.count()) {
      await b.first().click();
      await cards().first().waitFor();
      await page.waitForTimeout(800);
    }
  };
  const home = async () => {
    await day(2).click().catch(() => {});
    await page.waitForTimeout(800);
  };
  const panelSel = '[role="dialog"], [aria-modal="true"]';

  await home();
  await mode("編集モード").click();
  await page.waitForTimeout(800);

  await section("itemsave", async () => {
    const openEdit = async (n) => {
      await longPressCard(n);
      await btn("編集").first().click();
      await page.waitForTimeout(700);
      return page.locator('[aria-modal="true"]').last();
    };
    const saveBtn = (d) => d.getByRole("button", { name: "保存", exact: true });
    for (const i of [1, 2]) {
      const d = await openEdit(i);
      await d.getByLabel("タイトル", { exact: false }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("x");
      await measure(`アイテム編集 保存（タイトルだけ変更）(${i})`, () => saveBtn(d).click(), null, 3000);
      await approve("title-save");
      await waitSaved();
    }
    {
      const d = await openEdit(3);
      await measure("アイテム編集 保存（何も変えない）", () => saveBtn(d).click(), null, 3000);
      await approve("nochange-save");
      await closeAny();
      await waitSaved();
    }
    {
      const d = await openEdit(2);
      await d.getByLabel("ナンバー", { exact: false }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("1");
      await measure("アイテム編集 保存（ナンバー変更）", () => saveBtn(d).click(), null, 3000);
      await approve("number-save");
      await closeAny();
      await waitSaved();
    }
    {
      const d = await openEdit(3);
      const pr = d.locator("select").filter({ hasText: "最優先" }).first();
      await measure("アイテム編集 優先度を選ぶ", () => pr.selectOption({ index: 1 }), null, 800);
      await measure("アイテム編集 保存（優先度変更）", () => saveBtn(d).click(), null, 3000);
      await approve("priority-save");
      await closeAny();
      await waitSaved();
    }
  });

  await section("move", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    const down = page.getByRole("button", { name: "下に移動", exact: true });
    const up = page.getByRole("button", { name: "上に移動", exact: true });
    await measure("カードを下に移動(1)", () => down.nth(1).click(), null, 2500);
    await measure("カードを下に移動(2)", () => down.nth(2).click(), null, 2500);
    await measure("カードを上に移動", () => up.nth(3).click(), null, 2500);
    const boxes = page.locator('[data-item-id] input[type="checkbox"]');
    await boxes.nth(4).click({ force: true });
    await boxes.nth(5).click({ force: true });
    await page.waitForTimeout(300);
    const back = page.getByRole("button", { name: /^選択したアイテムを実行列から戻す/ });
    if (await back.count()) {
      await measure("選択2件を実行列から候補列へ戻す", () => back.first().click(), null, 3000);
      await approve("back");
      await waitSaved();
    }
    const clear = page.locator('button[title="選択を解除"]').first();
    if (await clear.count()) await clear.click().catch(() => {});
    await waitSaved();
    if (!phone) {
      const handle = page.locator("[data-item-id] [data-drag-handle]");
      if (await handle.count()) {
        const a = await handle.nth(1).boundingBox();
        const b = await handle.nth(5).boundingBox();
        await measure("カードをドラッグで4件下へ（掴む〜落とす）", async () => {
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
    await longPressCard(6);
    await measure("カードメニューの削除を押す", () => btn("削除").first().click(), null, 800);
    await measure("削除を確定", () => btn("Yes").first().click(), null, 3000);
    await approve("delete");
    await waitSaved();
  });

  await section("add", async () => {
    await measure("アイテム追加の画面を開く", () => btn("アイテム追加").first().click(), null, 800);
    const f = async (ph, text) => { const el = page.getByPlaceholder(ph, { exact: true }).first(); await el.click(); if (text) await page.keyboard.insertText(text); };
    await f("サークル名", "測定用サークル");
    await f("新刊セット", "測定用タイトル");
    await page.locator("select").filter({ hasText: "任意の値を入力" }).first().selectOption({ index: 1 });
    await measure("アイテム追加 ブロック-ナンバーを3文字入力", async () => { await page.getByPlaceholder("A-01a", { exact: true }).first().click(); await page.keyboard.type("ヤ-1", { delay: 80 }); }, null, 800);
    await page.keyboard.insertText("0a");
    await measure("アイテム追加 リストに追加", () => btn("リストに追加").click(), null, 3500);
    await approve("add");
    await waitSaved();
    await shot("after-add");
    await home();
  });

  await section("visit", async () => {
    await home();
    await toMap();
    await measure("訪問先リストを開く", () => side(/^訪問(先)?リスト/), null, 1500);
    const rows = page.locator('[draggable="true"]');
    console.log("ROWS", await rows.count());
    const grab = async (i) => { const b = await rows.nth(i).boundingBox(); return { x: b.x + 62, y: b.y + b.height / 2, h: b.height }; };
    const a = await grab(1), b = await grab(4);
    await measure("訪問先リスト ドラッグで3件下へ", async () => {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      for (let i = 1; i <= 15; i++) { await page.mouse.move(a.x, a.y + ((b.y - a.y + b.h * 0.4) * i) / 15); await page.waitForTimeout(30); }
      await page.mouse.up();
    }, null, 1500);
    await shot("visit-after-drag");
    console.log("UNDO enabled", await page.getByRole("button", { name: /^元に戻す/ }).first().isEnabled().catch(() => "?"));
    await measure("訪問先リスト 入れ替えモードを押す", () => btn("入れ替え").click(), null, 600);
    await measure("訪問先リスト 入れ替えモードを戻す", () => btn("入れ替え").click(), null, 600);
    await measure("訪問先リスト 範囲選択を押す", () => btn("範囲選択").click(), null, 600);
    await measure("訪問先リスト 範囲選択を戻す", () => btn("範囲選択").click(), null, 600);
    await measure("訪問先リスト 優先度を変更を押す", () => btn("優先度を変更").nth(2).click(), null, 600);
    await shot("visit-priority-menu");
    await measure("訪問先リスト 優先度を選ぶ", () => page.getByRole("button", { name: "優先", exact: true }).last().click(), null, 1500);
    await shot("visit-before-confirm");
    await measure("訪問先リスト 確定", () => btn("確定").click(), null, 4000);
    await approve("visit-confirm");
    await waitSaved();
    await shot("visit-after-confirm");
  });

  await section("block", async () => {
    await home();
    await toMap();
    await measure("ブロック定義を開く", () => side(/^ブロック定義/), null, 1500);
    const panel = page.locator(panelSel).last();
    await measure("ブロック定義 絞り込み ア–ン", () => panel.getByRole("button", { name: /^ア–ン/ }).click(), null, 600);
    await measure("ブロック定義 絞り込み すべて", () => panel.getByRole("button", { name: /^すべて/ }).click(), null, 600);
    await panel.getByPlaceholder("ブロック名で検索").click();
    await measure("ブロック定義 検索に1文字", () => page.keyboard.insertText("ヤ"), null, 600);
    await measure("ブロック定義 検索を消す", () => page.keyboard.press("Backspace"), null, 600);
    await measure("ブロック定義 ブロックを選ぶ", () => panel.getByRole("button", { name: /^b 46セル/ }).click(), null, 1200);
    await measure("ブロック定義 編集を押す", () => panel.getByRole("button", { name: "編集", exact: true }).click(), null, 1200);
    await dump("block-editor", panelSel);
    await shot("block-editor");
    const name = panel.getByRole("textbox").first();
    if (await name.count()) {
      await name.click();
      await page.keyboard.press("End");
      await measure("ブロック定義 名前に1文字", () => page.keyboard.insertText("2"), null, 800);
    }
    const done = panel.getByRole("button", { name: /^(確定|適用|OK|完了)$/ });
    if (await done.count()) await measure("ブロック定義 編集を確定", () => done.first().click(), null, 1500);
    await shot("block-edited");
    await dump("block-edited-tail", panelSel + " >> nth=-1");
    await measure("ブロック定義 保存", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), null, 5000);
    await approve("block-save");
    await waitSaved();
    await shot("block-after-save");
    const x = page.getByRole("button", { name: "ブロック定義を閉じる" });
    if (await x.count()) await measure("ブロック定義を閉じる", () => x.click(), null, 800);
  });

  await section("hall", async () => {
    await home();
    await toMap();
    await measure("ホール定義を開く", () => side(/^ホール定義/), null, 1500);
    const panel = page.locator(panelSel).last();
    await measure("ホール定義 新規を押す", () => panel.getByRole("button", { name: "+ 新規" }).click(), null, 1000);
    const name = panel.getByRole("textbox").first();
    await name.click();
    await measure("ホール定義 名前に2文字", () => page.keyboard.type("東1", { delay: 80 }), null, 800);
    await measure("ホール定義 マップ上で頂点を選択を押す", () => panel.getByRole("button", { name: "マップ上で頂点を選択" }).click(), null, 1000);
    await shot("hall-vertex-mode");
    await page.waitForTimeout(800);
    const vp = page.viewportSize();
    const pts = phone ? [[0.25, 0.4], [0.75, 0.4], [0.75, 0.65], [0.25, 0.65]] : [[0.234, 0.5], [0.594, 0.5], [0.594, 0.8], [0.234, 0.8]];
    for (const [i, [dx, dy]] of pts.entries())
      await measure(`ホール定義 頂点を押す(${i + 1})`, () => page.mouse.click(vp.width * dx, vp.height * dy), null, 600);
    await shot("hall-vertices");
    const ok1 = page.getByRole("button", { name: "確定", exact: true });
    console.log("VERTEX OK enabled", await ok1.first().isEnabled().catch(() => "?"));
    await measure("ホール定義 頂点の選択を確定", () => ok1.first().click(), null, 1500);
    const ok = page.locator(panelSel).last().getByRole("button", { name: "確定", exact: true });
    if (await ok.count()) await measure("ホール定義 編集を確定", () => ok.click(), null, 1500);
    await shot("hall-confirmed");
    await measure("ホール定義 保存", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), null, 5000);
    await approve("hall-save");
    await waitSaved();
    await shot("hall-after-save");
    const x = page.getByRole("button", { name: "ホール定義エリア設定を閉じる" });
    if (await x.count()) await x.click().catch(() => {});
    await closeAny();
    // With a hall defined, the order panel and the visit list have real content.
    await measure("ホール間移動順序を開く（ホールあり）", () => side(/^ホール間移動順序/), null, 1500);
    await shot("hallorder");
    await closeAny();
    await measure("訪問先リストを開く（ホールあり）", () => side(/^訪問(先)?リスト/), null, 1500);
    await measure("訪問先リストを閉じる（ホールあり）", () => btn("閉じる").first().click(), null, 1000);
  });

  await section("maptools", async () => {
    await home();
    await toMap();
    await measure("ルート表示を切る", () => page.getByRole("button", { name: /^ルート表示/ }).click(), null, 1200);
    await measure("ルート表示を戻す", () => page.getByRole("button", { name: /^ルート表示/ }).click(), null, 1200);
    await measure("スマート挿入を切る", () => page.getByRole("button", { name: /^スマート挿入/ }).click(), null, 1200);
    await measure("スマート挿入を戻す", () => page.getByRole("button", { name: /^スマート挿入/ }).click(), null, 1200);
    await measure("回転操作を展開", () => btn("回転操作を展開").click(), null, 800);
    await measure("マップを+45°回転", () => page.getByRole("button", { name: /45°/ }).click(), null, 2500);
    await measure("マップを+15°回転", () => page.getByRole("button", { name: /15°/ }).click(), null, 2500);
    await measure("マップの回転を0°へ戻す", () => page.getByRole("button", { name: /初期角度/ }).click(), null, 2500);
    const c = await page.locator("canvas").first().boundingBox();
    for (const [i, [dx, dy]] of [[0.06, 0.2], [0.14, 0.3], [0.5, 0.5]].entries()) {
      await measure(`マップのセルを押す(${i + 1})`, () => page.mouse.click(c.x + c.width * dx, c.y + c.height * dy), null, 1000);
      await shot("map-cell-" + i);
      await closeAny(); await esc();
    }
    await toList();
  });

  await section("events", async () => {
    await home();
    await toList();
    await menu(); await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click(); await page.waitForTimeout(800);
    const openExport = async () => {
      await btn("メニュー").first().click(); await page.waitForTimeout(400);
      await page.getByRole("button", { name: /Excel形式で出力/ }).click();
      await page.waitForTimeout(1500);
      return page.locator('[aria-modal="true"]').last();
    };
    for (let i = 1; i <= 2; i++) {
      const x = await openExport();
      const dl = page.waitForEvent("download", { timeout: 60000 });
      await measure(`Excel 出力を実行（完全版）(${i})`, () => x.getByRole("button", { name: "エクスポート", exact: true }).click(), async () => { await dl; }, 2000);
      await closeAny();
    }
    {
      const x = await openExport();
      await x.getByRole("radio").nth(1).click({ force: true });
      const dl = page.waitForEvent("download", { timeout: 60000 });
      await measure("Excel 出力を実行（簡易版）", () => x.getByRole("button", { name: "エクスポート", exact: true }).click(), async () => { await dl; }, 2000);
      await closeAny();
    }
    await btn("メニュー").first().click(); await page.waitForTimeout(400);
    await measure("イベントの名称変更を開く", () => page.getByRole("button", { name: /名称変更/ }).click(), null, 800);
    await dump("rename", panelSel);
    const tb = page.locator(panelSel).last().getByRole("textbox").first();
    if (await tb.count()) {
      await tb.click(); await page.keyboard.press("End");
      await measure("名称変更 1文字入力", () => page.keyboard.insertText("2"), null, 600);
      const ok = page.locator(panelSel).last().getByRole("button", { name: /^(変更|保存|OK|確定|名称変更)/ });
      if (await ok.count()) await measure("名称変更を確定", () => ok.first().click(), null, 5000);
      await approve("rename");
      await waitSaved();
      await shot("after-rename");
    }
    await closeAny();
    const dl = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
    await measure("JSONバックアップ保存を押す", () => btn("JSONバックアップ保存").click(), null, 4000);
    await dump("backup", panelSel);
    await shot("backup");
    console.log("BACKUP download", (await Promise.race([dl, new Promise((r) => setTimeout(() => r("none"), 500))])) ? "yes/none" : "null");
    await closeAny();
    await btn("メニュー").first().click(); await page.waitForTimeout(400);
    await measure("アイテム更新を開く", () => page.getByRole("button", { name: /アイテム更新/ }).click(), null, 1500);
    await shot("item-update");
    await dump("item-update");
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
