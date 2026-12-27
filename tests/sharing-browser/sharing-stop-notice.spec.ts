import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  EVENT,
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
  syncIcon,
} from "./sharingDevices";

// 監査 5番（2026-12-27・2回目）：「共有が止まりました」の通知は、共有が本当に止まった時に
// だけ出す。ルームを作った直後（準備中のルームへつなぎ直す間の停止）と、この端末で
// 「共有を終了する」を押した時には、出さない。ほかの人がルームを終了した時は、出す。
// Two browsers against the Authentication and Firestore emulators with the
// real rules. Run with `npm run test:sharing-browser`.

const STOPPED = "共有が止まりました";

/**
 * Keeps every notice the page shows, in the order they appear. A notice is on
 * the screen for a few seconds only, so the test reads this list instead of
 * the screen. The list survives a reload (the trip to the login page).
 */
const keepNotices = (context: BrowserContext): Promise<void> =>
  context.addInitScript(() => {
    const KEY = "__noticesShown";
    let shown: string[] = [];
    try {
      shown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as string[];
    } catch {
      shown = [];
    }
    let present = new Set<string>();
    const scan = (): void => {
      const now = new Set<string>();
      for (const element of Array.from(
        document.querySelectorAll("[data-app-toast]"),
      )) {
        const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        now.add(text);
        if (present.has(text)) continue;
        shown.push(text);
        try {
          sessionStorage.setItem(KEY, JSON.stringify(shown));
        } catch {
          // about:blank
        }
      }
      present = now;
    };
    new MutationObserver(scan).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    document.addEventListener("DOMContentLoaded", scan);
  });
const stoppedNotices = async (page: Page): Promise<string[]> =>
  (
    await page.evaluate(
      () =>
        JSON.parse(
          sessionStorage.getItem("__noticesShown") ?? "[]",
        ) as string[],
    )
  ).filter((text) => text.includes(STOPPED));
const synced = (page: Page) =>
  expect(syncIcon(page)).toHaveAttribute("data-sync-tone", "synced", {
    timeout: 60_000,
  });

test.beforeEach(resetServer);

test("the notice that sharing stopped is not shown when a room is created or ended on this device, and is shown to the other member", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const errors: string[] = [];
  for (const device of [host, member]) {
    await keepNotices(device.context);
    device.page.on("pageerror", (error) => errors.push(error.message));
  }

  // The host creates the room. The session stops once while the room is
  // being prepared and connects again by itself: nothing is said about it.
  const invite = await hostSharesEvent(host.page, true);
  await closePanel(host.page);
  await synced(host.page);
  // The notice stays for a few seconds: one that came late would be kept too.
  await host.page.waitForTimeout(4_000);
  expect(await stoppedNotices(host.page)).toEqual([]);

  // A member joins with its own copy of the event.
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
  expect(await stoppedNotices(member.page)).toEqual([]);

  // The host ends the room on its own device.
  await openSharingOfOpenEvent(host.page);
  await host.page
    .getByTestId("sharing-room-detail")
    .getByRole("button", { name: "共有を終了する" })
    .click();
  await panelOf(host.page)
    .getByRole("button", { name: "終了する", exact: true })
    .click();

  // The member did not ask for it: its device says once that sharing stopped.
  await expect(syncIcon(member.page)).toHaveAttribute(
    "data-sync-phase",
    "stopped",
    { timeout: 90_000 },
  );
  await expect
    .poll(() => stoppedNotices(member.page), { timeout: 30_000 })
    .toHaveLength(1);

  // The host asked for it: nothing is said. Its device has finished ending
  // the room when the event is no longer listed as shared (the icon of the
  // sync goes away with the link to the room).
  await expect(panelOf(host.page)).toContainText(
    "共有中のイベントはありません。",
    { timeout: 60_000 },
  );
  await closePanel(host.page);
  await expect(syncIcon(host.page)).toHaveCount(0);
  await host.page.waitForTimeout(4_000);
  expect(await stoppedNotices(host.page)).toEqual([]);
  expect(await stoppedNotices(member.page)).toHaveLength(1);

  expect(errors).toEqual([]);
  await host.context.close();
  await member.context.close();
});
