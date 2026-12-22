import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  HOST_NAME,
  MEMBER_NAME,
  closeSyncPanel,
  openApp,
  resetServer,
  serverDocuments,
  syncIcon,
} from "./sharingDevices";
import {
  DAY,
  PHONE,
  insidePhone,
  memberDetail,
  noticeToast,
  openEvent,
  shareBetween,
  synced,
  textOf,
} from "./sharingRoomOfThree";

// Taking over what is left of a paused member's execute list, on three
// devices of the real app (SHR-TAKE-007 to 012, 017; design 20.5): the two
// ways into the screen, the list of the halls and the map, taking a part,
// "元に戻す", taking the rest, and what the others are told and shown.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a, and a map of its
// first day. The host's execute list holds the items 1 and 3, the member's
// the item 2, and the third member's none.

/** The takeover records of a holder on the server, by item: their status. */
const serverTakeovers = async (
  roomId: string,
  holderUid: string,
): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await serverDocuments(`sharingRooms/${roomId}/handoffs`))
      .filter(
        (entry) =>
          entry.id.startsWith(`${holderUid}_`) &&
          textOf(entry.fields.kind) === "takeover",
      )
      .map((entry) => [
        textOf(entry.fields.itemId),
        `${textOf(entry.fields.status)}:${textOf(entry.fields.takerUid)}`,
      ]),
  );
const takeoverScreen = (page: Page): Locator =>
  page.getByTestId("sharing-takeover-screen");
const itemRow = (page: Page, index: number): Locator =>
  takeoverScreen(page).locator(
    `[data-testid="sharing-takeover-item"][data-item-id="item-${index}"]`,
  );
/**
 * What the map has drawn on its canvas: the pixels that are not transparent
 * (the spaces of the sheet), and of them the ones in the blue of the round
 * marks that number the chosen spaces (#1976D2).
 */
const drawnOnMap = (map: Locator): Promise<{ drawn: number; marks: number }> =>
  map
    .locator("canvas")
    .first()
    .evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let drawn = 0;
      let marks = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        drawn++;
        if (
          Math.abs(data[i] - 0x19) < 12 &&
          Math.abs(data[i + 1] - 0x76) < 12 &&
          Math.abs(data[i + 2] - 0xd2) < 12
        )
          marks++;
      }
      return { drawn, marks };
    });
const untakenMark = (page: Page): Locator =>
  page.getByTestId("sharing-sync-untaken-mark");
/** In the execute list of the device (the list where purchases are recorded). */
const listedRow = (page: Page, index: number): Locator =>
  page.locator(
    `[data-item-id="item-${index}"]:not([data-testid="sharing-takeover-item"])`,
  );

test.beforeEach(resetServer);

test("a member takes over what is left of a paused member's list", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, roomId, hostUid, memberUid, thirdUid } =
    await shareBetween(
      browser,
      { host: [1, 3], member: [2], third: [] },
      { mapCells: true },
    );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const HOLDER = `${HOST_NAME}さん`;
  // The member's own list holds the item 2 only.
  await expect(listedRow(member.page, 2).first()).toBeVisible();
  await expect(listedRow(member.page, 1)).toHaveCount(0);

  // ── 中断にした直後の表示から開く ─────────────────────────────────────
  const detail = await memberDetail(member.page, hostUid);
  await detail.getByTestId("sharing-pause-set").click();
  const pauseDialog = member.page.getByTestId("sharing-pause-dialog");
  await pauseDialog.getByTestId("sharing-pause-submit").click();
  await expect(
    pauseDialog.getByTestId("sharing-pause-result-remaining"),
  ).toHaveText(`${HOLDER}の、この日の残りは、2件です。`);
  const lead = pauseDialog.getByTestId("sharing-pause-takeover");
  await expect(lead).toHaveText("残りを引き継ぐ");
  await shot(member.page, "01-pause-result-with-takeover");
  await lead.click();

  const dialog = takeoverScreen(member.page);
  await expect(dialog).toBeVisible();
  await expect(pauseDialog).toBeHidden();
  await expect(member.page.getByTestId("sharing-sync-panel")).toHaveCount(0);
  await expect(dialog).toHaveAccessibleName(
    `${HOLDER}の${DAY}の残りを引き継ぐ`,
  );
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(dialog.locator('[role="status"], [aria-live]')).toHaveCount(0);
  await expect(dialog.getByTestId("sharing-takeover-times")).toContainText(
    new RegExp(
      `^${HOLDER}のルートの最終更新 \\d{1,2}:\\d{2}／最終確認 \\d{1,2}:\\d{2}`,
    ),
  );
  await expect(dialog.getByTestId("sharing-takeover-times")).toContainText(
    "送られていない購入の記録があると、二重に買うことがあります。",
  );

  // ── 一覧：全部が選ばれている。hall を開いて、1件を外す ───────────────
  await expect(dialog.getByTestId("sharing-takeover-all")).toBeChecked();
  await expect(dialog.getByTestId("sharing-takeover-count")).toHaveText(
    "選択中 2件",
  );
  const confirm = dialog.getByTestId("sharing-takeover-confirm");
  await expect(confirm).toHaveText("2件を引き継ぐ");
  const hall = dialog.getByTestId("sharing-takeover-hall");
  await expect(hall).toHaveCount(1);
  await expect(hall).toContainText("2件");
  await shot(member.page, "02-screen-list-closed");
  const toggle = hall.getByTestId("sharing-takeover-hall-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(itemRow(member.page, 1)).toContainText("東A-01a");
  await expect(itemRow(member.page, 3)).toContainText("東A-03a");
  await expect(itemRow(member.page, 2)).toHaveCount(0);
  // The keyboard reaches a box and changes it.
  await itemRow(member.page, 3).getByRole("checkbox").focus();
  await member.page.keyboard.press("Space");
  await expect(itemRow(member.page, 3).getByRole("checkbox")).not.toBeChecked();
  await expect(confirm).toHaveText("1件を引き継ぐ");
  await expect(dialog.getByTestId("sharing-takeover-all")).toHaveAttribute(
    "data-check-state",
    "some",
  );
  await shot(member.page, "03-screen-list-one-chosen");

  // ── 地図：選んだスペースに番号が出る ─────────────────────────────────
  await dialog.locator('[data-takeover-switch="map"]').click();
  await expect(dialog).toHaveAttribute("data-takeover-mode", "map");
  const map = dialog.getByTestId("sharing-takeover-map");
  await expect(map).toBeVisible();
  await expect(map).toHaveAttribute("data-chosen-spaces", "1");
  await expect(map.locator("canvas").first()).toBeVisible();
  await expect(dialog.getByTestId("sharing-takeover-count")).toHaveText(
    "選択中 1件",
  );
  // The map is drawn: the spaces of the sheet, and the chosen one numbered.
  await expect
    .poll(async () => (await drawnOnMap(map)).marks, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const one = await drawnOnMap(map);
  expect(one.drawn).toBeGreaterThan(one.marks);
  await shot(member.page, "04-screen-map-one-chosen");
  // A press on the space of 東A-03a (row 4, column 2 of the map) chooses it.
  const canvas = map.locator("canvas").first();
  await canvas.click({ position: { x: 42, y: 98 } });
  await expect(map.getByTestId("sharing-takeover-map-said")).toHaveText(
    "「東A-03a」の1件を、選びました。",
  );
  await expect(map).toHaveAttribute("data-chosen-spaces", "2");
  await expect(confirm).toHaveText("2件を引き継ぐ");
  // Two spaces are numbered now.
  await expect
    .poll(async () => (await drawnOnMap(map)).marks, { timeout: 15_000 })
    .toBeGreaterThan(one.marks * 1.5);
  await shot(member.page, "04b-screen-map-two-chosen");
  // The map did not move under the sentence: the same press takes it out.
  await canvas.click({ position: { x: 42, y: 98 } });
  await expect(map.getByTestId("sharing-takeover-map-said")).toHaveText(
    "「東A-03a」の1件を、外しました。",
  );
  await expect(confirm).toHaveText("1件を引き継ぐ");
  await dialog.locator('[data-takeover-switch="list"]').click();
  await expect(dialog).toHaveAttribute("data-takeover-mode", "list");

  // ── 1件を引き継ぐ ───────────────────────────────────────────────────
  await confirm.click();
  await expect(dialog).toHaveAttribute("data-takeover-phase", "done", {
    timeout: 30_000,
  });
  await expect(dialog.getByTestId("sharing-takeover-result")).toHaveText(
    `${HOLDER}の残り1件を引き継ぎ、あなたの実行リストへ入れました。`,
  );
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({ "item-1": `accepted:${memberUid}` });
  await expect(listedRow(member.page, 1).first()).toBeAttached();
  await expect(noticeToast(third.page)).toContainText(
    new RegExp(
      `${MEMBER_NAME}さんが、${HOLDER}の.*残り1件を引き継ぎました。まだ1件あります。`,
    ),
    { timeout: 30_000 },
  );
  await shot(member.page, "05-screen-done");

  // ── 元に戻す ────────────────────────────────────────────────────────
  const undo = dialog.getByTestId("sharing-takeover-undo");
  await expect(undo).toHaveText("元に戻す");
  await undo.click();
  await expect(dialog).toHaveAttribute("data-takeover-phase", "choose", {
    timeout: 30_000,
  });
  await expect(dialog.getByTestId("sharing-takeover-said")).toHaveText(
    "引き継いだ1件を返し、元に戻しました。",
  );
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({ "item-1": `cancelled:${memberUid}` });
  await expect(listedRow(member.page, 1)).toHaveCount(0);
  await expect(dialog.getByTestId("sharing-takeover-count")).toHaveText(
    "選択中 2件",
    { timeout: 30_000 },
  );
  await shot(member.page, "06-screen-after-undo");
  // Escape closes the screen; nothing more is taken.
  await member.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // ── スマートフォンの幅：メンバー欄から開く ───────────────────────────
  await third.page.setViewportSize(PHONE);
  await openApp(third.page);
  await openEvent(third.page);
  await synced(third.page);
  await expect(untakenMark(third.page)).toHaveText("止", { timeout: 30_000 });
  const thirdDetail = await memberDetail(third.page, hostUid);
  const open = thirdDetail.getByTestId("sharing-takeover-open");
  await expect(open).toHaveText("このルートを引き継ぐ");
  await insidePhone(open);
  await shot(third.page, "07-phone-panel-entry");
  await open.click();
  const phone = takeoverScreen(third.page);
  await expect(phone).toBeVisible();
  await insidePhone(phone.getByTestId("sharing-takeover-close"));
  await insidePhone(phone.getByTestId("sharing-takeover-all"));
  await insidePhone(phone.getByTestId("sharing-takeover-confirm"));
  await insidePhone(phone.getByTestId("sharing-takeover-count"));
  await phone.getByTestId("sharing-takeover-hall-toggle").click();
  await insidePhone(itemRow(third.page, 1));
  // The button that takes over stays on the screen below the list.
  const confirmBox = (await phone
    .getByTestId("sharing-takeover-confirm")
    .boundingBox())!;
  expect(confirmBox.y + confirmBox.height).toBeLessThanOrEqual(PHONE.height);
  await shot(third.page, "08-phone-screen-list");
  await phone.locator('[data-takeover-switch="map"]').click();
  await expect(phone.getByTestId("sharing-takeover-map")).toBeVisible();
  await insidePhone(phone.getByTestId("sharing-takeover-confirm"));
  await expect
    .poll(
      async () =>
        (await drawnOnMap(phone.getByTestId("sharing-takeover-map"))).marks,
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  await shot(third.page, "09-phone-screen-map");

  // ── 全部を引き継ぐ（3台目）──────────────────────────────────────────
  await phone.getByTestId("sharing-takeover-confirm").click();
  await expect(phone.getByTestId("sharing-takeover-result")).toHaveText(
    `${HOLDER}の残り2件を引き継ぎ、あなたの実行リストへ入れました。`,
    { timeout: 30_000 },
  );
  await insidePhone(phone.getByTestId("sharing-takeover-undo"));
  await insidePhone(phone.getByTestId("sharing-takeover-finish"));
  await shot(third.page, "10-phone-screen-done");
  await phone.getByTestId("sharing-takeover-finish").click();
  await expect(phone).toBeHidden();
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({
      "item-1": `accepted:${thirdUid}`,
      "item-3": `accepted:${thirdUid}`,
    });

  // ── ほかの人の画面：通知、取得済み、アイコンの印 ─────────────────────
  await expect(noticeToast(host.page)).toContainText(
    /残り2件を引き継ぎました/,
    {
      timeout: 30_000,
    },
  );
  for (const device of [host, member, third])
    await expect(untakenMark(device.page)).toHaveCount(0, { timeout: 30_000 });
  const after = await memberDetail(member.page, hostUid);
  await expect(after.getByTestId("sharing-sync-pause-remaining")).toHaveText(
    "残り2件（全部、引き継がれています）",
    { timeout: 30_000 },
  );
  await expect(after.getByTestId("sharing-takeover-open")).toHaveCount(0);
  await shot(member.page, "11-panel-all-taken");
  await closeSyncPanel(member.page);
  await expect(syncIcon(member.page)).not.toHaveAttribute(
    "data-sync-untaken",
    "true",
  );

  expect(errors).toEqual([]);
});
