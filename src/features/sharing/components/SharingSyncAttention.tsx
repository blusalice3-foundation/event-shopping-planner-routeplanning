import React from "react";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import {
  SHARED_ITEM_FIELD_NAMES,
  type SharedItemFields,
} from "../domain/sharedItem";
import { applyItemChange } from "../domain/syncOperations";
import {
  PURCHASE_STATUS_LABELS,
  type RoomSyncView,
  type SyncAttention,
  type SyncAttentionChoice,
  type SyncAttentionKind,
} from "../domain/syncState";
import { buttonClass, cardClass, primaryButtonClass } from "./sharingUi";

const FIELD_LABELS: Readonly<Record<keyof SharedItemFields, string>> = {
  circle: "サークル名",
  eventDate: "参加日",
  block: "ブロック",
  number: "ナンバー",
  title: "タイトル",
  quantity: "数量",
  priorityLevel: "優先度",
  purchaseStatus: "購入の状態",
  limitedPurchasedQuantity: "限定購入の購入数",
  price: "金額",
  remarks: "備考",
  url: "URL",
  protectionLevel: "保護設定",
  source: "追加した方法",
  sheetIdentityFingerprint: "表との照合用の値",
};
const PRIORITY_LABELS: Readonly<Record<string, string>> = {
  none: "なし",
  priority: "優先",
  highest: "最優先",
};
// The words of the protection button on an item.
const PROTECTION_LABELS: Readonly<Record<string, string>> = {
  full: "完全保護",
  deletable: "削除のみ許可",
  none: "保護なし",
};
const SOURCE_LABELS: Readonly<Record<string, string>> = {
  spreadsheet: "表から取り込み",
  app: "アプリで追加",
};
const KIND_TEXT: Readonly<Record<SyncAttentionKind, string>> = {
  conflict:
    "ほかの人の変更と重なったため、この端末の変更は反映されていません。いまはサーバーが確定した内容を表示しています。",
  held: "前回この端末で行い、まだ送っていない変更です。その間にサーバーの内容が変わっている場合があります。",
  unshareable:
    "共有できる範囲（文字数、数量、金額、件数、役割）を超えているため、送っていません。値を直すか、サーバーの内容へ戻してください。",
  failed:
    "サーバーがこの変更を受け付けなかったため、サーバーの内容へ戻しました。",
  offline:
    "サーバーとつながっていない間に行った、アイテムの内容の変更です（追加・削除を含みます）。自動では送りません。サーバーとつながってから、内容を確かめて送ってください。",
};

const show = (
  fields: SharedItemFields | null,
  name: keyof SharedItemFields,
): string => {
  if (!fields) return "（アイテムなし）";
  const value = fields[name];
  if (name === "purchaseStatus")
    return PURCHASE_STATUS_LABELS[fields.purchaseStatus];
  if (name === "priorityLevel") return PRIORITY_LABELS[fields.priorityLevel];
  if (name === "protectionLevel" || name === "source") {
    if (value === null) return "未設定";
    return (
      (name === "source" ? SOURCE_LABELS : PROTECTION_LABELS)[String(value)] ??
      String(value)
    );
  }
  if (value === null) return "未入力";
  return value === "" ? "（空）" : String(value);
};

/**
 * What the device wanted: its change on top of what the server holds. The
 * rows are the fields in which this differs from the server, so a field the
 * device did not change is not listed as its change.
 */
const wantedOf = (attention: SyncAttention): SharedItemFields | null =>
  attention.kind === "conflict" ||
  attention.kind === "failed" ||
  ((attention.kind === "held" || attention.kind === "offline") &&
    attention.canReapply)
    ? attention.changes.reduce<SharedItemFields | null>(
        (fields, change) => applyItemChange(fields, change),
        attention.server,
      )
    : attention.device;

function AttentionCard({
  attention,
  view,
  onResolve,
}: {
  attention: SyncAttention;
  view: RoomSyncView;
  onResolve(itemId: string, choice: SyncAttentionChoice): void;
}) {
  const wanted = wantedOf(attention);
  const server = attention.server;
  const rows =
    wanted && server
      ? SHARED_ITEM_FIELD_NAMES.filter((name) => wanted[name] !== server[name])
      : [];
  const changedBy = view.members.find(
    (member) => member.uid === attention.serverChangedByUid,
  );
  const headingId = React.useId();
  return (
    <li
      className={cardClass}
      aria-labelledby={headingId}
      data-testid="sharing-attention-item"
      data-item-id={attention.itemId}
    >
      <h3 id={headingId} className="font-bold">
        {attention.label}
      </h3>
      <p className="my-1">{KIND_TEXT[attention.kind]}</p>
      {rows.length > 0 ? (
        <table className="my-2 w-full table-fixed border-collapse text-left text-sm">
          <thead>
            <tr>
              <th scope="col" className="w-1/4 py-1 pr-2 font-bold">
                項目
              </th>
              <th scope="col" className="py-1 pr-2 font-bold">
                この端末の変更
              </th>
              <th scope="col" className="py-1 font-bold">
                サーバーが確定した内容
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((name) => (
              <tr
                key={name}
                className="border-t border-slate-200 dark:border-slate-600"
              >
                <th scope="row" className="py-1 pr-2 align-top font-normal">
                  {FIELD_LABELS[name]}
                </th>
                <td className="break-words py-1 pr-2 align-top">
                  {show(wanted, name)}
                </td>
                <td className="break-words py-1 align-top">
                  {show(server, name)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="font-bold">この端末</dt>
          <dd>{wanted ? "アイテムがあります" : "アイテムがありません"}</dd>
          <dt className="font-bold">サーバー</dt>
          <dd>
            {server
              ? "アイテムがあります"
              : "アイテムがありません（削除済みを含む）"}
          </dd>
        </dl>
      )}
      {changedBy && (
        <p className="my-1 text-xs">
          サーバーの購入記録を最後に変えた人：
          {changedBy.uid === view.uid ? "自分" : `${changedBy.nickname}さん`}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {attention.canReapply && (
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => onResolve(attention.itemId, "reapply")}
          >
            {attention.kind === "offline"
              ? "この端末の変更を送る"
              : "この端末の変更をもう一度送る"}
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          onClick={() => onResolve(attention.itemId, "discard")}
        >
          {attention.kind === "failed"
            ? "確認した"
            : "サーバーの内容にする（この端末の変更を捨てる）"}
        </button>
      </div>
    </li>
  );
}

export type SharingSyncAttentionProps = {
  view: RoomSyncView;
  onResolve(itemId: string, choice: SyncAttentionChoice): void;
  onClose(): void;
  /**
   * Where the focus goes when the list closes and the control that opened
   * it is gone (the last change was decided): the first control in here.
   */
  fallbackFocusRef?: React.RefObject<HTMLElement | null>;
};

/**
 * The changes of this device that need the user's decision (SHR-SYNC-008):
 * for each, the value this device wanted, the value the server confirmed,
 * and the choice between sending again and discarding.
 */
const SharingSyncAttention: React.FC<SharingSyncAttentionProps> = ({
  view,
  onResolve,
  onClose,
  fallbackFocusRef,
}) => {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    containExternalFocus: true,
    onEscape: onClose,
    initialFocusRef: headingRef,
    fallbackFocusRef,
  });
  // A resolved item leaves the list, and its button with it: the focus goes
  // back to the heading instead of being left on nothing.
  const count = view.attention.length;
  React.useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body)
      headingRef.current?.focus({ preventScroll: true });
  }, [count]);
  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="要確認の変更"
      data-testid="sharing-attention-dialog"
    >
      <section className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white p-5 text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="mb-3 shrink-0 text-lg font-bold outline-none"
        >
          要確認の変更（{count}件）
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {count === 0 ? (
            <p className="my-2 text-sm">確認が必要な変更はありません。</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {view.attention.map((attention) => (
                <AttentionCard
                  key={attention.itemId}
                  attention={attention}
                  view={view}
                  onResolve={onResolve}
                />
              ))}
            </ul>
          )}
        </div>
        <div className="mt-4 flex shrink-0 justify-end border-t border-slate-200 pt-4 dark:border-slate-700">
          <button type="button" className={buttonClass} onClick={onClose}>
            閉じる
          </button>
        </div>
      </section>
    </div>
  );
};

export default SharingSyncAttention;
