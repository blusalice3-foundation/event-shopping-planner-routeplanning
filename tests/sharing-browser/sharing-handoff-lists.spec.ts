import { expect, test, type Page } from "@playwright/test";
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
  patchServerDocument,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
  syncIcon,
} from "./sharingDevices";

// What a handoff does to the execute lists of two devices of the real app
// (SHR-HAND-004 to 007): the item comes into the list of whoever received
// it, and leaves the list of whoever gave it, without a question, without a
// change of the day's mode, and not while a dialog is open. Against the
// Authentication and Firestore emulators with the real rules. Run with
// `npm run test:sharing-browser`.
//
// The screens that make and answer an offer do not exist yet (plan 11.3,
// stage 6). The offers are written here past the rules, in the state the
// screens will bring them to; the devices then do their own half.
//
// The event has three items in the spaces 東A-01a to 03a.

const DAY = "1日目";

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
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
const serverRoutes = (roomId: string, uid: string) =>
  serverDocuments(`sharingRooms/${roomId}/members/${uid}/routes`);
/** The execute list of the day on the server, as the member last sent it. */
const serverRoute = async (roomId: string, uid: string): Promise<string[]> => {
  const routes = await serverRoutes(roomId, uid);
  return routes.length === 1 ? listOf(routes[0].fields.itemIds) : [];
};
/** What the device has saved for the day in one of its stores of days. */
const savedOfDay = async (page: Page, store: string): Promise<unknown> => {
  for (const [key, value] of await savedInStore(page, store)) {
    // One record for each day: the key is the event's name and the day.
    if (key.startsWith("[")) {
      const [eventName, path] = JSON.parse(key) as [string, string[]];
      if (eventName === EVENT && path.length === 1 && path[0] === DAY)
        return value;
      continue;
    }
    // Or everything in one record.
    const days = (value as Record<string, Record<string, unknown>> | null)?.[
      EVENT
    ];
    if (days && DAY in days) return days[DAY];
  }
  return null;
};
const savedExecuteList = async (page: Page): Promise<string[]> =>
  ((await savedOfDay(page, "executeModeItems")) as string[] | null) ?? [];

/**
 * An offer to give that the taker has accepted, as the two screens will
 * leave it on the server (protocol 3.13): written past the rules.
 */
const acceptedGive = (
  roomId: string,
  dayKey: string,
  itemId: string,
  holderUid: string,
  takerUid: string,
): Promise<void> => {
  const now = new Date().toISOString();
  return patchServerDocument(
    `sharingRooms/${roomId}/handoffs/${holderUid}_${itemId}`,
    {
      itemId: { stringValue: itemId },
      dayKey: { stringValue: dayKey },
      holderUid: { stringValue: holderUid },
      takerUid: { stringValue: takerUid },
      kind: { stringValue: "give" },
      status: { stringValue: "accepted" },
      createdByUid: { stringValue: holderUid },
      respondedByUid: { stringValue: takerUid },
      holderKept: { booleanValue: false },
      rowVersion: { integerValue: "2" },
      createdAt: { timestampValue: now },
      updatedAt: { timestampValue: now },
    },
  );
};

test.beforeEach(resetServer);

test("an accepted handoff moves the item between the execute lists of two devices, and waits for an open dialog on the giving side", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  // The host shares the event with its maps; its execute list holds the
  // items 1 and 3.
  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(host.page, EVENT, "item", true, true, false, [1, 3]);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  // The member holds item 2.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, true, false, [2]);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);

  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  const roomId = rooms[0].id;
  const hostUid = await uidOf(roomId, HOST_NAME);
  const memberUid = await uidOf(roomId, MEMBER_NAME);
  expect(hostUid).not.toBe("");
  expect(memberUid).not.toBe("");
  // Both routes are on the server: each device has compared its day.
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual(ids([1, 3]));
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([2]));
  const [hostRoute] = await serverRoutes(roomId, hostUid);
  const dayKey = textOf(hostRoute.fields.dayKey) || hostRoute.id;
  const modesBefore = {
    host: await savedOfDay(host.page, "dayModes"),
    member: await savedOfDay(member.page, "dayModes"),
  };

  // The host gave item 1 and the member accepted.
  await acceptedGive(roomId, dayKey, "item-1", hostUid, memberUid);

  // The member's list takes the item in, next to the item of its hall; the
  // host's list lets it go. Nobody was asked.
  await expect
    .poll(() => savedExecuteList(member.page), { timeout: 30_000 })
    .toEqual(ids([2, 1]));
  await expect
    .poll(() => savedExecuteList(host.page), { timeout: 30_000 })
    .toEqual(ids([3]));
  await expect(host.page.getByRole("dialog")).toHaveCount(0);
  await expect(member.page.getByRole("dialog")).toHaveCount(0);
  // Each device sends its own route, as after an edit of its own.
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([2, 1]));
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual(ids([3]));
  // The item's own document is not touched by a handoff.
  const item1 = (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
    (entry) => entry.id === "item-1",
  );
  expect(
    (item1?.fields.rowVersion as { integerValue?: string })?.integerValue,
  ).toBe("1");
  // The rows on the screens follow.
  await expect(
    member.page.locator('[data-item-id="item-1"]').first(),
  ).toBeVisible();
  await member.page.screenshot({
    path: testInfo.outputPath("member-after-first.png"),
  });

  // While a dialog is open on the giving side, the item stays where it is.
  await openSyncPanel(host.page);
  await acceptedGive(roomId, dayKey, "item-3", hostUid, memberUid);
  // The member's device does not wait: its list has the item.
  await expect
    .poll(() => savedExecuteList(member.page), { timeout: 30_000 })
    .toEqual(ids([2, 1, 3]));
  // Well after the listener of the host has delivered the offer, too.
  await host.page.waitForTimeout(4_000);
  expect(await savedExecuteList(host.page)).toEqual(ids([3]));
  // The dialog is closed: the item leaves.
  await closeSyncPanel(host.page);
  await expect
    .poll(() => savedExecuteList(host.page), { timeout: 30_000 })
    .toEqual([]);
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual([]);

  // The mode of the day is as it was, on both devices.
  expect(await savedOfDay(host.page, "dayModes")).toEqual(modesBefore.host);
  expect(await savedOfDay(member.page, "dayModes")).toEqual(modesBefore.member);

  // After a reload the list is as it was: the device kept what it had done.
  await synced(host.page);
  await synced(member.page);
  await openApp(member.page);
  await openEvent(member.page);
  await synced(member.page);
  expect(await savedExecuteList(member.page)).toEqual(ids([2, 1, 3]));

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("the focus mode goes on to the next space when the item it shows is handed over, and takes in an item that comes", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(host.page, EVENT, "item", true, true, false, [1, 2]);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, true, false, [3]);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);

  const [room] = await serverDocuments("sharingRooms");
  const roomId = room.id;
  const hostUid = await uidOf(roomId, HOST_NAME);
  const memberUid = await uidOf(roomId, MEMBER_NAME);
  await expect
    .poll(() => serverRoute(roomId, hostUid), { timeout: 30_000 })
    .toEqual(ids([1, 2]));
  await expect
    .poll(() => serverRoute(roomId, memberUid), { timeout: 30_000 })
    .toEqual(ids([3]));
  const [hostRoute] = await serverRoutes(roomId, hostUid);
  const dayKey = textOf(hostRoute.fields.dayKey) || hostRoute.id;

  // The host walks its list in the focus mode: the first space is item 1's.
  await host.page.getByTitle("集中モード", { exact: true }).click();
  const footer = host.page.locator("#focus-mode-footer");
  const header = host.page.getByTestId("focus-mode-header");
  await expect(footer).toBeVisible();
  await expect(header).toContainText(/訪問先\s*東A-01A/);
  await expect(footer).toContainText("(1/2)");
  await host.page.screenshot({ path: testInfo.outputPath("focus-before.png") });

  // The item of the space on the screen is handed over and accepted.
  await acceptedGive(roomId, dayKey, "item-1", hostUid, memberUid);
  await expect
    .poll(() => savedExecuteList(host.page), { timeout: 30_000 })
    .toEqual(ids([2]));
  await expect
    .poll(() => savedExecuteList(member.page), { timeout: 30_000 })
    .toEqual(ids([3, 1]));

  // The focus mode is still there and shows what is left: the next space
  // of the list took the place of the one that left.
  await expect(footer).toBeVisible();
  await expect(header).toContainText(/訪問先\s*東A-02A/);
  await expect(footer).toContainText("(1/1)");
  await host.page.screenshot({ path: testInfo.outputPath("focus-after.png") });
  // The same the other way round: an item comes into the list being walked.
  await acceptedGive(roomId, dayKey, "item-3", memberUid, hostUid);
  await expect
    .poll(() => savedExecuteList(host.page), { timeout: 30_000 })
    .toEqual(ids([2, 3]));
  // The space on the screen stays; the new one waits after it.
  await expect(footer).toBeVisible();
  await expect(header).toContainText(/訪問先\s*東A-02A/);
  await expect(header).toContainText(/次:\s*東A-03A/);
  await expect(footer).toContainText("(1/2)");
  await host.page.screenshot({
    path: testInfo.outputPath("focus-after-incoming.png"),
  });

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
