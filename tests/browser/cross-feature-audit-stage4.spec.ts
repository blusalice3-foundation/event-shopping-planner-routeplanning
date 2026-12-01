import { expect, test, type Page } from "@playwright/test";
import { readBrowserEventLists } from "./shopping-transfer-persisted-store";

// 機能間の不整合・不具合 調査（2026-12-01）段階4 の再現テスト。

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
