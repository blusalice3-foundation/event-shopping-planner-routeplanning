import { useDialogViewport } from "../hooks/useDialogViewport";
import { useModalDialogBehavior } from "../hooks/useModalDialogBehavior";
import React, { useId, useState } from "react";

interface UrlUpdateDialogProps {
  currentUrl: string;
  currentSheetName?: string;
  onConfirm: (url: string, sheetName: string) => void;
  onCancel: () => void;
}

const UrlUpdateDialog: React.FC<UrlUpdateDialogProps> = ({
  currentUrl,
  currentSheetName = "",
  onConfirm,
  onCancel,
}) => {
  const viewportRef = useDialogViewport(true);
  const titleId = useId();
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    containExternalFocus: true,
    onEscape: onCancel,
  });
  const [url, setUrl] = useState(currentUrl);
  const [sheetName, setSheetName] = useState(currentSheetName);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (url.trim()) {
      onConfirm(url.trim(), sheetName.trim());
    }
  };

  return (
    <div
      ref={viewportRef}
      className="esp-dialog-viewport fixed inset-0 bg-black/50 flex items-center justify-center z-50"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
        className="esp-dialog-panel bg-white dark:bg-slate-800 rounded-lg shadow-xl max-w-md w-full"
      >
        <div className="p-6">
          <h2
            id={titleId}
            className="text-xl font-bold text-slate-900 dark:text-white mb-4"
          >
            スプレッドシートURLを更新
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="url"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                スプレッドシートURL
              </label>
              <input
                type="text"
                id="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full p-2 border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="https://docs.google.com/spreadsheets/d/..."
                required
              />
            </div>

            <div>
              <label
                htmlFor="sheetName"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                シート名（オプション）
              </label>
              <input
                type="text"
                id="sheetName"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                className="w-full p-2 border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="シート1"
              />
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                名前を指定すると名称を優先します。空欄の場合はURLのgid、gidもなければ先頭シートを使用します。
              </p>
            </div>

            <div className="esp-dialog-actions flex justify-end gap-3 pt-4">
              <button
                type="button"
                onClick={onCancel}
                className="min-h-11 px-4 py-2 text-sm font-medium rounded-lg text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 transition-colors flex-1 sm:flex-none sm:min-w-28"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="min-h-11 px-4 py-2 text-sm font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700 transition-colors flex-1 sm:flex-none sm:min-w-28"
              >
                更新
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default UrlUpdateDialog;
