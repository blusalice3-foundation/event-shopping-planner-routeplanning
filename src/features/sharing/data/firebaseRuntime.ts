/**
 * The Firebase SDK boundary. Only this file and its siblings
 * firebaseAuthApi.ts / firebaseSharingApi.ts may import the SDK
 * (config/architecture-policy.json), and they are loaded only through
 * sharingSdkLoader.ts, never by a static import from the startup path.
 *
 * Creating the app object does not contact Firebase. Authentication and
 * Firestore are created when they are first asked for.
 */
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import type { SharingConnectionConfig } from "../domain/featureGate";
import { createFirebaseAuthApi } from "./firebaseAuthApi";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import type { SharingAuthApi, SharingServerApi } from "./sharingServerApi";

const APP_NAME = "esp-sharing";

let app: FirebaseApp | null = null;
let authApi: SharingAuthApi | null = null;
let serverApi: SharingServerApi | null = null;

/** What the rest of the sharing module may know about the running SDK. */
export interface FirebaseRuntimeHandle {
  readonly projectId: string;
  readonly auth: SharingAuthApi;
  readonly server: SharingServerApi;
  stop(): Promise<void>;
}

export function startFirebaseRuntime(
  config: SharingConnectionConfig,
): FirebaseRuntimeHandle {
  app ??= initializeApp(
    {
      apiKey: config.firebase.apiKey,
      authDomain: config.firebase.authDomain,
      projectId: config.firebase.projectId,
      appId: config.firebase.appId,
    },
    APP_NAME,
  );
  const started = app;
  return {
    projectId: config.firebase.projectId,
    get auth() {
      return (authApi ??= createFirebaseAuthApi(started));
    },
    get server() {
      // The default cache is in memory: nothing of a room is written to
      // the SDK's own storage (the sharing database is the only copy).
      return (serverApi ??= createFirebaseSharingApi(getFirestore(started)));
    },
    async stop() {
      if (app === started) {
        app = null;
        authApi = null;
        serverApi = null;
      }
      await deleteApp(started);
    },
  };
}
