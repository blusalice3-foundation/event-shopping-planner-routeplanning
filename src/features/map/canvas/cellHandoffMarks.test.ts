/**
 * The mark of a map cell for an open offer to hand an item over
 * (SHR-HAND-011): which cell gets which mark, where it goes, and how it is
 * drawn (a diamond in the lower right corner; the kinds differ by their
 * shape, not by colour alone).
 */
import { describe, expect, it } from "vitest";
import type { ExternalHandoffMark } from "../../../app/ports/MemberPlacementPort";
import {
  NO_CELL_HANDOFF_MARKS,
  buildCellHandoffMarks,
  cellHandoffMarkGeometry,
  cellMemberPlacementGeometry,
  drawCellHandoffMark,
} from "./cellMemberPlacements";

const cells = (entries: Record<string, string[]>) =>
  Object.entries(entries).flatMap(([key, ids]) =>
    ids.map((id) => ({ key, item: { id } })),
  );
const marks = (entries: Record<string, ExternalHandoffMark>) =>
  new Map(Object.entries(entries));

describe("the handoff marks of the map cells", () => {
  it("is the same empty map while no offer is open", () => {
    const items = cells({ "1-1": ["x"] });
    expect(buildCellHandoffMarks(items, undefined)).toBe(NO_CELL_HANDOFF_MARKS);
    expect(buildCellHandoffMarks(items, new Map())).toBe(NO_CELL_HANDOFF_MARKS);
    // An offer for an item that is on no cell marks nothing.
    expect(buildCellHandoffMarks(items, marks({ y: "incoming" }))).toBe(
      NO_CELL_HANDOFF_MARKS,
    );
  });

  it("marks the cells of the items with an open offer", () => {
    const result = buildCellHandoffMarks(
      cells({ "1-1": ["x"], "2-3": ["y", "z"], "4-4": ["w"] }),
      marks({ x: "outgoing", z: "other" }),
    );
    expect([...result]).toEqual([
      ["1-1", "outgoing"],
      ["2-3", "other"],
    ]);
  });

  it("shows the offer to answer before one's own, and that before the others'", () => {
    const of = (byItem: Record<string, ExternalHandoffMark>) =>
      buildCellHandoffMarks(
        cells({ "1-1": ["x", "y", "z"] }),
        marks(byItem),
      ).get("1-1");
    expect(of({ x: "other", y: "outgoing", z: "incoming" })).toBe("incoming");
    expect(of({ x: "incoming", y: "other", z: "outgoing" })).toBe("incoming");
    expect(of({ x: "other", y: "outgoing" })).toBe("outgoing");
    expect(of({ x: "other" })).toBe("other");
  });

  it("puts the mark into the lower right corner, the mirror of the square", () => {
    const rect = { x: 100, y: 40, width: 60, height: 30 };
    const left = cellMemberPlacementGeometry(rect);
    const right = cellHandoffMarkGeometry(rect);
    expect(right.size).toBe(left.size);
    expect(right.top).toBe(left.top);
    // As far from the right edge as the square is from the left one.
    expect(rect.x + rect.width - (right.left + right.size)).toBeCloseTo(
      left.left - rect.x,
    );
    // The two marks of a small cell do not lie over each other.
    const small = { x: 0, y: 0, width: 16, height: 16 };
    const smallLeft = cellMemberPlacementGeometry(small);
    expect(cellHandoffMarkGeometry(small).left).toBeGreaterThanOrEqual(
      smallLeft.left + smallLeft.size,
    );
  });
});

describe("drawing the handoff mark of a cell", () => {
  const rect = { x: 0, y: 0, width: 40, height: 40 };
  const recorder = () => {
    const calls: string[] = [];
    const state = {
      fillStyle: "" as string | CanvasGradient | CanvasPattern,
      strokeStyle: "" as string | CanvasGradient | CanvasPattern,
      lineWidth: 1,
      lineJoin: "miter" as CanvasLineJoin,
    };
    const ctx = {
      ...state,
      save: () => calls.push("save"),
      restore: () => calls.push("restore"),
      beginPath: () => calls.push("beginPath"),
      moveTo: () => calls.push("moveTo"),
      lineTo: () => calls.push("lineTo"),
      closePath: () => calls.push("closePath"),
      fill() {
        calls.push(`fill:${String(this.fillStyle)}`);
      },
      stroke() {
        calls.push(`stroke:${String(this.strokeStyle)}`);
      },
      setLineDash: (dash: number[]) =>
        calls.push(`dash:${dash.length ? "on" : "off"}`),
    };
    return { ctx, calls };
  };
  const draw = (mark: ExternalHandoffMark, isDarkMode = false): string[] => {
    const { ctx, calls } = recorder();
    drawCellHandoffMark(ctx, mark, rect, { isDarkMode });
    return calls;
  };
  const fillsOf = (calls: string[]): string[] =>
    calls.filter((call) => call.startsWith("fill:"));

  it("draws a diamond: four corners, twice (the ground and the mark)", () => {
    const calls = draw("outgoing");
    expect(calls.filter((call) => call === "moveTo")).toHaveLength(2);
    expect(calls.filter((call) => call === "lineTo")).toHaveLength(6);
    expect(calls[0]).toBe("save");
    expect(calls.at(-1)).toBe("restore");
  });

  it("fills the diamond only for an offer this device's user can answer", () => {
    // The ground is always filled; the mark itself only for `incoming`.
    expect(fillsOf(draw("incoming"))).toHaveLength(2);
    expect(fillsOf(draw("outgoing"))).toHaveLength(1);
    expect(fillsOf(draw("other"))).toHaveLength(1);
  });

  it("dashes the frame only for an offer between other members", () => {
    expect(draw("other")).toContain("dash:on");
    expect(draw("outgoing")).not.toContain("dash:on");
    expect(draw("incoming")).not.toContain("dash:on");
    // The dash does not stay on the canvas.
    const calls = draw("other");
    expect(calls.lastIndexOf("dash:off")).toBeGreaterThan(
      calls.lastIndexOf("dash:on"),
    );
  });

  it("uses a colour that fits the display", () => {
    const stroke = (dark: boolean): string | undefined =>
      draw("outgoing", dark).find((call) => call.startsWith("stroke:"));
    expect(stroke(false)).not.toBe(stroke(true));
  });
});
