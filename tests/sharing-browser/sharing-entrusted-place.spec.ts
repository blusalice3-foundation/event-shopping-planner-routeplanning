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
  HOST_NAME,
  MEMBER_NAME,
  closePanel,
  closeSyncPanel,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
  syncIcon,
} from "./sharingDevices";

// The items an account holds in trust, and the screen that decides where a
// received item is visited, on two and three devices of the real app
// (SHR-HAND-007 to 010; design 19.5, 19.6): the count on the icon, the
// window of the panel, the end of the trust by a change of the purchase
// record and by "受託を終える", handing an item on, and placing a received
// item on a day with a map and on a day without one. Against the
// Authentication and Firestore emulators with the real rules. Run with
// `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a.

const DAY = "1日目";
const THIRD_NAME = "さーど";

interface Device {
  context: BrowserContext;
  page: Page;
}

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
const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);
const labelOf = (index: number): string => `サークル${index} / 新刊${index}`;
/**
 * The name of a button that names its item in words the eye does not see
 * (the browser puts a space between the two parts).
 */
const namedFor = (label: string, index: number): RegExp =>
  new RegExp(`^${label}\\s*（${labelOf(index)}）$`);
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
/** The status of the handoff of a holder's item on the server. */
const handoffStatus = async (
  roomId: string,
  holderUid: string,
  index: number,
): Promise<string | null> => {
  const handoffs = await serverDocuments(`sharingRooms/${roomId}/handoffs`);
  const found = handoffs.find(
    (entry) => entry.id === `${holderUid}_item-${index}`,
  );
  return found ? textOf(found.fields.status) : null;
};
/** The execute list of the day on the server, as the member last sent it. */
const serverRoute = async (roomId: string, uid: string): Promise<string[]> => {
  const routes = await serverDocuments(
    `sharingRooms/${roomId}/members/${uid}/routes`,
  );
  return routes.length === 1 ? listOf(routes[0].fields.itemIds) : [];
};
/** The execute list of the day, as the device has saved it. */
const savedExecuteList = async (page: Page): Promise<string[]> => {
  for (const [key, value] of await savedInStore(page, "executeModeItems")) {
    if (key.startsWith("[")) {
      const [eventName, path] = JSON.parse(key) as [string, string[]];
      if (eventName === EVENT && path.length === 1 && path[0] === DAY)
        return (value as string[] | null) ?? [];
      continue;
    }
    const days = (value as Record<string, Record<string, unknown>> | null)?.[
      EVENT
    ];
    if (days && DAY in days) return (days[DAY] as string[] | null) ?? [];
  }
  return [];
};
const expectList = (page: Page, order: readonly number[]) =>
  expect
    .poll(() => savedExecuteList(page), { timeout: 30_000 })
    .toEqual(ids(order));

const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const giveDialog = (page: Page): Locator =>
  page.getByTestId("sharing-handoff-give-dialog");
const handoffSection = async (page: Page): Promise<Locator> =>
  (await openSyncPanel(page)).getByTestId("sharing-handoffs");
const entrustedMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-entrusted-mark");
const entrustedWindow = (page: Page): Locator =>
  page.getByTestId("sharing-entrusted-window");
const placeScreen = (page: Page): Locator =>
  page.getByTestId("sharing-place-screen");
const rowAction = (page: Page, action: string): Locator =>
  entrustedWindow(page).locator(`[data-entrusted-action="${action}"]`);
const placeAction = (page: Page, action: string): Locator =>
  placeScreen(page).locator(`[data-place-action="${action}"]`);
const chosenSlot = (page: Page): Locator =>
  placeScreen(page).locator("[data-place-chosen]");
const PHONE = { width: 375, height: 700 };
/** Inside the width of the phone: not cut off at the left or the right. */
const insidePhone = async (part: Locator): Promise<void> => {
  await expect(part).toBeVisible();
  const box = (await part.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
};

/**
 * In the edit mode: chooses the row, asks to hand it over, and makes the
 * offer to `taker`. The choice of the row is taken back afterwards.
 */
const give = async (
  page: Page,
  index: number,
  taker: string,
): Promise<void> => {
  await row(page, index).getByRole("checkbox").check();
  await page.getByTestId("sharing-handoff-give").click();
  const dialog = giveDialog(page);
  await dialog
    .getByRole("radio", { name: new RegExp(`^${taker}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  await row(page, index).getByRole("checkbox").uncheck();
};
/** The offer of an item is accepted in the panel of the sync state. */
const accept = async (page: Page, index: number): Promise<void> => {
  const section = await handoffSection(page);
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    labelOf(index),
    { timeout: 30_000 },
  );
  // Several offers may stand: the one of this item.
  await section
    .locator('[data-handoff-step="accept"]')
    .and(
      page.getByRole("button", {
        name: new RegExp(`^受ける.*${labelOf(index)}`),
      }),
    )
    .click();
};

/** A device joins the room over the invite, with its own execute list. */
const join = async (
  device: Device,
  invite: string,
  nickname: string,
  executeOrder: readonly number[],
  withMap: boolean,
): Promise<void> => {
  await openApp(device.page);
  await restoreEvent(
    device.page,
    EVENT,
    "item",
    true,
    withMap,
    false,
    executeOrder,
  );
  await openInviteAndSignIn(device.page, invite);
  const form = device.page.getByTestId("sharing-join-room");
  await form.getByLabel(/ニックネーム/).fill(nickname);
  await form.getByRole("button", { name: "参加する" }).click();
  const attach = device.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  // The app asks before it replaces what the device holds, when that differs
  // from the room (with the map it does; without, the event is the same).
  const replace = attach.getByRole("button", { name: "置き換えて結び付ける" });
  const detail = device.page.getByTestId("sharing-room-detail");
  await expect(replace.or(detail).first()).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await expect(detail).toBeVisible();
  await closePanel(device.page);
  await openEvent(device.page);
};

/** The host shares the event; the others join. Everyone ends in sync. */
const shareBetween = async (
  browser: Browser,
  withMap: boolean,
  lists: {
    host: readonly number[];
    member: readonly number[];
    third?: readonly number[];
  },
) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const third = lists.third ? await newDevice(browser, "google-third") : null;
  const errors: string[] = [];
  for (const device of [host, member, third])
    device?.page.on("pageerror", (error) => errors.push(error.message));

  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(
    host.page,
    EVENT,
    "item",
    true,
    withMap,
    false,
    lists.host,
  );
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await join(member, invite, MEMBER_NAME, lists.member, withMap);
  if (third && lists.third)
    await join(third, invite, THIRD_NAME, lists.third, withMap);
  for (const device of [host, member, third])
    if (device) await synced(device.page);

  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  const roomId = rooms[0].id;
  const hostUid = await uidOf(roomId, HOST_NAME);
  const memberUid = await uidOf(roomId, MEMBER_NAME);
  // The routes are on the server: each device has compared its day.
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual(ids(lists.host));
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids(lists.member));
  return { host, member, third, errors, roomId, hostUid, memberUid };
};

test.beforeEach(resetServer);

test("a received item is counted, placed on the map and in the list, and leaves the items held in trust when its purchase record changes", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid, memberUid } =
    await shareBetween(browser, true, { host: [1], member: [2, 3] });
  await host.page.getByTitle("編集モード", { exact: true }).click();
  // Nothing is held in trust yet: no mark, and no entry in the panel.
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-entrusted",
    "0",
  );
  await expect(entrustedMark(member.page)).toHaveCount(0);

  // ── 受ける → 位置を決める画面が開く（地図）──────────────────────────
  await give(host.page, 1, MEMBER_NAME);
  await accept(member.page, 1);
  const place = placeScreen(member.page);
  await expect(place).toBeVisible({ timeout: 30_000 });
  await expect(place).toHaveAccessibleName("受け取ったアイテムの位置を決める");
  // The panel gave way to the screen, and the keyboard is inside it.
  await expect(member.page.getByTestId("sharing-sync-panel")).toBeHidden();
  expect(
    await place.evaluate((node) => node.contains(document.activeElement)),
  ).toBe(true);
  await expect(place.getByTestId("sharing-place-chooser")).toContainText(
    labelOf(1),
  );
  // The item came in behind the last visit; the host's list lost it.
  await expectList(member.page, [2, 3, 1]);
  await expectList(host.page, []);
  // The screen says that the item is in the list: the notice of it is not
  // said over the screen (SHR-DEC-116).
  await expect(
    member.page
      .locator('[data-app-toast="notice"]')
      .filter({ hasText: "実行リストへ入れました" }),
  ).toHaveCount(0);
  // The day has a map: the map comes first.
  await expect(place).toHaveAttribute("data-place-mode", "map");
  const map = place.getByTestId("sharing-place-map");
  await expect(map).toHaveAttribute("data-place-map-ready", "true", {
    timeout: 30_000,
  });
  await expect(place.getByTestId("sharing-place-map-trouble")).toHaveCount(0);
  await member.page.screenshot({ path: testInfo.outputPath("place-map.png") });

  // A press on the number of space 2 on the route asks whether the item is
  // visited in front of it or after it (SHR-DEC-109). The map shows the hall
  // (columns 1 to 5 and a margin) in the middle of its frame.
  const canvas = map.locator("canvas");
  const frame = (await canvas.boundingBox())!;
  const CELL = 28;
  const MARGIN = 5; // the blank cells the map keeps around a hall
  const left = (frame.width - (5 + MARGIN) * CELL) / 2;
  const top = (frame.height - (5 + MARGIN) * CELL) / 2;
  const pressSpaceTwo = () =>
    canvas.click({
      position: { x: left + CELL + CELL / 2, y: top + 2 * CELL + CELL / 2 },
    });
  const side = place.getByTestId("sharing-place-map-side");
  // What is asked is below the map: the map does not move when it comes.
  const mapTop = (await canvas.boundingBox())!.y;
  await pressSpaceTwo();
  await expect(side).toContainText(
    "1番（東A-02a）の前と後の、どちらへ入れますか？",
  );
  expect((await canvas.boundingBox())!.y).toBe(mapTop);
  expect((await side.boundingBox())!.y).toBeGreaterThan(mapTop);
  // Nothing is placed by the press itself.
  expect(await savedExecuteList(member.page)).toEqual(ids([2, 3, 1]));
  await member.page.screenshot({
    path: testInfo.outputPath("place-map-side.png"),
  });
  // やめる takes the question back.
  await side.getByRole("button", { name: "やめる" }).click();
  await expect(side).toHaveCount(0);
  // 前へ: in front of the first visit, which the map alone can do now.
  await pressSpaceTwo();
  await side.getByRole("button", { name: "前へ" }).click();
  await expect(place.getByTestId("sharing-place-message")).toContainText(
    `「${labelOf(1)}」の位置を決めました。`,
  );
  await expectList(member.page, [1, 2, 3]);
  await expect(map).toHaveAttribute("data-place-map-ready", "true", {
    timeout: 30_000,
  });
  // 後へ: after it. (The route is shown with the received item where it is
  // now, SHR-DEC-153: it is the first visit, and space 2 the second.)
  await pressSpaceTwo();
  await expect(side).toContainText("2番（東A-02a）");
  await side.getByRole("button", { name: "後へ" }).click();
  await expectList(member.page, [2, 1, 3]);
  // The route of the member is sent as after any change of the list.
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([2, 1, 3]));
  await member.page.screenshot({
    path: testInfo.outputPath("place-map-placed.png"),
  });

  // ── スペース一覧で決める（keyboard）─────────────────────────────────
  await place.locator('[data-place-switch="list"]').click();
  await expect(place).toHaveAttribute("data-place-mode", "list");
  await expect(place.locator("[data-place-row]")).toHaveCount(2);
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "1");
  await expect(chosenSlot(member.page)).toHaveAttribute(
    "data-place-current",
    "true",
  );
  await member.page.screenshot({ path: testInfo.outputPath("place-list.png") });
  // The numbers count the received item where it is now (SHR-DEC-154).
  await expect(place.locator('[data-place-row="0"]')).toContainText("1.");
  await expect(chosenSlot(member.page)).toContainText("2.");
  await expect(place.locator('[data-place-row="1"]')).toContainText("3.");
  // A press on a row chooses the place next to it (SHR-DEC-155): on its
  // lower half, the place after it. Nothing is placed by the press itself.
  const second = (await place.locator('[data-place-row="1"]').boundingBox())!;
  await member.page.mouse.click(
    second.x + second.width / 2,
    second.y + second.height - 3,
  );
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "2");
  expect(await savedExecuteList(member.page)).toEqual(ids([2, 1, 3]));

  // The received item is dragged from the right to the top of the list on
  // the left, and let go there.
  const handle = place.getByTestId("sharing-place-handle");
  const grip = (await handle.boundingBox())!;
  const first = (await place.locator('[data-place-row="0"]').boundingBox())!;
  await member.page.mouse.move(
    grip.x + grip.width / 2,
    grip.y + grip.height / 2,
  );
  await member.page.mouse.down();
  const pointer = { x: first.x + first.width / 2, y: first.y + 2 };
  await member.page.mouse.move(pointer.x, pointer.y, { steps: 10 });
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "0");
  // The dragged tag is where the pointer is: its lower middle a little above
  // it. Its place comes from attributes, as the CSP allows no style attribute.
  const tag = member.page.getByTestId("sharing-place-ghost");
  await expect(tag).not.toHaveAttribute("style");
  await expect
    .poll(async () => {
      const box = await tag.boundingBox();
      if (!box) return null;
      return [
        Math.abs(box.x + box.width / 2 - pointer.x) <= 1,
        Math.abs(box.y + box.height - (pointer.y - 8)) <= 1,
      ];
    })
    .toEqual([true, true]);
  await member.page.screenshot({ path: testInfo.outputPath("place-drag.png") });
  await member.page.mouse.up();
  await expectList(member.page, [1, 2, 3]);
  await expect(chosenSlot(member.page)).toHaveAttribute(
    "data-place-current",
    "true",
  );

  // With the keyboard: 下へ twice, then この位置に決める.
  await placeAction(member.page, "down").focus();
  await member.page.keyboard.press("Enter");
  await member.page.keyboard.press("Enter");
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "2");
  // Nothing changes before the place is confirmed.
  expect(await savedExecuteList(member.page)).toEqual(ids([1, 2, 3]));
  await placeAction(member.page, "confirm").focus();
  await member.page.keyboard.press("Enter");
  await expectList(member.page, [2, 3, 1]);
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([2, 3, 1]));
  // Escape closes the screen; the focus goes back to the icon.
  await member.page.keyboard.press("Escape");
  await expect(place).toBeHidden();
  await expect(syncIcon(member.page)).toBeFocused();

  // ── 受託アイテムの数とwindow ────────────────────────────────────────
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-entrusted",
    "1",
  );
  await expect(entrustedMark(member.page)).toContainText("託1");
  await expect(syncIcon(member.page)).toHaveAccessibleName(
    /受託アイテムが1件あります/,
  );
  // The giver holds nothing in trust.
  await expect(syncIcon(host.page)).toHaveAttribute("data-sync-entrusted", "0");
  await member.page.screenshot({ path: testInfo.outputPath("icon-mark.png") });
  const panel = await openSyncPanel(member.page);
  const entry = panel.getByTestId("sharing-entrusted-open");
  await expect(entry).toContainText("受託アイテム（1件）");
  await member.page.screenshot({
    path: testInfo.outputPath("panel-entry.png"),
  });
  await entry.click();
  const opened = entrustedWindow(member.page);
  await expect(opened).toBeVisible();
  await expect(opened).toHaveAccessibleName(/受託アイテム/);
  await expect(member.page.getByTestId("sharing-sync-panel")).toBeHidden();
  await expect(opened.getByRole("listitem")).toHaveCount(1);
  await expect(opened.getByRole("listitem")).toContainText("新刊1");
  await expect(opened.getByRole("listitem")).toContainText(
    `${HOST_NAME}さんから受け取りました`,
  );
  // The card's box for selecting several rows has no use here.
  await expect(opened.getByRole("checkbox")).toHaveCount(0);
  await member.page.screenshot({ path: testInfo.outputPath("window.png") });
  // 位置を決める opens the same screen, and Escape comes back to the button.
  await rowAction(member.page, "place").click();
  await expect(place).toBeVisible();
  await member.page.keyboard.press("Escape");
  await expect(place).toBeHidden();
  await expect(rowAction(member.page, "place")).toBeFocused();

  // ── 購入状態を変えると、一覧を閉じたときに、受託アイテムから外れる ──
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("accepted");
  // The control of the purchase state is the app's own (one press goes on to
  // 購入済, as the app is set by default). The states it passes on the way
  // to another one end no trust: while the window is open the item stays,
  // and says that it leaves when the window is closed (SHR-DEC-118).
  const leaving = opened.getByTestId("sharing-entrusted-leaving");
  await expect(leaving).toHaveCount(0);
  await opened
    .getByRole("button", {
      name: "Current status: 未購入. Click to change.",
      exact: true,
    })
    .click();
  await expect(leaving).toHaveText("閉じると、この一覧から外れます");
  await expect(opened.getByRole("listitem")).toHaveCount(1);
  await member.page.screenshot({
    path: testInfo.outputPath("window-leaving.png"),
  });
  // Longer than a change in the lists waits, and nothing has ended.
  await member.page.waitForTimeout(4_000);
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("accepted");
  await expect(entrustedMark(member.page)).toContainText("託1");

  await opened.getByTestId("sharing-entrusted-close").click();
  await expect(opened).toBeHidden();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("done");
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-entrusted",
    "0",
  );
  await expect(entrustedMark(member.page)).toHaveCount(0);
  // Closing the window leads back to the panel it was opened from
  // (SHR-DEC-105). Nothing is held in trust any more: no entry is left, and
  // the focus is on the panel.
  const back = member.page.getByTestId("sharing-sync-panel");
  await expect(back).toBeVisible();
  await expect(back.getByTestId("sharing-entrusted-open")).toHaveCount(0);
  await expect(back).toBeFocused();
  await closeSyncPanel(member.page);
  // The item stays in the member's list, bought.
  expect(await savedExecuteList(member.page)).toEqual(ids([2, 3, 1]));
  await expect(
    row(member.page, 1).getByRole("button", {
      name: "Current status: 購入済. Click to change.",
    }),
  ).toBeVisible();

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("on a day without a map a received item is placed in the list of the spaces, on a phone; the trust ends with 受託を終える, and an item is handed on", async ({
  browser,
}, testInfo) => {
  test.setTimeout(480_000);
  const { host, member, third, errors, roomId, hostUid, memberUid } =
    await shareBetween(browser, false, {
      host: [1, 2],
      member: [3],
      third: [],
    });
  await host.page.getByTitle("編集モード", { exact: true }).click();
  await give(host.page, 1, MEMBER_NAME);
  await give(host.page, 2, MEMBER_NAME);

  // The member is on a phone.
  await member.page.setViewportSize(PHONE);
  await openApp(member.page);
  await openEvent(member.page);
  await synced(member.page);

  // ── 受ける → 位置を決める画面（2列）─────────────────────────────────
  await accept(member.page, 1);
  const place = placeScreen(member.page);
  await expect(place).toBeVisible({ timeout: 30_000 });
  // The day has no map: the list of the spaces, and nothing to switch to.
  await expect(place).toHaveAttribute("data-place-mode", "list");
  await expect(place.locator("[data-place-switch]")).toHaveCount(0);
  await expectList(member.page, [3, 1]);
  await expect(place.locator("[data-place-row]")).toHaveCount(1);
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "1");
  // The two columns and the buttons are inside the width of the phone.
  await insidePhone(place.getByTestId("sharing-place-route"));
  await insidePhone(place.getByTestId("sharing-place-items"));
  for (const action of ["up", "down", "confirm"])
    await insidePhone(placeAction(member.page, action));
  expect(
    await member.page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
    "the page does not scroll sideways",
  ).toBe(true);
  await member.page.screenshot({
    path: testInfo.outputPath("phone-place-list.png"),
  });
  // On the phone the names and the explanations are folded away, and shown
  // in full on a press; the spaces are shown in full (SHR-DEC-113).
  const routeRow = place.locator('[data-place-row="0"]');
  await expect(routeRow).toContainText("東A-03a");
  await expect(routeRow).not.toContainText("サークル3");
  const names = routeRow.getByRole("button", {
    name: "東A-03aのサークル名を表示",
  });
  await expect(names).toHaveAttribute("aria-expanded", "false");
  await names.click();
  await expect(names).toHaveAttribute("aria-expanded", "true");
  await expect(routeRow.getByTestId("sharing-place-names")).toHaveText(
    "サークル3",
  );
  const chooser = place.getByTestId("sharing-place-chooser");
  await expect(chooser).toContainText("東A-01a");
  await expect(chooser.getByTestId("sharing-place-item-label")).toHaveCount(0);
  await chooser
    .getByRole("button", { name: "東A-01aのアイテム名を表示" })
    .click();
  await expect(chooser.getByTestId("sharing-place-item-label")).toHaveText(
    labelOf(1),
  );
  await insidePhone(chooser.getByTestId("sharing-place-item-label"));
  await expect(place.getByTestId("sharing-place-help")).toHaveCount(0);
  // With the keyboard: the button of the explanations opens and closes them.
  const help = placeAction(member.page, "help");
  await insidePhone(help);
  await help.focus();
  await member.page.keyboard.press("Enter");
  const notes = place.getByTestId("sharing-place-help");
  await expect(notes).toContainText("右のアイテムを、左の並びの入れたい位置へ");
  await expect(notes).toContainText("現在地の目安");
  await insidePhone(notes);
  // The buttons that place the item stay on the screen beside them.
  for (const action of ["up", "down", "confirm"])
    await insidePhone(placeAction(member.page, action));
  await member.page.screenshot({
    path: testInfo.outputPath("phone-place-list-opened.png"),
  });
  await member.page.keyboard.press("Enter");
  await expect(notes).toHaveCount(0);
  await placeAction(member.page, "up").click();
  await expect(chosenSlot(member.page)).toHaveAttribute("data-place-slot", "0");
  await placeAction(member.page, "confirm").click();
  await expect(place.getByTestId("sharing-place-message")).toContainText(
    `「${labelOf(1)}」の位置を決めました。`,
  );
  await expectList(member.page, [1, 3]);
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([1, 3]));
  await member.page.screenshot({
    path: testInfo.outputPath("phone-place-list-placed.png"),
  });
  await place.getByTestId("sharing-place-close").click();
  await expect(place).toBeHidden();

  // A second item is received: both are held in trust.
  await accept(member.page, 2);
  await expect(place).toBeVisible({ timeout: 30_000 });
  await place.getByTestId("sharing-place-close").click();
  await expect(entrustedMark(member.page)).toContainText("託2");
  await (await openSyncPanel(member.page))
    .getByTestId("sharing-entrusted-open")
    .click();
  const opened = entrustedWindow(member.page);
  await expect(opened.getByRole("listitem")).toHaveCount(2);
  await insidePhone(opened);
  for (const action of ["place", "give", "finish"])
    await insidePhone(rowAction(member.page, action).first());
  await member.page.screenshot({
    path: testInfo.outputPath("phone-window.png"),
  });

  // ── 循環クリックで「後回し」まで進めても、受託は続く ────────────────
  // The control goes on to the next state at each press: 購入済, 売切 and
  // 欠席 are passed on the way to 後回し, and end no trust (SHR-DEC-118).
  const first = opened.locator('li[data-item-id="item-1"]');
  const statusOfFirst = (name: string): Locator =>
    first.getByRole("button", {
      name: `Current status: ${name}. Click to change.`,
      exact: true,
    });
  await statusOfFirst("未購入").click();
  await expect(first.getByTestId("sharing-entrusted-leaving")).toBeVisible();
  await insidePhone(first.getByTestId("sharing-entrusted-leaving"));
  await statusOfFirst("購入済").click();
  await statusOfFirst("売切").click();
  await statusOfFirst("欠席").click();
  await expect(statusOfFirst("後回し")).toBeVisible();
  await expect(first.getByTestId("sharing-entrusted-leaving")).toHaveCount(0);
  await expect(opened.getByRole("listitem")).toHaveCount(2);
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("accepted");

  // ── 受託を終える ────────────────────────────────────────────────────
  await opened
    .getByRole("button", { name: namedFor("受託を終える", 1) })
    .click();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("done");
  await expect(opened.getByRole("listitem")).toHaveCount(1);
  await expect(entrustedMark(member.page)).toContainText("託1");
  // The item stays in the list; 受託を終える changes no purchase record.
  expect(await savedExecuteList(member.page)).toContain("item-1");

  // ── 別のメンバーへ渡す ──────────────────────────────────────────────
  await opened
    .getByRole("button", { name: namedFor("別のメンバーへ渡す", 2) })
    .click();
  const dialog = giveDialog(member.page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("sharing-handoff-give-items")).toContainText(
    labelOf(2),
  );
  await insidePhone(dialog);
  await dialog
    .getByRole("radio", { name: new RegExp(`^${THIRD_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  expect(await handoffStatus(roomId, memberUid, 2)).toBe("open");
  await opened.getByTestId("sharing-entrusted-close").click();
  await expect(opened).toBeHidden();
  // Back in the panel, on the entry the window was opened with
  // (SHR-DEC-105): item 2 is held in trust until the third member accepts.
  const back = member.page.getByTestId("sharing-sync-panel");
  await expect(back).toBeVisible();
  await expect(back.getByTestId("sharing-entrusted-open")).toBeFocused();
  await insidePhone(back.getByTestId("sharing-entrusted-open"));
  await closeSyncPanel(member.page);
  // The third member accepts: the item is theirs to buy now.
  await accept(third!.page, 2);
  await expect(placeScreen(third!.page)).toBeVisible({ timeout: 30_000 });
  await expectList(third!.page, [2]);
  await expect
    .poll(() => savedExecuteList(member.page), { timeout: 30_000 })
    .not.toContain("item-2");
  await expect(syncIcon(third!.page)).toHaveAttribute(
    "data-sync-entrusted",
    "1",
  );

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
  await third!.context.close();
});
