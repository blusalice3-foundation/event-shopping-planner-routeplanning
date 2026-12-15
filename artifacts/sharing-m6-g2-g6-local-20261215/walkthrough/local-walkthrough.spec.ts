import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  closePanel,
  hostSharesEvent,
  newDevice,
  openApp,
  openInviteAndSignIn,
  openSharingOfOpenEvent,
  panelOf,
  resetServer,
  restoreEvent,
  serverDocuments,
} from "../../../tests/sharing-browser/sharingDevices";

// M6, gates G4 and G5: a walk through the sharing screens of the release
// candidate on this computer, against the emulators with the real rules.
//
// 1. Narrow widths (320 and 375 CSS pixels): every screen of sharing is
//    captured, and nothing may be cut off sideways.
// 2. The keyboard alone: login, creation, the invite's controls, leaving and
//    closing, with the focus kept inside the dialog.
// 3. Two tabs of one device: only one sends and receives; the other cannot
//    edit the shared event and takes over when the first is closed.
//
// The screenshots and observations.json go to ESP_WALKTHROUGH_OUT. They are
// read by a person: what the test asserts is only what can be measured.

const OUT = path.resolve(
  process.env.ESP_WALKTHROUGH_OUT ??
    path.join("artifacts", "playwright", "sharing-m6-walkthrough-out"),
);
mkdirSync(OUT, { recursive: true });

const SIZES = [
  { name: "320x568", width: 320, height: 568 },
  { name: "375x812", width: 375, height: 812 },
] as const;

type Observation = Record<string, unknown>;
const observations: Observation[] = [];
const observe = (entry: Observation): void => {
  observations.push({ test: test.info().title.slice(0, 40), ...entry });
};
test.afterAll(() => {
  writeFileSync(
    path.join(OUT, `observations-${process.pid}.json`),
    `${JSON.stringify(observations, null, 2)}\n`,
    "utf8",
  );
});

const card = (page: Page, itemId: string): Locator =>
  page.locator(`[data-item-id="${itemId}"]`).first();
const strip = (page: Page): Locator => page.getByTestId("sharing-sync-strip");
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
const synced = (page: Page, timeout = 30_000) =>
  expect(strip(page)).toHaveAttribute("data-sync-tone", "synced", { timeout });
const openEvent = async (page: Page): Promise<void> => {
  await page
    .locator("li[data-menu-owner]")
    .getByText(EVENT, { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: EVENT })).toBeVisible();
};
const integerOf = (value: unknown): number =>
  Number((value as { integerValue?: string } | undefined)?.integerValue);
const roomIdOnServer = async (): Promise<string> => {
  const [room] = await serverDocuments("sharingRooms");
  if (!room) throw new Error("no room on the server");
  return room.id;
};
const rowVersionOnServer = async (
  roomId: string,
  itemId: string,
): Promise<number> => {
  const found = (await serverDocuments(`sharingRooms/${roomId}/items`)).find(
    (document) => document.id === itemId,
  );
  if (!found) throw new Error(`no item ${itemId} on the server`);
  return integerOf(found.fields.rowVersion);
};
const radialControls = (context: BrowserContext): Promise<void> =>
  context.addInitScript(() =>
    localStorage.setItem("purchaseStatusControlMode", "radial"),
  );

/**
 * At each narrow width: nothing scrolls sideways, and no visible part of the
 * scope (a test ID; the sharing dialog unless named) reaches past an edge of
 * the screen. One screenshot for each width.
 */
const capture = async (
  page: Page,
  name: string,
  scope = "sharing-panel",
): Promise<void> => {
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(250);
    const measured = await page.evaluate((testId) => {
      const root = document.querySelector(`[data-testid="${testId}"]`);
      const width = document.documentElement.clientWidth;
      const outside: string[] = [];
      if (root)
        for (const element of root.querySelectorAll(
          "button, input, select, textarea, a, img, canvas, svg, p, li, dt, dd, h2, h3, h4, label, [role='status'], [role='alert']",
        )) {
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          const style = getComputedStyle(element);
          if (style.visibility === "hidden" || style.display === "none")
            continue;
          if (box.left < -1 || box.right > width + 1)
            outside.push(
              `${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 24)}" ${Math.round(box.left)}..${Math.round(box.right)}`,
            );
        }
      return {
        scopeFound: root !== null,
        sideways:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        outside,
      };
    }, scope);
    await page.screenshot({ path: path.join(OUT, `${name}-${size.name}.png`) });
    observe({ step: name, size: size.name, scope, ...measured });
    expect
      .soft(measured.scopeFound, `${name} ${size.name}: the scope is shown`)
      .toBe(true);
    expect
      .soft(measured.sideways, `${name} ${size.name}: no sideways scroll`)
      .toBeLessThanOrEqual(0);
    expect
      .soft(measured.outside, `${name} ${size.name}: nothing past an edge`)
      .toEqual([]);
  }
};

/** The control can be brought onto the screen, inside its width. */
const reach = async (page: Page, control: Locator, name: string) => {
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await control.scrollIntoViewIfNeeded();
    await expect
      .soft(control, `${name} is on the screen at ${size.name}`)
      .toBeInViewport();
    const box = await control.boundingBox();
    expect.soft(box, `${name} has a place at ${size.name}`).not.toBeNull();
    if (!box) continue;
    expect
      .soft(box.x, `${name}: left edge at ${size.name}`)
      .toBeGreaterThanOrEqual(0);
    expect
      .soft(box.x + box.width, `${name}: right edge at ${size.name}`)
      .toBeLessThanOrEqual(size.width);
    // WCAG 2.2 AA (2.5.8): a target of at least 24 by 24 CSS pixels.
    observe({
      step: `target ${name}`,
      size: size.name,
      width: Math.round(box.width),
      height: Math.round(box.height),
    });
    expect
      .soft(Math.min(box.width, box.height), `${name}: target size at ${size.name}`)
      .toBeGreaterThanOrEqual(24);
  }
};

const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return "(the page)";
    const label =
      element.getAttribute("aria-label") ??
      (element.textContent ?? "").trim().slice(0, 40);
    return `${element.tagName.toLowerCase()} "${label}"`;
  });
const focusInPanel = (page: Page): Promise<boolean> =>
  page.evaluate(
    () =>
      document
        .querySelector('[data-testid="sharing-panel"]')
        ?.contains(document.activeElement) ?? false,
  );
/**
 * Presses Tab until the control has the focus. With `inPanel`, the focus may
 * not leave the sharing dialog on the way.
 */
const tabTo = async (
  page: Page,
  target: Locator,
  name: string,
  inPanel = true,
): Promise<void> => {
  for (let presses = 0; presses < 120; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      observe({ step: `Tab to ${name}`, presses });
      return;
    }
    await page.keyboard.press("Tab");
    if (inPanel)
      expect(
        await focusInPanel(page),
        `on the way to ${name}, the focus stays in the dialog (it is on ${await focused(page)})`,
      ).toBe(true);
  }
  throw new Error(`${name} was not reached with the Tab key`);
};

test.beforeEach(resetServer);

test("narrow widths: every screen of sharing fits 320 and 375 pixels", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member]) {
    await radialControls(device.context);
    await device.page.setViewportSize({ width: 375, height: 812 });
    device.page.on("pageerror", (error) => errors.push(error.message));
  }

  // The host: before the login, after it, the creation, the room.
  await openApp(host.page);
  await host.page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await expect(panelOf(host.page)).toBeVisible();
  await capture(host.page, "01-host-before-login");
  await reach(
    host.page,
    panelOf(host.page).getByRole("button", { name: "Googleでログイン" }),
    "Googleでログイン",
  );
  await panelOf(host.page)
    .getByRole("button", { name: "Googleでログイン" })
    .click();
  await expect(host.page.getByTestId("sharing-account-row-state")).toHaveText(
    "ログイン中",
  );
  await expect(panelOf(host.page)).toBeVisible();
  await capture(host.page, "02-host-after-login");
  await closePanel(host.page);
  await restoreEvent(host.page, EVENT, "item", true, true);
  await openSharingOfOpenEvent(host.page);
  const create = host.page.getByTestId("sharing-create-room");
  await expect(create).toContainText(`「${EVENT}」の共有を始める`);
  await capture(host.page, "03-host-create");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  const start = create.getByRole("button", { name: "共有を始める" });
  await reach(host.page, start, "共有を始める");
  await capture(host.page, "04-host-create-bottom");
  await start.click();
  await expect(host.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
    { timeout: 60_000 },
  );
  const invite = await host.page.getByTestId("sharing-invite-url").inputValue();
  await capture(host.page, "05-host-room-top");
  const hostPanel = panelOf(host.page);
  await reach(
    host.page,
    host.page.getByRole("img", { name: "招待のQRコード" }),
    "招待のQRコード",
  );
  await capture(host.page, "06-host-room-qr");
  await reach(
    host.page,
    hostPanel.getByRole("button", { name: "共有を終了する" }),
    "共有を終了する",
  );
  await capture(host.page, "07-host-room-bottom");
  await hostPanel.getByRole("button", { name: "招待を作り直す" }).click();
  const again = hostPanel.getByRole("group", { name: "招待の作り直しの確認" });
  await expect(again).toBeVisible();
  await reach(
    host.page,
    again.getByRole("button", { name: "作り直す" }),
    "作り直す",
  );
  await capture(host.page, "08-host-invite-again-confirm");
  await again.getByRole("button", { name: "やめる" }).click();
  await closePanel(host.page);
  await synced(host.page);
  await capture(host.page, "09-host-event-synced", "sharing-sync-strip");

  // The member: the invite before the login, the preview, the attachment.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item", true, true);
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await expect(member.page.getByTestId("sharing-join-preview")).toContainText(
    `イベント${EVENT}`,
  );
  await capture(member.page, "10-member-join-preview");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await reach(
    member.page,
    join.getByRole("button", { name: "参加する" }),
    "参加する",
  );
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有の品目は3件です。");
  await capture(member.page, "11-member-attach");
  await attach.getByRole("button", { name: `「${EVENT}」へ結び付ける` }).click();
  const replace = attach.getByRole("button", { name: "置き換えて結び付ける" });
  await expect(replace).toBeVisible();
  await reach(member.page, replace, "置き換えて結び付ける");
  await capture(member.page, "12-member-attach-replace-maps");
  await replace.click();
  const memberDetail = member.page.getByTestId("sharing-room-detail");
  await expect(memberDetail).toBeVisible();
  await expect(memberDetail).toContainText("2人（上限5人）");
  await capture(member.page, "13-member-room");
  const leave = memberDetail.getByRole("button", { name: "退出する" });
  await reach(member.page, leave, "退出する");
  await leave.click();
  const leaveConfirm = memberDetail.getByRole("group", { name: "確認" });
  await expect(leaveConfirm).toBeVisible();
  await capture(member.page, "14-member-leave-confirm");
  await leaveConfirm.getByRole("button", { name: "やめる" }).click();
  await closePanel(member.page);
  await openEvent(member.page);
  await synced(member.page);

  // What the other did, in words and not by a color alone.
  await setStatus(host.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(member.page, "item-1", "購入済")).toBeVisible();
  const mark = card(member.page, "item-1").getByTestId("sharing-purchase-mark");
  await expect(mark).toContainText(`購入記録を最後に変えたのは${HOST_NAME}さん`);
  await synced(member.page);
  observe({
    step: "strip synced",
    text: (await strip(member.page).innerText()).slice(0, 300),
  });
  await capture(member.page, "15-member-event-received", "sharing-sync-strip");

  // Cut off: the line says so, and counts what is not sent.
  await member.context.setOffline(true);
  await expect(strip(member.page)).toHaveAttribute(
    "data-sync-phase",
    "reconnecting",
    { timeout: 30_000 },
  );
  await setStatus(member.page, "item-2", "未購入", "Purchased");
  await expect(strip(member.page)).toHaveAttribute("data-sync-pending", "1");
  observe({
    step: "strip cut off with one change not sent",
    text: (await strip(member.page).innerText()).slice(0, 400),
  });
  await capture(member.page, "16-member-event-cut-off", "sharing-sync-strip");

  // Both changed the same item: the member's user decides.
  await setStatus(host.page, "item-2", "未購入", "Absent");
  await synced(host.page);
  await member.context.setOffline(false);
  await expect(strip(member.page)).toHaveAttribute(
    "data-sync-tone",
    "attention",
    { timeout: 90_000 },
  );
  observe({
    step: "strip with a change to look at",
    text: (await strip(member.page).innerText()).slice(0, 400),
  });
  await capture(member.page, "17-member-event-attention", "sharing-sync-strip");
  await reach(
    member.page,
    member.page.getByTestId("sharing-attention-open"),
    "要確認を開く",
  );
  await member.page.getByTestId("sharing-attention-open").click();
  const attention = member.page.getByRole("dialog", { name: "要確認の変更" });
  await expect(attention).toBeVisible();
  await capture(member.page, "18-member-attention", "sharing-attention-dialog");
  const sendAgain = attention.getByRole("button", {
    name: "この端末の変更をもう一度送る",
  });
  await reach(member.page, sendAgain, "この端末の変更をもう一度送る");
  await sendAgain.click();
  await expect(attention).toBeHidden();
  await synced(member.page, 60_000);
  await expect(statusButton(host.page, "item-2", "購入済")).toBeVisible();

  // The host takes the member out: the member's device says why it stopped.
  await openSharingOfOpenEvent(host.page);
  const hostDetail = host.page.getByTestId("sharing-room-detail");
  await expect(hostDetail.getByTestId("sharing-room-member")).toHaveCount(2);
  await capture(host.page, "19-host-room-two-members");
  const takeOut = hostDetail.getByRole("button", {
    name: `${MEMBER_NAME}さんを外す`,
  });
  await reach(host.page, takeOut, "外す");
  await takeOut.click();
  const remove = hostDetail.getByRole("group", { name: "参加者を外す確認" });
  await expect(remove).toBeVisible();
  await capture(host.page, "20-host-remove-confirm");
  await remove.getByRole("button", { name: "外す" }).click();
  await expect(hostDetail.getByTestId("sharing-member-removed")).toBeVisible();
  await capture(host.page, "21-host-member-removed");
  await expect(strip(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );
  observe({
    step: "strip stopped after the member was taken out",
    text: (await strip(member.page).innerText()).slice(0, 600),
  });
  await capture(member.page, "22-member-event-stopped", "sharing-sync-strip");
  await openSharingOfOpenEvent(member.page);
  await expect(member.page.getByTestId("sharing-room-detail")).toBeVisible();
  await expect(
    member.page
      .getByTestId("sharing-room-detail")
      .getByRole("button", { name: "一覧から外す" }),
  ).toBeVisible({ timeout: 30_000 });
  await capture(member.page, "23-member-room-taken-out");

  // The host closes the room.
  const close = hostDetail.getByRole("button", { name: "共有を終了する" });
  await close.scrollIntoViewIfNeeded();
  await close.click();
  const closeConfirm = hostDetail.getByRole("group", { name: "確認" });
  await expect(closeConfirm).toBeVisible();
  await reach(
    host.page,
    closeConfirm.getByRole("button", { name: "終了する" }),
    "終了する",
  );
  await capture(host.page, "24-host-close-confirm");
  await closeConfirm.getByRole("button", { name: "終了する" }).click();
  await expect(hostPanel).toContainText("共有中のイベントはありません。", {
    timeout: 60_000,
  });
  await capture(host.page, "25-host-after-close");

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});

test("the keyboard alone: login, creation, the invite, leaving and closing", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  await host.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = host.page;
  const panel = panelOf(page);

  // From the event list to the dialog, and through the login.
  await openApp(page);
  await tabTo(
    page,
    page
      .getByTestId("sharing-account-row")
      .getByRole("button", { name: "共有を開く" }),
    "共有を開く",
    false,
  );
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  observe({ step: "focus when the dialog opens", focus: await focused(page) });
  expect(await focusInPanel(page)).toBe(true);
  await tabTo(
    page,
    panel.getByRole("button", { name: "Googleでログイン" }),
    "Googleでログイン",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sharing-account-row-state")).toHaveText(
    "ログイン中",
  );
  await expect(panel).toBeVisible();
  observe({ step: "focus after the login", focus: await focused(page) });
  expect
    .soft(await focusInPanel(page), "after the login, the focus is in the dialog")
    .toBe(true);

  // Esc closes the dialog; the focus is not lost.
  await page.keyboard.press("Escape");
  await expect.soft(panel, "Esc closes the dialog").toBeHidden();
  observe({ step: "focus after Esc", focus: await focused(page) });
  if (await panel.isVisible()) await closePanel(page);

  // Opened by a button of this page and closed with Esc: the focus returns
  // to that button.
  const opener = page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" });
  await tabTo(page, opener, "共有を開く（ログインの後）", false);
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  expect(await focusInPanel(page)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  observe({
    step: "focus after Esc (opened by a button of this page)",
    focus: await focused(page),
  });
  await expect
    .soft(opener, "after Esc, the focus returns to the button that opened it")
    .toBeFocused();

  // The event comes from a file (not a keyboard matter); then the main menu.
  await restoreEvent(page, EVENT, "item", true);
  await tabTo(
    page,
    page.getByRole("button", { name: "メインメニュー", exact: true }),
    "メインメニュー",
    false,
  );
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByTestId("sharing-entry"), "共有（メニュー）", false);
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  expect(await focusInPanel(page)).toBe(true);

  // The creation.
  const create = page.getByTestId("sharing-create-room");
  await tabTo(page, create.getByLabel(/ニックネーム/), "ニックネーム");
  await page.keyboard.type(HOST_NAME);
  await tabTo(
    page,
    create.getByRole("button", { name: "共有を始める" }),
    "共有を始める",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
    { timeout: 60_000 },
  );
  observe({ step: "focus after the creation", focus: await focused(page) });
  expect
    .soft(await focusInPanel(page), "after the creation, the focus is in the dialog")
    .toBe(true);
  const link = page.getByTestId("sharing-invite-url");
  await expect(link).toHaveValue(/#join=[A-Za-z0-9_-]{32}$/);
  const invite = await link.inputValue();

  // The invite's controls: copy, make again (asked first, cancelled), stop
  // (asked first, cancelled).
  const copy = panel.getByRole("button", { name: "URLをコピー" });
  await tabTo(page, copy, "URLをコピー");
  await page.keyboard.press("Enter");
  await expect(panel.getByText("コピーしました。")).toBeVisible();
  await expect.soft(copy, "the focus stays on the copy button").toBeFocused();
  expect
    .soft(
      await page.evaluate(() => navigator.clipboard.readText()),
      "the clipboard holds the invite",
    )
    .toBe(invite);
  for (const [button, group] of [
    ["招待を作り直す", "招待の作り直しの確認"],
    ["招待を止める", "招待を止める確認"],
  ] as const) {
    const trigger = panel.getByRole("button", { name: button });
    await tabTo(page, trigger, button);
    await page.keyboard.press("Enter");
    const question = panel.getByRole("group", { name: group });
    await expect(question).toBeVisible();
    await expect
      .soft(
        question.getByRole("button", { name: "やめる" }),
        `${button}: the focus goes to the answer that changes nothing`,
      )
      .toBeFocused();
    observe({ step: `focus in ${group}`, focus: await focused(page) });
    await tabTo(page, question.getByRole("button", { name: "やめる" }), "やめる");
    await page.keyboard.press("Enter");
    await expect(question).toBeHidden();
    await expect
      .soft(trigger, `${button}: the focus returns to the button`)
      .toBeFocused();
    observe({ step: `focus after ${group}`, focus: await focused(page) });
  }
  await expect(link).toHaveValue(invite);

  // A member joins (with the mouse: the join by the keyboard alone is in
  // tests/sharing-browser/sharing-rooms.spec.ts) and leaves by the keyboard.
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  await member.page
    .getByTestId("sharing-attach-room")
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const memberDetail = member.page.getByTestId("sharing-room-detail");
  const save = member.page.getByRole("button", { name: "確認して保存" });
  await expect(memberDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(memberDetail).toContainText("2人（上限5人）");
  // The host's open screen shows the member without being opened again.
  await expect(page.getByTestId("sharing-room-detail")).toContainText(
    "2人（上限5人）",
    { timeout: 60_000 },
  );
  await member.page.bringToFront();
  const leave = memberDetail.getByRole("button", { name: "退出する" });
  await tabTo(member.page, leave, "退出する");
  await member.page.keyboard.press("Enter");
  const leaveQuestion = memberDetail.getByRole("group", { name: "確認" });
  await expect(leaveQuestion).toBeVisible();
  await expect
    .soft(
      leaveQuestion.getByRole("button", { name: "やめる" }),
      "leaving: the focus goes to the answer that changes nothing",
    )
    .toBeFocused();
  await tabTo(
    member.page,
    leaveQuestion.getByRole("button", { name: "退出する" }),
    "退出する（確認）",
  );
  await member.page.keyboard.press("Enter");
  await expect(memberDetail).toBeHidden({ timeout: 60_000 });
  observe({
    step: "after leaving by the keyboard",
    focus: await focused(member.page),
    focusInPanel: await focusInPanel(member.page),
    panel: (await panelOf(member.page).innerText()).slice(0, 300),
  });
  expect
    .soft(
      await focusInPanel(member.page),
      "after leaving, the focus is in the dialog",
    )
    .toBe(true);
  await expect
    .poll(
      async () =>
        (await serverDocuments(`sharingRooms/${await roomIdOnServer()}/members`))
          .length,
    )
    .toBe(1);

  // The host closes the room by the keyboard.
  await page.bringToFront();
  const hostDetail = page.getByTestId("sharing-room-detail");
  await expect(hostDetail).toContainText("1人（上限5人）", { timeout: 60_000 });
  const close = hostDetail.getByRole("button", { name: "共有を終了する" });
  await tabTo(page, close, "共有を終了する");
  await page.keyboard.press("Enter");
  const closeQuestion = hostDetail.getByRole("group", { name: "確認" });
  await expect(closeQuestion).toBeVisible();
  await expect
    .soft(
      closeQuestion.getByRole("button", { name: "やめる" }),
      "closing: the focus goes to the answer that changes nothing",
    )
    .toBeFocused();
  await tabTo(
    page,
    closeQuestion.getByRole("button", { name: "終了する" }),
    "終了する（確認）",
  );
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("共有中のイベントはありません。", {
    timeout: 60_000,
  });
  observe({
    step: "after closing by the keyboard",
    focus: await focused(page),
    focusInPanel: await focusInPanel(page),
  });
  expect
    .soft(await focusInPanel(page), "after closing, the focus is in the dialog")
    .toBe(true);
  // The room is closed on the server, and its items are gone.
  const [closedRoom] = await serverDocuments("sharingRooms");
  expect(closedRoom?.fields.closedAt).toBeDefined();
  expect(
    await serverDocuments(`sharingRooms/${closedRoom?.id}/items`),
  ).toHaveLength(0);

  await host.context.close();
  await member.context.close();
});

test("two tabs of one device: one sends and receives, the other takes over when it is closed", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const host = await newDevice(browser, "google-host");
  await radialControls(host.context);
  const first = host.page;
  await hostSharesEvent(first, true);
  await closePanel(first);
  await synced(first);
  const roomId = await roomIdOnServer();

  // A second tab of the same browser opens the same event.
  const second = await host.context.newPage();
  await openApp(second);
  await openEvent(second);
  const readOnly = second.getByTestId("sharing-read-only-notice");
  await expect(readOnly).toBeVisible({ timeout: 30_000 });
  observe({
    step: "second tab: the notice on the event",
    text: await readOnly.innerText(),
  });
  await second.screenshot({ path: path.join(OUT, "31-second-tab-event.png") });
  await expect(second.getByTestId("sharing-sync-strip")).toHaveCount(0);

  // An entry in the second tab is refused, with the reason; nothing is sent.
  await statusButton(second, "item-1", "未購入").click();
  const radio = second.getByRole("radio", {
    name: "Purchasedに変更",
    exact: true,
  });
  const radioShown = await radio
    .waitFor({ state: "visible", timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (radioShown) await radio.click();
  await second.waitForTimeout(1_500);
  observe({
    step: "second tab: an entry",
    radioShown,
    refusal: await second
      .getByTestId("item-entry-refusal-announcer")
      .innerText()
      .catch(() => "(no announcer)"),
    statusUnchanged: await statusButton(second, "item-1", "未購入").isVisible(),
  });
  await second.keyboard.press("Escape");
  await expect
    .soft(
      statusButton(second, "item-1", "未購入"),
      "the second tab does not change the shared event",
    )
    .toBeVisible();
  await second.screenshot({ path: path.join(OUT, "32-second-tab-refused.png") });
  expect(await rowVersionOnServer(roomId, "item-1")).toBe(1);

  // The dialog in the second tab says which tab is in charge.
  await second.bringToFront();
  await openSharingOfOpenEvent(second);
  await expect
    .soft(panelOf(second))
    .toContainText("別のタブが共有を担当しています。");
  await expect
    .soft(
      panelOf(second).getByRole("button", { name: "この端末の結び付けを外す" }),
      "the tab that is not in charge cannot take the room off the device",
    )
    .toBeDisabled();
  observe({
    step: "second tab: the dialog",
    text: (await panelOf(second).innerText()).slice(0, 500),
  });
  await second.screenshot({ path: path.join(OUT, "33-second-tab-dialog.png") });
  await closePanel(second);

  // The first tab goes on sending.
  await first.bringToFront();
  await setStatus(first, "item-2", "未購入", "Purchased");
  await synced(first);
  await expect.poll(() => rowVersionOnServer(roomId, "item-2")).toBe(2);
  const secondSawIt = await statusButton(second, "item-2", "購入済")
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  observe({ step: "second tab: shows the first tab's change", secondSawIt });

  // The first tab is closed: the second takes over, with the screen it had.
  const textOf = async (locator: Locator): Promise<string> =>
    (await locator.count()) > 0 ? locator.first().innerText() : "(not shown)";
  const shownStatus = async (itemId: string): Promise<string> => {
    for (const label of ["未購入", "購入済", "後回し", "売切", "欠席"])
      if (await statusButton(second, itemId, label).isVisible()) return label;
    return "(not found)";
  };
  await first.close();
  await second.bringToFront();
  await expect(strip(second)).toBeVisible({ timeout: 60_000 });
  await second.waitForTimeout(5_000);
  observe({
    step: "second tab after the first was closed: the event, before a reload",
    tone: await strip(second).getAttribute("data-sync-tone"),
    phase: await strip(second).getAttribute("data-sync-phase"),
    strip: (await strip(second).innerText()).slice(0, 400),
    readOnlyNotice: await textOf(second.getByTestId("sharing-read-only-notice")),
    reloadNotice: await textOf(second.getByTestId("sharing-reload-notice")),
    item1: await shownStatus("item-1"),
    item2: await shownStatus("item-2"),
    serverRowVersionOfItem2: await rowVersionOnServer(roomId, "item-2"),
  });
  await second.screenshot({ path: path.join(OUT, "34-second-tab-took-over.png") });
  const openAttention = second.getByTestId("sharing-attention-open");
  if ((await openAttention.count()) > 0) {
    await openAttention.click();
    const attention = second.getByTestId("sharing-attention-dialog");
    await expect(attention).toBeVisible();
    observe({
      step: "second tab after the first was closed: what it asks about",
      text: (await attention.innerText()).slice(0, 700),
    });
    await second.screenshot({
      path: path.join(OUT, "35-second-tab-attention.png"),
    });
    // Nothing is decided here: the dialog is closed as it is.
    await attention.getByRole("button", { name: "閉じる" }).click();
    await expect(attention).toBeHidden();
  }
  await openSharingOfOpenEvent(second);
  await expect(second.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
    { timeout: 60_000 },
  );
  await expect(second.getByTestId("sharing-room-other-tab")).toHaveCount(0);
  await second
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "戻る" })
    .click();
  observe({
    step: "second tab after the first was closed: the dialog",
    text: (await panelOf(second).innerText()).slice(0, 500),
  });
  await expect
    .soft(panelOf(second))
    .toContainText("このタブが共有の送受信を担当します。");
  await second.screenshot({ path: path.join(OUT, "36-second-tab-in-charge.png") });
  await closePanel(second);
  expect(await rowVersionOnServer(roomId, "item-2")).toBe(2);

  // After a reload, as the dialog asks.
  await openApp(second);
  await openEvent(second);
  await expect(strip(second)).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() => strip(second).getAttribute("data-sync-tone"), {
      timeout: 60_000,
    })
    .toMatch(/^(synced|attention)$/);
  observe({
    step: "second tab after a reload",
    tone: await strip(second).getAttribute("data-sync-tone"),
    strip: (await strip(second).innerText()).slice(0, 300),
    item1: await shownStatus("item-1"),
    item2: await shownStatus("item-2"),
    serverRowVersionOfItem2: await rowVersionOnServer(roomId, "item-2"),
  });
  await second.screenshot({ path: path.join(OUT, "37-second-tab-reloaded.png") });
  await expect
    .soft(strip(second), "after a reload, the tab is in sync")
    .toHaveAttribute("data-sync-tone", "synced");
  await expect
    .soft(
      statusButton(second, "item-2", "購入済"),
      "after a reload, the tab shows what the first tab recorded",
    )
    .toBeVisible();
  if ((await strip(second).getAttribute("data-sync-tone")) === "synced") {
    await setStatus(second, "item-3", "未購入", "Postpone");
    await synced(second);
    await expect.poll(() => rowVersionOnServer(roomId, "item-3")).toBe(2);
  }
  expect(await rowVersionOnServer(roomId, "item-1")).toBe(1);
  expect(await rowVersionOnServer(roomId, "item-2")).toBe(2);

  await host.context.close();
});

test("after the room is closed, the member's device keeps the event and writes it to a sheet", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  for (const device of [host, member]) await radialControls(device.context);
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
  await setStatus(member.page, "item-1", "未購入", "Purchased");
  await expect(statusButton(host.page, "item-1", "購入済")).toBeVisible();
  await synced(member.page);

  // The host closes the room.
  await openSharingOfOpenEvent(host.page);
  const hostDetail = host.page.getByTestId("sharing-room-detail");
  await hostDetail.getByRole("button", { name: "共有を終了する" }).click();
  await hostDetail
    .getByRole("group", { name: "確認" })
    .getByRole("button", { name: "終了する" })
    .click();
  await expect(panelOf(host.page)).toContainText(
    "共有中のイベントはありません。",
    { timeout: 60_000 },
  );

  // The member's device finds out by itself and says how to keep the event.
  const started = Date.now();
  await expect(strip(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 180_000 },
  );
  observe({
    step: "member's line after the room was closed",
    secondsUntilShown: Math.round((Date.now() - started) / 1000),
    text: (await strip(member.page).innerText()).slice(0, 600),
  });
  await expect(strip(member.page)).toContainText("「Excel形式で出力」");
  await member.page.screenshot({
    path: path.join(OUT, "41-member-room-closed.png"),
  });
  // The event is still the device's own: another record is made.
  await setStatus(member.page, "item-2", "未購入", "Postpone");
  await expect(statusButton(member.page, "item-2", "後回し")).toBeVisible();

  // The way out that the line names: the sheet.
  await openApp(member.page);
  await member.page.getByRole("button", { name: "メニュー", exact: true }).click();
  await member.page.getByRole("button", { name: /Excel形式で出力/ }).click();
  const downloading = member.page.waitForEvent("download");
  await member.page
    .getByRole("button", { name: "エクスポート", exact: true })
    .click();
  const file = await downloading;
  const saved = path.join(OUT, "member-after-close.xlsx");
  await file.saveAs(saved);
  observe({
    step: "the sheet written after the room was closed",
    name: file.suggestedFilename().replace(/[^.A-Za-z0-9_-]/g, "x"),
    bytes: statSync(saved).size,
  });
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  expect(statSync(saved).size).toBeGreaterThan(2_000);

  await host.context.close();
  await member.context.close();
});
