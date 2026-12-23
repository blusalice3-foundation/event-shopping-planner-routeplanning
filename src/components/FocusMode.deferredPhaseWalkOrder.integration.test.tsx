import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FocusModeSessionState } from "../types/focus";
import type { ShoppingItem } from "../types/item";
import type { DayMapData } from "../types/map";
import { buildExecutionVisitProjectionKey } from "../utils/visitProjection";
import { minimalProps } from "./FocusMode.fixtures";

// 後回し・遅参のフェーズへ入る時点で、訪問先を、今いる訪問先から歩く距離が
// 短くなる順に並べる（設定が ON のとき）。OFF のときは、今までの順のまま。

vi.mock("./FocusModeMapCanvas", () => ({
  default: () => <div data-testid="focus-map-canvas-mock" />,
}));

import FocusMode from "./FocusMode";

const makeItem = (
  id: string,
  block: string,
  number: string,
  purchaseStatus: ShoppingItem["purchaseStatus"],
): ShoppingItem => ({
  id,
  eventDate: "2026-01-01",
  block,
  number,
  circle: `サークル${id}`,
  title: `頒布物${id}`,
  price: 500,
  quantity: 1,
  purchaseStatus,
  priorityLevel: "none",
  remarks: "",
  url: "",
});

// どのセルも歩ける地図（歩く距離は、縦と横の差の合計）。
// A-1 (2,2)  A-2 (2,6)  A-3 (2,10)
// B-1 (12,2)            B-2 (12,10)
const focusMap: DayMapData = {
  sheetName: "2026-01-01マップ",
  rows: 20,
  cols: 20,
  maxRow: 20,
  maxCol: 20,
  cells: [],
  mergedCells: [],
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 5,
      endCol: 12,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 6, value: 2 },
        { row: 2, col: 10, value: 3 },
      ],
    },
    {
      name: "B",
      startRow: 10,
      startCol: 1,
      endRow: 15,
      endCol: 12,
      numberCells: [
        { row: 12, col: 2, value: 1 },
        { row: 12, col: 10, value: 2 },
      ],
    },
  ],
};

function Harness({
  initialItems,
  resumeState = null,
  deferredPhaseWalkOrder,
  withMap = true,
  onItemsChange,
  onSessionStateChange,
}: {
  initialItems: ShoppingItem[];
  resumeState?: FocusModeSessionState | null;
  deferredPhaseWalkOrder?: boolean;
  withMap?: boolean;
  onItemsChange: (items: ShoppingItem[]) => void;
  onSessionStateChange: (state: FocusModeSessionState) => void;
}) {
  const [items, setItems] = React.useState(initialItems);
  const handleUpdateItem = React.useCallback((updated: ShoppingItem) => {
    setItems((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);
  React.useEffect(() => onItemsChange(items), [items, onItemsChange]);
  return (
    <FocusMode
      {...minimalProps({
        items,
        executeModeItemIds: initialItems.map((item) => item.id),
        onUpdateItem: handleUpdateItem,
        resumeState,
        onSessionStateChange,
      })}
      mapData={withMap ? { "2026-01-01マップ": focusMap } : {}}
      deferredPhaseWalkOrder={deferredPhaseWalkOrder}
    />
  );
}

const renderHarness = (
  initialItems: ShoppingItem[],
  options: {
    resumeState?: FocusModeSessionState | null;
    deferredPhaseWalkOrder?: boolean;
    withMap?: boolean;
  } = {},
) => {
  let latestItems = initialItems;
  const onSessionStateChange = vi.fn<(state: FocusModeSessionState) => void>();
  const view = render(
    <Harness
      initialItems={initialItems}
      {...options}
      onItemsChange={(items) => {
        latestItems = items;
      }}
      onSessionStateChange={onSessionStateChange}
    />,
  );
  return {
    view,
    getItems: () => latestItems,
    getSession: () => onSessionStateChange.mock.calls.at(-1)![0],
  };
};

const next = () =>
  fireEvent.click(screen.getByRole("button", { name: "次の訪問先へ移動" }));

const startPostponedPhase = async () => {
  fireEvent.change(screen.getByRole("combobox", { name: "phase" }), {
    target: { value: "postponed" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /最初から開始/ }));
};

const expectPostponedVisit = async (
  container: HTMLElement,
  itemId: string,
  progress: string,
) => {
  expect(await screen.findByText(`後回し: ${progress}`)).toBeInTheDocument();
  await waitFor(() =>
    expect(
      container.querySelector(`[data-item-id="${itemId}"]`),
    ).toBeInTheDocument(),
  );
};

// 実行リストの順：A-3 → B-2 → A-2（どれも後回し）→ A-1（未購入）。
const createItems = (): ShoppingItem[] => [
  makeItem("a3", "A", "03a", "Postpone"),
  makeItem("b2", "B", "02a", "Postpone"),
  makeItem("a2", "A", "02a", "Postpone"),
  makeItem("a1", "A", "01a", "None"),
];
const keyOf = (items: ShoppingItem[], id: string) =>
  buildExecutionVisitProjectionKey(items.find((item) => item.id === id)!);

describe("FocusMode: the order of the postponed phase by the way to walk", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("orders the visits from the visit the phase is entered at", async () => {
    const items = createItems();
    const { view, getSession } = renderHarness(items, {
      deferredPhaseWalkOrder: true,
    });

    // A-3 にいる。A-3 → A-2（4）→ B-2（14）は 18、今までの順の A-3 → B-2 → A-2 は 24。
    await startPostponedPhase();
    await expectPostponedVisit(view.container, "a3", "1/3");
    next();
    await expectPostponedVisit(view.container, "a2", "2/3");
    next();
    await expectPostponedVisit(view.container, "b2", "3/3");

    await waitFor(() =>
      expect(getSession().phaseVisitOrder?.postponed).toEqual([
        keyOf(items, "a3"),
        keyOf(items, "a2"),
        keyOf(items, "b2"),
      ]),
    );
  });

  it("orders the visits when the normal phase ends, from its last visit", async () => {
    // 実行リストの順：A-3（後回し）→ B-1（後回し）→ B-2（未購入）。
    const items = [
      makeItem("a3", "A", "03a", "Postpone"),
      makeItem("b1", "B", "01a", "Postpone"),
      makeItem("b2", "B", "02a", "None"),
    ];
    const { view, getItems, getSession } = renderHarness(items, {
      deferredPhaseWalkOrder: true,
    });

    next();
    next();
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-item-id="b2"]'),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "全購入" }));
    await waitFor(() =>
      expect(getItems().find((item) => item.id === "b2")?.purchaseStatus).toBe(
        "Purchased",
      ),
    );
    next();

    // B-2 から：B-1（8）→ A-3（18）は 26、今までの順の A-3（10）→ B-1（18）は 28。
    await expectPostponedVisit(view.container, "b1", "1/2");
    next();
    await expectPostponedVisit(view.container, "a3", "2/2");
    expect(getSession().phaseVisitOrder?.postponed).toEqual([
      keyOf(items, "b1"),
      keyOf(items, "a3"),
    ]);
  });

  it("orders the visits when the phase is entered from the late phase", async () => {
    // 実行リストの順：A-3 → B-2 → A-2（どれも後回し）→ B-1（遅参）→ A-1（未購入）。
    const items = [
      makeItem("a3", "A", "03a", "Postpone"),
      makeItem("b2", "B", "02a", "Postpone"),
      makeItem("a2", "A", "02a", "Postpone"),
      makeItem("b1", "B", "01a", "Late"),
      makeItem("a1", "A", "01a", "None"),
    ];
    const { view, getSession } = renderHarness(items, {
      deferredPhaseWalkOrder: true,
    });

    // 通常 → 遅参（最初から開始）：B-1 にいる。
    fireEvent.change(screen.getByRole("combobox", { name: "phase" }), {
      target: { value: "late" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /最初から開始/ }),
    );
    expect(await screen.findByText("遅参: 1/1")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-item-id="b1"]'),
      ).toBeInTheDocument(),
    );
    // 後回しのフェーズには、まだ入っていない（順は、決めていない）。
    expect(getSession().phaseVisitOrder?.postponed).toBeUndefined();

    // 遅参 → 後回し（最初から開始）。B-1 から：B-2（8）→ A-3（10）→ A-2（4）は 22、
    // 今までの順の A-3（18）→ B-2（10）→ A-2（14）は 42。
    await startPostponedPhase();
    await expectPostponedVisit(view.container, "b2", "1/3");
    next();
    await expectPostponedVisit(view.container, "a3", "2/3");
    next();
    await expectPostponedVisit(view.container, "a2", "3/3");

    await waitFor(() =>
      expect(getSession().phaseVisitOrder?.postponed).toEqual([
        keyOf(items, "b2"),
        keyOf(items, "a3"),
        keyOf(items, "a2"),
      ]),
    );
  });

  it("keeps the order when the focus mode is left and opened again", async () => {
    const items = createItems();
    const first = renderHarness(items, { deferredPhaseWalkOrder: true });
    await startPostponedPhase();
    next();
    await expectPostponedVisit(first.view.container, "a2", "2/3");
    await waitFor(() =>
      expect(first.getSession()).toMatchObject({
        phase: "postponed",
        phaseIndex: 1,
      }),
    );
    const savedSession = first.getSession();
    first.view.unmount();

    const second = renderHarness(first.getItems(), {
      deferredPhaseWalkOrder: true,
      resumeState: savedSession,
    });

    await expectPostponedVisit(second.view.container, "a2", "2/3");
    next();
    await expectPostponedVisit(second.view.container, "b2", "3/3");
  });

  it("keeps the order of the list when the setting is off", async () => {
    const { view, getSession } = renderHarness(createItems(), {
      deferredPhaseWalkOrder: false,
    });

    await startPostponedPhase();
    await expectPostponedVisit(view.container, "a3", "1/3");
    next();
    await expectPostponedVisit(view.container, "b2", "2/3");
    next();
    await expectPostponedVisit(view.container, "a2", "3/3");
    expect(getSession().phaseVisitOrder).toBeUndefined();
    expect("phaseVisitOrder" in getSession()).toBe(false);
  });

  it("keeps the order of the list when the day has no map", async () => {
    const { view, getSession } = renderHarness(createItems(), {
      deferredPhaseWalkOrder: true,
      withMap: false,
    });

    await startPostponedPhase();
    await expectPostponedVisit(view.container, "a3", "1/3");
    next();
    await expectPostponedVisit(view.container, "b2", "2/3");
    expect(getSession().phaseVisitOrder).toBeUndefined();
  });
});
