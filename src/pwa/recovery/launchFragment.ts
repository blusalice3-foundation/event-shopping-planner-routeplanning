/**
 * The sharing secret in the address, when the app does not start.
 *
 * A login returns with an ID token in the fragment of the address, and an
 * invite link carries its secret there. The application takes both out of the
 * address before it renders (src/features/sharing/data/sharingLaunch.ts). When
 * startup stops at the recovery screen that code never runs, and the secret
 * would stay in the address bar and in the history entry. The recovery screen
 * removes it instead. The login or the invite is not kept: after the app
 * starts again, the user logs in or opens the invite again.
 *
 * In a build without sharing the address is neither read nor changed.
 *
 * This file is part of the outer agent, which may import nothing outside
 * src/pwa (scripts/lib/outer-agent-contract.mjs). The names of the fragment's
 * parameters are therefore repeated here; launchFragment.test.ts holds them
 * to the application's own reading of the fragment.
 */

/** A login's return (`id_token`, or `error`) and an invite (`join`). */
const SHARING_FRAGMENT_PARAMETERS = ["id_token", "error", "join"] as const;

export const isSharingLaunchFragment = (fragment: string): boolean => {
  const text = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (text === "") return false;
  const parameters = new URLSearchParams(text);
  return SHARING_FRAGMENT_PARAMETERS.some((name) => parameters.has(name));
};

export interface LaunchFragmentEnvironment {
  /** Whether this build has sharing. */
  enabled: boolean;
  location: Pick<Location, "hash" | "pathname" | "search">;
  history: Pick<History, "replaceState" | "state">;
}

const browserEnvironment = (): LaunchFragmentEnvironment => ({
  enabled: import.meta.env.VITE_SHARING_ENABLED === "true",
  location: window.location,
  history: window.history,
});

/**
 * Takes a sharing fragment out of the address bar and of the history entry.
 * The path and the query stay. Returns whether the address was changed.
 */
export const removeSharingLaunchFragment = (
  environment: LaunchFragmentEnvironment = browserEnvironment(),
): boolean => {
  if (!environment.enabled) return false;
  if (!isSharingLaunchFragment(environment.location.hash)) return false;
  environment.history.replaceState(
    environment.history.state,
    "",
    environment.location.pathname + environment.location.search,
  );
  return true;
};
