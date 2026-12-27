import { expect, test, type Page } from "@playwright/test";

// 設定の画面の上にある分類のボタン（表示・マップ・購入確認 など）で節へ移ったときに、
// 設定の枠とページ全体が動かず、枠の下に空白ができないことを確かめる。
// 以前は scrollIntoView が、一覧だけでなく、外側の枠（overflow: hidden）とページ全体
// まで動かし、「設定」の見出し・閉じるボタン・分類のボタンが枠の上へ隠れていた。

const viewports = [
  { label: "PC の幅", width: 1024, height: 768 },
  { label: "スマートフォンの幅", width: 375, height: 812 },
] as const;

async function openSettings(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTitle("表示項目の設定", { exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "設定の分類" }),
  ).toBeVisible();
}

for (const viewport of viewports) {
  test(`設定の分類のボタンで移っても、設定の枠とページが動かない（${viewport.label}）`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await openSettings(page);
    // ページ全体がスクロールできる状態にする（イベントが多い一覧の画面と同じ状態）。
    await page.evaluate(() => {
      document.body.style.minHeight = "300vh";
    });

    const nav = page.getByRole("navigation", { name: "設定の分類" });
    const list = page.locator("[data-settings-scroll-container]");
    const labels = await nav.getByRole("button").allTextContents();
    expect(labels.length).toBeGreaterThanOrEqual(4);

    for (const [index, label] of labels.entries()) {
      await nav.getByRole("button", { name: label, exact: true }).click();
      const measured = await list.evaluate((element) => {
        const panel = element.parentElement;
        if (!panel) throw new Error("設定の枠が見つからない");
        const panelRect = panel.getBoundingClientRect();
        const listRect = element.getBoundingClientRect();
        return {
          panelScrollTop: panel.scrollTop,
          panelScrollableHeight: panel.scrollHeight - panel.clientHeight,
          windowScrollY: window.scrollY,
          blankBelowList: panelRect.bottom - listRect.bottom,
          listScrollTop: element.scrollTop,
        };
      });
      expect(measured.panelScrollableHeight, label).toBe(0);
      expect(measured.panelScrollTop, label).toBe(0);
      expect(measured.windowScrollY, label).toBe(0);
      expect(measured.blankBelowList, label).toBeLessThanOrEqual(2);
      // 2番目より後の節では、一覧そのものは動いている。
      if (index > 0) {
        expect(measured.listScrollTop, label).toBeGreaterThan(0);
      }
      await expect(
        page.getByRole("heading", { name: "設定", exact: true }),
      ).toBeInViewport();
      await expect(
        page.getByRole("button", { name: "設定を閉じる" }),
      ).toBeInViewport();
    }
  });
}
