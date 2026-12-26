import type { ShoppingItem } from "../types/item";
import { getSpaceKey } from "./spaceGrouping";
import { normalizeExecutionVisitDay } from "./visitProjection";

export type SpaceAdditionPriority = NonNullable<ShoppingItem["priorityLevel"]>;

/** Empty means the user must choose; it is distinct from normal priority. */
export function resolveSpaceAdditionPriority(
  items: readonly ShoppingItem[],
): SpaceAdditionPriority | "" {
  if (items.length === 0) return "";
  const priority = items[0].priorityLevel || "none";
  return items.every((item) => (item.priorityLevel || "none") === priority)
    ? priority
    : "";
}

/**
 * The priority an item added to a space takes over from the items already
 * there. A space is matched the way a visit is: the same day and space key.
 * Nothing is taken over when the space is empty, has no priority, or its
 * items disagree.
 */
export function inheritedSpaceAdditionPriority(
  existingItems: readonly ShoppingItem[],
  target: Pick<ShoppingItem, "eventDate" | "block" | "number">,
): "priority" | "highest" | undefined {
  const day = normalizeExecutionVisitDay(target.eventDate);
  const spaceKey = getSpaceKey(target.block, target.number);
  const priority = resolveSpaceAdditionPriority(
    existingItems.filter(
      (item) =>
        normalizeExecutionVisitDay(item.eventDate) === day &&
        getSpaceKey(item.block, item.number) === spaceKey,
    ),
  );
  return priority === "priority" || priority === "highest"
    ? priority
    : undefined;
}
