/**
 * What only the devices of a room's host need (protocol 3.12, SHR-DEV-004):
 * where the sheet of the event is, so that another device of the host can go
 * on updating the items from it. It is one document a room, read and written
 * by the host alone. Pure: no Firebase, no IndexedDB.
 */

/** The fields of the document, as the event keeps them on a device. */
export interface HostStateFields {
  spreadsheetUrl: string;
  spreadsheetSheetName: string;
  lastImportDate: string;
}

export interface HostStateDocument extends HostStateFields {
  rowVersion: number;
}

/** What this device recorded about the document of one room. */
export interface HostStateMark {
  /** The version this device last saw on the server. */
  rowVersion: number;
  /** The fields this device and the server last agreed on (`hostStateText`). */
  sent: string;
}

/** The longest values the rules accept, in characters. */
export const HOST_STATE_LIMITS = {
  spreadsheetUrl: 2000,
  spreadsheetSheetName: 200,
  lastImportDate: 40,
} as const;

const FIELD_NAMES = [
  "spreadsheetUrl",
  "spreadsheetSheetName",
  "lastImportDate",
] as const;

export const EMPTY_HOST_STATE: HostStateFields = {
  spreadsheetUrl: "",
  spreadsheetSheetName: "",
  lastImportDate: "",
};

const fieldsOf = (value: HostStateFields): HostStateFields => ({
  spreadsheetUrl: value.spreadsheetUrl,
  spreadsheetSheetName: value.spreadsheetSheetName,
  lastImportDate: value.lastImportDate,
});

/** The same text for the same fields: what two states are compared by. */
export const hostStateText = (value: HostStateFields): string =>
  JSON.stringify(FIELD_NAMES.map((name) => value[name]));

/** Whether the rules accept the fields. */
export const isHostStateSendable = (value: HostStateFields): boolean =>
  FIELD_NAMES.every(
    (name) =>
      typeof value[name] === "string" &&
      value[name].length <= HOST_STATE_LIMITS[name],
  );

/** The document as read from the server; null when not in the known shape. */
export function parseHostStateDocument(
  value: unknown,
): HostStateDocument | null {
  if (value === null || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const { rowVersion } = raw;
  if (
    typeof rowVersion !== "number" ||
    !Number.isSafeInteger(rowVersion) ||
    rowVersion < 1
  )
    return null;
  const fields = raw as unknown as HostStateFields;
  if (!isHostStateSendable(fields)) return null;
  return { ...fieldsOf(fields), rowVersion };
}

export type HostStateStep =
  /** Nothing to do, and nothing to record. */
  | { kind: "none" }
  /** The device and the server hold the same: only the mark is kept. */
  | { kind: "agree"; mark: HostStateMark }
  /** The server's fields go into the event of this device. */
  | { kind: "receive"; fields: HostStateFields; mark: HostStateMark }
  /** The fields of this device go to the server, as this version. */
  | { kind: "send"; fields: HostStateFields; rowVersion: number };

/**
 * What a host's device does with the document (protocol 5.10).
 *
 * - A device without a mark took the room in, or has not sent yet: what the
 *   server holds comes first. Without a document on the server the device
 *   sends its own, when its event was made from a sheet.
 * - A device with a mark sends when its event changed since, and receives
 *   when only the server's document changed (another device of the host).
 *
 * Two devices of the host that both changed: the one that sends later stays.
 */
export function decideHostState(input: {
  local: HostStateFields;
  mark: HostStateMark | null;
  server: HostStateDocument | null;
}): HostStateStep {
  const { mark, server } = input;
  const local = fieldsOf(input.local);
  const localText = hostStateText(local);
  if (server && hostStateText(server) === localText) {
    const next = { rowVersion: server.rowVersion, sent: localText };
    return mark?.rowVersion === next.rowVersion && mark.sent === next.sent
      ? { kind: "none" }
      : { kind: "agree", mark: next };
  }
  const receive = (document: HostStateDocument): HostStateStep => ({
    kind: "receive",
    fields: fieldsOf(document),
    mark: { rowVersion: document.rowVersion, sent: hostStateText(document) },
  });
  if (!mark) {
    if (server) return receive(server);
    // An event that was not made from a sheet has nothing to keep.
    if (!local.spreadsheetUrl) return { kind: "none" };
    return isHostStateSendable(local)
      ? { kind: "send", fields: local, rowVersion: 1 }
      : { kind: "none" };
  }
  if (mark.sent === localText)
    // Unchanged here. A document that is gone is not put back: the room is
    // ending, or ended.
    return server ? receive(server) : { kind: "none" };
  return isHostStateSendable(local)
    ? { kind: "send", fields: local, rowVersion: (server?.rowVersion ?? 0) + 1 }
    : { kind: "none" };
}
