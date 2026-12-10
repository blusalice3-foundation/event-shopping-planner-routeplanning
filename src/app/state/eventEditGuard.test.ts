import { describe, expect, it } from "vitest";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";
import { semanticEqual } from "../../utils/semanticEquality";
import { findBlockedEvent, findBlockedStoreChange } from "./eventEditGuard";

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
