import { expect, test, type Page } from "@playwright/test";

// 編集モードの列ごとのスクロールと、列の見出しの折りたたみ
// （docs/edit-mode-column-scroll-plan-20261220.md の ECS-DEC-2〜6）。
test.use({ hasTouch: true, video: "off", trace: "off" });

const eventName = "列ごとのスクロール";
const firstDay = "1日目";
const secondDay = "2日目";
type Column = "execute" | "candidate";

const makeItem = (id: string, day: string, block: string, number: number) => ({
  id,
  eventDate: day,
  circle: id,
  title: "ユーザー登録",
  block,
  number: String(number),
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "エラーが発生しました",
  priorityLevel: "none",
});

function fixture() {
  const execute = Array.from({ length: 40 }, (_, i) =>
    makeItem(`e${i}`, firstDay, i < 20 ? "A" : "B", i + 1),
  );
  const candidate = Array.from({ length: 40 }, (_, i) =>
    makeItem(`c${i}`, firstDay, ["A", "B", "C"][i % 3], i + 100),
  );
  const second = Array.from({ length: 3 }, (_, i) =>
    makeItem(`s${i}`, secondDay, "A", i + 1),
  );
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-12-20T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [eventName]: [...execute, ...candidate, ...second] },
      eventMetadata: {},
      executeModeItems: {
        [eventName]: {
          [firstDay]: execute.map((item) => item.id),
          [secondDay]: [],
        },
      },
      dayModes: { [eventName]: { [firstDay]: "edit", [secondDay]: "edit" } },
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
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "edit-column-scroll.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(fixture()), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden({ timeout: 60000 });
  await expect(
    page.getByRole("heading", { name: eventName, exact: true }),
  ).toBeVisible();
  await expect(scroller(page, "execute")).toBeVisible();
  await expect(scroller(page, "candidate")).toBeVisible();
}

const scroller = (page: Page, column: Column) =>
  page.locator(`[data-list-scroll-container="${column}"]`);
const header = (page: Page, column: Column) =>
  page.locator(`[data-edit-column-header="${column}"]`);
const toggle = (page: Page, column: Column) =>
  page.locator(`[data-edit-column-header-toggle="${column}"]`);
const card = (page: Page, id: string) =>
  page.locator(
    `[data-item-id="${id}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
  );
const scrollTop = (page: Page, column: Column) =>
  scroller(page, column).evaluate((element) => element.scrollTop);
const box = async (page: Page, column: Column) =>
  (await scroller(page, column).boundingBox())!;

/**
 * 列を最後まで送る。行は見える所へ来てから描かれ、描かれると高さが変わるので、
 * 下の端に着いたまま変わらなくなるまで、送り直す。
 */
async function scrollToEnd(page: Page, column: Column) {
  await scroller(page, column).evaluate(async (element) => {
    let stable = 0;
    for (let frame = 0; frame < 120 && stable < 5; frame++) {
      const before = element.scrollHeight;
      element.scrollTop = element.scrollHeight;
      await new Promise(requestAnimationFrame);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const atEnd =
        element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
      stable = atEnd && element.scrollHeight === before ? stable + 1 : 0;
    }
  });
}
async function pageScroll(page: Page) {
  return page.evaluate(() => ({
    scrollY: window.scrollY,
    scrollable:
      document.documentElement.scrollHeight -
      document.documentElement.clientHeight,
  }));
}

async function wheelOver(page: Page, column: Column, deltaY: number) {
  const bounds = await box(page, column);
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.wheel(0, deltaY);
}

/** 見出しの下端と一覧の上端のあいだに、すき間以上の重なりが無いこと。 */
async function expectHeaderAboveList(page: Page, column: Column) {
  const headerBox = (await header(page, column).boundingBox())!;
  const listBox = await box(page, column);
  expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(listBox.y + 1);
  await expect(header(page, column)).toBeInViewport({ ratio: 1 });
}

test.describe("PC の表示", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("実行列と候補列は別々にスクロールし、見出しは残る", async ({ page }) => {
    await restore(page);
    // 画面全体はスクロールしない。
    expect(await pageScroll(page)).toEqual({ scrollY: 0, scrollable: 0 });

    await wheelOver(page, "candidate", 1500);
    await expect.poll(() => scrollTop(page, "candidate")).toBeGreaterThan(500);
    expect(await scrollTop(page, "execute")).toBe(0);
    expect((await pageScroll(page)).scrollY).toBe(0);
    await expectHeaderAboveList(page, "execute");
    await expectHeaderAboveList(page, "candidate");
    await expect(
      page.getByRole("heading", { name: "実行リストアイテム", exact: true }),
    ).toBeInViewport();
    await expect(
      page.getByRole("heading", { name: "候補アイテム", exact: true }),
    ).toBeInViewport();
    // 候補列の見出しの中のブロックのボタンも、そのまま押せる位置にある。
    await expect(
      header(page, "candidate").getByRole("button", { name: "A", exact: true }),
    ).toBeInViewport();

    const candidateBefore = await scrollTop(page, "candidate");
    await wheelOver(page, "execute", 900);
    await expect.poll(() => scrollTop(page, "execute")).toBeGreaterThan(300);
    expect(await scrollTop(page, "candidate")).toBe(candidateBefore);
    expect((await pageScroll(page)).scrollY).toBe(0);
  });

  // 2列の高さは、main の上下の余白を --app-main-content-padding で引いて決める。
  // main の実際の余白（p-4／sm:p-6／lg:p-8）がこの値と食い違うと、2列の下にすき間が
  // でき、マップを選ぶ行があるときに、ヘッダーが画面の上端まで届かなくなる。
  for (const width of [1280, 800, 600]) {
    test(`main の余白は、高さの計算に使う値と同じである: 幅 ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      await restore(page);
      const padding = await page.evaluate(() => {
        const main = document.querySelector("main")!;
        const probe = document.createElement("div");
        probe.style.paddingTop = "var(--app-main-content-padding)";
        probe.style.paddingBottom = "var(--footer-height, 0px)";
        main.append(probe);
        const expected = getComputedStyle(probe).paddingTop;
        const footer = getComputedStyle(probe).paddingBottom;
        probe.remove();
        const style = getComputedStyle(main);
        return {
          expected,
          footer,
          top: style.paddingTop,
          bottom: style.paddingBottom,
        };
      });
      expect(padding.top).toBe(padding.expected);
      expect(padding.bottom).toBe(padding.expected);
      // 2列の枠の下端は、画面の下端（フッターがあれば、その上）から、余白の分だけ上に
      // ある（すき間が増えない）。
      const frame = (await page.locator(".esp-edit-zoom-frame").boundingBox())!;
      const below = 720 - parseFloat(padding.footer) - (frame.y + frame.height);
      expect(
        Math.abs(below - parseFloat(padding.expected)),
      ).toBeLessThanOrEqual(1);
    });
  }

  test("どちらの列も、最後のアイテムまで送れる", async ({ page }) => {
    await restore(page);
    // 候補列は、ブロック→番号の順に並ぶ。最後は、C ブロックの c38 である。
    for (const [column, id] of [
      ["execute", "e39"],
      ["candidate", "c38"],
    ] as const) {
      await scrollToEnd(page, column);
      await expect(card(page, id)).toBeInViewport({ ratio: 1 });
      const bounds = await box(page, column);
      const cardBox = (await card(page, id).boundingBox())!;
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(
        bounds.y + bounds.height,
      );
    }
    expect((await pageScroll(page)).scrollY).toBe(0);
  });

  for (const zoom of ["50", "150"] as const)
    test(`表示倍率 ${zoom}% でも、画面全体は送れず、列は画面の中に収まる`, async ({
      page,
    }) => {
      await restore(page);
      await page
        .getByRole("button", { name: "メインメニュー", exact: true })
        .click();
      await page.getByTitle("表示項目の設定", { exact: true }).click();
      await page.getByLabel("画面の表示倍率").selectOption(zoom);
      await page
        .locator("div.fixed.inset-0.z-40")
        .first()
        .click({ position: { x: 2, y: 100 } });
      await expect
        .poll(() => pageScroll(page))
        .toEqual({ scrollY: 0, scrollable: 0 });
      const viewport = page.viewportSize()!;
      for (const [column, id] of [
        ["execute", "e39"],
        ["candidate", "c38"],
      ] as const) {
        await expectHeaderAboveList(page, column);
        const bounds = await box(page, column);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
        // 列の下の端は、画面の下の端の近くまで使う。
        expect(bounds.y + bounds.height).toBeGreaterThan(viewport.height - 60);
        await scrollToEnd(page, column);
        await expect(card(page, id)).toBeInViewport({ ratio: 1 });
      }
      expect(await pageScroll(page)).toEqual({ scrollY: 0, scrollable: 0 });
    });

  test("表示倍率を変えても、見ていた行は列の中に残る", async ({ page }) => {
    await restore(page);
    await wheelOver(page, "candidate", 2500);
    await wheelOver(page, "execute", 1800);
    await expect.poll(() => scrollTop(page, "candidate")).toBeGreaterThan(900);
    await expect.poll(() => scrollTop(page, "execute")).toBeGreaterThan(600);
    // 列の見える範囲の中で、いちばん上にある行（上端が見えているもの）。
    const firstVisible = (column: Column) =>
      scroller(page, column).evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          Array.from(
            element.querySelectorAll<HTMLElement>(
              "[data-item-id]:not([data-space-group-key])",
            ),
          )
            .filter((row) => row.getBoundingClientRect().top >= bounds.top)
            .sort(
              (a, b) =>
                a.getBoundingClientRect().top - b.getBoundingClientRect().top,
            )[0]?.dataset.itemId ?? null
        );
      });
    await page.evaluate(
      () => new Promise((resolve) => setTimeout(resolve, 200)),
    );
    const anchors = {
      execute: (await firstVisible("execute"))!,
      candidate: (await firstVisible("candidate"))!,
    };
    expect(anchors.execute).not.toBe("e0");
    expect(anchors.candidate).not.toBe("c0");

    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page.getByTitle("表示項目の設定", { exact: true }).click();
    await page.getByLabel("画面の表示倍率").selectOption("75");
    await page
      .locator("div.fixed.inset-0.z-40")
      .first()
      .click({ position: { x: 2, y: 100 } });

    for (const column of ["execute", "candidate"] as const) {
      const row = card(page, anchors[column]);
      await expect(row).toBeInViewport();
      const bounds = await box(page, column);
      const rowBox = (await row.boundingBox())!;
      expect(rowBox.y + rowBox.height).toBeGreaterThan(bounds.y);
      expect(rowBox.y).toBeLessThan(bounds.y + bounds.height);
    }
    expect((await pageScroll(page)).scrollY).toBe(0);
  });

  test("見出しは列ごとに畳め、開閉をこの端末で覚える", async ({ page }) => {
    await restore(page);
    // 最初は、どちらも開いている。
    await expect(toggle(page, "execute")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(toggle(page, "candidate")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const openList = await box(page, "candidate");
    const executeList = await box(page, "execute");

    // ブロックで絞り込んでから、候補列だけを畳む。
    await header(page, "candidate")
      .getByRole("button", { name: "B", exact: true })
      .click();
    await toggle(page, "candidate").click();
    await expect(toggle(page, "candidate")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(header(page, "candidate")).toHaveAttribute(
      "data-collapsed",
      "true",
    );
    await expect(page.getByText("ブロックでフィルタ:")).toBeHidden();
    await expect(
      header(page, "candidate").getByRole("button", { name: "B", exact: true }),
    ).toHaveCount(0);
    // 畳んだ行には、名前と、絞り込みの数だけを残す。
    await expect(
      page.getByRole("heading", { name: /^候補アイテム/ }),
    ).toBeVisible();
    await expect(
      header(page, "candidate").locator(
        '[data-edit-column-header-note="block-filter"]',
      ),
    ).toHaveText("絞込 1");
    // 絞り込みは、畳んでも効いたままである。
    await expect(card(page, "c1")).toBeVisible();
    await expect(card(page, "c0")).toHaveCount(0);
    // 畳んだ分だけ、候補の一覧が広くなる。実行列は変わらない。
    const collapsedList = await box(page, "candidate");
    expect(collapsedList.y).toBeLessThan(openList.y - 40);
    expect(collapsedList.height).toBeGreaterThan(openList.height + 40);
    expect(await box(page, "execute")).toEqual(executeList);
    await expect(toggle(page, "execute")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(
      page.getByRole("button", { name: "全て折りたたむ", exact: true }),
    ).toHaveCount(0);
    await expectHeaderAboveList(page, "candidate");

    // 開き直すと、絞り込みのボタンが戻る。
    await toggle(page, "candidate").click();
    await expect(page.getByText("ブロックでフィルタ:")).toBeVisible();
    await expect(
      header(page, "candidate").locator("[data-edit-column-header-note]"),
    ).toHaveCount(0);
    await toggle(page, "candidate").click();
    await toggle(page, "execute").click();
    await expect(
      page.getByRole("button", { name: "スペース別", exact: true }),
    ).toHaveCount(0);

    // 読み込み直しても、列ごとの開閉を覚えている。
    await toggle(page, "execute").click();
    await page.reload();
    await page.getByText(eventName, { exact: true }).click();
    await expect(toggle(page, "candidate")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(toggle(page, "execute")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  test("日付やモードを切り替えて戻ると、両方の列は先頭から表示する", async ({
    page,
  }) => {
    await restore(page);
    await wheelOver(page, "candidate", 1200);
    await wheelOver(page, "execute", 1200);
    await expect.poll(() => scrollTop(page, "candidate")).toBeGreaterThan(300);
    await expect.poll(() => scrollTop(page, "execute")).toBeGreaterThan(300);

    await page.getByRole("button", { name: /^2日目/ }).click();
    await expect(card(page, "s0")).toBeVisible();
    await page.getByRole("button", { name: /^1日目/ }).click();
    await expect(card(page, "e0")).toBeVisible();
    expect(await scrollTop(page, "execute")).toBe(0);
    expect(await scrollTop(page, "candidate")).toBe(0);

    await wheelOver(page, "candidate", 1200);
    await expect.poll(() => scrollTop(page, "candidate")).toBeGreaterThan(300);
    await page.getByTitle("実行モード", { exact: true }).click();
    await expect(scroller(page, "candidate")).toHaveCount(0);
    await page.getByTitle("編集モード", { exact: true }).click();
    await expect(card(page, "c0")).toBeVisible();
    expect(await scrollTop(page, "candidate")).toBe(0);
    expect(await scrollTop(page, "execute")).toBe(0);
  });

  for (const input of ["native", "touch"] as const)
    test(`ドラッグ中に下の端へ寄せると、その列だけが流れる: ${input}`, async ({
      page,
    }) => {
      await restore(page);
      // 候補のアイテムを掴み、実行列の下の端へ寄せる。
      const edge = await page.evaluate(async (input) => {
        const source = document.querySelector<HTMLElement>(
          '[data-item-id="c0"]:not([data-space-group-key])',
        )!;
        const sourceRect = source.getBoundingClientRect();
        const startPoint = {
          clientX: sourceRect.left + 20,
          clientY: sourceRect.top + 30,
        };
        const state = window as unknown as { __edgeTransfer: DataTransfer };
        if (input === "native") {
          state.__edgeTransfer = new DataTransfer();
          source.dispatchEvent(
            new DragEvent("dragstart", {
              bubbles: true,
              cancelable: true,
              dataTransfer: state.__edgeTransfer,
              ...startPoint,
            }),
          );
        } else {
          const finger = new Touch({
            identifier: 1,
            target: source,
            ...startPoint,
          });
          source.dispatchEvent(
            new TouchEvent("touchstart", {
              bubbles: true,
              cancelable: true,
              touches: [finger],
              changedTouches: [finger],
            }),
          );
          // 長押しでドラッグが始まるのを待つ。
          for (
            let frame = 0;
            frame < 120 && !document.querySelector(".esp-shopping-touch-clone");
            frame++
          )
            await new Promise(requestAnimationFrame);
        }
        const execute = document.querySelector<HTMLElement>(
          '[data-list-scroll-container="execute"]',
        )!;
        const bounds = execute.getBoundingClientRect();
        const point = {
          clientX: bounds.left + bounds.width / 2,
          clientY: Math.min(bounds.bottom, window.innerHeight) - 30,
        };
        const send = (clientY: number) => {
          if (input === "native") {
            const target =
              document.elementFromPoint(point.clientX, clientY) ?? execute;
            target.dispatchEvent(
              new DragEvent("dragover", {
                bubbles: true,
                cancelable: true,
                dataTransfer: state.__edgeTransfer,
                clientX: point.clientX,
                clientY,
              }),
            );
          } else {
            const finger = new Touch({
              identifier: 1,
              target: source,
              clientX: point.clientX,
              clientY,
            });
            source.dispatchEvent(
              new TouchEvent("touchmove", {
                bubbles: true,
                cancelable: true,
                touches: [finger],
                changedTouches: [finger],
              }),
            );
          }
        };
        for (let step = 0; step < 12; step++) {
          send(point.clientY);
          await new Promise(requestAnimationFrame);
        }
        // 端の外（列のまん中）へ戻して、流れを止める。
        send((bounds.top + Math.min(bounds.bottom, window.innerHeight)) / 2);
        await new Promise(requestAnimationFrame);
        return {
          execute: execute.scrollTop,
          candidate: document.querySelector<HTMLElement>(
            '[data-list-scroll-container="candidate"]',
          )!.scrollTop,
          page: window.scrollY,
        };
      }, input);
      expect(edge.execute).toBeGreaterThan(0);
      expect(edge.candidate).toBe(0);
      expect(edge.page).toBe(0);
      // 止めた後は、流れ続けない。
      const settled = await scrollTop(page, "execute");
      await page.evaluate(
        () => new Promise((resolve) => setTimeout(resolve, 200)),
      );
      expect(await scrollTop(page, "execute")).toBe(settled);
    });
});

test.describe("スマートフォンモード", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("複数選択の帯が出ていても、最後のアイテムは帯の上まで送れる", async ({
    page,
  }) => {
    await restore(page);
    await card(page, "c0")
      .locator('input[type="checkbox"]')
      .evaluate((box: HTMLInputElement) => box.click());
    const bar = page.locator("[data-hides-saved-status]");
    await expect(bar).toBeVisible();
    for (const [column, id] of [
      ["execute", "e39"],
      ["candidate", "c38"],
    ] as const) {
      await scrollToEnd(page, column);
      await expect(card(page, id)).toBeInViewport({ ratio: 1 });
      const cardBox = (await card(page, id).boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(barBox.y);
    }
  });

  test("見出しを畳むと1行になり、一覧が広くなる", async ({ page }) => {
    await restore(page);
    expect(await pageScroll(page)).toEqual({ scrollY: 0, scrollable: 0 });
    // 最初は開いている（ECS-DEC-4）。
    await expect(toggle(page, "execute")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(toggle(page, "candidate")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expectHeaderAboveList(page, "execute");
    await expectHeaderAboveList(page, "candidate");
    const openCandidate = await box(page, "candidate");
    const openHeader = (await header(page, "candidate").boundingBox())!;

    await toggle(page, "execute").click();
    await toggle(page, "candidate").click();
    // 畳んだ行は、短い名前と、開くボタンだけになる。
    await expect(
      page.getByRole("heading", { name: "実行リスト", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "候補", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("ブロックでフィルタ:")).toBeHidden();
    const collapsedHeader = (await header(page, "candidate").boundingBox())!;
    expect(collapsedHeader.height).toBeLessThan(60);
    expect(collapsedHeader.height).toBeLessThan(openHeader.height - 40);
    const collapsedCandidate = await box(page, "candidate");
    expect(collapsedCandidate.height).toBeGreaterThan(
      openCandidate.height + 40,
    );
    // 2列の一覧の上端がそろう（どちらも1行）。
    expect(
      Math.abs((await box(page, "execute")).y - collapsedCandidate.y),
    ).toBeLessThanOrEqual(1);
    expect(await pageScroll(page)).toEqual({ scrollY: 0, scrollable: 0 });

    // 畳んだままでも、列は別々にスクロールする。
    await scroller(page, "candidate").evaluate((element) => {
      element.scrollTop = 600;
    });
    expect(await scrollTop(page, "candidate")).toBe(600);
    expect(await scrollTop(page, "execute")).toBe(0);
    await expectHeaderAboveList(page, "execute");
    await expectHeaderAboveList(page, "candidate");

    // 開くと、長い名前とブロックのボタンが戻る。
    await toggle(page, "candidate").click();
    await expect(
      page.getByRole("heading", { name: "候補アイテム", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("ブロックでフィルタ:")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "実行リスト", exact: true }),
    ).toBeVisible();
  });
});
