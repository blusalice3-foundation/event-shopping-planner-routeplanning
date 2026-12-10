import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  sharingBridge,
  type SharingBridge,
  type SharingBridgeState,
} from "../bridge/sharingBridge";
import {
  sharingSdkLoader,
  type SharingSdkLoader,
} from "../data/sharingSdkLoader";
import {
  resolveRoomLink,
  type LocalEventItemIds,
  type RoomLinkResolution,
} from "../domain/roomLink";

/**
 * Starts the local sharing runtime (when the feature gate is open) and
 * follows its state. With the gate closed the state stays `off`.
 */
export function useSharingBridgeState(
  bridge: SharingBridge = sharingBridge,
): SharingBridgeState {
  useEffect(() => bridge.start(), [bridge]);
  return useSyncExternalStore(
    bridge.subscribe,
    bridge.getState,
    bridge.getState,
  );
}

const EDIT_BLOCKED_NOTICE_INTERVAL_MS = 3000;

/**
 * Shows the reason when an edit of a shared event is refused in this tab.
 * A burst of refused edits (a drag, a repeated key) shows one notice.
 */
export function useSharingEditBlockedNotice(
  notify: (reason: string) => void,
  bridge: SharingBridge = sharingBridge,
): void {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  useEffect(() => {
    let last = -Infinity;
    return bridge.onEditBlocked((_eventName, reason) => {
      const now = Date.now();
      if (now - last < EDIT_BLOCKED_NOTICE_INTERVAL_MS) return;
      last = now;
      notifyRef.current(reason);
    });
  }, [bridge]);
}

/** Whether the part that talks to the server has been loaded. */
export type SharingConnectionStatus = "idle" | "loading" | "ready" | "failed";

export interface SharingSession {
  bridge: SharingBridgeState;
  /** One entry for each room link, in the order of the links. */
  resolutions: readonly RoomLinkResolution[];
  connection: SharingConnectionStatus;
  /** Loads the part that talks to the server. Nothing is sent. */
  prepareConnection(): void;
  /** Starts the local runtime again after it failed to load. */
  restart(): void;
  refresh(): Promise<void>;
  relinkRoom(roomId: string, eventName: string): Promise<void>;
}

export interface SharingSessionDependencies {
  bridge?: SharingBridge;
  loader?: SharingSdkLoader;
}

/**
 * The state of sharing for the sharing panel. `events` lists the item IDs of
 * every local event; it is used only to check that each room link still
 * points at the event it was made for.
 */
export function useSharingSession(
  events: LocalEventItemIds,
  dependencies: SharingSessionDependencies = {},
): SharingSession {
  const bridge = dependencies.bridge ?? sharingBridge;
  const loader = dependencies.loader ?? sharingSdkLoader;
  const state = useSharingBridgeState(bridge);
  const [connection, setConnection] = useState<SharingConnectionStatus>("idle");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const resolutions = useMemo(() => {
    const runtime = state.runtime;
    if (!runtime) return [];
    return runtime.links.map((link) =>
      resolveRoomLink(
        link,
        runtime.replicaItemIds[link.roomId] ?? [],
        events,
        runtime.links,
      ),
    );
  }, [events, state.runtime]);

  const prepareConnection = useCallback(() => {
    setConnection("loading");
    loader.load().then(
      () => {
        if (mounted.current) setConnection("ready");
      },
      () => {
        if (mounted.current) setConnection("failed");
      },
    );
  }, [loader]);

  return {
    bridge: state,
    resolutions,
    connection,
    prepareConnection,
    restart: bridge.start,
    refresh: bridge.refresh,
    relinkRoom: bridge.relinkRoom,
  };
}
