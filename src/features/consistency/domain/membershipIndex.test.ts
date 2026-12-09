import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import {
  createVisitContext,
  type HallRef,
  type HallSelectionIntent,
  type VisitContextV1,
} from "../../../types/consistency";
import {
  getContextHalls,
  hallRefKey,
  resolveDayMap,
  sameDay,
  sameHall,
  type MapResolution,
} from "./context";
import {
  applyMembershipIntent,
  createMembershipIndex,
  createMembershipResolver,
  membershipCandidates,
  membershipShareKey,
  resolveLocation,
  resolveMembership,
  type Membership,
  type MembershipInput,
} from "./membership";

/*
 * 索引（品目の位置と、同じスペースを共有する品目の組）を1回だけ作って使い回しても、
 * 所属の判定と、所属の指定を当てはめた結果が、変更前の手順と同じであることを確かめる。
 * 「変更前の手順」は、このファイルの中へ、変更前の内容のまま書いてある。
 */

/** 変更前の手順: 判定のたびに、全品目から組を作り直す。 */
function referenceMembership(
  item: ShoppingItem,
  input: MembershipInput,
): Membership {
  const { map, halls, context } = input;
  const locationFor = (member: ShoppingItem) =>
    map.status === "resolved" ? resolveLocation(map.data, member) : null;
  const groups = new Map<string, ShoppingItem[]>();
  for (const member of input.items) {
    if (!sameDay(member.eventDate, input.day)) continue;
    const key = membershipShareKey(member, map, locationFor(member));
    if (key === null) continue;
    const group = groups.get(key) ?? [];
    group.push(member);
    groups.set(key, group);
  }
  const location = locationFor(item);
  const sharedKey = membershipShareKey(item, map, location);
  if (sharedKey === null)
    return {
      status: "map-selection-required",
      hall: null,
      candidates: [],
      memberIds: [],
      sharedKey,
      location,
      reason: "map-selection",
    };
  const members = groups.get(sharedKey) ?? [];
  const memberIds = [...new Set(members.map((member) => member.id))].sort();
  const candidateMembers = members.includes(item)
    ? members
    : [...members, item];
  const candidates = [
    ...new Map(
      candidateMembers
        .flatMap((member) =>
          membershipCandidates(member, map, halls, locationFor(member)),
        )
        .map((ref) => [hallRefKey(ref), ref]),
    ).values(),
  ];
  const valid = new Map<string, HallRef>();
  for (const member of members) {
    const assignment = context?.assignments[member.id];
    if (
      assignment &&
      candidates.some((candidate) => sameHall(candidate, assignment))
    )
      valid.set(hallRefKey(assignment), assignment);
  }
  const common = { candidates, memberIds, sharedKey, location };
  if (valid.size > 1)
    return {
      ...common,
      status: "confirmation-required",
      hall: null,
      reason: "conflicting-assignments",
    };
  if (valid.size === 1)
    return {
      ...common,
      status: "resolved",
      hall: [...valid.values()][0],
      reason: "manual",
    };
  if (candidates.length === 1)
    return {
      ...common,
      status: "resolved",
      hall: candidates[0],
      reason: "automatic",
    };
  return {
    ...common,
    status: candidates.length ? "confirmation-required" : "unassigned",
    hall: null,
    reason: candidates.length ? "multiple-halls" : "no-hall",
  };
}

/** 変更前の手順: 移動先の判定では、その品目を除いた一覧から、組を作り直す。 */
function referenceApply(
  item: ShoppingItem,
  previous: ShoppingItem | undefined,
  intent: HallSelectionIntent,
  input: MembershipInput,
): VisitContextV1 | Error {
  try {
    if (!input.context) throw new Error("所属の保存先がありません。");
    const context = structuredClone(input.context);
    const membership = referenceMembership(item, { ...input, context });
    if (membership.status === "map-selection-required") {
      if (intent.kind !== "unchanged")
        throw new Error("マップの選択が必要です。");
      return context;
    }
    if (intent.kind === "automatic") {
      for (const id of membership.memberIds) delete context.assignments[id];
    } else if (intent.kind === "select") {
      if (
        !membership.candidates.some((candidate) =>
          sameHall(candidate, intent.hall),
        )
      )
        throw new Error("選択したホールは現在の配置に適合しません。");
      for (const id of membership.memberIds)
        context.assignments[id] = intent.hall;
    } else if (
      !previous ||
      membershipShareKey(previous, input.map) !== membership.sharedKey
    ) {
      const destination = referenceMembership(item, {
        ...input,
        context,
        items: input.items.filter((other) => other.id !== item.id),
      });
      const original = context.assignments[item.id];
      if (destination.reason === "manual" && destination.hall)
        context.assignments[item.id] = destination.hall;
      else if (
        original &&
        !membership.candidates.some((candidate) =>
          sameHall(candidate, original),
        )
      )
        delete context.assignments[item.id];
    }
    return context;
  } catch (error) {
    return error as Error;
  }
}

const attempt = <T>(run: () => T): T | Error => {
  try {
    return run();
  } catch (error) {
    return error as Error;
  }
};
const comparable = (value: unknown) =>
  value instanceof Error ? { error: value.message } : value;

// 決まった種から作る乱数。実行のたびに、同じ並びになる。
const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
};

const dayMap = (): DayMapData => ({
  cells: [],
  mergedCells: [],
  maxRow: 12,
  maxCol: 12,
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 3,
      endCol: 6,
      numberCells: [1, 2, 3, 4, 5, 6].map((value) => ({
        row: 2,
        col: value,
        value,
      })),
    },
    {
      name: "B",
      startRow: 5,
      startCol: 1,
      endRow: 7,
      endCol: 6,
      numberCells: [1, 2, 3, 4, 5, 6].map((value) => ({
        row: 6,
        col: value,
        value,
      })),
    },
  ],
});
const hallDefinitions: HallDefinition[] = [
  {
    id: "east",
    name: "東館",
    vertices: [
      { row: 1, col: 1 },
      { row: 1, col: 3 },
      { row: 7, col: 3 },
      { row: 7, col: 1 },
    ],
  },
  {
    id: "west",
    name: "西館",
    vertices: [
      { row: 1, col: 3 },
      { row: 1, col: 6 },
      { row: 7, col: 6 },
      { row: 7, col: 3 },
    ],
  },
  { id: "annex", name: "別館", vertices: [], blockNames: ["C", "A"] },
];

const days = ["1日目", " 1日目　", "2日目"];
const blocks = ["A", "B", "C", "a"];
const numbers = ["01a", "01b", "02", "3", "04ab", "5", "6", "x"];

function scenario(seed: number, count: number) {
  const next = random(seed);
  const pick = <T>(values: readonly T[]) =>
    values[Math.floor(next() * values.length)];
  const items: ShoppingItem[] = Array.from({ length: count }, (_, index) => ({
    // 同じ ID が2回出る場合も含める。
    id: next() < 0.08 && index > 0 ? `item-${index - 1}` : `item-${index}`,
    circle: `c${index}`,
    title: `t${index}`,
    block: pick(blocks),
    number: pick(numbers),
    eventDate: pick(days),
    quantity: 1,
    price: 0,
    purchaseStatus: "None",
    remarks: "",
  }));
  const maps = { "1日目マップ": dayMap() };
  const resolved = resolveDayMap(maps, "1日目");
  const mapChoices: MapResolution[] = [
    resolved,
    { status: "none", candidates: [] },
    { status: "selection-required", candidates: ["x", "y"] },
  ];
  const map = pick(mapChoices);
  const halls = getContextHalls(
    { "1日目マップ": hallDefinitions },
    "1日目",
    map.status === "resolved" ? "1日目マップ" : null,
  );
  const allHalls = getContextHalls(
    { "1日目マップ": hallDefinitions },
    "1日目",
    "1日目マップ",
  );
  const context = createVisitContext();
  for (const member of items)
    if (next() < 0.3) context.assignments[member.id] = pick(allHalls).ref;
  const day = pick(days);
  return { items, day, map, halls, context, allHalls, next, pick };
}

describe("所属判定の索引の使い回し（段階13）", () => {
  it("索引を渡しても渡さなくても、変更前の手順と同じ判定になる", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { items, day, map, halls, context } = scenario(seed, 24);
      const input = { items, day, map, halls, context };
      const index = createMembershipIndex(input);
      const shared = createMembershipResolver(input, index);
      const outsider: ShoppingItem = { ...items[0], id: "outsider" };
      for (const member of [...items, outsider]) {
        const expected = referenceMembership(member, input);
        expect(resolveMembership(member, input)).toEqual(expected);
        expect(resolveMembership(member, input, index)).toEqual(expected);
        // 1つの判定器を使い回すのは、その日の品目に対してだけである（変更前と同じ）。
        if (index.dayMembers.includes(member))
          expect(shared(member)).toEqual(expected);
      }
    }
  });

  it("所属の指定を当てはめた結果が、変更前の手順と同じになる", () => {
    for (let seed = 101; seed <= 160; seed++) {
      const { items, day, map, halls, context, allHalls, next, pick } =
        scenario(seed, 18);
      const input = { items, day, map, halls, context };
      const index = createMembershipIndex(input);
      for (const member of items) {
        const intents: HallSelectionIntent[] = [
          { kind: "unchanged" },
          { kind: "automatic" },
          { kind: "select", hall: pick(allHalls).ref },
        ];
        const previousChoices = [
          undefined,
          member,
          { ...member, number: pick(numbers), block: pick(blocks) },
        ];
        for (const intent of intents) {
          const previous = previousChoices[Math.floor(next() * 3)];
          const before = structuredClone(context);
          const expected = comparable(
            referenceApply(member, previous, intent, input),
          );
          expect(
            comparable(
              attempt(() =>
                applyMembershipIntent(member, previous, intent, input),
              ),
            ),
          ).toEqual(expected);
          expect(
            comparable(
              attempt(() =>
                applyMembershipIntent(member, previous, intent, input, index),
              ),
            ),
          ).toEqual(expected);
          // 渡した保存先は、書き換えない。
          expect(context).toEqual(before);
        }
      }
    }
  });

  it("保存先が変わっても、同じ索引で、変更前の手順と同じ判定になる", () => {
    const { items, day, map, halls, context, allHalls } = scenario(7, 30);
    const input = { items, day, map, halls, context };
    const index = createMembershipIndex(input);
    for (const member of items) {
      const changed = structuredClone(context);
      changed.assignments[member.id] = allHalls[0].ref;
      const changedInput = { ...input, context: changed };
      for (const other of items)
        expect(resolveMembership(other, changedInput, index)).toEqual(
          referenceMembership(other, changedInput),
        );
    }
  });

  it("別の品目・別の日付・別のマップのために作った索引は、使わない", () => {
    const { items, map, halls, context } = scenario(3, 20);
    const input = { items, day: "1日目", map, halls, context };
    const otherItems = createMembershipIndex({ ...input, items: [...items] });
    const otherDay = createMembershipIndex({ ...input, day: "2日目" });
    const otherMap = createMembershipIndex({
      ...input,
      map:
        map.status === "resolved"
          ? { ...map, data: dayMap() }
          : resolveDayMap({ "1日目マップ": dayMap() }, "1日目"),
    });
    const shorter = { ...input, items: items.slice(0, 10) };
    for (const index of [otherItems, otherDay, otherMap])
      for (const member of items) {
        expect(resolveMembership(member, input, index)).toEqual(
          referenceMembership(member, input),
        );
        expect(resolveMembership(member, shorter, index)).toEqual(
          referenceMembership(member, shorter),
        );
      }
  });

  it("索引は、その日の品目を、一覧の並びのまま持つ", () => {
    const { items, map } = scenario(11, 40);
    for (const day of days) {
      const index = createMembershipIndex({ items, day, map });
      expect(index.dayMembers).toEqual(
        items.filter((member) => sameDay(member.eventDate, day)),
      );
    }
  });
});
