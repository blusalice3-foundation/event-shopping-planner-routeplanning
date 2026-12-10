/**
 * The Firebase SDK boundary. Only this file and its siblings
 * firebaseAuthApi.ts / firebaseSharingApi.ts may import the SDK
 * (config/architecture-policy.json), and they are loaded only through
 * sharingSdkLoader.ts, never by a static import from the startup path.
 *
 * M1 creates the app object only. Creating it does not contact Firebase;
 * Authentication and Firestore are added in M3 and M4.
 */
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import type { SharingConnectionConfig } from "../domain/featureGate";

const APP_NAME = "esp-sharing";

let app: FirebaseApp | null = null;

/** What the rest of the sharing module may know about the running SDK. */
export interface FirebaseRuntimeHandle {
  readonly projectId: string;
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
    async stop() {
      if (app === started) app = null;
      await deleteApp(started);
    },
  };
}
