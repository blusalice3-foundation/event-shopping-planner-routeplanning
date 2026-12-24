/**
 * What is said when an item of a shared event is deleted (SHR-DEC-257 to
 * 259): to the members when another member deleted items, and to whoever is
 * about to delete an item another member holds in an execute list.
 */
import { handoffReceiverUid, type HandoffDocument } from "./handoffs";

/** One item another member deleted. `held`: it was in this device's lists. */
export const itemDeletedNotice = (
  name: string,
  label: string,
  held: boolean,
): string =>
  held
    ? `${name}さんが「${label}」を削除したため、あなたの実行リストから外れました。`
    : `${name}さんが「${label}」を削除しました。`;

/**
 * Several items one member deleted that arrived together. `heldCount`: how
 * many of them were in this device's execute lists.
 */
export const itemsDeletedNotice = (
  name: string,
  count: number,
  heldCount: number,
): string =>
  heldCount <= 0
    ? `${name}さんが${count}件のアイテムを削除しました。`
    : heldCount >= count
      ? `${name}さんが${count}件のアイテムを削除したため、あなたの実行リストから外れました。`
      : `${name}さんが${count}件のアイテムを削除しました。うち${heldCount}件は、あなたの実行リストから外れました。`;

/** Several items one member added that arrived together. */
export const itemsAddedNotice = (name: string, count: number): string =>
  `${name}さんが${count}件のアイテムを追加しました。`;

/** Several other changes of one member that arrived together. */
export const itemsChangedNotice = (name: string, count: number): string =>
  `${name}さんが${count}件のアイテムを変更しました。`;

/**
 * How another member holds an item in an execute list: by a handoff they
 * received and have not dealt with (`entrusted`), by a takeover (`takeover`),
 * or by having put it there (`listed`).
 */
export type ItemHolding = "listed" | "entrusted" | "takeover";

export interface ItemHolder {
  nickname: string;
  holding: ItemHolding;
}

/**
 * The other members who hold an item in an execute list, as far as this
 * device knows their routes (`marks`: one a member), each with how: a member
 * who received the item by an accepted handoff that is not dealt with holds
 * it in trust, or took it over.
 */
export const deletionHolders = (
  marks: readonly { uid: string; nickname: string }[],
  accepted: readonly HandoffDocument[] | undefined,
): ItemHolder[] =>
  marks.map(({ uid, nickname }) => {
    const received = accepted?.find(
      (handoff) => handoffReceiverUid(handoff) === uid,
    );
    return {
      nickname,
      holding: !received
        ? "listed"
        : received.kind === "takeover"
          ? "takeover"
          : "entrusted",
    };
  });

/**
 * The line the confirmation of an update from the sheet adds when it deletes
 * items other members hold in an execute list (SHR-DEC-259); null when it
 * deletes none of them.
 */
export const deletionHeldCountNote = (
  total: number,
  held: number,
): string | null =>
  held <= 0
    ? null
    : `削除する${total}件のうち${held}件が、ほかのメンバーの実行リストに入っています。`;

const HOLDING_LABEL: Readonly<Record<ItemHolding, string>> = {
  listed: "",
  entrusted: "（受託中）",
  takeover: "（引継済）",
};

/**
 * The line the confirmation of a deletion adds when other members hold the
 * item in an execute list (SHR-DEC-259); null when nobody does.
 */
export const deletionHoldersNote = (
  holders: readonly ItemHolder[],
): string | null =>
  holders.length === 0
    ? null
    : `このアイテムは、${holders
        .map(
          (holder) => `${holder.nickname}さん${HOLDING_LABEL[holder.holding]}`,
        )
        .join("、")}の実行リストに入っています。`;
