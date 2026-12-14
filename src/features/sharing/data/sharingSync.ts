/**
 * The sync session of the tab in charge (design chapter 10): for every room
 * linked to a local event it follows the server, sends the changes of this
 * device and brings the changes of the other members into the local event.
 *
 * Three states are kept apart for each item:
 *
 * - `server`: the newest state the server confirmed (the listener, the
 *   answer of a write, a full read). Never changed by anything else.
 * - `view`: the server-confirmed state the local event was last in line
 *   with, and its `rowVersion`. A change of this device is the difference
 *   between `view` and the local item, and it is sent with that version, so
 *   a change made on top of an older state is never applied blindly. This
 *   is what the sharing database stores.
 * - `inflight` and `queued`: the changes of this device the server has not
 *   answered. While there is one, a received change of that item waits.
 *
 * This file does not name the SDK. It is loaded when this tab is in charge
 * of a linked room and an account is signed in.
 */
import type {
  ExternalItemChangePort,
  ExternalItemChanges,
} from "../../../app/ports/ExternalItemChangePort";
import type { ShoppingItem } from "../../../types/item";
import {
  ROOM_SETTINGS,
  SHARING_PROTOCOL_VERSION,
  type MemberDocument,
  type RoomDocument,
} from "../domain/roomDocuments";
import { resolveRoomLink, type RoomLinkStopCause } from "../domain/roomLink";
import {
  isSharingServerError,
  type SharingServerErrorCode,
} from "../domain/serverErrors";
import { SHARING_LIMITS } from "../domain/shareability";
import {
  compareServerTime,
  isServerTime,
  parseSharedItemFields,
  sharedItemFieldsEqual,
  toLocalItem,
  toSharedItemFields,
  type ServerItemRecord,
  type ServerTime,
  type SharedItemFields,
} from "../domain/sharedItem";
import {
  applyItemChange,
  diffItemChanges,
  isValidSharedItem,
  purchaseFieldsOf,
  touchedItemChanges,
  type ItemFieldChange,
  type ItemOperation,
  type ItemOperationChange,
} from "../domain/syncOperations";
import {
  PURCHASE_STATUS_LABELS,
  type PurchaseMark,
  type RoomSyncPhase,
  type RoomSyncView,
  type SharingSync,
  type SharingSyncState,
  type SyncAttention,
  type SyncAttentionKind,
  type SyncNotice,
} from "../domain/syncState";
import {
  SHARING_RECORD_SCHEMA_VERSION,
  type ReplicaRecord,
  type RoomLinkRecord,
  type SharingRole,
  type SharingRuntime,
} from "../types";
import type { SharingClientSession } from "./sharingClient";
import {
  createMapRouteSession,
  type MapRouteDependencies,
  type MapRouteSession,
} from "./sharingMapRouteSync";
import type { ItemOperationResult, SharingServerApi } from "./sharingServerApi";

export const MEMBER_CONTENT_NOTICE =
  "共有中のイベントでは、品目の内容の変更・追加・削除は、共有を作成した人だけができます。この端末の変更を元へ戻しました。";
export const UNSHAREABLE_NOTICE =
  "共有できる範囲（文字数、数量、金額、件数）を超える変更があるため、送っていません。「要確認」で内容を確かめてください。";

const HEARTBEAT_MS = 2 * 60_000;
const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const QUOTA_RETRY_MS = 10 * 60_000;
const NOTICE_LIMIT = 20;

export interface SharingSyncDependencies {
  runtime: Pick<
    SharingRuntime,
    | "getState"
    | "subscribe"
    | "listReplicas"
    | "storeReplicas"
    | "readDeviceSettings"
    | "storeDeviceSettings"
  >;
  /** The signed-in account and the server; null while signed out. */
  session(): SharingClientSession | null;
  subscribeSession(listener: () => void): () => void;
  application: ExternalItemChangePort;
  /**
   * What the sharing of maps, halls, per-day settings and routes needs.
   * Without it a room shares its items only.
   */
  shared?: Omit<MapRouteDependencies, "newId">;
  now?(): number;
  newId?(): string;
  /** Runs `work` after `ms`; returns the function that cancels it. */
  schedule?(work: () => void, ms: number): () => void;
  /** Whether the app is in front; the heartbeat runs only then. */
  visible?(): boolean;
}

export type { SharingSync };

type ItemState = SharedItemFields | null;

interface ItemSync {
  itemId: string;
  server: ServerItemRecord | null;
  view: { fields: ItemState; version: number };
  /** What the sharing database holds for the item. */
  storedVersion: number | null;
  storedTime: boolean;
  /** Sent, and the answer is not known yet. A retry sends it unchanged. */
  inflight: ItemOperation | null;
  queued: ItemOperation[];
  /** Waiting for the user's answer; nothing is sent or applied meanwhile. */
  held: boolean;
  /** A change of this device that must be undone in the local event. */
  revert: boolean;
  /** What a request in progress is writing into the local event. */
  applying: { fields: ItemState; version: number } | null;
}

interface Room {
  roomId: string;
  eventName: string;
  /** The room link this session was started from. */
  link: RoomLinkRecord;
  uid: string;
  role: SharingRole;
  server: SharingServerApi;
  alive: boolean;
  phase: RoomSyncPhase;
  stopCode: SharingServerErrorCode | null;
  /**
   * Set while the room is stopped because the event is not the one the room
   * was shared from. Such a room is not connected again as it is: when the
   * event fits again, the session of the room starts anew.
   */
  linkStop: RoomLinkStopCause | null;
  /** The first comparison with the server and with the local event is done. */
  ready: boolean;
  items: Map<string, ItemSync>;
  /** Items with a change to send. */
  active: Set<string>;
  attention: Map<string, SyncAttention>;
  members: readonly MemberDocument[];
  membersKnown: boolean;
  lastList: readonly ShoppingItem[] | null;
  lastSeen: Map<string, ShoppingItem>;
  needsApply: Set<string>;
  reapply: Map<string, ItemState>;
  toStore: Map<string, ReplicaRecord>;
  detach: Array<() => void>;
  timers: Set<() => void>;
  sending: boolean;
  /** One operation per request, to find the one the server refuses. */
  solo: boolean;
  denials: number;
  sendDelay: number;
  connectDelay: number;
  /** False while a listener reported that it lost the server. */
  listening: boolean;
  applyRunning: boolean;
  applyAgain: boolean;
  applyDelay: number;
  scanScheduled: boolean;
  pumpScheduled: boolean;
  storeScheduled: boolean;
  burst: { sent: number; synced: number; rejected: number };
  marks: ReadonlyMap<string, PurchaseMark>;
  marksDirty: boolean;
  lastConfirmedAt: number | null;
  /** The maps and routes of the room; null where they are not shared. */
  shared: MapRouteSession | null;
}

const sameState = (a: ItemState, b: ItemState): boolean =>
  a === null || b === null ? a === b : sharedItemFieldsEqual(a, b);
const localState = (item: ShoppingItem | null | undefined): ItemState =>
  item ? toSharedItemFields(item) : null;
const serverState = (sync: ItemSync): ItemState =>
  sync.server && !sync.server.deleted ? sync.server.fields : null;
const labelOf = (fields: ItemState): string =>
  fields
    ? [fields.circle, fields.title].filter((part) => part !== "").join(" / ") ||
      `${fields.block}-${fields.number}`
    : "（品目）";
/** The change an operation carries, without what belongs to one request. */
const changeOf = (operation: ItemOperation): ItemOperationChange =>
  operation.kind === "delete"
    ? { kind: "delete" }
    : operation.kind === "create"
      ? { kind: "create", fields: operation.fields }
      : operation.kind === "content"
        ? { kind: "content", fields: operation.fields }
        : { kind: "purchase", fields: operation.fields };
const codeOf = (error: unknown): SharingServerErrorCode =>
  isSharingServerError(error) ? error.code : "network";

/** Why a room cannot be followed, from its document; null when it can. */
export function roomStopCode(
  room: RoomDocument | null,
  uid: string,
  now: number,
): SharingServerErrorCode | null {
  if (!room) return "room_not_found";
  if (!room.memberUids.includes(uid)) return "member_inactive";
  if (room.protocolVersion !== SHARING_PROTOCOL_VERSION)
    return "protocol_mismatch";
  if (room.status === "closed") return "room_closed";
  if (room.expiresAt <= now) return "room_expired";
  if (room.status === "initializing") return "room_initializing";
  return null;
}

export function createSharingSync(
  dependencies: SharingSyncDependencies,
): SharingSync {
  const { runtime, application } = dependencies;
  const now = dependencies.now ?? Date.now;
  const newId = dependencies.newId ?? (() => crypto.randomUUID());
  const schedule =
    dependencies.schedule ??
    ((work: () => void, ms: number) => {
      const timer = setTimeout(work, ms);
      return () => clearTimeout(timer);
    });
  const visible =
    dependencies.visible ??
    (() =>
      typeof document === "undefined" ||
      document.visibilityState === "visible");

  const rooms = new Map<string, Room>();
  /** The members whose routes the user looks at, by room. */
  const routeWatch = new Map<string, readonly string[]>();
  const listeners = new Set<() => void>();
  let notices: SyncNotice[] = [];
  let noticeSequence = 0;
  let noticesMuted = false;
  /** The user set it in this tab; the stored setting no longer applies. */
  let mutedChosenHere = false;
  let state: SharingSyncState = { rooms: [], notices, noticesMuted };
  let stopped = false;
  let publishQueued = false;

  // ── publishing ────────────────────────────────────────────────────────
  const buildMarks = (room: Room): ReadonlyMap<string, PurchaseMark> => {
    const members = new Map(room.members.map((member) => [member.uid, member]));
    const marks = new Map<string, PurchaseMark>();
    for (const sync of room.items.values()) {
      const record = sync.server;
      if (!record || record.deleted || !record.purchaseUpdatedByUid) continue;
      if (record.fields.purchaseStatus === "None") continue;
      const member = members.get(record.purchaseUpdatedByUid);
      if (!member) continue;
      const previous = room.marks.get(sync.itemId);
      const self = member.uid === room.uid;
      // The same object while nothing changed: a row reads it by identity.
      marks.set(
        sync.itemId,
        previous &&
          previous.uid === member.uid &&
          previous.nickname === member.nickname &&
          previous.color === member.color
          ? previous
          : {
              uid: member.uid,
              nickname: member.nickname,
              color: member.color,
              self,
            },
      );
    }
    return marks;
  };
  const viewOf = (room: Room): RoomSyncView => {
    if (room.marksDirty) {
      room.marks = buildMarks(room);
      room.marksDirty = false;
    }
    let pendingCount = 0;
    for (const itemId of room.active) {
      const sync = room.items.get(itemId);
      if (sync) pendingCount += sync.queued.length + (sync.inflight ? 1 : 0);
    }
    return {
      roomId: room.roomId,
      eventName: room.eventName,
      role: room.role,
      uid: room.uid,
      phase: room.phase,
      stopCode: room.stopCode,
      linkStop: room.linkStop,
      pendingCount,
      attention: [...room.attention.values()],
      members: room.members,
      marks: room.marks,
      lastConfirmedAt: room.lastConfirmedAt,
      ...(room.shared
        ? { maps: room.shared.maps(), routes: room.shared.routes() }
        : {}),
    };
  };
  const publish = (): void => {
    if (publishQueued || stopped) return;
    publishQueued = true;
    queueMicrotask(() => {
      publishQueued = false;
      if (stopped) return;
      state = {
        rooms: [...rooms.values()].map(viewOf),
        notices,
        noticesMuted,
      };
      for (const listener of [...listeners]) listener();
    });
  };
  const notify = (text: string, tone: SyncNotice["tone"]): void => {
    if (noticesMuted && tone === "info") return;
    if (notices.some((entry) => entry.text === text)) return;
    notices = [
      ...notices.slice(-(NOTICE_LIMIT - 1)),
      { id: ++noticeSequence, text, tone },
    ];
    publish();
  };
  const muteNotices = (muted: boolean): void => {
    noticesMuted = muted;
    if (muted) notices = notices.filter((notice) => notice.tone !== "info");
    publish();
  };
  const setPhase = (room: Room, phase: RoomSyncPhase): void => {
    if (room.phase === phase) return;
    room.phase = phase;
    publish();
    // The maps and routes that waited for the server are handled now.
    if (phase === "live" && room.ready) room.shared?.resume();
  };
  const later = (room: Room, work: () => void, ms: number): void => {
    const cancel = schedule(() => {
      room.timers.delete(cancel);
      if (room.alive) work();
    }, ms);
    room.timers.add(cancel);
  };

  // ── the sharing database ──────────────────────────────────────────────
  const flushStore = (room: Room): void => {
    room.storeScheduled = false;
    if (!room.toStore.size) return;
    const records = [...room.toStore.values()];
    room.toStore.clear();
    // A record that could not be stored is stored at the item's next change;
    // until then a restart treats the item as not yet compared.
    void runtime.storeReplicas(records).catch(() => {
      for (const record of records) {
        const sync = room.items.get(record.itemId);
        if (sync) sync.storedVersion = null;
      }
    });
  };
  const store = (room: Room, sync: ItemSync): void => {
    const record = sync.server;
    if (!record || record.rowVersion !== sync.view.version) return;
    const timed = record.updatedAt !== null;
    if (sync.storedVersion === record.rowVersion && (sync.storedTime || !timed))
      return;
    sync.storedVersion = record.rowVersion;
    sync.storedTime = timed;
    room.toStore.set(sync.itemId, {
      schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
      roomId: room.roomId,
      itemId: sync.itemId,
      rowVersion: record.rowVersion,
      item: record.fields,
      deleted: record.deleted,
      updatedAt: record.updatedAt,
      purchaseUpdatedByUid: record.purchaseUpdatedByUid,
      purchaseUpdatedAt: record.purchaseUpdatedAt,
    });
    if (room.storeScheduled) return;
    room.storeScheduled = true;
    later(room, () => flushStore(room), 0);
  };

  // ── one item ──────────────────────────────────────────────────────────
  const itemOf = (room: Room, itemId: string): ItemSync => {
    let sync = room.items.get(itemId);
    if (!sync) {
      sync = {
        itemId,
        server: null,
        view: { fields: null, version: 0 },
        storedVersion: null,
        storedTime: false,
        inflight: null,
        queued: [],
        held: false,
        revert: false,
        applying: null,
      };
      room.items.set(itemId, sync);
    }
    return sync;
  };
  const dropQueued = (room: Room, sync: ItemSync): void => {
    sync.queued = [];
    if (!sync.inflight) room.active.delete(sync.itemId);
  };
  const liveItemCount = (room: Room): number => {
    let count = 0;
    for (const sync of room.items.values())
      if (serverState(sync) || sync.inflight?.kind === "create") count += 1;
    return count;
  };
  const attend = (
    room: Room,
    sync: ItemSync,
    kind: SyncAttentionKind,
    device: ItemState,
    changes: readonly ItemFieldChange[],
  ): void => {
    const sendable =
      room.role === "host"
        ? changes
        : changes.filter((change) => change.kind === "purchase");
    room.attention.set(sync.itemId, {
      roomId: room.roomId,
      itemId: sync.itemId,
      kind,
      label: labelOf(device ?? serverState(sync) ?? sync.view.fields),
      device,
      server: serverState(sync),
      serverChangedByUid: sync.server?.purchaseUpdatedByUid ?? null,
      changes: sendable,
      canReapply:
        (kind === "conflict" || kind === "held") && sendable.length > 0,
    });
  };
  /** Nothing is sent for the item until the user has answered. */
  const hold = (
    room: Room,
    sync: ItemSync,
    kind: SyncAttentionKind,
    device: ItemState,
    changes: readonly ItemFieldChange[],
  ): void => {
    sync.held = true;
    dropQueued(room, sync);
    attend(room, sync, kind, device, changes);
  };
  const applyChanges = (
    fields: ItemState,
    changes: readonly ItemFieldChange[],
  ): ItemState =>
    changes.reduce<ItemState>(
      (state, change) => applyItemChange(state, change),
      fields,
    );
  /**
   * A change from before this session, as the fields in which the local item
   * differs from `view`: the state in which the item last agreed with the
   * server (the stored record). Without that state, or when those fields do
   * not fit what the server holds now, the whole difference from the server.
   */
  const heldChanges = (sync: ItemSync, local: ItemState): ItemFieldChange[] =>
    touchedItemChanges(sync.view.fields, local, serverState(sync)) ??
    diffItemChanges(serverState(sync), local);
  const scheduleApply = (room: Room): void => {
    if (room.applyRunning) {
      room.applyAgain = true;
      return;
    }
    room.applyRunning = true;
    later(room, () => void runApply(room), 0);
  };
  const schedulePump = (room: Room): void => {
    if (room.pumpScheduled) return;
    room.pumpScheduled = true;
    later(
      room,
      () => {
        room.pumpScheduled = false;
        void pump(room);
      },
      0,
    );
  };

  /**
   * Brings the local item in line with the server when this device has no
   * change of its own for it, and records that they agree when they do.
   */
  const reconcile = (room: Room, sync: ItemSync, local: ItemState): void => {
    if (sync.inflight || sync.queued.length || sync.held) return;
    const server = serverState(sync);
    if (!sync.revert && sameState(local, server)) {
      room.needsApply.delete(sync.itemId);
      sync.applying = null;
      sync.view = { fields: server, version: sync.server?.rowVersion ?? 0 };
      store(room, sync);
      return;
    }
    // A difference from `view` is a change of this device the next look at
    // the saved items turns into an operation; it is not overwritten here.
    if (!sync.revert && !sameState(local, sync.view.fields)) return;
    room.needsApply.add(sync.itemId);
    scheduleApply(room);
  };

  /** A change of this device, found in the saved items: what to send. */
  const generate = (
    room: Room,
    sync: ItemSync,
    base: ItemState,
    local: ItemState,
  ): void => {
    let changes = diffItemChanges(base, local);
    if (room.role !== "host") {
      const purchases = changes.filter((change) => change.kind === "purchase");
      if (purchases.length !== changes.length) {
        // Only the host changes the content: this part is undone here.
        const kept =
          base &&
          local &&
          isValidSharedItem({ ...base, ...purchaseFieldsOf(local) });
        changes = kept ? purchases : [];
        sync.revert = true;
        room.needsApply.add(sync.itemId);
        scheduleApply(room);
        notify(MEMBER_CONTENT_NOTICE, "warning");
      }
    } else if (
      (local !== null && !isValidSharedItem(local)) ||
      (base === null &&
        local !== null &&
        !sync.inflight &&
        liveItemCount(room) >= SHARING_LIMITS.roomItemCount)
    ) {
      hold(room, sync, "unshareable", local, []);
      notify(UNSHAREABLE_NOTICE, "warning");
      return;
    }
    sync.queued = changes.map((change) => ({
      ...change,
      operationId: newId(),
      itemId: sync.itemId,
      // Set when the operation is sent: the version `view` has then.
      expectedVersion: 0,
    }));
    if (sync.queued.length) {
      room.active.add(sync.itemId);
      schedulePump(room);
    } else if (!sync.inflight) room.active.delete(sync.itemId);
  };

  /** Looks at one saved item (null: the event has no such item). */
  const evaluate = (
    room: Room,
    itemId: string,
    item: ShoppingItem | null,
    startup: boolean,
  ): void => {
    if (!item && !room.items.has(itemId)) return;
    const sync = itemOf(room, itemId);
    const local = localState(item);
    if (sync.applying && sameState(local, sync.applying.fields)) {
      // The request of this session has landed.
      sync.view = sync.applying;
      sync.applying = null;
    }
    if (sync.held) {
      const attention = room.attention.get(itemId);
      if (sameState(local, serverState(sync))) {
        sync.held = false;
        room.attention.delete(itemId);
        reconcile(room, sync, local);
        return;
      }
      if (
        attention?.kind === "unshareable" &&
        (local === null || isValidSharedItem(local))
      ) {
        // The user corrected the value: it is looked at like a new change.
        sync.held = false;
        room.attention.delete(itemId);
      } else {
        if (attention?.kind === "held")
          attend(room, sync, "held", local, heldChanges(sync, local));
        else if (attention)
          room.attention.set(itemId, {
            ...attention,
            device: local,
            label: labelOf(local ?? attention.server),
          });
        return;
      }
    }
    const base = sync.inflight
      ? applyItemChange(sync.view.fields, sync.inflight)
      : sync.view.fields;
    if (sameState(local, base)) {
      dropQueued(room, sync);
      sync.revert = false;
      reconcile(room, sync, local);
      return;
    }
    if (startup) {
      // The server already holds what this device holds: nothing to send.
      if (sameState(local, serverState(sync))) reconcile(room, sync, local);
      else {
        const changes = heldChanges(sync, local);
        if (
          sameState(applyChanges(serverState(sync), changes), serverState(sync))
        ) {
          // What this device changed is what the server holds as well (the
          // change arrived, and its answer was lost): the rest of the item
          // follows the server like an item this device did not change.
          sync.view = { fields: local, version: sync.view.version };
          reconcile(room, sync, local);
        }
        // A change from before this session: the operation that carried it
        // is gone, so it is sent only after the user has seen both values.
        else hold(room, sync, "held", local, changes);
      }
      return;
    }
    generate(room, sync, base, local);
  };

  // ── the event the room is linked to ───────────────────────────────────
  /**
   * Why the saved event cannot be the one the room was shared from; null
   * when it can (design 5.1, the rule of `resolveRoomLink`). The room's
   * items are those the server confirmed to this device, deleted ones
   * included, and the items this session itself is adding to the room.
   */
  const linkStopOf = (
    room: Room,
    list: readonly ShoppingItem[] | null,
  ): RoomLinkStopCause | null => {
    const known: string[] = [];
    let confirmed = false;
    for (const sync of room.items.values())
      if (sync.server) {
        confirmed = true;
        known.push(sync.itemId);
      } else if (
        sync.inflight?.kind === "create" ||
        sync.queued.some((operation) => operation.kind === "create")
      )
        known.push(sync.itemId);
    const resolution = resolveRoomLink(
      room.link,
      // A room the server holds no item of fits any event.
      confirmed ? known : [],
      list ? { [room.eventName]: list.map((item) => item.id) } : {},
      [room.link],
    );
    return resolution.status === "stopped" ? resolution.cause : null;
  };
  /**
   * Checks the saved event against the room's items. When they do not fit,
   * sending and receiving stop here, before anything of that event is
   * compared with the room, and false is returned.
   */
  const linkHolds = (
    room: Room,
    list: readonly ShoppingItem[] | null,
  ): boolean => {
    const cause = linkStopOf(room, list);
    if (cause === null) {
      room.linkStop = null;
      return true;
    }
    room.linkStop = cause;
    room.lastList = list;
    // The open questions compare the room with an event that is not its own.
    room.attention.clear();
    stopRoom(room, null);
    return false;
  };

  /** Looks at the saved items of the room's event. */
  const scan = (room: Room, startup = false): boolean => {
    room.scanScheduled = false;
    if (room.linkStop) return false;
    const list = application.readItems(room.eventName);
    if (!list) {
      // At the start, a room whose event is not here stops. Later the room
      // link follows a rename or a delete, and this session follows the link.
      if (startup) linkHolds(room, null);
      return false;
    }
    if (list === room.lastList && !startup) return true;
    // An event that was replaced as a whole (a restored backup, for example)
    // is not compared with the room: its differences would be sent as
    // changes of this device.
    if (!linkHolds(room, list)) return false;
    const seen = new Map<string, ShoppingItem>();
    for (const item of list) {
      seen.set(item.id, item);
      if (startup || room.lastSeen.get(item.id) !== item)
        evaluate(room, item.id, item, startup);
    }
    for (const itemId of startup ? room.items.keys() : room.lastSeen.keys())
      if (!seen.has(itemId)) evaluate(room, itemId, null, startup);
    room.lastSeen = seen;
    room.lastList = list;
    publish();
    return true;
  };

  // ── applying to the local event ───────────────────────────────────────
  const computeChanges = (
    room: Room,
    items: readonly ShoppingItem[],
    reapplied: string[],
  ): ExternalItemChanges | null => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const changes: {
      updates: Array<{ itemId: string; fields: SharedItemFields }>;
      additions: ShoppingItem[];
      removals: string[];
    } = { updates: [], additions: [], removals: [] };
    const add = (itemId: string, local: ItemState, target: ItemState): void => {
      if (sameState(local, target)) return;
      if (target === null) changes.removals.push(itemId);
      else if (local === null)
        changes.additions.push(toLocalItem(itemId, target));
      else changes.updates.push({ itemId, fields: target });
    };
    reapplied.length = 0;
    // Nothing of the room is written into an event that is not the room's.
    if (room.linkStop) return null;
    for (const [itemId, target] of room.reapply) {
      // The device's change again, as a change of the local event: the next
      // look at the saved items sends it.
      reapplied.push(itemId);
      add(itemId, localState(byId.get(itemId)), target);
    }
    for (const itemId of room.needsApply) {
      const sync = room.items.get(itemId);
      if (!sync || sync.held || room.reapply.has(itemId)) continue;
      const local = localState(byId.get(itemId));
      if (sync.revert) {
        const base = sync.view.fields;
        const keepPurchase =
          base !== null &&
          local !== null &&
          (sync.queued.length > 0 || sync.inflight !== null);
        add(
          itemId,
          local,
          keepPurchase ? { ...base, ...purchaseFieldsOf(local) } : base,
        );
        continue;
      }
      if (sync.inflight || sync.queued.length) continue;
      // The item changed here since it was marked: that change comes first.
      if (!sameState(local, sync.view.fields)) continue;
      const target = serverState(sync);
      sync.applying = { fields: target, version: sync.server?.rowVersion ?? 0 };
      add(itemId, local, target);
    }
    return changes.updates.length ||
      changes.additions.length ||
      changes.removals.length
      ? changes
      : null;
  };
  const runApply = async (room: Room): Promise<void> => {
    room.applyAgain = false;
    if (room.linkStop) {
      room.applyRunning = false;
      return;
    }
    const reapplied: string[] = [];
    let failed = false;
    try {
      await application.applyItemChanges(room.eventName, (items) =>
        computeChanges(room, items, reapplied),
      );
      for (const itemId of reapplied) room.reapply.delete(itemId);
    } catch {
      failed = true;
    }
    if (!room.alive) return;
    room.applyRunning = false;
    // What was saved is looked at now, so the items that landed are settled
    // before the next round is decided.
    scan(room);
    for (const itemId of [...room.needsApply]) {
      const sync = room.items.get(itemId);
      if (!sync) room.needsApply.delete(itemId);
      else if (
        !sync.revert &&
        (sync.inflight || sync.queued.length || sync.held)
      )
        room.needsApply.delete(itemId);
    }
    if (failed) {
      // The saved state could not be changed now (a save of the user's own
      // is waiting, for example). Tried again later, never shown as an error.
      room.applyDelay = Math.min(
        RETRY_MAX_MS,
        room.applyDelay ? room.applyDelay * 2 : RETRY_FIRST_MS,
      );
      if (room.needsApply.size || room.reapply.size)
        later(room, () => scheduleApply(room), room.applyDelay);
      return;
    }
    room.applyDelay = 0;
    if (room.applyAgain) scheduleApply(room);
    publish();
  };

  // ── sending ───────────────────────────────────────────────────────────
  const finishBurst = (room: Room): void => {
    const { sent, synced, rejected } = room.burst;
    room.burst = { sent: 0, synced: 0, rejected: 0 };
    room.solo = false;
    if (sent > 1 && rejected > 0)
      notify(
        `この端末の${sent}件の変更のうち、${synced}件を同期しました。${rejected}件は同期できなかったため、サーバーの内容へ戻しました。「要確認」で対象を確かめられます。`,
        "warning",
      );
  };
  const settle = (room: Room, result: ItemOperationResult): void => {
    const sync = room.items.get(result.itemId);
    const operation = sync?.inflight;
    if (!sync || operation?.operationId !== result.operationId) return;
    if (result.outcome === "not-attempted") {
      sync.inflight = null;
      sync.queued.unshift(operation);
      return;
    }
    sync.inflight = null;
    if (result.server && mergeRecord(sync, result.server) !== "older")
      room.marksDirty = true;
    const local = localState(room.lastSeen.get(sync.itemId));
    room.burst.sent += 1;
    if (result.outcome === "conflict" || result.outcome === "invalid") {
      const changes = [operation, ...sync.queued].map(changeOf);
      dropQueued(room, sync);
      // For sending again, a lost change is kept as the fields this device
      // changed since `view`. An operation names every field of its kind, and
      // sent again as it is, it would undo what another member changed in
      // the fields this device left alone.
      const touched =
        result.outcome === "conflict"
          ? touchedItemChanges(
              sync.view.fields,
              applyChanges(sync.view.fields, changes),
              serverState(sync),
            )
          : null;
      if (
        touched &&
        sameState(applyChanges(serverState(sync), touched), serverState(sync))
      )
        // The server holds what this device changed: nothing is left to ask.
        room.burst.synced += 1;
      else {
        room.burst.rejected += 1;
        attend(
          room,
          sync,
          result.outcome === "conflict" ? "conflict" : "failed",
          local,
          touched ?? changes,
        );
      }
      // The change is given up: the local item follows the server next.
      sync.view = { fields: local, version: sync.server?.rowVersion ?? 0 };
      sync.revert = false;
      reconcile(room, sync, local);
      return;
    }
    room.burst.synced += 1;
    sync.view = {
      fields: applyItemChange(sync.view.fields, operation),
      version:
        result.outcome === "applied" && result.server
          ? result.server.rowVersion
          : result.outcome === "confirmed"
            ? operation.expectedVersion + 1
            : sync.view.version,
    };
    if (!sync.queued.length) room.active.delete(sync.itemId);
    reconcile(room, sync, local);
  };
  const findStopCause = async (
    room: Room,
  ): Promise<SharingServerErrorCode | null> => {
    try {
      const gate = await room.server.getRuntimeGate();
      if (!gate?.writesEnabled) return "sharing_disabled";
      if (!gate.protocolVersions.includes(SHARING_PROTOCOL_VERSION))
        return "protocol_mismatch";
      return roomStopCode(
        await room.server.getRoom(room.roomId),
        room.uid,
        now(),
      );
    } catch (error) {
      const code = codeOf(error);
      return code === "not_authorized" ? "member_inactive" : code;
    }
  };
  const sendFailed = async (room: Room, error: unknown): Promise<void> => {
    // A room that stopped while the request was on its way stays stopped.
    if (room.phase === "stopped") return;
    let code = codeOf(error);
    if (
      code === "not_authorized" ||
      code === "revision_conflict" ||
      code === "invalid_request"
    ) {
      // A write that lost against another one can arrive as a refusal: the
      // same operations are sent again, and the read inside decides.
      room.denials += 1;
      if (room.denials <= 2) {
        schedulePump(room);
        return;
      }
      room.denials = 0;
      const cause = await findStopCause(room);
      if (!room.alive) return;
      if (cause === null) {
        const waiting = [...room.active].filter(
          (itemId) => room.items.get(itemId)?.inflight,
        );
        if (waiting.length > 1 && !room.solo) {
          room.solo = true;
          schedulePump(room);
          return;
        }
        // One operation the server refuses for a reason it does not give.
        const sync = room.items.get(waiting[0] ?? "");
        if (sync?.inflight)
          settle(room, {
            operationId: sync.inflight.operationId,
            itemId: sync.itemId,
            outcome: "invalid",
            server: sync.server,
          });
        publish();
        schedulePump(room);
        return;
      }
      code = cause;
    }
    if (code === "network" || code === "quota_exceeded") {
      room.sendDelay =
        code === "quota_exceeded"
          ? QUOTA_RETRY_MS
          : Math.min(
              RETRY_MAX_MS,
              room.sendDelay ? room.sendDelay * 2 : RETRY_FIRST_MS,
            );
      setPhase(room, "reconnecting");
      later(room, () => void pump(room), room.sendDelay);
      return;
    }
    stopRoom(room, code);
  };
  async function pump(room: Room): Promise<void> {
    if (room.sending || !room.ready || !room.alive || room.phase === "stopped")
      return;
    const operations: ItemOperation[] = [];
    const limit = room.solo ? 1 : ROOM_SETTINGS.itemBatchSize;
    for (const itemId of room.active) {
      const sync = room.items.get(itemId);
      if (!sync) {
        room.active.delete(itemId);
        continue;
      }
      if (!sync.inflight) {
        const next = sync.queued.shift();
        if (!next) {
          room.active.delete(itemId);
          continue;
        }
        next.expectedVersion = next.kind === "create" ? 0 : sync.view.version;
        sync.inflight = next;
      }
      operations.push(sync.inflight);
      if (operations.length >= limit) break;
    }
    if (!operations.length) {
      finishBurst(room);
      publish();
      return;
    }
    room.sending = true;
    publish();
    let results: ItemOperationResult[];
    try {
      results = await room.server.commitItemOperations(
        room.roomId,
        room.uid,
        operations,
      );
    } catch (error) {
      room.sending = false;
      if (room.alive) await sendFailed(room, error);
      return;
    }
    room.sending = false;
    if (!room.alive) return;
    room.denials = 0;
    room.sendDelay = 0;
    for (const result of results) settle(room, result);
    if (room.listening) setPhase(room, "live");
    publish();
    schedulePump(room);
  }

  // ── receiving ─────────────────────────────────────────────────────────
  function mergeRecord(
    sync: ItemSync,
    record: ServerItemRecord,
  ): "newer" | "time" | "older" {
    const current = sync.server;
    if (current) {
      if (record.rowVersion < current.rowVersion) return "older";
      if (record.rowVersion === current.rowVersion) {
        // The same version again; it may bring the server's time of a write
        // of this device.
        if (current.updatedAt !== null || record.updatedAt === null)
          return "older";
        sync.server = record;
        return "time";
      }
    }
    sync.server = record;
    return "newer";
  }
  const nameOf = (room: Room, uid: string): string =>
    room.members.find((member) => member.uid === uid)?.nickname ??
    "ほかのメンバー";
  const announce = (
    room: Room,
    changed: Array<{
      record: ServerItemRecord;
      before: ServerItemRecord | null;
    }>,
  ): void => {
    const byAuthor = new Map<string, typeof changed>();
    for (const entry of changed) {
      const list = byAuthor.get(entry.record.updatedByUid) ?? [];
      list.push(entry);
      byAuthor.set(entry.record.updatedByUid, list);
    }
    for (const [uid, entries] of byAuthor) {
      const name = nameOf(room, uid);
      if (entries.length > 1) {
        notify(
          `${name}さんが${entries.length}件の品目を変更しました。`,
          "info",
        );
        continue;
      }
      const { record, before } = entries[0];
      const label = labelOf(record.fields);
      const kind = record.lastOperationKind;
      const status = record.fields.purchaseStatus;
      notify(
        kind === "delete"
          ? `${name}さんが「${label}」を削除しました。`
          : kind === "create"
            ? `${name}さんが「${label}」を追加しました。`
            : kind === "content"
              ? `${name}さんが「${label}」の内容を変更しました。`
              : before && before.fields.purchaseStatus === status
                ? `${name}さんが「${label}」の金額またはメモを変更しました。`
                : `${name}さんが「${label}」を「${PURCHASE_STATUS_LABELS[status]}」にしました。`,
        "info",
      );
    }
  };
  const itemsArrived = (
    room: Room,
    records: readonly ServerItemRecord[],
    quiet: boolean,
  ): void => {
    const changed: Array<{
      record: ServerItemRecord;
      before: ServerItemRecord | null;
    }> = [];
    for (const record of records) {
      const sync = itemOf(room, record.itemId);
      const before = sync.server;
      const merged = mergeRecord(sync, record);
      if (merged === "older") continue;
      room.marksDirty = true;
      if (merged === "newer" && !quiet && record.updatedByUid !== room.uid)
        changed.push({ record, before });
      if (!room.ready) continue;
      const local = localState(room.lastSeen.get(record.itemId));
      const attention = room.attention.get(record.itemId);
      if (sync.held && sameState(local, serverState(sync))) {
        sync.held = false;
        room.attention.delete(record.itemId);
      } else if (sync.held && attention?.kind === "held")
        // The fields that fit depend on what the server holds.
        attend(room, sync, "held", local, heldChanges(sync, local));
      else if (attention)
        room.attention.set(record.itemId, {
          ...attention,
          server: serverState(sync),
          serverChangedByUid: record.purchaseUpdatedByUid,
        });
      reconcile(room, sync, local);
    }
    if (changed.length) announce(room, changed);
    publish();
  };
  const membersArrived = (
    room: Room,
    members: readonly MemberDocument[],
  ): void => {
    if (room.membersKnown) {
      const before = new Map(
        room.members.map((member) => [member.uid, member]),
      );
      const after = new Set(members.map((member) => member.uid));
      for (const member of members)
        if (!before.has(member.uid) && member.uid !== room.uid)
          notify(`${member.nickname}さんが参加しました。`, "info");
      for (const member of room.members)
        if (!after.has(member.uid) && member.uid !== room.uid)
          notify(`${member.nickname}さんが退出しました。`, "info");
    }
    room.members = members;
    room.membersKnown = true;
    room.marksDirty = true;
    publish();
  };

  // ── the connection of one room ────────────────────────────────────────
  const detach = (room: Room): void => {
    for (const release of room.detach.splice(0)) release();
  };
  function stopRoom(room: Room, code: SharingServerErrorCode | null): void {
    detach(room);
    room.stopCode = code;
    room.listening = false;
    setPhase(room, "stopped");
    publish();
  }
  const retryConnect = (room: Room): void => {
    detach(room);
    room.listening = false;
    room.connectDelay = Math.min(
      RETRY_MAX_MS,
      room.connectDelay ? room.connectDelay * 2 : RETRY_FIRST_MS,
    );
    setPhase(room, "reconnecting");
    later(room, () => void connect(room), room.connectDelay);
  };
  const connectionFailed = async (
    room: Room,
    error: unknown,
  ): Promise<void> => {
    if (!room.alive || room.phase === "stopped") return;
    detach(room);
    let code = codeOf(error);
    if (code === "not_authorized") {
      // The server does not say why: the room is read to find out.
      const cause = await findStopCause(room);
      if (!room.alive) return;
      code = cause ?? "network";
    }
    if (code === "network" || code === "quota_exceeded") retryConnect(room);
    else stopRoom(room, code);
  };
  const latestTime = (room: Room): ServerTime | null => {
    let latest: ServerTime | null = null;
    for (const sync of room.items.values()) {
      const time = sync.server?.updatedAt;
      if (time && (!latest || compareServerTime(time, latest) > 0))
        latest = time;
    }
    return latest;
  };
  /** Compares with the server by count and sum of versions; reads all when they differ. */
  const verify = async (room: Room): Promise<void> => {
    const summary = await room.server.summarizeItems(room.roomId);
    if (!room.alive || room.linkStop) return;
    let count = 0;
    let versionSum = 0;
    for (const sync of room.items.values())
      if (sync.server) {
        count += 1;
        versionSum += sync.server.rowVersion;
      }
    if (summary.count !== count || summary.versionSum !== versionSum) {
      const records = await room.server.listItems(room.roomId);
      if (!room.alive || room.linkStop) return;
      itemsArrived(room, records, true);
    }
    room.lastConfirmedAt = now();
    room.connectDelay = 0;
    room.listening = true;
    if (!room.ready) {
      // The event is not here (deleted in another way than through the app),
      // or it holds none of the items the server holds: the room has stopped.
      if (!scan(room, true)) return;
      room.ready = true;
      for (const sync of room.items.values())
        reconcile(room, sync, localState(room.lastSeen.get(sync.itemId)));
    }
    if (!room.sendDelay) setPhase(room, "live");
    publish();
    schedulePump(room);
  };
  async function connect(room: Room): Promise<void> {
    detach(room);
    // Before the server is asked: the event must be the room's (design 5.1).
    // A room that stopped for its event starts anew (`recheckLink`), not here.
    if (room.linkStop) return;
    if (!linkHolds(room, application.readItems(room.eventName))) return;
    let document: RoomDocument | null;
    try {
      document = await room.server.getRoom(room.roomId);
    } catch (error) {
      if (!room.linkStop) await connectionFailed(room, error);
      return;
    }
    if (!room.alive || room.linkStop) return;
    const stop = roomStopCode(document, room.uid, now());
    if (stop) {
      stopRoom(room, stop);
      return;
    }
    room.stopCode = null;
    if (room.phase === "stopped") setPhase(room, "starting");
    const failed = (error: unknown): void => {
      void connectionFailed(room, error);
    };
    let first = true;
    room.detach.push(
      room.server.watchRoom(room.roomId, {
        next: (current) => {
          const code = roomStopCode(current, room.uid, now());
          if (code) stopRoom(room, code);
        },
        error: failed,
      }),
      room.server.watchMembers(room.roomId, {
        next: (members) => membersArrived(room, members),
        error: failed,
      }),
      room.server.watchItems(room.roomId, latestTime(room), {
        next: (records) => {
          itemsArrived(room, records, !room.ready);
          room.lastConfirmedAt = now();
          if (first) {
            first = false;
            verify(room).catch(failed);
          } else if (room.ready && !room.sendDelay) {
            room.listening = true;
            setPhase(room, "live");
          }
        },
        error: failed,
        stale: () => {
          room.listening = false;
          setPhase(room, "reconnecting");
        },
      }),
    );
    if (room.shared) room.detach.push(room.shared.connect());
  }
  const heartbeat = (room: Room): void => {
    later(
      room,
      () => {
        if (room.phase === "live" && visible())
          void room.server.touchMember(room.roomId, room.uid).catch(() => {});
        heartbeat(room);
      },
      HEARTBEAT_MS,
    );
  };
  const startRoom = (
    link: RoomLinkRecord,
    session: SharingClientSession,
  ): void => {
    const room: Room = {
      roomId: link.roomId,
      eventName: link.eventName,
      link,
      uid: session.uid,
      role: link.role ?? "member",
      server: session.server,
      alive: true,
      phase: "starting",
      stopCode: null,
      linkStop: null,
      ready: false,
      items: new Map(),
      active: new Set(),
      attention: new Map(),
      members: [],
      membersKnown: false,
      lastList: null,
      lastSeen: new Map(),
      needsApply: new Set(),
      reapply: new Map(),
      toStore: new Map(),
      detach: [],
      timers: new Set(),
      sending: false,
      solo: false,
      denials: 0,
      sendDelay: 0,
      connectDelay: 0,
      listening: false,
      applyRunning: false,
      applyAgain: false,
      applyDelay: 0,
      scanScheduled: false,
      pumpScheduled: false,
      storeScheduled: false,
      burst: { sent: 0, synced: 0, rejected: 0 },
      marks: new Map(),
      marksDirty: false,
      lastConfirmedAt: null,
      shared: null,
    };
    if (dependencies.shared) {
      room.shared = createMapRouteSession(
        {
          roomId: room.roomId,
          eventName: room.eventName,
          uid: room.uid,
          role: room.role,
          server: room.server,
          live: () => room.alive && room.ready && room.phase === "live",
          now,
          later: (work, ms) => later(room, work, ms),
          publish,
          notify,
          listenerFailed: (error) => void connectionFailed(room, error),
        },
        { ...dependencies.shared, newId },
      );
      room.shared.watchRoutes(routeWatch.get(room.roomId) ?? []);
    }
    rooms.set(room.roomId, room);
    publish();
    void (async () => {
      try {
        for (const record of await runtime.listReplicas(room.roomId)) {
          const fields = parseSharedItemFields(record.item);
          // A record this version cannot read is not used; the item is read
          // from the server like one that was never stored.
          if (!fields) continue;
          const sync = itemOf(room, record.itemId);
          const deleted = record.deleted === true;
          sync.view = {
            fields: deleted ? null : fields,
            version: record.rowVersion,
          };
          sync.storedVersion = record.rowVersion;
          sync.storedTime = isServerTime(record.updatedAt);
          sync.server = {
            itemId: record.itemId,
            rowVersion: record.rowVersion,
            deleted,
            fields,
            updatedAt: isServerTime(record.updatedAt) ? record.updatedAt : null,
            updatedByUid: "",
            purchaseUpdatedByUid: record.purchaseUpdatedByUid ?? null,
            purchaseUpdatedAt: record.purchaseUpdatedAt ?? null,
            lastOperationId: "",
            lastOperationKind: "create",
          };
        }
      } catch {
        // Without the stored records everything is read from the server.
      }
      if (!room.alive) return;
      room.marksDirty = true;
      heartbeat(room);
      await connect(room);
    })();
  };
  const endRoom = (room: Room): void => {
    room.alive = false;
    detach(room);
    for (const cancel of [...room.timers]) cancel();
    room.timers.clear();
    rooms.delete(room.roomId);
  };

  /** Starts and ends the sessions as the room links and the login change. */
  const follow = (): void => {
    if (stopped) return;
    const session = dependencies.session();
    const current = runtime.getState();
    const wanted = new Map<string, RoomLinkRecord>();
    if (
      session &&
      current.database === "ready" &&
      current.lock.role === "owner"
    )
      for (const link of current.links)
        if (link.state === "linked" && link.uid === session.uid && link.role)
          wanted.set(link.roomId, link);
    for (const room of [...rooms.values()]) {
      const link = wanted.get(room.roomId);
      if (!link || link.eventName !== room.eventName || link.role !== room.role)
        endRoom(room);
      // A room this device is still setting up: looked at again when the
      // stored records change (the setup stores them when it is done).
      else if (
        room.phase === "stopped" &&
        room.stopCode === "room_initializing"
      )
        void connect(room);
    }
    for (const link of wanted.values())
      if (!rooms.has(link.roomId) && session) startRoom(link, session);
    publish();
  };
  /**
   * A room stopped for its event is looked at again when the saved items
   * changed and when the user asks. When the event fits, the session of the
   * room starts from the beginning: what differs from the server by then is
   * a change from before the session, so the user is asked before it is sent.
   */
  const recheckLink = (room: Room): void => {
    room.scanScheduled = false;
    if (!room.linkStop) return;
    const list = application.readItems(room.eventName);
    const cause = linkStopOf(room, list);
    room.lastList = list;
    if (cause === null) {
      endRoom(room);
      follow();
      return;
    }
    if (cause === room.linkStop) return;
    room.linkStop = cause;
    publish();
  };

  const releaseRuntime = runtime.subscribe(() => follow());
  const releaseSession = dependencies.subscribeSession(() => follow());
  follow();

  // What the user chose on this device before. A choice made in this tab
  // while the settings were being read stands.
  void runtime.readDeviceSettings().then(
    (settings) => {
      if (stopped || mutedChosenHere || !settings.noticesMuted) return;
      muteNotices(true);
    },
    () => {},
  );

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notifyCommitted(eventLists) {
      for (const room of rooms.values()) {
        // Only notes what changed; the sending is done later.
        if (room.ready && !room.linkStop) room.shared?.committed();
        if ((!room.ready && !room.linkStop) || room.scanScheduled) continue;
        const list = Object.prototype.hasOwnProperty.call(
          eventLists,
          room.eventName,
        )
          ? eventLists[room.eventName]
          : null;
        if (list === room.lastList) continue;
        // Looked at after the screen has been updated, not inside the save.
        room.scanScheduled = true;
        later(
          room,
          () => {
            if (room.linkStop) recheckLink(room);
            else scan(room);
          },
          0,
        );
      }
    },
    resolveAttention(roomId, itemId, choice) {
      const room = rooms.get(roomId);
      const attention = room?.attention.get(itemId);
      const sync = room?.items.get(itemId);
      if (!room || !attention) return;
      room.attention.delete(itemId);
      publish();
      if (!sync) return;
      const item =
        application
          .readItems(room.eventName)
          ?.find((entry) => entry.id === itemId) ?? null;
      const local = localState(item);
      if (!sync.held) {
        if (choice !== "reapply" || !attention.canReapply) return;
        room.reapply.set(
          itemId,
          applyChanges(serverState(sync), attention.changes),
        );
        scheduleApply(room);
        return;
      }
      sync.held = false;
      if (choice === "reapply" && attention.canReapply) {
        // The user has seen the server's value: the change is made on it.
        sync.view = {
          fields: serverState(sync),
          version: sync.server?.rowVersion ?? 0,
        };
        const target = applyChanges(serverState(sync), attention.changes);
        if (sameState(target, local)) evaluate(room, itemId, item, false);
        else {
          // Only what this device changed is sent: the other fields of the
          // local item take the server's values first, and the look at the
          // saved items after that sends the difference.
          room.reapply.set(itemId, target);
          scheduleApply(room);
        }
      } else {
        sync.view = { fields: local, version: sync.server?.rowVersion ?? 0 };
        reconcile(room, sync, local);
      }
      publish();
    },
    dismissNotice(id) {
      notices = notices.filter((notice) => notice.id !== id);
      publish();
    },
    setNoticesMuted(muted) {
      mutedChosenHere = true;
      muteNotices(muted);
      // Kept for the next start on this device. When it cannot be stored the
      // choice holds for this tab only.
      void runtime.storeDeviceSettings({ noticesMuted: muted }).catch(() => {});
    },
    async refresh(roomId) {
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.linkStop) {
        recheckLink(room);
        return;
      }
      if (room.phase === "stopped" || room.phase === "reconnecting") {
        room.connectDelay = 0;
        room.sendDelay = 0;
        await connect(room);
        void pump(room);
        return;
      }
      try {
        await verify(room);
        room.shared?.refresh();
      } catch (error) {
        await connectionFailed(room, error);
      }
    },
    watchRoutes(roomId, memberUids) {
      if (memberUids.length) routeWatch.set(roomId, [...memberUids]);
      else routeWatch.delete(roomId);
      rooms.get(roomId)?.shared?.watchRoutes(memberUids);
    },
    stop() {
      stopped = true;
      releaseRuntime();
      releaseSession();
      for (const room of [...rooms.values()]) endRoom(room);
      listeners.clear();
    },
  };
}
