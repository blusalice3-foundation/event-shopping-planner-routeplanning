import React from "react";
import { createPortal } from "react-dom";
import { acquireBodyScrollLock } from "../../../utils/bodyScrollLock";
import SharingEntry from "../../sharing/components/SharingEntry";
import type { SharingAvailability } from "../../sharing/domain/featureGate";
import type { LayoutMode } from "../types";

export type AppSideMenuEventSummary = {
  readonly name: string;
  readonly itemCount: number;
  readonly dayCount: number;
};

// マップ単独表示のときだけ渡す、表示中のマップに対する操作。
export type AppSideMenuMapTools = {
  readonly mapName: string;
  readonly blockCount: number | null;
  readonly onOpenVisitList: () => void;
  readonly onOpenBlockDefinition: () => void;
  readonly onOpenHallDefinition: () => void;
  readonly onOpenHallOrder: (() => void) | null;
  readonly onImportMap: () => void;
};

// 共有の入口。機能フラグがONで接続設定が揃っている版だけ、項目を表示する。
export type AppSideMenuSharingEntry = {
  readonly availability: SharingAvailability;
  readonly onOpen: () => void;
};

export type AppSideMenuProps = {
  readonly open: boolean;
  readonly layoutMode: LayoutMode;
  readonly activeEventName: string | null;
  readonly isEventListScreen: boolean;
  readonly events: readonly AppSideMenuEventSummary[];
  readonly showSimpleHallDefinition: boolean;
  readonly showHallOrder: boolean;
  readonly mapTools?: AppSideMenuMapTools | null;
  readonly sharingEntry?: AppSideMenuSharingEntry | null;
  readonly onClose: () => void;
  readonly onShowEventList: () => void;
  readonly onSelectEvent: (eventName: string) => void;
  readonly onOpenSimpleHallDefinition: () => void;
  readonly onOpenHallOrder: () => void;
  readonly onOpenSettings: () => void;
};

const secondaryButtonClass =
  "flex min-h-10 w-full touch-manipulation select-none items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-semibold text-slate-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800";

const primaryButtonClass =
  "flex min-h-11 w-full touch-manipulation select-none items-center gap-2.5 rounded-[10px] border border-slate-300 bg-slate-50 px-3 text-left text-[15px] font-bold text-slate-900 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

const MapToolIcon: React.FC<{ readonly d: string }> = ({ d }) => (
  <svg
    aria-hidden="true"
    className="pointer-events-none h-[18px] w-[18px] flex-none"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    viewBox="0 0 24 24"
  >
    <path d={d} />
  </svg>
);

const AppSideMenu: React.FC<AppSideMenuProps> = ({
  open,
  layoutMode,
  activeEventName,
  isEventListScreen,
  events,
  showSimpleHallDefinition,
  showHallOrder,
  mapTools = null,
  sharingEntry = null,
  onClose,
  onShowEventList,
  onSelectEvent,
  onOpenSimpleHallDefinition,
  onOpenHallOrder,
  onOpenSettings,
}) => {
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!open) return;
    const release = acquireBodyScrollLock({
      lockTouchAction: true,
      lockDocumentPosition: true,
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    closeButtonRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      release();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return createPortal(
    <div className="fixed inset-0 z-[120]" data-testid="app-side-menu-layer">
      <div
        className="absolute inset-0 bg-slate-950/60"
        data-testid="app-side-menu-backdrop"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="メインメニュー"
        data-testid="app-side-menu"
        className={`absolute inset-y-0 left-0 flex max-w-[85vw] flex-col border-r border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${
          layoutMode === "smartphone" ? "w-[304px]" : "w-80"
        }`}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 py-2 pl-4 pr-2 dark:border-slate-800">
          <h2 className="flex-1 text-[17px] font-bold">メニュー</h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="メインメニューを閉じる"
            className="flex h-8 w-8 touch-manipulation select-none items-center justify-center rounded-full text-slate-600 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <svg
              aria-hidden="true"
              className="pointer-events-none h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              viewBox="0 0 24 24"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {!isEventListScreen && (
          <div className="border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
            <button
              type="button"
              onClick={run(onShowEventList)}
              className={primaryButtonClass}
            >
              <svg
                aria-hidden="true"
                className="pointer-events-none h-[18px] w-[18px] flex-none"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                viewBox="0 0 24 24"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
              <span className="flex-1">イベント一覧画面へ</span>
              <svg
                aria-hidden="true"
                className="pointer-events-none h-4 w-4 flex-none text-slate-400"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                viewBox="0 0 24 24"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col">
          <h3 className="px-4 pb-1.5 pt-2.5 text-[13px] font-bold text-slate-500 dark:text-slate-400">
            作成済みのイベント{" "}
            <span className="font-medium">{events.length}</span>
          </h3>
          <div
            className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 pb-2"
            data-testid="app-side-menu-events"
          >
            {events.length === 0 ? (
              <p className="px-1 py-2 text-sm text-slate-500 dark:text-slate-400">
                作成済みのイベントはありません
              </p>
            ) : (
              events.map((event) => {
                const isCurrent =
                  !isEventListScreen && event.name === activeEventName;
                return (
                  <button
                    key={event.name}
                    type="button"
                    aria-current={isCurrent ? "page" : undefined}
                    onClick={
                      isCurrent ? onClose : run(() => onSelectEvent(event.name))
                    }
                    className={`flex min-h-[52px] flex-none touch-manipulation select-none items-center gap-2 rounded-[10px] border px-2.5 py-1.5 text-left transition-colors [-webkit-tap-highlight-color:transparent] ${
                      isCurrent
                        ? "border-blue-500 bg-blue-50 dark:bg-blue-900/50"
                        : "border-transparent bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[15px] font-bold">
                        {event.name}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {event.dayCount}日・{event.itemCount}アイテム
                      </span>
                    </span>
                    {isCurrent && (
                      <span className="flex-none rounded bg-blue-600 px-1.5 py-px text-xs font-bold text-white dark:bg-blue-300 dark:text-slate-900">
                        表示中
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {mapTools && (
          <div
            role="group"
            aria-label="このマップ"
            data-testid="app-side-menu-map-tools"
            className="flex flex-col gap-0.5 border-t border-slate-200 px-3 pb-1.5 pt-2 dark:border-slate-700"
          >
            <h3 className="flex items-baseline gap-1.5 px-1 pb-1 text-[13px] font-bold text-slate-500 dark:text-slate-400">
              <span className="flex-none">このマップ</span>
              <span className="min-w-0 truncate font-medium">
                {mapTools.mapName}
              </span>
            </h3>
            <button
              type="button"
              onClick={run(mapTools.onOpenVisitList)}
              className={secondaryButtonClass}
            >
              <MapToolIcon d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
              訪問リスト
            </button>
            <button
              type="button"
              onClick={run(mapTools.onOpenBlockDefinition)}
              aria-label="ブロック定義"
              className={secondaryButtonClass}
            >
              <MapToolIcon d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
              <span className="flex-1">ブロック定義</span>
              {mapTools.blockCount !== null && (
                <span className="flex-none text-xs font-medium text-slate-500 dark:text-slate-400">
                  {mapTools.blockCount}件
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={run(mapTools.onOpenHallDefinition)}
              className={secondaryButtonClass}
            >
              <MapToolIcon d="M2 12L12 6l10 6M4 12v6h16v-6" />
              ホール定義
            </button>
            {mapTools.onOpenHallOrder && (
              <button
                type="button"
                onClick={run(mapTools.onOpenHallOrder)}
                className={secondaryButtonClass}
              >
                <MapToolIcon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                ホール間移動順序
              </button>
            )}
            <button
              type="button"
              onClick={run(mapTools.onImportMap)}
              className={secondaryButtonClass}
            >
              <MapToolIcon d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" />
              マップデータ取り込み
            </button>
          </div>
        )}

        <div className="flex flex-col gap-0.5 border-t border-slate-200 px-3 pb-3 pt-2 dark:border-slate-700">
          {showSimpleHallDefinition && (
            <button
              type="button"
              onClick={run(onOpenSimpleHallDefinition)}
              title="ホール定義（ブロック割当）"
              className={secondaryButtonClass}
            >
              <svg
                aria-hidden="true"
                className="pointer-events-none h-[18px] w-[18px] flex-none"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                viewBox="0 0 24 24"
              >
                <path d="M2 12L12 6l10 6M4 12v6h16v-6" />
              </svg>
              ホール定義（ブロック割当）
            </button>
          )}
          {showHallOrder && (
            <button
              type="button"
              onClick={run(onOpenHallOrder)}
              title="ホール間移動順序"
              className={secondaryButtonClass}
            >
              <svg
                aria-hidden="true"
                className="pointer-events-none h-[18px] w-[18px] flex-none"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                viewBox="0 0 24 24"
              >
                <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              ホール間移動順序
            </button>
          )}
          {sharingEntry && (
            <SharingEntry
              availability={sharingEntry.availability}
              onOpen={run(sharingEntry.onOpen)}
              className={secondaryButtonClass}
            />
          )}
          <button
            type="button"
            onClick={run(onOpenSettings)}
            title="表示項目の設定"
            aria-label="表示項目の設定"
            className={primaryButtonClass}
          >
            <svg
              aria-hidden="true"
              className="pointer-events-none h-[18px] w-[18px] flex-none"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
            設定
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  );
};

export default AppSideMenu;
