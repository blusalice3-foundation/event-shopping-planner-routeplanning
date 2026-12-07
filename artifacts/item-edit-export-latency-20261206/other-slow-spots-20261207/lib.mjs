// Shared harness for the latency survey. Nothing here writes into the repository.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const repo = process.env.ESP_REPO;
const require = createRequire(path.join(repo, "package.json"));
export const { chromium } = require("@playwright/test");
export const base = "http://127.0.0.1:4190/";

export async function startPreview() {
  const child = spawn(
    process.execPath,
    [path.join(repo, "node_modules/vite/bin/vite.js"), "preview", "--host", "127.0.0.1", "--port", "4190", "--strictPort"],
    { cwd: repo, stdio: ["ignore", "ignore", "inherit"] },
  );
  for (let i = 0; i < 150; i++) {
    // Node's fetch refuses port 4190, so probe the socket instead.
    const up = await new Promise((r) => {
      const s = net.connect(4190, "127.0.0.1");
      s.once("connect", () => (s.destroy(), r(true)));
      s.once("error", () => r(false));
    });
    if (up) return child;
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error("preview did not start");
}

export async function open({ outDir, kind, eventXlsx, cpu }) {
  const phone = kind === "phone";
  const throttle = Number(cpu ?? process.env.CPU ?? (phone ? 4 : 1));
  fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(outDir, "profile-" + kind);
  fs.rmSync(profile, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(
    profile,
    phone
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block", acceptDownloads: true }
      : { viewport: { width: 1280, height: 800 }, serviceWorkers: "block", acceptDownloads: true },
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
  // With the CPU slowed down, one click can keep the page busy for longer than 5 s; the click must not give up before that.
  page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT || (phone ? 45000 : 5000)));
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
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${kind}-${name}.png`) }).catch(() => {});
  const dump = async (label, rootSel = "body") => {
    const list = await page
      .locator(rootSel)
      .last()
      .evaluate((root) =>
        [...root.querySelectorAll("button, input, select, textarea, [role=tab], [role=checkbox], [role=radio], [role=switch], [draggable=true]")]
          .filter((e) => e.offsetParent !== null)
          .slice(0, 140)
          .map(
            (e) =>
              `${e.tagName.toLowerCase()}${e.type ? ":" + e.type : ""}|${(e.getAttribute("aria-label") || e.getAttribute("title") || e.placeholder || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28)}${e.disabled ? "|disabled" : ""}`,
          ),
      )
      .catch((e) => ["ERR " + String(e).slice(0, 100)]);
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
      const ltMax = d.lt.length ? Math.max(...d.lt.map((e) => e.d)) : 0;
      const saving = d.st.find((s) => s.label !== "保存済み" && s.label !== "none" && !s.label.startsWith("保存済み"));
      const saved = saving ? d.st.find((s) => s.t > saving.t && (s.label.startsWith("保存済み") || s.label === "none")) : null;
      const origin = firstEv ?? p0;
      const r = {
        name,
        evMax: Math.round(evMax),
        evName: worst?.n ?? "",
        lafMax: Math.round(lafMax),
        lafSum: Math.round(lafSum),
        ltMax: Math.round(ltMax),
        busy: firstEv != null && busyEnd != null ? Math.round(busyEnd - firstEv) : 0,
        node: Math.round(n1 - n0),
        save: saving && saved ? Math.round(saved.t - origin) : saving ? "unfinished" : "",
      };
      results.push(r);
      console.log("M", JSON.stringify(r));
      return r;
    } catch (e) {
      console.log("FAILSTEP", name, String(e).split("\n")[0].slice(0, 220));
      results.push({ name, fail: String(e).split("\n")[0].slice(0, 160) });
      await shot(`fail-${results.length}`);
      await dump("fail:" + name);
      return null;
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
      await esc();
      const dis = page.getByRole("button", { name: /^破棄/ });
      if (await dis.count()) await dis.first().click({ timeout: 2000 }).catch(() => {});
      const c = page.locator('[aria-modal="true"]').last().getByRole("button", { name: /^(キャンセル|閉じる|破棄|×|取消|No)/ });
      if (await c.count()) await c.first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  };
  const mode = (m) => page.getByRole("group", { name: "モード切替" }).getByRole("button", { name: m, exact: true });
  const menu = () => btn("メインメニュー").click();
  const cards = () => page.locator("[data-item-id]");
  const day = (n) => page.getByRole("button", { name: new RegExp("^" + n + "日目") }).first();
  const waitSaved = async (timeout = 20000) => {
    await page
      .waitForFunction(() => {
        const el = document.querySelector('[role="status"][aria-label]');
        return !el || (el.getAttribute("aria-label") || "").startsWith("保存済み");
      }, null, { timeout })
      .catch(() => console.log("NOTE not saved within", timeout));
  };
  const longPressCard = async (n) => {
    const pt = await cards()
      .nth(n)
      .evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        for (let y = r.top + 6; y < r.bottom - 4; y += 6)
          for (let x = r.left + 30; x < r.right - 10; x += 12) {
            const t = document.elementFromPoint(x, y);
            if (t && el.contains(t) && !t.closest("[data-drag-handle], button, input, select, a, label, [data-no-long-press]")) return { x, y };
          }
        return null;
      });
    if (!pt) throw new Error("no press point");
    if (phone && !process.env.MOUSE_PRESS) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pt.x, y: pt.y }] });
      await page.waitForTimeout(800);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(pt.x, pt.y);
      await page.mouse.down();
      await page.waitForTimeout(800);
      await page.mouse.up();
    }
    await page.waitForTimeout(300);
  };

  // ---- setup: restore the event file under a new name ----
  let n0 = performance.now();
  try {
    await page.goto(base, { timeout: 60000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 60000 });
  } catch (e) {
    // Do not leave the browser running: it keeps the script alive.
    await context.close().catch(() => {});
    throw e;
  }
  await page.waitForTimeout(800);
  await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
  const restore = page.getByRole("dialog").last();
  n0 = performance.now();
  await restore.getByRole("button", { name: "別名で復元", exact: true }).click();
  await day(2).waitFor({ timeout: 90000 });
  console.log("T restore-xlsx", Math.round(performance.now() - n0));
  await page.waitForTimeout(3000);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  console.log("CPU", throttle, "KIND", kind);
  const save = () => fs.writeFileSync(path.join(outDir, `${kind}-results.json`), JSON.stringify(results, null, 1));
  return { context, page, cdp, phone, results, measure, dump, shot, btn, esc, closeAny, mode, menu, cards, day, waitSaved, longPressCard, settle, reset, save, outDir, kind };
}
