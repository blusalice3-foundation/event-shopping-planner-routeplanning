import { expect, test, type Page } from "@playwright/test";

// 機能間の不整合・不具合 調査（2026-12-01）段階3 の再現テスト。
const eventName = "段階3検証";
const day = "1日目";

type SeedItem = {
  id: string;
  eventDate: string;
  circle: string;
  title: string;
  block: string;
  number: string;
  price: number;
  purchaseStatus: string;
  quantity: number;
  remarks: string;
};

const item = (id: string, block: string, number: string): SeedItem => ({
  id,
  eventDate: day,
  circle: "サークル" + id,
  title: "新刊" + id,
  block,
  number,
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

// 内部順（保存される品目の並び）は、ブロック → 番号の順と一致させない。
const fixtureItems = () => [
  item("a-10", "A", "10"),
  item("b-03", "B", "03"),
  item("a-02", "A", "02"),
  item("e-1", "C", "01"),
  item("b-01", "B", "01"),
  item("a-05", "A", "05"),
  item("b-02", "B", "02"),
];

const backup = (items: SeedItem[], executeIds: string[]) => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-01T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: { [eventName]: { [day]: executeIds } },
    dayModes: { [eventName]: { [day]: "edit" } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
});

async function restore(page: Page, data: unknown) {
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "stage3.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
}

async function grouping(page: Page, enabled: boolean) {
  const button = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  if ((await button.getAttribute("class"))?.includes("bg-blue-600") !== enabled)
    await button.click();
}

const column = (page: Page, name: "candidate" | "execute") =>
  page.locator(`[data-shopping-drag-column="${name}"]`);
const rowSelector = (id: string) =>
  `[data-item-id=${JSON.stringify(id)}]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`;
const row = (page: Page, id: string) => page.locator(rowSelector(id));
const selectionBox = (page: Page, id: string) =>
  row(page, id).getByRole("checkbox");

async function ids(page: Page, name: "candidate" | "execute") {
  return column(page, name)
    .locator("[data-item-id]:not([data-space-group-key])")
    .evaluateAll((rows) =>
      rows.map((element) => (element as HTMLElement).dataset.itemId),
    );
}

const candidateSurface = (page: Page) =>
  page.locator('[data-shopping-drag-surface="candidate"]');
const blockFilter = (page: Page, block: string) =>
  candidateSurface(page).getByRole("button", { name: block, exact: true });
const numberSort = (page: Page) =>
  candidateSurface(page).getByTitle(/^番号(?:で|を昇順で|を降順で)並べ替え$/);
const moveToExecute = (page: Page) =>
  page.getByRole("button", { name: /^選択したアイテムを実行列に移動 /u });

async function openCardMenu(page: Page, id: string, action: string) {
  const card = row(page, id).first().locator(":scope > div.rounded-lg").first();
  await card.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await expect(
    page.getByRole("button", { name: action, exact: true }),
  ).toBeVisible();
  await card.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await page.getByRole("button", { name: action, exact: true }).click();
}

test.describe("9-A 候補列で並びを変えられるのは番号の昇順・降順だけ", () => {
  test("候補列に▲▼と「候補ブロックを並べ替え」が出ず、実行列には▲▼が出る", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    for (const enabled of [false, true]) {
      await grouping(page, enabled);
      await expect(row(page, "a-02")).toBeVisible();
      const candidate = column(page, "candidate");
      await expect(
        candidate.getByLabel("上に移動", { exact: true }),
      ).toHaveCount(0);
      await expect(
        candidate.getByLabel("下に移動", { exact: true }),
      ).toHaveCount(0);
      await expect(
        candidate.getByLabel("グループを上に移動", { exact: true }),
      ).toHaveCount(0);
      await expect(
        candidate.getByLabel("グループを下に移動", { exact: true }),
      ).toHaveCount(0);
      if (!enabled)
        await expect(
          column(page, "execute").getByLabel("上に移動", { exact: true }),
        ).toHaveCount(1);
    }
    await expect(page.getByTitle(/^候補ブロックを/)).toHaveCount(0);
  });

  test("候補だけを選択すると「選択解除」だけを出し、実行列を選ぶと並べ替えを出す", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await selectionBox(page, "a-02").check();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
    await expect(page.getByTitle(/^ナンバーで/)).toHaveCount(0);
    await page.getByTitle("選択を解除").click();
    await selectionBox(page, "e-1").check();
    await expect(page.getByTitle("ナンバーで昇順に並び替え")).toBeVisible();
  });

  test("候補列の中へドラッグしても内部順は変わらない", async ({ page }) => {
    await restore(page, backup(fixtureItems(), []));
    await grouping(page, false);
    // 変更前は a-02 が a-10 の前へ入り、内部順が変わっていた。
    await row(page, "a-02").dragTo(row(page, "a-10"), {
      sourcePosition: { x: 4, y: 40 },
      targetPosition: { x: 4, y: 10 },
    });
    await expect(
      column(page, "candidate").locator("[data-shopping-drag-guide]"),
    ).toHaveCount(0);
    // 実行列へは内部順で入るため、入った順で内部順を確かめる。
    for (const id of ["a-02", "a-10"]) await selectionBox(page, id).check();
    await moveToExecute(page).click();
    await expect.poll(() => ids(page, "execute")).toEqual(["a-10", "a-02"]);
  });

  test("「番号で並べ替え」は内部順を書き換え、その順で複数の品目が実行列へ入る", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), []));
    await grouping(page, false);
    await blockFilter(page, "A").click();
    await numberSort(page).click();
    await expect(numberSort(page)).toHaveAttribute(
      "title",
      "番号を昇順で並べ替え",
    );
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["a-02", "a-05", "a-10"]);
    await numberSort(page).click();
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["a-10", "a-05", "a-02"]);
    for (const id of ["a-02", "a-05", "a-10"])
      await selectionBox(page, id).check();
    await moveToExecute(page).click();
    await expect
      .poll(() => ids(page, "execute"))
      .toEqual(["a-10", "a-05", "a-02"]);
  });
});

test.describe("10番 絞り込みの変更・解除で番号の並べ替えを解除する", () => {
  test("絞り込みを別のブロックへ切り替えると既定の順に戻り、ボタンも未選択に戻る", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await blockFilter(page, "A").click();
    await numberSort(page).click();
    await numberSort(page).click();
    await expect(numberSort(page)).toHaveAttribute(
      "title",
      "番号を降順で並べ替え",
    );
    await blockFilter(page, "A").click();
    await blockFilter(page, "B").click();
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["b-01", "b-02", "b-03"]);
    await expect(numberSort(page)).toHaveAttribute("title", "番号で並べ替え");
  });

  test("「すべて解除」で既定のブロック → 番号の順に戻る", async ({ page }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await blockFilter(page, "A").click();
    await numberSort(page).click();
    await candidateSurface(page)
      .getByRole("button", { name: "すべて解除", exact: true })
      .click();
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["a-02", "a-05", "a-10", "b-01", "b-02", "b-03"]);
    await blockFilter(page, "B").click();
    await expect(numberSort(page)).toHaveAttribute("title", "番号で並べ替え");
  });

  // 監査 8番（2026-12-26）：絞り込んだブロックの候補が無くなると、絞り込みは自動で外れる。
  // このとき、並べ替えが残っていて、候補へ戻した品目が、既定の順に並ばなかった。
  test("絞り込みが自動で外れたときも、既定のブロック → 番号の順に戻る", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await blockFilter(page, "A").click();
    await numberSort(page).click();
    await numberSort(page).click();
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["a-10", "a-05", "a-02"]);
    for (const id of ["a-02", "a-05", "a-10"])
      await selectionBox(page, id).check();
    await moveToExecute(page).click();
    // ブロック A の候補が無くなり、絞り込みが外れる。
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["b-01", "b-02", "b-03"]);
    for (const id of ["a-02", "a-05", "a-10"])
      await selectionBox(page, id).check();
    await page
      .getByRole("button", { name: /^選択したアイテムを実行列から戻す /u })
      .click();
    await expect
      .poll(() => ids(page, "candidate"))
      .toEqual(["a-02", "a-05", "a-10", "b-01", "b-02", "b-03"]);
    await blockFilter(page, "B").click();
    await expect(numberSort(page)).toHaveAttribute("title", "番号で並べ替え");
  });
});

test.describe("14番 絞り込みの変更・解除で候補の選択を解除する", () => {
  test("絞り込みを変えると候補の選択だけが外れ、絞り込みを外しても戻らない", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await selectionBox(page, "a-02").check();
    await selectionBox(page, "e-1").check();
    await blockFilter(page, "B").click();
    await expect(row(page, "a-02")).toHaveCount(0);
    await expect(selectionBox(page, "e-1")).toBeChecked();
    await blockFilter(page, "B").click();
    await expect(selectionBox(page, "a-02")).not.toBeChecked();
    await expect(selectionBox(page, "e-1")).toBeChecked();
  });

  test("「すべて解除」でも候補の選択が外れ、移動ボタンは見えている選択だけを数える", async ({
    page,
  }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await selectionBox(page, "b-01").check();
    await blockFilter(page, "A").click();
    await expect(moveToExecute(page)).toHaveCount(0);
    await selectionBox(page, "a-05").check();
    await expect(moveToExecute(page)).toHaveText(/\(1件\)$/u);
    await candidateSurface(page)
      .getByRole("button", { name: "すべて解除", exact: true })
      .click();
    await expect(selectionBox(page, "a-05")).not.toBeChecked();
    await expect(selectionBox(page, "b-01")).not.toBeChecked();
    await expect(moveToExecute(page)).toHaveCount(0);
  });
});
test.describe("14番 削除した品目を選択から外す", () => {
  test("選択中の品目を削除すると選択のバーが残らない", async ({ page }) => {
    await restore(page, backup(fixtureItems(), ["e-1"]));
    await grouping(page, false);
    await selectionBox(page, "a-02").check();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
    await openCardMenu(page, "a-02", "削除");
    const dialog = page.getByRole("dialog", {
      name: "アイテムを削除",
      exact: true,
    });
    await dialog.getByRole("button", { name: "Yes", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(row(page, "a-02")).toHaveCount(0);
    await expect(page.getByTitle("選択を解除")).toHaveCount(0);
    await expect(moveToExecute(page)).toHaveCount(0);
  });
});
