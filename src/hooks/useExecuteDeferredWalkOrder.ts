import { useState } from "react";

/** 実行モードの表示のうち、まとめて回る分を表示する状態。 */
export type ExecuteDeferredStatus = "Postpone" | "Late";

interface Entry {
  key: string | null;
  order: readonly string[] | null;
}

const NO_ENTRY: Entry = { key: null, order: null };

/**
 * 実行モードの「後回し」「遅参」の表示へ入った時点で、訪問先の順を1回だけ決め、
 * その表示の間、同じ順を返す。表示が変わる・日やイベントが変わる・設定が変わると、
 * 決め直す（「巡回順」などの表示では、順を持たない）。
 *
 * `plan` は、入った時点の描画の値で順を計算する。null を返したとき（地図が無い
 * など）は、今までの順のまま。
 *
 * 「後回し」「遅参」以外の表示の間は、状態を1つ比べるだけで、何も計算しない。
 */
export function useExecuteDeferredWalkOrder(input: {
  /** 設定が ON で、その日が実行モードのとき。 */
  enabled: boolean;
  sortState: string;
  /** イベントと日。変わると、順を決め直す。 */
  scopeKey: string;
  plan: (status: ExecuteDeferredStatus) => readonly string[] | null;
}): readonly string[] | null {
  const status: ExecuteDeferredStatus | null =
    input.enabled &&
    (input.sortState === "Postpone" || input.sortState === "Late")
      ? input.sortState
      : null;
  const key = status === null ? null : `${input.scopeKey}\u001f${status}`;
  const [entry, setEntry] = useState<Entry>(NO_ENTRY);
  if (entry.key === key) return entry.order;
  // 表示へ入った描画の中で決める（その描画から、新しい順で表示する）。
  const next: Entry =
    status === null ? NO_ENTRY : { key, order: input.plan(status) };
  setEntry(next);
  return next.order;
}
