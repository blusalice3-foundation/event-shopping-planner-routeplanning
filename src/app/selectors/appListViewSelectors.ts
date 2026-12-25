import {
  buildCandidatePlacementVisitKey,
  buildExecutionPlacementVisitKey,
  flattenExecutionPlacementItems,
  type ExecutionPlacementContext,
} from "../../utils/executionPlacement";
import { groupItemsByHallOrder } from "../../utils/hallGrouping";
import { CANDIDATE_COLUMN_PLACEMENT_CONTEXT } from "../../features/shopping-list/model/spaceGroupKey";
import { recordEntry } from "../../utils/ownRecord";
import type { SortState } from "../../features/app-shell/types";
import {
  buildMovePlan,
  getCandidateSourceOrderedIds,
  type MovePlan,
} from "../../features/lists/domain/movePlan";
import type { DayModeState, ShoppingItem, ViewMode } from "../../types/item";
import { getMaplessKey, type HallDefinitionsStore } from "../../types/map";
import {
  getLimitedPurchaseCounts,
  matchesPurchaseStatusFilter,
} from "../../utils/purchaseQuantity";
import {
  buildExecutionVisitProjectionKey,
  findExecutionDayBucketKey,
  normalizeExecutionVisitDay,
  projectItemsToExecutionVisits,
} from "../../utils/visitProjection";
import { applyVisitKeyOrder } from "../../utils/deferredPhaseWalkOrder";

export type AppExecuteModeStore = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>;
export type AppListDayModeStore = Readonly<Record<string, DayModeState>>;

export const selectItemsForExecutionDay = (
  items: readonly ShoppingItem[],
  dayName: string,
): ShoppingItem[] => {
  const normalizedDayName = normalizeExecutionVisitDay(dayName);
  return items.filter(
    (item) => normalizeExecutionVisitDay(item.eventDate) === normalizedDayName,
  );
};

export interface MapVisitListItemsSelectorInput {
  readonly dayName: string;
  readonly activeEventName: string | null;
  readonly mapTabName: string | null;
  readonly placementContext?: ExecutionPlacementContext;
  readonly hallOrder?: readonly string[];
  readonly executeModeItems: AppExecuteModeStore;
  readonly items: readonly ShoppingItem[];
}

export const selectMapVisitListItems = (
  input: MapVisitListItemsSelectorInput,
): ShoppingItem[] => {
  if (!input.activeEventName || !input.mapTabName) return [];
  const dayName = normalizeExecutionVisitDay(input.dayName);
  const dayItemsById = new Map(
    selectItemsForExecutionDay(input.items, dayName).map((item) => [
      item.id,
      item,
    ]),
  );
  const eventExecuteItems =
    recordEntry(input.executeModeItems, input.activeEventName) ?? {};
  const executeDayKey =
    findExecutionDayBucketKey(Object.keys(eventExecuteItems), dayName) ??
    dayName;
  const executeIds = eventExecuteItems[executeDayKey] ?? [];
  return flattenExecutionPlacementItems(
    executeIds.flatMap((id) => {
      const item = dayItemsById.get(id);
      return item ? [item] : [];
    }),
    input.placementContext,
    input.hallOrder,
  );
};

export interface ExecuteColumnItemsSelectorInput {
  readonly placementContext?: ExecutionPlacementContext;
  readonly hallOrder?: readonly string[];
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly executeModeItems: AppExecuteModeStore;
  readonly items: readonly ShoppingItem[];
}

export const selectExecuteColumnItems = (
  input: ExecuteColumnItemsSelectorInput,
): ShoppingItem[] => {
  if (!input.activeEventName) return [];
  const executeIds =
    recordEntry(input.executeModeItems, input.activeEventName)?.[
      input.activeEventDate
    ] ?? [];
  const itemsById = new Map(input.items.map((item) => [item.id, item]));
  return flattenExecutionPlacementItems(
    executeIds
      .map((id) => itemsById.get(id))
      .filter((item): item is ShoppingItem => item != null),
    input.placementContext,
    input.hallOrder,
  );
};

export interface BaseFilteredItemsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly currentTabItems: ShoppingItem[];
  readonly dayModes: AppListDayModeStore;
  readonly executeColumnItems: ShoppingItem[];
  readonly sortState: SortState;
}

export const selectBaseFilteredItems = (
  input: BaseFilteredItemsSelectorInput,
): ShoppingItem[] => {
  const itemsForTab = input.currentTabItems;
  if (!input.activeEventName) return itemsForTab;

  const mode = recordEntry(input.dayModes, input.activeEventName)?.[
    input.activeEventDate
  ];
  if (mode !== "execute") return itemsForTab;
  const sortState = input.sortState;
  if (sortState === "Manual") return input.executeColumnItems;

  return input.executeColumnItems.filter((item) =>
    matchesPurchaseStatusFilter(item, sortState),
  );
};

export interface TemporaryVisibleItemsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly dayModes: AppListDayModeStore;
  readonly executeColumnItems: readonly ShoppingItem[];
  readonly baseFilteredItems: readonly ShoppingItem[];
  readonly recentlyChangedItemIds: ReadonlySet<string>;
  readonly sortState: SortState;
}

export const selectTemporaryVisibleItems = (
  input: TemporaryVisibleItemsSelectorInput,
): ShoppingItem[] => {
  if (!input.activeEventName) return [];
  const mode = recordEntry(input.dayModes, input.activeEventName)?.[
    input.activeEventDate
  ];
  if (mode !== "execute" || input.sortState === "Manual") return [];

  const baseFilteredItemIds = new Set(
    input.baseFilteredItems.map((item) => item.id),
  );
  return input.executeColumnItems.filter(
    (item) =>
      input.recentlyChangedItemIds.has(item.id) &&
      !baseFilteredItemIds.has(item.id),
  );
};

export interface VisibleItemsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly currentTabItems: ShoppingItem[];
  readonly dayModes: AppListDayModeStore;
  readonly executeColumnItems: readonly ShoppingItem[];
  readonly baseFilteredItems: ShoppingItem[];
  readonly temporaryVisibleItems: readonly ShoppingItem[];
  readonly sortState: SortState;
}

export interface VisibleItemsSelection {
  readonly visibleItemIds: ReadonlySet<string>;
  readonly visibleItems: ShoppingItem[];
}

export const selectVisibleItems = (
  input: VisibleItemsSelectorInput,
): VisibleItemsSelection => {
  const mode = input.activeEventName
    ? recordEntry(input.dayModes, input.activeEventName)?.[
        input.activeEventDate
      ]
    : undefined;
  const includeTemporary = mode === "execute" && input.sortState !== "Manual";
  const visibleItemIds = new Set([
    ...input.baseFilteredItems.map((item) => item.id),
    ...(includeTemporary
      ? input.temporaryVisibleItems.map((item) => item.id)
      : []),
  ]);

  if (!input.activeEventName) {
    return { visibleItemIds, visibleItems: input.currentTabItems };
  }
  return {
    visibleItemIds,
    visibleItems:
      mode === "execute"
        ? input.executeColumnItems.filter((item) => visibleItemIds.has(item.id))
        : input.baseFilteredItems,
  };
};

export interface SortDisplayLabelSelectorInput {
  readonly sortState: SortState;
  readonly sortLabels: Readonly<Record<SortState, string>>;
  readonly baseFilteredItems: ShoppingItem[];
  readonly temporaryVisibleCount: number;
}

export const selectSortDisplayLabel = (
  input: SortDisplayLabelSelectorInput,
): string => {
  const buildTemporaryLabel = (baseLabel: string): string =>
    input.temporaryVisibleCount > 0
      ? `${baseLabel}（一時表示${input.temporaryVisibleCount}件）`
      : baseLabel;

  if (input.sortState !== "LimitedPurchase") {
    return buildTemporaryLabel(input.sortLabels[input.sortState]);
  }

  const limitedCounts = getLimitedPurchaseCounts(input.baseFilteredItems);
  const details = [
    limitedCounts.missing > 0 ? `未入力${limitedCounts.missing}` : null,
    input.temporaryVisibleCount > 0
      ? `一時表示${input.temporaryVisibleCount}`
      : null,
  ].filter((value): value is string => value != null);

  return details.length > 0
    ? `限数 ${limitedCounts.total}件（${details.join("・")}）`
    : `限数 ${limitedCounts.total}件`;
};

export interface SearchMatchesSelectorInput {
  readonly searchKeyword: string;
  readonly activeEventName: string | null;
  readonly activeTab: string;
  readonly eventDates: readonly string[];
  readonly currentTabItems: readonly ShoppingItem[];
}

const itemSearchStrings = new WeakMap<ShoppingItem, readonly string[]>();
const searchStringsForItem = (item: ShoppingItem): readonly string[] => {
  let strings = itemSearchStrings.get(item);
  if (!strings) {
    strings = [item.circle, item.title, item.remarks].map((value) =>
      value.toLowerCase(),
    );
    itemSearchStrings.set(item, strings);
  }
  return strings;
};

export const selectSearchMatches = (
  input: SearchMatchesSelectorInput,
): string[] => {
  if (
    !input.searchKeyword.trim() ||
    !input.activeEventName ||
    !input.eventDates.includes(input.activeTab)
  ) {
    return [];
  }

  const keyword = input.searchKeyword.trim().toLowerCase();
  return input.currentTabItems
    .filter((item) =>
      searchStringsForItem(item).some((value) => value.includes(keyword)),
    )
    .map((item) => item.id);
};

export interface DuplicateCircleItemsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeTab: string;
  readonly eventDates: readonly string[];
  readonly currentTabItems: readonly ShoppingItem[];
}

export const selectDuplicateCircleItemIds = (
  input: DuplicateCircleItemsSelectorInput,
): Set<string> => {
  if (!input.activeEventName || !input.eventDates.includes(input.activeTab)) {
    return new Set<string>();
  }

  const itemIdsByCircle = new Map<string, string[]>();
  input.currentTabItems.forEach((item) => {
    const circle = item.circle.trim();
    if (!circle) return;
    const itemIds = itemIdsByCircle.get(circle) ?? [];
    itemIds.push(item.id);
    itemIdsByCircle.set(circle, itemIds);
  });

  const duplicateIds = new Set<string>();
  itemIdsByCircle.forEach((itemIds) => {
    if (itemIds.length > 1) {
      itemIds.forEach((id) => duplicateIds.add(id));
    }
  });
  return duplicateIds;
};

const compareBlocks = (first: string, second: string): number => {
  const firstNumber = Number(first);
  const secondNumber = Number(second);
  if (!Number.isNaN(firstNumber) && !Number.isNaN(secondNumber)) {
    return firstNumber - secondNumber;
  }
  return first.localeCompare(second, "ja", {
    numeric: true,
    sensitivity: "base",
  });
};

export interface BlockOptionsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly executeModeItems: AppExecuteModeStore;
  readonly currentTabItems: readonly ShoppingItem[];
  /** 候補列から隠す品目。絞り込みのボタンの一覧と強調は、隠した後の候補から求める。 */
  readonly hiddenItemIds?: ReadonlySet<string>;
}

export interface BlockOptionsSelection {
  readonly availableBlocks: string[];
  readonly allBlocksForHallDefinition: string[];
  readonly blocksWithPriorityRemarks: Set<string>;
}

export const selectBlockOptions = (
  input: BlockOptionsSelectorInput,
): BlockOptionsSelection => {
  if (!input.activeEventName) {
    return {
      availableBlocks: [],
      allBlocksForHallDefinition: [],
      blocksWithPriorityRemarks: new Set<string>(),
    };
  }

  const executeIds = new Set(
    recordEntry(input.executeModeItems, input.activeEventName)?.[
      input.activeEventDate
    ] ?? [],
  );
  const hidden = input.hiddenItemIds;
  const candidateItems = input.currentTabItems.filter(
    (item) => !executeIds.has(item.id) && !hidden?.has(item.id),
  );
  const availableBlocks = Array.from(
    new Set(candidateItems.map((item) => item.block).filter(Boolean)),
  ).sort(compareBlocks);
  const allBlocksForHallDefinition = Array.from(
    new Set(input.currentTabItems.map((item) => item.block).filter(Boolean)),
  ).sort(compareBlocks);
  const blocksWithPriorityRemarks = new Set<string>();
  candidateItems.forEach((item) => {
    if (
      item.remarks &&
      (item.remarks.includes("優先") || item.remarks.includes("委託無"))
    ) {
      blocksWithPriorityRemarks.add(item.block);
    }
  });

  return {
    availableBlocks,
    allBlocksForHallDefinition,
    blocksWithPriorityRemarks,
  };
};

/**
 * ブロックの絞り込みから、今の候補に無いブロックを外す。ブロックのボタンは今の候補から作る
 * ので、候補が無くなったブロックは、ボタンで解除できない。変わらないときは、同じ集合を返す。
 */
export const pruneSelectedBlockFilters = <T extends ReadonlySet<string>>(
  selected: T,
  availableBlocks: readonly string[],
): T | Set<string> => {
  if (selected.size === 0) return selected;
  const available = new Set(availableBlocks);
  const kept = [...selected].filter((block) => available.has(block));
  return kept.length === selected.size ? selected : new Set(kept);
};

export interface CurrentMaplessHallsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly hallDefinitions: HallDefinitionsStore;
}

export const selectCurrentMaplessHalls = (
  input: CurrentMaplessHallsSelectorInput,
): HallDefinitionsStore[string][string] => {
  if (!input.activeEventName || !input.activeEventDate) return [];
  return (
    recordEntry(input.hallDefinitions, input.activeEventName)?.[
      getMaplessKey(input.activeEventDate)
    ] ?? []
  );
};

export interface CandidateColumnItemsSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly executeModeItems: AppExecuteModeStore;
  readonly currentTabItems: readonly ShoppingItem[];
  readonly selectedBlockFilters: ReadonlySet<string>;
  readonly candidateNumberSortDirection: "asc" | "desc" | null;
  /** 候補列から隠す品目（ブロックの絞り込みと両方を満たす行だけを出す）。 */
  readonly hiddenItemIds?: ReadonlySet<string>;
}

const candidateDisplayCollator = new Intl.Collator("ja", {
  numeric: true,
  sensitivity: "base",
});

export const selectCandidateColumnItems = (
  input: CandidateColumnItemsSelectorInput,
): ShoppingItem[] => {
  if (!input.activeEventName) return [];
  const executeIds = new Set(
    recordEntry(input.executeModeItems, input.activeEventName)?.[
      input.activeEventDate
    ] ?? [],
  );
  const hidden = input.hiddenItemIds;
  let filtered = input.currentTabItems.filter(
    (item) => !executeIds.has(item.id) && !hidden?.has(item.id),
  );
  if (input.selectedBlockFilters.size > 0) {
    filtered = filtered.filter((item) =>
      input.selectedBlockFilters.has(item.block),
    );
  }
  if (input.candidateNumberSortDirection !== null) return filtered;

  return [...filtered].sort((first, second) => {
    const blockComparison = candidateDisplayCollator.compare(
      first.block,
      second.block,
    );
    return blockComparison !== 0
      ? blockComparison
      : candidateDisplayCollator.compare(first.number, second.number);
  });
};

export interface VisibleSearchMatchesSelectorInput {
  readonly searchMatches: readonly string[];
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly dayModes: AppListDayModeStore;
  readonly visibleItems: readonly ShoppingItem[];
  readonly executeColumnItems: readonly ShoppingItem[];
  readonly candidateColumnItems: readonly ShoppingItem[];
  /** 実行列の表示に渡しているその日のホール・マップ。表示の順を求めるのに使う。 */
  readonly placementContext?: ExecutionPlacementContext;
  /** 実行列の表示に渡しているその日のホール順。 */
  readonly hallOrder?: readonly string[];
  /** 編集モードの「スペース別」（実行列・候補列）。 */
  readonly spaceGroupingEnabled?: boolean;
  /** 実行モードの「スペース別」。 */
  readonly executeSpaceGroupingEnabled?: boolean;
  /**
   * 実行モードの「後回し」「遅参」の表示で、一覧に当てている訪問先の順（訪問先のキーの並び）。
   * あるとき、一覧は、この順に並べ、ホールの見出しを出さない。
   */
  readonly executeWalkVisitOrder?: readonly string[] | null;
}

/** 同じ見出しの品目を、最初に現れた位置へまとめる（一覧の「スペース別」の見出しと同じまとめ方）。 */
const gatherByHeading = (
  items: readonly ShoppingItem[],
  headingKey: (item: ShoppingItem) => string,
): ShoppingItem[] =>
  projectItemsToExecutionVisits(items, headingKey).flatMap(
    (visit) => visit.items,
  );

/**
 * 「次を検索」でたどる順。画面の並びどおりにする。
 * 実行モードは表示している一覧の上から下、編集モードは実行列の上から下 → 候補列の上から下。
 * 一致が1件以下のときは並べ直さない。
 */
export const selectVisibleSearchMatches = (
  input: VisibleSearchMatchesSelectorInput,
): string[] => {
  if (input.searchMatches.length === 0) return [];
  const mode = input.activeEventName
    ? recordEntry(input.dayModes, input.activeEventName)?.[
        input.activeEventDate
      ]
    : undefined;
  const visibleItemIds =
    mode === "execute"
      ? new Set(input.visibleItems.map((item) => item.id))
      : new Set(
          [...input.executeColumnItems, ...input.candidateColumnItems].map(
            (item) => item.id,
          ),
        );
  const matches = input.searchMatches.filter((id) => visibleItemIds.has(id));
  if (matches.length <= 1) return matches;

  // 一覧（ShoppingList）が行を組み立てるときと同じ関数・同じ組み合わせで、画面の順を求める。
  // 実行列：配置の順（flattenExecutionPlacementItems）に並べ、「スペース別」ならスペースの見出し、
  // そうでなければホールの見出し（groupItemsByHallOrder）でまとめる。
  // スペースの見出しの区切りは、配置の訪問キーと同じ（同じキーが別の訪問に分かれる場合だけ区別する）。
  const displayExecutionColumn = (
    items: readonly ShoppingItem[],
    spaceGrouping: boolean,
    walkVisitOrder?: readonly string[] | null,
  ) => {
    const context = input.placementContext ?? {};
    const placedByPlacement = flattenExecutionPlacementItems(
      items,
      context,
      input.hallOrder,
    );
    // 歩く順を当てているときは、一覧と同じく、配置の順へその順を当て、ホールの見出しは使わない。
    const walkOrdered = !!walkVisitOrder && walkVisitOrder.length > 0;
    const placed = walkOrdered
      ? applyVisitKeyOrder(
          placedByPlacement,
          walkVisitOrder,
          buildExecutionVisitProjectionKey,
        )
      : placedByPlacement;
    if (spaceGrouping)
      return gatherByHeading(placed, (item) =>
        buildExecutionPlacementVisitKey(item, context),
      );
    if (walkOrdered) return placed;
    return groupItemsByHallOrder(
      placed,
      context.mapData ?? null,
      [...(context.hallDefinitions ?? [])],
      [...(input.hallOrder ?? [])],
    ).flatMap((group) => group.items);
  };
  // 候補列：候補列の一覧の順。「スペース別」ならスペースの見出しでまとめる。
  const displayCandidateColumn = (items: readonly ShoppingItem[]) =>
    input.spaceGroupingEnabled
      ? gatherByHeading(items, (item) =>
          buildCandidatePlacementVisitKey(
            item,
            CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
          ),
        )
      : items;
  const displayedItems =
    mode === "execute"
      ? displayExecutionColumn(
          input.visibleItems,
          !!input.executeSpaceGroupingEnabled,
          input.executeWalkVisitOrder,
        )
      : [
          ...displayExecutionColumn(
            input.executeColumnItems,
            !!input.spaceGroupingEnabled,
          ),
          ...displayCandidateColumn(input.candidateColumnItems),
        ];
  const matchedIds = new Set(matches);
  const ordered = displayedItems.flatMap((item) =>
    matchedIds.delete(item.id) ? [item.id] : [],
  );
  // 表示の順に現れなかった一致は、元の順のまま後ろに置く（取りこぼさない）。
  return matchedIds.size === 0
    ? ordered
    : [...ordered, ...matches.filter((id) => matchedIds.has(id))];
};

export interface MovePlanStateSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly currentMode: ViewMode;
  readonly executeModeItems: AppExecuteModeStore;
  readonly items: readonly ShoppingItem[];
  readonly selectedItemIds: ReadonlySet<string>;
  /** 指定があれば、候補列の移動計画は絞り込みで表示されている候補だけを対象にする。 */
  readonly selectedBlockFilters?: ReadonlySet<string>;
  /** 候補列から隠している品目。候補列の移動計画の対象にしない。 */
  readonly hiddenItemIds?: ReadonlySet<string>;
}

export interface MovePlanStateSelection {
  readonly currentExecuteOrderedIds: readonly string[];
  readonly candidateSourceOrderedIds: string[];
  readonly candidateMovePlan: MovePlan;
  readonly executeMovePlan: MovePlan;
  readonly hasCandidateSelection: boolean;
  readonly hasExecuteSelection: boolean;
  readonly showMoveButtons: boolean;
}

export const selectMovePlanState = (
  input: MovePlanStateSelectorInput,
): MovePlanStateSelection => {
  const currentExecuteOrderedIds = input.activeEventName
    ? (recordEntry(input.executeModeItems, input.activeEventName)?.[
        input.activeEventDate
      ] ?? [])
    : [];
  const blockFilters = input.selectedBlockFilters;
  const hidden = input.hiddenItemIds;
  const candidateSourceOrderedIds = getCandidateSourceOrderedIds(
    blockFilters?.size || hidden?.size
      ? input.items.filter(
          (item) =>
            (!blockFilters?.size || blockFilters.has(item.block)) &&
            !hidden?.has(item.id),
        )
      : input.items,
    input.activeEventDate,
    currentExecuteOrderedIds,
  );
  const requestedIds = Array.from(input.selectedItemIds);
  const candidateMovePlan = buildMovePlan({
    requestedIds,
    sourceOrderedIds: candidateSourceOrderedIds,
    allItems: input.items,
    dayName: input.activeEventDate,
    expansionPolicy: "same-visit",
  });
  const executeMovePlan = buildMovePlan({
    requestedIds,
    sourceOrderedIds: currentExecuteOrderedIds,
    allItems: input.items,
    dayName: input.activeEventDate,
    expansionPolicy: "same-visit",
  });
  const hasCandidateSelection =
    input.currentMode === "edit" && candidateMovePlan.requested.length > 0;
  const hasExecuteSelection =
    input.currentMode === "edit" && executeMovePlan.requested.length > 0;

  return {
    currentExecuteOrderedIds,
    candidateSourceOrderedIds,
    candidateMovePlan,
    executeMovePlan,
    hasCandidateSelection,
    hasExecuteSelection,
    showMoveButtons:
      (hasCandidateSelection && !hasExecuteSelection) ||
      (hasExecuteSelection && !hasCandidateSelection),
  };
};
