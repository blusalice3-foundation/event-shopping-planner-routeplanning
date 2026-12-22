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
  serverDocuments,
  signIn,
  syncIcon,
} from "./sharingDevices";

// The pause marks of the members of a room, on three devices of the real
// app (SHR-TAKE-001 to 006): the members of the panel of the sync state,
// where a mark is set and taken off, the question before a mark, the notices,
// the line on the paused member's own screen, and the marks of the rows. And
// what is left of a paused member's list (SHR-DEC-179, SHR-DEC-214): counted
// in the question and beside the mark, and marked on the icon.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a.

const DAY = "1日目";
const THIRD_NAME = "さーど";
const PHONE = { width: 375, height: 700 };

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
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
/** The marks of a member on the server; the fields as texts ("" for null). */
const serverPauses = async (
  roomId: string,
  memberUid: string,
): Promise<Array<Record<string, string>>> =>
  (await serverDocuments(`sharingRooms/${roomId}/pauses`))
    .filter((entry) => entry.id.startsWith(`${memberUid}_`))
    .map((entry) =>
      Object.fromEntries(
        Object.entries(entry.fields).map(([key, value]) => [
          key,
          textOf(value),
        ]),
      ),
    );
const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const placementMark = (page: Page, index: number): Locator =>
  row(page, index).getByTestId("sharing-placement-mark");
const noticeToast = (page: Page): Locator =>
  page.locator('[data-app-toast="notice"]');
const pauseLine = (page: Page): Locator =>
  page.getByTestId("sharing-pause-line");
const pauseDialog = (page: Page): Locator =>
  page.getByTestId("sharing-pause-dialog");
/** The mark of the icon: a paused member has items nobody took over. */
const untakenMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-untaken-mark");
/** The button of a member in the panel of the sync state, which it opens. */
const memberButton = async (page: Page, uid: string): Promise<Locator> =>
  (await openSyncPanel(page)).locator(
    `[data-testid="sharing-sync-member"][data-member-uid="${uid}"]`,
  );
/** The marks of a member, opened in the panel. */
const memberDetail = async (page: Page, uid: string): Promise<Locator> => {
  const button = await memberButton(page, uid);
  if ((await button.getAttribute("aria-expanded")) !== "true")
    await button.click();
  const detail = page.getByTestId("sharing-sync-member-detail");
  await expect(detail).toHaveAttribute("data-member-uid", uid);
  return detail;
};
/** Inside the width of the phone: not cut off at the left or the right. */
const insidePhone = async (part: Locator): Promise<void> => {
  await expect(part).toBeVisible();
  const box = (await part.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
};

/** A device joins the room over the invite, with its own execute list. */
const join = async (
  device: Device,
  invite: string,
  nickname: string,
  executeOrder: readonly number[],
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
const shareBetween = async (
  browser: Browser,
  lists: {
    host: readonly number[];
    member: readonly number[];
    third: readonly number[];
  },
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
  await restoreEvent(host.page, EVENT, "item", true, true, false, lists.host);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await join(member, invite, MEMBER_NAME, lists.member);
  await join(third, invite, THIRD_NAME, lists.third);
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

test.beforeEach(resetServer);

test("a member is marked as paused, is told, and takes the mark off", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, roomId, hostUid, memberUid, thirdUid } =
    await shareBetween(browser, { host: [1, 3], member: [2], third: [] });
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await third.page.getByTitle("編集モード", { exact: true }).click();
  // The host's items carry the host's mark in the third member's lists.
  await expect(placementMark(third.page, 1)).toBeVisible({ timeout: 30_000 });
  await expect(placementMark(third.page, 1)).not.toHaveAttribute(
    "data-paused-uids",
  );
  await expect(pauseLine(host.page)).toHaveCount(0);
  for (const device of [host, member, third])
    await expect(untakenMark(device.page)).toHaveCount(0);

  // ── 印を付ける（ほかのメンバーへ）────────────────────────────────────
  const detail = await memberDetail(member.page, hostUid);
  await expect(detail).toContainText(`表示中の日：${DAY}`);
  await shot(member.page, "01-panel-member-detail");
  await detail.getByTestId("sharing-pause-set").click();
  const dialog = pauseDialog(member.page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  await expect(dialog.getByTestId("sharing-pause-question")).toHaveText(
    `${HOST_NAME}さんを、${DAY}の中断にします。ほかのメンバーが、${HOST_NAME}さんの残りを引き継げるようになります。${HOST_NAME}さんにも通知されます。`,
  );
  // The host's execute list of the day holds two items, none dealt with.
  await expect(dialog.getByTestId("sharing-pause-remaining")).toHaveText(
    `${HOST_NAME}さんの、この日の残りは、2件です。`,
  );
  await shot(member.page, "02-dialog-question");
  // Escape closes the question only: the panel stays, and nothing is sent.
  await member.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(member.page.getByTestId("sharing-sync-panel")).toBeVisible();
  await expect(detail.getByTestId("sharing-pause-set")).toBeFocused();
  expect(await serverPauses(roomId, hostUid)).toEqual([]);

  await detail.getByTestId("sharing-pause-set").click();
  await dialog.getByTestId("sharing-pause-submit").click();
  await expect(dialog.getByTestId("sharing-pause-result")).toHaveText(
    `${HOST_NAME}さんを、${DAY}の中断にしました。`,
  );
  await shot(member.page, "03-dialog-result");
  await dialog.getByTestId("sharing-pause-close").click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => serverPauses(roomId, hostUid), { timeout: 30_000 })
    .toMatchObject([
      {
        memberUid: hostUid,
        dayKey: DAY,
        setByUid: memberUid,
        clearedByUid: "",
      },
    ]);
  // The panel of whoever set it shows the mark and who set it.
  await expect(
    (await memberButton(member.page, hostUid)).getByTestId(
      "sharing-sync-member-paused",
    ),
  ).toHaveText("中断");
  await expect(
    member.page.getByTestId("sharing-sync-pause-line"),
  ).toContainText(/^1日目：中断（あなたが\d{1,2}:\d{2}に設定）/);
  await expect(
    member.page.getByTestId("sharing-sync-pause-remaining"),
  ).toHaveText("残り2件（まだ、誰も引き継いでいません）", { timeout: 30_000 });
  await shot(member.page, "04-panel-member-paused");
  await closeSyncPanel(member.page);
  // The icon of every device says that something is left to take over.
  for (const device of [host, member, third]) {
    await expect(syncIcon(device.page)).toHaveAttribute(
      "data-sync-untaken",
      "true",
      { timeout: 30_000 },
    );
    await expect(untakenMark(device.page)).toHaveText("止");
    await expect(syncIcon(device.page)).toHaveAccessibleName(
      /中断したメンバーの、引き継がれていない残りがあります/,
    );
  }
  await shot(member.page, "04b-icon-untaken-mark");

  // ── 本人への通知と、1行の表示 ────────────────────────────────────────
  await expect(noticeToast(host.page)).toContainText(
    `${MEMBER_NAME}さんが、あなたを${DAY}の中断にしました。`,
    { timeout: 30_000 },
  );
  const line = pauseLine(host.page);
  await expect(line).toContainText(`中断中です（${DAY}）`);
  await expect(line.locator('[role="status"], [aria-live]')).toHaveCount(0);
  await line.getByTestId("sharing-pause-line-toggle").click();
  await expect(line.getByTestId("sharing-pause-line-detail")).toContainText(
    new RegExp(
      `^${DAY}：中断（${MEMBER_NAME}さんが\\d{1,2}:\\d{2}に設定）。ほかのメンバーが、あなたの残りを引き継げます。`,
    ),
  );
  await shot(host.page, "05-host-line-detail");
  await line.getByTestId("sharing-pause-line-toggle").click();

  // ── ほかの人への通知と、行の印 ───────────────────────────────────────
  await expect(noticeToast(third.page)).toContainText(
    `${MEMBER_NAME}さんが、${HOST_NAME}さんを${DAY}の中断にしました。残りを引き継げます。`,
    { timeout: 30_000 },
  );
  await expect(placementMark(third.page, 1)).toHaveAttribute(
    "data-paused-uids",
    hostUid,
    { timeout: 30_000 },
  );
  await expect(placementMark(third.page, 1)).toContainText("止");
  await expect(placementMark(third.page, 3)).toContainText("止");
  await expect(placementMark(third.page, 2)).not.toContainText("止");
  await shot(third.page, "06-third-row-marks");

  // ── スマートフォンの幅 ───────────────────────────────────────────────
  await host.page.setViewportSize(PHONE);
  await openApp(host.page);
  await openEvent(host.page);
  await synced(host.page);
  await insidePhone(pauseLine(host.page));
  await insidePhone(
    pauseLine(host.page).getByTestId("sharing-pause-line-clear"),
  );
  await insidePhone(
    pauseLine(host.page).getByTestId("sharing-pause-line-toggle"),
  );
  // The mark of the icon is not cut off at an edge of the screen.
  await insidePhone(untakenMark(host.page));
  const markBox = (await untakenMark(host.page).boundingBox())!;
  expect(markBox.y).toBeGreaterThanOrEqual(0);
  expect(markBox.y + markBox.height).toBeLessThanOrEqual(PHONE.height);
  await shot(host.page, "07-host-line-phone");
  const phoneDetail = await memberDetail(host.page, hostUid);
  await insidePhone(phoneDetail);
  await insidePhone(phoneDetail.getByTestId("sharing-pause-clear"));
  await insidePhone(phoneDetail.getByTestId("sharing-sync-pause-remaining"));
  await shot(host.page, "08-host-panel-phone");
  await closeSyncPanel(host.page);

  // ── 本人が、1行の「中断を外す」で外す ────────────────────────────────
  await pauseLine(host.page).getByTestId("sharing-pause-line-clear").click();
  await expect(pauseLine(host.page)).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(() => serverPauses(roomId, hostUid), { timeout: 30_000 })
    .toMatchObject([{ setByUid: memberUid, clearedByUid: hostUid }]);
  await expect(noticeToast(third.page)).toContainText(
    `${HOST_NAME}さんが、${DAY}の中断を外しました。`,
    { timeout: 30_000 },
  );
  await expect(placementMark(third.page, 1)).not.toHaveAttribute(
    "data-paused-uids",
    /.+/,
    { timeout: 30_000 },
  );
  await expect(placementMark(third.page, 1)).not.toContainText("止");
  for (const device of [host, member, third])
    await expect(untakenMark(device.page)).toHaveCount(0, { timeout: 30_000 });

  // ── 自分で中断する → ほかの人が外す ─────────────────────────────────
  const own = await memberDetail(third.page, thirdUid);
  await expect(own.getByTestId("sharing-pause-set")).toHaveText("中断する");
  await own.getByTestId("sharing-pause-set").click();
  const ownDialog = pauseDialog(third.page);
  await expect(ownDialog.getByTestId("sharing-pause-question")).toHaveText(
    `あなたを、${DAY}の中断にします。ほかのメンバーが、あなたの残りを引き継げるようになります。`,
  );
  // The third member's execute list is empty (RTO-ASM-14).
  await expect(ownDialog.getByTestId("sharing-pause-remaining")).toHaveText(
    "あなたの、この日の残りは、ありません。",
  );
  await ownDialog.getByTestId("sharing-pause-submit").click();
  await expect(ownDialog.getByTestId("sharing-pause-result")).toContainText(
    `${DAY}を、中断にしました。`,
  );
  await ownDialog.getByTestId("sharing-pause-close").click();
  await closeSyncPanel(third.page);
  await expect(pauseLine(third.page)).toContainText(`中断中です（${DAY}）`);
  await expect(noticeToast(member.page)).toContainText(
    `${THIRD_NAME}さんが、${DAY}の巡回を中断しました。残りを引き継げます。`,
    { timeout: 30_000 },
  );

  const others = await memberDetail(member.page, thirdUid);
  await expect(others.getByTestId("sharing-sync-pause-line")).toContainText(
    new RegExp(`^${DAY}：中断（${THIRD_NAME}さんが\\d{1,2}:\\d{2}に設定）`),
  );
  // Nothing is left of an empty list: the icon is not marked.
  await expect(others.getByTestId("sharing-sync-pause-remaining")).toHaveText(
    "残りは、ありません",
  );
  await expect(untakenMark(member.page)).toHaveCount(0);
  await others.getByTestId("sharing-pause-clear").click();
  await expect(noticeToast(member.page)).toContainText(
    `${THIRD_NAME}さんの、${DAY}の中断を外しました。`,
    { timeout: 30_000 },
  );
  await expect(pauseLine(third.page)).toHaveCount(0, { timeout: 30_000 });
  await expect(noticeToast(third.page)).toContainText(
    `${MEMBER_NAME}さんが、あなたの${DAY}の中断を外しました。`,
    { timeout: 30_000 },
  );
  await expect
    .poll(() => serverPauses(roomId, thirdUid), { timeout: 30_000 })
    .toMatchObject([{ setByUid: thirdUid, clearedByUid: memberUid }]);

  expect(errors).toEqual([]);
});
