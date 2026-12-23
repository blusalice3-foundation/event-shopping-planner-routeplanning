import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  HOST_NAME,
  MEMBER_NAME,
  closeSyncPanel,
  openApp,
  resetServer,
  serverDocuments,
  syncIcon,
} from "./sharingDevices";
import {
  DAY,
  PHONE,
  THIRD_NAME,
  insidePhone,
  memberButton,
  memberDetail,
  noticeToast,
  openEvent,
  shareBetween,
  synced,
  textOf,
} from "./sharingRoomOfThree";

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
const pauseLine = (page: Page): Locator =>
  page.getByTestId("sharing-pause-line");
const pauseDialog = (page: Page): Locator =>
  page.getByTestId("sharing-pause-dialog");
/** The mark of the icon: a paused member has items nobody took over. */
const untakenMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-untaken-mark");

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
  // Told on a card of its own, from which the mark can be taken off
  // (SHR-DEC-235); the app's notice does not say it a second time.
  const card = host.page.getByTestId("sharing-pause-off-card");
  await expect(card).toContainText(
    `${MEMBER_NAME}さんが、あなたを${DAY}の中断にしました。`,
    { timeout: 30_000 },
  );
  await expect(card.getByTestId("sharing-pause-off-card-clear")).toHaveText(
    "中断を外す",
  );
  await expect(card.locator('[role="status"], [aria-live]')).toHaveCount(0);
  await expect(card).not.toHaveAttribute("role", "status");
  await expect(noticeToast(host.page)).toHaveCount(0);
  await shot(host.page, "04c-host-pause-card");
  // Closed, the mark stays: the line below takes it off later.
  await card.getByTestId("sharing-pause-off-card-close").click();
  await expect(card).toHaveCount(0);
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
