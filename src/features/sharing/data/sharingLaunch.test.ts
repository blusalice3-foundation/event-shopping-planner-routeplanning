import { describe, expect, it, vi } from "vitest";
import {
  disabledSharingAvailability,
  enabledSharingAvailability,
  incompleteSharingAvailability,
} from "../../../test/sharingFixtures";
import {
  captureSharingLaunch,
  takeSharingLaunch,
  type SharingLaunchEnvironment,
} from "./sharingLaunch";
import { createSignInHandoffStorage } from "./signInHandoffStorage";

const SECRET = "abcdefghijklmnopqrstuvwxyzABCDEF";

function environment(
  hash: string,
  over: Partial<SharingLaunchEnvironment> = {},
) {
  const replaceState = vi.fn();
  const storage = {
    ...createSignInHandoffStorage(null, null),
    purgeExpired: vi.fn(),
  };
  const env: SharingLaunchEnvironment = {
    availability: enabledSharingAvailability,
    location: { hash, pathname: "/", search: "?source=pwa" },
    history: { replaceState, state: { kept: true } },
    storage,
    now: () => 42,
    ...over,
  };
  return { env, replaceState, storage };
}

describe("captureSharingLaunch", () => {
  // 招待の秘密は、読み取った直後にメモリへ移し、アドレスバーと履歴から消す。
  it("moves an invite into memory and removes it from the address and the history entry", () => {
    const { env, replaceState, storage } = environment(`#join=${SECRET}`);
    expect(captureSharingLaunch(env)).toEqual({
      kind: "invite",
      secret: SECRET,
    });
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      { kept: true },
      "",
      "/?source=pwa",
    );
    expect(JSON.stringify(replaceState.mock.calls)).not.toContain(SECRET);
    expect(storage.purgeExpired).toHaveBeenCalledWith(42);
    // 取り出せるのは1回だけ。
    expect(takeSharingLaunch()).toEqual({ kind: "invite", secret: SECRET });
    expect(takeSharingLaunch()).toEqual({ kind: "none" });
  });

  it("does the same for a returning login and for a damaged invite", () => {
    const login = environment("#id_token=a.b.c&state=s");
    expect(captureSharingLaunch(login.env)).toMatchObject({
      kind: "sign-in-return",
    });
    expect(login.replaceState).toHaveBeenCalledOnce();
    expect(takeSharingLaunch()).toMatchObject({ kind: "sign-in-return" });

    const damaged = environment("#join=cut");
    expect(captureSharingLaunch(damaged.env)).toEqual({
      kind: "invite-invalid",
    });
    expect(damaged.replaceState).toHaveBeenCalledOnce();
    expect(takeSharingLaunch()).toEqual({ kind: "invite-invalid" });
  });

  it("leaves an address without sharing content alone", () => {
    for (const hash of ["", "#", "#section"]) {
      const { env, replaceState } = environment(hash);
      expect(captureSharingLaunch(env)).toEqual({ kind: "none" });
      expect(replaceState).not.toHaveBeenCalled();
    }
    expect(takeSharingLaunch()).toEqual({ kind: "none" });
  });

  // フラグOFFまたは設定欠落では、アドレスを読まず、変えず、保存領域にも触れない。
  it.each([
    ["the flag is off", disabledSharingAvailability],
    ["a setting is missing", incompleteSharingAvailability],
  ])("touches nothing when %s", (_name, availability) => {
    const { env, replaceState, storage } = environment(`#join=${SECRET}`, {
      availability,
    });
    expect(captureSharingLaunch(env)).toEqual({ kind: "none" });
    expect(replaceState).not.toHaveBeenCalled();
    expect(storage.purgeExpired).not.toHaveBeenCalled();
    expect(takeSharingLaunch()).toEqual({ kind: "none" });
  });
});
