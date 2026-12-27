import {
  resolveSharingAvailability,
  type SharingAvailability,
  type SharingBuildConstants,
} from "../features/sharing/domain/featureGate";
import { EMPTY_SYNC_STATE } from "../features/sharing/domain/syncState";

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

/** The sync part of a bridge that follows no room, for a test's own bridge. */
export const idleSharingSyncBridge = {
  attachApplication: () => () => {},
  notifySnapshotApplied: () => {},
  getSyncState: () => EMPTY_SYNC_STATE,
  subscribeSync: () => () => {},
  resolveAttention: () => {},
  dismissNotice: () => {},
  setNoticesMuted: () => {},
  refreshRoom: () => Promise.resolve(),
  watchRoutes: () => {},
  setHideOthers: () => {},
  restoreRoutes: () => Promise.resolve("unavailable" as const),
  answerRouteRestore: () => Promise.resolve(),
  answerMapOverwrite: () => {},
  proposeHandoff: () => Promise.reject(new Error("not followed")),
  answerHandoff: () => Promise.reject(new Error("not followed")),
  handoffDayOf: () => null,
  handoffItemLabel: () => "",
  setPause: () => Promise.reject(new Error("not followed")),
  clearPause: () => Promise.reject(new Error("not followed")),
  remainingOf: () => null,
  takeOver: () => Promise.reject(new Error("not followed")),
  giveBackTakeovers: () => Promise.reject(new Error("not followed")),
  answerTakenOver: () => Promise.reject(new Error("not followed")),
  putBackTakeovers: () => Promise.reject(new Error("not followed")),
  lastPurchaseChangedItem: () => null,
  keepEntrusted: () => {},
};
