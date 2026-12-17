import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type {
  ExternalRouteItemOutcome,
  ExternalRoutePort,
} from "../ports/ExternalRoutePort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { readExternalEventMapSource } from "../../features/consistency/domain/externalMapLayout";
import {
  planExternalRouteItems,
  planExternalRoutes,
} from "../../features/consistency/domain/externalRoutes";

/**
 * The `ExternalRoutePort` of the application: sends a route from outside
 * through the queue of the state layer (`requestExternal` of
 * `useApplicationSnapshot`), so it is never written inside the reaction to
 * a user's operation.
 *
 * `userIsOperating`: whether the user is in the middle of an operation on
 * the lists. The port only hands it on; whoever asks for a change decides
 * whether that change waits.
 */
export function createExternalRoutePort(
  requestExternal: (
    events: readonly string[],
    plan: (snapshot: PersistenceSnapshot) => MutationPlan,
  ) => Promise<void>,
  userIsOperating: () => boolean = () => false,
): ExternalRoutePort {
  return {
    userIsOperating,
    changeRouteItems: async (eventName, day, changes) => {
      // The planner may run more than once: what the last run found counts.
      let outcomes = changes.map((): ExternalRouteItemOutcome => "refused");
      await requestExternal([eventName], (snapshot) => {
        const planned = planExternalRouteItems(
          snapshot,
          eventName,
          day,
          changes,
        );
        outcomes = planned.outcomes;
        return planned.plan;
      });
      return outcomes;
    },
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
