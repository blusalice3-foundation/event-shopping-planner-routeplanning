import { readBrowserEventLists } from "./shopping-transfer-persisted-store";
import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function storedEventLists(page: Page) {
  return readBrowserEventLists(page);
}

// 完了の知らせが保存後に失敗した場合に書き込みを止めることは、
// useEventTransferCommands の単体テストで確かめる（アプリ内の通知はページの外から壊せないため）。
test("a real XLSX restore commits once and reports completion with the in-app notice", async ({
  page,
}, testInfo) => {
  const nativeDialogs: string[] = [];
  page.on("dialog", (dialog) => {
    nativeDialogs.push(dialog.message());
    void dialog.accept();
  });
  await page.addInitScript(() => {
    const trace = { workers: 0, writeMethods: [] as string[] };
    Object.assign(window, { __restoreUiWriteTrace: trace });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes("persistence.worker")) return;
        trace.workers++;
        const send = this.postMessage.bind(this);
        this.postMessage = (message: { method?: string }) => {
          if (
            message.method &&
            (["commit", "commitDay", "day", "items"].includes(message.method) ||
              message.method.startsWith("save"))
          )
            trace.writeMethods.push(message.method);
          send(message);
        };
      }
    };
  });
  const originalEvent = "復元UI元イベント";
  const restoredEvent = "復元UI確定イベント";
  const source = {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-10-19T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: {
        [originalEvent]: [
          {
            id: "1",
            eventDate: "1日目",
            circle: "ユーザー登録",
            title: "新刊",
            block: "A",
            number: "1",
            price: 500,
            quantity: 1,
            purchaseStatus: "None",
            remarks: "エラーが発生しました",
          },
        ],
      },
      eventMetadata: {},
      executeModeItems: { [originalEvent]: { "1日目": ["1"] } },
      dayModes: { [originalEvent]: { "1日目": "execute" } },
      mapData: {},
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {},
      hallRouteSettings: {},
    },
  };
  const jsonFile = {
    name: "restore-ui.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(source), "utf8"),
  };
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles(jsonFile);
  const candidate = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await candidate.getByRole("radio", { name: /同名で置換/ }).check();
  await candidate
    .getByRole("button", { name: "置換して復元", exact: true })
    .click();
  await expect(candidate).toBeHidden();
  await expect(
    page.getByRole("heading", { name: originalEvent, exact: true }),
  ).toBeVisible();
  const originalItems = (await storedEventLists(page))[originalEvent];
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page
    .getByRole("button", { name: "イベント一覧画面へ", exact: true })
    .click();
  await page.getByRole("button", { name: "メニュー", exact: true }).click();
  await page.getByRole("button", { name: /Excel形式で出力/ }).click();
  await expect(
    page.getByRole("checkbox", {
      name: "配置情報（実行列・候補リストの順序）",
    }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "ホール定義・所属・巡回設定" }),
  ).toBeChecked();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "エクスポート", exact: true }).click();
  const stream = await (await downloading).createReadStream();
  if (!stream) throw new Error("Exported XLSX stream missing");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const xlsxFile = {
    name: "restore-ui.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.concat(chunks),
  };
  await page
    .locator('input[aria-label="Excelファイルを選択"]')
    .setInputFiles(xlsxFile);
  await expect(candidate).toBeVisible();
  await candidate
    .getByRole("textbox", { name: "復元後のイベント名" })
    .fill(restoredEvent);
  expect((await storedEventLists(page))[restoredEvent]).toBeUndefined();
  const worker = page
    .workers()
    .find((value) => value.url().includes("persistence.worker"));
  if (!worker) throw new Error("Persistence Worker missing");
  await worker.evaluate(() => {
    const trace = { started: 0, completed: 0, stores: [] as string[][] };
    Object.assign(self, { __restoreUiPhysicalTrace: trace });
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (
      ...args: Parameters<IDBDatabase["transaction"]>
    ) {
      const result = transaction.apply(this, args);
      if (args[1] === "readwrite") {
        trace.started++;
        trace.stores.push(Array.from(result.objectStoreNames).sort());
        result.addEventListener("complete", () => trace.completed++);
      }
      return result;
    };
  });
  await page.evaluate(() => {
    (
      window as unknown as { __restoreUiWriteTrace: { writeMethods: string[] } }
    ).__restoreUiWriteTrace.writeMethods.length = 0;
  });
  nativeDialogs.length = 0;
  await candidate
    .getByRole("button", { name: "別名で復元", exact: true })
    .click();
  // 完了はアプリ内の通知で知らせる（ブラウザ標準の通知は出さない）。
  await expect(
    page.getByText(`${restoredEvent}を作成しました。 1件`, { exact: true }),
  ).toBeVisible();
  await expect(candidate).toBeHidden();
  await expect(
    page.getByRole("button", { name: "再読み込み", exact: true }),
  ).toHaveCount(0);
  expect(nativeDialogs).toEqual([]);
  const saved = await storedEventLists(page);
  expect(saved[restoredEvent]).toMatchObject([
    {
      title: "新刊",
      quantity: 1,
      purchaseStatus: "None",
      remarks: "エラーが発生しました",
    },
  ]);
  expect(saved[originalEvent]).toEqual(originalItems);
  const physical = await worker.evaluate(
    () =>
      (self as unknown as { __restoreUiPhysicalTrace: unknown })
        .__restoreUiPhysicalTrace,
  );
  expect(physical).toMatchObject({ started: 1, completed: 1 });
  const rpc = await page.evaluate(
    () =>
      (window as unknown as { __restoreUiWriteTrace: unknown })
        .__restoreUiWriteTrace,
  );
  expect(rpc).toEqual({ workers: 1, writeMethods: ["commit"] });
  await testInfo.attach("restore-completion-notice", {
    contentType: "application/json",
    body: JSON.stringify({
      physical,
      rpc,
      restoredEvent,
      originalEventUnchanged: true,
      nativeDialogs,
    }),
  });
  await page.reload();
  await page.getByText(restoredEvent, { exact: true }).click();
  await expect(page.locator('[data-item-id="1"]').first()).toBeVisible();
  expect((await storedEventLists(page))[restoredEvent]).toEqual(
    saved[restoredEvent],
  );
});
