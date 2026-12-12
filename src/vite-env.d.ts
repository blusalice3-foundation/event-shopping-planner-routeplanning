/// <reference types="vite/client" />

// Build-time constants for the sharing feature. vite.config.ts writes each one
// through `define`; the names must also be in the build allowlists
// (scripts/lib/artifact-builder-core.mjs and
// scripts/provider/vercel-command-environment.mjs).
interface ImportMetaEnv {
  readonly VITE_SHARING_ENABLED?: string;
  /** "true" only in a build for the browser tests of sharing. */
  readonly VITE_SHARING_EMULATOR?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_SHARING_GOOGLE_CLIENT_ID?: string;
}
