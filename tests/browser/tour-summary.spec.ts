import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import type { ShoppingItem } from "../../src/types/item";

// 巡回を始めるときのサマリー（実行モード・集中モードへ切り替えたときに出るダイアログ）。
// playwright.config.ts は、ほかの試験のために自動表示を OFF にしている。この試験では、
// アプリの初めの設定（ON）で確かめる。
test.use({ storageState: { cookies: [], origins: [] } });

const eventName = "巡回のサマリー";
const day = "1日目";

let nextId = 0;
const makeItem = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
  id: `summary-${nextId++}`,
  eventDate: day,
  block: "A",
  number: "01a",
  circle: "サークル",
  title: "新刊",
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "ユーザー登録 エラーが発生しました",
  ...overrides,
});

// A-01a：500円×2冊（千円札1枚）。B-10b：600円と300円（500円玉1枚と100円玉4枚）。
// C-03c：購入済み（残りに入らない）。D-04d：限数 1/3（残り2冊で600円。500円玉1枚と100円玉1枚）。
const items = [
  makeItem({ block: "A", number: "01a", price: 500, quantity: 2 }),
  makeItem({ block: "B", number: "10b", price: 600 }),
  makeItem({ block: "B", number: "10b", price: 300 }),
  makeItem({
    block: "C",
    number: "03c",
    price: 1000,
    purchaseStatus: "Purchased",
  }),
  makeItem({
    block: "D",
    number: "04d",
    price: 300,
    quantity: 3,
    purchaseStatus: "LimitedPurchase",
    limitedPurchasedQuantity: 1,
  }),
];

const backup = {
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-24T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: { [eventName]: { [day]: items.map((item) => item.id) } },
    dayModes: { [eventName]: { [day]: "edit" } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
};

async function openEvent(page: Page) {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "tour-summary.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup), "utf8"),
    });
  const restore = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await restore.getByRole("radio", { name: /同名で置換/ }).check();
  await restore.getByRole("button", { name: "置換して復元" }).click();
  await expect(restore).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
}

const summary = (page: Page) =>
  page.getByRole("dialog", { name: "巡回のサマリー", exact: true });
const modeButton = (page: Page, mode: "編集" | "実行" | "集中") =>
  page.getByTitle(`${mode}モード`, { exact: true });
const closeSummary = async (page: Page) => {
  await summary(page).getByRole("button", { name: "閉じる" }).click();
  await expect(summary(page)).toBeHidden();
};
const row = (page: Page, name: string) =>
  summary(page).locator(`[data-tour-summary-row="${name}"] dd`);
const cash = (page: Page, denomination: number) =>
  summary(page).locator(`[data-tour-summary-cash="${denomination}"]`);

test("モードを切り替えると出て、残りの冊数・スペース数・金額と枚数を表示する", async ({
  page,
}) => {
  await page.addInitScript({ content: axe.source });
  await openEvent(page);
  // 開いた直後（編集モード）は出ない。
  await expect(summary(page)).toBeHidden();

  await modeButton(page, "実行").click();
  await expect(summary(page)).toBeVisible();
  await expect(summary(page)).toContainText(`${day}・実行モード`);
  await expect(row(page, "quantity")).toHaveText("残り 6 冊 / 全 8 冊");
  await expect(row(page, "spaces")).toHaveText("残り 3 / 全 4");
  await expect(row(page, "cost")).toHaveText("¥2,500");
  await expect(row(page, "limited-remainder")).toHaveText("¥600");
  await expect(cash(page, 1000)).toHaveText("千円札1 枚");
  await expect(cash(page, 500)).toHaveText("500円玉2 枚");
  await expect(cash(page, 100)).toHaveText("100円玉5 枚");
  await expect(cash(page, 10000)).toHaveCount(0);
  // 開いたら、「閉じる」に focus がある。
  await expect(
    summary(page).getByRole("button", { name: "閉じる" }),
  ).toBeFocused();

  const violations = await page.evaluate(async () => {
    const api = (
      globalThis as typeof globalThis & {
        axe: {
          run(
            context: Element,
            options: { resultTypes: string[] },
          ): Promise<{ violations: { id: string; help: string }[] }>;
        };
      }
    ).axe;
    const result = await api.run(
      document.querySelector("[data-tour-summary]")!,
      { resultTypes: ["violations"] },
    );
    return result.violations.map(({ id, help }) => `${id}: ${help}`);
  });
  expect(violations).toEqual([]);

  await closeSummary(page);

  // 実行モードから集中モードへ切り替えても出る。Esc でも閉じられる。
  await modeButton(page, "集中").click();
  await expect(summary(page)).toContainText(`${day}・集中モード`);
  await page.keyboard.press("Escape");
  await expect(summary(page)).toBeHidden();
  await expect(page.locator("#focus-mode-footer")).toBeVisible();

  // 編集モードへ戻るときは出ない。
  await modeButton(page, "編集").click();
  await expect(modeButton(page, "編集")).toHaveClass(/bg-blue-600/);
  await expect(summary(page)).toBeHidden();
});

test("一時移動中にフッターから開いても、「一時移動中」の帯より前面に出る", async ({
  page,
}) => {
  await openEvent(page);
  await modeButton(page, "実行").click();
  await closeSummary(page);

  // 別のスペースへ一時移動する。画面の上に「一時移動中」の帯が出る。
  await page.getByRole("button", { name: "スペース一覧を開く" }).click();
  await page
    .getByRole("dialog", { name: "スペース一覧" })
    .getByRole("button")
    .filter({ hasText: "B-10b" })
    .click();
  await page.getByRole("button", { name: /一時移動して操作/ }).click();
  const makeCurrent = page.getByRole("button", { name: "現在地にする" });
  await expect(makeCurrent).toBeVisible();

  await page.getByRole("button", { name: /残りの合計/ }).click();
  await expect(summary(page)).toBeVisible();
  // 帯のボタンの位置で、いちばん前にあるのは、サマリーの側である（帯は押せない）。
  const covered = await makeCurrent.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const top = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return top?.closest("[data-tour-summary]") !== null;
  });
  expect(covered).toBe(true);
});

test("「今日中」で止めると自動では出ず、フッターの「残りの合計」から開ける", async ({
  page,
}) => {
  await openEvent(page);
  await modeButton(page, "実行").click();
  await summary(page)
    .getByRole("button", { name: "今日中、自動で表示しない" })
    .click();
  await expect(summary(page)).toBeHidden();

  await modeButton(page, "集中").click();
  await expect(page.locator("#focus-mode-footer")).toBeVisible();
  await expect(summary(page)).toBeHidden();

  // 集中モードのフッターから、手動で開く。
  await page
    .locator("#focus-mode-footer")
    .getByRole("button", { name: /残りの合計/ })
    .click();
  await expect(summary(page)).toContainText(
    "自動の表示は、日付が変わるまで止めています。",
  );
  await closeSummary(page);

  // 実行モードのフッターからも開ける。止めるのをやめると、また自動で出る。
  await modeButton(page, "実行").click();
  await expect(modeButton(page, "実行")).toHaveClass(/bg-blue-600/);
  await expect(summary(page)).toBeHidden();
  await page.getByRole("button", { name: /残りの合計/ }).click();
  await summary(page).getByRole("button", { name: "止めるのをやめる" }).click();
  await expect(
    summary(page).getByRole("group", { name: "しばらく自動で表示しない" }),
  ).toBeVisible();
  await closeSummary(page);

  await modeButton(page, "集中").click();
  await expect(summary(page)).toBeVisible();
});

test("表示設定で自動表示を OFF にでき、再読み込みの後も保たれる", async ({
  page,
}) => {
  await openEvent(page);
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTitle("表示項目の設定", { exact: true }).click();
  const toggle = page.getByRole("checkbox", {
    name: /巡回を始めるときにサマリーを表示する/,
  });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.getByRole("button", { name: "設定を閉じる" }).click();

  await modeButton(page, "実行").click();
  await expect(modeButton(page, "実行")).toHaveClass(/bg-blue-600/);
  await expect(summary(page)).toBeHidden();
  expect(
    await page.evaluate(() => localStorage.getItem("tourSummaryAutoShow")),
  ).toBe("false");

  await page.reload();
  await expect(page.locator("#loading-screen")).toBeHidden();
  expect(
    await page.evaluate(() => localStorage.getItem("tourSummaryAutoShow")),
  ).toBe("false");
});

test("表示設定で使う紙幣の上限を選べ、再読み込みの後も保たれる", async ({
  page,
}) => {
  await openEvent(page);
  const openSettings = async () => {
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByTitle("表示項目の設定", { exact: true }).click();
  };
  const largestBanknote = page.getByRole("combobox", {
    name: "サマリーで使う紙幣",
  });
  const note = summary(page).locator(
    '[data-tour-summary-note="largest-banknote"]',
  );

  await openSettings();
  await expect(largestBanknote).toHaveValue("10000");
  await largestBanknote.selectOption({ label: "千円札まで" });
  await page.getByRole("button", { name: "設定を閉じる" }).click();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("tourSummaryLargestBanknote"),
    ),
  ).toBe("1000");

  await modeButton(page, "実行").click();
  await expect(note).toHaveText("紙幣は、千円札までを使います。");
  // このデータには 5,000円以上のスペースが無いので、枚数は変わらない。
  await expect(cash(page, 1000)).toHaveText("千円札1 枚");
  await closeSummary(page);

  await page.reload();
  await expect(page.locator("#loading-screen")).toBeHidden();
  await openSettings();
  await expect(largestBanknote).toHaveValue("1000");
});

test("集中モードへ入り直すときは、再開の選択より先に出る", async ({ page }) => {
  await openEvent(page);
  await modeButton(page, "集中").click();
  await closeSummary(page);

  // 購入状態を変えて、再開の選択が出る状態にする。
  await page
    .locator(`[data-item-id="${items[0].id}"]`)
    .getByRole("button", { name: /Current status:/ })
    .click();

  await modeButton(page, "実行").click();
  await closeSummary(page);

  await modeButton(page, "集中").click();
  const resume = page.getByRole("dialog", {
    name: "集中モードを再開しますか？",
  });
  await expect(summary(page)).toBeVisible();
  await expect(resume).toHaveCount(0);

  await closeSummary(page);
  await expect(resume).toBeVisible();
});

test("スマートフォンの幅でも、画面の中に収まる", async ({ page }) => {
  // 中身が1画面に収まらない、低い画面で確かめる。
  const viewport = { width: 360, height: 440 };
  await page.setViewportSize(viewport);
  await openEvent(page);
  await modeButton(page, "実行").click();
  await expect(summary(page)).toBeVisible();

  const box = (await summary(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(
    await summary(page).evaluate(
      (element) => element.scrollHeight > element.clientHeight,
    ),
  ).toBe(true);
  // 中身が長くてスクロールになっても、「閉じる」と期間のボタンは、初めから全部見えている。
  await expect(
    summary(page).getByRole("button", { name: "閉じる" }),
  ).toBeInViewport({ ratio: 1 });
  for (const label of ["1時間", "3時間", "今日中"]) {
    const choice = summary(page).getByRole("button", {
      name: `${label}、自動で表示しない`,
    });
    await expect(choice).toBeInViewport({ ratio: 1 });
    // 文字が縦に折れていない（1行の高さに収まっている）。
    expect((await choice.boundingBox())!.height).toBeLessThanOrEqual(48);
  }
  // 横にはみ出して切れていない。
  expect(
    await summary(page).evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await closeSummary(page);
});
