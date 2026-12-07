// CPU profiles (page and workers) of "restore from Excel under another name" while 2 events are already stored.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(new URL("./profsum2.mjs", import.meta.url).href);
const [outDir, kind, eventXlsx] = process.argv.slice(2);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 10 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, btn, closeAny, menu, day, waitSaved } = h;
  await h.context.addInitScript(() => {
    const log = (window.__w = []);
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(url, opts) {
        super(url, opts);
        this.__n = String(url).split("/").pop().split("-")[0].slice(0, 24);
        this.addEventListener("message", (e) => log.push({ t: performance.now(), dir: "in", w: this.__n, id: e.data?.id }));
      }
      postMessage(msg, ...rest) {
        const t = performance.now();
        const r = super.postMessage(msg, ...rest);
        log.push({ t, dir: "out", w: this.__n, id: msg?.id, method: msg?.method ?? msg?.type, post: performance.now() - t });
        return r;
      }
    };
  });
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const restore = async (label, profile) => {
    await goEventList();
    await page.evaluate(() => { if (window.__w) window.__w.length = 0; });
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    const d = page.getByRole("dialog").last();
    const sessions = new Map();
    const waiting = new Map();
    let wid = 0;
    const wsend = (sessionId, method, params = {}) => new Promise((resolve) => { const id = ++wid; waiting.set(id, resolve); cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch((e) => resolve({ error: String(e) })); });
    if (profile) {
      cdp.on("Target.attachedToTarget", (e) => sessions.set(e.sessionId, e.targetInfo));
      cdp.on("Target.receivedMessageFromTarget", (e) => { const m = JSON.parse(e.message); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
      await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
      await page.waitForTimeout(500);
      for (const [sid, info] of sessions) if (info.type === "worker") { await wsend(sid, "Profiler.enable"); await wsend(sid, "Profiler.setSamplingInterval", { interval: 200 }); await wsend(sid, "Profiler.start"); }
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
      await cdp.send("Profiler.start");
    }
    await h.measure(label, () => d.getByRole("button", { name: "別名で復元", exact: true }).click(), () => day(2).waitFor({ timeout: 120000 }), 500);
    await waitSaved(90000);
    await page.waitForTimeout(500);
    if (profile) {
      const { profile: prof } = await cdp.send("Profiler.stop");
      summarize(outDir, "x-main", label + " [画面]", prof);
      for (const [sid, info] of sessions) {
        if (info.type !== "worker") continue;
        const r = await wsend(sid, "Profiler.stop");
        const name = path.basename(info.url).split("-")[0];
        if (r.result?.profile) summarize(outDir, "x-" + name, `${label} [${name}]`, r.result.profile);
      }
    }
    const d2 = await page.evaluate(() => ({ w: (window.__w || []).slice(), st: window.__p.st.slice() }));
    const t0 = d2.w[0]?.t ?? 0;
    const out = new Map(d2.w.filter((e) => e.dir === "out").map((e) => [e.w + e.id, e]));
    const calls = d2.w.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.w}.${o.method}@${Math.round(o.t - t0)}+${Math.round(e.t - o.t)}ms(post ${Math.round(o.post)})`; });
    console.log("WORKER", label, JSON.stringify(calls));
  };
  await waitSaved(60000);
  // The worker spy is installed by a reload; the stored event stays.
  await page.reload({ timeout: 120000 });
  await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 120000 });
  await btn("Excel取り込み").waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  await restore("Excel 復元（別名）（既存1件）", false);
  await restore("Excel 復元（別名）（既存2件・プロファイル）", true);
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
