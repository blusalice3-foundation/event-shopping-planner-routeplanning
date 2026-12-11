import { describe, expect, it, vi } from "vitest";
import { fakeSdkHandle } from "../../../test/sharingFakes";
import type { SharingAvailability } from "../domain/featureGate";
import {
  createSharingSdkLoader,
  sharingSdkLoader,
  type SharingSdkModule,
} from "./sharingSdkLoader";

const enabled: SharingAvailability = {
  enabled: true,
  config: {
    firebase: {
      apiKey: "AIzaSyA-fixture_key_0123456789abcdefghij",
      authDomain: "esp-sharing-test.firebaseapp.com",
      projectId: "esp-sharing-test",
      appId: "1:123456789012:web:0123456789abcdef012345",
    },
    googleClientId:
      "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
  },
};

const sdkModule = (): SharingSdkModule => ({
  startFirebaseRuntime: vi.fn((config) => ({
    ...fakeSdkHandle(),
    projectId: config.firebase.projectId,
  })),
});

describe("createSharingSdkLoader", () => {
  it("never imports the SDK while the flag is off or a setting is missing", async () => {
    const unavailable: SharingAvailability[] = [
      { enabled: false, reason: "flag-off" },
      {
        enabled: false,
        reason: "config-missing",
        settings: ["firebaseApiKey"],
      },
      {
        enabled: false,
        reason: "config-invalid",
        settings: ["firebaseProjectId"],
      },
    ];
    for (const availability of unavailable) {
      const importSdk = vi.fn(async () => sdkModule());
      const loader = createSharingSdkLoader(availability, importSdk);
      await expect(loader.load()).rejects.toMatchObject({
        name: "SharingError",
        code: "sharing-disabled",
      });
      expect(importSdk).not.toHaveBeenCalled();
      expect(loader.isRequested()).toBe(false);
    }
  });

  it("stays off when the build carries no SDK chunk", async () => {
    const loader = createSharingSdkLoader(enabled, null);
    await expect(loader.load()).rejects.toMatchObject({
      code: "sharing-disabled",
    });
    expect(loader.isRequested()).toBe(false);
  });

  it("does not import the SDK until the first load", async () => {
    const module = sdkModule();
    const importSdk = vi.fn(async () => module);
    const loader = createSharingSdkLoader(enabled, importSdk);
    expect(importSdk).not.toHaveBeenCalled();
    expect(loader.isRequested()).toBe(false);

    const [first, second] = await Promise.all([loader.load(), loader.load()]);

    expect(importSdk).toHaveBeenCalledTimes(1);
    expect(module.startFirebaseRuntime).toHaveBeenCalledTimes(1);
    expect(module.startFirebaseRuntime).toHaveBeenCalledWith(enabled.config);
    expect(first).toBe(second);
    expect(first.projectId).toBe("esp-sharing-test");
    expect(loader.isRequested()).toBe(true);
  });

  it("can retry after the chunk failed to load", async () => {
    const module = sdkModule();
    const importSdk = vi
      .fn<() => Promise<SharingSdkModule>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch chunk"))
      .mockResolvedValueOnce(module);
    const loader = createSharingSdkLoader(enabled, importSdk);

    await expect(loader.load()).rejects.toThrow("Failed to fetch chunk");
    expect(loader.isRequested()).toBe(false);
    await expect(loader.load()).resolves.toMatchObject({
      projectId: "esp-sharing-test",
    });
    expect(importSdk).toHaveBeenCalledTimes(2);
  });
});

describe("sharingSdkLoader", () => {
  it("is off in a build without the sharing constants", async () => {
    await expect(sharingSdkLoader.load()).rejects.toMatchObject({
      code: "sharing-disabled",
    });
    expect(sharingSdkLoader.isRequested()).toBe(false);
  });
});
