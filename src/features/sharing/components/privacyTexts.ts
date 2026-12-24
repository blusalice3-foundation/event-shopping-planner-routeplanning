/**
 * The privacy texts of the sharing screens (design 16.1). The wording is
 * fixed there; the numbers come from the settings, not from the text.
 */
import { ROOM_SETTINGS } from "../domain/roomDocuments";
import { SHARING_LIMITS } from "../domain/shareability";

export interface PrivacyText {
  lead: string;
  points: readonly string[];
}

export const ROOM_LIFETIME_HOURS = Math.round(
  ROOM_SETTINGS.lifetimeMs / 3_600_000,
);

/** The marks of other members' execute lists (SHR-DEC-034). */
export const PLACEMENT_MARK_PRIVACY =
  "実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。";

/** The offers to hand an item over are read by every member (SHR-DEC-061). */
export const HANDOFF_PRIVACY =
  "アイテムの受け渡しの申し出（誰が、どのアイテムを、誰へ渡そうとしているか、誰から引き受けようとしているか）は、参加者全員に見えます。";

/**
 * The pause marks, and who took whose list over, are read by every member
 * (SHR-TAKE-001, SHR-TAKE-008). The user confirmed the wording (SHR-DEC-204).
 */
export const TAKEOVER_PRIVACY =
  "巡回を中断した参加者の印（誰が、誰に、どの日に付けたか）と、その人の残りを誰が引き継いだかは、参加者全員に見えます。";

/**
 * Any member can mark another one as paused, and the rest of a paused
 * member's list can be taken over without an answer (SHR-TAKE-001,
 * SHR-TAKE-007). The user confirmed the wording (SHR-DEC-204).
 */
export const PAUSE_BY_OTHERS_PRIVACY =
  "ほかの参加者は、あなたを「中断」にできます。その間、あなたの実行リストの残りを、ほかの参加者が引き継げます。あなたは、いつでも「中断」を外せます。";

/** Who added an item stays with it and is shown (SHR-ADD-003, SHR-ADD-009). */
export const ITEM_CREATOR_PRIVACY =
  "アイテムには、追加した人を区別する値が残ります。誰が追加したかは、参加者全員に、ニックネームで表示されます。";

/**
 * Whoever holds an item for another member (received in a handoff, or taken
 * over) changes its content while holding it, but not the day and not the
 * protection level, and does not delete it (SHR-DEC-262, 264 to 267). The
 * user confirmed the wording (SHR-DEC-269).
 */
export const HOLDER_EDIT_PRIVACY =
  "受け渡しや引き継ぎでアイテムを受け取った参加者は、持っている間、そのアイテムの内容を変更できます（参加日、保護設定、削除を除く）。";

export const SIGN_IN_PRIVACY: PrivacyText = {
  lead: "共有を使うには、Google アカウントでのログインが必要です。",
  points: [
    "ログインすると、認証のために、Google アカウントを識別する番号だけがサーバー（Google の Firebase）へ保存されます。メールアドレスと名前は保存されません。",
    "識別する番号は、他の参加者の画面には表示されません。運用者は、管理画面で見ることができます。",
    "共有を使わない場合、ログインは要りません。",
  ],
};

export const CREATE_ROOM_PRIVACY: PrivacyText = {
  lead: "共有を始める前に、確認してください。",
  points: [
    "共有されるもの: このイベントのすべてのアイテムの、サークル名、参加日、ブロック、番号、タイトル、数量、優先度、購入状態（買えた数を含む）、価格、備考、URL、保護設定、追加した方法（表から取り込んだか、アプリで追加したか）、表の行と照合するための値（短い符号で、表の内容そのものではありません）。マップとホールの設定。",
    "共有されないもの: この端末だけの表示の設定。",
    `参加者は全員、購入状態、価格、備考を書き換えられます。参加者は、アイテムを 1 件ずつ追加でき（1 人 ${SHARING_LIMITS.memberAddedItemCount} 件まで）、自分が追加したアイテムの内容（URL と保護設定を含む）の変更と削除ができます。それ以外の、まとめての追加、ほかの人が追加したアイテムの削除と内容（URL と保護設定を含む）の変更ができるのは、次の場合を除いて、共有を始めたあなただけです。保護設定が「保護なし」のアイテムは、誰かが購入を記録すると、自動で「削除のみ許可」になります。`,
    HOLDER_EDIT_PRIVACY,
    ITEM_CREATOR_PRIVACY,
    "このイベントを表（スプレッドシート）から作った場合は、表の URL、シート名、最後に取り込んだ日時も、サーバーに保存されます。あなたが別の端末で「アイテム更新」を続けるためのもので、他の参加者には見えません。運用者は、管理画面で見ることができます。",
    "参加者それぞれの回る順番（実行列の並びと、ホールを回る順番）は、他の参加者から見えます。",
    PLACEMENT_MARK_PRIVACY,
    HANDOFF_PRIVACY,
    TAKEOVER_PRIVACY,
    PAUSE_BY_OTHERS_PRIVACY,
    `招待の URL または QR コードを受け取った人は、誰でも参加できます（あなたを含めて ${ROOM_SETTINGS.maxMembers} 人まで）。信頼できる相手にだけ渡してください。漏れたときは、招待を作り直すと、古い招待は使えなくなります。`,
    "マップは参加者の端末へ配られ、退出や共有の終了の後も、その端末に残ります。",
    "備考とニックネームには、本名や連絡先など、個人を特定できる内容を書かないでください。",
    `共有の内容は、サーバーに保存されます。期限（${ROOM_LIFETIME_HOURS} 時間）を過ぎると読み書きできなくなり、あなたが共有を終了すると削除されます。終了しないまま期限が切れた共有は、運用者が後日まとめて削除します。`,
    "運用者は、管理画面で、共有の内容とニックネームを見ることができます。メールアドレスと名前は、サーバーに保存されないので、運用者にも見えません。",
    "通信が切れている間や、サーバーが止まっている間は、変更が他の参加者へ届かないことがあります。この端末の買い物リストは、そのまま使えます。",
  ],
};

export const JOIN_ROOM_PRIVACY: PrivacyText = {
  lead: "参加する前に、確認してください。",
  points: [
    "ニックネームは、この共有の参加者全員に表示されます。本名など、個人を特定できる名前は避けてください。",
    "あなたが変えた購入状態、価格、備考は、参加者全員に届きます。誰が変えたかは、ニックネームで表示されます。",
    `あなたは、アイテムを 1 件ずつ追加できます（${SHARING_LIMITS.memberAddedItemCount} 件まで）。追加したアイテムは、参加者全員に届き、あなたが退出した後も共有に残ります。自分が追加したアイテムは、内容（URL と保護設定を含む）の変更と削除ができます。`,
    HOLDER_EDIT_PRIVACY,
    ITEM_CREATOR_PRIVACY,
    "あなたの回る順番（実行列の並びと、ホールを回る順番）は、他の参加者から見えます。",
    PLACEMENT_MARK_PRIVACY,
    HANDOFF_PRIVACY,
    TAKEOVER_PRIVACY,
    PAUSE_BY_OTHERS_PRIVACY,
    "共有のアイテム（URL と保護設定を含む）とマップが、この端末に取り込まれます。退出した後も、この端末に残ります。",
    "Google アカウントのメールアドレスと名前は、サーバーに保存されず、他の参加者にも運用者にも見えません。運用者は、管理画面で、共有の内容とニックネームを見ることができます。",
    "共有の内容は、サーバーに保存されます。期限を過ぎるか、共有を始めた人が終了すると、使えなくなります。",
    "通信が切れている間や、サーバーが止まっている間は、変更が他の参加者へ届かないことがあります。この端末の買い物リストは、そのまま使えます。",
  ],
};

const DATE_TIME = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** A moment as the user reads it, in the device's time zone. */
export const formatDateTime = (time: number): string =>
  DATE_TIME.format(new Date(time));

/** How long until `time`, in the largest unit that fits. */
export function formatRemaining(time: number, now: number): string {
  const minutes = Math.floor((time - now) / 60_000);
  if (minutes <= 0) return "期限切れ";
  if (minutes < 60) return `あと${minutes}分`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `あと${hours}時間` : `あと${Math.floor(hours / 24)}日`;
}
