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
  closeSyncPanel,
  newDevice,
  onTopAtCentre,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  panelOf,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
  syncIcon,
} from "./sharingDevices";

// The maps, halls, per-day settings and routes of a shared event between two
// browsers (milestone M4b), against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`.
//
// Each browser context is one device with its own storage.

const MAPS = ["1日目マップ", "１日目マップ"];
const MEMBER_MAP_REASON =
  "共有中のイベントでは、地図の取り込み、ブロックとホールの編集、使う地図の選択、ホールへの割り当ての変更は、共有を作成した人だけができます。";

// The state of the sync is on the icon, whether its panel is open or not.
const synced = (page: Page) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced");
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
  // Nothing about the maps is left to say: the panel of the sync state, which
  // is where it would be said, has no such part.
  const memberPanel = await openSyncPanel(member.page);
  await expect(memberPanel.getByTestId("sharing-sync-status")).toContainText(
    "共有：同期済み",
  );
  await expect(memberPanel.getByTestId("sharing-map-status")).toHaveCount(0);
  await closeSyncPanel(member.page);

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

  // Once the member's device knows that the room is over, its event is
  // edited as one that is not shared: what was refused above is open.
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );
  await expect(async () => {
    await member.page.keyboard.press("Escape");
    await menuTool(member.page, "ブロック定義");
    await expect(member.page.getByTestId("block-definition-layer")).toBeVisible(
      { timeout: 2_000 },
    );
  }).toPass({ timeout: 30_000 });
  await member.page
    .getByRole("button", { name: "ブロック定義を閉じる" })
    .click();
  await mapSelect(member.page).selectOption(MAPS[0]);
  await expect(mapSelect(member.page)).toHaveValue(MAPS[0]);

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
  // One button in the lower right corner of the map says whose route is on
  // the screen, and whose is next.
  const view = host.page.getByTestId("sharing-route-view");
  const toggle = view.getByTestId("sharing-route-toggle");
  const routeState = view.getByTestId("sharing-route-state");
  const routeChip = view.getByTestId("sharing-route-chip");
  /** The toggle is a small round button, as large as a finger needs. */
  const toggleIsCompact = async (): Promise<void> => {
    const box = (await toggle.boundingBox())!;
    for (const side of [box.width, box.height]) {
      expect(side).toBeGreaterThanOrEqual(44);
      expect(side).toBeLessThanOrEqual(48);
    }
  };
  await expect(view).toHaveAttribute("data-route-view", "self");
  await expect(toggle).toHaveAccessibleName(
    `回る順番を表示している人：自分。押すと、${MEMBER_NAME}さんへ切り替えます`,
  );
  // For this device's own route: one character, no mark at the corner.
  await expect(toggle).toHaveText("自");
  await expect(routeChip).toHaveText("自");
  await expect(toggle).not.toHaveAttribute("data-route-state");
  await expect(routeState).toHaveCount(0);
  await expect(view.getByTestId("sharing-route-list")).toHaveCount(0);
  await toggleIsCompact();
  expect(
    await onTopAtCentre(toggle),
    "nothing lies over the button (own route)",
  ).toBe(true);
  const hostOrder = await ownVisitOrder(host.page);
  expect(hostOrder).toEqual(["東A-01A", "東A-02A", "東A-03A"]);
  const savedBefore = await Promise.all(
    ["executeModeItems", "eventLists", "eventConsistency"].map((store) =>
      savedText(host.page, store),
    ),
  );

  // The host looks at the member's route: one press goes on to the member.
  // The button is small: the member's colour and the first character of the
  // name, and the number of visits at its corner. Its name says, in words,
  // whose route it is and that it is only shown.
  await toggle.click();
  await expect(view).toHaveAttribute("data-route-view", "member");
  await expect(view).toHaveAttribute("data-route-member", uidOf(MEMBER_NAME));
  await expect(toggle).toHaveAttribute("data-route-state", "3件", {
    timeout: 30_000,
  });
  await expect(toggle).toHaveAccessibleName(
    `回る順番を表示している人：${MEMBER_NAME}さん（表示のみ・3件。あなたの回る順番ではありません）。押すと、全員へ切り替えます`,
  );
  await expect(routeChip).toHaveText(Array.from(MEMBER_NAME)[0]);
  await expect(toggle).not.toContainText(MEMBER_NAME);
  await expect(routeState).toHaveText("3");
  await expect(routeState).toBeVisible();
  await toggleIsCompact();
  expect(
    await onTopAtCentre(toggle),
    "nothing lies over the button (a member's route)",
  ).toBe(true);
  // The button is in the lower right corner of the screen, above the mark of
  // the save state, which has the same corner.
  const screen = host.page.viewportSize()!;
  const saveStatus = host.page.locator("[data-save-status-pill]");
  await expect(saveStatus).toBeVisible();
  const viewBox = (await view.boundingBox())!;
  const saveStatusBox = (await saveStatus.boundingBox())!;
  expect(viewBox.x + viewBox.width / 2).toBeGreaterThan(screen.width / 2);
  expect(viewBox.y).toBeGreaterThan(screen.height / 2);
  expect(viewBox.x + viewBox.width).toBeLessThanOrEqual(screen.width);
  expect(viewBox.y + viewBox.height).toBeLessThanOrEqual(saveStatusBox.y);
  // The list beside the map shows the member's visits in the member's order,
  // and says whose they are and what is known about them. It cannot be
  // reordered.
  const listButton = view.getByTestId("sharing-route-list");
  await expect(listButton).toHaveText("一覧");
  await listButton.click();
  await expect(listButton).toHaveText("一覧を閉じる");
  const list = shownVisitList(host.page);
  await expect(
    list.getByRole("heading", {
      name: `${MEMBER_NAME}さんの回る順番（表示のみ）`,
    }),
  ).toBeVisible();
  const note = list.getByTestId("map-visit-list-note");
  await expect(note).toContainText("3件。最後の更新");
  await expect(note).toContainText(
    "その後の変更が、まだ届いていないことがあります",
  );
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

  // On a screen as narrow as a phone, the list and the buttons stay inside
  // the width of the screen; the list is closed with its own button, and the
  // buttons can then be reached.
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
  for (const control of [listButton, toggle]) {
    await insideWidth(control);
    // Not under something else: a press would reach it.
    await control.click({ trial: true });
  }
  await expect(toggle).toHaveAccessibleName(
    new RegExp(
      `^回る順番を表示している人：${MEMBER_NAME}さん（表示のみ・3件。あなたの回る順番ではありません）`,
    ),
  );
  await expect(routeState).toHaveText("3");
  await host.page.setViewportSize({ width: 1280, height: 720 });

  // After the last member: the routes of everyone at once (SHR-ROUTE-010).
  // The button says so in words; a legend beside it says which line is whose
  // (the own one unbroken, the member's a broken line), and there is no list
  // of one member.
  const legend = view.getByTestId("sharing-route-legend");
  await expect(legend).toHaveCount(0);
  await toggle.click();
  await expect(view).toHaveAttribute("data-route-view", "all");
  await expect(view).not.toHaveAttribute("data-route-member");
  await expect(toggle).toHaveAttribute("data-route-state", "2人分", {
    timeout: 30_000,
  });
  await expect(toggle).toHaveAccessibleName(
    "回る順番を表示している人：全員（表示のみ・2人分。この間は、回る順番を変更できません）。押すと、自分へ切り替えます",
  );
  await expect(routeChip).toHaveText("全");
  await expect(routeState).toHaveText("2");
  await expect(listButton).toHaveCount(0);
  await expect(list).toBeHidden();
  await toggleIsCompact();
  await expect(legend).toBeVisible();
  await expect(legend.getByRole("listitem")).toHaveText([
    "自自分：実線",
    `${Array.from(MEMBER_NAME)[0]}${MEMBER_NAME}さん：破線・3件`,
  ]);
  await expect(
    legend.locator("[data-route-legend='self'] line"),
  ).not.toHaveAttribute("stroke-dasharray");
  await expect(
    legend.locator(`[data-route-legend='${uidOf(MEMBER_NAME)}'] line`),
  ).toHaveAttribute("stroke-dasharray");
  expect(
    await onTopAtCentre(toggle),
    "nothing lies over the button (everyone's routes)",
  ).toBe(true);
  // The device's own list (which can be reordered) does not open, and the
  // reason is said.
  await openVisitList(host.page);
  await expect(
    host.page
      .getByText(
        "全員の回る順番を表示している間は、実行リストと回る順番を変更できません",
      )
      .first(),
  ).toBeVisible();
  await expect(
    host.page.getByRole("complementary", { name: "訪問先リスト" }),
  ).toHaveCount(0);
  // Narrow as a phone: the legend and the button stay inside the screen.
  await host.page.setViewportSize(narrow);
  for (const part of [view, legend, toggle]) await insideWidth(part);
  await toggle.click({ trial: true });
  await host.page.setViewportSize({ width: 1280, height: 720 });

  // Back to the own route, with the same button (after everyone comes this
  // device's own): as it was, and nothing of it was saved anew.
  await toggle.click();
  await expect(view).toHaveAttribute("data-route-view", "self");
  await expect(legend).toHaveCount(0);
  await expect(view).not.toHaveAttribute("data-route-member");
  await expect(toggle).toHaveAccessibleName(
    /^回る順番を表示している人：自分。/,
  );
  await expect(routeState).toHaveCount(0);
  await expect(listButton).toHaveCount(0);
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

  // The smartphone layout (chosen when the page is loaded at the width of a
  // phone): the button, the button of the list and the mark at the corner
  // are inside the screen and above the mark of the save state, and nothing
  // lies over the button.
  const phone = { width: 390, height: 844 };
  await host.page.setViewportSize(phone);
  await openApp(host.page);
  await openEvent(host.page);
  await synced(host.page);
  await host.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  const insidePhone = async (part: Locator): Promise<void> => {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(phone.height);
  };
  const aboveSaveStatus = async (part: Locator): Promise<void> => {
    await expect(saveStatus).toBeVisible();
    const box = (await part.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(
      (await saveStatus.boundingBox())!.y,
    );
  };
  await expect(view).toHaveAttribute("data-route-view", "self");
  await insidePhone(toggle);
  await toggleIsCompact();
  await aboveSaveStatus(view);
  expect(await onTopAtCentre(toggle)).toBe(true);
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-route-state", "3件", {
    timeout: 30_000,
  });
  await expect(listButton).toHaveText("一覧");
  await expect(routeState).toBeVisible();
  await expect(routeState).toHaveText("3");
  for (const part of [view, toggle, listButton, routeState])
    await insidePhone(part);
  await toggleIsCompact();
  // The mark at the corner reaches a little out of the button.
  for (const part of [view, routeState]) await aboveSaveStatus(part);
  for (const control of [toggle, listButton])
    expect(await onTopAtCentre(control)).toBe(true);
  // Everyone: the legend, the button and the mark at the corner fit as well.
  await toggle.click();
  await expect(view).toHaveAttribute("data-route-view", "all");
  await expect(toggle).toHaveAttribute("data-route-state", "2人分", {
    timeout: 30_000,
  });
  await expect(legend).toBeVisible();
  for (const part of [view, legend, toggle, routeState])
    await insidePhone(part);
  await toggleIsCompact();
  for (const part of [view, routeState]) await aboveSaveStatus(part);
  expect(await onTopAtCentre(toggle)).toBe(true);
  await toggle.click();
  await expect(view).toHaveAttribute("data-route-view", "self");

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
  // The event is no longer shared: the icon of the sync state is gone.
  await expect(syncIcon(member.page)).toHaveCount(0);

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
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );

  await keepsTheMapsOverAReload(member.page, saved);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// While a day has more than one candidate map, the row that chooses the map
// of the day is above the header: until the page is scrolled, the header is
// not at the top of the screen. The panel of the sync state hangs on the
// header, so it opens below the header, and not over its icon, either way.
test("the panel of the sync state opens below the header, wherever the row that chooses the map leaves the header", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { context, page } = await newDevice(browser, "google-host");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const header = page.getByTestId("app-shell-header");
  const panel = page.getByTestId("sharing-sync-panel");
  const headerTop = async () => (await header.boundingBox())?.y;
  const scrolledBy = () => page.evaluate(() => window.scrollY);
  /** The panel is open: where it is, against the header and the screen. */
  const panelIsBelowTheHeader = async (width: number): Promise<void> => {
    await expect(panel).toHaveAttribute("data-sync-place", "header");
    // The icon is on top where it is, and the panel where its heading is:
    // the panel lies neither over the icon nor behind the list of the items.
    expect(
      await onTopAtCentre(syncIcon(page)),
      "the icon is not covered while its panel is open",
    ).toBe(true);
    expect(
      await onTopAtCentre(
        panel.getByTestId("sharing-sync-status"),
        '[data-testid="sharing-sync-panel"]',
      ),
      "the panel is not behind the list",
    ).toBe(true);
    const headerBox = (await header.boundingBox())!;
    const panelBox = (await panel.boundingBox())!;
    expect(panelBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
    expect(panelBox.x).toBeGreaterThanOrEqual(0);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(width);
  };

  await hostSharesEventWithMaps(page);
  await synced(page);

  // The layout (PC or smartphone) is chosen when the page is loaded, by the
  // width of the screen: the page is loaded at each size.
  const phone = { width: 390, height: 844 };
  for (const screen of [{ width: 1280, height: 720 }, phone]) {
    await page.setViewportSize(screen);
    await openApp(page);
    await openEvent(page);
    await synced(page);
    await page.getByTitle("編集モード", { exact: true }).click();
    await expect(syncIcon(page)).toHaveAttribute("data-sync-place", "header");

    // The top of the page: the row is above the header.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(mapSelect(page)).toBeVisible();
    expect(await headerTop()).toBeGreaterThan(0);
    await expect(header).toHaveCSS("z-index", "10");
    await openSyncPanel(page);
    expect(await scrolledBy()).toBe(0);
    await panelIsBelowTheHeader(screen.width);
    // While the panel is open, the header carries it above the page.
    await expect(header).toHaveCSS("z-index", "80");
    // A second press of the icon closes the panel.
    await syncIcon(page).click();
    await expect(panel).toBeHidden();
    expect(await scrolledBy()).toBe(0);
    await expect(header).toHaveCSS("z-index", "10");

    // Scrolled: the header is at the top of the screen. (On a lower screen:
    // the event's three items fill a high one, and the page barely scrolls.)
    await page.setViewportSize({ width: screen.width, height: 500 });
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    await expect.poll(headerTop).toBe(0);
    await openSyncPanel(page);
    expect(await headerTop()).toBe(0);
    await panelIsBelowTheHeader(screen.width);
    await closeSyncPanel(page);
  }

  // The smartphone layout, in execute mode: the icon is shown in the footer,
  // and the panel opens from there, inside the width of the screen.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTitle("実行モード", { exact: true }).click();
  await expect(syncIcon(page)).toHaveAttribute("data-sync-place", "footer");
  await expect(
    page
      .locator('[data-status-slot="footer"]')
      .getByTestId("sharing-sync-icon"),
  ).toBeVisible();
  await openSyncPanel(page);
  await expect(panel).toHaveAttribute("data-sync-place", "footer");
  for (const part of [syncIcon(page), panel]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
  }
  expect(await onTopAtCentre(syncIcon(page))).toBe(true);
  await syncIcon(page).click();
  await expect(panel).toBeHidden();

  expect(errors).toEqual([]);
  await context.close();
});
