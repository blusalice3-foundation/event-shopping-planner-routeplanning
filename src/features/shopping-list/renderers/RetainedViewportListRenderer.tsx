import { observeViewportAnchors } from "../../space-navigation/domain/navigationAnchors";
import React, { useEffect, useLayoutEffect, useRef } from "react";

import { recordShoppingRender } from "../../../utils/shoppingPerformance";
import type { ShoppingListGroupRow } from "../model/buildListRows";
import {
  findListScrollContainer,
  resolveListViewportBounds,
  scrollListContainerByScreenDistance,
} from "../scroll/listScrollContainer";
import {
  ViewportRowStateContext,
  type CardExpansion,
} from "./ViewportRowState";
import type {
  FullListRendererProps,
  FullListRenderedItemRow,
} from "./FullListRenderer";
import { getShoppingListRowAccessibilityAttributes } from "./rowAccessibility";
import type { ShoppingListItemRow } from "../model/buildListRows";
import {
  ViewportContent,
  focusPendingViewportContent,
  findViewportRow,
} from "./ViewportContent";

// 表示倍率を変えた後、列の入れ物の中で、覚えた行の位置を合わせ直すフレーム数の上限と、
// 「落ち着いた」と見なす連続フレーム数。
const ZOOM_ANCHOR_SETTLE_FRAMES = 30;
const ZOOM_ANCHOR_STABLE_FRAMES = 5;

type Props = FullListRendererProps & {
  readonly layoutMode?: "pc" | "smartphone";
  readonly defer?: boolean;
  readonly engine?: "full" | "virtual";
  readonly pinnedRowKeys?: ReadonlySet<string>;
  readonly zoomPercent?: number | null;
  readonly renderDependencies?: readonly unknown[];
  /** Internal strategy, fixed at the first render for the renderer lifetime. */
  readonly groupSlotMode?: "current-model";
  readonly getGroupVisitId?: (groupKey: string) => string | undefined;
  readonly getGroupVersion?: (groupKey: string) => unknown;
  readonly getVisitId?: (
    item: ShoppingListItemRow["item"],
  ) => string | undefined;
};

type GroupContentProps = {
  row: ShoppingListGroupRow;
  items: readonly FullListRenderedItemRow[];
  index: number;
  render: NonNullable<Props["renderGroup"]>;
  dependencies?: readonly unknown[];
  version?: unknown;
  retained: readonly boolean[];
};
const sameGroupContent = (
  before: GroupContentProps,
  after: GroupContentProps,
) =>
  !!before.dependencies &&
  !!after.dependencies &&
  before.version === after.version &&
  before.retained.length === after.retained.length &&
  before.retained.every((value, index) => value === after.retained[index]) &&
  before.index === after.index &&
  before.dependencies.length === after.dependencies.length &&
  before.dependencies.every(
    (value, index) => value === after.dependencies![index],
  ) &&
  before.row.rowKey === after.row.rowKey &&
  before.row.label === after.row.label &&
  before.row.accessibleName === after.row.accessibleName &&
  before.row.collapsed === after.row.collapsed &&
  before.row.itemCount === after.row.itemCount &&
  before.items.length === after.items.length &&
  before.items.every((item, index) => {
    const next = after.items[index];
    return (
      item.index === next.index &&
      item.row.item === next.row.item &&
      item.row.column === next.row.column &&
      item.row.positionInSet === next.row.positionInSet &&
      item.row.setSize === next.row.setSize &&
      item.row.flags.selected === next.row.flags.selected &&
      item.row.flags.highlighted === next.row.flags.highlighted &&
      item.row.flags.duplicateCircle === next.row.flags.duplicateCircle
    );
  });
const GroupContent = React.memo(
  ({ row, items, index, render }: GroupContentProps) => {
    recordShoppingRender("execution-space");
    return (
      <div {...getShoppingListRowAccessibilityAttributes(row)}>
        {render(row, items, index)}
      </div>
    );
  },
  sameGroupContent,
);
const itemPlaceholder = (
  row: ShoppingListItemRow,
  layoutMode: "pc" | "smartphone",
  getVisitId: Props["getVisitId"],
  label?: React.ReactElement,
): React.ReactElement => (
  <div
    {...getShoppingListRowAccessibilityAttributes(row)}
    data-space-navigation-visit-id={getVisitId?.(row.item)}
    data-space-navigation-anchor="item"
    tabIndex={0}
    data-viewport-focus-sentinel
    onFocus={(event) => focusPendingViewportContent(event.currentTarget)}
    className={
      layoutMode === "pc"
        ? "esp-viewport-placeholder esp-viewport-placeholder-pc"
        : "esp-viewport-placeholder esp-viewport-placeholder-phone"
    }
  >
    {label ?? (
      <span className="esp-viewport-placeholder-label">
        {[
          row.accessibleName,
          row.item.remarks,
          row.item.price ?? "価格未定",
          row.item.quantity,
        ].join(" ")}
      </span>
    )}
  </div>
);

type PlaceholderLabel = {
  readonly rowKey: string;
  readonly text: string;
  readonly accessibleName: string;
  readonly remarks: ShoppingListItemRow["item"]["remarks"];
  readonly price: number | string;
  readonly quantity: number;
  readonly element: React.ReactElement;
};
type PlaceholderStaticParts = {
  readonly headingName: string;
  readonly headingVisitId: string | undefined;
  readonly heading: React.ReactElement;
  readonly labels: readonly PlaceholderLabel[];
};
const placeholderHeading = (name: string, visitId: string | undefined) => (
  <div
    className="esp-viewport-placeholder-heading"
    data-space-navigation-visit-id={visitId}
    data-space-navigation-anchor="heading"
    tabIndex={0}
    data-viewport-focus-sentinel
    onFocus={(event) => focusPendingViewportContent(event.currentTarget)}
  >
    <span className="esp-viewport-placeholder-label">{name}</span>
  </div>
);
const groupPlaceholder = (
  row: ShoppingListGroupRow,
  items: readonly FullListRenderedItemRow[],
  layoutMode: "pc" | "smartphone",
  visitIds: readonly (string | undefined)[],
  getVisitId: Props["getVisitId"],
  staticParts?: PlaceholderStaticParts,
): React.ReactElement => (
  <div {...getShoppingListRowAccessibilityAttributes(row)}>
    {staticParts?.heading ??
      placeholderHeading(row.accessibleName, visitIds[0])}
    <div role="list" aria-label={row.label + "の項目"}>
      {items.map(({ row: itemRow }, index) => (
        <React.Fragment key={itemRow.rowKey}>
          {itemPlaceholder(
            itemRow,
            layoutMode,
            getVisitId,
            staticParts?.labels[index].element,
          )}
        </React.Fragment>
      ))}
    </div>
  </div>
);

type GroupViewportProps = GroupContentProps & {
  layoutMode: "pc" | "smartphone";
  defer?: boolean;
  retained: readonly boolean[];
  visitIds: readonly (string | undefined)[];
  getVisitId: Props["getVisitId"];
  layoutKey: string;
  estimatedHeight: number;
};
const GroupViewport = React.memo(
  ({
    row,
    items,
    index,
    render,
    dependencies,
    version,
    layoutMode,
    defer,
    retained,
    visitIds,
    getVisitId,
    layoutKey,
    estimatedHeight,
  }: GroupViewportProps) => {
    recordShoppingRender("execution-viewport");
    return (
      <ViewportContent
        rowKey={row.rowKey}
        layoutKey={layoutKey}
        estimatedHeight={estimatedHeight}
        retain={retained.some(Boolean)}
        defer={defer}
        placeholder={groupPlaceholder(
          row,
          items,
          layoutMode,
          visitIds,
          getVisitId,
        )}
        render={() => (
          <GroupContent
            row={row}
            items={items}
            index={index}
            render={render}
            dependencies={dependencies}
            version={version}
            retained={retained}
          />
        )}
      />
    );
  },
  (before, after) =>
    sameGroupContent(before, after) &&
    before.layoutMode === after.layoutMode &&
    before.defer === after.defer &&
    before.layoutKey === after.layoutKey &&
    before.estimatedHeight === after.estimatedHeight &&
    before.visitIds.every((value, index) => value === after.visitIds[index]),
);
type GroupBodyModel = ReadonlyMap<string, GroupContentProps>;
const CurrentGroupBodyContext = React.createContext<GroupBodyModel>(new Map());
const CurrentGroupBody = ({ rowKey }: { rowKey: string }) => {
  const body = React.useContext(CurrentGroupBodyContext).get(rowKey);
  return body ? <GroupContent {...body} /> : null;
};
const CurrentGroupPlaceholder = ({
  context,
}: {
  context: React.Context<React.ReactNode>;
}) => <>{React.useContext(context)}</>;

type GroupGateProps = {
  rowKey: string;
  layoutKey: string;
  estimatedHeight: number;
  defer: boolean | undefined;
  retain: boolean;
  context: React.Context<React.ReactNode>;
};
const CurrentGroupGate = ({ context, ...gate }: GroupGateProps) => {
  recordShoppingRender("execution-viewport");
  return (
    <ViewportContent
      {...gate}
      placeholder={<CurrentGroupPlaceholder context={context} />}
      render={() => <CurrentGroupBody rowKey={gate.rowKey} />}
    />
  );
};
type GroupSlot = {
  readonly metadata: readonly unknown[];
  readonly placeholder: React.ReactElement;
  readonly staticParts: PlaceholderStaticParts;
  readonly context: React.Context<React.ReactNode>;
  readonly config: GroupGateProps;
  readonly gate: React.ReactElement;
};
const currentPlaceholderStaticParts = (
  previous: PlaceholderStaticParts | undefined,
  props: GroupViewportProps,
): PlaceholderStaticParts => {
  const headingName = props.row.accessibleName;
  const headingVisitId = props.visitIds[0];
  const heading =
    previous?.headingName === headingName &&
    previous.headingVisitId === headingVisitId
      ? previous.heading
      : placeholderHeading(headingName, headingVisitId);
  const sameOrder =
    previous !== undefined &&
    previous.labels.length === props.items.length &&
    props.items.every(
      ({ row }, index) => previous.labels[index].rowKey === row.rowKey,
    );
  // Copy only changed static parts; a reordered membership takes the linear rebuild path.
  let changedLabels: PlaceholderLabel[] | undefined = sameOrder
    ? undefined
    : [];
  props.items.forEach(({ row }, index) => {
    const price = row.item.price ?? "価格未定";
    const cached = sameOrder ? previous!.labels[index] : undefined;
    if (
      cached &&
      Object.is(cached.accessibleName, row.accessibleName) &&
      Object.is(cached.remarks, row.item.remarks) &&
      Object.is(cached.price, price) &&
      Object.is(cached.quantity, row.item.quantity)
    ) {
      changedLabels?.push(cached);
      return;
    }
    const text = [
      row.accessibleName,
      row.item.remarks,
      price,
      row.item.quantity,
    ].join(" ");
    changedLabels ??= previous!.labels.slice(0, index);
    changedLabels.push({
      rowKey: row.rowKey,
      text,
      accessibleName: row.accessibleName,
      remarks: row.item.remarks,
      price,
      quantity: row.item.quantity,
      element:
        cached?.text === text ? (
          cached.element
        ) : (
          <span className="esp-viewport-placeholder-label">{text}</span>
        ),
    });
  });
  const labels = changedLabels ?? previous!.labels;
  return previous && previous.heading === heading && previous.labels === labels
    ? previous
    : { headingName, headingVisitId, heading, labels };
};
const sameGroupMetadata = (
  metadata: readonly unknown[],
  props: GroupViewportProps,
): boolean => {
  if (
    metadata.length !== 5 + props.items.length * 8 ||
    !Object.is(metadata[0], props.layoutMode) ||
    !Object.is(metadata[1], props.row.rowKey) ||
    !Object.is(metadata[2], props.row.label) ||
    !Object.is(metadata[3], props.row.accessibleName) ||
    !Object.is(metadata[4], props.visitIds[0])
  )
    return false;
  for (let index = 0; index < props.items.length; index++) {
    const { row } = props.items[index];
    const offset = 5 + index * 8;
    if (
      !Object.is(metadata[offset], row.rowKey) ||
      !Object.is(metadata[offset + 1], row.accessibleName) ||
      !Object.is(metadata[offset + 2], row.positionInSet) ||
      !Object.is(metadata[offset + 3], row.setSize) ||
      !Object.is(metadata[offset + 4], row.item.remarks) ||
      !Object.is(metadata[offset + 5], row.item.price ?? "価格未定") ||
      !Object.is(metadata[offset + 6], row.item.quantity) ||
      !Object.is(metadata[offset + 7], props.visitIds[index + 1])
    )
      return false;
  }
  return true;
};
const currentGroupSlot = (
  previous: GroupSlot | undefined,
  props: GroupViewportProps,
): GroupSlot => {
  const sameMetadata =
    previous !== undefined && sameGroupMetadata(previous.metadata, props);
  const metadata: readonly unknown[] = sameMetadata
    ? previous.metadata
    : [
        props.layoutMode,
        props.row.rowKey,
        props.row.label,
        props.row.accessibleName,
        props.visitIds[0],
        ...props.items.flatMap(({ row }, index) => [
          row.rowKey,
          row.accessibleName,
          row.positionInSet,
          row.setSize,
          row.item.remarks,
          row.item.price ?? "価格未定",
          row.item.quantity,
          props.visitIds[index + 1],
        ]),
      ];
  const context =
    previous?.context ?? React.createContext<React.ReactNode>(null);
  const config: GroupGateProps = {
    rowKey: props.row.rowKey,
    layoutKey: props.layoutKey,
    estimatedHeight: props.estimatedHeight,
    defer: props.defer,
    retain: props.retained.some(Boolean),
    context,
  };
  const sameGate =
    previous !== undefined &&
    previous.config.rowKey === config.rowKey &&
    previous.config.layoutKey === config.layoutKey &&
    previous.config.estimatedHeight === config.estimatedHeight &&
    previous.config.defer === config.defer &&
    previous.config.retain === config.retain;
  const staticParts = sameMetadata
    ? previous.staticParts
    : currentPlaceholderStaticParts(previous?.staticParts, props);
  return {
    metadata: sameMetadata ? previous.metadata : metadata,
    staticParts,
    placeholder: sameMetadata
      ? previous.placeholder
      : groupPlaceholder(
          props.row,
          props.items,
          props.layoutMode,
          props.visitIds,
          props.getVisitId,
          staticParts,
        ),
    context,
    config: sameGate ? previous.config : config,
    gate: sameGate ? previous.gate : <CurrentGroupGate {...config} />,
  };
};

/**
 * Keep controls near the viewport and retain rows for active focus, dialogs and drag.
 * Every pending row has a normal-flow accessible/navigation placeholder.
 */
export const RetainedViewportListRenderer = (
  props: Props,
): React.ReactElement => {
  const layoutMode = props.layoutMode ?? "pc";
  const renderGroup = props.renderGroup;
  const layoutKey = JSON.stringify([
    layoutMode,
    props.model.itemRows[0]?.column,
    props.zoomPercent,
    props.selectionReason,
  ]);
  const estimatedItemHeight = layoutMode === "pc" ? 220 : 136;
  const rowStates = useRef(new Map<string, CardExpansion>());
  // containerOffset は、列の入れ物の上端から行の上端までの、画面の上での距離（入れ物があるときだけ）。
  const anchorRef = useRef<{
    key: string;
    top: number;
    containerOffset?: number;
  }>();
  const listRoot = useRef<HTMLDivElement | null>(null);
  const previousZoom = useRef(props.zoomPercent);
  useEffect(() => {
    let frame: number | null = null;
    const capture = () => {
      frame = null;
      const rows = anchors.candidates();
      // 編集モードでは、列の入れ物の見えている範囲の中で、先頭の行を覚える。
      const viewport = resolveListViewportBounds(listRoot.current, {
        top: Math.max(
          0,
          document.querySelector("header")?.getBoundingClientRect().bottom ?? 0,
        ),
        bottom: window.innerHeight,
      });
      let first: { key: string; top: number } | undefined;
      for (const row of rows) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
          if (!first || rect.top < first.top)
            first = { key: row.dataset.rowKey!, top: rect.top };
        }
      }
      if (!first) return;
      const containerTop = findListScrollContainer(
        listRoot.current,
      )?.getBoundingClientRect().top;
      anchorRef.current =
        containerTop === undefined
          ? first
          : { ...first, containerOffset: first.top - containerTop };
    };
    const scroll = () => {
      frame ??= requestAnimationFrame(capture);
    };
    const root = listRoot.current;
    if (!root) return;
    const anchors = observeViewportAnchors(
      root,
      "[data-row-key][aria-posinset]",
      scroll,
      ["data-row-key", "aria-posinset"],
    );
    capture();
    window.addEventListener("scroll", scroll, { passive: true });
    // 列の入れ物の scroll は window へ届かないので、入れ物でも聞く。
    const scrollContainer = findListScrollContainer(root);
    scrollContainer?.addEventListener("scroll", scroll, { passive: true });
    return () => {
      anchors.dispose();
      window.removeEventListener("scroll", scroll);
      scrollContainer?.removeEventListener("scroll", scroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);
  useLayoutEffect(() => {
    if (previousZoom.current === props.zoomPercent) return;
    previousZoom.current = props.zoomPercent;
    const anchor = anchorRef.current;
    if (!anchor) return;
    const scrollContainer = findListScrollContainer(listRoot.current);
    if (!scrollContainer || anchor.containerOffset === undefined) {
      const row = findViewportRow(listRoot.current, anchor.key);
      if (!row) return;
      const distance = row.getBoundingClientRect().top - anchor.top;
      window.scrollBy({ top: distance, behavior: "instant" });
      return;
    }
    // 編集モード（列の入れ物）：覚えた行を、入れ物の上端から同じ距離へ戻す。倍率を変えると、
    // 見出しの高さが変わって入れ物の上端が動き、行は一度仮の高さへ戻ってから描き直される。
    // 描き直しが落ち着くまでの数フレームのあいだ、位置を合わせ直す。
    const containerOffset = anchor.containerOffset;
    const restore = () => {
      const row = findViewportRow(listRoot.current, anchor.key);
      if (!row) return 0;
      const distance =
        row.getBoundingClientRect().top -
        (scrollContainer.getBoundingClientRect().top + containerOffset);
      if (Math.abs(distance) >= 1)
        scrollListContainerByScreenDistance(scrollContainer, distance);
      return distance;
    };
    restore();
    let remaining = ZOOM_ANCHOR_SETTLE_FRAMES;
    let stable = 0;
    let frame = requestAnimationFrame(function settle() {
      stable = Math.abs(restore()) < 1 ? stable + 1 : 0;
      remaining--;
      if (remaining > 0 && stable < ZOOM_ANCHOR_STABLE_FRAMES)
        frame = requestAnimationFrame(settle);
    });
    return () => cancelAnimationFrame(frame);
  }, [props.zoomPercent]);
  useEffect(() => {
    const ids = new Set(props.model.itemRows.map((row) => row.itemId));
    for (const id of rowStates.current.keys())
      if (!ids.has(id)) rowStates.current.delete(id);
  }, [props.model]);
  // Only immutable metadata/JSX is cached. Current body callbacks stay in Context.
  const currentModel = useRef(props.groupSlotMode === "current-model").current;
  const committedSlots = useRef<ReadonlyMap<string, GroupSlot>>();
  const nextSlots = currentModel ? new Map<string, GroupSlot>() : undefined;
  const currentBodies = currentModel
    ? new Map<string, GroupContentProps>()
    : undefined;
  // Adopt the fresh render-local Map after every commit. Reusing a Map during
  // render could publish slots from an abandoned render; generic is a no-op.
  useLayoutEffect(() => {
    if (nextSlots) committedSlots.current = nextSlots;
  });
  const rendered: React.ReactElement[] = [];
  for (let index = 0; index < props.model.rows.length; index += 1) {
    const row = props.model.rows[index];
    if (row.kind === "group" && renderGroup) {
      const itemRows: FullListRenderedItemRow[] = [];
      // The active outer gate already owns visibility for a complete single-item visit.
      const deferItems =
        currentModel && row.itemCount === 1 ? false : props.defer;
      let cursor = index + 1;
      while (cursor < props.model.rows.length) {
        const itemRow = props.model.rows[cursor];
        if (itemRow.kind !== "item" || itemRow.groupKey !== row.groupKey) break;
        const itemIndex = cursor;
        itemRows.push({
          row: itemRow,
          index: itemIndex,
          render: (content) => (
            <ViewportContent
              key={itemRow.rowKey}
              rowKey={itemRow.rowKey}
              layoutKey={layoutKey}
              estimatedHeight={estimatedItemHeight}
              retain={props.pinnedRowKeys?.has(itemRow.rowKey)}
              defer={deferItems}
              placeholder={itemPlaceholder(
                itemRow,
                layoutMode,
                props.getVisitId,
              )}
              render={() => (
                <div {...getShoppingListRowAccessibilityAttributes(itemRow)}>
                  {content}
                </div>
              )}
            />
          ),
        });
        cursor += 1;
      }
      const groupIndex = index;
      const groupProps: GroupViewportProps = {
        row,
        items: itemRows,
        index: groupIndex,
        render: renderGroup,
        dependencies: props.renderDependencies,
        version: props.getGroupVersion?.(row.groupKey),
        layoutMode,
        defer: props.defer,
        retained: [
          !!props.pinnedRowKeys?.has(row.rowKey),
          ...itemRows.map(
            ({ row: child }) => !!props.pinnedRowKeys?.has(child.rowKey),
          ),
        ],
        visitIds: [
          props.getGroupVisitId?.(row.groupKey) ??
            (itemRows[0] && props.getVisitId?.(itemRows[0].row.item)),
          ...itemRows.map(({ row: child }) => props.getVisitId?.(child.item)),
        ],
        getVisitId: props.getVisitId,
        layoutKey,
        estimatedHeight: row.collapsed
          ? 44
          : 44 + estimatedItemHeight * itemRows.length,
      };
      if (nextSlots && currentBodies) {
        const slot = currentGroupSlot(
          committedSlots.current?.get(row.rowKey),
          groupProps,
        );
        nextSlots.set(row.rowKey, slot);
        currentBodies.set(row.rowKey, {
          row,
          items: itemRows,
          index: groupIndex,
          render: renderGroup,
          dependencies: groupProps.dependencies,
          version: groupProps.version,
          retained: groupProps.retained,
        });
        rendered.push(
          <slot.context.Provider key={row.rowKey} value={slot.placeholder}>
            {slot.gate}
          </slot.context.Provider>,
        );
      } else {
        rendered.push(<GroupViewport key={row.rowKey} {...groupProps} />);
      }
      index = cursor - 1;
    } else if (row.kind === "item" && props.renderRow) {
      const itemIndex = index;
      rendered.push(
        <ViewportContent
          key={row.rowKey}
          rowKey={row.rowKey}
          layoutKey={layoutKey}
          estimatedHeight={estimatedItemHeight}
          retain={props.pinnedRowKeys?.has(row.rowKey)}
          defer={props.defer}
          placeholder={itemPlaceholder(row, layoutMode, props.getVisitId)}
          render={() => (
            <div {...getShoppingListRowAccessibilityAttributes(row)}>
              {props.renderRow?.(row, itemIndex)}
            </div>
          )}
        />,
      );
    }
  }
  const list = (
    <ViewportRowStateContext.Provider value={rowStates.current}>
      <div
        {...props.rootProps}
        ref={(node) => {
          listRoot.current = node;
          if (typeof props.rootRef === "function") props.rootRef(node);
          else if (props.rootRef)
            (
              props.rootRef as React.MutableRefObject<HTMLDivElement | null>
            ).current = node;
        }}
        role="list"
        aria-label={props.accessibleLabel}
        data-list-renderer={props.engine ?? "virtual"}
        data-list-renderer-strategy="retained-viewport"
        data-list-renderer-reason={props.selectionReason}
        data-list-row-count={props.model.rows.length}
        data-list-row-keys-stable={
          props.model.hasStableRowKeys ? "true" : "false"
        }
        data-list-controller="shared"
        data-list-focused-row-key={props.focusedRowKey ?? undefined}
      >
        {props.beforeContent}
        {rendered}
        {props.afterContent}
      </div>
    </ViewportRowStateContext.Provider>
  );
  return currentBodies ? (
    <CurrentGroupBodyContext.Provider value={currentBodies}>
      {list}
    </CurrentGroupBodyContext.Provider>
  ) : (
    list
  );
};
