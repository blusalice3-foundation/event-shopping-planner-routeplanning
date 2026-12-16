import {
  SharingServerError,
  type SharingServerErrorCode,
} from "../domain/serverErrors";

/**
 * Maps an SDK failure to a code of the protocol. The SDK's own text is not
 * shown to the user; it stays in `cause` for diagnostics.
 */
const CODES: Readonly<Record<string, SharingServerErrorCode>> = {
  "permission-denied": "not_authorized",
  unauthenticated: "not_authenticated",
  unavailable: "network",
  "deadline-exceeded": "network",
  cancelled: "network",
  "resource-exhausted": "quota_exceeded",
  aborted: "revision_conflict",
  "failed-precondition": "invalid_request",
  "invalid-argument": "invalid_request",
  "already-exists": "revision_conflict",
  "not-found": "room_not_found",
  "auth/network-request-failed": "network",
  "auth/too-many-requests": "quota_exceeded",
  "auth/user-disabled": "not_authenticated",
  "auth/user-token-expired": "not_authenticated",
  "auth/invalid-credential": "not_authenticated",
  "auth/operation-not-allowed": "sharing_disabled",
};

export function toSharingServerError(error: unknown): SharingServerError {
  if (error instanceof SharingServerError) return error;
  const code =
    error !== null && typeof error === "object" && "code" in error
      ? (error as { code: unknown }).code
      : undefined;
  const mapped = typeof code === "string" ? CODES[code] : undefined;
  return new SharingServerError(mapped ?? "network", undefined, error);
}
