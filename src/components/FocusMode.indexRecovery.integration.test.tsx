import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import FocusMode from "./FocusMode";
import {
  incompleteSessionFixture,
  minimalProps,
  singleVisitNoneItemFixture,
} from "./FocusMode.fixtures";
import type { FocusModeSessionState, FocusPhase } from "../types/focus";
import type { ShoppingItem } from "../types/item";

const cases = [
  ["normal", "None", "通常"],
  ["postponed", "Postpone", "後回し"],
  ["late", "Late", "遅参"],
] as const;

const next = () =>
  fireEvent.click(screen.getByRole("button", { name: "次の訪問先へ移動" }));
const previous = () =>
  fireEvent.click(screen.getByRole("button", { name: "前の訪問先へ移動" }));

const createItems = (status: ShoppingItem["purchaseStatus"]) =>
  [1, 2, 3, 4].map((number) => ({
    ...singleVisitNoneItemFixture.items[0],
    id: `visit-${number}`,
    number: `0${number}a`,
    title: `訪問${number}`,
    purchaseStatus: number === 4 ? ("None" as const) : status,
  }));

async function enterPhase(phase: FocusPhase) {
  if (phase === "normal") return;
  fireEvent.change(screen.getByRole("combobox", { name: "phase" }), {
    target: { value: phase },
  });
  fireEvent.click(await screen.findByRole("button", { name: /最初から開始/ }));
}

const createPostponedItems = (): ShoppingItem[] => [
  {
    ...singleVisitNoneItemFixture.items[0],
    id: "normal",
    number: "01a",
    title: "通常の訪問",
    purchaseStatus: "None",
  },
  ...[1, 2, 3, 4, 5].map((number) => ({
    ...singleVisitNoneItemFixture.items[0],
    id: `postponed-${number}`,
    number: `1${number}a`,
    title: `後回し${number}`,
    purchaseStatus: "Postpone" as const,
  })),
];

function StatefulResumeHarness({
  initialItems,
  resumeState,
  onItemsChange,
  onSessionStateChange,
}: {
  initialItems: ShoppingItem[];
  resumeState: FocusModeSessionState | null;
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
    />
  );
}

const renderResumeHarness = (
  initialItems: ShoppingItem[],
  resumeState: FocusModeSessionState | null = null,
) => {
  let latestItems = initialItems;
  const onSessionStateChange = vi.fn<(state: FocusModeSessionState) => void>();
  const view = render(
    <StatefulResumeHarness
      initialItems={initialItems}
      resumeState={resumeState}
      onItemsChange={(items) => {
        latestItems = items;
      }}
      onSessionStateChange={onSessionStateChange}
    />,
  );
  return {
    view,
    onSessionStateChange,
    getItems: () => latestItems,
    getSession: () => onSessionStateChange.mock.calls.at(-1)![0],
  };
};

const expectPostponedVisit = async (
  container: HTMLElement,
  itemId: string,
  progress: string,
) => {
  expect(await screen.findByText(`後回し: ${progress}`)).toBeInTheDocument();
  expect(
    container.querySelector(`[data-item-id="${itemId}"]`),
  ).toBeInTheDocument();
};

const purchaseCurrentVisit = async (
  getItems: () => ShoppingItem[],
  itemId: string,
) => {
  fireEvent.click(screen.getByRole("button", { name: "全購入" }));
  await waitFor(() =>
    expect(getItems().find((item) => item.id === itemId)?.purchaseStatus).toBe(
      "Purchased",
    ),
  );
};

describe("FocusMode postponed phase resume position by visit key", () => {
  it("後回しフェーズの3件目で離れて戻り、離脱時のポインタ位置を選ぶと3件目から再開する", async () => {
    const first = renderResumeHarness(createPostponedItems());
    await enterPhase("postponed");
    await expectPostponedVisit(first.view.container, "postponed-1", "1/5");
    await purchaseCurrentVisit(first.getItems, "postponed-1");
    next();
    await expectPostponedVisit(first.view.container, "postponed-2", "2/5");
    await purchaseCurrentVisit(first.getItems, "postponed-2");
    next();
    await expectPostponedVisit(first.view.container, "postponed-3", "3/5");
    await waitFor(() =>
      expect(first.getSession()).toMatchObject({
        phase: "postponed",
        phaseIndex: 2,
      }),
    );
    const savedSession = first.getSession();
    const savedItems = first.getItems();
    first.view.unmount();

    const second = renderResumeHarness(savedItems, savedSession);
    await screen.findByText("集中モードを再開しますか？");
    fireEvent.click(
      screen.getByRole("button", { name: /離脱時のポインタ位置/ }),
    );

    await expectPostponedVisit(second.view.container, "postponed-3", "1/3");
  });

  it("再開の選択が出ない場合も、離れた訪問先から再開する", async () => {
    const first = renderResumeHarness(createPostponedItems());
    await enterPhase("postponed");
    next();
    next();
    await expectPostponedVisit(first.view.container, "postponed-3", "3/5");
    await waitFor(() =>
      expect(first.getSession()).toMatchObject({
        phase: "postponed",
        phaseIndex: 2,
        lastPurchaseChangeAt: null,
      }),
    );
    const savedSession = first.getSession();
    first.view.unmount();

    // 集中モードの外（実行モードなど）で、手前の2件を購入済にした状態。
    const changedOutside = first
      .getItems()
      .map((item) =>
        item.id === "postponed-1" || item.id === "postponed-2"
          ? { ...item, purchaseStatus: "Purchased" as const }
          : item,
      );
    const second = renderResumeHarness(changedOutside, savedSession);

    await expectPostponedVisit(second.view.container, "postponed-3", "1/3");
    expect(screen.queryByText("集中モードを再開しますか？")).toBeNull();
  });

  it("後回し → 通常 → 後回しと戻ったとき、途中から再開で離れた訪問先へ戻る", async () => {
    const view = renderResumeHarness(createPostponedItems());
    await enterPhase("postponed");
    await purchaseCurrentVisit(view.getItems, "postponed-1");
    next();
    await purchaseCurrentVisit(view.getItems, "postponed-2");
    next();
    next();
    await expectPostponedVisit(view.view.container, "postponed-4", "4/5");

    fireEvent.change(screen.getByRole("combobox", { name: "phase" }), {
      target: { value: "normal" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /最初から開始/ }),
    );
    expect(await screen.findByText("通常: 1/6")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "phase" }), {
      target: { value: "postponed" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /途中から再開/ }),
    );

    await expectPostponedVisit(view.view.container, "postponed-4", "2/3");
  });
});

describe("FocusMode visit removal position recovery", () => {
  it.each(cases)(
    "keeps %s display, navigation and resumed position aligned after removing its last visit",
    async (phase, status, label) => {
      let items = createItems(status);
      const onSessionStateChange =
        vi.fn<(state: FocusModeSessionState) => void>();
      const props = () =>
        minimalProps({
          items,
          executeModeItemIds: items.map((item) => item.id),
          resumeState: incompleteSessionFixture,
          onSessionStateChange,
        });
      const view = render(<FocusMode {...props()} />);
      await enterPhase(phase);
      next();
      next();
      expect(await screen.findByText("訪問3")).toBeInTheDocument();

      // The normal phase includes the fourth, unrelated visit. Remove both trailing visits.
      items = items.filter(
        (item) =>
          item.id !== "visit-3" &&
          (phase !== "normal" || item.id !== "visit-4"),
      );
      view.rerender(<FocusMode {...props()} />);
      expect(await screen.findByText("訪問2")).toBeInTheDocument();
      expect(screen.getByText(`${label}: 2/2`)).toBeInTheDocument();
      await waitFor(() =>
        expect(onSessionStateChange.mock.calls.at(-1)?.[0]).toMatchObject({
          phase,
          phaseIndex: 1,
          savedPhaseIndices: { [phase]: 1 },
        }),
      );
      const savedPosition = onSessionStateChange.mock.calls.at(-1)![0];

      previous();
      expect(await screen.findByText("訪問1")).toBeInTheDocument();
      expect(screen.getByText(`${label}: 1/2`)).toBeInTheDocument();

      view.unmount();
      render(
        <FocusMode
          {...minimalProps({
            items,
            executeModeItemIds: items.map((item) => item.id),
            resumeState: savedPosition,
          })}
        />,
      );

      expect(await screen.findByText("訪問2")).toBeInTheDocument();
      expect(screen.getByText(`${label}: 2/2`)).toBeInTheDocument();
      previous();
      expect(await screen.findByText("訪問1")).toBeInTheDocument();
    },
  );
});
