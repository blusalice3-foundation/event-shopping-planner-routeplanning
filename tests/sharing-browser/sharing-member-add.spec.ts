import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  EVENT,
  MEMBER_NAME,
  HOST_NAME,
  closePanel,
  closeSyncPanel,
  hostSharesEvent,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  openSyncPanel,
  panelOf,
  patchServerDocument,
  resetServer,
  restoreEvent,
  savedInStore,
  serverDocuments,
  syncIcon,
} from "./sharingDevices";

// A member who is not the host adds items to a shared event one at a time,
// and changes and deletes what it added (sharing-fs-v3, SHR-ADD-001 to 009),
// against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.

const OTHER_NAME = "さんばん";
const MEMBER_CONTENT_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の人だけができます。購入の状態、金額、備考は変更できます。";
const MEMBER_DELETE_REASON =
  "共有中のイベントでは、ほかの人が追加したアイテムの削除は、共有を作成した人と、そのアイテムを追加した人だけができます。";
const OWN_LIMIT_REASON =
  "この共有には、1人が50件までアイテムを追加できます（削除したアイテムも数えます）。上限に達したため、これ以上は追加できません。";
const NEW_DAY_REASON =
  "共有中のイベントでは、新しい参加日を作れるのは、共有を作成した人だけです。参加日は、このイベントに既にある日から選んでください。";

const card = (page: Page, itemId: string): Locator =>
  page.locator(`[data-item-id="${itemId}"]`).first();
const synced = (page: Page) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced");
const announcer = (page: Page): Locator =>
  page.getByTestId("item-entry-refusal-announcer");
// A refusal at an entry is shown as the application's notice and is put into
// the region that a screen reader announces.
const refusalShown = async (page: Page, reason: string): Promise<void> => {
  await expect(announcer(page)).toContainText(reason);
  await expect(page.getByText(reason).first()).toBeVisible();
};
const addButtons = (page: Page): Locator =>
  page.getByRole("button", {
    name: "このスペースにアイテムを追加",
    exact: true,
  });
const addDialog = (page: Page): Locator =>
  page.getByRole("dialog", { name: "新規アイテム追加" });
// The "+" of a space is in the list where purchases are recorded. A new item
// that is not bought yet is not in that list: it is shown in the list where
// the items of the day are edited.
const showEveryItem = async (page: Page): Promise<void> => {
  await page.getByTitle("編集モード", { exact: true }).click();
  await expect(page.getByText("実行リストアイテム")).toBeVisible();
};
const showPurchaseList = async (page: Page): Promise<void> => {
  await page.getByTitle("実行モード", { exact: true }).click();
  await expect(addButtons(page).first()).toBeVisible();
}; // The event of these tests has no map: the app shows where a new item will
// belong and saves it once the user has confirmed.
const placementCheck = (page: Page): Locator =>
  page.getByRole("dialog", { name: "所属・配置の変更を確認" });
const confirmPlacement = async (page: Page): Promise<void> => {
  const dialog = placementCheck(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "確認して保存" }).click();
  await expect(dialog).toBeHidden();
};
/** The same where the app may or may not ask (a change that moves nothing). */
const confirmPlacementIfAsked = async (page: Page): Promise<void> => {
  const dialog = placementCheck(page);
  await dialog.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  if (await dialog.isVisible()) await confirmPlacement(page);
};
/** The menu of a row of the list, opened as a long press opens it. */
const openRowMenu = async (page: Page, itemId: string): Promise<void> => {
  const row = card(page, itemId).locator(":scope > div.rounded-lg").first();
  await row.scrollIntoViewIfNeeded();
  await row.dispatchEvent("pointerdown", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
  await expect(
    page.getByRole("button", { name: "編集", exact: true }),
  ).toBeVisible();
  await row.dispatchEvent("pointerup", {
    button: 0,
    isPrimary: true,
    pointerType: "mouse",
  });
};
const openEditor = async (page: Page, itemId: string): Promise<Locator> => {
  await openRowMenu(page, itemId);
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "アイテム編集" });
  await expect(editor).toBeVisible();
  return editor;
};
const closeEditor = async (editor: Locator): Promise<void> => {
  await editor.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(editor).toBeHidden();
};
const requestDelete = async (page: Page, itemId: string): Promise<void> => {
  await openRowMenu(page, itemId);
  await page.getByRole("button", { name: "削除", exact: true }).click();
};

const textOf = (value: unknown): string =>
  (value as { stringValue?: string } | undefined)?.stringValue ?? "";
const listOf = (value: unknown): string[] =>
  (
    (value as { arrayValue?: { values?: unknown[] } } | undefined)?.arrayValue
      ?.values ?? []
  ).map(textOf);
const roomIdOnServer = async (): Promise<string> => {
  const [room] = await serverDocuments("sharingRooms");
  if (!room) throw new Error("no room on the server");
  return room.id;
};
const serverItems = (roomId: string) =>
  serverDocuments(`sharingRooms/${roomId}/items`);
const memberOnServer = async (roomId: string, nickname: string) => {
  const found = (await serverDocuments(`sharingRooms/${roomId}/members`)).find(
    (member) => textOf(member.fields.nickname) === nickname,
  );
  if (!found) throw new Error(`no member ${nickname} on the server`);
  return found;
};
/** The ID of the one item on the server that the backup did not hold. */
const addedItemId = async (roomId: string): Promise<string> => {
  let ids: string[] = [];
  await expect
    .poll(async () => {
      ids = (await serverItems(roomId))
        .map((item) => item.id)
        .filter((id) => !/^item-[123]$/u.test(id));
      return ids.length;
    })
    .toBe(1);
  return ids[0];
};

test.beforeEach(resetServer);

/**
 * Two devices that hold the same event: the host shares it, and the member
 * joins the room and links it to its own copy. Both end with the event open,
 * in the list where purchases are recorded.
 */
const shareBetweenTwoDevices = async (browser: Browser) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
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
  await member.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(member.page.getByRole("heading", { name: EVENT })).toBeVisible();
  await synced(host.page);
  await synced(member.page);
  return { host, member, invite, errors };
};

test("a member adds an item from the list, changes and deletes it, and the other members follow", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, invite, errors } =
    await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

  // The entry opens on the member's device: nothing is refused.
  await addButtons(member.page).first().click();
  const add = addDialog(member.page);
  await expect(add).toBeVisible();
  await expect(announcer(member.page)).toBeEmpty();
  await add.getByLabel(/サークル名/).fill("追加サークル");
  await add.getByRole("textbox", { name: "タイトル", exact: true }).fill("本");
  await add.getByRole("button", { name: "リストに追加", exact: true }).click();
  await expect(add).toBeHidden();
  await confirmPlacement(member.page);

  // The server holds it as the member's item, and counts it for the member.
  const itemId = await addedItemId(roomId);
  const memberDocument = await memberOnServer(roomId, MEMBER_NAME);
  const created = (await serverItems(roomId)).find(
    (item) => item.id === itemId,
  );
  expect(textOf(created?.fields.createdByUid)).toBe(memberDocument.id);
  expect(listOf(memberDocument.fields.addedItemIds)).toEqual([itemId]);
  await showEveryItem(member.page);
  await expect(card(member.page, itemId)).toContainText("追加サークル");
  await synced(member.page);

  // The host receives it and is told who added it.
  await showEveryItem(host.page);
  await expect(card(host.page, itemId)).toContainText("追加サークル");
  const hostPanel = await openSyncPanel(host.page);
  await expect(hostPanel.getByTestId("sharing-sync-notices")).toContainText(
    `${MEMBER_NAME}さんが「追加サークル / 本」を追加しました。`,
  );
  await closeSyncPanel(host.page);
  const hostEditor = await openEditor(host.page, itemId);
  await expect(hostEditor.getByTestId("item-added-by")).toHaveText(
    `追加した人: ${MEMBER_NAME}さん`,
  );
  await expect(hostEditor.getByTestId("item-content-lock-note")).toHaveCount(0);
  await closeEditor(hostEditor);

  // The member changes its own item: the content is open, and the day is
  // chosen among the days of the event.
  const ownEditor = await openEditor(member.page, itemId);
  await expect(ownEditor.getByTestId("item-added-by")).toHaveText(
    "追加した人: 自分",
  );
  await expect(ownEditor.getByTestId("item-content-lock-note")).toHaveCount(0);
  const day = ownEditor.getByRole("combobox", { name: "参加日", exact: true });
  await expect(day).toHaveValue("1日目");
  await expect(day.getByRole("option")).toHaveText(["1日目"]);
  const title = ownEditor.getByRole("textbox", {
    name: "タイトル",
    exact: true,
  });
  await expect(title).toBeEnabled();
  await title.fill("本の改訂版");
  await ownEditor.getByRole("button", { name: "保存", exact: true }).click();
  await confirmPlacementIfAsked(member.page);
  await expect(ownEditor).toBeHidden();
  await expect(card(host.page, itemId)).toContainText("本の改訂版");
  await synced(member.page);

  // An item of the host stays closed to the member, with who added it.
  const othersEditor = await openEditor(member.page, "item-2");
  await expect(
    othersEditor.getByTestId("item-content-lock-note"),
  ).toContainText(MEMBER_CONTENT_REASON);
  await expect(othersEditor.getByTestId("item-added-by")).toHaveText(
    `追加した人: ${HOST_NAME}さん`,
  );
  await expect(
    othersEditor.getByRole("textbox", { name: "タイトル", exact: true }),
  ).toBeDisabled();
  await closeEditor(othersEditor);
  await requestDelete(member.page, "item-2");
  await refusalShown(member.page, MEMBER_DELETE_REASON);
  await expect(member.page.getByRole("dialog")).toHaveCount(0);

  // Another member takes the room in: it holds the added item, and may
  // neither change its content nor delete it.
  const other = await newDevice(browser, "google-other");
  other.page.on("pageerror", (error) => errors.push(error.message));
  await openInviteAndSignIn(other.page, invite);
  const join = other.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(OTHER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await other.page
    .getByTestId("sharing-attach-room")
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const otherDetail = other.page.getByTestId("sharing-room-detail");
  const save = other.page.getByRole("button", { name: "確認して保存" });
  await expect(otherDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(otherDetail).toBeVisible();
  await closePanel(other.page);
  await other.page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(other.page.getByRole("heading", { name: EVENT })).toBeVisible();
  await showEveryItem(other.page);
  await expect(card(other.page, itemId)).toContainText("本の改訂版");
  const lockedEditor = await openEditor(other.page, itemId);
  await expect(
    lockedEditor.getByTestId("item-content-lock-note"),
  ).toContainText(MEMBER_CONTENT_REASON);
  await expect(lockedEditor.getByTestId("item-added-by")).toHaveText(
    `追加した人: ${MEMBER_NAME}さん`,
  );
  await closeEditor(lockedEditor);
  await requestDelete(other.page, itemId);
  await refusalShown(other.page, MEMBER_DELETE_REASON);

  // The member deletes its own item; it leaves every device and the server
  // keeps it as deleted. The place in the member's list of 50 stays used.
  await requestDelete(member.page, itemId);
  const confirm = member.page.getByRole("dialog", { name: "アイテムを削除" });
  await expect(confirm).toContainText("追加サークル");
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(confirm).toBeHidden();
  await confirmPlacementIfAsked(member.page);
  await expect(card(member.page, itemId)).toHaveCount(0);
  await expect(card(host.page, itemId)).toHaveCount(0);
  await expect(card(other.page, itemId)).toHaveCount(0);
  await expect
    .poll(async () => {
      const item = (await serverItems(roomId)).find(
        (candidate) => candidate.id === itemId,
      );
      return (item?.fields.deleted as { booleanValue?: boolean } | undefined)
        ?.booleanValue;
    })
    .toBe(true);
  expect(
    listOf((await memberOnServer(roomId, MEMBER_NAME)).fields.addedItemIds),
  ).toEqual([itemId]);
  // The items of the backup are where they were.
  for (const id of ["item-1", "item-2", "item-3"]) {
    await expect(card(host.page, id)).toBeVisible();
    await expect(card(member.page, id)).toBeVisible();
  }

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
  await other.context.close();
});

test("a member adds an item into its execute list with the check, and the host is told before deleting it", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();
  const page = member.page;
  const shot = (name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  /** The execute list of the first day, as the device has saved it. */
  const savedExecuteList = async (): Promise<string[]> => {
    for (const [key, value] of await savedInStore(page, "executeModeItems")) {
      if (key.startsWith("[")) {
        const [eventName, path] = JSON.parse(key) as [string, string[]];
        if (eventName === EVENT && path.length === 1 && path[0] === "1日目")
          return (value as string[] | null) ?? [];
        continue;
      }
      const days = (value as Record<string, Record<string, unknown>> | null)?.[
        EVENT
      ];
      if (days && "1日目" in days)
        return (days["1日目"] as string[] | null) ?? [];
    }
    return [];
  };

  // The check is there, and is not set when the dialog opens (SHR-DEC-260).
  await addButtons(page).first().click();
  const add = addDialog(page);
  const check = add.getByRole("checkbox", { name: "実行リストへ入れる" });
  await expect(check).not.toBeChecked();
  await expect(check).toBeEnabled();
  await shot("01-add-dialog");
  // "後回し" goes into the execute list whatever the check says: it is shown
  // as set and cannot be changed. Back at "未購入" it is the user's again.
  const status = add.getByRole("combobox", { name: "購入状態", exact: true });
  await status.selectOption("Postpone");
  await expect(check).toBeChecked();
  await expect(check).toBeDisabled();
  await shot("02-add-dialog-postpone");
  await status.selectOption("None");
  await expect(check).not.toBeChecked();
  await expect(check).toBeEnabled();
  // On a screen as narrow as a phone, the check is not cut off.
  await page.setViewportSize({ width: 375, height: 812 });
  await check.scrollIntoViewIfNeeded();
  const box = (await check.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await shot("03-phone-add-dialog");
  await page.setViewportSize({ width: 1280, height: 720 });

  // Added with the check, as "未購入": it is in the member's execute list.
  await check.focus();
  await page.keyboard.press("Space");
  await expect(check).toBeChecked();
  await add.getByLabel(/サークル名/).fill("回るサークル");
  await add.getByRole("textbox", { name: "タイトル", exact: true }).fill("本");
  await add.getByRole("button", { name: "リストに追加", exact: true }).click();
  await expect(add).toBeHidden();
  await confirmPlacementIfAsked(page);
  const itemId = await addedItemId(roomId);
  await expect
    .poll(async () => (await savedExecuteList()).includes(itemId), {
      timeout: 30_000,
    })
    .toBe(true);
  // It is among the items to buy, in the list where purchases are recorded:
  // in the visit of the space it was added from, after the item there.
  await expect(card(page, itemId)).toContainText("本");
  await expect(page.getByText("サークル1 & 回るサークル")).toBeVisible();
  await shot("04-added-to-execute-list");
  await synced(page);

  // The host knows whose execute list holds it, and is told before deleting
  // it (SHR-DEC-259). "No" deletes nothing.
  await showEveryItem(host.page);
  await expect(card(host.page, itemId)).toContainText("回るサークル");
  await expect
    .poll(
      async () => {
        await requestDelete(host.page, itemId);
        const confirm = host.page.getByRole("dialog", {
          name: "アイテムを削除",
        });
        const text = await confirm
          .getByTestId("sharing-delete-note")
          .textContent({ timeout: 1000 })
          .catch(() => null);
        await confirm.getByRole("button", { name: "No", exact: true }).click();
        await expect(confirm).toBeHidden();
        return text;
      },
      { timeout: 60_000, intervals: [2000] },
    )
    .toBe(`⚠ このアイテムは、${MEMBER_NAME}さんの実行リストに入っています。`);
  await expect(card(host.page, itemId)).toContainText("回るサークル");

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("a member adds from the add screen among the days of the event, and is refused once its 50 items are used", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

  // The server already counts 49 items for the member (as if it had added
  // and deleted them): the next add is the last one the room takes.
  const memberDocument = await memberOnServer(roomId, MEMBER_NAME);
  await patchServerDocument(
    `sharingRooms/${roomId}/members/${memberDocument.id}`,
    {
      addedItemIds: {
        arrayValue: {
          values: Array.from({ length: 49 }, (_, index) => ({
            stringValue: `used-${index}`,
          })),
        },
      },
    },
  );

  // The add screen of the member's device has the form for one item, with
  // the days of the event to choose from and no way to enter another day.
  await member.page
    .getByRole("button", { name: "アイテム追加", exact: true })
    .click();
  await expect(
    member.page.getByRole("heading", {
      name: `「${EVENT}」にアイテムを追加`,
    }),
  ).toBeVisible();
  await expect(member.page.getByTestId("item-add-blocked-note")).toHaveCount(0);
  const day = member.page.getByRole("combobox", {
    name: "参加日",
    exact: true,
  });
  await expect(day).toHaveValue("1日目");
  await expect(day.getByRole("option")).toHaveText(["1日目"]);
  await expect(member.page.getByTestId("item-event-date-note")).toHaveText(
    NEW_DAY_REASON,
  );
  await member.page.getByLabel(/サークル名/).fill("最後の1件");
  await member.page
    .getByRole("textbox", { name: "ブロック", exact: true })
    .fill("東A");
  await member.page
    .getByRole("textbox", { name: "ナンバー", exact: true })
    .fill("04a");
  // The add screen tells the addition by a notice that goes away by itself,
  // not by a box of the browser that stops the screen (and the sending)
  // until it is answered (SHR-DEC-142).
  const boxes: string[] = [];
  member.page.on("dialog", (box) => {
    boxes.push(box.message());
    void box.dismiss().catch(() => {});
  });
  await member.page
    .getByRole("button", { name: "リストに追加", exact: true })
    .click();
  await confirmPlacement(member.page);
  await expect(member.page.locator('[data-app-toast="success"]')).toContainText(
    "アイテムを1件追加しました。",
  );
  expect(boxes).toEqual([]);

  // It is the 50th: the server takes it, and the host receives it.
  const itemId = await addedItemId(roomId);
  await expect
    .poll(async () =>
      listOf((await memberOnServer(roomId, MEMBER_NAME)).fields.addedItemIds),
    )
    .toHaveLength(50);
  await showEveryItem(host.page);
  await expect(card(host.page, itemId)).toContainText("最後の1件");

  // Now the entries say that the member's 50 items are used, instead of
  // opening. The "+" of the list is pressed where the member was left after
  // the add, without leaving the list: its rows were drawn while the member
  // could still add.
  await expect(addButtons(member.page).first()).toBeVisible();
  await addButtons(member.page).first().click();
  await refusalShown(member.page, OWN_LIMIT_REASON);
  await expect(addDialog(member.page)).toHaveCount(0);
  // The add screen shows the reason instead of the form.
  await member.page
    .getByRole("button", { name: "アイテム追加", exact: true })
    .click();
  await expect(member.page.getByTestId("item-add-blocked-note")).toHaveText(
    OWN_LIMIT_REASON,
  );
  await expect(
    member.page.getByRole("button", { name: "リストに追加", exact: true }),
  ).toHaveCount(0);
  await expect(member.page.getByLabel(/サークル名/)).toHaveCount(0);
  await member.page.getByRole("button", { name: /^1日目/ }).click();
  await showEveryItem(member.page);
  await expect(card(member.page, itemId)).toContainText("最後の1件");
  expect(await serverItems(roomId)).toHaveLength(4);

  // The host's entries are as before.
  await showPurchaseList(host.page);
  await addButtons(host.page).first().click();
  await expect(addDialog(host.page)).toBeVisible();
  await expect(announcer(host.page)).toBeEmpty();

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("an item stays in the room after the member who added it has left, and the host deletes it", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();

  await addButtons(member.page).first().click();
  const add = addDialog(member.page);
  await add.getByLabel(/サークル名/).fill("残るサークル");
  await add.getByRole("button", { name: "リストに追加", exact: true }).click();
  await confirmPlacement(member.page);
  const itemId = await addedItemId(roomId);
  const memberUid = (await memberOnServer(roomId, MEMBER_NAME)).id;
  await showEveryItem(host.page);
  await expect(card(host.page, itemId)).toContainText("残るサークル");
  await synced(member.page);

  // The member leaves the room.
  await openSharingOfOpenEvent(member.page);
  await member.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "退出する" })
    .click();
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

  // The item is still the room's, with who added it kept on the server. The
  // host is told that this person is not in the room now.
  const kept = (await serverItems(roomId)).find((item) => item.id === itemId);
  expect(textOf(kept?.fields.createdByUid)).toBe(memberUid);
  expect(
    (kept?.fields.deleted as { booleanValue?: boolean } | undefined)
      ?.booleanValue,
  ).toBe(false);
  const hostPanel = await openSyncPanel(host.page);
  await expect(hostPanel.getByTestId("sharing-sync-notices")).toContainText(
    `${MEMBER_NAME}さんが退出しました。`,
  );
  await closeSyncPanel(host.page);
  await expect(card(host.page, itemId)).toContainText("残るサークル");
  const editor = await openEditor(host.page, itemId);
  await expect(editor.getByTestId("item-added-by")).toHaveText(
    "追加した人: いまは参加していない人",
  );
  await expect(editor.getByTestId("item-content-lock-note")).toHaveCount(0);
  await closeEditor(editor);

  // Only the host can delete it now.
  await requestDelete(host.page, itemId);
  const confirm = host.page.getByRole("dialog", { name: "アイテムを削除" });
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(confirm).toBeHidden();
  await confirmPlacementIfAsked(host.page);
  await expect(card(host.page, itemId)).toHaveCount(0);
  await expect
    .poll(async () => {
      const item = (await serverItems(roomId)).find(
        (candidate) => candidate.id === itemId,
      );
      return (item?.fields.deleted as { booleanValue?: boolean } | undefined)
        ?.booleanValue;
    })
    .toBe(true);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("the member's add screen and edit dialog fit a phone, and take the keyboard", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, member, errors } = await shareBetweenTwoDevices(browser);
  const roomId = await roomIdOnServer();
  const page = member.page;
  const phone = { width: 375, height: 812 };
  await page.setViewportSize(phone);
  const insidePhone = async (part: Locator): Promise<void> => {
    await part.scrollIntoViewIfNeeded();
    await expect(part).toBeVisible();
    const box = await part.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(phone.width);
  };
  const noSidewaysScroll = async (): Promise<void> => {
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  };

  // The add screen: the day and its note fit the width.
  await page.getByRole("button", { name: "アイテム追加", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `「${EVENT}」にアイテムを追加` }),
  ).toBeVisible();
  const day = page.getByRole("combobox", { name: "参加日", exact: true });
  await insidePhone(day);
  await insidePhone(page.getByTestId("item-event-date-note"));
  await noSidewaysScroll();

  // With the keyboard: the name is typed, the day is reached and keeps the
  // focus, and Enter on the button adds the item.
  const circle = page.getByLabel(/サークル名/);
  await circle.focus();
  await page.keyboard.type("keyboard circle");
  await expect(circle).toHaveValue("keyboard circle");
  await day.focus();
  await expect(day).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(day).toHaveValue("1日目");
  const submit = page.getByRole("button", {
    name: "リストに追加",
    exact: true,
  });
  await submit.focus();
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  const placement = placementCheck(page);
  await expect(placement).toBeVisible();
  const save = placement.getByRole("button", { name: "確認して保存" });
  await insidePhone(save);
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(placement).toBeHidden();
  const itemId = await addedItemId(roomId);
  await synced(page);

  // The edit dialog of the member's own item: who added it and the day.
  await showEveryItem(page);
  const editor = await openEditor(page, itemId);
  await insidePhone(editor.getByTestId("item-added-by"));
  const editorDay = editor.getByRole("combobox", {
    name: "参加日",
    exact: true,
  });
  await insidePhone(editorDay);
  await editorDay.focus();
  await expect(editorDay).toBeFocused();
  await noSidewaysScroll();
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();

  // A refusal is shown inside the width, in words: the host's item cannot be
  // deleted by the member.
  await requestDelete(page, "item-1");
  const refusal = page.getByText(MEMBER_DELETE_REASON).first();
  await insidePhone(refusal);
  await expect(announcer(page)).toContainText(MEMBER_DELETE_REASON);
  // And the dialog of another's item says why its fields are closed.
  const locked = await openEditor(page, "item-1");
  await insidePhone(locked.getByTestId("item-content-lock-note"));
  await insidePhone(locked.getByTestId("item-added-by"));
  await noSidewaysScroll();
  await closeEditor(locked);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
