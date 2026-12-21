import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 集中モードで、アイテムが16以上ある訪問先は、画面と、その近くのカードだけを先に描く
// （docs/execute-space-advance-scroll-plan-20261220.md の 17.11）。
// 例：50アイテムの訪問先を開くと、下のほうのアイテムは、仮の枠で場所だけを取っている。
// そこまで画面を送ると、カードになって、操作できる。次の訪問先へ進んで戻っても、同じである。

const eventName = "集中モードの訪問先のカード";
const day = "1日目";
const VISIT_ITEM_COUNT = 50;

const makeItem = (id: string, number: string, index: number): ShoppingItem => ({
  id,
  eventDate: day,
  block: "A",
  number,
  circle: `サークル${index}`,
  title: `新刊 ${index}`,
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "ユーザー登録 エラーが発生しました",
});
const items = [
  ...Array.from({ length: VISIT_ITEM_COUNT }, (_, index) =>
    makeItem(`visit-${index + 1}`, "1", index + 1),
  ),
  makeItem("next-space", "2", VISIT_ITEM_COUNT + 1),
];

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

async function openFocusMode(page: Page) {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "focus-visit-deferred-cards.json",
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
  await page.getByTitle("集中モード", { exact: true }).click();
  await expect(page.getByTestId("focus-mode-scroll-region")).toBeVisible();
}

test("集中モードの50アイテムの訪問先は、画面の近くのカードだけを先に描き、送った先のカードも操作できる", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openFocusMode(page);
  const region = page.getByTestId("focus-mode-scroll-region");
  const visit = region.locator("[data-viewport-list]:not([hidden])");
  const card = (number: number) =>
    region.locator(`[data-item-id="visit-${number}"]`);
  const waiting = visit.locator('[data-viewport-active="false"]');
  const statusButton = 'button[aria-label^="Current status:"]';

  // 開いたとき：先頭のカードは描かれている。50アイテムぶんの場所はあるが、下のほうは仮の枠である。
  await expect(card(1)).toBeVisible();
  await expect(card(1).locator(statusButton)).toBeVisible();
  await expect(visit.locator(":scope > *")).toHaveCount(VISIT_ITEM_COUNT);
  await expect(card(VISIT_ITEM_COUNT)).toHaveCount(0);
  expect(await waiting.count()).toBeGreaterThan(0);
  expect(
    await visit.locator('[data-viewport-active="true"]').count(),
  ).toBeLessThan(VISIT_ITEM_COUNT);

  // 最後のアイテムまで送ると、カードになって、操作できる。
  await visit
    .locator(`[data-viewport-row-key="focus:visit-${VISIT_ITEM_COUNT}"]`)
    .scrollIntoViewIfNeeded();
  await expect(card(VISIT_ITEM_COUNT)).toBeVisible();
  const lastStatus = card(VISIT_ITEM_COUNT).locator(statusButton);
  const before = await lastStatus.getAttribute("aria-label");
  await lastStatus.click();
  await expect(lastStatus).not.toHaveAttribute("aria-label", before!);

  // 次の訪問先へ進んで戻る：先頭のカードがすぐに描かれ、50アイテムぶんの場所もある。
  await page.getByTitle("次の訪問先", { exact: true }).click();
  await expect(region.locator('[data-item-id="next-space"]')).toBeVisible();
  await expect(card(1)).toHaveCount(0);
  await page.getByTitle("前の訪問先", { exact: true }).click();
  await expect(card(1)).toBeVisible();
  await expect(card(1).locator(statusButton)).toBeVisible();
  await expect(visit.locator(":scope > *")).toHaveCount(VISIT_ITEM_COUNT);
  expect(await waiting.count()).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
