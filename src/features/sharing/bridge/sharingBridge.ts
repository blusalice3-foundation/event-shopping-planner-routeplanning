import type {
  EventEditGuardPort,
  EventIdentityChange,
} from "../../../app/ports/EventEditGuardPort";
import { SharingError } from "../domain/errors";
import type { SharingAvailability } from "../domain/featureGate";
import { editBlockedEventNames } from "../domain/roomLink";
import { sharingAvailability } from "../sharingBuildConfig";
import type { SharingRuntime, SharingRuntimeState } from "../types";

/** Shown wherever an edit of a shared event is refused in a follower tab. */
export const SHARED_EVENT_READ_ONLY_REASON =
  "このイベントは別のタブで共有中のため、このタブでは編集できません。";

export type SharingBridgeStatus =
  /** The feature gate is closed; nothing of sharing runs. */
  | "off"
  /** The gate is open and the local runtime has not been asked for yet. */
  | "idle"
  | "starting"
  | "running"
  /** The runtime chunk could not be loaded. `start` may be called again. */
  | "failed";

export interface SharingBridgeState {
  status: SharingBridgeStatus;
  runtime: SharingRuntimeState | null;
  /** The events that are read-only in this tab. */
  blockedEvents: ReadonlySet<string>;
}

export interface SharingRuntimeModule {
  startSharingRuntime(): SharingRuntime;
}

/**
 * The connection between the application and the sharing module. The
 * application reports committed renames and deletes here and asks which
 * events are read-only; it never reaches the sharing database itself.
 *
 * With the gate closed every method is a no-op and no sharing code beyond
 * this file is loaded.
 */
export interface SharingBridge {
  /** Starts the local runtime (database, room links, tab lock). */
  start(): void;
  getState(): SharingBridgeState;
  subscribe(listener: () => void): () => void;
  readonly editGuard: EventEditGuardPort;
  /** Registers the function that shows a refused edit to the user. */
  onEditBlocked(
    listener: (eventName: string, reason: string) => void,
  ): () => void;
  /** A rename or delete was saved in the application database. */
  notifyEventIdentityChange(change: EventIdentityChange): void;
  relinkRoom(roomId: string, eventName: string): Promise<void>;
  removeRoom(roomId: string): Promise<void>;
  refresh(): Promise<void>;
}

const NO_EVENTS: ReadonlySet<string> = new Set<string>();

export function createSharingBridge(
  availability: SharingAvailability,
  importRuntime: (() => Promise<SharingRuntimeModule>) | null,
): SharingBridge {
  const open = availability.enabled && importRuntime !== null;
  const listeners = new Set<() => void>();
  const blockListeners = new Set<(eventName: string, reason: string) => void>();
  let state: SharingBridgeState = {
    status: open ? "idle" : "off",
    runtime: null,
    blockedEvents: NO_EVENTS,
  };
  let runtime: Promise<SharingRuntime> | null = null;

  const set = (next: SharingBridgeState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const adopt = (runtimeState: SharingRuntimeState): void =>
    set({
      status: "running",
      runtime: runtimeState,
      blockedEvents: editBlockedEventNames(
        runtimeState.links,
        runtimeState.lock,
      ),
    });
  const apply = (target: SharingRuntime, change: EventIdentityChange): void => {
    // A failure leaves the link naming the old event. The next resolution
    // finds no such event and offers to relink by item ID (SHR-ID-007).
    void target.applyEventIdentityChange(change).catch(() => {});
  };
  const running = (): Promise<SharingRuntime> =>
    runtime ??
    Promise.reject(
      new SharingError("sharing-disabled", "共有機能は無効です。"),
    );

  return {
    start() {
      if (!open || runtime) return;
      set({ ...state, status: "starting" });
      const loading = importRuntime().then((module) => {
        const started = module.startSharingRuntime();
        started.subscribe(adopt);
        adopt(started.getState());
        return started;
      });
      runtime = loading;
      loading.catch(() => {
        if (runtime !== loading) return;
        runtime = null;
        set({ status: "failed", runtime: null, blockedEvents: NO_EVENTS });
      });
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    editGuard: {
      blockedEventNames: () => state.blockedEvents,
      blockedReason: () => SHARED_EVENT_READ_ONLY_REASON,
      onEditBlocked(eventName, reason) {
        for (const listener of [...blockListeners]) listener(eventName, reason);
      },
    },
    onEditBlocked(listener) {
      blockListeners.add(listener);
      return () => blockListeners.delete(listener);
    },
    notifyEventIdentityChange(change) {
      // Changes saved while the runtime is still loading wait for it, in
      // order. With no runtime the link is repaired by item ID later.
      if (!runtime) return;
      void runtime.then(
        (target) => apply(target, change),
        () => {},
      );
    },
    relinkRoom: (roomId, eventName) =>
      running().then((target) => target.relinkRoom(roomId, eventName)),
    removeRoom: (roomId) =>
      running().then((target) => target.removeRoom(roomId)),
    refresh: () => running().then((target) => target.refresh()),
  };
}

// The flag is tested here as a build constant, so a build with sharing off
// contains neither this import nor the runtime chunk.
const importSharingRuntime =
  import.meta.env.VITE_SHARING_ENABLED === "true"
    ? (): Promise<SharingRuntimeModule> => import("../data/sharingRuntime")
    : null;

export const sharingBridge = createSharingBridge(
  sharingAvailability,
  importSharingRuntime,
);
