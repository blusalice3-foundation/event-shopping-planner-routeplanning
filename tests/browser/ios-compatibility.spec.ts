import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function launch(page: Page, forceFallback = false) {
  if (forceFallback) {
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = ((...args: [string, string?]) =>
        args.some((value) => value?.includes("attr("))
          ? false
          : args.length === 1
            ? supports(args[0])
            : supports(args[0], args[1]!)) as typeof CSS.supports;
    });
  }
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await expect(page.locator("#root")).not.toBeEmpty();
}

const EVENT = "iOS互換確認";
const singleItemData = {
  eventLists: {
    [EVENT]: [
      {
        id: "ios-item",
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
  executeModeItems: { [EVENT]: { "1日目": ["ios-item"] } },
  dayModes: { [EVENT]: { "1日目": "edit" } },
};

async function restoreEvent(
  page: Page,
  eventData: Record<string, unknown> = singleItemData,
) {
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "ios-compatibility.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          kind: "event-shopping-planner-backup",
          version: 1,
          exportedAt: "2026-11-08T00:00:00.000Z",
          eventSettings: { blockDetectionSettings: {} },
          data: {
            eventMetadata: {},
            mapData: {},
            mapRotationSettings: {},
            mapViewportSettings: {},
            routeSettings: {},
            hallDefinitions: {},
            hallRouteSettings: {},
            ...eventData,
          },
        }),
        "utf8",
      ),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog
    .getByRole("button", { name: "置換して復元", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "「iOS互換確認」の復元内容を確認",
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
    page.getByRole("heading", { name: "iOS互換確認", exact: true }),
  ).toBeVisible();
}

test("@ios-compat typed attr fallback updates layout without inline styles or CSP violations", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (
      window as Window & { compatibilityViolations?: string[] }
    ).compatibilityViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        window as Window & { compatibilityViolations: string[] }
      ).compatibilityViolations.push(event.effectiveDirective);
    });
  });
  await launch(page, true);
  await page.evaluate(() => {
    const element = document.createElement("div");
    element.id = "compatibility-layout";
    element.className =
      "fixed esp-layout-left esp-layout-top esp-layout-width esp-layout-height esp-layout-translate-y";
    for (const [attribute, value] of Object.entries({
      "data-layout-left": "12px",
      "data-layout-top": "34px",
      "data-layout-width": "123px",
      "data-layout-height": "77px",
      "data-layout-translate-y": "9px",
    }))
      element.setAttribute(attribute, value);
    document.body.appendChild(element);
  });
  const element = page.locator("#compatibility-layout");
  await expect(element).toHaveCSS("left", "12px");
  await expect(element).toHaveCSS("top", "34px");
  await expect(element).toHaveCSS("height", "77px");
  await expect(element).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 9)");
  await element.evaluate((node) =>
    node.setAttribute("data-layout-left", "56px"),
  );
  await expect(element).toHaveCSS("left", "56px");
  expect(await element.getAttribute("style")).toBeNull();
  await element.evaluate((node) => node.remove());
  expect(
    await page.evaluate(
      () =>
        (window as Window & { compatibilityViolations: string[] })
          .compatibilityViolations,
    ),
  ).toEqual([]);
});

test("@ios-compat modal locking and price picker keep platform behavior", async ({
  page,
  browserName,
}) => {
  await launch(page);
  if (browserName === "webkit") {
    await expect(
      page.getByText(/Safariとホーム画面アプリの保存領域は別です/),
    ).toBeVisible();
  }
  await restoreEvent(page);
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByRole("button", { name: "表示項目の設定" }).click();
  const body = page.locator("body");
  if (browserName === "webkit") {
    await expect(body).toHaveClass(/esp-body-position-lock/);
    await expect(body).toHaveCSS("position", "fixed");
  } else {
    await expect(body).not.toHaveClass(/esp-body-position-lock/);
  }
  await page.locator(".fixed.inset-0.z-40").click({ position: { x: 1, y: 1 } });
  await expect(body).not.toHaveClass(/esp-body-position-lock/);
  await page.getByRole("button", { name: "アイテム追加", exact: true }).click();
  const opener = page.getByRole("button", { name: "クイック選択を開く" });
  if (browserName === "webkit") {
    await expect(
      page.getByRole("combobox", { name: "クイック選択" }),
    ).toHaveCount(0);
    await opener.click();
  }
  const select = page.getByRole("combobox", { name: "クイック選択" });
  await expect(select).toBeVisible();
  const value = await select
    .locator("option:not([disabled])")
    .last()
    .getAttribute("value");
  await select.selectOption(value!);
  if (browserName === "webkit") {
    await expect(select).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

// 監査 4番（2026-12-26）：iPhone・iPad では、スペースの一覧と動作のダイアログが開いて
// いる間、body を位置固定にする。移動のスクロールは、その間は効かず、ダイアログが閉じる
// ときに、開く前の位置へ戻っていた。
test("@ios-compat the space navigator brings the chosen space into view after its dialogs close", async ({
  page,
  browserName,
}) => {
  const ids = Array.from({ length: 30 }, (_, index) => `nav-${index + 1}`);
  await launch(page);
  await restoreEvent(page, {
    eventLists: {
      [EVENT]: ids.map((id, index) => ({
        id,
        eventDate: "1日目",
        circle: `サークル${index + 1}`,
        title: `新刊${index + 1}`,
        block: "A",
        number: `${String(index + 1).padStart(2, "0")}a`,
        price: 500,
        quantity: 1,
        purchaseStatus: "None",
        remarks: "",
      })),
    },
    executeModeItems: { [EVENT]: { "1日目": ids } },
    dayModes: { [EVENT]: { "1日目": "execute" } },
  });
  await page.getByRole("button", { name: "実行モード", exact: true }).click();
  // 開く前の位置を、先頭でない所にする（位置固定の解除は、この位置へ戻す）。
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect
    .poll(() => page.evaluate(() => Math.round(window.scrollY)))
    .toBe(300);

  await page
    .getByRole("button", { name: /スペース一覧/ })
    .first()
    .click();
  const picker = page.getByRole("dialog", {
    name: "スペース一覧",
    exact: true,
  });
  await expect(picker).toBeVisible();
  const body = page.locator("body");
  if (browserName === "webkit")
    await expect(body).toHaveClass(/esp-body-position-lock/);
  else await expect(body).not.toHaveClass(/esp-body-position-lock/);

  // 見えている候補の最後を選ぶ → キャンセル、を繰り返して、離れた訪問先まで進める。
  const action = page.getByRole("dialog").filter({
    has: page.getByRole("button", { name: /^現在地として移動/ }),
  });
  for (let step = 0; step < 3; step++) {
    await picker
      .locator("button")
      .filter({ hasText: /A-\d+a/ })
      .last()
      .click();
    await expect(action).toBeVisible();
    if (step < 2) {
      await action
        .getByRole("button", { name: "キャンセル", exact: true })
        .click();
      await expect(action).toBeHidden();
    }
  }
  const space = (await action.innerText()).match(/A-\d+a/)?.[0];
  expect(space).toBeTruthy();
  expect(space).not.toBe("A-01a");
  await action.getByRole("button", { name: /^現在地として移動/ }).click();
  // 現在のスペースに未購入の品目があるので、警告の確認が1つ入る。
  const confirm = page.getByRole("button", {
    name: "警告を確認して移動",
    exact: true,
  });
  await expect
    .poll(
      async () => (await confirm.isVisible()) || !(await picker.isVisible()),
    )
    .toBe(true);
  if (await confirm.isVisible()) await confirm.click();
  await expect(picker).toBeHidden();
  await expect(body).not.toHaveClass(/esp-body-position-lock/);

  // 選んだスペースの目印（見出しか行）が、画面の中にある。
  const anchor = page
    .locator(`[data-space-navigation-visit-id^="${space}:"]`)
    .first();
  await expect(anchor).toBeInViewport({ timeout: 10_000 });
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(
    300,
  );
  // 監査 N13（2026-12-26）：選んだスペースは、置き場所ではなく、中身が描かれている。
  // Chromium では、画面の端から 500〜1,000px 先のスペースへ移動すると、そのスペースが
  // 置き場所のまま残っていた（4番とは別の件。計画書 9.7）。移動の準備が行を手放した後
  // （2フレーム後）も描かれたままであることを、少し待ってから見る。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
  await expect
    .poll(() =>
      anchor.evaluate(
        (element) =>
          element.closest('[data-viewport-active="false"]') === null &&
          element.querySelector('[data-viewport-active="false"]') === null,
      ),
    )
    .toBe(true);
});

test("@ios-compat links retain native touch callouts", async ({ page }) => {
  await launch(page);
  const callout = await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "https://example.com/";
    const span = document.createElement("span");
    span.textContent = "URL";
    link.appendChild(span);
    document.body.appendChild(link);
    const value = getComputedStyle(span).getPropertyValue(
      "-webkit-touch-callout",
    );
    link.remove();
    return value;
  });
  // Chromium does not implement the Apple-specific property.
  expect(["", "default"]).toContain(callout);
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`@ios-compat recovery notice preserves ordinary event and settings clicks after reload at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await launch(page, true);
    await restoreEvent(page);
    await page.evaluate(() => {
      localStorage.setItem(
        "esp-unsaved-changes-v1:notice-regression",
        JSON.stringify({
          format: "event-shopping-planner-unsaved-changes",
          version: 1,
          source: "application",
          recordedAt: "2026-11-08T00:00:00.000Z",
          operations: [
            { id: "retained-review", changes: [], canResume: false },
          ],
        }),
      );
    });
    await page.reload();
    const toggle = page.getByRole("button", { name: /救済記録.*を表示/ });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveCSS("position", "static");
    await expect(
      page
        .getByTestId("app-shell-header")
        .getByRole("button", { name: /救済記録.*を表示/ }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const header = document.querySelector(
            '[data-testid="app-shell-header"]',
          )!;
          const height = header.getBoundingClientRect().height;
          const measured = parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(
              "--app-header-height",
            ),
          );
          return Math.abs(height - measured);
        }),
      )
      .toBeLessThan(1);
    await expect(
      page.getByRole("region", { name: "離脱前の未保存操作" }),
    ).toHaveCount(0);
    await page.getByText("iOS互換確認", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "iOS互換確認", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByRole("button", { name: "表示項目の設定" }).click();
    await page
      .locator(".fixed.inset-0.z-40")
      .click({ position: { x: 1, y: 1 } });
    await toggle.click();
    await expect(
      page.getByRole("region", { name: "離脱前の未保存操作" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "記録を保持して最小化" }).click();
    await expect(toggle).toBeVisible();
    expect(
      await page.evaluate(() =>
        localStorage.getItem("esp-unsaved-changes-v1:notice-regression"),
      ),
    ).not.toBeNull();
  });
}
