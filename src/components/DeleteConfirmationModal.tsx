import { acquireBodyScrollLock } from "../utils/bodyScrollLock";
import { useModalFocusBoundary } from "../hooks/useModalFocusBoundary";
import React from "react";
import { createPortal } from "react-dom";
import { ShoppingItem } from "../types/item";

interface DeleteConfirmationModalProps {
  item: ShoppingItem;
  onConfirm: () => void;
  onCancel: () => void;
  /** 対象のアイテムの下に足す注意（共有中に、ほかの人が回っているアイテムなど）。 */
  note?: React.ReactNode;
}

const DeleteConfirmationModal: React.FC<DeleteConfirmationModalProps> = ({
  item,
  onConfirm,
  onCancel,
  note,
}) => {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useModalFocusBoundary({ isOpen: true, dialogRef });
  React.useEffect(() => acquireBodyScrollLock({ lockOverscroll: true }), []);
  // マップのセルポップアップ（document.body・z-50）から開いても前面に出るよう、
  // 編集画面と同じ重なり順で document.body へ描画する。
  return createPortal(
    <div
      className="esp-dialog-viewport fixed inset-0 bg-black/60 flex items-center justify-center z-[70] animate-fade-in"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
    >
      <div
        className="esp-dialog-panel bg-white dark:bg-slate-800 rounded-lg shadow-xl p-6 w-full max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <h3
          id="delete-modal-title"
          className="text-lg font-bold text-slate-900 dark:text-white"
        >
          アイテムを削除
        </h3>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          以下のアイテムをリストから完全に削除します。この操作は元に戻せません。よろしいですか？
        </p>
        <div className="mt-4 p-4 bg-slate-100 dark:bg-slate-700/50 rounded-md space-y-2 text-sm text-slate-800 dark:text-slate-200">
          <div>
            <span className="font-semibold text-slate-500 dark:text-slate-400">
              サークル:
            </span>{" "}
            {item.circle}
          </div>
          <div>
            <span className="font-semibold text-slate-500 dark:text-slate-400">
              タイトル:
            </span>{" "}
            {item.title || "(タイトルなし)"}
          </div>
          <div>
            <span className="font-semibold text-slate-500 dark:text-slate-400">
              価格:
            </span>{" "}
            {item.price === null ? (
              <span className="text-red-600 dark:text-red-400">価格未定</span>
            ) : item.price === 0 ? (
              "¥0"
            ) : (
              `¥${item.price.toLocaleString()}`
            )}
          </div>
        </div>
        {note}
        <div className="esp-dialog-actions mt-6 flex justify-end gap-4">
          <button
            onClick={onCancel}
            className="min-h-11 px-4 py-2 text-sm font-medium rounded-lg text-slate-700 dark:text-slate-200 bg-slate-200 dark:bg-slate-600 hover:bg-slate-300 dark:hover:bg-slate-500 transition-colors focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-slate-500 dark:focus:ring-offset-slate-800 flex-1 sm:flex-none sm:min-w-28"
          >
            No
          </button>
          <button
            onClick={onConfirm}
            className="min-h-11 px-4 py-2 text-sm font-medium rounded-lg text-white bg-red-600 hover:bg-red-700 transition-colors focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-red-500 dark:focus:ring-offset-slate-800 flex-1 sm:flex-none sm:min-w-28"
          >
            Yes
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default DeleteConfirmationModal;
