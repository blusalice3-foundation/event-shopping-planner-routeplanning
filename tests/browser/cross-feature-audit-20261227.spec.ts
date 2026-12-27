import { expect, test, type Page } from "@playwright/test";

// 機能間の不整合・不具合 調査（2026-12-27）の再現テスト。
// docs/cross-feature-consistency-audit-report-20261227.md の番号を使う。
const eventName = "監査1227元イベント";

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
  eventDate: "1日目",
  circle: "サークル" + id,
  title: "新刊" + id,
  block,
  number,
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

const backup = () => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-27T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: {
      [eventName]: [item("a", "A", "01"), item("b", "B", "01")],
    },
    eventMetadata: {},
    executeModeItems: { [eventName]: { "1日目": ["a", "b"] } },
    dayModes: { [eventName]: { "1日目": "execute" } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
});

const backupFile = () => ({
  name: "audit-20261227.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(backup()), "utf8"),
});

const restoreDialog = (page: Page) =>
  page.getByRole("dialog", { name: "バックアップからイベントを復元" });

async function chooseBackup(page: Page) {
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles(backupFile());
  const dialog = restoreDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("復元するイベント").selectOption(eventName);
  return dialog;
}

/** 元のイベントを復元して開く（実行モード）。 */
async function openSourceEvent(page: Page) {
  await page.goto("/");
  const dialog = await chooseBackup(page);
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
}

const row = (page: Page, id: string) =>
  page.locator(
    `[data-item-id=${JSON.stringify(id)}]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
  );

/** 元のイベントで、状態の絞り込みを「後回し」にし、スペースを畳んで、一覧の画面へ出る。 */
async function leaveSourceEventFiltered(page: Page) {
  await openSourceEvent(page);
  await expect(row(page, "a")).toBeVisible();
  await page.getByRole("button", { name: "全て折りたたむ" }).click();
  await expect(page.getByRole("button", { name: "全て展開" })).toBeVisible();
  await page.getByRole("button", { name: "巡回順", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "後回し", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page
    .getByRole("button", { name: "イベント一覧画面へ", exact: true })
    .click();
}

// 7番：復元・新規リスト作成で別のイベントを開いたときに、前のイベントの状態の
// 絞り込み（「後回し」など）と、畳んだスペースを持ち越さない。
test.describe("監査 7番 別のイベントを開く経路で、前のイベントの表示の状態を解除する", () => {
  test("別名で復元して開いたイベントは、巡回順で、畳んでいない", async ({
    page,
  }) => {
    const copyName = "監査1227復元先";
    await leaveSourceEventFiltered(page);
    const dialog = await chooseBackup(page);
    await dialog.getByRole("radio", { name: /別名で復元/ }).check();
    await dialog
      .getByRole("textbox", { name: "復元後のイベント名", exact: true })
      .fill(copyName);
    await dialog
      .getByRole("button", { name: "別名で復元", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: copyName, exact: true }),
    ).toBeVisible();

    await expect(
      page.getByRole("button", { name: "巡回順", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "後回し", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "全て折りたたむ" }),
    ).toBeVisible();
    await expect(page.locator("[data-item-id]").first()).toBeVisible();
  });

  test("新規リスト作成で開いたイベントは、実行モードにしても巡回順のまま", async ({
    page,
  }) => {
    const newName = "監査1227新規";
    page.on("dialog", (dialog) => void dialog.accept());
    await leaveSourceEventFiltered(page);
    await page
      .getByRole("button", { name: "新規リスト作成", exact: true })
      .click();
    await page.getByLabel("即売会名", { exact: true }).fill(newName);
    await page
      .getByLabel("CSVファイルからインポート", { exact: true })
      .setInputFiles({
        name: "items.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          [
            "サークル名,参加日,ブロック,番号,タイトル,価格",
            "サークルC,1日目,C,01,新刊C,500",
          ].join("\n"),
          "utf8",
        ),
      });
    const review = page.getByRole("dialog", {
      name: "所属・配置の変更を確認",
      exact: true,
    });
    await expect(review).toBeVisible();
    await review
      .getByRole("button", { name: "確認して保存", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: newName, exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "実行モード", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "巡回順", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "後回し", exact: true }),
    ).toHaveCount(0);
  });
});
// 8番・4番で使うイベント。a（通常）と b（最優先）が実行列、c が候補列にある。
const mixedEventName = "監査1227混在";
const mixedBackupFile = (mode: "edit" | "execute") => ({
  name: "audit-20261227-mixed.json",
  mimeType: "application/json",
  buffer: Buffer.from(
    JSON.stringify({
      kind: "event-shopping-planner-backup",
      version: 1,
      exportedAt: "2026-12-27T00:00:00.000Z",
      eventSettings: { blockDetectionSettings: {} },
      data: {
        eventLists: {
          [mixedEventName]: [
            item("a", "A", "01"),
            { ...item("b", "B", "01"), priorityLevel: "highest" },
            item("c", "C", "01"),
          ],
        },
        eventMetadata: {},
        executeModeItems: { [mixedEventName]: { "1日目": ["b", "a"] } },
        dayModes: { [mixedEventName]: { "1日目": mode } },
        mapData: {},
        mapRotationSettings: {},
        mapViewportSettings: {},
        routeSettings: {},
        hallDefinitions: {},
        hallRouteSettings: {},
      },
    }),
    "utf8",
  ),
});

async function openMixedEvent(page: Page, mode: "edit" | "execute") {
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles(mixedBackupFile(mode));
  const dialog = restoreDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: mixedEventName, exact: true }),
  ).toBeVisible();
}

const column = (page: Page, name: "candidate" | "execute") =>
  page.locator(`[data-shopping-drag-column="${name}"]`);
const idsIn = (page: Page, name: "candidate" | "execute") =>
  column(page, name)
    .locator("[data-item-id]:not([data-space-group-key])")
    .evaluateAll((rows) =>
      rows.map((element) => (element as HTMLElement).dataset.itemId),
    );
const rejection = (page: Page) =>
  page.locator("[data-shopping-placement-rejection]");
const MIXED_REASON =
  "異なるホール・優先度のアイテムをまとめてドラッグできません";

// 8番（D3：案A）：実行列で選んだ、優先度の違うアイテムは、候補列へドラッグで
// 戻せる（「実行列から戻す」のボタンと同じ）。実行列の中へは、今までどおり断る。
test.describe("監査 8番 ホール・優先度が違う選択を、候補列へドラッグで戻す", () => {
  test.beforeEach(async ({ page }) => {
    await openMixedEvent(page, "edit");
    await expect.poll(() => idsIn(page, "execute")).toEqual(["b", "a"]);
    for (const id of ["a", "b"])
      await row(page, id).getByRole("checkbox").check();
  });

  test("候補列へ落とすと、2件とも戻り、保存される", async ({ page }) => {
    await row(page, "a").dragTo(row(page, "c"), {
      sourcePosition: { x: 4, y: 40 },
      targetPosition: { x: 4, y: 10 },
    });
    await expect.poll(() => idsIn(page, "execute")).toEqual([]);
    await expect
      .poll(async () => [...(await idsIn(page, "candidate"))].sort())
      .toEqual(["a", "b", "c"]);
    await expect(rejection(page)).toHaveCount(0);

    // 保存された結果（開き直しても、実行列は空）。
    await page.reload();
    await page.getByText(mixedEventName, { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: mixedEventName, exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => [...(await idsIn(page, "candidate"))].sort())
      .toEqual(["a", "b", "c"]);
    await expect.poll(() => idsIn(page, "execute")).toEqual([]);
  });

  test("実行列の中へ落とすと、今までどおり断り、並びは変わらない", async ({
    page,
  }) => {
    await row(page, "a").dragTo(row(page, "b"), {
      sourcePosition: { x: 4, y: 40 },
      targetPosition: { x: 4, y: 10 },
    });
    await expect(rejection(page)).toContainText(MIXED_REASON);
    await expect.poll(() => idsIn(page, "execute")).toEqual(["b", "a"]);
    await expect.poll(() => idsIn(page, "candidate")).toEqual(["c"]);
  });
});

// 4番（D2：案A）：実行モードでは、アイテムを選んでも「ナンバーで並び替え」を出さない。
// 編集モードの実行列の選択では、今までどおり出る。
test.describe("監査 4番 「ナンバーで並び替え」は、編集モードだけに出す", () => {
  test("実行モードでは、選んでも並び替えのボタンが無い", async ({ page }) => {
    await openMixedEvent(page, "execute");
    await expect(row(page, "a")).toBeVisible();
    await row(page, "a").getByRole("checkbox").check();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
    await expect(page.getByTitle(/^ナンバーで/)).toHaveCount(0);
  });
  test("編集モードの実行列の選択では、並び替えのボタンが出る", async ({
    page,
  }) => {
    await openMixedEvent(page, "edit");
    await row(page, "a").getByRole("checkbox").check();
    await expect(page.getByTitle("ナンバーで昇順に並び替え")).toBeVisible();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
  });
});
