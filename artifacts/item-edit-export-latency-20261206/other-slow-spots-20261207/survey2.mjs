// Second survey: operations that share the mechanisms found in the first survey
// (whole-snapshot copies, whole-map signatures, copies after a commit).
// Works on restored copies in a throwaway browser profile. Nothing is written into the repository.
import path from "node:path";
import { startPreview, open } from "./lib.mjs";

const [outDir, kind, eventXlsx, mapXlsx] = process.argv.slice(2);
const sections = (process.env.SECTIONS || "all").split(",");
const want = (s) => sections.includes("all") || sections.includes(s);
const server = await startPreview();
let h;
// Hard stop: a hung page must never keep this script (and the preview server) alive.
const watchdog = setTimeout(async () => {
  console.log("WATCHDOG stop after", Number(process.env.WATCHDOG_MIN || 14), "min");
  try { h?.save(); } catch {}
  server.kill();
  await Promise.race([h?.context.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  process.exit(2);
}, Number(process.env.WATCHDOG_MIN || 14) * 60000);
try {
  h = await open({ outDir, kind, eventXlsx });
  const { page, cdp, dump, shot, btn, esc, closeAny, mode, menu, cards, day, waitSaved, longPressCard, save } = h;
  let measure = h.measure;
  if (process.env.PROFILE) {
    // Separate run only: the profiler adds overhead, so its timings are not used as measurements.
    const { summarize } = await import("./profsum.mjs");
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    let pn = 0;
    measure = async (name, act, done, quiet) => {
      await cdp.send("Profiler.start");
      try {
        return await h.measure(name, act, done, Math.min(quiet ?? 500, 4000));
      } finally {
        const { profile } = await cdp.send("Profiler.stop");
        summarize(outDir, "p" + String(++pn).padStart(2, "0"), name, profile);
      }
    };
  }
  // A listener disables Playwright's automatic dismissal, so the dialog must be closed here.
  page.on("dialog", (d) => {
    console.log("NATIVE DIALOG", d.type(), d.message().replace(/\s+/g, " ").slice(0, 160));
    d.accept().catch(() => {});
  });
  const section = async (name, fn) => {
    if (!want(name)) return;
    console.log("SECTION", name);
    try {
      await fn();
    } catch (e) {
      console.log("FAILSECTION", name, String(e).split("\n")[0].slice(0, 220));
      await shot("failsection-" + name);
      await dump("failsection-" + name);
    }
    await closeAny().catch(() => {});
    save();
  };
  const panelSel = '[role="dialog"], [aria-modal="true"]';
  const approveBtn = () => page.getByRole("button", { name: "確認して保存", exact: true });
  const approve = async (name, quiet = 5000) => {
    await page.waitForTimeout(500);
    if (!(await approveBtn().count())) return false;
    await shot("asked-" + name);
    console.log("ASKED", name, "text chars", await page.locator("body").evaluate((b) => b.innerText.length));
    await measure(name + " → 確認して保存", () => approveBtn().first().click(), null, quiet);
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
  const onEventList = async () => (await btn("Excel取り込み").count()) > 0;
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await onEventList()) return;
    await toList();
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const openEvent = async (re) => {
    await goEventList();
    await page.getByText(re).first().click();
    await cards().first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    await day(2).click().catch(() => {});
    await page.waitForTimeout(800);
  };
  const editMode = async () => {
    await mode("編集モード").click().catch(() => {});
    await page.waitForTimeout(800);
  };
  const titleSave = async (label, n) => {
    await longPressCard(n);
    await btn("編集").first().click();
    await page.waitForTimeout(700);
    const d = page.locator('[aria-modal="true"]').last();
    await d.getByLabel("タイトル", { exact: false }).first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("x");
    await measure(label, () => d.getByRole("button", { name: "保存", exact: true }).click(), null, 3000);
    await approve(label);
    await waitSaved();
  };
  const blockSave = async (label, blockRe) => {
    await toMap();
    await side(/^ブロック定義/);
    await page.waitForTimeout(1500);
    const panel = page.locator(panelSel).last();
    await panel.getByRole("button", { name: blockRe }).click();
    await panel.getByRole("button", { name: "編集", exact: true }).click();
    await page.waitForTimeout(500);
    await panel.getByRole("textbox").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("2");
    await panel.getByRole("button", { name: /^(確定|適用|OK|完了)$/ }).first().click();
    await page.waitForTimeout(500);
    await measure(label, () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), null, 5000);
    await approve(label);
    await waitSaved();
    const x = page.getByRole("button", { name: "ブロック定義を閉じる" });
    if (await x.count()) await x.click();
    await page.waitForTimeout(500);
  };
  const rename = async (label) => {
    await goEventList();
    await btn("メニュー").first().click();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: /名称変更/ }).click();
    await page.waitForTimeout(500);
    const d = page.locator(panelSel).last();
    await d.getByRole("textbox").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("2");
    await d.getByRole("button", { name: "変更", exact: true }).click();
    await approve(label);
    await waitSaved();
  };

  await day(2).click();
  await page.waitForTimeout(800);
  await editMode();

  await section("rotation", async () => {
    await toMap();
    await btn("回転操作を展開").click();
    await page.waitForTimeout(600);
    const rot = (p) => page.locator(`button[title^="${p}"], button[aria-label^="${p}"]`).first();
    for (const [label, p] of [["マップを+45°回転", "+45°"], ["マップを+15°回転", "+15°"], ["マップの回転を初期角度へ戻す", "初期角度"]]) {
      console.log("ROT", p, "count", await rot(p).count());
      await measure(label, () => rot(p).click({ timeout: 3000 }).catch(() => rot(p).evaluate((el) => el.click())), null, 2500);
      await waitSaved();
    }
    const slider = page.locator('input[type="range"]').first();
    if (await slider.count()) {
      await slider.focus();
      await measure("マップの回転スライダーを右へ5回", async () => { for (let i = 0; i < 5; i++) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(60); } }, null, 2500);
      await measure("マップの回転スライダーを左へ5回", async () => { for (let i = 0; i < 5; i++) { await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(60); } }, null, 2500);
      await waitSaved();
    }
    await toList();
  });

  let importNo = 0;
  const mapImport = async (label, confirmImpact) => {
    if (!mapXlsx) throw new Error("no map file");
    const id = "mapimport" + ++importNo;
    await toMap();
    // The input only works after the menu item has set the target event on it, so go through the file chooser.
    const fc = page.waitForEvent("filechooser", { timeout: 15000 });
    await side(/マップデータ取り込み/);
    const chooser = await fc;
    await measure(`${label} ファイルを選ぶ`, () => chooser.setFiles(mapXlsx), () => page.locator(panelSel).first().waitFor({ timeout: 60000 }), 2000);
    await measure(`${label} 「取り込む」を押す`, () => page.locator(panelSel).last().getByRole("button", { name: "取り込む", exact: true }).click(), () => btn("影響範囲を確認する").waitFor({ timeout: 60000 }), 3000);
    if (confirmImpact) {
      await measure(`${label} 「影響範囲を確認する」を押す`, () => btn("影響範囲を確認する").click(), null, 10000);
      await dump(id + "-asked", panelSel);
      if (!(await approve(label, 12000))) console.log("MAPIMPORT no approve button", id);
    } else {
      await measure(`${label} 「影響を確認せずに取り込む」を押す`, () => btn("影響を確認せずに取り込む").click(), null, 12000);
    }
    await waitSaved(60000);
    await shot(id + "-end");
    await dump(id + "-end");
    await closeAny();
    await toList();
  };
  await section("mapimport", async () => {
    await mapImport("マップ取り込み（影響を確認）", true);
    await mapImport("マップ取り込み（確認せず）", false);
  });

  await section("second", async () => {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    const d = page.getByRole("dialog").last();
    await d.getByRole("button", { name: "別名で復元", exact: true }).waitFor({ timeout: 60000 });
    const tb = d.getByRole("textbox").first();
    console.log("RESTORE default name", await tb.inputValue().catch(() => "?"));
    await measure("Excel 復元（別名）を実行（既存1件）", () => d.getByRole("button", { name: "別名で復元", exact: true }).click(), () => day(2).waitFor({ timeout: 90000 }), 4000);
    await waitSaved(60000);
    await goEventList();
    await dump("event-list-2");
    await shot("event-list-2");
  });

  await section("two", async () => {
    // Two events are stored now. The same operations as the first survey, for comparison.
    // The second copy still has the restored map (the first one may have been re-imported above).
    await openEvent(/（復元2）/);
    await editMode();
    for (const i of [1, 2, 3]) await titleSave(`[2件] アイテム編集 タイトル変更を保存(${i})`, i);
    await blockSave("[2件] ブロック定義 保存", /^c 46セル/);
    await toList();
    if (mapXlsx) await mapImport("[2件] マップ取り込み（確認せず）", false);
    await rename("[2件] 名称変更");
  });

  await section("overwrite", async () => {
    // "Replace" targets the event named like the one in the file. The first pass creates it, the second overwrites it.
    for (const label of ["Excel 復元（置換・同名なし＝新規作成）", "Excel 復元（置換・同名あり＝上書き）"]) {
      await goEventList();
      const n = await btn("メニュー").count();
      await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
      const d = page.getByRole("dialog").last();
      await d.getByRole("button", { name: "別名で復元", exact: true }).waitFor({ timeout: 60000 });
      await d.getByRole("radio").nth(1).click({ force: true });
      await page.waitForTimeout(500);
      const go = d.getByRole("button", { name: "置換して復元", exact: true });
      await measure(`${label}［既存${n}件］を実行`, () => go.click(), null, 8000);
      await shot("overwrite-asked-" + n);
      await approve(`${label}［既存${n}件］`, 10000);
      await waitSaved(60000);
      await page.waitForTimeout(1500);
    }
  });

  await section("three", async () => {
    await goEventList();
    const n = await btn("メニュー").count();
    await openEvent(/（復元2）/);
    await editMode();
    for (const i of [4, 5]) await titleSave(`[${n}件] アイテム編集 タイトル変更を保存(${i})`, i);
    await toList();
  });

  await section("jsonrestore", async () => {
    await goEventList();
    const dl = page.waitForEvent("download", { timeout: 60000 });
    await measure("JSONバックアップ保存を押す", () => btn("JSONバックアップ保存").click(), async () => { await dl; }, 2000);
    const file = path.join(outDir, "backup.json");
    await (await dl).saveAs(file);
    await measure("JSONバックアップ復元 ファイルを選ぶ", () => page.getByLabel("バックアップファイルを選択").setInputFiles(file), () => page.locator(panelSel).first().waitFor({ timeout: 60000 }), 3000);
    await dump("json-dialog", panelSel);
    await shot("json-dialog");
    const d = page.locator(panelSel).last();
    const radios = d.getByRole("radio");
    if ((await radios.count()) > 1) await radios.nth(1).click({ force: true });
    await page.waitForTimeout(500);
    await dump("json-dialog-2", panelSel);
    const go = d.getByRole("button", { name: /上書き|復元/ }).last();
    console.log("JSON button", (await go.innerText()).trim());
    await measure("JSONバックアップ復元を実行", () => go.click(), null, 8000);
    await shot("json-asked");
    await approve("JSONバックアップ復元", 10000);
    await waitSaved(60000);
  });

  await section("delete", async () => {
    await goEventList();
    const n = await btn("メニュー").count();
    await btn("メニュー").first().click();
    await page.waitForTimeout(400);
    // The native confirmation is accepted at once by the dialog listener above.
    await measure(`イベントの削除（${n}件→${n - 1}件）`, () => page.getByRole("button", { name: "削除", exact: true }).click(), null, 6000);
    await approve("イベントの削除");
    await waitSaved(60000);
    console.log("EVENTS after delete", await btn("メニュー").count());
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
