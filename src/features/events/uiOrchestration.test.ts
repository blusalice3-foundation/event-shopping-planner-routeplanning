import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../types/item";
import {
  buildImportCompletionMessage,
  resolveVanishedDayTab,
} from "./uiOrchestration";

const dayItem = (id: string, eventDate: string) =>
  ({ id, eventDate }) as ShoppingItem;

describe("resolveVanishedDayTab", () => {
  it("moves to the first remaining day when the shown day's last item was deleted", () => {
    expect(
      resolveVanishedDayTab(
        ["1日目", "3日目"],
        "2日目",
        [dayItem("1", "1日目"), dayItem("2", "2日目"), dayItem("3", "3日目")],
        [dayItem("1", "1日目"), dayItem("3", "3日目")],
      ),
    ).toBe("1日目");
  });

  it("follows an item whose participation day was changed away from the shown day", () => {
    expect(
      resolveVanishedDayTab(
        ["1日目", "2日目"],
        "3日目",
        [dayItem("1", "1日目"), dayItem("2", "2日目"), dayItem("3", "3日目")],
        [
          dayItem("1", "1日目"),
          dayItem("2", "2日目"),
          dayItem("3", " 2日目　"),
        ],
      ),
    ).toBe("2日目");
  });

  it("prefers the earliest destination day when items moved to several days", () => {
    expect(
      resolveVanishedDayTab(
        ["1日目", "2日目", "4日目"],
        "3日目",
        [dayItem("5", "3日目"), dayItem("6", "3日目")],
        [dayItem("5", "4日目"), dayItem("6", "2日目"), dayItem("1", "1日目")],
      ),
    ).toBe("2日目");
  });

  it("ignores previous items from other days", () => {
    expect(
      resolveVanishedDayTab(
        ["1日目", "2日目"],
        "3日目",
        [dayItem("2", "2日目")],
        [dayItem("1", "1日目"), dayItem("2", "2日目")],
      ),
    ).toBe("1日目");
  });

  it("returns null to open the add screen when no day remains", () => {
    expect(
      resolveVanishedDayTab([], "1日目", [dayItem("1", "1日目")], []),
    ).toBeNull();
  });
});

describe("buildImportCompletionMessage", () => {
  it("reports restored field values without a retired sheet-field fallback notice", () => {
    expect(
      buildImportCompletionMessage({
        errors: [],
        eventName: "ユーザー登録",
        isUpdate: true,
        itemCount: 2,
      }),
    ).toBe("ユーザー登録を更新しました。\n2件");
  });
});
