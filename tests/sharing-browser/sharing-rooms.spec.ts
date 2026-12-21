import { expect, test, type Locator } from "@playwright/test";
import {
  EVENT,
  HOST_NAME,
  MEMBER_NAME,
  hostSharesEvent,
  newDevice,
  openApp,
  openInviteAndSignIn,
  panelOf,
  resetServer,
  restoreEvent,
  signIn,
  storedOnDevice,
} from "./sharingDevices";

// Sharing across browsers, against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`
// (scripts/sharing/run-sharing-browser-tests.mjs builds the app for the
// emulators and starts them).
//
// Each browser context is one device. The Google login page is answered by
// the test: nothing leaves this computer.

test.beforeEach(resetServer);

test("a host shares an event, and a member joins by the invite link in another browser", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);
  const secret = invite.slice(invite.indexOf("#join=") + "#join=".length);

  const hostDetail = host.page.getByTestId("sharing-room-detail");
  await expect(hostDetail).toContainText("1人（上限5人）");
  await expect(hostDetail).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(
    host.page.getByRole("img", { name: "招待のQRコード" }),
  ).toBeVisible();
  // The host's device keeps the secret nowhere but on the screen.
  expect(new URL(host.page.url()).hash).toBe("");
  const hostStored = await storedOnDevice(host.page);
  expect(hostStored).toContain(EVENT);
  expect(hostStored).not.toContain(secret);

  // The member opens the link before logging in. The invite survives the
  // trip to the login page and back.
  await openInviteAndSignIn(member.page, invite);
  const preview = member.page.getByTestId("sharing-join-preview");
  await expect(preview).toContainText(`イベント${EVENT}`);
  await expect(preview).toContainText(`招待した人${HOST_NAME}`);
  await expect(preview).toContainText("アイテム3件");
  await expect(preview).toContainText("人数の上限5人");
  expect(new URL(member.page.url()).hash).toBe("");

  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有のアイテムは3件です。");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();

  // Taking the room in saves a new event, which the app asks to confirm.
  const memberDetail = member.page.getByTestId("sharing-room-detail");
  const save = member.page.getByRole("button", { name: "確認して保存" });
  await expect(memberDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(memberDetail).toContainText("2人（上限5人）");
  const members = memberDetail.getByRole("list", { name: "参加者" });
  await expect(members.getByRole("listitem")).toHaveCount(2);
  await expect(members).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(members).toContainText(MEMBER_NAME);
  const memberStored = await storedOnDevice(member.page);
  expect(memberStored).toContain(EVENT);
  expect(memberStored).not.toContain(secret);

  // The member's device now holds the event, after a reload too.
  await openApp(member.page);
  await expect(member.page.getByTestId("sharing-account-row-rooms")).toHaveText(
    `共有中: ${EVENT}`,
  );
  await expect(
    member.page.getByText(EVENT, { exact: true }).first(),
  ).toBeVisible();

  // The host reads the room again from the server and sees the member.
  await openApp(host.page);
  await host.page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await host.page
    .getByTestId("sharing-room-link")
    .getByRole("button", { name: "開く" })
    .click();
  await expect(host.page.getByTestId("sharing-room-detail")).toContainText(
    "2人（上限5人）",
  );
  await expect(host.page.getByRole("list", { name: "参加者" })).toContainText(
    MEMBER_NAME,
  );

  await host.context.close();
  await member.context.close();
});

// 2026-12-13の決定：招待を開いたtabへ、共有の担当を移す。
test("an invite opened in a second tab takes the sharing role, and the join is completed there", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);

  // The member's device already has the app open: that tab is in charge.
  await openApp(member.page);
  await member.page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await expect(panelOf(member.page)).toContainText(
    "このタブが共有の送受信を担当します。",
  );

  // The invite opens in a new tab, as a link or a QR code does. That tab
  // takes the role, also after the trip to the login page and back.
  const second = await member.context.newPage();
  await openInviteAndSignIn(second, invite);
  const join = second.getByTestId("sharing-join-room");
  await expect(second.getByTestId("sharing-join-preview")).toContainText(
    `イベント${EVENT}`,
  );
  await expect(panelOf(member.page)).toContainText(
    "担当が別のタブへ移りました。別のタブが共有の送受信を担当しています。",
  );
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = second.getByTestId("sharing-attach-room");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const detail = second.getByTestId("sharing-room-detail");
  const save = second.getByRole("button", { name: "確認して保存" });
  await expect(detail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(detail).toContainText("2人（上限5人）");
  // The host left the room screen open: the new member appears there too,
  // without the host opening the screen again.
  const hostDetail = host.page.getByTestId("sharing-room-detail");
  await expect(hostDetail).toContainText("2人（上限5人）");
  await expect(hostDetail.getByRole("list", { name: "参加者" })).toContainText(
    MEMBER_NAME,
  );

  await host.context.close();
  await member.context.close();
});
test("a device with an event of the same name takes the room in as another event", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);

  // The member already has an event with the same name and other items.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "other");
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();

  const attach = member.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("別のイベントとして取り込みます");
  await expect(
    attach.getByRole("button", { name: /へ結び付ける/ }),
  ).toHaveCount(0);
  await attach
    .getByRole("button", {
      name: `新しいイベント「${EVENT}（共有）」として取り込む`,
    })
    .click();
  const detail = member.page.getByTestId("sharing-room-detail");
  const save = member.page.getByRole("button", { name: "確認して保存" });
  await expect(detail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(detail).toBeVisible();

  await openApp(member.page);
  await expect(member.page.getByTestId("sharing-account-row-rooms")).toHaveText(
    `共有中: ${EVENT}（共有）`,
  );

  await host.context.close();
  await member.context.close();
});

test("the account finds its room from a second browser, and a replaced invite stops working", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const firstInvite = await hostSharesEvent(host.page);

  // The same Google account on a device that has never seen the room.
  const second = await newDevice(browser, "google-host");
  await openApp(second.page);
  await signIn(second.page);
  const found = second.page.getByTestId("sharing-account-room");
  await expect(found).toContainText("あなたが始めた共有");
  await found.getByRole("button", { name: "開く" }).click();
  const unlinked = second.page.getByTestId("sharing-room-detail");
  await expect(unlinked).toContainText(
    "まだこの端末のイベントに結び付いていません",
  );
  await expect(unlinked).toContainText(`「${EVENT}」の共有`);
  // The one who started the room reads its invite from the server.
  await expect(second.page.getByTestId("sharing-invite-url")).toHaveValue(
    firstInvite,
  );
  await unlinked.getByRole("button", { name: "この端末へ取り込む" }).click();
  const attach = second.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有のアイテムは3件です。");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const secondDetail = second.page.getByTestId("sharing-room-detail");
  const save = second.page.getByRole("button", { name: "確認して保存" });
  await expect(secondDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(second.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  await expect(secondDetail).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(secondDetail).not.toContainText("結び付いていません");

  // The host makes a new invite: the old link is refused.
  const hostPanel = panelOf(host.page);
  await hostPanel.getByRole("button", { name: "招待を作り直す" }).click();
  await hostPanel
    .getByRole("group", { name: "招待の作り直しの確認" })
    .getByRole("button", { name: "作り直す" })
    .click();
  const link = host.page.getByTestId("sharing-invite-url");
  await expect(link).not.toHaveValue(firstInvite);
  await expect(link).toHaveValue(/#join=[A-Za-z0-9_-]{32}$/);

  const member = await newDevice(browser, "google-member");
  await openInviteAndSignIn(member.page, firstInvite);
  await expect(panelOf(member.page).getByRole("alert")).toContainText(
    "この招待は無効です。",
  );

  await host.context.close();
  await second.context.close();
  await member.context.close();
});

test("the join preview fits a narrow screen and is completed with the keyboard alone", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);
  await openInviteAndSignIn(member.page, invite);
  const page = member.page;
  const preview = page.getByTestId("sharing-join-preview");
  const join = page.getByTestId("sharing-join-room");
  const nickname = join.getByLabel(/ニックネーム/);
  const submit = join.getByRole("button", { name: "参加する" });

  // A phone held upright, and the size a 200% zoom leaves of 1024×768.
  for (const size of [
    { width: 320, height: 568 },
    { width: 512, height: 384 },
  ]) {
    await page.setViewportSize(size);
    await expect(preview).toContainText(`イベント${EVENT}`);
    await expect(preview).toContainText(`招待した人${HOST_NAME}`);
    // Nothing is cut off sideways: the page does not scroll sideways, and
    // each part can be brought inside the width of the screen.
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    for (const part of [preview, nickname, submit]) {
      await part.scrollIntoViewIfNeeded();
      const box = await part.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
      await expect(part).toBeInViewport();
    }
  }

  // With the keyboard alone: the focus is in the dialog and stays in it.
  const focusInPanel = () =>
    page.evaluate(
      () =>
        document
          .querySelector('[data-testid="sharing-panel"]')
          ?.contains(document.activeElement) ?? false,
    );
  const tabTo = async (target: Locator): Promise<void> => {
    for (let presses = 0; presses < 40; presses++) {
      if (
        await target.evaluate((element) => element === document.activeElement)
      )
        return;
      await page.keyboard.press("Tab");
      expect(await focusInPanel()).toBe(true);
    }
    throw new Error("the control was not reached with the Tab key");
  };
  expect(await focusInPanel()).toBe(true);
  await tabTo(nickname);
  await page.keyboard.type(MEMBER_NAME);
  await expect(nickname).toHaveValue(MEMBER_NAME);
  await tabTo(submit);
  // The focused control is on the screen, not under an edge of it.
  await expect(submit).toBeInViewport();
  await page.keyboard.press("Enter");

  const attach = page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有のアイテムは3件です。");
  const takeIn = attach.getByRole("button", {
    name: `新しいイベント「${EVENT}」として取り込む`,
  });
  await tabTo(takeIn);
  await expect(takeIn).toBeInViewport();
  await page.keyboard.press("Enter");
  const detail = page.getByTestId("sharing-room-detail");
  const save = page.getByRole("button", { name: "確認して保存" });
  await expect(detail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(detail).toContainText("2人（上限5人）");

  await host.context.close();
  await member.context.close();
});
