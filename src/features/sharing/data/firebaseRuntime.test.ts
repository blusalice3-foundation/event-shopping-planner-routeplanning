import { getApps } from "firebase/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startFirebaseRuntime } from "./firebaseRuntime";

const config = {
  firebase: {
    apiKey: "AIzaSyA-fixture_key_0123456789abcdefghij",
    authDomain: "esp-sharing-test.firebaseapp.com",
    projectId: "esp-sharing-test",
    appId: "1:123456789012:web:0123456789abcdef012345",
  },
  googleClientId:
    "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startFirebaseRuntime", () => {
  it("creates one named app without contacting Firebase", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("The M1 runtime must not use the network.");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const first = startFirebaseRuntime(config);
    const second = startFirebaseRuntime(config);

    expect(first.projectId).toBe("esp-sharing-test");
    expect(getApps().map((app) => app.name)).toEqual(["esp-sharing"]);
    expect(getApps()[0].options).toEqual(config.firebase);
    expect(fetchSpy).not.toHaveBeenCalled();

    await first.stop();
    expect(getApps()).toEqual([]);
    await second.stop().catch(() => {});

    const restarted = startFirebaseRuntime(config);
    expect(getApps()).toHaveLength(1);
    await restarted.stop();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // The build for the emulators (firebaseEmulatorRuntime.ts) uses this to
  // change the address before the SDK sends anything.
  it("hands Firestore to the caller once, before the first use", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Starting must not use the network.");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const firestore = vi.fn();

    const handle = startFirebaseRuntime(config, { firestore });
    expect(firestore).not.toHaveBeenCalled();
    const server = handle.server;
    expect(handle.server).toBe(server);
    expect(firestore).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    await handle.stop();
  });
});
