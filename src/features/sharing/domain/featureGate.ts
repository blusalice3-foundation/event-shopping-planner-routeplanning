/**
 * The client-side gate of the sharing feature (SHR-FLG-001, SHR-FLG-002).
 *
 * Sharing is available only when the build flag is exactly "true" and every
 * connection setting is present and well formed. Anything else keeps sharing
 * off: no entry is shown, the sharing database is not opened and the Firebase
 * SDK is not loaded. The server gate and the login are checked later, when the
 * user opens the sharing entry.
 */

/** The raw build-time constants, as `import.meta.env` gives them. */
export interface SharingBuildConstants {
  readonly enabled: unknown;
  readonly firebaseApiKey: unknown;
  readonly firebaseAuthDomain: unknown;
  readonly firebaseProjectId: unknown;
  readonly firebaseAppId: unknown;
  readonly googleClientId: unknown;
}

/** Public connection settings of the Firebase web app. Not secrets. */
export interface SharingConnectionConfig {
  readonly firebase: {
    readonly apiKey: string;
    readonly authDomain: string;
    readonly projectId: string;
    readonly appId: string;
  };
  /** The Google web client the app itself sends the user to for login. */
  readonly googleClientId: string;
}

export type SharingSettingName = Exclude<
  keyof SharingBuildConstants,
  "enabled"
>;

export type SharingAvailability =
  | { readonly enabled: true; readonly config: SharingConnectionConfig }
  | { readonly enabled: false; readonly reason: "flag-off" }
  | {
      readonly enabled: false;
      readonly reason: "config-missing" | "config-invalid";
      /** The settings that are absent or malformed. Names only, no values. */
      readonly settings: readonly SharingSettingName[];
    };

const HOST_NAME =
  /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

const SETTING_PATTERNS: Readonly<Record<SharingSettingName, RegExp>> = {
  firebaseApiKey: /^[A-Za-z0-9_-]{20,128}$/,
  firebaseAuthDomain: HOST_NAME,
  // Firebase project IDs: 6-30 characters, lowercase letters, digits and
  // hyphens, starting with a letter and not ending with a hyphen.
  firebaseProjectId: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
  firebaseAppId: /^[0-9]+:[0-9]+:web:[0-9a-f]+$/,
  googleClientId: /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/,
};

const SETTING_NAMES = Object.keys(SETTING_PATTERNS) as SharingSettingName[];

export function resolveSharingAvailability(
  constants: SharingBuildConstants,
): SharingAvailability {
  if (constants.enabled !== "true")
    return { enabled: false, reason: "flag-off" };
  const missing = SETTING_NAMES.filter((name) => {
    const value = constants[name];
    return typeof value !== "string" || value.length === 0;
  });
  if (missing.length > 0)
    return { enabled: false, reason: "config-missing", settings: missing };
  const invalid = SETTING_NAMES.filter(
    (name) => !SETTING_PATTERNS[name].test(constants[name] as string),
  );
  if (invalid.length > 0)
    return { enabled: false, reason: "config-invalid", settings: invalid };
  return {
    enabled: true,
    config: {
      firebase: {
        apiKey: constants.firebaseApiKey as string,
        authDomain: constants.firebaseAuthDomain as string,
        projectId: constants.firebaseProjectId as string,
        appId: constants.firebaseAppId as string,
      },
      googleClientId: constants.googleClientId as string,
    },
  };
}
