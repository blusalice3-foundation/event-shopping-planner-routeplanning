import { expect, test, type Page } from "@playwright/test";
import { readBrowserEventLists } from "./shopping-transfer-persisted-store";

// 機能間の不整合・不具合 調査（2026-12-01）段階4 の再現テスト。
const eventName = "段階4検証";
const otherEventName = "段階4別イベント";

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

// 両日に同じブロック・番号（A-01・B-01）のスペースがある。
const twoDays = (
  dayModes: Record<string, string>,
  secondDayExecuteIds = ["d2-a", "d2-b"],
): EventSeed => ({
  items: [
    item("d1-a", "1日目", "A", "01"),
    item("d1-b", "1日目", "B", "01"),
    item("d2-a", "2日目", "A", "01"),
    item("d2-b", "2日目", "B", "01"),
  ],
  executeModeItems: {
    "1日目": dayModes["1日目"] === "execute" ? ["d1-a", "d1-b"] : [],
    "2日目": secondDayExecuteIds,
  },
  dayModes,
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

async function longPressDay(page: Page, day: string) {
  await dayTab(page, day).hover();
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

const column = (page: Page, name: "candidate" | "execute") =>
  page.locator(`[data-shopping-drag-column="${name}"]`);
const rowSelector = (id: string) =>
  `[data-item-id=${JSON.stringify(id)}]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`;
const row = (page: Page, id: string) => page.locator(rowSelector(id));

async function ids(page: Page, name: "candidate" | "execute") {
  return column(page, name)
    .locator("[data-item-id]:not([data-space-group-key])")
    .evaluateAll((rows) =>
      rows.map((element) => (element as HTMLElement).dataset.itemId),
    );
}

const blockFilter = (page: Page, block: string) =>
  page
    .locator('[data-shopping-drag-surface="candidate"]')
    .getByRole("button", { name: block, exact: true });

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
      await expect(dayTab(page, target)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(dayTab(page, "1日目")).toHaveCount(
        label === "2日目" ? 1 : 0,
      );
    });
  }
});

test.describe("16番 日付・イベントの切替で画面状態を初期化する", () => {
  test("長押しで別の日へ移ると、選択とブロックの絞り込みが解除される", async ({
    page,
  }) => {
    // 2日目は実行モード。長押しで編集モードへ切り替わり、候補列が見える。
    await restore(
      page,
      backup({
        [eventName]: twoDays({ "1日目": "edit", "2日目": "execute" }, []),
      }),
    );
    await blockFilter(page, "A").click();
    await row(page, "d1-a").getByRole("checkbox").check();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
    await longPressDay(page, "2日目");
    await expect(dayTab(page, "2日目")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => ids(page, "candidate")).toEqual(["d2-a", "d2-b"]);
    await expect(page.getByTitle("選択を解除")).toHaveCount(0);
    await expect(blockFilter(page, "A")).not.toHaveClass(/bg-blue-600/);
  });

  test("長押しで同じ日のモードだけを変えると、モードボタンと同じく選択が解除される", async ({
    page,
  }) => {
    await restore(
      page,
      backup({ [eventName]: twoDays({ "1日目": "edit", "2日目": "edit" }) }),
    );
    await row(page, "d1-a").getByRole("checkbox").check();
    await expect(page.getByTitle("選択を解除")).toBeVisible();
    await longPressDay(page, "1日目");
    // 実行モードへ切り替わった（状態フィルタのボタンが出る）。
    await expect(
      page.getByRole("button", { name: "巡回順", exact: true }),
    ).toBeVisible();
    await expect(page.getByTitle("選択を解除")).toHaveCount(0);
  });

  for (const route of ["tab", "long-press", "event"] as const) {
    test(`実行モードの折りたたみと状態フィルタが初期化される（${route}）`, async ({
      page,
    }) => {
      const data = backup({
        [eventName]: twoDays({
          "1日目": "execute",
          "2日目": route === "long-press" ? "edit" : "execute",
        }),
        [otherEventName]: twoDays({ "1日目": "execute", "2日目": "execute" }),
      });
      if (route === "event") await restore(page, data, otherEventName);
      await restore(page, data);
      await page.getByRole("button", { name: "全て折りたたむ" }).click();
      await expect(
        page.getByRole("button", { name: "全て展開" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "巡回順", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "後回し", exact: true }),
      ).toBeVisible();
      if (route === "tab") await dayTab(page, "2日目").click();
      if (route === "long-press") await longPressDay(page, "2日目");
      if (route === "event") {
        await page
          .getByRole("button", { name: "メインメニュー", exact: true })
          .click();
        await page
          .getByRole("button", { name: "イベント一覧画面へ", exact: true })
          .click();
        await page.getByText(otherEventName, { exact: true }).click();
        await expect(
          page.getByRole("heading", { name: otherEventName, exact: true }),
        ).toBeVisible();
      }
      if (route !== "event")
        await expect(dayTab(page, "2日目")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
      await expect(
        page.getByRole("button", { name: "巡回順", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "全て折りたたむ" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "全て展開" })).toHaveCount(
        0,
      );
    });
  }
});

// 監査 7番（2026-12-26）：「後回しでフィルタ」のボタンは、畳んだスペースを開いて出す。
// ヘッダーの「巡回順」のボタンで同じ表示へ切り替えたときは、畳んだまま出ていた。
test.describe("監査 7番 「巡回順」のボタンで後回し・遅参へ切り替えると、畳んだスペースが開く", () => {
  for (const [status, label, presses] of [
    ["Postpone", "後回し", 1],
    ["Late", "遅参", 2],
  ] as const) {
    test(`${label}のスペースが、どれも開いて出る`, async ({ page }) => {
      const items = [
        item("p-a", "1日目", "A", "01"),
        item("p-b", "1日目", "B", "01"),
        item("p-c", "1日目", "C", "01"),
        item("p-d", "1日目", "D", "01"),
      ];
      for (const id of ["p-b", "p-c"])
        items.find((entry) => entry.id === id)!.purchaseStatus = status;
      await restore(
        page,
        backup({
          [eventName]: {
            items,
            executeModeItems: { "1日目": items.map((entry) => entry.id) },
            dayModes: { "1日目": "execute" },
          },
        }),
      );
      await page.getByRole("button", { name: "全て折りたたむ" }).click();
      await expect(row(page, "p-b")).toBeHidden();
      const sort = page.getByRole("button", { name: "巡回順", exact: true });
      await sort.click();
      for (let press = 1; press < presses; press++)
        await page.getByRole("button", { name: "後回し", exact: true }).click();
      await expect(
        page.getByRole("button", { name: label, exact: true }),
      ).toBeVisible();
      for (const id of ["p-b", "p-c"])
        await expect(row(page, id)).toBeVisible();
    });
  }
});

test.describe("17番 スマートフォンレイアウトで保護設定を確認・変更する", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("長押しメニューから保護設定がPCレイアウトと同じ順で切り替わる", async ({
    page,
  }) => {
    await restore(
      page,
      backup({ [eventName]: twoDays({ "1日目": "execute", "2日目": "edit" }) }),
    );
    const target = row(page, "d1-a").first();
    await expect(target).toBeVisible();
    // カードの上には保護設定の印を出さない（D4）。
    await expect(target.getByText(/[🔐🔒🔓]/u)).toHaveCount(0);
    const menuItem = page.getByRole("button", { name: /^保護設定：/ });
    const openMenu = async () => {
      const text = target.getByText("新刊d1-a", { exact: true });
      await text.dispatchEvent("pointerdown", {
        button: 0,
        isPrimary: true,
        pointerType: "touch",
      });
      await expect(menuItem).toBeVisible();
      await text.dispatchEvent("pointerup", {
        button: 0,
        isPrimary: true,
        pointerType: "touch",
      });
    };
    await openMenu();
    await expect(menuItem).toHaveText("保護設定：保護なし");
    for (const [level, label] of [
      ["full", "完全保護"],
      ["deletable", "削除のみ許可"],
      ["none", "保護なし"],
    ] as const) {
      await menuItem.click();
      await expect(menuItem).toHaveText(`保護設定：${label}`);
      await expect
        .poll(
          async () =>
            (await readBrowserEventLists(page))[eventName]?.find(
              (entry) => entry.id === "d1-a",
            )?.protectionLevel,
        )
        .toBe(level);
    }
  });

  // 2026-12-02 の最終確認で、375px の幅ではメニューがカードの枠（overflow-hidden）で
  // 切れていた。メニューはカードの外の画面中央に、ボタンを横に並べて出す。
  test("長押しメニューは画面の中央に横並びで出て、カードの枠で切れない（375×812）", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await restore(
      page,
      backup({ [eventName]: twoDays({ "1日目": "edit", "2日目": "edit" }) }),
    );
    const target = row(page, "d1-a").first();
    await expect(target).toBeVisible();
    const text = target.getByText("新刊d1-a", { exact: true });
    await text.dispatchEvent("pointerdown", {
      button: 0,
      isPrimary: true,
      pointerType: "touch",
    });
    const menu = page.locator('[data-shopping-item-context-menu="d1-a"]');
    await expect(menu).toBeVisible();
    await text.dispatchEvent("pointerup", {
      button: 0,
      isPrimary: true,
      pointerType: "touch",
    });
    // 長押しした品目から離れた位置に出るため、ヘッダーにどの品目のメニューかを出す。
    const header = menu.locator("[data-shopping-item-context-menu-header]");
    await expect(header).toContainText("A-01 サークルd1-a");
    await expect(header).toContainText("新刊d1-a");
    // カードの中ではなく、カードの外に描画される。
    await expect(
      target.locator("[data-shopping-item-context-menu]"),
    ).toHaveCount(0);
    const layout = await menu.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll("button")].map((button) => {
        const box = button.getBoundingClientRect();
        const hits = [box.top + 2, box.bottom - 2].map((y) => {
          const hit = document.elementFromPoint(box.left + box.width / 2, y);
          return hit === button || button.contains(hit);
        });
        return {
          text: button.textContent,
          top: Math.round(box.top),
          left: box.left,
          right: box.right,
          height: box.height,
          hits,
        };
      });
      return {
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
        viewport: { width: innerWidth, height: innerHeight },
        buttons,
      };
    });
    expect(layout.buttons.map((button) => button.text)).toEqual([
      "編集",
      "削除",
      "保護設定：保護なし",
    ]);
    // 横に1列で並び、1行の高さのまま（文字ごとに折り返さない）。
    expect(new Set(layout.buttons.map((button) => button.top)).size).toBe(1);
    for (const button of layout.buttons) {
      expect(button.height).toBeLessThan(48);
      expect(button.left).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(layout.viewport.width);
      // ボタンの上端・下端の近くも、そのボタンが最前面にある（枠で切れていない）。
      expect(button.hits).toEqual([true, true]);
    }
    // ヘッダーはボタンの上にあり、画面の幅に収まる。
    const headerBox = (await header.boundingBox())!;
    expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(
      layout.buttons[0].top + 1,
    );
    expect(headerBox.x).toBeGreaterThanOrEqual(0);
    expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(
      layout.viewport.width,
    );
    expect(
      Math.abs(layout.centerX - layout.viewport.width / 2),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(layout.centerY - layout.viewport.height / 2),
    ).toBeLessThanOrEqual(2);
    // メニューの中を押しても閉じず、保護設定が切り替わる。
    const menuItem = menu.getByRole("button", { name: /^保護設定：/ });
    await menuItem.click();
    await expect(menuItem).toHaveText("保護設定：完全保護");
    // 枠の外を押すと閉じる。
    await page.mouse.click(8, layout.viewport.height - 8);
    await expect(menu).toHaveCount(0);
  });
});
