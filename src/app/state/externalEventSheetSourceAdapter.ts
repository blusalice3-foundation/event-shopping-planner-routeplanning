import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type { ExternalEventSheetSourcePort } from "../ports/ExternalEventSheetSourcePort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import {
  planExternalEventSheetSource,
  readExternalEventSheetSource,
} from "../../features/consistency/domain/externalEventSheetSource";

/**
 * The `ExternalEventSheetSourcePort` of the application: reads where the
 * sheet of a saved event is, and sends a received one through the queue of
 * the state layer (`requestExternal` of `useApplicationSnapshot`).
 */
export function createExternalEventSheetSourcePort(
  readSaved: () => Pick<PersistenceSnapshot, "eventLists" | "eventMetadata">,
  requestExternal: (
    events: readonly string[],
    plan: (snapshot: PersistenceSnapshot) => MutationPlan,
  ) => Promise<void>,
): ExternalEventSheetSourcePort {
  return {
    readEventSheetSource: (eventName) =>
      readExternalEventSheetSource(readSaved(), eventName),
    applyEventSheetSource: (eventName, compute) =>
      requestExternal([eventName], (snapshot) => {
        const current = readExternalEventSheetSource(snapshot, eventName);
        const next = current ? compute(current) : null;
        return next
          ? planExternalEventSheetSource(snapshot, eventName, next)
          : { snapshot, skipCommit: true };
      }),
  };
}
