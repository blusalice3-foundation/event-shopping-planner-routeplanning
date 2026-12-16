// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyLaunchFragment } from "../../features/sharing/domain/inviteLink";
import {
  isSharingLaunchFragment,
  removeSharingLaunchFragment,
  type LaunchFragmentEnvironment,
} from "./launchFragment";

const TOKEN = "aaaa.bbbb.cccc";
const INVITE = "A".repeat(32);

const environmentAt = (hash: string) => {
  const replaceState = vi.fn<History["replaceState"]>();
  const environment: LaunchFragmentEnvironment = {
    enabled: true,
    location: { hash, pathname: "/app/", search: "?from=home" },
    history: { replaceState, state: { kept: true } },
  };
  return { environment, replaceState };
};

afterEach(() => {
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

describe("the sharing secret in the address when startup stops", () => {
  // The outer agent cannot import the application's reading of the fragment,
  // so the two are held together here.
  it.each([
    "",
    "#",
    "#section-2",
    "#tab=list",
    "#state=abc",
    `#state=abc&id_token=${TOKEN}`,
    `#id_token=${TOKEN}`,
    "#error=access_denied&state=abc",
    "#error=",
    `#join=${INVITE}`,
    "#join=too-short",
    "#join=",
    `#tab=list&join=${INVITE}`,
    `state=abc&id_token=${TOKEN}`,
    `join=${INVITE}`,
  ])("reads %j as the application does", (fragment) => {
    expect(isSharingLaunchFragment(fragment)).toBe(
      classifyLaunchFragment(fragment).kind !== "none",
    );
  });

  it("removes the return of a login and keeps the path and the query", () => {
    const { environment, replaceState } = environmentAt(
      `#state=abc&id_token=${TOKEN}`,
    );

    expect(removeSharingLaunchFragment(environment)).toBe(true);

    expect(replaceState).toHaveBeenCalledOnce();
    expect(replaceState).toHaveBeenCalledWith(
      { kept: true },
      "",
      "/app/?from=home",
    );
  });

  it("removes an invite, also one whose secret is not a possible one", () => {
    for (const hash of [`#join=${INVITE}`, "#join=x"]) {
      const { environment, replaceState } = environmentAt(hash);
      expect(removeSharingLaunchFragment(environment)).toBe(true);
      expect(replaceState).toHaveBeenCalledOnce();
    }
  });

  it("leaves an address without a sharing fragment alone", () => {
    for (const hash of ["", "#", "#section-2", "#state=abc"]) {
      const { environment, replaceState } = environmentAt(hash);
      expect(removeSharingLaunchFragment(environment)).toBe(false);
      expect(replaceState).not.toHaveBeenCalled();
    }
  });

  it("neither reads nor changes the address in a build without sharing", () => {
    const location = {
      get hash(): string {
        throw new Error("the address was read");
      },
      pathname: "/",
      search: "",
    };
    const history = {
      replaceState: vi.fn<History["replaceState"]>(),
      state: null,
    };

    expect(
      removeSharingLaunchFragment({ enabled: false, location, history }),
    ).toBe(false);

    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("uses the browser's address, and the build's flag, by default", () => {
    const address = `/?from=home#state=abc&id_token=${TOKEN}`;

    window.history.replaceState({ kept: true }, "", address);
    expect(removeSharingLaunchFragment()).toBe(false);
    expect(window.location.hash).toBe(`#state=abc&id_token=${TOKEN}`);

    vi.stubEnv("VITE_SHARING_ENABLED", "false");
    expect(removeSharingLaunchFragment()).toBe(false);
    expect(window.location.hash).not.toBe("");

    vi.stubEnv("VITE_SHARING_ENABLED", "true");
    expect(removeSharingLaunchFragment()).toBe(true);
    expect(window.location.hash).toBe("");
    expect(window.location.pathname + window.location.search).toBe(
      "/?from=home",
    );
    expect(window.history.state).toEqual({ kept: true });
  });
});
