/**
 * Starts the sync session with this tab's connection to the server. Loaded
 * by the sharing bridge when this tab has a room to follow.
 */
import type { ExternalItemChangePort } from "../../../app/ports/ExternalItemChangePort";
import type { SharingSync } from "../domain/syncState";
import type { SharingRuntime } from "../types";
import { sharingClient } from "./sharingClient";
import { createSharingSync } from "./sharingSync";

export function startSharingSync(
  runtime: SharingRuntime,
  application: ExternalItemChangePort,
): SharingSync {
  return createSharingSync({
    runtime,
    session: () => sharingClient.session(),
    subscribeSession: (listener) => sharingClient.subscribe(listener),
    application,
  });
}
