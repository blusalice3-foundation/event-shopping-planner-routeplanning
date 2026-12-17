import { useStableCallback } from "../hooks/useStableCallback";
import { ItemGuardContext } from "../features/shopping-list/renderers/ViewportRowState";
import type { ItemContentGuard } from "../app/ports/PersistenceCommandPort";
import {
  rememberItemUpdateGuard,
  sameItemGuardTarget,
} from "../utils/itemContentGuard";
import { buildLimitedPurchaseDialogUpdate } from "../utils/limitedPurchaseIntent";
import { externalUrlHref } from "../utils/externalUrl";
import { rememberItemUpdateBaseline } from "../utils/itemUpdateBaseline";
import { recordShoppingRender } from "../utils/shoppingPerformance";
import React, {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  useEffect,
} from "react";
import { createPortal } from "react-dom";
import {
  AcceptedItemContext,
  useCardExpansion,
} from "../features/shopping-list/renderers/ViewportRowState";
import { VIEWPORT_RETENTION_EVENT } from "../features/shopping-list/renderers/ViewportContent";
import {
  ShoppingItem,
  PurchaseStatus,
  PurchaseStatusControlMode,
  PurchaseStatuses,
  ProtectionLevel,
} from "../types/item";
import GripVerticalIcon from "./icons/GripVerticalIcon";
import CheckCircleIcon from "./icons/CheckCircleIcon";
import CircleIcon from "./icons/CircleIcon";
import XCircleIcon from "./icons/XCircleIcon";
import MinusCircleIcon from "./icons/MinusCircleIcon";
import PauseCircleIcon from "./icons/PauseCircleIcon";
import ClockIcon from "./icons/ClockIcon";
import ChevronUpIcon from "./icons/ChevronUpIcon";
import ChevronDownIcon from "./icons/ChevronDownIcon";
import { areSameItemSnapshot } from "./itemSnapshot";
import SharingHandoffMark, {
  SharingHandoffGiveEntry,
} from "../features/sharing/components/SharingHandoffMark";
import SharingPlacementMark from "../features/sharing/components/SharingPlacementMark";
import SharingPurchaseMark from "../features/sharing/components/SharingPurchaseMark";
import {
  ITEM_ENTRY_RULES_BUILT_IN,
  useItemEntryOwned,
  useItemEntryRules,
} from "../app/state/itemEntryRules";
import {
  ShoppingItemBackgroundProvider,
  ShoppingItemSelectionCheckbox,
  ShoppingItemSelectionFrame,
  ShoppingItemSelectionInfoBackground,
  ShoppingItemSelectionProvider,
  ShoppingItemSelectionStripe,
  ShoppingItemSelectionWarning,
} from "./ShoppingItemCardSelection";
import LimitedPurchaseDialog from "./LimitedPurchaseDialog";
import SingleQuantityLimitedPurchaseChoiceDialog from "./SingleQuantityLimitedPurchaseChoiceDialog";
import {
  updatePriceSelectOptions,
  updateQuantitySelectOptions,
} from "./shoppingItemNativeSelectOptions";
import {
  getPriceOptionElements,
  getQuantityOptionElements,
} from "./ShoppingItemSelectOptions";
import { observeBatchedElementMeasurements } from "./batchedElementMeasurements";
import type { LimitedPurchaseDialogResult } from "../types/limitedPurchase";
import {
  applyPurchasedFromLimitedInput,
  clearLimitedPurchase,
  formatDisplayQuantity,
  getActualPurchasedQuantity,
  getNextPurchaseStatus,
  getPlannedQuantity,
  shouldSkipLimitedPurchaseForTransition,
} from "../utils/purchaseQuantity";

// 外部リンクアイコン
const ExternalLinkIcon: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
    strokeWidth={2}
    stroke="currentColor"
    {...props}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"
    />
  </svg>
);

// ビルド時の定数。共有がOFFの版では、共有の印を描く分岐ごと取り除かれる。
const SHARING_UI_ENABLED = import.meta.env.VITE_SHARING_ENABLED === "true";

export interface ShoppingItemCardProps {
  item: ShoppingItem;
  onUpdate: (item: ShoppingItem) => void;
  isStriped: boolean;
  onEditRequest: (item: ShoppingItem) => void;
  onDeleteRequest: (item: ShoppingItem) => void;
  isSelected: boolean;
  onSelectItem: (itemId: string) => void;
  blockBackgroundColor?: string;
  onMoveUp?: (itemId: string) => void;
  onMoveDown?: (itemId: string) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  isDuplicateCircle?: boolean;
  isSearchMatch?: boolean;
  layoutMode?: "pc" | "smartphone";
  viewMode?: "edit" | "execute" | "focus";
  hallIndex?: number;
  priorityLevel?: "none" | "priority" | "highest";
  highlightPrice?: boolean; // 価格未定の購入済アイテムの価格欄を強調表示
  highlightLimitedMissing?: boolean;
  getLatestItemById?: (itemId: string) => ShoppingItem | undefined;
  onNotify?: (message: string) => void;
  onLimitedPurchaseDefer?: (item: ShoppingItem) => void;
  onPostEventDistributionCheckRequest?: (item: ShoppingItem) => void;
  purchaseStatusControlMode?: PurchaseStatusControlMode;
  skipLimitedPurchaseForSingleQuantity: boolean;
  readOnly?: boolean;
  preferNativeOptions?: boolean;
  // スペース別や集中モードのように、見出し側が配置とサークル名を出す場合に省く。
  hideLocation?: boolean;
}

const statusConfig: Record<
  PurchaseStatus,
  {
    label: string;
    icon: React.FC<React.SVGProps<SVGSVGElement>>;
    color: string;
    dim: boolean;
    bg: string;
    pill: string;
    pillText: string;
  }
> = {
  None: {
    label: "未購入",
    icon: CircleIcon,
    color: "text-slate-600 dark:text-slate-300",
    dim: false,
    bg: "",
    pill: "border-slate-300 bg-white/80 hover:bg-white dark:border-slate-500 dark:bg-slate-700/80 dark:hover:bg-slate-600",
    pillText: "text-slate-600 dark:text-slate-300",
  },
  Purchased: {
    label: "購入済",
    icon: CheckCircleIcon,
    color: "text-green-600 dark:text-green-400",
    dim: true,
    bg: "bg-green-500/20 dark:bg-green-500/30",
    pill: "border-green-700 bg-green-700 hover:bg-green-800 dark:border-green-600 dark:bg-green-700 dark:hover:bg-green-600",
    pillText: "text-white",
  },
  SoldOut: {
    label: "売切",
    icon: XCircleIcon,
    color: "text-red-600 dark:text-red-400",
    dim: true,
    bg: "bg-red-500/20 dark:bg-red-500/30",
    pill: "border-red-500 bg-white/80 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900/70",
    pillText: "text-red-600 dark:text-red-400",
  },
  Absent: {
    label: "欠席",
    icon: MinusCircleIcon,
    color: "text-yellow-600 dark:text-yellow-400",
    dim: true,
    bg: "bg-yellow-500/20 dark:bg-yellow-500/30",
    pill: "border-yellow-600 bg-white/80 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900/70",
    pillText: "text-yellow-600 dark:text-yellow-400",
  },
  Postpone: {
    label: "後回し",
    icon: PauseCircleIcon,
    color: "text-purple-600 dark:text-purple-300",
    dim: false,
    bg: "bg-purple-500/20 dark:bg-purple-500/30",
    pill: "border-purple-500 bg-white/80 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900/70",
    pillText: "text-purple-600 dark:text-purple-300",
  },
  Late: {
    label: "遅参",
    icon: ClockIcon,
    color: "text-blue-600 dark:text-blue-300",
    dim: false,
    bg: "bg-blue-500/20 dark:bg-blue-500/30",
    pill: "border-blue-500 bg-white/80 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900/70",
    pillText: "text-blue-600 dark:text-blue-300",
  },
  LimitedPurchase: {
    label: "限数",
    icon: CheckCircleIcon,
    color: "text-orange-600 dark:text-orange-400",
    dim: true,
    bg: "bg-orange-500/20 dark:bg-orange-500/30",
    pill: "border-orange-500 bg-white/80 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900/70",
    pillText: "text-orange-600 dark:text-orange-400",
  },
};

const protectionConfig: Record<
  ProtectionLevel,
  { label: string; icon: string; color: string; title: string }
> = {
  full: {
    label: "完全保護",
    icon: "🔐",
    color: "text-amber-600 dark:text-amber-400",
    title: "完全保護: 削除も更新もされません",
  },
  deletable: {
    label: "削除のみ許可",
    icon: "🔒",
    color: "text-blue-600 dark:text-blue-400",
    title: "削除のみ許可: 削除されますが更新されません",
  },
  none: {
    label: "保護なし",
    icon: "🔓",
    color: "text-slate-500 dark:text-slate-400",
    title: "保護なし: 削除も更新もされます",
  },
};

const protectionCycle: ProtectionLevel[] = ["full", "deletable", "none"];

type PurchaseStatusRadialMenuProps = {
  itemId: string;
  anchorRef: React.RefObject<HTMLButtonElement>;
  currentStatus: PurchaseStatus;
  onSelect: (status: PurchaseStatus) => void;
  onCancel: () => void;
};

// 48px の項目7個を半径54pxの円周に隙間なく並べる（中心からの左上の位置）。
const RADIAL_MENU_POSITION_CLASSES = [
  "-left-6 -top-[78px]",
  "left-[18px] -top-[58px]",
  "left-[29px] -top-3",
  "-left-px top-[25px]",
  "-left-[47px] top-[25px]",
  "-left-[77px] -top-3",
  "-left-[66px] -top-[58px]",
] as const;
// メニュー全体（直径160px）が画面からはみ出さないための、中心と画面端の最小距離。
const RADIAL_MENU_EDGE_DISTANCE_PX = 84;
const clampRadialMenuCenter = (value: number, viewportSize: number) =>
  viewportSize < RADIAL_MENU_EDGE_DISTANCE_PX * 2
    ? value
    : Math.min(
        Math.max(value, RADIAL_MENU_EDGE_DISTANCE_PX),
        viewportSize - RADIAL_MENU_EDGE_DISTANCE_PX,
      );
export const OUTSIDE_CLICK_FALLBACK_CLOSE_DELAY_MS = 300;

const ITEM_NOT_FOUND_MESSAGE =
  "\u5bfe\u8c61\u306e\u30a2\u30a4\u30c6\u30e0\u304c\u898b\u3064\u304b\u308a\u307e\u305b\u3093";
const ITEM_ALREADY_CHANGED_MESSAGE =
  "\u5bfe\u8c61\u306e\u30a2\u30a4\u30c6\u30e0\u306f\u3059\u3067\u306b\u5225\u306e\u8cfc\u5165\u72b6\u614b\u306b\u5909\u66f4\u3055\u308c\u3066\u3044\u307e\u3059";

type LimitedDialogSource = "current" | "singleQuantityChoice";

const PurchaseStatusRadialMenu: React.FC<PurchaseStatusRadialMenuProps> = ({
  itemId,
  anchorRef,
  currentStatus,
  onSelect,
  onCancel,
}) => {
  const [center, setCenter] = useState<{ x: number; y: number } | null>(null);
  const itemButtonRefs = useRef<
    Partial<Record<PurchaseStatus, HTMLButtonElement | null>>
  >({});
  const cancelTimerRef = useRef<number | null>(null);

  const stopPointerOverlayEvent = useCallback((event: React.SyntheticEvent) => {
    event.stopPropagation();
  }, []);

  const stopMouseOverlayEvent = useCallback((event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const clearScheduledCancel = useCallback(() => {
    if (cancelTimerRef.current === null) return;
    window.clearTimeout(cancelTimerRef.current);
    cancelTimerRef.current = null;
  }, []);

  const scheduleFallbackCancelAfterPointerUp = useCallback(() => {
    if (cancelTimerRef.current !== null) return;
    cancelTimerRef.current = window.setTimeout(() => {
      cancelTimerRef.current = null;
      onCancel();
    }, OUTSIDE_CLICK_FALLBACK_CLOSE_DELAY_MS);
  }, [onCancel]);

  const cancelAfterCapturedClick = useCallback(() => {
    clearScheduledCancel();
    onCancel();
  }, [clearScheduledCancel, onCancel]);

  useLayoutEffect(() => {
    const updateCenter = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      setCenter({
        x: clampRadialMenuCenter(rect.left + rect.width / 2, window.innerWidth),
        y: clampRadialMenuCenter(
          rect.top + rect.height / 2,
          window.innerHeight,
        ),
      });
    };

    updateCenter();
    window.addEventListener("resize", updateCenter);
    window.addEventListener("scroll", updateCenter, true);

    return () => {
      window.removeEventListener("resize", updateCenter);
      window.removeEventListener("scroll", updateCenter, true);
    };
  }, [anchorRef]);

  useEffect(() => {
    if (!center) return;
    itemButtonRefs.current[currentStatus]?.focus();
  }, [center, currentStatus]);

  useEffect(() => clearScheduledCancel, [clearScheduledCancel]);

  if (!center) return null;

  // Known a11y debt: this is a non-modal dialog without focus trapping. Tab can
  // leave the dialog and reach background UI. The radiogroup uses tabbable
  // button-based radio controls without roving tabindex or arrow-key movement.
  // 3.5 guarantees focus placement, Tab reachability, Escape, and focus
  // restoration; focus trap, aria-modal, roving tabindex, and arrow-key
  // navigation are follow-ups.

  return createPortal(
    <div
      data-purchase-status-overlay={itemId}
      className="fixed inset-0 z-[90] pointer-events-auto"
      onPointerDown={stopPointerOverlayEvent}
      onPointerUp={(event) => {
        stopPointerOverlayEvent(event);
        scheduleFallbackCancelAfterPointerUp();
      }}
      onMouseDown={stopMouseOverlayEvent}
      onMouseUp={stopMouseOverlayEvent}
      onClick={(event) => {
        stopMouseOverlayEvent(event);
        cancelAfterCapturedClick();
      }}
    >
      <div
        data-purchase-status-menu={itemId}
        data-layout-left={`${center.x}px`}
        data-layout-top={`${center.y}px`}
        className="purchase-status-radial-menu absolute"
        role="dialog"
        aria-label="購入状態を選択"
        onPointerDown={(event) => {
          clearScheduledCancel();
          event.stopPropagation();
        }}
        onPointerUp={(event) => event.stopPropagation()}
        onMouseDown={(event) => {
          clearScheduledCancel();
          event.stopPropagation();
        }}
        onMouseUp={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="absolute -translate-x-1/2 -translate-y-1/2 h-40 w-40 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 shadow-2xl backdrop-blur-sm" />

        <div role="radiogroup" aria-label="購入状態">
          {PurchaseStatuses.map((status, index) => {
            const config = statusConfig[status];
            const Icon = config.icon;
            const selected = status === currentStatus;

            return (
              <button
                key={status}
                ref={(node) => {
                  itemButtonRefs.current[status] = node;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`${status}に変更`}
                title={config.label}
                data-status={status}
                onClick={() => onSelect(status)}
                className={`absolute flex h-12 w-12 flex-col items-center justify-center rounded-full border text-[10px] font-bold leading-tight shadow-md transition-transform hover:z-10 hover:scale-110 focus:z-10 focus:outline-hidden focus:ring-2 focus:ring-blue-500 ${RADIAL_MENU_POSITION_CLASSES[index]} ${
                  selected
                    ? "bg-blue-600 border-blue-500 text-white"
                    : `bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 ${config.color}`
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{config.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-500 bg-slate-700 text-white shadow-lg hover:bg-slate-600 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          aria-label="キャンセル"
          title="キャンセル"
        >
          <svg
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2.4}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>
    </div>,
    document.body,
  );
};

export const SHOPPING_ITEM_CARD_COMPARISON_KEYS = [
  "item",
  "onUpdate",
  "onEditRequest",
  "onDeleteRequest",
  "onSelectItem",
  "onMoveUp",
  "onMoveDown",
  "isStriped",
  "isSelected",
  "blockBackgroundColor",
  "canMoveUp",
  "canMoveDown",
  "isDuplicateCircle",
  "isSearchMatch",
  "layoutMode",
  "viewMode",
  "hallIndex",
  "priorityLevel",
  "highlightPrice",
  "highlightLimitedMissing",
  "getLatestItemById",
  "onNotify",
  "onLimitedPurchaseDefer",
  "onPostEventDistributionCheckRequest",
  "purchaseStatusControlMode",
  "skipLimitedPurchaseForSingleQuantity",
  "readOnly",
  "preferNativeOptions",
  "hideLocation",
] as const satisfies readonly (keyof ShoppingItemCardProps)[];

type ShoppingItemCardContentProps = Omit<
  ShoppingItemCardProps,
  "isSelected" | "isStriped" | "blockBackgroundColor"
>;

const areSameShoppingItemCardContentProps = (
  prev: ShoppingItemCardContentProps,
  next: ShoppingItemCardContentProps,
): boolean =>
  areSameItemSnapshot(prev.item, next.item) &&
  prev.onUpdate === next.onUpdate &&
  prev.onEditRequest === next.onEditRequest &&
  prev.onDeleteRequest === next.onDeleteRequest &&
  prev.onSelectItem === next.onSelectItem &&
  prev.onMoveUp === next.onMoveUp &&
  prev.onMoveDown === next.onMoveDown &&
  prev.canMoveUp === next.canMoveUp &&
  prev.canMoveDown === next.canMoveDown &&
  prev.isDuplicateCircle === next.isDuplicateCircle &&
  prev.isSearchMatch === next.isSearchMatch &&
  prev.layoutMode === next.layoutMode &&
  prev.viewMode === next.viewMode &&
  prev.hallIndex === next.hallIndex &&
  prev.priorityLevel === next.priorityLevel &&
  prev.highlightPrice === next.highlightPrice &&
  prev.highlightLimitedMissing === next.highlightLimitedMissing &&
  prev.getLatestItemById === next.getLatestItemById &&
  prev.onNotify === next.onNotify &&
  prev.onLimitedPurchaseDefer === next.onLimitedPurchaseDefer &&
  prev.onPostEventDistributionCheckRequest ===
    next.onPostEventDistributionCheckRequest &&
  prev.purchaseStatusControlMode === next.purchaseStatusControlMode &&
  prev.skipLimitedPurchaseForSingleQuantity ===
    next.skipLimitedPurchaseForSingleQuantity &&
  prev.readOnly === next.readOnly &&
  prev.preferNativeOptions === next.preferNativeOptions &&
  prev.hideLocation === next.hideLocation;

export const areSameShoppingItemCardProps = (
  prev: ShoppingItemCardProps,
  next: ShoppingItemCardProps,
): boolean =>
  prev.isSelected === next.isSelected &&
  prev.isStriped === next.isStriped &&
  prev.blockBackgroundColor === next.blockBackgroundColor &&
  areSameShoppingItemCardContentProps(prev, next);

// 幅は固定のクラス名で持つ（一覧の行にインラインstyleを置かないため）。
const MEMO_WIDTH_CLASSES = [
  "",
  "w-[calc(1em+1rem)]",
  "w-[calc(2em+1rem)]",
  "w-[calc(3em+1rem)]",
  "w-[calc(4em+1rem)]",
  "w-[calc(5em+1rem)]",
  "w-[calc(6em+1rem)]",
  "w-[calc(7em+1rem)]",
];
const QUANTITY_WIDTH_CLASSES = [
  "",
  "w-[calc(1ch+0.4rem)]",
  "w-[calc(2ch+0.4rem)]",
  "w-[calc(3ch+0.4rem)]",
];
const PRICE_WIDTH_CLASSES = [
  "",
  "w-[calc(1ch+0.3rem)]",
  "w-[calc(2ch+0.3rem)]",
  "w-[calc(3ch+0.3rem)]",
  "w-[calc(4ch+0.3rem)]",
  "w-[calc(5ch+0.3rem)]",
  "w-[calc(6ch+0.3rem)]",
];
const ShoppingItemCardContent: React.FC<ShoppingItemCardContentProps> = ({
  item: sourceItem,
  onUpdate,
  onEditRequest,
  onDeleteRequest,
  onSelectItem,
  onMoveUp,
  onMoveDown,
  canMoveUp = true,
  canMoveDown = true,
  isDuplicateCircle = false,
  isSearchMatch = false,
  layoutMode = "pc",
  viewMode = "edit",
  hallIndex,
  priorityLevel = "none",
  highlightPrice = false,
  highlightLimitedMissing = false,
  getLatestItemById,
  onNotify,
  onLimitedPurchaseDefer,
  onPostEventDistributionCheckRequest,
  purchaseStatusControlMode = "cycle",
  skipLimitedPurchaseForSingleQuantity,
  readOnly = false,
  preferNativeOptions = false,
  hideLocation = false,
}) => {
  const allowReorder = viewMode === "edit" && !readOnly;
  const [menuVisible, setMenuVisible] = useState(false);
  recordShoppingRender("card");
  const captureItemGuard = useContext(ItemGuardContext);
  // 開いているイベントの入力の規則（共有中のイベントだけにある。通常は null）。
  const entryScope = useItemEntryRules();
  // 内容を変えられない端末でも、この端末の利用者が追加した品目は変えられる。
  const ownItem = useItemEntryOwned(sourceItem.id);
  const contentLockedReason =
    entryScope?.rules.itemContentBlockedReason(ownItem) ?? null;
  const limitedGuardRef = useRef<ItemContentGuard>();
  const readAcceptedItem = useContext(AcceptedItemContext);
  const [optimisticItem, setOptimisticItem] = useState(
    () => readAcceptedItem?.(sourceItem.id) ?? sourceItem,
  );
  const optimisticItemRef = useRef(optimisticItem);
  const longPressTimeout = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const purchaseStatusButtonRef = useRef<HTMLButtonElement>(null);
  const pendingStatusButtonFocusRef = useRef(false);
  const limitedDialogReturnToStatusRef = useRef(false);
  const [purchaseStatusMenuOpen, setPurchaseStatusMenuOpen] = useState(false);
  const [limitedDialogOpen, setLimitedDialogOpen] = useState(false);
  const [limitedDialogItem, setLimitedDialogItem] =
    useState<ShoppingItem | null>(null);
  const [limitedDialogSource, setLimitedDialogSource] =
    useState<LimitedDialogSource>("current");
  const [singleQuantityChoiceOpen, setSingleQuantityChoiceOpen] =
    useState(false);
  const item = optimisticItem;

  useEffect(() => {
    const accepted = readAcceptedItem?.(sourceItem.id) ?? sourceItem;
    optimisticItemRef.current = accepted;
    setOptimisticItem((prev) =>
      areSameItemSnapshot(prev, accepted) ? prev : accepted,
    );
  }, [sourceItem, readAcceptedItem]);

  const commitItemUpdate = useCallback(
    (updatedItem: ShoppingItem) => {
      if (readOnly) return;
      rememberItemUpdateBaseline(updatedItem, optimisticItemRef.current);
      optimisticItemRef.current = updatedItem;
      setOptimisticItem((prev) =>
        areSameItemSnapshot(prev, updatedItem) ? prev : updatedItem,
      );
      onUpdate(updatedItem);
    },
    [onUpdate, readOnly],
  );

  // サークル名・タイトルが truncate されている時、タップで展開/折り畳みを切替
  const [expanded, setExpanded] = useCardExpansion(sourceItem.id);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    card.dataset.viewportRetain = String(
      menuVisible ||
        purchaseStatusMenuOpen ||
        limitedDialogOpen ||
        singleQuantityChoiceOpen,
    );
    card.dispatchEvent(new Event(VIEWPORT_RETENTION_EVENT, { bubbles: true }));
  }, [
    menuVisible,
    purchaseStatusMenuOpen,
    limitedDialogOpen,
    singleQuantityChoiceOpen,
  ]);
  // ref は truncate が実際に発生する <span> に付ける（button 側は inline-flex なので
  const circleTextRef = useRef<HTMLSpanElement>(null);
  const titleTextRef = useRef<HTMLSpanElement>(null);
  const [truncatedMap, setTruncatedMap] = useState<{
    circle: boolean;
    title: boolean;
  }>({
    circle: false,
    title: false,
  });

  const publishedTruncation = useRef(truncatedMap);

  const toggleExpand = useCallback(
    (key: "circle" | "title") => {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [setExpanded],
  );

  // 全カードの幅を先に読み取り、判定結果の更新でレイアウトを繰り返さない。
  useLayoutEffect(
    () =>
      observeBatchedElementMeasurements(
        [circleTextRef.current, titleTextRef.current, cardRef.current],
        () => {
          const circleEl = circleTextRef.current;
          const titleEl = titleTextRef.current;
          const nextTruncatedMap = {
            circle:
              !!circleEl &&
              !expanded.has("circle") &&
              circleEl.scrollWidth > circleEl.clientWidth + 1,
            title:
              !!titleEl &&
              !expanded.has("title") &&
              titleEl.scrollWidth > titleEl.clientWidth + 1,
          };
          const previous = publishedTruncation.current;
          if (
            previous.circle === nextTruncatedMap.circle &&
            previous.title === nextTruncatedMap.title
          ) {
            return;
          }
          return () => {
            publishedTruncation.current = nextTruncatedMap;
            setTruncatedMap(nextTruncatedMap);
          };
        },
      ),
    [item.circle, item.title, expanded, layoutMode, viewMode, hideLocation],
  );
  const [memoFocused, setMemoFocused] = useState(false);

  const handlePriceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    const updatedItem: ShoppingItem = {
      ...optimisticItemRef.current,
      price: value === "" ? null : parseInt(value, 10) || 0,
    };
    commitItemUpdate(updatedItem);
  };

  const handleQuantityChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = parseInt(e.target.value, 10) || 1;
    const updatedItem: ShoppingItem = {
      ...optimisticItemRef.current,
      quantity: value,
    };
    commitItemUpdate(updatedItem);
  };

  useEffect(() => {
    if (limitedDialogOpen) {
      const target = limitedDialogItem ?? optimisticItemRef.current;
      if (
        !limitedGuardRef.current ||
        limitedGuardRef.current.itemId !== target.id
      )
        limitedGuardRef.current = captureItemGuard?.(target, "limited-single");
    } else limitedGuardRef.current = undefined;
  }, [limitedDialogOpen, limitedDialogItem, captureItemGuard]);
  const resolveLatestDialogItem = useCallback((): ShoppingItem | undefined => {
    const targetItem = limitedDialogItem ?? item;
    return getLatestItemById ? getLatestItemById(targetItem.id) : targetItem;
  }, [getLatestItemById, item, limitedDialogItem]);

  const commitLimitedDialogResult = useStableCallback(
    (baseItem: ShoppingItem, result: LimitedPurchaseDialogResult) => {
      if (readOnly) return false;
      const updated = buildLimitedPurchaseDialogUpdate(baseItem, result);
      if (!updated) {
        onNotify?.(
          "購入予定量が変わりました。入力を確認して保存してください。",
        );
        return false;
      }
      if (result.kind === "defer") onLimitedPurchaseDefer?.(baseItem);
      const guard = limitedGuardRef.current;
      if (
        guard &&
        captureItemGuard &&
        !sameItemGuardTarget(
          guard,
          captureItemGuard(baseItem, "limited-single"),
        )
      ) {
        onNotify?.("対象のイベントまたは参加日が変更されました。");
        return false;
      }
      if (guard) rememberItemUpdateGuard(updated, guard);
      commitItemUpdate(updated);
      if (
        baseItem.purchaseStatus !== "LimitedPurchase" &&
        updated.purchaseStatus === "LimitedPurchase"
      ) {
        onPostEventDistributionCheckRequest?.(updated);
      }
      return true;
    },
  );

  const restorePurchaseStatusButtonFocus = useCallback(() => {
    pendingStatusButtonFocusRef.current = true;
  }, []);

  useLayoutEffect(() => {
    if (
      limitedDialogOpen ||
      singleQuantityChoiceOpen ||
      purchaseStatusMenuOpen
    ) {
      pendingStatusButtonFocusRef.current = false;
      return;
    }
    if (!pendingStatusButtonFocusRef.current) return;
    pendingStatusButtonFocusRef.current = false;
    const button = purchaseStatusButtonRef.current;
    if (
      button?.isConnected &&
      !button.disabled &&
      !button.closest('[hidden], [aria-hidden="true"], [inert]')
    ) {
      button.focus({ preventScroll: true });
    }
  }, [limitedDialogOpen, purchaseStatusMenuOpen, singleQuantityChoiceOpen]);

  const closeLimitedDialog = useCallback(
    (options: { restoreFocus?: boolean } = {}) => {
      const {
        restoreFocus = limitedDialogReturnToStatusRef.current ||
          limitedDialogSource === "singleQuantityChoice",
      } = options;
      limitedDialogReturnToStatusRef.current = false;
      setLimitedDialogOpen(false);
      setLimitedDialogItem(null);
      setLimitedDialogSource("current");
      if (restoreFocus) {
        restorePurchaseStatusButtonFocus();
      }
    },
    [limitedDialogSource, restorePurchaseStatusButtonFocus],
  );

  const handleLimitedDialogSubmit = useCallback(
    (result: LimitedPurchaseDialogResult) => {
      if (readOnly) return;
      const latestItem = resolveLatestDialogItem();
      if (latestItem === undefined) {
        if (limitedDialogSource === "singleQuantityChoice") {
          onNotify?.(ITEM_NOT_FOUND_MESSAGE);
        }
        closeLimitedDialog();
        return;
      }

      if (limitedDialogSource === "singleQuantityChoice") {
        switch (latestItem.purchaseStatus) {
          case "None":
          case "Postpone":
          case "Late":
          case "LimitedPurchase":
            break;
          case "Purchased":
            closeLimitedDialog();
            return;
          case "SoldOut":
          case "Absent":
            onNotify?.(ITEM_ALREADY_CHANGED_MESSAGE);
            closeLimitedDialog();
            return;
          default: {
            const _exhaustive: never = latestItem.purchaseStatus;
            void _exhaustive;
            closeLimitedDialog();
            return;
          }
        }
      }

      if (!commitLimitedDialogResult(latestItem, result)) return;
      closeLimitedDialog();
    },
    [
      closeLimitedDialog,
      commitLimitedDialogResult,
      limitedDialogSource,
      onNotify,
      readOnly,
      resolveLatestDialogItem,
    ],
  );

  const commitPurchaseStatusChange = useCallback(
    (nextStatus: PurchaseStatus) => {
      if (readOnly) return;
      if (nextStatus === "LimitedPurchase") {
        limitedDialogReturnToStatusRef.current = true;
        setLimitedDialogItem(null);
        setLimitedDialogSource("current");
        setLimitedDialogOpen(true);
        return;
      }

      const current = optimisticItemRef.current;
      const nextItem =
        current.purchaseStatus === "LimitedPurchase" ||
        current.limitedPurchasedQuantity !== undefined
          ? clearLimitedPurchase({ ...current, purchaseStatus: nextStatus })
          : { ...current, purchaseStatus: nextStatus };

      commitItemUpdate(nextItem);
      if (nextStatus === "SoldOut" && current.purchaseStatus !== "SoldOut") {
        onPostEventDistributionCheckRequest?.(nextItem);
      }
    },
    [commitItemUpdate, onPostEventDistributionCheckRequest, readOnly],
  );

  const togglePurchaseStatus = useCallback(() => {
    const current = optimisticItemRef.current;
    const nextStatus = getNextPurchaseStatus(current.purchaseStatus, {
      item: current,
      skipLimitedPurchaseForSingleQuantity,
    });
    commitPurchaseStatusChange(nextStatus);
  }, [commitPurchaseStatusChange, skipLimitedPurchaseForSingleQuantity]);

  const closePurchaseStatusMenu = useCallback(
    (options: { restoreFocus?: boolean } = {}) => {
      const { restoreFocus = true } = options;
      setPurchaseStatusMenuOpen(false);

      if (!restoreFocus) return;

      restorePurchaseStatusButtonFocus();
    },
    [restorePurchaseStatusButtonFocus],
  );

  const setPurchaseStatus = useCallback(
    (purchaseStatus: PurchaseStatus) => {
      if (readOnly) return;
      if (purchaseStatus === item.purchaseStatus) {
        closePurchaseStatusMenu();
        return;
      }
      if (
        purchaseStatus === "LimitedPurchase" &&
        shouldSkipLimitedPurchaseForTransition(
          item,
          item.purchaseStatus,
          purchaseStatus,
          skipLimitedPurchaseForSingleQuantity,
        )
      ) {
        closePurchaseStatusMenu({ restoreFocus: false });
        setSingleQuantityChoiceOpen(true);
        return;
      }
      commitPurchaseStatusChange(purchaseStatus);
      closePurchaseStatusMenu({
        restoreFocus: purchaseStatus !== "LimitedPurchase",
      });
    },
    [
      item,
      skipLimitedPurchaseForSingleQuantity,
      commitPurchaseStatusChange,
      closePurchaseStatusMenu,
      readOnly,
    ],
  );

  const closeSingleQuantityChoice = useCallback(() => {
    setSingleQuantityChoiceOpen(false);
    restorePurchaseStatusButtonFocus();
  }, [restorePurchaseStatusButtonFocus]);

  const handleSingleQuantityChoicePurchased = useCallback(() => {
    if (readOnly) return;
    const latestItem = resolveLatestDialogItem();
    if (latestItem === undefined) {
      onNotify?.(ITEM_NOT_FOUND_MESSAGE);
      closeSingleQuantityChoice();
      return;
    }

    switch (latestItem.purchaseStatus) {
      case "None":
      case "Postpone":
      case "Late":
      case "LimitedPurchase":
        commitItemUpdate(
          applyPurchasedFromLimitedInput(
            latestItem,
            getPlannedQuantity(latestItem),
          ),
        );
        closeSingleQuantityChoice();
        return;

      case "Purchased":
        closeSingleQuantityChoice();
        return;

      case "SoldOut":
      case "Absent":
        onNotify?.(ITEM_ALREADY_CHANGED_MESSAGE);
        closeSingleQuantityChoice();
        return;

      default: {
        const _exhaustive: never = latestItem.purchaseStatus;
        void _exhaustive;
        closeSingleQuantityChoice();
        return;
      }
    }
  }, [
    closeSingleQuantityChoice,
    commitItemUpdate,
    onNotify,
    readOnly,
    resolveLatestDialogItem,
  ]);

  const handleSingleQuantityChoiceLimited = useCallback(() => {
    if (readOnly) return;
    const latestItem = resolveLatestDialogItem();
    if (latestItem === undefined) {
      onNotify?.(ITEM_NOT_FOUND_MESSAGE);
      closeSingleQuantityChoice();
      return;
    }

    switch (latestItem.purchaseStatus) {
      case "None":
      case "Postpone":
      case "Late":
      case "LimitedPurchase":
        setLimitedDialogItem(latestItem);
        setLimitedDialogSource("singleQuantityChoice");
        setSingleQuantityChoiceOpen(false);
        setLimitedDialogOpen(true);
        return;

      case "Purchased":
      case "SoldOut":
      case "Absent":
        onNotify?.(ITEM_ALREADY_CHANGED_MESSAGE);
        closeSingleQuantityChoice();
        return;

      default: {
        const _exhaustive: never = latestItem.purchaseStatus;
        void _exhaustive;
        closeSingleQuantityChoice();
        return;
      }
    }
  }, [closeSingleQuantityChoice, onNotify, readOnly, resolveLatestDialogItem]);

  const handlePurchaseStatusButtonClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (readOnly) return;

      if (purchaseStatusControlMode === "radial") {
        setMenuVisible(false);
        setPurchaseStatusMenuOpen((open) => !open);
        return;
      }

      togglePurchaseStatus();
    },
    [purchaseStatusControlMode, readOnly, togglePurchaseStatus],
  );

  const getEffectiveProtectionLevel = useCallback((): ProtectionLevel => {
    if (item.protectionLevel) return item.protectionLevel;
    return item.source === "app" ? "full" : "none";
  }, [item.protectionLevel, item.source]);

  const toggleProtectionLevel = useCallback(() => {
    if (readOnly) return;
    // 共有中のイベントでは、保護設定は品目の内容で、共有を作成した人だけが変えられる。
    // 押すと理由を出す（購入を記録した時に自動で上がる分は、これとは別に行われる）。
    if (ITEM_ENTRY_RULES_BUILT_IN && contentLockedReason !== null) {
      entryScope?.refuse(contentLockedReason);
      return;
    }
    const currentLevel = getEffectiveProtectionLevel();
    const currentIndex = protectionCycle.indexOf(currentLevel);
    const nextIndex = (currentIndex + 1) % protectionCycle.length;
    const nextLevel = protectionCycle[nextIndex];
    commitItemUpdate({ ...item, protectionLevel: nextLevel });
  }, [
    item,
    commitItemUpdate,
    getEffectiveProtectionLevel,
    readOnly,
    contentLockedReason,
    entryScope,
  ]);

  const itemUrlHref = useMemo(() => externalUrlHref(item.url), [item.url]);

  const handleRemarksChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // 上限を超える入力は、その場で断って理由を出す（値は変えない）。
    const refusal =
      entryScope?.rules.textRefusal("remarks", e.target.value) ?? null;
    if (refusal !== null) {
      entryScope?.refuse(refusal);
      return;
    }
    commitItemUpdate({ ...optimisticItemRef.current, remarks: e.target.value });
  };

  const clearLongPress = useCallback(() => {
    if (longPressTimeout.current) {
      clearTimeout(longPressTimeout.current);
      longPressTimeout.current = null;
    }
  }, []);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (readOnly) return;
    // Don't trigger on drag handle or interactive elements
    if (
      (e.target as HTMLElement).closest(
        "[data-drag-handle], button, input, select, [data-no-long-press]",
      )
    ) {
      return;
    }
    clearLongPress();
    longPressTimeout.current = window.setTimeout(() => {
      setMenuVisible(true);
    }, 500); // 500ms for long press
  };

  const handlePointerUp = () => {
    clearLongPress();
  };

  const handlePointerLeave = () => {
    clearLongPress();
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        menuVisible &&
        cardRef.current &&
        !cardRef.current.contains(event.target as Node) &&
        // スマートフォンレイアウトのメニューはカードの外（画面中央）に描画する。
        !contextMenuRef.current?.contains(event.target as Node)
      ) {
        setMenuVisible(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [menuVisible]);

  useEffect(() => {
    if (purchaseStatusControlMode !== "radial" && purchaseStatusMenuOpen) {
      closePurchaseStatusMenu({ restoreFocus: false });
    }
  }, [
    purchaseStatusControlMode,
    purchaseStatusMenuOpen,
    closePurchaseStatusMenu,
  ]);

  useEffect(() => {
    if (!readOnly) return;
    clearLongPress();
    setMenuVisible(false);
    setPurchaseStatusMenuOpen(false);
    setLimitedDialogOpen(false);
    setLimitedDialogItem(null);
    setSingleQuantityChoiceOpen(false);
  }, [clearLongPress, readOnly]);

  useEffect(() => {
    if (!purchaseStatusMenuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closePurchaseStatusMenu();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [purchaseStatusMenuOpen, closePurchaseStatusMenu]);

  // Keep child ownership and focus stable for this card's entire lifetime.
  const [nativeOptions] = useState(preferNativeOptions);
  const priceOptions = useMemo(
    () => (nativeOptions ? undefined : getPriceOptionElements(item.price)),
    [item.price, nativeOptions],
  );
  const quantityOptions = useMemo(
    () =>
      nativeOptions ? undefined : getQuantityOptionElements(item.quantity),
    [item.quantity, nativeOptions],
  );
  const priceOptionsRef = useCallback(
    (select: HTMLSelectElement | null) =>
      updatePriceSelectOptions(select, item.price),
    [item.price],
  );
  const quantityOptionsRef = useCallback(
    (select: HTMLSelectElement | null) =>
      updateQuantitySelectOptions(select, item.quantity),
    [item.quantity],
  );
  const currentStatus = statusConfig[item.purchaseStatus];
  const locationString = `${item.block}-${item.number}`;
  const IconComponent = currentStatus.icon;

  const warningTags = useMemo(() => {
    const tags: string[] = [];
    const warningText = item.remarks;
    if (isDuplicateCircle) {
      tags.push("複数種");
    }
    if (warningText) {
      if (warningText.includes("優先")) {
        tags.push("優先");
      }
      if (warningText.includes("委託無")) {
        tags.push("委託無");
      }
    }
    return tags;
  }, [isDuplicateCircle, item.remarks]);

  // 警告タグが表示されるかどうか
  const hasWarningTags = warningTags.length > 0;

  const isUnpurchased = item.purchaseStatus === "None";
  // 編集モードの候補列は上下移動を持たないが、見た目は実行列のカードと同じにする。
  const focusInfoAreaClassName =
    !onMoveUp && viewMode !== "edit"
      ? "dark:bg-slate-900/35 dark:rounded-md dark:px-2"
      : "";

  // 背景色は即座に切り替える。縞模様の入れ替えを300msかけて描き直さないため。
  const cardTransitionClassName = "transition-shadow";

  const cardClasses = `
    rounded-lg shadow-md ${cardTransitionClassName} duration-300 relative overflow-hidden
    ${isSearchMatch ? "ring-4 ring-red-500 ring-offset-2" : ""}
  `;

  const statusBgOverlay = isUnpurchased
    ? ""
    : `absolute inset-0 rounded-lg ${currentStatus.bg} pointer-events-none`;

  const purchaseStatusRadialMenu =
    !readOnly &&
    purchaseStatusControlMode === "radial" &&
    purchaseStatusMenuOpen ? (
      <PurchaseStatusRadialMenu
        itemId={item.id}
        anchorRef={purchaseStatusButtonRef}
        currentStatus={item.purchaseStatus}
        onSelect={setPurchaseStatus}
        onCancel={closePurchaseStatusMenu}
      />
    ) : null;

  const limitedDialogSourceItem = limitedDialogItem ?? item;
  const limitedPurchaseDialog = (
    <>
      <SingleQuantityLimitedPurchaseChoiceDialog
        isOpen={!readOnly && singleQuantityChoiceOpen}
        onPurchased={handleSingleQuantityChoicePurchased}
        onLimited={handleSingleQuantityChoiceLimited}
        onCancel={closeSingleQuantityChoice}
      />
      <LimitedPurchaseDialog
        isOpen={!readOnly && limitedDialogOpen}
        itemId={limitedDialogSourceItem.id}
        itemTitle={
          limitedDialogSourceItem.title || limitedDialogSourceItem.circle
        }
        initialActual={getActualPurchasedQuantity(limitedDialogSourceItem)}
        initialPlanned={getPlannedQuantity(
          resolveLatestDialogItem() ?? limitedDialogSourceItem,
        )}
        showDeferButton
        onSubmit={handleLimitedDialogSubmit}
        onCancel={closeLimitedDialog}
      />
    </>
  );

  // 備考・数量・金額は、入っている値の幅だけを使う。
  const memoUnits = Array.from(item.remarks).reduce(
    (sum, character) => sum + (character.charCodeAt(0) > 0xff ? 1 : 0.6),
    0,
  );
  const memoControl = (
    <input
      type="text"
      value={item.remarks}
      readOnly={readOnly}
      aria-readonly={readOnly}
      aria-label="利用者メモ"
      onChange={handleRemarksChange}
      onFocus={() => setMemoFocused(true)}
      onBlur={() => setMemoFocused(false)}
      placeholder="備考"
      title={item.remarks || undefined}
      className={`h-8 min-w-0 truncate rounded-md bg-slate-100 px-2 text-[13px] placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 dark:bg-slate-700 dark:placeholder:text-slate-500 ${
        memoFocused
          ? "flex-1"
          : `max-w-full shrink ${MEMO_WIDTH_CLASSES[item.remarks ? Math.min(Math.max(Math.ceil(memoUnits), 1), 7) : 2]}`
      }`}
    />
  );

  const quantityControl =
    item.purchaseStatus === "LimitedPurchase" ? (
      <button
        type="button"
        disabled={readOnly}
        onClick={() => {
          if (readOnly) return;
          setLimitedDialogItem(null);
          setLimitedDialogSource("current");
          setLimitedDialogOpen(true);
        }}
        className={`h-8 flex-none rounded-md bg-orange-50 px-1.5 text-center text-[13px] font-semibold tabular-nums text-orange-700 dark:bg-orange-900/30 dark:text-orange-200 ${
          highlightLimitedMissing
            ? "ring-2 ring-orange-500 animate-attention-outline attention-outline-orange"
            : ""
        }`}
      >
        {formatDisplayQuantity(item)}
      </button>
    ) : ITEM_ENTRY_RULES_BUILT_IN &&
      contentLockedReason !== null &&
      !readOnly ? (
      // 数量は品目の内容なので、変更できない端末では、選択の代わりに値を示す。
      // 押すと理由を出す（押せる部品なので、無効の印は付けない）。
      <button
        type="button"
        aria-label={`購入予定数量 ${item.quantity}（この端末では変更できません）`}
        data-testid="quantity-locked"
        onClick={() => entryScope?.refuse(contentLockedReason)}
        className="flex h-8 flex-none items-center rounded-md bg-slate-100 pl-1.5 pr-1.5 text-[13px] font-semibold tabular-nums text-slate-600 dark:bg-slate-700 dark:text-slate-300"
      >
        <span aria-hidden="true">×</span>
        {item.quantity}
      </button>
    ) : (
      <span className="flex h-8 flex-none items-center rounded-md bg-slate-100 pl-1.5 pr-1 text-[13px] font-semibold focus-within:ring-2 focus-within:ring-blue-500 dark:bg-slate-700">
        <span aria-hidden="true" className="text-slate-600 dark:text-slate-300">
          ×
        </span>
        <select
          ref={nativeOptions ? quantityOptionsRef : undefined}
          value={item.quantity}
          disabled={readOnly}
          onChange={handleQuantityChange}
          aria-label="購入予定数量"
          className={`h-full appearance-none rounded-md bg-slate-100 px-0 text-center tabular-nums focus:outline-hidden dark:bg-slate-700 ${
            QUANTITY_WIDTH_CLASSES[Math.min(String(item.quantity).length, 3)]
          }`}
        >
          {quantityOptions}
        </select>
      </span>
    );

  const priceText = item.price === null ? "" : item.price.toLocaleString();
  const priceControl = (
    <span className="flex flex-none items-center gap-0.5">
      {item.price !== null && (
        <span className="text-xs text-slate-600 dark:text-slate-300">¥</span>
      )}
      <span
        className={`relative flex h-8 items-center rounded-md bg-slate-100 px-1 font-semibold focus-within:ring-2 focus-within:ring-blue-500 dark:bg-slate-700 ${
          priceText.length > 6 ? "text-[11px]" : "text-[13px]"
        }`}
      >
        <select
          ref={nativeOptions ? priceOptionsRef : undefined}
          value={item.price === null ? "" : item.price}
          disabled={readOnly}
          onChange={handlePriceChange}
          aria-label="購入金額"
          className={`h-full appearance-none rounded-md bg-transparent px-0 text-right tabular-nums focus:outline-hidden [&>option]:bg-white [&>option]:text-slate-900 dark:[&>option]:bg-slate-700 dark:[&>option]:text-slate-100 ${
            item.price === null
              ? "w-[2.2em] text-transparent"
              : PRICE_WIDTH_CLASSES[Math.min(priceText.length, 6)]
          } ${highlightPrice && item.price === null ? "ring-2 ring-red-500 ring-offset-1 bg-red-50 dark:bg-red-900/30 animate-attention-outline attention-outline-red" : ""}`}
        >
          {priceOptions}
        </select>
        {item.price === null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-red-600 dark:text-red-400"
          >
            未定
          </span>
        )}
      </span>
    </span>
  );

  // 長い文字は短縮して、押すと全文、もう一度押すと短縮へ戻す。
  // button 要素にすると長押しメニューの対象から外れるため、span に役割を付ける。
  const expandableText = (
    key: "circle" | "title",
    text: string,
    ref: React.RefObject<HTMLSpanElement>,
    className: string,
  ) => {
    const open = expanded.has(key);
    const active = truncatedMap[key] || open;
    return (
      <span
        ref={ref}
        role={active ? "button" : undefined}
        tabIndex={active ? 0 : undefined}
        aria-expanded={active ? open : undefined}
        title={text}
        onClick={
          active
            ? (e) => {
                e.stopPropagation();
                if (!menuVisible) toggleExpand(key);
              }
            : undefined
        }
        onKeyDown={
          active
            ? (e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                toggleExpand(key);
              }
            : undefined
        }
        className={`${className} ${
          open ? "whitespace-normal break-words" : "truncate"
        } ${active ? "cursor-pointer" : ""}`}
      >
        {text}
      </span>
    );
  };

  const warningTagImages = warningTags.map((tag, index) => (
    <img
      key={index}
      src={`/${tag}.png`}
      alt={tag}
      className="h-5 w-auto flex-none object-contain"
    />
  ));
  // 共有中のイベントで、購入記録を最後に変えた人の印。機能フラグがOFFの版には入らない。
  // 印は自分で同期の状態を読むので、変わってもこのカードは描き直さない。
  // そのすぐ左に、他のメンバーの実行リストに入っていることを示す四角の印を置く
  // （スマートフォンの表示は1人分、PCの表示は2人分まで。残りは件数）。
  // さらに左に、受け渡しの申し出が開いている品目の印（「受渡」の文字）を置く。
  const purchaseMark = SHARING_UI_ENABLED ? (
    <>
      <SharingHandoffMark itemId={item.id} />
      <SharingPlacementMark
        itemId={item.id}
        max={layoutMode === "smartphone" ? 1 : 2}
      />
      <SharingPurchaseMark itemId={item.id} />
    </>
  ) : null;
  if (layoutMode === "smartphone") {
    const warningStripe = hasWarningTags ? (
      <div className="pointer-events-none absolute bottom-0 right-0 top-0 w-32 opacity-30 [background-image:repeating-linear-gradient(45deg,#fef08a_0px,#fef08a_10px,#000_10px,#000_20px)] [background-size:28.28px_28.28px]" />
    ) : null;

    // カードは overflow-hidden のため、メニューはカードの枠に収めず、
    // document.body へ描画して画面の中央に横並びで出す。開いている間だけ作る。
    // 長押しした品目から離れた位置に出るため、ヘッダーにどの品目のメニューかを出す。
    const contextualMenu =
      menuVisible && !readOnly
        ? createPortal(
            <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4">
              <div
                ref={contextMenuRef}
                data-shopping-item-context-menu={item.id}
                className="pointer-events-auto flex max-w-full flex-col gap-2 rounded-lg border border-slate-300 bg-white/90 p-3 shadow-2xl backdrop-blur-sm dark:border-slate-600 dark:bg-slate-900/90"
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  data-shopping-item-context-menu-header
                  className="min-w-0 border-b border-slate-200 pb-2 dark:border-slate-700"
                >
                  <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {locationString}
                    </span>{" "}
                    {item.circle}
                  </p>
                  {item.title && (
                    <p
                      className="truncate text-sm font-semibold text-slate-900 dark:text-white"
                      title={item.title}
                    >
                      {item.title}
                    </p>
                  )}
                </div>
                <div className="flex flex-row flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => {
                      onEditRequest(item);
                      setMenuVisible(false);
                    }}
                    className="whitespace-nowrap px-3 py-2 text-sm font-semibold rounded-md text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                  >
                    編集
                  </button>
                  <button
                    onClick={() => {
                      onDeleteRequest(item);
                      setMenuVisible(false);
                    }}
                    className="whitespace-nowrap px-3 py-2 text-sm font-semibold rounded-md text-white bg-red-600 hover:bg-red-700 transition-colors"
                  >
                    削除
                  </button>
                  {/* PCレイアウトの切替ボタンと同じ順で切り替える。切り替えた後の設定が見えるよう、メニューは開いたままにする。 */}
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={toggleProtectionLevel}
                    className="whitespace-nowrap px-3 py-2 text-sm font-semibold rounded-md bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600 transition-colors disabled:opacity-50"
                    title={
                      protectionConfig[getEffectiveProtectionLevel()].title
                    }
                  >
                    保護設定：
                    {protectionConfig[getEffectiveProtectionLevel()].label}
                  </button>
                  {/* 共有: 自分の実行リストにある品目を、メンバーへ渡す。共有していないときは出ない。 */}
                  {SHARING_UI_ENABLED && (
                    <SharingHandoffGiveEntry
                      itemId={item.id}
                      onRequested={() => setMenuVisible(false)}
                      className="whitespace-nowrap px-3 py-2 text-sm font-semibold rounded-md bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600 transition-colors"
                    />
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null;

    const compactStatusButton = (
      <button
        ref={purchaseStatusButtonRef}
        disabled={readOnly}
        onClick={handlePurchaseStatusButtonClick}
        data-no-long-press
        aria-haspopup={
          purchaseStatusControlMode === "radial" ? "dialog" : undefined
        }
        aria-expanded={
          purchaseStatusControlMode === "radial"
            ? purchaseStatusMenuOpen
            : undefined
        }
        className={`flex h-8 flex-none items-center justify-center gap-0.5 rounded-full border px-2 transition-colors ${currentStatus.pill}`}
        aria-label={`Current status: ${currentStatus.label}. Click to change.`}
        title={currentStatus.label}
      >
        <IconComponent className={`w-4 h-4 ${currentStatus.pillText}`} />
        <span
          className={`hidden whitespace-nowrap text-xs font-bold min-[360px]:inline ${currentStatus.pillText}`}
        >
          {currentStatus.label}
        </span>
      </button>
    );

    if (viewMode !== "edit") {
      return (
        <ShoppingItemSelectionFrame
          className={cardClasses}
          blockColorEligible={isUnpurchased}
          ref={cardRef}
          onPointerDown={readOnly ? undefined : handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onTouchMove={handlePointerLeave}
          data-search-match={isSearchMatch ? "true" : undefined}
          data-testid="shopping-item-card-smartphone-compact"
        >
          <ShoppingItemSelectionStripe />
          {statusBgOverlay && <div className={statusBgOverlay} />}
          {warningStripe}

          <div className="relative z-10 flex min-w-0 flex-col gap-1 px-2 py-1.5">
            {!hideLocation && (
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="flex-none text-[13px] font-extrabold text-blue-700 dark:text-blue-300">
                  {locationString}
                </span>
                {expandableText(
                  "circle",
                  item.circle,
                  circleTextRef,
                  "min-w-0 flex-1 text-xs text-slate-600 dark:text-slate-300",
                )}
              </div>
            )}
            <div className="flex min-w-0 items-center gap-1.5">
              {expandableText(
                "title",
                item.title || "（タイトルなし）",
                titleTextRef,
                `min-w-0 flex-1 text-sm font-bold text-slate-900 dark:text-slate-100 ${
                  currentStatus.dim ? "line-through" : ""
                }`,
              )}
              {warningTagImages}
              {purchaseMark}
              {itemUrlHref && (
                <a
                  href={itemUrlHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  data-no-long-press
                  className="flex h-8 w-7 flex-none items-center justify-center rounded-md text-blue-500 transition-colors hover:bg-slate-200 dark:text-blue-400 dark:hover:bg-slate-700"
                  aria-label="URLを開く"
                  title="URLを開く"
                >
                  <ExternalLinkIcon className="h-4 w-4" />
                </a>
              )}
              {compactStatusButton}
            </div>
            <div className="flex min-w-0 items-center justify-end gap-1.5">
              {memoControl}
              <span className="sr-only">数量</span>
              {quantityControl}
              {priceControl}
            </div>
          </div>
          {purchaseStatusRadialMenu}
          {limitedPurchaseDialog}
          {contextualMenu}
        </ShoppingItemSelectionFrame>
      );
    }

    return (
      <ShoppingItemSelectionFrame
        className={cardClasses}
        blockColorEligible={isUnpurchased}
        ref={cardRef}
        onPointerDown={readOnly ? undefined : handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onTouchMove={handlePointerLeave}
        data-search-match={isSearchMatch ? "true" : undefined}
      >
        <ShoppingItemSelectionStripe />
        {statusBgOverlay && <div className={statusBgOverlay} />}
        {warningStripe}

        <div className="flex flex-col">
          <div
            data-drag-handle={allowReorder || undefined}
            className={`relative p-1 flex flex-row items-center ${allowReorder ? "cursor-grab" : ""} text-slate-400 dark:text-slate-500 border-b border-slate-200/80 dark:border-slate-700/80 gap-0.5 z-10`}
          >
            {hallIndex !== undefined && (
              <div
                className={`w-5 h-5 flex items-center justify-center text-white rounded-full text-[11px] font-bold flex-shrink-0 ${
                  priorityLevel === "highest"
                    ? "bg-red-600"
                    : priorityLevel === "priority"
                      ? "bg-orange-700"
                      : "bg-blue-600"
                }`}
              >
                {hallIndex + 1}
              </div>
            )}
            <ShoppingItemSelectionCheckbox
              type="checkbox"
              disabled={readOnly}
              onChange={() => onSelectItem(item.id)}
              onClick={(e) => e.stopPropagation()}
              data-no-long-press
              className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
              aria-label={`Select item ${item.circle} - ${item.title}`}
            />
            {allowReorder && onMoveUp && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveUp(item.id);
                }}
                disabled={!canMoveUp}
                data-no-long-press
                className={`p-0.5 rounded-md transition-colors ${canMoveUp ? "hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 cursor-pointer" : "text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-50"}`}
                aria-label="上に移動"
              >
                <ChevronUpIcon className="w-3.5 h-3.5" />
              </button>
            )}
            {allowReorder && <GripVerticalIcon className="w-4 h-4 mx-1" />}
            {allowReorder && onMoveDown && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveDown(item.id);
                }}
                disabled={!canMoveDown}
                data-no-long-press
                className={`p-0.5 rounded-md transition-colors ${canMoveDown ? "hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 cursor-pointer" : "text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-50"}`}
                aria-label="下に移動"
              >
                <ChevronDownIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="relative z-10 flex min-w-0 flex-grow flex-col gap-1 p-1.5">
            <div
              className={`flex min-w-0 flex-col gap-0.5 ${focusInfoAreaClassName}`}
            >
              {!hideLocation && (
                <>
                  <span className="text-[13px] font-extrabold text-blue-700 dark:text-blue-300">
                    {locationString}
                  </span>
                  {expandableText(
                    "circle",
                    item.circle,
                    circleTextRef,
                    "min-w-0 text-xs text-slate-600 dark:text-slate-300",
                  )}
                </>
              )}
              <div className="flex min-w-0 items-center gap-1">
                {expandableText(
                  "title",
                  item.title || "（タイトルなし）",
                  titleTextRef,
                  `min-w-0 flex-1 text-[13px] font-bold text-slate-900 dark:text-slate-100 ${
                    currentStatus.dim ? "line-through" : ""
                  }`,
                )}
                {warningTagImages}
                {purchaseMark}
                {itemUrlHref && (
                  <a
                    href={itemUrlHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    data-no-long-press
                    className="flex h-8 w-7 flex-none items-center justify-center rounded-md text-blue-500 transition-colors hover:bg-slate-200 dark:text-blue-400 dark:hover:bg-slate-700"
                    aria-label="URLを開く"
                    title="URLを開く"
                  >
                    <ExternalLinkIcon className="h-4 w-4" />
                  </a>
                )}
              </div>
            </div>
            {/* 購入状態は実行・集中モードで変えるため、編集モードのカードには出さない */}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
              {memoControl}
              <span className="flex flex-none items-center gap-1">
                {quantityControl}
                {priceControl}
              </span>
            </div>
          </div>
        </div>

        {purchaseStatusRadialMenu}
        {limitedPurchaseDialog}
        {contextualMenu}
      </ShoppingItemSelectionFrame>
    );
  }

  // PC／タブレット: 編集モードは幅が狭いので3段、それ以外は1行で並べる。
  const pcStacked = viewMode === "edit";
  const pcLocationAndCircle = (
    <>
      {!hideLocation && (
        <>
          <span className="relative z-10 inline-flex flex-none items-center whitespace-nowrap rounded bg-amber-100 px-2 py-0.5 text-sm font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
            {locationString}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (truncatedMap.circle || expanded.has("circle"))
                toggleExpand("circle");
            }}
            data-no-long-press
            title={item.circle}
            aria-expanded={expanded.has("circle")}
            className={`relative z-10 min-w-0 shrink rounded text-left text-sm ${pcStacked ? "" : "max-w-[45%]"} text-slate-700 dark:text-slate-300 ${
              truncatedMap.circle && !expanded.has("circle")
                ? "cursor-pointer border border-dashed border-blue-300 px-1.5 hover:bg-blue-50/60 dark:border-blue-700 dark:hover:bg-blue-900/20"
                : expanded.has("circle")
                  ? "cursor-pointer bg-blue-50 px-1.5 ring-1 ring-blue-300 dark:bg-blue-900/30 dark:ring-blue-700"
                  : "cursor-default"
            }`}
          >
            <span
              ref={circleTextRef}
              className={
                expanded.has("circle")
                  ? "block whitespace-normal break-words"
                  : "block truncate"
              }
            >
              {item.circle}
            </span>
          </button>
        </>
      )}
    </>
  );
  const pcTitleButton = (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (truncatedMap.title || expanded.has("title"))
            toggleExpand("title");
        }}
        data-no-long-press
        title={item.title}
        aria-expanded={expanded.has("title")}
        className={`relative z-10 min-w-0 shrink text-left text-base font-semibold text-slate-800 dark:text-slate-100 ${
          currentStatus.dim ? "line-through" : ""
        } ${
          truncatedMap.title && !expanded.has("title")
            ? "cursor-pointer rounded border border-dashed border-blue-300 px-1.5 hover:bg-blue-50/60 dark:border-blue-700 dark:hover:bg-blue-900/20"
            : expanded.has("title")
              ? "cursor-pointer rounded bg-blue-50 px-1.5 ring-1 ring-blue-300 dark:bg-blue-900/30 dark:ring-blue-700"
              : "cursor-default"
        }`}
      >
        <span
          ref={titleTextRef}
          className={
            expanded.has("title")
              ? "block whitespace-normal break-words"
              : "block truncate"
          }
        >
          {item.title || "（タイトルなし）"}
        </span>
      </button>
    </>
  );
  const pcUrlLink = (
    <>
      {itemUrlHref && (
        <a
          href={itemUrlHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          data-no-long-press
          className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-blue-500 transition-colors hover:bg-slate-200 dark:text-blue-400 dark:hover:bg-slate-700"
          aria-label="URLを開く"
          title="URLを開く"
        >
          <ExternalLinkIcon className="h-5 w-5" />
        </a>
      )}
    </>
  );
  const pcMemo = (
    <div
      className={`relative z-10 flex min-w-0 items-center justify-end ${
        memoFocused ? "w-64 flex-none" : "flex-none"
      }`}
    >
      {memoControl}
    </div>
  );

  const pcCardClasses = `
    rounded-lg shadow-md ${cardTransitionClassName} duration-300 flex items-stretch relative overflow-hidden
    ${isSearchMatch ? "ring-4 ring-red-500 ring-offset-2" : ""}
  `;

  return (
    <ShoppingItemSelectionFrame
      className={pcCardClasses}
      blockColorEligible={isUnpurchased}
      ref={cardRef}
      onPointerDown={readOnly ? undefined : handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onTouchMove={handlePointerLeave} // Cancel on scroll
      data-search-match={isSearchMatch ? "true" : undefined}
    >
      <ShoppingItemSelectionStripe className="absolute left-0 top-0 bottom-0 w-1.5 bg-blue-500 z-30" />
      {statusBgOverlay && <div className={statusBgOverlay}></div>}

      {/* 警告ストライプ: カード左端の縦バー（右側の可読性を阻害しない） */}
      {hasWarningTags && (
        <ShoppingItemSelectionWarning>
          <div className="pointer-events-none absolute bottom-0 left-0 top-0 z-10 w-1.5 [background-image:repeating-linear-gradient(45deg,#fef08a_0px,#fef08a_6px,#000_6px,#000_12px)]" />
        </ShoppingItemSelectionWarning>
      )}

      {/* 左サイドバー */}
      <div
        data-drag-handle={allowReorder || undefined}
        className={`relative z-10 flex flex-none items-center ${pcStacked ? "flex-col justify-center gap-0.5 px-2 py-2 [&>button]:py-0 [&>svg]:h-5" : "gap-1 py-1 pl-5 pr-2"} ${allowReorder ? "cursor-grab" : ""} border-r border-slate-200/80 text-slate-400 dark:border-slate-700/80 dark:text-slate-500`}
      >
        {/* ホール内番号表示 */}
        {hallIndex !== undefined && (
          <div
            className={`w-8 h-8 flex items-center justify-center text-white rounded-full text-sm font-bold flex-shrink-0 ${
              priorityLevel === "highest"
                ? "bg-red-600"
                : priorityLevel === "priority"
                  ? "bg-orange-700"
                  : "bg-blue-600"
            }`}
          >
            {hallIndex + 1}
          </div>
        )}
        <ShoppingItemSelectionCheckbox
          type="checkbox"
          disabled={readOnly}
          onChange={() => onSelectItem(item.id)}
          onClick={(e) => e.stopPropagation()}
          data-no-long-press
          className="w-5 h-5 rounded text-blue-600 focus:ring-blue-500"
          aria-label={`Select item ${item.circle} - ${item.title}`}
        />
        {allowReorder && onMoveUp && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onMoveUp(item.id);
            }}
            disabled={!canMoveUp}
            data-no-long-press
            className={`p-1 rounded-md transition-colors ${
              canMoveUp
                ? "hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 cursor-pointer"
                : "text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-50"
            }`}
            aria-label="上に移動"
            title="上に移動"
          >
            <ChevronUpIcon className="w-4 h-4" />
          </button>
        )}
        {allowReorder && <GripVerticalIcon className="w-6 h-6" />}
        {allowReorder && onMoveDown && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onMoveDown(item.id);
            }}
            disabled={!canMoveDown}
            data-no-long-press
            className={`p-1 rounded-md transition-colors ${
              canMoveDown
                ? "hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 cursor-pointer"
                : "text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-50"
            }`}
            aria-label="下に移動"
            title="下に移動"
          >
            <ChevronDownIcon className="w-4 h-4" />
          </button>
        )}
        {/* 保護レベルトグルボタン（編集・実行・集中モード 全てで表示） */}
        <button
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            toggleProtectionLevel();
          }}
          data-no-long-press
          className={`p-1 rounded-md transition-colors hover:bg-slate-200 dark:hover:bg-slate-700 ${protectionConfig[getEffectiveProtectionLevel()].color}`}
          aria-label={protectionConfig[getEffectiveProtectionLevel()].label}
          title={protectionConfig[getEffectiveProtectionLevel()].title}
        >
          <span className="text-base">
            {protectionConfig[getEffectiveProtectionLevel()].icon}
          </span>
        </button>
      </div>

      {/* 中央エリア */}
      {pcStacked ? (
        <div className="relative z-20 flex min-w-0 flex-grow flex-col justify-center gap-1 px-3 py-1.5">
          <ShoppingItemSelectionInfoBackground
            blockColorEligible={isUnpurchased}
          />
          {/* 1段目: 配置 / サークル名 / タグ */}
          {(!hideLocation || warningTags.length > 0) && (
            <div className="relative z-10 flex min-h-6 min-w-0 items-center gap-2">
              {pcLocationAndCircle}
              <div className="min-w-0 flex-1" />
              {warningTagImages}
            </div>
          )}
          {/* 2段目: タイトル */}
          <div className="relative z-10 flex min-h-7 min-w-0 items-center justify-center">
            {pcTitleButton}
          </div>
          {/* 3段目: リンク / 備考 */}
          <div className="relative z-10 flex min-w-0 items-center justify-end gap-1.5">
            {purchaseMark}
            {pcUrlLink}
            {pcMemo}
          </div>
        </div>
      ) : (
        <div className="relative z-20 flex min-w-0 flex-grow flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
          <ShoppingItemSelectionInfoBackground
            blockColorEligible={isUnpurchased}
          />
          {/* 文字のまとまり。空いている所は長押しメニューを受ける */}
          <div className="relative z-10 flex min-h-8 min-w-[min(100%,18rem)] flex-1 items-center gap-2">
            {pcLocationAndCircle}
            {pcTitleButton}
          </div>
          <div className="relative z-10 ml-auto flex flex-none items-center gap-1.5">
            {warningTagImages}
            {purchaseMark}
            {pcUrlLink}
          </div>
          {pcMemo}
        </div>
      )}
      {/* 右側（数量 / 金額 / 購入状態）。編集モードは縦に、それ以外は横に並べる */}
      <div
        className={`relative z-10 flex flex-none border-l border-slate-200/80 px-2 dark:border-slate-700/80 ${
          pcStacked
            ? "flex-col items-end justify-center gap-1 py-1.5"
            : "items-center gap-2 py-1"
        }`}
      >
        <span className="sr-only">数量</span>
        {quantityControl}
        {priceControl}
        {/* 購入状態は実行・集中モードで変えるため、編集モードのカードには出さない */}
        {!pcStacked && (
          <button
            ref={purchaseStatusButtonRef}
            disabled={readOnly}
            onClick={handlePurchaseStatusButtonClick}
            data-no-long-press
            aria-haspopup={
              purchaseStatusControlMode === "radial" ? "dialog" : undefined
            }
            aria-expanded={
              purchaseStatusControlMode === "radial"
                ? purchaseStatusMenuOpen
                : undefined
            }
            className={`relative z-10 flex flex-none items-center gap-1 rounded-full border px-2.5 h-9 transition-colors ${currentStatus.pill}`}
            aria-label={`Current status: ${currentStatus.label}. Click to change.`}
          >
            <IconComponent
              className={`h-5 w-5 flex-shrink-0 ${currentStatus.pillText}`}
            />
            <span
              className={`whitespace-nowrap text-sm font-bold ${currentStatus.pillText}`}
            >
              {currentStatus.label}
            </span>
          </button>
        )}
      </div>
      {purchaseStatusRadialMenu}
      {limitedPurchaseDialog}
      {menuVisible && !readOnly && (
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-col gap-2 bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm rounded-lg shadow-2xl border border-slate-300 dark:border-slate-600 p-4">
            <button
              onClick={() => {
                onEditRequest(item);
                setMenuVisible(false);
              }}
              className="px-4 py-2 text-sm font-semibold rounded-md text-white bg-blue-600 hover:bg-blue-700 transition-colors"
            >
              編集
            </button>
            <button
              onClick={() => {
                onDeleteRequest(item);
                setMenuVisible(false);
              }}
              className="px-4 py-2 text-sm font-semibold rounded-md text-white bg-red-600 hover:bg-red-700 transition-colors"
            >
              削除
            </button>
            {/* 共有の「メンバーへ渡す」は、ここへ足さない。このメニューはカードの枠（overflow-hidden）の中に
                収まる高さで、ボタンを足すと「編集」が枠の外へ出て押せなくなる。PC表示では、複数選択のバーから渡す。 */}
          </div>
        </div>
      )}
    </ShoppingItemSelectionFrame>
  );
};

const MemoizedShoppingItemCardContent = React.memo(
  ShoppingItemCardContent,
  areSameShoppingItemCardContentProps,
);

const ShoppingItemCard: React.FC<ShoppingItemCardProps> = ({
  isSelected,
  isStriped,
  blockBackgroundColor,
  ...contentProps
}) => {
  const background = useMemo(
    () => ({ isStriped, blockBackgroundColor }),
    [isStriped, blockBackgroundColor],
  );
  return (
    <ShoppingItemSelectionProvider value={isSelected}>
      <ShoppingItemBackgroundProvider value={background}>
        <MemoizedShoppingItemCardContent {...contentProps} />
      </ShoppingItemBackgroundProvider>
    </ShoppingItemSelectionProvider>
  );
};

export default React.memo(ShoppingItemCard, areSameShoppingItemCardProps);
