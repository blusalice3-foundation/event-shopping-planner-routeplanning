import { describe, expect, it } from "vitest";
import { describePlace, firstShownRow, type PlaceVisit } from "./placeSlots";

const visit = (
  space: string,
  group: string,
  ...itemIds: string[]
): PlaceVisit => ({
  key: `${group}/${space}`,
  group,
  focusKey: `focus-${space}`,
  space,
  itemIds,
});
const keysOf = (
  visits: readonly PlaceVisit[],
  extra: Readonly<Record<string, { visit: string; group: string }>> = {},
): Map<string, { visit: string; group: string }> =>
  new Map([
    ...visits.flatMap((entry) =>
      entry.itemIds.map(
        (id) => [id, { visit: entry.key, group: entry.group }] as const,
      ),
    ),
    ...Object.entries(extra),
  ]);

describe("describePlace (SHR-HAND-007, SHR-DEC-101)", () => {
  // East: A-01, A-02; west: B-01; east again: A-09.
  const visits = [
    visit("A-01", "east", "a1"),
    visit("A-05", "east", "new"),
    visit("A-02", "east", "a2", "a2b"),
    visit("B-01", "west", "b1"),
    visit("A-09", "east", "a9"),
  ];

  it("offers the places among the visits of the item's hall and priority", () => {
    const model = describePlace(visits, keysOf(visits), "new");
    expect(model.state).toBe("free");
    // The item's own visit is no row.
    expect(model.rows.map((row) => row.space)).toEqual([
      "A-01",
      "A-02",
      "B-01",
      "A-09",
    ]);
    expect(model.rows.map((row) => row.allowed)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(model.slots).toEqual([
      { beforeRow: 0, referenceItemId: "a1", position: "before" },
      { beforeRow: 1, referenceItemId: "a1", position: "after" },
      // After the last item of a space with several.
      { beforeRow: 2, referenceItemId: "a2b", position: "after" },
      // The east hall's visits go on behind the west hall's.
      { beforeRow: 3, referenceItemId: "a9", position: "before" },
      { beforeRow: 4, referenceItemId: "a9", position: "after" },
    ]);
    // Where the item is now.
    expect(model.current).toBe(1);
    expect(model.joinedRow).toBeNull();
  });

  it("offers nothing when no other visit is of the item's group", () => {
    const alone = [visit("B-01", "west", "b1"), visit("C-01", "south", "new")];
    const model = describePlace(alone, keysOf(alone), "new");
    expect(model).toMatchObject({ state: "free", slots: [], current: null });
    expect(model.rows.map((row) => row.allowed)).toEqual([false]);
  });

  it("gives no choice when the list holds other items of the item's space", () => {
    const shared = [
      visit("A-01", "east", "a1"),
      visit("A-02", "east", "a2", "new"),
    ];
    expect(describePlace(shared, keysOf(shared), "new")).toMatchObject({
      state: "joined",
      joinedRow: 1,
      slots: [],
      current: null,
    });
  });

  it("waits for an item the list does not hold yet, or does not know", () => {
    const keys = keysOf(visits, {
      later: { visit: "east/A-07", group: "east" },
    });
    const absent = describePlace(visits, keys, "later");
    expect(absent).toMatchObject({ state: "absent", slots: [] });
    expect(absent.rows).toHaveLength(5);
    expect(describePlace(visits, keys, "unknown").state).toBe("absent");
    expect(describePlace([], new Map(), "new").state).toBe("absent");
  });
});

describe("firstShownRow", () => {
  const visits = [
    visit("A-01", "east", "a1"),
    visit("A-02", "east", "a2"),
    visit("A-03", "east", "a3"),
  ];
  const rows = describePlace(visits, keysOf(visits), "none").rows;
  const open =
    (...ids: string[]) =>
    (id: string) =>
      ids.includes(id);

  it("is the visit of the item whose purchase record the account changed last (SHR-DEC-114)", () => {
    expect(firstShownRow(rows, "a2", "focus-A-03", open("a1"))).toBe(1);
    expect(firstShownRow(rows, "a3", null, open("a1"))).toBe(2);
  });

  it("is else the visit focus mode recorded", () => {
    expect(firstShownRow(rows, null, "focus-A-03", open("a2"))).toBe(2);
    // An item the list does not hold tells nothing.
    expect(firstShownRow(rows, "gone", "focus-A-03", open("a2"))).toBe(2);
  });

  it("is else the first visit with an item that is not dealt with", () => {
    expect(firstShownRow(rows, null, null, open("a2", "a3"))).toBe(1);
    expect(firstShownRow(rows, null, "focus-gone", open("a2"))).toBe(1);
  });

  it("is the first row when there is none of them", () => {
    expect(firstShownRow(rows, null, null, open())).toBe(0);
    expect(firstShownRow([], null, null, open())).toBe(0);
  });
});
