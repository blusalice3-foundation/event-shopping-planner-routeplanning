/**
 * 複数の経路を1つの地図へ一緒に描くときの、破線の種類（共有: 全員の回る順番。SHR-ROUTE-010）。
 * 実線は、この端末の経路だけが使う。`dash` は、線の太さを1とした、線と空きの長さの並び。
 * 経路の数が種類の数を超えたら、最初の種類へ戻る。
 */
export const ROUTE_BROKEN_LINES = [
  { name: "破線", dash: [4, 3] },
  { name: "点線", dash: [0.5, 2.5] },
  { name: "一点鎖線", dash: [7, 2.5, 0.5, 2.5] },
  { name: "長い破線", dash: [10, 3] },
] as const satisfies readonly {
  readonly name: string;
  readonly dash: readonly number[];
}[];

/** `pattern` 番目（0, 1, 2, …）の経路の、破線の種類。 */
export const routeBrokenLine = (
  pattern: number,
): (typeof ROUTE_BROKEN_LINES)[number] =>
  ROUTE_BROKEN_LINES[Math.abs(Math.trunc(pattern)) % ROUTE_BROKEN_LINES.length];
