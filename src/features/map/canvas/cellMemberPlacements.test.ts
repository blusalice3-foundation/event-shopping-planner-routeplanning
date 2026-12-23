import { describe, expect, it } from "vitest";
import type { ExternalPlacementMember } from "../../../app/ports/MemberPlacementPort";
import {
  NO_CELL_MEMBER_PLACEMENTS,
  buildCellMemberPlacements,
  cellMemberPlacementGeometry,
  cellMemberPlacementLabel,
  drawCellMemberPlacement,
  type CellMemberPlacement,
} from "./cellMemberPlacements";

const member = (
  uid: string,
  patch: Partial<ExternalPlacementMember> = {},
): ExternalPlacementMember => ({
  uid,
  nickname: `${uid}さん`,
  initial: uid.slice(0, 1).toUpperCase(),
  color: `#${uid.length}${uid.length}${uid.length}`,
  unconfirmed: false,
  ...patch,
});
const A = member("alice");
const B = member("bob");
const GONE = member("carol", { unconfirmed: true });
/** A member who is marked as paused for the day. */
const PAUSED = member("dave", { paused: true });

const cells = (entries: Record<string, string[]>) =>
  Object.entries(entries).flatMap(([key, ids]) =>
    ids.map((id) => ({ key, item: { id } })),
  );
const marks = (entries: Record<string, ExternalPlacementMember[]>) =>
  new Map(Object.entries(entries));

describe("the marks of the map cells", () => {
  it("is the same empty map while no item is held", () => {
    expect(
      buildCellMemberPlacements(cells({ "1-1": ["a"] }), new Map(), new Set()),
    ).toBe(NO_CELL_MEMBER_PLACEMENTS);
    // Marks of items that are on no cell of this map.
    expect(
      buildCellMemberPlacements(
        cells({ "1-1": ["a"] }),
        marks({ elsewhere: [A] }),
        new Set(),
      ),
    ).toBe(NO_CELL_MEMBER_PLACEMENTS);
  });

  it("tells a cell that is partly held from one that is wholly held", () => {
    const result = buildCellMemberPlacements(
      cells({ "1-1": ["a", "b"], "1-2": ["c", "d"], "1-3": ["e"] }),
      marks({ a: [A], c: [A], d: [B] }),
      new Set(),
    );
    expect(result.get("1-1")).toEqual<CellMemberPlacement>({
      otherPlacedCount: 1,
      otherPlacedAllOpen: false,
      otherPlacedOverlap: false,
      otherPlacedMembers: [A],
      allUnconfirmed: false,
    });
    expect(result.get("1-2")).toMatchObject({
      otherPlacedCount: 2,
      otherPlacedAllOpen: true,
      otherPlacedMembers: [A, B],
    });
    expect(result.has("1-3")).toBe(false);
  });

  it("leaves this device's own items out of what is open, and marks the overlap", () => {
    const result = buildCellMemberPlacements(
      cells({
        "1-1": ["mine", "open"],
        "1-2": ["mine2"],
        "1-3": ["mine3", "x"],
      }),
      marks({ mine: [A], open: [B], mine2: [A], x: [A] }),
      new Set(["mine", "mine2", "mine3"]),
    );
    // The one open item is held: wholly held, and one of my own is held too.
    expect(result.get("1-1")).toMatchObject({
      otherPlacedCount: 2,
      otherPlacedAllOpen: true,
      otherPlacedOverlap: true,
    });
    // Nothing is open here: the overlap alone.
    expect(result.get("1-2")).toMatchObject({
      otherPlacedAllOpen: false,
      otherPlacedOverlap: true,
    });
    expect(result.get("1-3")).toMatchObject({
      otherPlacedAllOpen: true,
      otherPlacedOverlap: false,
    });
  });

  it("does not count an item as taken when only unconfirmed members hold it", () => {
    const result = buildCellMemberPlacements(
      cells({ "1-1": ["a"], "1-2": ["b"], "1-3": ["c", "d"] }),
      marks({ a: [GONE], b: [GONE, A], c: [GONE], d: [A] }),
      new Set(),
    );
    expect(result.get("1-1")).toMatchObject({
      otherPlacedCount: 1,
      otherPlacedAllOpen: false,
      allUnconfirmed: true,
    });
    expect(result.get("1-2")).toMatchObject({
      otherPlacedAllOpen: true,
      allUnconfirmed: false,
    });
    expect(result.get("1-3")).toMatchObject({
      otherPlacedCount: 2,
      otherPlacedAllOpen: false,
      allUnconfirmed: false,
    });
  });

  // A paused member's item waits for someone to take it over: it does not
  // count as taken, and a cell held by such members only is drawn dashed.
  it("does not count an item as taken when only a paused member holds it", () => {
    const result = buildCellMemberPlacements(
      cells({ "1-1": ["a"], "1-2": ["b"], "1-3": ["c"] }),
      marks({ a: [PAUSED], b: [PAUSED, A], c: [PAUSED, GONE] }),
      new Set(),
    );
    expect(result.get("1-1")).toMatchObject({
      otherPlacedCount: 1,
      otherPlacedAllOpen: false,
      otherPlacedMembers: [PAUSED],
      allUnconfirmed: true,
    });
    expect(result.get("1-2")).toMatchObject({
      otherPlacedAllOpen: true,
      allUnconfirmed: false,
    });
    expect(result.get("1-3")).toMatchObject({
      otherPlacedAllOpen: false,
      allUnconfirmed: true,
    });
  });

  it("names each member once, four at most", () => {
    const many = ["m1", "m2", "m3", "m4", "m5"].map((uid) => member(uid));
    const result = buildCellMemberPlacements(
      cells({ "1-1": ["a", "b"] }),
      marks({ a: [many[0], many[1], many[2]], b: [many[1], many[3], many[4]] }),
      new Set(),
    );
    expect(
      result.get("1-1")?.otherPlacedMembers.map((entry) => entry.uid),
    ).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("labels up to two members by their initials, more by their number", () => {
    expect(cellMemberPlacementLabel([A])).toBe("A");
    expect(cellMemberPlacementLabel([A, B])).toBe("AB");
    expect(cellMemberPlacementLabel([A, B, GONE])).toBe("3人");
  });

  it("adds the letter of a pause to the label", () => {
    expect(cellMemberPlacementLabel([PAUSED])).toBe("D止");
    expect(cellMemberPlacementLabel([A, PAUSED])).toBe("AD止");
    expect(cellMemberPlacementLabel([A, B, PAUSED])).toBe("3人止");
  });

  it("puts the square into the lower left corner, sized like the priority dots", () => {
    const geometry = cellMemberPlacementGeometry({
      x: 100,
      y: 200,
      width: 30,
      height: 30,
    });
    // A radius of 30 * 0.18 = 5.4, and 60% of it from the corner.
    expect(geometry.size).toBeCloseTo(10.8);
    expect(geometry.left).toBeCloseTo(103.24);
    expect(geometry.top).toBeCloseTo(230 - 3.24 - 10.8);
    // Small and large cells: a radius of 3 to 7.
    expect(
      cellMemberPlacementGeometry({ x: 0, y: 0, width: 10, height: 40 }).size,
    ).toBe(6);
    expect(
      cellMemberPlacementGeometry({ x: 0, y: 0, width: 80, height: 60 }).size,
    ).toBe(14);
  });
});

describe("drawing the mark of a cell", () => {
  type Call = [string, ...unknown[]];
  const recorder = (textWidth = 8) => {
    const calls: Call[] = [];
    const state: Record<string, unknown> = {};
    const method =
      (name: string) =>
      (...args: unknown[]) => {
        calls.push([
          name,
          ...args,
          ...(name === "fillRect" || name === "fillText"
            ? [state.fillStyle]
            : name === "strokeRect" || name === "stroke"
              ? [state.strokeStyle]
              : []),
        ]);
      };
    const ctx = {
      save: method("save"),
      restore: method("restore"),
      fillRect: method("fillRect"),
      strokeRect: method("strokeRect"),
      beginPath: method("beginPath"),
      moveTo: method("moveTo"),
      lineTo: method("lineTo"),
      stroke: method("stroke"),
      setLineDash: method("setLineDash"),
      translate: method("translate"),
      rotate: method("rotate"),
      strokeText: method("strokeText"),
      fillText: method("fillText"),
      measureText: () => ({ width: textWidth }) as TextMetrics,
    } as unknown as CanvasRenderingContext2D;
    for (const key of [
      "fillStyle",
      "strokeStyle",
      "lineWidth",
      "lineJoin",
      "font",
      "textAlign",
      "textBaseline",
    ])
      Object.defineProperty(ctx, key, {
        get: () => state[key],
        set: (value) => {
          state[key] = value;
        },
      });
    return { ctx, calls };
  };
  const placement = (
    patch: Partial<CellMemberPlacement> = {},
  ): CellMemberPlacement => ({
    otherPlacedCount: 1,
    otherPlacedAllOpen: false,
    otherPlacedOverlap: false,
    otherPlacedMembers: [A],
    allUnconfirmed: false,
    ...patch,
  });
  const RECT = { x: 0, y: 0, width: 60, height: 40 };
  const draw = (
    mark: CellMemberPlacement,
    options: { isDarkMode?: boolean; label?: boolean; rotation?: number } = {},
    rect = RECT,
    textWidth = 8,
  ) => {
    const { ctx, calls } = recorder(textWidth);
    drawCellMemberPlacement(ctx, mark, rect, {
      isDarkMode: options.isDarkMode ?? false,
      label: options.label ?? false,
      rotationRadians: options.rotation,
    });
    return calls;
  };
  const named = (calls: Call[], name: string) =>
    calls.filter(([entry]) => entry === name);

  it("draws nothing without a member, and leaves the canvas state as it was", () => {
    expect(draw(placement({ otherPlacedMembers: [] }))).toEqual([]);
    const calls = draw(placement());
    expect(calls[0]).toEqual(["save"]);
    expect(calls.at(-1)).toEqual(["restore"]);
  });

  it("draws a hollow square in the member's colour for a partly held cell", () => {
    const calls = draw(placement());
    // The ground first, then one frame and no fill in the colour.
    expect(named(calls, "fillRect")).toHaveLength(1);
    expect(named(calls, "fillRect")[0].at(-1)).toBe(
      "rgba(255, 255, 255, 0.95)",
    );
    expect(named(calls, "strokeRect")).toHaveLength(1);
    expect(named(calls, "strokeRect")[0].at(-1)).toBe(A.color);
    expect(named(calls, "setLineDash")[0]).toEqual(["setLineDash", []]);
  });

  it("fills the square when every open item is held", () => {
    const calls = draw(placement({ otherPlacedAllOpen: true }));
    expect(named(calls, "strokeRect")).toHaveLength(0);
    expect(named(calls, "fillRect")).toHaveLength(2);
    expect(named(calls, "fillRect")[1].at(-1)).toBe(A.color);
  });

  it("adds a second frame for an overlap, inside the same square", () => {
    const { size, left, top } = cellMemberPlacementGeometry(RECT);
    const hollow = draw(placement({ otherPlacedOverlap: true }));
    expect(named(hollow, "strokeRect")).toHaveLength(2);
    const filled = draw(
      placement({ otherPlacedOverlap: true, otherPlacedAllOpen: true }),
    );
    expect(named(filled, "strokeRect")).toHaveLength(1);
    expect(named(filled, "fillRect")).toHaveLength(2);
    // Nothing reaches beyond the ground of the mark.
    for (const [, x, y, width, height] of [
      ...named(hollow, "strokeRect"),
      ...named(filled, "strokeRect"),
      named(filled, "fillRect")[1],
    ] as [string, number, number, number, number][]) {
      expect(x).toBeGreaterThanOrEqual(left);
      expect(y).toBeGreaterThanOrEqual(top);
      expect(x + width).toBeLessThanOrEqual(left + size);
      expect(y + height).toBeLessThanOrEqual(top + size);
      expect(width).toBeGreaterThan(0);
    }
  });

  it("dashes the frame when none of the members was confirmed", () => {
    const calls = draw(
      placement({ otherPlacedMembers: [GONE], allUnconfirmed: true }),
    );
    const dash = named(calls, "setLineDash")[0][1] as number[];
    expect(dash).toHaveLength(2);
    expect(dash.every((value) => value > 0)).toBe(true);
    // The dash does not leak into what is drawn next.
    expect(named(calls, "setLineDash").at(-1)).toEqual(["setLineDash", []]);
  });

  // SHR-DEC-238: a paused member is told from one who was not confirmed by
  // the shape, whatever the scale of the map.
  it("draws a slash through the square of a paused member, and none without one", () => {
    const { size, left, top } = cellMemberPlacementGeometry(RECT);
    for (const mark of [
      placement(),
      placement({ otherPlacedMembers: [GONE], allUnconfirmed: true }),
      placement({ otherPlacedMembers: [A, B], otherPlacedAllOpen: true }),
    ]) {
      const calls = draw(mark);
      expect(named(calls, "stroke")).toHaveLength(0);
      expect(named(calls, "moveTo")).toHaveLength(0);
    }
    const calls = draw(
      placement({ otherPlacedMembers: [PAUSED], allUnconfirmed: true }),
    );
    // The frame stays dashed; the slash itself is a solid line in the colour.
    expect((named(calls, "setLineDash")[0][1] as number[]).length).toBe(2);
    const names = calls.map(([name]) => name);
    expect(names.lastIndexOf("setLineDash")).toBeLessThan(
      names.indexOf("stroke"),
    );
    expect(named(calls, "setLineDash").at(-1)).toEqual(["setLineDash", []]);
    expect(named(calls, "stroke")).toHaveLength(1);
    expect(named(calls, "stroke")[0].at(-1)).toBe(PAUSED.color);
    // From the lower left to the upper right, inside the square.
    const [, fromX, fromY] = named(calls, "moveTo")[0] as [
      string,
      number,
      number,
    ];
    const [, toX, toY] = named(calls, "lineTo")[0] as [string, number, number];
    expect(toX).toBeGreaterThan(fromX);
    expect(toY).toBeLessThan(fromY);
    for (const [x, y] of [
      [fromX, fromY],
      [toX, toY],
    ]) {
      expect(x).toBeGreaterThan(left);
      expect(x).toBeLessThan(left + size);
      expect(y).toBeGreaterThan(top);
      expect(y).toBeLessThan(top + size);
    }
  });

  it("draws the slash in a cell an active member holds too, in the ground on a filled square", () => {
    const hollow = draw(placement({ otherPlacedMembers: [A, PAUSED] }));
    // A solid frame in the grey of two members, and the slash in the same.
    expect(named(hollow, "setLineDash")[0]).toEqual(["setLineDash", []]);
    expect(named(hollow, "stroke")[0].at(-1)).toBe("#334155");
    const filled = draw(
      placement({ otherPlacedMembers: [A, PAUSED], otherPlacedAllOpen: true }),
    );
    expect(named(filled, "stroke")[0].at(-1)).toBe("rgba(255, 255, 255, 0.95)");
    // Inside the inner square of an overlap.
    const { size, left, top } = cellMemberPlacementGeometry(RECT);
    const overlap = draw(
      placement({ otherPlacedMembers: [PAUSED], otherPlacedOverlap: true }),
    );
    const [, fromX, fromY] = named(overlap, "moveTo")[0] as [
      string,
      number,
      number,
    ];
    expect(fromX).toBeGreaterThan(left + 1);
    expect(fromY).toBeLessThan(top + size - 1);
  });

  it("writes the letter of the pause alone when the whole label has no room", () => {
    const { size, left } = cellMemberPlacementGeometry(RECT);
    const inset = left - RECT.x;
    const room = RECT.width - inset - size - (left + size + 2);
    const widths = (wide: number, narrow: number) => (text: string) =>
      text === "止" ? narrow : wide;
    const texts = (
      mark: CellMemberPlacement,
      width: (text: string) => number,
    ) => {
      const { ctx, calls } = recorder();
      (ctx as { measureText: unknown }).measureText = (text: string) =>
        ({ width: width(text) }) as TextMetrics;
      drawCellMemberPlacement(ctx, mark, RECT, {
        isDarkMode: false,
        label: true,
      });
      return named(calls, "fillText").map((call) => call[1]);
    };
    const paused = placement({
      otherPlacedMembers: [PAUSED],
      allUnconfirmed: true,
    });
    // Room for both: the initial and the letter, once.
    expect(texts(paused, widths(room, room))).toEqual(["D止"]);
    // Room for one character only: the letter alone.
    expect(texts(paused, widths(room + 1, room))).toEqual(["止"]);
    // No room for that either: nothing.
    expect(texts(paused, widths(room + 1, room + 1))).toEqual([]);
    // Two members, one of them paused.
    expect(
      texts(
        placement({ otherPlacedMembers: [A, PAUSED] }),
        widths(room + 1, room),
      ),
    ).toEqual(["止"]);
    // Nobody is paused: no letter instead of the initial.
    expect(texts(placement(), widths(room + 1, room))).toEqual([]);
  });

  it("uses a grey that fits the display for two members or more", () => {
    const two = placement({ otherPlacedMembers: [A, B] });
    expect(named(draw(two), "strokeRect")[0].at(-1)).toBe("#334155");
    expect(named(draw(two, { isDarkMode: true }), "strokeRect")[0].at(-1)).toBe(
      "#CBD5E1",
    );
    expect(named(draw(two, { isDarkMode: true }), "fillRect")[0].at(-1)).toBe(
      "rgba(15, 23, 42, 0.9)",
    );
  });

  it("writes the initials along the lower edge when asked and the cell has room", () => {
    const two = placement({ otherPlacedMembers: [A, B] });
    expect(named(draw(two), "fillText")).toHaveLength(0);
    const calls = draw(two, { label: true });
    expect(named(calls, "fillText")[0].slice(0, 2)).toEqual(["fillText", "AB"]);
    expect(named(calls, "strokeText")).toHaveLength(1);
    expect(named(calls, "rotate")).toHaveLength(0);
    // Upright on a rotated map.
    expect(
      named(draw(two, { label: true, rotation: Math.PI / 2 }), "rotate")[0],
    ).toEqual(["rotate", -Math.PI / 2]);
    expect(
      named(
        draw(placement({ otherPlacedMembers: [A, B, GONE] }), { label: true }),
        "fillText",
      )[0][1],
    ).toBe("3人");
  });

  it("leaves the label out of a cell that has no room, and keeps the lower right corner free", () => {
    const small = { x: 0, y: 0, width: 24, height: 24 };
    expect(
      named(draw(placement(), { label: true }, small), "fillText"),
    ).toHaveLength(0);
    const { size, left } = cellMemberPlacementGeometry(RECT);
    const inset = left - RECT.x;
    const room = RECT.width - inset - size - (left + size + 2);
    expect(
      named(draw(placement(), { label: true }, RECT, room), "fillText"),
    ).toHaveLength(1);
    expect(
      named(draw(placement(), { label: true }, RECT, room + 0.5), "fillText"),
    ).toHaveLength(0);
  });
});
