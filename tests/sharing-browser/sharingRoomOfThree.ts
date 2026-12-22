import {
  expect,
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
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  restoreEvent,
  serverDocuments,
  type RestoredEventExtras,
  signIn,
  syncIcon,
} from "./sharingDevices";

// A room of three devices of the real app, each with its own execute list of
// the first day, for the specs of the pause marks and of taking a list over
// (SHR-TAKE-001 to 027). The event has three items in the spaces 東A-01a to
// 03a, and a map of its first day.
export const DAY = "1日目";
export const THIRD_NAME = "さーど";
export const PHONE = { width: 375, height: 700 };

export interface Device {
  context: BrowserContext;
  page: Page;
}

export const synced = (page: Page, timeout = 60_000) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced", {
    timeout,
  });
export const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
export const textOf = (value: unknown): string =>
  (value as { stringValue?: string } | undefined)?.stringValue ?? "";
export const uidOf = async (
  roomId: string,
  nickname: string,
): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
export const noticeToast = (page: Page): Locator =>
  page.locator('[data-app-toast="notice"]');
/** The button of a member in the panel of the sync state, which it opens. */
export const memberButton = async (page: Page, uid: string): Promise<Locator> =>
  (await openSyncPanel(page)).locator(
    `[data-testid="sharing-sync-member"][data-member-uid="${uid}"]`,
  );
/** The marks of a member, opened in the panel. */
export const memberDetail = async (
  page: Page,
  uid: string,
): Promise<Locator> => {
  const button = await memberButton(page, uid);
  if ((await button.getAttribute("aria-expanded")) !== "true")
    await button.click();
  const detail = page.getByTestId("sharing-sync-member-detail");
  await expect(detail).toHaveAttribute("data-member-uid", uid);
  return detail;
};
/** Inside the width of the phone: not cut off at the left or the right. */
export const insidePhone = async (part: Locator): Promise<void> => {
  await expect(part).toBeVisible();
  const box = (await part.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
};

/** A device joins the room over the invite, with its own execute list. */
export const join = async (
  device: Device,
  invite: string,
  nickname: string,
  executeOrder: readonly number[],
  extras: RestoredEventExtras = {},
): Promise<void> => {
  await openApp(device.page);
  await restoreEvent(
    device.page,
    EVENT,
    "item",
    true,
    true,
    false,
    executeOrder,
    extras,
  );
  await openInviteAndSignIn(device.page, invite);
  const form = device.page.getByTestId("sharing-join-room");
  await form.getByLabel(/ニックネーム/).fill(nickname);
  await form.getByRole("button", { name: "参加する" }).click();
  const attach = device.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(device.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(device.page);
  await openEvent(device.page);
};

/** The host shares the event; the others join. Everyone ends in sync. */
export const shareBetween = async (
  browser: Browser,
  lists: {
    host: readonly number[];
    member: readonly number[];
    third: readonly number[];
  },
  /** For the event of every device (the same map on each of them). */
  extras: RestoredEventExtras = {},
) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const third = await newDevice(browser, "google-third");
  const errors: string[] = [];
  for (const device of [host, member, third])
    device.page.on("pageerror", (error) => errors.push(error.message));

  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(
    host.page,
    EVENT,
    "item",
    true,
    true,
    false,
    lists.host,
    extras,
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

  await join(member, invite, MEMBER_NAME, lists.member, extras);
  await join(third, invite, THIRD_NAME, lists.third, extras);
  for (const device of [host, member, third]) await synced(device.page);

  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  const roomId = rooms[0].id;
  const routesOf = async (nickname: string): Promise<number> =>
    (
      await serverDocuments(
        `sharingRooms/${roomId}/members/${await uidOf(roomId, nickname)}/routes`,
      )
    ).length;
  // Every route is on the server: each device has compared its day. A
  // device whose execute list is empty sends no route.
  const expected: Array<[string, readonly number[]]> = [
    [HOST_NAME, lists.host],
    [MEMBER_NAME, lists.member],
    [THIRD_NAME, lists.third],
  ];
  for (const [name, list] of expected)
    if (list.length > 0)
      await expect.poll(() => routesOf(name), { timeout: 30_000 }).toBe(1);
  return {
    host,
    member,
    third,
    errors,
    roomId,
    hostUid: await uidOf(roomId, HOST_NAME),
    memberUid: await uidOf(roomId, MEMBER_NAME),
    thirdUid: await uidOf(roomId, THIRD_NAME),
  };
};
