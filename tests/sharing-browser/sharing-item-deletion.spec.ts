import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closeSyncPanel,
  openApp,
  openSyncPanel,
  resetServer,
  savedInStore,
} from "./sharingDevices";
import {
  DAY,
  PHONE,
  THIRD_NAME,
  insidePhone,
  memberDetail,
  noticeToast,
  shareBetween,
} from "./sharingRoomOfThree";

// Deleting an item that other members hold in their execute lists, on three
// devices of the real app: the confirmation of the deletion says who holds it
// (SHR-DEC-259), and a device whose execute list held it says so on the
// screen once the deletion arrives (SHR-DEC-257), also when the app was closed
// meanwhile and is opened again (SHR-DEC-272).
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a, and a map of its
// first day. The member's execute list holds the first two, the third
// member's the last. The host's is empty.

const card = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const label = (index: number): string => `サークル${index} / 新刊${index}`;
const LEFT_OWN_LIST = (index: number): string =>
  `${HOST_NAME}さんが「${label(index)}」を削除したため、あなたの実行リストから外れました。`;
const DELETED = (index: number): string =>
  `${HOST_NAME}さんが「${label(index)}」を削除しました。`;

/** The list where the items of the day are edited: every item is in it. */
const showEveryItem = async (page: Page): Promise<void> => {
  await page.getByTitle("編集モード", { exact: true }).click();
  await expect(page.getByText("実行リストアイテム")).toBeVisible();
};
/** The menu of a row of the list, opened as a long press opens it. */
const requestDelete = async (page: Page, index: number): Promise<Locator> => {
  const row = card(page, index).locator(":scope > div.rounded-lg").first();
  await row.scrollIntoViewIfNeeded();
  await row.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  const remove = page.getByRole("button", { name: "削除", exact: true });
  await expect(remove).toBeVisible();
  await row.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "アイテムを削除" });
  await expect(confirm).toBeVisible();
  return confirm;
};
/** The app may ask where the items belong after a deletion. */
const confirmPlacementIfAsked = async (page: Page): Promise<void> => {
  const dialog = page.getByRole("dialog", { name: "所属・配置の変更を確認" });
  await dialog.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "確認して保存" }).click();
    await expect(dialog).toBeHidden();
  }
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
const expectList = (page: Page, items: readonly number[]) =>
  expect
    .poll(async () => (await savedExecuteList(page)).sort(), {
      timeout: 30_000,
    })
    .toEqual(items.map((index) => `item-${index}`));
const panelNotices = async (page: Page): Promise<Locator> =>
  (await openSyncPanel(page)).getByTestId("sharing-sync-notices");

test.beforeEach(resetServer);

test("the host deletes items other members hold in their execute lists", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, memberUid } = await shareBetween(
    browser,
    { host: [], member: [1, 2], third: [3] },
    { mapCells: true },
  );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await showEveryItem(host.page);

  // ── 削除の確認：ほかの人の実行リストに入っている（SHR-DEC-259）───────
  const confirm = await requestDelete(host.page, 3);
  const note = confirm.getByTestId("sharing-delete-note");
  await expect(note).toHaveText(
    `⚠ このアイテムは、${THIRD_NAME}さんの実行リストに入っています。`,
  );
  // No region that is read out (AGENTS.md, 2026-12-16).
  await expect(confirm.locator('[role="status"], [aria-live]')).toHaveCount(0);
  // The deletion is not stopped: both answers are there.
  const yes = confirm.getByRole("button", { name: "Yes", exact: true });
  await expect(yes).toBeEnabled();
  await expect(
    confirm.getByRole("button", { name: "No", exact: true }),
  ).toBeEnabled();
  await shot(host.page, "01-confirm-listed");
  // On a screen as narrow as a phone, nothing of it is cut off.
  await host.page.setViewportSize(PHONE);
  await insidePhone(note);
  await insidePhone(yes);
  await shot(host.page, "02-phone-confirm-listed");
  await host.page.setViewportSize({ width: 1280, height: 720 });

  // ── 削除する：持っていた人の画面に、通知が出る（SHR-DEC-257）─────────
  await yes.click();
  await expect(confirm).toBeHidden();
  await confirmPlacementIfAsked(host.page);
  await expect(card(host.page, 3)).toHaveCount(0);
  await expect(noticeToast(third.page)).toContainText(LEFT_OWN_LIST(3), {
    timeout: 30_000,
  });
  await shot(third.page, "03-holder-toast");
  await expectList(third.page, []);
  await expect(await panelNotices(third.page)).toContainText(LEFT_OWN_LIST(3));
  await shot(third.page, "04-holder-panel");
  await closeSyncPanel(third.page);
  // The member did not hold it: the panel only, and in the plain words.
  const memberNotices = await panelNotices(member.page);
  await expect(memberNotices).toContainText(DELETED(3), { timeout: 30_000 });
  await expect(memberNotices).not.toContainText("実行リストから外れました");
  await closeSyncPanel(member.page);
  await expect(
    noticeToast(member.page).filter({ hasText: "削除" }),
  ).toHaveCount(0);
  await expectList(member.page, [1, 2]);

  // ── 引き継がれたアイテム：「（引継済）」と出る ───────────────────────
  const detail = await memberDetail(third.page, memberUid);
  await detail.getByTestId("sharing-pause-set").click();
  const pauseDialog = third.page.getByTestId("sharing-pause-dialog");
  await pauseDialog.getByTestId("sharing-pause-submit").click();
  await pauseDialog.getByTestId("sharing-pause-takeover").click();
  const takeover = third.page.getByTestId("sharing-takeover-screen");
  await expect(takeover).toBeVisible();
  await takeover.getByTestId("sharing-takeover-next").click();
  const take = takeover.getByTestId("sharing-takeover-confirm");
  await expect(take).toHaveAttribute("aria-disabled", "false", {
    timeout: 15_000,
  });
  await take.click();
  await expect(takeover.getByTestId("sharing-takeover-result")).toHaveText(
    `${MEMBER_NAME}さんの残り2件を引き継ぎ、あなたの実行リストへ入れました。`,
    { timeout: 30_000 },
  );
  await takeover.getByTestId("sharing-takeover-finish").click();
  await expect(takeover).toBeHidden();
  await expectList(third.page, [1, 2]);

  const again = await requestDelete(host.page, 1);
  const takenNote = again.getByTestId("sharing-delete-note");
  // The paused member's list still holds it, and so does the list of the
  // member who took it over.
  await expect(takenNote).toHaveText(
    new RegExp(
      `^⚠ このアイテムは、(${MEMBER_NAME}さん、${THIRD_NAME}さん（引継済）|${THIRD_NAME}さん（引継済）、${MEMBER_NAME}さん)の実行リストに入っています。$`,
    ),
    { timeout: 30_000 },
  );
  await shot(host.page, "05-confirm-taken-over");
  await host.page.setViewportSize(PHONE);
  await insidePhone(takenNote);
  await shot(host.page, "06-phone-confirm-taken-over");
  await host.page.setViewportSize({ width: 1280, height: 720 });
  // "No" deletes nothing.
  await again.getByRole("button", { name: "No", exact: true }).click();
  await expect(again).toBeHidden();
  await expect(card(host.page, 1)).not.toHaveCount(0);

  // Deleted after all: both devices that held it say so on the screen.
  const last = await requestDelete(host.page, 1);
  await last.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(last).toBeHidden();
  await confirmPlacementIfAsked(host.page);
  await expect(card(host.page, 1)).toHaveCount(0);
  for (const device of [third, member])
    await expect(noticeToast(device.page)).toContainText(LEFT_OWN_LIST(1), {
      timeout: 30_000,
    });
  await shot(third.page, "07-taker-toast");
  await expectList(third.page, [2]);

  expect(errors).toEqual([]);
  for (const device of [host, member, third]) await device.context.close();
});

test("an item deleted while a device was closed is told when the app is opened again", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const { host, member, third, errors } = await shareBetween(
    browser,
    { host: [], member: [1, 2], third: [3] },
    { mapCells: true },
  );
  await showEveryItem(host.page);

  // The third member's app is closed: its page is gone, its data stays.
  await third.page.goto("about:blank");
  const confirm = await requestDelete(host.page, 3);
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(confirm).toBeHidden();
  await confirmPlacementIfAsked(host.page);
  await expect(card(host.page, 3)).toHaveCount(0);
  // The room has the deletion: the device that stayed open tells it.
  await expect(await panelNotices(member.page)).toContainText(DELETED(3), {
    timeout: 30_000,
  });
  await closeSyncPanel(member.page);

  // Opened again: the app starts at the list of events, and takes the
  // deletion in from there. No screen of the event is open yet.
  await openApp(third.page);
  await expectList(third.page, []);
  await expect(noticeToast(third.page)).toHaveCount(0);
  // The event is opened: said on the screen once, although the notice was
  // there before, and kept in the panel (SHR-DEC-272).
  await third.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(noticeToast(third.page)).toContainText(LEFT_OWN_LIST(3), {
    timeout: 30_000,
  });
  await third.page.screenshot({
    path: testInfo.outputPath("08-reopened-toast.png"),
  });
  await expect(await panelNotices(third.page)).toContainText(LEFT_OWN_LIST(3));
  await closeSyncPanel(third.page);

  expect(errors).toEqual([]);
  for (const device of [host, member, third]) await device.context.close();
});
