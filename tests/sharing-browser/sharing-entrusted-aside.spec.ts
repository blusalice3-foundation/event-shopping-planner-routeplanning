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
  THIRD_NAME,
  noticeToast,
  shareBetween,
  textOf,
} from "./sharingRoomOfThree";

// 監査 2026-12-27（2回目）の4番（D2：案A）。通常の受け渡しで受け取ったアイテムを、
// 受け取った人が実行リストから外した時に、「受託を終える」「実行リストへ戻す」
// 「後で決める」を尋ねる。直す前は、何も尋ねず、誰の実行リストにも無いまま
// 「受託」に残り、渡した人には知らせが無く、別の人へ渡し直せなかった。
// Against the Authentication and Firestore emulators with the real rules, on
// three devices of the real app. Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a. The host's execute
// list holds the items 1 and 2, the member's the item 3, the third's none.

const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);
const labelOf = (index: number): string => `サークル${index} / 新刊${index}`;
/** The handoff of a holder's item on the server: its status and its taker. */
const serverHandoff = async (
  roomId: string,
  holderUid: string,
  index: number,
): Promise<{ status: string; takerUid: string } | null> => {
  const found = (await serverDocuments(`sharingRooms/${roomId}/handoffs`)).find(
    (entry) => entry.id === `${holderUid}_item-${index}`,
  );
  return found
    ? {
        status: textOf(found.fields.status),
        takerUid: textOf(found.fields.takerUid),
      }
    : null;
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
/** The items of the list, whatever their order. */
const expectList = (page: Page, items: readonly number[]) =>
  expect
    .poll(async () => (await savedExecuteList(page)).sort(), {
      timeout: 30_000,
    })
    .toEqual(ids(items));
const row = (page: Page, index: number): Locator =>
  page
    .locator(
      `[data-item-id="item-${index}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
    )
    .first();
const noLiveRegion = (dialog: Locator) =>
  expect(dialog.locator('[role="status"], [aria-live]')).toHaveCount(0);
const editMode = (page: Page) =>
  page.getByTitle("編集モード", { exact: true }).click();
/** In the edit mode: the row is chosen and offered to `taker`. */
const give = async (page: Page, index: number, taker: string) => {
  await row(page, index).getByRole("checkbox").check();
  await page.getByTestId("sharing-handoff-give").click();
  const dialog = page.getByTestId("sharing-handoff-give-dialog");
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
/** In the edit mode: the row leaves the execute column by the button. */
const takeOut = async (page: Page, index: number) => {
  const box = row(page, index).getByRole("checkbox");
  if (!(await box.isChecked())) await box.check();
  await page
    .getByRole("button", { name: /選択したアイテムを実行列から戻す/ })
    .click();
};

test.beforeEach(resetServer);

test("a received item that its receiver takes out of the execute list is asked about", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid, thirdUid } =
    await shareBetween(browser, { host: [1, 2], member: [3], third: [] });
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const GIVER = `${HOST_NAME}さん`;
  const RECEIVER = `${MEMBER_NAME}さん`;
  const aside = member.page.getByTestId("sharing-entrusted-aside");

  // ── ホストが1番を渡し、メンバーが受ける ─────────────────────────────
  await editMode(host.page);
  await give(host.page, 1, MEMBER_NAME);
  const section = (await openSyncPanel(member.page)).getByTestId(
    "sharing-handoffs",
  );
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    labelOf(1),
    { timeout: 30_000 },
  );
  await section.locator('[data-handoff-step="accept"]').click();
  // The screen that decides the place opens: it is closed as it is.
  const place = member.page.getByTestId("sharing-place-screen");
  await expect(place).toBeVisible({ timeout: 30_000 });
  await place.getByTestId("sharing-place-close").click();
  await expect(place).toBeHidden();
  await closeSyncPanel(member.page).catch(() => {});
  await expectList(member.page, [1, 3]);
  await expectList(host.page, [2]);
  // In the list, nothing is asked.
  await expect(aside).toHaveCount(0);

  // ── メンバーが、編集モードで1番を実行列から戻す：尋ねる ───────────────
  await editMode(member.page);
  await takeOut(member.page, 1);
  await expect(aside).toBeVisible({ timeout: 30_000 });
  await expect(aside).toHaveAccessibleName(
    "受け取ったアイテムが、実行リストから外れています",
  );
  await expect(aside.getByTestId("sharing-entrusted-aside-lead")).toHaveText(
    "受け取ったアイテムを実行リストから外すと、誰も回らなくなります。回らないときは「受託を終える」を、回るときは「実行リストへ戻す」を選んでください。",
  );
  await expect(aside).toContainText(`${GIVER}から受け取ったアイテム（1件）`);
  await expect(aside.locator('[data-item-id="item-1"]')).toHaveCount(1);
  await expect(aside.getByRole("heading", { level: 2 })).toBeFocused();
  await noLiveRegion(aside);
  await shot(member.page, "01-aside-question");
  // Nothing is written before the answer.
  expect(await serverHandoff(roomId, hostUid, 1)).toMatchObject({
    status: "accepted",
  });

  // ── 「後で決める」（Escape）：受託アイテムの一覧が、次にすることを言う ──
  await member.page.keyboard.press("Escape");
  await expect(aside).toBeHidden();
  await expectList(member.page, [3]);
  const panel = await openSyncPanel(member.page);
  await panel.getByTestId("sharing-entrusted-open").click();
  const held = member.page.getByTestId("sharing-entrusted-window");
  await expect(held).toBeVisible();
  await expect(held.getByTestId("sharing-entrusted-aside-row")).toHaveText(
    "実行リストから外れています。回るときは「実行リストへ戻す」を、回らないときは「受託を終える」を押してください。",
  );
  // Out of the list there is no place to decide.
  await expect(held.locator('[data-entrusted-action="place"]')).toHaveCount(0);
  await expect(held.locator('[data-entrusted-action="finish"]')).toHaveCount(1);
  await shot(member.page, "02-entrusted-row");
  // 「実行リストへ戻す」：the item comes into the list again.
  await held.locator('[data-entrusted-action="put-back"]').click();
  await expectList(member.page, [1, 3]);
  await expect(held.getByTestId("sharing-entrusted-aside-row")).toHaveCount(0);
  await expect(held.locator('[data-entrusted-action="place"]')).toHaveCount(1);
  expect(await serverHandoff(roomId, hostUid, 1)).toMatchObject({
    status: "accepted",
  });
  await held.getByTestId("sharing-entrusted-close").click();
  await expect(held).toBeHidden();
  await closeSyncPanel(member.page).catch(() => {});

  // ── もう一度外す：もう一度尋ねる。「実行リストへ戻す」 ───────────────
  await takeOut(member.page, 1);
  await expect(aside).toBeVisible({ timeout: 30_000 });
  await aside.getByTestId("sharing-entrusted-aside-put-back").click();
  await expect(aside).toBeHidden({ timeout: 30_000 });
  await expectList(member.page, [1, 3]);
  await expect(noticeToast(member.page)).toContainText(
    "1件を、実行リストへ戻しました。",
  );

  // ── もう一度外す：「受託を終える」 ───────────────────────────────────
  await takeOut(member.page, 1);
  await expect(aside).toBeVisible({ timeout: 30_000 });
  await aside.getByTestId("sharing-entrusted-aside-finish").click();
  await expect(aside).toBeHidden({ timeout: 30_000 });
  await expect(noticeToast(member.page)).toContainText(
    "1件の受託を終えました。",
  );
  await expect
    .poll(() => serverHandoff(roomId, hostUid, 1), { timeout: 30_000 })
    .toMatchObject({ status: "done" });
  await expectList(member.page, [3]);
  // Nothing is held in trust any more, and nothing is asked again.
  await expect(
    member.page.getByTestId("sharing-sync-entrusted-mark"),
  ).toHaveCount(0, { timeout: 30_000 });
  await expect(aside).toHaveCount(0);

  // ── 渡した人の画面：知らせが出て、入れ直して、別の人へ渡せる ─────────
  await expect(
    noticeToast(host.page).filter({ hasText: "の受託を終えました" }),
  ).toContainText(
    `${RECEIVER}が、「${labelOf(1)}」の受託を終えました。${RECEIVER}の実行リストには入っていません。回るときは、あなたの実行リストへ入れ直すか、別のメンバーへ渡してください。`,
    { timeout: 30_000 },
  );
  await shot(host.page, "03-giver-told");
  await expectList(host.page, [2]);
  await row(host.page, 1).getByRole("checkbox").check();
  await host.page
    .getByRole("button", { name: /選択したアイテムを実行列に移動/ })
    .click();
  await expectList(host.page, [1, 2]);
  await give(host.page, 1, THIRD_NAME);
  await expect
    .poll(() => serverHandoff(roomId, hostUid, 1), { timeout: 30_000 })
    .toEqual({ status: "open", takerUid: thirdUid });

  expect(errors).toEqual([]);
});
