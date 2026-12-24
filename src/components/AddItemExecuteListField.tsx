import { useId } from "react";
import { addedItemAlwaysEntersExecuteList } from "../features/events/itemOps";
import type { PurchaseStatus } from "../types/item";

/**
 * 1件の追加の dialog（一覧の「＋」、集中モード、地図の popup）の「実行リストへ入れる」。
 * 「後回し」「遅参」は、チェックが無くても実行リストへ入るので、チェックを付けた表示にして、
 * 変えられなくする。
 */
export function AddItemExecuteListField({
  purchaseStatus,
  checked,
  onChange,
}: {
  purchaseStatus: PurchaseStatus;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const alwaysEnters = addedItemAlwaysEntersExecuteList(purchaseStatus);
  return (
    <label
      htmlFor={id}
      className={`flex min-h-11 items-center gap-3 rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600 ${
        alwaysEnters ? "bg-slate-100 dark:bg-slate-700" : "cursor-pointer"
      }`}
    >
      <input
        id={id}
        type="checkbox"
        data-testid="add-item-to-execute"
        checked={checked || alwaysEnters}
        disabled={alwaysEnters}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600"
      />
      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
        実行リストへ入れる
      </span>
    </label>
  );
}
