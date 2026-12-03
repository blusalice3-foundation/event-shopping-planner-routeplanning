import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";
import { readBrowserEventLists } from "./shopping-transfer-persisted-store";

// 軽微な指摘 M20：入力画面の文字をなぞって選択し、枠の外で離しても閉じない。
// 暗い部分を押したときは、変更があれば確認してから閉じる。

const eventName = "入力画面の閉じ方の検証";
const day = "1日目";
const originalMemo = "ユーザー登録 エラーが発生しました";
const confirmMessage = "入力した内容は保存されていません。破棄して閉じますか？";

const makeItem = (id: string, number: string): ShoppingItem => ({
  id,
  eventDate: day,
  block: "A",
  number,
  circle: `既存サークル${id}`,
  title: `既存の本${id}`,
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: originalMemo,
});

function backup() {
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-03T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: {
        [eventName]: [makeItem("1", "01a"), makeItem("2", "02a")],
      },
      eventMetadata: {},
      executeModeItems: { [eventName]: { [day]: ["1", "2"] } },
      dayModes: { [eventName]: { [day]: "execute" } },
      mapData: {},
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {},
      hallRouteSettings: {},
    },
  };
}

async function restore(page: Page) {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "backdrop-dismiss.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup()), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
}

async function openItemEditor(page: Page) {
  const card = page
    .locator('[data-item-id="1"]')
    .first()
    .locator(":scope > div.rounded-lg")
    .first();
  await card.scrollIntoViewIfNeeded();
  await card.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await expect(
    page.getByRole("button", { name: "編集", exact: true }),
  ).toBeVisible();
  await card.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "アイテム編集" });
  await expect(editor).toBeVisible();
  return editor;
}

async function openSpaceAddition(page: Page) {
  const grouping = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  if (!(await grouping.getAttribute("class"))?.includes("bg-blue-600"))
    await grouping.click();
  const opener = page
    .getByRole("button", { name: "このスペースにアイテムを追加" })
    .first();
  await opener.scrollIntoViewIfNeeded();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "新規アイテム追加" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 暗い部分のうち、枠に重ならない位置（左上の隅）。 */
async function backdropPoint(dialog: Locator) {
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  const point = { x: 4, y: 4 };
  expect(point.x < box!.x || point.y < box!.y).toBe(true);
  return point;
}

/** 入力欄の文字を、マウスでなぞって枠の外まで動かしてから離す。 */
async function selectTextAndReleaseOutside(
  page: Page,
  field: Locator,
  outside: { x: number; y: number },
) {
  const box = await field.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width - 4, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + 4, box!.y + box!.height / 2, { steps: 4 });
  await page.mouse.move(outside.x, outside.y, { steps: 6 });
  await page.mouse.up();
}

async function storedRemarks(page: Page) {
  return (await readBrowserEventLists(page))[eventName].map(
    (item) => item.remarks,
  );
}

test.describe("input dialog backdrop dismissal (M20)", () => {
  test("a text selection that ends on the backdrop keeps the item editor and its input", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await restore(page);
    const editor = await openItemEditor(page);
    const memo = editor.getByRole("textbox", {
      name: "利用者メモ",
      exact: true,
    });
    await memo.fill("書き換えたメモ");
    const outside = await backdropPoint(editor);

    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await selectTextAndReleaseOutside(page, memo, outside);
    await expect(editor).toBeVisible();
    await expect(memo).toHaveValue("書き換えたメモ");
    expect(dialogs).toEqual([]);

    // 変更があるときに暗い部分を押すと、確認が出る。キャンセルで入力が残る。
    await page.mouse.click(outside.x, outside.y);
    await expect.poll(() => dialogs).toEqual([confirmMessage]);
    await expect(editor).toBeVisible();
    await expect(memo).toHaveValue("書き換えたメモ");

    // OK で閉じ、保存されない。
    page.removeAllListeners("dialog");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.mouse.click(outside.x, outside.y);
    await expect(editor).toBeHidden();
    expect(await storedRemarks(page)).toEqual([originalMemo, originalMemo]);
    expect(errors).toEqual([]);
  });

  test("a text selection that ends on the backdrop keeps the space addition dialog", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await restore(page);
    const dialog = await openSpaceAddition(page);
    const memo = dialog.getByRole("textbox", {
      name: "利用者メモ",
      exact: true,
    });
    await memo.fill("入力したメモ");
    const outside = await backdropPoint(dialog);
    await selectTextAndReleaseOutside(page, memo, outside);
    await expect(dialog).toBeVisible();
    await expect(memo).toHaveValue("入力したメモ");
  });
});

test.describe("input dialog backdrop dismissal on a smartphone width (M20)", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });

  test("a tap on the backdrop closes an unchanged item editor without a confirmation", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await restore(page);
    const editor = await openItemEditor(page);
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    const outside = await backdropPoint(editor);
    await page.touchscreen.tap(outside.x, outside.y);
    await expect(editor).toBeHidden();
    expect(dialogs).toEqual([]);
    expect(errors).toEqual([]);
  });
});
