import { describe, expect, it } from "vitest";
import { semanticSignature } from "../app/commands/applicationMutationCoordinator";
import {
  changedItemPositions,
  itemPositions,
  stableItemIds,
} from "./itemIndex";
import {
  jsonEqual,
  reuseEqualReferences,
  semanticEqual,
  semanticEqualOnce,
  semanticEqualRecordsOnce,
  type SemanticEqualPairs,
} from "./semanticEquality";

describe("canonical mutation equality", () => {
  it("matches canonical signatures for persisted values and JSON normalization", () => {
    const values: unknown[] = [
      undefined,
      null,
      false,
      true,
      0,
      1,
      "日本語",
      NaN,
      Infinity,
      [],
      [null],
      [undefined],
      new Array(1),
      { a: undefined },
      {},
      { a: 1, b: [null, { x: "金額" }] },
      { b: [undefined, { x: "金額" }], a: 1 },
      { a: [1, 2] },
      { a: [2, 1] },
    ];
    for (const left of values)
      for (const right of values)
        expect(semanticEqual(left, right)).toBe(
          semanticSignature(left) === semanticSignature(right),
        );
  });
  it("keeps JSON property ordering when selecting a persistence path", () => {
    const values = [
      null,
      0,
      NaN,
      Infinity,
      [],
      [null],
      [undefined],
      new Array(1),
      {},
      { a: undefined },
      { a: 1, b: { c: 2, d: 3 } },
      { b: { c: 2, d: 3 }, a: 1 },
      { a: 1, b: { d: 3, c: 2 } },
    ];
    for (const left of values)
      for (const right of values)
        expect(jsonEqual(left, right)).toBe(
          JSON.stringify(left) === JSON.stringify(right),
        );
    expect(semanticEqual(values[10], values[11])).toBe(true);
    expect(jsonEqual(values[10], values[11])).toBe(false);
  });
  it("keeps only unchanged immutable branches and never mutates either input", () => {
    const previous = {
      event: [
        { id: "1", price: 500 },
        { id: "2", price: 600 },
      ],
      map: { cells: [{ row: 1, col: 2 }] },
    };
    const next = structuredClone(previous);
    next.event[0].price = 700;
    const result = reuseEqualReferences(previous, next);
    expect(result).toEqual(next);
    expect(result).not.toBe(previous);
    expect(result.event[0]).not.toBe(previous.event[0]);
    expect(result.event[1]).toBe(previous.event[1]);
    expect(result.map).toBe(previous.map);
    expect(previous.event[0].price).toBe(500);
    expect(next.map).not.toBe(previous.map);
  });
  it("preserves changed property order while sharing unchanged child values", () => {
    const previous = { first: { value: 1 }, second: { value: 2 } };
    const next = { second: { value: 2 }, first: { value: 1 } };
    const result = reuseEqualReferences(previous, next);
    expect(Object.keys(result)).toEqual(["second", "first"]);
    expect(result.first).toBe(previous.first);
    expect(result.second).toBe(previous.second);
    expect(Object.keys(previous)).toEqual(["first", "second"]);
  });
  it("preserves own properties for event names that match prototype keys", () => {
    const previous = JSON.parse('{"__proto__":{"price":500},"constructor":[]}');
    const next = JSON.parse('{"__proto__":{"price":700},"constructor":[]}');
    const result = reuseEqualReferences(previous, next);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result).toEqual(next);
    expect(Object.prototype.hasOwnProperty.call(result, "__proto__")).toBe(
      true,
    );
  });
});

it("preserves nested optional-field removal and array holes when sharing saved clones", () => {
  const previous: { nested: { quantity?: undefined }; array: unknown[] } = {
    nested: { quantity: undefined },
    array: new Array(1),
  };
  const next = { nested: {}, array: [undefined] };
  const value = reuseEqualReferences(previous, next);
  expect(value.nested).not.toHaveProperty("quantity");
  expect(Object.keys(value.array)).toEqual(["0"]);
  expect(previous.nested).toHaveProperty("quantity");
  expect(Object.keys(previous.array)).toEqual([]);
});

it("keeps every existing object and its optional metadata through a structural reorder", () => {
  const first = { id: "first", title: "ユーザー登録", optional: undefined };
  const second = {
    id: "second",
    title: "エラーが発生しました",
    optional: undefined,
  };
  const third = { id: "third", title: "third", optional: undefined };
  const previous = [first, second, third];
  const metadata = new WeakMap(
    previous.map((item) => [item, { visit: item.id }]),
  );
  itemPositions(previous);
  const next = [third, first, second];
  const result = reuseEqualReferences(previous, next);
  expect(result).toEqual(next);
  expect(result).not.toBe(previous);
  result.forEach((item, index) => {
    expect(item).toBe(next[index]);
    expect(metadata.get(item)).toEqual({ visit: item.id });
    expect(Object.prototype.hasOwnProperty.call(item, "optional")).toBe(true);
  });
  expect(changedItemPositions(previous, result)).toBeNull();
  expect([...itemPositions(result)]).toEqual([
    ["third", 0],
    ["first", 1],
    ["second", 2],
  ]);
  expect(previous).toEqual([first, second, third]);
});
it("keeps shared reordered objects while applying a genuinely changed clone and invalidating item indices", () => {
  const first = { id: "first", price: 100 };
  const second = { id: "second", price: 200 };
  const third = { id: "third", price: 300 };
  const previous = [first, second, third];
  const changedFirst = { ...first, price: 900 };
  const result = reuseEqualReferences(previous, [third, changedFirst, second]);
  expect(result[0]).toBe(third);
  expect(result[1]).toEqual(changedFirst);
  expect(result[1]).not.toBe(first);
  expect(result[2]).toBe(second);
  expect(first.price).toBe(100);
  expect(changedItemPositions(previous, result)).toBeNull();
  expect(itemPositions(result).get("first")).toBe(1);
  const fieldOnly = reuseEqualReferences(result, [
    third,
    { ...changedFirst, price: 950 },
    second,
  ]);
  expect(changedItemPositions(result, fieldOnly)).toEqual([1]);
  expect(stableItemIds(fieldOnly)).toBe(stableItemIds(result));
});
it("preserves sparse array keys and own properties when existing object references move", () => {
  const first = { id: "first" },
    second = { id: "second" };
  type SparseItemArray = Array<{ id: string }> & { note: string };
  const previous: SparseItemArray = Object.assign(
    new Array<{ id: string }>(4),
    {
      0: first,
      3: second,
      note: "before",
    },
  );
  const next: SparseItemArray = Object.assign(new Array<{ id: string }>(4), {
    0: second,
    2: first,
    note: "after",
  });
  const result = reuseEqualReferences(previous, next);
  expect(Object.keys(result)).toEqual(["0", "2", "note"]);
  expect(result.length).toBe(4);
  expect(result[0]).toBe(second);
  expect(result[2]).toBe(first);
  expect(result.note).toBe("after");
  expect(1 in result).toBe(false);
  expect(3 in result).toBe(false);
  expect(Object.keys(previous)).toEqual(["0", "3", "note"]);
});

describe("semanticEqual with each pair compared once", () => {
  const cells = (text: string) => [
    { row: 1, col: 1, value: text, backgroundColor: null },
    { row: 1, col: 2, value: undefined, backgroundColor: "#fff" },
  ];
  const values = (): unknown[] => [
    undefined,
    null,
    false,
    0,
    1,
    "日本語",
    NaN,
    Infinity,
    [],
    [null],
    [undefined],
    new Array(1),
    {},
    { a: undefined },
    { a: 1, b: [null, { x: "金額" }] },
    { b: [undefined, { x: "金額" }], a: 1 },
    { a: [1, 2] },
    { a: [2, 1] },
    { maxRow: 1, maxCol: 2, cells: cells("ユーザー登録"), blocks: [] },
    { blocks: [], cells: cells("ユーザー登録"), maxCol: 2, maxRow: 1 },
    { maxRow: 1, maxCol: 2, cells: cells("エラーが発生しました"), blocks: [] },
    { maxRow: 1, maxCol: 2, cells: cells("ユーザー登録") },
  ];

  it("answers as semanticEqual does, the first time and every time after", () => {
    const left = values();
    const right = values();
    const known: SemanticEqualPairs = new Map();
    for (let round = 0; round < 3; round++)
      for (const a of left)
        for (const b of [...left, ...right])
          expect(semanticEqualOnce(a, b, known)).toBe(semanticEqual(a, b));
  });

  it("answers as semanticEqual does for records of such values", () => {
    const left = values();
    const right = values();
    const records = (source: unknown[]): unknown[] => [
      undefined,
      null,
      "1日目",
      [],
      [source[18]],
      {},
      { "1日目": undefined },
      { "1日目": source[18] },
      { "1日目": source[19] },
      { "1日目": source[20] },
      { "2日目": source[18] },
      { "1日目": source[18], "2日目": source[20] },
      { "2日目": source[20], "1日目": source[19] },
      { "1日目": source[18], "2日目": undefined },
      { "1日目": source[18], "2日目": null },
      { "1日目": source[18], "2日目": source[21] },
      { "1日目": 1, "2日目": "x" },
    ];
    const known: SemanticEqualPairs = new Map();
    for (let round = 0; round < 3; round++)
      for (const a of records(left))
        for (const b of [...records(left), ...records(right)])
          expect(semanticEqualRecordsOnce(a, b, known)).toBe(
            semanticEqual(a, b),
          );
  });

  it("reads a pair of values once, and again for another plan", () => {
    let reads = 0;
    const counted = (text: string) => ({
      maxRow: 1,
      get cells() {
        reads++;
        return cells(text);
      },
    });
    const before = counted("ユーザー登録");
    const same = counted("ユーザー登録");
    const changed = counted("エラーが発生しました");
    const known: SemanticEqualPairs = new Map();

    expect(semanticEqualOnce(before, same, known)).toBe(true);
    const first = reads;
    expect(first).toBeGreaterThan(0);
    expect(semanticEqualOnce(before, same, known)).toBe(true);
    expect(
      semanticEqualRecordsOnce({ day: before }, { day: same }, known),
    ).toBe(true);
    expect(reads).toBe(first);

    expect(semanticEqualOnce(before, changed, known)).toBe(false);
    const second = reads;
    expect(second).toBeGreaterThan(first);
    expect(
      semanticEqualRecordsOnce({ day: before }, { day: changed }, known),
    ).toBe(false);
    expect(reads).toBe(second);

    // A different plan has its own results.
    expect(semanticEqualOnce(before, same, new Map())).toBe(true);
    expect(reads).toBeGreaterThan(second);
  });
});
