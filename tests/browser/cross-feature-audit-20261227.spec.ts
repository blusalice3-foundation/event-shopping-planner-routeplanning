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
