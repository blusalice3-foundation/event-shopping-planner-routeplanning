import { expect, test, type Locator, type Page } from "@playwright/test";

// スマートフォンのカードで、長いタイトル・サークル名を「…」で短縮し、
// 押すと全文、もう一度押すと短縮へ戻すことを確かめる。
const eventName = "カード全文表示の確認";
const longTitle =
  "とても長いタイトルの新刊セット 全文表示の確認用テキスト その一 その二 その三 その四";
// 書体によって幅が変わるため、どの環境でも1行に収まらない長さにする。
const longCircle =
  "とても長い名前のサークル 全文表示の確認用テキスト その一 その二 その三 その四";
const shortTitle = "短い題";

const items = [
  {
    id: "long",
    eventDate: "1日目",
    block: "東A",
    number: "01a",
    circle: longCircle,
    title: longTitle,
    priorityLevel: "none",
    price: 500,
    quantity: 1,
    purchaseStatus: "None",
    remarks: "",
  },
  {
    id: "short",
    eventDate: "1日目",
    block: "東A",
    number: "02a",
    circle: "短い名",
    title: shortTitle,
    priorityLevel: "none",
    price: 500,
    quantity: 1,
    purchaseStatus: "None",
    remarks: "",
  },
];

const backup = (mode: "edit" | "execute") => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-04T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: { [eventName]: { "1日目": ["long", "short"] } },
    dayModes: { [eventName]: { "1日目": mode } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
});

async function restore(page: Page, mode: "edit" | "execute") {
  await page.goto("/");
  await page.locator("#loading-screen").waitFor({ state: "hidden" });
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "card-text-expand.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup(mode)), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: /復元/ }).last().click();
  await expect(dialog).toBeHidden();
}

const card = (page: Page, id: string) =>
  page.locator(`[data-item-id="${id}"]:not([data-space-group-key])`).first();

const box = async (locator: Locator) => {
  const value = await locator.boundingBox();
  if (!value) throw new Error("The text is not rendered");
  return value;
};

// 短縮中は1行で文字があふれ、全文表示では折り返してあふれない。
async function expectToggles(text: Locator, frame: Locator) {
  await expect(text).toHaveAttribute("aria-expanded", "false");
  const collapsed = await box(text);
  expect(
    await text.evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);

  await text.click();
  await expect(text).toHaveAttribute("aria-expanded", "true");
  const expanded = await box(text);
  expect(expanded.height).toBeGreaterThan(collapsed.height + 4);
  expect(
    await text.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  // 全文表示でもカードの幅からはみ出さない。
  const frameBox = await box(frame);
  expect(expanded.x).toBeGreaterThanOrEqual(frameBox.x - 0.5);
  expect(expanded.x + expanded.width).toBeLessThanOrEqual(
    frameBox.x + frameBox.width + 0.5,
  );

  await text.click();
  await expect(text).toHaveAttribute("aria-expanded", "false");
  const restored = await box(text);
  expect(Math.abs(restored.height - collapsed.height)).toBeLessThanOrEqual(1);
}

test.describe("smartphone card text expands and collapses on tap", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("execute card under a space header: title", async ({ page }) => {
    await restore(page, "execute");
    const target = card(page, "long");
    await expect(target).toBeVisible();
    await expectToggles(
      target.getByRole("button", { name: longTitle, exact: true }),
      target,
    );
  });

  test("standalone execute card: title and circle name", async ({ page }) => {
    await restore(page, "execute");
    await page.getByRole("button", { name: "スペース別", exact: true }).click();
    const target = card(page, "long");
    await expect(target).toBeVisible();
    await expect(target.getByText("東A-01a", { exact: true })).toBeVisible();
    await expectToggles(
      target.getByRole("button", { name: longTitle, exact: true }),
      target,
    );
    await expectToggles(
      target.getByRole("button", { name: longCircle, exact: true }),
      target,
    );
  });

  test("edit column card: title and circle name", async ({ page }) => {
    await restore(page, "edit");
    const target = card(page, "long");
    await expect(target).toBeVisible();
    await expectToggles(
      target.getByRole("button", { name: longTitle, exact: true }),
      target,
    );
    await expectToggles(
      target.getByRole("button", { name: longCircle, exact: true }),
      target,
    );
  });

  test("a title that fits is not a toggle", async ({ page }) => {
    await restore(page, "execute");
    const target = card(page, "short");
    await expect(target).toBeVisible();
    const text = target.getByText(shortTitle, { exact: true });
    await expect(text).toBeVisible();
    await expect(text).not.toHaveAttribute("role", "button");
    await expect(text).not.toHaveAttribute("aria-expanded", /.*/);
  });
});
