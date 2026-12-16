/**
 * The maps, halls, per-day settings and routes of one followed room (design
 * 10.6, 10.7; protocol 5.8, 5.9). The sync session of the tab in charge
 * (`sharingSync.ts`) creates one of these for each room and tells it when the
 * room connects, when it is live and when the application saved a change.
 *
 * - The host sends: a changed map body (the catalog and every part in one
 *   write), changed halls (the catalog alone), the per-day settings. Changes
 *   are gathered and sent once they have settled; only the last state goes.
 *   A device of the host that took the room in (another device, or the same
 *   one after its data was lost) first receives what the room holds, once,
 *   as a member does, and sends only after that (`MAPS_SEEDED_STATE_ID`).
 * - A member receives: it follows the catalogs and the settings, fetches the
 *   parts of a body it does not hold, has them checked and expanded, and
 *   brings maps, halls and settings into the event with one request.
 * - Everyone sends the own route of each day, gathered the same way, and
 *   follows the routes of the members the user chose to look at.
 *
 * Nothing here stops the sharing of the purchase records: a map that cannot
 * be used is left out and shown as a problem (SHR-MAP-004).
 */
import type {
  ExternalEventMapSource,
  ExternalMapLayoutChanges,
  ExternalMapLayoutPort,
} from "../../../app/ports/ExternalMapLayoutPort";
import type { DayMapData } from "../../../types/map";
import { ownValue } from "../../../utils/ownRecord";
import {
  isMapCodecError,
  MAP_CODEC_FAILURE_TEXT,
  type MapCodec,
  type MapCodecFailure,
} from "../domain/mapCodec";
import {
  mapBodyWrite,
  mapHallsWrite,
  sameHalls,
  type MapWrite,
} from "../domain/mapWrites";
import { isSharingServerError } from "../domain/serverErrors";
import {
  buildSharedLayout,
  buildSharedRoute,
  canonicalJson,
  MAP_LIMITS,
  mapShareProblemText,
  routeDayId,
  selectShareableMaps,
  sharedEventDays,
  toLocalHalls,
  toSharedHalls,
  type MapCatalog,
  type SharedRoute,
} from "../domain/sharedMap";
import type {
  ReceivedRoute,
  RoomMapShareView,
  RoomRouteShareView,
  SyncNotice,
} from "../domain/syncState";
import {
  MAPS_SEEDED_STATE_ID,
  SHARING_RECORD_SCHEMA_VERSION,
  mapsSeededRecord,
  type MapStateRecord,
  type RouteStateRecord,
  type SharingRole,
  type SharingRuntime,
} from "../types";
import type {
  LayoutRead,
  MapCatalogEntry,
  RouteEntry,
  SharingServerApi,
} from "./sharingServerApi";

/** Changes are sent once nothing has changed for this long (SHR-DEC-031). */
export const SHARED_SEND_DELAY_MS = 3_000;
const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 60_000;
/** Refusals in a row after which nothing is tried until something changes. */
const DENIAL_LIMIT = 3;

export const UNREADABLE_MAP_TEXT =
  "この版では読めない地図の記録があるため、その地図を反映していません。";
export const UNREADABLE_LAYOUT_TEXT =
  "日ごとの設定を、このアプリの版では読めないため、反映していません。";
export const MAP_SAVE_FAILED_TEXT =
  "受け取った地図を、この端末へ保存できませんでした。しばらくして、もう一度試します。";
export const MAP_SEND_REFUSED_TEXT =
  "地図と日ごとの設定を、サーバーへ送れませんでした。「サーバーと照合する」で、もう一度試せます。";
export const MAPS_NOT_SEEDED_TEXT =
  "この端末は、共有の地図を受け取り終えていないため、地図と日ごとの設定を送っていません。「サーバーと照合する」で、もう一度試せます。";

export type MapRouteStore = Pick<
  SharingRuntime,
  "listMapStates" | "storeMapStates" | "listRouteStates" | "storeRouteStates"
>;

export interface MapRouteDependencies {
  application: ExternalMapLayoutPort;
  codec: MapCodec;
  store: MapRouteStore;
  newId(): string;
}

/** What the sync session lends to the maps and routes of one room. */
export interface MapRouteRoom {
  roomId: string;
  eventName: string;
  uid: string;
  role: SharingRole;
  server: SharingServerApi;
  /** The room is followed and the server can be reached. */
  live: () => boolean;
  now: () => number;
  /** Runs `work` after `ms` unless the room has ended by then. */
  later: (work: () => void, ms: number) => void;
  /**
   * How long to wait before a failed exchange is tried again: `backoff`
   * with its jitter, or the longer wait after the free quota ran out.
   */
  retryWait: (error: unknown, backoff: number) => number;
  publish: () => void;
  notify: (text: string, tone: SyncNotice["tone"]) => void;
  /** A listener ended: the room's connection decides what follows. */
  listenerFailed: (error: unknown) => void;
  /**
   * The followed members changed, or the server delivered routes of one of
   * them (`delivered`): for the marks worked out from them (SHR-DEC-034).
   */
  routesWatched?: (delivered: boolean) => void;
}

export interface MapRouteSession {
  /** Attaches the listeners; returns the function that detaches them. */
  connect(): () => void;
  /** The room is live (again): whatever waited is done now. */
  resume(): void;
  /** The application saved a change. Returns at once. */
  committed(): void;
  watchRoutes(memberUids: readonly string[]): void;
  /** The user's "check again". */
  refresh(): void;
  maps(): RoomMapShareView;
  routes(): RoomRouteShareView;
}

const IDLE_MAPS: RoomMapShareView = {
  working: false,
  done: 0,
  total: 0,
  unsent: false,
  problems: [],
  settled: false,
};

const codecProblem = (mapKey: string, failure: string | undefined): string =>
  `地図「${mapKey}」を反映していません（${
    MAP_CODEC_FAILURE_TEXT[failure as MapCodecFailure] ??
    MAP_CODEC_FAILURE_TEXT.corrupt
  }）。`;

const catalogOfWrite = (write: MapWrite): MapCatalog => ({
  mapId: write.mapId,
  mapKey: write.mapKey,
  contentVersion: write.contentVersion,
  contentHash: write.contentHash,
  partCount: write.partCount,
  compressedBytes: write.compressedBytes,
  expandedBytes: write.expandedBytes,
  halls: [...write.halls],
  rowVersion: write.rowVersion,
});

const routeText = (route: SharedRoute): string =>
  canonicalJson({
    dayKey: route.dayKey,
    itemIds: route.itemIds,
    hallOrder: route.hallOrder,
    hallVisitLists: route.hallVisitLists,
  });

interface Seen {
  items: unknown;
  maps: unknown;
  mapValues: readonly unknown[];
  hallDefinitions: unknown;
  consistency: unknown;
  executeModeItems: unknown;
}

const seenOf = (source: ExternalEventMapSource): Seen => ({
  items: source.items,
  maps: source.maps,
  mapValues: Object.values(source.maps),
  hallDefinitions: source.hallDefinitions,
  consistency: source.consistency,
  executeModeItems: source.executeModeItems,
});

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

export function createMapRouteSession(
  room: MapRouteRoom,
  dependencies: MapRouteDependencies,
): MapRouteSession {
  const { application, codec, store } = dependencies;
  const { roomId, eventName, uid, server } = room;
  const host = room.role === "host";

  // What the sharing database holds about this room's maps and routes.
  const mapStates = new Map<string, MapStateRecord>();
  const routeStates = new Map<string, RouteStateRecord>();
  /**
   * The event and the room's maps and settings were brought in line once
   * (`MAPS_SEEDED_STATE_ID`). A host's device sends only when this holds.
   */
  let seeded = false;
  /** The record of it is in the sharing database. */
  let seedStored = false;
  /** Receiving the room's maps ended incomplete: waits for "check again". */
  let seedBlocked = false;
  const loaded: Promise<void> = Promise.all([
    store.listMapStates(roomId),
    store.listRouteStates(roomId),
  ]).then(
    ([maps, routes]) => {
      for (const record of maps)
        if (record.mapId === MAPS_SEEDED_STATE_ID) seeded = seedStored = true;
        else mapStates.set(record.mapId, record);
      for (const record of routes) routeStates.set(record.dayKey, record);
    },
    // Without the records everything is compared with the server anew: a
    // host's device then receives first, which never removes a map.
    () => {},
  );
  const storeSeeded = (): void => {
    void store.storeMapStates([mapsSeededRecord(roomId)]).then(
      () => {
        seedStored = true;
      },
      // Tried again with the next send.
      () => {},
    );
  };
  const keepMapState = (
    catalog: MapCatalog,
    state: MapStateRecord["state"],
    failure?: string,
  ): void => {
    const current = mapStates.get(catalog.mapId);
    if (
      current &&
      current.state === state &&
      current.contentVersion === catalog.contentVersion &&
      current.contentHash === catalog.contentHash
    )
      return;
    const record: MapStateRecord = {
      schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
      roomId,
      mapId: catalog.mapId,
      mapKey: catalog.mapKey,
      contentVersion: catalog.contentVersion,
      contentHash: catalog.contentHash,
      state,
      ...(failure ? { failure } : {}),
    };
    mapStates.set(catalog.mapId, record);
    void store.storeMapStates([record]).catch(() => {});
  };
  const dropMapStates = (keep: ReadonlySet<string>): void => {
    const removed = [...mapStates.keys()].filter((mapId) => !keep.has(mapId));
    if (!removed.length) return;
    for (const mapId of removed) mapStates.delete(mapId);
    void store
      .storeMapStates(
        [],
        removed.map((mapId) => ({ roomId, mapId })),
      )
      .catch(() => {});
  };

  // The hash of a map of this device; one calculation for each saved object.
  const digests = new WeakMap<DayMapData, string>();
  const digestOf = async (map: DayMapData): Promise<string> => {
    const known = digests.get(map);
    if (known) return known;
    const hash = await codec.digest(map);
    digests.set(map, hash);
    return hash;
  };

  // What the server holds. Null and undefined: not known (yet, or any more).
  let catalogs: MapCatalogEntry[] | null = null;
  let layout: LayoutRead | undefined;
  let mapView: RoomMapShareView = IDLE_MAPS;
  let seen: Seen | null = null;
  /** A member's own request is being saved: its commit is not a change. */
  let applying = false;

  const setMaps = (patch: Partial<RoomMapShareView>): void => {
    const next = { ...mapView, ...patch };
    if (
      next.working === mapView.working &&
      next.done === mapView.done &&
      next.total === mapView.total &&
      next.unsent === mapView.unsent &&
      next.settled === mapView.settled &&
      sameList(next.problems, mapView.problems)
    )
      return;
    mapView = next;
    room.publish();
  };
  // Set further down, where the routes are sent.
  let sendRoutesSoon: (delay?: number) => void = () => {};

  // ── one run at a time, started again when something arrived meanwhile ──
  const runner = (
    work: () => Promise<void>,
    failed: (error: unknown) => void,
    /** The server cannot be reached: the run waits for `resume`. */
    waiting: () => void = () => {},
  ): (() => void) => {
    let running = false;
    let again = false;
    const run = (): void => {
      if (running) {
        again = true;
        return;
      }
      if (!room.live()) {
        waiting();
        return;
      }
      running = true;
      void loaded
        .then(work)
        .then(
          () => {},
          (error: unknown) => failed(error),
        )
        .then(() => {
          running = false;
          if (again) {
            again = false;
            run();
          }
        });
    };
    return run;
  };
  /** Runs `work` once nothing has asked for it for `SHARED_SEND_DELAY_MS`. */
  const settled = (work: () => void): ((delay?: number) => void) => {
    let due = 0;
    let waiting = false;
    /** When the earliest timer that is still to come looks again. */
    let looksAt = 0;
    const fire = (): void => {
      // A timer left over from a request that an earlier one has served.
      if (!waiting) return;
      const rest = due - room.now();
      if (rest > 0) {
        looksAt = due;
        room.later(fire, rest);
        return;
      }
      waiting = false;
      work();
    };
    return (delay = SHARED_SEND_DELAY_MS): void => {
      due = room.now() + delay;
      // The timer that waits looks again in time, unless this is sooner.
      if (waiting && due >= looksAt) return;
      waiting = true;
      looksAt = due;
      room.later(fire, delay);
    };
  };

  // ── member: receiving maps, halls and per-day settings ────────────────
  let receiveDelay = 0;
  /**
   * Brings what the room holds (`catalogs`, `layout`) into the event.
   * Returns whether the event now has every map the room lists, and the
   * room's settings: only then may a host's device go on to send.
   */
  const bringIn = async (): Promise<boolean> => {
    if (!catalogs || layout === undefined) return false;
    const source = application.readEventMaps(eventName);
    if (!source) return false;
    const entries = catalogs;
    const settings = layout;
    const problems: string[] = [];
    const valid: MapCatalog[] = [];
    for (const entry of entries)
      if (entry.catalog) valid.push(entry.catalog);
      else if (!problems.includes(UNREADABLE_MAP_TEXT))
        problems.push(UNREADABLE_MAP_TEXT);
    setMaps({ working: true, done: 0, total: valid.length });

    const usable: Array<{ catalog: MapCatalog; data: DayMapData | null }> = [];
    const received: string[] = [];
    for (const [index, catalog] of valid.entries()) {
      const local = ownValue(source.maps, catalog.mapKey);
      const record = mapStates.get(catalog.mapId);
      let hash: string | null = null;
      if (local)
        try {
          hash = await digestOf(local);
        } catch (error) {
          if (!isMapCodecError(error)) throw error;
        }
      if (hash === catalog.contentHash) {
        usable.push({ catalog, data: null });
        keepMapState(catalog, "applied");
      } else if (
        record?.state === "rejected" &&
        record.contentVersion === catalog.contentVersion &&
        record.contentHash === catalog.contentHash
      )
        // Refused before: the same bytes are not fetched again.
        problems.push(codecProblem(catalog.mapKey, record.failure));
      else
        try {
          const parts = await server.getMapParts(
            roomId,
            catalog.mapId,
            catalog.partCount,
          );
          const data = await codec.unpack(catalog, parts);
          usable.push({ catalog, data });
          received.push(catalog.mapKey);
        } catch (error) {
          if (!isMapCodecError(error)) throw error;
          problems.push(codecProblem(catalog.mapKey, error.failure));
          // Parts of another version: the host is writing, and the next
          // catalog follows. A browser without the codec may get one later.
          if (
            error.failure !== "parts-mismatch" &&
            error.failure !== "unsupported"
          )
            keepMapState(catalog, "rejected", error.failure);
        }
      setMaps({ done: index + 1 });
    }

    const available = new Set(usable.map((entry) => entry.catalog.mapKey));
    if (settings === "unreadable") problems.push(UNREADABLE_LAYOUT_TEXT);
    const changes: ExternalMapLayoutChanges = {
      maps: usable.map(({ catalog, data }) => ({
        mapKey: catalog.mapKey,
        data,
        halls: toLocalHalls(catalog.halls),
      })),
      days:
        settings && settings !== "unreadable"
          ? Object.entries(settings.days).map(([day, value]) => ({
              day,
              selectedMapKey:
                value.selectedMapKey !== null &&
                available.has(value.selectedMapKey)
                  ? value.selectedMapKey
                  : null,
              simpleHalls: toLocalHalls(value.simpleHalls),
              assignments: Object.entries(value.assignments)
                .filter(
                  ([, hall]) =>
                    hall.kind === "simple" || available.has(hall.mapKey),
                )
                .map(([itemId, hall]) => ({ itemId, hall })),
            }))
          : null,
    };
    applying = true;
    try {
      await application.applyMapLayout(eventName, () => changes);
    } catch {
      setMaps({
        working: false,
        problems: [...problems, MAP_SAVE_FAILED_TEXT],
      });
      throw new Error("apply");
    } finally {
      applying = false;
    }
    const after = application.readEventMaps(eventName);
    if (after) seen = seenOf(after);
    for (const { catalog, data } of usable)
      if (data) keepMapState(catalog, "applied");
    dropMapStates(new Set(entries.map((entry) => entry.mapId)));
    receiveDelay = 0;
    setMaps({ working: false, problems, settled: true });
    if (received.length)
      room.notify(
        `共有の地図を受け取りました（${received.map((key) => `「${key}」`).join("")}）。`,
        "info",
      );
    // A day the host has just named can now take this device's route.
    sendRoutesSoon(0);
    return (
      valid.length === entries.length &&
      usable.length === valid.length &&
      settings !== "unreadable"
    );
  };
  const receive = runner(
    async () => {
      await bringIn();
    },
    (error) => {
      if (mapView.working) setMaps({ working: false });
      receiveDelay = Math.min(
        RETRY_MAX_MS,
        receiveDelay ? receiveDelay * 2 : RETRY_FIRST_MS,
      );
      room.later(receive, room.retryWait(error, receiveDelay));
    },
  );
  const receiveSoon = settled(receive);

  // ── host: sending maps, halls and per-day settings ────────────────────
  let sendDelay = 0;
  let denials = 0;
  /** The saved state the server was last brought in line with. */
  let sent: Seen | null = null;
  const send = runner(
    async () => {
      if (!seeded) {
        // This device took the room in: what the room holds comes first.
        // Sending now would remove the maps this device does not have.
        if (seedBlocked || !application.readEventMaps(eventName)) return;
        catalogs = await server.listMaps(roomId);
        layout = await server.getLayout(roomId);
        if (!(await bringIn())) {
          seedBlocked = true;
          setMaps({
            unsent: true,
            problems: [...mapView.problems, MAPS_NOT_SEEDED_TEXT],
          });
          return;
        }
        seeded = true;
      }
      if (!seedStored) storeSeeded();
      const source = application.readEventMaps(eventName);
      if (!source) return;
      seen = seenOf(source);
      if (!catalogs) catalogs = await server.listMaps(roomId);
      if (layout === undefined) layout = await server.getLayout(roomId);
      const problems: string[] = [];
      const { mapKeys, excluded } = selectShareableMaps(source);
      for (const entry of excluded)
        problems.push(mapShareProblemText(entry.mapKey, entry.problem));

      // Shown as working only once something is written: most saves of the
      // host change nothing that a room holds.
      let done = 0;
      const writing = (): void =>
        setMaps({ working: true, done, total: mapKeys.length });

      // A map this device no longer has leaves the room, with its parts.
      const held = new Map<string, MapCatalog>();
      for (const entry of [...catalogs]) {
        const local =
          entry.catalog && ownValue(source.maps, entry.catalog.mapKey);
        if (entry.catalog && local) {
          held.set(entry.catalog.mapKey, entry.catalog);
          continue;
        }
        writing();
        await server.deleteMap(roomId, entry.mapId, true);
        catalogs = catalogs.filter((other) => other.mapId !== entry.mapId);
      }
      for (const mapKey of mapKeys) {
        done += 1;
        const map = ownValue(source.maps, mapKey);
        const halls = toSharedHalls(ownValue(source.hallDefinitions, mapKey));
        const current = held.get(mapKey) ?? null;
        if (!map || !halls) continue;
        if (!current && held.size >= MAP_LIMITS.mapsPerRoom) {
          problems.push(mapShareProblemText(mapKey, "count"));
          continue;
        }
        let write: MapWrite | null = null;
        try {
          const hash = await digestOf(map);
          if (!current || current.contentHash !== hash)
            write = mapBodyWrite(
              current,
              mapKey,
              halls,
              await codec.pack(map),
              dependencies.newId,
            );
          else if (!sameHalls(current.halls, halls))
            write = mapHallsWrite(current, halls);
        } catch (error) {
          if (!isMapCodecError(error)) throw error;
          problems.push(
            error.failure === "too-large"
              ? mapShareProblemText(mapKey, "size")
              : `地図「${mapKey}」を送れません（${MAP_CODEC_FAILURE_TEXT[error.failure]}）。`,
          );
          continue;
        }
        if (!write) continue;
        writing();
        await server.putMap(roomId, uid, write);
        const next = catalogOfWrite(write);
        held.set(mapKey, next);
        catalogs = [
          ...catalogs.filter((other) => other.mapId !== next.mapId),
          { mapId: next.mapId, catalog: next },
        ];
        keepMapState(next, "applied");
      }
      dropMapStates(new Set(catalogs.map((entry) => entry.mapId)));

      const built = buildSharedLayout(source, new Set(held.keys()));
      if (built.problem) problems.push(built.problem);
      for (const day of built.skippedDays)
        problems.push(
          `「${day}」は、共有できる日の数（${MAP_LIMITS.layoutDays}日）または名前の長さを超えるため、日ごとの設定を共有していません。`,
        );
      if (layout === "unreadable") problems.push(UNREADABLE_LAYOUT_TEXT);
      else if (
        !layout ||
        canonicalJson(layout.days) !== canonicalJson(built.days)
      ) {
        const rowVersion = (layout?.rowVersion ?? 0) + 1;
        await server.putLayout(roomId, uid, built.days, rowVersion);
        layout = { days: built.days, rowVersion };
      }
      sendDelay = 0;
      denials = 0;
      sent = seenOf(source);
      setMaps({ working: false, unsent: false, problems, settled: true });
      sendRoutesSoon(0);
    },
    (error) => {
      // What the server holds is read again before the next try.
      catalogs = null;
      layout = undefined;
      const refused = isSharingServerError(error, "not_authorized");
      denials = refused ? denials + 1 : 0;
      if (denials >= DENIAL_LIMIT) {
        setMaps({
          working: false,
          unsent: true,
          problems: [MAP_SEND_REFUSED_TEXT],
        });
        return;
      }
      setMaps({ working: false, unsent: true });
      sendDelay = Math.min(
        RETRY_MAX_MS,
        sendDelay ? sendDelay * 2 : RETRY_FIRST_MS,
      );
      room.later(send, room.retryWait(error, sendDelay));
    },
    () => {
      // Not sent now. Whether the server holds something else is told from
      // what this device last sent ("未送信", protocol 5.8).
      const source = application.readEventMaps(eventName);
      if (!source) return;
      const now = seenOf(source);
      if (
        !sent ||
        !sameList(sent.mapValues, now.mapValues) ||
        sent.hallDefinitions !== now.hallDefinitions ||
        (layout && layout !== "unreadable" && catalogs
          ? canonicalJson(
              buildSharedLayout(
                source,
                new Set(
                  catalogs.flatMap((entry) =>
                    entry.catalog ? [entry.catalog.mapKey] : [],
                  ),
                ),
              ).days,
            ) !== canonicalJson(layout.days)
          : sent.consistency !== now.consistency)
      )
        setMaps({ unsent: true });
    },
  );
  const sendSoon = settled(send);

  // ── everyone: the own route of each day ───────────────────────────────
  let routeView: RoomRouteShareView = {
    unsent: false,
    problem: null,
    watched: new Map(),
  };
  const setRoutes = (patch: Partial<RoomRouteShareView>): void => {
    const next = { ...routeView, ...patch };
    if (
      next.unsent === routeView.unsent &&
      next.problem === routeView.problem &&
      next.watched === routeView.watched
    )
      return;
    routeView = next;
    room.publish();
  };
  const dayIds = new Map<string, string>();
  const dayIdOf = async (day: string): Promise<string> => {
    const known = dayIds.get(day);
    if (known) return known;
    const id = await routeDayId(day);
    dayIds.set(day, id);
    return id;
  };
  const keepRouteState = (
    dayKey: string,
    rowVersion: number,
    sent: string | null,
    unsent: boolean,
  ): void => {
    const current = routeStates.get(dayKey);
    if (
      current &&
      current.rowVersion === rowVersion &&
      current.sent === sent &&
      current.unsent === unsent
    )
      return;
    const record: RouteStateRecord = {
      schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
      roomId,
      dayKey,
      rowVersion,
      sent,
      unsent,
    };
    routeStates.set(dayKey, record);
    void store.storeRouteStates([record]).catch(() => {});
  };
  /** What the server holds of this account's routes, read again. */
  const readOwnRoutes = async (): Promise<void> => {
    const entries = await server.listRoutes(roomId, uid);
    const held = new Set<string>();
    for (const entry of entries) {
      if (!entry.route) continue;
      held.add(entry.route.dayKey);
      keepRouteState(
        entry.route.dayKey,
        entry.route.rowVersion,
        routeText(entry.route),
        false,
      );
    }
    for (const [dayKey, state] of routeStates)
      if (!held.has(dayKey) && state.rowVersion !== 0)
        keepRouteState(dayKey, 0, null, false);
  };
  let routeDelay = 0;
  const sendRoutes = runner(
    async () => {
      const source = application.readEventMaps(eventName);
      // The days the host's settings name; a route of another day is refused.
      if (!source || !layout || layout === "unreadable") return;
      const named = layout.days;
      let unsent = false;
      let problem: string | null = null;
      for (const day of sharedEventDays(source).days) {
        const route = buildSharedRoute(source, day);
        if (!route) {
          problem = `「${day}」の回る順番は、共有できる件数を超えるため、送っていません。`;
          continue;
        }
        const text = routeText(route);
        let state = routeStates.get(day);
        if (state?.sent === text) {
          if (state.unsent) keepRouteState(day, state.rowVersion, text, false);
          continue;
        }
        // Nothing to show, and nothing on the server to replace.
        if (!state?.rowVersion && !route.itemIds.length) continue;
        if (!Object.prototype.hasOwnProperty.call(named, day)) {
          // The host has not named the day yet; sent when it has.
          unsent = true;
          continue;
        }
        const dayId = await dayIdOf(day);
        const put = async (): Promise<void> => {
          const rowVersion = (routeStates.get(day)?.rowVersion ?? 0) + 1;
          await server.putRoute(roomId, uid, dayId, route, rowVersion);
          keepRouteState(day, rowVersion, text, false);
        };
        try {
          await put();
        } catch (error) {
          if (!isSharingServerError(error, "not_authorized")) {
            keepRouteState(
              day,
              state?.rowVersion ?? 0,
              state?.sent ?? null,
              true,
            );
            throw error;
          }
          // Another version than this device thought (protocol 5.9): the
          // server's is read, and the last state is sent once more.
          await readOwnRoutes();
          state = routeStates.get(day);
          if (state?.sent === text) continue;
          try {
            await put();
          } catch (again) {
            if (!isSharingServerError(again, "not_authorized")) throw again;
            problem = `「${day}」の回る順番を、サーバーへ送れませんでした。`;
          }
        }
      }
      routeDelay = 0;
      setRoutes({ unsent, problem });
    },
    (error) => {
      setRoutes({ unsent: true });
      routeDelay = Math.min(
        RETRY_MAX_MS,
        routeDelay ? routeDelay * 2 : RETRY_FIRST_MS,
      );
      room.later(sendRoutes, room.retryWait(error, routeDelay));
    },
    () => {
      // Not sent now: the mark stays until the room is live again.
      const source = application.readEventMaps(eventName);
      if (!source) return;
      for (const day of sharedEventDays(source).days) {
        const route = buildSharedRoute(source, day);
        const state = routeStates.get(day);
        if (
          !route ||
          state?.sent === routeText(route) ||
          (!state?.rowVersion && !route.itemIds.length)
        )
          continue;
        if (!state?.unsent)
          keepRouteState(
            day,
            state?.rowVersion ?? 0,
            state?.sent ?? null,
            true,
          );
        setRoutes({ unsent: true });
      }
    },
  );
  sendRoutesSoon = settled(sendRoutes);

  // ── the routes of the members the user looks at ───────────────────────
  let wanted = new Set<string>();
  const watchers = new Map<string, () => void>();
  let connected = false;
  const setWatched = (
    change: (map: Map<string, readonly ReceivedRoute[] | null>) => void,
    delivered = false,
  ): void => {
    const next = new Map(routeView.watched);
    change(next);
    setRoutes({ watched: next });
    room.routesWatched?.(delivered);
  };
  const followRoutes = (): void => {
    for (const [memberUid, release] of [...watchers])
      if (!wanted.has(memberUid) || !connected) {
        release();
        watchers.delete(memberUid);
      }
    setWatched((map) => {
      for (const memberUid of [...map.keys()])
        if (!wanted.has(memberUid)) map.delete(memberUid);
      for (const memberUid of wanted)
        if (!map.has(memberUid)) map.set(memberUid, null);
    });
    if (!connected) return;
    for (const memberUid of wanted) {
      if (watchers.has(memberUid)) continue;
      watchers.set(
        memberUid,
        server.watchRoutes(roomId, memberUid, {
          next: (entries: RouteEntry[]) => {
            if (!wanted.has(memberUid)) return;
            setWatched(
              (map) =>
                map.set(
                  memberUid,
                  entries.flatMap((entry) =>
                    entry.route ? [entry.route] : [],
                  ),
                ),
              true,
            );
          },
          error: (error) => {
            watchers.delete(memberUid);
            room.listenerFailed(error);
          },
        }),
      );
    }
  };

  return {
    connect() {
      connected = true;
      const releases: Array<() => void> = [];
      if (!host)
        releases.push(
          server.watchMaps(roomId, {
            next: (entries) => {
              catalogs = entries;
              receive();
            },
            error: room.listenerFailed,
          }),
          server.watchLayout(roomId, {
            next: (value) => {
              layout = value;
              receive();
            },
            error: room.listenerFailed,
          }),
        );
      followRoutes();
      return () => {
        connected = false;
        for (const release of releases) release();
        for (const release of watchers.values()) release();
        watchers.clear();
      };
    },
    resume() {
      if (host) send();
      else receive();
      sendRoutes();
    },
    committed() {
      const source = application.readEventMaps(eventName);
      if (!source) return;
      const before = seen;
      const now = seenOf(source);
      seen = now;
      // Nothing was seen before: everything counts as changed, and what is
      // sent is decided by comparing with what the server holds.
      const mapsChanged =
        !before ||
        (before.maps !== now.maps &&
          !sameList(before.mapValues, now.mapValues));
      const hallsChanged =
        !before || before.hallDefinitions !== now.hallDefinitions;
      const settingsChanged = !before || before.consistency !== now.consistency;
      if (host) {
        if (
          mapsChanged ||
          hallsChanged ||
          settingsChanged ||
          before?.items !== now.items
        )
          sendSoon();
      } else if (before && (mapsChanged || hallsChanged) && !applying)
        // Changed on this device in another way than through the app's
        // entries: the host's maps and halls are put back.
        receiveSoon();
      if (settingsChanged || before?.executeModeItems !== now.executeModeItems)
        sendRoutesSoon();
    },
    watchRoutes(memberUids) {
      wanted = new Set(memberUids.filter((memberUid) => memberUid !== uid));
      followRoutes();
    },
    refresh() {
      denials = 0;
      sendDelay = 0;
      receiveDelay = 0;
      routeDelay = 0;
      // A body refused before is fetched and checked once more.
      for (const [mapId, record] of [...mapStates])
        if (record.state === "rejected") mapStates.delete(mapId);
      seedBlocked = false;
      if (host) {
        catalogs = null;
        layout = undefined;
        send();
      } else receive();
      sendRoutes();
    },
    maps: () => mapView,
    routes: () => routeView,
  };
}
