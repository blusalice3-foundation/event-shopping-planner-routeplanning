import { useRef, useState } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import {
  SpaceNavigatorProvider,
  useSpaceNavigator,
} from "../features/space-navigation/SpaceNavigatorContext";
import ShoppingList from "./ShoppingList";

// 実行モードの「スペース別」で、ボタンや見出しで開いたスペースを画面の真ん中へ送る
// （docs/execute-space-advance-scroll-plan-20261220.md の ESS-DEC-1〜4）。
//
// jsdom は layout もスクロールも持たないので、画面の高さ（812）、アプリ上部のヘッダー（71）、
// 下の帯（65）、スペースの位置を与える。見える範囲は 71〜747、真ん中は 409。
// スペースは、開いていれば高さ 183、畳んでいれば 60 とし、上から順に並べる。
const NEXT_BUTTON = "スペースを閉じて次のスペースを展開";
const LIST_TOP = 115;
const OPEN_HEIGHT = 183;
const CLOSED_HEIGHT = 60;

const makeItem = (
  id: string,
  number: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate: "Day1",
  block: "A",
  number,
  title: `タイトル${id}`,
  price: 500,
  purchaseStatus: "Purchased",
  quantity: 1,
  remarks: "",
  priorityLevel: "none",
  ...overrides,
});

const items = ["01", "02", "03", "04", "05", "06", "07", "08"].map((number) =>
  makeItem(`item-${number}`, number),
);

let pageScroll = 0;
const scrollByMock = vi.fn((options?: ScrollToOptions | number, y?: number) => {
  const distance = typeof options === "number" ? (y ?? 0) : (options?.top ?? 0);
  pageScroll = Math.max(0, pageScroll + distance);
});
const original = {
  innerHeight: Object.getOwnPropertyDescriptor(window, "innerHeight"),
  scrollY: Object.getOwnPropertyDescriptor(window, "scrollY"),
  scrollBy: window.scrollBy,
  getBoundingClientRect: HTMLElement.prototype.getBoundingClientRect,
};

const frames = () => [
  ...document.querySelectorAll<HTMLElement>("[data-space-group-frame]"),
];
const frame = (groupKey: string) => {
  const element = frames().find(
    (candidate) => candidate.dataset.spaceGroupFrame === groupKey,
  );
  if (!element) throw new Error(`space not found: ${groupKey}`);
  return element;
};
const heading = (groupKey: string) => {
  const element = frame(groupKey).querySelector<HTMLElement>(
    "[data-space-group-key]",
  );
  if (!element) throw new Error(`heading not found: ${groupKey}`);
  return element;
};
// 見出しは、畳まれているときだけ data-item-id を持つ。
const isClosed = (groupKey: string) =>
  heading(groupKey).hasAttribute("data-item-id");
const frameHeight = (element: HTMLElement) =>
  element.querySelector("[data-space-group-key]")?.hasAttribute("data-item-id")
    ? CLOSED_HEIGHT
    : OPEN_HEIGHT;
const frameScreenTop = (groupKey: string) => {
  let top = LIST_TOP - pageScroll;
  for (const element of frames()) {
    if (element.dataset.spaceGroupFrame === groupKey) return top;
    top += frameHeight(element);
  }
  throw new Error(`space not found: ${groupKey}`);
};
const frameScreenCenter = (groupKey: string) =>
  frameScreenTop(groupKey) + frameHeight(frame(groupKey)) / 2;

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
    </>
  );
}

function Harness({
  viewMode = "execute",
  initiallyClosed = [],
  parentIgnoresToggles = false,
  listItems = items,
}: {
  viewMode?: "edit" | "execute";
  initiallyClosed?: readonly string[];
  parentIgnoresToggles?: boolean;
  listItems?: ShoppingItem[];
}) {
  const [closed, setClosed] = useState(() => new Set(initiallyClosed));
  const [revision, setRevision] = useState(0);
  const order = useRef<string[]>([]);
  return (
    <SpaceNavigatorProvider>
      <NavigatorProbe />
      <button type="button" onClick={() => setRevision((value) => value + 1)}>
        再描画 {revision}
      </button>
      <ShoppingList
        items={listItems}
        onUpdateItem={vi.fn()}
        onMoveItem={vi.fn()}
        onEditRequest={vi.fn()}
        onDeleteRequest={vi.fn()}
        selectedItemIds={new Set()}
        onSelectItem={vi.fn()}
        onBulkStatusChange={vi.fn()}
        currentDay="Day1"
        layoutMode="smartphone"
        viewMode={viewMode}
        columnType="execute"
        showSpaceGroups
        skipLimitedPurchaseForSingleQuantity
        collapsedSpaces={closed}
        onSpaceGroupOrderChange={(keys) => {
          order.current = [...keys];
        }}
        onToggleSpaceCollapse={(groupKey) => {
          if (parentIgnoresToggles) return;
          setClosed((current) => {
            const next = new Set(current);
            if (!next.delete(groupKey)) next.add(groupKey);
            return next;
          });
        }}
        onCollapseAndOpenNext={(groupKey) => {
          if (parentIgnoresToggles) return;
          const nextKey = order.current[order.current.indexOf(groupKey) + 1];
          setClosed((current) => {
            const next = new Set(current);
            next.add(groupKey);
            if (nextKey) next.delete(nextKey);
            return next;
          });
        }}
      />
    </SpaceNavigatorProvider>
  );
}

const pressNext = (groupKey: string) =>
  fireEvent.click(
    within(frame(groupKey)).getByRole("button", { name: NEXT_BUTTON }),
  );

const visitIdOf = (groupKey: string) =>
  heading(groupKey).dataset.spaceNavigationVisitId ?? "";

beforeEach(() => {
  pageScroll = 0;
  scrollByMock.mockClear();
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 812,
  });
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => pageScroll,
  });
  window.scrollBy = scrollByMock as unknown as typeof window.scrollBy;
  document.documentElement.setAttribute("data-app-header-height", "71px");
  document.documentElement.setAttribute("data-footer-height", "65px");
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const groupKey = this.dataset.spaceGroupFrame;
    if (groupKey === undefined)
      return original.getBoundingClientRect.call(this);
    const top = frameScreenTop(groupKey);
    const height = frameHeight(this);
    return { top, bottom: top + height, height } as DOMRect;
  };
});

afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = original.getBoundingClientRect;
  document.documentElement.removeAttribute("data-app-header-height");
  document.documentElement.removeAttribute("data-footer-height");
  if (original.innerHeight)
    Object.defineProperty(window, "innerHeight", original.innerHeight);
  if (original.scrollY)
    Object.defineProperty(window, "scrollY", original.scrollY);
  else Reflect.deleteProperty(window, "scrollY");
  window.scrollBy = original.scrollBy;
});

describe("ShoppingList space reveal in execute mode", () => {
  it("keeps the opened space in the middle while the button is pressed again and again", async () => {
    render(<Harness />);
    await waitFor(() => expect(frames()).toHaveLength(8));

    const centers: number[] = [];
    for (const [current, next] of [
      ["A-01", "A-02"],
      ["A-02", "A-03"],
      ["A-03", "A-04"],
      ["A-04", "A-05"],
      ["A-05", "A-06"],
      ["A-06", "A-07"],
    ]) {
      pressNext(current);
      expect(isClosed(current)).toBe(true);
      expect(isClosed(next)).toBe(false);
      centers.push(frameScreenCenter(next));
    }

    // 最初のほうは、上へ送る余地が無いので、上から順に開く（画面は動かない）。
    // 畳んだ見出し1つ分（60）ずつ下がっていく。
    expect(centers.slice(0, 3)).toEqual([266.5, 326.5, 386.5]);
    // 真ん中（409）に届いた所からは、真ん中に固定する。
    expect(centers.slice(3)).toEqual([409, 409, 409]);
    expect(pageScroll).toBeGreaterThan(0);
    // 動きは付けず、すぐ切り替える。
    for (const [options] of scrollByMock.mock.calls)
      expect(options).toMatchObject({ behavior: "instant" });
  });

  it("makes the opened space the current place of the space list", async () => {
    render(<Harness />);
    await waitFor(() =>
      expect(screen.getByTestId("entry-order").textContent).not.toBe(""),
    );

    pressNext("A-01");
    await waitFor(() =>
      expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
        visitIdOf("A-02"),
      ),
    );
    pressNext("A-02");
    await waitFor(() =>
      expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
        visitIdOf("A-03"),
      ),
    );
    expect(visitIdOf("A-03")).not.toBe("");
  });

  it("moves a space to the middle when its closed heading is pressed, and not when it is closed again", async () => {
    render(
      <Harness initiallyClosed={items.map((_, index) => `A-0${index + 1}`)} />,
    );
    await waitFor(() => expect(frames()).toHaveLength(8));
    pageScroll = 40;

    // 6番目の見出し（上端 115 + 60 × 5 - 40 = 375）を押して開く。
    fireEvent.click(heading("A-06"));
    expect(isClosed("A-06")).toBe(false);
    expect(frameScreenCenter("A-06")).toBe(409);
    expect(scrollByMock).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("current-visit-id")).toHaveTextContent(
        visitIdOf("A-06"),
      ),
    );

    // 開いている見出しを押して畳むときは、画面を動かさない。
    const scrollAfterOpen = pageScroll;
    fireEvent.click(heading("A-06"));
    expect(isClosed("A-06")).toBe(true);
    expect(pageScroll).toBe(scrollAfterOpen);
    expect(scrollByMock).toHaveBeenCalledTimes(1);
  });

  it("does not scroll when the list does not change, even after a later redraw", async () => {
    render(<Harness parentIgnoresToggles />);
    await waitFor(() => expect(frames()).toHaveLength(8));
    pageScroll = 300;

    pressNext("A-04");
    fireEvent.click(screen.getByRole("button", { name: /再描画/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "再描画 1" })).toBeVisible(),
    );
    expect(scrollByMock).not.toHaveBeenCalled();
  });

  it("does not scroll when the button is refused because a price is missing", async () => {
    render(
      <Harness
        listItems={items.map((item) =>
          item.id === "item-04" ? { ...item, price: null } : item,
        )}
      />,
    );
    await waitFor(() => expect(frames()).toHaveLength(8));
    pageScroll = 300;

    pressNext("A-04");
    expect(isClosed("A-04")).toBe(false);
    expect(
      await screen.findByText(
        "価格未定のアイテムがあります。価格を入力してください。",
      ),
    ).toBeInTheDocument();
    expect(scrollByMock).not.toHaveBeenCalled();
  });

  it("leaves the edit mode list alone", async () => {
    render(
      <Harness
        viewMode="edit"
        initiallyClosed={items.map((_, index) => `A-0${index + 1}`)}
      />,
    );
    await waitFor(() => expect(frames()).toHaveLength(8));
    pageScroll = 40;

    fireEvent.click(heading("A-06"));
    expect(isClosed("A-06")).toBe(false);
    expect(scrollByMock).not.toHaveBeenCalled();
    // 下の余白も、実行モードだけに足す。
    expect(document.querySelector(".esp-execute-space-end-room")).toBeNull();
  });

  it("adds room below the last space in execute mode", async () => {
    render(<Harness />);
    await waitFor(() => expect(frames()).toHaveLength(8));
    const list = frame("A-08").closest(".esp-execute-space-end-room");
    expect(list).not.toBeNull();
    expect(list).toContainElement(frame("A-01"));
  });
});
