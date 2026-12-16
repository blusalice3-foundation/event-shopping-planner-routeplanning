import { expect, test, type Page } from "@playwright/test";
import { openApp } from "./sharingDevices";

// When startup stops at the recovery screen, the application never runs, and
// it is the application that takes a sharing secret out of the address
// (SHR-JOIN-002, plan 5.4). The recovery screen removes it instead
// (src/pwa/recovery/launchFragment.ts). Decided on 2026-12-14: the login or
// the invite is not kept; the user starts it again once the app runs.

const IDENTITY = "/release-identity.json";

/** The first start cannot read the release identity: startup stops. */
const stopStartup = (page: Page): Promise<void> =>
  page.route(
    (url) => url.pathname === IDENTITY,
    (route) => route.abort("connectionfailed"),
  );

const recoveryScreen = (page: Page) =>
  page.locator('#root[data-pwa-recovery="true"]');

const SECRETS = [
  ["the return of a login", "#state=abc&id_token=aaaa.bbbb.cccc"],
  ["a login that Google refused", "#error=access_denied&state=abc"],
  ["an invite", `#join=${"A".repeat(32)}`],
] as const;

for (const [name, fragment] of SECRETS) {
  test(`the screen that stops startup takes ${name} out of the address`, async ({
    page,
  }) => {
    await stopStartup(page);
    await page.goto(`/?from=home${fragment}`);

    await expect(recoveryScreen(page)).toBeVisible();
    await expect(
      page.locator(
        '[data-diagnostic-code="first-install-identity-unavailable"]',
      ),
    ).toBeVisible();
    // Gone from the address bar; the path and the query stay.
    const address = new URL(page.url());
    expect(address.hash).toBe("");
    expect(address.pathname + address.search).toBe("/?from=home");
    expect(await page.evaluate(() => location.href)).not.toContain("#");

    // Once the app can start, it starts without the secret: nobody is logged
    // in, and no invite is open.
    await page.unrouteAll();
    await openApp(page, page.url());
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByTestId("sharing-panel")).toHaveCount(0);
    // The app did not even load the part that talks to the server, which it
    // does at once for a returning login or an invite.
    await expect(page.getByTestId("sharing-account-row")).toContainText(
      "ログインの状態は、共有を開くと確かめます",
    );
  });
}

test("the screen that stops startup leaves a fragment that is not a sharing secret", async ({
  page,
}) => {
  await stopStartup(page);
  await page.goto("/#section-2");

  await expect(recoveryScreen(page)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#section-2");
});
