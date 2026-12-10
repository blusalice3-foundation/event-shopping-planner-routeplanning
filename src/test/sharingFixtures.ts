import {
  resolveSharingAvailability,
  type SharingAvailability,
  type SharingBuildConstants,
} from "../features/sharing/domain/featureGate";

/**
 * Build constants of a made-up Firebase project, for tests only. They have
 * the form of real settings and belong to no project.
 */
export const sharingFixtureConstants: SharingBuildConstants = {
  enabled: "true",
  firebaseApiKey: "AIzaSyA-fixture_key_0123456789abcdefghij",
  firebaseAuthDomain: "esp-sharing-test.firebaseapp.com",
  firebaseProjectId: "esp-sharing-test",
  firebaseAppId: "1:123456789012:web:0123456789abcdef012345",
  googleClientId:
    "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
};

/** Sharing explicitly on with every setting present. */
export const enabledSharingAvailability: SharingAvailability =
  resolveSharingAvailability(sharingFixtureConstants);

/** The flag is on but one setting is absent. */
export const incompleteSharingAvailability: SharingAvailability =
  resolveSharingAvailability({
    ...sharingFixtureConstants,
    firebaseAppId: undefined,
  });

export const disabledSharingAvailability: SharingAvailability = {
  enabled: false,
  reason: "flag-off",
};
