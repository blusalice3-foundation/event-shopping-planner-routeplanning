import { describe, expect, it } from "vitest";
import {
  describeRoomSync,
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
