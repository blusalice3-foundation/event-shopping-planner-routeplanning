/**
 * The pause mark of a member for one day (protocol 3.14, 5.12; SHR-TAKE-001
 * to 006): the document, which marks a device uses, and what setting and
 * taking off a mark does to the document.
 */
import { describe, expect, it } from "vitest";
import {
  decidePauseClear,
  decidePauseSet,
  describePauses,
  parsePauseDocument,
  pauseIdOf,
  pauseOfDay,
  pauseStands,
  pausesOfMember,
  usablePauses,
  type PauseDocument,
} from "./pauses";

const A = "uid-a";
const B = "uid-b";
const DAY = "1日目";
const DAY_ID = "a".repeat(64);
const DAY_2 = "2日目";
const DAY_2_ID = "b".repeat(64);

/** A mark B set on A for the first day, as the server holds it. */
const mark = (patch: Partial<PauseDocument> = {}): PauseDocument => {
  const memberUid = patch.memberUid ?? A;
  return {
    pauseId: pauseIdOf(memberUid, DAY_ID),
    memberUid,
    dayKey: DAY,
    setByUid: B,
    createdAt: 1_000,
    clearedByUid: null,
    clearedAt: null,
    ...patch,
  };
};
const fields = (pause: PauseDocument): Record<string, unknown> => {
  const { pauseId: _pauseId, ...rest } = pause;
  return rest;
};

describe("parsePauseDocument", () => {
  it("reads a mark that stands and one that was taken off", () => {
    const standing = mark();
    expect(parsePauseDocument(standing.pauseId, fields(standing))).toEqual(
      standing,
    );
    const cleared = mark({ clearedByUid: A, clearedAt: 2_000 });
    expect(parsePauseDocument(cleared.pauseId, fields(cleared))).toEqual(
      cleared,
    );
  });

  it("takes times the server has not set yet", () => {
    const pending = mark({ createdAt: null });
    expect(parsePauseDocument(pending.pauseId, fields(pending))).toEqual(
      pending,
    );
    const clearing = mark({ clearedByUid: A, clearedAt: null });
    expect(parsePauseDocument(clearing.pauseId, fields(clearing))).toEqual(
      clearing,
    );
  });

  it.each<[string, unknown]>([
    ["not an object", "x"],
    ["an array", []],
    ["a field too few", (({ setByUid: _s, ...rest }) => rest)(fields(mark()))],
    ["a field too many", { ...fields(mark()), note: "x" }],
    ["no member", { ...fields(mark()), memberUid: "" }],
    ["no day", { ...fields(mark()), dayKey: "" }],
    ["a day that is too long", { ...fields(mark()), dayKey: "あ".repeat(200) }],
    ["nobody who set it", { ...fields(mark()), setByUid: 1 }],
    ["a time that is no number", { ...fields(mark()), createdAt: "now" }],
    ["a time of clearing without who", { ...fields(mark()), clearedAt: 2_000 }],
    ["who cleared it as a number", { ...fields(mark()), clearedByUid: 3 }],
  ])("does not use %s", (_name, value) => {
    expect(parsePauseDocument(pauseIdOf(A, DAY_ID), value)).toBeNull();
  });

  it.each([
    `${B}_${DAY_ID}`,
    `${A}_${"A".repeat(64)}`,
    `${A}_${"a".repeat(63)}`,
    `${A}${DAY_ID}`,
    A,
  ])("does not use a document whose ID is %s", (pauseId) => {
    expect(parsePauseDocument(pauseId, fields(mark()))).toBeNull();
  });
});

describe("usablePauses", () => {
  const context = {
    activeUids: new Set([A, B]),
    dayIds: new Map([
      [DAY, DAY_ID],
      [DAY_2, DAY_2_ID],
    ]),
  };

  it("keeps the marks of the members, for the days of the room", () => {
    const first = mark();
    const second = mark({
      pauseId: pauseIdOf(A, DAY_2_ID),
      dayKey: DAY_2,
      clearedByUid: A,
      clearedAt: 5,
    });
    expect(usablePauses([first, second], context)).toEqual([first, second]);
  });

  it("leaves out a member who is not in the room", () => {
    expect(usablePauses([mark({ memberUid: "gone" })], context)).toEqual([]);
  });

  it("leaves out a day the room does not name", () => {
    expect(
      usablePauses(
        [mark({ pauseId: pauseIdOf(A, "c".repeat(64)), dayKey: "3日目" })],
        context,
      ),
    ).toEqual([]);
  });

  it("leaves out a mark whose ID is not that of its day", () => {
    expect(
      usablePauses([mark({ pauseId: pauseIdOf(A, DAY_2_ID) })], context),
    ).toEqual([]);
  });

  // The member who set the mark may have left: the mark stays (SHR-DEC-203).
  it("keeps a mark set by someone who left the room", () => {
    const kept = mark({ setByUid: "gone" });
    expect(usablePauses([kept], context)).toEqual([kept]);
  });
});

describe("describePauses", () => {
  it("lists the marks that stand by member, in the order of the days", () => {
    const second = mark({ pauseId: pauseIdOf(A, DAY_2_ID), dayKey: DAY_2 });
    const first = mark();
    const cleared = mark({ memberUid: B, clearedByUid: B, clearedAt: 9 });
    const byMember = describePauses([second, first, cleared]);
    expect([...byMember.keys()]).toEqual([A]);
    expect(byMember.get(A)).toEqual([first, second]);
    const view = { byMember };
    expect(pausesOfMember(view, A)).toEqual([first, second]);
    expect(pausesOfMember(view, B)).toEqual([]);
    expect(pausesOfMember(null, A)).toEqual([]);
    expect(pauseOfDay(view, A, DAY_2)).toBe(second);
    expect(pauseOfDay(view, A, "3日目")).toBeNull();
    expect(pauseOfDay(view, A, "")).toBeNull();
    expect(pauseOfDay(view, B, DAY)).toBeNull();
  });
});

describe("decidePauseSet", () => {
  const id = pauseIdOf(A, DAY_ID);

  it("makes the document when there is none", () => {
    expect(decidePauseSet(null, B, id, A, DAY)).toEqual({
      outcome: "write",
      create: true,
      pause: mark({ createdAt: null }),
    });
  });

  it("sets the mark again in a document whose mark was taken off", () => {
    const cleared = mark({ setByUid: "uid-c", clearedByUid: A, clearedAt: 9 });
    const decision = decidePauseSet(cleared, B, id, A, DAY);
    expect(decision).toEqual({
      outcome: "write",
      create: false,
      pause: mark({ createdAt: null }),
    });
    if (decision.outcome === "write")
      expect(pauseStands(decision.pause)).toBe(true);
  });

  // Whoever set it first stays named: the second press writes nothing.
  it("writes nothing while the mark stands", () => {
    const standing = mark({ setByUid: "uid-c" });
    expect(decidePauseSet(standing, B, id, A, DAY)).toEqual({
      outcome: "same-state",
      pause: standing,
    });
  });
});

describe("decidePauseClear", () => {
  it("names who took the mark off", () => {
    expect(decidePauseClear(mark(), A)).toEqual({
      outcome: "write",
      create: false,
      pause: mark({ clearedByUid: A, clearedAt: null }),
    });
  });

  it("writes nothing when the mark does not stand", () => {
    const cleared = mark({ clearedByUid: B, clearedAt: 9 });
    expect(decidePauseClear(cleared, A)).toEqual({
      outcome: "same-state",
      pause: cleared,
    });
    expect(decidePauseClear(null, A)).toEqual({
      outcome: "same-state",
      pause: null,
    });
  });
});
