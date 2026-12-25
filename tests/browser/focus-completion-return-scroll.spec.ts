import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 集中モードの完了画面から実行モード・編集モードへ戻るとき、集中モードで最後に状態を変えた
// 品目を画面へ送る。
// 32行以上の一覧では、画面の外の行は DOM に無い（置き場所だけがある）ので、行を DOM から
// 探すだけでは届かない（調査報告書 2026-12-25 の 19番）。
const eventName = "完了画面から戻る";
const day = "1日目";
const itemCount = 40;

const items: ShoppingItem[] = Array.from({ length: itemCount }, (_, index) => ({
  id: `return-${index}`,
  eventDate: day,
  block: "A",
  number: `${String(index + 1).padStart(2, "0")}a`,
  circle: `サークル${index + 1}`,
  title: `新刊${index + 1}`,
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  // 最後の品目だけを未購入にしておき、集中モードの最後の訪問先で「全購入」を押す。
  purchaseStatus: index === itemCount - 1 ? "None" : "Purchased",
  remarks: "ユーザー登録 エラーが発生しました",
}));

const backup = {
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-25T00:00:00.000Z",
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
      name: "focus-completion-return.json",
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

async function finishFocusMode(page: Page) {
  await page.getByTitle("集中モード", { exact: true }).click();
  await expect(page.locator("#focus-mode-footer")).toBeVisible();
  const next = page.getByRole("button", { name: "次の訪問先へ移動" });
  const done = page.getByText("全ての訪問先を確認しました");
  for (let step = 0; step < itemCount - 1; step++) await next.click();
  // 最後の訪問先で、品目の状態を変える。戻った先で画面へ送るのは、この品目である。
  await expect(page.getByText(`サークル${itemCount}`).first()).toBeVisible();
  await page.getByRole("button", { name: "全購入", exact: true }).click();
  // 状態を変えた後に、自動で完了画面へ進むことがある。進まなければ「次へ」を押す。
  await expect(async () => {
    if (!(await done.isVisible())) await next.click({ timeout: 1_000 });
    await expect(done).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

for (const target of [
  { button: "🏃 実行モードへ", mode: "実行モード" },
  { button: "📝 編集モードへ", mode: "編集モード" },
]) {
  test(`完了画面の「${target.button}」で戻ると、40件の一覧でも最後の品目が画面に見える`, async ({
    page,
  }) => {
    await openEvent(page);
    await finishFocusMode(page);

    await page.getByRole("button", { name: target.button }).click();
    await expect(page.getByTitle(target.mode, { exact: true })).toHaveClass(
      /bg-blue-600/,
    );

    await expect(
      page.locator(`[data-item-id="return-${itemCount - 1}"]`),
    ).toBeInViewport();
  });
}
