import type {
  EventEditGuardPort,
  EventIdentityChange,
} from "../../../app/ports/EventEditGuardPort";
import type { ExternalEventSheetSourcePort } from "../../../app/ports/ExternalEventSheetSourcePort";
import type { ExternalItemChangePort } from "../../../app/ports/ExternalItemChangePort";
import type { ExternalMapLayoutPort } from "../../../app/ports/ExternalMapLayoutPort";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
import type { ShoppingItem } from "../../../types/item";
import { SharingError } from "../domain/errors";
import type { SharingAvailability } from "../domain/featureGate";
import {
  entrustedHolderUid,
  type HandoffDocument,
  type HandoffOffer,
  type HandoffStep,
} from "../domain/handoffs";
import type { PauseDocument } from "../domain/pauses";
import type {
  GiveBackOutcome,
  TakenOverAnswer,
  TakenOverAnswerOutcome,
  MemberRemaining,
  TakeoverOutcome,
  TakeoverPlacement,
  TakeoverRestore,
} from "../domain/takeovers";
import {
  sharedItemAdditionsBlockedReason,
  sharedItemChangeBlockedReason,
} from "../domain/itemChangeGuard";
import {
  editBlockedEventNames,
  linkedEventNames,
  ongoingRoomEventNames,
  roomLinkLimitsEdits,
} from "../domain/roomLink";
import { SharingServerError } from "../domain/serverErrors";
import {
  EMPTY_SYNC_STATE,
  roomHasEnded,
  type RoomSyncView,
  type MapOverwriteChoice,
  type RouteRestoreChoice,
  type RouteRestoreOutcome,
  type SharingSync,
  type SharingSyncState,
  type SyncAttentionChoice,
} from "../domain/syncState";
import { sharingAvailability } from "../sharingBuildConfig";
import type {
  NewRoomLink,
  ReplicaRecord,
  RoomLinkRecord,
  SharingRole,
  SharingRuntime,
  SharingRuntimeState,
} from "../types";

/** Shown wherever an edit of a shared event is refused in a follower tab. */
export const SHARED_EVENT_READ_ONLY_REASON =
  "このイベントは別のタブで共有中のため、このタブでは編集できません。";

/** Shown for an event whose room link another tab changed under this tab. */
export const SHARED_EVENT_RELOAD_REASON =
  "このイベントは別のタブで共有の結び付けが変わったため（名前の変更、削除など）、このタブでは編集できません。このタブを再読み込みしてください。";

/**
 * Shown when a backup is to be restored over an event whose room goes on
 * (2026-12-27, D1): the replaced content would be sent to every device of
 * the room, and what the others recorded and added would be lost.
 */
export const sharedEventReplaceBlockedReason = (eventName: string): string =>
  `「${eventName}」は共有中のため、同名で置換できません。置き換えた内容が共有の全員へ送られ、ほかの人の購入記録や追加したアイテムが失われるためです。別名で復元するか、共有を終了（参加している人は退出）してから置換してください。`;

/**
 * Shown when an event whose room goes on is to be deleted (second audit of
 * 2026-12-27, D1): the delete takes the event off this device only. The room
 * would stay open for the others, with what this device sent to it, and this
 * device could no longer end or leave it from the event.
 */
export const sharedEventDeleteBlockedReason = (
  eventName: string,
  role: SharingRole | null,
): string => {
  const head = `「${eventName}」は共有中のため、削除できません。`;
  if (role === "host")
    return `${head}削除しても、ルームは残り、ほかの参加者は共有中のままになるためです。共有の画面で「共有を終了する」を押してから、削除してください。`;
  if (role === "member")
    return `${head}削除しても、あなたの回る順番が、ほかの参加者の画面に残るためです。共有の画面で「退出する」を押してから、削除してください。`;
  return `${head}削除しても、共有はサーバーに残るためです。共有の画面で、共有を終了（参加している人は退出）してから、削除してください。`;
};

export type SharingBridgeStatus =
  /** The feature gate is closed; nothing of sharing runs. */
  | "off"
  /** The gate is open and the local runtime has not been asked for yet. */
  | "idle"
  | "starting"
  | "running"
  /** The runtime chunk could not be loaded. `start` may be called again. */
  | "failed";

export interface SharingBridgeState {
  status: SharingBridgeStatus;
  runtime: SharingRuntimeState | null;
  /** The events that are read-only in this tab. */
  blockedEvents: ReadonlySet<string>;
  /**
   * The read-only events whose room link another tab changed (a rename, a
   * delete) while this tab showed them. This tab still shows them under the
   * old name, so they stay read-only until the tab is reloaded.
   */
  staleEvents: ReadonlySet<string>;
}

export interface SharingRuntimeModule {
  startSharingRuntime(): SharingRuntime;
}

/**
 * How the sync session reaches the application: the items of an event, and
 * (for the sharing of maps and routes) its maps, halls and per-day settings.
 * Without the second half a room shares its items only. With the third a
 * host's devices keep where the sheet of the event is (SHR-DEV-004). With
 * the fourth a device takes the account's own route back from the room
 * (SHR-DEV-005).
 */
export type SharingApplicationPort = ExternalItemChangePort &
  Partial<ExternalMapLayoutPort> &
  Partial<ExternalEventSheetSourcePort> &
  Partial<ExternalRoutePort>;

/** The sync session's code, loaded when this tab follows a room. */
export interface SharingSyncModule {
  startSharingSync(
    runtime: SharingRuntime,
    application: SharingApplicationPort,
  ): SharingSync;
}

/**
 * The saved state the application reports after every save. The lists are
 * those of the application's items (`ShoppingItem`); the application's own
 * type for a saved snapshot does not say so.
 */
export interface AppliedSnapshot {
  eventLists: Readonly<Record<string, readonly unknown[]>>;
}

/**
 * The connection between the application and the sharing module. The
 * application reports committed renames and deletes here and asks which
 * events are read-only; it never reaches the sharing database itself.
 *
 * With the gate closed every method is a no-op and no sharing code beyond
 * this file is loaded.
 */
export interface SharingBridge {
  /** Starts the local runtime (database, room links, tab lock). */
  start(): void;
  getState(): SharingBridgeState;
  subscribe(listener: () => void): () => void;
  readonly editGuard: EventEditGuardPort;
  /** Registers the function that shows a refused edit to the user. */
  onEditBlocked(
    listener: (eventName: string, reason: string) => void,
  ): () => void;
  /** A rename or delete was saved in the application database. */
  notifyEventIdentityChange(change: EventIdentityChange): void;
  relinkRoom(roomId: string, eventName: string): Promise<void>;
  /** Removes the room link and everything stored for the room here. */
  removeRoom(roomId: string): Promise<void>;
  saveRoomLink(
    link: NewRoomLink,
    replicas?: readonly ReplicaRecord[],
  ): Promise<RoomLinkRecord>;
  putReplicas(records: readonly ReplicaRecord[]): Promise<void>;
  /**
   * The stored changes of a room that the server has not confirmed, as they
   * are in the sharing database (`summarizeOutbox` reads them). For the
   * screens that ask before a room is left, ended or taken off this device.
   */
  listOutbox(roomId: string): Promise<readonly unknown[]>;
  refresh(): Promise<void>;
  /**
   * Makes this tab the one in charge of sharing, when another tab is. The
   * other tab stops sending and receiving, as if it had been closed.
   */
  takeOverLock(): void;
  /**
   * Gives the sync session the way to bring received changes into an
   * event. Without it no room is followed. Returns the function that takes
   * it away again.
   */
  attachApplication(port: SharingApplicationPort): () => void;
  /**
   * The application saved a change. Returns at once: with no room followed
   * it does nothing, and otherwise the session looks at the items later.
   */
  notifySnapshotApplied(snapshot: AppliedSnapshot): void;
  /** The sync of the rooms this tab follows; empty while there is none. */
  getSyncState(): SharingSyncState;
  subscribeSync(listener: () => void): () => void;
  resolveAttention(
    roomId: string,
    itemId: string,
    choice: SyncAttentionChoice,
  ): void;
  dismissNotice(id: number): void;
  setNoticesMuted(muted: boolean): void;
  refreshRoom(roomId: string): Promise<void>;
  /**
   * The members of a room whose routes are followed from now on; an empty
   * list ends it. Remembered while the sync session is not loaded.
   */
  watchRoutes(roomId: string, memberUids: readonly string[]): void;
  /**
   * The user's choice whether the candidate list of a room's event hides the
   * items other members hold in their execute lists (SHR-DEC-034).
   */
  setHideOthers(roomId: string, hidden: boolean): void;
  /**
   * The user's "サーバーの回る順番を取り込む" (SHR-DEV-005). Without a sync
   * session nothing can be taken in.
   */
  restoreRoutes(roomId: string): Promise<RouteRestoreOutcome>;
  /** The user's answer for one day whose route differs on both sides. */
  answerRouteRestore(
    roomId: string,
    dayKey: string,
    choice: RouteRestoreChoice,
  ): Promise<void>;
  /**
   * The user's answer when the room and this device of the host hold other
   * maps, halls or per-day settings (protocol 5.8). Without a sync session
   * nothing is asked, and nothing is done.
   */
  answerMapOverwrite(roomId: string, choice: MapOverwriteChoice): void;
  /**
   * A new offer of a handoff, and a step on one (SHR-HAND-001 to 003). Made
   * only by the tab in charge while its room is connected: otherwise they
   * reject with the code `network`, and nothing is kept for later
   * (SHR-HAND-015).
   */
  proposeHandoff(roomId: string, offer: HandoffOffer): Promise<HandoffDocument>;
  answerHandoff(
    roomId: string,
    handoffId: string,
    step: HandoffStep,
  ): Promise<HandoffDocument>;
  /**
   * The day of this device's execute lists that holds the item, as an offer
   * to hand it over names it; null when none of the shared days does.
   */
  handoffDayOf(roomId: string, itemId: string): string | null;
  /** How the lists of the handoffs name an item (its circle and title). */
  handoffItemLabel(roomId: string, itemId: string): string;
  /**
   * Sets and takes off the pause mark of a member for a day (SHR-TAKE-001 to
   * 004). Like the steps of a handoff: only by the tab in charge while its
   * room is connected, otherwise they reject with the code `network`.
   */
  setPause(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): Promise<PauseDocument>;
  clearPause(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): Promise<PauseDocument | null>;
  /**
   * What is left of a member's execute list of a day (SHR-DEC-179); null
   * while it is not known. Taking items of a paused member over, and giving
   * them back (SHR-TAKE-007 to 012, 021): like the steps of a handoff, only
   * by the tab in charge while its room is connected.
   */
  remainingOf(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): MemberRemaining | null;
  takeOver(
    roomId: string,
    holderUid: string,
    dayKey: string,
    itemIds: readonly string[],
    placement?: TakeoverPlacement,
  ): Promise<TakeoverOutcome>;
  giveBackTakeovers(
    roomId: string,
    handoffIds: readonly string[],
    restore?: TakeoverRestore,
  ): Promise<GiveBackOutcome>;
  answerTakenOver(
    roomId: string,
    handoffIds: readonly string[],
    answer: TakenOverAnswer,
  ): Promise<TakenOverAnswerOutcome>;
  putBackTakeovers(
    roomId: string,
    handoffIds: readonly string[],
  ): Promise<boolean>;
  /**
   * Of `itemIds`, the item whose purchase record this account changed last;
   * null when it changed none of them (SHR-DEC-114).
   */
  lastPurchaseChangedItem(
    roomId: string,
    itemIds: readonly string[],
  ): string | null;
  /**
   * The window of the room's items held in trust is open, or was closed: a
   * change of a purchase state ends a trust only once it is closed
   * (SHR-DEC-118).
   */
  keepEntrusted(roomId: string, kept: boolean): void;
}

const NO_EVENTS: ReadonlySet<string> = new Set<string>();
const NO_ROLES: ReadonlyMap<string, SharingRole | null> = new Map();

export function createSharingBridge(
  availability: SharingAvailability,
  importRuntime: (() => Promise<SharingRuntimeModule>) | null,
  importSync: (() => Promise<SharingSyncModule>) | null = null,
): SharingBridge {
  const open = availability.enabled && importRuntime !== null;
  const listeners = new Set<() => void>();
  const syncListeners = new Set<() => void>();
  const blockListeners = new Set<(eventName: string, reason: string) => void>();
  // The events this tab follows a room for, with this device's role in it.
  let roles: ReadonlyMap<string, SharingRole | null> = NO_ROLES;
  // Those of them whose room is not over for this device: an edit of their
  // items is checked one by one (see `editGuard`). An event whose room is
  // over is edited as one that is not shared (`RoomLinkRecord.ended`).
  let checked: ReadonlySet<string> = NO_EVENTS;
  let application: SharingApplicationPort | null = null;
  // The members whose routes the user looks at, by room.
  const routeWatch = new Map<string, readonly string[]>();
  let started: SharingRuntime | null = null;
  let sync: SharingSync | null = null;
  let syncLoading = false;
  let releaseSync: (() => void) | null = null;
  const publishSync = (): void => {
    for (const listener of [...syncListeners]) listener();
  };
  // The rooms whose link is being told that the room is over, or is not.
  const settlingEnded = new Set<string>();
  /**
   * Keeps on the room links what the sync session knows about a room being
   * over for this device. A room that stopped for good is recorded as over;
   * one that is seen live is not over. While the session knows neither
   * (starting, no connection, signed out), the record stands, so the event
   * stays open to edits after a restart without a connection.
   */
  const settleEnded = (): void => {
    const target = started;
    if (!sync || !target) return;
    const { database, lock, links } = target.getState();
    if (database !== "ready" || lock.role !== "owner") return;
    for (const room of sync.getState().rooms) {
      const ended =
        room.phase === "live"
          ? false
          : room.phase === "stopped" && roomHasEnded(room.stopCode)
            ? true
            : null;
      if (ended === null || settlingEnded.has(room.roomId)) continue;
      const link = links.find((candidate) => candidate.roomId === room.roomId);
      if (!link || (link.ended === true) === ended) continue;
      settlingEnded.add(room.roomId);
      // A failure is tried again when the session next tells its state.
      const done = (): void => void settlingEnded.delete(room.roomId);
      void target.setRoomEnded(room.roomId, ended).then(done, done);
    }
  };
  // The items a member's device added through this tab (SHR-ADD-001). The
  // sync session learns of an add only after the save: until then the check
  // before saving takes the item as the account's own from here, so it can
  // be changed right after it was added. An ID is made once and never used
  // again, so one that stays here after its item is gone does no harm.
  const admitted = new Set<string>();
  const roomOf = (eventName: string): RoomSyncView | undefined =>
    sync?.getState().rooms.find((room) => room.eventName === eventName);
  /** Whether this device's account added the item (SHR-ADD-004). */
  const ownsItem = (eventName: string, itemId: string): boolean =>
    admitted.has(itemId) ||
    (roomOf(eventName)?.ownItemIds?.has(itemId) ?? false);
  /**
   * Whether this device's account holds the item for another member: it
   * received it in a handoff, or took it over, and has not dealt with it
   * (SHR-DEC-262, 267).
   */
  const holdsItem = (eventName: string, itemId: string): boolean =>
    entrustedHolderUid(roomOf(eventName)?.handoffs, itemId) !== null;
  const endSync = (): void => {
    releaseSync?.();
    releaseSync = null;
    sync?.stop();
    sync = null;
    publishSync();
  };
  /** Loads the sync session once this tab has a room to follow. */
  const ensureSync = (): void => {
    if (sync || syncLoading || !importSync || !started || !application) return;
    if (!roles.size) return;
    const runtimeAtStart = started;
    const applicationAtStart = application;
    syncLoading = true;
    void importSync().then(
      (module) => {
        syncLoading = false;
        if (started !== runtimeAtStart || application !== applicationAtStart) {
          ensureSync();
          return;
        }
        sync = module.startSharingSync(runtimeAtStart, applicationAtStart);
        for (const [roomId, memberUids] of routeWatch)
          sync.watchRoutes(roomId, memberUids);
        releaseSync = sync.subscribe(() => {
          settleEnded();
          publishSync();
        });
        settleEnded();
        publishSync();
      },
      () => {
        // The chunk could not be loaded (offline, an update in progress):
        // asked for again at the next change of the room links.
        syncLoading = false;
      },
    );
  };
  let state: SharingBridgeState = {
    status: open ? "idle" : "off",
    runtime: null,
    blockedEvents: NO_EVENTS,
    staleEvents: NO_EVENTS,
  };
  let runtime: Promise<SharingRuntime> | null = null;
  // Every name this tab has made read-only as a follower, and those of them
  // that have since left the room links. Both live as long as the tab: this
  // tab does not reload its events when another tab renames or deletes one.
  const followed = new Set<string>();
  const stale = new Set<string>();
  // The events a room follows that is not over for this device, whichever
  // tab is in charge. Kept as last read while the links cannot be read.
  let ongoing: ReadonlySet<string> = NO_EVENTS;
  // This device's role in the rooms of those events, read with them.
  let ongoingRoles: ReadonlyMap<string, SharingRole | null> = NO_ROLES;

  const set = (next: SharingBridgeState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const adopt = (runtimeState: SharingRuntimeState): void => {
    const blockedNow = editBlockedEventNames(
      runtimeState.links,
      runtimeState.lock,
    );
    for (const name of blockedNow) followed.add(name);
    const linksKnown = runtimeState.database === "ready";
    if (linksKnown) {
      const linked = linkedEventNames(runtimeState.links);
      for (const name of followed) if (!linked.has(name)) stale.add(name);
      ongoing = ongoingRoomEventNames(runtimeState.links);
      ongoingRoles = new Map(
        runtimeState.links
          .filter(roomLinkLimitsEdits)
          .map((link) => [link.eventName, link.role]),
      );
    }
    let blockedEvents: ReadonlySet<string>;
    // The tab in charge edits the shared events; only what it still shows
    // under a name that is no longer linked stays read-only.
    if (runtimeState.lock.role === "owner") blockedEvents = new Set(stale);
    else if (linksKnown) blockedEvents = new Set([...blockedNow, ...stale]);
    // The links cannot be read: nothing that was read-only is released.
    else blockedEvents = new Set(followed);
    const followedRooms = new Map<string, SharingRole | null>();
    const limited = new Set<string>();
    if (linksKnown && runtimeState.lock.role === "owner")
      for (const link of runtimeState.links)
        if (link.state === "linked") {
          followedRooms.set(link.eventName, link.role);
          if (roomLinkLimitsEdits(link)) limited.add(link.eventName);
        }
    roles = followedRooms.size ? followedRooms : NO_ROLES;
    checked = limited.size ? limited : NO_EVENTS;
    // Without a room this tab follows as a member there is nothing to keep.
    if (![...followedRooms.values()].includes("member")) admitted.clear();
    ensureSync();
    set({
      status: "running",
      runtime: runtimeState,
      blockedEvents,
      staleEvents: new Set(stale),
    });
  };
  const apply = (target: SharingRuntime, change: EventIdentityChange): void => {
    // A failure leaves the link naming the old event. The next resolution
    // finds no such event and offers to relink by item ID (SHR-ID-007).
    void target.applyEventIdentityChange(change).catch(() => {});
  };
  /** No session to make a step of a handoff with: nothing was sent. */
  const noSession = (): Promise<never> => {
    const error = new SharingServerError("network");
    error.notApplied = true;
    return Promise.reject(error);
  };
  const running = (): Promise<SharingRuntime> =>
    runtime ??
    Promise.reject(
      new SharingError("sharing-disabled", "共有機能は無効です。"),
    );

  return {
    start() {
      if (!open || runtime) return;
      set({ ...state, status: "starting" });
      const loading = importRuntime().then((module) => {
        const target = module.startSharingRuntime();
        started = target;
        target.subscribe(adopt);
        adopt(target.getState());
        return target;
      });
      runtime = loading;
      loading.catch(() => {
        if (runtime !== loading) return;
        runtime = null;
        set({
          status: "failed",
          runtime: null,
          blockedEvents: NO_EVENTS,
          staleEvents: NO_EVENTS,
        });
      });
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    editGuard: {
      blockedEventNames: () => state.blockedEvents,
      blockedReason: (eventName) =>
        state.staleEvents.has(eventName)
          ? SHARED_EVENT_RELOAD_REASON
          : SHARED_EVENT_READ_ONLY_REASON,
      onEditBlocked(eventName, reason) {
        for (const listener of [...blockListeners]) listener(eventName, reason);
      },
      checkedEventNames: () => checked,
      itemChangeBlockedReason(eventName, previous, next) {
        if (!checked.has(eventName)) return null;
        const role = roles.get(eventName) ?? null;
        return sharedItemChangeBlockedReason(
          role,
          previous,
          next,
          role === "member" &&
            previous !== null &&
            ownsItem(eventName, previous.id),
          role === "member" &&
            previous !== null &&
            holdsItem(eventName, previous.id),
        );
      },
      itemAdditionsBlockedReason(eventName, added) {
        if (!checked.has(eventName)) return null;
        const role = roles.get(eventName) ?? null;
        const one = role === "member" && added.length === 1 ? added[0] : null;
        // A member's one new item of a save is put to the sync session: it
        // takes the item as this account's add, to be sent by itself, or
        // says why the room cannot take it now (SHR-DEC-067). Whatever is
        // not put to it here (several new items of one save, a save that
        // goes round this check) is never sent from a member's device.
        const reason = sharedItemAdditionsBlockedReason(
          role,
          added.length,
          one ? sync?.admitMemberAdd(eventName, one.id) : undefined,
        );
        if (reason === null && one) admitted.add(one.id);
        return reason;
      },
      eventReplaceBlockedReason: (eventName) =>
        ongoing.has(eventName)
          ? sharedEventReplaceBlockedReason(eventName)
          : null,
      eventDeleteBlockedReason: (eventName) =>
        ongoing.has(eventName)
          ? sharedEventDeleteBlockedReason(
              eventName,
              ongoingRoles.get(eventName) ?? null,
            )
          : null,
    },
    onEditBlocked(listener) {
      blockListeners.add(listener);
      return () => blockListeners.delete(listener);
    },
    notifyEventIdentityChange(change) {
      // This tab made the change itself, so it no longer shows the event
      // under the old name. (It can only have done so as the tab in charge:
      // a read-only event is neither renamed nor deleted.)
      followed.delete(
        change.kind === "rename" ? change.previousName : change.name,
      );
      // Changes saved while the runtime is still loading wait for it, in
      // order. With no runtime the link is repaired by item ID later.
      if (!runtime) return;
      void runtime.then(
        (target) => apply(target, change),
        () => {},
      );
    },
    relinkRoom: (roomId, eventName) =>
      running().then((target) => target.relinkRoom(roomId, eventName)),
    removeRoom: (roomId) =>
      running().then((target) => target.removeRoom(roomId)),
    saveRoomLink: (link, replicas) =>
      running().then((target) => target.saveRoomLink(link, replicas)),
    putReplicas: (records) =>
      running().then((target) => target.putReplicas(records)),
    listOutbox: (roomId) =>
      running().then((target) => target.listOutbox(roomId)),
    refresh: () => running().then((target) => target.refresh()),
    takeOverLock() {
      void runtime?.then(
        (target) => target.takeOverLock(),
        () => {},
      );
    },
    attachApplication(port) {
      if (!open) return () => {};
      application = port;
      ensureSync();
      return () => {
        if (application !== port) return;
        application = null;
        endSync();
      };
    },
    notifySnapshotApplied(snapshot) {
      sync?.notifyCommitted(
        snapshot.eventLists as Readonly<
          Record<string, readonly ShoppingItem[]>
        >,
      );
    },
    getSyncState: () => sync?.getState() ?? EMPTY_SYNC_STATE,
    subscribeSync(listener) {
      syncListeners.add(listener);
      return () => syncListeners.delete(listener);
    },
    resolveAttention(roomId, itemId, choice) {
      sync?.resolveAttention(roomId, itemId, choice);
    },
    dismissNotice(id) {
      sync?.dismissNotice(id);
    },
    setNoticesMuted(muted) {
      sync?.setNoticesMuted(muted);
    },
    refreshRoom: (roomId) => sync?.refresh(roomId) ?? Promise.resolve(),
    watchRoutes(roomId, memberUids) {
      if (!open) return;
      if (memberUids.length) routeWatch.set(roomId, [...memberUids]);
      else routeWatch.delete(roomId);
      sync?.watchRoutes(roomId, memberUids);
    },
    setHideOthers(roomId, hidden) {
      sync?.setHideOthers(roomId, hidden);
    },
    restoreRoutes: (roomId) =>
      sync?.restoreRoutes(roomId) ?? Promise.resolve("unavailable"),
    answerRouteRestore: (roomId, dayKey, choice) =>
      sync?.answerRouteRestore(roomId, dayKey, choice) ?? Promise.resolve(),
    answerMapOverwrite: (roomId, choice) => {
      sync?.answerMapOverwrite(roomId, choice);
    },
    proposeHandoff: (roomId, offer) =>
      sync?.proposeHandoff(roomId, offer) ?? noSession(),
    answerHandoff: (roomId, handoffId, step) =>
      sync?.answerHandoff(roomId, handoffId, step) ?? noSession(),
    handoffDayOf: (roomId, itemId) =>
      sync?.handoffDayOf(roomId, itemId) ?? null,
    handoffItemLabel: (roomId, itemId) =>
      sync?.handoffItemLabel(roomId, itemId) ?? "",
    setPause: (roomId, memberUid, dayKey) =>
      sync?.setPause(roomId, memberUid, dayKey) ?? noSession(),
    clearPause: (roomId, memberUid, dayKey) =>
      sync?.clearPause(roomId, memberUid, dayKey) ?? noSession(),
    remainingOf: (roomId, memberUid, dayKey) =>
      sync?.remainingOf(roomId, memberUid, dayKey) ?? null,
    takeOver: (roomId, holderUid, dayKey, itemIds, placement) =>
      sync?.takeOver(roomId, holderUid, dayKey, itemIds, placement) ??
      noSession(),
    giveBackTakeovers: (roomId, handoffIds, restore) =>
      sync?.giveBackTakeovers(roomId, handoffIds, restore) ?? noSession(),
    answerTakenOver: (roomId, handoffIds, answer) =>
      sync?.answerTakenOver(roomId, handoffIds, answer) ?? noSession(),
    putBackTakeovers: (roomId, handoffIds) =>
      sync?.putBackTakeovers(roomId, handoffIds) ?? noSession(),
    lastPurchaseChangedItem: (roomId, itemIds) =>
      sync?.lastPurchaseChangedItem(roomId, itemIds) ?? null,
    keepEntrusted: (roomId, kept) => sync?.keepEntrusted(roomId, kept),
  };
}

// The flag is tested here as a build constant, so a build with sharing off
// contains neither these imports nor their chunks.
const importSharingRuntime =
  import.meta.env.VITE_SHARING_ENABLED === "true"
    ? (): Promise<SharingRuntimeModule> => import("../data/sharingRuntime")
    : null;
const importSharingSync =
  import.meta.env.VITE_SHARING_ENABLED === "true"
    ? (): Promise<SharingSyncModule> => import("../data/sharingSyncStart")
    : null;

export const sharingBridge = createSharingBridge(
  sharingAvailability,
  importSharingRuntime,
  importSharingSync,
);
