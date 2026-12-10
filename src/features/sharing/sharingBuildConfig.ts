import {
  resolveSharingAvailability,
  type SharingAvailability,
} from "./domain/featureGate";

/**
 * The build decides whether this bundle carries the sharing feature at all.
 * Code that loads a sharing chunk tests this constant directly, so a build
 * with the flag off drops those chunks (the Firebase SDK included).
 */
export const SHARING_BUILD_FLAG_ON: boolean =
  import.meta.env.VITE_SHARING_ENABLED === "true";

/** Evaluated once: build constants do not change while the app runs. */
export const sharingAvailability: SharingAvailability =
  resolveSharingAvailability({
    enabled: import.meta.env.VITE_SHARING_ENABLED,
    firebaseApiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    firebaseAuthDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    firebaseProjectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    firebaseAppId: import.meta.env.VITE_FIREBASE_APP_ID,
    googleClientId: import.meta.env.VITE_SHARING_GOOGLE_CLIENT_ID,
  });
