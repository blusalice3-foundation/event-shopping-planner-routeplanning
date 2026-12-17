/**
 * Starts the sync session with this tab's connection to the server. Loaded
 * by the sharing bridge when this tab has a room to follow.
 */
import type { ExternalEventSheetSourcePort } from "../../../app/ports/ExternalEventSheetSourcePort";
import type { ExternalMapLayoutPort } from "../../../app/ports/ExternalMapLayoutPort";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
import type { SharingApplicationPort } from "../bridge/sharingBridge";
import type { SharingSync } from "../domain/syncState";
import type { SharingRuntime } from "../types";
import { sharedMapCodec } from "./mapCodecClient";
import { sharingClient } from "./sharingClient";
import { createSharingSync } from "./sharingSync";

export function startSharingSync(
  runtime: SharingRuntime,
  application: SharingApplicationPort,
): SharingSync {
  // Maps and routes are shared when the application offers their port.
  const maps =
    application.readEventMaps && application.applyMapLayout
      ? (application as ExternalMapLayoutPort)
      : null;
  // A host's devices keep where the sheet of the event is, likewise.
  const sheet =
    application.readEventSheetSource && application.applyEventSheetSource
      ? (application as ExternalEventSheetSourcePort)
      : null;
  return createSharingSync({
    runtime,
    session: () => sharingClient.session(),
    subscribeSession: (listener) => sharingClient.subscribe(listener),
    application,
    ...(maps
      ? {
          shared: {
            application: maps,
            // The account's own route comes back from the room, likewise.
            ...(application.applyRoutes
              ? { routes: application as ExternalRoutePort }
              : {}),
            codec: sharedMapCodec(),
            store: runtime,
          },
          // The marks of the other members' execute lists come from their
          // routes, so they exist where routes are shared.
          placements: runtime,
          // The handoffs name days and execute lists, so they exist where
          // routes are shared. An item handed over goes into, or comes out
          // of, this device's execute list where the application offers the
          // way to (SHR-HAND-008, 016); without it nothing is changed.
          handoffs: {
            store: runtime,
            ...(application.changeRouteItems && application.userIsOperating
              ? { routes: application as ExternalRoutePort }
              : {}),
          },
        }
      : {}),
    ...(sheet ? { hostState: { application: sheet, store: runtime } } : {}),
  });
}
