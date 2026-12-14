import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type { ExternalMapLayoutPort } from "../ports/ExternalMapLayoutPort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import {
  planExternalMapLayout,
  readExternalEventMapSource,
} from "../../features/consistency/domain/externalMapLayout";

/**
 * The `ExternalMapLayoutPort` of the application: reads the saved maps,
 * halls and per-day settings, and sends received ones through the queue of
 * the state layer (`requestExternal` of `useApplicationSnapshot`).
 */
export function createExternalMapLayoutPort(
  readSaved: () => PersistenceSnapshot,
  requestExternal: (
    events: readonly string[],
    plan: (snapshot: PersistenceSnapshot) => MutationPlan,
  ) => Promise<void>,
): ExternalMapLayoutPort {
  return {
    readEventMaps: (eventName) =>
      readExternalEventMapSource(readSaved(), eventName),
    applyMapLayout: (eventName, compute) =>
      requestExternal([eventName], (snapshot) => {
        const current = readExternalEventMapSource(snapshot, eventName);
        const changes = current ? compute(current) : null;
        return changes
          ? planExternalMapLayout(snapshot, eventName, changes)
          : { snapshot, skipCommit: true };
      }),
  };
}
