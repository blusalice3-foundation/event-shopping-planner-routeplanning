import type {
  ExternalItemChanges,
  ExternalItemFields,
} from "../../../app/ports/ExternalItemChangePort";
import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { ExecuteModeItems, ShoppingItem } from "../../../types/item";
import { normalizeItemOptionalFields } from "../../../utils/itemOptionalFields";
import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import {
  computeDeleteItem,
  repositionExecuteItemAfterIdentityChangeWithResult,
} from "../../events/itemOps";
import { planProjectedMutation } from "./mutations";
import { projectConsistencySnapshot } from "./projection";
import { reconcileConsistencyReferences } from "./references";

/** The item with the received values. Everything else of it is kept. */
function withExternalFields(
  item: ShoppingItem,
  fields: ExternalItemFields,
): ShoppingItem {
  const {
    limitedPurchasedQuantity,
    url,
    protectionLevel,
    source,
    sheetIdentityFingerprint,
    ...rest
  } = fields;
  const next: ShoppingItem = { ...item, ...rest };
  if (limitedPurchasedQuantity === null) delete next.limitedPurchasedQuantity;
  else next.limitedPurchasedQuantity = limitedPurchasedQuantity;
  if (url === "") delete next.url;
  else if (url !== undefined) next.url = url;
  if (protectionLevel === null) delete next.protectionLevel;
  else if (protectionLevel !== undefined)
    next.protectionLevel = protectionLevel;
  if (source === null) delete next.source;
  else if (source !== undefined) next.source = source;
  if (sheetIdentityFingerprint === null) delete next.sheetIdentityFingerprint;
  else if (sheetIdentityFingerprint !== undefined)
    next.sheetIdentityFingerprint = sheetIdentityFingerprint;
  return normalizeItemOptionalFields(next);
}

const placeChanged = (before: ShoppingItem, after: ShoppingItem): boolean =>
  before.eventDate !== after.eventDate ||
  before.block !== after.block ||
  before.number !== after.number ||
  (before.priorityLevel ?? "none") !== (after.priorityLevel ?? "none");

/**
 * The plan that brings changes from outside the app's own screens into one
 * event (sharing: what another member changed). It writes the received
 * values as they are: `protectionLevel` is not touched, nothing asks for a
 * confirmation, and no rule of the screens (a price for "purchased", the
 * limited-purchase dialog) is applied. Places in the visit lists and the
 * hall assignments follow the items, as they do after a local edit.
 *
 * `snapshot` is the planner's own copy and is changed in place.
 */
export function planExternalItemChanges(
  snapshot: PersistenceSnapshot,
  eventName: string,
  changes: ExternalItemChanges,
): MutationPlan {
  const current = recordEntry(snapshot.eventLists, eventName) as
    | ShoppingItem[]
    | undefined;
  if (!current) return { snapshot, skipCommit: true };
  const updates = new Map(
    changes.updates.map((update) => [update.itemId, update.fields]),
  );
  const removals = new Set(changes.removals);
  const known = new Set(current.map((item) => item.id));
  const additions = changes.additions.filter(
    (item) => !known.has(item.id) && !removals.has(item.id),
  );
  const moved: Array<{ before: ShoppingItem; after: ShoppingItem }> = [];
  const removed: ShoppingItem[] = [];
  let changed = additions.length > 0;
  const kept: ShoppingItem[] = [];
  for (const item of current) {
    if (removals.has(item.id)) {
      removed.push(item);
      changed = true;
      continue;
    }
    const fields = updates.get(item.id);
    if (!fields) {
      kept.push(item);
      continue;
    }
    const after = withExternalFields(item, fields);
    if (placeChanged(item, after)) moved.push({ before: item, after });
    kept.push(after);
    changed = true;
  }
  if (!changed) return { snapshot, skipCommit: true };
  const items = [
    ...kept,
    ...additions.map((item) => normalizeItemOptionalFields(item)),
  ];

  // A change of the purchase record, the title, the circle or the quantity
  // moves nothing: only the list of items changes.
  if (!moved.length && !removed.length && !additions.length) {
    setOwnValue(snapshot.eventLists, eventName, items);
    return { snapshot };
  }

  let execute: ExecuteModeItems =
    recordEntry(snapshot.executeModeItems, eventName) ?? {};
  let remaining = current;
  for (const item of removed) {
    const result = computeDeleteItem(remaining, item.id, execute);
    remaining = result.items;
    execute = result.executeModeItems;
  }
  for (const { before, after } of moved)
    execute = repositionExecuteItemAfterIdentityChangeWithResult(
      execute,
      before,
      after,
      items,
    ).executeModeItems;
  const day = (moved[0]?.after ?? additions[0] ?? removed[0] ?? items[0])
    ?.eventDate;
  try {
    const projection = projectConsistencySnapshot(
      snapshot,
      eventName,
      day ?? "",
    );
    const displayed = new Map(
      (
        (recordEntry(projection.eventLists, eventName) as
          | ShoppingItem[]
          | undefined) ?? []
      ).map((item) => [item.id, item]),
    );
    const plan = planProjectedMutation(
      snapshot,
      {
        eventLists: {
          ...projection.eventLists,
          // The displayed hall choice of an item stays with it.
          [eventName]: items.map((item) => {
            const hall = displayed.get(item.id)?.manualHallId;
            return hall === undefined ? item : { ...item, manualHallId: hall };
          }),
        },
        executeModeItems: {
          ...snapshot.executeModeItems,
          [eventName]: execute,
        },
      },
      {
        eventName,
        day: day ?? "",
        // Nobody is asked: the change is already a fact for the room.
        confirm: false,
        mergeDuplicateDays: false,
      },
      {},
      projection,
      true,
    );
    return { snapshot: plan.snapshot };
  } catch {
    // The places cannot be worked out as after an edit (a day whose map has
    // to be chosen first, for example). The items are written as received,
    // and references to items that no longer exist are removed.
    setOwnValue(snapshot.eventLists, eventName, items);
    setOwnValue(snapshot.executeModeItems, eventName, execute);
    return { snapshot: reconcileConsistencyReferences(snapshot, false).data };
  }
}
