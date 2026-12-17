import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type { ExternalRoutePort } from "../ports/ExternalRoutePort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { readExternalEventMapSource } from "../../features/consistency/domain/externalMapLayout";
import { planExternalRoutes } from "../../features/consistency/domain/externalRoutes";

/**
 * The `ExternalRoutePort` of the application: sends a route from outside
 * through the queue of the state layer (`requestExternal` of
 * `useApplicationSnapshot`), so it is never written inside the reaction to
 * a user's operation.
 */
export function createExternalRoutePort(
  requestExternal: (
    events: readonly string[],
    plan: (snapshot: PersistenceSnapshot) => MutationPlan,
  ) => Promise<void>,
): ExternalRoutePort {
  return {
    applyRoutes: (eventName, compute) =>
      requestExternal([eventName], (snapshot) => {
        const current = readExternalEventMapSource(snapshot, eventName);
        const changes = current ? compute(current) : null;
        return changes
          ? planExternalRoutes(snapshot, eventName, changes)
          : { snapshot, skipCommit: true };
      }),
  };
}
