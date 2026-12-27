import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import {
  SpaceNavigatorProvider,
  useSpaceNavigator,
} from "../features/space-navigation/SpaceNavigatorContext";
import ShoppingList from "./ShoppingList";

// 2026-12-27（2回目）の監査の2番：実行モードで、状態の絞り込みを切り替えた時に、
// スペースナビが「前と同じ番目に近い訪問先」（＝回る順の最後）へ移っていた。

const makeItem = (
  id: string,
  block: string,
  number: string,
  purchaseStatus: ShoppingItem["purchaseStatus"],
): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate: "Day1",
  block,
  number,
  title: `タイトル${id}`,
  price: 500,
  purchaseStatus,
  quantity: 1,
  remarks: "",
  priorityLevel: "none",
});

const ALL_ITEMS = [
  makeItem("a", "A", "01a", "Postpone"),
  makeItem("b", "B", "02a", "Postpone"),
  makeItem("c", "C", "03a", "Postpone"),
  makeItem("d", "D", "04a", "Purchased"),
];
const postponed = (items: ShoppingItem[]) =>
  items.filter((item) => item.purchaseStatus === "Postpone");

function NavigatorProbe() {
  const navigator = useSpaceNavigator();
  const registration = navigator.registration;
  return (
    <>
      <output data-testid="entry-order">
        {registration?.entries.map((entry) => entry.id).join("|") ?? ""}
      </output>
      <output data-testid="current-visit-id">
        {registration?.entries[registration.currentIndex]?.id ?? ""}
      </output>
      <output data-testid="formal-visit-id">
        {registration?.entries[registration.formalIndex]?.id ?? ""}
      </output>
      <output data-testid="notification">{navigator.notification ?? ""}</output>
      <output data-testid="temporary-mode">
        {navigator.temporaryMode ?? "none"}
      </output>
      <button
        type="button"
        onClick={() =>
          void navigator.navigate(
            (registration?.entries.length ?? 1) - 1,
            "set-current",
            true,
          )
        }
      >
        最後の訪問先へ進む
      </button>
      <button
        type="button"
        onClick={() => void navigator.navigate(1, "set-current", true)}
      >
        2番目の訪問先へ進む
      </button>
      <button
        type="button"
        onClick={() =>
          void navigator.navigate(
            (registration?.entries.length ?? 1) - 1,
            "temporary",
            true,
          )
        }
      >
        最後の訪問先へ一時移動
      </button>
    </>
  );
}

function Harness() {
  const [filter, setFilter] = useState<"Manual" | "Postpone">("Manual");
  const [items, setItems] = useState(ALL_ITEMS);
  const visible = filter === "Manual" ? items : postponed(items);
  return (
    <>
      <button type="button" onClick={() => setFilter("Postpone")}>
        後回しへ切替
      </button>
      <button type="button" onClick={() => setFilter("Manual")}>
        巡回順へ切替
      </button>
      <button
        type="button"
        onClick={() =>
          setItems((current) =>
            current.map((item) =>
              item.id === "c" ? { ...item, purchaseStatus: "Purchased" } : item,
            ),
          )
        }
      >
        Cを購入済にする
      </button>
      <ShoppingList
        items={visible}
        onUpdateItem={vi.fn()}
        onMoveItem={vi.fn()}
        onEditRequest={vi.fn()}
        onDeleteRequest={vi.fn()}
        selectedItemIds={new Set()}
        onSelectItem={vi.fn()}
        columnType="execute"
        currentDay="Day1"
        layoutMode="pc"
        viewMode="execute"
        showSpaceGroups
        collapsedSpaces={new Set()}
        onToggleSpaceCollapse={vi.fn()}
        onAddItem={vi.fn()}
        onBulkStatusChange={vi.fn()}
        skipLimitedPurchaseForSingleQuantity
        listStartKey={filter === "Manual" ? null : filter}
      />
      <NavigatorProbe />
    </>
  );
}

const renderHarness = async () => {
  render(
    <SpaceNavigatorProvider>
      <Harness />
    </SpaceNavigatorProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("entry-order")).toHaveTextContent(
      "A-01a:none|B-02a:none|C-03a:none|D-04a:none",
    ),
  );
};

const settle = async () => {
  for (let index = 0; index < 6; index++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
};

const scrolledVisitIds = () =>
  vi
    .mocked(HTMLElement.prototype.scrollIntoView)
    .mock.contexts.map(
      (element) => (element as HTMLElement).dataset.spaceNavigationVisitId,
    );

describe("実行モードで、状態の絞り込みを切り替えた時のスペースナビ", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(window, "scrollTo", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(window, "scrollBy", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it("絞り込みへ切り替えると、一覧の最初の訪問先から始まり、通知は出ない", async () => {
    await renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "最後の訪問先へ進む" }));
    await waitFor(() =>
      expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
        "D-04a:none",
      ),
    );
    await settle();
    vi.mocked(HTMLElement.prototype.scrollIntoView).mockClear();

    // 今いる訪問先（D）は、後回しの一覧に無い。
    fireEvent.click(screen.getByRole("button", { name: "後回しへ切替" }));
    await settle();

    expect(screen.getByTestId("entry-order")).toHaveTextContent(
      "A-01a:none|B-02a:none|C-03a:none",
    );
    expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
      "A-01a:none",
    );
    expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
      "A-01a:none",
    );
    expect(screen.getByTestId("notification")).toHaveTextContent("");
    // 画面は、最初の訪問先へ送る（最後の訪問先へは送らない）。
    expect(scrolledVisitIds()).toEqual(["A-01a:none"]);
  });

  it("今いる訪問先が切り替えた後の一覧に残っていても、最初の訪問先から始まる", async () => {
    await renderHarness();
    fireEvent.click(
      screen.getByRole("button", { name: "2番目の訪問先へ進む" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
        "B-02a:none",
      ),
    );
    await settle();
    vi.mocked(HTMLElement.prototype.scrollIntoView).mockClear();

    // 今いる訪問先（B）は、後回しの一覧にもある。
    fireEvent.click(screen.getByRole("button", { name: "後回しへ切替" }));
    await settle();

    expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
      "A-01a:none",
    );
    expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
      "A-01a:none",
    );
    expect(screen.getByTestId("notification")).toHaveTextContent("");
    expect(scrolledVisitIds()).toEqual(["A-01a:none"]);
  });

  it("同じ絞り込みの中で、今いる訪問先が対象外になった時は、近い訪問先へ移り、通知が出る", async () => {
    await renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "後回しへ切替" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "最後の訪問先へ進む" }));
    await waitFor(() =>
      expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
        "C-03a:none",
      ),
    );
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Cを購入済にする" }));
    await settle();

    expect(screen.getByTestId("entry-order")).toHaveTextContent(
      "A-01a:none|B-02a:none",
    );
    expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
      "B-02a:none",
    );
    expect(screen.getByTestId("notification")).toHaveTextContent(
      "最も近い訪問先へ移動しました",
    );
  });

  it("巡回順へ戻した時は、今いる訪問先に留まる", async () => {
    await renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "後回しへ切替" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "最後の訪問先へ進む" }));
    await waitFor(() =>
      expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
        "C-03a:none",
      ),
    );
    await settle();
    vi.mocked(HTMLElement.prototype.scrollIntoView).mockClear();

    fireEvent.click(screen.getByRole("button", { name: "巡回順へ切替" }));
    await settle();

    expect(screen.getByTestId("entry-order")).toHaveTextContent(
      "A-01a:none|B-02a:none|C-03a:none|D-04a:none",
    );
    expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
      "C-03a:none",
    );
    expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
      "C-03a:none",
    );
    expect(screen.getByTestId("notification")).toHaveTextContent("");
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("一時移動の途中で切り替えた時は、これまでどおり（最初の訪問先へは戻さない）", async () => {
    await renderHarness();
    fireEvent.click(
      screen.getByRole("button", { name: "最後の訪問先へ一時移動" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("temporary-mode")).toHaveTextContent(
        "temporary",
      ),
    );
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "後回しへ切替" }));
    await settle();

    // 戻る先（A）は、そのまま。見ていた訪問先（D）は対象外なので、近い訪問先（C）へ移る。
    expect(screen.getByTestId("formal-visit-id")).toHaveTextContent(
      "A-01a:none",
    );
    expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
      "C-03a:none",
    );
  });
});
