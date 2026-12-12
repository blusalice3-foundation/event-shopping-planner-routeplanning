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
import type { ItemOperation } from "../domain/syncOperations";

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
}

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
   */
  commitItemOperations(
    roomId: string,
    uid: string,
    operations: readonly ItemOperation[],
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
}
