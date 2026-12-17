import { describe, expect, it } from "vitest";
import {
  decideHostState,
  EMPTY_HOST_STATE,
  hostStateText,
  isHostStateSendable,
  parseHostStateDocument,
  type HostStateFields,
} from "./hostState";

const sheet = (patch: Partial<HostStateFields> = {}): HostStateFields => ({
  spreadsheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
  spreadsheetSheetName: "1日目",
  lastImportDate: "2026-12-05T08:42:00.000Z",
  ...patch,
});
const markOf = (fields: HostStateFields, rowVersion: number) => ({
  rowVersion,
  sent: hostStateText(fields),
});

describe("the document of the host's devices (SHR-DEV-004)", () => {
  it("reads a document of the known shape", () => {
    expect(
      parseHostStateDocument({ ...sheet(), rowVersion: 3, updatedAt: {} }),
    ).toEqual({ ...sheet(), rowVersion: 3 });
  });

  it("does not read a document of another shape", () => {
    expect(parseHostStateDocument(null)).toBeNull();
    expect(parseHostStateDocument({ ...sheet() })).toBeNull();
    expect(parseHostStateDocument({ ...sheet(), rowVersion: 0 })).toBeNull();
    expect(
      parseHostStateDocument({ ...sheet(), rowVersion: 1, lastImportDate: 5 }),
    ).toBeNull();
    expect(
      parseHostStateDocument({
        ...sheet({ spreadsheetUrl: "x".repeat(2001) }),
        rowVersion: 1,
      }),
    ).toBeNull();
  });

  it("accepts values up to the limits of the rules", () => {
    expect(
      isHostStateSendable(
        sheet({
          spreadsheetUrl: "x".repeat(2000),
          spreadsheetSheetName: "x".repeat(200),
          lastImportDate: "x".repeat(40),
        }),
      ),
    ).toBe(true);
    expect(
      isHostStateSendable(sheet({ spreadsheetSheetName: "x".repeat(201) })),
    ).toBe(false);
    expect(isHostStateSendable(sheet({ lastImportDate: "x".repeat(41) }))).toBe(
      false,
    );
  });
});

describe("what a host's device does with the document (protocol 5.10)", () => {
  it("sends its sheet when the room has no document yet", () => {
    expect(
      decideHostState({ local: sheet(), mark: null, server: null }),
    ).toEqual({ kind: "send", fields: sheet(), rowVersion: 1 });
  });

  it("makes no document for an event that was not made from a sheet", () => {
    expect(
      decideHostState({ local: EMPTY_HOST_STATE, mark: null, server: null }),
    ).toEqual({ kind: "none" });
  });

  it("receives the room's document on a device that took the room in", () => {
    const server = { ...sheet(), rowVersion: 2 };
    expect(
      decideHostState({ local: EMPTY_HOST_STATE, mark: null, server }),
    ).toEqual({ kind: "receive", fields: sheet(), mark: markOf(sheet(), 2) });
  });

  it("takes the room's document over another sheet of an existing event", () => {
    const server = { ...sheet(), rowVersion: 1 };
    const step = decideHostState({
      local: sheet({ spreadsheetSheetName: "別のシート" }),
      mark: null,
      server,
    });
    expect(step).toEqual({
      kind: "receive",
      fields: sheet(),
      mark: markOf(sheet(), 1),
    });
  });

  it("only keeps the mark when the device and the server agree", () => {
    const server = { ...sheet(), rowVersion: 4 };
    expect(decideHostState({ local: sheet(), mark: null, server })).toEqual({
      kind: "agree",
      mark: markOf(sheet(), 4),
    });
    expect(
      decideHostState({ local: sheet(), mark: markOf(sheet(), 4), server }),
    ).toEqual({ kind: "none" });
  });

  it("sends a change of this device as the next version", () => {
    const changed = sheet({ lastImportDate: "2026-12-12T09:00:00.000Z" });
    expect(
      decideHostState({
        local: changed,
        mark: markOf(sheet(), 1),
        server: { ...sheet(), rowVersion: 1 },
      }),
    ).toEqual({ kind: "send", fields: changed, rowVersion: 2 });
  });

  it("receives what another device of the host changed", () => {
    const theirs = sheet({ spreadsheetSheetName: "2日目" });
    expect(
      decideHostState({
        local: sheet(),
        mark: markOf(sheet(), 1),
        server: { ...theirs, rowVersion: 2 },
      }),
    ).toEqual({ kind: "receive", fields: theirs, mark: markOf(theirs, 2) });
  });

  it("lets the device that sends later stay when both changed", () => {
    const mine = sheet({ spreadsheetSheetName: "こちら" });
    expect(
      decideHostState({
        local: mine,
        mark: markOf(sheet(), 1),
        server: { ...sheet({ spreadsheetSheetName: "あちら" }), rowVersion: 2 },
      }),
    ).toEqual({ kind: "send", fields: mine, rowVersion: 3 });
  });

  it("does not put back a document that is gone", () => {
    expect(
      decideHostState({
        local: sheet(),
        mark: markOf(sheet(), 1),
        server: null,
      }),
    ).toEqual({ kind: "none" });
  });

  it("does not send values the rules refuse", () => {
    expect(
      decideHostState({
        local: sheet({ spreadsheetUrl: `https://${"x".repeat(2000)}` }),
        mark: null,
        server: null,
      }),
    ).toEqual({ kind: "none" });
  });
});
