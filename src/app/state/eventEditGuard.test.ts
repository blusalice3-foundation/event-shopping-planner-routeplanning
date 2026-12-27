import { describe, expect, it, vi } from "vitest";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";
import type { ShoppingItem } from "../../types/item";
import { semanticEqual } from "../../utils/semanticEquality";
import {
  findBlockedEvent,
  findBlockedEventDelete,
  findBlockedEventReplace,
  findBlockedItemChange,
  findBlockedStoreChange,
} from "./eventEditGuard";

const guard = (...names: string[]): EventEditGuardPort => ({
  blockedEventNames: () => new Set(names),
  blockedReason: (name) => `${name}は編集できません`,
});

describe("findBlockedEvent", () => {
  it("finds the first read-only event among the named ones", () => {
    expect(findBlockedEvent(guard("共有"), ["別", "共有"])).toEqual({
      eventName: "共有",
      reason: "共有は編集できません",
    });
  });

  it("finds nothing without a guard, a blocked event or a match", () => {
    expect(findBlockedEvent(undefined, ["共有"])).toBeNull();
    expect(findBlockedEvent(guard(), ["共有"])).toBeNull();
    expect(findBlockedEvent(guard("共有"), ["別", null, undefined])).toBeNull();
  });
});

// 監査 2026-12-27 の2番：イベントの全体の置き換え（同名で置換）を、入口で断る。
describe("findBlockedEventReplace", () => {
  const replaceGuard = (...names: string[]): EventEditGuardPort => ({
    ...guard(),
    eventReplaceBlockedReason: (name) =>
      names.includes(name) ? `${name}は置き換えできません` : null,
  });

  it("finds the first event that cannot be replaced as a whole", () => {
    expect(
      findBlockedEventReplace(replaceGuard("共有"), ["別", "共有"]),
    ).toEqual({ eventName: "共有", reason: "共有は置き換えできません" });
  });

  it("finds nothing without a guard, without the question, or without a match", () => {
    expect(findBlockedEventReplace(undefined, ["共有"])).toBeNull();
    expect(findBlockedEventReplace(guard("共有"), ["共有"])).toBeNull();
    expect(findBlockedEventReplace(replaceGuard("共有"), ["別"])).toBeNull();
    expect(findBlockedEventReplace(replaceGuard("共有"), undefined)).toBeNull();
  });
});

// 監査 2026-12-27（2回目）の3番：共有が続いているイベントの削除を、入口で断る。
describe("findBlockedEventDelete", () => {
  const deleteGuard = (...names: string[]): EventEditGuardPort => ({
    ...guard(),
    eventDeleteBlockedReason: (name) =>
      names.includes(name) ? `${name}は削除できません` : null,
  });

  it("finds the first event that cannot be deleted", () => {
    expect(findBlockedEventDelete(deleteGuard("共有"), ["別", "共有"])).toEqual(
      { eventName: "共有", reason: "共有は削除できません" },
    );
  });

  it("finds nothing without a guard, without the question, or without a match", () => {
    expect(findBlockedEventDelete(undefined, ["共有"])).toBeNull();
    expect(findBlockedEventDelete(guard("共有"), ["共有"])).toBeNull();
    expect(findBlockedEventDelete(deleteGuard("共有"), ["別"])).toBeNull();
    expect(findBlockedEventDelete(deleteGuard("共有"), undefined)).toBeNull();
    expect(
      findBlockedEventDelete(deleteGuard("共有"), [null, undefined]),
    ).toBeNull();
  });
});

describe("findBlockedStoreChange", () => {
  const change = (
    store: string,
    previous: unknown,
    next: unknown,
    names = ["共有"],
  ) =>
    findBlockedStoreChange(
      guard(...names),
      store,
      previous,
      next,
      semanticEqual,
    );

  it("reports a change of a read-only event's content", () => {
    expect(
      change(
        "eventLists",
        { 共有: [{ id: "a", remarks: "" }], 別: [] },
        { 共有: [{ id: "a", remarks: "メモ" }], 別: [] },
      ),
    ).toEqual({ eventName: "共有", reason: "共有は編集できません" });
  });

  it("reports adding or removing a read-only event", () => {
    expect(
      change("eventLists", { 別: [] }, { 別: [], 共有: [] }),
    ).not.toBeNull();
    expect(
      change("eventLists", { 別: [], 共有: [] }, { 別: [] }),
    ).not.toBeNull();
  });

  // 共有中のeventだけを編集不可にする。他のeventは編集できる。
  it("lets a change of another event through", () => {
    expect(
      change(
        "eventLists",
        { 共有: [{ id: "a" }], 別: [{ id: "b", remarks: "" }] },
        { 共有: [{ id: "a" }], 別: [{ id: "b", remarks: "メモ" }] },
      ),
    ).toBeNull();
  });

  it("compares content, not object identity or key order", () => {
    expect(
      change(
        "eventLists",
        { 共有: [{ id: "a", remarks: "" }] },
        { 共有: [{ remarks: "", id: "a" }] },
      ),
    ).toBeNull();
  });

  it.each(["dayModes", "mapRotationSettings", "mapViewportSettings"])(
    "lets the view state %s of a read-only event through",
    (store) => {
      expect(
        change(
          store,
          { 共有: { "1日目": "edit" } },
          { 共有: { "1日目": "execute" } },
        ),
      ).toBeNull();
    },
  );

  it.each([
    "eventLists",
    "eventMetadata",
    "executeModeItems",
    "mapData",
    "routeSettings",
    "hallDefinitions",
    "hallRouteSettings",
    "eventConsistency",
  ])("guards the content store %s", (store) => {
    expect(
      change(store, { 共有: { a: 1 } }, { 共有: { a: 2 } }),
    ).not.toBeNull();
  });

  it("reports nothing without a guard or a blocked event", () => {
    const before = { 共有: [1] };
    const after = { 共有: [2] };
    expect(
      findBlockedStoreChange(
        undefined,
        "eventLists",
        before,
        after,
        semanticEqual,
      ),
    ).toBeNull();
    expect(change("eventLists", before, after, [])).toBeNull();
    expect(change("eventLists", before, before)).toBeNull();
  });

  it("treats event names as plain keys", () => {
    expect(
      change("eventLists", {}, { 別: [] }, ["constructor", "__proto__"]),
    ).toBeNull();
  });
});

describe("findBlockedItemChange", () => {
  const item = (id: string, title = id): ShoppingItem =>
    ({ id, title }) as ShoppingItem;
  const checking = (over: Partial<EventEditGuardPort> = {}) => {
    const single = vi.fn<
      NonNullable<EventEditGuardPort["itemChangeBlockedReason"]>
    >(() => null);
    const additions = vi.fn<
      NonNullable<EventEditGuardPort["itemAdditionsBlockedReason"]>
    >(() => null);
    const port: EventEditGuardPort = {
      ...guard(),
      itemChangeBlockedReason: single,
      itemAdditionsBlockedReason: additions,
      ...over,
    };
    return { port, single, additions };
  };
  const a = item("a");
  const b = item("b");

  it("asks for every changed, added and removed item, and for the additions once", () => {
    const { port, single, additions } = checking();
    const x = item("x");
    const y = item("y");
    const changed = item("a", "改題");
    expect(
      findBlockedItemChange(port, "共有", [a, b], [changed, x, y]),
    ).toBeNull();
    expect(single.mock.calls).toEqual([
      ["共有", a, changed],
      ["共有", null, x],
      ["共有", null, y],
      ["共有", b, null],
    ]);
    expect(additions.mock.calls).toEqual([["共有", [x, y]]]);
  });

  it("does not ask about additions when the save adds nothing", () => {
    const { port, additions } = checking();
    expect(
      findBlockedItemChange(port, "共有", [a, b], [item("a", "改題")]),
    ).toBeNull();
    expect(findBlockedItemChange(port, "共有", [a, b], [a, b])).toBeNull();
    expect(additions).not.toHaveBeenCalled();
  });

  it("refuses the save with the reason given for its additions", () => {
    const { port } = checking({
      itemAdditionsBlockedReason: (_name, added) =>
        added.length > 1 ? "1件ずつ追加してください" : null,
    });
    expect(findBlockedItemChange(port, "共有", [a], [a, item("x")])).toBeNull();
    expect(
      findBlockedItemChange(port, "共有", [a], [a, item("x"), item("y")]),
    ).toEqual({ eventName: "共有", reason: "1件ずつ追加してください" });
  });

  // 1件ずつの検査で断られた保存では、追加の検査（通したら「追加した」と覚える）を呼ばない。
  it("does not ask about the additions of a save that is refused for one item", () => {
    const { port, additions } = checking({
      itemChangeBlockedReason: (_name, previous, next) =>
        previous && !next ? "削除できません" : null,
    });
    expect(findBlockedItemChange(port, "共有", [a, b], [a, item("x")])).toEqual(
      { eventName: "共有", reason: "削除できません" },
    );
    expect(additions).not.toHaveBeenCalled();
  });

  it("works with a guard that does not look at additions", () => {
    const { port, single } = checking({
      itemAdditionsBlockedReason: undefined,
    });
    expect(findBlockedItemChange(port, "共有", [a], [a, item("x")])).toBeNull();
    expect(single).toHaveBeenCalledOnce();
  });

  it("looks at nothing without a guard, or for an event that appears or goes as a whole", () => {
    const { port, single, additions } = checking();
    expect(findBlockedItemChange(undefined, "共有", [a], [b])).toBeNull();
    expect(findBlockedItemChange(port, "共有", undefined, [a])).toBeNull();
    expect(findBlockedItemChange(port, "共有", [a], undefined)).toBeNull();
    expect(single).not.toHaveBeenCalled();
    expect(additions).not.toHaveBeenCalled();
  });
});
