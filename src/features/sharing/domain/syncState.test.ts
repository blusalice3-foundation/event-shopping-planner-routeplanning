import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_SYNC_STATE,
  ITEM_ADDED_BY_GONE_TEXT,
  ITEM_ADDED_BY_SELF_TEXT,
  SEND_BEFORE_LEAVING_MS,
  describeItemAddedBy,
  describeRoomSync,
  itemAddedByMemberText,
  roomCanSendNow,
  waitForRoomSent,
  type RoomSyncSource,
  type SyncAttention,
  type RoomMapShareView,
  type RoomRouteShareView,
  type RoomSyncView,
} from "./syncState";

const MAPS: RoomMapShareView = {
  working: false,
  done: 0,
  total: 0,
  unsent: false,
  problems: [],
  settled: true,
};
const ROUTES: RoomRouteShareView = {
  unsent: false,
  problem: null,
  watched: new Map(),
  restoreDays: [],
};
const room = (patch: Partial<RoomSyncView> = {}): RoomSyncView => ({
  roomId: "room",
  eventName: "イベント",
  role: "host",
  uid: "host",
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
  maps: MAPS,
  routes: ROUTES,
  ...patch,
});

// 地図、ホール、日ごとの設定、回る順番がサーバーと合っていない間は、「同期済み」と
// 表示しない（SHR-SYNC-008 と同じ考え方）。購入の記録の状態を先に示す。
describe("the one line of a room, with its maps and routes", () => {
  it("is in sync when the records, the maps and the routes are in order", () => {
    expect(describeRoomSync(room())).toMatchObject({
      tone: "synced",
      label: "同期済み",
    });
    // A session that shares no maps and routes says the same.
    expect(
      describeRoomSync(room({ maps: undefined, routes: undefined })),
    ).toMatchObject({ tone: "synced", label: "同期済み" });
  });

  it("says that maps are being sent or received", () => {
    const working = { ...MAPS, working: true, done: 1, total: 2 };
    expect(describeRoomSync(room({ maps: working }))).toMatchObject({
      tone: "working",
      label: "地図を送信中",
    });
    expect(
      describeRoomSync(room({ role: "member", maps: working })),
    ).toMatchObject({ tone: "working", label: "地図を受信中" });
  });

  it("does not say in sync while a change of maps or of a route is not sent", () => {
    for (const patch of [
      { maps: { ...MAPS, unsent: true } },
      { routes: { ...ROUTES, unsent: true } },
    ]) {
      const line = describeRoomSync(room(patch));
      expect(line).toMatchObject({ tone: "working", label: "未送信あり" });
      expect(line.detail).toContain("購入の記録は");
    }
  });

  it("asks for a look when something could not be sent or taken in", () => {
    for (const patch of [
      { maps: { ...MAPS, problems: ["地図「A」を取り込めません。"] } },
      { routes: { ...ROUTES, problem: "回る順番を送れません。" } },
      // What needs a look comes before what is only waiting.
      {
        maps: { ...MAPS, unsent: true, working: true, problems: ["x"] },
      },
    ]) {
      const line = describeRoomSync(room(patch));
      expect(line).toMatchObject({
        tone: "attention",
        label: "地図・回る順番を確認",
      });
      expect(line.detail).toContain("購入の記録の共有は続いています");
    }
  });

  // 1番（2026-12-25）：host の別の端末が room を書き換えた後の問いは、未送信や問題より先に出す。
  it("asks the host to choose while the room and the device hold other maps", () => {
    const line = describeRoomSync(
      room({
        maps: {
          ...MAPS,
          unsent: true,
          problems: ["x"],
          overwriteQuestion: true,
        },
      }),
    );
    expect(line).toMatchObject({
      tone: "attention",
      label: "地図の内容を選択",
    });
    expect(line.detail).toContain("どちらを残すかを選んでください");
    expect(line.detail).toContain("購入の記録の共有は続いています");
  });

  // SHR-DEC-143：前の版で作られたroomには、「アプリを更新してから」と言わない。
  it("names a room of an earlier version as such when it stopped for it", () => {
    const line = describeRoomSync(
      room({ phase: "stopped", stopCode: "room_outdated" }),
    );
    expect(line).toMatchObject({ tone: "attention", label: "共有停止中" });
    expect(line.detail).toContain(
      "この共有ルームは、前の版のアプリで作られたため、いまのアプリでは続けられません。作成した人が「共有を終了する」で終了してから、新しく共有を始めてください。この端末のイベントは、そのまま残ります。",
    );
    expect(line.detail).not.toContain("アプリを更新してから");
    // An app that is behind the server still hears that it must be updated.
    expect(
      describeRoomSync(
        room({ phase: "stopped", stopCode: "protocol_mismatch" }),
      ).detail,
    ).toContain("アプリを更新してから、もう一度お試しください。");
  });

  it("shows the state of the purchase records first", () => {
    const troubled = {
      maps: { ...MAPS, unsent: true, problems: ["x"] },
      routes: { ...ROUTES, unsent: true },
    };
    expect(
      describeRoomSync(room({ ...troubled, phase: "reconnecting" })),
    ).toMatchObject({ tone: "offline", label: "接続待ち" });
    expect(
      describeRoomSync(room({ ...troubled, phase: "starting" })),
    ).toMatchObject({ tone: "working", label: "確認中" });
    expect(
      describeRoomSync(room({ ...troubled, pendingCount: 2 })),
    ).toMatchObject({ tone: "working", label: "送信中 2件" });
    expect(
      describeRoomSync(room({ ...troubled, phase: "stopped" })),
    ).toMatchObject({ tone: "attention", label: "共有停止中" });
  });
});

// M5（SHR-SYNC-008、SHR-UX-001）：結果が分からない変更を、成功にも、ただの未送信にも
// 見せない。
describe("a change that was sent and got no answer", () => {
  it("is named as such while the server cannot be reached", () => {
    const line = describeRoomSync(
      room({ phase: "reconnecting", pendingCount: 3, unknownCount: 1 }),
    );
    expect(line).toMatchObject({
      tone: "offline",
      label: "接続待ち（未送信 2件・結果不明 1件）",
    });
    expect(line.detail).toContain("届いたかどうかを確かめられていない");
    expect(
      describeRoomSync(
        room({ phase: "reconnecting", pendingCount: 1, unknownCount: 1 }),
      ).label,
    ).toBe("接続待ち（結果不明 1件）");
    expect(
      describeRoomSync(room({ phase: "reconnecting", pendingCount: 2 })).label,
    ).toBe("接続待ち（未送信 2件）");
  });

  it("is neither in sync nor simply being sent while the room is live", () => {
    const line = describeRoomSync(room({ pendingCount: 2, unknownCount: 1 }));
    expect(line).toMatchObject({
      tone: "working",
      label: "結果を確認中（結果不明 1件）",
    });
    expect(line.label).not.toContain("同期済み");
    expect(line.label).not.toContain("送信中");
  });
});

describe("waiting because the free quota ran out (plan 9.3 No. 3)", () => {
  it("says so, with what waits", () => {
    const waiting = { phase: "reconnecting" as const, quotaRetryAt: 9_000 };
    const line = describeRoomSync(room(waiting));
    expect(line).toMatchObject({ tone: "offline", label: "上限のため待機中" });
    expect(line.detail).toContain("上限に達した");
    expect(line.detail).toContain("約10分ごと");
    expect(
      describeRoomSync(room({ ...waiting, pendingCount: 2, unknownCount: 1 }))
        .label,
    ).toBe("上限のため待機中（未送信 1件・結果不明 1件）");
  });
});

describe("a room that stopped", () => {
  it("says what was not sent, and that it is still on the device", () => {
    const line = describeRoomSync(
      room({ phase: "stopped", stopCode: "sharing_disabled", pendingCount: 2 }),
    );
    expect(line.detail).toContain("送っていない変更が2件あります");
    expect(line.detail).toContain("この端末のイベントには残っています");
    // The switch may open again: no way out is suggested.
    expect(line.detail).not.toContain("Excel形式で出力");
  });

  it.each([
    "room_closed",
    "room_expired",
    "room_not_found",
    "member_inactive",
  ] as const)(
    "names the ways on after %s: the event stays, and it can be exported",
    (stopCode) => {
      const detail = describeRoomSync(
        room({ phase: "stopped", stopCode }),
      ).detail;
      expect(detail).toContain("そのまま見たり、変更したりできます");
      expect(detail).toContain("「Excel形式で出力」");
    },
  );
});

// 計画5.6（2026-12-14の決定）：退出と、結び付けの解除は、送れる場面では、未送信を送ってから行う。
describe("waiting until a room has sent what it holds", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const source = (first: RoomSyncView | null) => {
    let current = first;
    const listeners = new Set<() => void>();
    const view: RoomSyncSource = {
      getSyncState: () => ({
        ...EMPTY_SYNC_STATE,
        rooms: current ? [current] : [],
      }),
      subscribeSync(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    return {
      view,
      listeners,
      publish(next: RoomSyncView | null) {
        current = next;
        for (const listener of [...listeners]) listener();
      },
    };
  };
  const question = { itemId: "a" } as SyncAttention;

  it("says which rooms can send now", () => {
    expect(roomCanSendNow(room({ phase: "live" }))).toBe(true);
    expect(roomCanSendNow(room({ phase: "starting" }))).toBe(true);
    expect(roomCanSendNow(room({ phase: "reconnecting" }))).toBe(false);
    expect(roomCanSendNow(room({ phase: "stopped" }))).toBe(false);
    expect(roomCanSendNow(undefined)).toBe(false);
  });

  it("is over at once when nothing is left to send", async () => {
    const s = source(room({ pendingCount: 0 }));
    await expect(waitForRoomSent(s.view, "room")).resolves.toBe(true);
    expect(s.listeners.size).toBe(0);
  });

  it("goes on when the last change has been confirmed", async () => {
    const s = source(room({ pendingCount: 2, unknownCount: 1 }));
    const waiting = waitForRoomSent(s.view, "room");
    s.publish(room({ pendingCount: 1 }));
    s.publish(room({ pendingCount: 0 }));
    await expect(waiting).resolves.toBe(true);
    expect(s.listeners.size).toBe(0);
  });

  it("gives up when the room loses the connection or stops", async () => {
    const lost = source(room({ pendingCount: 1 }));
    const first = waitForRoomSent(lost.view, "room");
    lost.publish(room({ pendingCount: 1, phase: "reconnecting" }));
    await expect(first).resolves.toBe(false);

    const ended = source(room({ pendingCount: 1 }));
    const second = waitForRoomSent(ended.view, "room");
    ended.publish(
      room({ pendingCount: 1, phase: "stopped", stopCode: "room_closed" }),
    );
    await expect(second).resolves.toBe(false);

    const gone = source(room({ pendingCount: 1 }));
    const third = waitForRoomSent(gone.view, "room");
    gone.publish(null);
    await expect(third).resolves.toBe(false);
  });

  it("gives up when a change turns into a question for the user", async () => {
    const s = source(room({ pendingCount: 1, attention: [question] }));
    const waiting = waitForRoomSent(s.view, "room");
    // The change was refused: it is no longer waiting, but it was not sent.
    s.publish(
      room({
        pendingCount: 0,
        attention: [question, { itemId: "b" } as SyncAttention],
      }),
    );
    await expect(waiting).resolves.toBe(false);
  });

  it("gives up after the time it is given", async () => {
    vi.useFakeTimers();
    const s = source(room({ pendingCount: 1 }));
    let result: boolean | null = null;
    void waitForRoomSent(s.view, "room").then((sent) => {
      result = sent;
    });
    await vi.advanceTimersByTimeAsync(SEND_BEFORE_LEAVING_MS - 1);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(s.listeners.size).toBe(0);
  });
});

// SHR-ADD-009：品目の編集dialogの「追加した人」の1行。
describe("who added an item, as the edit dialog says it", () => {
  const members = [
    { uid: "host", nickname: "ほすと" },
    { uid: "member", nickname: "げすと" },
  ] as unknown as RoomSyncView["members"];
  const view = (patch: Partial<RoomSyncView> = {}): RoomSyncView =>
    room({
      role: "member",
      uid: "member",
      members,
      creators: new Map([
        ["hosts", "host"],
        ["mine", "member"],
        ["gone", "left-the-room"],
      ]),
      ownItemIds: new Set(["mine", "unsent"]),
      ...patch,
    });

  it("names the member by the nickname, and the user as the user", () => {
    expect(describeItemAddedBy(view(), "hosts")).toBe("追加した人: ほすとさん");
    expect(describeItemAddedBy(view(), "mine")).toBe("追加した人: 自分");
    expect(ITEM_ADDED_BY_SELF_TEXT).toBe("追加した人: 自分");
    expect(itemAddedByMemberText("A")).toBe("追加した人: Aさん");
  });

  it("says so when who added it is not in the room now", () => {
    expect(describeItemAddedBy(view(), "gone")).toBe(
      "追加した人: いまは参加していない人",
    );
    expect(ITEM_ADDED_BY_GONE_TEXT).toBe("追加した人: いまは参加していない人");
  });

  it("takes an add of this device the server has not answered as the user's", () => {
    expect(describeItemAddedBy(view(), "unsent")).toBe("追加した人: 自分");
  });

  it("says nothing while it is not known", () => {
    // An item the server has no creator for, an item that is not the room's.
    expect(describeItemAddedBy(view(), "unknown")).toBeNull();
    expect(
      describeItemAddedBy(view({ creators: undefined }), "hosts"),
    ).toBeNull();
    expect(describeItemAddedBy(undefined, "hosts")).toBeNull();
  });

  it("names a member's item on the host's device", () => {
    const host = view({ role: "host", uid: "host", ownItemIds: undefined });
    expect(describeItemAddedBy(host, "mine")).toBe("追加した人: げすとさん");
    expect(describeItemAddedBy(host, "hosts")).toBe("追加した人: 自分");
  });
});
