import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 編集・削除の画面を開いているアイテムの行は、画面の外へ出ても、描いたまま残す
// （docs/execute-space-advance-scroll-plan-20261220.md の17章）。
// 例：最後のアイテムの編集の画面を開いたまま、一覧が先頭へ送られても、その行は残る。
// 隣の行は、画面の外へ出ると描画から外れる。画面を閉じると、残していた行も外れる。

const eventName = "画面を開いた行を残す";
const day = "1日目";
// 見える所の行だけを描く仕組みが働く数（行が80以上）にする。
const SPACE_COUNT = 120;

const items = Array.from(
  { length: SPACE_COUNT },
  (_, index): ShoppingItem => ({
    id: `space-${index + 1}`,
    eventDate: day,
    block: "A",
    number: `${String(index + 1).padStart(3, "0")}a`,
    circle: `サークル${index + 1}`,
    title: `新刊 ${index + 1}`,
    priorityLevel: "none",
    price: 500,
    quantity: 1,
    purchaseStatus: "None",
    remarks: "ユーザー登録 エラーが発生しました",
  }),
);

const backup = {
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-21T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: { [eventName]: { [day]: items.map((item) => item.id) } },
    dayModes: { [eventName]: { [day]: "execute" } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
};

const itemRow = (page: Page, number: number) =>
  page.locator(`[data-item-id="space-${number}"]`);

async function openExecuteList(page: Page) {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "item-dialog-row-retention.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup), "utf8"),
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
  const grouping = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  if (!(await grouping.getAttribute("class"))?.includes("bg-blue-600"))
    await grouping.click();
  await expect(grouping).toHaveClass(/bg-blue-600/);
  await expect(itemRow(page, 1)).toBeVisible();
}

for (const { menuButton, dialogName, closeButton } of [
  { menuButton: "編集", dialogName: "アイテム編集", closeButton: "キャンセル" },
  { menuButton: "削除", dialogName: "アイテムを削除", closeButton: "No" },
]) {
  test(`「${dialogName}」の画面を開いているアイテムの行は、画面の外へ出ても描いたまま残る`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openExecuteList(page);
    await expect(
      page.locator('[data-list-renderer-strategy="retained-viewport"]'),
    ).toHaveAttribute("data-list-renderer", "virtual");
    const target = itemRow(page, SPACE_COUNT);
    const neighbor = itemRow(page, SPACE_COUNT - 1);
    // 最初は、最後のアイテムは画面の外にあり、描かれていない。
    await expect(target).toHaveCount(0);

    // 最後のアイテムが描かれるまで、画面を下へ送る。
    await expect
      .poll(
        async () => {
          await page.evaluate(() => scrollBy(0, innerHeight));
          return target.count();
        },
        { intervals: [50], timeout: 30000 },
      )
      .toBe(1);
    await target.scrollIntoViewIfNeeded();
    await expect(target).toBeInViewport();
    await expect(neighbor).toHaveCount(1);

    // 長押しのメニューから、画面を開く。
    const card = target.locator(":scope > div.rounded-lg").first();
    const pointer = { button: 0, isPrimary: true, pointerType: "mouse" };
    await card.dispatchEvent("pointerdown", pointer);
    const menuItem = page.getByRole("button", {
      name: menuButton,
      exact: true,
    });
    await expect(menuItem).toBeVisible();
    await card.dispatchEvent("pointerup", pointer);
    await menuItem.click();
    const dialog = page.getByRole("dialog", { name: dialogName });
    await expect(dialog).toBeVisible();

    // 画面を開いたまま、一覧を先頭へ送る。隣の行が描画から外れるのを待ってから（見える所の
    // 行だけを描く仕組みが、動き終えた後に）、画面を開いている行が残っていることを確かめる。
    await page.evaluate(() => scrollTo(0, 0));
    await expect(neighbor).toHaveCount(0);
    await expect(target).toHaveCount(1);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(target).toHaveCount(1);

    // 画面を閉じると、残していた行も、描画から外れる。
    await dialog
      .getByRole("button", { name: closeButton, exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(target).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
