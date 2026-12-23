import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// スマートフォンの編集モードで畳んだスペースの見出しは、2列の狭い幅に2段で並ぶ。
// 上段（チェックボックス・並べ替え・備考のアイコン・追加）と、
// 下段（ブロック-ナンバー・件数・金額）が、互いに重ならないことを確かめる。
const eventName = "畳んだ見出しの幅の検証";
const day = "1日目";
const makeItem = (
  id: string,
  block: string,
  number: string,
  price: number,
  remarks: string,
): ShoppingItem => ({
  id,
  eventDate: day,
  block,
  number,
  circle: `確認サークル${id}`,
  title: `確認の本${id}`,
  price,
  quantity: 1,
  purchaseStatus: "None",
  remarks,
});
const executeItems = [
  makeItem("execute-plain", "11組", "23a", 700, ""),
  makeItem("execute-note", "10組", "32a", 1_000, "電子歴有"),
  makeItem("execute-warning", "11組", "14a", 1_200, "委託無"),
  makeItem("execute-pair-1", "10組", "33a", 600, "委託無"),
  makeItem("execute-pair-2", "10組", "33a", 600, ""),
];
const candidateItems = [
  makeItem("candidate-warning", "1組", "21a", 600, "委託無"),
  makeItem("candidate-pair-1", "4組", "15a", 1_000, "優先"),
  makeItem("candidate-pair-2", "4組", "15a", 700, ""),
  makeItem("candidate-plain", "5組", "17a", 500, ""),
];
function backup() {
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-22T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [eventName]: [...executeItems, ...candidateItems] },
      eventMetadata: {},
      executeModeItems: {
        [eventName]: { [day]: executeItems.map((item) => item.id) },
      },
      dayModes: { [eventName]: { [day]: "edit" } },
      mapData: {},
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
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "compact-space-header.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup()), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('[data-shopping-drag-column="execute"]'),
  ).toBeVisible();
}
const headerOf = (page: Page, referenceId: string) =>
  page.locator(
    `[data-shopping-drag-column] [data-space-group-key][data-shopping-drag-reference-id="${referenceId}"]`,
  );

async function measureHeaders(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    };
    const contentBox = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        left: rect.left + parseFloat(style.paddingLeft),
        right: rect.right - parseFloat(style.paddingRight),
      };
    };
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        "[data-shopping-drag-column] [data-space-group-key]",
      ),
    ).map((header) => {
      const bar = header.querySelector<HTMLElement>("[data-drag-handle]");
      const name = header.querySelector<HTMLElement>(
        "[data-space-header-name]",
      );
      const summary = header.querySelector<HTMLElement>(
        "[data-space-header-summary]",
      );
      return {
        column:
          header.closest<HTMLElement>("[data-shopping-drag-column]")?.dataset
            .shoppingDragColumn ?? null,
        referenceId: header.dataset.shoppingDragReferenceId ?? null,
        // 上段の中身が入る範囲（余白を除く）。
        bar: bar ? contentBox(bar) : null,
        // 上段の部品。伸びるだけの空き（flex-1）は除く。外側の余白も幅に含める。
        controls: bar
          ? Array.from(bar.children)
              .filter((control) => !control.classList.contains("flex-1"))
              .map((control) => {
                const style = getComputedStyle(control);
                const rect = control.getBoundingClientRect();
                return {
                  label:
                    control.getAttribute("aria-label") ??
                    control.getAttribute("title") ??
                    control.tagName.toLowerCase(),
                  left: rect.left - parseFloat(style.marginLeft),
                  right: rect.right + parseFloat(style.marginRight),
                  width: rect.width,
                  height: rect.height,
                };
              })
          : [],
        name: name ? box(name) : null,
        summary: summary ? box(summary) : null,
      };
    });
  });
}

test.describe("collapsed space header in smartphone edit mode", () => {
  test.use({ hasTouch: true });
  test("the control row and the name row do not overlap at 360px", async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await restore(page);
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
    const grouping = page
      .getByRole("button", { name: "スペース別", exact: true })
      .first();
    if (!(await grouping.getAttribute("class"))?.includes("bg-blue-600"))
      await grouping.click();
    await page
      .getByRole("button", { name: "全て折りたたむ", exact: true })
      .click();
    await page.setViewportSize({ width: 360, height: 792 });

    const expectedReferenceIds = [
      "execute-plain",
      "execute-note",
      "execute-warning",
      "execute-pair-1",
      "candidate-warning",
      "candidate-pair-1",
      "candidate-plain",
    ];
    for (const referenceId of expectedReferenceIds)
      await expect(headerOf(page, referenceId)).toBeVisible();

    const headers = await measureHeaders(page);
    await testInfo.attach("compact-space-header-geometry.json", {
      body: JSON.stringify(headers, null, 2),
      contentType: "application/json",
    });
    expect(headers.map((header) => header.referenceId).sort()).toEqual(
      [...expectedReferenceIds].sort(),
    );
    // 小数の丸めの分だけ、許す。
    const tolerance = 0.5;
    for (const header of headers) {
      const label = `${header.column} ${header.referenceId}`;
      expect(header.bar, label).not.toBeNull();
      expect(header.name, label).not.toBeNull();
      expect(header.summary, label).not.toBeNull();
      // 上段：どの部品も押しつぶされず、上段の中に収まり、隣どうしが重ならない。
      // （幅が足りないと、チェックボックスとつまみが先に縮む。）
      header.controls.forEach((control, index) => {
        expect(
          control.width,
          `${label}: ${control.label} keeps its width`,
        ).toBeGreaterThanOrEqual(16 - tolerance);
        expect(
          control.height,
          `${label}: ${control.label} keeps its height`,
        ).toBeGreaterThanOrEqual(16 - tolerance);
        expect(
          control.left,
          `${label}: ${control.label} starts inside the control row`,
        ).toBeGreaterThanOrEqual(header.bar!.left - tolerance);
        expect(
          control.right,
          `${label}: ${control.label} ends inside the control row`,
        ).toBeLessThanOrEqual(header.bar!.right + tolerance);
        const next = header.controls[index + 1];
        if (next)
          expect(
            control.right,
            `${label}: ${control.label} does not overlap ${next.label}`,
          ).toBeLessThanOrEqual(next.left + tolerance);
      });
      // 下段：ブロック-ナンバーが、件数・金額へ重ならない。
      expect(
        header.name!.right,
        `${label}: the name does not overlap the count and the price`,
      ).toBeLessThanOrEqual(header.summary!.left + tolerance);
    }

    // 備考のアイコンは上段にあり、押すと、スペースを開かずに備考を出す。
    for (const [referenceId, icon] of [
      ["execute-note", "💬"],
      ["execute-warning", "⚠️"],
      ["execute-pair-1", "⚠️"],
      ["candidate-warning", "⚠️"],
      ["candidate-pair-1", "⚠️"],
    ] as const) {
      const toggle = headerOf(page, referenceId)
        .locator("[data-drag-handle]")
        .getByTitle("備考を表示", { exact: true });
      await expect(toggle).toHaveText(icon);
    }
    for (const referenceId of ["execute-plain", "candidate-plain"])
      await expect(
        headerOf(page, referenceId).getByTitle("備考を表示", { exact: true }),
      ).toHaveCount(0);
    await expect(headerOf(page, "execute-plain")).not.toContainText("件");
    await expect(headerOf(page, "execute-pair-1")).toContainText("2件");
    await expect(headerOf(page, "candidate-pair-1")).toContainText("2件");

    const warning = headerOf(page, "execute-warning");
    await expect(warning).not.toContainText("委託無");
    await warning.getByTitle("備考を表示", { exact: true }).tap();
    await expect(warning).toContainText("委託無");
    await expect(warning).toHaveAttribute("data-item-id", "execute-warning");
    expect(errors).toEqual([]);
  });
});
