/**
 * 新しいホールのグループを、ホール順のどこへ入れるか。
 *
 * 優先のグループは、同じホールの通常のグループより先に回る位置へ入れる。
 * - 「最優先」：同じホールの「優先」のグループがあれば、その直前。
 *   無ければ、通常のグループの直前。
 * - 「優先」：同じホールの通常のグループの直前。
 * - 基準にするグループがホール順に無いとき、および通常のグループは、末尾。
 *
 * 訪問リスト・マップのポップアップの優先度の変更と、保存の共通の処理
 * （アイテム編集、実行列への移動など）の両方で、この規則を使う。
 *
 * `baseIndex`：同じホールの通常のグループの位置（無ければ -1）。
 * `priorityIndex`：同じホールの「優先」のグループの位置（無ければ -1）。
 */
export function newHallGroupIndex(input: {
  length: number;
  priority: "none" | "priority" | "highest";
  baseIndex: number;
  priorityIndex: number;
}): number {
  const { length, priority, baseIndex, priorityIndex } = input;
  if (priority === "highest" && priorityIndex !== -1) return priorityIndex;
  if (priority !== "none" && baseIndex !== -1) return baseIndex;
  return length;
}
