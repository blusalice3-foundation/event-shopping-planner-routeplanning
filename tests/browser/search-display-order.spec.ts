import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 軽微な指摘 M18：「次を検索」が画面の並びどおりに進む。
// 編集モードでは、実行列の上から下、続いて候補列の上から下へ進む。

const eventName = "検索の順の検証";
const day = "1日目";

const makeItem = (
  id: string,
  block: string,
  number: string,
  title: string,
  priorityLevel: NonNullable<ShoppingItem["priorityLevel"]> = "none",
): ShoppingItem => ({
  id,
  eventDate: day,
  block,
  number,
  circle: `サークル${id}`,
  title,
  priorityLevel,
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "ユーザー登録 エラーが発生しました",
});

// 保存されている順（取り込んだ順）は、画面の並びと違う。
const storedItems = [
  makeItem("cand-b", "B", "01a", "新刊セット"),
  makeItem("exec-normal", "A", "03a", "新刊セット"),
  makeItem("other", "A", "04a", "既刊"),
  makeItem("cand-a", "A", "10a", "新刊セット"),
  makeItem("exec-highest", "A", "05a", "新刊セット", "highest"),
];

function backup() {
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-03T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [eventName]: storedItems },
      eventMetadata: {},
      executeModeItems: {
        [eventName]: { [day]: ["exec-normal", "exec-highest"] },
      },
      dayModes: { [eventName]: { [day]: "edit" } },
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
      name: "search-display-order.json",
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
  await expect(
    page.locator('[data-shopping-drag-column="candidate"]'),
  ).toBeVisible();
}

async function columnItemIds(page: Page, column: "execute" | "candidate") {
  return page
    .locator(`[data-shopping-drag-column="${column}"] [data-item-id]`)
    .evaluateAll((elements) => [
      ...new Set(
        elements.map((element) => (element as HTMLElement).dataset.itemId!),
      ),
    ]);
}

async function highlightedItemId(page: Page) {
  const highlighted = page.locator('[data-search-match="true"]');
  await expect(highlighted).toHaveCount(1);
  return highlighted.evaluate(
    (element) =>
      (element.closest("[data-item-id]") as HTMLElement | null)?.dataset
        .itemId ?? null,
  );
}

for (const grouping of [false, true]) {
  test(`search next walks the execution column, then the candidate column (space grouping: ${grouping})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(page);
    const groupingButton = page
      .getByRole("button", { name: "スペース別", exact: true })
      .first();
    const groupingOn = (await groupingButton.getAttribute("class"))?.includes(
      "bg-blue-600",
    );
    if (!!groupingOn !== grouping) await groupingButton.click();

    const displayed = [
      ...(await columnItemIds(page, "execute")),
      ...(await columnItemIds(page, "candidate")),
    ].filter((id) => id !== "other");
    expect(displayed).toEqual([
      "exec-highest",
      "exec-normal",
      "cand-a",
      "cand-b",
    ]);

    await page.getByRole("button", { name: "検索", exact: true }).click();
    await page.getByPlaceholder("検索...").fill("新刊");
    const next = page.getByRole("button", { name: "次を検索", exact: true });
    const visited: Array<string | null> = [];
    for (let index = 0; index < displayed.length + 1; index += 1) {
      await next.click();
      await expect
        .poll(() => highlightedItemId(page))
        .toBe(displayed[index % displayed.length]);
      visited.push(await highlightedItemId(page));
    }
    // 最後の一致の次は最初へ戻る（今と同じ）
    expect(visited).toEqual([...displayed, displayed[0]]);
    expect(errors).toEqual([]);
  });
}
