import { describe, expect, it } from "vitest";
import type { HandoffDocument } from "./handoffs";
import {
  deletionHeldCountNote,
  deletionHolders,
  deletionHoldersNote,
  itemDeletedNotice,
  itemsAddedNotice,
  itemsChangedNotice,
  itemsDeletedNotice,
} from "./itemDeletionTexts";

const handoff = (patch: Partial<HandoffDocument>): HandoffDocument => ({
  handoffId: "host_a",
  itemId: "a",
  dayKey: "1日目",
  holderUid: "host",
  takerUid: "member",
  kind: "give",
  status: "accepted",
  createdByUid: "host",
  respondedByUid: "member",
  holderKept: false,
  rowVersion: 2,
  createdAt: 1,
  updatedAt: 2,
  ...patch,
});

describe("the notices of deleted items (SHR-DEC-257, SHR-DEC-258)", () => {
  it("says that one item left this device's execute list", () => {
    expect(itemDeletedNotice("げすと", "サークル / 本", false)).toBe(
      "げすとさんが「サークル / 本」を削除しました。",
    );
    expect(itemDeletedNotice("げすと", "サークル / 本", true)).toBe(
      "げすとさんが「サークル / 本」を削除したため、あなたの実行リストから外れました。",
    );
  });

  it("sums up several deletions, with how many left the execute list", () => {
    expect(itemsDeletedNotice("ほすと", 3, 0)).toBe(
      "ほすとさんが3件のアイテムを削除しました。",
    );
    expect(itemsDeletedNotice("ほすと", 3, 2)).toBe(
      "ほすとさんが3件のアイテムを削除しました。うち2件は、あなたの実行リストから外れました。",
    );
    expect(itemsDeletedNotice("ほすと", 3, 3)).toBe(
      "ほすとさんが3件のアイテムを削除したため、あなたの実行リストから外れました。",
    );
  });

  it("tells additions and other changes apart", () => {
    expect(itemsAddedNotice("ほすと", 30)).toBe(
      "ほすとさんが30件のアイテムを追加しました。",
    );
    expect(itemsChangedNotice("ほすと", 2)).toBe(
      "ほすとさんが2件のアイテムを変更しました。",
    );
  });
});

describe("the line of the confirmation of a deletion (SHR-DEC-259)", () => {
  const sub = { uid: "member", nickname: "さぶ" };
  const guest = { uid: "third", nickname: "げすと" };

  it("is absent while nobody else holds the item", () => {
    expect(deletionHoldersNote(deletionHolders([], undefined))).toBeNull();
    // A handoff alone does not count: the routes say who holds the item.
    expect(deletionHoldersNote(deletionHolders([], [handoff({})]))).toBeNull();
  });

  it("names the members whose execute lists hold the item", () => {
    expect(deletionHoldersNote(deletionHolders([sub], undefined))).toBe(
      "このアイテムは、さぶさんの実行リストに入っています。",
    );
    expect(deletionHoldersNote(deletionHolders([sub, guest], []))).toBe(
      "このアイテムは、さぶさん、げすとさんの実行リストに入っています。",
    );
  });

  it("says who holds it in trust and who took it over", () => {
    expect(deletionHoldersNote(deletionHolders([sub], [handoff({})]))).toBe(
      "このアイテムは、さぶさん（受託中）の実行リストに入っています。",
    );
    // An offer to take that the holder accepted: the taker received it.
    expect(
      deletionHoldersNote(
        deletionHolders(
          [guest],
          [
            handoff({
              kind: "take",
              takerUid: "third",
              createdByUid: "third",
              respondedByUid: "host",
            }),
          ],
        ),
      ),
    ).toBe("このアイテムは、げすとさん（受託中）の実行リストに入っています。");
    expect(
      deletionHoldersNote(
        deletionHolders(
          [sub, guest],
          [
            handoff({
              kind: "takeover",
              takerUid: "third",
              createdByUid: "third",
              respondedByUid: "third",
            }),
          ],
        ),
      ),
    ).toBe(
      "このアイテムは、さぶさん、げすとさん（引継済）の実行リストに入っています。",
    );
  });

  it("counts them for an update that deletes several items", () => {
    expect(deletionHeldCountNote(3, 0)).toBeNull();
    expect(deletionHeldCountNote(3, 2)).toBe(
      "削除する3件のうち2件が、ほかのメンバーの実行リストに入っています。",
    );
  });

  it("does not count a handoff that is still open", () => {
    expect(
      deletionHoldersNote(
        deletionHolders(
          [sub],
          [handoff({ status: "open", respondedByUid: null })],
        ),
      ),
    ).toBe("このアイテムは、さぶさんの実行リストに入っています。");
  });
});
