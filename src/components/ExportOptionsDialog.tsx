import { useModalDialogBehavior } from "../hooks/useModalDialogBehavior";
import type {
  ContentManifest,
  WorkbookContentSection,
} from "../xlsx/domain/consistencyWorkbook";
import React, { useId, useMemo, useState } from "react";
import { ExportOptions } from "../types/export";

interface ExportOptionsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onExport: (options: ExportOptions) => void;
  hasMapData: boolean;
  previewManifest?: (options: ExportOptions) => ContentManifest;
}

const ExportOptionsDialog: React.FC<ExportOptionsDialogProps> = ({
  isOpen,
  onClose,
  onExport,
  hasMapData,
  previewManifest,
}) => {
  const titleId = useId();
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    containExternalFocus: true,
    onEscape: onClose,
  });
  const [options, setOptions] = useState<ExportOptions>({
    includeItems: true,
    includeLayoutInfo: true,
    includeMapData: hasMapData,
    includeRouteInfo: true,
    format: "full",
  });

  const handleFormatChange = (format: "full" | "simple") => {
    if (format === "simple") {
      setOptions({
        includeItems: true,
        includeLayoutInfo: false,
        includeMapData: false,
        includeRouteInfo: false,
        format: "simple",
      });
    } else {
      setOptions({
        includeItems: true,
        includeLayoutInfo: true,
        includeMapData: hasMapData,
        includeRouteInfo: true,
        format: "full",
      });
    }
  };

  const handleExport = () => {
    onExport(options);
    onClose();
  };

  const {
    includeItems,
    includeLayoutInfo,
    includeMapData,
    includeRouteInfo,
    format,
  } = options;
  const { manifest, previewError } = useMemo((): {
    manifest?: ContentManifest;
    previewError?: string;
  } => {
    try {
      return {
        manifest: previewManifest?.({
          includeItems,
          includeLayoutInfo,
          includeMapData,
          includeRouteInfo,
          format,
        }),
      };
    } catch (error) {
      return {
        previewError:
          error instanceof Error ? error.message : "出力範囲を確認できません。",
      };
    }
  }, [
    previewManifest,
    includeItems,
    includeLayoutInfo,
    includeMapData,
    includeRouteInfo,
    format,
  ]);
  const sectionLabels: Record<WorkbookContentSection, string> = {
    items: "アイテム",
    metadata: "イベント情報",
    layout: "配置・モード",
    maps: "図面",
    mapSettings: "回転・表示位置",
    blockDetectionSettings: "ブロック検出設定",
    selectedMaps: "利用マップ選択",
    simpleHalls: "簡易ホール",
    mapHalls: "詳細ホール",
    maplessAssignments: "マップなしの所属",
    mapAssignments: "マップ別の所属",
    maplessOrder: "マップなしのホール順",
    mapOrder: "マップ別のホール順",
    maplessVisits: "マップなしの訪問アイテム",
    mapVisits: "マップ別の訪問アイテム",
    routes: "保存経路",
    legacyPending: "保留中の旧設定",
  };
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
        className="mx-4 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg bg-white shadow-xl dark:bg-slate-800"
      >
        {/* ヘッダー */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 py-1 pl-4 pr-1 dark:border-slate-700">
          <h2
            id={titleId}
            className="text-lg font-semibold text-slate-900 dark:text-white"
          >
            エクスポート設定
          </h2>
          <button
            aria-label="閉じる"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* コンテンツ */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {/* ファイル形式 */}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
              ファイル形式
            </legend>
            {(
              [
                ["full", "完全版（.xlsx）", "全データ含む"],
                ["simple", "簡易版（.xlsx）", "アイテムのみ（v1互換）"],
              ] as const
            ).map(([format, label, description]) => (
              <label
                key={format}
                className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
                  options.format === format
                    ? "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40"
                    : "border-slate-200 dark:border-slate-600"
                }`}
              >
                <input
                  type="radio"
                  name="format"
                  checked={options.format === format}
                  onChange={() => handleFormatChange(format)}
                  className="mt-0.5 h-5 w-5 shrink-0 border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {label}
                  </span>
                  <span className="block text-sm text-slate-600 dark:text-slate-300">
                    {description}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          {/* チェックボックス */}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
              出力する内容
            </legend>
            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900/40">
              <input
                type="checkbox"
                checked={options.includeItems}
                disabled
                className="h-5 w-5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm text-slate-600 dark:text-slate-300">
                アイテムデータ（必須）
              </span>
            </label>
            {(
              [
                ["includeLayoutInfo", "配置情報（実行列・候補リストの順序）"],
                ["includeMapData", "マップ・表示位置・ブロック検出設定"],
                ["includeRouteInfo", "ホール定義・所属・巡回設定"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className={`flex min-h-12 items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-600 ${
                  options.format === "simple"
                    ? "bg-slate-50 dark:bg-slate-900/40"
                    : "cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(e) =>
                    setOptions({ ...options, [key]: e.target.checked })
                  }
                  disabled={options.format === "simple"}
                  className="h-5 w-5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                />
                <span
                  className={`text-sm ${options.format === "simple" ? "text-slate-500 dark:text-slate-400" : "text-slate-700 dark:text-slate-200"}`}
                >
                  {label}
                </span>
              </label>
            ))}
          </fieldset>

          {previewError && (
            <p role="alert" className="text-red-600">
              {previewError}
            </p>
          )}
          {manifest && (
            <details
              className="group rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-700 dark:border-slate-600 dark:bg-slate-900/40 dark:text-slate-200"
              open={manifest.omissions.length > 0}
            >
              <summary className="relative flex min-h-12 cursor-pointer list-none flex-col justify-center py-2 pl-3 pr-10 [&::-webkit-details-marker]:hidden">
                <svg
                  className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500 transition-transform group-open:rotate-180 dark:text-slate-300"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
                <span className="font-semibold">出力される件数の内訳</span>
                <span
                  className={
                    manifest.omissions.length
                      ? "text-amber-700 dark:text-amber-300"
                      : "text-slate-600 dark:text-slate-300"
                  }
                >
                  {manifest.omissions.length
                    ? `省略する情報が ${manifest.omissions.length} 種類あります`
                    : "省略される保存情報はありません"}
                </span>
              </summary>
              <section className="px-3 pb-3" aria-live="polite">
                <h3 className="font-semibold">出力する情報</h3>
                <ul>
                  {Object.entries(manifest.sections)
                    .filter(([, value]) => value.included)
                    .map(([key, value]) => (
                      <li key={key}>
                        {sectionLabels[key as WorkbookContentSection]}:{" "}
                        {value.count}件
                      </li>
                    ))}
                </ul>
                <h3 className="font-semibold mt-2">省略する情報</h3>
                {manifest.omissions.length ? (
                  <ul>
                    {manifest.omissions.map((entry) => (
                      <li key={entry.section}>
                        {sectionLabels[entry.section]}: {entry.count}件 —{" "}
                        {entry.reason}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>省略される保存情報はありません。</p>
                )}
              </section>
            </details>
          )}
        </div>

        {/* フッター */}
        <div className="flex shrink-0 gap-2 border-t border-slate-200 px-4 py-3 dark:border-slate-700">
          <button
            onClick={onClose}
            className="min-h-12 flex-1 rounded-lg bg-slate-200 px-4 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
          >
            キャンセル
          </button>
          <button
            onClick={handleExport}
            disabled={!!previewError}
            className="min-h-12 flex-1 rounded-lg bg-blue-600 px-4 py-2 font-bold text-white transition-colors hover:bg-blue-700 disabled:bg-slate-400"
          >
            エクスポート
          </button>
        </div>
      </div>
    </div>
  );
};

export default ExportOptionsDialog;
