/**
 * The screens that enter an item, on the device of a member who is not the
 * host, since `sharing-fs-v3` (plan chapter 11, stage 3): the member adds one
 * item at a time, changes what its account added, and chooses the day among
 * the days of the event (SHR-ADD-001, 002, 004, 008, 009).
 */
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type {
  ItemEntryOwnItems,
  ItemEntryScope,
} from "../../../app/ports/ItemEntryRulesPort";
import {
  ItemEntryRulesContext,
  entryItemContentLocked,
  useItemEntryGate,
} from "../../../app/state/itemEntryRules";
import { LimitedPurchaseMissingListView } from "../../../components/focus/LimitedPurchaseMissingListView";
import FocusMode from "../../../components/FocusMode";
import {
  minimalProps,
  singleVisitNoneItemFixture,
} from "../../../components/FocusMode.fixtures";
import ImportScreen from "../../../components/ImportScreen";
import { ItemEditDialog } from "../../../components/ItemEditDialog";
import LimitedPurchaseDialog from "../../../components/LimitedPurchaseDialog";
import ShoppingItemCard from "../../../components/ShoppingItemCard";
import ShoppingList from "../../../components/ShoppingList";
import type { ShoppingItem } from "../../../types/item";
import {
  HOLDER_OWNER_FIELDS_NOTE,
  HOLDER_OWNER_FIELDS_REASON,
  MEMBER_ADD_OWN_LIMIT_REASON,
  MEMBER_ADD_ROOM_LIMIT_REASON,
  MEMBER_ADD_UNREADY_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_NEW_DAY_REASON,
} from "../domain/itemChangeGuard";
import { sharedItemEntryRules } from "../domain/itemEntryRules";
import {
  EMPTY_SYNC_STATE,
  ITEM_ADDED_BY_SELF_TEXT,
  itemAddedByMemberText,
  type MemberAddState,
  type RoomSyncView,
} from "../domain/syncState";
import {
  sharedItemAddedBy,
  type SharingSyncSource,
} from "../hooks/useSharingBridgeState";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: `サークル-${id}`,
  title: "新刊",
  eventDate: "1日目",
  block: "A",
  number: "01",
  price: 500,
  quantity: 2,
  remarks: "",
  purchaseStatus: "None",
  ...patch,
});
const MINE = item("mine");
const NO_SELECTION = new Set<string>();
const HOSTS = item("hosts");

/** An item of the host's that the member received, or took over, and holds. */
const HELD = item("held", { protectionLevel: "none" });

const own = (...ids: string[]): ItemEntryOwnItems => ({
  has: (itemId) => ids.includes(itemId),
  holds: (itemId) => itemId === "held",
  subscribe: () => () => {},
});
const addedBy = (itemId: string): string | null =>
  itemId === "mine"
    ? ITEM_ADDED_BY_SELF_TEXT
    : itemId === "hosts"
      ? itemAddedByMemberText("ほすと")
      : null;
/** The scope the application gives a member's device (`App.tsx`). */
const memberScope = (state: MemberAddState = "open"): ItemEntryScope => ({
  rules: sharedItemEntryRules("member", state),
  refuse: vi.fn(),
  ownItems: own("mine"),
  itemAddedBy: addedBy,
});
const hostScope = (): ItemEntryScope => ({
  rules: sharedItemEntryRules("host"),
  refuse: vi.fn(),
  itemAddedBy: (itemId) =>
    itemId === "mine" ? itemAddedByMemberText("げすと") : null,
});

const renderIn = (scope: ItemEntryScope | null, ui: ReactElement) =>
  render(
    <ItemEntryRulesContext.Provider value={scope}>
      {ui}
    </ItemEntryRulesContext.Provider>,
  );

const card = (shown: ShoppingItem, onUpdate = vi.fn()) => (
  <ShoppingItemCard
    item={shown}
    onUpdate={onUpdate}
    isStriped={false}
    onEditRequest={vi.fn()}
    onDeleteRequest={vi.fn()}
    isSelected={false}
    onSelectItem={vi.fn()}
    layoutMode="pc"
    viewMode="execute"
    skipLimitedPurchaseForSingleQuantity={false}
  />
);

describe("a row of the list on a member's device (SHR-ADD-004)", () => {
  it("opens the quantity of an item the member added", () => {
    const scope = memberScope();
    renderIn(scope, card(MINE));
    expect(
      screen.getByRole("combobox", { name: "購入予定数量" }),
    ).toBeEnabled();
    expect(screen.queryByTestId("quantity-locked")).toBeNull();
    expect(scope.refuse).not.toHaveBeenCalled();
  });

  it("keeps the quantity of another's item closed, with the reason", () => {
    const scope = memberScope();
    renderIn(scope, card(HOSTS));
    expect(screen.queryByRole("combobox", { name: "購入予定数量" })).toBeNull();
    fireEvent.click(screen.getByTestId("quantity-locked"));
    expect(scope.refuse).toHaveBeenCalledWith(MEMBER_CONTENT_REASON);
    // The purchase record stays open to every member.
    expect(screen.getByRole("combobox", { name: "購入金額" })).toBeEnabled();
  });

  it("keeps its own item open while the room takes no more adds", () => {
    renderIn(memberScope("own-limit"), card(MINE));
    expect(
      screen.getByRole("combobox", { name: "購入予定数量" }),
    ).toBeEnabled();
  });

  // SHR-DEC-262、266：受け取って持っている品目は、数量を変えられる。保護設定は変えられない。
  it("opens the quantity of an item the member holds, and not its protection level", () => {
    const scope = memberScope();
    const onUpdate = vi.fn();
    renderIn(scope, card(HELD, onUpdate));
    expect(
      screen.getByRole("combobox", { name: "購入予定数量" }),
    ).toBeEnabled();
    expect(screen.queryByTestId("quantity-locked")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保護なし" }));
    expect(scope.refuse).toHaveBeenCalledExactlyOnceWith(
      HOLDER_OWNER_FIELDS_REASON,
    );
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("changes the protection level of the member's own item, and not of another's", () => {
    const mine = memberScope();
    const onUpdate = vi.fn();
    const first = renderIn(
      mine,
      card({ ...MINE, protectionLevel: "none" }, onUpdate),
    );
    fireEvent.click(screen.getByRole("button", { name: "保護なし" }));
    expect(mine.refuse).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalledOnce();
    first.unmount();

    const others = memberScope();
    renderIn(others, card({ ...HOSTS, protectionLevel: "none" }));
    fireEvent.click(screen.getByRole("button", { name: "保護なし" }));
    expect(others.refuse).toHaveBeenCalledExactlyOnceWith(
      MEMBER_CONTENT_REASON,
    );
  });

  // 誰が追加したかは、編集のdialogにだけ出す（SHR-ADD-009）。行には、印を足さない。
  it.each([
    ["the member's own item", MINE, memberScope],
    ["another's item", HOSTS, memberScope],
    ["an item on the host's device", MINE, hostScope],
  ] as const)("has no mark of who added %s", (_name, shown, scope) => {
    const view = renderIn(scope(), card(shown));
    expect(view.container).not.toHaveTextContent("追加した人");
    expect(screen.queryByTestId("item-added-by")).toBeNull();
  });
});

describe("the edit dialog on a member's device (SHR-ADD-004, SHR-ADD-009)", () => {
  const dialog = (
    edited: ShoppingItem,
    props: Partial<ComponentProps<typeof ItemEditDialog>> = {},
  ) => (
    <ItemEditDialog
      item={edited}
      onSave={vi.fn()}
      onClose={vi.fn()}
      onPriorityChange={vi.fn()}
      allItems={[MINE, HOSTS, item("later", { eventDate: "2日目" })]}
      {...props}
    />
  );

  it("opens the content of the member's own item and says who added it", () => {
    renderIn(memberScope(), dialog(MINE));
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
    expect(screen.getByTestId("item-added-by")).toHaveTextContent(
      "追加した人: 自分",
    );
    expect(screen.getByLabelText(/サークル名/)).toBeEnabled();
    for (const name of ["タイトル", "ブロック", "ナンバー", "URL"])
      expect(screen.getByRole("textbox", { name })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "数量" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "優先度" })).toBeEnabled();
  });

  // SHR-ADD-002: a member gives an item a day the event already has.
  it("offers the days of the event for the day of the member's own item", async () => {
    const onSave = vi.fn();
    renderIn(memberScope(), dialog(MINE, { onSave }));
    expect(screen.queryByRole("textbox", { name: "参加日" })).toBeNull();
    const day = screen.getByRole("combobox", { name: "参加日" });
    expect(day).toHaveValue("1日目");
    expect(
      within(day)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["1日目", "2日目"]);
    fireEvent.change(day, { target: { value: "2日目" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      id: "mine",
      eventDate: "2日目",
    });
  });

  it("keeps the day the item has, even when no other item is on that day", () => {
    renderIn(
      memberScope(),
      dialog(item("mine", { eventDate: "前日" }), { allItems: [HOSTS] }),
    );
    const day = screen.getByRole("combobox", { name: "参加日" });
    expect(day).toHaveValue("前日");
    expect(
      within(day)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["前日", "1日目"]);
  });

  it("keeps the content of another's item closed, and says who added it", () => {
    renderIn(memberScope(), dialog(HOSTS));
    expect(screen.getByTestId("item-content-lock-note")).toHaveTextContent(
      MEMBER_CONTENT_REASON,
    );
    expect(screen.getByTestId("item-added-by")).toHaveTextContent(
      "追加した人: ほすとさん",
    );
    expect(screen.getByLabelText(/サークル名/)).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "参加日" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "数量" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "購入金額" })).toBeEnabled();
  });

  // SHR-DEC-262、265：受け取って持っている品目は、内容を変えられる。参加日だけは閉じたまま。
  it("opens the content of an item the member holds, and keeps its day closed with the reason", async () => {
    const onSave = vi.fn();
    renderIn(memberScope(), dialog(HELD, { onSave }));
    expect(screen.getByTestId("item-content-lock-note")).toHaveTextContent(
      HOLDER_OWNER_FIELDS_NOTE,
    );
    expect(screen.getByLabelText(/サークル名/)).toBeEnabled();
    for (const name of ["タイトル", "ブロック", "ナンバー", "URL"])
      expect(screen.getByRole("textbox", { name })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "数量" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "優先度" })).toBeEnabled();
    // The day is shown as it is, and is not a choice.
    expect(screen.queryByRole("combobox", { name: "参加日" })).toBeNull();
    const day = screen.getByRole("textbox", { name: "参加日" });
    expect(day).toBeDisabled();
    expect(day).toHaveValue("1日目");

    fireEvent.change(screen.getByRole("textbox", { name: "ナンバー" }), {
      target: { value: "21a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      id: "held",
      number: "21a",
      eventDate: "1日目",
    });
  });

  it("leaves the host's dialog as it was, with who added the item", () => {
    renderIn(hostScope(), dialog(MINE));
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
    expect(screen.getByTestId("item-added-by")).toHaveTextContent(
      "追加した人: げすとさん",
    );
    // The host enters any day.
    expect(screen.getByRole("textbox", { name: "参加日" })).toBeEnabled();
    expect(screen.queryByRole("combobox", { name: "参加日" })).toBeNull();
  });

  it("has no line while who added the item is not known, and none without rules", () => {
    const first = renderIn(hostScope(), dialog(HOSTS));
    expect(screen.queryByTestId("item-added-by")).toBeNull();
    first.unmount();
    renderIn(null, dialog(MINE));
    expect(screen.queryByTestId("item-added-by")).toBeNull();
    expect(screen.getByRole("textbox", { name: "参加日" })).toBeEnabled();
  });
});

describe("the planned quantity on a member's device", () => {
  const dialog = (itemId: string) => (
    <LimitedPurchaseDialog
      isOpen
      itemId={itemId}
      initialPlanned={3}
      onSubmit={vi.fn()}
      onCancel={vi.fn()}
    />
  );

  it("is the member's to change for its own item", () => {
    renderIn(memberScope(), dialog("mine"));
    const view = within(screen.getByRole("dialog"));
    const planned = view.getByRole("textbox", { name: "購入予定量" });
    expect(planned).not.toHaveAttribute("readonly");
    fireEvent.change(planned, { target: { value: "4" } });
    expect(planned).toHaveValue("4");
    expect(view.queryByTestId("item-content-lock-note")).toBeNull();
  });

  it("is the member's to change for an item it holds", () => {
    renderIn(memberScope(), dialog("held"));
    const view = within(screen.getByRole("dialog"));
    const planned = view.getByRole("textbox", { name: "購入予定量" });
    expect(planned).not.toHaveAttribute("readonly");
    fireEvent.change(planned, { target: { value: "4" } });
    expect(planned).toHaveValue("4");
    // The dialog has no field of the day: nothing to explain.
    expect(view.queryByTestId("item-content-lock-note")).toBeNull();
  });

  it("stays closed for another's item", () => {
    renderIn(memberScope(), dialog("hosts"));
    const view = within(screen.getByRole("dialog"));
    const planned = view.getByRole("textbox", { name: "購入予定量" });
    expect(planned).toHaveAttribute("readonly");
    fireEvent.change(planned, { target: { value: "4" } });
    expect(planned).toHaveValue("3");
    expect(view.getByTestId("item-content-lock-note")).toHaveTextContent(
      MEMBER_CONTENT_REASON,
    );
  });

  it("is judged row by row in the list of missing limited purchases", () => {
    const limited = (id: string): ShoppingItem =>
      item(id, { purchaseStatus: "LimitedPurchase", quantity: 5 });
    const rowOf = (circle: string): HTMLElement =>
      screen.getByText(circle).closest('div[class*="rounded-lg"]')!;
    const view = renderIn(
      memberScope(),
      <LimitedPurchaseMissingListView
        items={[limited("mine"), limited("hosts")]}
        onUpdateItem={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    const planned = (circle: string): HTMLElement =>
      within(rowOf(circle)).getByRole("textbox", { name: "購入予定量" });
    expect(planned("サークル-mine")).not.toHaveAttribute("readonly");
    expect(planned("サークル-hosts")).toHaveAttribute("readonly");
    expect(screen.getByTestId("item-content-lock-note")).toHaveTextContent(
      MEMBER_CONTENT_REASON,
    );
    view.unmount();

    // With only the member's own items there is nothing to explain.
    renderIn(
      memberScope(),
      <LimitedPurchaseMissingListView
        items={[limited("mine")]}
        onUpdateItem={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
  });
});

describe("the add screen on a member's device (SHR-ADD-001, 002, 008)", () => {
  type Props = ComponentProps<typeof ImportScreen>;
  const setup = (scope: ItemEntryScope | null, props: Partial<Props> = {}) => {
    const onBulkAdd = vi.fn<Props["onBulkAdd"]>(async () => ({
      status: "saved",
    }));
    const view = renderIn(
      scope,
      <ImportScreen
        onBulkAdd={onBulkAdd}
        activeEventName="共有イベント"
        itemToEdit={null}
        onUpdateItem={vi.fn()}
        onDoneEditing={vi.fn()}
        eventDateOptions={["1日目", "3日目"]}
        {...props}
      />,
    );
    return { ...view, onBulkAdd };
  };
  const dayOptions = (): Array<string | null> =>
    within(screen.getByLabelText("参加日"))
      .getAllByRole("option")
      .map((option) => option.textContent);

  it("shows a member the form for one item, and nothing for many", () => {
    setup(memberScope());
    expect(screen.queryByTestId("item-add-blocked-note")).toBeNull();
    expect(
      screen.getByRole("button", { name: "リストに追加" }),
    ).toBeInTheDocument();
    // Pasting, a file and a sheet are entries of a new list, not of this form.
    expect(screen.queryByLabelText("M列 サークル名")).toBeNull();
    expect(screen.queryByLabelText("即売会名")).toBeNull();
  });

  it("offers the days of the event only, with the reason", () => {
    setup(memberScope(), { defaultEventDate: "3日目" });
    expect(dayOptions()).toEqual(["1日目", "3日目"]);
    expect(screen.getByLabelText("参加日")).toHaveValue("3日目");
    expect(screen.getByTestId("item-event-date-note")).toHaveTextContent(
      MEMBER_NEW_DAY_REASON,
    );
    expect(screen.getByLabelText("参加日")).toHaveAccessibleDescription(
      MEMBER_NEW_DAY_REASON,
    );
  });

  it("starts at the first day of the event when no day of it was shown", () => {
    setup(memberScope(), { eventDateOptions: ["2日目", "3日目"] });
    expect(dayOptions()).toEqual(["2日目", "3日目"]);
    expect(screen.getByLabelText("参加日")).toHaveValue("2日目");
  });

  it("does not take a day the event lacks from the place the form was opened at", () => {
    setup(memberScope(), {
      newItemDefaults: { eventDate: "5日目", block: "東A", number: "12a" },
    });
    expect(screen.getByRole("combobox", { name: "参加日" })).toHaveValue(
      "1日目",
    );
    expect(screen.getByLabelText("ブロック")).toHaveValue("東A");
    expect(screen.getByLabelText("ナンバー")).toHaveValue("12a");
  });

  it("adds the one item on the chosen day, as an item of the app", async () => {
    const view = setup(memberScope());
    fireEvent.change(
      screen.getByRole("textbox", { name: "サークル名（必須）" }),
      { target: { value: "追加サークル" } },
    );
    fireEvent.change(screen.getByLabelText("参加日"), {
      target: { value: "3日目" },
    });
    fireEvent.click(screen.getByRole("button", { name: "リストに追加" }));
    await waitFor(() => expect(view.onBulkAdd).toHaveBeenCalledOnce());
    const [eventName, items, metadata] = view.onBulkAdd.mock.calls[0];
    expect(eventName).toBe("共有イベント");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      circle: "追加サークル",
      eventDate: "3日目",
    });
    expect(metadata).toMatchObject({ source: "app" });
  });

  it("adds nothing while the event has no day to choose", () => {
    const view = setup(memberScope(), { eventDateOptions: [] });
    expect(
      within(screen.getByLabelText("参加日")).queryAllByRole("option"),
    ).toHaveLength(0);
    fireEvent.change(
      screen.getByRole("textbox", { name: "サークル名（必須）" }),
      { target: { value: "追加サークル" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "リストに追加" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "参加日を入力してください。",
    );
    expect(view.onBulkAdd).not.toHaveBeenCalled();
  });

  it.each([
    ["own-limit", MEMBER_ADD_OWN_LIMIT_REASON],
    ["room-limit", MEMBER_ADD_ROOM_LIMIT_REASON],
    ["unready", MEMBER_ADD_UNREADY_REASON],
  ] as const)(
    "shows why nothing can be added instead of the form (%s)",
    (state, reason) => {
      setup(memberScope(state));
      expect(screen.getByTestId("item-add-blocked-note")).toHaveTextContent(
        reason,
      );
      expect(screen.queryByRole("button", { name: "リストに追加" })).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
    },
  );

  it("leaves the host every day and a day of its own choice", () => {
    setup(hostScope());
    expect(dayOptions()).toEqual([
      "1日目",
      "2日目",
      "3日目",
      "4日目",
      "任意の値を入力",
    ]);
    expect(screen.queryByTestId("item-event-date-note")).toBeNull();
  });

  it("is as before without rules", () => {
    setup(null, { eventDateOptions: ["1日目", "前日"] });
    expect(dayOptions()).toEqual([
      "1日目",
      "2日目",
      "3日目",
      "4日目",
      "前日",
      "任意の値を入力",
    ]);
    expect(screen.queryByTestId("item-event-date-note")).toBeNull();
  });
});

describe('the "+" of a space of the list on a member\'s device (SHR-ADD-001, 008)', () => {
  const list = (items: ShoppingItem[], onAddItem = vi.fn()) => (
    <ShoppingList
      items={items}
      currentDay="1日目"
      rangeScopeId="共有イベント:1日目"
      onUpdateItem={vi.fn()}
      onMoveItem={vi.fn()}
      onEditRequest={vi.fn()}
      onDeleteRequest={vi.fn()}
      selectedItemIds={NO_SELECTION}
      onSelectItem={vi.fn()}
      showSpaceGroups
      skipLimitedPurchaseForSingleQuantity
      columnType="execute"
      viewMode="execute"
      layoutMode="pc"
      onAddItem={onAddItem}
    />
  );
  const pressAdd = (): void => {
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "このスペースにアイテムを追加",
      })[0],
    );
  };
  const addDialog = (): HTMLElement | null =>
    screen.queryByRole("dialog", { name: "新規アイテム追加" });

  it("opens the dialog of the space for a member, and hands the one item over", () => {
    const scope = memberScope();
    const onAddItem = vi.fn();
    renderIn(scope, list([HOSTS], onAddItem));
    pressAdd();
    const dialog = within(addDialog()!);
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "追加サークル" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
    expect(scope.refuse).not.toHaveBeenCalled();
    expect(onAddItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        circle: "追加サークル",
        eventDate: "1日目",
        block: "A",
        number: "01",
      }),
    );
  });

  // 追加できるかどうかが変わったら、同じ一覧のまま、入口の答えも変わる。browserで使う、見えて
  // いる行だけを描く一覧は、行を、変わったときだけ描き直す（jsdomでは、その形にならない）。その
  // 形で、古い規則のまま「＋」が開かないことは、`tests/sharing-browser/sharing-member-add.spec.ts`
  // で確かめる。
  it("stops at the entry as soon as the room takes no more adds, with the rows as they were", () => {
    const items = [HOSTS];
    const open = memberScope();
    const view = renderIn(open, list(items));
    const used = memberScope("own-limit");
    view.rerender(
      <ItemEntryRulesContext.Provider value={used}>
        {list(items)}
      </ItemEntryRulesContext.Provider>,
    );
    pressAdd();
    expect(used.refuse).toHaveBeenCalledWith(MEMBER_ADD_OWN_LIMIT_REASON);
    expect(open.refuse).not.toHaveBeenCalled();
    expect(addDialog()).toBeNull();

    // And opens again once it can (an add that was given up, for example).
    const again = memberScope();
    view.rerender(
      <ItemEntryRulesContext.Provider value={again}>
        {list(items)}
      </ItemEntryRulesContext.Provider>,
    );
    pressAdd();
    expect(again.refuse).not.toHaveBeenCalled();
    expect(addDialog()).not.toBeNull();
  });
});

describe("an add from focus mode in a shared event", () => {
  const addFromFocusMode = (
    scope: ItemEntryScope | null,
    onAddItem: ComponentProps<typeof FocusMode>["onAddItem"],
  ): void => {
    renderIn(
      scope,
      <FocusMode
        {...minimalProps({ ...singleVisitNoneItemFixture })}
        onAddItem={onAddItem}
      />,
    );
    fireEvent.click(screen.getByTitle("新規アイテム追加"));
    fireEvent.change(screen.getByLabelText("タイトル"), {
      target: { value: "追加した本" },
    });
    fireEvent.click(screen.getByRole("button", { name: "リストに追加" }));
  };
  const addDialog = (): HTMLElement | null =>
    screen.queryByRole("dialog", { name: "新規アイテム追加" });

  it("opens for a member and says that the item was added", () => {
    const scope = memberScope();
    const onAddItem = vi.fn(() => ({ newItemId: "focus-added" }));
    addFromFocusMode(scope, onAddItem);
    expect(scope.refuse).not.toHaveBeenCalled();
    expect(onAddItem).toHaveBeenCalledOnce();
    expect(screen.getByText(/に追加しました$/)).toBeInTheDocument();
    expect(addDialog()).toBeNull();
  });

  // 保存の前の検査が追加を断った場合は、「追加しました」を出さず、入力を残す。
  it("does not say that the item was added when the add was refused", () => {
    const onAddItem = vi.fn(() => undefined);
    addFromFocusMode(memberScope(), onAddItem);
    expect(onAddItem).toHaveBeenCalledOnce();
    expect(screen.queryByText(/に追加しました$/)).toBeNull();
    const dialog = addDialog();
    expect(dialog).not.toBeNull();
    expect(within(dialog!).getByLabelText("タイトル")).toHaveValue(
      "追加した本",
    );
  });

  it("stops at the entry once the member's items are used", () => {
    const scope = memberScope("own-limit");
    renderIn(
      scope,
      <FocusMode
        {...minimalProps({ ...singleVisitNoneItemFixture })}
        onAddItem={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle("新規アイテム追加"));
    expect(scope.refuse).toHaveBeenCalledWith(MEMBER_ADD_OWN_LIMIT_REASON);
    expect(addDialog()).toBeNull();
  });

  // 共有していないイベントでは、追加の結果を返さない呼び出し元でも、今までどおりに表示する。
  it("is as before without rules, also for a caller that returns nothing", () => {
    addFromFocusMode(
      null,
      vi.fn(() => undefined),
    );
    expect(screen.getByText(/に追加しました$/)).toBeInTheDocument();
    expect(addDialog()).toBeNull();
  });
});

describe("what a form asks about one item", () => {
  function Gate({ itemId }: { itemId?: string }): ReactElement {
    const gate = useItemEntryGate(itemId);
    return (
      <output data-testid="gate">
        {gate.contentBlockedReason ?? "open"}|
        {gate.newDayBlockedReason ?? "any day"}
      </output>
    );
  }
  function OwnerFields({ itemId }: { itemId?: string }): ReactElement {
    const gate = useItemEntryGate(itemId);
    return (
      <>
        <output data-testid="owner-fields">
          {gate.ownerFieldsBlockedReason ?? "open"}
        </output>
        <output data-testid="owner-fields-note">
          {gate.ownerFieldsNote ?? "none"}
        </output>
      </>
    );
  }

  // SHR-DEC-262、265、266：持っている品目は、内容は開き、参加日と保護設定は閉じる。
  it("opens the content of an item the member holds, and not its day", () => {
    const shown = (
      itemId?: string,
      scope: ItemEntryScope | null = memberScope(),
    ) => {
      const view = renderIn(
        scope,
        <>
          <Gate itemId={itemId} />
          <OwnerFields itemId={itemId} />
        </>,
      );
      const answer = [
        screen.getByTestId("gate").textContent?.split("|")[0],
        screen.getByTestId("owner-fields").textContent,
      ];
      view.unmount();
      return answer;
    };
    expect(shown("held")).toEqual(["open", HOLDER_OWNER_FIELDS_REASON]);
    expect(shown("mine")).toEqual(["open", "open"]);
    expect(shown("hosts")).toEqual([
      MEMBER_CONTENT_REASON,
      MEMBER_CONTENT_REASON,
    ]);
    // A form of a new item asks about no item that exists.
    expect(shown()).toEqual([MEMBER_CONTENT_REASON, "open"]);
    expect(shown("held", hostScope())).toEqual(["open", "open"]);
    expect(shown("held", null)).toEqual(["open", "open"]);
    // The closed rules of a member open nothing, held or not.
    expect(
      shown("held", {
        rules: sharedItemEntryRules("member"),
        refuse: vi.fn(),
        ownItems: own("mine"),
      }),
    ).toEqual([MEMBER_CONTENT_REASON, MEMBER_CONTENT_REASON]);
  });

  // SHR-DEC-270：編集の画面の上の説明は、断る文とは別の文。内容が閉じているitemには、出さない
  // （内容を断る文が出る）。
  it("says above the fields of a held item what is open, apart from the refusal", () => {
    const note = (
      itemId?: string,
      scope: ItemEntryScope | null = memberScope(),
    ) => {
      const view = renderIn(scope, <OwnerFields itemId={itemId} />);
      const answer = screen.getByTestId("owner-fields-note").textContent;
      view.unmount();
      return answer;
    };
    expect(note("held")).toBe(HOLDER_OWNER_FIELDS_NOTE);
    expect(note("mine")).toBe("none");
    expect(note("hosts")).toBe("none");
    expect(note()).toBe("none");
    expect(note("held", hostScope())).toBe("none");
    expect(note("held", null)).toBe("none");
    // Rules that say nothing of their own for the note: the reason stands in.
    const plain = memberScope();
    expect(
      note("held", {
        ...plain,
        rules: { ...plain.rules, itemOwnerFieldsNote: undefined },
      }),
    ).toBe(HOLDER_OWNER_FIELDS_REASON);
  });

  it("opens the content for the member's own item only", () => {
    const first = renderIn(memberScope(), <Gate itemId="mine" />);
    expect(screen.getByTestId("gate")).toHaveTextContent(
      `open|${MEMBER_NEW_DAY_REASON}`,
    );
    first.unmount();
    const second = renderIn(memberScope(), <Gate itemId="hosts" />);
    expect(screen.getByTestId("gate")).toHaveTextContent(
      `${MEMBER_CONTENT_REASON}|${MEMBER_NEW_DAY_REASON}`,
    );
    second.unmount();
    // A form that changes no item that exists answers as for another's item.
    const third = renderIn(memberScope(), <Gate />);
    expect(screen.getByTestId("gate")).toHaveTextContent(
      `${MEMBER_CONTENT_REASON}|`,
    );
    third.unmount();
    renderIn(null, <Gate itemId="mine" />);
    expect(screen.getByTestId("gate")).toHaveTextContent("open|any day");
  });

  it("answers for many items without a subscription", () => {
    const scope = memberScope();
    expect(entryItemContentLocked(scope, "mine")).toBe(false);
    expect(entryItemContentLocked(scope, "hosts")).toBe(true);
    expect(entryItemContentLocked(scope, "held")).toBe(false);
    expect(entryItemContentLocked(hostScope(), "mine")).toBe(false);
    expect(entryItemContentLocked(null, "hosts")).toBe(false);
    // The closed rules of a member take every item as another's.
    expect(
      entryItemContentLocked(
        {
          rules: sharedItemEntryRules("member"),
          refuse: vi.fn(),
          ownItems: own("mine"),
        },
        "mine",
      ),
    ).toBe(true);
  });
});

describe("sharedItemAddedBy", () => {
  const view = (patch: Partial<RoomSyncView> = {}): RoomSyncView => ({
    roomId: "room-1",
    eventName: "即売会",
    role: "member",
    uid: "uid-a",
    phase: "live",
    stopCode: null,
    linkStop: null,
    pendingCount: 0,
    unknownCount: 0,
    isolatedCount: 0,
    quotaRetryAt: null,
    attention: [],
    members: [
      { uid: "uid-h", nickname: "ほすと" },
      { uid: "uid-a", nickname: "げすと" },
    ] as unknown as RoomSyncView["members"],
    marks: new Map(),
    creators: new Map([
      ["hosts", "uid-h"],
      ["mine", "uid-a"],
    ]),
    lastConfirmedAt: 1,
    ownItemIds: new Set(["mine"]),
    memberAdd: "open",
    ...patch,
  });
  const source = (...rooms: RoomSyncView[]): SharingSyncSource => ({
    getSyncState: () => ({ ...EMPTY_SYNC_STATE, rooms }),
    subscribeSync: () => () => {},
  });

  it("reads who added an item of the event's room when it is asked", () => {
    const describe = sharedItemAddedBy("即売会", source(view()));
    expect(describe("hosts")).toBe("追加した人: ほすとさん");
    expect(describe("mine")).toBe("追加した人: 自分");
    expect(describe("unknown")).toBeNull();
  });

  it("says nothing for an event without a room", () => {
    expect(sharedItemAddedBy("夏", source(view()))("hosts")).toBeNull();
    expect(sharedItemAddedBy("即売会", source())("hosts")).toBeNull();
  });
});
