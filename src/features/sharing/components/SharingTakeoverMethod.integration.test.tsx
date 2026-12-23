/**
 * The second step of a takeover on its own (design 20.6; SHR-TAKE-011 to
 * 014): what it shows while the order is worked out and when it cannot be,
 * the halls that are new to the list and the turn they are given, and the
 * method that is offered first. The list is written out by hand; the
 * calculation is the real one, answered when the test says so.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  SHARED_DAY,
  sharedDayMap,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { TakeoverOrderCalculator } from "../data/takeoverOrderClient";
import {
  planTakeoverOrders,
  type TakeoverOrderInput,
  type TakeoverOrderPlans,
} from "../domain/takeoverOrder";
import {
  TAKEOVER_LATER_STORAGE_KEY,
  TAKEOVER_METHOD_STORAGE_KEY,
} from "../domain/takeoverPlan";
import type { TakeoverPlacement } from "../domain/takeovers";
import {
  TAKEOVER_CALCULATING_TEXT,
  TAKEOVER_LATER_LABEL,
  TAKEOVER_METHOD_NOTES,
  TAKEOVER_METHOD_NOTES_LATER,
  TAKEOVER_ORDER_FAILED_TEXT,
  TAKEOVER_UNSETTLED_TEXT,
} from "../domain/takeoverTexts";
import SharingTakeoverMethod from "./SharingTakeoverMethod";

vi.mock("./SharingTakeoverRouteMap", () => ({
  default: () => <div data-testid="fake-route-map" />,
}));

// The list holds `e1` (east, space 1). The paused member's list brings `w1`
// (west, space 2) and `n1` (north, highest priority; no place on the map).
const ITEMS: ShoppingItem[] = [
  shoppingItem("e1", { number: "01a" }),
  shoppingItem("w1", { number: "02a" }),
  shoppingItem("n1", { number: "09a", priorityLevel: "highest" }),
];
const HALLS: Record<string, string> = {
  e1: "東ホール",
  w1: "西ホール",
  n1: "北ホール",
};
const GROUPS: Record<string, string> = { e1: "east", w1: "west", n1: "north" };
const places: ExternalRoutePlaces = {
  dayKey: SHARED_DAY,
  items: ITEMS,
  itemIds: ["e1"],
  visits: [
    {
      key: "E1",
      group: "east",
      focusKey: "focus:E1",
      space: "あ-01a",
      itemIds: ["e1"],
    },
  ],
  keys: new Map(
    ITEMS.map((item) => [
      item.id,
      { visit: item.id.toUpperCase(), group: GROUPS[item.id]! },
    ]),
  ),
  mapData: sharedDayMap(),
  mapName: "map",
  halls: [],
  hallOrder: [],
};
const byId = new Map(ITEMS.map((item) => [item.id, item]));

/** The calculations that were asked for, each answered by the test. */
let asked: Array<{
  input: TakeoverOrderInput;
  answer: (change?: (plans: TakeoverOrderPlans) => TakeoverOrderPlans) => void;
  fail: () => void;
}> = [];
const calculator = (): TakeoverOrderCalculator => ({
  calculate: (input, grid) =>
    new Promise<TakeoverOrderPlans>((resolve, reject) => {
      asked.push({
        input,
        answer: (change = (plans) => plans) =>
          resolve(change(planTakeoverOrders(input, grid))),
        fail: () => reject(new Error("no order")),
      });
    }),
  stop: () => {},
});
let confirmed: Array<TakeoverPlacement | undefined> = [];
let back = 0;

beforeEach(() => {
  asked = [];
  confirmed = [];
  back = 0;
  window.localStorage.removeItem(TAKEOVER_METHOD_STORAGE_KEY);
  window.localStorage.removeItem(TAKEOVER_LATER_STORAGE_KEY);
});
afterEach(() => {
  window.localStorage.removeItem(TAKEOVER_METHOD_STORAGE_KEY);
  window.localStorage.removeItem(TAKEOVER_LATER_STORAGE_KEY);
});

const show = (
  ready = true,
  chosen: string[] = ["w1", "n1"],
  list: ExternalRoutePlaces = places,
  extra: {
    items?: ReadonlyMap<string, ShoppingItem>;
    laterPhases?: "free" | "grouped";
  } = {},
) =>
  render(
    <SharingTakeoverMethod
      places={list}
      items={extra.items ?? byId}
      laterPhases={extra.laterPhases}
      chosen={chosen}
      rowText={(itemId) => `row ${itemId}`}
      hallOf={(itemId) => ({ key: itemId, name: HALLS[itemId] ?? "" })}
      lastChangedItemId={null}
      lastChangedFocusKey={null}
      compact={false}
      busy={false}
      ready={ready}
      onBack={() => back++}
      onConfirm={(placement) => confirmed.push(placement)}
      startCalculator={calculator}
    />,
  );
const settle = (work: () => void = () => {}) =>
  act(async () => {
    work();
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
const confirmButton = () => screen.getByTestId("sharing-takeover-confirm");
/** What the device keeps under `key`; null where nothing is kept. */
const kept = (key: string): unknown =>
  JSON.parse(window.localStorage.getItem(key) ?? "null");
const steps = () =>
  screen
    .getAllByTestId("sharing-takeover-steps")
    .map((element) => element.textContent);
const groupRows = () =>
  screen.getAllByTestId("sharing-takeover-group").map((row) => ({
    text: row.textContent,
    fresh: row.getAttribute("data-group-fresh"),
  }));

describe("while the order is worked out", () => {
  it("says so, and takes nothing over until it is there", async () => {
    show();
    await settle();

    expect(asked).toHaveLength(1);
    expect(steps()).toEqual([
      TAKEOVER_CALCULATING_TEXT,
      TAKEOVER_CALCULATING_TEXT,
    ]);
    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirmButton());
    expect(confirmed).toEqual([]);

    await settle(() => asked[0]!.answer());

    // From space 1 (the list's own visit) to space 2: one step.
    expect(steps()).toEqual([
      "歩く距離の目安：約1セル分",
      "歩く距離の目安：約1セル分",
    ]);
    expect(confirmButton()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(confirmButton());
    expect(confirmed).toEqual([
      { order: ["e1", "w1", "n1"], groups: ["e1", "w1", "n1"] },
    ]);
  });

  it("takes nothing over while the takeover cannot be made", async () => {
    show(false);
    await settle();
    await settle(() => asked[0]!.answer());

    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirmButton());
    expect(confirmed).toEqual([]);

    fireEvent.click(screen.getByTestId("sharing-takeover-back"));
    expect(back).toBe(1);
  });

  it("says when the order cannot be worked out, and takes over without one", async () => {
    show();
    await settle();
    await settle(() => asked[0]!.fail());

    expect(
      screen.getByTestId("sharing-takeover-order-failed"),
    ).toHaveTextContent(TAKEOVER_ORDER_FAILED_TEXT);
    expect(steps()).toEqual(["", ""]);
    expect(confirmButton()).toHaveAttribute("aria-disabled", "false");
    expect(confirmButton()).toHaveAttribute("data-takeover-ordered", "false");
    fireEvent.click(confirmButton());
    // The items go to the end of their halls.
    expect(confirmed).toEqual([undefined]);
  });

  it("says what the distance leaves out, and when the time ran out", async () => {
    show();
    await settle();
    await settle(() =>
      asked[0]!.answer((plans) => ({
        keep: { ...plans.keep, unreached: 2 },
        reorder: { ...plans.reorder, settled: false },
      })),
    );

    const [keep, reorder] = screen.getAllByTestId("sharing-takeover-method");
    expect(keep).toHaveAttribute("data-method", "keep");
    expect(keep).toHaveTextContent(
      "道が見つからない区間が2か所あります（距離の目安には、含めていません）。",
    );
    expect(keep).not.toHaveTextContent(TAKEOVER_UNSETTLED_TEXT);
    expect(reorder).toHaveTextContent(TAKEOVER_UNSETTLED_TEXT);
    expect(reorder).not.toHaveTextContent("道が見つからない区間");
    // An order that is not the shortest can be taken all the same.
    expect(confirmButton()).toHaveAttribute("aria-disabled", "false");
  });
});

describe("the halls that are new to the list", () => {
  it("are gone through last, and say so", async () => {
    show();
    await settle();
    await settle(() => asked[0]!.answer());

    const panel = screen.getByTestId("sharing-takeover-groups");
    expect(panel).toHaveTextContent("西ホールは、2番目に回ります。");
    expect(panel).toHaveTextContent(
      "北ホール（最優先）は、最後（3番目）に回ります。",
    );
    expect(groupRows()).toEqual([
      { text: "東ホール", fresh: "false" },
      { text: expect.stringContaining("西ホール") as string, fresh: "true" },
      {
        text: expect.stringContaining("北ホール（最優先）") as string,
        fresh: "true",
      },
    ]);
    // Only a new hall can be moved.
    expect(
      within(screen.getAllByTestId("sharing-takeover-group")[0]!).queryByRole(
        "button",
      ),
    ).toBeNull();
    expect(asked[0]!.input.groups).toEqual(["east", "west", "north"]);
  });

  it("are not offered an order when there is one hall only", async () => {
    // An empty list: the hall that comes in is the only one.
    const { unmount } = show(true, ["w1"], {
      ...places,
      itemIds: [],
      visits: [],
    });
    await settle();
    expect(asked[0]!.input.groups).toEqual(["west"]);
    expect(screen.queryByTestId("sharing-takeover-groups")).toBeNull();
    unmount();

    // A list of one hall and a takeover of another: two to put in order.
    show(true, ["w1"]);
    await settle();
    expect(asked[1]!.input.groups).toEqual(["east", "west"]);
    expect(screen.getByTestId("sharing-takeover-groups")).toBeInTheDocument();
  });

  it("are given another turn, and the order is worked out again", async () => {
    show();
    await settle();
    await settle(() => asked[0]!.answer());

    const earlier = screen.getByRole("button", { name: "西ホールを、前へ" });
    expect(earlier).toHaveAttribute("aria-disabled", "false");
    earlier.focus();
    await settle(() => fireEvent.click(earlier));

    expect(groupRows().map((row) => row.fresh)).toEqual([
      "true",
      "false",
      "true",
    ]);
    expect(screen.getByTestId("sharing-takeover-groups")).toHaveTextContent(
      "西ホールは、1番目に回ります。",
    );
    // The button that moved the hall keeps the focus, and has no further
    // turn to give.
    const moved = screen.getByRole("button", { name: "西ホールを、前へ" });
    expect(document.activeElement).toBe(moved);
    expect(moved).toHaveAttribute("aria-disabled", "true");
    // The answer for the order before is shown no longer.
    expect(asked).toHaveLength(2);
    expect(asked[1]!.input.groups).toEqual(["west", "east", "north"]);
    expect(steps()).toEqual([
      TAKEOVER_CALCULATING_TEXT,
      TAKEOVER_CALCULATING_TEXT,
    ]);
    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");

    await settle(() => asked[1]!.answer());
    fireEvent.click(confirmButton());
    expect(confirmed).toEqual([
      { order: ["w1", "e1", "n1"], groups: ["w1", "e1", "n1"] },
    ]);

    // Pressed at the end of the order, a button does nothing.
    fireEvent.click(moved);
    expect(asked).toHaveLength(2);
    await settle(() =>
      fireEvent.click(
        screen.getByRole("button", { name: "北ホール（最優先）を、後ろへ" }),
      ),
    );
    expect(asked).toHaveLength(2);
  });
});

describe("the method that is offered first", () => {
  const radioOf = (value: string) =>
    within(
      document.querySelector<HTMLElement>(
        `[data-testid="sharing-takeover-method"][data-method="${value}"]`,
      )!,
    ).getByRole("radio");

  it("is the one chosen last on this device", async () => {
    window.localStorage.setItem(
      TAKEOVER_METHOD_STORAGE_KEY,
      JSON.stringify({ version: 1, value: "reorder" }),
    );
    show();
    await settle();

    expect(radioOf("reorder")).toBeChecked();
    expect(radioOf("keep")).not.toBeChecked();
  });

  it("is not kept by choosing another one: the screen is left without a takeover (RTO-DEC-83)", async () => {
    window.localStorage.setItem(
      TAKEOVER_METHOD_STORAGE_KEY,
      JSON.stringify({ version: 1, value: "keep" }),
    );
    const { unmount } = show();
    await settle();
    await settle(() => asked[0]!.answer());
    expect(radioOf("keep")).toBeChecked();

    fireEvent.click(radioOf("reorder"));

    expect(radioOf("reorder")).toBeChecked();
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toEqual({
      version: 1,
      value: "keep",
    });
    // The same answer serves both methods: nothing is worked out again.
    expect(asked).toHaveLength(1);

    // Going back, or closing the screen, keeps nothing either.
    fireEvent.click(screen.getByTestId("sharing-takeover-back"));
    unmount();
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toEqual({
      version: 1,
      value: "keep",
    });
    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toBeNull();

    // The next time, the method kept before is offered.
    show();
    await settle();
    expect(radioOf("keep")).toBeChecked();
  });

  it("is kept once the takeover is confirmed with it", async () => {
    show();
    await settle();
    await settle(() => asked[0]!.answer());
    fireEvent.click(radioOf("reorder"));
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toBeNull();

    fireEvent.click(confirmButton());

    expect(confirmed).toHaveLength(1);
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toEqual({
      version: 1,
      value: "reorder",
    });
    // The option was not on the screen: what is kept of it is left alone.
    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toBeNull();
  });

  it("is not kept by a press that takes nothing over", async () => {
    show(false);
    await settle();
    await settle(() => asked[0]!.answer());
    fireEvent.click(radioOf("reorder"));

    fireEvent.click(confirmButton());

    expect(confirmed).toEqual([]);
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toBeNull();
  });

  it("leaves the kept option alone while the option is not on the screen", async () => {
    window.localStorage.setItem(
      TAKEOVER_LATER_STORAGE_KEY,
      JSON.stringify({ version: 1, value: false }),
    );
    show();
    await settle();
    await settle(() => asked[0]!.answer());
    expect(screen.queryByTestId("sharing-takeover-later")).toBeNull();

    fireEvent.click(confirmButton());

    expect(confirmed).toHaveLength(1);
    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toEqual({
      version: 1,
      value: false,
    });
  });
});

describe("the postponed and the late visits (SHR-DEC-226 to 228)", () => {
  // `w1`, which the takeover brings, is postponed.
  const postponed = new Map(
    ITEMS.map((item) => [
      item.id,
      item.id === "w1"
        ? { ...item, purchaseStatus: "Postpone" as const }
        : item,
    ]),
  );
  const option = () => screen.queryByTestId("sharing-takeover-later");
  const box = () => within(option()!).getByRole("checkbox");
  const phasesOf = (input: TakeoverOrderInput) =>
    [...input.own, ...input.taken].map((visit) => [
      visit.key,
      visit.phases?.join("+"),
    ]);

  it("are not asked about where the list and the takeover hold none", async () => {
    show();
    await settle();

    expect(option()).toBeNull();
    expect(asked[0]!.input.later).toBeUndefined();
  });

  it("are gone to after the others unless the user says otherwise", async () => {
    show(true, ["w1", "n1"], places, { items: postponed });
    await settle();

    expect(option()).toHaveTextContent(TAKEOVER_LATER_LABEL);
    expect(box()).toBeChecked();
    expect(asked[0]!.input.later).toBe("free");
    expect(phasesOf(asked[0]!.input)).toEqual([
      ["E1", "normal"],
      ["W1", "postponed"],
      ["N1", "normal"],
    ]);
    const [keep] = screen.getAllByTestId("sharing-takeover-method");
    expect(keep).toHaveTextContent(TAKEOVER_METHOD_NOTES_LATER.keep);

    await settle(() => asked[0]!.answer());

    // One step from space 1 to space 2, all of it in the postponed phase.
    expect(
      screen
        .getAllByTestId("sharing-takeover-legs")
        .map((element) => element.getAttribute("data-legs")),
    ).toEqual(["0-1-0", "0-1-0"]);
    // The phases the way goes to a visit in, with the unit; none is late.
    expect(
      screen
        .getAllByTestId("sharing-takeover-legs")
        .map((element) => element.textContent),
    ).toEqual([
      "（未購入：約0セル分、後回し：約1セル分）",
      "（未購入：約0セル分、後回し：約1セル分）",
    ]);
    expect(steps()).toEqual([
      "歩く距離の目安：約1セル分",
      "歩く距離の目安：約1セル分",
    ]);
  });

  it("are left where the methods put them once the option is taken off; that is kept with the takeover", async () => {
    show(true, ["w1", "n1"], places, { items: postponed });
    await settle();
    await settle(() => asked[0]!.answer());

    fireEvent.click(box());
    await settle();

    expect(box()).not.toBeChecked();
    // Not kept by the change alone (RTO-DEC-83).
    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toBeNull();
    expect(asked).toHaveLength(2);
    expect(asked[1]!.input.later).toBeUndefined();
    expect(phasesOf(asked[1]!.input)).toEqual([
      ["E1", undefined],
      ["W1", undefined],
      ["N1", undefined],
    ]);
    const [keep] = screen.getAllByTestId("sharing-takeover-method");
    expect(keep).toHaveTextContent(TAKEOVER_METHOD_NOTES.keep);

    await settle(() => asked[1]!.answer());
    expect(screen.queryByTestId("sharing-takeover-legs")).toBeNull();

    // Confirming the takeover keeps both choices.
    fireEvent.click(confirmButton());
    expect(confirmed).toHaveLength(1);
    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toEqual({
      version: 1,
      value: false,
    });
    expect(kept(TAKEOVER_METHOD_STORAGE_KEY)).toEqual({
      version: 1,
      value: "keep",
    });
  });

  it("are not kept as taken off when the screen is left without a takeover", async () => {
    const { unmount } = show(true, ["w1", "n1"], places, { items: postponed });
    await settle();
    await settle(() => asked[0]!.answer());

    fireEvent.click(box());
    await settle();
    unmount();

    expect(kept(TAKEOVER_LATER_STORAGE_KEY)).toBeNull();
    show(true, ["w1", "n1"], places, { items: postponed });
    await settle();
    expect(box()).toBeChecked();
  });

  it("count a visit the map has no place for the same way before and after (RTO-DEC-48)", async () => {
    // The list: e1, n1 (marked 優先; no place on the map), w1. The takeover
    // brings `t1`, which is postponed.
    const t1 = shoppingItem("t1", {
      number: "02b",
      purchaseStatus: "Postpone",
    });
    const all = [ITEMS[0]!, { ...ITEMS[2]!, remarks: "優先" }, ITEMS[1]!, t1];
    const list: ExternalRoutePlaces = {
      ...places,
      items: all,
      itemIds: ["e1", "n1", "w1"],
      visits: ["e1", "n1", "w1"].map((itemId) => ({
        key: itemId.toUpperCase(),
        group: GROUPS[itemId]!,
        focusKey: `focus:${itemId}`,
        space: itemId,
        itemIds: [itemId],
      })),
      keys: new Map([...places.keys, ["t1", { visit: "T1", group: "west" }]]),
    };
    show(true, ["t1"], list, {
      items: new Map(all.map((item) => [item.id, item])),
    });
    await settle();
    await settle(() => asked[0]!.answer());

    expect(box()).toBeChecked();
    // n1 stays behind e1 and w1, which the way goes to before the postponed
    // visit: it does not come later.
    for (const block of screen.getAllByTestId("sharing-takeover-method"))
      expect(
        within(block).getByTestId("sharing-takeover-shift"),
      ).toHaveTextContent("「優先」1件：遅くなりません");
    fireEvent.click(screen.getByTestId("sharing-takeover-shifts-toggle"));
    expect(
      screen.getByTestId("sharing-takeover-shift-entry"),
    ).toHaveTextContent("row n1（優先）：3番目のまま");
  });

  it("start with what was chosen last on this device", async () => {
    window.localStorage.setItem(
      TAKEOVER_LATER_STORAGE_KEY,
      JSON.stringify({ version: 1, value: false }),
    );
    show(true, ["w1", "n1"], places, { items: postponed });
    await settle();

    expect(box()).not.toBeChecked();
    expect(asked[0]!.input.later).toBeUndefined();
  });

  it("follow the halls where this device goes through the phases hall by hall", async () => {
    show(true, ["w1", "n1"], places, {
      items: postponed,
      laterPhases: "grouped",
    });
    await settle();

    expect(asked[0]!.input.later).toBe("grouped");
  });
});
