import type { Firestore } from "firebase/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import { toSharedItemFields } from "../domain/sharedItem";
import { createFirebaseSharingApi } from "./firebaseSharingApi";

// The listeners of the Firestore adapter, with the SDK replaced by a stand-in
// that hands over the snapshots a test chooses (SHR-SYNC-005): only a
// snapshot the server confirmed reaches the sharing module. The rest of the
// adapter is tested against the emulator.

const sdk = vi.hoisted(() => {
  class Timestamp {
    constructor(
      readonly seconds: number,
      readonly nanoseconds: number,
    ) {}
    toMillis(): number {
      return this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000);
    }
  }
  return { Timestamp, onSnapshot: vi.fn() };
});

vi.mock("firebase/firestore", () => {
  const unused = (name: string) => () => {
    throw new Error(`${name} is not part of this test`);
  };
  return {
    Timestamp: sdk.Timestamp,
    onSnapshot: sdk.onSnapshot,
    collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
    doc: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
    query: (source: unknown, ...constraints: unknown[]) => ({
      source,
      constraints,
    }),
    where: (field: string, operator: string, value: unknown) => ({
      field,
      operator,
      value,
    }),
    arrayRemove: unused("arrayRemove"),
    arrayUnion: unused("arrayUnion"),
    count: unused("count"),
    sum: unused("sum"),
    serverTimestamp: unused("serverTimestamp"),
    getAggregateFromServer: unused("getAggregateFromServer"),
    getCountFromServer: unused("getCountFromServer"),
    getDocFromServer: unused("getDocFromServer"),
    getDocsFromServer: unused("getDocsFromServer"),
    runTransaction: unused("runTransaction"),
  };
});

interface Metadata {
  fromCache: boolean;
  hasPendingWrites: boolean;
}
const SERVER: Metadata = { fromCache: false, hasPendingWrites: false };
const CACHE: Metadata = { fromCache: true, hasPendingWrites: false };
const PENDING: Metadata = { fromCache: false, hasPendingWrites: true };

const itemDocument = (id: string, rowVersion = 1) => ({
  id,
  data: () => ({
    ...toSharedItemFields(shoppingItem(id)),
    rowVersion,
    deleted: false,
    updatedAt: new sdk.Timestamp(100 + rowVersion, 0),
    updatedByUid: "host",
    purchaseUpdatedByUid: null,
    purchaseUpdatedAt: null,
    lastOperationId: `${id}-${rowVersion}`,
    lastOperationKind: "create",
  }),
});
type ItemDocument = ReturnType<typeof itemDocument>;

/** A snapshot of the items: all of them, and the ones that changed. */
const itemsSnapshot = (
  metadata: Metadata,
  docs: ItemDocument[],
  changed: ItemDocument[] = docs,
) => ({
  metadata,
  docs,
  docChanges: () => changed.map((doc) => ({ type: "modified", doc })),
});

/** The latest listener the adapter attached: its source, options, callback. */
const attached = () => {
  const call = sdk.onSnapshot.mock.calls.at(-1);
  if (!call) throw new Error("no listener was attached");
  const [source, options, next] = call as [
    unknown,
    { includeMetadataChanges?: boolean },
    (snapshot: unknown) => void,
  ];
  return { source, options, next };
};

const api = () => createFirebaseSharingApi({} as Firestore);
const handlers = () => ({ next: vi.fn(), error: vi.fn(), stale: vi.fn() });
const ids = (call: unknown[]): string[] =>
  (call[0] as Array<{ itemId: string }>).map((record) => record.itemId);

beforeEach(() => {
  sdk.onSnapshot.mockReset();
  sdk.onSnapshot.mockReturnValue(() => {});
});

describe("the item listener of the Firestore adapter (SHR-SYNC-005)", () => {
  it("asks to be told whether a snapshot is from the cache", () => {
    api().watchItems("room", null, handlers());
    expect(attached().options).toEqual({ includeMetadataChanges: true });
    expect(attached().source).toEqual({ path: "sharingRooms/room/items" });
  });

  it("listens only for what the server changed after the given time", () => {
    api().watchItems("room", { seconds: 50, nanoseconds: 7 }, handlers());
    expect(attached().source).toEqual({
      source: { path: "sharingRooms/room/items" },
      constraints: [
        {
          field: "updatedAt",
          operator: ">",
          value: new sdk.Timestamp(50, 7),
        },
      ],
    });
  });

  it("hands over nothing from the cache and says that it is stale", () => {
    const watching = handlers();
    api().watchItems("room", null, watching);
    attached().next(itemsSnapshot(CACHE, [itemDocument("a")]));
    expect(watching.next).not.toHaveBeenCalled();
    expect(watching.error).not.toHaveBeenCalled();
    expect(watching.stale).toHaveBeenCalledTimes(1);
  });

  it("hands over nothing while a write of this device waits for the server", () => {
    const watching = handlers();
    api().watchItems("room", null, watching);
    attached().next(itemsSnapshot(PENDING, [itemDocument("a")]));
    expect(watching.next).not.toHaveBeenCalled();
    expect(watching.stale).not.toHaveBeenCalled();
  });

  it("hands over a snapshot of the server", () => {
    const watching = handlers();
    api().watchItems("room", null, watching);
    attached().next(
      itemsSnapshot(SERVER, [itemDocument("a"), itemDocument("b")]),
    );
    expect(watching.next).toHaveBeenCalledTimes(1);
    expect(ids(watching.next.mock.calls[0])).toEqual(["a", "b"]);
    expect(watching.next.mock.calls[0][0][0]).toMatchObject({
      itemId: "a",
      rowVersion: 1,
      deleted: false,
      updatedAt: { seconds: 101, nanoseconds: 0 },
    });
  });

  it("reads the server whole after the cache, and by its changes after that", () => {
    const watching = handlers();
    api().watchItems("room", null, watching);
    const a = itemDocument("a");
    const b = itemDocument("b");
    attached().next(itemsSnapshot(SERVER, [a, b]));
    // While the server is followed, only what changed is handed over.
    const b2 = itemDocument("b", 2);
    attached().next(itemsSnapshot(SERVER, [a, b2], [b2]));
    expect(ids(watching.next.mock.calls[1])).toEqual(["b"]);

    // The cache takes over: what it reports as changed is not the server's,
    // so the next snapshot of the server is read whole instead.
    const b3 = itemDocument("b", 3);
    attached().next(itemsSnapshot(CACHE, [a, b3], [b3]));
    expect(watching.next).toHaveBeenCalledTimes(2);
    expect(watching.stale).toHaveBeenCalledTimes(1);
    attached().next(itemsSnapshot(SERVER, [a, b3], []));
    expect(watching.next).toHaveBeenCalledTimes(3);
    expect(ids(watching.next.mock.calls[2])).toEqual(["a", "b"]);
    expect(watching.next.mock.calls[2][0][1]).toMatchObject({ rowVersion: 3 });
  });

  it("reports a record it cannot read instead of handing it over", () => {
    const watching = handlers();
    api().watchItems("room", null, watching);
    attached().next(
      itemsSnapshot(SERVER, [
        { id: "a", data: () => ({ rowVersion: 1 }) } as unknown as ItemDocument,
      ]),
    );
    expect(watching.next).not.toHaveBeenCalled();
    expect(watching.error).toHaveBeenCalledTimes(1);
  });
});

describe("the room and member listeners of the Firestore adapter", () => {
  it("hands over nothing about the room from the cache", () => {
    const watching = handlers();
    api().watchRoom("room", watching);
    expect(attached().options).toEqual({ includeMetadataChanges: true });
    attached().next({ metadata: CACHE, exists: () => false });
    expect(watching.next).not.toHaveBeenCalled();
    attached().next({ metadata: SERVER, exists: () => false });
    expect(watching.next).toHaveBeenCalledWith(null);
  });

  it("hands over nothing about the members from the cache", () => {
    const watching = handlers();
    api().watchMembers("room", watching);
    expect(attached().options).toEqual({ includeMetadataChanges: true });
    attached().next({ metadata: CACHE, docs: [] });
    expect(watching.next).not.toHaveBeenCalled();
    attached().next({ metadata: SERVER, docs: [] });
    expect(watching.next).toHaveBeenCalledWith([]);
  });
});
