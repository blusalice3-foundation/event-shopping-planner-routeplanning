/**
 * What the screen that takes a paused member's list over shows and lets the
 * user choose (SHR-TAKE-009, 010, 017).
 */
import { describe, expect, it } from "vitest";
import type { HandoffDocument } from "./handoffs";
import {
  chosenTakeoverItems,
  describeTakeoverChoice,
  takeoverCheckState,
  takeoverUndoKey,
  toggleTakeoverItems,
} from "./takeoverChoice";
import type { MemberRemaining } from "./takeovers";

const DAY = "1日目";

const offer = (
  itemId: string,
  over: Partial<HandoffDocument> = {},
): HandoffDocument =>
  ({
    handoffId: `holder_${itemId}`,
    itemId,
    kind: "give",
    status: "open",
    holderUid: "holder",
    takerUid: null,
    createdByUid: "holder",
    dayKey: DAY,
    rowVersion: 1,
    ...over,
  }) as HandoffDocument;

const remaining = (over: Partial<MemberRemaining> = {}): MemberRemaining => ({
  memberUid: "holder",
  dayKey: DAY,
  left: ["a", "b", "c", "d", "e"],
  takenBy: new Map(),
  untaken: ["a", "b", "c", "d", "e"],
  offered: new Map(),
  ...over,
});

/** `a`, `c`, `e` are in the east hall, `b` in the west one, `d` in none. */
const hallOf = (itemId: string) =>
  itemId === "b"
    ? { key: "west", name: "西ホール" }
    : itemId === "d"
      ? { key: "", name: "ホール未定義" }
      : { key: "east", name: "東ホール" };

describe("what is left, hall by hall", () => {
  it("lists the halls in the order the member's list first comes to them", () => {
    const choice = describeTakeoverChoice(remaining(), "me", hallOf);

    expect(choice.halls.map((hall) => [hall.key, hall.name])).toEqual([
      ["east", "東ホール"],
      ["west", "西ホール"],
      ["", "ホール未定義"],
    ]);
    expect(choice.halls[0]!.rows.map((row) => row.itemId)).toEqual([
      "a",
      "c",
      "e",
    ]);
    expect(choice.free).toEqual(["a", "b", "c", "d", "e"]);
    expect(choice.halls.map((hall) => hall.free)).toEqual([
      ["a", "c", "e"],
      ["b"],
      ["d"],
    ]);
  });

  it("shows a taken item with who has it, and does not offer it", () => {
    const choice = describeTakeoverChoice(
      remaining({
        takenBy: new Map([["c", "other"]]),
        untaken: ["a", "b", "d", "e"],
      }),
      "me",
      hallOf,
    );

    const east = choice.halls[0]!;
    expect(east.rows).toEqual([
      { itemId: "a", state: "free", takerUid: null },
      { itemId: "c", state: "taken", takerUid: "other" },
      { itemId: "e", state: "free", takerUid: null },
    ]);
    expect(east.free).toEqual(["a", "e"]);
    expect(east.taken).toBe(1);
    expect(choice.free).toEqual(["a", "b", "d", "e"]);
  });

  it("leaves out an item with an open offer of other parties", () => {
    const choice = describeTakeoverChoice(
      remaining({
        offered: new Map([
          // To somebody else: the parties come first.
          ["a", offer("a", { takerUid: "other" })],
          // To anyone: whoever takes over can answer it.
          ["b", offer("b")],
          // An offer to take that this account made itself.
          [
            "e",
            offer("e", { kind: "take", createdByUid: "me", takerUid: "me" }),
          ],
        ]),
      }),
      "me",
      hallOf,
    );

    expect(choice.free).toEqual(["b", "c", "d", "e"]);
    expect(choice.halls[0]!.rows[0]).toEqual({
      itemId: "a",
      state: "offered",
      takerUid: null,
    });
    expect(choice.halls[0]!.taken).toBe(0);
  });

  it("offers nothing of the account's own list", () => {
    const choice = describeTakeoverChoice(remaining(), "holder", hallOf);

    expect(choice.free).toEqual([]);
    expect(
      choice.halls.flatMap((hall) => hall.rows.map((row) => row.state)),
    ).toEqual(["offered", "offered", "offered", "offered", "offered"]);
  });
});

describe("the choice", () => {
  const choice = describeTakeoverChoice(remaining(), "me", hallOf);

  it("is everything that can be taken until the user changes it", () => {
    expect(chosenTakeoverItems(choice, null)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  it("takes one item out, and puts it back", () => {
    const without = toggleTakeoverItems(choice, null, ["c"]);
    expect(chosenTakeoverItems(choice, without)).toEqual(["a", "b", "d", "e"]);

    const back = toggleTakeoverItems(choice, without, ["c"]);
    expect(chosenTakeoverItems(choice, back)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  it("chooses a hall as a whole when a part of it is chosen, and takes it out when all of it is", () => {
    const east = choice.halls[0]!.free;
    const part = toggleTakeoverItems(choice, new Set(["a", "b"]), east);
    expect(chosenTakeoverItems(choice, part)).toEqual(["a", "b", "c", "e"]);

    const none = toggleTakeoverItems(choice, part, east);
    expect(chosenTakeoverItems(choice, none)).toEqual(["b"]);
  });

  it("never chooses what cannot be taken", () => {
    const narrow = describeTakeoverChoice(
      remaining({
        takenBy: new Map([["c", "other"]]),
        untaken: ["a", "b", "d", "e"],
      }),
      "me",
      hallOf,
    );

    // Selected before somebody else took it.
    expect(chosenTakeoverItems(narrow, new Set(["a", "c"]))).toEqual(["a"]);
    expect(
      chosenTakeoverItems(
        narrow,
        toggleTakeoverItems(narrow, new Set(["a"]), ["c"]),
      ),
    ).toEqual(["a"]);
    // A space of the map with a taken item and a free one: the free one.
    expect(
      chosenTakeoverItems(
        narrow,
        toggleTakeoverItems(narrow, new Set(), ["c", "e"]),
      ),
    ).toEqual(["e"]);
  });

  it("tells how much of a group is chosen", () => {
    expect(takeoverCheckState(["a", "c"], new Set(["a", "c", "b"]))).toBe(
      "all",
    );
    expect(takeoverCheckState(["a", "c"], new Set(["a"]))).toBe("some");
    expect(takeoverCheckState(["a", "c"], new Set(["b"]))).toBe("none");
  });
});

describe("what taking back depends on", () => {
  const states: Record<string, string> = {
    x: "None",
    y: "None",
    a: "None",
    b: "None",
  };
  const statusOf =
    (over: Record<string, string> = {}) =>
    (itemId: string): string | null =>
      ({ ...states, ...over })[itemId] ?? null;

  it("stays the same while the taken items come into the list", () => {
    const before = takeoverUndoKey(["x", "y"], ["a", "b"], statusOf());

    expect(takeoverUndoKey(["x", "y", "a"], ["a", "b"], statusOf())).toBe(
      before,
    );
    expect(takeoverUndoKey(["x", "a", "y", "b"], ["a", "b"], statusOf())).toBe(
      before,
    );
  });

  it("changes when the order of the list changes", () => {
    const before = takeoverUndoKey(["x", "y", "a"], ["a"], statusOf());

    expect(takeoverUndoKey(["y", "x", "a"], ["a"], statusOf())).not.toBe(
      before,
    );
    expect(takeoverUndoKey(["x", "a"], ["a"], statusOf())).not.toBe(before);
  });

  it("changes when a purchase state of the list or of a taken item changes", () => {
    const before = takeoverUndoKey(["x", "y", "a"], ["a"], statusOf());

    expect(
      takeoverUndoKey(["x", "y", "a"], ["a"], statusOf({ y: "Purchased" })),
    ).not.toBe(before);
    expect(
      takeoverUndoKey(["x", "y", "a"], ["a"], statusOf({ a: "Purchased" })),
    ).not.toBe(before);
    // An item that is in neither does not count.
    expect(
      takeoverUndoKey(["x", "y", "a"], ["a"], statusOf({ b: "Purchased" })),
    ).toBe(before);
  });
});
