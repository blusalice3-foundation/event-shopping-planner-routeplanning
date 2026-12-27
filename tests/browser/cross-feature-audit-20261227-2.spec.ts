import { expect, test, type Page } from "@playwright/test";

// 機能間の不整合・不具合 調査（2026-12-27・2回目）の再現テスト。
// docs/cross-feature-consistency-audit-report-20261227-2.md の番号を使う。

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
  priorityLevel: string;
};

const item = (
  id: string,
  block: string,
  number: string,
  purchaseStatus = "None",
): SeedItem => ({
  id,
  eventDate: "1日目",
  circle: "サークル" + id,
  title: "新刊" + id,
  block,
  number,
  price: 500,
  purchaseStatus,
  quantity: 1,
  remarks: "ユーザー登録",
  priorityLevel: "none",
});

const backupOf = (
  eventName: string,
  items: SeedItem[],
  mode: "edit" | "execute",
  extra: Record<string, unknown> = {},
) => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-27T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: {
      [eventName]: { "1日目": items.map((entry) => entry.id) },
    },
    dayModes: { [eventName]: { "1日目": mode } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
    ...extra,
  },
});

async function restore(page: Page, eventName: string, data: unknown) {
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "audit-20261227-2.json",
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

/** 保存されたアイテムの優先度（保存先が日ごとに分かれていても読めるよう、全部の行を見る）。 */
const savedPriorityOf = (page: Page, itemId: string) =>
  page.evaluate(async (id) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("EventShoppingPlannerDB");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const values = await new Promise<unknown[]>((resolve, reject) => {
        const request = database
          .transaction("eventLists", "readonly")
          .objectStore("eventLists")
          .getAll();
        request.onsuccess = () => resolve(request.result as unknown[]);
        request.onerror = () => reject(request.error);
      });
      const found: string[] = [];
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(walk);
          return;
        }
        if (value === null || typeof value !== "object") return;
        const record = value as Record<string, unknown>;
        if (record.id === id && typeof record.circle === "string")
          found.push(String(record.priorityLevel));
        Object.values(record).forEach(walk);
      };
      walk(values);
      return found;
    } finally {
      database.close();
    }
  }, itemId);

// 1番：スマートフォンの配置の訪問リストでも、⋮ から優先度を変えられる。
test.describe("監査 1番 スマートフォンの配置の訪問リストで、優先度のメニューが出る", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const eventName = "監査1227-2 訪問リスト";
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
  const hall = {
    id: "hall",
    name: "東館",
    vertices: [
      { row: 1, col: 1 },
      { row: 1, col: 5 },
      { row: 5, col: 5 },
      { row: 5, col: 1 },
    ],
  };

  test("⋮ を押すとメニューが出て、選んだ優先度が保存される", async ({
    page,
  }) => {
    await restore(
      page,
      eventName,
      backupOf(eventName, [item("1", "A", "1"), item("2", "A", "2")], "edit", {
        mapData: { [eventName]: { "1日目マップ": map } },
        hallDefinitions: { [eventName]: { "1日目マップ": [hall] } },
        hallRouteSettings: {
          [eventName]: {
            "1日目マップ": {
              hallOrder: ["hall"],
              hallVisitLists: [{ hallId: "hall", itemIds: ["1", "2"] }],
            },
          },
        },
      }),
    );
    await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByRole("button", { name: "訪問リスト", exact: true }).click();
    // スマートフォンの配置では、訪問リストは下からのシート（dialog）で出る。
    const sheet = page.getByRole("dialog", { name: /訪問先リスト/ });
    await expect(sheet).toBeVisible();

    const menuButton = sheet
      .locator("[data-drag-item]")
      .filter({ hasText: "サークル2" })
      .getByTitle("優先度を変更", { exact: true });
    const menu = sheet.locator("[data-visit-priority-menu]");

    // Escape は、メニューだけを閉じる（訪問リストは、開いたまま）。
    await menuButton.click();
    await expect(menu).toBeVisible();
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(sheet).toBeVisible();

    // メニューの外を押しても閉じる。
    await menuButton.click();
    await expect(menu).toBeVisible();
    await sheet
      .locator("[data-visit-priority-menu-backdrop]")
      .click({ position: { x: 8, y: 8 } });
    await expect(menu).toHaveCount(0);
    await expect(sheet).toBeVisible();

    await menuButton.click();
    await menu.getByRole("button", { name: "最優先", exact: true }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.locator('[data-app-toast="notice"]')).toHaveText(
      "優先度を保存しました。訪問リストの「キャンセル」「元に戻す」では戻りません。",
    );
    await expect(sheet.getByText("東館最優先")).toBeVisible();
    await expect.poll(() => savedPriorityOf(page, "2")).toEqual(["highest"]);
    expect(await savedPriorityOf(page, "1")).toEqual(["none"]);
  });
});

// 2番：最後のスペースで「後回しでフィルタ」を押すと、切り替えた後の一覧の最初の訪問先が
// 画面に出る。直す前は、一覧の最後の訪問先へ画面が送られ、「最も近い訪問先へ移動しました」
// と出ていた。
test.describe("監査 2番 状態の絞り込みを切り替えると、一覧の最初の訪問先から始まる", () => {
  const eventName = "監査1227-2 後回し";
  const SPACES = 14;
  const number = (index: number) => String(index).padStart(2, "0") + "a";
  const heading = (page: Page, index: number) =>
    page
      .locator('[data-space-navigation-anchor="heading"]')
      .filter({ hasText: `A-${number(index)}` });
  const NEAREST = "最も近い訪問先へ移動しました";

  test("「後回しでフィルタ」を押すと、後回しの最初のスペースが画面に出て、通知は出ない", async ({
    page,
  }) => {
    // 最後のスペースだけが未購入で、ほかの13スペースは「後回し」。
    const items = Array.from({ length: SPACES }, (_, offset) =>
      item(
        `s${offset + 1}`,
        "A",
        number(offset + 1),
        offset + 1 === SPACES ? "None" : "Postpone",
      ),
    );
    await restore(page, eventName, backupOf(eventName, items, "execute"));
    await expect(heading(page, 1)).toBeVisible();
    await expect(
      page.locator('[data-space-navigation-anchor="heading"]'),
    ).toHaveCount(SPACES);

    // 最後のスペースまで送って、そのアイテムを購入済にする。
    await heading(page, SPACES).scrollIntoViewIfNeeded();
    await expect(heading(page, 1)).not.toBeInViewport();
    await page
      .getByRole("button", { name: "全購入", exact: true })
      .last()
      .click();
    const filter = page.getByRole("button", {
      name: "後回しでフィルタ",
      exact: true,
    });
    await expect(filter).toBeVisible();
    await filter.click();

    await expect(
      page.getByRole("button", { name: "後回し", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('[data-space-navigation-anchor="heading"]'),
    ).toHaveCount(SPACES - 1);
    // 切り替えた後の一覧の最初の訪問先が、画面に出る。
    const first = page
      .locator('[data-space-navigation-anchor="heading"]')
      .first();
    await expect(first).toBeInViewport();
    await expect(page.getByText(NEAREST)).toHaveCount(0);
    // 落ち着いた後も、最初の訪問先のまま（後から最後へ送られない）。
    await page.waitForTimeout(800);
    await expect(first).toBeInViewport();
    await expect(page.getByText(NEAREST)).toHaveCount(0);
  });
});

// 6番：優先度の付いた候補のアイテムを、ボタンで実行列へ移すと、出来た優先グループは、
// 同じホールの通常のグループの直前に入る（「最優先」は、「優先」のグループがあれば、
// その直前）。直す前は、ホール順の最後に入り、「最優先」が巡回の最後になっていた。
test.describe("監査 6番 ボタンで実行列へ移して出来た優先グループの位置", () => {
  const eventName = "監査1227-2 優先グループ";
  const MAP = "1日目マップ";
  const block = (name: string, startCol: number, numbers: number) => ({
    name,
    startRow: 1,
    startCol,
    endRow: 6,
    endCol: startCol + 4,
    numberCells: Array.from({ length: numbers }, (_, index) => ({
      row: 2 + index,
      col: startCol + 1,
      value: index + 1,
    })),
  });
  const hall = (id: string, name: string, startCol: number) => ({
    id,
    name,
    vertices: [
      { row: 1, col: startCol },
      { row: 1, col: startCol + 4 },
      { row: 6, col: startCol + 4 },
      { row: 6, col: startCol },
    ],
  });
  const seeded = (
    id: string,
    blockName: string,
    number: string,
    priorityLevel = "none",
  ) => ({ ...item(id, blockName, number), priorityLevel });
  const executeIds = (page: Page) =>
    page
      .locator(
        '[data-shopping-drag-column="execute"] [data-item-id]:not([data-space-group-key]):not(.esp-shopping-touch-clone)',
      )
      .evaluateAll((rows) =>
        rows.map((row) => (row as HTMLElement).dataset.itemId),
      );
  const moveByButton = async (page: Page, id: string) => {
    await page
      .locator(
        `[data-shopping-drag-column="candidate"] [data-item-id="${id}"]:not([data-space-group-key])`,
      )
      .getByRole("checkbox")
      .check();
    await page
      .getByRole("button", { name: /^選択したアイテムを実行列に移動 /u })
      .click();
  };

  test("「最優先」「優先」のどちらも、同じホールの通常のグループより先に回る位置へ入る", async ({
    page,
  }) => {
    const items = [
      seeded("e1", "A", "1"),
      seeded("e2", "A", "2"),
      seeded("e3", "A", "3"),
      seeded("w1", "B", "1"),
      // 候補列にある、優先度の付いたアイテム。
      seeded("eh", "A", "4", "highest"),
      seeded("wp", "B", "2", "priority"),
      seeded("wh", "B", "3", "highest"),
    ];
    await restore(
      page,
      eventName,
      backupOf(eventName, items, "edit", {
        executeModeItems: {
          [eventName]: { "1日目": ["e1", "e2", "e3", "w1"] },
        },
        mapData: {
          [eventName]: {
            [MAP]: {
              cells: [],
              mergedCells: [],
              maxRow: 7,
              maxCol: 12,
              blocks: [block("A", 1, 4), block("B", 7, 3)],
            },
          },
        },
        hallDefinitions: {
          [eventName]: {
            [MAP]: [hall("east", "東館", 1), hall("west", "西館", 7)],
          },
        },
        hallRouteSettings: {
          [eventName]: {
            [MAP]: {
              hallOrder: ["east", "west"],
              hallVisitLists: [
                { hallId: "east", itemIds: ["e1", "e2", "e3"] },
                { hallId: "west", itemIds: ["w1"] },
              ],
            },
          },
        },
      }),
    );
    await expect.poll(() => executeIds(page)).toEqual(["e1", "e2", "e3", "w1"]);

    // 東館の「最優先」：東館の通常のグループの直前（巡回の最初）。
    await moveByButton(page, "eh");
    await expect
      .poll(() => executeIds(page))
      .toEqual(["eh", "e1", "e2", "e3", "w1"]);

    // 西館の「優先」：西館の通常のグループの直前。
    await moveByButton(page, "wp");
    await expect
      .poll(() => executeIds(page))
      .toEqual(["eh", "e1", "e2", "e3", "wp", "w1"]);

    // 西館の「最優先」：西館の「優先」のグループの直前。
    await moveByButton(page, "wh");
    await expect
      .poll(() => executeIds(page))
      .toEqual(["eh", "e1", "e2", "e3", "wh", "wp", "w1"]);

    // 保存されている：開き直しても、同じ順。
    await expect(page.getByText("保存済み", { exact: false })).toBeVisible();
    await page.reload();
    await page
      .locator("li[data-menu-owner]")
      .getByText(eventName, { exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: eventName, exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => executeIds(page))
      .toEqual(["eh", "e1", "e2", "e3", "wh", "wp", "w1"]);
  });
});
