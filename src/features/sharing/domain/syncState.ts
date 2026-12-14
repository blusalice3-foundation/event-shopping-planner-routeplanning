/**
 * What the screens read about the sync of shared rooms. Plain data: the
 * sync session builds it, and the startup bundle reads it without loading
 * the session's code.
 */
import type { PurchaseStatus, ShoppingItem } from "../../../types/item";
import type { SharingRole } from "../types";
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
  | "failed";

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
}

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
  attention: readonly SyncAttention[];
  members: readonly MemberDocument[];
  /** By item ID. Only items whose purchase status is not "None". */
  marks: ReadonlyMap<string, PurchaseMark>;
  /** When the server last confirmed that this device is up to date. */
  lastConfirmedAt: number | null;
  /** Absent where the session does not share maps and routes. */
  maps?: RoomMapShareView;
  routes?: RoomRouteShareView;
}

export interface SharingSyncState {
  rooms: readonly RoomSyncView[];
  notices: readonly SyncNotice[];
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
  "このイベントに、共有していた品目が1件も含まれていないため、送受信を止めています（別の内容へ置き換わった可能性があります）。共有していた品目を含む内容へ戻すと、内容を確かめてから再開します。";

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
      }この端末の変更は送られず、ほかの人の変更も届きません。`,
    };
  if (view.attention.length)
    return {
      tone: "attention",
      label: `要確認 ${view.attention.length}件`,
      detail:
        "ほかの人の変更と重なった変更などがあります。内容を確かめてください。",
    };
  if (view.phase === "reconnecting")
    return {
      tone: "offline",
      label:
        view.pendingCount > 0
          ? `接続待ち（未送信 ${view.pendingCount}件）`
          : "接続待ち",
      detail: "サーバーと通信できていません。つながると自動で続きを行います。",
    };
  if (view.phase === "starting")
    return {
      tone: "working",
      label: "確認中",
      detail: "サーバーの内容を確かめています。",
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
