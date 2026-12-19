import { describe, expect, it } from "vitest";
import type { OutboxRecord } from "../types";
import {
  EMPTY_OUTBOX_SUMMARY,
  isResumableBlock,
  isResumableStop,
  operationOfRecord,
  readOutboxRecord,
  summarizeOutbox,
} from "./outbox";

const FIELDS = {
  purchaseStatus: "Purchased",
  limitedPurchasedQuantity: null,
  price: 500,
  remarks: "列長い",
} as const;

const record = (overrides: Partial<OutboxRecord> = {}): OutboxRecord => ({
  schemaVersion: 1,
  operationId: "op-1",
  roomId: "room",
  uid: "member",
  itemId: "a",
  kind: "purchase",
  fields: {
    purchaseStatus: "Purchased",
    limitedPurchasedQuantity: null,
    price: 500,
    remarks: "列長い",
  },
  expectedVersion: 3,
  state: "queued",
  blockedCode: null,
  createdAt: 1_000,
  attempts: 0,
  lastAttemptAt: null,
  ...overrides,
});

describe("readOutboxRecord", () => {
  it("reads a record of the room as it was stored", () => {
    const stored = record();
    expect(readOutboxRecord(stored, "room")).toEqual(stored);
    const tried = record({
      state: "outcome_unknown",
      attempts: 2,
      lastAttemptAt: 2_000,
      fields: {
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 2,
        price: null,
        remarks: "",
      },
    });
    expect(readOutboxRecord(tried, "room")).toEqual(tried);
  });

  // SHR-DEV-003：購入の記録に伴う保護の引き上げの印。無い記録は、引き上げなしとして読む。
  it("reads the mark of a raise of the protection, and nothing else in its place", () => {
    const raising = record({ raise: true });
    expect(readOutboxRecord(raising, "room")).toEqual(raising);
    expect(readOutboxRecord(record(), "room")).not.toHaveProperty("raise");
    for (const raise of [false, "yes", 1, null])
      expect(
        readOutboxRecord({ ...record(), raise } as unknown, "room"),
      ).toBeNull();
  });

  // 読めない記録は、直さず、推測せず、送らない。
  it.each<[string, unknown]>([
    ["nothing", null],
    ["a text", "op-1"],
    ["another schema version", { ...record(), schemaVersion: 2 }],
    ["another room", record({ roomId: "other" })],
    ["no operation ID", record({ operationId: "" })],
    ["no account", record({ uid: "" })],
    ["no item", { ...record(), itemId: 7 }],
    ["another kind", { ...record(), kind: "content" }],
    ["a negative version", record({ expectedVersion: -1 })],
    ["a version that is not whole", record({ expectedVersion: 1.5 })],
    ["a state of a later version", { ...record(), state: "confirmed" }],
    ["a reason that is not a text", { ...record(), blockedCode: 5 }],
    ["no time of creation", { ...record(), createdAt: "now" }],
    ["a negative count of tries", record({ attempts: -1 })],
    [
      "a time of the last try that is not a number",
      { ...record(), lastAttemptAt: "" },
    ],
    ["no fields", { ...record(), fields: null }],
    [
      "an unknown purchase status",
      { ...record(), fields: { ...FIELDS, purchaseStatus: "Bought" } },
    ],
    [
      "a purchased quantity that is not a count",
      {
        ...record(),
        fields: { ...FIELDS, limitedPurchasedQuantity: 0.5 },
      },
    ],
    [
      "a price that is not a number",
      { ...record(), fields: { ...FIELDS, price: "500" } },
    ],
    [
      "a price that is not finite",
      { ...record(), fields: { ...FIELDS, price: Number.NaN } },
    ],
    [
      "remarks that are not a text",
      { ...record(), fields: { ...FIELDS, remarks: null } },
    ],
  ])("does not read %s", (_name, value) => {
    expect(readOutboxRecord(value, "room")).toBeNull();
  });
});

describe("operationOfRecord", () => {
  it("is the stored operation: the same ID, values and expected version", () => {
    const read = readOutboxRecord(record(), "room")!;
    expect(operationOfRecord(read)).toEqual({
      kind: "purchase",
      operationId: "op-1",
      itemId: "a",
      expectedVersion: 3,
      fields: record().fields,
    });
    expect(
      operationOfRecord(readOutboxRecord(record({ raise: true }), "room")!),
    ).toMatchObject({ kind: "purchase", operationId: "op-1", raise: true });
  });
});

describe("which stops let the same operations go on", () => {
  // protocol 4.3: blockedは、一時的な理由だけqueuedへ戻せる。
  it("are the login, the server's switch and a room still being set up", () => {
    expect(isResumableStop("not_authenticated")).toBe(true);
    expect(isResumableStop("sharing_disabled")).toBe(true);
    expect(isResumableStop("room_initializing")).toBe(true);
  });

  it.each([
    "room_closed",
    "room_expired",
    "room_not_found",
    "member_inactive",
    "protocol_mismatch",
    "room_outdated",
    "not_authorized",
  ] as const)("is not %s", (code) => {
    expect(isResumableStop(code)).toBe(false);
  });

  it("is not a stop for the event of the room", () => {
    expect(isResumableStop(null)).toBe(false);
  });

  it("tells the same for a stored record", () => {
    const read = (overrides: Partial<OutboxRecord>) =>
      readOutboxRecord(record(overrides), "room")!;
    expect(isResumableBlock(read({ state: "queued" }))).toBe(true);
    expect(isResumableBlock(read({ state: "outcome_unknown" }))).toBe(true);
    expect(
      isResumableBlock(
        read({ state: "blocked", blockedCode: "sharing_disabled" }),
      ),
    ).toBe(true);
    expect(
      isResumableBlock(read({ state: "blocked", blockedCode: "room_closed" })),
    ).toBe(false);
    expect(
      isResumableBlock(read({ state: "blocked", blockedCode: "link" })),
    ).toBe(false);
    expect(
      isResumableBlock(read({ state: "blocked", blockedCode: null })),
    ).toBe(false);
  });
});

describe("summarizeOutbox", () => {
  it("is empty for an empty outbox", () => {
    expect(summarizeOutbox([], "room")).toEqual(EMPTY_OUTBOX_SUMMARY);
  });

  it("tells what was not sent from what has no answer and from what cannot be read", () => {
    expect(
      summarizeOutbox(
        [
          record({ operationId: "1", state: "queued" }),
          record({ operationId: "2", state: "blocked", blockedCode: "x" }),
          record({ operationId: "3", state: "outcome_unknown" }),
          // The tab ended while the request was on its way.
          record({ operationId: "4", state: "sending" }),
          { ...record({ operationId: "5" }), schemaVersion: 9 },
          record({ operationId: "6", roomId: "other" }),
        ],
        "room",
      ),
    ).toEqual({ unsent: 2, unknown: 2, unreadable: 2 });
  });
});
