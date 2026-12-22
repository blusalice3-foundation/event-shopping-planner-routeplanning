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
  panelOf,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  signIn,
  syncIcon,
} from "./sharingDevices";

// The screens of the handoffs of items between the members of a room, on
// two and three devices of the real app (SHR-HAND-001 to 018): "メンバーへ
// 渡す", "このアイテムを引き受ける", the section of the panel that answers an
// offer, the marks, and what is refused while a device is not connected.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a.

const DAY = "1日目";
const THIRD_NAME = "さーど";
const HANDOFF_PRIVACY = "アイテムの受け渡しの申し出";
const OFFLINE_TEXT =
  "サーバーとつながっていないため、いまは受け渡しの操作ができません。";
const KEPT_TEXT =
  "サーバーとつながっていないため、最後に受け取った内容を表示しています。";
const TAKEN_FIRST_TEXT = "先に受けた人がいます。";

interface Device {
  context: BrowserContext;
  page: Page;
}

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
const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);
const labelOf = (index: number): string => `サークル${index} / 新刊${index}`;
const uidOf = async (roomId: string, nickname: string): Promise<string> => {
  const members = await serverDocuments(`sharingRooms/${roomId}/members`);
  return (
    members.find((entry) => textOf(entry.fields.nickname) === nickname)?.id ??
    ""
  );
};
/** The handoff of a holder's item on the server; its fields as texts. */
const serverHandoff = async (
  roomId: string,
  holderUid: string,
  index: number,
): Promise<Record<string, string> | null> => {
  const handoffs = await serverDocuments(`sharingRooms/${roomId}/handoffs`);
  const found = handoffs.find(
    (entry) => entry.id === `${holderUid}_item-${index}`,
  );
  return found
    ? Object.fromEntries(
        Object.entries(found.fields).map(([key, value]) => [
          key,
          textOf(value),
        ]),
      )
    : null;
};
/** The execute list of the day, as the device has saved it. */
const savedExecuteList = async (page: Page): Promise<string[]> => {
  for (const [key, value] of await savedInStore(page, "executeModeItems")) {
    if (key.startsWith("[")) {
      const [eventName, path] = JSON.parse(key) as [string, string[]];
      if (eventName === EVENT && path.length === 1 && path[0] === DAY)
        return (value as string[] | null) ?? [];
      continue;
    }
    const days = (value as Record<string, Record<string, unknown>> | null)?.[
      EVENT
    ];
    if (days && DAY in days) return (days[DAY] as string[] | null) ?? [];
  }
  return [];
};
const expectList = (page: Page, order: readonly number[]) =>
  expect
    .poll(() => savedExecuteList(page), { timeout: 30_000 })
    .toEqual(ids(order));

const row = (page: Page, index: number): Locator =>
  page.locator(`[data-item-id="item-${index}"]`).first();
const handoffMark = (page: Page, index: number): Locator =>
  row(page, index).getByTestId("sharing-handoff-mark");
const giveButton = (page: Page): Locator =>
  page.getByTestId("sharing-handoff-give");
const PHONE = { width: 375, height: 700 };
/**
 * Loads the page again at the width of a phone, and opens the event: the
 * application then starts in its layout for a narrow screen.
 */
const asPhone = async (page: Page): Promise<void> => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  await openEvent(page);
  await synced(page);
};
/** Loads the page again at the width the tests start with. */
const asDesktop = async (page: Page): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openApp(page);
  await openEvent(page);
  await synced(page);
};
/** Inside the width of the phone: not cut off at the left or the right. */
const insidePhone = async (part: Locator): Promise<void> => {
  await expect(part).toBeVisible();
  const box = (await part.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
};
const giveDialog = (page: Page): Locator =>
  page.getByTestId("sharing-handoff-give-dialog");
/**
 * The notice of the application for a handoff: purple, apart from success
 * (green) and failure (red), and shown for longer (SHR-DEC-089).
 */
const noticeToast = (page: Page): Locator =>
  page.locator('[data-app-toast="notice"]');
/** The menu of a row, opened as a long press with the mouse opens it. */
const openRowMenu = async (page: Page, index: number): Promise<Locator> => {
  const card = row(page, index).locator(":scope > div.rounded-lg").first();
  await card.scrollIntoViewIfNeeded();
  await card.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  const menu = page.locator(
    `[data-shopping-item-context-menu="item-${index}"]`,
  );
  await expect(menu).toBeVisible();
  await card.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  return menu;
};
/** The section "受け渡し" of the panel of the sync state, which it opens. */
const handoffSection = async (page: Page): Promise<Locator> =>
  (await openSyncPanel(page)).getByTestId("sharing-handoffs");
const stepButton = (section: Locator, step: string): Locator =>
  section.locator(`[data-handoff-step="${step}"]`);
/**
 * The screen that decides the place of a received item opens by itself once
 * an item was received (stage 7; `sharing-entrusted-place.spec.ts` looks at
 * it). Here it is closed without deciding: the item stays where it is.
 */
const closePlaceScreen = async (page: Page): Promise<void> => {
  const place = page.getByTestId("sharing-place-screen");
  await expect(place).toBeVisible({ timeout: 30_000 });
  await place.getByTestId("sharing-place-close").click();
  await expect(place).toBeHidden();
};

/**
 * In the edit mode of the host: chooses the rows in its execute list, asks
 * to hand them over, and makes the offer to `taker` (a nickname, or null for
 * anyone). The choice of the rows is taken back afterwards.
 */
const give = async (
  page: Page,
  items: readonly number[],
  taker: string | null,
): Promise<void> => {
  for (const index of items)
    await row(page, index).getByRole("checkbox").check();
  await giveButton(page).click();
  const dialog = giveDialog(page);
  await expect(dialog).toBeVisible();
  for (const index of items)
    await expect(
      dialog.getByTestId("sharing-handoff-give-items"),
    ).toContainText(labelOf(index));
  await dialog
    .getByRole("radio", {
      name: taker === null ? /誰でも/ : new RegExp(`^${taker}さん`),
    })
    .check();
  await dialog.getByTestId("sharing-handoff-give-submit").click();
  await expect(dialog.getByTestId("sharing-handoff-give-result")).toContainText(
    `${items.length}件の申し出を送りました。`,
  );
  await dialog.getByTestId("sharing-handoff-give-close").click();
  await expect(dialog).toBeHidden();
  // The focus is back on the button that asked for the dialog.
  await expect(giveButton(page)).toBeFocused();
  for (const index of items)
    await row(page, index).getByRole("checkbox").uncheck();
};

/** A device joins the room over the invite, with its own execute list. */
const join = async (
  device: Device,
  invite: string,
  nickname: string,
  executeOrder: readonly number[],
): Promise<void> => {
  await openApp(device.page);
  await restoreEvent(
    device.page,
    EVENT,
    "item",
    true,
    true,
    false,
    executeOrder,
  );
  await openInviteAndSignIn(device.page, invite);
  const form = device.page.getByTestId("sharing-join-room");
  // Before joining, the member is told that the offers are seen by everyone.
  await expect(form).toContainText(HANDOFF_PRIVACY);
  await form.getByLabel(/ニックネーム/).fill(nickname);
  await form.getByRole("button", { name: "参加する" }).click();
  const attach = device.page.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await attach.getByRole("button", { name: "置き換えて結び付ける" }).click();
  await expect(device.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(device.page);
  await openEvent(device.page);
};

/** The host shares the event; the others join. Everyone ends in sync. */
const shareBetween = async (
  browser: Browser,
  lists: {
    host: readonly number[];
    member: readonly number[];
    third?: readonly number[];
  },
) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const third = lists.third ? await newDevice(browser, "google-third") : null;
  const errors: string[] = [];
  for (const device of [host, member, third])
    device?.page.on("pageerror", (error) => errors.push(error.message));

  await openApp(host.page);
  await signIn(host.page);
  await closePanel(host.page);
  await restoreEvent(host.page, EVENT, "item", true, true, false, lists.host);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  // Before the room exists, the host is told that the offers are seen.
  await expect(create).toContainText(HANDOFF_PRIVACY);
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await join(member, invite, MEMBER_NAME, lists.member);
  if (third && lists.third) await join(third, invite, THIRD_NAME, lists.third);
  for (const device of [host, member, third])
    if (device) await synced(device.page);

  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  const roomId = rooms[0].id;
  const routesOf = async (nickname: string): Promise<number> =>
    (
      await serverDocuments(
        `sharingRooms/${roomId}/members/${await uidOf(roomId, nickname)}/routes`,
      )
    ).length;
  // Every route is on the server: each device has compared its day.
  const names = [HOST_NAME, MEMBER_NAME, ...(third ? [THIRD_NAME] : [])];
  for (const name of names)
    await expect.poll(() => routesOf(name), { timeout: 30_000 }).toBe(1);
  return {
    host,
    member,
    third,
    errors,
    roomId,
    hostUid: await uidOf(roomId, HOST_NAME),
    memberUid: await uidOf(roomId, MEMBER_NAME),
  };
};

test.beforeEach(resetServer);

test("an item is handed over, declined, accepted, cancelled and taken over between two devices", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid, memberUid } =
    await shareBetween(browser, { host: [1, 3], member: [2] });
  await host.page.getByTitle("編集モード", { exact: true }).click();
  await member.page.getByTitle("編集モード", { exact: true }).click();
  // Nothing is offered yet.
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "0",
  );
  await expect(handoffMark(host.page, 1)).toHaveCount(0);

  // ── 渡す → 断る ──────────────────────────────────────────────────────
  await give(host.page, [1], MEMBER_NAME);
  expect(await serverHandoff(roomId, hostUid, 1)).toMatchObject({
    kind: "give",
    status: "open",
    takerUid: memberUid,
  });
  // The member is told at once, and the icon and the row are marked.
  await expect(
    member.page.getByText(
      `${HOST_NAME}さんから、「${labelOf(1)}」を渡したいという申し出が届きました。`,
    ),
  ).toBeVisible({ timeout: 30_000 });
  // The notice is the purple one, not the green of a success (SHR-DEC-089).
  await expect(noticeToast(member.page)).toContainText(
    "を渡したいという申し出が届きました。",
  );
  await expect(noticeToast(member.page)).toHaveClass(/bg-purple-700/);
  await expect(member.page.locator('[data-app-toast="success"]')).toHaveCount(
    0,
  );
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "1",
  );
  await expect(
    member.page.getByTestId("sharing-sync-handoff-mark"),
  ).toBeVisible();
  await expect(syncIcon(member.page)).toHaveAccessibleName(
    /あなた宛ての、受け渡しの申し出があります/,
  );
  await expect(handoffMark(member.page, 1)).toHaveAttribute(
    "data-handoff-mark",
    "incoming",
  );
  await expect(handoffMark(member.page, 1)).toContainText("受渡!");
  await expect(handoffMark(host.page, 1)).toHaveAttribute(
    "data-handoff-mark",
    "outgoing",
  );
  // Nothing has moved while the offer is open.
  expect(await savedExecuteList(host.page)).toEqual(ids([1, 3]));
  expect(await savedExecuteList(member.page)).toEqual(ids([2]));
  await member.page.screenshot({
    path: testInfo.outputPath("member-offer-arrived.png"),
  });

  let section = await handoffSection(member.page);
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    `${HOST_NAME}さんが、「${labelOf(1)}」を、あなたに渡したいと申し出ています。`,
  );
  await member.page.screenshot({
    path: testInfo.outputPath("member-panel-offer.png"),
  });
  await stepButton(section, "decline").click();
  // The host is told on the screen that it was declined: the item stays the
  // host's to buy (SHR-DEC-091).
  await expect(noticeToast(host.page)).toContainText(
    `${MEMBER_NAME}さんが、「${labelOf(1)}」の受け渡しを断りました。`,
    { timeout: 30_000 },
  );
  await expect
    .poll(async () => (await serverHandoff(roomId, hostUid, 1))?.status)
    .toBe("declined");
  await expect(section.getByTestId("sharing-handoffs-incoming")).toHaveCount(0);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "0",
  );
  await closeSyncPanel(member.page);
  await expect(handoffMark(member.page, 1)).toHaveCount(0);
  // The host reads that it was declined; its list is as it was.
  await expect(await openSyncPanel(host.page)).toContainText(
    `${MEMBER_NAME}さんが、「${labelOf(1)}」の受け渡しを断りました。`,
    { timeout: 30_000 },
  );
  await closeSyncPanel(host.page);
  await expect(handoffMark(host.page, 1)).toHaveCount(0);
  expect(await savedExecuteList(host.page)).toEqual(ids([1, 3]));

  // ── 渡す（PC表示の行の長押しmenuから。SHR-DEC-088）→ 受ける ─────────
  // The menu is in the middle of the screen, outside the row, and names the
  // item it is for. "編集" and "削除" are where they can be pressed.
  const menu = await openRowMenu(host.page, 1);
  await expect(
    menu.locator("[data-shopping-item-context-menu-header]"),
  ).toContainText("新刊1");
  expect(
    await row(host.page, 1).evaluate(
      (card, menuOfRow) => card.contains(menuOfRow),
      await menu.elementHandle(),
    ),
  ).toBe(false);
  const viewport = host.page.viewportSize()!;
  for (const name of ["編集", "削除"]) {
    const button = menu.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    // Nothing covers it (the row used to cut "編集" off).
    await button.click({ trial: true });
  }
  // The protection is changed in the row in this layout, not in the menu.
  await expect(menu.getByRole("button", { name: /^保護設定/ })).toHaveCount(0);
  await host.page.screenshot({
    path: testInfo.outputPath("host-row-menu-pc.png"),
  });
  const entry = menu.getByTestId("sharing-handoff-give-entry");
  await expect(entry).toHaveText("メンバーへ渡す");
  await entry.click();
  await expect(menu).toBeHidden();
  const fromMenu = giveDialog(host.page);
  await expect(fromMenu).toBeVisible();
  await expect(fromMenu).toHaveAccessibleName("アイテムをメンバーへ渡す");
  await expect(
    fromMenu.getByTestId("sharing-handoff-give-items"),
  ).toContainText(labelOf(1));
  await fromMenu
    .getByRole("radio", { name: new RegExp(`^${MEMBER_NAME}さん`) })
    .check();
  await fromMenu.getByTestId("sharing-handoff-give-submit").click();
  await expect(
    fromMenu.getByTestId("sharing-handoff-give-result"),
  ).toContainText("1件の申し出を送りました。");
  await fromMenu.getByTestId("sharing-handoff-give-close").click();
  await expect(fromMenu).toBeHidden();
  // The entry went with its menu: the icon of the sync state takes the focus.
  await expect(syncIcon(host.page)).toBeFocused();
  // A row of the candidates has no such entry (the item is not the host's).
  const candidateMenu = await openRowMenu(host.page, 2);
  await expect(
    candidateMenu.getByRole("button", { name: "編集", exact: true }),
  ).toBeVisible();
  await expect(
    candidateMenu.getByTestId("sharing-handoff-give-entry"),
  ).toHaveCount(0);
  await host.page.mouse.click(4, viewport.height - 4);
  await expect(candidateMenu).toBeHidden();
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "1",
    {
      timeout: 30_000,
    },
  );
  section = await handoffSection(member.page);
  await stepButton(section, "accept").click();
  // The item comes into the member's list and leaves the host's.
  await expectList(member.page, [2, 1]);
  await expectList(host.page, [3]);
  expect(await serverHandoff(roomId, hostUid, 1)).toMatchObject({
    status: "accepted",
    respondedByUid: memberUid,
  });
  await closePlaceScreen(member.page);
  await closeSyncPanel(member.page);
  const hostPanel = await openSyncPanel(host.page);
  await expect(hostPanel).toContainText(
    `${MEMBER_NAME}さんが、「${labelOf(1)}」を受けました。`,
  );
  await expect(hostPanel).toContainText(
    `「${labelOf(1)}」を渡したので、あなたの実行リストから外しました。`,
  );
  await closeSyncPanel(host.page);

  // ── 誰でも → 取り消し ────────────────────────────────────────────────
  await give(host.page, [3], null);
  expect(await serverHandoff(roomId, hostUid, 3)).toMatchObject({
    status: "open",
    takerUid: "",
  });
  section = await handoffSection(member.page);
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    "誰かに渡したいと申し出ています",
    { timeout: 30_000 },
  );
  // An offer to anyone cannot be declined.
  await expect(stepButton(section, "accept")).toHaveCount(1);
  await expect(stepButton(section, "decline")).toHaveCount(0);
  const hostSection = await handoffSection(host.page);
  await expect(
    hostSection.getByTestId("sharing-handoffs-outgoing"),
  ).toContainText(`「${labelOf(3)}」を、誰かへ渡すと申し出ています。`);
  await stepButton(hostSection, "cancel").click();
  await expect
    .poll(async () => (await serverHandoff(roomId, hostUid, 3))?.status)
    .toBe("cancelled");
  await expect(
    hostSection.getByTestId("sharing-handoffs-outgoing"),
  ).toHaveCount(0);
  await closeSyncPanel(host.page);
  await expect(section.getByTestId("sharing-handoffs-incoming")).toHaveCount(
    0,
    {
      timeout: 30_000,
    },
  );
  await expect(await openSyncPanel(member.page)).toContainText(
    `${HOST_NAME}さんが、「${labelOf(3)}」の受け渡しの申し出を取り消しました。`,
  );
  await closeSyncPanel(member.page);
  expect(await savedExecuteList(host.page)).toEqual(ids([3]));

  // ── 引き受ける ───────────────────────────────────────────────────────
  // Item 3 is in the host's list: the member presses its square mark.
  await row(member.page, 3).getByTestId("sharing-placement-mark").click();
  const details = member.page.getByTestId("sharing-placement-details");
  const take = details.getByRole("button", {
    name: `${HOST_NAME}さんから、このアイテムを引き受ける`,
  });
  await expect(take).toBeVisible();
  await member.page.screenshot({
    path: testInfo.outputPath("member-take-details.png"),
  });
  await take.click();
  // The item is in the member's list at once. Its row moves from the
  // candidates to the execute list: the pressed mark and its dialog go with
  // it, and the mark of the row's new place takes the focus. The host's
  // list waits.
  await expectList(member.page, [2, 1, 3]);
  await expect(details).toBeHidden();
  // The screen that decides the item's place is open over the lists: the
  // focus is in it, and comes to the mark once it is closed.
  await expect(member.page.getByTestId("sharing-place-screen")).toBeVisible({
    timeout: 30_000,
  });
  // The screen says that the item is in the list: the notice of it is not
  // said over the screen, and is kept in the panel (SHR-DEC-116).
  const addedText = `受け渡しにより、「${labelOf(3)}」をあなたの実行リストへ入れました。`;
  await expect(
    noticeToast(member.page).filter({ hasText: "実行リストへ入れました" }),
  ).toHaveCount(0);
  expect(
    await member.page.evaluate(
      () =>
        document.activeElement?.closest(
          '[data-testid="sharing-place-screen"]',
        ) !== null,
    ),
  ).toBe(true);
  await closePlaceScreen(member.page);
  await expect(
    row(member.page, 3).getByTestId("sharing-placement-mark"),
  ).toBeFocused();
  await expect(
    (await openSyncPanel(member.page)).getByTestId("sharing-sync-notices"),
  ).toContainText(addedText);
  await closeSyncPanel(member.page);
  await expect(handoffMark(member.page, 3)).toHaveAttribute(
    "data-handoff-mark",
    "outgoing",
  );
  expect(await serverHandoff(roomId, hostUid, 3)).toMatchObject({
    kind: "take",
    status: "open",
    createdByUid: memberUid,
  });
  expect(await savedExecuteList(host.page)).toEqual(ids([3]));
  await expect(syncIcon(host.page)).toHaveAttribute("data-sync-handoffs", "1", {
    timeout: 30_000,
  });
  const agree = await handoffSection(host.page);
  await expect(agree.getByTestId("sharing-handoffs-incoming")).toContainText(
    `${MEMBER_NAME}さんが、「${labelOf(3)}」を引き受けると申し出ています。任せると、あなたの実行リストから外れます`,
  );
  // The answer to an offer to take over is "任せる" (SHR-DEC-093).
  await expect(stepButton(agree, "accept")).toHaveText(/^任せる/);
  await expect(stepButton(agree, "accept")).not.toHaveText(/応じる|受ける/);
  await stepButton(agree, "accept").click();
  await expect
    .poll(async () => (await serverHandoff(roomId, hostUid, 3))?.status)
    .toBe("accepted");
  // The item leaves the host's list once the panel is closed (plan 11.15).
  await closeSyncPanel(host.page);
  await expectList(host.page, []);
  await expectList(member.page, [2, 1, 3]);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("a step is refused while a device is not connected, an offer to a member who leaves goes away, and the screens fit a narrow screen", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, errors, roomId, hostUid } = await shareBetween(
    browser,
    {
      host: [1, 3],
      member: [2],
    },
  );
  // The screens as a phone shows them. The application chooses its layout for
  // a narrow screen when it starts, so the page is loaded at that width: a
  // wide page that is made narrow afterwards keeps the layout for a PC.
  await asPhone(host.page);
  await host.page.getByTitle("編集モード", { exact: true }).click();

  // The dialog on a screen as narrow as a phone: nothing reaches out of it.
  await row(host.page, 1).getByRole("checkbox").check();
  await insidePhone(giveButton(host.page));
  await host.page.screenshot({
    path: testInfo.outputPath("give-bar-narrow.png"),
  });
  await giveButton(host.page).click();
  const dialog = giveDialog(host.page);
  await expect(dialog).toBeVisible();
  // The member is connected: once its list has been received, it is not
  // called "未確認" (the open dialog follows what the device receives).
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await expect(dialog.getByTestId("sharing-handoff-unconfirmed")).toHaveCount(
    0,
    { timeout: 45_000 },
  );
  for (const part of [
    dialog,
    dialog.getByTestId("sharing-handoff-give-close"),
  ]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  await host.page.screenshot({ path: testInfo.outputPath("give-narrow.png") });
  // Escape closes it, and nothing was offered.
  await host.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await row(host.page, 1).getByRole("checkbox").uncheck();
  expect(await serverHandoff(roomId, hostUid, 1)).toBeNull();
  await asDesktop(host.page);
  await host.page.getByTitle("編集モード", { exact: true }).click();

  await give(host.page, [1], MEMBER_NAME);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "1",
    {
      timeout: 30_000,
    },
  );
  // The offer is still there after the page is loaded again: here as a phone
  // loads it. The bar at the foot is the one of the layout for a phone: one
  // line, with the short button for the list of the spaces and the icon.
  await asPhone(member.page);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "1",
    { timeout: 30_000 },
  );
  await synced(member.page);
  const spaces = member.page.getByRole("button", {
    name: "スペース一覧を開く",
    exact: true,
  });
  await expect(spaces).toHaveText(/ナビ/);
  const spacesBox = (await spaces.boundingBox())!;
  const iconBox = (await syncIcon(member.page).boundingBox())!;
  // Side by side, not one below the other.
  expect(iconBox.x).toBeGreaterThanOrEqual(spacesBox.x + spacesBox.width);
  expect(iconBox.y).toBeLessThan(spacesBox.y + spacesBox.height);
  await insidePhone(syncIcon(member.page));
  await member.page.screenshot({
    path: testInfo.outputPath("footer-narrow.png"),
  });

  // ── つながっていない間 ───────────────────────────────────────────────
  await member.context.setOffline(true);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "reconnecting",
    { timeout: 30_000 },
  );
  // The offer is still shown, from what the device last received.
  let section = await handoffSection(member.page);
  await expect(section).toHaveAttribute("data-handoff-source", "kept");
  await expect(section).toContainText(KEPT_TEXT);
  await expect(section.getByTestId("sharing-handoffs-incoming")).toContainText(
    labelOf(1),
  );
  await stepButton(section, "accept").click();
  await expect(section.getByTestId("sharing-handoffs-failure")).toContainText(
    OFFLINE_TEXT,
  );
  // The panel on a narrow screen.
  const panelBox = (await member.page
    .getByTestId("sharing-sync-panel")
    .boundingBox())!;
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(375);
  expect(
    await member.page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await member.page.screenshot({
    path: testInfo.outputPath("panel-narrow-offline.png"),
  });
  await closeSyncPanel(member.page);
  // Nothing was written, and nothing waits to be sent later.
  expect((await serverHandoff(roomId, hostUid, 1))?.status).toBe("open");
  expect(await savedExecuteList(member.page)).toEqual(ids([2]));

  await member.context.setOffline(false);
  await synced(member.page);
  // Nothing was sent by itself once the connection was back.
  expect((await serverHandoff(roomId, hostUid, 1))?.status).toBe("open");
  section = await handoffSection(member.page);
  await expect(section).toHaveAttribute("data-handoff-source", "live");
  await stepButton(section, "accept").click();
  await expectList(member.page, [2, 1]);
  await expectList(host.page, [3]);
  await closePlaceScreen(member.page);
  await closeSyncPanel(member.page);
  await asDesktop(member.page);

  // ── 相手の退出 ───────────────────────────────────────────────────────
  await give(host.page, [3], MEMBER_NAME);
  await expect(handoffMark(host.page, 3)).toHaveAttribute(
    "data-handoff-mark",
    "outgoing",
  );
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-handoffs",
    "1",
    {
      timeout: 30_000,
    },
  );
  // Both handoffs are on the server: the one the member accepted (it holds
  // item 1 in trust), and the open offer of item 3.
  expect(
    (await serverDocuments(`sharingRooms/${roomId}/handoffs`)).length,
  ).toBe(2);
  await openSharingOfOpenEvent(member.page);
  await member.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "退出する" })
    .click();
  // The question says what of the handoffs goes with the member
  // (SHR-DEC-132), also on a screen as narrow as a phone. After it comes
  // what is left of the member's own list that nobody took over
  // (SHR-TAKE-024): the item held in trust, and one of its own.
  const leaveNote = panelOf(member.page).getByTestId("sharing-confirm-note");
  await expect(leaveNote).toHaveText(
    "受け渡しの申し出が1件、受託アイテムが1件あります。退出すると、申し出は無くなります。受託アイテムは、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。引き継がれていない残りが2件あります（1日目）。退出すると、あなたの回る順番と中断の印はサーバーから消え、ほかのメンバーは、この残りを引き継げなくなります。1日目の残り2件を引き継いでもらうには、退出せずに「中断する」を選んでください。",
  );
  await member.page.setViewportSize(PHONE);
  await leaveNote.scrollIntoViewIfNeeded();
  await insidePhone(leaveNote);
  await member.page.screenshot({
    path: testInfo.outputPath("leave-question-narrow.png"),
  });
  await member.page.setViewportSize({ width: 1280, height: 720 });
  await panelOf(member.page)
    .getByRole("button", { name: "退出する", exact: true })
    .last()
    .click();
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/members`)).length,
      { timeout: 30_000 },
    )
    .toBe(1);
  // The leave itself took both handoffs off the server, in the same write
  // (SHR-HAND-016): they are gone as soon as the member is.
  expect(await serverDocuments(`sharingRooms/${roomId}/handoffs`)).toEqual([]);
  // The host is told (SHR-DEC-131): the offer is no more, and the item the
  // member had received is in nobody's list now.
  // Of the two notices, the one about the item that is in nobody's list is
  // the one that stays on the screen.
  await expect(noticeToast(host.page)).toContainText(
    `「${labelOf(1)}」を受け取った${MEMBER_NAME}さんが、ルームからいなくなりました。`,
    { timeout: 60_000 },
  );
  await host.page.screenshot({
    path: testInfo.outputPath("departure-notice.png"),
  });
  // The host's device leaves the offer out: the member is no member any more.
  await expect(handoffMark(host.page, 3)).toHaveCount(0, { timeout: 60_000 });
  const after = await handoffSection(host.page);
  await expect(after.getByTestId("sharing-handoffs-outgoing")).toHaveCount(0);
  const news = host.page.getByTestId("sharing-sync-notices");
  await expect(news).toContainText(
    `${MEMBER_NAME}さんがルームからいなくなったため、「${labelOf(3)}」の受け渡しの申し出は、無くなりました。`,
  );
  await expect(news).toContainText(
    `「${labelOf(1)}」を受け取った${MEMBER_NAME}さんが、ルームからいなくなりました。このアイテムは、あなたの実行リストへ自動では戻りません。必要なときは、入れ直してください。`,
  );
  await host.page.screenshot({
    path: testInfo.outputPath("departure-notices-panel.png"),
  });
  await closeSyncPanel(host.page);
  // The marks of the member's list go with the member: item 1 is shown as
  // in nobody's list, as the notice says.
  await expect(host.page.getByTestId("sharing-placement-mark")).toHaveCount(0, {
    timeout: 60_000,
  });
  await host.page.screenshot({
    path: testInfo.outputPath("after-departure.png"),
  });
  // The host's list is as it was: nothing was put back by itself.
  expect(await savedExecuteList(host.page)).toEqual(ids([3]));
  expect(await serverHandoff(roomId, hostUid, 3)).toBeNull();

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("of two members who accept an offer to anyone at the same moment, one receives the item and the other is told that someone was first", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, roomId, hostUid } = await shareBetween(
    browser,
    { host: [1], member: [2], third: [3] },
  );
  if (!third) throw new Error("the third device is missing");
  await host.page.getByTitle("編集モード", { exact: true }).click();

  await give(host.page, [1], null);
  const takers = [member, third];
  const sections: Locator[] = [];
  for (const device of takers) {
    await expect(syncIcon(device.page)).toHaveAttribute(
      "data-sync-handoffs",
      "1",
      { timeout: 30_000 },
    );
    const section = await handoffSection(device.page);
    await expect(stepButton(section, "accept")).toBeVisible();
    sections.push(section);
  }

  // Both press "受ける" at the same moment.
  await Promise.all(
    sections.map((section) => stepButton(section, "accept").click()),
  );

  await expect
    .poll(async () => (await serverHandoff(roomId, hostUid, 1))?.status, {
      timeout: 30_000,
    })
    .toBe("accepted");
  const winnerUid = (await serverHandoff(roomId, hostUid, 1))?.respondedByUid;
  const memberWon = winnerUid === (await uidOf(roomId, MEMBER_NAME));
  const winner = memberWon ? 0 : 1;
  const loser = 1 - winner;
  expect([
    await uidOf(roomId, MEMBER_NAME),
    await uidOf(roomId, THIRD_NAME),
  ]).toContain(winnerUid);
  // The one who was second is told so, and its list is as it was.
  await expect(
    sections[loser].getByTestId("sharing-handoffs-failure"),
  ).toContainText(TAKEN_FIRST_TEXT, { timeout: 30_000 });
  await takers[loser].page.screenshot({
    path: testInfo.outputPath("second-is-told.png"),
  });
  await expect(
    sections[winner].getByTestId("sharing-handoffs-failure"),
  ).toHaveCount(0);
  // Only the one who received the item is asked where it goes.
  await closePlaceScreen(takers[winner].page);
  await expect(
    takers[loser].page.getByTestId("sharing-place-screen"),
  ).toHaveCount(0);
  for (const device of takers) await closeSyncPanel(device.page);
  await expectList(takers[winner].page, memberWon ? [2, 1] : [3, 1]);
  await expectList(takers[loser].page, memberWon ? [3] : [2]);
  // The item left the host's list once.
  await expectList(host.page, []);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
  await third.context.close();
});
