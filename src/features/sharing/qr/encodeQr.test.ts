import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { buildInviteUrl } from "../domain/inviteLink";
import { QR_QUIET_ZONE, encodeQr, qrPath } from "./encodeQr";

const URL_TEXT = buildInviteUrl(
  "https://esp-sharing-test.example",
  "abcdefghijklmnopqrstuvwxyzABCDEF",
);

/** The symbol as an image: `scale` pixels per module, with the quiet zone. */
function rasterize(matrix: boolean[][], scale: number) {
  const modules = matrix.length + QR_QUIET_ZONE * 2;
  const size = modules * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy += 1)
        for (let dx = 0; dx < scale; dx += 1) {
          const offset =
            (((y + QR_QUIET_ZONE) * scale + dy) * size +
              (x + QR_QUIET_ZONE) * scale +
              dx) *
            4;
          data[offset] = 0;
          data[offset + 1] = 0;
          data[offset + 2] = 0;
        }
    }),
  );
  return { data, size };
}

/** Draws the modules back from the SVG path, to check the path itself. */
function matrixFromPath(path: string, size: number): boolean[][] {
  const matrix = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );
  for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const x = Number(match[1]) - QR_QUIET_ZONE;
    const y = Number(match[2]) - QR_QUIET_ZONE;
    const run = Number(match[3]);
    expect(match[4]).toBe(match[3]);
    for (let step = 0; step < run; step += 1) matrix[y]![x + step] = true;
  }
  return matrix;
}

describe("encodeQr", () => {
  // QRコードは招待のURLそのものを表す。別の読み取り器で読み、同じ文字列に戻ることを確かめる。
  it("makes a symbol an independent decoder reads back as the same link", () => {
    const matrix = encodeQr(URL_TEXT);
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
    const image = rasterize(matrix, 4);
    const decoded = jsQR(image.data, image.size, image.size);
    expect(decoded?.data).toBe(URL_TEXT);
  });

  // 行と列を取り違えていないこと：位置検出パターンは左上・右上・左下にあり、右下には無い。
  it("is oriented by rows: finder patterns at three corners, not the bottom right", () => {
    const matrix = encodeQr(URL_TEXT);
    const size = matrix.length;
    const finderAt = (top: number, left: number) =>
      [0, 6].every((offset) =>
        [0, 1, 2, 3, 4, 5, 6].every(
          (step) =>
            matrix[top + offset]![left + step] === true &&
            matrix[top + step]![left + offset] === true,
        ),
      ) && matrix[top + 1]![left + 1] === false;
    expect(finderAt(0, 0)).toBe(true);
    expect(finderAt(0, size - 7)).toBe(true);
    expect(finderAt(size - 7, 0)).toBe(true);
    expect(finderAt(size - 7, size - 7)).toBe(false);
    // The dark module next to the bottom-left finder: row 4V+9, column 8.
    expect(matrix[size - 8]![8]).toBe(true);
  });

  it("is the same symbol each time for the same text", () => {
    expect(encodeQr(URL_TEXT)).toEqual(encodeQr(URL_TEXT));
    expect(encodeQr(`${URL_TEXT}x`)).not.toEqual(encodeQr(URL_TEXT));
  });
});

describe("qrPath", () => {
  it("covers exactly the dark modules, offset by the quiet zone", () => {
    const matrix = encodeQr(URL_TEXT);
    const path = qrPath(matrix);
    expect(matrixFromPath(path, matrix.length)).toEqual(matrix);
    expect(path.startsWith(`M${QR_QUIET_ZONE} ${QR_QUIET_ZONE}h7v1h-7z`)).toBe(
      true,
    );
  });

  it("joins neighbouring dark modules of a row into one run", () => {
    expect(
      qrPath([
        [true, true, false, true],
        [false, false, false, false],
      ]),
    ).toBe("M4 4h2v1h-2zM7 4h1v1h-1z");
    expect(qrPath([])).toBe("");
  });
});
