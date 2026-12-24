import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closeSyncPanel,
  openSyncPanel,
  resetServer,
  savedInStore,
  serverDocuments,
} from "./sharingDevices";
import {
  DAY,
  PHONE,
  insidePhone,
  memberDetail,
  noticeToast,
  shareBetween,
  textOf,
} from "./sharingRoomOfThree";

// What the takeover of a paused member's list asks afterwards, on three
// devices of the real app (SHR-TAKE-005, 018, 020, 021; design 20.7, 20.8):
// the member who is marked as paused and goes on, the member whose items
// were taken over, whoever took an item over and takes it out of the
// execute list by hand, and giving items back from the window of the items
// held in trust.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a, and a map of its
// first day. The host's execute list holds all three; the others' none.

const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);
/** The takeover records of a holder on the server, by item: their status. */
const serverTakeovers = async (
  roomId: string,
  holderUid: string,
): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await serverDocuments(`sharingRooms/${roomId}/handoffs`))
      .filter(
        (entry) =>
          entry.id.startsWith(`${holderUid}_`) &&
          textOf(entry.fields.kind) === "takeover",
      )
      .map((entry) => [
        textOf(entry.fields.itemId),
        textOf(entry.fields.status),
      ]),
  );
/** Whether the mark of the member for the day stands on the server. */
const serverPaused = async (roomId: string, uid: string): Promise<boolean> =>
  (await serverDocuments(`sharingRooms/${roomId}/pauses`)).some(
    (entry) =>
      textOf(entry.fields.memberUid) === uid &&
      textOf(entry.fields.clearedByUid) === "",
  );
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
/** The items of the list, whatever their order. */
const expectList = (page: Page, items: readonly number[]) =>
  expect
    .poll(async () => (await savedExecuteList(page)).sort(), {
      timeout: 30_000,
    })
    .toEqual(ids(items));
const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const noLiveRegion = (dialog: Locator) =>
  expect(dialog.locator('[role="status"], [aria-live]')).toHaveCount(0);

test.beforeEach(resetServer);

test("what is asked after a paused member's list was taken over", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid } = await shareBetween(
    browser,
    { host: [1, 2, 3], member: [], third: [] },
    { mapCells: true },
  );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const HOLDER = `${HOST_NAME}さん`;
  const TAKER = `${MEMBER_NAME}さん`;

  // ── メンバーが、ホストを中断にする ───────────────────────────────────
  const detail = await memberDetail(member.page, hostUid);
  await detail.getByTestId("sharing-pause-set").click();
  const pauseDialog = member.page.getByTestId("sharing-pause-dialog");
  await pauseDialog.getByTestId("sharing-pause-submit").click();
  await expect(pauseDialog.getByTestId("sharing-pause-result")).toBeVisible();
  await pauseDialog.getByTestId("sharing-pause-close").click();
  await closeSyncPanel(member.page);
  await expect(host.page.getByTestId("sharing-pause-line")).toBeVisible({
    timeout: 30_000,
  });

  // ── 中断中の本人が操作する：1回だけ尋ねる（SHR-TAKE-005）─────────────
  // In the execute mode a press on the control puts the item on to its
  // next state: "未購入" to "購入済".
  const back = host.page.getByTestId("sharing-pause-back");
  await expect(back).toHaveCount(0);
  // The card that says who set the mark stays until it is closed; it gives
  // way while a question is open (SHR-DEC-256).
  const card = host.page.getByTestId("sharing-pause-off-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await row(host.page, 1)
    .getByRole("button", {
      name: "Current status: 未購入. Click to change.",
      exact: true,
    })
    .click();
  await expect(back).toBeVisible({ timeout: 30_000 });
  await expect(back).toHaveAccessibleName("戻りましたか？");
  await expect(back).toContainText(
    `あなたは、${DAY}の中断中になっています。中断を外しますか？`,
  );
  await expect(back.getByRole("heading", { level: 2 })).toBeFocused();
  await noLiveRegion(back);
  await expect(card).toHaveCount(0);
  await shot(host.page, "01-pause-back");
  // Escape leaves the mark on.
  await host.page.keyboard.press("Escape");
  await expect(back).toBeHidden();
  await expect(card).toBeVisible();
  expect(await serverPaused(roomId, hostUid)).toBe(true);
  await expect(host.page.getByTestId("sharing-pause-line")).toBeVisible();

  // ── メンバーが、残りの2件を引き継ぐ（1件は、買い終えている）──────────
  const again = await memberDetail(member.page, hostUid);
  await again.getByTestId("sharing-takeover-open").click();
  const takeover = member.page.getByTestId("sharing-takeover-screen");
  await expect(takeover).toBeVisible();
  await takeover.getByTestId("sharing-takeover-next").click();
  const confirm = takeover.getByTestId("sharing-takeover-confirm");
  await expect(confirm).toHaveAttribute("aria-disabled", "false", {
    timeout: 15_000,
  });
  await confirm.click();
  await expect(takeover.getByTestId("sharing-takeover-result")).toHaveText(
    `${HOLDER}の残り2件を引き継ぎ、あなたの実行リストへ入れました。`,
    { timeout: 30_000 },
  );
  await takeover.getByTestId("sharing-takeover-finish").click();
  await expect(takeover).toBeHidden();
  await expectList(member.page, [2, 3]);

  // ── 持ち主の画面：引き継がれた分をどうするか（SHR-TAKE-020）─────────
  await host.page.setViewportSize(PHONE);
  const taken = host.page.getByTestId("sharing-taken-over");
  await expect(taken).toBeVisible({ timeout: 30_000 });
  await expect(taken).toHaveAccessibleName("引き継がれたアイテム");
  await expect(card).toHaveCount(0);
  await expect(taken.getByTestId("sharing-taken-over-lead")).toHaveText(
    `あなたの${DAY}の実行リストのうち、2件が引き継がれました。あなたの実行リストから、外しますか？`,
  );
  await expect(taken).toContainText(`${TAKER}が引き継いだもの（2件）`);
  await expect(taken.locator("[data-item-id]")).toHaveCount(2);
  await noLiveRegion(taken);
  // The mark comes off with the answer only where the member asks for it.
  const clearMark = taken.getByTestId("sharing-taken-over-clear-pause");
  await expect(clearMark).not.toBeChecked();
  for (const name of ["later", "keep", "release"])
    await insidePhone(taken.getByTestId(`sharing-taken-over-${name}`));
  await insidePhone(clearMark);
  const releaseBox = (await taken
    .getByTestId("sharing-taken-over-release")
    .boundingBox())!;
  expect(releaseBox.y + releaseBox.height).toBeLessThanOrEqual(PHONE.height);
  await shot(host.page, "02-phone-taken-over");
  // The keyboard reaches the box and changes it.
  await clearMark.focus();
  await host.page.keyboard.press("Space");
  await expect(clearMark).toBeChecked();
  await host.page.keyboard.press("Space");
  await expect(clearMark).not.toBeChecked();
  await host.page.keyboard.press("Space");
  await expect(clearMark).toBeChecked();
  await taken.getByTestId("sharing-taken-over-release").click();
  await expect(taken).toBeHidden({ timeout: 30_000 });
  await expectList(host.page, [1]);
  await expect
    .poll(() => serverPaused(roomId, hostUid), { timeout: 30_000 })
    .toBe(false);
  await expect(host.page.getByTestId("sharing-pause-line")).toHaveCount(0, {
    timeout: 30_000,
  });
  // The records stay: the member goes on with the two.
  expect(await serverTakeovers(roomId, hostUid)).toEqual({
    "item-2": "accepted",
    "item-3": "accepted",
  });
  // The mark is off: nothing asks whether the member is back.
  await expect(back).toHaveCount(0);
  await host.page.setViewportSize({ width: 1280, height: 720 });

  // ── 受託アイテムの一覧から、選んで返す（SHR-TAKE-021）───────────────
  const panel = await openSyncPanel(member.page);
  await panel.getByTestId("sharing-entrusted-open").click();
  const held = member.page.getByTestId("sharing-entrusted-window");
  await expect(held).toBeVisible();
  const giveBack = held.getByRole("button", {
    name: `${HOLDER}から引き継いだ残りを、まとめて返す（2件）`,
  });
  await giveBack.click();
  const dialog = member.page.getByTestId("sharing-takeover-give-back");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(`${HOLDER}へ返すアイテムを選ぶ`);
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(dialog.getByRole("checkbox")).toHaveCount(2);
  await noLiveRegion(dialog);
  const sure = dialog.getByTestId("sharing-takeover-give-back-confirm");
  await expect(sure).toHaveText("選んだ2件を返す");
  await shot(member.page, "03-give-back-all");
  // Not the item 2: the keyboard changes its box.
  await dialog.locator('[data-item-id="item-2"]').getByRole("checkbox").focus();
  await member.page.keyboard.press("Space");
  await expect(sure).toHaveText("選んだ1件を返す");
  await shot(member.page, "04-give-back-one");
  await sure.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(held.getByTestId("sharing-entrusted-said")).toHaveText(
    "1件を返し、あなたの実行リストから外しました。",
  );
  await expect(
    held.getByRole("button", {
      name: `${HOLDER}から引き継いだ残りを、まとめて返す（1件）`,
    }),
  ).toBeVisible();
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({ "item-2": "accepted", "item-3": "cancelled" });
  await expectList(member.page, [2]);
  // The holder is not paused any more: the item comes into the holder's
  // list again, and the holder is told.
  await expectList(host.page, [1, 3]);
  await expect(noticeToast(host.page)).toContainText(
    "返された1件を、あなたの実行リストへ入れ直しました。",
    { timeout: 30_000 },
  );
  await shot(host.page, "05-holder-told");

  // ── 「受託を終える」：確かめてから返す（SHR-TAKE-018）───────────────
  await held.locator('[data-entrusted-action="finish"]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    `${HOLDER}へ返します。ほかのメンバーが引き継げるようになります。`,
  );
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(sure).toHaveText("返す");
  await shot(member.page, "06-finish-confirm");
  // Escape gives nothing back.
  await member.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await serverTakeovers(roomId, hostUid))["item-2"]).toBe("accepted");
  await held.getByTestId("sharing-entrusted-close").click();
  await expect(held).toBeHidden();
  await closeSyncPanel(member.page);

  // ── 引き継いだ人が、手で実行リストから外す（SHR-TAKE-018）───────────
  await member.page.getByTitle("編集モード", { exact: true }).click();
  const moveOut = member.page.getByRole("button", {
    name: /選択したアイテムを実行列から戻す/,
  });
  const dropped = member.page.getByTestId("sharing-takeover-dropped");
  const box = row(member.page, 2).getByRole("checkbox");
  await box.check();
  await moveOut.click();
  await expect(dropped).toBeVisible({ timeout: 30_000 });
  await expect(dropped).toHaveAccessibleName("引き継いだアイテムを返します");
  await expect(dropped).toContainText(
    `${HOLDER}から引き継いだ1件を、実行リストから外しました。${HOLDER}へ返します。ほかのメンバーが引き継げるようになります。`,
  );
  await expect(dropped.locator('[data-item-id="item-2"]')).toHaveCount(1);
  await expect(dropped.getByRole("heading", { level: 2 })).toBeFocused();
  await noLiveRegion(dropped);
  await shot(member.page, "07-dropped");
  // Not giving back: the item comes into the list again.
  await dropped.getByTestId("sharing-takeover-dropped-put-back").click();
  await expect(dropped).toBeHidden({ timeout: 30_000 });
  await expectList(member.page, [2]);
  await expect(noticeToast(member.page)).toContainText(
    "1件を、実行リストへ戻しました。",
  );
  expect((await serverTakeovers(roomId, hostUid))["item-2"]).toBe("accepted");

  // Out again, and given back this time.
  if (!(await box.isChecked())) await box.check();
  await moveOut.click();
  await expect(dropped).toBeVisible({ timeout: 30_000 });
  await dropped.getByTestId("sharing-takeover-dropped-return").click();
  await expect(dropped).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({ "item-2": "cancelled", "item-3": "cancelled" });
  await expectList(member.page, []);
  await expectList(host.page, [1, 2, 3]);

  expect(errors).toEqual([]);
});
