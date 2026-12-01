import type { ShoppingItem } from "../../types/item";
import { extractEventDates } from "../../utils/eventDates";
import { normalizeExecutionVisitDay } from "../../utils/visitProjection";

export const LARGE_XLSX_RESTORE_DEFER_ITEM_THRESHOLD = 10_000;

export function resolveEventListTab(items: ShoppingItem[]): string | null {
  const dates = extractEventDates(items);
  return dates[0] ?? null;
}

/**
 * 表示中の日の品目が無くなったときの移動先。直前までその日にあった品目が
 * 別の日へ移っていれば、その日（複数なら日付の並びで先頭）へ移る。
 * 移った品目が無ければ、残っている日のうち先頭の日（イベントを開いたときと同じ）。
 * 日が残っていなければ null を返し、呼び出し側は追加画面へ移る。
 */
export function resolveVanishedDayTab(
  eventDates: readonly string[],
  vanishedDay: string,
  previousItems: readonly ShoppingItem[],
  currentItems: readonly ShoppingItem[],
): string | null {
  if (eventDates.length === 0) return null;
  const previousIds = new Set(
    previousItems
      .filter(
        (item) => normalizeExecutionVisitDay(item.eventDate) === vanishedDay,
      )
      .map((item) => item.id),
  );
  if (previousIds.size > 0) {
    const destinations = new Set(
      currentItems
        .filter((item) => previousIds.has(item.id))
        .map((item) => normalizeExecutionVisitDay(item.eventDate)),
    );
    const destination = eventDates.find((date) => destinations.has(date));
    if (destination) return destination;
  }
  return eventDates[0];
}

export function resolveBulkAddTab(
  newItems: ShoppingItem[],
  existingItems: ShoppingItem[],
): string | null {
  const newEventDates = extractEventDates(newItems);
  if (newEventDates.length > 0) return newEventDates[0];

  const existingEventDates = extractEventDates(existingItems);
  if (existingEventDates.length > 0) return existingEventDates[0];

  return null;
}

type ImportMessageParams = {
  errors: string[];
  eventName: string;
  isUpdate: boolean;
  itemCount: number;
};

export function buildImportCompletionMessage(
  params: ImportMessageParams,
): string {
  if (params.errors.length > 0) {
    return `取り込みが警告付きで完了しました:\n${params.errors.join("\n")}`;
  }
  if (params.isUpdate) {
    return `${params.eventName}を更新しました。\n${params.itemCount}件`;
  }
  return `${params.eventName}を作成しました。\n${params.itemCount}件`;
}

export function shouldDeferLargeXlsxRestoreOpen({
  isXlsxRestore,
  itemCount,
}: {
  isXlsxRestore: boolean;
  itemCount: number;
}): boolean {
  return isXlsxRestore && itemCount >= LARGE_XLSX_RESTORE_DEFER_ITEM_THRESHOLD;
}

export function buildLargeXlsxRestoreDeferredNotice(itemCount: number): string {
  return `大規模なExcel復元（${itemCount}件）のため、リストは自動で開かずイベント一覧に戻りました。`;
}
