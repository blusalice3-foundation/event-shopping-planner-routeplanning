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
  hostSharesEvent,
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
  storedOnDevice,
  syncIcon,
} from "./sharingDevices";

// M5: what a device does while the server cannot be reached, after a reload,
// and when a room ends for it. Two browsers against the Authentication and
// Firestore emulators with the real rules. Run with
// `npm run test:sharing-browser`.

const card = (page: Page, itemId: string): Locator =>
  page.locator(`[data-item-id="${itemId}"]`).first();
const statusButton = (page: Page, itemId: string, label: string): Locator =>
  card(page, itemId).getByRole("button", {
    name: `Current status: ${label}. Click to change.`,
    exact: true,
  });
const setStatus = async (
  page: Page,
  itemId: string,
  from: string,
  to: string,
): Promise<void> => {
  await statusButton(page, itemId, from).click();
  await page.getByRole("radio", { name: `${to}に変更`, exact: true }).click();
};
// The state of the sync is on the icon, whether its panel is open or not.
const synced = (page: Page, timeout = 30_000) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced", {
    timeout,
  });
/**
 * Neither the icon (its state and its name) nor the panel it opens says that
 * the device is in sync. The panel is closed again.
 */
const notShownAsSynced = async (page: Page): Promise<void> => {
  await expect(syncIcon(page)).not.toHaveAttribute("data-sync-tone", "synced");
  await expect(syncIcon(page)).not.toHaveAccessibleName(/同期済み/);
  await expect(await openSyncPanel(page)).not.toContainText("同期済み");
  await closeSyncPanel(page);
};
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};

// The emulators' addresses. With them cut off the page itself still loads:
// the tests block the service worker, so a reload needs the preview server.
const SERVER = /^http:\/\/127\.0\.0\.1:(8085|9099)\//;
const cutServer = (context: BrowserContext): Promise<void> =>
  context.route(SERVER, (route) => route.abort("internetdisconnected"));
const restoreServer = (context: BrowserContext): Promise<void> =>
  context.unroute(SERVER);

/** Runs in the page: the operation IDs and states in the outbox store. */
const storedOutbox = (): Promise<Array<{ id: string; state: string }>> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("EventShoppingPlannerSharingDB");
    open.onerror = () => reject(new Error("the sharing database did not open"));
    open.onsuccess = () => {
      const db = open.result;
      const request = db
        .transaction("sharingOutbox", "readonly")
        .objectStore("sharingOutbox")
        .getAll();
      request.onerror = () => reject(new Error("the outbox was not read"));
      request.onsuccess = () => {
        const records = request.result as Array<{
          operationId?: unknown;
          state?: unknown;
        }>;
        db.close();
        resolve(
          records.map((record) => ({
            id: String(record.operationId),
            state: String(record.state),
          })),
        );
      };
    };
  });

const integerOf = (value: unknown): number =>
  Number((value as { integerValue?: string } | undefined)?.integerValue);
const textOf = (value: unknown): string =>
  String((value as { stringValue?: string } | undefined)?.stringValue);
const roomIdOnServer = async (): Promise<string> => {
  const [room] = await serverDocuments("sharingRooms");
  if (!room) throw new Error("no room on the server");
  return room.id;
};
const serverItem = async (roomId: string, itemId: string) => {
  const found = (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
    (document) => document.id === itemId,
  );
  if (!found) throw new Error(`no item ${itemId} on the server`);
  return found.fields;
};

test.beforeEach(resetServer);

/**
 * Two devices that hold the same event: the host shares it, and the member
 * joins the room and links it to its own copy. Both end with the event open.
 */
const shareBetweenTwoDevices = async (browser: Browser) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  for (const device of [host, member])
    await device.context.addInitScript(() =>
      localStorage.setItem("purchaseStatusControlMode", "radial"),
    );
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));

  const invite = await hostSharesEvent(host.page, true);
  await closePanel(host.page);
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await member.page
    .getByTestId("sharing-attach-room")
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(host.page);
  await synced(member.page);
  return { host, member, errors, invite };
};

// Completion conditions of M5: the outbox survives a cut connection and a
// reload, and nothing is applied twice.
test("a purchase recorded while the server cannot be reached survives a reload and is applied once", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

  // The browser reports that the connection is gone. Without any operation
  // of the user, the icon says that the server cannot be reached: by its
  // state, by its drawing and in its name.
  await member.context.setOffline(true);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "reconnecting",
    { timeout: 30_000 },
  );
  await expect(syncIcon(member.page)).toBeVisible();
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-tone",
    "offline",
  );
  await expect(syncIcon(member.page)).toHaveAccessibleName(/接続待ち/);
  // The panel it opens says so in words.
  await expect(
    (await openSyncPanel(member.page)).getByTestId("sharing-sync-status"),
  ).toContainText("接続待ち");
  await closeSyncPanel(member.page);

  // The member records a purchase. It stays on the device's screen, waits in
  // the outbox, and is shown as not sent: neither as in sync nor as sent.
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await expect(syncIcon(member.page)).toHaveAttribute("data-sync-pending", "1");
  // The icon counts what waits.
  await expect(member.page.getByTestId("sharing-sync-count")).toHaveText("1");
  await notShownAsSynced(member.page);
  await expect
    .poll(async () => (await member.page.evaluate(storedOutbox)).length)
    .toBe(1);
  const [waiting] = await member.page.evaluate(storedOutbox);
  expect(integerOf((await serverItem(roomId, "item-1")).rowVersion)).toBe(1);

  // The page is loaded again while the server is still out of reach.
  await cutServer(member.context);
  await member.context.setOffline(false);
  await openApp(member.page);
  await openEvent(member.page);
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-pending",
    "1",
    { timeout: 30_000 },
  );
  await notShownAsSynced(member.page);
  // The same operation is still waiting, under the same ID.
  expect(
    (await member.page.evaluate(storedOutbox)).map((record) => record.id),
  ).toEqual([waiting?.id]);
  // The event itself can be used meanwhile: another record is made.
  await setStatus(member.page, "item-2", "未購入", "Postpone");
  await expect(statusButton(member.page, "item-2", "後回し")).toBeVisible();
  await expect(syncIcon(member.page)).toHaveAttribute("data-sync-pending", "2");
  expect(integerOf((await serverItem(roomId, "item-1")).rowVersion)).toBe(1);

  // The server is back. The user asks for a check, from the panel of the
  // icon, instead of waiting for the next try.
  await restoreServer(member.context);
  await (await openSyncPanel(member.page))
    .getByTestId("sharing-sync-refresh")
    .click();
  await synced(member.page, 90_000);
  await closeSyncPanel(member.page);
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await expect(statusButton(host.page, "item-2", "後回し")).toBeVisible();
  await synced(host.page);

  // Applied once, under the ID it waited with; nothing is left to send.
  const first = await serverItem(roomId, "item-1");
  expect(integerOf(first.rowVersion)).toBe(2);
  expect(textOf(first.lastOperationId)).toBe(waiting?.id);
  expect(integerOf((await serverItem(roomId, "item-2")).rowVersion)).toBe(2);
  await expect
    .poll(async () => (await member.page.evaluate(storedOutbox)).length)
    .toBe(0);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// Plan 9.3 No. 7 and No. 8, and: nothing is sent after a room ended for the
// device, while its own event stays usable.
test("the host stops the invite and takes a member out; the member's device stops sending and keeps its event", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();
  expect(await serverDocuments("sharingInvites")).toHaveLength(1);

  await openSharingOfOpenEvent(host.page);
  const detail = host.page.getByTestId("sharing-room-detail");
  await expect(detail.getByTestId("sharing-room-member")).toHaveCount(2);

  // The invite is stopped: no new one is made.
  await detail.getByRole("button", { name: "招待を止める" }).click();
  const stopInvite = detail.getByRole("group", { name: "招待を止める確認" });
  await expect(stopInvite).toContainText("新しい人は参加できなくなります");
  await stopInvite.getByRole("button", { name: "止める" }).click();
  await expect(detail.getByTestId("sharing-invite-none")).toBeVisible();
  await expect
    .poll(async () => (await serverDocuments("sharingInvites")).length)
    .toBe(0);
  // The focus is inside the dialog, not lost.
  await expect(
    panelOf(host.page).locator(":focus"),
    "the focus stays in the panel",
  ).toHaveCount(1);

  // The member is taken out, after a confirmation.
  await detail
    .getByRole("button", { name: `${MEMBER_NAME}さんを外す` })
    .click();
  const remove = detail.getByRole("group", { name: "参加者を外す確認" });
  await expect(remove).toContainText(
    `「${MEMBER_NAME}」さんを、この共有から外します。`,
  );
  await remove.getByRole("button", { name: "外す" }).click();
  const note = detail.getByTestId("sharing-member-removed");
  await expect(note).toContainText("参加者を外しました。");
  await expect(note).toContainText("「招待を作り直す」");
  await expect(note).toBeFocused();
  await expect(detail.getByTestId("sharing-room-member")).toHaveCount(1);
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${roomId}/members`)).length,
    )
    .toBe(1);
  await closePanel(host.page);

  // The member's device says that sharing stopped (the icon, without any
  // operation), and why, and how to keep the event (the panel of the icon).
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    {
      timeout: 90_000,
    },
  );
  await expect(syncIcon(member.page)).toHaveAccessibleName(/共有停止中/);
  const stopped = await openSyncPanel(member.page);
  await expect(stopped.getByTestId("sharing-sync-status")).toContainText(
    "共有停止中",
  );
  await expect(stopped.getByTestId("sharing-sync-detail")).toContainText(
    "この共有ルームのメンバーではなくなっています",
  );
  await expect(stopped.getByTestId("sharing-sync-detail")).toContainText(
    "「Excel形式で出力」",
  );
  await closeSyncPanel(member.page);

  // Its event is still its own to change; nothing of it reaches the room.
  await setStatus(member.page, "item-2", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-2", "購入済")).toBeVisible();
  await setStatus(host.page, "item-3", "未購入", "Postpone");
  await synced(host.page);
  await expect
    .poll(async () =>
      integerOf((await serverItem(roomId, "item-3")).rowVersion),
    )
    .toBe(2);
  expect(integerOf((await serverItem(roomId, "item-2")).rowVersion)).toBe(1);
  await expect(statusButton(host.page, "item-2", "未購入")).toBeVisible();
  // Nor does the host's change reach the device that was taken out.
  await expect(statusButton(member.page, "item-3", "未購入")).toBeVisible();
  // After a reload the device still sends nothing.
  await openApp(member.page);
  await openEvent(member.page);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    {
      timeout: 60_000,
    },
  );
  await expect(statusButton(member.page, "item-2", "購入済")).toBeVisible();
  expect(integerOf((await serverItem(roomId, "item-2")).rowVersion)).toBe(1);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// 監査 6番（2026-12-26。D2）：外された人が、同じ端末で、残っている招待から参加し直す。
// 同期のパネルの「もう一度つなぐ」を押さなくても、同期が始まり直す。
test("a member who was taken out joins again on the same device, and its sync starts again by itself", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors, invite } =
    await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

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
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );

  await openApp(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  // The device holds the room already: it is opened, not taken in again.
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

  // Without "connect again": the icon says that the device is in sync.
  await synced(member.page, 60_000);
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "live",
  );
  // And what the host changes from here on arrives.
  await setStatus(host.page, "item-3", "未購入", "Postpone");
  await expect
    .poll(async () =>
      integerOf((await serverItem(roomId, "item-3")).rowVersion),
    )
    .toBe(2);
  await expect(statusButton(member.page, "item-3", "後回し")).toBeVisible({
    timeout: 30_000,
  });

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

/** The saved items of the device's events, as `id:title`. */
const savedTitles = async (page: Page): Promise<string[]> =>
  (await savedInStore(page, "eventLists"))
    .flatMap(([, value]) =>
      Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [],
    )
    .map((item) => `${String(item.id)}:${String(item.title)}`);
const confirmPlacementIfAsked = async (page: Page): Promise<void> => {
  const dialog = page.getByRole("dialog", { name: "所属・配置の変更を確認" });
  await dialog.waitFor({ state: "visible", timeout: 3_000 }).catch(() => {});
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "確認して保存" }).click();
    await expect(dialog).toBeHidden();
  }
};

// 監査 1番（2026-12-26）。前回の計画の D4 の決定（2026-12-26）：終わったルームのイベントは、
// アプリを開き直しても、通信が無くても、共有していないイベントと同じに編集できる。
test("a member's device that knows the room is over keeps what it changes after a reload without the server", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);

  await openSharingOfOpenEvent(host.page);
  await host.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "共有を終了する" })
    .click();
  await panelOf(host.page)
    .getByRole("button", { name: "終了する", exact: true })
    .click();
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );
  // The device has recorded that the room is over for it.
  await expect
    .poll(
      async () => (await storedOnDevice(member.page)).includes('"ended":true'),
      { timeout: 30_000 },
    )
    .toBe(true);

  await cutServer(member.context);
  await openApp(member.page);
  await openEvent(member.page);

  // The content of an item the host added.
  await member.page.getByTitle("編集モード", { exact: true }).click();
  await expect(member.page.getByText("実行リストアイテム")).toBeVisible();
  const row = card(member.page, "item-2")
    .locator(":scope > div.rounded-lg")
    .first();
  await row.scrollIntoViewIfNeeded();
  await row.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await expect(
    member.page.getByRole("button", { name: "編集", exact: true }),
  ).toBeVisible();
  await row.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await member.page.getByRole("button", { name: "編集", exact: true }).click();
  const editor = member.page.getByRole("dialog", { name: "アイテム編集" });
  await expect(editor.getByTestId("item-content-lock-note")).toHaveCount(0);
  await editor
    .getByRole("textbox", { name: "タイトル", exact: true })
    .fill("切断中の変更");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await confirmPlacementIfAsked(member.page);
  await expect(editor).toBeHidden();

  // An item of its own, added from a space of the execute mode.
  await member.page.getByTitle("実行モード", { exact: true }).click();
  await member.page
    .getByRole("button", { name: "このスペースにアイテムを追加", exact: true })
    .first()
    .click();
  const add = member.page.getByRole("dialog", { name: "新規アイテム追加" });
  await add.getByLabel(/サークル名/).fill("切断中の追加");
  await add
    .getByRole("textbox", { name: "タイトル", exact: true })
    .fill("追加本");
  await add.getByRole("button", { name: "リストに追加", exact: true }).click();
  await confirmPlacementIfAsked(member.page);
  await expect(add).toBeHidden();

  // Neither is taken back. Before the fix both were, within half a second.
  await member.page.waitForTimeout(5_000);
  const saved = await savedTitles(member.page);
  expect(saved).toContain("item-2:切断中の変更");
  expect(saved.filter((entry) => entry.endsWith(":追加本"))).toHaveLength(1);
  await expect(member.page.getByText("切断中の変更")).toBeVisible();
  // Nothing is asked and nothing is told about the room.
  await expect(syncIcon(member.page)).not.toHaveAccessibleName(/要確認|注意/);
  const panel = await openSyncPanel(member.page);
  await expect(panel).not.toContainText("この端末の変更を元へ戻しました");
  await closeSyncPanel(member.page);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// 監査 3番（2026-12-26。D1）：前の共有ルームが終わった後、host が同じイベントで新しい
// ルームを作る。member は、新しいルームを、元のイベントへ結び付けられる。
test("after a room is over, a member links the new room of the same event to the event it already has", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);

  await openSharingOfOpenEvent(host.page);
  await host.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "共有を終了する" })
    .click();
  await panelOf(host.page)
    .getByRole("button", { name: "終了する", exact: true })
    .click();
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );
  await expect
    .poll(
      async () => (await storedOnDevice(member.page)).includes('"ended":true'),
      { timeout: 30_000 },
    )
    .toBe(true);

  // The host shares the same event again.
  if (await panelOf(host.page).isVisible()) await closePanel(host.page);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await closePanel(host.page);

  await openApp(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  // The event it already has is offered, and what happens to the old room
  // is said before it is chosen.
  await expect(attach.getByTestId("sharing-attach-ended-room")).toContainText(
    "結び付けると、終わった共有は、この端末の一覧から外れます。",
  );
  await expect(attach).not.toContainText("別のイベントとして取り込みます");
  await attach
    .getByRole("button", { name: `「${EVENT}」へ結び付ける` })
    .click();
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await closePanel(member.page);
  const heading = member.page.getByRole("heading", { name: EVENT });
  const listed = member.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true });
  await expect(heading.or(listed).first()).toBeVisible();
  if (!(await heading.isVisible())) await openEvent(member.page);

  // One event, in sync with the new room; the old room has left the device.
  await synced(member.page, 60_000);
  expect(await storedOnDevice(member.page)).not.toContain('"ended":true');
  // No second event was made: the device holds the three items once.
  const savedIds = (await savedTitles(member.page)).map(
    (entry) => entry.split(":")[0],
  );
  expect(savedIds).toHaveLength(3);
  expect(new Set(savedIds).size).toBe(3);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

// The user's decision of 2026-12-14 (plan 5.6): where the room can still
// send, a device sends what it holds before it is taken off the room.
test("a device that still holds an unsent purchase sends it before it is taken off the room", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

  // The member's writes do not reach the server until the test lets them.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const WRITES = /^http:\/\/127\.0\.0\.1:8085\/.*:commit/;
  await member.context.route(WRITES, async (route) => {
    await held;
    await route.continue();
  });
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(syncIcon(member.page)).toHaveAttribute("data-sync-pending", "1");
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "live",
  );

  await openSharingOfOpenEvent(member.page);
  const detail = member.page.getByTestId("sharing-room-detail");
  await detail
    .getByRole("button", { name: "この端末の結び付けを外す" })
    .click();
  const confirm = detail.getByRole("group", { name: "確認" });
  // The request is out and has no answer yet: the record counts as one whose
  // arrival is not known.
  await expect(confirm).toContainText(
    "送ったが、届いたかどうかを確かめられていない変更が1件あります。続けると、先にこれらをサーバーへ送ります。",
  );
  await expect(confirm).not.toContainText("サーバーへ送られません");
  await confirm
    .getByRole("button", { name: "結び付けを外す", exact: true })
    .click();

  // While the change is on its way, the room stays on the device.
  await expect(detail).toContainText(
    "送っていない変更を、サーバーへ送っています…",
  );
  expect(integerOf((await serverItem(roomId, "item-1")).rowVersion)).toBe(1);
  expect(await member.page.evaluate(storedOutbox)).toHaveLength(1);
  const [waiting] = await member.page.evaluate(storedOutbox);

  release();
  // The change arrives, once, and only then the device lets go of the room.
  await expect(detail).toBeHidden({ timeout: 30_000 });
  const item = await serverItem(roomId, "item-1");
  expect(integerOf(item.rowVersion)).toBe(2);
  expect(textOf(item.lastOperationId)).toBe(waiting?.id);
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await expect
    .poll(async () => (await member.page.evaluate(storedOutbox)).length)
    .toBe(0);
  // Only this device let go: the account is still a member on the server.
  expect(await serverDocuments(`sharingRooms/${roomId}/members`)).toHaveLength(
    2,
  );
  // The event stays on the device, with the record.
  await closePanel(member.page);
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();

  await member.context.unroute(WRITES);
  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
