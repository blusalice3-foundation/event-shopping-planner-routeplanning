/**
 * The line the confirmation of a deletion adds while other members hold the
 * item in an execute list (SHR-DEC-259). The sync session is the real one, on
 * the fake server and a clock the test moves.
 */
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteConfirmationModal from "../../../components/DeleteConfirmationModal";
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
import type { SharingBridge } from "../bridge/sharingBridge";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import SharingDeleteNote, { SharingDeleteCountNote } from "./SharingDeleteNote";
import { SharingMarkScope } from "./SharingPurchaseMark";

const ITEMS: ShoppingItem[] = ["a", "b", "c"].map((id) => shoppingItem(id));

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};

beforeEach(() => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
});
afterEach(() => untrack());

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
const settle = () =>
  act(() => clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000));

/** The bridge of the tab in charge, answered by a device's session. */
const bridgeOf = (target: SyncDevice): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getSyncState: () => target.sync.getState(),
    subscribeSync: (listener: () => void) => target.sync.subscribe(listener),
  }) as unknown as SharingBridge;

/** The app's confirmation of a deletion, as the host's screen draws it. */
const confirmDeletion = (target: SyncDevice, itemId: string) => {
  const item = ITEMS.find((entry) => entry.id === itemId);
  if (!item) throw new Error("no such item");
  return render(
    <SharingMarkScope eventName={EVENT_NAME} bridge={bridgeOf(target)}>
      <DeleteConfirmationModal
        item={item}
        note={<SharingDeleteNote itemId={itemId} />}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    </SharingMarkScope>,
  );
};
const note = (): HTMLElement | null =>
  within(screen.getByRole("dialog")).queryByTestId("sharing-delete-note");

describe("the confirmation of a deletion in a shared event", () => {
  it("says nothing while no other member holds the item", async () => {
    const host = device("host", ["a"]);
    device("member", ["b"]);
    await settle();

    confirmDeletion(host, "a");
    expect(note()).toBeNull();
    // The buttons are there as before: the deletion is not stopped.
    expect(screen.getByRole("button", { name: "Yes" })).toBeEnabled();
  });

  it("names the members whose execute lists hold the item", async () => {
    const host = device("host", ["a"]);
    device("member", ["b"]);
    device("third", ["b", "c"]);
    await settle();

    confirmDeletion(host, "b");
    expect(note()).toHaveTextContent(
      "このアイテムは、メンバー1さん、メンバー2さんの実行リストに入っています。",
    );
    expect(screen.getByRole("button", { name: "Yes" })).toBeEnabled();
  });

  it("says who took the item over", async () => {
    const takeover: HandoffDocument = {
      handoffId: handoffIdOf("member", "b"),
      itemId: "b",
      dayKey: SHARED_DAY,
      holderUid: "member",
      takerUid: "third",
      kind: "takeover",
      status: "accepted",
      createdByUid: "third",
      respondedByUid: "third",
      holderKept: false,
      rowVersion: 1,
      createdAt: clock.now(),
      updatedAt: clock.now(),
    };
    world.handoffs.set(ROOM_ID, new Map([[takeover.handoffId, takeover]]));
    const host = device("host", ["a"]);
    device("member", ["b"]);
    device("third", ["b"]);
    await settle();

    confirmDeletion(host, "b");
    expect(note()).toHaveTextContent(
      "このアイテムは、メンバー1さん、メンバー2さん（引継済）の実行リストに入っています。",
    );
  });

  it("counts them for an update from the sheet that deletes several", async () => {
    const host = device("host", ["a"]);
    device("member", ["b"]);
    device("third", ["b", "c"]);
    await settle();

    // Outside the scope of a followed room: the room is found by the event.
    const { rerender } = render(
      <SharingDeleteCountNote
        eventName={EVENT_NAME}
        itemIds={["a", "b", "c"]}
        bridge={bridgeOf(host)}
      />,
    );
    expect(screen.getByTestId("sharing-delete-note")).toHaveTextContent(
      "削除する3件のうち2件が、ほかのメンバーの実行リストに入っています。",
    );
    // Nothing of what is deleted is held, or the event is another one.
    rerender(
      <SharingDeleteCountNote
        eventName={EVENT_NAME}
        itemIds={["a"]}
        bridge={bridgeOf(host)}
      />,
    );
    expect(screen.queryByTestId("sharing-delete-note")).toBeNull();
    rerender(
      <SharingDeleteCountNote
        eventName="ほかのイベント"
        itemIds={["a", "b", "c"]}
        bridge={bridgeOf(host)}
      />,
    );
    expect(screen.queryByTestId("sharing-delete-note")).toBeNull();
  });

  it("draws nothing outside a followed room", () => {
    render(
      <DeleteConfirmationModal
        item={ITEMS[0]}
        note={<SharingDeleteNote itemId="a" />}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(note()).toBeNull();
  });
});
