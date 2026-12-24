/**
 * What the screens read for a member's own items (plan chapter 11, stage
 * 2): whether an item is the account's own, row by row, and whether the
 * member can add now. The screens that read them (stage 3) are tested in
 * `components/SharingMemberItemEntry.integration.test.tsx`.
 */
import { act, render, renderHook, screen } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ItemEntryScope } from "../../../app/ports/ItemEntryRulesPort";
import {
  ItemEntryRulesContext,
  entryItemRefused,
  entryRefused,
  useItemEntryOwned,
  useItemEntryStanding,
} from "../../../app/state/itemEntryRules";
import type { HandoffDocument } from "../domain/handoffs";
import {
  MEMBER_ADD_OWN_LIMIT_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
} from "../domain/itemChangeGuard";
import { sharedItemEntryRules } from "../domain/itemEntryRules";
import {
  EMPTY_SYNC_STATE,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import {
  sharedOwnItems,
  useMemberAddState,
  type SharingSyncSource,
} from "./useSharingBridgeState";

const EVENT = "即売会";

const roomView = (patch: Partial<RoomSyncView> = {}): RoomSyncView => ({
  roomId: "room-1",
  eventName: EVENT,
  role: "member",
  uid: "uid-a",
  phase: "live",
  stopCode: null,
  linkStop: null,
  pendingCount: 0,
  unknownCount: 0,
  isolatedCount: 0,
  quotaRetryAt: null,
  attention: [],
  members: [],
  marks: new Map(),
  lastConfirmedAt: 1,
  ownItemIds: new Set(),
  memberAdd: "open",
  ...patch,
});

/** A sync session whose state the test sets. */
function fakeSource(...rooms: RoomSyncView[]) {
  let state: SharingSyncState = { ...EMPTY_SYNC_STATE, rooms };
  const listeners = new Set<() => void>();
  const source: SharingSyncSource = {
    getSyncState: () => state,
    subscribeSync(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    listenerCount: () => listeners.size,
    show(...next: RoomSyncView[]): void {
      state = { ...EMPTY_SYNC_STATE, rooms: next };
      for (const listener of [...listeners]) listener();
    },
  };
}

function Row({ itemId }: { itemId: string }): ReactElement {
  const own = useItemEntryOwned(itemId);
  const draws = useRef(0);
  draws.current += 1;
  return (
    <li data-testid={itemId} data-draws={draws.current}>
      {own ? "own" : "other"}
    </li>
  );
}

const rows = (scope: ItemEntryScope | null) =>
  render(
    <ItemEntryRulesContext.Provider value={scope}>
      <ul>
        <Row itemId="a" />
        <Row itemId="x" />
      </ul>
    </ItemEntryRulesContext.Provider>,
  );
const draws = (itemId: string): number =>
  Number(screen.getByTestId(itemId).dataset.draws);

describe("sharedOwnItems", () => {
  // SHR-ADD-004：自分が追加したitemを、itemごとに答える。
  it("answers for the items of the event's room, as the sync session holds them", () => {
    const fake = fakeSource(roomView({ ownItemIds: new Set(["x"]) }));
    const own = sharedOwnItems(EVENT, fake.source);
    expect(own.has("x")).toBe(true);
    expect(own.has("a")).toBe(false);
    // ほかのeventのroom、hostの端末（区別が無い）、追っていないeventは、どれも「自分のitemではない」。
    expect(sharedOwnItems("夏", fake.source).has("x")).toBe(false);
    fake.show(roomView({ role: "host", ownItemIds: undefined }));
    expect(own.has("x")).toBe(false);
    fake.show();
    expect(own.has("x")).toBe(false);
  });

  it("tells its listeners when the sync session changes, until they leave", () => {
    const fake = fakeSource(roomView());
    const listener = vi.fn();
    const leave = sharedOwnItems(EVENT, fake.source).subscribe(listener);
    fake.show(roomView({ ownItemIds: new Set(["x"]) }));
    expect(listener).toHaveBeenCalledOnce();
    leave();
    expect(fake.listenerCount()).toBe(0);
    fake.show(roomView());
    expect(listener).toHaveBeenCalledOnce();
  });
});

// SHR-DEC-262、267：受け取って持っているitem（受託中・引継済）を、itemごとに答える。
describe("the items a member holds for another", () => {
  const record = (itemId: string): HandoffDocument => ({
    handoffId: `uid-h_${itemId}`,
    itemId,
    dayKey: "1日目",
    holderUid: "uid-h",
    takerUid: "uid-a",
    kind: "takeover",
    status: "accepted",
    createdByUid: "uid-a",
    respondedByUid: "uid-a",
    holderKept: false,
    rowVersion: 1,
    createdAt: 1,
    updatedAt: 1,
  });
  const handoffs = (
    entrusted: string[],
    leaving: string[] = [],
  ): RoomSyncView["handoffs"] =>
    ({
      entrusted: entrusted.map(record),
      leaving: new Set(leaving),
    }) as unknown as RoomSyncView["handoffs"];

  it("are the ones held in trust and not dealt with, as the sync session holds them", () => {
    const fake = fakeSource(
      roomView({ handoffs: handoffs(["x", "y"], ["y"]) }),
    );
    const own = sharedOwnItems(EVENT, fake.source);
    expect(own.holds?.("x")).toBe(true);
    // Dealt with on this device, though the server is not told yet.
    expect(own.holds?.("y")).toBe(false);
    expect(own.holds?.("a")).toBe(false);
    expect(own.has("x")).toBe(false);
    expect(sharedOwnItems("夏", fake.source).holds?.("x")).toBe(false);
    fake.show(roomView());
    expect(own.holds?.("x")).toBe(false);
    fake.show();
    expect(own.holds?.("x")).toBe(false);
  });

  function Standing({ itemId }: { itemId: string }): ReactElement {
    const standing = useItemEntryStanding(itemId);
    const draws = useRef(0);
    draws.current += 1;
    return (
      <li data-testid={itemId} data-draws={draws.current}>
        {standing}
      </li>
    );
  }

  it("draw again only the row whose standing changed", () => {
    const held = handoffs(["x"]);
    const fake = fakeSource(roomView());
    const scope: ItemEntryScope = {
      rules: sharedItemEntryRules("member", "open"),
      refuse: vi.fn(),
      ownItems: sharedOwnItems(EVENT, fake.source),
    };
    render(
      <ItemEntryRulesContext.Provider value={scope}>
        <ul>
          <Standing itemId="a" />
          <Standing itemId="x" />
        </ul>
      </ItemEntryRulesContext.Provider>,
    );
    expect(screen.getByTestId("x")).toHaveTextContent("other");
    const before = { a: draws("a"), x: draws("x") };

    act(() => fake.show(roomView({ handoffs: held })));
    expect(screen.getByTestId("x")).toHaveTextContent("held");
    expect(screen.getByTestId("a")).toHaveTextContent("other");
    expect(draws("x")).toBe(before.x + 1);
    expect(draws("a")).toBe(before.a);

    // Another change of the sync session draws no row again.
    act(() => fake.show(roomView({ handoffs: held, pendingCount: 1 })));
    expect(draws("x")).toBe(before.x + 1);
    expect(draws("a")).toBe(before.a);

    // The member's own item is its own, also while it holds it.
    act(() =>
      fake.show(roomView({ handoffs: held, ownItemIds: new Set(["x"]) })),
    );
    expect(screen.getByTestId("x")).toHaveTextContent("own");

    act(() => fake.show(roomView({ handoffs: handoffs(["x"], ["x"]) })));
    expect(screen.getByTestId("x")).toHaveTextContent("other");
  });

  it("open the content to the entry of a screen, and not the deletion", () => {
    const scope: ItemEntryScope = {
      rules: sharedItemEntryRules("member", "open"),
      refuse: vi.fn(),
    };
    expect(entryItemRefused(scope, "content", false, true)).toBe(false);
    expect(scope.refuse).not.toHaveBeenCalled();
    expect(entryItemRefused(scope, "delete", false)).toBe(true);
    expect(scope.refuse).toHaveBeenLastCalledWith(MEMBER_DELETE_REASON);
  });
});

describe("useItemEntryOwned", () => {
  // 設計19.2：追加のたびに、規則のobjectを作り直さず、一覧の全行を描き直さない。
  it("draws again only the row whose own answer changed", () => {
    const fake = fakeSource(roomView());
    const scope: ItemEntryScope = {
      rules: sharedItemEntryRules("member", "open"),
      refuse: vi.fn(),
      ownItems: sharedOwnItems(EVENT, fake.source),
    };
    rows(scope);
    expect(screen.getByTestId("x")).toHaveTextContent("other");
    const before = { a: draws("a"), x: draws("x") };

    act(() => fake.show(roomView({ ownItemIds: new Set(["x"]) })));
    expect(screen.getByTestId("x")).toHaveTextContent("own");
    expect(screen.getByTestId("a")).toHaveTextContent("other");
    expect(draws("x")).toBe(before.x + 1);
    expect(draws("a")).toBe(before.a);
    // 規則のobjectは、同じまま。
    expect(sharedItemEntryRules("member", "open")).toBe(scope.rules);

    // 同期の別の変化（購入の記録など）では、どの行も描き直さない。
    act(() =>
      fake.show(roomView({ ownItemIds: new Set(["x"]), pendingCount: 1 })),
    );
    expect(draws("x")).toBe(before.x + 1);
    expect(draws("a")).toBe(before.a);

    act(() => fake.show(roomView()));
    expect(screen.getByTestId("x")).toHaveTextContent("other");
  });

  // 自分のitemの一覧を持たない規則（閉じた規則、host）では、自分のitemは、どこにも無いものとして扱う。
  it("is false without rules, and where the rules name no own items", () => {
    const first = rows(null);
    expect(screen.getByTestId("x")).toHaveTextContent("other");
    first.unmount();
    rows({ rules: sharedItemEntryRules("member"), refuse: vi.fn() });
    expect(screen.getByTestId("x")).toHaveTextContent("other");
    expect(screen.getByTestId("a")).toHaveTextContent("other");
  });
});

describe("entryItemRefused", () => {
  // SHR-ADD-004：内容の変更と削除を、itemごとに判定する。断ったときは、理由を示す。
  it("stops a member before another's item, and lets its own through", () => {
    const scope: ItemEntryScope = {
      rules: sharedItemEntryRules("member", "open"),
      refuse: vi.fn(),
    };
    expect(entryItemRefused(scope, "content", true)).toBe(false);
    expect(entryItemRefused(scope, "delete", true)).toBe(false);
    expect(scope.refuse).not.toHaveBeenCalled();
    expect(entryItemRefused(scope, "content", false)).toBe(true);
    expect(scope.refuse).toHaveBeenLastCalledWith(MEMBER_CONTENT_REASON);
    expect(entryItemRefused(scope, "delete", false)).toBe(true);
    expect(scope.refuse).toHaveBeenLastCalledWith(MEMBER_DELETE_REASON);
    expect(entryItemRefused(null, "delete", false)).toBe(false);
  });

  // SHR-ADD-005：追加の入口は、roomの状態に合わせて開く。
  it("opens the add for a member while the room can take it", () => {
    const refuse = vi.fn();
    expect(
      entryRefused(
        { rules: sharedItemEntryRules("member", "open"), refuse },
        "add",
      ),
    ).toBe(false);
    expect(
      entryRefused(
        { rules: sharedItemEntryRules("member", "own-limit"), refuse },
        "add",
      ),
    ).toBe(true);
    expect(refuse).toHaveBeenCalledWith(MEMBER_ADD_OWN_LIMIT_REASON);
  });
});

describe("useMemberAddState", () => {
  it("follows the state of the event's room, and is null where it does not apply", () => {
    const fake = fakeSource(roomView());
    const { result, rerender } = renderHook(
      ({ eventName }: { eventName: string | null }) =>
        useMemberAddState(eventName, fake.source),
      { initialProps: { eventName: EVENT as string | null } },
    );
    expect(result.current).toBe("open");
    act(() => fake.show(roomView({ memberAdd: "own-limit" })));
    expect(result.current).toBe("own-limit");
    act(() => fake.show(roomView({ memberAdd: "unready" })));
    expect(result.current).toBe("unready");
    // hostの端末、追っていないevent、eventを開いていないとき。
    act(() => fake.show(roomView({ role: "host", memberAdd: undefined })));
    expect(result.current).toBeNull();
    act(() => fake.show(roomView({ memberAdd: "room-limit" })));
    rerender({ eventName: "夏" });
    expect(result.current).toBeNull();
    rerender({ eventName: null });
    expect(result.current).toBeNull();
    rerender({ eventName: EVENT });
    expect(result.current).toBe("room-limit");
  });
});
