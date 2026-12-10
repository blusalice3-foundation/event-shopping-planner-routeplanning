import { describe, expect, it } from "vitest";
import {
  resolveSharingAvailability,
  type SharingBuildConstants,
} from "./featureGate";
import { sharingAvailability } from "../sharingBuildConfig";

const complete: SharingBuildConstants = {
  enabled: "true",
  firebaseApiKey: "AIzaSyA-fixture_key_0123456789abcdefghij",
  firebaseAuthDomain: "esp-sharing-test.firebaseapp.com",
  firebaseProjectId: "esp-sharing-test",
  firebaseAppId: "1:123456789012:web:0123456789abcdef012345",
  googleClientId:
    "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
};

describe("resolveSharingAvailability", () => {
  it("keeps sharing off when the flag is unset, false or not exactly true", () => {
    for (const enabled of [undefined, null, "", "false", "TRUE", "1", true]) {
      expect(resolveSharingAvailability({ ...complete, enabled })).toEqual({
        enabled: false,
        reason: "flag-off",
      });
    }
  });

  it("keeps sharing off when the flag is on without any setting", () => {
    expect(
      resolveSharingAvailability({
        enabled: "true",
        firebaseApiKey: undefined,
        firebaseAuthDomain: "",
        firebaseProjectId: undefined,
        firebaseAppId: "",
        googleClientId: undefined,
      }),
    ).toEqual({
      enabled: false,
      reason: "config-missing",
      settings: [
        "firebaseApiKey",
        "firebaseAuthDomain",
        "firebaseProjectId",
        "firebaseAppId",
        "googleClientId",
      ],
    });
  });

  it("names each missing setting without exposing the other values", () => {
    const result = resolveSharingAvailability({
      ...complete,
      firebaseAppId: "",
      googleClientId: 42,
    });
    expect(result).toEqual({
      enabled: false,
      reason: "config-missing",
      settings: ["firebaseAppId", "googleClientId"],
    });
    expect(JSON.stringify(result)).not.toContain(complete.firebaseApiKey);
  });

  it("rejects malformed settings", () => {
    const malformed: Array<[keyof SharingBuildConstants, string]> = [
      ["firebaseApiKey", "short"],
      ["firebaseApiKey", "has spaces in the api key value"],
      ["firebaseAuthDomain", "https://esp-sharing-test.firebaseapp.com"],
      ["firebaseAuthDomain", "localhost"],
      ["firebaseProjectId", "Esp-Sharing-Test"],
      ["firebaseProjectId", "esp/sharing"],
      ["firebaseAppId", "1:123456789012:android:0123456789abcdef"],
      ["googleClientId", "123456789012-abc.apps.example.com"],
    ];
    for (const [name, value] of malformed) {
      expect(
        resolveSharingAvailability({ ...complete, [name]: value }),
      ).toEqual({ enabled: false, reason: "config-invalid", settings: [name] });
    }
  });

  it("enables sharing only with the flag and every setting", () => {
    expect(resolveSharingAvailability(complete)).toEqual({
      enabled: true,
      config: {
        firebase: {
          apiKey: complete.firebaseApiKey,
          authDomain: complete.firebaseAuthDomain,
          projectId: complete.firebaseProjectId,
          appId: complete.firebaseAppId,
        },
        googleClientId: complete.googleClientId,
      },
    });
  });
});

describe("sharingAvailability", () => {
  it("is off when no build constant is defined", () => {
    // The test build defines none of the sharing constants.
    expect(sharingAvailability).toEqual({ enabled: false, reason: "flag-off" });
  });
});
