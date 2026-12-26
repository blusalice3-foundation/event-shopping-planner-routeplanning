import {
  expect,
  test,
  type Browser,
  type BrowserContext,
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
  serverDocuments,
  signIn,
  syncIcon,
  type RestoredEventExtras,
} from "./sharingDevices";

// An item that is bought in part and handed on to a member, on two devices
// of the real app (SHR-HAND-012, SHR-HAND-013; design 19.7): the button that
// hands the item over right after the answer about a later sale is recorded,
// the mark that says how many are left, the form that takes the number
// bought this time, and the trust that goes on until the planned number is
// bought (SHR-DEC-121 to 124). Against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a; five each of the
// first two are wanted.

interface Device {
  context: BrowserContext;
  page: Page;
}

const EXTRAS: RestoredEventExtras = {
  item: (index) => (index <= 2 ? { quantity: 5 } : {}),
};
const PHONE = { width: 375, height: 700 };

const synced = (page: Page, timeout = 60_000) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced", {
    timeout,
  });
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
const textOf = (value: unknown): string =>
  (value as { stringValue?: string } | undefined)?.stringValue ?? "";
const labelOf = (index: number): string => `サークル${index} / 新刊${index}`;
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
/** The status of the handoff of a holder's item on the server. */
const handoffStatus = async (
  roomId: string,
  holderUid: string,
  index: number,
): Promise<string | null> => {
  const handoffs = await serverDocuments(`sharingRooms/${roomId}/handoffs`);
  const found = handoffs.find(
    (entry) => entry.id === `${holderUid}_item-${index}`,
  );
  return found ? textOf(found.fields.status) : null;
};
/** What the server holds of an item's purchase record. */
const serverPurchase = async (
  roomId: string,
  index: number,
): Promise<{ status: string; bought: string | null }> => {
  const items = await serverDocuments(`sharingRooms/${roomId}/items`);
  const fields = items.find((entry) => entry.id === `item-${index}`)?.fields;
  const bought = fields?.limitedPurchasedQuantity as
    | { integerValue?: string }
    | undefined;
  return {
    status: textOf(fields?.purchaseStatus),
    bought: bought?.integerValue ?? null,
  };
};

const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const statusButton = (page: Page, index: number, label: string): Locator =>
  row(page, index).getByRole("button", {
    name: `Current status: ${label}. Click to change.`,
    exact: true,
  });
const remainingMark = (page: Page, index: number): Locator =>
  row(page, index).getByTestId("sharing-entrusted-remaining");
const entrustedMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-entrusted-mark");
const quantityDialog = (page: Page): Locator =>
  page.getByRole("dialog", { name: "限数購入の数量" });
const distributionCheck = (page: Page): Locator =>
  page.getByRole("dialog", { name: "事後通販･頒布可否確認" });
const giveDialog = (page: Page): Locator =>
  page.getByTestId("sharing-handoff-give-dialog");
const placeScreen = (page: Page): Locator =>
  page.getByTestId("sharing-place-screen");
/** Inside the width of the phone: not cut off at the left or the right. */
const insidePhone = async (part: Locator): Promise<void> => {
  await expect(part).toBeVisible();
  const box = (await part.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
};

/** The host shares the event; the member joins. Both end in sync. */
const shareBetween = async (
  browser: Browser,
  extras: RestoredEventExtras = EXTRAS,
  withMap = false,
  hostOrder: readonly number[] = [1, 2],
) => {
  const host: Device = await newDevice(browser, "google-host");
  const member: Device = await newDevice(browser, "google-member");
  for (const device of [host, member])
    await device.context.addInitScript(() =>
      localStorage.setItem("purchaseStatusControlMode", "radial"),
    );
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(
    host.page,
    EVENT,
    "item",
    true,
    withMap,
    false,
    hostOrder,
    {
      ...extras,
    },
  );
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, withMap, false, [3], {
    ...extras,
  });
  await openInviteAndSignIn(member.page, invite);
  const form = member.page.getByTestId("sharing-join-room");
  await form.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await form.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  const replace = attach.getByRole("button", { name: "置き換えて結び付ける" });
  const detail = member.page.getByTestId("sharing-room-detail");
  await expect(replace.or(detail).first()).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await expect(detail).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  for (const device of [host, member]) await synced(device.page);

  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  const roomId = rooms[0].id;
  const hostUid = await uidOf(roomId, HOST_NAME);
  return { host, member, errors, roomId, hostUid };
};

test.beforeEach(resetServer);

test("an item bought in part is handed over after the answer is recorded, shows what is left to the one who received it, and stays held in trust until the planned number is bought", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid } = await shareBetween(browser);

  // ── ホスト：限数にして、「記録後誰かに渡す」 ─────────────────────────
  await statusButton(host.page, 1, "未購入").click();
  await host.page
    .getByRole("radio", { name: "LimitedPurchaseに変更", exact: true })
    .click();
  const hostForm = quantityDialog(host.page);
  await expect(hostForm).toBeVisible();
  // The host's own item: the form of every item.
  await expect(hostForm.getByLabel("実購入数")).toBeVisible();
  await expect(
    hostForm.getByTestId("limited-purchase-entry-switch"),
  ).toHaveCount(0);
  // The room takes no item bought in part without the number bought: the
  // form of a shared event does not offer to enter it later.
  await expect(
    hostForm.getByRole("button", { name: "この商品を後で入力" }),
  ).toHaveCount(0);
  await hostForm.getByLabel("実購入数").fill("2");
  await hostForm.getByRole("button", { name: "保存" }).click();

  const check = distributionCheck(host.page);
  await expect(check).toBeVisible();
  const handOver = check.getByTestId("sharing-handoff-after-check");
  await expect(handOver).toHaveText("記録後誰かに渡す");
  await expect(
    check.getByRole("button", { name: "記録", exact: true }),
  ).toBeVisible();
  await expect(check.getByRole("button", { name: "キャンセル" })).toBeVisible();
  await host.page.screenshot({
    path: testInfo.outputPath("host-check-hand-over.png"),
  });
  // With the keyboard.
  await handOver.focus();
  await host.page.keyboard.press("Enter");
  await expect(check).toBeHidden();
  const dialog = giveDialog(host.page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("sharing-handoff-give-items")).toContainText(
    labelOf(1),
  );
  await host.page.screenshot({
    path: testInfo.outputPath("host-give-after-check.png"),
  });
  await dialog
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => serverPurchase(roomId, 1), { timeout: 30_000 })
    .toEqual({ status: "LimitedPurchase", bought: "2" });
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("open");
  // The host's own item has no mark of what is left.
  await expect(remainingMark(host.page, 1)).toHaveCount(0);

  // ── メンバー（スマートフォンの幅）：受けて、残りの印を見る ──────────
  await member.page.setViewportSize(PHONE);
  await openApp(member.page);
  await openEvent(member.page);
  await synced(member.page);
  const section = (await openSyncPanel(member.page)).getByTestId(
    "sharing-handoffs",
  );
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    labelOf(1),
    { timeout: 30_000 },
  );
  await section.locator('[data-handoff-step="accept"]').click();
  const place = placeScreen(member.page);
  await expect(place).toBeVisible({ timeout: 30_000 });
  await place.getByTestId("sharing-place-close").click();
  await expect(place).toBeHidden();

  await expect(entrustedMark(member.page)).toContainText("託1");
  const mark = remainingMark(member.page, 1);
  await expect(mark).toContainText("託 残り3");
  await expect(mark).toHaveAttribute(
    "title",
    "受託アイテムです。予定5のうち、残りは3です",
  );
  await insidePhone(mark);
  await row(member.page, 1).scrollIntoViewIfNeeded();
  await member.page.screenshot({
    path: testInfo.outputPath("member-row-remaining.png"),
  });

  // ── 今回の購入数を入れる（1冊） ─────────────────────────────────────
  await row(member.page, 1).getByRole("button", { name: "2/5" }).click();
  const form = quantityDialog(member.page);
  await expect(form).toBeVisible();
  await expect(form.getByTestId("limited-purchase-previous")).toHaveText(
    "これまでの購入数 2",
  );
  const added = form.getByLabel("今回の購入数");
  await expect(added).toBeFocused();
  await expect(added).toHaveValue("");
  await added.fill("1");
  await expect(form.getByTestId("limited-purchase-total")).toHaveText(
    "合計 3 ／ 予定 5（残り 2）",
  );
  await insidePhone(added);
  await insidePhone(form.getByTestId("limited-purchase-entry-switch"));
  await insidePhone(form.getByRole("button", { name: "保存" }));
  await member.page.screenshot({
    path: testInfo.outputPath("member-form-this-time.png"),
  });
  // To the sum and back, with the keyboard.
  const entrySwitch = form.getByTestId("limited-purchase-entry-switch");
  await expect(entrySwitch).toHaveText("合計で入力する");
  await entrySwitch.focus();
  await member.page.keyboard.press("Enter");
  await expect(form.getByLabel("実購入数")).toHaveValue("2");
  await expect(form.getByLabel("実購入数")).toBeFocused();
  await expect(entrySwitch).toHaveText("今回の購入数で入力する");
  await member.page.screenshot({
    path: testInfo.outputPath("member-form-total.png"),
  });
  await entrySwitch.click();
  await expect(form.getByLabel("今回の購入数")).toHaveValue("1");
  await form.getByRole("button", { name: "保存" }).click();
  await expect(form).toBeHidden();
  // Not asked about a later sale again: the item was bought in part before.
  await expect(distributionCheck(member.page)).toHaveCount(0);

  await expect
    .poll(() => serverPurchase(roomId, 1), { timeout: 30_000 })
    .toEqual({ status: "LimitedPurchase", bought: "3" });
  await expect(mark).toContainText("託 残り2");
  // The change has rested for longer than it is judged after: the item is
  // still held in trust (SHR-DEC-122).
  await member.page.waitForTimeout(6_000);
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("accepted");
  await expect(entrustedMark(member.page)).toContainText("託1");
  await expect(mark).toContainText("託 残り2");

  // ── 残りを買い終える（2冊）→ 購入済 → 受託が終わる ─────────────────
  await row(member.page, 1).getByRole("button", { name: "3/5" }).click();
  await expect(form.getByTestId("limited-purchase-previous")).toHaveText(
    "これまでの購入数 3",
  );
  await form.getByLabel("今回の購入数").fill("2");
  await expect(form.getByTestId("limited-purchase-total")).toHaveText(
    "合計 5 ／ 予定 5（残りなし）",
  );
  await form.getByRole("button", { name: "保存" }).click();
  await member.page.getByRole("button", { name: "購入済にする" }).click();
  await expect(form).toBeHidden();
  await expect(statusButton(member.page, 1, "購入済")).toBeVisible();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("done");
  await expect(entrustedMark(member.page)).toHaveCount(0);
  await expect(mark).toHaveCount(0);
  expect((await serverPurchase(roomId, 1)).status).toBe("Purchased");

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// The header and the bar of the tabs can be hidden in the execute list and
// in the focus mode (the settings of what the screen shows). The icon of the
// sync state then sits in the footer or floats, and still draws the dialog
// that asks whom to hand an item to: the button is there in both modes.
test("with the header hidden, an item bought in part is handed over from the answer screen of the execute list and of the focus mode", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, errors, roomId, hostUid } = await shareBetween(browser);

  // The host hides the header and the bar of the tabs in both modes.
  await host.page.evaluate(() => {
    const hidden = { header: false, tabBar: false };
    localStorage.setItem(
      "uiVisibilitySettings",
      JSON.stringify({
        focus_sp_mapOn: hidden,
        focus_sp_mapOff: hidden,
        focus_pc_mapOn: hidden,
        focus_pc_mapOff: hidden,
        execute_sp: hidden,
        execute_pc: hidden,
        showPersistenceStatus: true,
      }),
    );
  });
  await host.page.reload();
  const showAll = host.page.getByRole("button", {
    name: "画面要素をすべて表示",
    exact: true,
  });
  const autoHide = host.page.getByRole("button", {
    name: "自動表示に戻す",
    exact: true,
  });
  const eventRow = host.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true });
  await expect(showAll.or(eventRow).first()).toBeVisible({ timeout: 60_000 });
  // The event opens in the execute list, with nothing of the header on the
  // screen (the heading of the event is in the header).
  if (!(await showAll.isVisible())) await eventRow.click();
  await expect(showAll).toBeVisible();
  await expect(host.page.locator("header")).toHaveCount(0);
  await synced(host.page);
  testInfo.annotations.push({
    type: "sync icon place (execute, header hidden)",
    description:
      (await syncIcon(host.page).getAttribute("data-sync-place")) ?? "none",
  });

  // ── 実行モード（ヘッダーなし）：アイテム2を限数にして渡す ─────────────
  await statusButton(host.page, 2, "未購入").click();
  await host.page
    .getByRole("radio", { name: "LimitedPurchaseに変更", exact: true })
    .click();
  const form = quantityDialog(host.page);
  await expect(form).toBeVisible();
  await form.getByLabel("実購入数").fill("2");
  await form.getByRole("button", { name: "保存" }).click();
  const check = distributionCheck(host.page);
  await expect(check).toBeVisible();
  const handOver = check.getByTestId("sharing-handoff-after-check");
  await expect(handOver).toHaveText("記録後誰かに渡す");
  await host.page.screenshot({
    path: testInfo.outputPath("execute-no-header-check.png"),
  });
  await handOver.click();
  await expect(check).toBeHidden();
  const dialog = giveDialog(host.page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("sharing-handoff-give-items")).toContainText(
    labelOf(2),
  );
  await dialog
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 2), { timeout: 30_000 })
    .toBe("open");

  // ── 集中モード（ヘッダーなし）：アイテム1を限数にして渡す ─────────────
  await showAll.click();
  await host.page.getByTitle("集中モード", { exact: true }).click();
  const footer = host.page.locator("#focus-mode-footer");
  await expect(footer).toBeVisible();
  // Changing the mode puts the screen back to what the settings say; if it
  // did not, the host does.
  if (await autoHide.isVisible()) await autoHide.click();
  await expect(showAll).toBeVisible();
  await expect(host.page.locator("header")).toHaveCount(0);
  await expect(host.page.getByTestId("focus-mode-header")).toContainText(
    /訪問先\s*東A-01A/,
  );
  testInfo.annotations.push({
    type: "sync icon place (focus, header hidden)",
    description:
      (await syncIcon(host.page).getAttribute("data-sync-place")) ?? "none",
  });
  await host.page
    .getByRole("button", {
      name: "Current status: 未購入. Click to change.",
      exact: true,
    })
    .first()
    .click();
  await host.page
    .getByRole("radio", { name: "LimitedPurchaseに変更", exact: true })
    .click();
  await expect(form).toBeVisible();
  await form.getByLabel("実購入数").fill("2");
  await form.getByRole("button", { name: "保存" }).click();
  await expect(check).toBeVisible();
  await expect(handOver).toHaveText("記録後誰かに渡す");
  await host.page.screenshot({
    path: testInfo.outputPath("focus-no-header-check.png"),
  });
  await handOver.click();
  await expect(check).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("sharing-handoff-give-items")).toContainText(
    labelOf(1),
  );
  await host.page.screenshot({
    path: testInfo.outputPath("focus-no-header-give.png"),
  });
  await dialog
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("open");
  // The focus mode is still on the screen.
  await expect(footer).toBeVisible();

  expect(errors).toEqual([]);
});

// The items of one space that are marked as bought in part together ("全限数"):
// the app asks for the number of each, then shows the answer screen for all
// of them at once. The button hands over the chosen ones with one choice of
// the member. The first two items are in the same space here.
const SAME_SPACE: RestoredEventExtras = {
  item: (index) => ({
    quantity: 5,
    ...(index === 2 ? { number: "01a", circle: "サークル1" } : {}),
  }),
};

for (const mode of ["execute list", "focus mode"] as const) {
  test(`the items of a space that are bought in part together are handed over with one choice, from the answer screen of the ${mode}`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const { host, errors, roomId, hostUid } = await shareBetween(
      browser,
      SAME_SPACE,
    );
    const footer = host.page.locator("#focus-mode-footer");
    if (mode === "focus mode") {
      await host.page.getByTitle("集中モード", { exact: true }).click();
      await expect(footer).toBeVisible();
      await expect(host.page.getByTestId("focus-mode-header")).toContainText(
        /訪問先\s*東A-01A/,
      );
    }

    // "全限数" of the space: the number of each item, one after the other.
    await host.page
      .getByRole("button", { name: "全限数", exact: true })
      .first()
      .click();
    const form = quantityDialog(host.page);
    const asked: string[] = [];
    for (let count = 0; count < 2; count += 1) {
      await expect(form).toBeVisible();
      const target = form.getByText(/^対象: 新刊[12]$/);
      if (asked.length > 0)
        await expect(target).not.toHaveText(asked[asked.length - 1]);
      asked.push((await target.textContent()) ?? "");
      await form.getByLabel("実購入数").fill("2");
      await form.getByRole("button", { name: "保存" }).click();
    }
    expect([...asked].sort()).toEqual(["対象: 新刊1", "対象: 新刊2"]);

    // The answer screen for both items.
    const check = distributionCheck(host.page);
    await expect(check).toBeVisible();
    await expect(check.getByLabel("一括回答")).toBeVisible();
    await expect(check.getByLabel("新刊1の回答内容")).toBeVisible();
    await expect(check.getByLabel("新刊2の回答内容")).toBeVisible();
    const boxes = check.getByRole("checkbox");
    await expect(boxes).toHaveCount(3);
    const handOver = check.getByTestId("sharing-handoff-after-check");
    await expect(handOver).toHaveText("記録後誰かに渡す");
    // With no item chosen there is nothing to record or to hand over.
    await boxes.first().uncheck();
    await expect(handOver).toHaveCount(0);
    await boxes.first().check();
    await expect(handOver).toBeVisible();
    await host.page.screenshot({
      path: testInfo.outputPath("bulk-check-hand-over.png"),
    });
    await handOver.click();
    await expect(check).toBeHidden();

    // One choice of the member for both items.
    const dialog = giveDialog(host.page);
    await expect(dialog).toBeVisible();
    const items = dialog.getByTestId("sharing-handoff-give-items");
    await expect(items).toContainText("新刊1");
    await expect(items).toContainText("新刊2");
    await host.page.screenshot({
      path: testInfo.outputPath("bulk-give.png"),
    });
    await dialog
      .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
      .check();
    await dialog.getByTestId("sharing-handoff-give-submit").click();
    await expect(
      dialog.getByTestId("sharing-handoff-give-result"),
    ).toContainText("2件の申し出を送りました。");
    await dialog.getByTestId("sharing-handoff-give-close").click();
    await expect(dialog).toBeHidden();
    for (const index of [1, 2])
      await expect
        .poll(() => handoffStatus(roomId, hostUid, index), { timeout: 30_000 })
        .toBe("open");
    // Both are bought in part on the server, with the number that was given.
    for (const index of [1, 2])
      await expect
        .poll(() => serverPurchase(roomId, index), { timeout: 30_000 })
        .toEqual({ status: "LimitedPurchase", bought: "2" });
    if (mode === "focus mode") await expect(footer).toBeVisible();

    expect(errors).toEqual([]);
  });
}

/** The row of an item on the answer screen for several items. */
const answerRow = (check: Locator, title: string): Locator =>
  check
    .locator("div")
    .filter({ has: check.page().getByLabel(`${title}の回答内容`) })
    .last();
/** The host marks the first item as bought in part (2 of 5), and leaves the answer screen. */
const buyFirstInPart = async (page: Page): Promise<void> => {
  await statusButton(page, 1, "未購入").click();
  await page
    .getByRole("radio", { name: "LimitedPurchaseに変更", exact: true })
    .click();
  const form = quantityDialog(page);
  await expect(form).toBeVisible();
  await form.getByLabel("実購入数").fill("2");
  await form.getByRole("button", { name: "保存" }).click();
  const check = distributionCheck(page);
  await expect(check).toBeVisible();
  await check.getByRole("button", { name: "キャンセル" }).click();
  await expect(check).toBeHidden();
};

test("on the answer screen for several items, only the chosen items are handed over", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, errors, roomId, hostUid } = await shareBetween(
    browser,
    SAME_SPACE,
  );

  await host.page
    .getByRole("button", { name: "全限数", exact: true })
    .first()
    .click();
  const form = quantityDialog(host.page);
  for (let count = 0; count < 2; count += 1) {
    await expect(form).toBeVisible();
    const target = form.getByText(/^対象: 新刊[12]$/);
    const asked = (await target.textContent()) ?? "";
    await form.getByLabel("実購入数").fill("2");
    await form.getByRole("button", { name: "保存" }).click();
    if (count === 0) await expect(target).not.toHaveText(asked);
  }

  const check = distributionCheck(host.page);
  await expect(check).toBeVisible();
  const handOver = check.getByTestId("sharing-handoff-after-check");
  await expect(handOver).toBeVisible();
  // The second item is not chosen: its answer is not recorded, and it is
  // not handed over.
  await answerRow(check, "新刊2").getByRole("checkbox").uncheck();
  await expect(check.getByLabel("新刊2の回答内容")).toBeDisabled();
  await expect(handOver).toBeVisible();
  await check.getByLabel("新刊1の回答内容").selectOption({ index: 1 });
  await host.page.screenshot({
    path: testInfo.outputPath("bulk-one-chosen.png"),
  });
  await handOver.click();
  await expect(check).toBeHidden();

  const dialog = giveDialog(host.page);
  await expect(dialog).toBeVisible();
  const items = dialog.getByTestId("sharing-handoff-give-items");
  await expect(items).toContainText("新刊1");
  await expect(items).not.toContainText("新刊2");
  await dialog
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("open");
  expect(await serverDocuments(`sharingRooms/${roomId}/handoffs`)).toHaveLength(
    1,
  );
  // Both are bought in part all the same.
  for (const index of [1, 2])
    await expect
      .poll(() => serverPurchase(roomId, index), { timeout: 30_000 })
      .toEqual({ status: "LimitedPurchase", bought: "2" });

  expect(errors).toEqual([]);
});

// "全売切" of a space that has an item bought in part. In the list and at a
// visit of the focus mode the item bought in part is left as it is and is
// not asked about: the screen has the other items only, and they are sold
// out, so there is nothing to hand over.
for (const mode of ["execute list", "focus mode"] as const) {
  test(`全売切 of a space with an item bought in part does not offer to hand anything over, in the ${mode}`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const { host, errors, roomId } = await shareBetween(browser, SAME_SPACE);
    await buyFirstInPart(host.page);
    const footer = host.page.locator("#focus-mode-footer");
    if (mode === "focus mode") {
      await host.page.getByTitle("集中モード", { exact: true }).click();
      await expect(footer).toBeVisible();
    }

    await host.page
      .getByRole("button", { name: "全売切", exact: true })
      .first()
      .click();
    const check = distributionCheck(host.page);
    await expect(check).toBeVisible();
    await expect(check.getByLabel("新刊2の回答内容")).toBeVisible();
    await expect(check.getByLabel("新刊1の回答内容")).toHaveCount(0);
    await expect(check.getByTestId("sharing-handoff-after-check")).toHaveCount(
      0,
    );
    await host.page.screenshot({
      path: testInfo.outputPath("sold-out-with-part.png"),
    });
    await check.getByRole("button", { name: "記録", exact: true }).click();
    await expect(check).toBeHidden();

    await expect
      .poll(() => serverPurchase(roomId, 2), { timeout: 30_000 })
      .toEqual({ status: "SoldOut", bought: null });
    expect(await serverPurchase(roomId, 1)).toEqual({
      status: "LimitedPurchase",
      bought: "2",
    });
    expect(
      await serverDocuments(`sharingRooms/${roomId}/handoffs`),
    ).toHaveLength(0);
    expect(errors).toEqual([]);
  });
}

// A space opened for a while from a cell of the map of the focus mode shows
// all its items; "全売切" there marks the one bought in part as sold out too,
// and the screen asks about both. Nothing of them is bought in part any
// more: there is nothing to hand over.
test("全売切 of a space opened from the map of the focus mode marks the item bought in part as sold out, and does not offer to hand it over", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  // The host walks 東A-03a first: the space of the first two items is not
  // the one of the visit, and can be opened for a while.
  const { host, errors, roomId } = await shareBetween(
    browser,
    SAME_SPACE,
    true,
    [3, 1, 2],
  );
  await buyFirstInPart(host.page);
  await host.page.getByTitle("集中モード", { exact: true }).click();
  await expect(host.page.locator("#focus-mode-footer")).toBeVisible();
  await host.page.getByTitle("マップを表示", { exact: true }).click();
  await expect(host.page.locator("canvas").first()).toBeVisible();
  await host.page.screenshot({ path: testInfo.outputPath("focus-map.png") });
  // The cell of 東A-1 on the map of the test event: the cells are one under
  // the other, near the middle of the left half of the window of the test
  // (1280 x 720). The popup says which cell was pressed.
  const anyPopup = host.page.getByRole("dialog", { name: /東A-\d+のアイテム/ });
  const popup = host.page.getByRole("dialog", { name: "東A-1のアイテム" });
  for (const y of [438, 372, 405, 471, 504, 339, 537]) {
    await host.page.mouse.click(307, y);
    const opened = await anyPopup
      .waitFor({ state: "visible", timeout: 1_500 })
      .then(() => true)
      .catch(() => false);
    if (!opened) continue;
    if (await popup.isVisible()) break;
    await anyPopup.getByRole("button", { name: "閉じる" }).first().click();
    await expect(anyPopup).toBeHidden();
  }
  await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: "東A-01aに一時移動" }).click();
  await expect(host.page.getByText("一時表示・全フェーズ")).toBeVisible();

  await host.page
    .getByRole("button", { name: "全売切", exact: true })
    .first()
    .click();
  const check = distributionCheck(host.page);
  await expect(check).toBeVisible();
  await expect(check.getByLabel("新刊1の回答内容")).toBeVisible();
  await expect(check.getByLabel("新刊2の回答内容")).toBeVisible();
  await expect(check.getByTestId("sharing-handoff-after-check")).toHaveCount(0);
  await host.page.screenshot({
    path: testInfo.outputPath("map-space-sold-out.png"),
  });
  await check.getByRole("button", { name: "記録", exact: true }).click();
  await expect(check).toBeHidden();
  for (const index of [1, 2])
    await expect
      .poll(() => serverPurchase(roomId, index), { timeout: 30_000 })
      .toEqual({ status: "SoldOut", bought: null });
  expect(await serverDocuments(`sharingRooms/${roomId}/handoffs`)).toHaveLength(
    0,
  );
  expect(errors).toEqual([]);
});

// What an item that was taken over and is bought in part is to the lists of
// the one who took it over (SHR-HAND-014; SHR-DEC-127 to 130): it is not
// counted as bought, what is left of it is still to pay, and the list of the
// spaces shows its space as not bought, in the execute list and in the focus
// mode, until the trust ends. The card of the focus mode has the mark of what
// is left as well.
test("an item bought in part that was taken over counts as still to buy in the execute list and in the focus mode, until the trust ends", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid } = await shareBetween(browser);
  const shots = process.env.ESP_UI_SHOTS;
  const shot = async (page: Page, name: string): Promise<void> => {
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
  };
  /** The two numbers of a footer: what is bought, and what is left to pay. */
  const bought = (page: Page): Locator => page.getByText(/件購入済み/).first();
  const leftToPay = (page: Page): Locator =>
    page
      .getByText(/^残りの合計/)
      .first()
      .locator("xpath=..");
  /** The row of a space in the list of the spaces. */
  const openSpaces = async (page: Page): Promise<Locator> => {
    await page.getByRole("button", { name: "スペース一覧を開く" }).click();
    const spaces = page.getByTestId("space-navigator-window");
    await expect(spaces).toBeVisible();
    return spaces;
  };
  const spaceRow = (spaces: Locator, label: RegExp): Locator =>
    spaces.getByRole("button").filter({ hasText: label }).first();

  // ── ホスト：アイテム1を限数（2/5）にして、メンバーへ渡す ─────────────
  await statusButton(host.page, 1, "未購入").click();
  await host.page
    .getByRole("radio", { name: "LimitedPurchaseに変更", exact: true })
    .click();
  const hostForm = quantityDialog(host.page);
  await hostForm.getByLabel("実購入数").fill("2");
  await hostForm.getByRole("button", { name: "保存" }).click();
  const check = distributionCheck(host.page);
  await check.getByTestId("sharing-handoff-after-check").click();
  const dialog = giveDialog(host.page);
  await dialog
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    "1件の申し出を送りました。",
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  // The host's own item bought in part counts as bought, as always: one of
  // the two items of its list, and the five of the second are left to pay.
  await expect(bought(host.page)).toHaveText(/1\s*\/\s*2\s*件購入済み/);
  await expect(leftToPay(host.page)).toContainText("¥5,000");

  // ── メンバー：自分のアイテム3を買ってから、アイテム1を受ける ─────────
  await openApp(member.page);
  await openEvent(member.page);
  await synced(member.page);
  await statusButton(member.page, 3, "未購入").click();
  await member.page
    .getByRole("radio", { name: "Purchasedに変更", exact: true })
    .click();
  await expect(bought(member.page)).toHaveText(/1\s*\/\s*1\s*件購入済み/);
  await expect(leftToPay(member.page)).toContainText("¥0");

  const section = (await openSyncPanel(member.page)).getByTestId(
    "sharing-handoffs",
  );
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    labelOf(1),
    { timeout: 30_000 },
  );
  await section.locator('[data-handoff-step="accept"]').click();
  const place = placeScreen(member.page);
  await expect(place).toBeVisible({ timeout: 30_000 });
  await place.getByTestId("sharing-place-close").click();
  await expect(place).toBeHidden();
  await closeSyncPanel(member.page);

  // ── 実行リスト：購入済みに数えず、残りの3冊の分が「残りの合計」に入る ──
  await expect(remainingMark(member.page, 1)).toContainText("託 残り3");
  await expect(bought(member.page)).toHaveText(/1\s*\/\s*2\s*件購入済み/);
  // 500 × (5 − 2).
  await expect(leftToPay(member.page)).toContainText("¥1,500");
  await row(member.page, 1).scrollIntoViewIfNeeded();
  await shot(member.page, "17-member-list-still-to-buy");

  let spaces = await openSpaces(member.page);
  await expect(spaceRow(spaces, /東A-01a/i)).toContainText("未1");
  await expect(spaceRow(spaces, /東A-01a/i)).not.toContainText("完");
  await expect(spaceRow(spaces, /東A-03a/i)).toContainText("完1");
  await shot(member.page, "18-member-spaces-still-to-buy");
  await member.page
    .getByRole("button", { name: "スペース一覧を閉じる" })
    .click();
  await expect(spaces).toBeHidden();

  // On the host's screen the item has left the list; nothing else changed.
  await expect(bought(host.page)).toHaveText(/0\s*\/\s*1\s*件購入済み/, {
    timeout: 30_000,
  });

  // ── 集中モード：カードの印、フッター、スペース一覧 ───────────────────
  await member.page.getByTitle("集中モード", { exact: true }).click();
  const footer = member.page.locator("#focus-mode-footer");
  await expect(footer).toBeVisible();
  await expect(footer).toContainText(/1\s*\/\s*2\s*件購入済み/);
  await expect(footer).toContainText("¥1,500");
  const card = member.page.locator('[data-item-id="item-1"]').first();
  const next = member.page.getByRole("button", { name: "次の訪問先へ移動" });
  for (let step = 0; step < 3 && !(await card.isVisible()); step++) {
    await next.first().click();
    await member.page.waitForTimeout(500);
  }
  await expect(card).toBeVisible();
  const cardMark = card.getByTestId("sharing-entrusted-remaining");
  await expect(cardMark).toContainText("託 残り3");
  await expect(cardMark).toHaveAttribute(
    "title",
    "受託アイテムです。予定5のうち、残りは3です",
  );
  await shot(member.page, "19-member-focus-still-to-buy");
  spaces = await openSpaces(member.page);
  await expect(spaceRow(spaces, /東A-01a/i)).toContainText("未1");
  await expect(spaceRow(spaces, /東A-03a/i)).toContainText("完1");
  await shot(member.page, "20-member-focus-spaces");
  await member.page
    .getByRole("button", { name: "スペース一覧を閉じる" })
    .click();
  await expect(spaces).toBeHidden();

  // ── 1冊買い足しても、受託している間は、残りのまま（SHR-DEC-127）──────
  await card.getByRole("button", { name: "2/5" }).click();
  const form = quantityDialog(member.page);
  await form.getByLabel("今回の購入数").fill("1");
  await form.getByRole("button", { name: "保存" }).click();
  await expect(form).toBeHidden();
  await expect(cardMark).toContainText("託 残り2");
  await expect(footer).toContainText(/1\s*\/\s*2\s*件購入済み/);
  await expect(footer).toContainText("¥1,000");
  await member.page.waitForTimeout(6_000);
  expect(await handoffStatus(roomId, hostUid, 1)).toBe("accepted");
  await expect(footer).toContainText(/1\s*\/\s*2\s*件購入済み/);

  // ── 「受託を終える」と、今までの数え方に戻る ─────────────────────────
  await (await openSyncPanel(member.page))
    .getByTestId("sharing-entrusted-open")
    .click();
  const held = member.page.getByTestId("sharing-entrusted-window");
  await expect(held).toBeVisible();
  await held.locator('[data-entrusted-action="finish"]').click();
  await expect
    .poll(() => handoffStatus(roomId, hostUid, 1), { timeout: 30_000 })
    .toBe("done");
  await held.getByTestId("sharing-entrusted-close").click();
  await expect(held).toBeHidden();
  await closeSyncPanel(member.page);
  await expect(footer).toContainText(/2\s*\/\s*2\s*件購入済み/);
  await expect(footer).toContainText("¥0");
  await expect(cardMark).toHaveCount(0);
  expect(await serverPurchase(roomId, 1)).toEqual({
    status: "LimitedPurchase",
    bought: "3",
  });
  await shot(member.page, "21-member-focus-trust-ended");

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
