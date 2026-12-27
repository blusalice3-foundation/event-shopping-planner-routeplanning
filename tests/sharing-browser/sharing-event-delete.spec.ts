import { expect, test, type Page } from "@playwright/test";
import {
  EVENT,
  MEMBER_NAME,
  closePanel,
  hostSharesEvent,
  newDevice,
  openApp,
  openInviteAndSignIn,
  panelOf,
  resetServer,
  restoreEvent,
  serverDocuments,
} from "./sharingDevices";

// 監査 3番（2026-12-27・2回目。D1：案A）：共有が続いているイベントは、削除を断る。
// 確認は出さず、理由（host は「共有を終了する」、member は「退出する」を先に行うこと）を
// メニューの中に示す。終了・退出の後は、これまでどおり、確認して削除できる。
// Two browsers against the Authentication and Firestore emulators with the
// real rules. Run with `npm run test:sharing-browser`.

const HOST_REASON = `「${EVENT}」は共有中のため、削除できません。削除しても、ルームは残り、ほかの参加者は共有中のままになるためです。共有の画面で「共有を終了する」を押してから、削除してください。`;
const MEMBER_REASON = `「${EVENT}」は共有中のため、削除できません。削除しても、あなたの回る順番が、ほかの参加者の画面に残るためです。共有の画面で「退出する」を押してから、削除してください。`;
const CONFIRM = `「${EVENT}」を削除しますか？この操作は元に戻せません。`;

const eventRow = (page: Page) =>
  page.locator("li[data-menu-owner]").filter({ hasText: EVENT });
const eventMenu = (page: Page) =>
  page.getByRole("dialog", { name: `${EVENT}の操作` });
const openEventMenu = async (page: Page): Promise<void> => {
  await eventRow(page)
    .getByRole("button", { name: "メニュー", exact: true })
    .click();
  await expect(eventMenu(page)).toBeVisible();
};
const pressDelete = (page: Page): Promise<void> =>
  eventMenu(page).getByRole("button", { name: "削除" }).click();
const refusal = (page: Page) => page.locator("[data-event-delete-refusal]");

/** Every confirmation the page asked for, answered as the test sets. */
const watchConfirms = (page: Page) => {
  const state = { asked: [] as string[], accept: false };
  page.on("dialog", (dialog) => {
    state.asked.push(dialog.message());
    void (state.accept ? dialog.accept() : dialog.dismiss());
  });
  return state;
};
const toEventList = async (page: Page): Promise<void> => {
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page
    .getByRole("button", { name: "イベント一覧画面へ", exact: true })
    .click();
  await expect(eventRow(page)).toBeVisible();
};
/** From the event's menu: the sharing screen of that event. */
const openSharingFromMenu = async (page: Page): Promise<void> => {
  await eventMenu(page)
    .getByRole("button", { name: "👥 共有", exact: true })
    .click();
  await expect(page.getByTestId("sharing-room-detail")).toBeVisible();
};
/**
 * Presses 「削除」 until the confirmation is asked (the device has finished
 * ending or leaving the room), answers no, and then deletes the event.
 */
const deleteOnceAllowed = async (
  page: Page,
  confirms: ReturnType<typeof watchConfirms>,
): Promise<void> => {
  await openEventMenu(page);
  await expect
    .poll(
      async () => {
        await pressDelete(page);
        await page.waitForTimeout(300);
        return confirms.asked.length;
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  expect(confirms.asked[0]).toBe(CONFIRM);
  await expect(refusal(page)).toHaveCount(0);
  // Answered no so far: the event is still there.
  await expect(eventRow(page)).toBeVisible();
  confirms.accept = true;
  await pressDelete(page);
  await expect(eventRow(page)).toHaveCount(0);
  await expect(page.getByText("保存されたリストはありません")).toBeVisible();
};

test.beforeEach(resetServer);

test("an event whose room goes on cannot be deleted by the host or a member, and can be after the room is ended or left", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member])
    device.page.on("pageerror", (error) => errors.push(error.message));
  const hostConfirms = watchConfirms(host.page);
  const memberConfirms = watchConfirms(member.page);

  const invite = await hostSharesEvent(host.page);
  await closePanel(host.page);
  await toEventList(host.page);

  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "item");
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
  await expect(eventRow(member.page)).toBeVisible();

  // ── the host: refused, with what to do first ───────────────────────────
  await openEventMenu(host.page);
  await pressDelete(host.page);
  await expect(refusal(host.page)).toHaveText(HOST_REASON);
  expect(hostConfirms.asked).toEqual([]);
  await expect(eventRow(host.page)).toBeVisible();

  // ── the member: refused, with its own way out ──────────────────────────
  await openEventMenu(member.page);
  await pressDelete(member.page);
  await expect(refusal(member.page)).toHaveText(MEMBER_REASON);
  expect(memberConfirms.asked).toEqual([]);
  await expect(eventRow(member.page)).toBeVisible();
  // Nothing left the server: the room is there, with both members.
  const rooms = await serverDocuments("sharingRooms");
  expect(rooms).toHaveLength(1);
  expect(
    await serverDocuments(`sharingRooms/${rooms[0].id}/members`),
  ).toHaveLength(2);

  // ── the member leaves, and deletes its event ───────────────────────────
  await openSharingFromMenu(member.page);
  await member.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "退出する" })
    .click();
  await panelOf(member.page)
    .getByRole("button", { name: "退出する", exact: true })
    .last()
    .click();
  await closePanel(member.page);
  await deleteOnceAllowed(member.page, memberConfirms);

  // The host's event is still shared: its delete is still refused.
  await pressDelete(host.page);
  await expect(refusal(host.page)).toHaveText(HOST_REASON);
  expect(hostConfirms.asked).toEqual([]);

  // ── the host ends the room, and deletes its event ──────────────────────
  await openSharingFromMenu(host.page);
  await host.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "共有を終了する" })
    .click();
  await panelOf(host.page)
    .getByRole("button", { name: "終了する", exact: true })
    .click();
  await expect(panelOf(host.page)).toContainText(
    "共有中のイベントはありません。",
    { timeout: 60_000 },
  );
  await closePanel(host.page);
  await deleteOnceAllowed(host.page, hostConfirms);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
