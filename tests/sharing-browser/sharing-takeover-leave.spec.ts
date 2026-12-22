import { expect, test, type Page } from "@playwright/test";
import {
  EVENT,
  MEMBER_NAME,
  closePanel,
  closeSyncPanel,
  openSharingOfOpenEvent,
  panelOf,
  resetServer,
  savedInStore,
  serverDocuments,
  syncIcon,
} from "./sharingDevices";
import {
  DAY,
  PHONE,
  insidePhone,
  memberDetail,
  shareBetween,
  textOf,
} from "./sharingRoomOfThree";

// Leaving a room, and being taken out of it, with a list that is not done
// (SHR-TAKE-024), on three devices of the real app: the question before
// leaving says what is left that nobody took over and offers the pause mark
// instead (SHR-DEC-172); the question before the host takes a member out
// says the same of that member (SHR-DEC-190); the member's marks and the
// records of the takeover go with the member, and what was taken over stays
// in the list of whoever took it over.
// Against the Authentication and Firestore emulators with the real rules.
// Run with `npm run test:sharing-browser`.
//
// The event has three items in the spaces 東A-01a to 03a, and a map of its
// first day. The member's execute list holds the first two, the third
// member's the last.

const ids = (order: readonly number[]): string[] =>
  order.map((index) => `item-${index}`);
/** The marks on the server, standing or taken off: whom they are of. */
const serverMarks = async (roomId: string): Promise<string[]> =>
  (await serverDocuments(`sharingRooms/${roomId}/pauses`)).map((entry) =>
    textOf(entry.fields.memberUid),
  );
const serverHandoffIds = async (roomId: string): Promise<string[]> =>
  (await serverDocuments(`sharingRooms/${roomId}/handoffs`))
    .map((entry) => entry.id)
    .sort();
const memberCount = async (roomId: string): Promise<number> =>
  (await serverDocuments(`sharingRooms/${roomId}/members`)).length;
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

test.beforeEach(resetServer);

test("a member with a list that is not done leaves, or is taken out", async ({
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const { host, member, third, errors, roomId, memberUid } = await shareBetween(
    browser,
    { host: [], member: [1, 2], third: [3] },
    { mapCells: true },
  );
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  // ── 退出の確認：引き継がれていない残りと、「中断する」（SHR-DEC-172）────
  await openSharingOfOpenEvent(member.page);
  const memberRoom = member.page.getByTestId("sharing-room-detail");
  await memberRoom.getByRole("button", { name: "退出する" }).click();
  const leaveNote = panelOf(member.page).getByTestId("sharing-confirm-note");
  await expect(leaveNote).toHaveText(
    `引き継がれていない残りが2件あります（${DAY}）。退出すると、あなたの回る順番と中断の印はサーバーから消え、ほかのメンバーは、この残りを引き継げなくなります。${DAY}の残り2件を引き継いでもらうには、退出せずに「中断する」を選んでください。`,
  );
  const pauseInstead = panelOf(member.page).getByTestId("sharing-leave-pause");
  await expect(pauseInstead).toHaveText("中断する");
  // The focus is on the answer that changes nothing.
  await expect(
    panelOf(member.page).getByRole("button", { name: "やめる", exact: true }),
  ).toBeFocused();
  await shot(member.page, "01-leave-question");
  // On a screen as narrow as a phone, nothing of it is cut off.
  await member.page.setViewportSize(PHONE);
  await leaveNote.scrollIntoViewIfNeeded();
  await insidePhone(leaveNote);
  await pauseInstead.scrollIntoViewIfNeeded();
  await insidePhone(pauseInstead);
  await insidePhone(
    panelOf(member.page).getByRole("button", { name: "退出する", exact: true }),
  );
  await shot(member.page, "02-phone-leave-question");
  await member.page.setViewportSize({ width: 1280, height: 720 });

  // The mark instead of leaving, by the keyboard.
  await pauseInstead.focus();
  await member.page.keyboard.press("Enter");
  const paused = panelOf(member.page).getByTestId("sharing-leave-paused");
  await expect(paused).toHaveText(
    `${DAY}を、中断にしました。退出は、していません。ほかのメンバーが、あなたの残りを引き継げます。戻ったら、「中断を外す」を押してください。`,
    { timeout: 30_000 },
  );
  await expect(paused).not.toHaveAttribute("role", /.*/);
  await expect(
    panelOf(member.page).getByTestId("sharing-confirm-note"),
  ).toHaveCount(0);
  await shot(member.page, "03-paused-instead");
  expect(await serverMarks(roomId)).toEqual([memberUid]);
  expect(await memberCount(roomId)).toBe(3);
  // Asked again while the mark stands: the count, without the button.
  await memberRoom.getByRole("button", { name: "退出する" }).click();
  await expect(leaveNote).toContainText("引き継がれていない残りが2件あります");
  await expect(pauseInstead).toHaveCount(0);
  await panelOf(member.page)
    .getByRole("button", { name: "やめる", exact: true })
    .click();
  await closePanel(member.page);
  await expect(member.page.getByTestId("sharing-pause-line")).toBeVisible({
    timeout: 30_000,
  });

  // ── ホストが外す確認：その人の、引き継がれていない残り（SHR-DEC-190）────
  // The host's device knows of the mark, and so of what is left.
  await expect(syncIcon(host.page)).toHaveAttribute(
    "data-sync-untaken",
    "true",
    {
      timeout: 30_000,
    },
  );
  await openSharingOfOpenEvent(host.page);
  const hostRoom = host.page.getByTestId("sharing-room-detail");
  const askRemove = hostRoom.getByRole("button", {
    name: `${MEMBER_NAME}さんを外す`,
  });
  await askRemove.click();
  const removeConfirm = hostRoom.getByRole("group", {
    name: "参加者を外す確認",
  });
  await expect(removeConfirm.getByTestId("sharing-confirm-note")).toHaveText(
    `「${MEMBER_NAME}」さんの残りのうち、引き継がれていないものが2件あります（${DAY}）。外すと、ほかのメンバーは、この残りを引き継げなくなります。`,
    { timeout: 30_000 },
  );
  await shot(host.page, "04-remove-question");
  await removeConfirm
    .getByRole("button", { name: "やめる", exact: true })
    .click();
  await closePanel(host.page);

  // ── もう1人が、中断した人の残りを引き継ぐ ─────────────────────────────
  const detail = await memberDetail(third.page, memberUid);
  await detail.getByTestId("sharing-takeover-open").click();
  const takeover = third.page.getByTestId("sharing-takeover-screen");
  await expect(takeover).toBeVisible();
  await takeover.getByTestId("sharing-takeover-next").click();
  const confirm = takeover.getByTestId("sharing-takeover-confirm");
  await expect(confirm).toHaveAttribute("aria-disabled", "false", {
    timeout: 15_000,
  });
  await confirm.click();
  await expect(takeover.getByTestId("sharing-takeover-result")).toBeVisible({
    timeout: 30_000,
  });
  await takeover.getByTestId("sharing-takeover-finish").click();
  await expect(takeover).toBeHidden();
  await closeSyncPanel(third.page);
  await expect
    .poll(async () => (await savedExecuteList(third.page)).sort(), {
      timeout: 30_000,
    })
    .toEqual(ids([1, 2, 3]));
  expect(await serverHandoffIds(roomId)).toEqual(
    [`${memberUid}_item-1`, `${memberUid}_item-2`].sort(),
  );

  // ── ホストが外す：印と、引き継ぎの記録が、その人と一緒に消える ─────────
  await openSharingOfOpenEvent(host.page);
  await askRemove.click();
  await expect(removeConfirm).toContainText(
    `「${MEMBER_NAME}」さんを、この共有から外します。`,
  );
  // Everything of the member's list is taken over: nothing more is said.
  await expect(removeConfirm.getByTestId("sharing-confirm-note")).toHaveCount(
    0,
    { timeout: 30_000 },
  );
  await removeConfirm.getByRole("button", { name: "外す" }).click();
  await expect(hostRoom.getByTestId("sharing-member-removed")).toBeVisible();
  await expect.poll(() => memberCount(roomId), { timeout: 30_000 }).toBe(2);
  // In the same write as the member (protocol 5.12).
  expect(await serverMarks(roomId)).toEqual([]);
  expect(await serverHandoffIds(roomId)).toEqual([]);
  await closePanel(host.page);

  // What was taken over stays in the list of whoever took it over, and no
  // mark is shown for a member who is not there.
  await expect(third.page.getByTestId("sharing-takeover-dropped")).toHaveCount(
    0,
  );
  expect((await savedExecuteList(third.page)).sort()).toEqual(ids([1, 2, 3]));
  await expect(syncIcon(third.page)).toHaveAttribute(
    "data-sync-untaken",
    "false",
    {
      timeout: 30_000,
    },
  );

  expect(errors).toEqual([]);
});
