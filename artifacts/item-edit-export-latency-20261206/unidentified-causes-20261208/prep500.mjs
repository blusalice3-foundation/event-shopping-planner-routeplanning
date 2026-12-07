// Builds a 500-item copy of the event (items cloned inside a JSON backup) and exports it as a full xlsx.
// Also measures start-up (reload) with the 150-item data. Nothing is written into the repository.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const lib = await import(pathToFileURL(path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207/lib.mjs")).href);
const [outDir, kind, eventXlsx, targetCount = "500"] = process.argv.slice(2);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 12 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, measure, dump, shot, btn, closeAny, menu, cards, day, waitSaved } = h;
  page.on("dialog", (d) => { console.log("NATIVE DIALOG", d.type(), d.message().replace(/\s+/g, " ").slice(0, 200)); d.accept().catch(() => {}); });
  const panelSel = '[role="dialog"], [aria-modal="true"]';
  const startup = async (label) => {
    const n0 = performance.now();
    await page.reload({ timeout: 120000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 120000 });
    const hidden = Math.round(performance.now() - n0);
    await cards().first().or(btn("Excel取り込み")).first().waitFor({ timeout: 120000 });
    const ready = Math.round(performance.now() - n0);
    await page.waitForTimeout(3000);
    const d = await page.evaluate(() => ({
      laf: window.__p.laf.map((e) => [Math.round(e.s), Math.round(e.d)]),
      dcl: Math.round(performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd ?? 0),
      fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
      onList: !!document.querySelector('input[type="file"]'),
    }));
    const lafMax = Math.max(0, ...d.laf.map((e) => e[1]));
    console.log("STARTUP", label, JSON.stringify({ hidden, ready, dcl: d.dcl, fcp: d.fcp, lafMax, lafSum: d.laf.reduce((a, e) => a + e[1], 0), long: d.laf.filter((e) => e[1] > 100) }));
  };
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const openEvent = async (label) => {
    await goEventList();
    await measure(label, () => page.getByText(/（復元/).first().click(), () => cards().first().waitFor({ timeout: 60000 }), 2500);
  };

  await waitSaved(60000);
  for (let i = 1; i <= 2; i++) {
    await startup(`150品目・1件 (${i})`);
    await openEvent(`イベントを開く（再読み込み直後・150品目）(${i})`);
  }

  // ---- JSON backup -> clone items -> restore ----
  await goEventList();
  const dl = page.waitForEvent("download", { timeout: 60000 });
  await btn("JSONバックアップ保存").click();
  const file = path.join(outDir, "backup150.json");
  await (await dl).saveAs(file);
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  const findLists = (o, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 4) return null;
    if (o.eventLists && typeof o.eventLists === "object") return o;
    for (const v of Object.values(o)) { const r = findLists(v, depth + 1); if (r) return r; }
    return null;
  };
  const root = findLists(backup);
  console.log("BACKUP top keys", JSON.stringify(Object.keys(backup)), "data keys", JSON.stringify(Object.keys(root)));
  const eventName = Object.keys(root.eventLists)[0];
  const items = root.eventLists[eventName];
  console.log("ITEM keys", JSON.stringify(Object.keys(items[0])), "count", items.length);
  console.log("ITEM types", JSON.stringify(Object.fromEntries(Object.entries(items[0]).map(([k, v]) => [k, v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "string" ? `string(${v.length})` : typeof v]))));
  const dayCounts = {};
  for (const it of items) dayCounts[it.eventDate] = (dayCounts[it.eventDate] ?? 0) + 1;
  console.log("DAYS", JSON.stringify(dayCounts));
  const bigDay = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0][0];
  const source = items.filter((it) => it.eventDate === bigDay);
  const idLooksUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(items[0].id));
  console.log("ID sample shape", String(items[0].id).replace(/[0-9a-f]/gi, "x").slice(0, 40), "uuid", idLooksUuid);
  const need = Number(targetCount) - items.length;
  const flip = (n) => (/a$/.test(n) ? n.replace(/a$/, "b") : /b$/.test(n) ? n.replace(/b$/, "a") : n);
  for (let i = 0; i < need; i++) {
    const src = source[i % source.length];
    const round = Math.floor(i / source.length);
    const clone = structuredClone(src);
    clone.id = idLooksUuid ? crypto.randomUUID() : `${src.id}-m${i}`;
    clone.circle = `測定サークル${i + 1}`;
    clone.title = `測定タイトル${i + 1}`;
    if (round % 2 === 0) clone.number = flip(String(src.number));
    if ("purchaseStatus" in clone) clone.purchaseStatus = items[0].purchaseStatus && "None";
    items.push(clone);
  }
  const file500 = path.join(outDir, "backup500.json");
  fs.writeFileSync(file500, JSON.stringify(backup));
  console.log("WROTE items", items.length);

  await measure("JSON 復元 ファイルを選ぶ（500品目・1件入り）", () => page.getByLabel("バックアップファイルを選択").setInputFiles(file500), () => page.locator(panelSel).first().waitFor({ timeout: 60000 }), 3000);
  await dump("json-dialog", panelSel);
  await shot("json-dialog");
  const d = page.locator(panelSel).last();
  const radios = d.getByRole("radio");
  if ((await radios.count()) > 1) await radios.nth(1).click({ force: true });
  await page.waitForTimeout(500);
  const go = d.getByRole("button", { name: /上書き|復元/ }).last();
  console.log("JSON button", (await go.innerText()).trim());
  await measure("JSON 復元を実行（500品目へ上書き）", () => go.click(), null, 8000);
  await shot("json-asked");
  const ok = page.getByRole("button", { name: "確認して保存", exact: true });
  if (await ok.count()) await measure("JSON 復元 → 確認して保存（500品目）", () => ok.first().click(), null, 10000);
  await waitSaved(60000);
  await page.waitForTimeout(1500);
  await closeAny();
  await shot("after-json");
  await openEvent("イベントを開く（500品目）");
  await day(2).click().catch(() => {});
  await page.waitForTimeout(1500);
  console.log("INFO 500", JSON.stringify(await page.evaluate(() => ({ cards: document.querySelectorAll("[data-item-id]").length, nodes: document.querySelectorAll("*").length, h: document.documentElement.scrollHeight }))));
  await shot("after-500");

  // ---- export the 500-item event as a full xlsx ----
  await goEventList();
  await btn("メニュー").first().click();
  await page.waitForTimeout(400);
  await measure("出力オプションを開く（500品目）", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), null, 1500);
  const x = page.locator('[aria-modal="true"]').last();
  const dl2 = page.waitForEvent("download", { timeout: 90000 });
  await measure("Excel 出力を実行（完全版・500品目）", () => x.getByRole("button", { name: "エクスポート", exact: true }).click(), async () => { await dl2; }, 2000);
  await (await dl2).saveAs(path.join(outDir, "event500.xlsx"));
  console.log("SAVED event500.xlsx", fs.statSync(path.join(outDir, "event500.xlsx")).size);
  await closeAny();
  for (let i = 1; i <= 2; i++) {
    await startup(`500品目・1件 (${i})`);
    await openEvent(`イベントを開く（再読み込み直後・500品目）(${i})`);
  }
} catch (e) {
  console.log("FATAL", String(e).slice(0, 600));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
