import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { digestMap } from "../../src/features/sharing/domain/mapCodec";
import { canonicalJson } from "../../src/features/sharing/domain/sharedMap";
import type { DayMapData } from "../../src/types/map";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closePanel,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  panelOf,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
} from "./sharingDevices";

// The maps, halls, per-day settings and routes of a shared event between two
// browsers (milestone M4b), against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`.
//
// Each browser context is one device with its own storage.

const MAPS = ["1日目マップ", "１日目マップ"];
const MEMBER_MAP_REASON =
  "共有中のイベントでは、地図の取り込み、ブロックとホールの編集、使う地図の選択、ホールへの割り当ての変更は、共有を作成した人だけができます。";

const strip = (page: Page): Locator => page.getByTestId("sharing-sync-strip");
const synced = (page: Page) =>
  expect(strip(page)).toHaveAttribute("data-sync-tone", "synced");
const refusalShown = async (page: Page, reason: string): Promise<void> => {
  await expect(page.getByTestId("item-entry-refusal-announcer")).toContainText(
    reason,
  );
  await expect(page.getByText(reason).first()).toBeVisible();
};
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
const mapSelect = (page: Page): Locator =>
  page.getByRole("combobox", { name: "利用するマップ", exact: true });
const menuTool = async (page: Page, name: string): Promise<void> => {
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByRole("button", { name, exact: true }).click();
};
/** The maps the device has saved for the event, by name. */
const savedMaps = async (page: Page): Promise<Record<string, DayMapData>> =>
  Object.fromEntries(
    (await savedInStore(page, "mapData")).flatMap(([key, value]) => {
      if (!key.startsWith("mapData:")) return [];
      const [eventName, mapName] = JSON.parse(key.slice("mapData:".length)) as [
        string,
        string,
      ];
      return eventName === EVENT ? [[mapName, value as DayMapData]] : [];
    }),
  );
const savedText = async (page: Page, storeName: string): Promise<string> =>
  canonicalJson(await savedInStore(page, storeName));
const openVisitList = (page: Page) => menuTool(page, "訪問リスト");
/**
 * The spaces of the device's own list of visits (the one that can be
 * reordered), in its order. Opens the list and closes it again.
 */
const ownVisitOrder = async (page: Page): Promise<string[]> => {
  await openVisitList(page);
  const panel = page.getByRole("complementary", { name: "訪問先リスト" });
  await expect(panel).toBeVisible();
  const spaces = panel.locator(
    ".flex-1.min-w-0 > div > span.font-semibold:first-child",
  );
  await expect(spaces).toHaveCount(3);
  const order = (await spaces.allTextContents()).map((text) =>
    text.trim().toUpperCase(),
  );
  await panel.getByTitle("閉じる", { exact: true }).click();
  await expect(panel).toBeHidden();
  return order;
};
/** The list of another member's visits beside the map (read only). */
const shownVisitList = (page: Page) => page.getByTestId("map-visit-list");
/** The spaces of that list, in its order. */
const shownVisitOrder = async (page: Page): Promise<string[]> => {
  const panel = shownVisitList(page);
  await expect(panel.getByText("合計 3 箇所")).toBeVisible();
  return panel
    .locator("button .font-medium > span:first-child")
    .allTextContents();
};
const roomIdOnServer = async (): Promise<string> => {
  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  return rooms[0].id;
};
const textOf = (value: unknown): string =>
  (value as { stringValue?: string } | undefined)?.stringValue ?? "";

/**
 * The host restores the event with its maps and shares it. Returns the invite
 * link, with the host's panel closed and the event open.
 */
const hostSharesEventWithMaps = async (page: Page): Promise<string> => {
  await openApp(page);
  await signIn(page);
  await closePanel(page);
  await restoreEvent(page, EVENT, "item", true, true);
  await openSharingOfOpenEvent(page);
  const create = page.getByTestId("sharing-create-room");
  // What will be distributed is shown before the room exists.
  const maps = create.getByTestId("sharing-create-maps");
  for (const name of MAPS) await expect(maps).toContainText(name);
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

test("a member receives the host's maps and halls with the same content, cannot change them, and follows the host's choice of a map", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostSharesEventWithMaps(host.page);

  // The member holds the same items and no map.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, false);
  expect(await savedMaps(member.page)).toEqual({});
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  for (const name of MAPS)
    await expect(attach.getByTestId("sharing-attach-maps")).toContainText(name);
  // No map of the same name on this device: nothing is asked.
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);

  // The maps arrive, with the content the server names (the same hash) and
  // the content the host holds.
  await expect
    .poll(async () => Object.keys(await savedMaps(member.page)).sort(), {
      timeout: 30_000,
    })
    .toEqual([...MAPS].sort());
  const roomId = await roomIdOnServer();
  const catalogs = await serverDocuments(`sharingRooms/${roomId}/maps`);
  expect(catalogs.map((entry) => textOf(entry.fields.mapKey)).sort()).toEqual(
    [...MAPS].sort(),
  );
  const memberMaps = await savedMaps(member.page);
  const hostMaps = await savedMaps(host.page);
  for (const catalog of catalogs) {
    const mapKey = textOf(catalog.fields.mapKey);
    const hash = textOf(catalog.fields.contentHash);
    expect(await digestMap(memberMaps[mapKey])).toBe(hash);
    expect(await digestMap(hostMaps[mapKey])).toBe(hash);
  }
  // The halls, with the host's IDs.
  await expect
    .poll(() => savedText(member.page, "hallDefinitions"), { timeout: 30_000 })
    .toBe(await savedText(host.page, "hallDefinitions"));
  expect(await savedText(member.page, "hallDefinitions")).toContain(
    '"id":"hall"',
  );
  await expect(member.page.getByTestId("sharing-map-status")).toHaveCount(0);

  // The received map is the event's map: its spaces open their items.
  await member.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await member.page.locator("canvas").click({ position: { x: 42, y: 42 } });
  const popup = member.page.getByRole("dialog", {
    name: "東A-1のアイテム一覧",
  });
  await expect(popup).toBeVisible();
  await popup
    .getByRole("button", { name: "東A-1のアイテム一覧を閉じる", exact: true })
    .click();

  // The member cannot change the maps, blocks, halls or the map in use.
  for (const tool of ["ブロック定義", "ホール定義", "マップデータ取り込み"]) {
    await menuTool(member.page, tool);
    await refusalShown(member.page, MEMBER_MAP_REASON);
    await expect(member.page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(mapSelect(member.page)).toHaveValue(MAPS[0]);
  await mapSelect(member.page).selectOption(MAPS[1]);
  await refusalShown(member.page, MEMBER_MAP_REASON);
  await expect(mapSelect(member.page)).toHaveValue(MAPS[0]);
  expect(await savedText(member.page, "hallDefinitions")).toBe(
    await savedText(host.page, "hallDefinitions"),
  );

  // The host chooses the other map of the day; the member's device follows.
  await expect(mapSelect(host.page)).toHaveValue(MAPS[0]);
  await mapSelect(host.page).selectOption(MAPS[1]);
  await expect(mapSelect(host.page)).toHaveValue(MAPS[1]);
  await expect(mapSelect(member.page)).toHaveValue(MAPS[1], {
    timeout: 30_000,
  });
  await synced(host.page);
  await synced(member.page);

  // The host ends the room: the maps and the settings leave the server.
  await openSharingOfOpenEvent(host.page);
  const detail = host.page.getByTestId("sharing-room-detail");
  await detail.getByRole("button", { name: "共有を終了する" }).click();
  await panelOf(host.page)
    .getByRole("button", { name: "終了する", exact: true })
    .click();
  await expect
    .poll(
      async () => [
        (await serverDocuments(`sharingRooms/${roomId}/maps`)).length,
        (await serverDocuments(`sharingRooms/${roomId}/layout`)).length,
      ],
      { timeout: 30_000 },
    )
    .toEqual([0, 0]);
  // The member keeps what it received.
  expect(Object.keys(await savedMaps(member.page)).sort()).toEqual(
    [...MAPS].sort(),
  );

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("a device shows another member's route in that member's order, leaves its own as it was, and the route leaves the server with the member", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostSharesEventWithMaps(host.page);

  // The member holds the event with maps of the same names, and visits the
  // spaces in another order than the host.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, true, false, [3, 1, 2]);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  // Its maps of the same names will be replaced: it is asked first.
  await expect(
    attach.getByRole("group", { name: "地図の置き換えの確認" }),
  ).toContainText(`「${EVENT}」には、共有の地図と同じ名前の地図があります`);
  await expect(member.page.getByTestId("sharing-room-detail")).toHaveCount(0);
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);

  // Both routes reach the server.
  const roomId = await roomIdOnServer();
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  const uidOf = (nickname: string): string =>
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    "";
  const routesOf = (nickname: string) =>
    serverDocuments(`sharingRooms/${roomId}/members/${uidOf(nickname)}/routes`);
  await expect
    .poll(
      async () => [
        (await routesOf(HOST_NAME)).length,
        (await routesOf(MEMBER_NAME)).length,
      ],
      { timeout: 30_000 },
    )
    .toEqual([1, 1]);

  // The order on the member's own device.
  await member.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  const memberOrder = await ownVisitOrder(member.page);
  expect(memberOrder).toEqual(["東A-03A", "東A-01A", "東A-02A"]);

  // The host's own order, and what the host's device has saved.
  await host.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  const view = host.page.getByTestId("sharing-route-view");
  await expect(view).toHaveAttribute("data-route-view", "self");
  const hostOrder = await ownVisitOrder(host.page);
  expect(hostOrder).toEqual(["東A-01A", "東A-02A", "東A-03A"]);
  const savedBefore = await Promise.all(
    ["executeModeItems", "eventLists", "eventConsistency"].map((store) =>
      savedText(host.page, store),
    ),
  );

  // The host looks at the member's route: the member's order, said in words.
  await host.page
    .getByTestId("sharing-route-member")
    .selectOption({ label: `${MEMBER_NAME}さん` });
  await expect(view).toHaveAttribute("data-route-view", "member");
  await expect(view.getByRole("status")).toContainText(
    `【${MEMBER_NAME}さんの回る順番を表示中。あなたの回る順番ではありません】3件。最後の更新`,
    { timeout: 30_000 },
  );
  await expect(view.getByRole("status")).toContainText(
    "その後の変更が、まだ届いていないことがあります",
  );
  // The list beside the map shows the member's visits in the member's order,
  // and says whose they are. It cannot be reordered.
  const listButton = view.getByTestId("sharing-route-list");
  await listButton.click();
  const list = shownVisitList(host.page);
  await expect(
    list.getByRole("heading", {
      name: `${MEMBER_NAME}さんの回る順番（表示のみ）`,
    }),
  ).toBeVisible();
  expect(await shownVisitOrder(host.page)).toEqual(memberOrder);
  // Closed from the list: the keyboard focus is back on what opens it.
  await list
    .getByRole("button", {
      name: `${MEMBER_NAME}さんの回る順番（表示のみ）を閉じる`,
    })
    .click();
  await expect(list).toBeHidden();
  await expect(listButton).toBeFocused();
  // The tool that opens the device's own list opens this one instead.
  await openVisitList(host.page);
  await expect(list).toBeVisible();
  await expect(
    host.page.getByRole("complementary", { name: "訪問先リスト" }),
  ).toHaveCount(0);
  expect(await shownVisitOrder(host.page)).toEqual(memberOrder);

  // On a screen as narrow as a phone, the list and the bar stay inside the
  // width of the screen; the list is closed with its own button, and the
  // controls of the bar can then be reached.
  const narrow = { width: 360, height: 740 };
  await host.page.setViewportSize(narrow);
  await expect(list).toBeVisible();
  const insideWidth = async (part: Locator): Promise<void> => {
    await part.scrollIntoViewIfNeeded();
    const box = await part.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(narrow.width);
  };
  await insideWidth(list);
  await list
    .getByRole("button", {
      name: `${MEMBER_NAME}さんの回る順番（表示のみ）を閉じる`,
    })
    .click();
  await expect(list).toBeHidden();
  await insideWidth(view);
  for (const control of [
    host.page.getByTestId("sharing-route-member"),
    listButton,
    host.page.getByTestId("sharing-route-self"),
  ])
    await insideWidth(control);
  await expect(view.getByRole("status")).toContainText(
    `【${MEMBER_NAME}さんの回る順番を表示中。あなたの回る順番ではありません】`,
  );
  await host.page.setViewportSize({ width: 1280, height: 720 });

  // Back to the own route: as it was, and nothing of it was saved anew.
  await host.page.getByTestId("sharing-route-self").click();
  await expect(view).toHaveAttribute("data-route-view", "self");
  await expect(list).toBeHidden();
  expect(await ownVisitOrder(host.page)).toEqual(hostOrder);
  expect(
    await Promise.all(
      ["executeModeItems", "eventLists", "eventConsistency"].map((store) =>
        savedText(host.page, store),
      ),
    ),
  ).toEqual(savedBefore);
  await synced(host.page);

  // The member leaves: its route leaves the server, the host's stays.
  await openSharingOfOpenEvent(member.page);
  const detail = member.page.getByTestId("sharing-room-detail");
  await detail.getByRole("button", { name: "退出する" }).click();
  await panelOf(member.page)
    .getByRole("button", { name: "退出する", exact: true })
    .last()
    .click();
  await expect
    .poll(
      async () => [
        (await routesOf(HOST_NAME)).length,
        (await routesOf(MEMBER_NAME)).length,
      ],
      { timeout: 30_000 },
    )
    .toEqual([1, 0]);
  // Nobody is left to look at.
  await expect(host.page.getByTestId("sharing-route-view")).toHaveCount(0, {
    timeout: 30_000,
  });

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// SHR-MAP-008: what a device received stays in its own event after it is no
// longer in the room. (The end of the room is in the first test.)

/** The maps, halls and settings of maps the device has saved, as texts. */
const MAP_STORES = [
  "mapData",
  "hallDefinitions",
  "hallRouteSettings",
  "eventConsistency",
];
const savedMapStores = (page: Page): Promise<string[]> =>
  Promise.all(MAP_STORES.map((store) => savedText(page, store)));

/**
 * The host shares the event with its maps; the member, whose copy of the
 * event has no map, joins and receives them. Both end with the event open.
 */
const memberReceivesTheMaps = async (browser: Browser) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostSharesEventWithMaps(host.page);
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, false);
  expect(await savedMaps(member.page)).toEqual({});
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
  await expect
    .poll(async () => Object.keys(await savedMaps(member.page)).sort(), {
      timeout: 30_000,
    })
    .toEqual([...MAPS].sort());
  await expect
    .poll(() => savedText(member.page, "hallDefinitions"), { timeout: 30_000 })
    .toBe(await savedText(host.page, "hallDefinitions"));
  await synced(member.page);
  return { host, member, errors };
};

/** After a reload the device still holds `saved`, and shows the map. */
const keepsTheMapsOverAReload = async (
  page: Page,
  saved: readonly string[],
): Promise<void> => {
  expect(await savedMapStores(page)).toEqual(saved);
  await openApp(page);
  await openEvent(page);
  expect(await savedMapStores(page)).toEqual(saved);
  await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await expect(mapSelect(page)).toHaveValue(MAPS[0]);
  await page.locator("canvas").click({ position: { x: 42, y: 42 } });
  await expect(
    page.getByRole("dialog", { name: "東A-1のアイテム一覧" }),
  ).toBeVisible();
};

test("a member that leaves the room keeps the maps and halls it received", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await memberReceivesTheMaps(browser);
  const roomId = await roomIdOnServer();
  const saved = await savedMapStores(member.page);
  expect(saved[0]).toContain(MAPS[0]);

  await openSharingOfOpenEvent(member.page);
  const detail = member.page.getByTestId("sharing-room-detail");
  await detail.getByRole("button", { name: "退出する" }).click();
  await panelOf(member.page)
    .getByRole("button", { name: "退出する", exact: true })
    .last()
    .click();
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/members`)).length,
      { timeout: 30_000 },
    )
    .toBe(1);
  await expect(detail).toBeHidden({ timeout: 30_000 });
  await closePanel(member.page);
  await expect(strip(member.page)).toHaveCount(0);

  await keepsTheMapsOverAReload(member.page, saved);
  // The room goes on for the host, with its maps on the server.
  expect(await serverDocuments(`sharingRooms/${roomId}/maps`)).toHaveLength(
    MAPS.length,
  );

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("a member the host takes out keeps the maps and halls it received", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await memberReceivesTheMaps(browser);
  const roomId = await roomIdOnServer();
  const saved = await savedMapStores(member.page);
  expect(saved[0]).toContain(MAPS[0]);

  await openSharingOfOpenEvent(host.page);
  const detail = host.page.getByTestId("sharing-room-detail");
  await detail
    .getByRole("button", { name: `${MEMBER_NAME}さんを外す` })
    .click();
  await detail
    .getByRole("group", { name: "参加者を外す確認" })
    .getByRole("button", { name: "外す" })
    .click();
  await expect(detail.getByTestId("sharing-member-removed")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/members`)).length,
      { timeout: 30_000 },
    )
    .toBe(1);
  await closePanel(host.page);
  await expect(strip(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );

  await keepsTheMapsOverAReload(member.page, saved);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
