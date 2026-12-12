/**
 * The fragment of the address the app was opened with (SHR-SEC-009).
 *
 * A login returns with an ID token in the fragment and an invite link
 * carries its secret there. Both are read once, at startup, moved into
 * memory and removed from the address bar and from the history entry before
 * anything else runs, so that neither is left where it can be copied, shared
 * or restored with the tab. A fragment that arrives later, in a tab where
 * the app is already open, is removed in the same way.
 *
 * With the feature gate closed the address is not read and not changed.
 */
import type { SharingAvailability } from "../domain/featureGate";
import {
  classifyLaunchFragment,
  type LaunchFragment,
} from "../domain/inviteLink";
import { sharingAvailability } from "../sharingBuildConfig";
import {
  browserSignInHandoffStorage,
  type SignInHandoffStorage,
} from "./signInHandoffStorage";

export interface SharingLaunchEnvironment {
  availability: SharingAvailability;
  location: Pick<Location, "hash" | "pathname" | "search">;
  history: Pick<History, "replaceState" | "state">;
  storage: SignInHandoffStorage;
  now(): number;
}

const NOTHING: LaunchFragment = { kind: "none" };

let captured: LaunchFragment = NOTHING;

/** Takes a sharing fragment out of the address. Others are left alone. */
function readAndRemoveFragment(
  environment: Pick<SharingLaunchEnvironment, "location" | "history">,
): LaunchFragment {
  const fragment = classifyLaunchFragment(environment.location.hash);
  if (fragment.kind === "none") return NOTHING;
  // The path and the query stay; only the fragment goes. The entry is
  // replaced, so "back" does not bring the fragment back either.
  environment.history.replaceState(
    environment.history.state,
    "",
    environment.location.pathname + environment.location.search,
  );
  return fragment;
}

/** Reads the fragment and removes it from the address. Called once. */
export function captureSharingLaunch(
  environment: SharingLaunchEnvironment,
): LaunchFragment {
  if (!environment.availability.enabled) return NOTHING;
  environment.storage.purgeExpired(environment.now());
  const fragment = readAndRemoveFragment(environment);
  if (fragment.kind === "none") return NOTHING;
  captured = fragment;
  return fragment;
}

const browserEnvironment = (): SharingLaunchEnvironment => ({
  availability: sharingAvailability,
  location: window.location,
  history: window.history,
  storage: browserSignInHandoffStorage(),
  now: Date.now,
});

/** The startup entry calls this before the application renders. */
export function captureSharingLaunchFromBrowser(): void {
  captureSharingLaunch(browserEnvironment());
}

export interface SharingAddressWatchEnvironment extends Pick<
  SharingLaunchEnvironment,
  "availability" | "location" | "history"
> {
  target: Pick<Window, "addEventListener" | "removeEventListener">;
}

/**
 * An invite link opened in a tab where the app is already running changes
 * only the fragment. The page is not loaded again, so the startup capture
 * never sees it. This watches for that change and removes the fragment from
 * the address in the same way; what was found goes to `onFragment`.
 *
 * With the feature gate closed nothing is listened to.
 */
export function watchSharingAddress(
  onFragment: (fragment: LaunchFragment) => void,
  environment: SharingAddressWatchEnvironment = {
    ...browserEnvironment(),
    target: window,
  },
): () => void {
  if (!environment.availability.enabled) return () => {};
  const listener = (): void => {
    const fragment = readAndRemoveFragment(environment);
    if (fragment.kind !== "none") onFragment(fragment);
  };
  environment.target.addEventListener("hashchange", listener);
  return () => environment.target.removeEventListener("hashchange", listener);
}

/** Hands the captured fragment over. A second call finds nothing. */
export function takeSharingLaunch(): LaunchFragment {
  const fragment = captured;
  captured = NOTHING;
  return fragment;
}
