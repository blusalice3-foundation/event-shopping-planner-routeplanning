import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  MEMBER_NAME,
  closeSyncPanel,
  openSyncPanel,
  resetServer,
  serverDocuments,
} from "./sharingDevices";
import {
  PHONE,
  THIRD_NAME,
  insidePhone,
  memberDetail,
  shareBetween,
  synced,
  textOf,
} from "./sharingRoomOfThree";

// A member changes the content of an item it holds for another member, on
// three devices of the real app (SHR-DEC-262 to 268): it took the item over,
// so the title, the place and the planned quantity are open to it, the day
// and the protection level are not, and it cannot delete the item. Once it
// has dealt with the item, the content is closed to it again.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a, and a map of its
// first day. The member's execute list holds the first two, the third
// member's the last. The host's is empty; the host registered every item.

const MEMBER_CONTENT_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の人だけができます。購入の状態、金額、備考は変更できます。";
const HOLDER_OWNER_FIELDS_NOTE =
  "受託中・引継済のアイテムです。参加日と保護設定のほかは、変更できます。";
const HOLDER_OWNER_FIELDS_REASON =
  "受託中・引継済のアイテムの参加日と保護設定は、変更できません。";
const MEMBER_DELETE_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの削除は、共有を作成した人と、そのアイテムを追加した人だけができます。";

const card = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const statusButton = (page: Page, index: number, label: string): Locator =>
  card(page, index).getByRole("button", {
    name: `Current status: ${label}. Click to change.`,
    exact: true,
  });
const protectionButton = (page: Page, index: number): Locator =>
  card(page, index).getByRole("button", {
    name: /^(完全保護|削除のみ許可|保護なし)$/,
  });
// A refusal at an entry is shown as the application's notice and is put into
// the region that a screen reader announces.
const refusalShown = async (page: Page, reason: string): Promise<void> => {
  await expect(page.getByTestId("item-entry-refusal-announcer")).toContainText(
    reason,
  );
  await expect(page.getByText(reason).first()).toBeVisible();
};
/** The list where the items of the day are edited: every item is in it. */
const showEveryItem = async (page: Page): Promise<void> => {
  await page.getByTitle("編集モード", { exact: true }).click();
  await expect(page.getByText("実行リストアイテム")).toBeVisible();
};
/** The menu of a row of the list, opened as a long press opens it. */
const openRowMenu = async (page: Page, index: number): Promise<void> => {
  const row = card(page, index).locator(":scope > div.rounded-lg").first();
  await row.scrollIntoViewIfNeeded();
  await row.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await expect(
    page.getByRole("button", { name: "編集", exact: true }),
  ).toBeVisible();
  await row.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
};
const openEditor = async (page: Page, index: number): Promise<Locator> => {
  await openRowMenu(page, index);
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "アイテム編集" });
  await expect(editor).toBeVisible();
  return editor;
};
const closeEditor = async (editor: Locator): Promise<void> => {
  await editor.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(editor).toBeHidden();
};
/** The app may ask where the items belong after a change of a place. */
const confirmPlacementIfAsked = async (page: Page): Promise<void> => {
  const dialog = page.getByRole("dialog", { name: "所属・配置の変更を確認" });
  await dialog.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "確認して保存" }).click();
    await expect(dialog).toBeHidden();
  }
};
const field = (editor: Locator, name: string): Locator =>
  editor.getByRole("textbox", { name, exact: true });
const serverItem = async (roomId: string, index: number) =>
  (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
    (entry) => entry.id === `item-${index}`,
  )?.fields;

test.beforeEach(resetServer);

test("a member changes the content of items it took over, and no more", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, roomId, memberUid, hostUid, thirdUid } =
    await shareBetween(
      browser,
      { host: [], member: [1, 2], third: [3] },
      { mapCells: true },
    );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await showEveryItem(host.page);

  // ── 引き継ぐ前：ほかの人のアイテムは、閉じている ─────────────────────
  const before = await openEditor(third.page, 3);
  await expect(before.getByTestId("item-content-lock-note")).toHaveText(
    MEMBER_CONTENT_REASON,
  );
  await expect(field(before, "タイトル")).toBeDisabled();
  await closeEditor(before);

  // ── さーどが、めんばーを中断にして、残り2件を引き継ぐ ────────────────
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
  await expect(card(third.page, 1)).toBeVisible({ timeout: 30_000 });

  // ── 引き継いだアイテム：内容は開く。参加日は閉じたまま（SHR-DEC-262、265）──
  const editor = await openEditor(third.page, 1);
  const note = editor.getByTestId("item-content-lock-note");
  await expect(note).toHaveText(HOLDER_OWNER_FIELDS_NOTE);
  // The note is a note, as for an item that is closed: not a region that is
  // read out when it appears.
  await expect(note).toHaveAttribute("role", "note");
  for (const name of ["タイトル", "ブロック", "ナンバー", "URL"])
    await expect(field(editor, name)).toBeEnabled();
  await expect(editor.getByLabel(/サークル名/)).toBeEnabled();
  await expect(
    editor.getByRole("combobox", { name: "数量", exact: true }),
  ).toBeEnabled();
  await expect(
    editor.getByRole("combobox", { name: "優先度", exact: true }),
  ).toBeEnabled();
  const day = field(editor, "参加日");
  await expect(day).toBeDisabled();
  await expect(day).toHaveValue("1日目");
  await expect(
    editor.getByRole("combobox", { name: "参加日", exact: true }),
  ).toHaveCount(0);
  await shot(third.page, "01-held-editor");
  // On a screen as narrow as a phone, nothing of the note is cut off.
  await third.page.setViewportSize(PHONE);
  await insidePhone(note);
  await shot(third.page, "02-phone-held-editor");
  await third.page.setViewportSize({ width: 1280, height: 720 });

  await field(editor, "タイトル").fill("正しい題");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await confirmPlacementIfAsked(third.page);
  await expect(editor).toBeHidden();
  await synced(third.page);

  // The room has it, with the name of whom the item is held from; whose
  // item it is does not change. Every other device shows it.
  await expect
    .poll(async () => textOf((await serverItem(roomId, 1))?.title), {
      timeout: 30_000,
    })
    .toBe("正しい題");
  const stored = await serverItem(roomId, 1);
  expect(textOf(stored?.heldFromUid)).toBe(memberUid);
  expect(textOf(stored?.updatedByUid)).toBe(thirdUid);
  expect(textOf(stored?.createdByUid)).toBe(hostUid);
  expect(textOf(stored?.eventDate)).toBe("1日目");
  await expect(card(host.page, 1)).toContainText("正しい題", {
    timeout: 30_000,
  });
  await expect(card(member.page, 1)).toContainText("正しい題", {
    timeout: 30_000,
  });
  const hostNotices = (await openSyncPanel(host.page)).getByTestId(
    "sharing-sync-notices",
  );
  await expect(hostNotices).toContainText(
    `${THIRD_NAME}さんが「サークル1 / 正しい題」の内容を変更しました。`,
  );
  await shot(host.page, "03-host-told");
  await closeSyncPanel(host.page);
  // Nothing was put back on the device that changed it.
  const thirdPanel = await openSyncPanel(third.page);
  await expect(thirdPanel).not.toContainText("元へ戻しました");
  await expect(thirdPanel).not.toContainText("要確認");
  await closeSyncPanel(third.page);

  // ── 保護設定と削除は、できない（SHR-DEC-262、266）─────────────────────
  const level = await protectionButton(third.page, 1).getAttribute(
    "aria-label",
  );
  await protectionButton(third.page, 1).click();
  await refusalShown(third.page, HOLDER_OWNER_FIELDS_REASON);
  await shot(third.page, "04-protection-refused");
  await expect(protectionButton(third.page, 1)).toHaveAttribute(
    "aria-label",
    level ?? "",
  );
  await openRowMenu(third.page, 1);
  await third.page.getByRole("button", { name: "削除", exact: true }).click();
  await refusalShown(third.page, MEMBER_DELETE_REASON);
  await expect(third.page.getByRole("dialog")).toHaveCount(0);

  // ── 持っていないアイテムは、今までどおり閉じている ───────────────────
  const others = await openEditor(third.page, 3);
  await expect(others.getByTestId("item-content-lock-note")).toHaveText(
    MEMBER_CONTENT_REASON,
  );
  await expect(field(others, "タイトル")).toBeDisabled();
  await closeEditor(others);
  // The paused member does not hold it any more than before: closed.
  const pausedEditor = await openEditor(member.page, 1);
  await expect(pausedEditor.getByTestId("item-content-lock-note")).toHaveText(
    MEMBER_CONTENT_REASON,
  );
  await closeEditor(pausedEditor);

  // ── 用を済ませた後は、変えられない（SHR-DEC-267）─────────────────────
  // The control of the purchase state is the app's own: one press goes on to
  // 購入済, as the app is set by default.
  await statusButton(third.page, 1, "未購入").click();
  await expect(statusButton(third.page, 1, "購入済")).toBeVisible();
  const after = await openEditor(third.page, 1);
  await expect(after.getByTestId("item-content-lock-note")).toHaveText(
    MEMBER_CONTENT_REASON,
  );
  await expect(field(after, "タイトル")).toBeDisabled();
  await shot(third.page, "05-dealt-with-editor");
  await closeEditor(after);
  // The other one is still held, and still open.
  const still = await openEditor(third.page, 2);
  await expect(still.getByTestId("item-content-lock-note")).toHaveText(
    HOLDER_OWNER_FIELDS_NOTE,
  );
  await expect(field(still, "タイトル")).toBeEnabled();
  await closeEditor(still);
  await synced(third.page);
  expect(textOf((await serverItem(roomId, 1))?.title)).toBe("正しい題");
  await expect(card(host.page, 1)).toContainText("正しい題");

  expect(errors).toEqual([]);
  for (const device of [host, member, third]) await device.context.close();
});
