import { expect, test, type Page } from "@playwright/test";
import type { ShoppingItem } from "../../src/types/item";

// 実行モードの「スペース別」で、「スペースを閉じて次のスペースを展開」や見出しで開いた
// スペースを、画面の真ん中へ送る（docs/execute-space-advance-scroll-plan-20261220.md）。
// 例：ボタンを押し進めても、開いたスペースが下の帯の裏へ隠れず、真ん中に出続ける。

const eventName = "次のスペースを真ん中へ";
const day = "1日目";
const NEXT_BUTTON = "スペースを閉じて次のスペースを展開";
const SPACE_COUNT = 30;
// 10番目のスペースだけ、画面に入りきらない数のアイテムを持つ。
const TALL_SPACE_INDEX = 9;
const TALL_SPACE_ITEM_COUNT = 14;

const spaceNumber = (index: number) => `${String(index + 1).padStart(2, "0")}a`;
const spaceKey = (index: number) => `A-${spaceNumber(index)}`;

const makeItem = (id: string, number: string): ShoppingItem => ({
  id,
  eventDate: day,
  block: "A",
  number,
  circle: `サークル${id}`,
  title: `新刊 ${id}`,
  priorityLevel: "none",
  price: 500,
  quantity: 1,
  // 全部「購入済」にして、どのスペースにもボタンを出す。
  purchaseStatus: "Purchased",
  remarks: "ユーザー登録 エラーが発生しました",
});

const items = Array.from({ length: SPACE_COUNT }, (_, index) =>
  index === TALL_SPACE_INDEX
    ? Array.from({ length: TALL_SPACE_ITEM_COUNT }, (_, itemIndex) =>
        makeItem(`tall-${itemIndex + 1}`, spaceNumber(index)),
      )
    : [makeItem(`space-${index + 1}`, spaceNumber(index))],
).flat();

const backup = {
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-20T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [eventName]: items },
    eventMetadata: {},
    executeModeItems: { [eventName]: { [day]: items.map((item) => item.id) } },
    dayModes: { [eventName]: { [day]: "execute" } },
    mapData: {},
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
  },
};

// 「巡回順」の表示に、区切りの見出しを出すためのデータ。優先度が2種類あると、区切りが
// 2つになり、それぞれに見出しが出る。
const ROUTE_SECTION_ITEM_COUNT = 20;
const routeOrderItems = Array.from(
  { length: ROUTE_SECTION_ITEM_COUNT * 2 },
  (_, index): ShoppingItem => ({
    ...makeItem(`route-${index + 1}`, spaceNumber(index)),
    priorityLevel: index < ROUTE_SECTION_ITEM_COUNT ? "highest" : "none",
    purchaseStatus: "None",
  }),
);
const routeOrderBackup = {
  ...backup,
  data: {
    ...backup.data,
    eventLists: { [eventName]: routeOrderItems },
    executeModeItems: {
      [eventName]: { [day]: routeOrderItems.map((item) => item.id) },
    },
  },
};

async function openExecuteList(
  page: Page,
  { data = backup, grouped = true }: { data?: unknown; grouped?: boolean } = {},
) {
  await page.goto("/");
  await expect(page.locator("#loading-screen")).toBeHidden();
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "execute-space-advance-scroll.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data), "utf8"),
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
  const grouping = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  const groupedNow = Boolean(
    (await grouping.getAttribute("class"))?.includes("bg-blue-600"),
  );
  if (groupedNow !== grouped) await grouping.click();
  if (!grouped) {
    await expect(grouping).not.toHaveClass(/bg-blue-600/);
    return;
  }
  await expect(grouping).toHaveClass(/bg-blue-600/);
  await expect(frame(page, spaceKey(0))).toBeVisible();
}

const frame = (page: Page, key: string) =>
  page.locator(`[data-space-group-frame="${key}"]`);
const heading = (page: Page, key: string) =>
  frame(page, key).locator("[data-space-group-key]");

interface Placement {
  headingTop: number;
  top: number;
  bottom: number;
  center: number;
  bandTop: number;
  bandBottom: number;
  bandCenter: number;
  scrollY: number;
  closed: boolean;
}

// 見える範囲は、画面に実際に出ているものから測る（アプリ上部のヘッダーの下から、
// 画面の下端に固定された帯の上端まで）。
// スペースの枠が DOM に無いときは、null を返す。一覧は、画面から遠いスペースを仮の枠に
// 置き換える。150% で、入りきらないスペースを閉じて画面が大きく戻った直後は、次のスペースが
// 1〜2フレームだけ仮の枠になる（負荷が高いと、もっと長い）。
const readPlacement = (page: Page, key: string): Promise<Placement | null> =>
  page.evaluate((groupKey) => {
    const element = [
      ...document.querySelectorAll<HTMLElement>("[data-space-group-frame]"),
    ].find((candidate) => candidate.dataset.spaceGroupFrame === groupKey);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    // ヘッダーは画面の上端に留まる前提で、その高さを見える範囲の上端にする。100% を超える
    // 倍率では、リストの終わりのほうでヘッダーが上へ流れる（この変更より前からある動き）
    // ので、ヘッダーの下端の位置ではなく、高さで測る。
    const bandTop =
      document
        .querySelector('[data-testid="app-shell-header"]')
        ?.getBoundingClientRect().height ?? 0;
    let footer = document.elementFromPoint(innerWidth / 2, innerHeight - 4);
    while (footer && getComputedStyle(footer).position !== "fixed")
      footer = footer.parentElement;
    const bandBottom = footer?.getBoundingClientRect().top ?? innerHeight;
    return {
      headingTop:
        element.querySelector("[data-space-group-key]")?.getBoundingClientRect()
          .top ?? Number.NaN,
      top: rect.top,
      bottom: rect.bottom,
      center: (rect.top + rect.bottom) / 2,
      bandTop,
      bandBottom,
      bandCenter: (bandTop + bandBottom) / 2,
      scrollY,
      closed:
        element
          .querySelector("[data-space-group-key]")
          ?.hasAttribute("data-item-id") ?? false,
    };
  }, key);

/** 落ち着いた後の位置を読む。スペースの枠が無ければ、失敗にする。 */
const placement = async (page: Page, key: string): Promise<Placement> => {
  const at = await readPlacement(page, key);
  if (!at) throw new Error(`space not found: ${key}`);
  return at;
};

type Kind = "middle" | "top-edge" | "tall";

/** 開いたスペースが、決めた位置にあるか。位置の種類を返す。 */
const settledKind = async (page: Page, key: string): Promise<Kind> => {
  let kind: Kind | "moving" = "moving";
  await expect
    .poll(
      async () => {
        const at = await readPlacement(page, key);
        // 枠がまだ描き直されていない間は、待つ（その場で失敗にしない）。
        if (!at || at.closed) return (kind = "moving");
        if (at.bottom - at.top > at.bandBottom - at.bandTop - 16)
          // 入りきらないスペースは、見出しをヘッダーのすぐ下（すき間 8）へ置く。
          return (kind =
            Math.abs(at.top - (at.bandTop + 8)) <= 2 ? "tall" : "moving");
        if (Math.abs(at.center - at.bandCenter) <= 2) return (kind = "middle");
        // リストの最初のほうは、上へ送る余地が無い。一番上のまま、上から順に開く。
        return (kind =
          at.scrollY === 0 && at.center < at.bandCenter
            ? "top-edge"
            : "moving");
      },
      { message: `${key} が決めた位置に来ること` },
    )
    .not.toBe("moving");
  return kind as Kind;
};

const pressNext = (page: Page, key: string) =>
  frame(page, key).getByRole("button", { name: NEXT_BUTTON }).click();

async function setZoom(page: Page, percent: string) {
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTitle("表示項目の設定", { exact: true }).click();
  const zoomSelect = page.locator("#app-display-zoom");
  await expect(zoomSelect).toBeVisible();
  await zoomSelect.selectOption(percent);
  await expect(zoomSelect).toHaveValue(percent);
  await page
    .locator("div.fixed.inset-0.z-40")
    .click({ position: { x: 1, y: 1 } });
  await expect(zoomSelect).toBeHidden();
}

/** 先頭から最後まで押し進めて、開いたスペースの位置の種類を順に返す。 */
async function advanceThroughList(page: Page): Promise<Kind[]> {
  const kinds: Kind[] = [];
  for (let index = 0; index < SPACE_COUNT - 1; index++) {
    await pressNext(page, spaceKey(index));
    const next = spaceKey(index + 1);
    const kind = await settledKind(page, next);
    kinds.push(kind);
    const at = await placement(page, next);
    // 見出しは、いつも見える範囲の中にある（下の帯の裏へ隠れない）。
    expect(at.top, `${next} の見出しの位置`).toBeGreaterThanOrEqual(
      at.bandTop - 1,
    );
    // 見出しは、スペースの一番上にある（アイテムやボタンの上へ重ならない）。
    expect(
      Math.abs(at.headingTop - at.top),
      `${next} の見出しのずれ`,
    ).toBeLessThanOrEqual(1);
    // 入りきるスペースは、ボタンまで全部が見える範囲に入る。
    if (kind !== "tall")
      expect(at.bottom, `${next} の下端`).toBeLessThanOrEqual(
        at.bandBottom + 1,
      );
  }
  return kinds;
}

const expectFixedInMiddleAfterTopEdge = (kinds: readonly Kind[]) => {
  const firstMiddle = kinds.indexOf("middle");
  // 最初のほうだけが「上から順」で、真ん中に届いた後は、最後のスペースまで真ん中に出る
  // （入りきらないスペースは、見出しを上へ寄せる）。
  expect(firstMiddle).toBeGreaterThan(0);
  expect(kinds.slice(0, firstMiddle).every((kind) => kind === "top-edge")).toBe(
    true,
  );
  expect(kinds.slice(firstMiddle)).not.toContain("top-edge");
  expect(kinds[TALL_SPACE_INDEX - 1]).toBe("tall");
  expect(kinds.filter((kind) => kind === "tall")).toHaveLength(1);
  // 最後のスペースも、下の余白があるので、真ん中に出る。
  expect(kinds.at(-1)).toBe("middle");
};

test.describe("execute mode: the opened space stays in the middle", () => {
  test("PC width: pressing the button through the whole list", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1024, height: 768 });
    await openExecuteList(page);

    const kinds = await advanceThroughList(page);
    expectFixedInMiddleAfterTopEdge(kinds);

    // 最後のスペースには、次へ進むボタンが無い。
    await expect(
      frame(page, spaceKey(SPACE_COUNT - 1)).getByRole("button", {
        name: NEXT_BUTTON,
      }),
    ).toHaveCount(0);
    // スペース一覧の現在地は、開いたスペース（最後）になる。
    await page.getByRole("button", { name: "スペース一覧を開く" }).click();
    await expect(
      page.getByText(`${SPACE_COUNT} / ${SPACE_COUNT} 訪問`),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("smartphone width: pressing the button through the whole list", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openExecuteList(page);

    const kinds = await advanceThroughList(page);
    expectFixedInMiddleAfterTopEdge(kinds);
  });

  test("the space is in place in the same frame as the list changes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openExecuteList(page);
    // 真ん中に届く所まで進める（入りきらないスペースの先）。
    for (let index = 0; index < 14; index++) {
      await pressNext(page, spaceKey(index));
      await settledKind(page, spaceKey(index + 1));
    }

    const current = spaceKey(14);
    const next = spaceKey(15);
    // 描画のたびに、「いまのスペースが畳まれたか」と「次のスペースの真ん中の位置」を記録する。
    await page.evaluate(
      ([currentKey, nextKey]) => {
        const find = (key: string) =>
          [
            ...document.querySelectorAll<HTMLElement>(
              "[data-space-group-frame]",
            ),
          ].find((candidate) => candidate.dataset.spaceGroupFrame === key);
        const samples: { closed: boolean; center: number }[] = [];
        Object.assign(window, { __spaceRevealSamples: samples });
        const sample = () => {
          const currentFrame = find(currentKey);
          const nextFrame = find(nextKey);
          if (currentFrame && nextFrame) {
            const rect = nextFrame.getBoundingClientRect();
            samples.push({
              closed:
                currentFrame
                  .querySelector("[data-space-group-key]")
                  ?.hasAttribute("data-item-id") ?? false,
              center: (rect.top + rect.bottom) / 2,
            });
          }
          if (samples.length < 30) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      [current, next],
    );
    await pressNext(page, current);
    await page.waitForFunction(
      () =>
        (window as unknown as { __spaceRevealSamples: unknown[] })
          .__spaceRevealSamples.length >= 30,
    );
    const samples = await page.evaluate(
      () =>
        (
          window as unknown as {
            __spaceRevealSamples: { closed: boolean; center: number }[];
          }
        ).__spaceRevealSamples,
    );
    const { bandCenter } = await placement(page, next);
    const afterChange = samples.filter((sample) => sample.closed);
    expect(afterChange.length).toBeGreaterThan(0);
    // 畳まれた後の描画では、最初から真ん中にある（ずれた位置が、1回も画面に出ない）。
    for (const sample of afterChange)
      expect(Math.abs(sample.center - bandCenter)).toBeLessThanOrEqual(2);
  });

  test("pressing a closed heading moves that space to the middle", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openExecuteList(page);
    await page
      .locator("main")
      .getByRole("button", { name: "全て折りたたむ", exact: true })
      .click();
    await expect(heading(page, spaceKey(0))).toHaveAttribute("data-item-id");

    // 畳んである18番目の見出しを押して開く。
    const key = spaceKey(17);
    await heading(page, key).scrollIntoViewIfNeeded();
    await heading(page, key).click();
    expect(await settledKind(page, key)).toBe("middle");

    // 開いている見出しを押して畳むときは、画面を動かさない。
    const before = await placement(page, key);
    await heading(page, key).click();
    await expect(heading(page, key)).toHaveAttribute("data-item-id");
    const after = await placement(page, key);
    expect(after.scrollY).toBe(before.scrollY);
    expect(after.top).toBeCloseTo(before.top, 0);
  });

  test("keyboard: Enter on the button moves the next space too", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openExecuteList(page);
    // 入りきらないスペースの先まで進めてから、keyboard で押す。
    for (let index = 0; index < 12; index++) {
      await pressNext(page, spaceKey(index));
      await settledKind(page, spaceKey(index + 1));
    }

    for (let index = 12; index < 16; index++) {
      const button = frame(page, spaceKey(index)).getByRole("button", {
        name: NEXT_BUTTON,
      });
      await button.focus();
      await expect(button).toBeFocused();
      await page.keyboard.press("Enter");
      expect(await settledKind(page, spaceKey(index + 1))).toBe("middle");
    }
    // Tab で、開いたスペースの中の操作へ進める（focus が画面の外へ行かない）。
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const rect = document.activeElement?.getBoundingClientRect();
      return rect
        ? {
            top: rect.top,
            bottom: rect.bottom,
            tag: document.activeElement?.tagName,
          }
        : null;
    });
    expect(focused?.tag).not.toBe("BODY");
    expect(focused?.top).toBeGreaterThanOrEqual(0);
    expect(focused?.bottom).toBeLessThanOrEqual(768);
  });

  // 100% を超える倍率では、画面を送ると見出しがスペースの下へずれていた（見出しがボタンに
  // 重なり、押せなかった）。倍率を変えても、同じ位置に出て、見出しがずれないこと。
  for (const zoom of ["75", "125", "150"])
    test(`the position holds at a ${zoom}% display scale`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await openExecuteList(page);
      await setZoom(page, zoom);

      const kinds = await advanceThroughList(page);
      expect(kinds.at(-1)).toBe("middle");
      expect(kinds.slice(kinds.indexOf("middle"))).not.toContain("top-edge");
    });
});

// 100% を超える倍率では、多くのスペースを開いたままリストの終わりまで送ると、アプリ上部の
// ヘッダーが画面の上へ流れて消えていた（拡大した枠が、layout の箱より下へはみ出すため）。
test.describe("the app header stays in place above 100% display scale", () => {
  for (const { label, width, height } of [
    { label: "PC", width: 1024, height: 768 },
    { label: "smartphone", width: 375, height: 812 },
  ])
    for (const zoom of ["125", "150"])
      test(`${label} width, ${zoom}%: the header stays at the top to the end of the list`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await openExecuteList(page);
        await setZoom(page, zoom);

        // 全部のスペースを開いたまま、一番下まで、少しずつ送る。
        const samples = await page.evaluate(async () => {
          const header = document.querySelector(
            '[data-testid="app-shell-header"]',
          )!;
          const seen: { scrollY: number; top: number }[] = [];
          // 後から描かれるスペースで全体の高さが変わるので、送れなくなるまで送る。
          for (let previous = -1; scrollY !== previous; ) {
            previous = scrollY;
            seen.push({ scrollY, top: header.getBoundingClientRect().top });
            scrollBy(0, innerHeight / 2);
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
          }
          return {
            end: document.documentElement.scrollHeight - innerHeight,
            innerHeight,
            seen,
          };
        });
        // 変更前にヘッダーが流れた長さ（画面の高さの何倍も）を、一番下まで送ったこと。
        expect(samples.end).toBeGreaterThan(samples.innerHeight * 3);
        expect(samples.seen.at(-1)!.scrollY).toBeGreaterThan(samples.end - 2);
        for (const sample of samples.seen)
          expect(
            Math.abs(sample.top),
            `scrollY ${sample.scrollY} でのヘッダーの上端`,
          ).toBeLessThanOrEqual(1);
      });

  test("edit mode still does not scroll the window at 125% and 150%", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openExecuteList(page);
    await page.getByRole("button", { name: "編集モード", exact: true }).click();
    await expect(page.locator("[data-list-scroll-container]")).toHaveCount(2);
    for (const zoom of ["125", "150"]) {
      await setZoom(page, zoom);
      const extent = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight,
      }));
      expect(
        extent.scrollHeight,
        `${zoom}% の画面全体の高さ`,
      ).toBeLessThanOrEqual(extent.innerHeight + 1);
    }
  });
});

// 実行モードの「巡回順」の表示（「スペース別」を切った表示）の、区切りの見出し。100% を超える
// 倍率では、画面を送った分だけ、上へ留める位置がずれ、見出しが画面の中ほどに浮いて、
// アイテムに重なっていた。
test.describe("execute mode, route order: the section headings stay in place", () => {
  interface HeadingSample {
    scrollY: number;
    text: string;
    top: number;
    sectionTop: number;
    sectionBottom: number;
  }

  // 画面の高さの半分ずつ、一番下まで送り、描かれている区切りの見出しの位置を読む。
  const readHeadings = (page: Page) =>
    page.evaluate(async () => {
      const seen: HeadingSample[] = [];
      for (let previous = -1; scrollY !== previous; ) {
        previous = scrollY;
        for (const element of document.querySelectorAll(
          ".esp-list-sticky-header",
        )) {
          const section = element.parentElement!.getBoundingClientRect();
          seen.push({
            scrollY,
            text: element.textContent!.trim(),
            top: element.getBoundingClientRect().top,
            sectionTop: section.top,
            sectionBottom: section.bottom,
          });
        }
        scrollBy(0, innerHeight / 2);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
      return { innerHeight, scrollY, seen };
    });

  // 区切りの上端が画面の上へ出て、区切りの続きがまだ画面にある所（見出しを上へ留める所）。
  const whereHeadingWouldPin = (
    samples: Awaited<ReturnType<typeof readHeadings>>,
  ) =>
    samples.seen.filter(
      (sample) =>
        sample.sectionTop < -1 &&
        sample.sectionBottom > samples.innerHeight / 2,
    );

  for (const { label, width, height } of [
    { label: "PC", width: 1024, height: 768 },
    { label: "smartphone", width: 375, height: 812 },
  ])
    for (const zoom of ["125", "150"])
      test(`${label} width, ${zoom}%: a heading stays at the top of its section`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await openExecuteList(page, { data: routeOrderBackup, grouped: false });
        await setZoom(page, zoom);

        const samples = await readHeadings(page);
        // 画面の何枚分も送ったこと、区切りの見出しが2つあること、留める所を通ったこと。
        expect(samples.scrollY).toBeGreaterThan(samples.innerHeight * 2);
        expect(new Set(samples.seen.map((sample) => sample.text)).size).toBe(2);
        expect(whereHeadingWouldPin(samples).length).toBeGreaterThan(0);
        for (const sample of samples.seen)
          expect(
            Math.abs(sample.top - sample.sectionTop),
            `scrollY ${sample.scrollY} での「${sample.text}」のずれ`,
          ).toBeLessThanOrEqual(1);
      });

  test("100%: a heading is still pinned to the top of the window", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openExecuteList(page, { data: routeOrderBackup, grouped: false });

    const samples = await readHeadings(page);
    // 区切りの途中では、見出しは、画面の一番上に留まる（アプリ上部のヘッダーの裏）。
    const pinned = whereHeadingWouldPin(samples);
    expect(pinned.length).toBeGreaterThan(0);
    for (const sample of pinned)
      expect(
        Math.abs(sample.top),
        `scrollY ${sample.scrollY} での「${sample.text}」の上端`,
      ).toBeLessThanOrEqual(1);
  });
});
