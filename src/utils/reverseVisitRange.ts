import type { ShoppingItem } from "../types/item";
import { buildExecutionVisitProjectionKey } from "./visitProjection";

/**
 * 訪問リストの区間反転。`start`〜`end`（両端を含む位置）の範囲を反転した並びを返す。
 *
 * - 範囲が1つの訪問先（スペース）の中だけなら、範囲内の品目の順を逆にする。
 * - 複数の訪問先にまたがる場合は、範囲に含まれる訪問先の品目がすべて入るように
 *   範囲を広げ、訪問先のまとまりの並びを逆にする。まとまりの中の順は保つ。
 *   まとまりの単位は「入れ替え」（swapVisitItems）と同じ訪問先のキー。
 *
 * 範囲が一覧に無い場合は null を返す。
 */
export function reverseVisitRange(
  items: readonly ShoppingItem[],
  start: number,
  end: number,
): ShoppingItem[] | null {
  const min = Math.min(start, end);
  const max = Math.max(start, end);
  if (min < 0 || max >= items.length) return null;
  const keys = items.map(buildExecutionVisitProjectionKey);
  if (new Set(keys.slice(min, max + 1)).size === 1) {
    const result = [...items];
    result.splice(min, max - min + 1, ...items.slice(min, max + 1).reverse());
    return result;
  }

  let from = min;
  let to = max;
  for (;;) {
    const spanKeys = new Set(keys.slice(from, to + 1));
    let nextFrom = from;
    let nextTo = to;
    keys.forEach((key, index) => {
      if (!spanKeys.has(key)) return;
      nextFrom = Math.min(nextFrom, index);
      nextTo = Math.max(nextTo, index);
    });
    if (nextFrom === from && nextTo === to) break;
    from = nextFrom;
    to = nextTo;
  }

  const visitOrder: string[] = [];
  const members = new Map<string, ShoppingItem[]>();
  for (let index = from; index <= to; index++) {
    const key = keys[index];
    const visit = members.get(key);
    if (visit) visit.push(items[index]);
    else {
      members.set(key, [items[index]]);
      visitOrder.push(key);
    }
  }
  return [
    ...items.slice(0, from),
    ...visitOrder.reverse().flatMap((key) => members.get(key)!),
    ...items.slice(to + 1),
  ];
}
