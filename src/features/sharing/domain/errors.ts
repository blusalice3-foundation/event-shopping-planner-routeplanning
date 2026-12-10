/**
 * Errors of the local sharing foundation. The UI branches on `code`, never on
 * the message text. Server-side codes are added with the protocol (M2-M4).
 */
export type SharingErrorCode =
  /** The build flag is off or the connection settings are incomplete. */
  | "sharing-disabled"
  /** The sharing database cannot be opened or is not in a known shape. */
  | "sharing-database-unavailable"
  /** The browser cannot give this tab an exclusive lock. */
  | "sharing-lock-unsupported"
  /** Another tab owns sharing; the event is read-only in this tab. */
  | "shared-event-edit-blocked"
  /** The event already has a room link, or the room is linked elsewhere. */
  | "room-link-conflict";

export class SharingError extends Error {
  constructor(
    readonly code: SharingErrorCode,
    message: string,
    /** The underlying failure, for diagnostics only. */
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SharingError";
  }
}

export const isSharingError = (
  error: unknown,
  code?: SharingErrorCode,
): error is SharingError =>
  error instanceof SharingError && (code === undefined || error.code === code);
