/**
 * What the screens read about the sync of shared rooms. Plain data: the
 * sync session builds it, and the startup bundle reads it without loading
 * the session's code.
 */
import type { PurchaseStatus, ShoppingItem } from "../../../types/item";
import type { SharingRole } from "../types";
import type {
  HandoffDocument,
  HandoffOffer,
  HandoffStep,
  RoomHandoffView,
} from "./handoffs";
import type { PauseDocument, RoomPauseView } from "./pauses";
import type {
  GiveBackOutcome,
  MemberRemaining,
  TakeoverOutcome,
  TakeoverPlacement,
  TakenOverAnswer,
  TakenOverAnswerOutcome,
  TakeoverRestore,
} from "./takeovers";
import type { RoomPlacementView } from "./otherMemberPlacements";
import type { MemberDocument } from "./roomDocuments";
import type { RoomLinkStopCause } from "./roomLink";
import {
  sharingServerErrorText,
  type SharingServerErrorCode,
} from "./serverErrors";
import type { SharedItemFields } from "./sharedItem";
import type { SharedRoute } from "./sharedMap";
import type { ItemFieldChange } from "./syncOperations";

export type RoomSyncPhase =
  /** The room is being read for the first time in this session. */
  | "starting"
  /** The listener is attached and everything it delivered is applied. */
  | "live"
  /** The server cannot be reached; the session keeps trying. */
  | "reconnecting"
  /** The session ended (see `stopCode` and `linkStop`). Nothing is sent or received. */
  | "stopped";

export type SyncAttentionKind =
  /** A change of this device lost against another member's change. */
  | "conflict"
  /** A change of this device from before this session; not sent yet. */
  | "held"
  /** A change of this device that a room cannot hold (limits, or a member's edit of the content). */
  | "unshareable"
  /** The server refused the change and gave no reason. */
  | "failed"
  /**
   * A change of an item's content made while the server could not be
   * reached. Only the purchase record waits for the server by itself
   * (SHR-OFF-001); this one is sent when the user says so.
   */
  | "offline";

/** One item the user has to look at. The list is shown until each is resolved. */
export interface SyncAttention {
  roomId: string;
  itemId: string;
  kind: SyncAttentionKind;
  /** The item's name for the list (circle and title). */
  label: string;
  /** What this device holds, or wanted. Null: no such item here. */
  device: SharedItemFields | null;
  /** What the server confirmed. Null: the room has no such item (or a deleted one). */
  server: SharedItemFields | null;
  /** Who last changed the purchase record on the server. */
  serverChangedByUid: string | null;
  /**
   * The device's change, to apply again on top of the server's state: the
   * fields the device itself changed, where they can be told apart.
   */
  changes: readonly ItemFieldChange[];
  /** False when applying the device's change again cannot succeed. */
  canReapply: boolean;
}

export interface SyncNotice {
  id: number;
  text: string;
  tone: "info" | "warning";
  /** The room the notice is about, where it is about one. */
  roomId?: string;
  /**
   * Said on the screen for a moment as well, while the event of the room is
   * open (an offer of a handoff that arrived, an item that left the execute
   * list; SHR-HAND-011). The panel keeps it either way.
   */
  announce?: boolean;
  /**
   * The item the notice says came into this device's execute list by a
   * handoff. While the screen that decides its place is open (or about to
   * open) for it, the notice is not said on the screen (SHR-DEC-116).
   */
  addedItemId?: string;
  /**
   * A later notice with the same key takes the place of this one: of the
   * purchase statuses one member steps an item through, only the last is
   * kept (SHR-DEC-146).
   */
  replaceKey?: string;
  /**
   * The notice records what this account did itself (a pause mark, a
   * takeover; SHR-DEC-241). The panel keeps it; the screen does not say it,
   * and the icon does not mark it as unread.
   */
  own?: boolean;
  /**
   * The notice says that another member marked this account as paused for
   * this day: while that mark stands, the notice carries the button that
   * takes it off (SHR-DEC-235).
   */
  pauseDayKey?: string;
  /**
   * The notice tells what happened while the app was closed: an item was
   * deleted from this device's execute list. It is there before the event's
   * screen opens, and the screen says it once all the same (SHR-DEC-272).
   */
  missed?: boolean;
}

/** Who last changed an item's purchase record, as a row shows it. */
export interface PurchaseMark {
  uid: string;
  nickname: string;
  color: MemberDocument["color"];
  self: boolean;
}

/** A member's route of one day as the room holds it. */
export interface ReceivedRoute extends SharedRoute {
  /** When the server took it (milliseconds); null when not known. */
  updatedAt: number | null;
}

/** The distribution of maps, halls and per-day settings of one room. */
export interface RoomMapShareView {
  /** A send (host) or a receive (member) is running. */
  working: boolean;
  /** Maps handled in the run, of those it has to handle. */
  done: number;
  total: number;
  /** Host: changes of maps, halls or settings that are not on the server. */
  unsent: boolean;
  /** What could not be sent, or could not be put into the event. */
  problems: readonly string[];
  /** The server has answered and everything usable has been handled. */
  settled: boolean;
  /**
   * Host: another device of the host has written the room's maps, halls or
   * per-day settings since this one was last in line with the room, and this
   * device holds something else. Nothing of them is sent until the user has
   * chosen (`answerMapOverwrite`). Absent while nothing is asked.
   */
  overwriteQuestion?: true;
}

/** The sharing of routes of one room. */
export interface RoomRouteShareView {
  /** A route of this device differs from what the server holds. */
  unsent: boolean;
  problem: string | null;
  /**
   * The members whose routes are followed, with what the server holds of
   * each. Null: the server has not answered yet.
   */
  watched: ReadonlyMap<string, readonly ReceivedRoute[] | null>;
  /**
   * The days whose route on the server (sent by another device of this
   * account) differs from the one of this device: the user chooses, day by
   * day (SHR-DEV-005). Nothing of these days is sent meanwhile.
   */
  restoreDays: readonly string[];
  /**
   * For each of `restoreDays`: how many items the execute list of the day
   * holds on each side, for the user to tell the two apart.
   */
  restoreCounts?: Readonly<Record<string, RouteRestoreCount>>;
}

/** The size of the two execute lists of a day the user chooses between. */
export interface RouteRestoreCount {
  /** The items of the route on the server. */
  server: number;
  /** The items of the execute list on this device. */
  device: number;
}

/**
 * Whether a member who is not the host can add an item to the room now
 * (SHR-ADD-001, SHR-ADD-005):
 *
 * - `open`: it can. While the server cannot be reached, the add waits in the
 *   attention list like every change of an item's content (SHR-ADD-007).
 * - `own-limit`: the account has added its 50 items (deleted ones count).
 * - `room-limit`: the room holds 600 items.
 * - `unready`: the room has stopped, or the event has not been compared with
 *   the room yet; an add made now could not be told from an item the device
 *   holds beside the room (SHR-ADD-011).
 */
export type MemberAddState = "open" | "own-limit" | "room-limit" | "unready";

export interface RoomSyncView {
  roomId: string;
  eventName: string;
  role: SharingRole | null;
  uid: string;
  phase: RoomSyncPhase;
  stopCode: SharingServerErrorCode | null;
  /**
   * Stopped because the event on this device is not the one the room was
   * shared from (design 5.1); null otherwise. The server was not asked.
   */
  linkStop: RoomLinkStopCause | null;
  /** Changes of this device the server has not confirmed. */
  pendingCount: number;
  /**
   * Those of them that were sent and got no answer: the server may hold
   * them or not. They are sent again as they are until it answers.
   */
  unknownCount: number;
  /**
   * Stored changes of an earlier session that are not sent any more (the
   * room had ended for this device, or this version cannot read them).
   */
  isolatedCount: number;
  /**
   * Set while the session waits because the free quota of the server ran
   * out: the time of the next try.
   */
  quotaRetryAt: number | null;
  attention: readonly SyncAttention[];
  members: readonly MemberDocument[];
  /** By item ID. Only items whose purchase status is not "None". */
  marks: ReadonlyMap<string, PurchaseMark>;
  /**
   * By item ID: the account that added the item (SHR-ADD-003), for the items
   * the server holds and has a creator for. The same object until its
   * content changes.
   */
  creators?: ReadonlyMap<string, string>;
  /** When the server last confirmed that this device is up to date. */
  lastConfirmedAt: number | null;
  /**
   * The items of the room this device's account added (SHR-ADD-004): those
   * the server holds as such and are not deleted, and the adds of this
   * session the server has not answered yet. The same object until its
   * content changes. Absent on the host's device, which changes every item.
   */
  ownItemIds?: ReadonlySet<string>;
  /** Whether this device can add an item now. Absent on the host's device. */
  memberAdd?: MemberAddState;
  /** Absent where the session does not share maps and routes. */
  maps?: RoomMapShareView;
  routes?: RoomRouteShareView;
  /**
   * The marks of the items the other members hold in their execute lists
   * (SHR-DEC-034). Null while nothing is known of them (nothing received in
   * this session and no kept copy) and while the room is stopped. Absent
   * where the session does not work them out.
   */
  placements?: RoomPlacementView | null;
  /**
   * The user's choice on this device for this room: the candidate list
   * hides the items other members hold. Absent with `placements`.
   */
  hideOthers?: boolean;
  /**
   * The handoffs of items between the members (SHR-HAND-001 to 018): the
   * offers this account can answer, those it made, and the items it
   * received and has not dealt with. Null while nothing is known of them
   * (nothing received in this session and no kept copy) and once the room is
   * over. Absent where the session does not follow them.
   */
  handoffs?: RoomHandoffView | null;
  /**
   * The pause marks of the members (SHR-TAKE-001 to 006). Null until the
   * server has told in this session, and once the room is over. Absent where
   * the session does not follow them.
   */
  pauses?: RoomPauseView | null;
}

/** SHR-ADD-009: the line of the edit dialog for an item the user added. */
export const ITEM_ADDED_BY_SELF_TEXT = "追加した人: 自分";
/** The same for an item of someone who is not a member of the room now. */
export const ITEM_ADDED_BY_GONE_TEXT = "追加した人: いまは参加していない人";
export const itemAddedByMemberText = (nickname: string): string =>
  `追加した人: ${nickname}さん`;

/**
 * Who added an item of a room, as one line for the dialog that edits the
 * item (SHR-ADD-009), or null while that is not known: the server has not
 * told (an item from before `sharing-fs-v3` whose document has not arrived),
 * or the item is not in the room.
 */
export function describeItemAddedBy(
  view: RoomSyncView | undefined,
  itemId: string,
): string | null {
  if (!view) return null;
  const uid =
    view.creators?.get(itemId) ??
    // An add of this device the server has not answered yet.
    (view.ownItemIds?.has(itemId) ? view.uid : null);
  if (uid === null) return null;
  if (uid === view.uid) return ITEM_ADDED_BY_SELF_TEXT;
  const member = view.members.find((candidate) => candidate.uid === uid);
  return member
    ? itemAddedByMemberText(member.nickname)
    : ITEM_ADDED_BY_GONE_TEXT;
}

export interface SharingSyncState {
  rooms: readonly RoomSyncView[];
  notices: readonly SyncNotice[];
  /**
   * The user's setting: the icon does not mark what the other members did
   * as unread. The notices themselves are kept either way.
   */
  noticesMuted: boolean;
}

export const EMPTY_SYNC_STATE: SharingSyncState = {
  rooms: [],
  notices: [],
  noticesMuted: false,
};

/** What the user decides for one item of the attention list. */
export type SyncAttentionChoice =
  /** Send the change of this device again, on top of what the server holds now. */
  | "reapply"
  /** Keep what the server holds. */
  | "discard";

/** The sync session of the tab in charge, as the rest of the app uses it. */
export interface SharingSync {
  getState(): SharingSyncState;
  subscribe(listener: () => void): () => void;
  /** The application saved a change; `eventLists` is the saved state. */
  notifyCommitted(
    eventLists: Readonly<Record<string, readonly ShoppingItem[]>>,
  ): void;
  resolveAttention(
    roomId: string,
    itemId: string,
    choice: SyncAttentionChoice,
  ): void;
  /**
   * The check before saving asks to let one new item of a member through
   * (SHR-ADD-001). "open": taken; the item is sent as this account's add once
   * it is saved, however many such adds are on their way (SHR-DEC-067), and
   * it stays an add of this account after the tab is reopened (SHR-DEC-066).
   * Any other value: why it is not taken. An item that was not taken here is
   * never sent by a device that is not the host's.
   */
  admitMemberAdd(eventName: string, itemId: string): MemberAddState;
  dismissNotice(id: number): void;
  setNoticesMuted(muted: boolean): void;
  /**
   * The user's "check again": compares with the server, reads everything
   * again when they differ, and starts a stopped room again.
   */
  refresh(roomId: string): Promise<void>;
  /**
   * The members of a room whose routes are followed from now on (protocol
   * 5.9). An empty list ends the following. The account's own routes are
   * never followed.
   */
  watchRoutes(roomId: string, memberUids: readonly string[]): void;
  /**
   * The user's choice whether the candidate list of a room's event hides the
   * items other members hold. Kept on this device, room by room.
   */
  setHideOthers(roomId: string, hidden: boolean): void;
  /**
   * The user's "サーバーの回る順番を取り込む": this account's routes on the
   * server are compared with the device's (protocol 5.9). A day with an
   * empty execute list takes the server's route; a day that differs is asked
   * about (`RoomRouteShareView.restoreDays`).
   */
  restoreRoutes(roomId: string): Promise<RouteRestoreOutcome>;
  /** The user's answer for one of the days that are asked about. */
  answerRouteRestore(
    roomId: string,
    dayKey: string,
    choice: RouteRestoreChoice,
  ): Promise<void>;
  /**
   * The user's answer to `RoomMapShareView.overwriteQuestion`: the room's
   * maps, halls and per-day settings are taken into this device, or this
   * device's are written over the room's. Returns at once; the exchange with
   * the server follows, and shows as any other send or receive.
   */
  answerMapOverwrite(roomId: string, choice: MapOverwriteChoice): void;
  /**
   * A new offer of this account: to hand an item of its own execute list
   * over, or to take one over from another member (protocol 5.11). Made only
   * while the room is connected; never kept for later (SHR-HAND-015).
   * Resolves with the offer as written. Rejects with a `SharingServerError`:
   * `handoff_already_settled` while an offer for the same holder and item is
   * open or not dealt with, `handoff_target_gone` when the other member or
   * the item is not there, `network` while the room is not connected.
   */
  proposeHandoff(roomId: string, offer: HandoffOffer): Promise<HandoffDocument>;
  /**
   * A step of this account on an offer: accept, decline, cancel, or mark an
   * accepted one as dealt with. Rejects like `proposeHandoff`; when someone
   * else was first, the error (`HandoffRefusedError`) carries the offer as it
   * is now.
   */
  answerHandoff(
    roomId: string,
    handoffId: string,
    step: HandoffStep,
  ): Promise<HandoffDocument>;
  /**
   * The day of the room's per-day settings whose execute list of this device
   * holds the item: the day an offer to hand the item over names. Null when
   * no such list holds it, or the room does not follow handoffs.
   */
  handoffDayOf(roomId: string, itemId: string): string | null;
  /** How the lists of the handoffs name an item (its circle and title). */
  handoffItemLabel(roomId: string, itemId: string): string;
  /**
   * This account marks a member of the room, or itself, as paused for a day
   * (protocol 5.12). Made only while the room is connected; never kept for
   * later (SHR-DEC-217). Resolves with the mark as it stands. Rejects with a
   * `SharingServerError`: `network` while the room is not connected.
   */
  setPause(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): Promise<PauseDocument>;
  /**
   * This account takes the mark off; anyone in the room may. Resolves with
   * the document, or null when there was no mark. Rejects like `setPause`.
   */
  clearPause(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): Promise<PauseDocument | null>;
  /**
   * What is left of a member's execute list of a day, and who has taken
   * which of it (protocol 5.12). Null while the room is not connected, or
   * the member's list is not known.
   */
  remainingOf(
    roomId: string,
    memberUid: string,
    dayKey: string,
  ): MemberRemaining | null;
  /**
   * This account takes items of the execute list of a member who is marked
   * as paused for the day over (SHR-TAKE-007 to 012). Made only while the
   * room is connected. Rejects with a `SharingServerError`.
   */
  takeOver(
    roomId: string,
    holderUid: string,
    dayKey: string,
    itemIds: readonly string[],
    placement?: TakeoverPlacement,
  ): Promise<TakeoverOutcome>;
  /** This account gives items it took over back (SHR-DEC-212). */
  giveBackTakeovers(
    roomId: string,
    handoffIds: readonly string[],
    restore?: TakeoverRestore,
  ): Promise<GiveBackOutcome>;
  /**
   * This account's answer about items of its own execute list somebody took
   * over (SHR-TAKE-020): out of this device's list, or kept in it.
   */
  answerTakenOver(
    roomId: string,
    handoffIds: readonly string[],
    answer: TakenOverAnswer,
  ): Promise<TakenOverAnswerOutcome>;
  /**
   * The items this account took over, which its user took out of the execute
   * list, come into it again (SHR-TAKE-018). Resolves with whether the list
   * holds them all.
   */
  putBackTakeovers(
    roomId: string,
    handoffIds: readonly string[],
  ): Promise<boolean>;
  /**
   * Of `itemIds`, the item whose purchase record this account changed last:
   * this device's user in this session (the purchase state or the number
   * bought), or else by the server's records. Null when it changed none of
   * them. It tells where the user last was (SHR-DEC-114).
   */
  lastPurchaseChangedItem(
    roomId: string,
    itemIds: readonly string[],
  ): string | null;
  /**
   * The window of the room's items held in trust is open (`kept`), or was
   * closed. While it is open, a change of a purchase state ends no trust;
   * when it is closed, the changes are judged as they stand (SHR-DEC-118).
   */
  keepEntrusted(roomId: string, kept: boolean): void;
  stop(): void;
}

export const PURCHASE_STATUS_LABELS: Readonly<Record<PurchaseStatus, string>> =
  {
    None: "未購入",
    Purchased: "購入済",
    SoldOut: "売切",
    Absent: "欠席",
    Postpone: "後回し",
    Late: "遅参",
    LimitedPurchase: "限数",
  };

/** Members whose app reported itself within this time count as connected. */
export const MEMBER_SEEN_RECENTLY_MS = 5 * 60_000;

export type SyncStatusTone = "synced" | "working" | "offline" | "attention";

/** Shown while a room is stopped because its event holds none of the room's items. */
export const ROOM_IDENTITY_MISMATCH_TEXT =
  "このイベントに、共有していたアイテムが1件も含まれていないため、送受信を止めています（別の内容へ置き換わった可能性があります）。共有していたアイテムを含む内容へ戻すと、内容を確かめてから再開します。";

/** Shown while the session waits because the server's free quota ran out. */
export const QUOTA_WAIT_TEXT =
  "サーバーを利用できる量の上限に達したため、送受信を止めています。約10分ごとに、自動でもう一度試します。この端末の変更は、この端末に残っています。";

/** Shown while a change was sent and no answer came. */
export const OUTCOME_UNKNOWN_TEXT =
  "送った変更のうち、サーバーへ届いたかどうかを確かめられていないものがあります。同じ変更を、もう一度確かめながら送ります（二重には反映されません）。";

/** What a request to bring this account's routes back from the room came to. */
export type RouteRestoreOutcome =
  /** The server's routes were written into the event. */
  | "restored"
  /** A day differs on both sides: the user is asked. */
  | "asked"
  /** The device already holds what the server holds. */
  | "same"
  /** The server holds no route of this account with an item in it. */
  | "none"
  /** The room is not connected, or its maps are not in the event yet. */
  | "unavailable";

/** The user's answer for a day that differs; each day has its own. */
export type RouteRestoreChoice = "server" | "device";

/** Said once a route of this account was brought back from the room. */
export const ROUTE_RESTORED_TEXT =
  "回る順番を戻しました。実行モードに切り替えると使えます。";

/** The user's answer when the room and a device of the host hold other maps. */
export type MapOverwriteChoice = "server" | "device";

/** Shown while a device of the host waits for that answer. */
export const MAP_OVERWRITE_QUESTION_TEXT =
  "共有ルームの地図・ホール・日ごとの設定が、この端末の内容と違います（別の端末で変えた後です）。どちらを残すかを選んでください。選ぶまで、この端末の地図・ホール・日ごとの設定は送りません。";

/** Shown while the user has to choose between two routes of the own account. */
export const ROUTE_RESTORE_QUESTION_TEXT =
  "サーバーにあるあなたの回る順番（別の端末が送ったもの）と、この端末の回る順番が違います。日ごとに、どちらにするかを選んでください。選ぶまで、その日の回る順番は送りません。";

export const ROUTE_RESTORE_OUTCOME_TEXT: Readonly<
  Record<RouteRestoreOutcome, string>
> = {
  restored: ROUTE_RESTORED_TEXT,
  asked:
    "サーバーの回る順番と違う日があります。どちらにするかを選んでください。",
  same: "この端末の回る順番は、サーバーにあるものと同じです。",
  none: "サーバーに、取り込める回る順番はありません。",
  unavailable:
    "いまは、回る順番を取り込めません。サーバーとつながり、地図の受け取りが済んでから、もう一度試してください。",
};

/** The stops after which the room is over for this device. */
const ROOM_ENDED_CODES: readonly SharingServerErrorCode[] = [
  "room_closed",
  "room_expired",
  "room_not_found",
  "member_inactive",
];

/** Whether a room stopped because it is over for this device. */
export const roomHasEnded = (code: SharingServerErrorCode | null): boolean =>
  code !== null && ROOM_ENDED_CODES.includes(code);

/**
 * Where the user finds the way to keep a copy of an event outside the app
 * (the XLSX export the app already has).
 */
export const XLSX_EXPORT_GUIDE_TEXT =
  "内容を別に残すには、イベント一覧の、イベントのメニューにある「Excel形式で出力」を使えます。";

/** What the user can do once a room is over for this device. */
export const ROOM_ENDED_GUIDE_TEXT = `この端末のイベントは、そのまま見たり、変更したりできます。「共有を開く」から、この共有を一覧から外せます。${XLSX_EXPORT_GUIDE_TEXT}`;

/** The one line a screen shows for a room, with a tone that is not colour alone. */
export function describeRoomSync(view: RoomSyncView): {
  tone: SyncStatusTone;
  label: string;
  detail: string;
} {
  if (view.phase === "stopped")
    return {
      tone: "attention",
      label: "共有停止中",
      detail: `${
        view.stopCode
          ? sharingServerErrorText(view.stopCode)
          : view.linkStop === "identity-mismatch"
            ? ROOM_IDENTITY_MISMATCH_TEXT
            : "この端末に、共有ルームと結び付いたイベントが見つかりません。"
      }この端末の変更は送られず、ほかの人の変更も届きません。${
        view.pendingCount > 0
          ? `送っていない変更が${view.pendingCount}件あります（この端末のイベントには残っています）。`
          : ""
      }${view.stopCode && ROOM_ENDED_CODES.includes(view.stopCode) ? ROOM_ENDED_GUIDE_TEXT : ""}`,
    };
  if (view.attention.length)
    return {
      tone: "attention",
      label: `要確認 ${view.attention.length}件`,
      detail:
        "ほかの人の変更と重なった変更などがあります。内容を確かめてください。",
    };
  // A change that was sent without an answer is neither "sent" nor simply
  // "waiting": it is named as what it is (SHR-SYNC-008, SHR-UX-001).
  const unsent = view.pendingCount - view.unknownCount;
  const waiting = [
    ...(unsent > 0 ? [`未送信 ${unsent}件`] : []),
    ...(view.unknownCount > 0 ? [`結果不明 ${view.unknownCount}件`] : []),
  ].join("・");
  if (view.phase === "reconnecting" && view.quotaRetryAt !== null)
    return {
      tone: "offline",
      label: `上限のため待機中${waiting ? `（${waiting}）` : ""}`,
      detail: QUOTA_WAIT_TEXT,
    };
  if (view.phase === "reconnecting")
    return {
      tone: "offline",
      label: `接続待ち${waiting ? `（${waiting}）` : ""}`,
      detail: `サーバーと通信できていません。つながると自動で続きを行います。${
        view.unknownCount > 0 ? OUTCOME_UNKNOWN_TEXT : ""
      }`,
    };
  if (view.phase === "starting")
    return {
      tone: "working",
      label: "確認中",
      detail: "サーバーの内容を確かめています。",
    };
  if (view.unknownCount > 0)
    return {
      tone: "working",
      label: `結果を確認中（結果不明 ${view.unknownCount}件）`,
      detail: OUTCOME_UNKNOWN_TEXT,
    };
  if (view.pendingCount > 0)
    return {
      tone: "working",
      label: `送信中 ${view.pendingCount}件`,
      detail: "この端末の変更を送っています。",
    };
  // The purchase records are in order. The maps, halls, per-day settings and
  // routes are told apart, so that "同期済み" is never shown over something
  // that is not on the server or not in this event (SHR-SYNC-008).
  const { maps, routes } = view;
  if (maps?.overwriteQuestion)
    return {
      tone: "attention",
      label: "地図の内容を選択",
      detail: `${MAP_OVERWRITE_QUESTION_TEXT}購入の記録の共有は続いています。`,
    };
  if (routes?.restoreDays.length)
    return {
      tone: "attention",
      label: "回る順番を選択",
      detail: `${ROUTE_RESTORE_QUESTION_TEXT}購入の記録の共有は続いています。`,
    };
  if (maps?.problems.length || routes?.problem)
    return {
      tone: "attention",
      label: "地図・回る順番を確認",
      detail:
        "地図や回る順番に、送れないもの、または取り込めないものがあります。下の説明を確かめてください。購入の記録の共有は続いています。",
    };
  if (maps?.working)
    return {
      tone: "working",
      label: view.role === "host" ? "地図を送信中" : "地図を受信中",
      detail:
        view.role === "host"
          ? "地図、ホール、日ごとの設定を送っています。"
          : "地図、ホール、日ごとの設定を受け取っています。",
    };
  if (maps?.unsent || routes?.unsent)
    return {
      tone: "working",
      label: "未送信あり",
      detail:
        "地図や回る順番の変更に、まだサーバーへ送っていないものがあります。購入の記録は、サーバーが確定した内容と一致しています。",
    };
  return {
    tone: "synced",
    label: "同期済み",
    detail: "サーバーが確定した内容と一致しています。",
  };
}

/** How long a way out of a room waits for the unsent changes to be sent. */
export const SEND_BEFORE_LEAVING_MS = 20_000;

/** The part of the sync state a reader of one room needs. */
export interface RoomSyncSource {
  getSyncState(): SharingSyncState;
  subscribeSync(listener: () => void): () => void;
}

/**
 * Whether a followed room can send what it holds now: it is connected, or
 * about to be. A room that waits for the connection or has stopped cannot.
 */
export const roomCanSendNow = (view: RoomSyncView | undefined): boolean =>
  view !== undefined && (view.phase === "live" || view.phase === "starting");

/**
 * Waits until the followed room has sent what it held (plan 5.6, the user's
 * decision of 2026-12-14: a way out of a room sends first where it can).
 *
 * Resolves true when nothing is left to send. Resolves false when the room
 * can no longer send (it waits for the connection, has stopped, or is not
 * followed any more), when a change turned into a question for the user
 * meanwhile, or when the time is up.
 */
export function waitForRoomSent(
  source: RoomSyncSource,
  roomId: string,
  timeoutMs: number = SEND_BEFORE_LEAVING_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    const view = (): RoomSyncView | undefined =>
      source.getSyncState().rooms.find((room) => room.roomId === roomId);
    const questions = view()?.attention.length ?? 0;
    let release: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    let over = false;
    const finish = (sent: boolean): void => {
      if (over) return;
      over = true;
      release();
      if (timer !== null) clearTimeout(timer);
      resolve(sent);
    };
    const check = (): void => {
      const room = view();
      if (!room || !roomCanSendNow(room)) finish(false);
      else if (room.attention.length > questions) finish(false);
      else if (room.pendingCount === 0) finish(true);
    };
    release = source.subscribeSync(check);
    timer = setTimeout(() => finish(false), timeoutMs);
    check();
  });
}
