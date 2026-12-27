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
 *   Those of the purchase record are kept in the sharing database as well
 *   (the outbox, design 10.2), so that a reload, a sleep or a new login
 *   sends the same operation again, under the same ID.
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
  acceptedHolderUid,
  entrustedHolderUid,
  type PurchaseStanding,
} from "../domain/handoffs";
import {
  itemDeletedNotice,
  itemsAddedNotice,
  itemsChangedNotice,
  itemsDeletedNotice,
} from "../domain/itemDeletionTexts";
import { pauseOfDay } from "../domain/pauses";
import { PAUSE_MEMBER_GONE_TEXT } from "../domain/pauseTexts";
import {
  isResumableBlock,
  isResumableStop,
  operationOfRecord,
  readOutboxRecord,
  type ReadOutboxRecord,
} from "../domain/outbox";
import {
  buildOtherMemberPlacementIndex,
  describeRoomPlacements,
  memberConfirmedAt,
  parsePlacementSnapshot,
  placementOverlapNotice,
  restoreRoomPlacements,
  type OtherMemberPlacementIndex,
  type PlacementMember,
  type PlacementSnapshot,
  type RoomPlacementView,
} from "../domain/otherMemberPlacements";
import {
  isRoomOfEarlierProtocol,
  ROOM_SETTINGS,
  SHARING_PROTOCOL_VERSION,
  type MemberDocument,
  type RoomDocument,
} from "../domain/roomDocuments";
import { resolveRoomLink, type RoomLinkStopCause } from "../domain/roomLink";
import {
  isSharingServerError,
  SharingServerError,
  type SharingServerErrorCode,
} from "../domain/serverErrors";
import { SHARING_LIMITS } from "../domain/shareability";
import { buildSharedRoute, itemIsOfDay } from "../domain/sharedMap";
import {
  compareServerTime,
  isServerTime,
  parseSharedItemFields,
  readItemCreator,
  sharedItemFieldsEqual,
  toLocalItem,
  toSharedItemFields,
  type ServerItemRecord,
  type ServerTime,
  type SharedItemFields,
} from "../domain/sharedItem";
import {
  applyItemChange,
  changesRestoredFieldsOnly,
  diffItemChanges,
  HOLDER_KEPT_RESTORED_FIELD_NAMES,
  isProtectionRaise,
  isQuantityRaise,
  isValidSharedItem,
  purchaseFieldsOf,
  RESTORED_FIELD_NAMES,
  touchedItemChanges,
  withoutRaise,
  withPurchaseOf,
  type ItemFieldChange,
  type ItemOperation,
  type ItemOperationChange,
} from "../domain/syncOperations";
import {
  PURCHASE_STATUS_LABELS,
  roomHasEnded,
  type MemberAddState,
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
  createHandoffSession,
  type HandoffDependencies,
  type HandoffSession,
} from "./sharingHandoffSync";
import { createPauseSession, type PauseSession } from "./sharingPauseSync";
import {
  createHostStateSession,
  type HostStateDependencies,
  type HostStateSession,
} from "./sharingHostStateSync";
import {
  createMapRouteSession,
  type MapRouteDependencies,
  type MapRouteSession,
} from "./sharingMapRouteSync";
import type { ItemOperationResult, SharingServerApi } from "./sharingServerApi";

export const MEMBER_CONTENT_NOTICE =
  "共有中のイベントでは、ほかの人が追加したアイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の人（参加日と保護設定を除く）だけができます。削除は、共有を作成した人と、そのアイテムを追加した人だけができます。まとめての追加は、共有を作成した人だけができます。この端末の変更を元へ戻しました。";
export const UNSHAREABLE_NOTICE =
  "共有できる範囲（文字数、数量、金額、件数）を超える変更があるため、送っていません。「要確認」で内容を確かめてください。";
export const OFFLINE_CONTENT_NOTICE =
  "サーバーとつながっていない間に行った、アイテムの内容の変更・追加・削除は、自動では送りません。つながってから、「要確認」で内容を確かめて送ってください。";

const HEARTBEAT_MS = 2 * 60_000;
const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 60_000;
export const QUOTA_RETRY_MS = 10 * 60_000;
/** A retry waits its time give or take this share of it. */
const RETRY_JITTER = 0.2;
/** A send without an answer for this long counts as an answer that was lost. */
export const SEND_TIMEOUT_MS = 20_000;
/** A read that asks whether the server can be reached, and the heartbeat. */
export const PROBE_TIMEOUT_MS = 15_000;
/** Coming back to the app asks the server at most this often. */
const PROBE_MIN_GAP_MS = 30_000;
/**
 * While the screen is open and the room is connected, the server is asked
 * this often whether it can still be reached: one read of the room
 * (2026-12-14, the user's decision; plan 5.6). A lost connection that the
 * browser does not report is noticed within this time and the time a read
 * may take.
 */
export const PROBE_INTERVAL_MS = 90_000;
/** A refused login is tried again this often; the SDK renews it meanwhile. */
const AUTH_RETRY_LIMIT = 3;
const NOTICE_LIMIT = 20;
/**
 * Changes of the marks of the other members' execute lists are gathered for
 * this long before the screens see them (SHR-DEC-034; the first value, to be
 * adjusted by measurement).
 */
export const PLACEMENT_BATCH_MS = 1_000;
/** How often the states of the members ("unconfirmed") are looked at again. */
export const PLACEMENT_CHECK_MS = 30_000;
/** The kept copy is written again at least this often while it is in use. */
export const PLACEMENT_STORE_GAP_MS = 2 * 60_000;

/**
 * What the browser says about the connection and the screen. A hint only:
 * it starts a request, and the request's result decides (SHR-OFF-007).
 */
export type ConnectivityHint = "online" | "offline" | "visible";

function browserConnectivity(
  listener: (hint: ConnectivityHint) => void,
): () => void {
  if (typeof window === "undefined" || typeof document === "undefined")
    return () => {};
  const online = (): void => listener("online");
  const offline = (): void => listener("offline");
  const shown = (): void => {
    if (document.visibilityState === "visible") listener("visible");
  };
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  document.addEventListener("visibilitychange", shown);
  return () => {
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
    document.removeEventListener("visibilitychange", shown);
  };
}

export interface SharingSyncDependencies {
  runtime: Pick<
    SharingRuntime,
    | "getState"
    | "subscribe"
    | "listReplicas"
    | "storeReplicas"
    | "listOutbox"
    | "storeOutbox"
    | "readDeviceSettings"
    | "storeDeviceSettings"
    | "readMemberAdds"
    | "storeMemberAdds"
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
  /**
   * What a host's device needs to keep the room's document of the event's
   * sheet (SHR-DEV-004). Without it the document is neither sent nor received.
   */
  hostState?: HostStateDependencies;
  /**
   * Where the marks of the other members' execute lists are kept
   * (SHR-DEC-034). With it (and `shared`) the routes of every other member
   * of a room are followed all the time and the marks are worked out; without
   * it only the members the user chose are followed, and there are no marks.
   */
  placements?: Pick<
    SharingRuntime,
    | "readPlacementSnapshot"
    | "storePlacementSnapshot"
    | "readPlacementFilterRooms"
    | "storePlacementFilterRoom"
  >;
  /**
   * What the handoffs of items between the members need (protocol 5.11).
   * With it (and `shared`) the handoff documents of a room are watched while
   * the room is followed; without it there are no handoffs on this device.
   */
  handoffs?: HandoffDependencies;
  now?(): number;
  newId?(): string;
  /** Runs `work` after `ms`; returns the function that cancels it. */
  schedule?(work: () => void, ms: number): () => void;
  /** Whether the app is in front; the heartbeat runs only then. */
  visible?(): boolean;
  /** A number from 0 up to 1, for the jitter of the retries. */
  random?(): number;
  /** Tells `listener` the browser's hints; returns the function that ends it. */
  connectivity?(listener: (hint: ConnectivityHint) => void): () => void;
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

/**
 * How long an item that was let through as a member's add is waited for in
 * the saved items. A save lands within moments; one that never lands (it
 * failed) must not count against the member's 50 items for the whole session.
 */
const ADMITTED_ADD_WAIT_MS = 60_000;
/**
 * How many edits of items this account holds for another member go in one
 * request. The rules read one handoff for each, and a request may make them
 * read 20 documents in all (protocol 6.3): the room, the server's switch and
 * these.
 */
export const HELD_EDIT_BATCH_LIMIT = 10;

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
  /**
   * The local event has been compared with what this device knows of the
   * room: at the start with the stored records and the outbox (design 10.2),
   * otherwise with the first answer of the server. From then on the changes
   * of this device are collected, also while the server is not yet reached.
   */
  scanned: boolean;
  items: Map<string, ItemSync>;
  /** Items with a change to send. */
  active: Set<string>;
  attention: Map<string, SyncAttention>;
  members: readonly MemberDocument[];
  membersKnown: boolean;
  lastList: readonly ShoppingItem[] | null;
  lastSeen: Map<string, ShoppingItem>;
  /**
   * On a device that is not the host's: the items the check before saving
   * let through as this account's adds, one item per save, and the server
   * has not confirmed yet (SHR-ADD-001, SHR-DEC-066, SHR-DEC-067). It is what
   * tells such an item from one the device may not send: several new items
   * of one save, and the extra items of an event that was linked to the room
   * (SHR-ADD-011). Kept in the sharing database, so it holds after a reload.
   * `at`: when it was let through; `seen`: the saved items held it once.
   */
  admitted: Map<string, { at: number; seen: boolean }>;
  /** The items the account added, as last published (`RoomSyncView`). */
  ownItemIds: ReadonlySet<string>;
  /**
   * When this device's user last changed the purchase state of an item (or
   * the number bought), by item, in this session: where the user last was
   * (SHR-DEC-114). Not kept; after a reload the server's records tell.
   */
  purchaseChangedAt: Map<string, number>;
  /**
   * The purchase state (and the number bought) this device's user last put
   * an item to in this session, by item: what the next change starts from,
   * whatever the server holds by then.
   */
  purchaseSeen: Map<string, PurchaseStanding>;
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
  /** Who added each item the server holds, as last published. */
  creators: ReadonlyMap<string, string>;
  marksDirty: boolean;
  /**
   * Deletions by other members that arrived without a notice (the first
   * reading after the app was opened, a reading of everything) while an
   * execute list of this device held the item: told once the room is ready
   * (SHR-DEC-272).
   */
  missedDeletions: ServerItemRecord[];
  lastConfirmedAt: number | null;
  /** The maps and routes of the room; null where they are not shared. */
  shared: MapRouteSession | null;
  /** The host's document of the event's sheet; null on a member's device. */
  hostState: HostStateSession | null;
  /** The handoffs of the room; null where they are not followed. */
  handoffs: HandoffSession | null;
  /** The pause marks of the room; followed where the handoffs are. */
  pauses: PauseSession | null;
  /** The outbox as the sharing database holds it, by operation ID. */
  outbox: Map<string, ReadOutboxRecord>;
  /** The writes of the outbox, one after the other. */
  outboxWork: Promise<void>;
  outboxScheduled: boolean;
  /**
   * Records of an earlier session that are not sent again (the room had
   * stopped for good). They stay until this session has compared the event
   * with the server; what still differs is then shown to the user.
   */
  isolated: Set<string>;
  /** Stored records this version cannot read. Never sent, never deleted. */
  unreadableOutbox: number;
  /**
   * The operations a request has carried: `flying` while it is on its way,
   * `unknown` once it ended without an answer.
   */
  sent: Map<string, "flying" | "unknown">;
  tries: Map<
    string,
    { createdAt: number; attempts: number; lastAttemptAt: number | null }
  >;
  /**
   * The room stopped for a reason after which nothing is sent again as it
   * is. The session of the room starts anew when the user asks.
   */
  frozen: boolean;
  /** The server's switch was read for this connection. */
  gateChecked: boolean;
  /** Until when the session waits because the free quota ran out. */
  quotaUntil: number | null;
  authRetries: number;
  probing: boolean;
  lastProbeAt: number;
  cancelConnect: (() => void) | null;
  cancelSend: (() => void) | null;
  connectAttempt: number;
  /** The marks of the other members' execute lists, as published. */
  placements: RoomPlacementView | null;
  placementIndex: OtherMemberPlacementIndex | null;
  /** The marks come from what the server delivered in this session. */
  placementLive: boolean;
  placementScheduled: boolean;
  /** The time `placementCopy` was last written to the sharing database. */
  placementStoredAt: number;
  /** What was last written, to write only what differs. */
  placementCopy: string | null;
  /**
   * When the server last answered or delivered anything for this room: the
   * moment this device last knew itself in step with it.
   */
  contactAt: number | null;
  /** The execute lists of this device, to notice what is put into them. */
  ownExecute: { source: unknown; ids: ReadonlySet<string> } | null;
  /** The kept copy on the screen until the server has delivered the routes. */
  placementRestored: PlacementSnapshot | null;
}

const NO_OWN_ITEMS: ReadonlySet<string> = new Set<string>();

/** A request that got no answer in time. */
const timedOut = (): SharingServerError => new SharingServerError("network");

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
    : "（アイテム）";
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
    // A room of a version before this app's is named as such: updating the
    // app does not bring it back (SHR-DEC-143).
    return isRoomOfEarlierProtocol(room.protocolVersion)
      ? "room_outdated"
      : "protocol_mismatch";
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
  const random = dependencies.random ?? Math.random;
  /** A retry's wait, give or take a fifth, so devices do not retry in step. */
  const jittered = (ms: number): number =>
    Math.round(ms * (1 - RETRY_JITTER + 2 * RETRY_JITTER * random()));

  const rooms = new Map<string, Room>();
  /**
   * The operations of rooms that stopped for good in this tab, by room: a
   * session that follows such a room again does not send them.
   */
  const gaveUp = new Map<string, Set<string>>();
  /** The members whose routes the user looks at, by room. */
  const routeWatch = new Map<string, readonly string[]>();
  const listeners = new Set<() => void>();
  /** Where the marks of the other members' execute lists are kept, or null. */
  const placementStore =
    dependencies.shared && dependencies.placements
      ? dependencies.placements
      : null;
  /** The rooms whose candidate list hides what other members hold. */
  let hiddenRooms: ReadonlySet<string> = new Set<string>();
  /** Chosen in this tab; the stored choice no longer applies to these. */
  const hiddenChosenHere = new Set<string>();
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
  /**
   * Who added each item the server holds (SHR-ADD-009). The same object
   * until its content changes.
   */
  const buildCreators = (room: Room): ReadonlyMap<string, string> => {
    const creators = new Map<string, string>();
    for (const sync of room.items.values()) {
      const record = sync.server;
      if (record && !record.deleted && record.createdByUid)
        creators.set(sync.itemId, record.createdByUid);
    }
    const before = room.creators;
    if (creators.size !== before.size) return creators;
    for (const [itemId, uid] of creators)
      if (before.get(itemId) !== uid) return creators;
    return before;
  };
  /**
   * The items of the room this device's account added, for the screens and
   * the check before saving. The same object until its content changes.
   */
  const ownItemIdsOf = (room: Room): ReadonlySet<string> => {
    const ids: string[] = [];
    for (const sync of room.items.values())
      if (
        sync.server
          ? !sync.server.deleted && sync.server.createdByUid === room.uid
          : // An add the server has not answered: while the device holds it.
            room.admitted.has(sync.itemId) && room.lastSeen.has(sync.itemId)
      )
        ids.push(sync.itemId);
    const before = room.ownItemIds;
    if (ids.length !== before.size || ids.some((id) => !before.has(id)))
      room.ownItemIds = ids.length ? new Set(ids) : NO_OWN_ITEMS;
    return room.ownItemIds;
  };
  /** Whether a member who is not the host can add an item now (SHR-ADD-005). */
  const memberAddOf = (room: Room): MemberAddState =>
    !room.scanned || room.phase === "stopped" || room.linkStop !== null
      ? "unready"
      : (addLimit(room) ?? "open");
  const viewOf = (room: Room): RoomSyncView => {
    if (room.marksDirty) {
      room.marks = buildMarks(room);
      room.creators = buildCreators(room);
      room.marksDirty = false;
    }
    let pendingCount = 0;
    let unknownCount = 0;
    for (const itemId of room.active) {
      const sync = room.items.get(itemId);
      if (!sync) continue;
      pendingCount += sync.queued.length + (sync.inflight ? 1 : 0);
      if (
        sync.inflight &&
        room.sent.get(sync.inflight.operationId) === "unknown"
      )
        unknownCount += 1;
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
      unknownCount,
      isolatedCount: room.isolated.size + room.unreadableOutbox,
      quotaRetryAt: room.phase === "reconnecting" ? room.quotaUntil : null,
      attention: [...room.attention.values()],
      members: room.members,
      marks: room.marks,
      creators: room.creators,
      lastConfirmedAt: room.lastConfirmedAt,
      ...(room.role === "host"
        ? {}
        : { ownItemIds: ownItemIdsOf(room), memberAdd: memberAddOf(room) }),
      ...(room.shared
        ? { maps: room.shared.maps(), routes: room.shared.routes() }
        : {}),
      ...(placementStore && room.shared
        ? {
            placements: room.placements,
            hideOthers: hiddenRooms.has(room.roomId),
          }
        : {}),
      ...(room.handoffs ? { handoffs: room.handoffs.view() } : {}),
      ...(room.pauses ? { pauses: room.pauses.view() } : {}),
    };
  };
  const publish = (): void => {
    if (publishQueued || stopped) return;
    publishQueued = true;
    queueMicrotask(() => {
      publishQueued = false;
      if (stopped) return;
      // Whatever changed may have changed what the outbox has to hold.
      for (const room of rooms.values()) scheduleOutbox(room);
      state = {
        rooms: [...rooms.values()].map(viewOf),
        notices,
        noticesMuted,
      };
      for (const listener of [...listeners]) listener();
    });
  };
  // Every notice is kept, muted or not: the screen shows them only when the
  // user opens the panel of the sync state. The setting decides whether the
  // icon marks the news of the other members as unread (2026-12-16).
  const notify = (
    text: string,
    tone: SyncNotice["tone"],
    about?: Pick<
      SyncNotice,
      | "roomId"
      | "announce"
      | "addedItemId"
      | "replaceKey"
      | "own"
      | "pauseDayKey"
      | "missed"
    >,
  ): void => {
    // The notices this one takes the place of go first, so that the last
    // state is the one that stays, at the end, even when it was said before.
    const kept = about?.replaceKey
      ? notices.filter((entry) => entry.replaceKey !== about.replaceKey)
      : notices;
    if (kept.some((entry) => entry.text === text)) return;
    notices = [
      ...kept.slice(-(NOTICE_LIMIT - 1)),
      { id: ++noticeSequence, text, tone, ...about },
    ];
    publish();
  };
  const muteNotices = (muted: boolean): void => {
    noticesMuted = muted;
    publish();
  };
  const later = (room: Room, work: () => void, ms: number): (() => void) => {
    const cancel = schedule(() => {
      room.timers.delete(cancel);
      if (room.alive) work();
    }, ms);
    room.timers.add(cancel);
    return () => {
      room.timers.delete(cancel);
      cancel();
    };
  };

  // ── the marks of the other members' execute lists (SHR-DEC-034) ───────
  /** The server answered or delivered something for the room just now. */
  const contacted = (room: Room): void => {
    room.contactAt = now();
  };
  /**
   * The members whose routes are followed: those the user chose and, where
   * the marks are worked out, every other member of the room.
   */
  const applyRouteWatch = (room: Room): void => {
    if (!room.shared) return;
    const chosen = routeWatch.get(room.roomId) ?? [];
    room.shared.watchRoutes(
      placementStore
        ? [...new Set([...chosen, ...room.members.map((member) => member.uid)])]
        : chosen,
    );
  };
  /** Whether this device has the item (an ID of a deleted one is ignored). */
  const itemKnown = (room: Room, itemId: string): boolean => {
    const sync = room.items.get(itemId);
    if (!sync) return false;
    return sync.server ? !sync.server.deleted : sync.view.fields !== null;
  };
  /**
   * Keeps a copy of what the marks were worked out from. Written when the
   * routes or the members changed, and otherwise only now and then: the
   * times of the members move every few minutes.
   */
  const keepPlacementCopy = (
    room: Room,
    members: readonly PlacementMember[],
    watched: NonNullable<RoomSyncView["routes"]>["watched"],
  ): void => {
    if (!placementStore) return;
    const snapshot: PlacementSnapshot = {
      uid: room.uid,
      asOf: room.contactAt,
      members,
      routes: members.flatMap((member) =>
        (watched.get(member.uid) ?? []).map((route) => ({
          uid: member.uid,
          dayKey: route.dayKey,
          itemIds: [...route.itemIds],
          updatedAt: route.updatedAt,
        })),
      ),
    };
    const content = JSON.stringify([
      snapshot.members.map(({ uid, nickname, color }) => [
        uid,
        nickname,
        color,
      ]),
      snapshot.routes.map(({ uid, dayKey, itemIds }) => [uid, dayKey, itemIds]),
    ]);
    const time = now();
    if (
      content === room.placementCopy &&
      time - room.placementStoredAt < PLACEMENT_STORE_GAP_MS
    )
      return;
    room.placementCopy = content;
    room.placementStoredAt = time;
    // Without the copy the marks are simply not there after a restart.
    void placementStore
      .storePlacementSnapshot(room.roomId, snapshot)
      .catch(() => {});
  };
  /**
   * Shows the kept copy: the marks and states of the moment it was made,
   * without the items this device no longer has.
   */
  /** How the lists and notices of the handoffs name an item of a room. */
  const itemLabelIn = (room: Room, itemId: string): string =>
    labelOf(
      localState(
        application
          .readItems(room.eventName)
          ?.find((item) => item.id === itemId),
      ) ??
        room.items.get(itemId)?.view.fields ??
        null,
    );

  const showRestoredPlacements = (room: Room): void => {
    const snapshot = room.placementRestored;
    if (!snapshot) return;
    const items = application.readItems(room.eventName);
    const known = items ? new Set(items.map((item) => item.id)) : null;
    const previous = room.placements;
    const view = restoreRoomPlacements(
      snapshot,
      {
        itemExists: known ? (itemId) => known.has(itemId) : undefined,
        ownItemIds: room.ownExecute?.ids,
      },
      previous,
    );
    if (
      previous &&
      view.byItem === previous.byItem &&
      view.hideable === previous.hideable &&
      view.overlap === previous.overlap
    )
      return;
    room.placements = view;
    publish();
  };
  /** Whether a member is marked as paused for a day, as the room knows now. */
  const pausedIn = (
    room: Room,
  ): ((memberUid: string, dayKey: string) => boolean) | undefined => {
    const view = room.pauses?.view();
    return view && view.byMember.size > 0
      ? (memberUid, dayKey) => pauseOfDay(view, memberUid, dayKey) !== null
      : undefined;
  };
  const recomputePlacements = (room: Room): void => {
    room.placementScheduled = false;
    if (!placementStore || !room.shared || !room.alive) return;
    if (room.phase === "stopped") {
      // No marks and no filter on a room that neither sends nor receives.
      if (room.placements) {
        room.placements = null;
        publish();
      }
      return;
    }
    const watched = room.shared.routes().watched;
    const others = room.members.filter((member) => member.uid !== room.uid);
    if (!room.placementLive) {
      // Until the routes of every other member have arrived once, the kept
      // copy (if there is one) stays on the screen.
      if (
        !room.membersKnown ||
        !others.every((member) => Array.isArray(watched.get(member.uid)))
      ) {
        showRestoredPlacements(room);
        return;
      }
      room.placementLive = true;
      room.placementIndex = null;
      room.placementRestored = null;
    }
    const members: PlacementMember[] = others.map((member) => ({
      uid: member.uid,
      nickname: member.nickname,
      color: member.color,
      confirmedAt: memberConfirmedAt(
        member.lastSeenAt,
        watched.get(member.uid),
      ),
    }));
    const { index } = buildOtherMemberPlacementIndex(
      {
        selfUid: room.uid,
        activeUids: room.members.map((member) => member.uid),
        routes: watched,
        itemExists: (itemId) => itemKnown(room, itemId),
      },
      room.placementIndex,
    );
    room.placementIndex = index;
    const previous =
      room.placements?.source === "live" ? room.placements : null;
    const { view, changedItemIds } = describeRoomPlacements(
      {
        index,
        members,
        asOf: room.contactAt,
        source: "live",
        ownItemIds: room.ownExecute?.ids,
        paused: pausedIn(room),
      },
      previous,
    );
    // While the room is live the moment of the last contact moves all the
    // time: the screens are told only when a mark, the filter, or a time the
    // marks show on request changed.
    if (
      !previous ||
      changedItemIds.length > 0 ||
      view.hideable !== previous.hideable ||
      view.overlap !== previous.overlap ||
      view.confirmedAt !== previous.confirmedAt ||
      view.routeUpdatedAt !== previous.routeUpdatedAt ||
      (room.phase !== "live" && view.asOf !== previous.asOf)
    ) {
      room.placements = view;
      publish();
    }
    keepPlacementCopy(room, members, watched);
  };
  /** Works the marks out again, with the changes of a moment gathered. */
  const schedulePlacements = (room: Room, ms = PLACEMENT_BATCH_MS): void => {
    if (!placementStore || !room.shared || room.placementScheduled) return;
    room.placementScheduled = true;
    later(room, () => recomputePlacements(room), ms);
  };
  /** A member turns "unconfirmed" by time alone: looked at now and then. */
  const watchPlacements = (room: Room): void => {
    later(
      room,
      () => {
        schedulePlacements(room, 0);
        watchPlacements(room);
      },
      PLACEMENT_CHECK_MS,
    );
  };
  /** Shows the kept copy until the server has delivered the routes. */
  const restorePlacements = async (room: Room): Promise<void> => {
    if (!placementStore || !room.shared) return;
    let snapshot: PlacementSnapshot | null = null;
    try {
      snapshot = parsePlacementSnapshot(
        await placementStore.readPlacementSnapshot(room.roomId),
      );
    } catch {
      // Without the copy the marks appear once the server has answered.
    }
    if (!room.alive || room.placementLive || room.phase === "stopped") return;
    // A copy made for another account is not this account's to see.
    if (!snapshot || snapshot.uid !== room.uid) return;
    room.placementRestored = snapshot;
    showRestoredPlacements(room);
  };
  /**
   * Looks at the execute lists of this device. An item put into them that
   * another member holds too is not refused and not asked about (SHR-DEC-035):
   * one notice says so afterwards, whatever the number of items.
   */
  const noteOwnExecute = (room: Room, tell: boolean): void => {
    if (!placementStore || !dependencies.shared) return;
    const source = dependencies.shared.application.readEventMaps(
      room.eventName,
    )?.executeModeItems;
    if (!source || room.ownExecute?.source === source) return;
    const ids = new Set<string>();
    for (const list of Object.values(source))
      for (const itemId of list) ids.add(itemId);
    const before = room.ownExecute?.ids;
    room.ownExecute = { source, ids };
    // The rows of this device's own execute lists say "held twice" at once.
    schedulePlacements(room, 0);
    const marks = room.placements?.byItem;
    if (!tell || !before || !marks) return;
    const added = [...ids].filter(
      (itemId) => !before.has(itemId) && marks.has(itemId),
    );
    if (!added.length) return;
    const items = application.readItems(room.eventName) ?? [];
    const text = placementOverlapNotice(
      added.map((itemId) => ({
        label: labelOf(localState(items.find((item) => item.id === itemId))),
        marks: marks.get(itemId) ?? [],
      })),
    );
    if (text) notify(text, "info");
  };

  const setPhase = (room: Room, phase: RoomSyncPhase): void => {
    if (room.phase === phase) return;
    room.phase = phase;
    publish();
    // The moment of the last contact is shown from now on, or no longer.
    schedulePlacements(room, 0);
    // The handoffs are live, or shown as last received.
    room.handoffs?.changed();
    room.pauses?.changed();
    // The maps and routes that waited for the server are handled now.
    if (phase === "live" && room.ready) {
      room.shared?.resume();
      room.hostState?.resume();
    }
  };
  /**
   * `work`, given up after `ms`: the returned promise then rejects as a
   * failure of the network. An answer that still comes goes to `late`.
   */
  const withTimeout = <T>(
    room: Room,
    work: Promise<T>,
    ms: number,
    late?: (value: T) => void,
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let over = false;
      const cancel = later(
        room,
        () => {
          over = true;
          reject(timedOut());
        },
        ms,
      );
      work.then(
        (value) => {
          if (over) {
            if (room.alive) late?.(value);
            return;
          }
          cancel();
          resolve(value);
        },
        (error: unknown) => {
          if (over) return;
          cancel();
          reject(error);
        },
      );
    });

  // ── the sharing database ──────────────────────────────────────────────
  /** What the outbox has to hold now: the unconfirmed purchase changes. */
  const outboxOf = (room: Room): Map<string, ReadOutboxRecord> => {
    const wanted = new Map<string, ReadOutboxRecord>();
    // Kept as they are until this session has compared the event.
    for (const operationId of room.isolated) {
      const record = room.outbox.get(operationId);
      if (record) wanted.set(operationId, record);
    }
    const blocked = room.phase === "stopped";
    for (const itemId of room.active) {
      const sync = room.items.get(itemId);
      if (!sync) continue;
      const operations = sync.inflight
        ? [sync.inflight, ...sync.queued]
        : sync.queued;
      for (const operation of operations) {
        // Only the purchase record is kept for later (SHR-OFF-001).
        if (operation.kind !== "purchase") continue;
        const tries = room.tries.get(operation.operationId) ?? {
          createdAt: now(),
          attempts: 0,
          lastAttemptAt: null,
        };
        room.tries.set(operation.operationId, tries);
        const sent = room.sent.get(operation.operationId);
        wanted.set(operation.operationId, {
          schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
          operationId: operation.operationId,
          roomId: room.roomId,
          uid: room.uid,
          itemId: operation.itemId,
          kind: "purchase",
          fields: operation.fields,
          ...(operation.raise ? { raise: true as const } : {}),
          expectedVersion: operation.expectedVersion,
          state: blocked
            ? "blocked"
            : sent === "flying"
              ? "sending"
              : sent === "unknown"
                ? "outcome_unknown"
                : "queued",
          blockedCode: blocked ? (room.stopCode ?? "link") : null,
          ...tries,
        });
      }
    }
    return wanted;
  };
  /** Brings the stored outbox in line; resolves when it has been written. */
  const flushOutbox = (room: Room): Promise<void> => {
    room.outboxScheduled = false;
    const wanted = outboxOf(room);
    const records: ReadOutboxRecord[] = [];
    const removed: string[] = [];
    for (const [operationId, record] of wanted) {
      const stored = room.outbox.get(operationId);
      if (
        !stored ||
        stored.state !== record.state ||
        stored.blockedCode !== record.blockedCode ||
        stored.expectedVersion !== record.expectedVersion ||
        stored.attempts !== record.attempts
      )
        records.push(record);
    }
    for (const operationId of room.outbox.keys())
      if (!wanted.has(operationId)) {
        removed.push(operationId);
        room.sent.delete(operationId);
        room.tries.delete(operationId);
      }
    if (!records.length && !removed.length) return room.outboxWork;
    room.outbox = wanted;
    // A write that fails leaves the changes in this session's memory. After
    // a restart they are found as a difference and shown to the user.
    room.outboxWork = room.outboxWork
      .then(() => runtime.storeOutbox(records, removed))
      .catch(() => {});
    return room.outboxWork;
  };
  function scheduleOutbox(room: Room): void {
    if (room.outboxScheduled || !room.alive) return;
    room.outboxScheduled = true;
    later(room, () => void flushOutbox(room), 0);
  }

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
      createdByUid: record.createdByUid,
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
  /** Whether the room holds the item or is about to: it counts as one. */
  const countsInRoom = (sync: ItemSync | undefined): boolean =>
    sync !== undefined &&
    (serverState(sync) !== null || sync.inflight?.kind === "create");
  /**
   * How many items the room holds, with the adds on their way. `except`: an
   * item that is not counted (the one the question is asked for).
   */
  const liveItemCount = (room: Room, except?: ItemSync): number => {
    let count = 0;
    for (const sync of room.items.values())
      if (sync !== except && countsInRoom(sync)) count += 1;
    // What the check before saving let through and is not counted above: an
    // add that waits to be sent, or has not been found in the saved items.
    for (const itemId of room.admitted.keys()) {
      const sync = room.items.get(itemId);
      if (!sync || (sync !== except && !sync.server && !countsInRoom(sync)))
        count += 1;
    }
    return count;
  };
  /** Keeps the list of the member's unconfirmed adds for the next start. */
  const storeAdmitted = (room: Room): void => {
    void runtime
      .storeMemberAdds(room.roomId, room.uid, [...room.admitted.keys()])
      .catch(() => {
        // Without the record such an item cannot be sent after a reload; in
        // this session nothing changes.
      });
  };
  /** The item is no add on its way any more: confirmed, refused or gone. */
  const forgetAdmitted = (room: Room, itemId: string): void => {
    if (room.admitted.delete(itemId)) storeAdmitted(room);
  };
  /**
   * Brings the list of unconfirmed adds in line after a look at the saved
   * items: what the room knows by now, what left the device again, and what
   * never arrived in the saved items is dropped.
   */
  const pruneAdmitted = (room: Room, startup: boolean): void => {
    if (!room.admitted.size) return;
    let changed = false;
    for (const [itemId, entry] of room.admitted) {
      const here = room.lastSeen.has(itemId);
      if (here) entry.seen = true;
      if (
        room.items.get(itemId)?.server ||
        (!here &&
          (startup || entry.seen || now() - entry.at > ADMITTED_ADD_WAIT_MS))
      ) {
        room.admitted.delete(itemId);
        changed = true;
      }
    }
    if (changed) storeAdmitted(room);
  };
  /**
   * Whether the item is one this device's account added to the room: the
   * server says so, or, before the server has answered, the check before
   * saving let it through as this account's add. A member who is not the
   * host changes and deletes such an item as the host does (SHR-ADD-004);
   * every other item's content is the host's.
   */
  const owns = (room: Room, sync: ItemSync): boolean =>
    sync.server
      ? sync.server.createdByUid === room.uid
      : room.admitted.has(sync.itemId);
  /**
   * Whether this device's account holds the item for another member: it
   * received the item in a handoff, or took it over, and has not dealt with
   * it (SHR-DEC-262, 267). While it does, a member who is not the host
   * changes the content of an item it did not add, but not the day and not
   * the protection level, and does not delete it.
   */
  const holds = (room: Room, itemId: string): boolean =>
    entrustedHolderUid(room.handoffs?.view(), itemId) !== null;
  /**
   * The member the server takes the item as held from by this account, or
   * null: an edit of the item's content that is sent names this member.
   */
  const heldFrom = (room: Room, itemId: string): string | null =>
    acceptedHolderUid(room.handoffs?.view(), room.uid, itemId);
  /**
   * How many items the account has added to the room, deleted ones and
   * those on their way included (SHR-ADD-005). The member document holds the
   * list; an add of this session may not be in it yet.
   */
  const ownAddedCount = (room: Room, except?: ItemSync): number => {
    const listed = new Set(
      room.members.find((member) => member.uid === room.uid)?.addedItemIds,
    );
    const ids = new Set(listed);
    for (const sync of room.items.values())
      if (
        sync.server
          ? sync.server.createdByUid === room.uid
          : sync.inflight?.kind === "create" ||
            sync.queued.some((operation) => operation.kind === "create")
      )
        ids.add(sync.itemId);
    for (const itemId of room.admitted.keys()) ids.add(itemId);
    // Its own add, when it only waits to be sent, is not counted against it.
    if (except && !except.server && !listed.has(except.itemId))
      ids.delete(except.itemId);
    return ids.size;
  };
  /**
   * Whether the room can take one more item, and one more of this account.
   * `adding`: the item the question is asked for; its own add, when it
   * waits to be sent, is not counted against it.
   */
  const addLimit = (
    room: Room,
    adding?: ItemSync,
  ): "room-limit" | "own-limit" | null =>
    liveItemCount(room, adding) >= SHARING_LIMITS.roomItemCount
      ? "room-limit"
      : room.role !== "host" &&
          ownAddedCount(room, adding) >= SHARING_LIMITS.memberAddedItemCount
        ? "own-limit"
        : null;
  /**
   * On a device that is not the host's: whether a change that is more than
   * the purchase record may go to the room (SHR-ADD-001, SHR-ADD-004,
   * SHR-ADD-011).
   *
   * - An add: an item the check before saving let through as this account's
   *   add, one item per save, added in the app (`admitMemberAdd`). Several
   *   such adds may be on their way at once; each is sent by itself. What
   *   was not let through there (several new items of one save: an import,
   *   a restored file; the extra items of an event that was linked to the
   *   room) is not sent.
   * - A change or a delete: of an item the account added itself. Where the
   *   item came from stays as it is; the rules refuse a change of it.
   * - A change of an item the account holds for another member (`held`;
   *   SHR-DEC-262): not a delete, and neither the day nor the protection
   *   level (SHR-DEC-265, 266). The raise of the level that goes with a
   *   purchase is no change of it here: it travels with the purchase record.
   */
  const memberMayChange = (
    room: Room,
    sync: ItemSync,
    base: ItemState,
    local: ItemState,
    held: boolean,
  ): boolean => {
    if (base === null)
      return (
        local !== null &&
        local.source === "app" &&
        room.admitted.has(sync.itemId)
      );
    const provenanceKept =
      local !== null &&
      local.source === base.source &&
      local.sheetIdentityFingerprint === base.sheetIdentityFingerprint;
    if (owns(room, sync)) return local === null || provenanceKept;
    return (
      held &&
      provenanceKept &&
      local.eventDate === base.eventDate &&
      (local.protectionLevel === base.protectionLevel ||
        isProtectionRaise(base, local))
    );
  };
  const attend = (
    room: Room,
    sync: ItemSync,
    kind: SyncAttentionKind,
    device: ItemState,
    changes: readonly ItemFieldChange[],
  ): void => {
    // What this device may send again: everything on the host's device, for
    // an item the account added itself and for one it holds for another
    // member; the purchase record otherwise.
    const sendable =
      room.role === "host" || owns(room, sync) || holds(room, sync.itemId)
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
        (kind === "conflict" || kind === "held" || kind === "offline") &&
        sendable.length > 0,
    });
  };
  /** Attention kinds whose changes are told from `view` each time. */
  const followsView = (kind: SyncAttentionKind | undefined): boolean =>
    kind === "held" || kind === "offline";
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
  /**
   * Whether the server holds what the changes make of an item, as far as
   * this device has a say in it. A raise of the protection is not asked
   * about (SHR-DEV-003). Neither is, on a device that is not the host's, a
   * difference in the fields a device is restored from (SHR-DEV-002): there
   * the room's values stand, except for an item the account added itself.
   * For an item the account holds for another member, the URL is the
   * device's to change as well (SHR-DEC-266); the rest of those fields is
   * the room's.
   */
  const serverHolds = (
    room: Room,
    sync: ItemSync,
    changes: readonly ItemFieldChange[],
  ): boolean => {
    const server = serverState(sync);
    const all = room.role === "host" || owns(room, sync);
    const roomFields = holds(room, sync.itemId)
      ? HOLDER_KEPT_RESTORED_FIELD_NAMES
      : RESTORED_FIELD_NAMES;
    return sameState(
      applyChanges(
        server,
        changes
          .filter(
            (change) =>
              all || !changesRestoredFieldsOnly(change, server, roomFields),
          )
          .map(withoutRaise),
      ),
      server,
    );
  };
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

  const standingOf = (state: PurchaseStanding): PurchaseStanding => ({
    purchaseStatus: state.purchaseStatus,
    limitedPurchasedQuantity: state.limitedPurchasedQuantity ?? null,
  });
  const sameStanding = (a: PurchaseStanding, b: PurchaseStanding): boolean =>
    a.purchaseStatus === b.purchaseStatus &&
    (a.limitedPurchasedQuantity ?? null) ===
      (b.limitedPurchasedQuantity ?? null);

  /** A change of this device, found in the saved items: what to send. */
  const generate = (
    room: Room,
    sync: ItemSync,
    base: ItemState,
    local: ItemState,
  ): void => {
    let changes = diffItemChanges(base, local);
    // Asked before the change of the purchase state is counted below: an
    // edit that also deals with the item is still one of its holder.
    const held = room.role !== "host" && holds(room, sync.itemId);
    if (base !== null && local !== null) {
      // What the user changed now: from the state the item was last put to
      // in this session (the server may hold an older one for a while, so a
      // price alone is no change of the purchase state), or else from what
      // the server holds.
      const before = room.purchaseSeen.get(sync.itemId) ?? standingOf(base);
      const after = standingOf(local);
      if (!sameStanding(before, after)) {
        room.purchaseSeen.set(sync.itemId, after);
        // Where the user last was, as far as the purchase records tell.
        room.purchaseChangedAt.set(sync.itemId, now());
        // If the user has dealt with the item once the state rests (it was
        // bought, sold out or absent), a handoff this account holds it in
        // trust by is over (SHR-HAND-010), whatever becomes of the change
        // itself. Putting it off or back to "未購入" is not that
        // (SHR-DEC-107), neither is buying a part of it (SHR-DEC-122), and
        // neither is a price or a note alone.
        room.handoffs?.purchaseChanged(sync.itemId, before, after);
      }
    }
    // A device that is not the host's sends the purchase record, its own add,
    // the changes of what it added (`sharing-fs-v3`) and the changes of what
    // it holds for another member (`sharing-fs-v4`); those go the way of the
    // host's changes below.
    const whole =
      room.role === "host" ||
      (changes.some((change) => change.kind !== "purchase") &&
        memberMayChange(room, sync, base, local, held));
    if (!whole) {
      const purchases = changes.filter((change) => change.kind === "purchase");
      if (purchases.length !== changes.length) {
        // The content of an item another account added is the host's, and
        // so is adding several items at once: this part is undone here.
        const kept =
          base &&
          local &&
          isValidSharedItem({ ...base, ...purchaseFieldsOf(local) });
        // A level the app raised by itself, with the purchase it belonged to
        // taken back before it was sent, is undone without a word: the user
        // changed nothing of the content (SHR-DEV-003).
        const told = changes.some(
          (change) =>
            change.kind !== "purchase" &&
            !changesRestoredFieldsOnly(change, base),
        );
        changes = kept ? purchases : [];
        sync.revert = true;
        room.needsApply.add(sync.itemId);
        scheduleApply(room);
        if (told) notify(MEMBER_CONTENT_NOTICE, "warning");
      } else if (sync.revert) {
        // The content was undone before the purchase record was sent: only
        // the purchase record differs now, so nothing is left to undo. With
        // the mark left standing the item would be held to `view` instead of
        // the server from here on, and would not follow the room any more.
        sync.revert = false;
      }
    } else if (
      (local !== null && !isValidSharedItem(local)) ||
      // The room holds 600 items, or this member has added its 50
      // (SHR-ADD-005): the add is not started.
      (base === null &&
        local !== null &&
        !sync.inflight &&
        addLimit(room, sync) !== null)
    ) {
      hold(room, sync, "unshareable", local, []);
      notify(UNSHAREABLE_NOTICE, "warning");
      return;
    } else if (
      room.phase !== "live" &&
      changes.some((change) => change.kind !== "purchase")
    ) {
      // Only the purchase record waits for the server by itself
      // (SHR-OFF-001). A change of the content made while the server cannot
      // be reached is sent once the user has seen it next to the server's.
      hold(room, sync, "offline", local, heldChanges(sync, local));
      notify(OFFLINE_CONTENT_NOTICE, "warning");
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

  /**
   * The local item without the raise of the level the app made with a change
   * of the quantity, on a device whose account holds the item for another
   * member; null when the item holds no such raise. The rules take no change
   * of the level from that account (SHR-DEC-265), so the raise is never
   * sent: the quantity goes, and the level stays the room's.
   */
  const withoutHolderQuantityRaise = (
    room: Room,
    sync: ItemSync,
    local: ItemState,
  ): ItemState => {
    if (room.role === "host" || owns(room, sync) || !holds(room, sync.itemId))
      return null;
    const base = sync.inflight
      ? applyItemChange(sync.view.fields, sync.inflight)
      : sync.view.fields;
    return base !== null && local !== null && isQuantityRaise(base, local)
      ? { ...local, protectionLevel: base.protectionLevel }
      : null;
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
    const lowered = withoutHolderQuantityRaise(room, sync, local);
    if (lowered) {
      // The level goes back to the room's first, as a change of the local
      // event; the look at the saved items after that sends the quantity.
      room.reapply.set(itemId, lowered);
      scheduleApply(room);
      return;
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
        if (attention && followsView(attention.kind))
          attend(room, sync, attention.kind, local, heldChanges(sync, local));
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
      // The item is back at what the server holds: a change of its purchase
      // state that is not judged yet ends there.
      const seen = room.purchaseSeen.get(itemId);
      if (seen && local) {
        const after = standingOf(local);
        if (!sameStanding(seen, after)) {
          room.purchaseSeen.set(itemId, after);
          room.handoffs?.purchaseChanged(itemId, null, after);
        }
      }
      dropQueued(room, sync);
      sync.revert = false;
      reconcile(room, sync, local);
      return;
    }
    if (startup) {
      if (sync.inflight || sync.queued.length) {
        // The operations of the stored outbox account for what this device
        // holds: they go on as they are, under their own IDs.
        if (sameState(local, applyChanges(base, sync.queued))) {
          room.active.add(itemId);
          return;
        }
        // The outbox does not hold the device's last change (the tab ended
        // before it was stored): nothing of it is sent before the user has
        // seen both values.
        sync.inflight = null;
        dropQueued(room, sync);
      }
      // The server already holds what this device holds: nothing to send.
      if (sameState(local, serverState(sync))) reconcile(room, sync, local);
      else {
        const changes = heldChanges(sync, local);
        if (serverHolds(room, sync, changes)) {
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
    if (room.frozen) {
      // The room ended for this device: what changes here from now on is not
      // collected for it. If the room is ever followed again, the session
      // starts anew and shows what differs.
      room.lastList = list;
      return true;
    }
    const seen = new Map<string, ShoppingItem>();
    // What is left of a paused member's list is counted from the purchase
    // states this device holds (protocol 5.12).
    let purchaseMoved = false;
    for (const item of list) {
      seen.set(item.id, item);
      const last = room.lastSeen.get(item.id);
      if (last?.purchaseStatus !== item.purchaseStatus) purchaseMoved = true;
      if (startup || last !== item) evaluate(room, item.id, item, startup);
    }
    for (const itemId of startup ? room.items.keys() : room.lastSeen.keys())
      if (!seen.has(itemId)) evaluate(room, itemId, null, startup);
    room.lastSeen = seen;
    room.lastList = list;
    pruneAdmitted(room, startup);
    if (purchaseMoved) room.handoffs?.changed();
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
        add(itemId, local, keepPurchase ? withPurchaseOf(base, local) : base);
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
    // The server has answered for it: the outcome is known.
    room.sent.delete(operation.operationId);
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
    // The server has answered for the add: taken, it says whose item it is;
    // not taken, the item is none of this account. Either way only what the
    // server says of the item counts from now on (`owns`).
    if (operation.kind === "create") forgetAdmitted(room, sync.itemId);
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
      if (touched && serverHolds(room, sync, touched))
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
      // The rules let every account that is logged in read the switch. A
      // refusal here means the server lets nothing through (the rules that
      // deny everything, deployed for a stop): the room is not over for this
      // member, and it is named as the operator's stop.
      const gate = await room.server.getRuntimeGate().catch((error) => {
        throw codeOf(error) === "not_authorized"
          ? new SharingServerError("sharing_disabled")
          : error;
      });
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
  /** Waits, then sends again: the same operations, under the same IDs. */
  const retrySend = (room: Room, quota: boolean): void => {
    if (quota) room.quotaUntil = now() + QUOTA_RETRY_MS;
    room.sendDelay = quota
      ? QUOTA_RETRY_MS
      : Math.min(
          RETRY_MAX_MS,
          room.sendDelay ? room.sendDelay * 2 : RETRY_FIRST_MS,
        );
    setPhase(room, "reconnecting");
    room.cancelSend?.();
    room.cancelSend = later(
      room,
      () => {
        room.cancelSend = null;
        void pump(room);
      },
      quota ? room.sendDelay : jittered(room.sendDelay),
    );
    publish();
  };
  /** Whether the account of the room is still the one logged in. */
  const sameAccount = (room: Room): boolean =>
    dependencies.session()?.uid === room.uid;
  /**
   * Why the server refused a write of a handoff that the document itself
   * allows (protocol 5.11, 8): the room or the membership, as for any other
   * write; then the other side the offer names, who must be a member of the
   * room at that moment (SHR-DEC-065).
   */
  const handoffRefusal = async (
    room: Room,
    error: unknown,
    counterpartUid: string | null,
  ): Promise<SharingServerError> => {
    const cause = await findStopCause(room);
    if (cause) return new SharingServerError(cause);
    if (counterpartUid !== null)
      try {
        const document = await room.server.getRoom(room.roomId);
        if (document && !document.memberUids.includes(counterpartUid))
          return new SharingServerError("handoff_target_gone");
      } catch {
        // Not found out: the refusal stays without a reason.
      }
    return isSharingServerError(error)
      ? error
      : new SharingServerError("not_authorized");
  };
  /** No room of that ID is followed here, or it follows no handoffs. */
  const handoffsUnavailable = (): SharingServerError => {
    const error = new SharingServerError("network");
    error.notApplied = true;
    return error;
  };
  const sendFailed = async (
    room: Room,
    error: unknown,
    operations: readonly ItemOperation[],
    unknownBefore: ReadonlySet<string>,
  ): Promise<void> => {
    // A failure of the network after the request left: the server may hold
    // the operations or not. Any other failure wrote nothing.
    const lost = !isSharingServerError(error)
      ? true
      : error.code === "network" && !error.notApplied;
    for (const { operationId } of operations) {
      // An answer that came late has settled it meanwhile.
      if (room.sent.get(operationId) !== "flying") continue;
      if (lost || unknownBefore.has(operationId))
        room.sent.set(operationId, "unknown");
      else room.sent.delete(operationId);
    }
    publish();
    // A room that stopped while the request was on its way stays stopped.
    if (room.phase === "stopped") return;
    let code = codeOf(error);
    if (
      code === "not_authenticated" &&
      sameAccount(room) &&
      room.authRetries < AUTH_RETRY_LIMIT
    ) {
      // The SDK renews an expired login by itself: the same operations are
      // sent again after it.
      room.authRetries += 1;
      retrySend(room, false);
      return;
    }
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
      retrySend(room, code === "quota_exceeded");
      return;
    }
    stopRoom(room, code);
  };
  async function pump(room: Room): Promise<void> {
    if (room.sending || !room.ready || !room.alive || room.phase === "stopped")
      return;
    // After the free quota ran out nothing is sent before the wait is over,
    // whatever the user changes meanwhile; the timer of the wait sends it.
    if (room.quotaUntil !== null && room.quotaUntil > now()) return;
    const operations: ItemOperation[] = [];
    const limit = room.solo ? 1 : ROOM_SETTINGS.itemBatchSize;
    // A member who is not the host adds one item per request: the write
    // also changes the account's own member document, which takes one ID at
    // a time (protocol 5.5). Such an add goes first, by itself.
    const alone =
      room.role === "host"
        ? undefined
        : [...room.active].find(
            (itemId) =>
              (
                room.items.get(itemId)?.inflight ??
                room.items.get(itemId)?.queued[0]
              )?.kind === "create",
          );
    let heldEdits = 0;
    for (const itemId of alone === undefined ? room.active : [alone]) {
      const sync = room.items.get(itemId);
      if (!sync) {
        room.active.delete(itemId);
        continue;
      }
      const coming = sync.inflight ?? sync.queued[0];
      if (!coming) {
        room.active.delete(itemId);
        continue;
      }
      // The edit of an item this account holds for another member names who
      // it is held from, as it is at this moment: the rules read that handoff
      // (SHR-DEC-262, 268). Each is one more document for the rules of the
      // request, so only so many go at once (protocol 6.3); the rest follows
      // with the next request.
      const from =
        coming.kind === "content" && room.role !== "host" && !owns(room, sync)
          ? heldFrom(room, itemId)
          : null;
      if (from !== null && heldEdits >= HELD_EDIT_BATCH_LIMIT) continue;
      if (!sync.inflight) {
        sync.queued.shift();
        coming.expectedVersion =
          coming.kind === "create" ? 0 : sync.view.version;
        sync.inflight = coming;
      }
      if (from === null) delete coming.heldFromUid;
      else {
        coming.heldFromUid = from;
        heldEdits += 1;
      }
      operations.push(coming);
      if (operations.length >= limit) break;
    }
    if (!operations.length) {
      // What waited for a retry was settled in another way (an answer that
      // came late): with the listeners attached, nothing is waited for.
      if (room.listening && room.phase === "reconnecting") {
        room.cancelSend?.();
        room.cancelSend = null;
        room.sendDelay = 0;
        room.quotaUntil = null;
        setPhase(room, "live");
      }
      finishBurst(room);
      publish();
      return;
    }
    room.sending = true;
    const unknownBefore = new Set<string>();
    const time = now();
    for (const operation of operations) {
      const { operationId } = operation;
      if (room.sent.get(operationId) === "unknown")
        unknownBefore.add(operationId);
      room.sent.set(operationId, "flying");
      if (operation.kind !== "purchase") continue;
      const tries = room.tries.get(operationId);
      room.tries.set(operationId, {
        createdAt: tries?.createdAt ?? time,
        attempts: (tries?.attempts ?? 0) + 1,
        lastAttemptAt: time,
      });
    }
    const landed = (operationId: string): void => {
      if (room.sent.get(operationId) !== "flying") return;
      if (unknownBefore.has(operationId)) room.sent.set(operationId, "unknown");
      else room.sent.delete(operationId);
    };
    publish();
    // The outbox says "on its way" before the request leaves: a tab that
    // ends now finds the operation again as one without an answer.
    await flushOutbox(room);
    if (!room.alive) return;
    // The room may have stopped while the outbox was being written.
    if ((room.phase as RoomSyncPhase) === "stopped") {
      room.sending = false;
      for (const operation of operations) landed(operation.operationId);
      publish();
      return;
    }
    let results: ItemOperationResult[];
    try {
      results = await withTimeout(
        room,
        room.server.commitItemOperations(
          room.roomId,
          room.uid,
          operations,
          room.role,
        ),
        SEND_TIMEOUT_MS,
        (late) => {
          // The answer came after all: it settles what it names.
          for (const result of late) settle(room, result);
          publish();
          schedulePump(room);
        },
      );
    } catch (error) {
      room.sending = false;
      if (room.alive) await sendFailed(room, error, operations, unknownBefore);
      return;
    }
    room.sending = false;
    if (!room.alive) return;
    room.denials = 0;
    room.sendDelay = 0;
    room.authRetries = 0;
    room.cancelSend?.();
    room.cancelSend = null;
    for (const result of results) settle(room, result);
    if (room.listening) {
      room.quotaUntil = null;
      setPhase(room, "live");
    }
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
  /** A change of another member that arrived, as the notices tell it. */
  interface ArrivedChange {
    record: ServerItemRecord;
    before: ServerItemRecord | null;
    /**
     * The item was deleted while an execute list of this device held it: the
     * notice says so, on the screen as well (SHR-DEC-257).
     */
    held: boolean;
    /**
     * It arrived without a notice, while the app was closed: the screen says
     * it when the event opens (SHR-DEC-272).
     */
    missed?: boolean;
  }
  // An item that left this device's execute list is said on the screen too.
  const leftOwnList = (room: Room, missed = false) => ({
    roomId: room.roomId,
    announce: true,
    ...(missed ? { missed: true } : {}),
  });
  const announceOne = (
    room: Room,
    uid: string,
    name: string,
    { record, before, held, missed }: ArrivedChange,
  ): void => {
    const label = labelOf(record.fields);
    const kind = record.lastOperationKind;
    const status = record.fields.purchaseStatus;
    if (kind === "delete") {
      notify(
        itemDeletedNotice(name, label, held),
        "info",
        held ? leftOwnList(room, missed) : undefined,
      );
      return;
    }
    if (kind !== "purchase") {
      notify(
        kind === "create"
          ? `${name}さんが「${label}」を追加しました。`
          : `${name}さんが「${label}」の内容を変更しました。`,
        "info",
      );
      return;
    }
    if (!before || before.fields.purchaseStatus !== status) {
      // Stepping an item through the statuses leaves one notice, the last
      // (SHR-DEC-146).
      notify(
        `${name}さんが「${label}」を「${PURCHASE_STATUS_LABELS[status]}」にしました。`,
        "info",
        {
          replaceKey: `purchase-status:${room.roomId}:${record.itemId}:${uid}`,
        },
      );
      return;
    }
    // The status is the same: the count bought of a limited item is told as
    // such, not as "the price or the memo" (SHR-DEC-145).
    const bought = record.fields.limitedPurchasedQuantity;
    notify(
      bought !== null && bought !== before.fields.limitedPurchasedQuantity
        ? `${name}さんが「${label}」の購入数を ${bought}/${record.fields.quantity} に変更しました。`
        : `${name}さんが「${label}」の金額またはメモを変更しました。`,
      "info",
    );
  };
  const announce = (room: Room, changed: readonly ArrivedChange[]): void => {
    const byAuthor = new Map<string, ArrivedChange[]>();
    for (const entry of changed) {
      const list = byAuthor.get(entry.record.updatedByUid) ?? [];
      list.push(entry);
      byAuthor.set(entry.record.updatedByUid, list);
    }
    for (const [uid, entries] of byAuthor) {
      const name = nameOf(room, uid);
      // What arrived together is summed up by what was done: a deletion is
      // not told as a change (SHR-DEC-258).
      const deleted = entries.filter(
        (entry) => entry.record.lastOperationKind === "delete",
      );
      const added = entries.filter(
        (entry) => entry.record.lastOperationKind === "create",
      );
      const other = entries.filter(
        (entry) =>
          entry.record.lastOperationKind !== "delete" &&
          entry.record.lastOperationKind !== "create",
      );
      if (deleted.length > 1) {
        const heldCount = deleted.filter((entry) => entry.held).length;
        notify(
          itemsDeletedNotice(name, deleted.length, heldCount),
          "info",
          heldCount > 0
            ? leftOwnList(
                room,
                deleted.some((entry) => entry.missed),
              )
            : undefined,
        );
      }
      if (added.length > 1)
        notify(itemsAddedNotice(name, added.length), "info");
      if (other.length > 1)
        notify(itemsChangedNotice(name, other.length), "info");
      for (const group of [deleted, added, other])
        if (group.length === 1) announceOne(room, uid, name, group[0]);
    }
  };
  /**
   * What arrives without a notice says nothing of the changes of others, with
   * one exception: an item that was deleted while an execute list of this
   * device held it. The user finds the list shorter, so it is told as soon as
   * the room is ready and the names of its members are known, with the words
   * of a deletion that arrives while the app is open (SHR-DEC-272).
   */
  const tellMissedDeletions = (room: Room): void => {
    if (!room.ready || !room.membersKnown || !room.missedDeletions.length)
      return;
    const missed = room.missedDeletions;
    room.missedDeletions = [];
    announce(
      room,
      missed.map((record) => ({
        record,
        before: null,
        held: true,
        missed: true,
      })),
    );
  };
  const itemsArrived = (
    room: Room,
    records: readonly ServerItemRecord[],
    quiet: boolean,
  ): void => {
    const changed: ArrivedChange[] = [];
    // What this device's execute lists hold before the records are applied:
    // a deleted item leaves them with the reconciling below. Read once, and
    // only when another member deleted something.
    let ownLists: ReadonlySet<string> | null | undefined;
    const heldHere = (itemId: string): boolean => {
      if (ownLists === undefined) {
        const lists = dependencies.shared?.application.readEventMaps(
          room.eventName,
        )?.executeModeItems;
        ownLists = lists ? new Set(Object.values(lists).flat()) : null;
      }
      return ownLists?.has(itemId) ?? false;
    };
    for (const record of records) {
      const sync = itemOf(room, record.itemId);
      const before = sync.server;
      const merged = mergeRecord(sync, record);
      if (merged === "older") continue;
      room.marksDirty = true;
      // The room knows the item: whose it is, the server says from now on.
      forgetAdmitted(room, record.itemId);
      if (merged === "newer" && record.updatedByUid !== room.uid) {
        const held =
          record.lastOperationKind === "delete" && heldHere(record.itemId);
        if (!quiet) changed.push({ record, before, held });
        else if (held) room.missedDeletions.push(record);
      }
      if (!room.ready) continue;
      const local = localState(room.lastSeen.get(record.itemId));
      const attention = room.attention.get(record.itemId);
      if (sync.held && sameState(local, serverState(sync))) {
        sync.held = false;
        room.attention.delete(record.itemId);
      } else if (sync.held && attention && followsView(attention.kind))
        // The fields that fit depend on what the server holds.
        attend(room, sync, attention.kind, local, heldChanges(sync, local));
      else if (attention)
        room.attention.set(record.itemId, {
          ...attention,
          server: serverState(sync),
          serverChangedByUid: record.purchaseUpdatedByUid,
        });
      reconcile(room, sync, local);
    }
    if (changed.length) announce(room, changed);
    tellMissedDeletions(room);
    // An item that arrived or was deleted gets or loses its mark.
    if (records.length) schedulePlacements(room);
    // A handoff of an item that arrived is used, one of a deleted item not.
    if (records.length) room.handoffs?.changed();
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
    const uidsBefore = room.members.map((member) => member.uid).join("\n");
    room.members = members;
    room.membersKnown = true;
    room.marksDirty = true;
    tellMissedDeletions(room);
    contacted(room);
    // The routes of whoever joined are followed, those of whoever left not.
    if (
      placementStore &&
      members.map((member) => member.uid).join("\n") !== uidsBefore
    )
      applyRouteWatch(room);
    schedulePlacements(room);
    // A handoff whose parties are not all members is not used.
    room.handoffs?.changed();
    room.pauses?.changed();
    publish();
  };

  // ── the connection of one room ────────────────────────────────────────
  const detach = (room: Room): void => {
    for (const release of room.detach.splice(0)) release();
  };
  const cancelRetries = (room: Room): void => {
    room.cancelConnect?.();
    room.cancelConnect = null;
    room.cancelSend?.();
    room.cancelSend = null;
  };
  function stopRoom(room: Room, code: SharingServerErrorCode | null): void {
    detach(room);
    cancelRetries(room);
    room.stopCode = code;
    room.listening = false;
    room.quotaUntil = null;
    // After a stop that is not lifted by waiting, nothing this session holds
    // is sent as it is (SHR-OFF-006): the outbox keeps it as blocked, and a
    // session that follows the room again starts from the beginning.
    if (!isResumableStop(code)) room.frozen = true;
    // A stopped room shows no marks and hides nothing. Once the room is over
    // for this device, the kept copy of the members' routes is deleted too.
    room.placements = null;
    if (placementStore && roomHasEnded(code)) {
      room.placementLive = false;
      room.placementRestored = null;
      room.placementIndex = null;
      room.placementCopy = null;
      void placementStore
        .storePlacementSnapshot(room.roomId, null)
        .catch(() => {});
    }
    // The handoffs stay as last received; they go once the room is over.
    room.handoffs?.stopped(roomHasEnded(code));
    room.pauses?.stopped(roomHasEnded(code));
    setPhase(room, "stopped");
    publish();
  }
  const retryConnect = (room: Room, quota: boolean): void => {
    detach(room);
    room.listening = false;
    // Several listeners end together: one wait serves them all.
    if (room.cancelConnect && !quota) return;
    if (quota) room.quotaUntil = now() + QUOTA_RETRY_MS;
    // After the free quota ran out, receiving waits as long as sending does.
    room.connectDelay = quota
      ? QUOTA_RETRY_MS
      : Math.min(
          RETRY_MAX_MS,
          room.connectDelay ? room.connectDelay * 2 : RETRY_FIRST_MS,
        );
    setPhase(room, "reconnecting");
    room.cancelConnect?.();
    room.cancelConnect = later(
      room,
      () => {
        room.cancelConnect = null;
        void connect(room);
      },
      quota ? room.connectDelay : jittered(room.connectDelay),
    );
    publish();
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
    if (
      code === "not_authenticated" &&
      sameAccount(room) &&
      room.authRetries < AUTH_RETRY_LIMIT
    ) {
      // The SDK renews an expired login by itself; tried again after it.
      room.authRetries += 1;
      code = "network";
    }
    if (code === "network" || code === "quota_exceeded")
      retryConnect(room, code === "quota_exceeded");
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
    contacted(room);
    room.connectDelay = 0;
    room.authRetries = 0;
    room.listening = true;
    if (!room.ready) {
      // Compared at the start with the stored records, before the server was
      // reached.
      const early = room.scanned;
      if (!early) {
        // The event is not here (deleted in another way than through the
        // app), or it holds none of the items the server holds: the room has
        // stopped.
        if (!scan(room, true)) return;
        room.scanned = true;
      }
      room.ready = true;
      // What an earlier session left blocked for good is given up now: the
      // event has just been compared with the server, and what still differs
      // waits for the user's answer.
      room.isolated.clear();
      gaveUp.delete(room.roomId);
      for (const sync of room.items.values()) {
        const item = room.lastSeen.get(sync.itemId) ?? null;
        const attention = room.attention.get(sync.itemId);
        if (early && sync.held && attention?.kind === "held") {
          // A question asked from the stored records: it is asked again of
          // what the server holds now, which may have settled it.
          sync.held = false;
          room.attention.delete(sync.itemId);
          evaluate(room, sync.itemId, item, true);
          continue;
        }
        const local = localState(item);
        if (early && sync.held && attention && followsView(attention.kind))
          attend(room, sync, attention.kind, local, heldChanges(sync, local));
        reconcile(room, sync, local);
      }
      tellMissedDeletions(room);
    }
    if (!room.sendDelay) {
      room.quotaUntil = null;
      setPhase(room, "live");
    }
    publish();
    schedulePump(room);
  };
  async function connect(room: Room): Promise<void> {
    detach(room);
    room.cancelConnect?.();
    room.cancelConnect = null;
    // Before the server is asked: the event must be the room's (design 5.1).
    // A room that stopped for its event starts anew (`recheckLink`), not here.
    // So does one that stopped for good (`refresh`).
    if (room.linkStop || room.frozen) return;
    if (!linkHolds(room, application.readItems(room.eventName))) return;
    // A later call takes over from one that is still waiting for the server.
    const attempt = ++room.connectAttempt;
    const current = (): boolean =>
      room.alive && !room.linkStop && attempt === room.connectAttempt;
    let document: RoomDocument | null;
    try {
      if (!room.gateChecked) {
        // Once for each start of the sync: with the server's switch closed,
        // nothing is received either, and the reason is shown.
        const gate = await room.server.getRuntimeGate();
        if (!current()) return;
        if (!gate?.writesEnabled) {
          stopRoom(room, "sharing_disabled");
          return;
        }
        if (!gate.protocolVersions.includes(SHARING_PROTOCOL_VERSION)) {
          stopRoom(room, "protocol_mismatch");
          return;
        }
        room.gateChecked = true;
      }
      document = await room.server.getRoom(room.roomId);
    } catch (error) {
      if (current()) await connectionFailed(room, error);
      return;
    }
    if (!current()) return;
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
          contacted(room);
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
    if (room.handoffs) room.detach.push(room.handoffs.connect());
    if (room.pauses) room.detach.push(room.pauses.connect());
  }
  /**
   * A request made anyway (the heartbeat) or for this purpose (one read of
   * the room) that did not reach the server: the room waits for the
   * connection, and says so, without waiting for the listeners to notice.
   */
  const unreachable = (room: Room, error: unknown): void => {
    if (!room.alive || room.phase !== "live") return;
    if (codeOf(error) === "network") void connectionFailed(room, error);
  };
  const heartbeat = (room: Room): void => {
    later(
      room,
      () => {
        if (room.phase === "live" && visible())
          void withTimeout(
            room,
            room.server.touchMember(room.roomId, room.uid),
            PROBE_TIMEOUT_MS,
          ).then(
            () => contacted(room),
            (error: unknown) => unreachable(room, error),
          );
        heartbeat(room);
      },
      HEARTBEAT_MS,
    );
  };
  /** Asks the server whether it can be reached, with one read of the room. */
  const probe = (room: Room): void => {
    if (!room.alive || room.phase !== "live" || room.probing) return;
    room.probing = true;
    room.lastProbeAt = now();
    void withTimeout(room, room.server.getRoom(room.roomId), PROBE_TIMEOUT_MS)
      .then(
        (document) => {
          if (!room.alive || room.phase !== "live") return;
          contacted(room);
          const code = roomStopCode(document, room.uid, now());
          if (code) stopRoom(room, code);
        },
        (error: unknown) => {
          // A refusal is the listeners' to explain; only the network counts.
          unreachable(room, error);
        },
      )
      .then(() => {
        room.probing = false;
      });
  };
  /** Asks every `PROBE_INTERVAL_MS`, while the screen is open. */
  const watchConnection = (room: Room): void => {
    later(
      room,
      () => {
        if (visible()) probe(room);
        watchConnection(room);
      },
      PROBE_INTERVAL_MS,
    );
  };
  /** The server may be reachable again: the waiting is cut short. */
  const retryNow = (room: Room): void => {
    if (!room.alive || room.phase !== "reconnecting") return;
    // The wait after the free quota ran out is not cut short.
    if (room.quotaUntil !== null && room.quotaUntil > now()) return;
    cancelRetries(room);
    room.connectDelay = 0;
    room.sendDelay = 0;
    if (room.listening) void pump(room);
    else void connect(room);
  };
  const hinted = (hint: ConnectivityHint): void => {
    for (const room of [...rooms.values()]) {
      if (hint === "offline") probe(room);
      else if (room.phase === "reconnecting") retryNow(room);
      else if (
        hint === "visible" &&
        now() - room.lastProbeAt >= PROBE_MIN_GAP_MS
      )
        // After a sleep the timers and the listeners may be behind.
        probe(room);
    }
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
      scanned: false,
      items: new Map(),
      active: new Set(),
      attention: new Map(),
      members: [],
      membersKnown: false,
      lastList: null,
      lastSeen: new Map(),
      admitted: new Map(),
      ownItemIds: NO_OWN_ITEMS,
      purchaseChangedAt: new Map(),
      purchaseSeen: new Map(),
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
      creators: new Map(),
      marksDirty: false,
      missedDeletions: [],
      lastConfirmedAt: null,
      shared: null,
      hostState: null,
      handoffs: null,
      pauses: null,
      outbox: new Map(),
      outboxWork: Promise.resolve(),
      outboxScheduled: false,
      isolated: new Set(),
      unreadableOutbox: 0,
      sent: new Map(),
      tries: new Map(),
      frozen: false,
      gateChecked: false,
      quotaUntil: null,
      authRetries: 0,
      probing: false,
      lastProbeAt: 0,
      cancelConnect: null,
      cancelSend: null,
      connectAttempt: 0,
      placements: null,
      placementIndex: null,
      placementLive: false,
      placementScheduled: false,
      placementStoredAt: 0,
      placementCopy: null,
      contactAt: null,
      ownExecute: null,
      placementRestored: null,
    };
    const retryWait = (error: unknown, backoff: number): number => {
      if (!isSharingServerError(error, "quota_exceeded"))
        return jittered(backoff);
      room.quotaUntil = now() + QUOTA_RETRY_MS;
      publish();
      return QUOTA_RETRY_MS;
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
          later: (work, ms) => void later(room, work, ms),
          retryWait,
          publish,
          notify,
          listenerFailed: (error) => void connectionFailed(room, error),
          routesWatched: (delivered) => {
            if (delivered) contacted(room);
            schedulePlacements(room);
            // Whether a member holds an item is read from these routes.
            room.handoffs?.changed();
          },
          daysChanged: () => {
            room.handoffs?.changed();
            room.pauses?.changed();
          },
        },
        { ...dependencies.shared, newId },
      );
      applyRouteWatch(room);
      if (placementStore) {
        // What is in the execute lists now is not news.
        noteOwnExecute(room, false);
        watchPlacements(room);
        void restorePlacements(room);
      }
    }
    if (dependencies.hostState && room.role === "host")
      room.hostState = createHostStateSession(
        {
          roomId: room.roomId,
          eventName: room.eventName,
          server: room.server,
          live: () => room.alive && room.ready && room.phase === "live",
          later: (work, ms) => void later(room, work, ms),
          retryWait,
        },
        dependencies.hostState,
      );
    if (dependencies.handoffs && room.shared)
      room.handoffs = createHandoffSession(
        {
          roomId: room.roomId,
          eventName: room.eventName,
          uid: room.uid,
          server: room.server,
          live: () => room.alive && room.ready && room.phase === "live",
          notify: (text, announce, addedItemId, own) =>
            notify(text, "info", {
              roomId: room.roomId,
              announce,
              ...(addedItemId === undefined ? {} : { addedItemId }),
              ...(own ? { own: true } : {}),
            }),
          itemLabel: (itemId) => itemLabelIn(room, itemId),
          now,
          later: (work, ms) => void later(room, work, ms),
          publish,
          listenerFailed: (error) => void connectionFailed(room, error),
          members: () => (room.membersKnown ? room.members : null),
          itemState: (itemId) => {
            const sync = room.items.get(itemId);
            if (sync?.server) return sync.server.deleted ? "deleted" : "here";
            return sync?.view.fields ? "here" : "unknown";
          },
          hasItem: (itemId) =>
            application
              .readItems(room.eventName)
              ?.some((item) => item.id === itemId) ?? false,
          days: () => room.shared?.sharedDays() ?? null,
          routeCompared: (dayKey) =>
            room.shared?.routeCompared(dayKey) ?? false,
          holds: (memberUid, dayKey, itemId) => {
            if (memberUid === room.uid) {
              const source = dependencies.shared?.application.readEventMaps(
                room.eventName,
              );
              return source
                ? (buildSharedRoute(source, dayKey)?.itemIds.includes(itemId) ??
                    false)
                : null;
            }
            const routes = room.shared?.routes().watched.get(memberUid);
            return routes
              ? routes.some(
                  (route) =>
                    route.dayKey === dayKey && route.itemIds.includes(itemId),
                )
              : null;
          },
          routeItems: (memberUid, dayKey) => {
            if (memberUid === room.uid) {
              const source = dependencies.shared?.application.readEventMaps(
                room.eventName,
              );
              return source
                ? (buildSharedRoute(source, dayKey)?.itemIds ?? [])
                : null;
            }
            const routes = room.shared?.routes().watched.get(memberUid);
            return routes
              ? (routes.find((route) => route.dayKey === dayKey)?.itemIds ?? [])
              : null;
          },
          // What this device holds of the item, with its own changes that
          // are not sent yet (the saved items, as last looked at).
          purchaseStatus: (itemId) =>
            room.lastSeen.get(itemId)?.purchaseStatus ?? null,
          itemOfDay: (itemId, dayKey) => {
            const item = room.lastSeen.get(itemId);
            return item !== undefined && itemIsOfDay(item, dayKey);
          },
          pauses: () =>
            [...(room.pauses?.view()?.byMember.values() ?? [])].flat(),
          refusalCause: (error, counterpartUid) =>
            handoffRefusal(room, error, counterpartUid),
        },
        dependencies.handoffs,
      );
    // The pause marks are followed where the handoffs are (protocol 5.12).
    if (room.handoffs)
      room.pauses = createPauseSession({
        roomId: room.roomId,
        uid: room.uid,
        server: room.server,
        live: () => room.alive && room.ready && room.phase === "live",
        notify: (text, announce, about) =>
          notify(text, "info", { roomId: room.roomId, announce, ...about }),
        now,
        publish,
        listenerFailed: (error) => void connectionFailed(room, error),
        members: () => (room.membersKnown ? room.members : null),
        days: () => room.shared?.sharedDays() ?? null,
        // What a paused member holds is not hidden by the filter, and what
        // is left of that member's list is counted (protocol 5.12).
        marksChanged: () => {
          schedulePlacements(room, 0);
          room.handoffs?.changed();
        },
        refusalCause: async (error, memberUid) => {
          const cause = await handoffRefusal(room, error, memberUid);
          return cause.code === "handoff_target_gone"
            ? new SharingServerError("invalid_request", PAUSE_MEMBER_GONE_TEXT)
            : cause;
        },
      });
    rooms.set(room.roomId, room);
    publish();
    void (async () => {
      // Whether this device holds what it last knew of every item of the
      // room: only then is the event compared before the server is reached.
      let stored = 0;
      let complete = true;
      try {
        for (const record of await runtime.listReplicas(room.roomId)) {
          const fields = parseSharedItemFields(record.item);
          // A record this version cannot read is not used; the item is read
          // from the server like one that was never stored.
          if (!fields) {
            complete = false;
            continue;
          }
          stored += 1;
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
            // Absent on a record from before `sharing-fs-v3`: not known.
            createdByUid: readItemCreator(record.createdByUid) ?? null,
          };
        }
      } catch {
        // Without the stored records everything is read from the server.
        complete = false;
      }
      if (!room.alive) return;
      try {
        const restored: ReadOutboxRecord[] = [];
        const stale: string[] = [];
        for (const value of await runtime.listOutbox(room.roomId)) {
          const record = readOutboxRecord(value, room.roomId);
          // A record this version cannot read is left where it is, and
          // nothing is sent from it.
          if (!record) room.unreadableOutbox += 1;
          // Another account's change is never sent by this one.
          else if (record.uid !== room.uid) continue;
          // From before this device took the room in (again): given up.
          else if (record.createdAt < link.linkedAt)
            stale.push(record.operationId);
          else {
            room.outbox.set(record.operationId, record);
            // Blocked for good by an earlier session: not sent again. Nor is
            // what waited when the room ended for this device, whatever its
            // record says (the tab may have ended before it was marked).
            if (
              isResumableBlock(record) &&
              link.ended !== true &&
              !gaveUp.get(room.roomId)?.has(record.operationId)
            )
              restored.push(record);
            else room.isolated.add(record.operationId);
          }
        }
        if (stale.length) void runtime.storeOutbox([], stale).catch(() => {});
        restored.sort((a, b) => a.createdAt - b.createdAt);
        for (const record of restored) {
          const sync = itemOf(room, record.itemId);
          const operation = operationOfRecord(record);
          room.tries.set(record.operationId, {
            createdAt: record.createdAt,
            attempts: record.attempts,
            lastAttemptAt: record.lastAttemptAt,
          });
          // A request carried it and no answer is known: it is sent again as
          // it is, and the read inside the transaction decides (protocol 7).
          const carried =
            record.state === "sending" ||
            record.state === "outcome_unknown" ||
            (record.state === "blocked" && record.attempts > 0);
          if (carried && !sync.inflight && !sync.queued.length) {
            sync.inflight = operation;
            room.sent.set(record.operationId, "unknown");
          } else sync.queued.push(operation);
          room.active.add(record.itemId);
        }
      } catch {
        // Without the outbox the unsent changes are found as differences,
        // and shown to the user before anything is sent.
      }
      if (!room.alive) return;
      if (room.role !== "host") {
        try {
          // The adds of this account the room had not confirmed when the
          // tab ended (SHR-DEC-066): they stay this account's adds.
          const at = now();
          for (const itemId of await runtime.readMemberAdds(
            room.roomId,
            room.uid,
          ))
            room.admitted.set(itemId, { at, seen: false });
        } catch {
          // Without the record such an item is shown like the extra item of
          // a linked event, and is not sent.
        }
        if (!room.alive) return;
      }
      room.marksDirty = true;
      // The event is compared with the stored records and the outbox now
      // (design 10.2): what differs is shown, and what the user changes from
      // here on is collected, whether or not the server can be reached.
      // Not for a room the link says is over for this device
      // (`RoomLinkRecord.ended`): its event is edited as one that is not
      // shared, so nothing is compared, shown or taken back until the server
      // has said that the room goes on after all. Then the event is compared
      // with what the server holds (`verify`), as after "connect again".
      if (complete && stored > 0 && link.ended !== true && scan(room, true))
        room.scanned = true;
      heartbeat(room);
      watchConnection(room);
      await connect(room);
    })();
  };
  /**
   * `keep`: the room link is still there (a logout, another tab in charge),
   * so the outbox is brought up to date for the session that follows the
   * room next. Without the link the stored records are gone with it.
   */
  const endRoom = (room: Room, keep = false): void => {
    if (keep) {
      // Whatever the database holds by the time the room is followed again,
      // the operations of a room that stopped for good are not sent again.
      if (room.frozen) gaveUp.set(room.roomId, new Set(outboxOf(room).keys()));
      void flushOutbox(room);
    }
    room.alive = false;
    detach(room);
    for (const cancel of [...room.timers]) cancel();
    room.timers.clear();
    rooms.delete(room.roomId);
  };

  /** Starts and ends the sessions as the room links and the login change. */
  const follow = (sessionChanged = false): void => {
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
        endRoom(
          room,
          current.database === "ready" &&
            current.links.some((entry) => entry.roomId === room.roomId),
        );
      // A room this device is still setting up: looked at again when the
      // stored records change (the setup stores them when it is done). A
      // room that stopped for its login: looked at again when the login did.
      else if (
        room.phase === "stopped" &&
        (room.stopCode === "room_initializing" ||
          (sessionChanged && room.stopCode === "not_authenticated"))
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
  const releaseSession = dependencies.subscribeSession(() => follow(true));
  const releaseConnectivity = (
    dependencies.connectivity ?? browserConnectivity
  )(hinted);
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
  // The rooms the user chose to hide other members' items for. A choice
  // made in this tab while they were being read stands.
  if (placementStore)
    void placementStore.readPlacementFilterRooms().then(
      (roomIds) => {
        if (stopped) return;
        const next = new Set(hiddenRooms);
        for (const roomId of roomIds)
          if (!hiddenChosenHere.has(roomId)) next.add(roomId);
        if (next.size === hiddenRooms.size) return;
        hiddenRooms = next;
        publish();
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
        if (room.ready && !room.linkStop) {
          room.shared?.committed();
          room.hostState?.committed();
        }
        // Looked at after the screen has been updated, not inside the save.
        if (placementStore && room.shared && !room.linkStop)
          later(room, () => noteOwnExecute(room, true), 0);
        // The items and the execute lists of this device may have changed.
        room.handoffs?.changed();
        if ((!room.scanned && !room.linkStop) || room.scanScheduled) continue;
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
    admitMemberAdd(eventName, itemId) {
      let room: Room | undefined;
      for (const candidate of rooms.values())
        if (candidate.eventName === eventName) room = candidate;
      if (!room || room.role === "host") return "unready";
      // Asked again for the same save: the answer stands.
      if (room.admitted.has(itemId)) return "open";
      // What was let through and never saved gives its place back.
      pruneAdmitted(room, false);
      const state = memberAddOf(room);
      if (state !== "open") return state;
      room.admitted.set(itemId, { at: now(), seen: false });
      storeAdmitted(room);
      return "open";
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
      if (room.frozen) {
        // The room had ended for this device. Its session starts from the
        // beginning: what the device changed meanwhile is not sent as it
        // is, but shown next to what the server holds (protocol 4.4).
        endRoom(room, true);
        follow();
        return;
      }
      if (room.phase === "stopped" || room.phase === "reconnecting") {
        cancelRetries(room);
        room.connectDelay = 0;
        room.sendDelay = 0;
        room.authRetries = 0;
        // The user asked: one try is made now, also during the wait after
        // the free quota ran out. If it fails the same way, the wait starts
        // again.
        room.quotaUntil = null;
        // The server's switch is read again: the user asked.
        if (room.phase === "stopped") room.gateChecked = false;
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
      const room = rooms.get(roomId);
      if (room) applyRouteWatch(room);
    },
    setHideOthers(roomId, hidden) {
      if (!placementStore) return;
      hiddenChosenHere.add(roomId);
      if (hiddenRooms.has(roomId) !== hidden) {
        const next = new Set(hiddenRooms);
        if (hidden) next.add(roomId);
        else next.delete(roomId);
        hiddenRooms = next;
        publish();
      }
      // Kept for the next start on this device. When it cannot be stored the
      // choice holds for this tab only.
      void placementStore
        .storePlacementFilterRoom(roomId, hidden)
        .catch(() => {});
    },
    restoreRoutes: (roomId) =>
      rooms.get(roomId)?.shared?.restoreRoutes() ??
      Promise.resolve("unavailable"),
    answerRouteRestore: (roomId, dayKey, choice) =>
      rooms.get(roomId)?.shared?.answerRouteRestore(dayKey, choice) ??
      Promise.resolve(),
    answerMapOverwrite: (roomId, choice) =>
      rooms.get(roomId)?.shared?.answerMapOverwrite(choice),
    proposeHandoff: (roomId, offer) =>
      rooms.get(roomId)?.handoffs?.propose(offer) ??
      Promise.reject(handoffsUnavailable()),
    answerHandoff: (roomId, handoffId, step) =>
      rooms.get(roomId)?.handoffs?.answer(handoffId, step) ??
      Promise.reject(handoffsUnavailable()),
    handoffItemLabel(roomId, itemId) {
      const room = rooms.get(roomId);
      return room ? itemLabelIn(room, itemId) : labelOf(null);
    },
    setPause: (roomId, memberUid, dayKey) =>
      rooms.get(roomId)?.pauses?.set(memberUid, dayKey) ??
      Promise.reject(handoffsUnavailable()),
    clearPause: (roomId, memberUid, dayKey) =>
      rooms.get(roomId)?.pauses?.clear(memberUid, dayKey) ??
      Promise.reject(handoffsUnavailable()),
    remainingOf: (roomId, memberUid, dayKey) =>
      rooms.get(roomId)?.handoffs?.remainingOf(memberUid, dayKey) ?? null,
    takeOver: (roomId, holderUid, dayKey, itemIds, placement) =>
      rooms
        .get(roomId)
        ?.handoffs?.takeOver(holderUid, dayKey, itemIds, placement) ??
      Promise.reject(handoffsUnavailable()),
    giveBackTakeovers: (roomId, handoffIds, restore) =>
      rooms.get(roomId)?.handoffs?.giveBack(handoffIds, restore) ??
      Promise.reject(handoffsUnavailable()),
    answerTakenOver: (roomId, handoffIds, answer) =>
      rooms.get(roomId)?.handoffs?.answerTakenOver(handoffIds, answer) ??
      Promise.reject(handoffsUnavailable()),
    putBackTakeovers: (roomId, handoffIds) =>
      rooms.get(roomId)?.handoffs?.putBack(handoffIds) ??
      Promise.reject(handoffsUnavailable()),
    keepEntrusted: (roomId, kept) =>
      rooms.get(roomId)?.handoffs?.keepEntrusted(kept),
    lastPurchaseChangedItem(roomId, itemIds) {
      const room = rooms.get(roomId);
      if (!room) return null;
      const newestOf = (timeOf: (itemId: string) => number): string | null => {
        let found: string | null = null;
        let newest = 0;
        for (const itemId of itemIds) {
          const at = timeOf(itemId);
          if (at > newest) {
            newest = at;
            found = itemId;
          }
        }
        return found;
      };
      // What this device's user did in this session tells it exactly. Before
      // the first such change (after a reload), the server's records: the
      // account's last change of a purchase record, which a price or a note
      // moves as well.
      return (
        newestOf((itemId) => room.purchaseChangedAt.get(itemId) ?? 0) ??
        newestOf((itemId) => {
          const record = room.items.get(itemId)?.server;
          return record &&
            !record.deleted &&
            record.purchaseUpdatedByUid === room.uid
            ? (record.purchaseUpdatedAt ?? 0)
            : 0;
        })
      );
    },
    handoffDayOf(roomId, itemId) {
      const room = rooms.get(roomId);
      const source = room?.handoffs
        ? dependencies.shared?.application.readEventMaps(room.eventName)
        : null;
      if (!room?.shared || !source) return null;
      for (const dayKey of room.shared.sharedDays() ?? [])
        if (buildSharedRoute(source, dayKey)?.itemIds.includes(itemId))
          return dayKey;
      return null;
    },
    stop() {
      stopped = true;
      releaseRuntime();
      releaseSession();
      releaseConnectivity();
      for (const room of [...rooms.values()]) endRoom(room, true);
      listeners.clear();
    },
  };
}
