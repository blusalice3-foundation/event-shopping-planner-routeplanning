/**
 * Firebase Authentication behind `SharingAuthApi` (design 7.1).
 *
 * The app does not use the SDK's own sign-in pages: no popup, no redirect
 * helper and no page of the project's auth domain. It hands the SDK an ID
 * token that the app obtained from Google and has checked itself. The session
 * is kept by the SDK, in its own storage, and nowhere else.
 */
import type { FirebaseApp } from "firebase/app";
import {
  GoogleAuthProvider,
  type Auth,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signOut,
} from "firebase/auth";
import { toSharingServerError } from "./firebaseErrors";
import type { SharingAuthApi } from "./sharingServerApi";

export function createFirebaseAuthApi(
  app: FirebaseApp,
  /** Runs before the first request (firebaseEmulatorRuntime.ts). */
  configure?: (auth: Auth) => void,
): SharingAuthApi {
  // `initializeAuth` without a redirect resolver: `getAuth` would load the
  // helper that talks to the auth domain.
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
  configure?.(auth);
  return {
    whenReady: () => auth.authStateReady(),
    currentUser: () =>
      auth.currentUser ? { uid: auth.currentUser.uid } : null,
    subscribe: (listener) =>
      onAuthStateChanged(auth, (user) =>
        listener(user ? { uid: user.uid } : null),
      ),
    async signInWithGoogleIdToken(idToken) {
      try {
        const result = await signInWithCredential(
          auth,
          GoogleAuthProvider.credential(idToken),
        );
        return { uid: result.user.uid };
      } catch (error) {
        throw toSharingServerError(error);
      }
    },
    async signOut() {
      try {
        await signOut(auth);
      } catch (error) {
        throw toSharingServerError(error);
      }
    },
  };
}
