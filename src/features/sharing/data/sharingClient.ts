/**
 * The connection of this tab to the server side of sharing: whether the SDK
 * is loaded, who is signed in, the login round trip and an invite that is
 * waiting to be looked at. It does not name the SDK and is part of the
 * startup bundle; the SDK itself arrives through `SharingSdkLoader`.
 *
 * The SDK is loaded only when `connect` is called: for the return of a
 * login, for an invite, when the user opens the sharing screen, or on a
 * device that already has a shared room. A user who does not use sharing
 * causes no request at startup (design 4.3).
 */
import type { SharingAvailability } from "../domain/featureGate";
import type { LaunchFragment } from "../domain/inviteLink";
import { describeSharingFailure } from "../domain/serverErrors";
import {
  buildGoogleSignInUrl,
  createPendingSignIn,
  describeSignInFailure,
  verifySignInReturn,
  type RandomBytes,
  type SignInReturn,
} from "../domain/signInHandoff";
import { sharingAvailability } from "../sharingBuildConfig";
import { takeSharingLaunch } from "./sharingLaunch";
import {
  sharingSdkLoader,
  type SharingSdkHandle,
  type SharingSdkLoader,
} from "./sharingSdkLoader";
import type { SharingServerApi, SharingUser } from "./sharingServerApi";
import {
  browserSignInHandoffStorage,
  type SignInHandoffStorage,
} from "./signInHandoffStorage";

export type SharingAuthState =
  /** The SDK has not been loaded, so the stored session is not known. */
  | { status: "unknown" }
  | { status: "signed-out" }
  | { status: "signed-in"; uid: string };

export type SharingClientConnection = "idle" | "loading" | "ready" | "failed";

export interface SharingClientState {
  connection: SharingClientConnection;
  auth: SharingAuthState;
  /** Why the last login did not complete, until the user dismisses it. */
  signInNotice: string | null;
  /** An invite the user has opened and not yet used. Memory only. */
  pendingInvite: string | null;
  inviteNotice: string | null;
}

/** What a room operation needs: the account and the server. */
export interface SharingClientSession {
  uid: string;
  server: SharingServerApi;
}

export interface SharingClient {
  getState(): SharingClientState;
  subscribe(listener: () => void): () => void;
  /** True when the address the app was opened with needs the sharing screen. */
  hasLaunchWork(): boolean;
  /** Loads the SDK, reads the stored session and finishes a returning login. */
  connect(): Promise<void>;
  /** Leaves the app for Google's sign-in page. */
  startSignIn(): void;
  signOut(): Promise<void>;
  setPendingInvite(secret: string | null): void;
  /**
   * A fragment that arrived while the app was open (an invite link opened
   * in this tab). True when the sharing screen has something to show.
   */
  receiveAddressFragment(fragment: LaunchFragment): boolean;
  dismissNotices(): void;
  /** Null until the SDK is loaded and an account is signed in. */
  session(): SharingClientSession | null;
}

export interface SharingClientDependencies {
  availability: SharingAvailability;
  loader: SharingSdkLoader;
  /** Called once, on first use: what the startup code found in the address. */
  takeLaunch(): LaunchFragment;
  storage: SignInHandoffStorage;
  /** The app's own origin, without a trailing slash. */
  origin(): string;
  navigate(url: string): void;
  now(): number;
  random: RandomBytes;
}

export const INVITE_LOST_NOTICE =
  "ログインは完了しましたが、開いていた招待の情報がこの画面に残っていません。招待のURLをもう一度開いてください。";
export const INVITE_INVALID_NOTICE =
  "開いたURLの招待の部分を読み取れませんでした。URLが途中で切れていないか確かめてください。";
const STORAGE_BLOCKED_NOTICE =
  "このブラウザの設定では保存領域を使えないため、ログインを始められません。";

const authOf = (user: SharingUser | null): SharingAuthState =>
  user ? { status: "signed-in", uid: user.uid } : { status: "signed-out" };

export function createSharingClient(
  dependencies: SharingClientDependencies,
): SharingClient {
  const { availability, loader, storage } = dependencies;
  const listeners = new Set<() => void>();
  let state: SharingClientState = {
    connection: "idle",
    auth: { status: "unknown" },
    signInNotice: null,
    pendingInvite: null,
    inviteNotice: null,
  };
  let sdk: SharingSdkHandle | null = null;
  let connecting: Promise<void> | null = null;
  let pendingReturn: SignInReturn | null = null;
  let launchTaken = false;

  const set = (patch: Partial<SharingClientState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };
  /** The fragment is taken on first use: the startup code captures it first. */
  const adoptLaunch = (): void => {
    if (launchTaken || !availability.enabled) return;
    launchTaken = true;
    const launch = dependencies.takeLaunch();
    if (launch.kind === "sign-in-return") pendingReturn = launch.value;
    else if (launch.kind === "invite")
      state = { ...state, pendingInvite: launch.secret };
    else if (launch.kind === "invite-invalid")
      state = { ...state, inviteNotice: INVITE_INVALID_NOTICE };
  };

  const completeSignIn = async (
    handle: SharingSdkHandle,
    value: SignInReturn,
  ): Promise<void> => {
    if (!availability.enabled) return;
    const result = verifySignInReturn(value, storage.readPending(), {
      clientId: availability.config.googleClientId,
      now: dependencies.now(),
    });
    // A record answers one return. A return that does not belong to it (an
    // older login, started before the latest one) leaves it for its own.
    if (
      result.ok ||
      (result.failure !== "state-mismatch" && result.failure !== "no-pending")
    )
      storage.clearPending();
    // The invite that was open when the login started, if this is its tab.
    const invite = storage.takeInvite();
    const patch: Partial<SharingClientState> = {};
    if (invite && state.pendingInvite === null) patch.pendingInvite = invite;
    if (!result.ok) {
      set({ ...patch, signInNotice: describeSignInFailure(result.failure) });
      return;
    }
    if (result.purpose === "join" && !invite && state.pendingInvite === null)
      patch.inviteNotice = INVITE_LOST_NOTICE;
    try {
      await handle.auth.signInWithGoogleIdToken(result.idToken);
      set({ ...patch, signInNotice: null });
    } catch (error) {
      set({ ...patch, signInNotice: describeSharingFailure(error) });
    }
  };

  return {
    getState() {
      adoptLaunch();
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasLaunchWork() {
      adoptLaunch();
      return (
        pendingReturn !== null ||
        state.pendingInvite !== null ||
        state.inviteNotice !== null
      );
    },
    connect() {
      adoptLaunch();
      if (connecting) return connecting;
      set({ connection: "loading" });
      const attempt = (async () => {
        const handle = await loader.load();
        await handle.auth.whenReady();
        sdk = handle;
        handle.auth.subscribe((user) => set({ auth: authOf(user) }));
        set({ connection: "ready", auth: authOf(handle.auth.currentUser()) });
        const value = pendingReturn;
        pendingReturn = null;
        if (value) await completeSignIn(handle, value);
      })();
      connecting = attempt;
      attempt.catch(() => {
        if (connecting !== attempt) return;
        // The chunk could not be loaded (offline, update in progress).
        connecting = null;
        set({ connection: "failed" });
      });
      return attempt;
    },
    startSignIn() {
      if (!availability.enabled) return;
      adoptLaunch();
      const pending = createPendingSignIn(
        dependencies.random,
        dependencies.now(),
        state.pendingInvite === null ? "sign-in" : "join",
      );
      if (!storage.writePending(pending)) {
        set({ signInNotice: STORAGE_BLOCKED_NOTICE });
        return;
      }
      if (state.pendingInvite !== null)
        storage.writeInvite(state.pendingInvite);
      dependencies.navigate(
        buildGoogleSignInUrl({
          clientId: availability.config.googleClientId,
          redirectUri: `${dependencies.origin()}/`,
          pending,
        }),
      );
    },
    async signOut() {
      await sdk?.auth.signOut();
    },
    setPendingInvite(secret) {
      adoptLaunch();
      set({ pendingInvite: secret, inviteNotice: null });
    },
    receiveAddressFragment(fragment) {
      if (!availability.enabled) return false;
      adoptLaunch();
      if (fragment.kind === "invite") {
        set({ pendingInvite: fragment.secret, inviteNotice: null });
        return true;
      }
      if (fragment.kind === "invite-invalid") {
        set({ inviteNotice: INVITE_INVALID_NOTICE });
        return true;
      }
      // The return of a login always loads the page, and is handled at
      // startup. One that arrives any other way is not acted on.
      return false;
    },
    dismissNotices() {
      set({ signInNotice: null, inviteNotice: null });
    },
    session() {
      return sdk && state.auth.status === "signed-in"
        ? { uid: state.auth.uid, server: sdk.server }
        : null;
    },
  };
}

export const browserRandomBytes: RandomBytes = (length) =>
  crypto.getRandomValues(new Uint8Array(length));

export const sharingClient: SharingClient = createSharingClient({
  availability: sharingAvailability,
  loader: sharingSdkLoader,
  takeLaunch: takeSharingLaunch,
  storage: browserSignInHandoffStorage(),
  origin: () => window.location.origin,
  navigate: (url) => window.location.assign(url),
  now: Date.now,
  random: browserRandomBytes,
});
