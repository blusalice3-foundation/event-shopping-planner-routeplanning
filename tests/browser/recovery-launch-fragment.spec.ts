import { expect, test } from "@playwright/test";

// The build these tests run against has sharing off. With sharing off the
// address is neither read nor changed (SHR-FLG): the recovery screen, which
// removes a sharing secret from the address in a build with sharing
// (src/pwa/recovery/launchFragment.ts; tests/sharing-browser/
// sharing-blocked-startup.spec.ts), leaves it as it is here.
//
// When the general run is pointed at a build with sharing (the build and the
// tests are started with VITE_SHARING_ENABLED=true, as for the performance
// measurement of such a build), these tests do not apply and are skipped.
const builtWithSharing = process.env.VITE_SHARING_ENABLED === "true";

test.skip(
  builtWithSharing,
  "the build has sharing; tests/sharing-browser/sharing-blocked-startup.spec.ts covers it",
);

const FRAGMENTS = [
  ["the return of a login", "#state=abc&id_token=aaaa.bbbb.cccc"],
  ["an invite", `#join=${"A".repeat(32)}`],
] as const;

for (const [name, fragment] of FRAGMENTS) {
  test(`without sharing, the screen that stops startup leaves ${name} in the address`, async ({
    page,
  }) => {
    await page.route(
      (url) => url.pathname === "/release-identity.json",
      (route) => route.abort("connectionfailed"),
    );
    await page.goto(`/?from=home${fragment}`);

    await expect(page.locator('#root[data-pwa-recovery="true"]')).toBeVisible();
    await expect(
      page.locator(
        '[data-diagnostic-code="first-install-identity-unavailable"]',
      ),
    ).toBeVisible();
    const address = new URL(page.url());
    expect(address.hash).toBe(fragment);
    expect(address.pathname + address.search).toBe("/?from=home");
  });
}
