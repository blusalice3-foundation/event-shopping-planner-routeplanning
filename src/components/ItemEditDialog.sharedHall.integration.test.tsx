import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  ItemEntryRules,
  ItemEntryScope,
} from "../app/ports/ItemEntryRulesPort";
import { ItemEntryRulesContext } from "../app/state/itemEntryRules";
import { UNKNOWN_ROLE_REASON } from "../features/sharing/domain/itemChangeGuard";
import {
  MEMBER_MAP_LAYOUT_REASON,
  sharedItemEntryRules,
} from "../features/sharing/domain/itemEntryRules";
import type { ShoppingItem } from "../types/item";
import type { HallDefinition } from "../types/map";
import { ItemEditDialog } from "./ItemEditDialog";

const item: ShoppingItem = {
  id: "item-1",
  circle: "サークル",
  title: "新刊",
  eventDate: "1日目",
  block: "A",
  number: "01",
  price: 500,
  quantity: 2,
  remarks: "",
  purchaseStatus: "None",
};
// Two halls take the item's block, so the hall selector is shown.
const halls: HallDefinition[] = [
  { id: "east", name: "東ホール", vertices: [], blockNames: ["A"] },
  { id: "west", name: "西ホール", vertices: [], blockNames: ["A", "B"] },
  { id: "south", name: "南ホール", vertices: [], blockNames: ["C"] },
];
const OPEN_HINT = "候補列を含む共有先すべてに選択・解除を適用します";

const scopeOf = (rules: ItemEntryRules): ItemEntryScope => ({
  rules,
  refuse: vi.fn(),
});
const renderDialog = (
  scope: ItemEntryScope | null,
  props: { halls?: HallDefinition[]; onSave?: () => void } = {},
) =>
  render(
    <ItemEntryRulesContext.Provider value={scope}>
      <ItemEditDialog
        item={item}
        onSave={props.onSave ?? vi.fn()}
        onClose={vi.fn()}
        halls={props.halls ?? halls}
      />
    </ItemEntryRulesContext.Provider>,
  );
const hallSelector = () => screen.getByRole("combobox", { name: /ホール設定/ });

describe("the hall selector of the edit dialog in a shared event (SHR-MAP-002)", () => {
  it("is open without rules", () => {
    renderDialog(null);
    expect(hallSelector()).toBeEnabled();
    expect(hallSelector()).not.toHaveAttribute("aria-describedby");
    expect(screen.getByText(OPEN_HINT)).toBeInTheDocument();
    expect(screen.queryByText(MEMBER_MAP_LAYOUT_REASON)).toBeNull();
    // Only the halls of the item's block are offered.
    expect(
      screen.getByRole("option", { name: "東ホール" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "西ホール" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "南ホール" })).toBeNull();
  });

  it("is open for the host, who can choose a hall", () => {
    renderDialog(scopeOf(sharedItemEntryRules("host")));
    const selector = hallSelector();
    expect(selector).toBeEnabled();
    expect(selector).not.toHaveAttribute("aria-describedby");
    expect(screen.getByText(OPEN_HINT)).toBeInTheDocument();
    fireEvent.change(selector, { target: { value: "west" } });
    expect(selector).toHaveValue("west");
  });

  it("is locked for a member, with the reason as its description", () => {
    renderDialog(scopeOf(sharedItemEntryRules("member")));
    const selector = hallSelector();
    expect(selector).toBeDisabled();
    expect(selector).toHaveAccessibleDescription(MEMBER_MAP_LAYOUT_REASON);
    expect(screen.getByText(MEMBER_MAP_LAYOUT_REASON)).toBeVisible();
    expect(screen.queryByText(OPEN_HINT)).toBeNull();
    // The purchase record stays open to a member.
    expect(screen.getByRole("textbox", { name: "購入金額" })).toBeEnabled();
  });

  it("is locked while the role is not known", () => {
    renderDialog(scopeOf(sharedItemEntryRules(null)));
    expect(hallSelector()).toBeDisabled();
    expect(hallSelector()).toHaveAccessibleDescription(UNKNOWN_ROLE_REASON);
  });

  it("is locked by the rule of the maps alone, whatever the rule of the content is", () => {
    const reason = "この端末では、ホールを変更できません。";
    renderDialog(
      scopeOf({
        ...sharedItemEntryRules("host"),
        mapLayoutBlockedReason: reason,
      }),
    );
    expect(hallSelector()).toBeDisabled();
    expect(hallSelector()).toHaveAccessibleDescription(reason);
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
    expect(screen.getByLabelText(/サークル名/)).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "ブロック" })).toBeEnabled();
  });

  it("stays open when only the content is locked", () => {
    renderDialog(
      scopeOf({
        ...sharedItemEntryRules("member"),
        mapLayoutBlockedReason: null,
      }),
    );
    expect(hallSelector()).toBeEnabled();
    expect(hallSelector()).not.toHaveAttribute("aria-describedby");
    expect(screen.getByText(OPEN_HINT)).toBeInTheDocument();
    expect(screen.getByLabelText(/サークル名/)).toBeDisabled();
  });

  it("shows neither the selector nor the reason when no hall takes the item's block", () => {
    renderDialog(scopeOf(sharedItemEntryRules("member")), {
      halls: [halls[2]],
    });
    expect(screen.queryByRole("combobox", { name: /ホール設定/ })).toBeNull();
    expect(screen.queryByText(MEMBER_MAP_LAYOUT_REASON)).toBeNull();
  });
});
