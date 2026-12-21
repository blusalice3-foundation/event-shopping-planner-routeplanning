import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../../types/item";
import {
  DEFERRED_FOCUS_VISIT_MINIMUM_ITEM_COUNT,
  FocusModeItemList,
  PARKED_FOCUS_VISIT_MINIMUM_ITEM_COUNT,
} from "./FocusModePanels";
import { createFocusVisitDisplayItemsProjector } from "./focusVisitDisplayItems";
import FocusMode from "../FocusMode";
import { minimalProps } from "../FocusMode.fixtures";

const callerLists = vi.hoisted(() => ({
  values: [] as Array<{
    items: readonly ShoppingItem[];
    price: Set<string>;
    limited: Set<string>;
  }>,
}));
vi.mock("./FocusModePanels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./FocusModePanels")>();
  return {
    ...actual,
    FocusModeItemList: (
      props: React.ComponentProps<typeof actual.FocusModeItemList>,
    ) => {
      callerLists.values.push({
        items: props.currentVisitDisplayItems,
        price: props.blinkingPriceItemIds,
        limited: props.blinkingLimitedMissingItemIds!,
      });
      return <actual.FocusModeItemList {...props} />;
    },
  };
});

const counters = vi.hoisted(() => ({
  mounts: new Map<string, number>(),
  unmounts: new Map<string, number>(),
}));
vi.mock("../ShoppingItemCard", () => ({
  default: function MockShoppingItemCard({
    item,
    onUpdate,
  }: {
    item: ShoppingItem;
    onUpdate: (item: ShoppingItem) => void;
  }) {
    React.useEffect(() => {
      counters.mounts.set(item.id, (counters.mounts.get(item.id) ?? 0) + 1);
      return () => {
        counters.unmounts.set(
          item.id,
          (counters.unmounts.get(item.id) ?? 0) + 1,
        );
      };
    }, [item.id]);
    return (
      <div>
        <input aria-label="draft" defaultValue={item.remarks} />
        <button
          onClick={() => onUpdate({ ...item, quantity: item.quantity + 1 })}
        >
          update
        </button>
        <a href={item.url}>link</a>
      </div>
    );
  },
}));
const makeItem = (id: string): ShoppingItem => ({
  id,
  eventDate: "1日目",
  block: "A",
  number: "1",
  circle: "ユーザー登録",
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "エラーが発生しました",
  url: "https://example.test/original",
});

describe("focus visit visibility and rows-only memo boundary", () => {
  beforeEach(() => {
    callerLists.values = [];
    counters.mounts.clear();
    counters.unmounts.clear();
  });

  it("keeps all retained controls/DOM/input state while hiding and restoring a large visit", () => {
    const large = Array.from({ length: 80 }, (_, i) => makeItem(`large-${i}`));
    const small = makeItem("small"),
      items = [...large, small];
    const largeIds = large.map((item) => item.id),
      smallIds = ["small"];
    const project = createFocusVisitDisplayItemsProjector();
    const blinking = new Set<string>(),
      limited = new Set<string>();
    const has = vi.spyOn(blinking, "has"),
      onUpdateItem = vi.fn();
    const shared = {
      itemListRef: React.createRef<HTMLDivElement>(),
      layoutMode: "pc" as const,
      isMapVisible: false,
      blinkingPriceItemIds: blinking,
      blinkingLimitedMissingItemIds: limited,
      retainedItemIds: new Set(items.map((item) => item.id)),
      skipLimitedPurchaseForSingleQuantity: false,
      onUpdateItem,
    };
    const view = render(
      <FocusModeItemList
        {...shared}
        visitId="large"
        currentVisitDisplayItems={project(items, largeIds)}
      />,
    );
    const row = view.container.querySelector<HTMLElement>(
      '[data-item-id="large-0"]',
    )!;
    const input = within(row).getByRole("textbox", { name: "draft" });
    fireEvent.change(input, { target: { value: "入力途中" } });
    const visit = row.closest<HTMLElement>("[data-viewport-list]")!;
    expect(visit.hidden).toBe(false);
    expect(row.getAttribute("aria-setsize")).toBe("80");
    has.mockClear();
    view.rerender(
      <FocusModeItemList
        {...shared}
        visitId="small"
        currentVisitDisplayItems={project(items, smallIds)}
      />,
    );
    expect(visit.hidden).toBe(true);
    expect(visit.getAttribute("aria-hidden")).toBe("true");
    expect(
      view.container.querySelectorAll('[data-item-id^="large-"]'),
    ).toHaveLength(80);
    // Only the newly displayed small visit maps its item; the large hidden wrapper
    // changes without re-running its 80-item map/has checks.
    expect(has.mock.calls.length).toBe(1);
    has.mockClear();
    view.rerender(
      <FocusModeItemList
        {...shared}
        visitId="large"
        currentVisitDisplayItems={project(items, largeIds)}
      />,
    );
    expect(view.container.querySelector('[data-item-id="large-0"]')).toBe(row);
    expect(within(row).getByRole("textbox", { name: "draft" })).toBe(input);
    expect(input).toHaveValue("入力途中");
    expect(visit.hidden).toBe(false);
    expect(has).not.toHaveBeenCalled();
    expect(counters.mounts.get("large-0")).toBe(1);
    expect(counters.unmounts.get("large-0") ?? 0).toBe(0);

    const latest = vi.fn();
    view.rerender(
      <FocusModeItemList
        {...shared}
        onUpdateItem={latest}
        visitId="large"
        currentVisitDisplayItems={project(items, largeIds)}
      />,
    );
    fireEvent.click(within(row).getByRole("button", { name: "update" }));
    expect(latest).toHaveBeenCalledWith(
      expect.objectContaining({ id: "large-0", quantity: 2 }),
    );
    expect(onUpdateItem).not.toHaveBeenCalled();
    const changed = {
      ...large[0],
      quantity: 5,
      url: "https://example.test/current",
    };
    const changedItems = [changed, ...items.slice(1)];
    view.rerender(
      <FocusModeItemList
        {...shared}
        onUpdateItem={latest}
        visitId="large"
        currentVisitDisplayItems={project(changedItems, largeIds)}
      />,
    );
    expect(within(row).getByRole("link", { name: "link" })).toHaveAttribute(
      "href",
      changed.url,
    );
    expect(within(row).getByRole("textbox", { name: "draft" })).toBe(input);
    expect(input).toHaveValue("入力途中");
    fireEvent.click(within(row).getByRole("button", { name: "update" }));
    expect(latest).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "large-0", quantity: 6 }),
    );
  });
});

describe("focus visit head survives parked visibility without another IO delivery", () => {
  const subscriptions = new Map<Element, IntersectionObserverCallback>();
  const reportVisibility = (
    visible: boolean,
    targets = [...subscriptions.keys()],
  ) => {
    for (const callback of new Set(subscriptions.values())) {
      const entries = targets
        .filter((target) => subscriptions.get(target) === callback)
        .map((target) => ({ target, isIntersecting: visible }));
      callback(
        entries as unknown as IntersectionObserverEntry[],
        {} as IntersectionObserver,
      );
    }
  };
  beforeEach(() => {
    subscriptions.clear();
    counters.mounts.clear();
    counters.unmounts.clear();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          subscriptions.set(target, this.callback);
        }
        unobserve(target: Element) {
          subscriptions.delete(target);
        }
        disconnect() {
          for (const [target, callback] of subscriptions) {
            if (callback === this.callback) subscriptions.delete(target);
          }
        }
      },
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const top = this.hasAttribute("data-viewport-row-key") ? 2400 : 0;
        return {
          x: 0,
          y: top,
          top,
          bottom: top + 220,
          left: 0,
          right: 800,
          width: 800,
          height: 220,
          toJSON() {},
        };
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps only the first of 1490 controls mounted through park/back before IO reports visible", () => {
    const large = Array.from({ length: 1490 }, (_, index) =>
      makeItem(`io-large-${index}`),
    );
    const small = makeItem("io-small");
    const items = [...large, small];
    const largeIds = large.map((item) => item.id),
      smallIds = [small.id];
    const project = createFocusVisitDisplayItemsProjector();
    const blinking = new Set<string>();
    const has = vi.spyOn(blinking, "has");
    const shared = {
      itemListRef: React.createRef<HTMLDivElement>(),
      layoutMode: "pc" as const,
      isMapVisible: false,
      blinkingPriceItemIds: blinking,
      blinkingLimitedMissingItemIds: new Set<string>(),
      retainedItemIds: new Set<string>(),
      skipLimitedPurchaseForSingleQuantity: false,
      onUpdateItem: vi.fn(),
    };
    const view = render(
      <FocusModeItemList
        {...shared}
        visitId="io-large"
        currentVisitDisplayItems={project(items, largeIds)}
      />,
    );
    const head = view.container.querySelector<HTMLElement>(
      '[data-item-id="io-large-0"]',
    )!;
    const input = head.querySelector<HTMLInputElement>("input")!;
    const visit = head.closest<HTMLElement>("[data-viewport-list]")!;
    fireEvent.change(input, { target: { value: "入力途中を保持" } });
    act(() => reportVisibility(false));
    expect(visit.querySelectorAll("input")).toHaveLength(1);
    expect(
      visit.querySelectorAll('[data-viewport-active="false"]'),
    ).toHaveLength(1489);
    has.mockClear();
    view.rerender(
      <FocusModeItemList
        {...shared}
        visitId="io-small"
        currentVisitDisplayItems={project(items, smallIds)}
      />,
    );
    act(() => reportVisibility(false));
    expect(visit).toHaveAttribute("hidden");
    expect(visit).toHaveAttribute("aria-hidden", "true");
    expect(visit).toHaveAttribute("data-focus-parked", "true");
    expect(within(visit).queryByRole("textbox")).toBeNull();
    expect(visit.querySelector("input")).toBe(input);
    expect(has).toHaveBeenCalledTimes(1);
    has.mockClear();
    // No observer callback between unhiding and these assertions.
    view.rerender(
      <FocusModeItemList
        {...shared}
        visitId="io-large"
        currentVisitDisplayItems={project(items, largeIds)}
      />,
    );
    expect(visit.hidden).toBe(false);
    expect(visit).not.toHaveAttribute("aria-hidden");
    expect(visit.querySelector("input")).toBe(input);
    expect(input).toHaveValue("入力途中を保持");
    expect(head).toHaveAttribute("aria-posinset", "1");
    expect(head).toHaveAttribute("aria-setsize", "1490");
    expect(counters.mounts.get(large[0].id)).toBe(1);
    expect(counters.unmounts.get(large[0].id) ?? 0).toBe(0);
    expect(has).not.toHaveBeenCalled();
    expect(visit.querySelectorAll("input")).toHaveLength(1);
    expect(
      visit.querySelectorAll('[data-viewport-active="false"]'),
    ).toHaveLength(1489);
    const secondRoot = visit.querySelector<HTMLElement>(
      '[data-viewport-row-key="focus:io-large-1"]',
    )!;
    act(() => reportVisibility(true, [secondRoot]));
    expect(visit.querySelectorAll("input")).toHaveLength(2);
    expect(
      visit.querySelector('[data-item-id="io-large-1"] input'),
    ).not.toBeNull();
    expect(visit.querySelector("input")).toBe(input);
  }, 15000);

  it("preserves another dirty retained row and uses current optional fields and handlers after returning", () => {
    const large = Array.from({ length: 80 }, (_, index) =>
      makeItem(`io-dirty-${index}`),
    );
    const small = makeItem("io-dirty-small");
    const empty = new Set<string>(),
      retained = new Set([large[3].id]);
    const original = vi.fn(),
      latest = vi.fn();
    const shared = {
      itemListRef: React.createRef<HTMLDivElement>(),
      layoutMode: "pc" as const,
      isMapVisible: false,
      blinkingPriceItemIds: empty,
      blinkingLimitedMissingItemIds: empty,
      retainedItemIds: retained,
      skipLimitedPurchaseForSingleQuantity: false,
    };
    const view = render(
      <FocusModeItemList
        {...shared}
        onUpdateItem={original}
        visitId="io-dirty-large"
        currentVisitDisplayItems={large}
      />,
    );
    const visit = view.container.querySelector<HTMLElement>(
      "[data-viewport-list]",
    )!;
    const headInput = visit.querySelector<HTMLInputElement>(
      '[data-item-id="io-dirty-0"] input',
    )!;
    const dirtyInput = visit.querySelector<HTMLInputElement>(
      '[data-item-id="io-dirty-3"] input',
    )!;
    fireEvent.change(headInput, { target: { value: "先頭の入力途中" } });
    fireEvent.change(dirtyInput, { target: { value: "編集中の別品目" } });
    act(() => reportVisibility(false));
    view.rerender(
      <FocusModeItemList
        {...shared}
        onUpdateItem={original}
        visitId="io-dirty-small"
        currentVisitDisplayItems={[small]}
      />,
    );
    act(() => reportVisibility(false));
    expect(visit.hidden).toBe(true);
    expect(within(visit).queryByRole("textbox")).toBeNull();
    expect(visit.querySelectorAll("input")).toHaveLength(2);
    const current = large.map((item, index) =>
      index === 0
        ? { ...item, quantity: 7, url: "https://example.test/latest-head" }
        : item,
    );
    view.rerender(
      <FocusModeItemList
        {...shared}
        onUpdateItem={latest}
        visitId="io-dirty-large"
        currentVisitDisplayItems={current}
      />,
    );
    expect(visit.querySelector('[data-item-id="io-dirty-0"] input')).toBe(
      headInput,
    );
    expect(visit.querySelector('[data-item-id="io-dirty-3"] input')).toBe(
      dirtyInput,
    );
    expect(headInput).toHaveValue("先頭の入力途中");
    expect(dirtyInput).toHaveValue("編集中の別品目");
    const head = headInput.closest<HTMLElement>("[data-item-id]")!;
    expect(head.querySelector("a")).toHaveAttribute("href", current[0].url);
    fireEvent.click(head.querySelector("button")!);
    expect(latest).toHaveBeenCalledWith(
      expect.objectContaining({
        id: large[0].id,
        quantity: 8,
        url: current[0].url,
      }),
    );
    expect(original).not.toHaveBeenCalled();
    expect(counters.unmounts.get(large[0].id) ?? 0).toBe(0);
    expect(counters.unmounts.get(large[3].id) ?? 0).toBe(0);
    expect(
      visit.querySelectorAll('[data-viewport-active="false"]'),
    ).toHaveLength(78);
  });

  const renderVisit = (size: number, prefix: string) => {
    const visitItems = Array.from({ length: size }, (_, index) =>
      makeItem(`${prefix}-${index}`),
    );
    const small = makeItem(`${prefix}-small`);
    const shared = {
      itemListRef: React.createRef<HTMLDivElement>(),
      layoutMode: "pc" as const,
      isMapVisible: false,
      blinkingPriceItemIds: new Set<string>(),
      blinkingLimitedMissingItemIds: new Set<string>(),
      retainedItemIds: new Set<string>(),
      skipLimitedPurchaseForSingleQuantity: false,
      onUpdateItem: vi.fn(),
    };
    const view = render(
      <FocusModeItemList
        {...shared}
        visitId={prefix}
        currentVisitDisplayItems={visitItems}
      />,
    );
    const show = (visit: "large" | "small") =>
      view.rerender(
        <FocusModeItemList
          {...shared}
          visitId={visit === "large" ? prefix : `${prefix}-small`}
          currentVisitDisplayItems={visit === "large" ? visitItems : [small]}
        />,
      );
    return { view, show };
  };

  it("draws every card of a 15-item visit, and only the cards near the screen from 16 items", () => {
    expect(DEFERRED_FOCUS_VISIT_MINIMUM_ITEM_COUNT).toBe(16);
    // Every row of these visits is reported far below the screen.
    const all = renderVisit(15, "all");
    expect(all.view.container.querySelectorAll("input")).toHaveLength(15);
    expect(
      all.view.container.querySelectorAll('[data-viewport-active="false"]'),
    ).toHaveLength(0);
    all.view.unmount();

    const { view } = renderVisit(16, "near");
    // The first row is always drawn; the other 15 wait as placeholders, one
    // slot each, so the visit keeps its 16 rows.
    expect(view.container.querySelectorAll("input")).toHaveLength(1);
    expect(
      view.container.querySelectorAll('[data-viewport-active="false"]'),
    ).toHaveLength(15);
    expect(
      view.container.querySelector("[data-viewport-list]")!.children,
    ).toHaveLength(16);
    expect(within(view.container).getAllByRole("listitem")).toHaveLength(16);
    const waiting = view.container.querySelector<HTMLElement>(
      '[data-viewport-row-key="focus:near-9"]',
    )!;
    expect(waiting.querySelector("input")).toBeNull();
    act(() => reportVisibility(true, [waiting]));
    expect(
      waiting.querySelector('[data-item-id="near-9"] input'),
    ).not.toBeNull();
    expect(view.container.querySelectorAll("input")).toHaveLength(2);
  });

  it("builds a 50-item visit again on back, and keeps the rows of an 80-item visit", () => {
    expect(PARKED_FOCUS_VISIT_MINIMUM_ITEM_COUNT).toBe(80);
    const medium = renderVisit(50, "medium");
    medium.show("small");
    expect(
      medium.view.container.querySelectorAll("[data-focus-parked]"),
    ).toHaveLength(0);
    expect(
      medium.view.container.querySelectorAll('[data-row-key^="focus:medium-"]'),
    ).toHaveLength(1);
    medium.show("large");
    // Back: the first card and 49 placeholders, not 50 cards at once.
    expect(
      medium.view.container.querySelector("[data-viewport-list]")!.children,
    ).toHaveLength(50);
    expect(medium.view.container.querySelectorAll("input")).toHaveLength(1);
    expect(counters.mounts.get("medium-0")).toBe(2);
    medium.view.unmount();

    const large = renderVisit(80, "kept");
    large.show("small");
    expect(
      large.view.container.querySelectorAll("[data-focus-parked]"),
    ).toHaveLength(1);
    large.show("large");
    expect(counters.mounts.get("kept-0")).toBe(1);
  });
});
describe("real FocusMode caller preserves unchanged warning membership", () => {
  const latestList = () => callerLists.values.at(-1)!;
  const clickVisit = (
    view: ReturnType<typeof render>,
    direction: "next" | "back",
  ) => {
    const label =
      direction === "next" ? "次の訪問先へ移動" : "前の訪問先へ移動";
    const button = view.baseElement.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    );
    expect(button).not.toBeNull();
    fireEvent.click(button!);
  };

  it("restores a 1490-item visit without remapping it after the caller's empty-warning effect", () => {
    const large = Array.from({ length: 1490 }, (_, index) =>
      makeItem(`caller-large-${index}`),
    );
    const small = { ...makeItem("caller-small"), number: "2" };
    const items = [...large, small];
    const view = render(
      <FocusMode
        {...minimalProps({
          items,
          executeModeItemIds: items.map((item) => item.id),
        })}
      />,
    );
    const first = latestList();
    expect(first.items).toHaveLength(1490);
    expect(first.price.size).toBe(0);
    expect(first.limited.size).toBe(0);
    const priceHas = vi.spyOn(first.price, "has");
    const limitedHas = vi.spyOn(first.limited, "has");
    try {
      clickVisit(view, "next");
      expect(latestList().items.map((item) => item.id)).toEqual([small.id]);
      expect(latestList().price).toBe(first.price);
      expect(latestList().limited).toBe(first.limited);
      priceHas.mockClear();
      limitedHas.mockClear();
      clickVisit(view, "back");
      expect(latestList().items).toBe(first.items);
      expect(latestList().price).toBe(first.price);
      expect(latestList().limited).toBe(first.limited);
      expect(
        priceHas.mock.calls.some(([id]) => id.startsWith("caller-large-")),
      ).toBe(false);
      expect(
        limitedHas.mock.calls.some(([id]) => id.startsWith("caller-large-")),
      ).toBe(false);
      const row = view.container.querySelector<HTMLElement>(
        '[data-item-id="caller-large-0"]',
      )!;
      expect(row.closest<HTMLElement>("[data-viewport-list]")!.hidden).toBe(
        false,
      );
      expect(counters.mounts.get("caller-large-0")).toBe(1);
    } finally {
      priceHas.mockRestore();
      limitedHas.mockRestore();
      view.unmount();
    }
  });

  it("still updates real price/limited warning membership and clears the corresponding row rings", () => {
    const price = {
      ...makeItem("caller-price"),
      purchaseStatus: "Purchased" as const,
      price: null,
    };
    const limited = {
      ...makeItem("caller-limited"),
      purchaseStatus: "LimitedPurchase" as const,
      quantity: 5,
    };
    const ids = [price.id, limited.id];
    const base = minimalProps({
      items: [price, limited],
      executeModeItemIds: ids,
    });
    const view = render(<FocusMode {...base} />);
    const first = latestList();
    expect([...first.price]).toEqual([price.id]);
    expect([...first.limited]).toEqual([limited.id]);
    expect(
      view.container.querySelector('[data-item-id="caller-price"]'),
    ).toHaveClass("ring-red-500");
    expect(
      view.container.querySelector('[data-item-id="caller-limited"]'),
    ).toHaveClass("ring-orange-500");
    view.rerender(
      <FocusMode {...base} items={[{ ...price, quantity: 2 }, limited]} />,
    );
    expect(latestList().price).toBe(first.price);
    expect(latestList().limited).toBe(first.limited);
    view.rerender(
      <FocusMode
        {...base}
        items={[
          { ...price, price: 500 },
          { ...limited, limitedPurchasedQuantity: 2 },
        ]}
      />,
    );
    expect(latestList().price.size).toBe(0);
    expect(latestList().limited.size).toBe(0);
    expect(latestList().price).not.toBe(first.price);
    expect(latestList().limited).not.toBe(first.limited);
    expect(
      view.container.querySelector('[data-item-id="caller-price"]'),
    ).not.toHaveClass("ring-red-500");
    expect(
      view.container.querySelector('[data-item-id="caller-limited"]'),
    ).not.toHaveClass("ring-orange-500");
  });

  it("keeps the unchecked-visit notification delay and expiry while equal warning Sets stay unchanged", async () => {
    const first = makeItem("caller-timer-first");
    const second = { ...makeItem("caller-timer-second"), number: "2" };
    const items = [first, second];
    const view = render(
      <FocusMode
        {...minimalProps({
          items,
          executeModeItemIds: items.map((item) => item.id),
        })}
      />,
    );
    vi.useFakeTimers();
    try {
      const initial = latestList();
      clickVisit(view, "next");
      expect(latestList().price).toBe(initial.price);
      expect(latestList().limited).toBe(initial.limited);
      expect(
        view.queryByText("前のサークルでチェック漏れがあります"),
      ).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(99);
      });
      expect(
        view.queryByText("前のサークルでチェック漏れがあります"),
      ).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(
        view.getByText("前のサークルでチェック漏れがあります"),
      ).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(
        view.getByText("前のサークルでチェック漏れがあります"),
      ).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(
        view.queryByText("前のサークルでチェック漏れがあります"),
      ).toBeNull();
    } finally {
      view.unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
