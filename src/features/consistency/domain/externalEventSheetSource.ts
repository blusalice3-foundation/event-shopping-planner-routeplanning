import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type { ExternalEventSheetSource } from "../../../app/ports/ExternalEventSheetSourcePort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import { recordEntry, setOwnValue } from "../../../utils/ownRecord";

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** The stored settings of an event, when they are an object. */
const metadataOf = (
  snapshot: Pick<PersistenceSnapshot, "eventMetadata">,
  eventName: string,
): Partial<Record<string, unknown>> | undefined => {
  const stored = recordEntry(snapshot.eventMetadata, eventName);
  return stored !== null && typeof stored === "object"
    ? (stored as Record<string, unknown>)
    : undefined;
};

/** Where the sheet of one event of a snapshot is; null without the event. */
export function readExternalEventSheetSource(
  snapshot: Pick<PersistenceSnapshot, "eventLists" | "eventMetadata">,
  eventName: string,
): ExternalEventSheetSource | null {
  if (!recordEntry(snapshot.eventLists, eventName)) return null;
  const metadata = metadataOf(snapshot, eventName);
  return {
    spreadsheetUrl: text(metadata?.spreadsheetUrl),
    spreadsheetSheetName: text(metadata?.spreadsheetSheetName),
    lastImportDate: text(metadata?.lastImportDate),
  };
}

/**
 * The plan that brings a received sheet source into one event (sharing: what
 * another device of the host kept). Only the three values are replaced, and
 * nothing asks for a confirmation.
 */
export function planExternalEventSheetSource(
  snapshot: PersistenceSnapshot,
  eventName: string,
  source: ExternalEventSheetSource,
): MutationPlan {
  const current = readExternalEventSheetSource(snapshot, eventName);
  if (
    !current ||
    (current.spreadsheetUrl === source.spreadsheetUrl &&
      current.spreadsheetSheetName === source.spreadsheetSheetName &&
      current.lastImportDate === source.lastImportDate)
  )
    return { snapshot, skipCommit: true };
  const eventMetadata = { ...snapshot.eventMetadata };
  setOwnValue(eventMetadata, eventName, {
    ...metadataOf(snapshot, eventName),
    spreadsheetUrl: source.spreadsheetUrl,
    spreadsheetSheetName: source.spreadsheetSheetName,
    lastImportDate: source.lastImportDate,
  });
  return { snapshot: { ...snapshot, eventMetadata } };
}
