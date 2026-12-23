/**
 * What the sharing module may ask of the server, without naming the SDK.
 * The Firebase implementation lives in firebaseAuthApi.ts and
 * firebaseSharingApi.ts; tests use fakes of these interfaces.
 *
 * Every method rejects with a `SharingServerError`. A refusal by the rules
 * arrives as `not_authorized`: the server does not say why, so the caller
 * reads the related documents to find the cause (protocol chapter 8).
 */
import type {
  HandoffDocument,
  HandoffOffer,
  HandoffStep,
} from "../domain/handoffs";
import type { HostStateDocument, HostStateFields } from "../domain/hostState";
import type { PauseDocument } from "../domain/pauses";
import type {
  InviteDocument,
  MemberColor,
  MemberDocument,
  RoomDocument,
  RuntimeGate,
  UserRoomLists,
} from "../domain/roomDocuments";
import type {
  ServerItemRecord,
  ServerTime,
  SharedItemFields,
} from "../domain/sharedItem";
import type { MapWrite } from "../domain/mapWrites";
import type {
  LayoutDocument,
  MapCatalog,
  MapPart,
  RouteDocument,
  SharedLayoutDays,
  SharedRoute,
} from "../domain/sharedMap";
import type { ItemOperation } from "../domain/syncOperations";
import type { SharingRole } from "../types";

/** The signed-in account. The app holds no name or address of it. */
export interface SharingUser {
  uid: string;
}

export interface SharingAuthApi {
  /** Settles when the session stored on this device has been read. */
  whenReady(): Promise<void>;
  currentUser(): SharingUser | null;
  subscribe(listener: (user: SharingUser | null) => void): () => void;
  /** Signs in with an ID token that already passed the app's own checks. */
  signInWithGoogleIdToken(idToken: string): Promise<SharingUser>;
  signOut(): Promise<void>;
}

export interface CreateRoomInput {
  roomId: string;
  uid: string;
  eventLabel: string;
  maxMembers: number;
  expiresAt: number;
  nickname: string;
  color: MemberColor;
  /** The account's room lists as they must be after the write. */
  lists: UserRoomLists;
}

export interface NewServerItem {
  itemId: string;
  fields: SharedItemFields;
  operationId: string;
}

export interface NewInvite {
  inviteId: string;
  roomId: string;
  hostUid: string;
  eventLabel: string;
  hostNickname: string;
  itemCount: number;
  maxMembers: number;
  expiresAt: number;
}

export interface JoinRoomInput {
  roomId: string;
  inviteId: string;
  uid: string;
  nickname: string;
  color: MemberColor;
  lists: UserRoomLists;
}

export interface LeaveRoomInput {
  roomId: string;
  uid: string;
  lists: UserRoomLists;
  /** The member's route documents; they go in the same write (protocol 5.7). */
  routeDayIds?: readonly string[];
  /**
   * The handoffs the member is a party of; they go in the same write
   * (SHR-HAND-016). The server takes the delete of a handoff from a member
   * only while the document is there and names the member.
   */
  handoffIds?: readonly string[];
  /**
   * The member's own pause marks; they go in the same write (protocol 5.12).
   * The server takes the delete of a mark from a member only for the
   * member's own.
   */
  pauseIds?: readonly string[];
}

/** A catalog document; `catalog` null when it is not in the known shape. */
export interface MapCatalogEntry {
  mapId: string;
  catalog: MapCatalog | null;
}

/** The per-day settings; "unreadable" when not in the known shape. */
export type LayoutRead = LayoutDocument | "unreadable" | null;

/** The host's own document; "unreadable" when not in the known shape. */
export type HostStateRead = HostStateDocument | "unreadable" | null;

/** A route document; `route` null when it is not in the known shape. */
export interface RouteEntry {
  dayId: string;
  route: RouteDocument | null;
}

/** A handoff document; `handoff` null when it is not in the known shape. */
export interface HandoffEntry {
  handoffId: string;
  handoff: HandoffDocument | null;
}

/**
 * What a write of a handoff came to. Finding the offer settled or gone is an
 * answer, not a failure: nothing was written then.
 */
export type HandoffWriteResult =
  /** Written by this request (`handoff` without the server's times). */
  | { outcome: "written"; handoff: HandoffDocument }
  /** The document already was what the request wants, by this account. */
  | { outcome: "same-state"; handoff: HandoffDocument }
  /** The offer is in a state the request cannot start from. */
  | { outcome: "settled"; handoff: HandoffDocument }
  /** There is no such document. */
  | { outcome: "gone" }
  /** The state would allow it, but not for this account. */
  | { outcome: "forbidden"; handoff: HandoffDocument }
  /** Not an offer anybody can make; nothing was sent. */
  | { outcome: "invalid" };

/** The items of one paused member's execute list of one day to take over. */
export interface TakeoverRequest {
  holderUid: string;
  dayKey: string;
  /** The holder's pause mark of that day (`pauseIdOf`). */
  pauseId: string;
  /** At most `TAKEOVER_BATCH_LIMIT`. */
  itemIds: readonly string[];
}

/** What taking items over came to. All of them are taken, or none. */
export type TakeoverWriteResult =
  /**
   * Every item is taken by this request, or was this account's already:
   * the documents, those written without the server's times.
   */
  | { outcome: "written"; handoffs: HandoffDocument[] }
  /**
   * Nothing was written: the mark does not stand (`paused` false), or an
   * item cannot be taken any more. `entries`: the documents as read.
   */
  | { outcome: "changed"; paused: boolean; entries: HandoffEntry[] };

/** A pause mark; `pause` null when it is not in the known shape. */
export interface PauseEntry {
  pauseId: string;
  pause: PauseDocument | null;
}

/** What a write of a pause mark came to. */
export type PauseWriteResult =
  /** Written by this request (`pause` without the server's times). */
  | { outcome: "written"; pause: PauseDocument }
  /** The mark already was as the request wants it; nothing was written. */
  | { outcome: "same-state"; pause: PauseDocument | null };

/** Where a listener hands over what the server confirmed, and its end. */
export interface WatchHandlers<T> {
  next(value: T): void;
  /**
   * The listener ended (a `SharingServerError`). It does not start again by
   * itself: the caller decides whether to attach a new one.
   */
  error(error: unknown): void;
  /**
   * The listener lost the server and goes on trying by itself. Until the
   * next `next`, what was handed over may be out of date.
   */
  stale?(): void;
}

/** The number of items of a room and the sum of their `rowVersion`. */
export interface ItemsSummary {
  count: number;
  versionSum: number;
}

export type ItemOperationOutcome =
  /** Written by this request. */
  | "applied"
  /** A retry of an operation the server already holds. */
  | "confirmed"
  /** The server already was in the state the operation wants. */
  | "same-state"
  | "conflict"
  /** The result would break the item's rules; nothing was written. */
  | "invalid"
  /** Another operation of the request stopped it; this one was not tried. */
  | "not-attempted";

export interface ItemOperationResult {
  operationId: string;
  itemId: string;
  outcome: ItemOperationOutcome;
  /**
   * The item as the server holds it after the request (for `applied`, as
   * this request wrote it). Null when the room holds no such item.
   */
  server: ServerItemRecord | null;
}

export interface SharingServerApi {
  /** Null when the gate document does not exist: everything stays closed. */
  getRuntimeGate(): Promise<RuntimeGate | null>;
  getUserRoomLists(uid: string): Promise<UserRoomLists>;
  setUserRoomLists(uid: string, lists: UserRoomLists): Promise<void>;

  /** The room, the host's member document and the room lists, in one write. */
  createRoom(input: CreateRoomInput): Promise<void>;
  /** Rejects with `not_authorized` for a room the account is not in. */
  getRoom(roomId: string): Promise<RoomDocument | null>;
  openRoom(roomId: string, itemCount: number): Promise<void>;
  closeRoom(roomId: string): Promise<void>;

  /** One write of up to 100 new items. Fails as a whole. */
  createItems(
    roomId: string,
    uid: string,
    items: readonly NewServerItem[],
  ): Promise<void>;
  countItems(roomId: string): Promise<number>;
  listItems(roomId: string): Promise<ServerItemRecord[]>;
  deleteItems(roomId: string, itemIds: readonly string[]): Promise<void>;
  /** One aggregate read: the count and the sum of every `rowVersion`. */
  summarizeItems(roomId: string): Promise<ItemsSummary>;
  /**
   * Hands over the items whose `updatedAt` is later than `after` (every
   * item when null), and each later change, as the server confirmed them.
   * An empty list means "the server has answered and nothing changed".
   * Returns the function that detaches the listener.
   */
  watchItems(
    roomId: string,
    after: ServerTime | null,
    handlers: WatchHandlers<ServerItemRecord[]>,
  ): () => void;
  /**
   * Up to 100 changes of different items as one transaction (protocol 5.4):
   * every item is read first, and either all the changes that are still
   * needed are written or none is. A conflict is an answer, not a failure.
   *
   * `author` (default: the host) is what the device is in the room. A member
   * who is not the host adds at most one item per request (protocol 5.5,
   * `sharing-fs-v3`): the same write puts the item's ID into the account's
   * own member document (`addedItemIds`). An add the account's limit of 50
   * no longer takes is answered as `invalid`, and nothing is written
   * (SHR-ADD-005). A request with more than one such add is rejected.
   */
  commitItemOperations(
    roomId: string,
    uid: string,
    operations: readonly ItemOperation[],
    author?: SharingRole,
  ): Promise<ItemOperationResult[]>;

  /** Null: the room document does not exist. */
  watchRoom(
    roomId: string,
    handlers: WatchHandlers<RoomDocument | null>,
  ): () => void;
  watchMembers(
    roomId: string,
    handlers: WatchHandlers<MemberDocument[]>,
  ): () => void;
  /** Sets the member's `lastSeenAt` to the server's time (protocol 5.6). */
  touchMember(roomId: string, uid: string): Promise<void>;

  listMembers(roomId: string): Promise<MemberDocument[]>;
  setMemberColor(
    roomId: string,
    uid: string,
    color: MemberColor,
  ): Promise<void>;
  /** The member documents and join proofs of an ended room. */
  deleteMembers(roomId: string, uids: readonly string[]): Promise<void>;

  createInvite(invite: NewInvite): Promise<void>;
  getInvite(inviteId: string): Promise<InviteDocument | null>;
  listInvites(hostUid: string): Promise<InviteDocument[]>;
  deleteInvite(inviteId: string): Promise<void>;

  /** The proof, the member list, the member document and the room lists. */
  joinRoom(input: JoinRoomInput): Promise<void>;
  leaveRoom(input: LeaveRoomInput): Promise<void>;
  /**
   * By the host: takes `memberUid` out of the member list and deletes that
   * member's document, join proof, the named routes and the named handoffs
   * (those the member is a party of; SHR-HAND-016), in one write (protocol
   * 5.7). The member can read and write nothing of the room after it.
   */
  removeMember(
    roomId: string,
    memberUid: string,
    routeDayIds: readonly string[],
    handoffIds?: readonly string[],
    /** The pause marks of that member (protocol 5.12). */
    pauseIds?: readonly string[],
  ): Promise<void>;

  // ---- maps, per-day settings and routes (protocol 3.8 to 3.11) ----------
  listMaps(roomId: string): Promise<MapCatalogEntry[]>;
  /** Every catalog of the room, again after each change of one of them. */
  watchMaps(
    roomId: string,
    handlers: WatchHandlers<MapCatalogEntry[]>,
  ): () => void;
  /** The parts `0` to `partCount - 1` that exist. Never listened to. */
  getMapParts(
    roomId: string,
    mapId: string,
    partCount: number,
  ): Promise<MapPart[]>;
  /** One write; it fails as a whole (protocol 5.8). */
  putMap(roomId: string, uid: string, map: MapWrite): Promise<void>;
  /**
   * The catalog and every part. `detach` also takes the map out of the
   * room's list, as the rules ask while the room is in use; after the room
   * has ended the documents are deleted without it.
   */
  deleteMap(roomId: string, mapId: string, detach: boolean): Promise<void>;

  getLayout(roomId: string): Promise<LayoutRead>;
  watchLayout(roomId: string, handlers: WatchHandlers<LayoutRead>): () => void;
  /** `rowVersion` 1 creates the document; a later one must follow the server's. */
  putLayout(
    roomId: string,
    uid: string,
    days: SharedLayoutDays,
    rowVersion: number,
  ): Promise<void>;
  /** After the room has ended. */
  deleteLayout(roomId: string): Promise<void>;

  /** Where the sheet of the event is. Only the host may read it (3.12). */
  getHostState(roomId: string): Promise<HostStateRead>;
  /** `rowVersion` 1 creates the document; a later one must follow the server's. */
  putHostState(
    roomId: string,
    fields: HostStateFields,
    rowVersion: number,
  ): Promise<void>;
  /** After the room has ended. */
  deleteHostState(roomId: string): Promise<void>;

  listRoutes(roomId: string, memberUid: string): Promise<RouteEntry[]>;
  /** Every route of one member, again after each change of one of them. */
  watchRoutes(
    roomId: string,
    memberUid: string,
    handlers: WatchHandlers<RouteEntry[]>,
  ): () => void;
  /** The account's own route of one day (`dayId`: see `routeDayId`). */
  putRoute(
    roomId: string,
    uid: string,
    dayId: string,
    route: SharedRoute,
    rowVersion: number,
  ): Promise<void>;
  /** By the member, or by the host. */
  deleteRoutes(
    roomId: string,
    memberUid: string,
    dayIds: readonly string[],
  ): Promise<void>;

  // ---- handoffs of items of the execute lists (protocol 3.13, 4.5, 5.11) --
  /** Every handoff of the room, again after each change of one of them. */
  watchHandoffs(
    roomId: string,
    handlers: WatchHandlers<HandoffEntry[]>,
  ): () => void;
  listHandoffs(roomId: string): Promise<HandoffEntry[]>;
  /** One handoff; `handoff` null when it is not there or not readable. */
  getHandoff(roomId: string, handoffId: string): Promise<HandoffEntry>;
  /**
   * A new offer of `uid`, as one transaction: the document of the holder
   * and the item is read first, then created, or opened again when its last
   * offer has ended. While an offer is open or accepted nothing is written
   * (SHR-DEC-060).
   */
  proposeHandoff(
    roomId: string,
    uid: string,
    offer: HandoffOffer,
  ): Promise<HandoffWriteResult>;
  /**
   * A step of `uid` on an offer, as one transaction that reads the document
   * first and writes it with the next `rowVersion`. A write that loses
   * against another one may be rejected instead (as `not_authorized`, or as
   * a conflict): the caller then reads the document and decides.
   */
  changeHandoff(
    roomId: string,
    uid: string,
    handoffId: string,
    step: HandoffStep,
  ): Promise<HandoffWriteResult>;
  /**
   * `uid` takes items of a paused member's execute list over, as one
   * transaction (protocol 5.12): the mark and the document of each item are
   * read first; then every record is written, or nothing is. A write that
   * loses against another one may be rejected instead, as with
   * `changeHandoff`.
   */
  takeOverItems(
    roomId: string,
    uid: string,
    request: TakeoverRequest,
  ): Promise<TakeoverWriteResult>;
  /** By a party of each handoff, or by the host. */
  deleteHandoffs(roomId: string, handoffIds: readonly string[]): Promise<void>;

  // ---- pause marks (protocol 3.14, 5.12; `sharing-fs-v4`) -----------------
  /** Every pause mark of the room, again after each change of one of them. */
  watchPauses(
    roomId: string,
    handlers: WatchHandlers<PauseEntry[]>,
  ): () => void;
  listPauses(roomId: string): Promise<PauseEntry[]>;
  /**
   * `uid` marks `memberUid` as paused for the day, as one transaction: the
   * document is read first, then made, or set again when the mark was taken
   * off. While the mark stands nothing is written. `pauseId` is
   * `{memberUid}_{dayId}`, the day ID being `routeDayId(dayKey)`.
   */
  setPause(
    roomId: string,
    uid: string,
    pauseId: string,
    memberUid: string,
    dayKey: string,
  ): Promise<PauseWriteResult>;
  /**
   * `uid` takes the mark off, as one transaction: the document then names
   * `uid` and the time. Nothing is written when the mark does not stand.
   */
  clearPause(
    roomId: string,
    uid: string,
    pauseId: string,
  ): Promise<PauseWriteResult>;
  /** Tidying up: by the marked member, or by the host. */
  deletePauses(roomId: string, pauseIds: readonly string[]): Promise<void>;
}
