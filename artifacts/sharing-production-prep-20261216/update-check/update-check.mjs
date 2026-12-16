// Local check of an application update from one built release to another on
// the same origin, with data in IndexedDB. Nothing here touches a hosted
// environment: the script serves a built `dist` from its own HTTP server and
// drives a Chromium with a persistent profile, so the Service Worker, Cache
// Storage and IndexedDB of one run are still there in the next run.
//
// Usage:
//   node update-check.mjs <step> --modules <work tree with node_modules>
//     --dist <work tree whose dist is served> --profile <browser profile dir>
//     --out <output dir> [--label <name>] [--xlsx <full export to restore>]
//
// Steps:
//   open     Open the application, wait for it to start, report its state.
//   restore  As `open`, then restore the event from the full export.
//   wait     As `open`, then wait until a new Service Worker is waiting.
//
// The report holds counts and SHA-256 digests of the stored records, never
// the records themselves.

import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const PORT = 4195;
const ORIGIN = `http://localhost:${PORT}`;
const CACHE_PREFIX = "event-shopping-planner-precache-";

const [step, ...rest] = process.argv.slice(2);
const options = {};
for (let index = 0; index < rest.length; index += 2) {
  options[rest[index].replace(/^--/, "")] = rest[index + 1];
}
for (const name of ["modules", "dist", "profile", "out"]) {
  if (!options[name]) throw new Error(`--${name} is required`);
}
const label = options.label ?? step;

const require = createRequire(path.join(options.modules, "package.json"));
const { chromium } = require("@playwright/test");

const distRoot = path.join(options.dist, "dist") + path.sep;
const vercelConfig = JSON.parse(
  await readFile(path.join(options.dist, "vercel.json"), "utf8"),
);

// The header rules of vercel.json, in the small subset of its path syntax
// that the file uses: literal paths, `:name` segments and `(.*)`.
const headerRules = vercelConfig.headers.map(({ source, headers }) => ({
  pattern: new RegExp(
    `^${source
      .replace(/[.+?^${}|[\]\\]/g, (character) =>
        character === "." ? "\\." : `\\${character}`,
      )
      .replace(/:[A-Za-z]+/g, "[^/.]+")}$`,
  ),
  headers,
}));

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

const served = [];
const cspReports = [];
const apiRequests = {};

const server = createServer((request, response) => {
  void (async () => {
    const pathname = decodeURIComponent(
      new URL(request.url ?? "/", ORIGIN).pathname,
    );
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      // This server has no API functions. It reads the body, counts the
      // request and answers 404.
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      if (pathname === "/api/csp-report") {
        cspReports.push(Buffer.concat(chunks).toString("utf8").slice(0, 2000));
      }
      apiRequests[pathname] = (apiRequests[pathname] ?? 0) + 1;
      response.writeHead(404, { "Cache-Control": "no-store" });
      response.end();
      return;
    }
    let filePath = path.join(distRoot, pathname === "/" ? "index.html" : pathname);
    if (!filePath.startsWith(distRoot)) {
      response.writeHead(400);
      response.end();
      return;
    }
    let rewritten = false;
    try {
      if (!(await stat(filePath)).isFile()) throw new Error("not a file");
    } catch {
      // The SPA rewrite of vercel.json.
      filePath = path.join(distRoot, "index.html");
      rewritten = true;
    }
    const body = await readFile(filePath);
    const headers = {
      // What the host sends for a static file when no rule sets it.
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type":
        CONTENT_TYPES[path.extname(filePath).toLowerCase()] ??
        "application/octet-stream",
      "Content-Length": body.byteLength,
    };
    for (const rule of headerRules) {
      if (!rule.pattern.test(pathname)) continue;
      for (const { key, value } of rule.headers) headers[key] = value;
    }
    served.push({ pathname, rewritten });
    response.writeHead(200, headers);
    response.end(body);
  })().catch((error) => {
    if (!response.headersSent) response.writeHead(500);
    response.end(String(error));
  });
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(PORT, "127.0.0.1", resolve);
});
// `localhost` may resolve to ::1 first.
const serverV6 = createServer((request, response) =>
  server.emit("request", request, response),
);
await new Promise((resolve) => {
  serverV6.once("error", resolve);
  serverV6.listen(PORT, "::1", resolve);
});

const builtIdentity = JSON.parse(
  await readFile(path.join(distRoot, "release-identity.json"), "utf8"),
);

const context = await chromium.launchPersistentContext(options.profile, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  locale: "ja-JP",
  timezoneId: "Asia/Tokyo",
});
const page = context.pages()[0] ?? (await context.newPage());
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text().slice(0, 500));
});
page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 500)));
page.on("requestfailed", (request) =>
  failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText}`),
);
await page.addInitScript(() => {
  window.__cspViolations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    window.__cspViolations.push(
      `${event.violatedDirective} ${event.blockedURI}`.slice(0, 300),
    );
  });
});

const waitForStart = async () => {
  await page.waitForFunction(
    () =>
      document.querySelector("[data-diagnostic-code]") !== null ||
      (document.getElementById("loading-screen")?.classList.contains("hidden") ===
        true &&
        (document.getElementById("root")?.childElementCount ?? 0) > 0),
    undefined,
    { timeout: 120_000 },
  );
};

const readState = () =>
  page.evaluate(async (cachePrefix) => {
    const digest = async (bytes) =>
      [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    const encoder = new TextEncoder();
    // A stable text form of a stored value. Binary values become their
    // digest, so that a record's digest covers them without holding them.
    const canonical = async (value) => {
      if (value === null || typeof value !== "object") {
        return typeof value === "undefined"
          ? "undefined"
          : typeof value === "bigint"
            ? `bigint:${value}`
            : JSON.stringify(value);
      }
      if (value instanceof Date) return `date:${value.toISOString()}`;
      if (value instanceof Blob) {
        return `blob:${value.type}:${value.size}:${await digest(await value.arrayBuffer())}`;
      }
      if (value instanceof ArrayBuffer) return `buffer:${await digest(value)}`;
      if (ArrayBuffer.isView(value)) {
        return `view:${await digest(
          value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
        )}`;
      }
      if (Array.isArray(value)) {
        const parts = [];
        for (const item of value) parts.push(await canonical(item));
        return `[${parts.join(",")}]`;
      }
      if (value instanceof Map) return `map:${await canonical([...value.entries()])}`;
      if (value instanceof Set) return `set:${await canonical([...value.values()])}`;
      const parts = [];
      for (const key of Object.keys(value).sort()) {
        parts.push(`${JSON.stringify(key)}:${await canonical(value[key])}`);
      }
      return `{${parts.join(",")}}`;
    };
    const promisify = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

    const databases = {};
    for (const { name, version } of await indexedDB.databases()) {
      const database = await promisify(indexedDB.open(name));
      const stores = {};
      for (const storeName of [...database.objectStoreNames].sort()) {
        const transaction = database.transaction(storeName, "readonly");
        const store = transaction.objectStore(storeName);
        const keys = await promisify(store.getAllKeys());
        const values = await promisify(store.getAll());
        const text = await canonical(
          keys.map((key, index) => [key, values[index]]),
        );
        stores[storeName] = {
          records: keys.length,
          bytes: text.length,
          sha256: await digest(encoder.encode(text)),
        };
      }
      database.close();
      databases[name] = { version, stores };
    }

    const registration = await navigator.serviceWorker.getRegistration("/");
    const cacheNames = (await caches.keys()).sort();
    const cacheEntries = {};
    for (const cacheName of cacheNames) {
      cacheEntries[cacheName] = (await (await caches.open(cacheName)).keys()).length;
    }
    return {
      buildId:
        document
          .querySelector('meta[name="event-shopping-planner-build-id"]')
          ?.content.trim() ?? null,
      recoveryDiagnosticCode:
        document.querySelector("[data-diagnostic-code]")?.dataset.diagnosticCode ??
        null,
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      worker: {
        active: registration?.active?.state ?? null,
        waiting: registration?.waiting?.state ?? null,
        installing: registration?.installing?.state ?? null,
      },
      precacheNames: cacheNames.filter((name) => name.startsWith(cachePrefix)),
      otherCacheNames: cacheNames.filter((name) => !name.startsWith(cachePrefix)),
      cacheEntries,
      localStorageKeys: Object.keys(localStorage).sort(),
      databases,
      headings: [...document.querySelectorAll("h1, h2")]
        .slice(0, 5)
        .map((element) => (element.textContent ?? "").trim().length),
      itemCards: document.querySelectorAll("[data-item-id]").length,
      cspViolations: window.__cspViolations ?? [],
    };
  }, CACHE_PREFIX);

const report = {
  label,
  step,
  servedSourceSha: builtIdentity.sourceSha,
  servedVariantId: builtIdentity.variantId,
  origin: ORIGIN,
};
await mkdir(options.out, { recursive: true });
const shot = (name) =>
  page.screenshot({ path: path.join(options.out, `${label}-${name}.png`) });

try {
  await page.goto(`${ORIGIN}/`);
  await waitForStart();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Let the start-up writes and the update check settle.
  await page.waitForTimeout(3000);
  report.afterStart = await readState();
  await shot("start");

  if (step === "restore") {
    if (!options.xlsx) throw new Error("--xlsx is required");
    await page
      .locator('input[aria-label="Excelファイルを選択"]')
      .setInputFiles(options.xlsx);
    const dialog = page.getByRole("dialog", {
      name: "バックアップからイベントを復元",
    });
    await dialog.waitFor({ state: "visible", timeout: 120_000 });
    await shot("restore-dialog");
    report.restoreDialogButtons = await dialog
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => button.textContent?.trim()));
    report.restoreDialogRadios = await dialog
      .getByRole("radio")
      .evaluateAll((radios) =>
        radios.map((radio) => ({
          checked: radio.checked,
          label: radio.closest("label")?.textContent?.trim().slice(0, 40) ?? null,
        })),
      );
    if (options.confirm) {
      await dialog.getByRole("button", { name: options.confirm, exact: true }).click();
      const review = page.getByRole("dialog", { name: /の復元内容を確認$/ });
      const outcome = await Promise.race([
        review.waitFor({ state: "visible", timeout: 120_000 }).then(() => "review"),
        dialog.waitFor({ state: "hidden", timeout: 120_000 }).then(() => "closed"),
      ]);
      report.restoreOutcome = outcome;
      if (outcome === "review") {
        await shot("restore-review");
        await review.getByRole("button", { name: "確認して保存", exact: true }).click();
        await review.waitFor({ state: "hidden", timeout: 120_000 });
      }
      await dialog.waitFor({ state: "hidden", timeout: 120_000 });
      await page.waitForTimeout(5000);
      report.afterRestore = await readState();
      await shot("restored");
    }
  }

  if (step === "wait") {
    const deadline = Date.now() + 120_000;
    for (;;) {
      const state = await readState();
      report.afterWait = state;
      if (state.worker.waiting === "installed") break;
      if (Date.now() > deadline) {
        report.waitTimedOut = true;
        break;
      }
      await page.waitForTimeout(1000);
    }
    await shot("waiting");
    if (options.save) {
      // The designed path: save from the update notice, then close every page.
      const notice = page.locator("[data-pwa-update-notice]");
      report.noticeBeforeSave = await notice.locator("h2").textContent();
      await notice.locator("button[data-pwa-save-and-flush]").click();
      await notice
        .getByText("更新の準備ができました")
        .waitFor({ state: "visible", timeout: 60_000 });
      report.noticeAfterSave = await notice.locator("h2").textContent();
      report.afterSave = await readState();
      await shot("ready-to-close");
    }
  }

  if (step === "act") {
    // A list of clicks, read from a file, with a screenshot after each.
    const actions = JSON.parse(await readFile(options.actions, "utf8"));
    report.actions = [];
    for (const [index, action] of actions.entries()) {
      const target =
        action.role !== undefined
          ? page.getByRole(action.role, { name: action.name, exact: action.exact ?? true })
          : action.title !== undefined
            ? page.getByTitle(action.title, { exact: true })
            : action.css !== undefined
              ? page.locator(action.css)
              : page.getByText(action.text, { exact: action.exact ?? true });
      const found = await target.count();
      await target.nth(action.nth ?? 0).click({ timeout: 15_000 });
      await page.waitForTimeout(action.settle ?? 1500);
      report.actions.push({ index, found });
      await shot(`act-${index}`);
    }
    await page.waitForTimeout(4000);
    report.afterActions = await readState();
  }

  if (options.reload) {
    await page.reload();
    await waitForStart();
    await page.waitForTimeout(3000);
    report.afterReload = await readState();
    await shot("reload");
  }
} catch (error) {
  report.error = String(error).slice(0, 1000);
  await shot("error").catch(() => {});
} finally {
  // Requests to /api fail here because this server has none; they are counted
  // apart from every other failure.
  const isApi = (text) => text.includes(`${ORIGIN}/api/`);
  report.apiRequestsAnswered404 = apiRequests;
  report.consoleErrors = consoleErrors.filter(
    (text) => !text.startsWith("Failed to load resource: the server responded with a status of 404"),
  );
  report.console404Count = consoleErrors.length - report.consoleErrors.length;
  report.pageErrors = pageErrors;
  report.failedRequests = failedRequests.filter((text) => !isApi(text));
  report.failedApiRequestCount = failedRequests.filter(isApi).length;
  report.cspReports = cspReports;
  report.servedRequests = served.length;
  report.servedRewrites = served
    .filter(({ rewritten, pathname }) => rewritten && pathname !== "/")
    .map(({ pathname }) => pathname);
  await context.close();
  server.closeAllConnections();
  serverV6.closeAllConnections();
  server.close();
  serverV6.close();
  await writeFile(
    path.join(options.out, `${label}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
}
console.log(JSON.stringify(report, null, 2));
if (report.error) process.exitCode = 1;
