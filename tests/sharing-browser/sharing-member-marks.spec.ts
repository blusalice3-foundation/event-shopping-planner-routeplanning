import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closePanel,
  closeSyncPanel,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  resetServer,
  restoreEvent,
  signIn,
  syncIcon,
} from "./sharingDevices";

// The marks of the items other members hold in their execute lists, and the
// filter of the candidate list (SHR-DEC-034/035), between two browsers,
// against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a. The host holds the
// first in its execute list, the member the first and the second.

const synced = (page: Page) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced");
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const markOf = (scope: Locator): Locator =>
  scope.getByTestId("sharing-placement-mark");
const filterButton = (page: Page): Locator =>
  page.getByTestId("sharing-placement-filter-button");

test.beforeEach(resetServer);

/**
 * Two devices in one room: the host holds item 1 in its execute list, the
 * member the items 1 and 2.
 */
const shareWithExecuteLists = async (browser: Browser) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  // The host shares the event with its maps; its execute list holds item 1.
  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(host.page, EVENT, "item", true, true, false, [1]);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  // Before the room exists, the host is told that its execute list is shown.
  await expect(create).toContainText(
    "実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。",
  );
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  // The member holds the items 1 and 2 in its execute list.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, true, false, [1, 2]);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await expect(join).toContainText(
    "実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。",
  );
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);
  return { host, member, errors, invite };
};

test("a device marks what another member holds, hides it from the candidates on request, and keeps the choice", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareWithExecuteLists(browser);

  // The host's lists, both columns.
  await host.page.getByTitle("編集モード", { exact: true }).click();
  // Item 2 is a candidate of the host that the member holds: a mark, which
  // says whose list it is in. Item 3 is held by no one.
  await expect(markOf(row(host.page, 2))).toHaveAccessibleName(
    `${MEMBER_NAME}さんの実行リストに入っています`,
    { timeout: 30_000 },
  );
  await expect(markOf(row(host.page, 3))).toHaveCount(0);
  // Item 1 is in both execute lists: the mark of the host's own row says so.
  await expect(markOf(row(host.page, 1))).toHaveAccessibleName(
    `${MEMBER_NAME}さんの実行リストにも入っています`,
  );
  await expect(markOf(row(host.page, 1))).toContainText("重複");

  // The same on the member's device, the other way round: the host holds
  // item 1 only.
  await member.page.getByTitle("編集モード", { exact: true }).click();
  await expect(markOf(row(member.page, 1))).toHaveAccessibleName(
    `${HOST_NAME}さんの実行リストにも入っています`,
    { timeout: 30_000 },
  );
  await expect(markOf(row(member.page, 2))).toHaveCount(0);
  await expect(markOf(row(member.page, 3))).toHaveCount(0);

  // A pressed mark tells more, and changes nothing of the lists.
  await markOf(row(host.page, 2)).click();
  const details = host.page.getByTestId("sharing-placement-details");
  await expect(details).toContainText(
    `${MEMBER_NAME}さんの実行リストに入っています`,
  );
  await expect(details).toContainText(
    "印が付いていても、自分の実行リストへ入れられます。",
  );
  await details.getByRole("button", { name: "閉じる" }).click();
  await expect(details).toBeHidden();
  await expect(markOf(row(host.page, 2))).toBeFocused();

  // The line of the filter: off at first, with the number it would hide and
  // the time the lists were last received.
  const button = filterButton(host.page);
  await expect(button).toHaveText("他の人の分を隠す（1件）");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(button).toHaveAttribute(
    "title",
    "他の人の実行リストにあるアイテムを隠す",
  );
  await expect(
    host.page.getByTestId("sharing-placement-filter-note"),
  ).toHaveText(/^最後の受信 \d{1,2}:\d{2}$/);
  // It stands above the block filter, inside the frame of the candidates.
  const blockFilter = host.page.getByText("ブロックでフィルタ:");
  const buttonBox = (await button.boundingBox())!;
  const blockBox = (await blockFilter.boundingBox())!;
  expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(blockBox.y);
  await host.page.screenshot({
    path: testInfo.outputPath("lists-with-marks.png"),
  });

  // Pressed: item 2 leaves the candidates. Item 1 stays in the host's own
  // execute list, and item 3 stays a candidate.
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(row(host.page, 2)).toHaveCount(0);
  await expect(row(host.page, 3)).toBeVisible();
  await expect(row(host.page, 1)).toBeVisible();
  await expect(button).toHaveText("他の人の分を隠す（1件）");
  await host.page.screenshot({
    path: testInfo.outputPath("lists-with-filter.png"),
  });

  // With the header of the candidates folded, the folded line tells that the
  // filter is on (SHR-DEC-159), and the filter keeps working. Unfolded, the
  // button is still pressed.
  const candidateHeaderToggle = host.page.locator(
    '[data-edit-column-header-toggle="candidate"]',
  );
  await candidateHeaderToggle.click();
  await expect(candidateHeaderToggle).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeHidden();
  await expect(
    host.page.locator('[data-edit-column-header-note="placement-filter"]'),
  ).toHaveText("他の人の分を隠し中");
  await expect(row(host.page, 2)).toHaveCount(0);
  await expect(row(host.page, 3)).toBeVisible();
  await candidateHeaderToggle.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(host.page.locator("[data-edit-column-header-note]")).toHaveCount(
    0,
  );
  await expect(row(host.page, 2)).toHaveCount(0);

  // The panel of the sync state tells when the lists were received.
  const syncPanel = await openSyncPanel(host.page);
  await expect(
    syncPanel.getByTestId("sharing-sync-placements-time"),
  ).toHaveText(/^他の人の実行リスト 最後の受信 \d{1,2}:\d{2}$/);
  await closeSyncPanel(host.page);

  // The choice is kept on the device: after a reload the filter is on again,
  // at first from the copy the device kept, then from what it receives.
  // The reload is on a screen as narrow as a phone, where the rows are drawn
  // in their form for phones (the app chooses it by the width at its start).
  const squareOf = (index: number): Promise<string | null> =>
    markOf(row(host.page, index))
      .locator("[data-placement-state]")
      .first()
      .getAttribute("class");
  const squareBefore = await squareOf(1);
  const phone = { width: 390, height: 844 };
  await host.page.setViewportSize(phone);
  await openApp(host.page);
  await openEvent(host.page);
  await host.page.getByTitle("編集モード", { exact: true }).click();
  await expect(filterButton(host.page)).toHaveAttribute(
    "aria-pressed",
    "true",
    { timeout: 30_000 },
  );
  await expect(row(host.page, 3)).toBeVisible();
  await expect(row(host.page, 2)).toHaveCount(0);
  await expect(
    host.page.getByTestId("sharing-placement-filter-note"),
  ).toHaveText(/^最後の受信 \d{1,2}:\d{2}$/, { timeout: 30_000 });

  // Switched off, the row is back with its mark.
  await filterButton(host.page).click();
  await expect(filterButton(host.page)).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(markOf(row(host.page, 2))).toHaveAccessibleName(
    `${MEMBER_NAME}さんの実行リストに入っています`,
  );
  // The member keeps its colour over the reload.
  expect(await squareOf(1)).toBe(squareBefore);
  expect(await squareOf(2)).toBe(squareBefore);

  // On the narrow screen the line of the filter and the marks stay inside
  // the screen and can be pressed, and the page does not scroll sideways.
  const insidePhone = async (target: Locator, name: string): Promise<void> => {
    await target.scrollIntoViewIfNeeded();
    await expect(target, name).toBeVisible();
    const box = (await target.boundingBox())!;
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(phone.width);
  };
  await insidePhone(filterButton(host.page), "the button of the filter");
  expect(
    (await filterButton(host.page).boundingBox())!.height,
  ).toBeGreaterThanOrEqual(32);
  await insidePhone(
    host.page.getByTestId("sharing-placement-filter-note"),
    "the note of the filter",
  );
  for (const index of [1, 2])
    await insidePhone(
      markOf(row(host.page, index)),
      `the mark of row ${index}`,
    );
  expect(
    await host.page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "the page does not scroll sideways",
  ).toBe(true);
  await host.page.screenshot({ path: testInfo.outputPath("phone.png") });
  await markOf(row(host.page, 2)).click();
  const phoneDetails = host.page.getByTestId("sharing-placement-details");
  await insidePhone(phoneDetails, "what a pressed mark tells");
  await host.page.screenshot({
    path: testInfo.outputPath("phone-details.png"),
  });
  await host.page.keyboard.press("Escape");
  await expect(phoneDetails).toBeHidden();

  // Back on a wide screen.
  await host.page.setViewportSize({ width: 1280, height: 720 });
  await openApp(host.page);
  await openEvent(host.page);
  // The map: the list of the cell of space 2 shows the same mark on its row.
  await host.page.getByTitle("マップ表示に切り替え", { exact: true }).click();
  const canvas = host.page.locator("canvas");
  await expect(canvas).toBeVisible();
  await host.page.screenshot({
    path: testInfo.outputPath("map-with-marks.png"),
  });
  await canvas.click({ position: { x: 42, y: 70 } });
  const cellList = host.page.getByRole("dialog", {
    name: "東A-2のアイテム一覧",
  });
  await expect(cellList).toBeVisible();
  await expect(markOf(cellList)).toHaveAccessibleName(
    `${MEMBER_NAME}さんの実行リストに入っています`,
  );

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// 監査 6番（2026-12-27）：host が member を外すと、server は、その member の回る順番
// （実行列）を消す。同じ端末で参加し直した後、member が実行列を変えなくても、回る順番が
// 送り直され、host の画面の印が戻る。
test("a member who was taken out and joined again sends its execute list again, and the host's marks come back", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors, invite } = await shareWithExecuteLists(browser);
  await host.page.getByTitle("編集モード", { exact: true }).click();
  const heldByMember = `${MEMBER_NAME}さんの実行リストに入っています`;
  await expect(markOf(row(host.page, 2))).toHaveAccessibleName(heldByMember, {
    timeout: 30_000,
  });

  await openSharingOfOpenEvent(host.page);
  const detail = host.page.getByTestId("sharing-room-detail");
  await detail
    .getByRole("button", { name: `${MEMBER_NAME}さんを外す` })
    .click();
  await detail
    .getByRole("group", { name: "参加者を外す確認" })
    .getByRole("button", { name: "外す" })
    .click();
  await expect(detail.getByTestId("sharing-room-member")).toHaveCount(1);
  await closePanel(host.page);
  // The member's execute list is gone from the server: so are its marks.
  await expect(markOf(row(host.page, 2))).toHaveCount(0, { timeout: 60_000 });
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );

  // The member joins again from the same invite, on the same device.
  await openApp(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    member.page.getByTestId("sharing-already-taken-in"),
  ).toBeVisible();
  await closePanel(member.page);
  // The app may show the list of events or the event it showed last.
  const heading = member.page.getByRole("heading", { name: EVENT });
  const listed = member.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true });
  await expect(heading.or(listed).first()).toBeVisible();
  if (!(await heading.isVisible())) await openEvent(member.page);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-tone",
    "synced",
    { timeout: 60_000 },
  );

  // The member changed nothing in its execute list: it is sent again, and
  // the host sees the marks again.
  await expect(markOf(row(host.page, 2))).toHaveAccessibleName(heldByMember, {
    timeout: 60_000,
  });
  await expect(markOf(row(host.page, 1))).toHaveAccessibleName(
    `${MEMBER_NAME}さんの実行リストにも入っています`,
  );

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
