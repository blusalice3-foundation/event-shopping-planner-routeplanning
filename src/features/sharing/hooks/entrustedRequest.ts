/**
 * The requests to open the window of the items this account holds in trust
 * (SHR-HAND-009) and the screen that decides the place of received items in
 * the execute list (SHR-HAND-007, SHR-HAND-008). The panel of the sync state
 * and the steps of a handoff ask; both are drawn by a part the application
 * mounts while a shared event is open, because they need the items and the
 * lists of the event. Without that part there is nothing to ask.
 */
export interface EntrustedWindowRequest {
  roomId: string;
}

export interface PlaceRequest {
  roomId: string;
  /** The received items, in the order they were asked for. */
  itemIds: readonly string[];
}

export interface EntrustedRequests {
  window: EntrustedWindowRequest | null;
  place: PlaceRequest | null;
}

const NONE: EntrustedRequests = { window: null, place: null };
let requests: EntrustedRequests = NONE;
let hosts = 0;
const listeners = new Set<() => void>();
const set = (next: EntrustedRequests): void => {
  requests = next.window || next.place ? next : NONE;
  for (const listener of [...listeners]) listener();
};

export const subscribeEntrusted = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const readEntrustedRequests = (): EntrustedRequests => requests;

/** Whether something draws the window and the screen now. */
export const entrustedHosted = (): boolean => hosts > 0;

export function requestEntrustedWindow(next: EntrustedWindowRequest): void {
  if (hosts === 0) return;
  set({ ...requests, window: next });
}

export function closeEntrustedWindow(): void {
  if (requests.window) set({ ...requests, window: null });
}

/**
 * Asks for the place of received items to be decided. While the screen is
 * open for the room, the items are added to it: it is not opened anew
 * (design 19.5).
 */
export function requestPlace(next: PlaceRequest): void {
  if (hosts === 0 || next.itemIds.length === 0) return;
  const open = requests.place;
  if (open && open.roomId === next.roomId) {
    const added = next.itemIds.filter((id) => !open.itemIds.includes(id));
    if (added.length)
      set({
        ...requests,
        place: { ...open, itemIds: [...open.itemIds, ...added] },
      });
    return;
  }
  set({ ...requests, place: { ...next, itemIds: [...new Set(next.itemIds)] } });
}

export function closePlace(): void {
  if (requests.place) set({ ...requests, place: null });
}

/** Called by what draws the window and the screen, while it is there. */
export function hostEntrusted(): () => void {
  hosts += 1;
  for (const listener of [...listeners]) listener();
  return () => {
    hosts -= 1;
    if (hosts === 0) requests = NONE;
    for (const listener of [...listeners]) listener();
  };
}
