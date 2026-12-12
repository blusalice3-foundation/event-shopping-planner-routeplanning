import { describe, expect, it, vi } from "vitest";
import { fakeAuthApi, fakeSdkHandle } from "../../../test/sharingFakes";
import {
  disabledSharingAvailability,
  enabledSharingAvailability,
  incompleteSharingAvailability,
  sharingFixtureConstants,
} from "../../../test/sharingFixtures";
import type { SharingAvailability } from "../domain/featureGate";
import type { LaunchFragment } from "../domain/inviteLink";
import { SharingServerError } from "../domain/serverErrors";
import {
  createPendingSignIn,
  encodeBase64Url,
  type PendingSignIn,
} from "../domain/signInHandoff";
import {
  INVITE_INVALID_NOTICE,
  INVITE_LOST_NOTICE,
  browserRandomBytes,
  createSharingClient,
  sharingClient,
} from "./sharingClient";
import type { SharingSdkLoader } from "./sharingSdkLoader";
import type { SharingServerApi, SharingUser } from "./sharingServerApi";
import {
  SIGN_IN_INVITE_KEY,
  SIGN_IN_PENDING_KEY,
  createSignInHandoffStorage,
} from "./signInHandoffStorage";

const SECRET = "abcdefghijklmnopqrstuvwxyzABCDEF";
const CLIENT_ID = sharingFixtureConstants.googleClientId as string;

function memoryStore() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const tokenFor = (pending: PendingSignIn, over: Record<string, unknown> = {}) =>
  [
    "header",
    encodeBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: "https://accounts.google.com",
          aud: CLIENT_ID,
          nonce: pending.nonce,
          ...over,
        }),
      ),
    ),
    "signature",
  ].join(".");

function setup(
  options: {
    launch?: LaunchFragment;
    availability?: SharingAvailability;
    user?: SharingUser | null;
    load?: SharingSdkLoader["load"];
  } = {},
) {
  const local = memoryStore();
  const session = memoryStore();
  const storage = createSignInHandoffStorage(local, session);
  const auth = fakeAuthApi(options.user ?? null);
  const server = {} as SharingServerApi;
  const handle = fakeSdkHandle(auth.api, server);
  const loader: SharingSdkLoader = {
    load: vi.fn(options.load ?? (() => Promise.resolve(handle))),
    isRequested: () => false,
  };
  const navigate = vi.fn();
  const takeLaunch = vi.fn(() => options.launch ?? { kind: "none" as const });
  let seed = 0;
  const client = createSharingClient({
    availability: options.availability ?? enabledSharingAvailability,
    loader,
    takeLaunch,
    storage,
    origin: () => "https://app.example",
    navigate,
    now: () => 1_000,
    random: (length) => {
      seed += 1;
      return Uint8Array.from(
        { length },
        (_, index) => (seed * 17 + index) & 255,
      );
    },
  });
  /** The record a login started in this browser left behind. */
  const startedLogin = (purpose: PendingSignIn["purpose"] = "sign-in") => {
    const pending = createPendingSignIn(
      (length) => Uint8Array.from({ length }, (_, index) => index + 3),
      900,
      purpose,
    );
    storage.writePending(pending);
    return pending;
  };
  return {
    client,
    loader,
    auth,
    server,
    navigate,
    takeLaunch,
    local,
    session,
    storage,
    startedLogin,
  };
}

describe("before anything is asked of it", () => {
  // 共有を使わない利用者には、起動時に何も読み込まない。
  it("loads nothing and does not know the login state", () => {
    const { client, loader } = setup();
    expect(client.getState()).toEqual({
      connection: "idle",
      auth: { status: "unknown" },
      signInNotice: null,
      pendingInvite: null,
      inviteNotice: null,
    });
    expect(client.hasLaunchWork()).toBe(false);
    expect(client.session()).toBeNull();
    expect(loader.load).not.toHaveBeenCalled();
  });

  it("takes what the startup code found in the address once, on first use", () => {
    const { client, takeLaunch } = setup({
      launch: { kind: "invite", secret: SECRET },
    });
    expect(takeLaunch).not.toHaveBeenCalled();
    expect(client.hasLaunchWork()).toBe(true);
    expect(client.getState().pendingInvite).toBe(SECRET);
    client.getState();
    expect(takeLaunch).toHaveBeenCalledOnce();
  });

  it("reports a damaged invite link", () => {
    const { client } = setup({ launch: { kind: "invite-invalid" } });
    expect(client.hasLaunchWork()).toBe(true);
    expect(client.getState().inviteNotice).toBe(INVITE_INVALID_NOTICE);
    client.dismissNotices();
    expect(client.getState().inviteNotice).toBeNull();
  });
});

describe("with the feature gate closed", () => {
  // 完了条件（M1）：フラグOFFまたは設定欠落で、SDK・Auth・Firestoreへ触れない。
  it.each([
    ["the flag is off", disabledSharingAvailability],
    ["a setting is missing", incompleteSharingAvailability],
  ])(
    "does not read the address or start a login when %s",
    (_name, availability) => {
      const { client, takeLaunch, navigate, local } = setup({
        availability,
        launch: { kind: "invite", secret: SECRET },
      });
      expect(client.hasLaunchWork()).toBe(false);
      expect(client.getState().pendingInvite).toBeNull();
      client.startSignIn();
      expect(takeLaunch).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(local.values.size).toBe(0);
    },
  );

  it("is the state of this build's own client", async () => {
    expect(sharingClient.hasLaunchWork()).toBe(false);
    await expect(sharingClient.connect()).rejects.toMatchObject({
      code: "sharing-disabled",
    });
    expect(sharingClient.getState().connection).toBe("failed");
    expect(browserRandomBytes(8)).toHaveLength(8);
  });
});

describe("connect", () => {
  it("loads the SDK once and reads the stored session", async () => {
    const { client, loader, server } = setup({ user: { uid: "uid-a" } });
    const states: string[] = [];
    client.subscribe(() => states.push(client.getState().connection));
    await Promise.all([client.connect(), client.connect()]);
    expect(loader.load).toHaveBeenCalledOnce();
    expect(states[0]).toBe("loading");
    expect(client.getState()).toMatchObject({
      connection: "ready",
      auth: { status: "signed-in", uid: "uid-a" },
    });
    expect(client.session()).toEqual({ uid: "uid-a", server });
  });

  it("follows the account store afterwards", async () => {
    const { client, auth } = setup();
    await client.connect();
    expect(client.getState().auth).toEqual({ status: "signed-out" });
    expect(client.session()).toBeNull();
    auth.emit({ uid: "uid-b" });
    expect(client.getState().auth).toEqual({
      status: "signed-in",
      uid: "uid-b",
    });
    await client.signOut();
    expect(auth.api.signOut).toHaveBeenCalledOnce();
    expect(client.getState().auth).toEqual({ status: "signed-out" });
  });

  it("can be tried again after the chunk failed to load", async () => {
    const load = vi
      .fn<SharingSdkLoader["load"]>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch chunk"));
    const { client, loader } = setup({ load });
    await expect(client.connect()).rejects.toThrow("Failed to fetch chunk");
    await Promise.resolve();
    expect(client.getState().connection).toBe("failed");
    await client.signOut();
    load.mockResolvedValueOnce(fakeSdkHandle());
    await client.connect();
    expect(loader.load).toHaveBeenCalledTimes(2);
    expect(client.getState().connection).toBe("ready");
  });
});

describe("startSignIn", () => {
  it("records the request and leaves for Google's page", () => {
    const { client, navigate, local, session } = setup();
    client.startSignIn();
    const pending = JSON.parse(
      local.values.get(SIGN_IN_PENDING_KEY)!,
    ) as PendingSignIn;
    expect(pending).toMatchObject({ startedAt: 1_000, purpose: "sign-in" });
    expect(session.values.size).toBe(0);
    const url = new URL(navigate.mock.calls[0]?.[0] as string);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: "https://app.example/",
      response_type: "id_token",
      scope: "openid",
      state: pending.state,
      nonce: pending.nonce,
    });
  });

  // 招待の秘密は、Googleへ渡すURLにも、localStorageにも入れない。そのタブのsessionStorageだけに置く。
  it("keeps an open invite for the return, in the tab's session storage only", () => {
    const { client, navigate, local, session } = setup({
      launch: { kind: "invite", secret: SECRET },
    });
    client.startSignIn();
    expect(session.values.get(SIGN_IN_INVITE_KEY)).toBe(SECRET);
    expect(JSON.parse(local.values.get(SIGN_IN_PENDING_KEY)!)).toMatchObject({
      purpose: "join",
    });
    expect([...local.values.values()].join()).not.toContain(SECRET);
    expect(navigate.mock.calls[0]?.[0]).not.toContain(SECRET);
  });

  it("does not leave when the browser refuses to store the request", () => {
    const local = memoryStore();
    const navigate = vi.fn();
    const client = createSharingClient({
      availability: enabledSharingAvailability,
      loader: { load: vi.fn(), isRequested: () => false },
      takeLaunch: () => ({ kind: "none" }),
      storage: createSignInHandoffStorage(null, local),
      origin: () => "https://app.example",
      navigate,
      now: () => 0,
      random: (length) => new Uint8Array(length),
    });
    client.startSignIn();
    expect(navigate).not.toHaveBeenCalled();
    expect(client.getState().signInNotice).toContain("保存領域を使えない");
  });
});

describe("the return of a login", () => {
  const returning = (
    purpose: PendingSignIn["purpose"],
    build: (pending: PendingSignIn) => LaunchFragment,
  ) => {
    // The record must exist before the client reads the address.
    const pending = createPendingSignIn(
      (length) => Uint8Array.from({ length }, (_, index) => index + 3),
      900,
      purpose,
    );
    const env = setup({ launch: build(pending) });
    env.storage.writePending(pending);
    return { ...env, pending };
  };
  const goodReturn = (pending: PendingSignIn): LaunchFragment => ({
    kind: "sign-in-return",
    value: { idToken: tokenFor(pending), state: pending.state, error: null },
  });

  it("is checked and handed to Firebase, and the record is used up", async () => {
    const { client, auth, local, pending } = returning("sign-in", goodReturn);
    expect(client.hasLaunchWork()).toBe(true);
    await client.connect();
    expect(auth.api.signInWithGoogleIdToken).toHaveBeenCalledExactlyOnceWith(
      tokenFor(pending),
    );
    expect(client.getState()).toMatchObject({
      auth: { status: "signed-in" },
      signInNotice: null,
      inviteNotice: null,
    });
    expect(local.values.size).toBe(0);
    expect(client.hasLaunchWork()).toBe(false);
  });

  // loginの往復の後も、開いていた招待へ戻る。
  it("brings the invite that was open back", async () => {
    const { client, session } = returning("join", goodReturn);
    session.values.set(SIGN_IN_INVITE_KEY, SECRET);
    await client.connect();
    expect(client.getState()).toMatchObject({
      auth: { status: "signed-in" },
      pendingInvite: SECRET,
      inviteNotice: null,
    });
    expect(session.values.size).toBe(0);
  });

  // 別のタブや、installした画面へ戻った場合は、招待が残っていないことを伝える。
  it("says so when the invite did not come back with the login", async () => {
    const { client } = returning("join", goodReturn);
    await client.connect();
    expect(client.getState()).toMatchObject({
      auth: { status: "signed-in" },
      pendingInvite: null,
      inviteNotice: INVITE_LOST_NOTICE,
    });
  });

  it("is refused, with the reason, when the token is for another app", async () => {
    const { client, auth, local } = returning("sign-in", (pending) => ({
      kind: "sign-in-return",
      value: {
        idToken: tokenFor(pending, { aud: "another-app" }),
        state: pending.state,
        error: null,
      },
    }));
    await client.connect();
    expect(auth.api.signInWithGoogleIdToken).not.toHaveBeenCalled();
    expect(client.getState()).toMatchObject({
      auth: { status: "signed-out" },
      signInNotice:
        "ログインの結果が、このアプリ宛てのものではありません。もう一度ログインしてください。",
    });
    expect(local.values.size).toBe(0);
    client.dismissNotices();
    expect(client.getState().signInNotice).toBeNull();
  });

  // 古いloginの戻りは退けるが、最後に始めたloginの記録は残す（最後のloginだけが通る）。
  it("leaves the record of the latest login when an older return arrives", async () => {
    const { client, auth, local } = returning("sign-in", (pending) => ({
      kind: "sign-in-return",
      value: {
        idToken: tokenFor(pending),
        state: "the-state-of-an-older-login",
        error: null,
      },
    }));
    await client.connect();
    expect(auth.api.signInWithGoogleIdToken).not.toHaveBeenCalled();
    expect(client.getState().signInNotice).toContain("最後に始めたログイン");
    expect(local.values.has(SIGN_IN_PENDING_KEY)).toBe(true);
  });

  it("reports a cancelled login and a login nobody started here", async () => {
    const cancelled = returning("sign-in", (pending) => ({
      kind: "sign-in-return",
      value: { idToken: null, state: pending.state, error: "access_denied" },
    }));
    await cancelled.client.connect();
    expect(cancelled.client.getState().signInNotice).toBe(
      "ログインを取りやめました。",
    );
    expect(cancelled.local.values.size).toBe(0);

    const stray = setup({
      launch: {
        kind: "sign-in-return",
        value: { idToken: "a.b.c", state: "s", error: null },
      },
    });
    await stray.client.connect();
    expect(stray.client.getState().signInNotice).toContain(
      "このブラウザで始めたログインが見つかりません",
    );
  });

  it("shows why Firebase did not accept the token", async () => {
    const { client, auth } = returning("sign-in", goodReturn);
    vi.mocked(auth.api.signInWithGoogleIdToken).mockRejectedValueOnce(
      new SharingServerError("network"),
    );
    await client.connect();
    expect(client.getState()).toMatchObject({
      auth: { status: "signed-out" },
      signInNotice:
        "サーバーと通信できませんでした。通信の状態を確かめて、もう一度お試しください。",
    });
  });
});

describe("an invite the user opens by hand", () => {
  it("is held in memory and can be closed", () => {
    const { client, local, session } = setup();
    client.setPendingInvite(SECRET);
    expect(client.getState().pendingInvite).toBe(SECRET);
    expect(client.hasLaunchWork()).toBe(true);
    client.setPendingInvite(null);
    expect(client.getState().pendingInvite).toBeNull();
    expect(local.values.size + session.values.size).toBe(0);
  });
});

// アプリを開いたままのタブで招待のURLを開いた場合（ページは読み込み直されない）。
describe("a fragment that arrives while the app is open", () => {
  it("takes an invite in, in memory only, in place of the one that was open", () => {
    const { client, loader, local, session } = setup();
    client.setPendingInvite("0".repeat(32));
    expect(
      client.receiveAddressFragment({ kind: "invite", secret: SECRET }),
    ).toBe(true);
    expect(client.getState()).toMatchObject({
      pendingInvite: SECRET,
      inviteNotice: null,
    });
    expect(loader.load).not.toHaveBeenCalled();
    expect(local.values.size + session.values.size).toBe(0);
  });

  it("reports a damaged invite link", () => {
    const { client } = setup();
    expect(client.receiveAddressFragment({ kind: "invite-invalid" })).toBe(
      true,
    );
    expect(client.getState().inviteNotice).toBe(INVITE_INVALID_NOTICE);
    expect(client.getState().pendingInvite).toBeNull();
  });

  it("does not act on anything else", () => {
    const { client } = setup();
    expect(client.receiveAddressFragment({ kind: "none" })).toBe(false);
    expect(
      client.receiveAddressFragment({
        kind: "sign-in-return",
        value: { idToken: null, state: "s", error: "access_denied" },
      }),
    ).toBe(false);
    expect(client.getState()).toMatchObject({
      pendingInvite: null,
      inviteNotice: null,
      signInNotice: null,
    });
  });

  it("does nothing with the feature gate closed", () => {
    const { client } = setup({ availability: disabledSharingAvailability });
    expect(
      client.receiveAddressFragment({ kind: "invite", secret: SECRET }),
    ).toBe(false);
    expect(client.getState().pendingInvite).toBeNull();
  });
});
