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
import type { ServerItem, SharedItemFields } from "../domain/sharedItem";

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
  listItems(roomId: string): Promise<ServerItem[]>;
  deleteItems(roomId: string, itemIds: readonly string[]): Promise<void>;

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
