import { expect, test, type Page } from "@playwright/test";
import { readBrowserEventLists } from "./shopping-transfer-persisted-store";

// 機能間の不整合・不具合 調査（2026-12-01）段階4 の再現テスト。
const eventName = "段階4検証";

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

const item = (
  id: string,
  eventDate: string,
  block: string,
  number: string,
): SeedItem => ({
  id,
  eventDate,
  circle: "サークル" + id,
  title: "新刊" + id,
  block,
  number,
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

type EventSeed = {
  items: SeedItem[];
  executeModeItems: Record<string, string[]>;
  dayModes: Record<string, string>;
};

const backup = (events: Record<string, EventSeed>) => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-02T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: Object.fromEntries(
      Object.entries(events).map(([name, seed]) => [name, seed.items]),
    ),
    eventMetadata: {},
    executeModeItems: Object.fromEntries(
      Object.entries(events).map(([name, seed]) => [
        name,
        seed.executeModeItems,
      ]),
    ),
    dayModes: Object.fromEntries(
      Object.entries(events).map(([name, seed]) => [name, seed.dayModes]),
    ),
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
});

// 取込・追加の保存前に出る確認（既存の動作）を通す。
async function confirmReview(page: Page) {
  const review = page.getByRole("dialog", {
    name: "所属・配置の変更を確認",
    exact: true,
  });
  await expect(review).toBeVisible();
  await review
    .getByRole("button", { name: "確認して保存", exact: true })
    .click();
  await expect(review).toBeHidden();
}

async function restore(page: Page, data: unknown, name = eventName) {
  await page.goto("/");
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "stage4.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("復元するイベント").selectOption(name);
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

const dayTab = (page: Page, day: string) =>
  page.getByRole("button", { name: new RegExp(`^${day}`) });

test.describe("18番 CSVの取込でも即売会名を必須にする", () => {
  test("即売会名が空ならCSVを取り込まず、名前を入れて同じファイルを選び直せる", async ({
    page,
  }) => {
    const messages: string[] = [];
    page.on("dialog", async (dialog) => {
      messages.push(dialog.message());
      await dialog.accept();
    });
    const csv = [
      "サークル名,参加日,ブロック,番号,タイトル,価格",
      "サークルA,1日目,A,01,新刊A,500",
    ].join("\n");
    const file = {
      name: "items.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv, "utf8"),
    };
    await page.goto("/");
    await page
      .getByRole("button", { name: "新規リスト作成", exact: true })
      .click();
    const input = page.getByLabel("CSVファイルからインポート", {
      exact: true,
    });
    for (const name of ["", "   "]) {
      await page.getByLabel("即売会名", { exact: true }).fill(name);
      await input.setInputFiles(file);
      await expect
        .poll(() => messages)
        .toContain("即売会名を入力してください。");
      messages.length = 0;
      await expect(input).toHaveValue("");
      expect(Object.keys(await readBrowserEventLists(page))).not.toContain(
        "インポートリスト",
      );
      await expect(
        page.getByRole("heading", { name: "新規リスト作成", exact: true }),
      ).toBeVisible();
    }
    await page.getByLabel("即売会名", { exact: true }).fill(" CSV名あり ");
    await input.setInputFiles(file);
    await confirmReview(page);
    await expect(
      page.getByRole("heading", { name: "CSV名あり", exact: true }),
    ).toBeVisible();
    const stored = await readBrowserEventLists(page);
    expect(stored["CSV名あり"]).toEqual([
      expect.objectContaining({ circle: "サークルA", eventDate: "1日目" }),
    ]);
    expect(stored).not.toHaveProperty("インポートリスト");
  });
});

test.describe("15番 「アイテム追加」の参加日の初期値を表示中の日にする", () => {
  for (const [label, days] of [
    ["2日目", ["1日目", "2日目"]],
    ["独自の日付名", ["12/30", "12/31"]],
  ] as const) {
    test(`表示していた日（${label}）で登録され、その日に表示される`, async ({
      page,
    }) => {
      const target = days[1];
      await restore(
        page,
        backup({
          [eventName]: {
            items: [
              item("x1", days[0], "A", "01"),
              item("x2", days[1], "B", "01"),
            ],
            executeModeItems: { [days[0]]: [], [days[1]]: [] },
            dayModes: { [days[0]]: "edit", [days[1]]: "edit" },
          },
        }),
      );
      await dayTab(page, target).click();
      await page
        .getByRole("button", { name: "アイテム追加", exact: true })
        .click();
      await expect(page.getByLabel("参加日", { exact: true })).toHaveValue(
        target,
      );
      // 追加画面でもう一度「アイテム追加」を押しても、表示していた日のまま。
      await page
        .getByRole("button", { name: "アイテム追加", exact: true })
        .click();
      await expect(page.getByLabel("参加日", { exact: true })).toHaveValue(
        target,
      );
      await page
        .getByRole("textbox", { name: "サークル名（必須）" })
        .fill("追加サークル");
      await page.getByRole("button", { name: "リストに追加" }).click();
      await confirmReview(page);
      await expect
        .poll(async () =>
          (await readBrowserEventLists(page))[eventName]
            ?.filter((entry) => entry.circle === "追加サークル")
            .map((entry) => entry.eventDate),
        )
        .toEqual([target]);
      await expect(dayTab(page, target)).toHaveClass(/bg-blue-600/);
      await expect(dayTab(page, "1日目")).toHaveCount(
        label === "2日目" ? 1 : 0,
      );
    });
  }
});
