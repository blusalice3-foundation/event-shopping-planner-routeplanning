import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  chooseBackup,
  closePanel,
  closeSyncPanel,
  hostSharesEvent,
  newDevice,
  onTopAtCentre,
  openApp,
  openInviteAndSignIn,
  openSyncPanel,
  panelOf,
  resetServer,
  restoreEvent,
  syncIcon,
} from "./sharingDevices";

// The online sync of a shared event between two browsers, against the
// Authentication and Firestore emulators with the real rules. Run with
// `npm run test:sharing-browser`.
//
// Each browser context is one device with its own storage. Both hold the
// event before the room exists, as two people who imported the same sheet.

// The items of these tests are the host's: to a member they are items that
// another person added (a member's own items are in
// `sharing-member-add.spec.ts`).
const MEMBER_CONTENT_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の人だけができます。購入の状態、金額、備考は変更できます。";
const MEMBER_DELETE_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの削除は、共有を作成した人と、そのアイテムを追加した人だけができます。";
const EVENT_REPLACE_REASON = `「${EVENT}」は共有中のため、同名で置換できません。`;
const MEMBER_SHEET_UPDATE_REASON =
  "共有中のイベントでは、表からの「アイテム更新」は、共有を作成した人だけができます。";

const card = (page: Page, itemId: string): Locator =>
  page.locator(`[data-item-id="${itemId}"]`).first();
const statusButton = (page: Page, itemId: string, label: string): Locator =>
  card(page, itemId).getByRole("button", {
    name: `Current status: ${label}. Click to change.`,
    exact: true,
  });
const setStatus = async (
  page: Page,
  itemId: string,
  from: string,
  to: string,
): Promise<void> => {
  await statusButton(page, itemId, from).click();
  await page.getByRole("radio", { name: `${to}に変更`, exact: true }).click();
};
// The app asks the person who marked an item as sold out whether it will be
// sold later. It belongs to that person's operation, not to the change.
const distributionCheck = (page: Page): Locator =>
  page.getByRole("dialog", { name: "事後通販･頒布可否確認" });
const closeDistributionCheck = async (page: Page): Promise<void> => {
  const dialog = distributionCheck(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
};
// The state of the sync is on the icon, whether its panel is open or not.
const synced = (page: Page) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced");
// The mark on the icon for news of the others that the panel has not shown.
const unreadMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-unread-mark");
const unread = (page: Page, value: boolean) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-unread", String(value));
/** Inside the screen: not cut off at any of its edges. */
const insideScreen = async (
  part: Locator,
  screen: { width: number; height: number },
): Promise<void> => {
  const box = await part.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(screen.width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(screen.height);
};
// A refusal at an entry is shown as the application's notice and is put into
// the region that a screen reader announces.
const refusalShown = async (page: Page, reason: string): Promise<void> => {
  await expect(page.getByTestId("item-entry-refusal-announcer")).toContainText(
    reason,
  );
  await expect(page.getByText(reason).first()).toBeVisible();
};
// The notices of what the other members did (not the warnings). They are in
// the panel of the icon: there is none on the page while the panel is closed.
const othersNotices = (page: Page): Locator =>
  page
    .getByTestId("sharing-sync-notices")
    .locator('li[data-notice-tone="info"]');
// Runs in the page: whether the device has stored that the icon does not mark
// the notices of the others as unread.
const storedNoticesMuted = (): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("EventShoppingPlannerSharingDB");
    open.onerror = () => reject(new Error("the sharing database did not open"));
    open.onsuccess = () => {
      const db = open.result;
      const request = db
        .transaction("sharingRoomState", "readonly")
        .objectStore("sharingRoomState")
        .get("device/settings");
      request.onerror = () => reject(new Error("the settings were not read"));
      request.onsuccess = () => {
        const record = request.result as { noticesMuted?: unknown } | undefined;
        db.close();
        resolve(record?.noticesMuted === true);
      };
    };
  });

test.beforeEach(resetServer);

/**
 * Two devices that hold the same event: the host shares it, and the member
 * joins the room and links it to its own copy. Both end with the event open.
 */
const shareBetweenTwoDevices = async (browser: Browser, withMap = false) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  for (const device of [host, member])
    await device.context.addInitScript(() =>
      localStorage.setItem("purchaseStatusControlMode", "radial"),
    );
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  // The host shares the event; the member holds the same items and links
  // the room to them.
  const invite = await hostSharesEvent(host.page, true, withMap);
  await closePanel(host.page);
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, withMap);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await member.page
    .getByTestId("sharing-attach-room")
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  // The member's copy holds maps of the same names as the room's: replacing
  // them is asked first (M4b).
  if (withMap)
    await member.page
      .getByTestId("sharing-attach-room")
      .getByRole("button", { name: "置き換えて結び付ける" })
      .click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await member.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(member.page.getByRole("heading", { name: EVENT })).toBeVisible();
  return { host, member, errors };
};

test("two browsers converge on purchase records, and a received change asks nothing", async ({
  browser,
}) => {
  // Two devices, a cut connection and a reload: longer than the default.
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);

  // Both devices say, in words, that they are up to date: the icon in its
  // name, without any operation, and the panel it opens in full.
  await synced(host.page);
  await synced(member.page);
  await expect(syncIcon(host.page)).toHaveAccessibleName(
    /^共有の状態：同期済み/,
  );
  const hostPanel = await openSyncPanel(host.page);
  await expect(hostPanel).toHaveAccessibleName("共有の状態");
  await expect(hostPanel.getByTestId("sharing-sync-status")).toContainText(
    "共有：同期済み",
  );
  await expect(
    hostPanel.getByRole("list", { name: "メンバー" }).getByRole("listitem"),
  ).toHaveCount(2);
  // Escape closes the panel and gives the keyboard focus back to the icon.
  await host.page.keyboard.press("Escape");
  await expect(hostPanel).toBeHidden();
  await expect(syncIcon(host.page)).toBeFocused();

  // The icon takes a free place of the screen and no room of its own: the
  // footer in execute mode, the header (beside the name of the event) in edit
  // mode. On a screen as narrow as a phone, the icon and the panel it opens
  // stay inside the screen, from either place.
  await expect(host.page.getByTestId("sharing-sync-strip")).toHaveCount(0);
  await expect(syncIcon(host.page)).toHaveAttribute(
    "data-sync-place",
    "footer",
  );
  const narrow = { width: 360, height: 740 };
  for (const [mode, place] of [
    ["編集モード", "header"],
    ["実行モード", "footer"],
  ] as const) {
    await host.page.getByTitle(mode, { exact: true }).click();
    await expect(syncIcon(host.page)).toHaveAttribute("data-sync-place", place);
    await expect(
      host.page
        .locator(`[data-status-slot="${place}"]`)
        .getByTestId("sharing-sync-icon"),
    ).toBeVisible();
    await host.page.setViewportSize(narrow);
    await expect(syncIcon(host.page)).toHaveAttribute("data-sync-place", place);
    await insideScreen(syncIcon(host.page), narrow);
    const narrowPanel = await openSyncPanel(host.page);
    await expect(narrowPanel).toHaveAttribute("data-sync-place", place);
    await insideScreen(narrowPanel, narrow);
    await insideScreen(narrowPanel.getByTestId("sharing-sync-close"), narrow);
    // The panel does not lie over its icon: where the icon is, the icon is
    // on top, and a second press of it closes the panel.
    expect(
      await onTopAtCentre(syncIcon(host.page)),
      "the icon is not covered while its panel is open",
    ).toBe(true);
    await syncIcon(host.page).click();
    await expect(narrowPanel).toBeHidden();
    await host.page.setViewportSize({ width: 1280, height: 720 });
  }
  await synced(host.page);

  // The member records a purchase; the host's screen follows.
  await unread(host.page, false);
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  const mark = card(host.page, "item-1").getByTestId("sharing-purchase-mark");
  await expect(mark).toContainText(
    `購入記録を最後に変えたのは${MEMBER_NAME}さん`,
  );
  // The panel is closed: the news is marked on the icon as unread. Opening
  // the panel shows it, and it is read from then on.
  await unread(host.page, true);
  await expect(unreadMark(host.page)).toBeVisible();
  await expect(syncIcon(host.page)).toHaveAccessibleName(
    /未読のお知らせがあります/,
  );
  await openSyncPanel(host.page);
  await expect(host.page.getByTestId("sharing-sync-notices")).toContainText(
    MEMBER_NAME,
  );
  await unread(host.page, false);
  await expect(unreadMark(host.page)).toHaveCount(0);
  await closeSyncPanel(host.page);
  await unread(host.page, false);
  // A received change is not an operation of this device's user: nothing is
  // asked. The member's purchase raised the item's protection by one step
  // ("保護なし" to "削除のみ許可"), and the room carries that to this device
  // as well (SHR-DEV-003): the receiving device does not raise it by itself.
  await expect(host.page.getByRole("dialog")).toHaveCount(0);
  await expect(
    card(host.page, "item-1").getByRole("button", {
      name: "削除のみ許可",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    card(member.page, "item-1").getByRole("button", {
      name: "削除のみ許可",
      exact: true,
    }),
  ).toBeVisible();
  await synced(host.page);
  await synced(member.page);

  // The other way round, with the memo and the price of another item.
  await setStatus(host.page, "item-2", "未購入", "SoldOut");
  await closeDistributionCheck(host.page);
  await card(host.page, "item-3")
    .getByRole("textbox", { name: "利用者メモ", exact: true })
    .fill("列が長い");
  await card(host.page, "item-3")
    .getByRole("textbox", { name: "利用者メモ", exact: true })
    .blur();
  await expect(statusButton(member.page, "item-2", "売切")).toBeVisible();
  await expect(
    card(member.page, "item-3").getByRole("textbox", {
      name: "利用者メモ",
      exact: true,
    }),
  ).toHaveValue("列が長い");
  await expect(member.page.getByRole("dialog")).toHaveCount(0);
  await expect(
    card(member.page, "item-2").getByTestId("sharing-purchase-mark"),
  ).toBeVisible();

  // The planned quantity is the host's to change. The member's device shows
  // it without a control and says why; the host's change reaches the member.
  await expect(
    card(member.page, "item-3").getByRole("combobox", {
      name: "購入予定数量",
      exact: true,
    }),
  ).toHaveCount(0);
  const memberQuantity = card(member.page, "item-3").getByTestId(
    "quantity-locked",
  );
  await expect(memberQuantity).toHaveAccessibleName(
    "購入予定数量 1（この端末では変更できません）",
  );
  await memberQuantity.click();
  await refusalShown(member.page, MEMBER_CONTENT_REASON);
  await card(host.page, "item-3")
    .getByRole("combobox", { name: "購入予定数量", exact: true })
    .selectOption("3");
  await expect(memberQuantity).toHaveAccessibleName(
    "購入予定数量 3（この端末では変更できません）",
  );
  // Both changed the same item while the member was cut off: the later one
  // is not written over the other; its user decides.
  await member.context.setOffline(true);
  await setStatus(member.page, "item-1", "購入済", "Postpone");
  await setStatus(host.page, "item-1", "購入済", "Absent");
  await synced(host.page);
  await member.context.setOffline(false);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-tone",
    "attention",
    { timeout: 90_000 },
  );
  await expect(statusButton(member.page, "item-1", "欠席")).toBeVisible();
  // The icon counts what waits for a decision; the panel opens the list.
  await expect(member.page.getByTestId("sharing-sync-count")).toHaveText("1");
  const memberPanel = await openSyncPanel(member.page);
  await memberPanel.getByTestId("sharing-attention-open").click();
  const attention = member.page.getByRole("dialog", { name: "要確認の変更" });
  const row = attention.getByRole("row", { name: /購入の状態/ });
  await expect(row.getByRole("cell").nth(0)).toHaveText("後回し");
  await expect(row.getByRole("cell").nth(1)).toHaveText("欠席");
  await attention
    .getByRole("button", { name: "この端末の変更をもう一度送る" })
    .click();
  await expect(attention).toBeHidden();
  // The list closed with its last change, and the button that opened it is
  // gone: the panel is still open, and the keyboard focus is on a control of
  // it, not lost.
  await expect(memberPanel).toBeVisible();
  const recheck = memberPanel.getByTestId("sharing-sync-refresh");
  await expect(recheck).toBeFocused();
  await expect(statusButton(host.page, "item-1", "後回し")).toBeVisible();
  await expect(statusButton(member.page, "item-1", "後回し")).toBeVisible();
  await synced(host.page);
  await synced(member.page);
  // Checking again from the keyboard keeps the focus on the button.
  await member.page.keyboard.press("Enter");
  await expect(recheck).toHaveAttribute("aria-disabled", "false");
  await expect(recheck).toBeFocused();
  await synced(member.page);

  // The member turns the unread mark for what the others do off; the device
  // keeps that. The notices themselves stay in the panel.
  const muted = member.page.getByTestId("sharing-notices-muted");
  await expect(muted).toHaveAccessibleName(
    "ほかの人の変更・参加・退出では、未読の印を付けない",
  );
  await expect(othersNotices(member.page)).not.toHaveCount(0);
  const listed = await othersNotices(member.page).count();
  await muted.check();
  await expect(othersNotices(member.page)).toHaveCount(listed);
  await expect.poll(() => member.page.evaluate(storedNoticesMuted)).toBe(true);

  // After a reload the device starts from what it stored and agrees again.
  await openApp(member.page);
  await member.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await synced(member.page);
  await expect(statusButton(member.page, "item-2", "売切")).toBeVisible();
  await expect(statusButton(member.page, "item-1", "後回し")).toBeVisible();
  // The mark is still off: a change of the host arrives and the icon does not
  // mark it as unread. The panel lists it all the same.
  await setStatus(host.page, "item-2", "売切", "Postpone");
  await expect(statusButton(member.page, "item-2", "後回し")).toBeVisible();
  await synced(member.page);
  await unread(member.page, false);
  await expect(unreadMark(member.page)).toHaveCount(0);
  await openSyncPanel(member.page);
  await expect(muted).toBeChecked();
  await expect(
    othersNotices(member.page).filter({ hasText: `${HOST_NAME}さんが` }),
  ).not.toHaveCount(0);
  // Turning the mark back on from the keyboard leaves the focus on the
  // checkbox.
  await muted.focus();
  await member.page.keyboard.press("Space");
  await expect(muted).not.toBeChecked();
  await expect(muted).toBeFocused();
  await expect.poll(() => member.page.evaluate(storedNoticesMuted)).toBe(false);
  // From then on, news that arrives while the panel is closed is marked.
  await closeSyncPanel(member.page);
  await unread(member.page, false);
  await setStatus(host.page, "item-3", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-3", "購入済")).toBeVisible();
  await unread(member.page, true);
  await expect(unreadMark(member.page)).toBeVisible();

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// The decisions of 2026-12-13 (plan 5.5).
test("a question about a sold-out item closes when another member changes the status, and a memo sent again leaves the other's status alone", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  await synced(host.page);
  await synced(member.page);
  const memo = (page: Page, itemId: string): Locator =>
    card(page, itemId).getByRole("textbox", {
      name: "利用者メモ",
      exact: true,
    });

  // The host marks an item as sold out and is asked about it. Before the
  // host answers, the member finds the item and records the purchase.
  await setStatus(host.page, "item-2", "未購入", "SoldOut");
  await expect(distributionCheck(host.page)).toBeVisible();
  await expect(statusButton(member.page, "item-2", "売切")).toBeVisible();
  await setStatus(member.page, "item-2", "売切", "Purchased");
  // The question no longer applies: it closes, says why, and writes nothing.
  await expect(distributionCheck(host.page)).toBeHidden();
  await expect(
    host.page
      .getByText(
        "購入の状態が変わったため、事後通販･頒布可否の確認を閉じました。",
      )
      .first(),
  ).toBeVisible();
  await expect(statusButton(host.page, "item-2", "購入済")).toBeVisible();
  await expect(memo(host.page, "item-2")).toHaveValue("");
  await synced(host.page);
  await synced(member.page);

  // While the member is cut off it writes a memo only; the host records the
  // purchase of the same item.
  await member.context.setOffline(true);
  await memo(member.page, "item-3").fill("売り場が奥");
  await memo(member.page, "item-3").blur();
  await setStatus(host.page, "item-3", "未購入", "Purchased");
  await synced(host.page);
  await member.context.setOffline(false);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-tone",
    "attention",
    { timeout: 90_000 },
  );
  await (await openSyncPanel(member.page))
    .getByTestId("sharing-attention-open")
    .click();
  const attention = member.page.getByRole("dialog", { name: "要確認の変更" });
  const row = attention.getByRole("row", { name: /備考/ });
  await expect(row.getByRole("cell").nth(0)).toHaveText("売り場が奥");
  await expect(row.getByRole("cell").nth(1)).toHaveText("（空）");
  // The status is not the member's change, so it is not listed as one.
  await expect(attention.getByRole("row", { name: /購入の状態/ })).toHaveCount(
    0,
  );
  await attention
    .getByRole("button", { name: "この端末の変更をもう一度送る" })
    .click();
  await expect(attention).toBeHidden();
  await closeSyncPanel(member.page);
  // The memo arrives, and the purchase the host recorded stays.
  await expect(memo(host.page, "item-3")).toHaveValue("売り場が奥");
  await expect(statusButton(host.page, "item-3", "購入済")).toBeVisible();
  await expect(statusButton(member.page, "item-3", "購入済")).toBeVisible();
  await expect(memo(member.page, "item-3")).toHaveValue("売り場が奥");
  await synced(host.page);
  await synced(member.page);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// 2026-12-27 (D1): a backup is not restored over an event whose room goes on.
// The replaced content would go to every device of the room, and what the
// others recorded and added would be lost. Until then this test restored
// other items over the shared event, and the room stopped following it
// (design 5.1); that entry is closed now, for the host and for a member.
test("a backup is not restored over the shared event: both devices are told why, and what the other recorded stays", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  await synced(host.page);
  await synced(member.page);

  // The member records a purchase, and the host receives it.
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await synced(member.page);
  await synced(host.page);

  for (const device of [host, member]) {
    // A backup of the same name, taken before anything was recorded.
    await openApp(device.page);
    const dialog = await chooseBackup(device.page, EVENT, "item", true);
    // Under another name it can be restored.
    await expect(
      dialog.getByRole("button", { name: "別名で復元", exact: true }),
    ).toBeEnabled();
    // Over the shared event it cannot: the reason is there as soon as that
    // way is chosen, and the restore cannot be started.
    await dialog.getByRole("radio", { name: /同名で置換/ }).check();
    await expect(dialog).toContainText(EVENT_REPLACE_REASON);
    await expect(dialog).not.toContainText("全データが置き換わります");
    await expect(
      dialog.getByRole("button", { name: "置換して復元", exact: true }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toBeHidden();

    // Nothing was replaced: the purchase is still there on this device.
    await device.page
      .locator("li[data-menu-owner]")
      .getByText(EVENT, { exact: true })
      .click();
    await expect(
      device.page.getByRole("heading", { name: EVENT }),
    ).toBeVisible();
    await expect(statusButton(device.page, "item-1", "購入済")).toBeVisible();
    await synced(device.page);
  }

  // The room goes on both ways.
  await setStatus(host.page, "item-2", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-2", "購入済")).toBeVisible();
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await synced(host.page);
  await synced(member.page);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
// A refusal at the entry that updates an event from a sheet is shown like the
// refusals of the other entries.
test("a member who starts an update of the shared event from a sheet is told why it does not start", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  await synced(host.page);
  await synced(member.page);

  const sourceUrl = (page: Page): Locator =>
    page.getByRole("textbox", { name: "スプレッドシートURL", exact: true });
  const startUpdate = async (page: Page): Promise<void> => {
    await openApp(page);
    await expect(page.getByTestId("sharing-account-row-rooms")).toHaveText(
      `共有中: ${EVENT}`,
    );
    // The rule applies once this tab is in charge of sharing.
    await page
      .getByTestId("sharing-account-row")
      .getByRole("button", { name: "共有を開く" })
      .click();
    await expect(panelOf(page)).toContainText(
      "このタブが共有の送受信を担当します。",
    );
    await closePanel(page);
    await page
      .locator("li[data-menu-owner]")
      .getByRole("button", { name: "メニュー", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: `${EVENT}の操作` })
      .getByRole("button", { name: "🔄 アイテム更新", exact: true })
      .click();
  };

  await startUpdate(member.page);
  await refusalShown(member.page, MEMBER_SHEET_UPDATE_REASON);
  await expect(sourceUrl(member.page)).toHaveCount(0);
  await expect(member.page.getByRole("dialog")).toHaveCount(0);

  // On the host's device the update starts as before.
  await startUpdate(host.page);
  await expect(sourceUrl(host.page)).toBeVisible();
  await expect(
    host.page.getByTestId("item-entry-refusal-announcer"),
  ).toBeEmpty();

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("purchases recorded in focus mode and from the map reach the other device, and a member is stopped at the entry", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser, true);
  await synced(host.page);
  await synced(member.page);

  // Focus mode: the member records the purchase of the space it stands at.
  await member.page.getByTitle("集中モード", { exact: true }).click();
  await expect(member.page.locator("#focus-mode-footer")).toBeVisible();
  // In focus mode the icon of the sync state is in the footer of that mode.
  await expect(
    member.page.locator("#focus-mode-footer").getByTestId("sharing-sync-icon"),
  ).toHaveAttribute("data-sync-place", "footer");
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await expect(
    card(host.page, "item-1").getByTestId("sharing-purchase-mark"),
  ).toContainText(`購入記録を最後に変えたのは${MEMBER_NAME}さん`);
  await expect(host.page.getByRole("dialog")).toHaveCount(0);

  // The map: the member opens the space and edits the item from its popup.
  await member.page.getByTitle("実行モード", { exact: true }).click();
  await expect(member.page.locator("#focus-mode-footer")).toBeHidden();
  await member.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await member.page.locator("canvas").click({ position: { x: 42, y: 42 } });
  const popup = member.page.getByRole("dialog", {
    name: "東A-1のアイテム一覧",
  });
  await expect(popup).toBeVisible();
  const popupRow = popup
    .getByText("サークル1", { exact: true })
    .locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]');
  const longPress = async (): Promise<void> => {
    await popupRow.dispatchEvent("pointerdown", {
      button: 0,
      isPrimary: true,
      pointerType: "mouse",
    });
    await expect(
      member.page.getByRole("button", { name: "✏️ 編集", exact: true }),
    ).toBeVisible();
    await popupRow.dispatchEvent("pointerup", {
      button: 0,
      isPrimary: true,
      pointerType: "mouse",
    });
  };
  await longPress();
  await member.page
    .getByRole("button", { name: "✏️ 編集", exact: true })
    .click();
  const editor = member.page.getByRole("dialog", { name: "アイテム編集" });
  // The content is the host's: its fields are closed, with the reason.
  await expect(editor.getByTestId("item-content-lock-note")).toContainText(
    MEMBER_CONTENT_REASON,
  );
  await expect(
    editor.getByRole("textbox", { name: "サークル名", exact: true }),
  ).toBeDisabled();
  await expect(
    editor.getByRole("combobox", { name: "数量", exact: true }),
  ).toBeDisabled();
  // The purchase record is the member's to change.
  await editor
    .getByRole("combobox", { name: "購入状態", exact: true })
    .selectOption("Postpone");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(statusButton(host.page, "item-1", "後回し")).toBeVisible();

  // A member adds one item at a time: the entry of the popup opens for it
  // (since sharing-fs-v3), for the space of the popup. Nothing is refused.
  await popup.getByRole("button", { name: "新規アイテム追加" }).click();
  const memberAdd = member.page.getByRole("dialog", {
    name: "新規アイテム追加",
  });
  await expect(memberAdd).toBeVisible();
  await expect(memberAdd).toContainText("東A-1");
  await expect(
    member.page.getByTestId("item-entry-refusal-announcer"),
  ).toBeEmpty();
  await memberAdd
    .getByRole("button", { name: "キャンセル", exact: true })
    .click();
  await expect(memberAdd).toBeHidden();
  // Deleting the host's item is stopped where it starts, with the reason.
  await longPress();
  await member.page
    .getByRole("button", { name: "🗑️ 削除", exact: true })
    .click();
  await refusalShown(member.page, MEMBER_DELETE_REASON);
  await expect(member.page.getByRole("dialog")).toHaveCount(1);
  await expect(popup.getByText("サークル1", { exact: true })).toBeVisible();

  // The host changes the item of its first space from its own focus mode;
  // the member's list follows.
  await popup
    .getByRole("button", { name: "東A-1のアイテム一覧を閉じる", exact: true })
    .click();
  await member.page.getByTitle("リスト表示に切り替え", { exact: true }).click();
  await host.page.getByTitle("集中モード", { exact: true }).click();
  await expect(host.page.locator("#focus-mode-footer")).toBeVisible();
  await setStatus(host.page, "item-1", "後回し", "Purchased");
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await expect(statusButton(member.page, "item-2", "未購入")).toBeVisible();
  await expect(member.page.getByRole("dialog")).toHaveCount(0);
  await synced(member.page);

  // The question about a sold-out item, asked in focus mode, closes as well
  // when the member records the purchase of that item (plan 5.5, decision 2).
  await setStatus(host.page, "item-1", "購入済", "SoldOut");
  await expect(distributionCheck(host.page)).toBeVisible();
  await expect(statusButton(member.page, "item-1", "売切")).toBeVisible();
  await setStatus(member.page, "item-1", "売切", "Purchased");
  await expect(distributionCheck(host.page)).toBeHidden();
  await expect(
    host.page
      .getByText(
        "購入の状態が変わったため、事後通販･頒布可否の確認を閉じました。",
      )
      .first(),
  ).toBeVisible();
  await expect(host.page.locator("#focus-mode-footer")).toBeVisible();
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await synced(host.page);
  await synced(member.page);
  // Nothing was written to the remarks: the member's memo stays empty.
  await expect(
    card(member.page, "item-1").getByRole("textbox", {
      name: "利用者メモ",
      exact: true,
    }),
  ).toHaveValue("");

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
