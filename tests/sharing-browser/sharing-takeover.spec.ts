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
// devices of the real app (SHR-TAKE-007 to 014, 017; design 20.5, 20.6): the
// two ways into the screen, the list of the halls and the map, the choice of
// the order the items come into the list in (the two methods, the place the
// way starts at, the order on the map), taking a part, "元に戻す", taking
// the rest, and what the others are told and shown.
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
/** The items of the device's lists behind the screen, in the order shown. */
const listedOrder = (page: Page): Promise<string[]> =>
  page
    .locator('[data-item-id]:not([data-testid^="sharing-takeover"])')
    .evaluateAll((rows) => [
      ...new Set(rows.map((row) => row.getAttribute("data-item-id") ?? "")),
    ]);
const methodBlock = (dialog: Locator, value: "keep" | "reorder"): Locator =>
  dialog.locator(
    `[data-testid="sharing-takeover-method"][data-method="${value}"]`,
  );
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
  // The day has a map: the button leads on to the choice of the order.
  const next = dialog.getByTestId("sharing-takeover-next");
  const confirm = dialog.getByTestId("sharing-takeover-confirm");
  await expect(next).toHaveText("次へ（2件の入れ方を選ぶ）");
  await expect(confirm).toHaveCount(0);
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
  await expect(next).toHaveText("次へ（1件の入れ方を選ぶ）");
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
  await expect(next).toHaveText("次へ（2件の入れ方を選ぶ）");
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
  await expect(next).toHaveText("次へ（1件の入れ方を選ぶ）");
  await dialog.locator('[data-takeover-switch="list"]').click();
  await expect(dialog).toHaveAttribute("data-takeover-mode", "list");

  // ── 入れ方を選ぶ：2つの方式と、歩く距離の目安 ───────────────────────
  await next.click();
  await expect(dialog).toHaveAttribute("data-takeover-phase", "method");
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(dialog.locator('[role="status"], [aria-live]')).toHaveCount(0);
  const keep = methodBlock(dialog, "keep");
  const reorder = methodBlock(dialog, "reorder");
  // Method A the first time.
  await expect(keep.getByRole("radio")).toBeChecked();
  await expect(keep).toContainText("自分の順を保つ");
  await expect(reorder).toContainText("距離が短くなる順に並べ直す");
  // The member's own visit (東A-02a) is where the way starts; 東A-01a is
  // next to it.
  for (const block of [keep, reorder])
    await expect(block.getByTestId("sharing-takeover-steps")).toHaveText(
      "歩く距離の目安：約1セル分",
      { timeout: 15_000 },
    );
  const start = dialog.getByTestId("sharing-takeover-start");
  await expect(start).toHaveAttribute("data-start-source", "first");
  await expect(start).toContainText(
    "歩き始める場所：東A-02a（まだ回っていない最初の訪問先）",
  );
  await expect(confirm).toHaveText("この順で1件を引き継ぐ");
  await expect(confirm).toHaveAttribute("aria-disabled", "false");
  // The keyboard changes the method, and back.
  await keep.getByRole("radio").focus();
  await member.page.keyboard.press("ArrowDown");
  await expect(reorder.getByRole("radio")).toBeChecked();
  await member.page.keyboard.press("ArrowUp");
  await expect(keep.getByRole("radio")).toBeChecked();
  await shot(member.page, "04c-method");

  // ── 地図で確かめる：回る順の番号と、歩く道の線 ───────────────────────
  await dialog.locator('[data-takeover-view="route"]').click();
  const routeMap = dialog.getByTestId("sharing-takeover-route-map");
  await expect(routeMap).toBeVisible();
  // The member's own visit, then the one that is taken.
  await expect(routeMap).toHaveAttribute("data-route-visits", "2");
  await expect(routeMap).toHaveAttribute("data-route-start", "3-2");
  await expect(routeMap).toHaveAttribute("data-route-segments", "1", {
    timeout: 15_000,
  });
  await expect
    .poll(async () => (await drawnOnMap(routeMap)).marks, { timeout: 15_000 })
    .toBeGreaterThan(0);
  await shot(member.page, "04d-method-route");
  // A press on the map chooses nothing here.
  await routeMap
    .locator("canvas")
    .first()
    .click({ position: { x: 42, y: 42 } });
  await expect(routeMap).toHaveAttribute("data-route-start", "3-2");

  // ── 歩き始める場所を、地図で変える ───────────────────────────────────
  await dialog.locator('[data-takeover-view="method"]').click();
  await dialog.getByTestId("sharing-takeover-start-pick").click();
  await expect(routeMap).toHaveAttribute("data-route-picking", "true");
  await expect(routeMap).toContainText(
    "歩き始める場所にするセルを、押してください。",
  );
  await shot(member.page, "04e-method-pick-start");
  // The space of 東A-01a (row 2, column 2 of the map).
  await routeMap
    .locator("canvas")
    .first()
    .click({ position: { x: 42, y: 42 } });
  await expect(routeMap).toHaveAttribute("data-route-picking", "false");
  await expect(routeMap).toHaveAttribute("data-route-start", "2-2");
  await dialog.locator('[data-takeover-view="method"]').click();
  await expect(start).toHaveAttribute("data-start-source", "picked");
  await expect(start).toContainText(
    "歩き始める場所：東A-01a（地図で選びました）",
  );
  // From there the taken visit comes first: no step to it, one to the next.
  await expect(keep.getByTestId("sharing-takeover-steps")).toHaveText(
    "歩く距離の目安：約1セル分",
    { timeout: 15_000 },
  );
  await expect(
    dialog.getByTestId("sharing-takeover-start-reset"),
  ).toBeVisible();
  await shot(member.page, "04f-method-start-picked");

  // ── 1件を引き継ぐ ───────────────────────────────────────────────────
  await expect(confirm).toHaveAttribute("aria-disabled", "false");
  await confirm.click();
  await expect(dialog).toHaveAttribute("data-takeover-phase", "done", {
    timeout: 30_000,
  });
  await expect(dialog.getByTestId("sharing-takeover-unordered")).toHaveCount(0);
  await expect(dialog.getByTestId("sharing-takeover-result")).toHaveText(
    `${HOLDER}の残り1件を引き継ぎ、あなたの実行リストへ入れました。`,
  );
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({ "item-1": `accepted:${memberUid}` });
  await expect(listedRow(member.page, 1).first()).toBeAttached();
  // In the order that was shown: the taken item before the member's own.
  await expect
    .poll(() => listedOrder(member.page), { timeout: 15_000 })
    .toEqual(["item-1", "item-2"]);
  await expect(noticeToast(third.page)).toContainText(
    new RegExp(
      `${MEMBER_NAME}さんが、${HOLDER}の.*残り1件を引き継ぎました。引き継がれていない残りは、あと1件です。`,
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
  await expect
    .poll(() => listedOrder(member.page), { timeout: 15_000 })
    .toEqual(["item-2"]);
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
  await insidePhone(phone.getByTestId("sharing-takeover-next"));
  await insidePhone(phone.getByTestId("sharing-takeover-count"));
  await phone.getByTestId("sharing-takeover-hall-toggle").click();
  await insidePhone(itemRow(third.page, 1));
  // The button that goes on stays on the screen below the list.
  const nextBox = (await phone
    .getByTestId("sharing-takeover-next")
    .boundingBox())!;
  expect(nextBox.y + nextBox.height).toBeLessThanOrEqual(PHONE.height);
  await shot(third.page, "08-phone-screen-list");
  await phone.locator('[data-takeover-switch="map"]').click();
  await expect(phone.getByTestId("sharing-takeover-map")).toBeVisible();
  await insidePhone(phone.getByTestId("sharing-takeover-next"));
  await expect
    .poll(
      async () =>
        (await drawnOnMap(phone.getByTestId("sharing-takeover-map"))).marks,
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  await shot(third.page, "09-phone-screen-map");

  // ── スマートフォンの幅：入れ方を選ぶ ─────────────────────────────────
  await phone.getByTestId("sharing-takeover-next").click();
  await expect(phone).toHaveAttribute("data-takeover-phase", "method");
  // The third member's list is empty: there is no place to start from.
  // From 東A-01a to 東A-03a the way goes round 東A-02a: four steps.
  await expect(phone.getByTestId("sharing-takeover-start")).toContainText(
    "歩き始める場所：分かりません（最初の訪問先から数えます）",
  );
  for (const value of ["keep", "reorder"] as const) {
    await insidePhone(methodBlock(phone, value));
    await expect(
      methodBlock(phone, value).getByTestId("sharing-takeover-steps"),
    ).toHaveText("歩く距離の目安：約4セル分", { timeout: 15_000 });
  }
  await insidePhone(phone.getByTestId("sharing-takeover-start-pick"));
  // One hall only: there is no order of the halls to choose.
  await expect(phone.getByTestId("sharing-takeover-groups")).toHaveCount(0);
  await insidePhone(phone.getByTestId("sharing-takeover-back"));
  const phoneConfirm = phone.getByTestId("sharing-takeover-confirm");
  await insidePhone(phoneConfirm);
  await expect(phoneConfirm).toHaveText("この順で2件を引き継ぐ");
  const phoneConfirmBox = (await phoneConfirm.boundingBox())!;
  expect(phoneConfirmBox.y + phoneConfirmBox.height).toBeLessThanOrEqual(
    PHONE.height,
  );
  await shot(third.page, "09b-phone-method");
  await phone.locator('[data-takeover-view="route"]').click();
  const phoneRoute = phone.getByTestId("sharing-takeover-route-map");
  await expect(phoneRoute).toHaveAttribute("data-route-visits", "2");
  await expect(phoneRoute).toHaveAttribute("data-route-segments", "1", {
    timeout: 15_000,
  });
  await insidePhone(phoneConfirm);
  await expect
    .poll(async () => (await drawnOnMap(phoneRoute)).marks, {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  await shot(third.page, "09c-phone-method-route");

  // ── 全部を引き継ぐ（3台目）──────────────────────────────────────────
  await phoneConfirm.click();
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

  // ── ほかの人の画面：通知、引継済、アイコンの印 ─────────────────────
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

test("the postponed items of a takeover are gone to after the others", async ({
  browser,
}, testInfo) => {
  // SHR-TAKE-028 (SHR-DEC-226 to 228): the option of the second step, on the
  // real app. The host postpones the item 3 (東A-03a) before it is paused;
  // the member, whose list holds the item 2 (東A-02a), takes both over.
  test.setTimeout(300_000);
  const { host, member, errors, roomId, hostUid, memberUid } =
    await shareBetween(
      browser,
      { host: [1, 3], member: [2], third: [] },
      { mapCells: true },
    );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await host.page.evaluate(() =>
    localStorage.setItem("purchaseStatusControlMode", "radial"),
  );
  await openApp(host.page);
  await openEvent(host.page);
  await synced(host.page);
  await listedRow(host.page, 3)
    .first()
    .getByRole("button", {
      name: "Current status: 未購入. Click to change.",
      exact: true,
    })
    .click();
  await host.page
    .getByRole("radio", { name: "Postponeに変更", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        textOf(
          (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
            (entry) => entry.id === "item-3",
          )?.fields.purchaseStatus,
        ),
      { timeout: 30_000 },
    )
    .toBe("Postpone");
  await synced(member.page);

  const detail = await memberDetail(member.page, hostUid);
  await detail.getByTestId("sharing-pause-set").click();
  const pauseDialog = member.page.getByTestId("sharing-pause-dialog");
  await pauseDialog.getByTestId("sharing-pause-submit").click();
  // A postponed item is left to buy all the same (SHR-DEC-179).
  await expect(
    pauseDialog.getByTestId("sharing-pause-result-remaining"),
  ).toHaveText(`${HOST_NAME}さんの、この日の残りは、2件です。`);
  await pauseDialog.getByTestId("sharing-pause-takeover").click();
  const dialog = takeoverScreen(member.page);
  await dialog.getByTestId("sharing-takeover-next").click();
  await expect(dialog).toHaveAttribute("data-takeover-phase", "method");

  // ── 初めは on：後回しは、後の道で数える ─────────────────────────────
  const option = dialog.getByTestId("sharing-takeover-later");
  await expect(option).toContainText("後回し・遅参は、後でまとめて回る");
  await expect(option.getByRole("checkbox")).toBeChecked();
  await expect(option).toHaveAttribute("data-later-phases", "free");
  const keep = methodBlock(dialog, "keep");
  const reorder = methodBlock(dialog, "reorder");
  // From the member's own visit (東A-02a) one step to 東A-01a; from there
  // the way to 東A-03a goes round 東A-02a: four steps.
  for (const block of [keep, reorder]) {
    await expect(block.getByTestId("sharing-takeover-legs")).toHaveAttribute(
      "data-legs",
      "1-4-0",
      { timeout: 15_000 },
    );
    await expect(block.getByTestId("sharing-takeover-steps")).toHaveText(
      "歩く距離の目安：約5セル分",
    );
    // No visit is late: that phase is left out.
    await expect(block.getByTestId("sharing-takeover-legs")).toHaveText(
      "（未購入：約1セル分、後回し：約4セル分）",
    );
  }
  await expect(keep).toContainText(
    "未購入の訪問先の中では、自分の順を変えません。",
  );
  await shot(member.page, "20-method-later-on");
  await dialog.locator('[data-takeover-view="route"]').click();
  const routeMap = dialog.getByTestId("sharing-takeover-route-map");
  await expect(routeMap).toHaveAttribute("data-route-visits", "3");
  await expect(routeMap).toContainText("未購入、後回し、遅参の順");
  await expect
    .poll(async () => (await drawnOnMap(routeMap)).marks, { timeout: 15_000 })
    .toBeGreaterThan(0);
  await shot(member.page, "21-method-later-route");
  await dialog.locator('[data-takeover-view="method"]').click();

  // ── off：今までの計算（状態を見ない）。変えただけでは、端末は覚えない ─
  await option.getByRole("checkbox").focus();
  await member.page.keyboard.press("Space");
  await expect(option.getByRole("checkbox")).not.toBeChecked();
  await expect(dialog.getByTestId("sharing-takeover-legs")).toHaveCount(0);
  // 東A-01a, the member's own 東A-02a, 東A-03a: one step each.
  await expect(keep.getByTestId("sharing-takeover-steps")).toHaveText(
    "歩く距離の目安：約3セル分",
    { timeout: 15_000 },
  );
  await expect(keep).toContainText("自分の訪問先の順は、変えません。");
  const keptLater = () =>
    member.page.evaluate(() =>
      localStorage.getItem("__esp_internal__:sharing-takeover-later:v1"),
    );
  expect(await keptLater()).toBeNull();
  await option.getByRole("checkbox").click();
  await expect(option.getByRole("checkbox")).toBeChecked();
  await expect(keep.getByTestId("sharing-takeover-legs")).toHaveAttribute(
    "data-legs",
    "1-4-0",
    { timeout: 15_000 },
  );

  // ── 引き継ぐ：後回しの訪問先は、ホールの最後に入る ───────────────────
  const confirm = dialog.getByTestId("sharing-takeover-confirm");
  await expect(confirm).toHaveText("この順で2件を引き継ぐ");
  expect(await keptLater()).toBeNull();
  await confirm.click();
  // 確定したときに、選んだ値を端末が覚える。
  expect(await keptLater()).toBe(JSON.stringify({ version: 1, value: true }));
  expect(
    await member.page.evaluate(() =>
      localStorage.getItem("__esp_internal__:sharing-takeover-method:v1"),
    ),
  ).toBe(JSON.stringify({ version: 1, value: "keep" }));
  await expect(dialog).toHaveAttribute("data-takeover-phase", "done", {
    timeout: 30_000,
  });
  await expect(dialog.getByTestId("sharing-takeover-unordered")).toHaveCount(0);
  await expect
    .poll(() => serverTakeovers(roomId, hostUid), { timeout: 30_000 })
    .toEqual({
      "item-1": `accepted:${memberUid}`,
      "item-3": `accepted:${memberUid}`,
    });
  await expect
    .poll(() => listedOrder(member.page), { timeout: 15_000 })
    .toEqual(["item-2", "item-1", "item-3"]);
  await shot(member.page, "22-later-done");

  expect(errors).toEqual([]);
});
