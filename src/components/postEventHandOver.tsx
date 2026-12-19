import { SharingHandoffAfterCheckButton } from "../features/sharing/components/SharingHandoffMark";
import type { PostEventDistributionCheckExtraAction } from "./PostEventDistributionCheckDialog";

const SHARING_UI_ENABLED = import.meta.env.VITE_SHARING_ENABLED === "true";

/**
 * 「事後通販･頒布可否確認」の画面へ足す、共有の操作（SHR-HAND-013）。限数にした直後の
 * アイテムを、回答を記録したうえで、メンバーへ渡す。画面そのものは、共有を知らない。
 * 共有していないイベントでは、ボタンは何も描かない。機能フラグがOFFの版には入らない。
 */
export const postEventHandOverAction:
  | PostEventDistributionCheckExtraAction
  | undefined = SHARING_UI_ENABLED
  ? ({ items, record, className }) => (
      <SharingHandoffAfterCheckButton
        items={items}
        onRecord={record}
        className={className}
      />
    )
  : undefined;
