import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  EVENT,
  MEMBER_NAME,
  closePanel,
  hostSharesEvent,
  newDevice,
  openApp,
  openInviteAndSignIn,
  resetServer,
  restoreEvent,
  serverDocuments,
} from "../../../tests/sharing-browser/sharingDevices";

// M6: an update of the app that arrives through the real service worker while
// a device holds changes the server has not confirmed (plan 5.7). Two builds
// of the same code with different release identities are served one after
// the other from the same address. See README.md beside this file.
//
// Unlike `npm run test:sharing-browser`, the service worker is not blocked
// here: every request of the page, the ones to the emulators included, passes
// through it.

const BUILD_A = path.resolve(process.env.ESP_PWA_UPDATE_BUILD_A ?? "missing");
const BUILD_B = path.resolve(process.env.ESP_PWA_UPDATE_BUILD_B ?? "missing");
const PORT = 4174;

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/** Serves one of the two builds; `root` is switched by the test. */
let root = BUILD_A;
let server: Server;

/** The commit a build was made from, read from its release identity file. */
const sourceShaOf = (build: string): string => {
  const name = readdirSync(build).find((entry) =>
    /^release-identity\.[0-9a-f]{40}\.[0-9a-f]{64}\.json$/.test(entry),
  );
  if (!name) throw new Error(`no release identity in ${build}`);
  return name.split(".")[1] ?? "";
};

test.beforeAll(async () => {
  for (const build of [BUILD_A, BUILD_B])
    if (!existsSync(path.join(build, "sw.js")))
      throw new Error(`"${build}" is not a build with a service worker`);
  server = createServer((request, response) => {
    const pathname = decodeURIComponent(
      new URL(request.url ?? "/", "http://local.invalid").pathname,
    );
    const file = path.join(root, pathname === "/" ? "index.html" : pathname);
    if (
      !file.startsWith(root) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      response.writeHead(404, { "cache-control": "no-store" }).end();
      return;
    }
    response.writeHead(200, {
      "content-type":
        TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));
});
test.afterAll(
  () => new Promise<void>((resolve) => server.close(() => resolve())),
);
test.beforeEach(async () => {
  root = BUILD_A;
  await resetServer();
});

const card = (page: Page, itemId: string): Locator =>
  page.locator(`[data-item-id="${itemId}"]`).first();
const strip = (page: Page): Locator => page.getByTestId("sharing-sync-strip");
const statusButton = (page: Page, itemId: string, label: string): Locator =>
  card(page, itemId).getByRole("button", {
    name: `Current status: ${label}. Click to change.`,
    exact: true,
  });
const setStatus = async (
  page: Page,
  itemId: string,
  from: string,
  to: string,
): Promise<void> => {
  await statusButton(page, itemId, from).click();
  await page.getByRole("radio", { name: `${to}に変更`, exact: true }).click();
};
const synced = (page: Page, timeout = 30_000) =>
  expect(strip(page)).toHaveAttribute("data-sync-tone", "synced", { timeout });
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};

const SERVER = /^http:\/\/127\.0\.0\.1:(8085|9099)\//;
const COMMIT = /^http:\/\/127\.0\.0\.1:8085\/.*:commit/;
const cutServer = (context: BrowserContext): Promise<void> =>
  context.route(SERVER, (route) => route.abort("internetdisconnected"));

/** Runs in the page: the operation IDs and states in the outbox store. */
const storedOutbox = (): Promise<Array<{ id: string; state: string }>> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("EventShoppingPlannerSharingDB");
    open.onerror = () => reject(new Error("the sharing database did not open"));
    open.onsuccess = () => {
      const db = open.result;
      const request = db
        .transaction("sharingOutbox", "readonly")
        .objectStore("sharingOutbox")
        .getAll();
      request.onerror = () => reject(new Error("the outbox was not read"));
      request.onsuccess = () => {
        const records = request.result as Array<{
          operationId?: unknown;
          state?: unknown;
        }>;
        db.close();
        resolve(
          records
            .map((record) => ({
              id: String(record.operationId),
              state: String(record.state),
            }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        );
      };
    };
  });

/** Runs in the page: the service worker's state and what it has cached. */
const workerState = async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  const names = await caches.keys();
  const urls: string[] = [];
  for (const name of names)
    for (const request of await (await caches.open(name)).keys())
      urls.push(request.url);
  return {
    controlled: navigator.serviceWorker.controller !== null,
    active: registration?.active?.state ?? null,
    waiting: registration?.waiting?.state ?? null,
    installing: registration?.installing?.state ?? null,
    cacheNames: names,
    foreignUrls: urls.filter((url) => !url.startsWith(location.origin + "/")),
    cachedCount: urls.length,
  };
};

/** Runs in the page: the commit the page's index.html was built from. */
const buildIdOfPage = (): string | null =>
  document
    .querySelector('meta[name="event-shopping-planner-build-id"]')
    ?.getAttribute("content") ?? null;

const integerOf = (value: unknown): number =>
  Number((value as { integerValue?: string } | undefined)?.integerValue);
const textOf = (value: unknown): string =>
  String((value as { stringValue?: string } | undefined)?.stringValue);
const serverItem = async (roomId: string, itemId: string) => {
  const found = (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
    (document) => document.id === itemId,
  );
  if (!found) throw new Error(`no item ${itemId} on the server`);
  return found.fields;
};

const shareBetweenTwoDevices = async (browser: Browser) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  for (const device of [host, member])
    await device.context.addInitScript(() =>
      localStorage.setItem("purchaseStatusControlMode", "radial"),
    );
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostSharesEvent(host.page, true);
  await closePanel(host.page);
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await member.page
    .getByTestId("sharing-attach-room")
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);
  return { host, member, errors };
};

test("an update of the app keeps a change without an answer and a change that was not sent, and each is applied once", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const shaA = sourceShaOf(BUILD_A);
  const shaB = sourceShaOf(BUILD_B);
  expect(shaA).not.toBe(shaB);
  const note = (label: string, value: unknown) =>
    test.info().annotations.push({
      type: label,
      description: JSON.stringify(value),
    });

  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const [room] = await serverDocuments("sharingRooms");
  if (!room) throw new Error("no room on the server");
  const roomId = room.id;

  // Both devices run build A under its service worker. A page is controlled
  // from its first reload on.
  for (const device of [host, member]) {
    await openApp(device.page);
    await openEvent(device.page);
    await synced(device.page);
  }
  const hostBefore = await host.page.evaluate(workerState);
  note("host before the update", hostBefore);
  expect(hostBefore.controlled).toBe(true);
  const before = await member.page.evaluate(workerState);
  note("member before the update", before);
  expect(before.controlled).toBe(true);
  expect(before.cacheNames).toEqual([
    expect.stringContaining(`event-shopping-planner-precache-${shaA}-`),
  ]);

  // 1. A purchase reaches the server, but its answer never reaches the
  //    device; from then on the server cannot be reached at all.
  let commits = 0;
  await member.context.route(COMMIT, async (route) => {
    commits += 1;
    if (commits === 1) {
      await route.fetch();
      await cutServer(member.context);
    }
    await route.abort("connectionreset");
  });
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(strip(member.page)).toHaveAttribute("data-sync-unknown", "1", {
    timeout: 60_000,
  });
  await expect
    .poll(async () => integerOf((await serverItem(roomId, "item-1")).rowVersion))
    .toBe(2);
  // 2. A second purchase is recorded while the server is out of reach. The
  //    count of pending changes includes the one without an answer.
  await setStatus(member.page, "item-2", "未購入", "Postpone");
  await expect(strip(member.page)).toHaveAttribute("data-sync-pending", "2");
  await expect
    .poll(async () => (await member.page.evaluate(storedOutbox)).length)
    .toBe(2);
  const held = await member.page.evaluate(storedOutbox);
  note("outbox before the update", held);
  expect(held.map((record) => record.state).sort()).toEqual([
    "outcome_unknown",
    "queued",
  ]);
  expect(integerOf((await serverItem(roomId, "item-2")).rowVersion)).toBe(1);

  // 3. The address now serves build B. The page is loaded again: the old
  //    worker still answers with build A, the new one installs and waits.
  root = BUILD_B;
  await openApp(member.page);
  await member.page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
  await expect
    .poll(async () => (await member.page.evaluate(workerState)).waiting, {
      timeout: 120_000,
    })
    .toBe("installed");
  const during = await member.page.evaluate(workerState);
  note("member while the new worker waits", during);
  expect(during.active).toBe("activated");
  // The old client goes on working, with what it held.
  await openEvent(member.page);
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await expect(statusButton(member.page, "item-2", "後回し")).toBeVisible();
  await expect(strip(member.page)).toHaveAttribute("data-sync-pending", "2", {
    timeout: 30_000,
  });
  await expect(strip(member.page)).toHaveAttribute("data-sync-unknown", "1");
  expect(await member.page.evaluate(storedOutbox)).toEqual(held);

  // 4. Every page of the app is closed and the app is opened again: the new
  //    worker takes over, and the device starts build B.
  await member.page.close();
  member.page = await member.context.newPage();
  member.page.on("pageerror", (error) => errors.push(error.message));
  await openApp(member.page);
  await expect
    .poll(
      async () => {
        const state = await member.page.evaluate(workerState);
        return [state.waiting, state.cacheNames.length];
      },
      { timeout: 60_000 },
    )
    .toEqual([null, 1]);
  const after = await member.page.evaluate(workerState);
  note("member after the update", after);
  expect(after.controlled).toBe(true);
  expect(after.cacheNames).toEqual([
    expect.stringContaining(`event-shopping-planner-precache-${shaB}-`),
  ]);
  // The device still holds both changes, under the same IDs.
  await openEvent(member.page);
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await expect(statusButton(member.page, "item-2", "後回し")).toBeVisible();
  await expect(strip(member.page)).toHaveAttribute("data-sync-pending", "2", {
    timeout: 30_000,
  });
  await expect(strip(member.page)).toHaveAttribute("data-sync-unknown", "1");
  await expect(strip(member.page)).not.toContainText("同期済み");
  expect(
    (await member.page.evaluate(storedOutbox)).map((record) => record.id),
  ).toEqual(held.map((record) => record.id));

  // 5. The server is back.
  await member.context.unroute(SERVER);
  await member.context.unroute(COMMIT);
  await member.page.getByTestId("sharing-sync-refresh").click();
  await synced(member.page, 90_000);
  const unknown = held.find((record) => record.state === "outcome_unknown");
  const first = await serverItem(roomId, "item-1");
  // The change without an answer had been applied; it is not applied again.
  expect(integerOf(first.rowVersion)).toBe(2);
  expect(textOf(first.lastOperationId)).toBe(unknown?.id);
  expect(integerOf((await serverItem(roomId, "item-2")).rowVersion)).toBe(2);
  await expect
    .poll(async () => (await member.page.evaluate(storedOutbox)).length)
    .toBe(0);
  await expect(member.page.getByTestId("sharing-attention-open")).toHaveCount(0);

  // 6. The host still runs build A and has not been reloaded: the two builds
  //    go on exchanging changes.
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await expect(statusButton(host.page, "item-2", "後回し")).toBeVisible();
  await setStatus(host.page, "item-3", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-3", "購入済")).toBeVisible({
    timeout: 30_000,
  });
  await synced(host.page);
  await synced(member.page);

  // 7. Nothing of the server's answers is in the caches of either device.
  const hostState = await host.page.evaluate(workerState);
  const memberState = await member.page.evaluate(workerState);
  note("host at the end", hostState);
  note("member at the end", memberState);
  expect(hostState.foreignUrls).toEqual([]);
  expect(memberState.foreignUrls).toEqual([]);
  // The host's page is still the one build A served. Its browser may have
  // found the new worker by itself; that one then waits beside the old one.
  expect(hostState.cacheNames).toContainEqual(
    expect.stringContaining(`event-shopping-planner-precache-${shaA}-`),
  );
  expect(await host.page.evaluate(buildIdOfPage)).toBe(shaA);
  expect(await member.page.evaluate(buildIdOfPage)).toBe(shaB);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
