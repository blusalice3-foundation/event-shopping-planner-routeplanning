import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 軽微な指摘 M17：「スペース別」の「全て折りたたむ」で、表示されているスペースがすべて畳まれる。
// 例1：候補列に、優先・最優先の品目だけのスペースがある。
// 例2（同じ番号のスペースの見出しが2つになる場合）は、画面の操作で作る手順を確認できなかったため、
// 一覧を直接描画する結合テスト（spaceGroupKey.integration.test.tsx）で確かめる。

const eventName = "全て折りたたむの検証";
const day = "1日目";

const makeItem = (
  id: string,
  block: string,
  number: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  eventDate: day,
  block,
  number,
  circle: `サークル${id}`,
  title: "新刊",
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "ユーザー登録 エラーが発生しました",
  ...overrides,
});

const items = [
  // 実行列
  makeItem("e-a01", "A", "01a"),
  makeItem("e-a01-2", "A", "01a2"),
  makeItem("e-b03", "B", "03a", { priorityLevel: "priority" }),
  // 候補列：優先・最優先の品目だけのスペース（例1）
  makeItem("c-b01-priority", "B", "01a", { priorityLevel: "priority" }),
  makeItem("c-b02-highest", "B", "02a", { priorityLevel: "highest" }),
  makeItem("c-a05", "A", "05a"),
  makeItem("c-a06", "A", "06a"),
];

function backup(mode: "edit" | "execute") {
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-03T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [eventName]: items },
      eventMetadata: {},
      executeModeItems: {
        [eventName]: { [day]: ["e-a01", "e-a01-2", "e-b03"] },
      },
      dayModes: { [eventName]: { [day]: mode } },
      mapData: {},
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {
        [eventName]: {
          [`__mapless__:${day}`]: [
            {
              id: "east-hall",
              name: "東ホール",
              vertices: [],
              blockNames: ["A"],
            },
            {
              id: "west-hall",
              name: "西ホール",
              vertices: [],
              blockNames: ["B"],
            },
          ],
        },
      },
      hallRouteSettings: {},
    },
  };
}

async function restore(page: Page, mode: "edit" | "execute") {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "space-collapse-all.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup(mode)), "utf8"),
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

async function enableSpaceGrouping(page: Page) {
  const grouping = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  if (!(await grouping.getAttribute("class"))?.includes("bg-blue-600"))
    await grouping.click();
  await expect(grouping).toHaveClass(/bg-blue-600/);
}

const headings = (scope: Locator) => scope.locator("[data-space-group-key]");
// 見出しは、畳まれているときだけ data-item-id を持つ
const expandedHeadings = (scope: Locator) =>
  scope.locator("[data-space-group-key]:not([data-item-id])");

async function headingKeys(scope: Locator) {
  return headings(scope).evaluateAll((elements) =>
    elements.map(
      (element) => (element as HTMLElement).dataset.spaceGroupKey ?? "",
    ),
  );
}

test.describe("collapse all space headings (M17)", () => {
  test("edit mode collapses every displayed heading in both columns", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(page, "edit");
    await enableSpaceGrouping(page);
    const main = page.locator("main");
    const execute = page.locator('[data-shopping-drag-column="execute"]');
    const candidate = page.locator('[data-shopping-drag-column="candidate"]');
    expect((await headingKeys(execute)).sort()).toEqual([
      "A-01a",
      "B-03a:priority",
    ]);
    await expect(headings(candidate)).toHaveCount(4);

    await main
      .getByRole("button", { name: "全て折りたたむ", exact: true })
      .click();
    await expect(expandedHeadings(execute)).toHaveCount(0);
    await expect(expandedHeadings(candidate)).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "全て展開", exact: true }),
    ).toBeVisible();

    await main.getByRole("button", { name: "全て展開", exact: true }).click();
    await expect(expandedHeadings(execute)).toHaveCount(2);
    await expect(expandedHeadings(candidate)).toHaveCount(4);
    await expect(
      main.getByRole("button", { name: "全て折りたたむ", exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("edit mode keeps hidden spaces collapsed after the block filter is cleared", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(page, "edit");
    await enableSpaceGrouping(page);
    const main = page.locator("main");
    const execute = page.locator('[data-shopping-drag-column="execute"]');
    const candidate = page.locator('[data-shopping-drag-column="candidate"]');
    const blockFilter = page.getByRole("button", { name: "B", exact: true });
    await blockFilter.click();
    await expect(headings(candidate)).toHaveCount(2);
    await main
      .getByRole("button", { name: "全て折りたたむ", exact: true })
      .click();
    await expect(expandedHeadings(execute)).toHaveCount(0);
    await expect(expandedHeadings(candidate)).toHaveCount(0);
    await blockFilter.click();
    await expect(headings(candidate)).toHaveCount(4);
    await expect(expandedHeadings(candidate)).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "全て展開", exact: true }),
    ).toBeVisible();
  });

  test("execute mode collapses every displayed heading", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(page, "execute");
    await enableSpaceGrouping(page);
    const main = page.locator("main");
    expect((await headingKeys(main)).sort()).toEqual([
      "A-01a",
      "B-03a:priority",
    ]);
    await main
      .getByRole("button", { name: "全て折りたたむ", exact: true })
      .click();
    await expect(headings(main)).toHaveCount(2);
    await expect(expandedHeadings(main)).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "全て展開", exact: true }),
    ).toBeVisible();
    await main.getByRole("button", { name: "全て展開", exact: true }).click();
    await expect(expandedHeadings(main)).toHaveCount(2);
    expect(errors).toEqual([]);
  });
});
