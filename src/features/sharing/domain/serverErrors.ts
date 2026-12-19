/**
 * Failures of an exchange with the server, by the stable codes of the
 * protocol (chapter 8). The UI branches on `code`, never on the text.
 *
 * The server refuses a request without saying why, so some codes are the
 * client's conclusion after it has read the related documents.
 */
export type SharingServerErrorCode =
  | "not_authenticated"
  | "sharing_disabled"
  | "protocol_mismatch"
  /**
   * The room was made by a version of the protocol before this app's own (the
   * client's conclusion from the room document). Updating the app does not
   * help: the host ends the room (SHR-DEC-143).
   */
  | "room_outdated"
  | "room_not_found"
  | "room_initializing"
  | "room_closed"
  | "room_expired"
  | "room_full"
  /** The account holds as many rooms as it may (the client's own count). */
  | "room_limit"
  | "invite_invalid"
  | "invite_expired"
  | "member_inactive"
  | "not_authorized"
  | "revision_conflict"
  | "invalid_request"
  | "quota_exceeded"
  | "network"
  | "host_must_close_room"
  /**
   * A step of a handoff found the offer in a state it cannot start from:
   * someone else accepted first, it was cancelled or declined, or an offer
   * for the same holder and item is still open or not dealt with
   * (`sharing-fs-v3`, SHR-DEC-060, SHR-DEC-064).
   */
  | "handoff_already_settled"
  /** The other member, the item or the offer itself is no longer there. */
  | "handoff_target_gone";

/** Also shown as the state of such a room on its own screen. */
export const ROOM_OUTDATED_TEXT =
  "この共有ルームは、前の版のアプリで作られたため、いまのアプリでは続けられません。作成した人が「共有を終了する」で終了してから、新しく共有を始めてください。この端末のイベントは、そのまま残ります。";

const DEFAULT_TEXT: Readonly<Record<SharingServerErrorCode, string>> = {
  not_authenticated: "ログインが必要です。",
  sharing_disabled:
    "共有の受付を、運用側で止めています。時間をおいて、もう一度お試しください。",
  protocol_mismatch:
    "このアプリの版では、この共有を扱えません。アプリを更新してから、もう一度お試しください。",
  room_outdated: ROOM_OUTDATED_TEXT,
  room_not_found: "共有ルームが見つかりません。",
  room_initializing:
    "この共有ルームは、まだ作成の途中です。作成した人の準備が終わるまでお待ちください。",
  room_closed: "この共有ルームは終了しています。",
  room_expired: "この共有ルームは期限が切れています。",
  room_full:
    "人数が上限に達しているため、この共有ルームへ参加できません（作成した人が受付を止めている場合も、この表示になります）。",
  room_limit:
    "このアカウントで同時に使える共有ルームの数が、上限に達しています。使い終わった共有ルームを終了するか、退出してください。",
  invite_invalid:
    "この招待は無効です。URLが途中で切れていないか確かめるか、作成した人に新しい招待を頼んでください。",
  invite_expired:
    "この招待は期限が切れています。作成した人に新しい招待を頼んでください。",
  member_inactive:
    "この共有ルームのメンバーではなくなっています（退出したか、作成した人が外しました）。",
  not_authorized: "この操作は許可されていません。",
  revision_conflict:
    "ほかの端末の変更と重なりました。最新の状態を確かめてから、もう一度お試しください。",
  invalid_request: "送ろうとした内容を、サーバーが受け付けませんでした。",
  quota_exceeded:
    "利用できる量の上限に達しました。時間をおいて、もう一度お試しください。",
  network:
    "サーバーと通信できませんでした。通信の状態を確かめて、もう一度お試しください。",
  host_must_close_room:
    "作成した人は退出できません。共有ルームを終了してください。",
  handoff_already_settled:
    "この受け渡しは、すでに決まっています（ほかの人が先に受けた、取り消された、断られた、または、まだ終わっていない受け渡しがあります）。",
  handoff_target_gone:
    "受け渡しの相手、アイテム、または申し出が、見つかりません（退出した、削除された、などの場合です）。",
};

/** The sentence for a code alone (a room that stopped for that reason). */
export const sharingServerErrorText = (code: SharingServerErrorCode): string =>
  DEFAULT_TEXT[code];

export class SharingServerError extends Error {
  /**
   * Set by the sender of a write that failed before anything could have been
   * written (while it was still reading). Without it, a write that failed
   * for the network may or may not have reached the server.
   */
  notApplied = false;

  constructor(
    readonly code: SharingServerErrorCode,
    message: string = DEFAULT_TEXT[code],
    /** The underlying failure, for diagnostics only. */
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SharingServerError";
  }
}

export const isSharingServerError = (
  error: unknown,
  code?: SharingServerErrorCode,
): error is SharingServerError =>
  error instanceof SharingServerError &&
  (code === undefined || error.code === code);

/** The sentence shown to the user for any failure of a sharing operation. */
export const describeSharingFailure = (error: unknown): string =>
  error instanceof Error && error.message !== ""
    ? error.message
    : "共有の操作に失敗しました。";
