import { SharingHandoffAfterCheckButton } from "../features/sharing/components/SharingHandoffMark";
import type { ShoppingItem } from "../types/item";
import type { PostEventDistributionCheckExtraAction } from "./PostEventDistributionCheckDialog";

// 機能フラグがOFFの版には入らない（試験は、動きを確かめるために読む）。
const SHARING_ENTRY_BUILT_IN: boolean =
  import.meta.env.VITE_SHARING_ENABLED === "true" ||
  import.meta.env.MODE === "test";

/**
 * 「事後通販･頒布可否確認」の画面へ足す、共有の操作（SHR-HAND-013）。限数にした直後の
 * アイテムを、回答を記録したうえで、メンバーへ渡す。画面そのものは、共有を知らない。
 * 共有していないイベントでは、ボタンは何も描かない。機能フラグがOFFの版には入らない。
 *
 * 画面は、開いたときのアイテムを持っている（「全売切」のように、押した直前の状態のまま
 * 渡されることがある）。渡せるかどうかは、いまの状態で決めるので、`latestItem` で
 * 読み直す。
 */
export const postEventHandOverFor = (
  latestItem: (itemId: string) => ShoppingItem | undefined,
): PostEventDistributionCheckExtraAction | undefined =>
  SHARING_ENTRY_BUILT_IN
    ? ({ items, record, className }) => (
        <SharingHandoffAfterCheckButton
          items={items.map((item) => latestItem(item.id) ?? item)}
          onRecord={record}
          className={className}
        />
      )
    : undefined;
