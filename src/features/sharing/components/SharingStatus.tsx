import React from "react";

export type SharingStatusProps = {
  /** The shared event that is read-only in this tab. */
  readonly eventName: string;
  /**
   * Another tab changed the event's room link (a rename, a delete) while this
   * tab showed it. Only a reload brings this tab up to date.
   */
  readonly reloadNeeded?: boolean;
};

const detailButton =
  "min-h-8 flex-none rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100";

/**
 * Shown above a shared event in a tab that does not hold the sharing lock.
 * Such a tab neither sends nor receives, so what it shows can be out of date.
 *
 * One line while it is closed, so that it takes little of a small screen;
 * the explanation opens below it when asked for (2026-12-16).
 */
const SharingStatus: React.FC<SharingStatusProps> = ({
  eventName,
  reloadNeeded = false,
}) => {
  const [open, setOpen] = React.useState(false);
  const detailId = React.useId();
  return (
    <div
      data-testid={
        reloadNeeded ? "sharing-reload-notice" : "sharing-read-only-notice"
      }
      className={`border-b px-3 py-1 text-xs text-slate-900 ${
        reloadNeeded
          ? "border-amber-300 bg-amber-50"
          : "border-sky-300 bg-sky-50"
      }`}
    >
      <div className="flex items-center gap-2">
        <strong className="min-w-0 flex-1 font-bold">
          {reloadNeeded
            ? "再読み込みが必要（編集できません）"
            : "別のタブで共有中（編集できません）"}
        </strong>
        <button
          type="button"
          className={detailButton}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
          data-testid="sharing-status-detail-toggle"
        >
          {open ? "閉じる" : "詳細"}
        </button>
      </div>
      {open && (
        <p
          id={detailId}
          className="m-0 mt-1"
          data-testid="sharing-status-detail"
        >
          {reloadNeeded
            ? `別のタブで「${eventName}」の共有の結び付けが変わりました（名前の変更、削除など）。このタブの表示は古いため、編集できません。このタブを再読み込みしてください。`
            : `このタブでは「${eventName}」を編集できません。表示が古い可能性があります。最新の内容は、共有を担当しているタブで確認するか、このタブを再読み込みしてください。`}
        </p>
      )}
    </div>
  );
};

export default SharingStatus;
