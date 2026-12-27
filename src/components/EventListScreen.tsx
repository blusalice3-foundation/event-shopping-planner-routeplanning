import { isAppleTouchWebKit } from "../utils/appleTouchWebKit";
import { useModalDialogBehavior } from "../hooks/useModalDialogBehavior";
import React, { useState } from "react";
import TrashIcon from "./icons/TrashIcon";

const DocumentArrowDownIcon: React.FC<React.SVGProps<SVGSVGElement>> = (
  props,
) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
    strokeWidth={1.5}
    stroke="currentColor"
    {...props}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m.75 12 3 3m0 0 3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
    />
  </svg>
);

const DocumentArrowUpIcon: React.FC<React.SVGProps<SVGSVGElement>> = (
  props,
) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
    strokeWidth={1.5}
    stroke="currentColor"
    {...props}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m6.75 12-3-3m0 0-3 3m3-3v6m-1.5-15H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
    />
  </svg>
);

interface EventListScreenProps {
  eventNames: string[];
  onSelect: (name: string) => void;
  onDelete: (name: string) => void;
  onExport: (name: string) => void;
  onUpdate?: (name: string) => void;
  onRename?: (oldName: string) => void;
  onImportMap?: (name: string) => void;
  onImportExportFile?: () => void;
  onExportBackup?: () => void;
  onRestoreBackup?: () => void;
  /** 共有の状態の1行。共有が無効な版では渡されない。 */
  sharingRow?: React.ReactNode;
  /** イベントごとの「共有」。共有が無効な版では渡されない。 */
  onShare?: (name: string) => void;
  /**
   * イベントを削除できない理由（共有が続いている、など）。削除できるときは null。
   * 理由があるときは、確認を出さずに、理由をメニューの中に示す。
   */
  deleteBlockedReason?: (name: string) => string | null;
}

const importActionColorClassName =
  "bg-green-700 text-white transition-colors hover:bg-green-800 focus-visible:bg-green-800 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-2 dark:focus-visible:ring-green-400 dark:focus-visible:ring-offset-slate-900";

const exportBackupActionColorClassName =
  "bg-blue-600 text-white transition-colors hover:bg-blue-700 focus-visible:bg-blue-700 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 dark:focus-visible:ring-blue-300 dark:focus-visible:ring-offset-slate-900";

const restoreBackupActionColorClassName =
  "border border-blue-500 text-blue-700 transition-colors hover:bg-blue-50 focus-visible:bg-blue-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 dark:text-blue-300 dark:hover:bg-blue-950/40 dark:focus-visible:bg-blue-950/40 dark:focus-visible:ring-blue-300 dark:focus-visible:ring-offset-slate-900";

const AppleStorageNotice = () =>
  isAppleTouchWebKit() ? (
    <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
      Safariとホーム画面アプリの保存領域は別です。データを移す場合は、元の画面で「JSONバックアップ保存」を選び、ファイルを端末に保存した後、移行先の「JSONバックアップ復元」で読み込んでください。元の画面のデータはそのまま残ります。
    </p>
  ) : null;

const EventListScreen: React.FC<EventListScreenProps> = ({
  eventNames,
  onSelect,
  onDelete,
  onExport,
  onUpdate,
  onRename,
  onImportMap,
  onImportExportFile,
  onExportBackup,
  onRestoreBackup,
  sharingRow,
  onShare,
  deleteBlockedReason,
}) => {
  const [menuVisibleFor, setMenuVisibleFor] = useState<string | null>(null);
  // 削除を断った理由。メニューを開いているイベントのものだけを示す。
  const [deleteRefusal, setDeleteRefusal] = useState<{
    eventName: string;
    reason: string;
  } | null>(null);
  const shownDeleteRefusal =
    deleteRefusal && deleteRefusal.eventName === menuVisibleFor
      ? deleteRefusal.reason
      : null;
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: menuVisibleFor !== null && eventNames.length > 0,
    containExternalFocus: true,
    onEscape: () => setMenuVisibleFor(null),
  });

  const handleDelete = (eventName: string) => {
    const blockedReason = deleteBlockedReason?.(eventName) ?? null;
    if (blockedReason !== null) {
      setDeleteRefusal({ eventName, reason: blockedReason });
      return;
    }
    setDeleteRefusal(null);
    if (
      window.confirm(
        `「${eventName}」を削除しますか？この操作は元に戻せません。`,
      )
    ) {
      onDelete(eventName);
      setMenuVisibleFor(null);
    }
  };

  const handleDocumentClick = React.useCallback(
    (e: MouseEvent) => {
      if (
        menuVisibleFor &&
        !(e.target as Element).closest("[data-menu-owner]")
      ) {
        setMenuVisibleFor(null);
      }
    },
    [menuVisibleFor],
  );

  React.useEffect(() => {
    document.addEventListener("click", handleDocumentClick);
    return () => {
      document.removeEventListener("click", handleDocumentClick);
    };
  }, [handleDocumentClick]);

  if (eventNames.length === 0) {
    return (
      <div className="text-center py-12 animate-fade-in">
        {sharingRow && <div className="text-left">{sharingRow}</div>}
        <h2 className="text-xl font-semibold text-slate-800 dark:text-slate-200 mb-2">
          保存されたリストはありません
        </h2>
        <p className="text-slate-500 dark:text-slate-400 mb-6">
          「新規リスト作成」から新しいイベントの巡回表を作成してください。
        </p>
        <AppleStorageNotice />
        <div className="flex flex-wrap justify-center gap-2">
          {onImportExportFile && (
            <button
              onClick={onImportExportFile}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ${importActionColorClassName}`}
            >
              <DocumentArrowUpIcon className="w-5 h-5" />
              Excelファイルを取り込み
            </button>
          )}
          {onExportBackup && (
            <button
              onClick={onExportBackup}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ${exportBackupActionColorClassName}`}
            >
              <DocumentArrowDownIcon className="h-5 w-5" />
              JSONバックアップ保存
            </button>
          )}
          {onRestoreBackup && (
            <button
              onClick={onRestoreBackup}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ${restoreBackupActionColorClassName}`}
            >
              <DocumentArrowUpIcon className="h-5 w-5" />
              JSONバックアップ復元
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      {sharingRow}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          保存済みの即売会リスト
        </h2>
        <div className="flex flex-wrap justify-end gap-2">
          {onImportExportFile && (
            <button
              onClick={onImportExportFile}
              className={`inline-flex items-center gap-2 min-h-11 rounded-lg px-3 py-1.5 text-sm ${importActionColorClassName}`}
            >
              <DocumentArrowUpIcon className="w-4 h-4" />
              Excel取り込み
            </button>
          )}
          {onExportBackup && (
            <button
              onClick={onExportBackup}
              className={`inline-flex items-center gap-2 min-h-11 rounded-lg px-3 py-1.5 text-sm ${exportBackupActionColorClassName}`}
            >
              <DocumentArrowDownIcon className="h-4 w-4" />
              JSONバックアップ保存
            </button>
          )}
          {onRestoreBackup && (
            <button
              onClick={onRestoreBackup}
              className={`inline-flex items-center gap-2 min-h-11 rounded-lg px-3 py-1.5 text-sm ${restoreBackupActionColorClassName}`}
            >
              <DocumentArrowUpIcon className="h-4 w-4" />
              JSONバックアップ復元
            </button>
          )}
        </div>
      </div>
      <AppleStorageNotice />
      <div className="bg-white dark:bg-slate-800 rounded-lg shadow overflow-hidden">
        <ul className="divide-y divide-slate-200 dark:divide-slate-700">
          {eventNames.map((name) => (
            <li key={name} className="relative" data-menu-owner>
              <div className="flex items-center">
                <div
                  className="flex-1 p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors duration-200"
                  onClick={() => {
                    if (menuVisibleFor) {
                      setMenuVisibleFor(null);
                    } else {
                      onSelect(name);
                    }
                  }}
                >
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {name}
                  </span>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuVisibleFor(menuVisibleFor === name ? null : name);
                  }}
                  className="p-3 mr-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded transition-colors"
                  aria-label="メニュー"
                >
                  <svg
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <circle cx="12" cy="5" r="2" />
                    <circle cx="12" cy="12" r="2" />
                    <circle cx="12" cy="19" r="2" />
                  </svg>
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* リスト操作メニュー（オーバーレイ） */}
      {menuVisibleFor && (
        <div
          className="esp-dialog-viewport esp-event-menu-viewport fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          onClick={() => {
            setMenuVisibleFor(null);
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={`${menuVisibleFor}の操作`}
            tabIndex={-1}
            onKeyDown={onDialogKeyDown}
            className="esp-dialog-panel esp-event-menu-panel bg-white dark:bg-slate-800 rounded-lg shadow-xl border border-slate-200 dark:border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
              <h3 className="esp-event-menu-title text-sm font-semibold text-slate-800 dark:text-white">
                {menuVisibleFor}
              </h3>
            </div>
            <div className="py-2">
              {onUpdate && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdate(menuVisibleFor);
                    setMenuVisibleFor(null);
                  }}
                  className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <span className="shrink-0 text-lg">🔄</span>
                  <span className="esp-event-menu-action-text">
                    アイテム更新
                  </span>
                </button>
              )}
              {onRename && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRename(menuVisibleFor);
                    setMenuVisibleFor(null);
                  }}
                  className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <span className="shrink-0 text-lg">✏️</span>
                  <span className="esp-event-menu-action-text">名称変更</span>
                </button>
              )}
              {onImportMap && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onImportMap(menuVisibleFor);
                    setMenuVisibleFor(null);
                  }}
                  className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <span className="shrink-0 text-lg">🗺️</span>
                  <span className="esp-event-menu-action-text">
                    マップデータ取り込み
                  </span>
                </button>
              )}
              {onShare && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onShare(menuVisibleFor);
                    setMenuVisibleFor(null);
                  }}
                  className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <span className="shrink-0 text-lg">👥</span>
                  <span className="esp-event-menu-action-text">共有</span>
                </button>
              )}
              <div className="border-t border-slate-200 dark:border-slate-700 my-2" />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onExport(menuVisibleFor);
                  setMenuVisibleFor(null);
                }}
                className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                <DocumentArrowDownIcon className="w-5 h-5 shrink-0 text-blue-500" />
                <span className="esp-event-menu-action-text">
                  Excel形式で出力
                </span>
              </button>
              <div className="border-t border-slate-200 dark:border-slate-700 my-2" />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(menuVisibleFor);
                }}
                className="flex items-center space-x-3 w-full px-4 py-3 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
              >
                <TrashIcon className="w-5 h-5 shrink-0" />
                <span className="esp-event-menu-action-text">削除</span>
              </button>
              {/* 削除を断った理由。確認は出さない。 */}
              {shownDeleteRefusal && (
                <p
                  role="alert"
                  data-event-delete-refusal
                  className="mx-4 mt-1 mb-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  {shownDeleteRefusal}
                </p>
              )}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
              <button
                onClick={() => {
                  setMenuVisibleFor(null);
                }}
                className="min-h-11 w-full py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                キャンセル
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EventListScreen;
