/**
 * The fragment of the address the app was opened with (SHR-SEC-009).
 *
 * A login returns with an ID token in the fragment and an invite link
 * carries its secret there. Both are read once, at startup, moved into
 * memory and removed from the address bar and from the history entry before
 * anything else runs, so that neither is left where it can be copied, shared
 * or restored with the tab.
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

/** Reads the fragment and removes it from the address. Called once. */
export function captureSharingLaunch(
  environment: SharingLaunchEnvironment,
): LaunchFragment {
  if (!environment.availability.enabled) return NOTHING;
  environment.storage.purgeExpired(environment.now());
  const fragment = classifyLaunchFragment(environment.location.hash);
  if (fragment.kind === "none") return NOTHING;
  // The path and the query stay; only the fragment goes. The entry is
  // replaced, so "back" does not bring the fragment back either.
  environment.history.replaceState(
    environment.history.state,
    "",
    environment.location.pathname + environment.location.search,
  );
  captured = fragment;
  return fragment;
}

/** The startup entry calls this before the application renders. */
export function captureSharingLaunchFromBrowser(): void {
  captureSharingLaunch({
    availability: sharingAvailability,
    location: window.location,
    history: window.history,
    storage: browserSignInHandoffStorage(),
    now: Date.now,
  });
}

/** Hands the captured fragment over. A second call finds nothing. */
export function takeSharingLaunch(): LaunchFragment {
  const fragment = captured;
  captured = NOTHING;
  return fragment;
}
