import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  sharingBridge,
  type SharingBridge,
  type SharingBridgeState,
} from "../bridge/sharingBridge";
import {
  sharingClient,
  type SharingClient,
  type SharingClientState,
} from "../data/sharingClient";
import { watchSharingAddress } from "../data/sharingLaunch";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  roomCanSendNow,
  type PurchaseMark,
  type ReceivedRoute,
  type SharingSyncState,
} from "../domain/syncState";

/*
 * The hooks the application shell uses at startup. They reach nothing that
 * talks to the server: the room operations live behind the sharing panel,
 * which is loaded when it is opened.
 */
/**
 * Starts the local sharing runtime (when the feature gate is open) and
 * follows its state. With the gate closed the state stays `off`.
 */
export function useSharingBridgeState(
  bridge: SharingBridge = sharingBridge,
): SharingBridgeState {
  useEffect(() => bridge.start(), [bridge]);
  return useSyncExternalStore(
    bridge.subscribe,
    bridge.getState,
    bridge.getState,
  );
}

const EDIT_BLOCKED_NOTICE_INTERVAL_MS = 3000;

/**
 * Shows the reason when an edit of a shared event is refused in this tab.
 * A burst of refused edits (a drag, a repeated key) shows one notice.
 */
export function useSharingEditBlockedNotice(
  notify: (reason: string) => void,
  bridge: SharingBridge = sharingBridge,
): void {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  useEffect(() => {
    let last = -Infinity;
    return bridge.onEditBlocked((_eventName, reason) => {
      const now = Date.now();
      if (now - last < EDIT_BLOCKED_NOTICE_INTERVAL_MS) return;
      last = now;
      notifyRef.current(reason);
    });
  }, [bridge]);
}

/** The state of the connection to the server side, for any component. */
export function useSharingClientState(
  client: SharingClient = sharingClient,
): SharingClientState {
  return useSyncExternalStore(
    client.subscribe,
    client.getState,
    client.getState,
  );
}

/**
 * What sharing does by itself when the app starts (with the gate open):
 *
 * - the address the app was opened with carried the return of a login or an
 *   invite: the server part is loaded and the sharing panel opens;
 * - this device already has a shared event and this tab is in charge: the
 *   server part is loaded, so the login state is known without asking.
 *
 * Later, an invite link opened in this tab is handled like one the app was
 * opened with. In every other case nothing is loaded until the user opens
 * sharing.
 */
export function useSharingStartup(
  openPanel: () => void,
  bridge: SharingBridge = sharingBridge,
  client: SharingClient = sharingClient,
  watchAddress: typeof watchSharingAddress = watchSharingAddress,
): void {
  const openRef = useRef(openPanel);
  openRef.current = openPanel;
  useEffect(() => {
    if (!client.hasLaunchWork()) return;
    openRef.current();
    void client.connect().catch(() => {});
  }, [client]);
  // An invite link opened in this tab while the app is running: the page is
  // not loaded again, only the fragment of the address changes.
  useEffect(
    () =>
      watchAddress((fragment) => {
        if (!client.receiveAddressFragment(fragment)) return;
        openRef.current();
        void client.connect().catch(() => {});
      }),
    [client, watchAddress],
  );
  const state = useSharingBridgeState(bridge);
  const connection = useSharingClientState(client).connection;
  const runtime = state.runtime;
  const sharesHere =
    runtime?.database === "ready" &&
    runtime.lock.role === "owner" &&
    runtime.links.length > 0;
  useEffect(() => {
    if (sharesHere && connection === "idle")
      void client.connect().catch(() => {});
  }, [client, connection, sharesHere]);
}

/** The sync of the rooms this tab follows. Empty while there is none. */
export function useSharingSyncState(
  bridge: SharingBridge = sharingBridge,
): SharingSyncState {
  return useSyncExternalStore(
    bridge.subscribeSync,
    bridge.getSyncState,
    bridge.getSyncState,
  );
}

/** The followed room of an event, or null. Changes only when that changes. */
export function useFollowedRoomId(
  eventName: string | null,
  bridge: SharingBridge = sharingBridge,
): string | null {
  const read = (): string | null =>
    eventName === null
      ? null
      : (bridge
          .getSyncState()
          .rooms.find((room) => room.eventName === eventName)?.roomId ?? null);
  return useSyncExternalStore(bridge.subscribeSync, read, read);
}

/** The part of the bridge that a reader of the sync state needs. */
export type SharingSyncSource = Pick<
  SharingBridge,
  "getSyncState" | "subscribeSync"
>;

/**
 * The members of a room this tab follows, as its sync session receives them.
 * Null while the tab does not follow the room or has not received the list.
 * The value is the same array until the list arrives again.
 */
export function useRoomMembers(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): readonly MemberDocument[] | null {
  const read = (): readonly MemberDocument[] | null => {
    const members = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)?.members;
    // A room always has its host: an empty list has not arrived yet.
    return members && members.length > 0 ? members : null;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * How many changes of a followed room wait for the user's answer (0 while
 * the tab does not follow the room).
 */
export function useRoomAttentionCount(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): number {
  const read = (): number =>
    source.getSyncState().rooms.find((room) => room.roomId === roomId)
      ?.attention.length ?? 0;
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/** Whether this tab follows the room and the room is connected (or about to be). */
export function useRoomCanSend(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): boolean {
  const read = (): boolean =>
    roomCanSendNow(
      source.getSyncState().rooms.find((room) => room.roomId === roomId),
    );
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * What becomes of the changes a followed room has not sent yet, when the
 * user takes a way out of the room now:
 *
 * - `send-first`: the room is connected and holds unsent changes, so they
 *   can be sent before the way out is taken;
 * - `sent-later`: the room waits for the connection; the changes would be
 *   sent by themselves if the user waited instead;
 * - `not-sent`: the room has stopped or is not followed by this tab (or it
 *   holds nothing to send).
 */
export type RoomUnsentFate = "send-first" | "sent-later" | "not-sent";

export function useRoomUnsentFate(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): RoomUnsentFate {
  const read = (): RoomUnsentFate => {
    const view = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId);
    if (!view) return "not-sent";
    if (view.phase === "reconnecting") return "sent-later";
    return roomCanSendNow(view) && view.pendingCount > 0
      ? "send-first"
      : "not-sent";
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * The routes of one member of a followed room, as the sync session receives
 * them. Undefined while the member is not followed, null until the server
 * has answered. The value is the same array until a route changes.
 */
export function useWatchedRoutes(
  roomId: string,
  memberUid: string | null,
  source: SharingSyncSource = sharingBridge,
): readonly ReceivedRoute[] | null | undefined {
  const read = (): readonly ReceivedRoute[] | null | undefined =>
    memberUid === null
      ? undefined
      : source
          .getSyncState()
          .rooms.find((room) => room.roomId === roomId)
          ?.routes?.watched.get(memberUid);
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * Who last changed the purchase record of one item of a followed room. The
 * value is the same object until that changes, so a row that reads it is
 * drawn again only then.
 */
export function usePurchaseMark(
  roomId: string,
  itemId: string,
  bridge: SharingBridge = sharingBridge,
): PurchaseMark | null {
  const read = (): PurchaseMark | null =>
    bridge
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)
      ?.marks.get(itemId) ?? null;
  return useSyncExternalStore(bridge.subscribeSync, read, read);
}

// The line above the event list takes this type from here: it is part of the
// startup bundle and must not pull the room operations in.
export type { SharingClientState } from "../data/sharingClient";
