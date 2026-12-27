import { useCallback, useMemo } from "react";
import {
  sharingBridge,
  type SharingBridge,
  type SharingBridgeState,
} from "../bridge/sharingBridge";
import {
  browserRandomBytes,
  sharingClient,
  type SharingClient,
  type SharingClientConnection,
  type SharingClientState,
} from "../data/sharingClient";
import {
  createSharingRoomActions,
  type SharingRoomActions,
} from "../data/sharingRoomActions";
import { summarizeOutbox, type OutboxSummary } from "../domain/outbox";
import {
  resolveRoomLink,
  type LocalEventItemIds,
  type RoomLinkResolution,
} from "../domain/roomLink";
import {
  useSharingBridgeState,
  useSharingClientState,
  type SharingSyncSource,
} from "./useSharingBridgeState";

// The sharing screens take these types from here: components do not reach
// into the data layer.
export type {
  InvitePreview,
  JoinResult,
  RoomSnapshot,
} from "../data/roomService";
export type {
  SharedContentPreparation,
  SharingRoomActions,
} from "../data/sharingRoomActions";
export type { SharingClientState } from "../data/sharingClient";

export {
  useRoomAttentionCount,
  useRoomCanSend,
  useRoomHandoffs,
  useRoomMembers,
  useRoomUnsentFate,
  type RoomUnsentFate,
  useSharingBridgeState,
  useSharingClientState,
  useSharingEditBlockedNotice,
} from "./useSharingBridgeState";
/** Whether the part that talks to the server has been loaded. */
export type SharingConnectionStatus = SharingClientConnection;

export interface SharingSession {
  bridge: SharingBridgeState;
  /** One entry for each room link, in the order of the links. */
  resolutions: readonly RoomLinkResolution[];
  client: SharingClientState;
  connection: SharingConnectionStatus;
  /** Loads the part that talks to the server and reads the stored session. */
  prepareConnection(): void;
  /** Starts the local runtime again after it failed to load. */
  restart(): void;
  refresh(): Promise<void>;
  /** Makes this tab the one in charge of sharing. */
  takeOverLock(): void;
  relinkRoom(roomId: string, eventName: string): Promise<void>;
  /**
   * Starts the sync of a room again where it had stopped, as "connect again"
   * of the sync panel does. The outcome is shown from the sync state.
   */
  reconnectRoom(roomId: string): void;
  startSignIn(): void;
  signOut(): Promise<void>;
  setPendingInvite(secret: string | null): void;
  dismissNotices(): void;
  actions: SharingRoomActions;
  /**
   * What this device still holds for a room without the server's answer:
   * read from the sharing database, so it is known without a session too.
   */
  outboxSummary(roomId: string): Promise<OutboxSummary>;
  /** The stored outbox of a room as it is, for the diagnostics. */
  outboxRecords(roomId: string): Promise<readonly unknown[]>;
  /** The sync of the rooms this tab follows, for a part that reads it itself. */
  syncSource: SharingSyncSource;
  /** Brings this account's own routes back from a room (SHR-DEV-005). */
  routeRestore: Pick<SharingBridge, "restoreRoutes" | "answerRouteRestore">;
  /**
   * What is left of a member's execute list, and the mark of a pause
   * (SHR-TAKE-024): for the questions before a member leaves or is taken out.
   */
  takeover: Pick<SharingBridge, "remainingOf" | "setPause">;
}

export interface SharingSessionDependencies {
  bridge?: SharingBridge;
  client?: SharingClient;
  actions?: SharingRoomActions;
}

/**
 * The state of sharing for the sharing panel. `events` lists the item IDs of
 * every local event; it is used only to check that each room link still
 * points at the event it was made for.
 */
export function useSharingSession(
  events: LocalEventItemIds,
  dependencies: SharingSessionDependencies = {},
): SharingSession {
  const bridge = dependencies.bridge ?? sharingBridge;
  const client = dependencies.client ?? sharingClient;
  const state = useSharingBridgeState(bridge);
  const clientState = useSharingClientState(client);

  const resolutions = useMemo(() => {
    const runtime = state.runtime;
    if (!runtime) return [];
    return runtime.links.map((link) =>
      resolveRoomLink(
        link,
        runtime.replicaItemIds[link.roomId] ?? [],
        events,
        runtime.links,
      ),
    );
  }, [events, state.runtime]);

  const prepareConnection = useCallback(() => {
    // The outcome is shown from the client's state.
    void client.connect().catch(() => {});
  }, [client]);

  const injectedActions = dependencies.actions;
  const actions = useMemo(
    () =>
      injectedActions ??
      createSharingRoomActions({
        session: client.session,
        store: {
          links: () => bridge.getState().runtime?.links ?? [],
          saveRoomLink: bridge.saveRoomLink,
          putReplicas: bridge.putReplicas,
          removeRoom: bridge.removeRoom,
        },
        now: Date.now,
        random: browserRandomBytes,
      }),
    [bridge, client, injectedActions],
  );

  const reconnectRoom = useCallback(
    (roomId: string) => {
      void bridge.refreshRoom(roomId).catch(() => {});
    },
    [bridge],
  );

  const outboxSummary = useCallback(
    async (roomId: string) =>
      summarizeOutbox(await bridge.listOutbox(roomId), roomId),
    [bridge],
  );

  return {
    bridge: state,
    resolutions,
    client: clientState,
    connection: clientState.connection,
    prepareConnection,
    restart: bridge.start,
    refresh: bridge.refresh,
    takeOverLock: bridge.takeOverLock,
    relinkRoom: bridge.relinkRoom,
    reconnectRoom,
    startSignIn: client.startSignIn,
    signOut: client.signOut,
    setPendingInvite: client.setPendingInvite,
    dismissNotices: client.dismissNotices,
    actions,
    outboxSummary,
    outboxRecords: bridge.listOutbox,
    syncSource: bridge,
    routeRestore: bridge,
    takeover: bridge,
  };
}
