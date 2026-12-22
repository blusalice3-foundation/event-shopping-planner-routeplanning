/**
 * An item that is bought in part and handed on to a member (SHR-HAND-012,
 * SHR-HAND-013; design 19.7): the mark that says how many are left, the form
 * that takes the number bought this time, and the button that hands the item
 * over right after the answer about a later sale is recorded. The sync
 * session is the real one, on the fake server and a clock the test moves.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCarriedOverItemIds } from "../../../app/state/carriedOverItems";
import LimitedPurchaseDialog from "../../../components/LimitedPurchaseDialog";
import PostEventDistributionCheckDialog, {
  type PostEventDistributionCheckExtraAction,
  type PostEventDistributionCheckMode,
} from "../../../components/PostEventDistributionCheckDialog";
import { postEventHandOverFor } from "../../../components/postEventHandOver";
import SummaryBar from "../../../components/SummaryBar";
import { getNavigatorStatusKind } from "../../space-navigation/domain/statusSegments";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import {
  EVENT_NAME,
  ROOM_ID,
  createManualClock,
  createPlacementStores,
  createSyncDevice,
  seedRoom,
  trackDigests,
  type ManualClock,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import type { CarriedOverItemIds } from "../../../utils/carriedOverItems";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import { HANDOFF_PURCHASE_SETTLE_MS } from "../data/sharingHandoffSync";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import {
  HANDOFF_GIVE_AFTER_CHECK_LABEL,
  entrustedRemainingLabel,
} from "../domain/handoffMarks";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import {
  SharingEntrustedRemainingMark,
  SharingHandoffAfterCheckButton,
} from "./SharingHandoffMark";
import { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator from "./SharingSyncIndicator";

// The host wants five of "a" and has bought two; three of "b", none bought.
// "c" is in the member's list, and "d" in nobody's.
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", {
    number: "01a",
    quantity: 5,
    purchaseStatus: "LimitedPurchase",
    limitedPurchasedQuantity: 2,
  }),
  shoppingItem("b", { number: "02a", quantity: 3 }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", {
    number: "03a",
    quantity: 4,
    purchaseStatus: "LimitedPurchase",
    limitedPurchasedQuantity: 1,
  }),
];
const A_LABEL = "サークルa / 新刊a";

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
/** Brings what the device holds onto the screen. */
let refresh: () => void = () => {};

const settle = (ms = 0) =>
  act(async () => {
    await clock.settle(ms);
    refresh();
  });
const settleAll = () =>
  settle(
    SHARED_SEND_DELAY_MS +
      PLACEMENT_BATCH_MS +
      HANDOFF_PURCHASE_SETTLE_MS +
      1_000,
  );

const device = (uid: string, execute: string[]): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items: ITEMS,
    shared:
      uid === "host"
        ? sharedDayHostStores(execute)
        : sharedDayMemberStores(execute),
    placements: createPlacementStores(),
    handoffs: {},
  });

beforeEach(async () => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
  host = device("host", ["a", "b"]);
  member = device("member", ["c"]);
  device("third", []);
  refresh = () => {};
  await clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
});
afterEach(() => untrack());

const link = (uid: string): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId: ROOM_ID,
  eventName: EVENT_NAME,
  state: "linked",
  uid,
  role: uid === "host" ? "host" : "member",
  linkedAt: 1,
  updatedAt: 1,
});
const clientState = (uid: string): SharingClientState => ({
  connection: "ready",
  auth: { status: "signed-in", uid },
  signInNotice: null,
  pendingInvite: null,
  inviteNotice: null,
});
const runtimeState = (uid: string): SharingRuntimeState => ({
  database: "ready",
  databaseMessage: null,
  lock: { role: "owner", takenOver: false },
  links: [link(uid)],
  replicaItemIds: {},
});
const bridgeState = (uid: string): SharingBridgeState => ({
  status: "running",
  runtime: runtimeState(uid),
  blockedEvents: new Set(),
  staleEvents: new Set(),
});
const bridgeOf = (target: SyncDevice, uid: string): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getState: () => bridgeState(uid),
    subscribe: () => () => {},
    getSyncState: () => target.sync.getState(),
    subscribeSync: (listener: () => void) => target.sync.subscribe(listener),
    dismissNotice: target.sync.dismissNotice,
    setNoticesMuted: target.sync.setNoticesMuted,
    refreshRoom: (roomId: string) => target.sync.refresh(roomId),
    proposeHandoff: target.sync.proposeHandoff,
    answerHandoff: target.sync.answerHandoff,
    handoffDayOf: target.sync.handoffDayOf,
    handoffItemLabel: target.sync.handoffItemLabel,
    lastPurchaseChangedItem: target.sync.lastPurchaseChangedItem,
    keepEntrusted: target.sync.keepEntrusted,
  }) as unknown as SharingBridge;

/** What a row of the list hands to the mark, read from the device. */
function Marks({ target, ids }: { target: SyncDevice; ids: string[] }) {
  const [, setTurn] = React.useState(0);
  refresh = () => setTurn((turn) => turn + 1);
  return (
    <ul>
      {ids.map((id) => {
        const item = target.item(id)!;
        return (
          <li key={id} data-row={id}>
            <SharingEntrustedRemainingMark
              itemId={id}
              purchaseStatus={item.purchaseStatus}
              quantity={item.quantity}
              limitedPurchasedQuantity={item.limitedPurchasedQuantity}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** The icon of the event with what the screen holds, as `uid` sees it. */
const renderScreen = (
  target: SyncDevice,
  uid: string,
  children: React.ReactNode,
): void => {
  const bridge = bridgeOf(target, uid);
  render(
    <SharingMarkScope eventName={EVENT_NAME} bridge={bridge}>
      {children}
      <SharingSyncIndicator
        link={link(uid)}
        client={clientState(uid)}
        mode="edit"
        onOpenSharing={() => {}}
        bridge={bridge}
      />
    </SharingMarkScope>,
  );
};

const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
/** The host gives an item to the member, who accepts on the device. */
const receive = async (itemId: string): Promise<void> => {
  await act(async () => {
    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId,
      dayKey: SHARED_DAY,
      takerUid: "member",
    });
    await clock.settle(1_000);
    await member.sync.answerHandoff(
      ROOM_ID,
      handoffIdOf("host", itemId),
      "accept",
    );
  });
  await settleAll();
};
const markOf = (itemId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(
    `[data-row="${itemId}"] [data-testid="sharing-entrusted-remaining"]`,
  );

const violations = async () => {
  const result = await axe.run(document.body, {
    resultTypes: ["violations"],
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations
    .filter(({ impact }) =>
      ["moderate", "serious", "critical"].includes(impact ?? ""),
    )
    .map(({ id }) => id);
};

describe("the mark of what is left of an item held in trust (SHR-HAND-012, SHR-DEC-121)", () => {
  it("says how many are left, in letters and in a full sentence", async () => {
    renderScreen(
      member,
      "member",
      <Marks target={member} ids={["a", "b", "c"]} />,
    );
    expect(markOf("a")).toBeNull();

    await receive("a");
    const mark = markOf("a");
    expect(mark).toHaveTextContent("託 残り3");
    expect(mark).toHaveAttribute("title", entrustedRemainingLabel(5, 3));
    expect(mark).toHaveTextContent(
      "受託アイテムです。予定5のうち、残りは3です",
    );
    expect(mark).toHaveAttribute("data-remaining", "3");
    // Not a region that is read aloud, and not a control.
    expect(mark?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(mark?.closest("button")).toBeNull();
    // The other rows have none.
    expect(markOf("b")).toBeNull();
    expect(markOf("c")).toBeNull();
  });

  // SHR-TAKE-016：引き継いだitemも、受託アイテムとして、同じ印が出る。持ち主が買い終えても、外れる。
  it("is drawn for an item that was taken over from a paused member, until anyone finishes it", async () => {
    renderScreen(member, "member", <Marks target={member} ids={["a", "b"]} />);
    await act(async () => {
      await member.sync.setPause(ROOM_ID, "host", SHARED_DAY);
    });
    await settleAll();
    await act(async () => {
      await member.sync.takeOver(ROOM_ID, "host", SHARED_DAY, ["a", "b"]);
    });
    await settleAll();

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "takeover",
      status: "accepted",
    });
    expect(markOf("a")).toHaveTextContent("託 残り3");
    expect(markOf("a")).toHaveAttribute("title", entrustedRemainingLabel(5, 3));
    expect(markOf("b")).toBeNull();
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託2",
    );

    // The paused member buys the rest after all: it is no longer held in trust.
    await act(async () => {
      host.edit("a", {
        purchaseStatus: "Purchased",
        limitedPurchasedQuantity: undefined,
      });
    });
    await settleAll();
    expect(markOf("a")).toBeNull();
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );
  });

  it("is not drawn for an item held in trust that is not bought in part", async () => {
    renderScreen(member, "member", <Marks target={member} ids={["b"]} />);
    await receive("b");
    expect(
      member.sync
        .getState()
        .rooms[0]?.handoffs?.entrusted.map((handoff) => handoff.itemId),
    ).toEqual(["b"]);
    expect(markOf("b")).toBeNull();

    // Bought in part, the number not entered yet: what is left is not known.
    await act(async () => {
      member.edit("b", { purchaseStatus: "LimitedPurchase" });
    });
    await settleAll();
    expect(markOf("b")).toBeNull();
  });

  it("is not drawn for an item of one's own, nor outside a followed room", async () => {
    renderScreen(host, "host", <Marks target={host} ids={["a", "d"]} />);
    await settleAll();
    expect(markOf("a")).toBeNull();
    expect(markOf("d")).toBeNull();

    render(
      <div data-row="outside">
        <SharingEntrustedRemainingMark
          itemId="a"
          purchaseStatus="LimitedPurchase"
          quantity={5}
          limitedPurchasedQuantity={2}
        />
      </div>,
    );
    expect(markOf("outside")).toBeNull();
  });

  it("follows the number bought, and goes when the planned number is bought (SHR-DEC-122)", async () => {
    renderScreen(member, "member", <Marks target={member} ids={["a"]} />);
    await receive("a");

    await act(async () => {
      member.edit("a", { limitedPurchasedQuantity: 3 });
    });
    await settleAll();
    // Still held in trust: two are left.
    expect(markOf("a")).toHaveTextContent("託 残り2");
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );

    await act(async () => {
      member.edit("a", {
        purchaseStatus: "Purchased",
        limitedPurchasedQuantity: undefined,
      });
    });
    await settleAll();
    expect(markOf("a")).toBeNull();
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(screen.queryByTestId("sharing-sync-entrusted-mark")).toBeNull();
  });
});

describe("the form of the number bought (SHR-HAND-012, SHR-DEC-123)", () => {
  const dialog = (): HTMLElement => screen.getByRole("dialog");
  const input = (name: string): HTMLInputElement =>
    within(dialog()).getByRole("textbox", { name });
  const save = (): HTMLElement =>
    within(dialog()).getByRole("button", { name: "保存" });
  const entrySwitch = (): HTMLElement | null =>
    within(dialog()).queryByTestId("limited-purchase-entry-switch");
  const total = (): HTMLElement =>
    within(dialog()).getByTestId("limited-purchase-total");

  const renderDialog = (
    target: SyncDevice,
    uid: string,
    itemId: string,
    scoped = true,
  ) => {
    const onSubmit = vi.fn();
    const item = target.item(itemId)!;
    const form = (
      <LimitedPurchaseDialog
        isOpen
        itemId={itemId}
        itemTitle={item.title}
        initialActual={item.limitedPurchasedQuantity}
        initialPlanned={item.quantity}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />
    );
    if (scoped) renderScreen(target, uid, form);
    else render(form);
    return onSubmit;
  };

  it("asks for the number bought this time, and saves the sum", async () => {
    await receive("a");
    const onSubmit = renderDialog(member, "member", "a");

    expect(dialog()).toHaveTextContent("これまでの購入数 2");
    const added = input("今回の購入数");
    expect(added).toHaveValue("");
    expect(added).toHaveFocus();
    expect(within(dialog()).queryByRole("textbox", { name: "実購入数" })).toBe(
      null,
    );
    expect(total()).toHaveTextContent("合計 - ／ 予定 5");

    fireEvent.change(added, { target: { value: "1" } });
    expect(total()).toHaveTextContent("合計 3 ／ 予定 5（残り 2）");
    fireEvent.click(save());

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      kind: "limited",
      actual: 3,
      planned: 5,
    });
    // No region that is read aloud.
    expect(dialog().querySelector('[role="status"], [aria-live]')).toBeNull();
  });

  it("asks whether the item is bought once the sum is the planned number", async () => {
    await receive("a");
    const onSubmit = renderDialog(member, "member", "a");

    fireEvent.change(input("今回の購入数"), { target: { value: "3" } });
    expect(total()).toHaveTextContent("合計 5 ／ 予定 5（残りなし）");
    fireEvent.click(save());
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "購入済にする" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      kind: "purchased",
      actual: 5,
      planned: 5,
    });
  });

  it("says what is wrong with the number of this time", async () => {
    await receive("a");
    const onSubmit = renderDialog(member, "member", "a");

    fireEvent.click(save());
    expect(dialog()).toHaveTextContent("今回の購入数を入力してください");
    fireEvent.change(input("今回の購入数"), { target: { value: "0" } });
    expect(dialog()).not.toHaveTextContent("今回の購入数を入力してください");
    fireEvent.click(save());
    expect(dialog()).toHaveTextContent("今回の購入数は1以上で入力してください");
    fireEvent.change(input("今回の購入数"), { target: { value: "1.5" } });
    fireEvent.click(save());
    expect(dialog()).toHaveTextContent("今回の購入数は整数で入力してください");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("can be switched to the sum and back, with the focus on the input", async () => {
    await receive("a");
    const onSubmit = renderDialog(member, "member", "a");

    expect(entrySwitch()).toHaveTextContent("合計で入力する");
    fireEvent.click(entrySwitch()!);
    const sum = input("実購入数");
    expect(sum).toHaveValue("2");
    expect(sum).toHaveFocus();
    expect(within(dialog()).queryByTestId("limited-purchase-total")).toBeNull();
    expect(dialog()).not.toHaveTextContent("これまでの購入数");
    expect(entrySwitch()).toHaveTextContent("今回の購入数で入力する");

    fireEvent.change(sum, { target: { value: "4" } });
    fireEvent.click(save());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      kind: "limited",
      actual: 4,
      planned: 5,
    });

    fireEvent.click(entrySwitch()!);
    expect(input("今回の購入数")).toHaveFocus();
    expect(input("今回の購入数")).toHaveValue("");
  });

  it("is the form of every item for an item that is not held in trust", async () => {
    // The host's own item, bought in part.
    const onSubmit = renderDialog(host, "host", "a");
    await settleAll();

    expect(input("実購入数")).toHaveValue("2");
    expect(entrySwitch()).toBeNull();
    expect(dialog()).not.toHaveTextContent("これまでの購入数");
    fireEvent.change(input("実購入数"), { target: { value: "3" } });
    fireEvent.click(save());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      kind: "limited",
      actual: 3,
    });
  });

  it("is the form of every item for an item held in trust that has no number yet", async () => {
    await receive("b");
    renderDialog(member, "member", "b");
    expect(input("実購入数")).toHaveValue("");
    expect(entrySwitch()).toBeNull();
  });

  it("is the form of every item outside a followed room", () => {
    renderDialog(host, "host", "a", false);
    expect(input("実購入数")).toHaveValue("2");
    expect(entrySwitch()).toBeNull();
  });

  it("has names, roles and a structure that pass the rules of axe", async () => {
    await receive("a");
    renderDialog(member, "member", "a");
    fireEvent.change(input("今回の購入数"), { target: { value: "1" } });
    expect(await violations()).toEqual([]);
  });
});

describe("記録後誰かに渡す, where the answer about a later sale is recorded (SHR-HAND-013, SHR-DEC-124)", () => {
  const handOver: PostEventDistributionCheckExtraAction = ({
    items,
    record,
    className,
  }) => (
    <SharingHandoffAfterCheckButton
      items={items}
      onRecord={record}
      className={className}
    />
  );
  const check = (): HTMLElement =>
    screen.getByRole("dialog", { name: "事後通販･頒布可否確認" });
  const button = (): HTMLElement | null =>
    screen.queryByTestId("sharing-handoff-after-check");
  const giveDialog = (): HTMLElement | null =>
    screen.queryByTestId("sharing-handoff-give-dialog");

  /** The screen as the list opens it; it goes away when it has recorded. */
  function Check({
    targets,
    mode,
    onApply,
    extraAction,
  }: {
    targets: ShoppingItem[];
    mode: PostEventDistributionCheckMode;
    onApply: (answers: { itemId: string; answer: string }[]) => void;
    extraAction?: PostEventDistributionCheckExtraAction;
  }) {
    const [open, setOpen] = React.useState(true);
    return (
      <PostEventDistributionCheckDialog
        open={open}
        mode={mode}
        targets={targets}
        onCancel={() => setOpen(false)}
        onApply={(answers) => {
          onApply(answers);
          setOpen(false);
        }}
        extraAction={extraAction}
      />
    );
  }
  const renderCheck = (
    target: SyncDevice,
    uid: string,
    ids: string[],
    mode: PostEventDistributionCheckMode = "single",
    scoped = true,
  ) => {
    const onApply = vi.fn();
    const screenOf = (
      <Check
        targets={ids.map((id) => target.item(id)!)}
        mode={mode}
        onApply={onApply}
        extraAction={handOver}
      />
    );
    if (scoped) renderScreen(target, uid, screenOf);
    else render(screenOf);
    return onApply;
  };

  it("records the answer, then asks whom to hand the item to", async () => {
    const onApply = renderCheck(host, "host", ["a"]);
    expect(button()).toHaveTextContent(HANDOFF_GIVE_AFTER_CHECK_LABEL);
    expect(button()).toHaveTextContent("記録後誰かに渡す");
    // The buttons the screen always had are there as ever.
    expect(within(check()).getByRole("button", { name: "記録" })).toBeEnabled();
    expect(
      within(check()).getByRole("button", { name: "キャンセル" }),
    ).toBeEnabled();

    fireEvent.change(within(check()).getByLabelText("回答内容"), {
      target: { value: "" },
    });
    fireEvent.click(button()!);

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toEqual([
      expect.objectContaining({ itemId: "a" }),
    ]);
    // The screen is gone, and the dialog of the handoff is open on the item.
    expect(
      screen.queryByRole("dialog", { name: "事後通販･頒布可否確認" }),
    ).toBeNull();
    expect(giveDialog()).toHaveAccessibleName("アイテムをメンバーへ渡す");
    expect(
      within(giveDialog()!).getByTestId("sharing-handoff-give-items"),
    ).toHaveTextContent(A_LABEL);
    expect(giveDialog()).toHaveFocus();

    // And the offer is made as from anywhere else.
    fireEvent.click(
      within(giveDialog()!).getByRole("radio", { name: "メンバー1さん" }),
    );
    fireEvent.click(
      within(giveDialog()!).getByTestId("sharing-handoff-give-submit"),
    );
    await settleAll();
    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "give",
      status: "open",
      takerUid: "member",
    });
  });

  it("hands over the chosen items that are bought in part and in this device's list", () => {
    // "a" is bought in part and in the list, "b" is in the list but not
    // bought in part, "d" is bought in part but in nobody's list.
    const onApply = renderCheck(host, "host", ["a", "b", "d"], "bulk");
    fireEvent.click(button()!);

    expect(onApply.mock.calls[0][0]).toHaveLength(3);
    const items = within(giveDialog()!).getByTestId(
      "sharing-handoff-give-items",
    );
    expect(items).toHaveTextContent(A_LABEL);
    expect(items).not.toHaveTextContent("新刊b");
    expect(items).not.toHaveTextContent("新刊d");
  });

  it("is not offered when no chosen item is bought in part and in the list", () => {
    renderCheck(host, "host", ["a", "b"], "bulk");
    expect(button()).not.toBeNull();
    // "a" is not chosen any more.
    fireEvent.click(within(check()).getAllByRole("checkbox")[1]);
    expect(button()).toBeNull();
    expect(within(check()).getByRole("button", { name: "記録" })).toBeEnabled();
  });

  it("is not offered for an item that is sold out, nor for one outside this device's list", () => {
    host.edit("b", { purchaseStatus: "SoldOut" });
    renderCheck(host, "host", ["b"]);
    expect(button()).toBeNull();
  });

  it("is not offered for an item in nobody's list", () => {
    renderCheck(host, "host", ["d"]);
    expect(button()).toBeNull();
  });

  it("is not offered outside a followed room, and the screen is as it always was", () => {
    renderCheck(host, "host", ["a"], "single", false);
    expect(button()).toBeNull();
    expect(
      within(check())
        .getAllByRole("button")
        .map((element) => element.textContent),
    ).toEqual(["キャンセル", "記録"]);
  });

  // The list and the focus mode give the screen the action through
  // `postEventHandOverFor`, with a way to read an item again: the screen
  // keeps the items as they were when it was opened ("全売切" of a space
  // opens it with the items as they were before the press).
  describe("as the list and the focus mode add it", () => {
    const renderAsAdded = (targets: ShoppingItem[]) => {
      renderScreen(
        host,
        "host",
        <Check
          targets={targets}
          mode="bulk"
          onApply={vi.fn()}
          extraAction={postEventHandOverFor((id) => host.item(id))}
        />,
      );
    };

    it("is not offered for an item that was bought in part when the screen opened and is sold out now", () => {
      const asOpened = host.item("a")!;
      expect(asOpened.purchaseStatus).toBe("LimitedPurchase");
      host.edit("a", { purchaseStatus: "SoldOut" });
      renderAsAdded([asOpened, host.item("b")!]);
      expect(check()).toBeInTheDocument();
      expect(button()).toBeNull();
    });

    it("is offered for an item that is bought in part now, whatever it was when the screen opened", () => {
      const asOpened = { ...host.item("a")!, purchaseStatus: "None" as const };
      renderAsAdded([asOpened]);
      expect(button()).not.toBeNull();
      fireEvent.click(button()!);
      expect(
        within(giveDialog()!).getByTestId("sharing-handoff-give-items"),
      ).toHaveTextContent(A_LABEL);
    });
  });

  // The screen of one item. (The screen of several items has checkboxes
  // without a name, as it had before the button: not part of this change.)
  it("has names, roles and a structure that pass the rules of axe", async () => {
    renderCheck(host, "host", ["a"]);
    expect(button()).not.toBeNull();
    expect(await violations()).toEqual([]);
  });
});

describe("an item held in trust that is bought in part counts as still to buy (SHR-HAND-014, SHR-DEC-127, SHR-DEC-128)", () => {
  let seen: CarriedOverItemIds[] = [];
  let mounts = 0;
  beforeEach(() => {
    seen = [];
    mounts = 0;
  });

  /**
   * What the screens outside sharing work out from the set: the footer of
   * the list, and the kind of the status of each item (the list of the
   * spaces and the map of the focus mode are built from it).
   */
  function Counts({ target, ids }: { target: SyncDevice; ids: string[] }) {
    const [, setTurn] = React.useState(0);
    refresh = () => setTurn((turn) => turn + 1);
    React.useEffect(() => {
      mounts += 1;
    }, []);
    const carriedOver = useCarriedOverItemIds();
    seen.push(carriedOver);
    const items = ids.map((id) => target.item(id)!);
    return (
      <>
        <output data-testid="kinds">
          {items
            .map((item) => getNavigatorStatusKind(item, carriedOver))
            .join(",")}
        </output>
        <SummaryBar items={items} />
      </>
    );
  }
  const kinds = () => screen.getByTestId("kinds").textContent;
  const bought = () =>
    screen.getByText(/件購入済み/).textContent?.replace(/\s+/g, " ");
  const left = () =>
    screen
      .getByText("残りの合計")
      .parentElement?.textContent?.replace(/\s+/g, "");

  it("is not counted as bought by the one who took it over, and what is left is still to pay", async () => {
    renderScreen(member, "member", <Counts target={member} ids={["a", "c"]} />);
    // Not held in trust yet: bought in part counts as bought, as always.
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
    expect(left()).toBe("残りの合計¥500");

    await receive("a");
    expect(kinds()).toBe("unvisited,unvisited");
    expect(bought()).toBe("0 / 2 件購入済み");
    // "c": 500 × 1. What is left of "a": 500 × (5 − 2).
    expect(left()).toBe("残りの合計¥2,000");
  });

  it("stays so while the item is held in trust, whatever is bought of it (SHR-DEC-127)", async () => {
    renderScreen(member, "member", <Counts target={member} ids={["a", "c"]} />);
    await receive("a");

    await act(async () => {
      member.edit("a", { limitedPurchasedQuantity: 3 });
    });
    await settleAll();
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(kinds()).toBe("unvisited,unvisited");
    expect(bought()).toBe("0 / 2 件購入済み");
    expect(left()).toBe("残りの合計¥1,500");

    // The planned number is bought: the trust ends, and the item is bought.
    await act(async () => {
      member.edit("a", {
        purchaseStatus: "Purchased",
        limitedPurchasedQuantity: undefined,
      });
    });
    await settleAll();
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
    expect(left()).toBe("残りの合計¥500");
  });

  it("counts as bought again once the trust is ended without buying the rest", async () => {
    renderScreen(member, "member", <Counts target={member} ids={["a", "c"]} />);
    await receive("a");
    expect(bought()).toBe("0 / 2 件購入済み");

    await act(async () => {
      await member.sync.answerHandoff(
        ROOM_ID,
        handoffIdOf("host", "a"),
        "done",
      );
    });
    await settleAll();
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(member.item("a")?.purchaseStatus).toBe("LimitedPurchase");
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
    expect(left()).toBe("残りの合計¥500");
  });

  it("changes nothing for an item bought in part that is one's own", async () => {
    renderScreen(host, "host", <Counts target={host} ids={["a", "b"]} />);
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
    // "b": 500 × 3.
    expect(left()).toBe("残りの合計¥1,500");

    // The member holds "a" now; on the host's screen nothing is held.
    await receive("a");
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
  });

  it("changes nothing for an item held in trust that is not bought in part", async () => {
    renderScreen(member, "member", <Counts target={member} ids={["b", "c"]} />);
    await receive("b");
    expect(kinds()).toBe("unvisited,unvisited");
    expect(bought()).toBe("0 / 2 件購入済み");
    // "b": 500 × 3, "c": 500 × 1 — the planned numbers, as always.
    expect(left()).toBe("残りの合計¥2,000");
  });

  it("hands out the same set until the items held change, and does not build the screens again", async () => {
    renderScreen(member, "member", <Counts target={member} ids={["a", "c"]} />);
    expect(seen.at(-1)?.size).toBe(0);
    const empty = seen.at(-1);

    await receive("a");
    const held = seen.at(-1);
    expect([...(held ?? [])]).toEqual(["a"]);

    // Other news of the room: the same object.
    await act(async () => {
      member.edit("c", { remarks: "メモ" });
      member.edit("a", { limitedPurchasedQuantity: 3 });
    });
    await settleAll();
    expect(seen.at(-1)).toBe(held);

    await receive("b");
    expect([...(seen.at(-1) ?? [])].sort()).toEqual(["a", "b"]);

    // Nothing is held any more: the one empty set again.
    await act(async () => {
      for (const id of ["a", "b"])
        await member.sync.answerHandoff(
          ROOM_ID,
          handoffIdOf("host", id),
          "done",
        );
    });
    await settleAll();
    expect(seen.at(-1)).toBe(empty);
    expect(mounts).toBe(1);
  });

  it("changes nothing outside a followed room", async () => {
    const bridge = bridgeOf(member, "member");
    render(
      <SharingMarkScope eventName="別のイベント" bridge={bridge}>
        <Counts target={member} ids={["a", "c"]} />
      </SharingMarkScope>,
    );
    await receive("a");
    expect(seen.at(-1)?.size).toBe(0);
    expect(kinds()).toBe("completed,unvisited");
    expect(bought()).toBe("1 / 2 件購入済み");
  });
});
