import React from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DayMapData, HallDefinition } from "../../types/map";
import MapCanvas from "./MapCanvas";

vi.mock("../../features/map/routing/useRouteCalculation", () => ({
  useRouteCalculation: () => ({ result: [], pending: false }),
}));

// 監査 5番（2026-12-26）：「表示ホール」を選ぶと、そのホールを画面に収める。位置は、
// 回転の前の座標だけで決めていたので、回転したマップでは、別の場所が出ていた。
const SIZE = 280;
const mapData: DayMapData = {
  maxRow: 60,
  maxCol: 60,
  cells: [],
  mergedCells: [],
  blocks: [],
};
// マップの真ん中（30.5, 30.5）から離れた、右上のホール。
const hall: HallDefinition = {
  id: "hall-east",
  name: "東",
  vertices: [
    { row: 8, col: 48 },
    { row: 8, col: 51 },
    { row: 11, col: 51 },
    { row: 11, col: 48 },
  ],
  blockNames: [],
};

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(SIZE);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(SIZE);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: SIZE,
    bottom: SIZE,
    width: SIZE,
    height: SIZE,
    toJSON: () => ({}),
  });
});

afterEach(async () => {
  try {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each([0, 90, 180, 270, 45])(
  "puts the chosen hall in the middle of the view with the map turned %i degrees",
  (rotationAngle) => {
    const onCellClick = vi.fn();
    const owner = { current: { x: 0, y: 0 } };
    const zoom = { current: 50 };
    const element = (selectedHall?: HallDefinition) => (
      <MapCanvas
        mapData={mapData}
        mapName="map"
        items={[]}
        executeModeItemIds={[]}
        zoomLevel={50}
        onZoomChange={() => {}}
        offsetRef={owner}
        viewportZoomRef={zoom}
        rotationAngle={rotationAngle}
        isRouteVisible={false}
        selectedHall={selectedHall}
        onCellClick={onCellClick}
      />
    );
    const view = render(element());
    view.rerender(element(hall));
    const canvas = view.container.querySelector("canvas");
    if (!canvas) throw new Error("The map canvas is missing.");

    // 画面の真ん中を押すと、ホールの中のセルに当たる（ホールは 8〜11行・48〜51列）。
    fireEvent.click(canvas, { clientX: SIZE / 2, clientY: SIZE / 2 });
    expect(onCellClick).toHaveBeenCalledTimes(1);
    const [row, col] = onCellClick.mock.calls[0] as [number, number];
    expect(row).toBeGreaterThanOrEqual(8);
    expect(row).toBeLessThanOrEqual(11);
    expect(col).toBeGreaterThanOrEqual(48);
    expect(col).toBeLessThanOrEqual(51);
  },
);
