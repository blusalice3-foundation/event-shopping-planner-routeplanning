import { describe, expect, it } from "vitest";
import { semanticSignature } from "./applicationMutationCoordinator";

// The definition the direct writer must reproduce character for character:
// JSON of a copy whose object keys are sorted. This is the implementation
// that was in use before the writer, kept here as the reference.
const reference = (value: unknown): string => {
  const canonical = (entry: unknown): unknown =>
    Array.isArray(entry)
      ? entry.map(canonical)
      : entry !== null && typeof entry === "object"
        ? Object.fromEntries(
            Object.entries(entry)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, nested]) => [key, canonical(nested)]),
          )
        : entry;
  return JSON.stringify(canonical(value));
};

const ownProto = JSON.parse('{"b":1,"__proto__":{"z":1,"a":2},"a":3}') as {
  [key: string]: unknown;
};
class Point {
  y = 2;
  x = 1;
  hidden(): number {
    return this.x;
  }
}
const sparse: unknown[] = [1, undefined, 3];
sparse.length = 6;
sparse[5] = { b: 1, a: undefined };

const cases: Array<[string, unknown]> = [
  ["null", null],
  ["undefined", undefined],
  ["a function", () => 1],
  ["a symbol", Symbol("s")],
  ["true", true],
  ["false", false],
  ["zero", 0],
  ["negative zero", -0],
  ["a fraction", 0.1 + 0.2],
  ["a large number", 1e21],
  ["a small number", 1.5e-7],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["an empty string", ""],
  ["Japanese text", "ユーザー登録\nエラーが発生しました"],
  ["quotes and controls", 'a"b\\c\u0001 \t'],
  ["a lone surrogate", "x\ud800y"],
  ["an empty array", []],
  ["an empty object", {}],
  ["unsorted keys", { b: 1, a: 2, C: 3, "": 4, あ: 5, "a.b": 6, a_: 7 }],
  [
    "array-index keys among other keys",
    {
      b: 1,
      10: "ten",
      2: "two",
      1: "one",
      "01": "padded",
      "-1": "negative",
      1.5: "fraction",
      4294967294: "largest index",
      4294967295: "not an index",
      4294967296: "not an index either",
      a: 0,
      "1日目": "day",
    },
  ],
  ["an own __proto__ key", ownProto],
  ["omitted members", { a: undefined, b: () => 1, c: Symbol("c"), d: null }],
  ["array members JSON nulls", [undefined, () => 1, Symbol("c"), Number.NaN]],
  ["a sparse array", sparse],
  ["nested arrays", [[], [[]], [{ b: [], a: {} }]]],
  ["a date", new Date(0)],
  ["a map and a set", { map: new Map([[1, 2]]), set: new Set([1]) }],
  ["boxed values", [new Number(5), new String("ab"), new Boolean(false)]],
  ["a typed array", new Uint8Array([3, 1, 2])],
  ["a class instance", new Point()],
  ["a toJSON that is not a function", { toJSON: "text", a: 1 }],
  ["an own toJSON function", { a: 1, toJSON: () => ({ replaced: true }) }],
  [
    "a nested own toJSON function",
    { list: [1, { b: 2, toJSON: () => "nested" }], z: 1 },
  ],
  ["a toJSON that returns undefined", [{ toJSON: () => undefined }, 1]],
];

describe("semanticSignature", () => {
  it.each(cases)("writes %s exactly as the reference does", (_, value) => {
    expect(semanticSignature(value)).toBe(reference(value));
  });

  it("writes generated values exactly as the reference does", () => {
    let seed = 20261207;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = <T>(values: readonly T[]): T =>
      values[Math.floor(random() * values.length)];
    const keys = ["row", "col", "value", "b", "a", "10", "2", "あ", "A", "id"];
    const leaves: readonly unknown[] = [
      null,
      undefined,
      true,
      false,
      0,
      -1.5,
      42,
      Number.NaN,
      "",
      "text",
      "１日目マップ",
    ];
    const longList = Array.from({ length: 80 }, (_, index) => ({
      row: index,
      col: index % 7,
      value: index % 3 ? String(index) : undefined,
    }));
    const generate = (depth: number): unknown => {
      const kind = random();
      if (depth === 0 || kind < 0.35) return pick(leaves);
      if (kind < 0.4) return longList;
      if (kind < 0.65)
        return Array.from({ length: Math.floor(random() * 5) }, () =>
          generate(depth - 1),
        );
      const record: Record<string, unknown> = {};
      for (let count = Math.floor(random() * 6); count > 0; count--)
        record[pick(keys)] = generate(depth - 1);
      return record;
    };
    for (let index = 0; index < 400; index++) {
      const value = generate(5);
      expect(semanticSignature(value)).toBe(reference(value));
    }
  });

  it("ignores key order and tells different values apart", () => {
    expect(semanticSignature({ a: 1, b: { d: 2, c: [1, 2] } })).toBe(
      semanticSignature({ b: { c: [1, 2], d: 2 }, a: 1 }),
    );
    expect(semanticSignature({ a: [1, 2] })).not.toBe(
      semanticSignature({ a: [2, 1] }),
    );
    expect(semanticSignature({ a: 1 })).not.toBe(semanticSignature({ a: "1" }));
  });

  it("rejects a bigint the way JSON does", () => {
    expect(() => semanticSignature({ a: [1n] })).toThrow(TypeError);
    expect(() => reference({ a: [1n] })).toThrow(TypeError);
  });

  it("writes a day map that appears before and after an edit, and reads it again on the next call", () => {
    const cells = Array.from({ length: 300 }, (_, index) => ({
      row: Math.floor(index / 20) + 1,
      col: (index % 20) + 1,
      value: index % 4 ? `${index}` : "",
      isMerged: index % 9 === 0,
    }));
    const before = { maxRow: 15, maxCol: 20, cells, blocks: [{ name: "A" }] };
    const after = { ...before, blocks: [{ name: "Ａ" }] };
    const comparison = {
      previousMaps: { event: { "1日目マップ": before, "2日目マップ": before } },
      maps: { event: { "1日目マップ": after, "2日目マップ": before } },
    };
    const first = semanticSignature(comparison);
    expect(first).toBe(reference(comparison));
    // Nothing is remembered between calls: a changed cell changes the result.
    cells[7].value = "変更";
    const second = semanticSignature(comparison);
    expect(second).toBe(reference(comparison));
    expect(second).not.toBe(first);
  });
});
