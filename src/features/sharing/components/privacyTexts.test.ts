/**
 * The sentences of the privacy texts about a member's adds (design 16.1,
 * SHR-ADD-003, SHR-ADD-009), and about the offers to hand an item over
 * (SHR-DEC-061).
 */
import { describe, expect, it } from "vitest";
import { SHARING_LIMITS } from "../domain/shareability";
import {
  CREATE_ROOM_PRIVACY,
  HANDOFF_PRIVACY,
  ITEM_CREATOR_PRIVACY,
  JOIN_ROOM_PRIVACY,
  PLACEMENT_MARK_PRIVACY,
  SIGN_IN_PRIVACY,
} from "./privacyTexts";

describe("the privacy texts about a member's adds", () => {
  it("say to both sides that who added an item is kept and shown", () => {
    expect(ITEM_CREATOR_PRIVACY).toBe(
      "アイテムには、追加した人を区別する値が残ります。誰が追加したかは、参加者全員に、ニックネームで表示されます。",
    );
    expect(CREATE_ROOM_PRIVACY.points).toContain(ITEM_CREATOR_PRIVACY);
    expect(JOIN_ROOM_PRIVACY.points).toContain(ITEM_CREATOR_PRIVACY);
  });

  it("tell the host what the members can add and change", () => {
    expect(SHARING_LIMITS.memberAddedItemCount).toBe(50);
    expect(CREATE_ROOM_PRIVACY.points).toContain(
      "参加者は全員、購入状態、価格、備考を書き換えられます。参加者は、アイテムを 1 件ずつ追加でき（1 人 50 件まで）、自分が追加したアイテムの内容（URL と保護設定を含む）の変更と削除ができます。それ以外の、まとめての追加、ほかの人が追加したアイテムの削除と内容（URL と保護設定を含む）の変更ができるのは、共有を始めたあなただけです。保護設定が「保護なし」のアイテムは、誰かが購入を記録すると、自動で「削除のみ許可」になります。",
    );
    // The sentence it replaced said that only the host adds items.
    expect(
      CREATE_ROOM_PRIVACY.points.some((point) =>
        point.includes("アイテムの追加、削除、内容"),
      ),
    ).toBe(false);
  });

  it("tell a member what it can add, and that the item stays after it left", () => {
    expect(JOIN_ROOM_PRIVACY.points).toContain(
      "あなたは、アイテムを 1 件ずつ追加できます（50 件まで）。追加したアイテムは、参加者全員に届き、あなたが退出した後も共有に残ります。自分が追加したアイテムは、内容（URL と保護設定を含む）の変更と削除ができます。",
    );
  });
});

describe("the privacy texts about the handoffs", () => {
  it("say to both sides, before the room is made or joined, that every member sees the offers", () => {
    expect(HANDOFF_PRIVACY).toBe(
      "アイテムの受け渡しの申し出（誰が、どのアイテムを、誰へ渡そうとしているか、誰から引き受けようとしているか）は、参加者全員に見えます。",
    );
    expect(CREATE_ROOM_PRIVACY.points).toContain(HANDOFF_PRIVACY);
    expect(JOIN_ROOM_PRIVACY.points).toContain(HANDOFF_PRIVACY);
  });
});

describe("the word for an item in the privacy texts (SHR-DEC-098)", () => {
  it("is アイテム, not 品目, in every sentence", () => {
    const sentences = [
      PLACEMENT_MARK_PRIVACY,
      HANDOFF_PRIVACY,
      ITEM_CREATOR_PRIVACY,
      ...[SIGN_IN_PRIVACY, CREATE_ROOM_PRIVACY, JOIN_ROOM_PRIVACY].flatMap(
        (text) => [text.lead, ...text.points],
      ),
    ];
    for (const sentence of sentences) {
      expect(sentence).not.toContain("品目");
    }
    expect(
      CREATE_ROOM_PRIVACY.points.some((point) => point.includes("アイテム")),
    ).toBe(true);
    expect(
      JOIN_ROOM_PRIVACY.points.some((point) => point.includes("アイテム")),
    ).toBe(true);
  });
});
