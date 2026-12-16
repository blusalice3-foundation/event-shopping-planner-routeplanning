import { SharingError } from "../domain/errors";
import type {
  SharingAvailability,
  SharingConnectionConfig,
} from "../domain/featureGate";
import { sharingAvailability } from "../sharingBuildConfig";
import type { SharingAuthApi, SharingServerApi } from "./sharingServerApi";

/** The SDK-free view of the running Firebase SDK. */
export interface SharingSdkHandle {
  readonly projectId: string;
  readonly auth: SharingAuthApi;
  readonly server: SharingServerApi;
  stop(): Promise<void>;
}

export interface SharingSdkModule {
  startFirebaseRuntime(config: SharingConnectionConfig): SharingSdkHandle;
}

export interface SharingSdkLoader {
  /** Loads the SDK chunk on first use. Rejects while sharing is off. */
  load(): Promise<SharingSdkHandle>;
  /** True once a load has been requested and has not failed. */
  isRequested(): boolean;
}

/**
 * The SDK is imported only when the gate is open (SHR-FLG-001, SHR-FLG-002):
 * with the flag off or a setting missing, `importSdk` is never called.
 */
export function createSharingSdkLoader(
  availability: SharingAvailability,
  importSdk: (() => Promise<SharingSdkModule>) | null,
): SharingSdkLoader {
  let pending: Promise<SharingSdkHandle> | null = null;
  return {
    load() {
      if (!availability.enabled || importSdk === null)
        return Promise.reject(
          new SharingError("sharing-disabled", "共有機能は無効です。"),
        );
      const config = availability.config;
      pending ??= importSdk()
        .then((module) => module.startFirebaseRuntime(config))
        .catch((error: unknown) => {
          // A failed chunk load (offline, update in progress) can be retried.
          pending = null;
          throw error;
        });
      return pending;
    },
    isRequested: () => pending !== null,
  };
}

// The flag is tested here as a build constant, so a build with sharing off
// contains neither this import nor the SDK chunk. The same holds for the
// emulators: only a build for the browser tests of sharing contains the file
// that connects to them.
const importFirebaseRuntime =
  import.meta.env.VITE_SHARING_ENABLED === "true"
    ? import.meta.env.VITE_SHARING_EMULATOR === "true"
      ? (): Promise<SharingSdkModule> => import("./firebaseEmulatorRuntime")
      : (): Promise<SharingSdkModule> => import("./firebaseRuntime")
    : null;

export const sharingSdkLoader = createSharingSdkLoader(
  sharingAvailability,
  importFirebaseRuntime,
);
