/**
 * The room's document of the event's sheet (SHR-DEV-004; protocol 3.12 and
 * 5.10): only the host's devices keep it, so that another device of the
 * host can go on updating the items from the sheet.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  EVENT_NAME,
  ROOM_ID,
  createManualClock,
  createSyncDevice,
  seedRoom,
  type ManualClock,
  type SyncDevice,
  type SyncDeviceOptions,
} from "../../../test/sharingSyncHarness";
import type { EventMetadata, ShoppingItem } from "../../../types/item";
import { hostStateText, type HostStateMark } from "../domain/hostState";
import { SharingServerError } from "../domain/serverErrors";

const ITEMS: ShoppingItem[] = [shoppingItem("a"), shoppingItem("b")];
const SHEET: EventMetadata = {
  spreadsheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
  spreadsheetSheetName: "1日目",
  lastImportDate: "2026-12-05T08:42:00.000Z",
};
const NO_SHEET = {
  spreadsheetUrl: "",
  spreadsheetSheetName: "",
  lastImportDate: "",
};

let clock: ManualClock;
let world: FakeSharingWorld;

beforeEach(() => {
  clock = createManualClock();
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS);
});

const device = (
  uid: string,
  sheet: NonNullable<SyncDeviceOptions["sheet"]> = {},
): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items: ITEMS,
    sheet,
  });
const calls = (method: string): number =>
  world.calls.filter((call) => call.endsWith(` ${method}`)).length;
const setSheet = (target: SyncDevice, patch: Partial<EventMetadata>): void =>
  target.save((draft) => {
    draft.eventMetadata[EVENT_NAME] = {
      ...NO_SHEET,
      ...(draft.eventMetadata[EVENT_NAME] as EventMetadata | undefined),
      ...patch,
    };
  });

describe("the room's document of the event's sheet", () => {
  // SHR-DEV-004：表から作ったイベントを共有すると、表の場所がサーバーへ置かれる。
  it("is sent by the device that made the room", async () => {
    const a = device("host", { source: SHEET });
    await clock.settle();

    expect(world.hostStates.get(ROOM_ID)).toEqual({ ...SHEET, rowVersion: 1 });
    expect(a.hostStateMarks.get(ROOM_ID)).toEqual({
      rowVersion: 1,
      sent: hostStateText(SHEET),
    });
  });

  // SHR-DEV-004：表から作っていないイベントでは、文書を作らない。
  it("is not made for an event that has no sheet", async () => {
    device("host");
    await clock.settle();

    expect(world.hostStates.has(ROOM_ID)).toBe(false);
    expect(calls("putHostState")).toBe(0);
  });

  // SHR-DEV-004：メンバーの端末は、読みも書きもしない。
  it("is neither read nor written by a member's device", async () => {
    world.hostStates.set(ROOM_ID, { ...SHEET, rowVersion: 1 });
    const b = device("member", { source: { ...SHEET, lastImportDate: "x" } });
    await clock.settle();

    expect(calls("getHostState")).toBe(0);
    expect(calls("putHostState")).toBe(0);
    expect(b.sheetSource()?.lastImportDate).toBe("x");
    await expect(
      world.serverFor("member").getHostState(ROOM_ID),
    ).rejects.toMatchObject({ code: "not_authorized" });
  });

  // SHR-DEV-004：ルームを取り込んだホストの端末は、表の場所を受け取る。
  it("reaches a device of the host that took the room in", async () => {
    world.hostStates.set(ROOM_ID, { ...SHEET, rowVersion: 3 });
    const a2 = device("host");
    await clock.settle();

    expect(a2.sheetSource()).toEqual(SHEET);
    expect(a2.hostStateMarks.get(ROOM_ID)).toEqual({
      rowVersion: 3,
      sent: hostStateText(SHEET),
    });
    expect(calls("putHostState")).toBe(0);
  });

  // 取り込み先に選んだ既存のイベントが別の表を指していても、ルームの値にする。
  it("replaces another sheet of the event the room was taken into", async () => {
    world.hostStates.set(ROOM_ID, { ...SHEET, rowVersion: 1 });
    const a2 = device("host", {
      source: { ...SHEET, spreadsheetSheetName: "古いシート" },
    });
    await clock.settle();

    expect(a2.sheetSource()).toEqual(SHEET);
    expect(world.hostStates.get(ROOM_ID)).toEqual({ ...SHEET, rowVersion: 1 });
  });

  // 「アイテム更新」の後など、表の場所が変わると、次の版として送る。
  it("follows a change of the sheet on this device", async () => {
    const a = device("host", { source: SHEET });
    await clock.settle();
    setSheet(a, { lastImportDate: "2026-12-12T09:00:00.000Z" });
    await clock.settle();

    expect(world.hostStates.get(ROOM_ID)).toEqual({
      ...SHEET,
      lastImportDate: "2026-12-12T09:00:00.000Z",
      rowVersion: 2,
    });
    expect(a.hostStateMarks.get(ROOM_ID)?.rowVersion).toBe(2);
  });

  it("is made once an event without a sheet gets one", async () => {
    const a = device("host");
    await clock.settle();
    setSheet(a, SHEET);
    await clock.settle();

    expect(world.hostStates.get(ROOM_ID)).toEqual({ ...SHEET, rowVersion: 1 });
  });

  // 読取は、ルームを追い始めたときの 1回。品目だけの保存では、サーバーへ尋ねない。
  it("asks the server once, and not for a save of something else", async () => {
    const a = device("host", { source: SHEET });
    await clock.settle();
    expect(calls("getHostState")).toBe(1);

    a.edit("a", { remarks: "メモ" });
    await clock.settle(10_000);

    expect(calls("getHostState")).toBe(1);
    expect(calls("putHostState")).toBe(1);
  });

  // 予備の端末：起動のときに、もう一方の端末が送った値を受け取る。
  it("receives at the next start what the other device sent", async () => {
    const marks = new Map<string, HostStateMark>([
      [ROOM_ID, { rowVersion: 1, sent: hostStateText(SHEET) }],
    ]);
    const theirs = { ...SHEET, spreadsheetSheetName: "2日目" };
    world.hostStates.set(ROOM_ID, { ...theirs, rowVersion: 2 });
    const spare = device("host", { source: SHEET, marks });
    await clock.settle();

    expect(spare.sheetSource()).toEqual(theirs);
    expect(marks.get(ROOM_ID)).toEqual({
      rowVersion: 2,
      sent: hostStateText(theirs),
    });
    expect(calls("putHostState")).toBe(0);
  });

  // 2台とも変えたときは、後から送った端末の値が残る。
  it("lets the device that sends later stay when both changed", async () => {
    const marks = new Map<string, HostStateMark>([
      [ROOM_ID, { rowVersion: 1, sent: hostStateText(SHEET) }],
    ]);
    world.hostStates.set(ROOM_ID, {
      ...SHEET,
      spreadsheetSheetName: "あちら",
      rowVersion: 2,
    });
    const mine = { ...SHEET, spreadsheetSheetName: "こちら" };
    device("host", { source: mine, marks });
    await clock.settle();

    expect(world.hostStates.get(ROOM_ID)).toEqual({ ...mine, rowVersion: 3 });
  });

  it("waits while the server cannot be reached, and sends afterwards", async () => {
    world.failNext("putHostState", new SharingServerError("network"));
    device("host", { source: SHEET });
    await clock.settle();
    expect(world.hostStates.has(ROOM_ID)).toBe(false);

    await clock.settle(60_000);

    expect(world.hostStates.get(ROOM_ID)).toEqual({ ...SHEET, rowVersion: 1 });
  });

  // 拒まれ続けても、保存のたびにサーバーへ尋ね直さない。
  it("stops asking after the server refused a few times", async () => {
    const serverFor = world.serverFor.bind(world);
    world.serverFor = (uid) => ({
      ...serverFor(uid),
      putHostState: async () => {
        world.calls.push(`${uid} putHostState`);
        throw new SharingServerError("not_authorized");
      },
    });
    const a = device("host", { source: SHEET });
    await clock.settle(60_000);
    const asked = calls("putHostState");
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThanOrEqual(3);

    a.edit("a", { remarks: "メモ" });
    await clock.settle(60_000);

    expect(calls("putHostState")).toBe(asked);
    expect(world.hostStates.has(ROOM_ID)).toBe(false);
  });
});
