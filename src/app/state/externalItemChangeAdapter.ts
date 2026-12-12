import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type { ExternalItemChangePort } from "../ports/ExternalItemChangePort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { planExternalItemChanges } from "../../features/consistency/domain/externalItemChanges";
import type { ShoppingItem } from "../../types/item";
import { recordEntry } from "../../utils/ownRecord";

/**
 * The `ExternalItemChangePort` of the application: reads the saved items
 * and sends a change from outside through the queue of the state layer
 * (`requestExternal` of `useApplicationSnapshot`).
 */
export function createExternalItemChangePort(
  readSaved: () => Pick<PersistenceSnapshot, "eventLists">,
  requestExternal: (
    events: readonly string[],
    plan: (snapshot: PersistenceSnapshot) => MutationPlan,
  ) => Promise<void>,
): ExternalItemChangePort {
  return {
    readItems: (eventName) =>
      (recordEntry(readSaved().eventLists, eventName) as
        | ShoppingItem[]
        | undefined) ?? null,
    applyItemChanges: (eventName, compute) =>
      requestExternal([eventName], (snapshot) => {
        const items = recordEntry(snapshot.eventLists, eventName) as
          | ShoppingItem[]
          | undefined;
        const changes = items ? compute(items) : null;
        return changes
          ? planExternalItemChanges(snapshot, eventName, changes)
          : { snapshot, skipCommit: true };
      }),
  };
}
