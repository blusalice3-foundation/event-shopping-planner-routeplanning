import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

// A diagnosis, not a performance measurement and not an acceptance test
// (plan 5.5b, 5.7): the performance runs sometimes stop because the app does
// not start in a new browser context within 15 seconds. This repeats only
// that step (a new context, the service worker allowed, a first start) many
// times against a preview of the build, and records how each start went.
// sample-tcp.ps1 records the PC's TCP connections meanwhile.

const COUNT = Number(process.env.ESP_STARTUP_DIAG_COUNT ?? "600");
const OUT = path.resolve(
  process.env.ESP_STARTUP_DIAG_OUT ?? "artifacts/playwright/startup-loop",
);
const START_TIMEOUT_MS = 15_000;

type Start = {
  index: number;
  at: string;
  outcome: "started" | "recovery" | "loading" | "other";
  startMs: number | null;
  identityMs: number | null;
  workerMs: number | null;
  diagnosticCode: string | null;
  failedRequests: Record<string, number>;
  pageErrors: string[];
};

test("the app starts in a new browser context, again and again", async ({
  browser,
}) => {
  test.setTimeout(COUNT * 40_000);
  mkdirSync(OUT, { recursive: true });
  const lines = path.join(OUT, "starts.jsonl");
  writeFileSync(lines, "");
  const counts: Record<Start["outcome"], number> = {
    started: 0,
    recovery: 0,
    loading: 0,
    other: 0,
  };
  const startTimes: number[] = [];
  const identityTimes: number[] = [];

  for (let index = 0; index < COUNT; index++) {
    // As the performance spec does: a new context, so nothing of the last
    // start is left, and a service worker that installs from the network.
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      hasTouch: true,
      serviceWorkers: "allow",
    });
    const page = await context.newPage();
    const failedRequests: Record<string, number> = {};
    const pageErrors: string[] = [];
    let identityMs: number | null = null;
    page.on("requestfailed", (request) => {
      const key = `${new URL(request.url()).pathname} ${request.failure()?.errorText ?? ""}`;
      failedRequests[key] = (failedRequests[key] ?? 0) + 1;
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("requestfinished", (request) => {
      if (new URL(request.url()).pathname !== "/release-identity.json") return;
      const timing = request.timing();
      if (timing.responseEnd >= 0) identityMs = Math.round(timing.responseEnd);
    });

    const begun = Date.now();
    let outcome: Start["outcome"] = "other";
    let startMs: number | null = null;
    let diagnosticCode: string | null = null;
    try {
      await page.goto("/", { timeout: START_TIMEOUT_MS });
      await page.waitForFunction(
        () => {
          const root = document.querySelector("#root");
          if (root?.getAttribute("data-pwa-recovery") === "true") return true;
          const loading = document.querySelector<HTMLElement>("#loading-screen");
          const hidden =
            !loading || getComputedStyle(loading).display === "none";
          return hidden && (root?.childElementCount ?? 0) > 0;
        },
        undefined,
        { timeout: START_TIMEOUT_MS },
      );
      diagnosticCode = await page
        .locator("[data-diagnostic-code]")
        .first()
        .getAttribute("data-diagnostic-code", { timeout: 500 })
        .catch(() => null);
      const recovery = await page
        .locator('#root[data-pwa-recovery="true"]')
        .count();
      outcome = recovery > 0 ? "recovery" : "started";
      if (outcome === "started") startMs = Date.now() - begun;
    } catch {
      const loading = await page
        .locator("#loading-screen")
        .isVisible()
        .catch(() => false);
      outcome = loading ? "loading" : "other";
    }

    // Let the first install finish, so that every start puts the same load
    // (the whole precache) on the server and on the PC's sockets.
    let workerMs: number | null = null;
    if (outcome === "started") {
      const workerBegun = Date.now();
      const active = await page
        .evaluate(
          () =>
            Promise.race([
              navigator.serviceWorker.ready.then(() => true),
              new Promise<boolean>((resolve) =>
                setTimeout(() => resolve(false), 30_000),
              ),
            ]),
        )
        .catch(() => false);
      if (active) workerMs = Date.now() - workerBegun;
    }

    const start: Start = {
      index,
      at: new Date(begun).toISOString(),
      outcome,
      startMs,
      identityMs,
      workerMs,
      diagnosticCode,
      failedRequests,
      pageErrors,
    };
    appendFileSync(lines, `${JSON.stringify(start)}\n`);
    counts[outcome] += 1;
    if (startMs !== null) startTimes.push(startMs);
    if (identityMs !== null) identityTimes.push(identityMs);
    if (outcome !== "started")
      await page
        .screenshot({ path: path.join(OUT, `start-${index}.png`) })
        .catch(() => {});
    await context.close();
  }

  const quantile = (values: number[], q: number): number | null => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  };
  const summary = {
    diagnosticOnly: true,
    acceptanceMeasurement: false,
    count: COUNT,
    counts,
    startMs: {
      median: quantile(startTimes, 0.5),
      p95: quantile(startTimes, 0.95),
      max: quantile(startTimes, 1),
    },
    identityMs: {
      median: quantile(identityTimes, 0.5),
      p95: quantile(identityTimes, 0.95),
      max: quantile(identityTimes, 1),
    },
  };
  writeFileSync(
    path.join(OUT, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  // The loop itself must have run to its end; how the starts went is the
  // finding, and is read from the summary.
  expect(counts.started + counts.recovery + counts.loading + counts.other).toBe(
    COUNT,
  );
});
