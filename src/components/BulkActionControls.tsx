import React, { useState } from "react";
import type { BulkSortDirection } from "../features/app-shell/types";
import SortAscendingIcon from "./icons/SortAscendingIcon";
import SortDescendingIcon from "./icons/SortDescendingIcon";
import XIcon from "./icons/XIcon";

interface BulkActionControlsProps {
  /** 未指定のときは並べ替えを出さない（候補列だけの選択など）。 */
  onSort?: (direction: BulkSortDirection) => void;
  onClear: () => void;
}

const BulkActionControls: React.FC<BulkActionControlsProps> = ({
  onSort,
  onClear,
}) => {
  const [sortDirection, setSortDirection] = useState<BulkSortDirection>("asc");

  const handleSortClick = () => {
    onSort?.(sortDirection);
    // Toggle direction for the next click
    setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
  };

  // ヘッダーの行の高さを変えない大きさにする（高さが変わると一覧全体の再計算が起きる）。
  return (
    <div className="flex items-center gap-2 animate-fade-in">
      {onSort && (
        <button
          onClick={handleSortClick}
          className="flex h-6 w-6 items-center justify-center rounded-full bg-white dark:bg-slate-700 hover:bg-blue-100 dark:hover:bg-blue-900 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          title={`ナンバーで${sortDirection === "asc" ? "昇順" : "降順"}に並び替え`}
        >
          {sortDirection === "asc" ? (
            <SortAscendingIcon className="h-4 w-4" />
          ) : (
            <SortDescendingIcon className="h-4 w-4" />
          )}
        </button>
      )}
      <button
        onClick={onClear}
        className="flex h-6 w-6 items-center justify-center rounded-full bg-white dark:bg-slate-700 hover:bg-red-100 dark:hover:bg-red-900 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 transition-colors"
        title="選択を解除"
      >
        <XIcon className="h-4 w-4" />
      </button>
    </div>
  );
};

export default BulkActionControls;
