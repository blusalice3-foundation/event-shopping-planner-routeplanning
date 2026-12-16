import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The preview server on 4173 always sends the same build, and Playwright's
// request interception bypasses the browser HTTP cache. This spec therefore
// serves the built `dist` from its own HTTP server, which can (1) let the
// browser keep every file for an hour, the way a host with a default
// `Cache-Control: max-age=3600` does, and (2) replace the release with a next
// one while the browser still holds the previous files in its HTTP cache.
//
// The next release is the built release with only its source SHA rewritten
// (file names and text bodies). The runtime compares the SHA in the page's
// meta elements with the SHA in the worker's precached identity, so this is
// enough to tell the two releases apart.

// `dist` is build output, not a source file. It is located from this file's
// directory and not through a URL relative to `import.meta.url`: the
// dependency check (`npm run verify:dependency-usage`) reads such a URL as a
// source dependency and cannot resolve it in a checkout that has not been
// built.
const distRoot =
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dist") +
  path.sep;
const CACHE_PREFIX = "event-shopping-planner-precache-";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const TEXT_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".svg",
  ".webmanifest",
]);

type Release = "previous" | "next";

type ServedRequest = Readonly<{ release: Release; pathname: string }>;

type ReleaseHost = Readonly<{
  origin: string;
  previousSourceSha: string;
  nextSourceSha: string;
  variantId: string;
  requests: ServedRequest[];
  publishNextRelease(): void;
  close(): Promise<void>;
}>;

const cacheControlFor = (pathname: string): string => {
  // These two follow the delivery contract of the real host (vercel.json).
  if (pathname === "/sw.js") return "public, max-age=0, must-revalidate";
  if (pathname === "/release-identity.json") return "private, no-store";
  // Everything else, the HTML shell included, may be kept for an hour.
  return "public, max-age=3600";
};

const startReleaseHost = async (): Promise<ReleaseHost> => {
  const builtIdentity = JSON.parse(
    await readFile(path.join(distRoot, "release-identity.json"), "utf8"),
  ) as { sourceSha: string; variantId: string };
  const previousSourceSha = builtIdentity.sourceSha;
  const nextSourceSha = [...previousSourceSha]
    .map((digit) => ((Number.parseInt(digit, 16) + 1) % 16).toString(16))
    .join("");
  const requests: ServedRequest[] = [];
  let currentRelease: Release = "previous";

  const server = createServer((request, response) => {
    const release = currentRelease;
    const respondNotFound = (): void => {
      response.writeHead(404, { "Cache-Control": "no-store" });
      response.end();
    };
    void (async () => {
      // The log keeps the percent-encoded form, which is also the form of the
      // keys in Cache Storage.
      const requestedPathname = new URL(
        request.url ?? "/",
        "http://release-host.invalid",
      ).pathname;
      requests.push({ release, pathname: requestedPathname });
      const pathname = decodeURIComponent(requestedPathname);
      const servedSha = release === "next" ? nextSourceSha : previousSourceSha;
      const otherSha = release === "next" ? previousSourceSha : nextSourceSha;
      // A file named after the other release does not exist in this one.
      if (pathname.includes(otherSha)) {
        respondNotFound();
        return;
      }
      const filePath = path.join(
        distRoot,
        (pathname === "/" ? "/index.html" : pathname).replaceAll(
          servedSha,
          previousSourceSha,
        ),
      );
      if (!filePath.startsWith(distRoot)) {
        respondNotFound();
        return;
      }
      let body: Buffer;
      try {
        body = await readFile(filePath);
      } catch {
        respondNotFound();
        return;
      }
      const extension = path.extname(filePath).toLowerCase();
      if (release === "next" && TEXT_EXTENSIONS.has(extension)) {
        body = Buffer.from(
          body.toString("utf8").replaceAll(previousSourceSha, nextSourceSha),
          "utf8",
        );
      }
      response.writeHead(200, {
        "Cache-Control": cacheControlFor(pathname),
        "Content-Length": body.byteLength,
        "Content-Type": CONTENT_TYPES[extension] ?? "application/octet-stream",
      });
      response.end(body);
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${port}`,
    previousSourceSha,
    nextSourceSha,
    variantId: builtIdentity.variantId,
    requests,
    publishNextRelease: () => {
      currentRelease = "next";
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
};

type StartOutcome = {
  buildId: string | null;
  recoveryDiagnosticCode: string | null;
  controllerScriptUrl: string | null;
};

// Waits until the outer agent has either started the application or stopped
// on the recovery screen, and reports which one happened.
const readStartOutcome = async (page: Page): Promise<StartOutcome> => {
  await page.waitForFunction(
    () =>
      document.querySelector("[data-diagnostic-code]") !== null ||
      (document
        .getElementById("loading-screen")
        ?.classList.contains("hidden") === true &&
        (document.getElementById("root")?.childElementCount ?? 0) > 0),
  );
  return page.evaluate(() => ({
    buildId:
      document
        .querySelector<HTMLMetaElement>(
          'meta[name="event-shopping-planner-build-id"]',
        )
        ?.content.trim() ?? null,
    recoveryDiagnosticCode:
      document.querySelector<HTMLElement>("[data-diagnostic-code]")?.dataset
        .diagnosticCode ?? null,
    controllerScriptUrl: navigator.serviceWorker.controller?.scriptURL ?? null,
  }));
};

const readPrecacheNames = (page: Page): Promise<string[]> =>
  page.evaluate(
    async (prefix) =>
      (await caches.keys()).filter((name) => name.startsWith(prefix)),
    CACHE_PREFIX,
  );

// The waiting worker takes over only after every page of the previous worker
// has closed. Its activation deletes the previous precache, so a page that
// still sees the previous precache was served by the previous worker.
const openPageAfterActivation = async (
  context: BrowserContext,
  origin: string,
  previousCacheName: string,
): Promise<Page> => {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const candidate = await context.newPage();
    await candidate.goto(`${origin}/`);
    if (!(await readPrecacheNames(candidate)).includes(previousCacheName)) {
      return candidate;
    }
    await candidate.close();
    if (Date.now() > deadline) {
      throw new Error(
        "The waiting Service Worker did not activate after every page closed.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};

test("starts the updated release when the host lets the browser cache index.html", async ({
  context,
}) => {
  test.setTimeout(120_000);
  const host = await startReleaseHost();
  const previousCacheName = `${CACHE_PREFIX}${host.previousSourceSha}-${host.variantId}`;
  const nextCacheName = `${CACHE_PREFIX}${host.nextSourceSha}-${host.variantId}`;
  const workerScriptUrl = `${host.origin}/sw.js`;

  try {
    const page = await context.newPage();
    await page.goto(`${host.origin}/`);
    expect(await readStartOutcome(page)).toEqual({
      buildId: host.previousSourceSha,
      recoveryDiagnosticCode: null,
      controllerScriptUrl: null,
    });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    // The first load is not controlled by the worker, so these fetches use the
    // browser HTTP cache directly. The second one cannot reach the network: it
    // shows that the browser now keeps the previous index.html as fresh.
    const shellKeptByHttpCache = await page.evaluate(async () => {
      await (await fetch("/index.html")).text();
      try {
        const response = await fetch("/index.html", {
          cache: "only-if-cached",
          mode: "same-origin",
        });
        return response.ok ? await response.text() : null;
      } catch {
        return null;
      }
    });
    expect(shellKeptByHttpCache).toContain(
      `content="${host.previousSourceSha}"`,
    );

    await page.reload();
    expect(await readStartOutcome(page)).toEqual({
      buildId: host.previousSourceSha,
      recoveryDiagnosticCode: null,
      controllerScriptUrl: workerScriptUrl,
    });
    expect(await readPrecacheNames(page)).toEqual([previousCacheName]);

    host.publishNextRelease();
    const requestCountBeforeUpdate = host.requests.length;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration("/");
      if (!registration) {
        throw new Error("Service Worker registration is missing.");
      }
      await registration.update();
    });
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const registration =
              await navigator.serviceWorker.getRegistration("/");
            return Boolean(registration?.waiting);
          }),
        { timeout: 60_000 },
      )
      .toBe(true);

    // The page now tells the user about the waiting update. The outer agent
    // builds this notice without class names, so its look comes only from the
    // application stylesheet (src/styles/pwa-update-notice.css). Soft, so that
    // a failure here still reports how the update itself ends.
    const updateNotice = page.locator("[data-pwa-update-notice]");
    await expect.soft(updateNotice).toBeVisible({ timeout: 30_000 });
    const updateNoticeLook = await page.evaluate(() => {
      const notice = document.querySelector("[data-pwa-update-notice]");
      const heading = notice?.querySelector("h2");
      const button = notice?.querySelector("button");
      if (!notice || !heading || !button) return null;
      return {
        display: getComputedStyle(notice).display,
        headingWeight: getComputedStyle(heading).fontWeight,
        buttonBackground: getComputedStyle(button).backgroundColor,
        buttonHeight: Math.round(button.getBoundingClientRect().height),
      };
    });
    expect.soft(updateNoticeLook).toEqual({
      display: "flex",
      headingWeight: "700",
      buttonBackground: "rgb(37, 99, 235)",
      buttonHeight: 44,
    });

    // Every file of the next precache was requested from the host, although
    // the browser HTTP cache still held fresh copies from the previous release.
    const nextPrecache = await page.evaluate(
      async ({ cacheName, previousSourceSha }) => {
        const cache = await caches.open(cacheName);
        const pathnames: string[] = [];
        const pathnamesWithPreviousBytes: string[] = [];
        for (const request of await cache.keys()) {
          const pathname = new URL(request.url).pathname;
          pathnames.push(pathname);
          const response = await cache.match(request);
          if ((await response?.text())?.includes(previousSourceSha)) {
            pathnamesWithPreviousBytes.push(pathname);
          }
        }
        return { pathnames, pathnamesWithPreviousBytes };
      },
      { cacheName: nextCacheName, previousSourceSha: host.previousSourceSha },
    );
    const requestedFromNextRelease = new Set(
      host.requests
        .slice(requestCountBeforeUpdate)
        .filter(({ release }) => release === "next")
        .map(({ pathname }) => pathname),
    );
    // Soft, so that a failure here still reports how the next start ends.
    expect.soft(nextPrecache.pathnames).toContain("/index.html");
    expect
      .soft(
        nextPrecache.pathnames.filter(
          (pathname) => !requestedFromNextRelease.has(pathname),
        ),
      )
      .toEqual([]);
    expect.soft(nextPrecache.pathnamesWithPreviousBytes).toEqual([]);

    await page.close();
    const updatedPage = await openPageAfterActivation(
      context,
      host.origin,
      previousCacheName,
    );
    expect(await readStartOutcome(updatedPage)).toEqual({
      buildId: host.nextSourceSha,
      recoveryDiagnosticCode: null,
      controllerScriptUrl: workerScriptUrl,
    });
    expect(await readPrecacheNames(updatedPage)).toEqual([nextCacheName]);
    await expect(updatedPage.locator("#loading-screen")).toBeHidden();
    await expect(updatedPage.locator("#root")).not.toHaveAttribute(
      "data-pwa-recovery",
      "true",
    );
  } finally {
    await host.close();
  }
});
