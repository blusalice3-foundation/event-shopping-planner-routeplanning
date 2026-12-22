import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// スマート挿入の「マップ」方式：追加する品目と同じホール・優先度の先頭の番号を押したときだけ、
// 前か後かを聞く（先頭の訪問先より前へ入れるため）。ほかの番号は、押すとすぐ後へ入る。
const eventName = "地図の先頭の前への追加の検証";
const day = "1日目";
const mapKey = `${day}マップ`;
const initialRaw = ["a1", "b1", "hall-b"];
const makeItem = (
  id: string,
  block: string,
  number: string,
  priorityLevel: ShoppingItem["priorityLevel"] = "none",
): ShoppingItem => ({
  id,
  eventDate: day,
  block,
  number,
  circle: id,
  title: `保持する本 ${id}`,
  priorityLevel,
  price: 500,
  quantity: 2,
  purchaseStatus: "None",
  remarks: "ユーザー登録 エラーが発生しました",
});

// 地図の1マスは28px。番号は、マスの真ん中に描かれる。
const cell = (row: number, col: number) => ({
  x: (col - 0.5) * 28,
  y: (row - 0.5) * 28,
});
const firstMarker = cell(2, 2); // a1（A-01a）
const secondMarker = cell(3, 2); // b1（A-02a）
const pendingCell = cell(4, 2); // new-a（A-03a）

function backup(firstPriority: ShoppingItem["priorityLevel"]) {
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-22T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: {
        [eventName]: [
          makeItem("a1", "A", "01a", firstPriority),
          makeItem("b1", "A", "02a"),
          makeItem("hall-b", "B", "01a"),
          makeItem("new-a", "A", "03a"),
        ],
      },
      eventMetadata: {},
      executeModeItems: { [eventName]: { [day]: initialRaw } },
      dayModes: { [eventName]: { [day]: "edit" } },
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
                numberCells: [{ row: 2, col: 8, value: 1 }],
              },
            ],
          },
        },
      },
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {},
      hallRouteSettings: {},
    },
  };
}

async function savedExecuteIds(page: Page) {
  return page.evaluate(
    async ({ eventName, day }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("EventShoppingPlannerDB");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<string[]>((resolve, reject) => {
          const store = db
            .transaction("executeModeItems")
            .objectStore("executeModeItems");
          const request = store.get("data");
          request.onsuccess = () => {
            if (request.result?.kind === "event-shopping-planner-day-records") {
              const record = store.get(
                "__esp_internal__:day-record:v1:" +
                  JSON.stringify([eventName, [day]]),
              );
              record.onsuccess = () => resolve(record.result?.value ?? []);
              record.onerror = () => reject(record.error);
            } else resolve(request.result?.[eventName]?.[day] ?? []);
          };
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    },
    { eventName, day },
  );
}

async function startMapSelection(
  page: Page,
  firstPriority: ShoppingItem["priorityLevel"],
  phone = false,
) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "map-insert-first-visit.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup(firstPriority)), "utf8"),
    });
  const restoreDialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await restoreDialog.getByRole("radio", { name: /同名で置換/ }).check();
  await restoreDialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(restoreDialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
  await expect.poll(() => savedExecuteIds(page)).toEqual(initialRaw);
  if (phone) {
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByTitle("表示項目の設定", { exact: true }).click();
    await page
      .getByTitle("スマートフォンモードに切替", { exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator("div.fixed.inset-0.z-40")
      .first()
      .click({ position: { x: 2, y: 100 } });
  }

  await page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  const map = page.locator("[data-route-pending]");
  await expect(map).toHaveAttribute("data-route-item-count", "3");
  await expect(map).toHaveAttribute("data-route-pending", "false");
  const smart = page.getByTitle(/^スマート挿入:/);
  if ((await smart.getAttribute("title"))?.includes("無効"))
    await smart.click();
  if ((await smart.getAttribute("title"))?.includes("プレビュー")) {
    await smart.hover();
    await page.mouse.down();
    await expect(smart).toHaveAttribute("title", /マップ/);
    await page.mouse.up();
  }
  await expect(smart).toHaveAttribute("title", /有効.*マップ/);

  const canvas = page.locator("canvas").first();
  await canvas.click({ position: pendingCell });
  const popup = page.getByRole("dialog", { name: /A-.*のアイテム一覧/ });
  await expect(popup).toBeVisible();
  await popup.getByText("new-a", { exact: true }).first().click();
  const hint = page
    .getByRole("status")
    .filter({ hasText: "ルート線を押すとその間へ" });
  await expect(hint).toBeVisible();
  return { map, canvas, hint, side: page.getByTestId("map-route-insert-side") };
}

test("map selection asks for the side at number 1 and inserts in front of the first visit", async ({
  page,
}, testInfo) => {
  const { map, canvas, hint, side } = await startMapSelection(page, "none");
  await expect(hint).toContainText(
    "ルート線を押すとその間へ、番号を押すとその後へ入ります。1番は、前か後かを選べます。",
  );
  const canvasBefore = await canvas.boundingBox();

  await canvas.click({ position: firstMarker });
  await expect(side).toContainText(
    "1番（A-01a）の前と後の、どちらへ入れますか？",
  );
  // 質問は地図の下に出る。押した直後に、地図の位置は動かない。
  const canvasAsked = await canvas.boundingBox();
  const sideBox = await side.boundingBox();
  expect(canvasAsked!.x).toBe(canvasBefore!.x);
  expect(canvasAsked!.y).toBe(canvasBefore!.y);
  expect(sideBox!.y).toBeGreaterThanOrEqual(
    canvasAsked!.y + canvasAsked!.height - 1,
  );
  expect(sideBox!.y + sideBox!.height).toBeLessThanOrEqual(1000);
  // 左下の「全体」と倍率の表示は、質問の上へ寄り、質問に重ならない。
  const zoomBox = await page
    .getByTitle("マップ全体を表示", { exact: true })
    .locator("..")
    .boundingBox();
  expect(zoomBox!.y + zoomBox!.height).toBeLessThanOrEqual(sideBox!.y);
  expect(await savedExecuteIds(page)).toEqual(initialRaw);
  const screenshotPath = testInfo.outputPath("side-question.png");
  await page.screenshot({ path: screenshotPath });
  await testInfo.attach("side-question", {
    path: screenshotPath,
    contentType: "image/png",
  });

  // 「やめる」は質問だけを閉じ、選択は続く。
  await side.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(side).toBeHidden();
  await expect(hint).toBeVisible();
  expect(await savedExecuteIds(page)).toEqual(initialRaw);

  await canvas.click({ position: firstMarker });
  await side.getByRole("button", { name: "前へ", exact: true }).click();
  await expect(hint).toBeHidden();
  await expect(side).toBeHidden();
  await expect(map).toHaveAttribute("data-route-item-count", "4");
  await expect
    .poll(() => savedExecuteIds(page))
    .toEqual(["new-a", "a1", "b1", "hall-b"]);

  await page.reload();
  await page.getByText(eventName, { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
  expect(await savedExecuteIds(page)).toEqual(["new-a", "a1", "b1", "hall-b"]);
});

test("map selection shows the question inside a phone-width screen and its buttons can be pressed", async ({
  page,
}, testInfo) => {
  const { canvas, hint, side } = await startMapSelection(page, "none", true);
  await canvas.click({ position: firstMarker });
  await expect(side).toContainText(
    "1番（A-01a）の前と後の、どちらへ入れますか？",
  );
  const sideBox = await side.boundingBox();
  expect(sideBox!.x).toBeGreaterThanOrEqual(0);
  expect(sideBox!.x + sideBox!.width).toBeLessThanOrEqual(390);
  expect(sideBox!.y + sideBox!.height).toBeLessThanOrEqual(844);
  const zoomBox = await page
    .getByTitle("マップ全体を表示", { exact: true })
    .locator("..")
    .boundingBox();
  expect(zoomBox!.y + zoomBox!.height).toBeLessThanOrEqual(sideBox!.y);
  const screenshotPath = testInfo.outputPath("side-question-phone.png");
  await page.screenshot({ path: screenshotPath });
  await testInfo.attach("side-question-phone", {
    path: screenshotPath,
    contentType: "image/png",
  });
  // ほかの表示（保存状態の表示、フッター）に隠れず、3つとも押せる。
  for (const name of ["前へ", "後へ", "やめる"])
    await side
      .getByRole("button", { name, exact: true })
      .click({ trial: true });

  await side.getByRole("button", { name: "前へ", exact: true }).click();
  await expect(hint).toBeHidden();
  await expect
    .poll(() => savedExecuteIds(page))
    .toEqual(["new-a", "a1", "b1", "hall-b"]);
});

test("map selection inserts after the first visit with 後へ", async ({
  page,
}) => {
  const { canvas, hint, side } = await startMapSelection(page, "none");
  await canvas.click({ position: firstMarker });
  await side.getByRole("button", { name: "後へ", exact: true }).click();
  await expect(hint).toBeHidden();
  await expect
    .poll(() => savedExecuteIds(page))
    .toEqual(["a1", "new-a", "b1", "hall-b"]);
});

test("map selection inserts at once after a number that is not the first of the group", async ({
  page,
}) => {
  // 2番は、追加する品目と同じ優先度の先頭ではない。聞かずに、すぐ後へ入る。
  const { canvas, hint, side } = await startMapSelection(page, "none");
  await canvas.click({ position: secondMarker });
  await expect(hint).toBeHidden();
  await expect(side).toBeHidden();
  await expect
    .poll(() => savedExecuteIds(page))
    .toEqual(["a1", "b1", "new-a", "hall-b"]);
});

test("map selection asks at the first number of the priority group of the added item", async ({
  page,
}) => {
  // a1 は「優先」なので1番。追加する new-a は通常で、通常の先頭は2番（b1）。
  const { map, canvas, hint, side } = await startMapSelection(page, "priority");
  await expect(hint).toContainText("2番は、前か後かを選べます。");

  await canvas.click({ position: firstMarker });
  await expect(side).toBeHidden();
  await expect(hint).toContainText(
    "選択した位置は追加対象とホールまたは優先度が異なります。",
  );
  expect(await savedExecuteIds(page)).toEqual(initialRaw);

  await canvas.click({ position: secondMarker });
  await expect(side).toContainText(
    "2番（A-02a）の前と後の、どちらへ入れますか？",
  );
  await side.getByRole("button", { name: "前へ", exact: true }).click();
  await expect(hint).toBeHidden();
  await expect(map).toHaveAttribute("data-route-item-count", "4");
  await expect
    .poll(() => savedExecuteIds(page))
    .toEqual(["a1", "new-a", "b1", "hall-b"]);
});
