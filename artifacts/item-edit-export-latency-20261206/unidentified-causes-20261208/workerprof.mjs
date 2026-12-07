// CPU profile of the persistence worker while one purchase-status change is saved. One stored event.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(pathToFileURL(path.join(art, "profsum.mjs")).href);
const [outDir, kind, eventXlsx] = process.argv.slice(2);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 6 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, measure, closeAny, cards, day, waitSaved, mode } = h;
  await waitSaved(60000);
  await day(2).click().catch(() => {});
  await mode("実行モード").click();
  await page.waitForTimeout(2500);
  await waitSaved(30000);

  const sessions = new Map();
  const waiting = new Map();
  let wid = 0;
  cdp.on("Target.attachedToTarget", (e) => { sessions.set(e.sessionId, e.targetInfo); console.log("ATTACHED", e.targetInfo.type, path.basename(e.targetInfo.url).slice(0, 50)); });
  cdp.on("Target.receivedMessageFromTarget", (e) => { const m = JSON.parse(e.message); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  await page.waitForTimeout(500);
  const wsend = (sessionId, method, params = {}) => new Promise((resolve) => { const id = ++wid; waiting.set(id, resolve); cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch((e) => resolve({ error: String(e) })); });
  const workers = [...sessions].filter(([, info]) => info.type === "worker");
  const profiled = async (id, label, act, wait) => {
    for (const [sid] of workers) { await wsend(sid, "Profiler.enable"); await wsend(sid, "Profiler.setSamplingInterval", { interval: 200 }); await wsend(sid, "Profiler.start"); }
    await measure(label, act, null, wait);
    for (const [sid, info] of workers) {
      const r = await wsend(sid, "Profiler.stop");
      if (r.result?.profile) summarize(outDir, `${id}-${path.basename(info.url).split("-")[0]}`, `${label} [${path.basename(info.url).split("-")[0]}]`, r.result.profile);
      else console.log("NOPROFILE", JSON.stringify(r).slice(0, 200));
    }
  };
  const status = page.getByRole("button", { name: /^Current status/ });
  await profiled("w1", "購入状態を押す（ワーカー）(1)", () => status.nth(3).click(), 4000);
  await closeAny();
  await profiled("w2", "購入状態を押す（ワーカー）(2)", () => status.nth(4).click(), 4000);
  await closeAny();
  await profiled("w3", "モードを編集へ（ワーカー）", () => mode("編集モード").click(), 3000);
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
