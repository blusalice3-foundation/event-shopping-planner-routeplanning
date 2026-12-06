import { expect, test, type Locator, type Page } from "@playwright/test";

// Run unchanged in the desktop Chromium, Android Chromium and mobile WebKit projects.
test.use({ serviceWorkers: "block" });
test.describe.configure({ timeout: 90_000 });

const eventName = "マップ回転の即時反映確認";
const mapKey = "1日目マップ";

function createBackup() {
  const map = {
    maxRow: 12,
    maxCol: 12,
    cells: Array.from({ length: 144 }, (_, index) => ({
      row: Math.floor(index / 12) + 1,
      col: (index % 12) + 1,
      value: index === 13 ? 1 : null,
      backgroundColor: null,
      borders: { top: null, right: null, bottom: null, left: null },
    })),
    mergedCells: [],
    blocks: [
      {
        name: "A",
        startRow: 1,
        startCol: 1,
        endRow: 6,
        endCol: 6,
        numberCells: [{ row: 2, col: 2, value: 1 }],
      },
    ],
  };
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-01T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: {
        [eventName]: [
          {
            id: "rotation-item",
            eventDate: "1日目",
            circle: "ユーザー登録",
            title: "エラーが発生しました",
            block: "A",
            number: "01a",
            price: 500,
            quantity: 1,
            purchaseStatus: "None",
            remarks: "",
          },
        ],
      },
      eventMetadata: {},
      executeModeItems: { [eventName]: { "1日目": ["rotation-item"] } },
      dayModes: { [eventName]: { "1日目": "execute" } },
      mapData: { [eventName]: { [mapKey]: map } },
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
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "map-rotation-responsiveness.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(createBackup()), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
    exact: true,
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog
    .getByRole("button", { name: "置換して復元", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: `「${eventName}」の復元内容を確認`,
    exact: true,
  });
  await expect
    .poll(async () => (await review.isVisible()) || !(await dialog.isVisible()))
    .toBe(true);
  if (await review.isVisible())
    await review
      .getByRole("button", { name: "確認して保存", exact: true })
      .click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
}

async function visible(locator: Locator) {
  const count = await locator.count();
  for (let index = count - 1; index >= 0; index--)
    if (await locator.nth(index).isVisible()) return locator.nth(index);
  throw new Error("No visible element.");
}

async function openRotationControls(page: Page) {
  const compact = page
    .getByTestId("map-rotation-compact")
    .getByRole("button", { name: /^回転 / });
  if (await compact.first().isVisible()) await (await visible(compact)).click();
  else
    await (
      await visible(page.getByRole("button", { name: "回転操作を展開" }))
    ).click();
  return visible(page.getByRole("slider", { name: "マップの回転角度" }));
}

async function readSavedRotation(page: Page) {
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "JSONバックアップ保存", exact: true })
    .click();
  const download = await downloading;
  const stream = await download.createReadStream();
  if (!stream) throw new Error("JSON backup download stream is missing.");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const backup = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
    data: {
      mapRotationSettings: Record<
        string,
        Record<string, Record<string, number>>
      >;
    };
  };
  return backup.data.mapRotationSettings[eventName]?.[mapKey];
}

for (const scope of ["map", "focus"] as const) {
  test(`rotation input is shown at once and saved once per pause (${scope})`, async ({
    page,
  }) => {
    await restore(page);
    if (scope === "map")
      await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
    else {
      await page.getByTitle("集中モード", { exact: true }).click();
      await expect(page.locator("#focus-mode-footer")).toBeVisible();
      await page.getByTitle("マップを表示", { exact: true }).click();
    }
    const slider = await openRotationControls(page);
    await expect(slider).toHaveValue("0");

    // Rapid steps must accumulate from the shown angle instead of a pending save.
    const plus15 = await visible(
      page.getByTitle("+15° (時計回り)", { exact: true }),
    );
    for (let index = 0; index < 3; index++) await plus15.click();
    await expect(slider).toHaveValue("45", { timeout: 1000 });

    await slider.fill("200");
    await expect(slider).toHaveValue("200", { timeout: 1000 });

    // Smartphone focus mode hides the header until its chrome is revealed.
    const reveal = page.getByRole("button", {
      name: "画面要素をすべて表示",
      exact: true,
    });
    if (await reveal.isVisible()) await reveal.click();
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page
      .getByRole("button", { name: "イベント一覧画面へ", exact: true })
      .click();
    await expect(page.getByText(eventName, { exact: true })).toBeVisible();
    const screen = scope === "map" ? "mapTabAngle" : "focusModeAngle";
    const other = scope === "map" ? "focusModeAngle" : "mapTabAngle";
    await expect
      .poll(async () => (await readSavedRotation(page))?.[screen], {
        timeout: 15_000,
      })
      .toBe(200);
    expect((await readSavedRotation(page))?.[other]).toBe(0);
  });
}
