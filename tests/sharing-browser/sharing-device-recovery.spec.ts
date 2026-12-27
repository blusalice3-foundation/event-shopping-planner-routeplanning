import { expect, test, type Locator, type Page } from "@playwright/test";
import { createSheetIdentityFingerprint } from "../../src/utils/sheetIdentity";
import { readBrowserEventLists } from "../browser/shopping-transfer-persisted-store";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closePanel,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  closeSyncPanel,
  panelOf,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
  syncIcon,
  type RestoredEventExtras,
} from "./sharingDevices";

// After a device was lost: another device of the same Google account takes
// the room in and gets back what the room holds (SHR-DEV-001 to 005) — the
// URL and the protection level of the items, the maps and the per-day
// settings, the account's own route, and, for the one who started the room,
// what "アイテム更新" needs. Against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`.
//
// Each browser context is one device with its own storage.

const DAY = "1日目";
const MAPS = ["1日目マップ", "１日目マップ"];
const SHEET_URL = "https://docs.google.com/spreadsheets/d/device-recovery/edit";
const SHEET_NAME = "品目表";
const IMPORTED_AT = "2026-12-01T00:00:00Z";
const ROUTE_RESTORED =
  "回る順番を戻しました。実行モードに切り替えると使えます。";

const itemUrl = (index: number): string =>
  `https://example.com/circle/${index}`;
/** The items as an event made from a sheet holds them. */
const FROM_SHEET: RestoredEventExtras = {
  item: (index) => ({
    url: itemUrl(index),
    source: "spreadsheet",
    sheetIdentityFingerprint: createSheetIdentityFingerprint(500 * index, ""),
  }),
  metadata: {
    spreadsheetUrl: SHEET_URL,
    spreadsheetSheetName: SHEET_NAME,
    lastImportDate: IMPORTED_AT,
  },
};

const synced = (page: Page, timeout = 60_000) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced", {
    timeout,
  });
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
const textOf = (value: unknown): string =>
  (value as { stringValue?: string } | undefined)?.stringValue ?? "";
const listOf = (value: unknown): string[] =>
  (
    (value as { arrayValue?: { values?: unknown[] } } | undefined)?.arrayValue
      ?.values ?? []
  ).map(textOf);
const roomIdOnServer = async (): Promise<string> => {
  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  return rooms[0].id;
};
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
/** The execute list of the day on the server, as the member last sent it. */
const serverRoute = async (roomId: string, uid: string): Promise<string[]> => {
  const routes = await serverDocuments(
    `sharingRooms/${roomId}/members/${uid}/routes`,
  );
  return routes.length === 1 ? listOf(routes[0].fields.itemIds) : [];
};
/** The execute list of the day as the device has saved it. */
const savedExecuteList = async (page: Page): Promise<string[] | null> => {
  for (const [key, value] of await savedInStore(page, "executeModeItems")) {
    // One record for each day: the key is the event's name and the day.
    if (key.startsWith("[")) {
      const [eventName, path] = JSON.parse(key) as [string, string[]];
      if (eventName === EVENT && path.length === 1 && path[0] === DAY)
        return value as string[];
      continue;
    }
    // Or everything in one record.
    const lists = (value as Record<string, Record<string, string[]>> | null)?.[
      EVENT
    ];
    if (lists?.[DAY]) return lists[DAY];
  }
  return null;
};
const savedMapNames = async (page: Page): Promise<string[]> =>
  (await savedInStore(page, "mapData"))
    .flatMap(([key]) => {
      if (!key.startsWith("mapData:")) return [];
      const [eventName, mapName] = JSON.parse(key.slice("mapData:".length)) as [
        string,
        string,
      ];
      return eventName === EVENT ? [mapName] : [];
    })
    .sort();
const savedItems = async (page: Page) =>
  (await readBrowserEventLists(page))[EVENT] ?? [];
const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);

/** The room of this account that this device has not taken in yet. */
const openAccountRoom = async (page: Page): Promise<Locator> => {
  await page
    .getByTestId("sharing-account-room")
    .getByRole("button", { name: "開く" })
    .click();
  const detail = page.getByTestId("sharing-room-detail");
  await expect(detail).toContainText(
    "まだこの端末のイベントに結び付いていません",
  );
  await detail.getByRole("button", { name: "この端末へ取り込む" }).click();
  return page.getByTestId("sharing-attach-room");
};
/** Takes the room in as a new event; the device had no event of that name. */
const takeInAsNewEvent = async (page: Page): Promise<void> => {
  const attach = await openAccountRoom(page);
  await expect(attach).toContainText("共有のアイテムは3件です。");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const detail = page.getByTestId("sharing-room-detail");
  const save = page.getByRole("button", { name: "確認して保存" });
  await expect(detail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
};

/**
 * The host restores the event (made from a sheet, with maps and an order of
 * its own) and shares it. Returns the invite link, with the event open.
 */
const hostShares = async (
  page: Page,
  order: readonly number[],
): Promise<string> => {
  await openApp(page);
  await signIn(page);
  await closePanel(page);
  await restoreEvent(page, EVENT, "item", true, true, false, order, FROM_SHEET);
  await openSharingOfOpenEvent(page);
  const create = page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const link = page.getByTestId("sharing-invite-url");
  await expect(link).toHaveValue(/#join=[A-Za-z0-9_-]{32}$/);
  const invite = await link.inputValue();
  await closePanel(page);
  return invite;
};

test.beforeEach(resetServer);

test("a member's other device gets the URLs, the protection, the maps and the member's own route back, and a device with a list of its own is asked", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const host = await newDevice(browser, "google-host");
  const first = await newDevice(browser, "google-member");
  const errors: string[] = [];
  host.page.on("pageerror", (error) => errors.push(error.message));
  first.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostShares(host.page, [1, 2, 3]);

  // The member's first device: the same items, and an order of its own.
  await openApp(first.page);
  await restoreEvent(first.page, EVENT, "item", true, true, false, [3, 1, 2]);
  await openInviteAndSignIn(first.page, invite);
  const join = first.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = first.page.getByTestId("sharing-attach-room");
  // The values of the existing event that the room's will replace are named.
  await expect(
    attach.getByTestId("sharing-attach-replaced-values"),
  ).toContainText("アイテムの URL と保護設定は、共有の内容に置き換わります。");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(first.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(first.page);
  await openEvent(first.page);
  await synced(host.page);
  await synced(first.page);

  const roomId = await roomIdOnServer();
  const memberUid = await uidOf(roomId, MEMBER_NAME);
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([3, 1, 2]));
  // The member's existing event took the host's URL of each item.
  await expect
    .poll(async () => (await savedItems(first.page)).map((item) => item.url))
    .toEqual([1, 2, 3].map(itemUrl));

  // The first device is lost.
  await first.context.close();

  // ── a device that has never seen the room ───────────────────────────────
  const second = await newDevice(browser, "google-member");
  second.page.on("pageerror", (error) => errors.push(error.message));
  await openApp(second.page);
  await signIn(second.page);
  await takeInAsNewEvent(second.page);
  await closePanel(second.page);
  await openEvent(second.page);
  await synced(second.page);

  // The items with the host's URL, protection level and provenance.
  await expect
    .poll(async () =>
      (await savedItems(second.page)).map((item) => ({
        id: item.id,
        url: item.url,
        protectionLevel: item.protectionLevel,
        source: item.source,
        sheetIdentityFingerprint: item.sheetIdentityFingerprint,
      })),
    )
    .toEqual(
      [1, 2, 3].map((index) => ({
        id: `item-${index}`,
        url: itemUrl(index),
        protectionLevel: "none",
        source: "spreadsheet",
        sheetIdentityFingerprint: createSheetIdentityFingerprint(
          500 * index,
          "",
        ),
      })),
    );
  // The maps.
  await expect
    .poll(() => savedMapNames(second.page), { timeout: 30_000 })
    .toEqual([...MAPS].sort());
  // The member's own route, in the order of the lost device.
  await expect
    .poll(() => savedExecuteList(second.page), { timeout: 30_000 })
    .toEqual(ids([3, 1, 2]));
  const panel = await openSyncPanel(second.page);
  await expect(panel).toContainText(ROUTE_RESTORED);
  await closeSyncPanel(second.page);
  // The room's route was not replaced by the empty list of the new device.
  await synced(second.page);
  expect(await serverRoute(roomId, memberUid)).toEqual(ids([3, 1, 2]));
  // Where the host's sheet is stays with the host: nothing of it is here.
  expect(
    JSON.stringify(await savedInStore(second.page, "eventMetadata")),
  ).not.toContain("device-recovery");
  await second.context.close();

  // ── a device that already holds the event, with another order ───────────
  const third = await newDevice(browser, "google-member");
  third.page.on("pageerror", (error) => errors.push(error.message));
  await third.page.addInitScript(() =>
    localStorage.setItem("purchaseStatusControlMode", "radial"),
  );
  await openApp(third.page);
  await restoreEvent(third.page, EVENT, "item", true, true, false, [2, 3, 1]);
  await third.page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await third.page
    .getByRole("button", { name: "イベント一覧画面へ", exact: true })
    .click();
  await signIn(third.page);
  const attachThird = await openAccountRoom(third.page);
  await attachThird
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attachThird
    .getByRole("button", { name: "置き換えて結び付ける" })
    .click();
  const detail = third.page.getByTestId("sharing-room-detail");
  await expect(detail).toBeVisible();

  // Neither side is replaced unasked: the room screen asks.
  const restore = detail.getByTestId("sharing-route-restore");
  await expect(
    restore.getByTestId("sharing-route-restore-question"),
  ).toBeVisible({ timeout: 60_000 });
  // Each day that differs is asked about on its own, with the number of
  // items on both sides.
  const asked = restore.getByRole("group", { name: `「${DAY}」の回る順番` });
  await expect(asked).toContainText(`「${DAY}」`);
  await expect(asked.getByTestId("sharing-route-restore-counts")).toContainText(
    "サーバー：3件／この端末：3件",
  );
  await expect(restore.getByTestId("sharing-route-restore-day")).toHaveCount(1);
  expect(await savedExecuteList(third.page)).toEqual(ids([2, 3, 1]));
  expect(await serverRoute(roomId, memberUid)).toEqual(ids([3, 1, 2]));
  // The icon of the event says that a choice waits.
  await closePanel(third.page);
  await openEvent(third.page);
  await expect(syncIcon(third.page)).toHaveAttribute(
    "data-sync-tone",
    "attention",
  );
  const thirdPanel = await openSyncPanel(third.page);
  await expect(thirdPanel).toContainText("共有：回る順番を選択");
  await thirdPanel.getByTestId("sharing-route-restore-server").click();
  await expect(
    thirdPanel.getByTestId("sharing-route-restore-result"),
  ).toHaveText(`「${DAY}」：${ROUTE_RESTORED}`);
  await closeSyncPanel(third.page);
  await expect
    .poll(() => savedExecuteList(third.page), { timeout: 30_000 })
    .toEqual(ids([3, 1, 2]));
  await synced(third.page);
  expect(await serverRoute(roomId, memberUid)).toEqual(ids([3, 1, 2]));

  // The room screen has a button that compares again, whenever it is asked.
  await openSharingOfOpenEvent(third.page);
  const again = third.page
    .getByTestId("sharing-room-detail")
    .getByTestId("sharing-route-restore");
  await again.getByTestId("sharing-route-restore-button").click();
  await expect(again.getByTestId("sharing-route-restore-result")).toHaveText(
    "この端末の回る順番は、サーバーにあるものと同じです。",
  );
  expect(await savedExecuteList(third.page)).toEqual(ids([3, 1, 2]));

  // A purchase the member records on an item without protection raises the
  // protection, on the server and on the host's device (SHR-DEV-003).
  await closePanel(third.page);
  await third.page
    .locator('[data-item-id="item-1"]')
    .first()
    .getByRole("button", {
      name: "Current status: 未購入. Click to change.",
      exact: true,
    })
    .click();
  await third.page
    .getByRole("radio", { name: "Purchasedに変更", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/items`))
          .map((entry) => [
            entry.id,
            textOf(entry.fields.purchaseStatus),
            textOf(entry.fields.protectionLevel),
          ])
          .sort(),
      { timeout: 60_000 },
    )
    .toEqual([
      ["item-1", "Purchased", "deletable"],
      ["item-2", "None", "none"],
      ["item-3", "None", "none"],
    ]);
  await expect
    .poll(
      async () =>
        (await savedItems(host.page)).map((item) => item.protectionLevel),
      { timeout: 60_000 },
    )
    .toEqual(["deletable", "none", "none"]);
  await synced(third.page);

  expect(errors).toEqual([]);
  await host.context.close();
  await third.context.close();
});

test("the host's other device keeps the room's maps, gets the sheet and the host's own route back, and goes on with the item update", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const first = await newDevice(browser, "google-host");
  const errors: string[] = [];
  first.page.on("pageerror", (error) => errors.push(error.message));

  await hostShares(first.page, [2, 1, 3]);
  await synced(first.page);
  const roomId = await roomIdOnServer();
  const hostUid = await uidOf(roomId, HOST_NAME);
  const mapsOnServer = async (): Promise<string[]> =>
    (await serverDocuments(`sharingRooms/${roomId}/maps`))
      .map((entry) => entry.id)
      .sort();
  await expect.poll(mapsOnServer, { timeout: 30_000 }).toHaveLength(2);
  const mapsBefore = await mapsOnServer();
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual(ids([2, 1, 3]));
  // Where the sheet is: kept by the room, for the host alone.
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/hostState`)).map(
          (entry) => [
            entry.id,
            textOf(entry.fields.spreadsheetUrl),
            textOf(entry.fields.spreadsheetSheetName),
            textOf(entry.fields.lastImportDate),
          ],
        ),
      { timeout: 30_000 },
    )
    .toEqual([["current", SHEET_URL, SHEET_NAME, IMPORTED_AT]]);

  // The first device is lost.
  await first.context.close();

  const second = await newDevice(browser, "google-host");
  second.page.on("pageerror", (error) => errors.push(error.message));
  await second.page.addInitScript(() =>
    localStorage.setItem("purchaseStatusControlMode", "radial"),
  );
  await openApp(second.page);
  await signIn(second.page);
  await expect(second.page.getByTestId("sharing-account-room")).toContainText(
    "あなたが始めた共有",
  );
  await takeInAsNewEvent(second.page);
  await closePanel(second.page);
  await openEvent(second.page);
  await synced(second.page);

  // The device had no map: the room's maps are still there, and here now.
  await expect
    .poll(() => savedMapNames(second.page), { timeout: 30_000 })
    .toEqual([...MAPS].sort());
  expect(await mapsOnServer()).toEqual(mapsBefore);
  // The host's own route.
  await expect
    .poll(() => savedExecuteList(second.page), { timeout: 30_000 })
    .toEqual(ids([2, 1, 3]));
  expect(await serverRoute(roomId, hostUid)).toEqual(ids([2, 1, 3]));
  // Where the sheet is.
  await expect
    .poll(
      async () =>
        JSON.stringify(await savedInStore(second.page, "eventMetadata")),
      { timeout: 30_000 },
    )
    .toContain(SHEET_URL);
  const metadata = JSON.stringify(
    await savedInStore(second.page, "eventMetadata"),
  );
  expect(metadata).toContain(SHEET_NAME);
  expect(metadata).toContain(IMPORTED_AT);

  // The update from the sheet goes on from here: the sheet is known, the
  // rows are matched with the items, and the change reaches the room.
  await second.page.route("**/api/google-sheets-csv", (route) => {
    const rows = [1, 2, 3].map((index) => {
      const cells = Array<string>(27).fill("");
      cells[12] = `サークル${index}`;
      cells[13] = DAY;
      cells[14] = "東A";
      cells[15] = `0${index}a`;
      cells[16] = `新刊${index}`;
      cells[17] = index === 1 ? "800" : String(500 * index);
      cells[26] = "1";
      return cells.join(",");
    });
    return route.fulfill({
      status: 200,
      contentType: "text/csv; charset=utf-8",
      body: [Array<string>(27).fill("header").join(","), ...rows].join("\n"),
    });
  });
  await openApp(second.page);
  await second.page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await expect(panelOf(second.page)).toContainText(
    "このタブが共有の送受信を担当します。",
  );
  await closePanel(second.page);
  await second.page
    .locator("li[data-menu-owner]")
    .getByRole("button", { name: "メニュー", exact: true })
    .click();
  await second.page
    .getByRole("dialog", { name: `${EVENT}の操作` })
    .getByRole("button", { name: "🔄 アイテム更新", exact: true })
    .click();
  // The sheet is not asked for again.
  const review = second.page.getByRole("dialog", {
    name: "アイテム更新の確認",
    exact: true,
  });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(
    second.page.getByRole("textbox", {
      name: "スプレッドシートURL",
      exact: true,
    }),
  ).toHaveCount(0);
  await review.getByRole("button", { name: "更新を実行", exact: true }).click();
  await expect(review).toBeHidden();
  await expect
    .poll(async () => (await savedItems(second.page)).map((item) => item.price))
    .toEqual([800, 1000, 1500]);
  // No item was added or lost: the rows were matched with the items.
  expect((await savedItems(second.page)).map((item) => item.id)).toEqual(
    ids([1, 2, 3]),
  );
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/items`))
          .map((entry) => [
            entry.id,
            (entry.fields.price as { integerValue?: string } | undefined)
              ?.integerValue,
          ])
          .sort(),
      { timeout: 60_000 },
    )
    .toEqual([
      ["item-1", "800"],
      ["item-2", "1000"],
      ["item-3", "1500"],
    ]);
  expect(await mapsOnServer()).toEqual(mapsBefore);

  expect(errors).toEqual([]);
  await second.context.close();
});
