/**
 * The sentences of the privacy texts about a member's adds (design 16.1,
 * SHR-ADD-003, SHR-ADD-009), about the offers to hand an item over
 * (SHR-DEC-061), and about the pause marks and the takeover of a paused
 * member's list (SHR-TAKE-001, SHR-TAKE-007, SHR-TAKE-008).
 */
import { describe, expect, it } from "vitest";
import { SHARING_LIMITS } from "../domain/shareability";
import {
  CREATE_ROOM_PRIVACY,
  HANDOFF_PRIVACY,
  HOLDER_EDIT_PRIVACY,
  ITEM_CREATOR_PRIVACY,
  JOIN_ROOM_PRIVACY,
  PAUSE_BY_OTHERS_PRIVACY,
  PLACEMENT_MARK_PRIVACY,
  SIGN_IN_PRIVACY,
  TAKEOVER_PRIVACY,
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
      "参加者は全員、購入状態、価格、備考を書き換えられます。参加者は、アイテムを 1 件ずつ追加でき（1 人 50 件まで）、自分が追加したアイテムの内容（URL と保護設定を含む）の変更と削除ができます。それ以外の、まとめての追加、ほかの人が追加したアイテムの削除と内容（URL と保護設定を含む）の変更ができるのは、次の場合を除いて、共有を始めたあなただけです。保護設定が「保護なし」のアイテムは、誰かが購入を記録すると、自動で「削除のみ許可」になります。",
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

  it("say to both sides what whoever holds an item changes (SHR-DEC-262)", () => {
    expect(HOLDER_EDIT_PRIVACY).toBe(
      "受け渡しや引き継ぎでアイテムを受け取った参加者は、持っている間、そのアイテムの内容を変更できます（参加日、保護設定、削除を除く）。",
    );
    for (const text of [CREATE_ROOM_PRIVACY, JOIN_ROOM_PRIVACY]) {
      // Right before the sentence about who added an item.
      const at = text.points.indexOf(ITEM_CREATOR_PRIVACY);
      expect(text.points[at - 1]).toBe(HOLDER_EDIT_PRIVACY);
    }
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

describe("the privacy texts about the pause marks and the takeover", () => {
  it("say to both sides who sees the marks and the takeovers, and that others can set the mark", () => {
    expect(TAKEOVER_PRIVACY).toBe(
      "巡回を中断した参加者の印（誰が、誰に、どの日に付けたか）と、その人の残りを誰が引き継いだかは、参加者全員に見えます。",
    );
    expect(PAUSE_BY_OTHERS_PRIVACY).toBe(
      "ほかの参加者は、あなたを「中断」にできます。その間、あなたの実行リストの残りを、ほかの参加者が引き継げます。あなたは、いつでも「中断」を外せます。",
    );
    for (const text of [CREATE_ROOM_PRIVACY, JOIN_ROOM_PRIVACY]) {
      // Right after the sentence about the offers, in this order.
      const at = text.points.indexOf(HANDOFF_PRIVACY);
      expect(text.points.slice(at + 1, at + 3)).toEqual([
        TAKEOVER_PRIVACY,
        PAUSE_BY_OTHERS_PRIVACY,
      ]);
    }
  });
});

describe("the word for an item in the privacy texts (SHR-DEC-098)", () => {
  it("is アイテム, not 品目, in every sentence", () => {
    const sentences = [
      PLACEMENT_MARK_PRIVACY,
      HANDOFF_PRIVACY,
      TAKEOVER_PRIVACY,
      PAUSE_BY_OTHERS_PRIVACY,
      ITEM_CREATOR_PRIVACY,
      HOLDER_EDIT_PRIVACY,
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
