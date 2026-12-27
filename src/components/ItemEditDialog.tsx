import { PriceQuickSelect } from "./PriceQuickSelect";
import type { HallSelectionIntent } from "../types/consistency";
import type { ItemMembershipPreview } from "../features/consistency/domain/itemEdit";
import { decodeHallRef } from "../features/consistency/domain/projection";
import React, {
  useState,
  useCallback,
  useId,
  useMemo,
  useRef,
  useEffect,
} from "react";
import type { ShoppingItem, PurchaseStatus } from "../types/item";
import type { HallDefinition } from "../types/map";
import { findHallsByBlockName } from "../utils/hallFallback";
import LimitedPurchaseExcessConfirmDialog from "./LimitedPurchaseExcessConfirmDialog";
import {
  buildQuantityOptions,
  isStandardQuantityOption,
} from "./quantityOptions";
import {
  applyLimitedPurchase,
  applyPurchasedFromLimitedInput,
  clearLimitedPurchase,
  getActualPurchasedQuantity,
  parseDecimalIntegerInput,
  SINGLE_QUANTITY_LIMITED_MESSAGE,
  validateLimitedPurchasePlannedQuantity,
  validateLimitedPurchaseQuantities,
  type LimitedPurchaseValidationError,
} from "../utils/purchaseQuantity";
import { useModalDialogBehavior } from "../hooks/useModalDialogBehavior";
import { useBackdropDismiss } from "../hooks/useBackdropDismiss";
import { normalizeExecutionVisitDay } from "../utils/visitProjection";
import {
  ITEM_ENTRY_RULES_BUILT_IN,
  useItemEntryGate,
  useItemEntryRules,
} from "../app/state/itemEntryRules";
import { extractEventDates } from "../utils/eventDates";
import { ItemEntryNotice } from "./ItemEntryNotice";

interface ItemEditDialogProps {
  item: ShoppingItem;
  onSave: (
    updatedItem: ShoppingItem,
    selection: HallSelectionIntent,
  ) => void | Promise<void>;
  previewMembership?: (
    item: ShoppingItem,
    selection: HallSelectionIntent,
  ) => ItemMembershipPreview;
  onClose: () => void;
  allItems?: ShoppingItem[];
  halls?: HallDefinition[];
  onPriorityChange?: (
    itemId: string,
    level: "none" | "priority" | "highest",
  ) => void;
}

const toLimitedPurchaseMessage = (
  error: LimitedPurchaseValidationError,
): string => {
  if (error === "planned_required") return "購入予定量を入力してください";
  if (error === "actual_required") return "実購入数を入力してください";
  if (error === "planned_not_integer")
    return "購入予定量は整数で入力してください";
  if (error === "actual_not_integer") return "実購入数は整数で入力してください";
  if (error === "planned_not_positive")
    return "購入予定量は1以上で入力してください";
  if (error === "actual_not_positive")
    return "実購入数は1以上で入力してください";
  return "限数購入では実購入数を購入予定量より少なくしてください";
};

export const ItemEditDialog: React.FC<ItemEditDialogProps> = ({
  item,
  onSave,
  onClose,
  allItems = [],
  halls = [],
  onPriorityChange,
  previewMembership,
}) => {
  const fieldIdPrefix = useId();
  const dialogTitleId = `${fieldIdPrefix}-title`;
  const dialogDescriptionId = `${fieldIdPrefix}-description`;
  const fieldIds = {
    circle: `${fieldIdPrefix}-circle`,
    circleSuggestions: `${fieldIdPrefix}-circle-suggestions`,
    title: `${fieldIdPrefix}-item-title`,
    eventDate: `${fieldIdPrefix}-event-date`,
    block: `${fieldIdPrefix}-block`,
    number: `${fieldIdPrefix}-number`,
    price: `${fieldIdPrefix}-price`,
    priceQuickSelect: `${fieldIdPrefix}-price-quick-select`,
    limitedActual: `${fieldIdPrefix}-limited-actual`,
    limitedPlanned: `${fieldIdPrefix}-limited-planned`,
    quantity: `${fieldIdPrefix}-quantity`,
    purchaseStatus: `${fieldIdPrefix}-purchase-status`,
    manualHall: `${fieldIdPrefix}-manual-hall`,
    priority: `${fieldIdPrefix}-priority`,
    remarks: `${fieldIdPrefix}-remarks`,
    url: `${fieldIdPrefix}-url`,
  } as const;
  const [initialForm] = useState(() => ({
    circle: item.circle,
    title: item.title,
    eventDate: item.eventDate,
    block: item.block,
    number: item.number,
    price: item.price === null ? "" : String(item.price),
    quantity: String(item.quantity ?? 1),
    purchaseStatus: item.purchaseStatus as string,
    remarks: item.remarks,
    url: item.url || "",
    priorityLevel: (item.priorityLevel || "none") as
      | "none"
      | "priority"
      | "highest",
    manualHallId: item.manualHallId || "",
  }));
  const [form, setForm] = useState(initialForm);
  const [initialLimitedActualText] = useState(() =>
    String(getActualPurchasedQuantity(item) ?? ""),
  );
  const [limitedActualText, setLimitedActualText] = useState(
    initialLimitedActualText,
  );
  const [limitedError, setLimitedError] = useState<string | null>(null);
  const [excessConfirm, setExcessConfirm] = useState<{
    item: ShoppingItem;
    planned: number;
  } | null>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape: onClose,
  });

  const [selectionIntent, setSelectionIntent] = useState<HallSelectionIntent>({
    kind: "unchanged",
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [eventDateError, setEventDateError] = useState(false);
  // 開いているイベントの入力の規則（共有中のイベントで、変更できる欄と値の上限を決める）。
  // 内容を変えられない端末でも、この端末の利用者が追加した品目は変えられる。
  const entryGate = useItemEntryGate(item.id);
  const contentLocked = entryGate.contentBlockedReason !== null;
  // 受け取って持っている品目（共有の受託中・引継済）は、内容を変えられるが、参加日は変えられない。
  const dayLocked = entryGate.ownerFieldsBlockedReason !== null;
  const hallLocked = entryGate.mapLayoutBlockedReason !== null;
  // 共有中のイベントで、この品目を追加した人（分からなければ出さない）。
  const addedBy = useItemEntryRules()?.itemAddedBy?.(item.id) ?? null;
  // 新しい参加日を作れない端末では、参加日を、イベントに既にある日から選ぶ。
  const dayRestricted = entryGate.newDayBlockedReason !== null;
  const eventDayOptions = useMemo(() => {
    if (!dayRestricted) return null;
    const days = extractEventDates(allItems);
    return days.includes(initialForm.eventDate)
      ? days
      : [initialForm.eventDate, ...days];
  }, [allItems, dayRestricted, initialForm.eventDate]);
  const eventDateInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setEventDateError(false);
  }, [item.id]);
  const validateEventDate = useCallback((eventDate: string) => {
    if (normalizeExecutionVisitDay(eventDate)) return true;
    setEventDateError(true);
    eventDateInputRef.current?.focus();
    return false;
  }, []);
  const preview = useMemo(
    () =>
      previewMembership?.(
        {
          ...item,
          eventDate: form.eventDate,
          block: form.block,
          number: form.number,
          priorityLevel: form.priorityLevel,
        },
        selectionIntent,
      ),
    [
      previewMembership,
      item,
      form.eventDate,
      form.block,
      form.number,
      form.priorityLevel,
      selectionIntent,
    ],
  );
  const blockHallCandidates =
    preview?.halls ?? findHallsByBlockName(form.block, halls);
  const showHallSelector =
    blockHallCandidates.length > 0 || !!form.manualHallId;
  const mapSelectionRequired = preview?.mapSelectionRequired ?? false;
  const save = useCallback(
    (updated: ShoppingItem) => {
      if (
        saving ||
        mapSelectionRequired ||
        !validateEventDate(updated.eventDate)
      )
        return;
      setSaving(true);
      setSaveError(null);
      void Promise.resolve(onSave(updated, selectionIntent))
        .catch((error) => {
          setSaveError(
            error instanceof Error ? error.message : "保存に失敗しました。",
          );
        })
        .finally(() => setSaving(false));
    },
    [onSave, selectionIntent, saving, mapSelectionRequired, validateEventDate],
  );
  const formInputClass =
    "w-full p-2 border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-slate-900 dark:text-white disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-300";
  const labelClass =
    "block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1";

  const priceOptions = useMemo(() => {
    const options: number[] = [0];
    for (let i = 100; i <= 15000; i += 100) {
      options.push(i);
    }
    return options;
  }, []);
  const { quantityOptions, quantitySelectValue, needsQuantityDraftOption } =
    useMemo(() => {
      const planned = parseDecimalIntegerInput(form.quantity);
      const options = buildQuantityOptions(planned);
      const value =
        planned !== undefined && Number.isFinite(planned)
          ? String(planned)
          : form.quantity;
      return {
        quantityOptions: options,
        quantitySelectValue: value,
        needsQuantityDraftOption: !options.some((num) => String(num) === value),
      };
    }, [form.quantity]);

  const handlePriceInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value.replace(/[^0-9]/g, "");
      if (!entryGate.acceptPrice(value)) return;
      setForm((prev) => ({ ...prev, price: value }));
    },
    [entryGate],
  );

  const handlePriceSelectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      setForm((prev) => ({ ...prev, price: e.target.value }));
    },
    [],
  );

  const handleSave = useCallback(() => {
    if (!validateEventDate(form.eventDate)) return;
    if (!form.circle.trim()) return;
    const price = form.price === "" ? null : parseInt(form.price, 10) || 0;
    const baseItem: ShoppingItem = {
      ...item,
      circle: form.circle,
      title: form.title,
      eventDate: form.eventDate,
      block: form.block,
      number: form.number,
      price,
      purchaseStatus: form.purchaseStatus as PurchaseStatus,
      remarks: form.remarks,
      url: form.url || undefined,
      priorityLevel: form.priorityLevel,
      manualHallId: form.manualHallId || undefined,
    };

    const planned = parseDecimalIntegerInput(form.quantity);
    const plannedValidation = validateLimitedPurchasePlannedQuantity(planned);
    if (!plannedValidation.ok) {
      setLimitedError(toLimitedPurchaseMessage(plannedValidation.error));
      return;
    }
    if (form.purchaseStatus === "LimitedPurchase") {
      if (limitedActualText.trim() === "") {
        // 数量の入力の画面と同じ規則：数量1のアイテムは「限数」にできない。保存すると
        // 「限数未入力」になり、次のスペースへ進めなくなる。既にその状態のアイテムは、
        // ほかの欄を直せるように、そのまま通す。
        const alreadySingleLimited =
          item.purchaseStatus === "LimitedPurchase" && item.quantity === 1;
        if (planned === 1 && !alreadySingleLimited) {
          setLimitedError(SINGLE_QUANTITY_LIMITED_MESSAGE);
          return;
        }
        save(applyLimitedPurchase(baseItem, { planned: planned! }));
        return;
      }

      const actual = parseDecimalIntegerInput(limitedActualText);
      const validation = validateLimitedPurchaseQuantities(actual, planned);
      if (validation.ok) {
        save(
          applyLimitedPurchase(baseItem, {
            actual: actual!,
            planned: planned!,
          }),
        );
        return;
      }

      if (
        validation.error === "actual_not_less_than_planned" &&
        actual !== undefined &&
        planned !== undefined
      ) {
        if (actual === planned) {
          if (
            window.confirm(
              "全て購入できているので「購入済」にします。よろしいですか？",
            )
          ) {
            save(applyPurchasedFromLimitedInput(baseItem, planned));
          }
          return;
        }
        if (actual > planned) {
          setExcessConfirm({ item: baseItem, planned });
          return;
        }
      }

      setLimitedError(toLimitedPurchaseMessage(validation.error));
      return;
    }

    const updatedItem: ShoppingItem = clearLimitedPurchase({
      ...baseItem,
      quantity: planned!,
      purchaseStatus: form.purchaseStatus as PurchaseStatus,
    });
    save(updatedItem);
    // priority 変更の反映は onSave 経由（handleUpdateItem + hallOrder 更新を App 側で統合）に一本化。
    // 旧 onPriorityChange による二重 setEventLists は race condition の原因だったため廃止。
  }, [form, item, limitedActualText, save, validateEventDate]);

  const backdropDismissProps = useBackdropDismiss({
    onDismiss: onClose,
    disabled: saving,
    hasUnsavedChanges: () =>
      limitedActualText !== initialLimitedActualText ||
      (Object.keys(initialForm) as Array<keyof typeof initialForm>).some(
        (key) => form[key] !== initialForm[key],
      ),
  });

  const circleSuggestions = useMemo(
    () => [...new Set(allItems.map((i) => i.circle).filter(Boolean))],
    [allItems],
  );

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm"
      {...backdropDismissProps}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescriptionId}
        className="bg-white dark:bg-slate-800 rounded-lg shadow-2xl max-w-lg w-full mx-4 flex max-h-[90dvh] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
          <h2
            id={dialogTitleId}
            className="min-w-0 flex-1 text-lg font-bold text-slate-900 dark:text-slate-100"
          >
            アイテム編集
          </h2>
          <p
            id={dialogDescriptionId}
            className="max-w-[60%] truncate rounded-full bg-slate-100 px-2.5 py-1 text-sm text-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {form.eventDate} {form.block}-{form.number}
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <ItemEntryNotice
            gate={entryGate}
            showContentLock
            showOwnerFieldsLock
          />
          {ITEM_ENTRY_RULES_BUILT_IN && addedBy !== null && (
            <p
              data-testid="item-added-by"
              className="text-sm text-slate-600 dark:text-slate-300"
            >
              {addedBy}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor={fieldIds.circle} className={labelClass}>
                サークル名{" "}
                <span aria-hidden="true" className="text-red-500">
                  *
                </span>
              </label>
              <input
                id={fieldIds.circle}
                type="text"
                required
                disabled={contentLocked}
                value={form.circle}
                onChange={(e) => {
                  if (!entryGate.acceptText("circle", e.target.value)) return;
                  setForm((prev) => ({ ...prev, circle: e.target.value }));
                }}
                className={formInputClass}
                placeholder="サークル名"
                list={fieldIds.circleSuggestions}
              />
              {circleSuggestions.length > 0 && (
                <datalist id={fieldIds.circleSuggestions}>
                  {circleSuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              )}
            </div>
            <div>
              <label htmlFor={fieldIds.title} className={labelClass}>
                タイトル
              </label>
              <input
                id={fieldIds.title}
                type="text"
                disabled={contentLocked}
                value={form.title}
                onChange={(e) => {
                  if (!entryGate.acceptText("title", e.target.value)) return;
                  setForm((prev) => ({ ...prev, title: e.target.value }));
                }}
                className={formInputClass}
                placeholder="新刊セット"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 md:gap-4">
            <div>
              <label htmlFor={fieldIds.eventDate} className={labelClass}>
                参加日
              </label>
              {eventDayOptions !== null && !dayLocked ? (
                <select
                  id={fieldIds.eventDate}
                  value={form.eventDate}
                  onChange={(e) => {
                    setEventDateError(false);
                    setForm((prev) => ({ ...prev, eventDate: e.target.value }));
                  }}
                  className={formInputClass}
                >
                  {eventDayOptions.map((day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={fieldIds.eventDate}
                  ref={eventDateInputRef}
                  type="text"
                  disabled={dayLocked}
                  value={form.eventDate}
                  aria-invalid={eventDateError || undefined}
                  aria-describedby={
                    eventDateError ? `${fieldIds.eventDate}-error` : undefined
                  }
                  onChange={(e) => {
                    if (!entryGate.acceptText("eventDate", e.target.value))
                      return;
                    setEventDateError(false);
                    setForm((prev) => ({
                      ...prev,
                      eventDate: e.target.value,
                    }));
                  }}
                  className={formInputClass}
                />
              )}
              {eventDateError && (
                <p
                  id={`${fieldIds.eventDate}-error`}
                  role="alert"
                  className="text-sm text-red-600 dark:text-red-400 mt-1"
                >
                  参加日を入力してください。
                </p>
              )}
            </div>
            <div>
              <label htmlFor={fieldIds.block} className={labelClass}>
                ブロック
              </label>
              <input
                id={fieldIds.block}
                type="text"
                disabled={contentLocked}
                value={form.block}
                onChange={(e) => {
                  if (!entryGate.acceptText("block", e.target.value)) return;
                  setForm((prev) => ({ ...prev, block: e.target.value }));
                }}
                className={formInputClass}
              />
            </div>
            <div>
              <label htmlFor={fieldIds.number} className={labelClass}>
                ナンバー
              </label>
              <input
                id={fieldIds.number}
                type="text"
                disabled={contentLocked}
                value={form.number}
                onChange={(e) => {
                  if (!entryGate.acceptText("number", e.target.value)) return;
                  setForm((prev) => ({ ...prev, number: e.target.value }));
                }}
                className={formInputClass}
                placeholder="01a"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 items-end gap-2 md:gap-4">
            <div className="relative">
              <label htmlFor={fieldIds.price} className={labelClass}>
                購入金額（円）
              </label>
              <input
                id={fieldIds.price}
                type="text"
                value={form.price}
                onChange={handlePriceInputChange}
                aria-label="購入金額"
                className={formInputClass}
                placeholder="0"
                inputMode="numeric"
              />
            </div>
            <div>
              <label htmlFor={fieldIds.priceQuickSelect} className={labelClass}>
                クイック選択
              </label>
              <PriceQuickSelect
                id={fieldIds.priceQuickSelect}
                onChange={handlePriceSelectChange}
                className={formInputClass}
                value={
                  priceOptions.includes(Number(form.price)) ? form.price : ""
                }
              >
                <option value="" disabled>
                  金額を選択...
                </option>
                {priceOptions.map((p) => (
                  <option key={p} value={p}>
                    {p.toLocaleString()}円
                  </option>
                ))}
              </PriceQuickSelect>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 md:gap-4">
            {form.purchaseStatus === "LimitedPurchase" ? (
              <>
                <div>
                  <label
                    htmlFor={fieldIds.limitedActual}
                    className={labelClass}
                  >
                    実購入数
                  </label>
                  <input
                    id={fieldIds.limitedActual}
                    value={limitedActualText}
                    onChange={(e) => {
                      setLimitedActualText(e.target.value);
                      setLimitedError(null);
                    }}
                    className={formInputClass}
                    inputMode="numeric"
                  />
                </div>
                <div>
                  <label
                    htmlFor={fieldIds.limitedPlanned}
                    className={labelClass}
                  >
                    購入予定量
                  </label>
                  <input
                    id={fieldIds.limitedPlanned}
                    value={form.quantity}
                    disabled={contentLocked}
                    onChange={(e) => {
                      if (!entryGate.acceptQuantity(e.target.value)) return;
                      setForm((prev) => ({
                        ...prev,
                        quantity: e.target.value,
                      }));
                      setLimitedError(null);
                    }}
                    className={formInputClass}
                    inputMode="numeric"
                  />
                </div>
              </>
            ) : (
              <div>
                <label htmlFor={fieldIds.quantity} className={labelClass}>
                  数量
                </label>
                <select
                  id={fieldIds.quantity}
                  value={quantitySelectValue}
                  aria-label="数量"
                  disabled={contentLocked}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, quantity: e.target.value }))
                  }
                  className={formInputClass}
                >
                  {needsQuantityDraftOption && (
                    <option value={quantitySelectValue}>
                      {form.quantity.trim() === ""
                        ? "購入予定量を入力してください"
                        : `${form.quantity}（現在の入力）`}
                    </option>
                  )}
                  {quantityOptions.map((num) => (
                    <option key={num} value={num}>
                      {isStandardQuantityOption(num) ? num : `${num}（現在値）`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor={fieldIds.purchaseStatus} className={labelClass}>
                購入状態
              </label>
              <select
                id={fieldIds.purchaseStatus}
                value={form.purchaseStatus}
                onChange={(e) => {
                  const nextStatus = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    purchaseStatus: nextStatus,
                  }));
                  if (nextStatus === "LimitedPurchase") {
                    setLimitedError(null);
                  }
                }}
                className={formInputClass}
              >
                <option value="None">未購入</option>
                <option value="Purchased">購入済</option>
                <option value="SoldOut">売切</option>
                <option value="Absent">欠席</option>
                <option value="Postpone">後回し</option>
                <option value="Late">遅参</option>
                <option value="LimitedPurchase">限数</option>
              </select>
            </div>
          </div>
          {limitedError && (
            <p className="text-sm text-red-600 dark:text-red-300">
              {limitedError}
            </p>
          )}
          {preview && (
            <section
              aria-live="polite"
              className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-slate-900/40 dark:text-slate-300"
            >
              <p>所属: {preview.status}</p>
              <p>場所: {preview.locationStatus}</p>
              {preview.details.map((detail, index) => (
                <p key={index}>{detail}</p>
              ))}
            </section>
          )}
          {saveError && (
            <p role="alert" className="text-red-600">
              {saveError}
            </p>
          )}
          {showHallSelector && (
            <div className="border border-amber-200 dark:border-amber-700/50 bg-amber-50/50 dark:bg-amber-900/20 rounded-lg p-3">
              <label htmlFor={fieldIds.manualHall} className={labelClass}>
                ホール設定
                <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">
                  （同じセル・スペースのアイテムへ共有）
                </span>
              </label>
              <select
                id={fieldIds.manualHall}
                value={form.manualHallId}
                disabled={hallLocked}
                aria-describedby={
                  hallLocked ? `${fieldIds.manualHall}-locked` : undefined
                }
                onChange={(e) => {
                  const hall = decodeHallRef(e.target.value);
                  setSelectionIntent(
                    hall ? { kind: "select", hall } : { kind: "automatic" },
                  );
                  setForm((prev) => ({
                    ...prev,
                    manualHallId: e.target.value,
                  }));
                }}
                className={formInputClass}
              >
                <option value="">
                  自動判定（いずれか1つに決定できない場合は未割当）
                </option>
                {blockHallCandidates.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
              {hallLocked ? (
                <p
                  id={`${fieldIds.manualHall}-locked`}
                  className="text-xs text-slate-600 dark:text-slate-300 mt-1.5"
                >
                  {entryGate.mapLayoutBlockedReason}
                </p>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                  候補列を含む共有先すべてに選択・解除を適用します
                </p>
              )}
            </div>
          )}
          {onPriorityChange && (
            <div>
              <label htmlFor={fieldIds.priority} className={labelClass}>
                優先度
              </label>
              <select
                id={fieldIds.priority}
                value={form.priorityLevel}
                disabled={contentLocked}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    priorityLevel: e.target.value as
                      | "none"
                      | "priority"
                      | "highest",
                  }))
                }
                className={formInputClass}
              >
                <option value="none">なし（通常）</option>
                <option value="priority">優先</option>
                <option value="highest">最優先</option>
              </select>
              {form.priorityLevel !== "none" && (
                <div className="flex items-center gap-1.5 mt-1.5">
                  <span
                    className={`inline-block w-2.5 h-2.5 rounded-full ${form.priorityLevel === "highest" ? "bg-red-500" : "bg-orange-500"}`}
                  />
                  <span
                    className={`text-xs ${form.priorityLevel === "highest" ? "text-red-600 dark:text-red-400" : "text-orange-600 dark:text-orange-400"}`}
                  >
                    {form.priorityLevel === "highest"
                      ? "最優先アイテムとして設定されます"
                      : "優先アイテムとして設定されます"}
                  </span>
                </div>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor={fieldIds.remarks} className={labelClass}>
                メモ
              </label>
              <input
                id={fieldIds.remarks}
                type="text"
                value={form.remarks}
                onChange={(e) => {
                  if (!entryGate.acceptText("remarks", e.target.value)) return;
                  setForm((prev) => ({ ...prev, remarks: e.target.value }));
                }}
                aria-label="利用者メモ"
                className={formInputClass}
                placeholder="スケブお願い"
              />
            </div>
            <div>
              <label htmlFor={fieldIds.url} className={labelClass}>
                URL
              </label>
              <input
                id={fieldIds.url}
                type="text"
                disabled={contentLocked}
                value={form.url}
                onChange={(e) => {
                  if (!entryGate.acceptText("url", e.target.value)) return;
                  setForm((prev) => ({ ...prev, url: e.target.value }));
                }}
                className={formInputClass}
                placeholder="https://example.com"
              />
            </div>
          </div>
        </div>
        <div className="flex shrink-0 gap-2 border-t border-slate-200 px-4 py-3 dark:border-slate-700">
          <button
            type="button"
            onClick={() => {
              if (!saving) onClose();
            }}
            className="min-h-12 flex-1 py-2 px-4 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 rounded-lg font-medium transition-colors"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || mapSelectionRequired || !form.circle.trim()}
            className="min-h-12 flex-1 py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white rounded-lg font-bold transition-colors"
          >
            保存
          </button>
        </div>
        <LimitedPurchaseExcessConfirmDialog
          isOpen={excessConfirm !== null}
          onFix={() => setExcessConfirm(null)}
          onConvertToPurchased={() => {
            if (!excessConfirm) return;
            save(
              applyPurchasedFromLimitedInput(
                excessConfirm.item,
                excessConfirm.planned,
              ),
            );
            setExcessConfirm(null);
          }}
        />
      </div>
    </div>
  );
};
