/**
 * The Firebase SDK boundary, pointed at the local emulators instead of a
 * project. It exists for the browser tests of sharing
 * (`npm run test:sharing-browser`), which run two browsers against the
 * Authentication and Firestore emulators.
 *
 * Only a build made with VITE_SHARING_EMULATOR=true contains this file
 * (sharingSdkLoader.ts tests the constant, so every other build drops it).
 * The release check refuses a build that contains it
 * (scripts/verify-release-a-build.mjs), and the artifact builder refuses the
 * constant's name (scripts/lib/artifact-builder-core.mjs).
 */
import { connectAuthEmulator } from "firebase/auth";
import { connectFirestoreEmulator } from "firebase/firestore";
import type { SharingConnectionConfig } from "../domain/featureGate";
import {
  startFirebaseRuntime as startAgainstProject,
  type FirebaseRuntimeHandle,
} from "./firebaseRuntime";

// The same host and ports as firebase/firebase.json.
const EMULATOR_HOST = "127.0.0.1";
const FIRESTORE_PORT = 8085;
const AUTH_PORT = 9099;

export function startFirebaseRuntime(
  config: SharingConnectionConfig,
): FirebaseRuntimeHandle {
  return startAgainstProject(config, {
    auth: (auth) =>
      connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_PORT}`, {
        disableWarnings: true,
      }),
    firestore: (firestore) =>
      connectFirestoreEmulator(firestore, EMULATOR_HOST, FIRESTORE_PORT),
  });
}
