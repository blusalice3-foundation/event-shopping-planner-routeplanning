import { expect, test, type Page } from "@playwright/test";

// 機能間の不整合・不具合 調査（2026-12-01）段階2 の再現テスト。
const eventName = "段階2検証";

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

const item = (id: string, eventDate = "1日目", number = id): SeedItem => ({
  id,
  eventDate,
  circle: "サークル" + id,
  title: "新刊" + id,
  block: "A",
  number,
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

const backup = (
  items: SeedItem[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> => {
  const days = [...new Set(items.map((value) => value.eventDate))];
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-01T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [eventName]: items },
      eventMetadata: {},
      executeModeItems: {
        [eventName]: Object.fromEntries(
          days.map((day) => [
            day,
            items
              .filter((value) => value.eventDate === day)
              .map((value) => value.id),
          ]),
        ),
      },
      dayModes: {
        [eventName]: Object.fromEntries(days.map((day) => [day, "edit"])),
      },
      mapData: {},
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {},
      hallRouteSettings: {},
      ...extra,
    },
  };
};

async function restore(page: Page, data: unknown) {
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "stage2.json",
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

const dayTab = (page: Page, day: string) =>
  page.getByRole("button", { name: new RegExp(`^${day}`) });

async function openCardMenu(page: Page, id: string, action: string) {
  const card = page
    .locator(`[data-item-id="${id}"]`)
    .first()
    .locator(":scope > div.rounded-lg")
    .first();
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

async function deleteCard(page: Page, id: string) {
  await openCardMenu(page, id, "削除");
  const dialog = page.getByRole("dialog", {
    name: "アイテムを削除",
    exact: true,
  });
  await dialog.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe("8番 表示中の日が無くなったら残っている日へ移る", () => {
  test("表示中の日の最後の1品目を削除すると先頭の日へ移る", async ({
    page,
  }) => {
    await restore(page, backup([item("1"), item("2", "2日目")]));
    await dayTab(page, "2日目").click();
    await expect(dayTab(page, "2日目")).toHaveAttribute("aria-pressed", "true");
    await deleteCard(page, "2");
    await expect(dayTab(page, "2日目")).toHaveCount(0);
    await expect(dayTab(page, "1日目")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-item-id="1"]').first()).toBeVisible();
    await expect(page.getByTitle("編集モード", { exact: true })).toBeVisible();
  });

  test("編集で参加日を変えて元の日が無くなると、編集した品目の新しい日へ移る", async ({
    page,
  }) => {
    await restore(
      page,
      backup([item("1"), item("2", "2日目"), item("3", "3日目")]),
    );
    await dayTab(page, "3日目").click();
    await expect(dayTab(page, "3日目")).toHaveAttribute("aria-pressed", "true");
    await openCardMenu(page, "3", "編集");
    const editor = page.getByRole("dialog", { name: "アイテム編集" });
    await editor
      .getByRole("textbox", { name: "参加日", exact: true })
      .fill("2日目");
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    const review = page.getByRole("dialog", {
      name: "所属・配置の変更を確認",
      exact: true,
    });
    await review
      .getByRole("button", { name: "確認して保存", exact: true })
      .click();
    await expect(review).toBeHidden();
    await expect(editor).toBeHidden();
    await expect(dayTab(page, "3日目")).toHaveCount(0);
    await expect(dayTab(page, "2日目")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-item-id="3"]').first()).toBeVisible();
    await expect(page.locator('[data-item-id="2"]').first()).toBeVisible();
  });

  test("イベントの品目が0件になると追加画面へ移る", async ({ page }) => {
    await restore(page, backup([item("1")]));
    await deleteCard(page, "1");
    await expect(
      page.getByRole("heading", {
        name: `「${eventName}」にアイテムを追加`,
        exact: true,
      }),
    ).toBeVisible();
  });
});

const mapOnFirstDay = () => {
  const map = {
    cells: [],
    mergedCells: [],
    maxRow: 6,
    maxCol: 6,
    blocks: [
      {
        name: "A",
        startRow: 1,
        startCol: 1,
        endRow: 5,
        endCol: 5,
        numberCells: [
          { row: 2, col: 2, value: 1 },
          { row: 3, col: 2, value: 2 },
        ],
      },
    ],
  };
  return backup([item("1"), item("2"), item("3", "2日目")], {
    mapData: { [eventName]: { "1日目マップ": map } },
  });
};

test("7番 マップ表示のままマップの無い日へ移ってもモードの3ボタンが出る", async ({
  page,
}) => {
  await restore(page, mapOnFirstDay());
  await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await expect(page.locator("canvas").first()).toBeVisible();
  await expect(page.getByTitle("編集モード", { exact: true })).toHaveCount(0);

  await dayTab(page, "2日目").click();
  await expect(page.locator('[data-item-id="3"]').first()).toBeVisible();
  for (const title of ["編集モード", "実行モード", "集中モード"])
    await expect(page.getByTitle(title, { exact: true })).toBeVisible();
  await page.getByTitle("実行モード", { exact: true }).click();
  await expect(page.getByTitle("実行モード", { exact: true })).toHaveClass(
    /bg-blue-600/,
  );

  // マップのある日へ戻れば、持ち越したマップ表示の状態で再びマップが出る。
  await dayTab(page, "1日目").click();
  await expect(page.locator("canvas").first()).toBeVisible();
  await expect(page.getByTitle("編集モード", { exact: true })).toHaveCount(0);
});

async function longPressPopupRow(page: Page, circle: string, action: string) {
  const popup = page.getByRole("dialog", {
    name: "A-1のアイテム一覧",
    exact: true,
  });
  const row = popup
    .getByText(circle, { exact: true })
    .locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]');
  await row.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  const button = page.getByRole("button", { name: action, exact: true });
  await expect(button).toBeVisible();
  await row.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await button.click();
}

async function openCellPopup(page: Page) {
  const source = mapOnFirstDay() as {
    data: { eventLists: Record<string, SeedItem[]> };
  };
  source.data.eventLists[eventName].push(item("4", "1日目", "1b"));
  await restore(page, source);
  await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await page.locator("canvas").click({ position: { x: 42, y: 42 } });
  const popup = page.getByRole("dialog", {
    name: "A-1のアイテム一覧",
    exact: true,
  });
  await expect(popup).toBeVisible();
  await expect(popup.getByText("サークル1", { exact: true })).toBeVisible();
  await expect(popup.getByText("サークル4", { exact: true })).toBeVisible();
  return popup;
}

test("13番 セルポップアップ内の編集が、開いたままの一覧に反映される", async ({
  page,
}) => {
  const popup = await openCellPopup(page);
  await longPressPopupRow(page, "サークル1", "✏️ 編集");
  const editor = page.getByRole("dialog", { name: "アイテム編集" });
  await editor
    .getByRole("textbox", { name: "タイトル", exact: true })
    .fill("更新後のタイトル");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(popup.getByText("更新後のタイトル")).toBeVisible();
  await expect(popup.getByText("新刊1", { exact: true })).toHaveCount(0);
});

for (const viewport of [
  { name: "PC", width: 1280, height: 720 },
  { name: "スマートフォン", width: 375, height: 812 },
]) {
  test(`13番 削除確認がセルポップアップより前面に出て、削除が一覧に反映される（${viewport.name}）`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    const popup = await openCellPopup(page);
    await longPressPopupRow(page, "サークル4", "🗑️ 削除");
    const deletion = page.getByRole("dialog", {
      name: "アイテムを削除",
      exact: true,
    });
    await expect(deletion).toBeVisible();
    const yes = deletion.getByRole("button", { name: "Yes", exact: true });
    for (const target of [
      deletion.getByRole("heading", { name: "アイテムを削除" }),
      yes,
    ]) {
      const box = (await target.boundingBox())!;
      const topmostInsideDialog = await page.evaluate(
        ({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return !!hit?.closest('[aria-labelledby="delete-modal-title"]');
        },
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
      expect(topmostInsideDialog).toBe(true);
    }
    await yes.click();
    await expect(deletion).toBeHidden();
    // 確認の操作はポップアップの枠の外を押すことになるため、既存の規則で
    // ポップアップが閉じる場合がある。開いていれば一覧から消えていること、
    // 開き直しても削除した品目が無いことを確かめる。
    await expect(popup.getByText("サークル4", { exact: true })).toHaveCount(0);
    if (!(await popup.isVisible()))
      await page.locator("canvas").click({ position: { x: 42, y: 42 } });
    await expect(popup).toBeVisible();
    await expect(popup.getByText("サークル1", { exact: true })).toBeVisible();
    await expect(popup.getByText("サークル4", { exact: true })).toHaveCount(0);
  });
}

// 11番・12番：2つのホールを定義したマップ（A ブロック＝Aホール、B ブロック＝Bホール）。
const hallMapBackup = (items: SeedItem[], raw: string[]) => {
  const source = backup(items) as {
    data: Record<string, unknown>;
  };
  const mapKey = "1日目マップ";
  return {
    ...source,
    data: {
      ...source.data,
      executeModeItems: { [eventName]: { "1日目": raw } },
      mapData: {
        [eventName]: {
          [mapKey]: {
            maxRow: 8,
            maxCol: 12,
            cells: [],
            mergedCells: [],
            blocks: [
              {
                name: "A",
                startRow: 1,
                startCol: 1,
                endRow: 6,
                endCol: 5,
                numberCells: [
                  { row: 2, col: 2, value: 1 },
                  { row: 3, col: 2, value: 2 },
                  { row: 4, col: 2, value: 3 },
                ],
              },
              {
                name: "B",
                startRow: 1,
                startCol: 7,
                endRow: 6,
                endCol: 11,
                numberCells: [
                  { row: 2, col: 8, value: 1 },
                  { row: 3, col: 8, value: 2 },
                ],
              },
            ],
          },
        },
      },
      hallDefinitions: {
        [eventName]: {
          [mapKey]: [
            {
              id: "hall-a",
              name: "Aホール",
              blockNames: ["A"],
              vertices: [
                { row: 1, col: 1 },
                { row: 1, col: 5 },
                { row: 6, col: 5 },
                { row: 6, col: 1 },
              ],
            },
            {
              id: "hall-b",
              name: "Bホール",
              blockNames: ["B"],
              vertices: [
                { row: 1, col: 7 },
                { row: 1, col: 11 },
                { row: 6, col: 11 },
                { row: 6, col: 7 },
              ],
            },
          ],
        },
      },
    },
  };
};
const hallItem = (id: string, block: string, number: string): SeedItem => ({
  ...item(id, "1日目", number),
  circle: id,
  block,
});

test("11番 訪問リストの区間反転は複数スペースの範囲をスペース単位で反転し、元に戻せる", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await restore(
    page,
    hallMapBackup(
      [
        hallItem("a1", "A", "01a"),
        hallItem("a1-2", "A", "01a2"),
        hallItem("b1", "A", "02a"),
        hallItem("c1", "A", "03a"),
        hallItem("hall-b", "B", "01a"),
      ],
      ["a1", "a1-2", "b1", "c1", "hall-b"],
    ),
  );
  await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  const openPanel = page.getByRole("button", {
    name: "訪問リスト",
    exact: true,
  });
  await expect(openPanel).toBeVisible();
  await openPanel.click();
  const rows = page.locator("[data-drag-item]");
  const order = () =>
    rows.evaluateAll((elements) =>
      elements.map(
        (element) =>
          ["a1-2", "a1", "b1", "c1", "hall-b"].find((id) =>
            element.textContent?.includes(id),
          ) ?? "",
      ),
    );
  await expect.poll(order).toEqual(["a1", "a1-2", "b1", "c1", "hall-b"]);

  await page.getByRole("button", { name: "範囲選択", exact: true }).click();
  await rows.filter({ hasText: "a1-2" }).click();
  await rows.filter({ hasText: "b1" }).click();
  await page.getByRole("button", { name: "区間反転", exact: true }).click();
  await expect.poll(order).toEqual(["b1", "a1", "a1-2", "c1", "hall-b"]);
  await expect(
    page.getByRole("button", { name: "区間反転", exact: true }),
  ).toHaveCount(0);

  await page.getByTitle("元に戻す (Ctrl+Z)", { exact: true }).click();
  await expect.poll(order).toEqual(["a1", "a1-2", "b1", "c1", "hall-b"]);
});

// 監査 10番（2026-12-26）：訪問リストを開いたままリスト表示へ切り替えると、パネルが残り、
// マップへ戻って「キャンセル」を押すと、その間に一覧で行った並べ替えが元へ戻っていた。
test("訪問リストを開いたままリスト表示へ切り替えると、訪問リストを閉じる", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await restore(
    page,
    hallMapBackup(
      [
        hallItem("a1", "A", "01a"),
        hallItem("b1", "A", "02a"),
        hallItem("c1", "A", "03a"),
      ],
      ["a1", "b1", "c1"],
    ),
  );
  const panel = page.getByRole("complementary", { name: "訪問先リスト" });
  const toMap = page.getByTitle("マップ表示に切り替え", { exact: true });
  const toList = page.getByTitle("リスト表示に切り替え", { exact: true });
  const openPanel = async () => {
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByRole("button", { name: "訪問リスト", exact: true }).click();
    await expect(panel).toBeVisible();
  };

  // 並べ替えていないとき：確認なしで閉じ、マップへ戻っても出ない。
  await toMap.click();
  await openPanel();
  await toList.click();
  await expect(toMap).toBeVisible();
  await expect(panel).toBeHidden();
  await toMap.click();
  await expect(toList).toBeVisible();
  await expect(panel).toBeHidden();

  // 並べ替えたとき：タブの切り替えと同じ確認が出て、答えるまで切り替わらない。
  await openPanel();
  const rows = page.locator("[data-drag-item]");
  await page.getByRole("button", { name: "範囲選択", exact: true }).click();
  await rows.filter({ hasText: "a1" }).click();
  await rows.filter({ hasText: "b1" }).click();
  await page.getByRole("button", { name: "区間反転", exact: true }).click();
  await toList.click();
  const confirm = page.getByRole("dialog", { name: "変更を保存しますか？" });
  await expect(confirm).toBeVisible();
  await expect(toList).toBeVisible();
  await confirm.getByRole("button", { name: "保存して確定" }).click();
  await expect(confirm).toBeHidden();
  await expect(toMap).toBeVisible();
  await expect(panel).toBeHidden();
  await expect
    .poll(() =>
      page
        .locator(
          '[data-shopping-drag-column="execute"] [data-item-id]:not([data-space-group-key])',
        )
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("data-item-id")),
        ),
    )
    .toEqual(["b1", "a1", "c1"]);
});

test.describe("12番 スマート挿入（プレビュー方式）", () => {
  const listEndNotice =
    "ホール順の規則により、追加対象と同じホール・優先度の末尾へ追加しました。";

  async function openPreview(page: Page) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(
      page,
      hallMapBackup(
        [
          hallItem("a1", "A", "01a"),
          hallItem("hall-b", "B", "01a"),
          hallItem("b1", "A", "02a"),
          hallItem("new-a", "A", "03a"),
        ],
        ["a1", "b1", "hall-b"],
      ),
    );
    await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
    const smart = page.getByTitle(/^スマート挿入:/);
    if ((await smart.getAttribute("title"))?.includes("無効"))
      await smart.click();
    if (!(await smart.getAttribute("title"))?.includes("プレビュー")) {
      await smart.hover();
      await page.mouse.down();
      await page.waitForTimeout(650);
      await page.mouse.up();
    }
    await expect(smart).toHaveAttribute("title", /有効.*プレビュー/);
    await page
      .locator("canvas")
      .first()
      .click({ position: { x: 42, y: 98 } });
    const popup = page.getByRole("dialog", { name: /A-.*のアイテム一覧/ });
    await expect(popup).toBeVisible();
    await popup.getByText("new-a", { exact: true }).first().click();
    const dialog = page.getByRole("dialog", {
      name: "追加位置を選択",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  async function executeOrder(page: Page) {
    const list = page.getByTitle("リスト表示に切り替え", { exact: true });
    if (await list.isVisible()) await list.click();
    const grouping = page
      .getByRole("button", { name: "スペース別", exact: true })
      .first();
    if ((await grouping.getAttribute("class"))?.includes("bg-blue-600"))
      await grouping.click();
    return page
      .locator(
        '[data-shopping-drag-column="execute"] [data-item-id]:not([data-space-group-key])',
      )
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-item-id")),
      );
  }

  test("実行列の最後が別のホールでも「リスト末尾に追加」が成立し、入った位置を知らせる", async ({
    page,
  }) => {
    const dialog = await openPreview(page);
    await dialog
      .getByRole("button", { name: "リスト末尾に追加", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("status").filter({ hasText: listEndNotice }),
    ).toBeVisible();
    await expect
      .poll(() => executeOrder(page))
      .toEqual(["a1", "b1", "new-a", "hall-b"]);
  });

  test("ホールの異なる位置への挿入は理由を表示し、ダイアログを残す", async ({
    page,
  }) => {
    const dialog = await openPreview(page);
    await dialog
      .getByRole("button", { name: "挿入位置 D を選択", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "選択した位置は追加対象とホールまたは優先度が異なります。別の挿入位置を選んでください。",
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "キャンセル", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => executeOrder(page)).toEqual(["a1", "b1", "hall-b"]);
  });
});
