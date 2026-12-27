import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { ItemEntryOwnItems } from "../../../app/ports/ItemEntryRulesPort";
import {
  NO_HIDDEN_ITEM_IDS,
  type ExternalMemberPlacements,
  type ExternalPlacementMember,
} from "../../../app/ports/MemberPlacementPort";
import {
  NO_CARRIED_OVER_ITEMS,
  type CarriedOverItemIds,
} from "../../../utils/carriedOverItems";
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
import {
  handoffMarkOf,
  handoffMarksOf,
  heldInTrust,
  type HandoffMarkKind,
} from "../domain/handoffMarks";
import {
  entrustedHolderUid,
  type HandoffDocument,
  type RoomHandoffView,
} from "../domain/handoffs";
import {
  pauseOfDay,
  type PauseDocument,
  type RoomPauseView,
} from "../domain/pauses";
import type {
  MemberPlacementMark,
  RoomPlacementView,
} from "../domain/otherMemberPlacements";
import { MEMBER_COLOR_HEX, memberInitial } from "../domain/memberDisplay";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  describeItemAddedBy,
  roomCanSendNow,
  type MemberAddState,
  type PurchaseMark,
  type ReceivedRoute,
  type RoomSyncView,
  type RouteRestoreCount,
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

const NO_DAYS: readonly string[] = [];

/**
 * The days of a followed room whose route on the server differs from this
 * device's, so that the user has to choose (SHR-DEV-005). Empty while there
 * is no such day. The value is the same array until the days change.
 */
export function useRouteRestoreDays(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): readonly string[] {
  const read = (): readonly string[] => {
    const days = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)?.routes?.restoreDays;
    return days?.length ? days : NO_DAYS;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

const NO_COUNTS: Readonly<Record<string, RouteRestoreCount>> = {};

/**
 * For the days of `useRouteRestoreDays`: how many items the execute list of
 * the day holds on the server and on this device. The value is the same
 * object until one of the numbers changes.
 */
export function useRouteRestoreCounts(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): Readonly<Record<string, RouteRestoreCount>> {
  const read = (): Readonly<Record<string, RouteRestoreCount>> =>
    source.getSyncState().rooms.find((room) => room.roomId === roomId)?.routes
      ?.restoreCounts ?? NO_COUNTS;
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/** Whether a followed room is connected and shares routes: they can be asked for. */
export function useRoomSharesRoutes(
  roomId: string,
  source: SharingSyncSource = sharingBridge,
): boolean {
  const read = (): boolean => {
    const view = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId);
    return view?.phase === "live" && view.routes !== undefined;
  };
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
 * The routes of every followed member of a room, by member, as the sync
 * session receives them; undefined while `enabled` is false or the room is
 * not followed. A member's entry is null until the server has answered. The
 * value is the same map until a route changes.
 */
export function useRoomWatchedRoutes(
  roomId: string,
  enabled: boolean,
  source: SharingSyncSource = sharingBridge,
): ReadonlyMap<string, readonly ReceivedRoute[] | null> | undefined {
  const read = ():
    | ReadonlyMap<string, readonly ReceivedRoute[] | null>
    | undefined =>
    enabled
      ? source.getSyncState().rooms.find((room) => room.roomId === roomId)
          ?.routes?.watched
      : undefined;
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

// ── what a member adds itself (SHR-ADD-001 to SHR-ADD-005) ───────────────

/**
 * Whether this device, as a member who is not the host, can add an item to
 * the room of an event now. Null: this tab follows no room for the event,
 * or the device is the host's, which is not limited this way.
 */
export function useMemberAddState(
  eventName: string | null,
  source: SharingSyncSource = sharingBridge,
): MemberAddState | null {
  const read = (): MemberAddState | null =>
    eventName === null
      ? null
      : (source
          .getSyncState()
          .rooms.find((room) => room.eventName === eventName)?.memberAdd ??
        null);
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * The items of an event's room this device's account added, in the form the
 * screens ask for them (`ItemEntryScope.ownItems`), and the items it holds
 * for another member (received in a handoff, or taken over, and not dealt
 * with; SHR-DEC-262, 267). It holds no state of its own: make it once per
 * event and keep it (`useMemo`), so the rows that read it stay subscribed.
 */
export function sharedOwnItems(
  eventName: string,
  source: SharingSyncSource = sharingBridge,
): ItemEntryOwnItems {
  const roomOf = (): RoomSyncView | undefined =>
    source.getSyncState().rooms.find((room) => room.eventName === eventName);
  return {
    has: (itemId) => roomOf()?.ownItemIds?.has(itemId) ?? false,
    holds: (itemId) => entrustedHolderUid(roomOf()?.handoffs, itemId) !== null,
    subscribe: (listener) => source.subscribeSync(listener),
  };
}

/**
 * Who added an item of an event's room, as the edit dialog shows it
 * (`ItemEntryScope.itemAddedBy`; SHR-ADD-009). Read when it is asked for.
 */
export const sharedItemAddedBy =
  (eventName: string, source: SharingSyncSource = sharingBridge) =>
  (itemId: string): string | null =>
    describeItemAddedBy(
      source.getSyncState().rooms.find((room) => room.eventName === eventName),
      itemId,
    );

// ── the marks of other members' execute lists (SHR-DEC-034) ─────────────

const NO_MARKS: readonly MemberPlacementMark[] = [];

/**
 * The other members who hold one item of a followed room in their execute
 * lists. The value is the same array until one of the item's marks changes,
 * so a row that reads it is drawn again only then.
 */
export function useItemPlacementMarks(
  roomId: string,
  itemId: string,
  source: SharingSyncSource = sharingBridge,
): readonly MemberPlacementMark[] {
  const read = (): readonly MemberPlacementMark[] =>
    source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)
      ?.placements?.byItem.get(itemId) ?? NO_MARKS;
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * How many of the given items of an event other members hold in their
 * execute lists, as far as this device knows their routes (SHR-DEC-259). The
 * room is found by the event, so the count is also right where the rows
 * around belong to no followed room. Zero while the event is not followed.
 */
export function useEventPlacementCount(
  eventName: string | null,
  itemIds: readonly string[],
  source: SharingSyncSource = sharingBridge,
): number {
  const read = (): number => {
    if (eventName === null) return 0;
    const marks = source
      .getSyncState()
      .rooms.find((room) => room.eventName === eventName)?.placements?.byItem;
    if (!marks || marks.size === 0) return 0;
    let count = 0;
    for (const itemId of itemIds) if (marks.has(itemId)) count += 1;
    return count;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/** Whether this device holds a marked item in an execute list of its own. */
export function useItemPlacementOverlap(
  roomId: string,
  itemId: string,
  source: SharingSyncSource = sharingBridge,
): boolean {
  const read = (): boolean =>
    source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)
      ?.placements?.overlap.has(itemId) ?? false;
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * The handoffs of a followed room (SHR-HAND-011): the offers this account
 * can answer, those it made, and every open one by item. Null while the tab
 * does not follow the room or nothing of them is known. The same object
 * until the lists change.
 */
export function useRoomHandoffs(
  roomId: string | null,
  source: SharingSyncSource = sharingBridge,
): RoomHandoffView | null {
  const read = (): RoomHandoffView | null =>
    roomId === null
      ? null
      : (source.getSyncState().rooms.find((room) => room.roomId === roomId)
          ?.handoffs ?? null);
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * The pause marks of a followed room (SHR-TAKE-001 to 006). Null while the
 * tab does not follow the room, the room stopped, or the server has not told
 * yet. The same object until a mark, a name or the connection changes.
 */
export function useRoomPauses(
  roomId: string | null,
  source: SharingSyncSource = sharingBridge,
): RoomPauseView | null {
  const read = (): RoomPauseView | null => {
    if (roomId === null) return null;
    const view = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId);
    return view && view.phase !== "stopped" ? (view.pauses ?? null) : null;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * This account's own pause mark for a day, while it stands (SHR-TAKE-005);
 * null otherwise, and while no day is given. The same object until the mark
 * changes.
 */
export function useOwnPause(
  roomId: string | null,
  uid: string | null,
  dayKey: string | null,
  source: SharingSyncSource = sharingBridge,
): PauseDocument | null {
  const read = (): PauseDocument | null => {
    if (roomId === null || uid === null || !dayKey) return null;
    const view = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId);
    return view && view.phase !== "stopped"
      ? pauseOfDay(view.pauses, uid, dayKey)
      : null;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * What an open offer on one item is to this account; null without one. A
 * row that reads it is drawn again only when that changes.
 */
export function useItemHandoffMark(
  roomId: string,
  itemId: string,
  source: SharingSyncSource = sharingBridge,
): HandoffMarkKind | null {
  const read = (): HandoffMarkKind | null => {
    const view = source
      .getSyncState()
      .rooms.find((room) => room.roomId === roomId)?.handoffs;
    return view ? handoffMarkOf(view, itemId) : null;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * Whether this account holds one item of a followed room in trust (it took
 * the item over and has not dealt with it; SHR-HAND-009). A row that reads
 * it is drawn again only when that changes.
 */
export function useItemHeldInTrust(
  roomId: string,
  itemId: string,
  source: SharingSyncSource = sharingBridge,
): boolean {
  const read = (): boolean =>
    heldInTrust(
      source.getSyncState().rooms.find((room) => room.roomId === roomId)
        ?.handoffs,
      itemId,
    );
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/** What the scope around the screens of an event reads of its followed room. */
export interface FollowedRoomScope {
  /** The followed room of the event, or null. */
  readonly roomId: string | null;
  /**
   * The items this account holds in trust in that room (SHR-HAND-009), as
   * the screens outside sharing read them: they count such an item that is
   * bought in part as still to buy (SHR-HAND-014). The empty set (always the
   * same object) outside a followed room and while nothing is held.
   */
  readonly entrusted: CarriedOverItemIds;
}

const NO_FOLLOWED_ROOM: FollowedRoomScope = {
  roomId: null,
  entrusted: NO_CARRIED_OVER_ITEMS,
};
// The last value handed out for an event of a source: the same object is
// handed out again while the room and the items held are the same, whatever
// else of the room changed.
const lastFollowedRoomScopes = new WeakMap<
  SharingSyncSource,
  Map<string, FollowedRoomScope>
>();

/**
 * The followed room of an event with the items held in trust in it, through
 * one subscription. The same object until the room or the items change.
 */
export function useFollowedRoomScope(
  eventName: string | null,
  source: SharingSyncSource = sharingBridge,
): FollowedRoomScope {
  const read = (): FollowedRoomScope => {
    const room =
      eventName === null
        ? undefined
        : source
            .getSyncState()
            .rooms.find((entry) => entry.eventName === eventName);
    if (eventName === null || !room) return NO_FOLLOWED_ROOM;
    let byEvent = lastFollowedRoomScopes.get(source);
    if (!byEvent) {
      byEvent = new Map();
      lastFollowedRoomScopes.set(source, byEvent);
    }
    const last = byEvent.get(eventName);
    const held = room.handoffs?.entrusted ?? [];
    const ids = new Set(held.map((handoff) => handoff.itemId));
    const entrusted =
      ids.size === 0
        ? NO_CARRIED_OVER_ITEMS
        : last &&
            last.entrusted.size === ids.size &&
            [...ids].every((id) => last.entrusted.has(id))
          ? last.entrusted
          : ids;
    if (last && last.roomId === room.roomId && last.entrusted === entrusted)
      return last;
    const next: FollowedRoomScope = { roomId: room.roomId, entrusted };
    byEvent.set(eventName, next);
    return next;
  };
  return useSyncExternalStore(source.subscribeSync, read, read);
}
/**
 * The marks of a followed room with everything they show on request (when a
 * member was last confirmed, when a route was last taken). It changes every
 * few minutes: read it only where that is shown.
 */
export function useRoomPlacements(
  roomId: string | null,
  source: SharingSyncSource = sharingBridge,
): RoomPlacementView | null {
  const read = (): RoomPlacementView | null =>
    roomId === null
      ? null
      : (source.getSyncState().rooms.find((room) => room.roomId === roomId)
          ?.placements ?? null);
  return useSyncExternalStore(source.subscribeSync, read, read);
}

/**
 * Whether the candidate list of an event can hide what other members hold:
 *
 * - `absent`: the event is not shared, the room is over or stopped, or this
 *   device shares its items only. No button is shown.
 * - `other-tab`: another tab is in charge of sharing. The button is shown and
 *   cannot be pressed.
 * - `waiting`: nothing is known of the other members' execute lists yet.
 * - `ready`: the marks are known (received, or restored from the kept copy).
 */
export type PlacementFilterAvailability =
  | "absent"
  | "other-tab"
  | "waiting"
  | "ready";

export interface PlacementFilterState {
  readonly roomId: string | null;
  readonly availability: PlacementFilterAvailability;
  /** The user's choice for this room on this device. */
  readonly chosen: boolean;
  /**
   * The items the candidate list hides now: `NO_HIDDEN_ITEM_IDS` unless the
   * user chose to hide and the marks are known. The same object until its
   * content changes.
   */
  readonly hiddenItemIds: ReadonlySet<string>;
  /**
   * The items the filter hides when it is on, whatever the user chose: the
   * button shows their number before it is pressed.
   */
  readonly hideableItemIds: ReadonlySet<string>;
}

export type PlacementFilterSource = SharingSyncSource &
  Pick<SharingBridge, "getState" | "subscribe">;

/** The state of the filter of an event's candidate list (SHR-DEC-034). */
export function usePlacementFilterState(
  eventName: string | null,
  bridge: PlacementFilterSource = sharingBridge,
): PlacementFilterState {
  const room = (): RoomSyncView | undefined =>
    eventName === null
      ? undefined
      : bridge
          .getSyncState()
          .rooms.find((entry) => entry.eventName === eventName);
  const readRoomId = (): string | null => room()?.roomId ?? null;
  const readAvailability = (): PlacementFilterAvailability => {
    if (eventName === null) return "absent";
    const view = room();
    if (view) {
      if (view.phase === "stopped" || view.placements === undefined)
        return "absent";
      return view.placements === null ? "waiting" : "ready";
    }
    const runtime = bridge.getState().runtime;
    return runtime?.database === "ready" &&
      runtime.lock.role !== "owner" &&
      runtime.links.some(
        (link) => link.eventName === eventName && link.state === "linked",
      )
      ? "other-tab"
      : "absent";
  };
  const readChosen = (): boolean => room()?.hideOthers ?? false;
  const readHideable = (): ReadonlySet<string> => {
    const view = room();
    return view && view.phase !== "stopped" && view.placements
      ? view.placements.hideable
      : NO_HIDDEN_ITEM_IDS;
  };
  const readIncoming = (): readonly HandoffDocument[] => {
    const view = room();
    return view && view.phase !== "stopped" && view.handoffs
      ? view.handoffs.incoming
      : NO_HANDOFFS;
  };
  const roomId = useSyncExternalStore(
    bridge.subscribeSync,
    readRoomId,
    readRoomId,
  );
  // The role of this tab comes from the runtime, the rest from the session.
  const subscribeBoth = useCallback(
    (listener: () => void) => {
      const releaseSync = bridge.subscribeSync(listener);
      const releaseState = bridge.subscribe(listener);
      return () => {
        releaseSync();
        releaseState();
      };
    },
    [bridge],
  );
  const availability = useSyncExternalStore(
    subscribeBoth,
    readAvailability,
    readAvailability,
  );
  const chosen = useSyncExternalStore(
    bridge.subscribeSync,
    readChosen,
    readChosen,
  );
  const heldByOthers = useSyncExternalStore(
    bridge.subscribeSync,
    readHideable,
    readHideable,
  );
  const incoming = useSyncExternalStore(
    bridge.subscribeSync,
    readIncoming,
    readIncoming,
  );
  // An item with an offer this account can answer stays in the list
  // (SHR-HAND-011): the user has to see what the offer is about.
  const hideableItemIds = useMemo(() => {
    if (!incoming.some((handoff) => heldByOthers.has(handoff.itemId)))
      return heldByOthers;
    const kept = new Set(heldByOthers);
    for (const handoff of incoming) kept.delete(handoff.itemId);
    return kept.size === 0 ? NO_HIDDEN_ITEM_IDS : kept;
  }, [heldByOthers, incoming]);
  const hiddenItemIds = chosen ? hideableItemIds : NO_HIDDEN_ITEM_IDS;
  return useMemo(
    () => ({ roomId, availability, chosen, hiddenItemIds, hideableItemIds }),
    [roomId, availability, chosen, hiddenItemIds, hideableItemIds],
  );
}

const NO_HANDOFFS: readonly HandoffDocument[] = [];

const NO_MAP_MARKS: ReadonlyMap<string, readonly MemberPlacementMark[]> =
  new Map();

/**
 * The marks of an event for the map (SHR-DEC-034): who holds which item,
 * without `exceptUid` (the member whose route the map shows in place of this
 * device's own). Null while the event has no marks to show. The value is the
 * same object until a mark changes: heartbeats do not touch it.
 */
export function useMapMemberPlacements(
  eventName: string | null,
  exceptUid: string | null = null,
  source: SharingSyncSource = sharingBridge,
): ExternalMemberPlacements | null {
  const read = (): ReadonlyMap<string, readonly MemberPlacementMark[]> => {
    if (eventName === null) return NO_MAP_MARKS;
    const view = source
      .getSyncState()
      .rooms.find((room) => room.eventName === eventName);
    return view && view.phase !== "stopped" && view.placements
      ? view.placements.byItem
      : NO_MAP_MARKS;
  };
  const byItem = useSyncExternalStore(source.subscribeSync, read, read);
  const readHandoffs = (): RoomHandoffView | null => {
    if (eventName === null) return null;
    const view = source
      .getSyncState()
      .rooms.find((room) => room.eventName === eventName);
    return view && view.phase !== "stopped" ? (view.handoffs ?? null) : null;
  };
  const handoffs = useSyncExternalStore(
    source.subscribeSync,
    readHandoffs,
    readHandoffs,
  );
  const handoffByItem = useMemo(() => handoffMarksOf(handoffs), [handoffs]);
  return useMemo(() => {
    if (byItem.size === 0)
      return handoffByItem.size === 0
        ? null
        : { byItem: NO_MAP_HOLDERS, handoffByItem };
    const shown = new Map<string, readonly ExternalPlacementMember[]>();
    for (const [itemId, marks] of byItem) {
      const members = marks
        .filter((mark) => mark.uid !== exceptUid)
        .map((mark) => ({
          uid: mark.uid,
          nickname: mark.nickname,
          initial: memberInitial(mark.nickname),
          color: MEMBER_COLOR_HEX[mark.color],
          unconfirmed: mark.unconfirmed,
          ...(mark.paused ? { paused: true as const } : {}),
        }));
      if (members.length > 0) shown.set(itemId, members);
    }
    if (handoffByItem.size > 0) return { byItem: shown, handoffByItem };
    return shown.size === 0 ? null : { byItem: shown };
  }, [byItem, exceptUid, handoffByItem]);
}

const NO_MAP_HOLDERS: ReadonlyMap<string, readonly ExternalPlacementMember[]> =
  new Map();

// The line above the event list takes this type from here: it is part of the
// startup bundle and must not pull the room operations in.
export type { SharingClientState } from "../data/sharingClient";
