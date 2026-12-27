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
 *   A device of the host that finds the room changed by another device of
 *   the host since it was last in line with it, and holds something else,
 *   asks the user which of the two stays before it sends anything
 *   (`MAPS_SERVER_MARK_STATE_ID`; protocol 5.8).
 * - A member receives: it follows the catalogs and the settings, fetches the
 *   parts of a body it does not hold, has them checked and expanded, and
 *   brings maps, halls and settings into the event with one request.
 * - Everyone sends the own route of each day, gathered the same way, and
 *   follows the routes of the members the user chose to look at.
 * - A device that has never sent the route of a day first compares it with
 *   what the room holds of the same account (another device sent it): an
 *   empty execute list takes the room's route, and a list of its own that
 *   differs waits for the user's answer (SHR-DEV-005). The user can also ask
 *   for the room's routes at any time.
 *
 * Nothing here stops the sharing of the purchase records: a map that cannot
 * be used is left out and shown as a problem (SHR-MAP-004).
 */
import type {
  ExternalEventMapSource,
  ExternalMapLayoutChanges,
  ExternalMapLayoutPort,
} from "../../../app/ports/ExternalMapLayoutPort";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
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
import {
  decideRouteRestore,
  routeText,
  toRouteChange,
} from "../domain/routeRestore";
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
  type RouteDocument,
} from "../domain/sharedMap";
import {
  ROUTE_RESTORED_TEXT,
  type MapOverwriteChoice,
  type ReceivedRoute,
  type RoomMapShareView,
  type RoomRouteShareView,
  type RouteRestoreChoice,
  type RouteRestoreCount,
  type RouteRestoreOutcome,
  type SyncNotice,
} from "../domain/syncState";
import {
  MAPS_SEEDED_STATE_ID,
  MAPS_SERVER_MARK_STATE_ID,
  SHARING_RECORD_SCHEMA_VERSION,
  mapsSeededRecord,
  mapsServerMarkRecord,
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
  /**
   * Writes a route into the event. Without it the account's own route is
   * never brought back from the room, and every route is sent as before.
   */
  routes?: Pick<ExternalRoutePort, "applyRoutes">;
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
  /**
   * The days the room's settings name changed, or a day of this account's
   * routes was compared with the server for the first time: for what waits
   * for either (the handoffs of the room, protocol 5.11).
   */
  daysChanged?: () => void;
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
  /**
   * The user's "take the server's routes in": this account's routes on the
   * server are compared with the device's, day by day (protocol 5.9).
   */
  restoreRoutes(): Promise<RouteRestoreOutcome>;
  /**
   * The user's answer for one day whose route differs on both sides; the
   * other days stay as they are. Rejects when the server's route could not
   * be saved.
   */
  answerRouteRestore(dayKey: string, choice: RouteRestoreChoice): Promise<void>;
  /**
   * The user's answer to `RoomMapShareView.overwriteQuestion`. Returns at
   * once; the run that sends acts on it.
   */
  answerMapOverwrite(choice: MapOverwriteChoice): void;
  maps(): RoomMapShareView;
  routes(): RoomRouteShareView;
  /**
   * The days the room's per-day settings name (protocol 3.10), as the server
   * last told; null until it has.
   */
  sharedDays(): ReadonlySet<string> | null;
  /**
   * Whether this account's route of a day was compared with the server's on
   * this device (SHR-DEV-005). Until then nothing changes the day's execute
   * list from outside.
   */
  routeCompared(day: string): boolean;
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

/**
 * The versions of what a room holds of maps, halls and per-day settings, as
 * one text: every write of a catalog or of the settings changes it.
 */
const serverMark = (
  catalogs: readonly MapCatalogEntry[],
  layout: LayoutRead,
): string =>
  JSON.stringify([
    catalogs
      .map((entry) => `${entry.mapId}:${entry.catalog?.rowVersion ?? "?"}`)
      .sort(),
    layout === "unreadable" ? layout : (layout?.rowVersion ?? 0),
  ]);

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
  /**
   * `serverMark` of the room when this device was last in line with it
   * (`MAPS_SERVER_MARK_STATE_ID`); null: not known.
   */
  let knownMark: string | null = null;
  const loaded: Promise<void> = Promise.all([
    store.listMapStates(roomId),
    store.listRouteStates(roomId),
  ]).then(
    ([maps, routes]) => {
      for (const record of maps)
        if (record.mapId === MAPS_SEEDED_STATE_ID) seeded = seedStored = true;
        else if (record.mapId === MAPS_SERVER_MARK_STATE_ID)
          knownMark = record.contentHash;
        else mapStates.set(record.mapId, record);
      for (const record of routes) routeStates.set(record.dayKey, record);
      if (routes.length) room.daysChanged?.();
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
  const keepServerMark = (mark: string): void => {
    if (mark === knownMark) return;
    knownMark = mark;
    // Without the record the next start compares anew, and asks at most.
    void store
      .storeMapStates([mapsServerMarkRecord(roomId, mark)])
      .catch(() => {});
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
  /**
   * The days the room's per-day settings named when they were last read;
   * null until then. Kept while `layout` is being read again.
   */
  let knownDays: ReadonlySet<string> | null = null;
  let dayText = "";
  /** After every assignment of `layout`: tells when its days changed. */
  const noteDays = (): void => {
    if (!layout || layout === "unreadable") return;
    const days = Object.keys(layout.days).sort();
    const text = JSON.stringify(days);
    if (knownDays && text === dayText) return;
    dayText = text;
    knownDays = new Set(days);
    room.daysChanged?.();
  };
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
      next.overwriteQuestion === mapView.overwriteQuestion &&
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
  /**
   * Since the room was last live again, what it holds was compared with
   * `knownMark`: another device of the host may have written meanwhile.
   */
  let markChecked = false;
  /** The question is shown: nothing is sent until the user has answered. */
  let asking = false;
  /** The user's answer, until the run that acts on it has ended. */
  let overwriteAnswer: MapOverwriteChoice | null = null;
  /**
   * Whether sending `source` would change what the room holds: the same
   * comparisons as the run below makes, without a write.
   */
  const wouldWrite = async (
    source: ExternalEventMapSource,
    entries: readonly MapCatalogEntry[],
    settings: LayoutRead,
  ): Promise<boolean> => {
    const held = new Map<string, MapCatalog>();
    for (const entry of entries) {
      // A map this device does not have would leave the room.
      if (!entry.catalog || !ownValue(source.maps, entry.catalog.mapKey))
        return true;
      held.set(entry.catalog.mapKey, entry.catalog);
    }
    for (const mapKey of selectShareableMaps(source).mapKeys) {
      const map = ownValue(source.maps, mapKey);
      const halls = toSharedHalls(ownValue(source.hallDefinitions, mapKey));
      if (!map || !halls) continue;
      const current = held.get(mapKey);
      if (!current) {
        if (held.size >= MAP_LIMITS.mapsPerRoom) continue;
        return true;
      }
      try {
        if (current.contentHash !== (await digestOf(map))) return true;
      } catch (error) {
        if (!isMapCodecError(error)) throw error;
        continue;
      }
      if (!sameHalls(current.halls, halls)) return true;
    }
    return (
      settings !== "unreadable" &&
      (!settings ||
        canonicalJson(settings.days) !==
          canonicalJson(buildSharedLayout(source, new Set(held.keys())).days))
    );
  };
  const send = runner(
    async () => {
      /** What the room holds was read, and taken in, in this run. */
      let received = false;
      if (!seeded) {
        // This device took the room in: what the room holds comes first.
        // Sending now would remove the maps this device does not have.
        if (seedBlocked || !application.readEventMaps(eventName)) return;
        catalogs = await server.listMaps(roomId);
        layout = await server.getLayout(roomId);
        noteDays();
        if (!(await bringIn())) {
          seedBlocked = true;
          setMaps({
            unsent: true,
            problems: [...mapView.problems, MAPS_NOT_SEEDED_TEXT],
          });
          return;
        }
        seeded = true;
        received = true;
        // In line with the room as it was read: what is left to send is
        // this device's own, also when the writes below do not get through.
        keepServerMark(serverMark(catalogs, layout));
      }
      if (!seedStored) storeSeeded();
      if (asking) return;
      if (!markChecked && !received) {
        // Another device of the host may have written since this one was
        // last in line with the room (protocol 5.8): a device that holds
        // something else asks before it removes or replaces any of that.
        const before = application.readEventMaps(eventName);
        if (!before) return;
        const entries = await server.listMaps(roomId);
        const settings = await server.getLayout(roomId);
        catalogs = entries;
        layout = settings;
        noteDays();
        const answer = overwriteAnswer;
        if (answer === "server") {
          if (!(await bringIn())) {
            // Not all of it could be taken in: the question comes back,
            // with what `bringIn` told about the maps it left out.
            overwriteAnswer = null;
            asking = true;
            setMaps({ unsent: true, overwriteQuestion: true });
            return;
          }
          // As after the first receiving: the rest is this device's own.
          overwriteAnswer = null;
          keepServerMark(serverMark(entries, settings));
        } else if (
          answer !== "device" &&
          // Nothing in the room: nothing of another device to write over.
          (entries.length > 0 || settings) &&
          serverMark(entries, settings) !== knownMark &&
          (await wouldWrite(before, entries, settings))
        ) {
          asking = true;
          setMaps({ unsent: true, overwriteQuestion: true, settled: true });
          return;
        }
      }
      // The answer "device" stays until the writes got through: a connection
      // that breaks before that does not bring the question back.
      markChecked = true;
      const source = application.readEventMaps(eventName);
      if (!source) return;
      seen = seenOf(source);
      if (!catalogs) catalogs = await server.listMaps(roomId);
      if (layout === undefined) {
        layout = await server.getLayout(roomId);
        noteDays();
      }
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
        noteDays();
      }
      sendDelay = 0;
      denials = 0;
      sent = seenOf(source);
      // The room and this device are in line: what the room holds now is
      // what another device of the host would have to change to be asked about.
      keepServerMark(serverMark(catalogs, layout));
      overwriteAnswer = null;
      setMaps({
        working: false,
        unsent: false,
        problems,
        settled: true,
        overwriteQuestion: undefined,
      });
      sendRoutesSoon(0);
    },
    (error) => {
      // What the server holds is read again before the next try.
      catalogs = null;
      layout = undefined;
      noteDays();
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
    restoreDays: [],
  };
  const setRoutes = (patch: Partial<RoomRouteShareView>): void => {
    const next = { ...routeView, ...patch };
    if (
      next.unsent === routeView.unsent &&
      next.problem === routeView.problem &&
      next.watched === routeView.watched &&
      sameList(next.restoreDays, routeView.restoreDays) &&
      canonicalJson(next.restoreCounts ?? {}) ===
        canonicalJson(routeView.restoreCounts ?? {})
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
    // The day counts as compared from now on.
    if (!current) room.daysChanged?.();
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

  // ── the own route, brought back from the room (protocol 5.9) ──────────
  const routePort = dependencies.routes ?? null;
  /**
   * The days whose route differs between the server and this device, with
   * what the server holds: nothing of them is sent until the user answers.
   */
  const routeQuestions = new Map<string, RouteDocument>();
  const showQuestions = (): void => {
    const source = routeQuestions.size
      ? application.readEventMaps(eventName)
      : null;
    const restoreCounts: Record<string, RouteRestoreCount> = {};
    for (const [day, route] of routeQuestions) {
      // As the two were compared: the list as this device would send it.
      const local = source && buildSharedRoute(source, day);
      restoreCounts[day] = {
        server: route.itemIds.length,
        device:
          local?.itemIds.length ??
          (source && ownValue(source.executeModeItems, day))?.length ??
          0,
      };
    }
    setRoutes({
      restoreDays: [...routeQuestions.keys()].sort(),
      restoreCounts,
    });
  };
  /**
   * Whether the route of a day may be sent: the day was compared with the
   * server once, on this device. Until then another device of the account
   * may have sent a route that this device must not replace unasked.
   */
  const compared = (day: string): boolean => !routePort || routeStates.has(day);
  /**
   * This device has not sent the route of the day, and has taken none in:
   * the day is unknown to it, or was compared while the room held no route
   * of the account. Another device of the account may send one any time
   * (a spare device that was prepared the day before, SHR-DEV-005).
   */
  const neverSent = (day: string): boolean => {
    const state = routeStates.get(day);
    return !state || (state.rowVersion === 0 && state.sent === null);
  };
  /**
   * Since the room was last live again, the days were compared with the
   * server: those this device has never sent, and those it has sent (a
   * route the server no longer holds is sent again).
   */
  let routesChecked = false;
  /** The event holds the room's maps and settings: routes come after them. */
  const broughtIn = (): boolean => (host ? seeded : mapView.settled);
  /** The server's routes go into the event; then the versions are in line. */
  const takeIn = async (
    routes: readonly RouteDocument[],
    /** Only the days whose execute list is still empty: nobody was asked. */
    onlyEmpty: boolean,
  ): Promise<number> => {
    if (!routePort || !routes.length) return 0;
    let taken: RouteDocument[] = [];
    await routePort.applyRoutes(eventName, (current) => {
      taken = onlyEmpty
        ? routes.filter(
            (route) =>
              buildSharedRoute(current, route.dayKey)?.itemIds.length === 0,
          )
        : [...routes];
      return taken.length ? taken.map(toRouteChange) : null;
    });
    for (const route of taken) {
      routeQuestions.delete(route.dayKey);
      // What the event holds now is compared with this at the next send: a
      // route that lost items here goes back as the next version.
      keepRouteState(route.dayKey, route.rowVersion, routeText(route), false);
    }
    if (taken.length) room.notify(ROUTE_RESTORED_TEXT, "info");
    return taken.length;
  };
  /**
   * Compares this account's routes on the server with the device's. `asked`:
   * the user asked for it; otherwise only days this device never sent are
   * looked at.
   */
  const compareRoutes = async (
    asked: boolean,
  ): Promise<RouteRestoreOutcome> => {
    const entries = await server.listRoutes(roomId, uid);
    const source = application.readEventMaps(eventName);
    if (!source) return "unavailable";
    const held = new Map<string, RouteDocument>();
    for (const entry of entries)
      if (entry.route) held.set(entry.route.dayKey, entry.route);
    const restore: RouteDocument[] = [];
    let usable = false;
    for (const day of sharedEventDays(source).days) {
      const route = held.get(day);
      const state = routeStates.get(day);
      if (!route) {
        // Nothing to bring back: from now on the day is sent as usual. A
        // day this device sent before is no longer on the server (the host
        // took the member out, which deletes the member's routes, and the
        // member joined again): the record of what was sent is dropped, so
        // that the route is sent again as the first version.
        if (!state || state.rowVersion !== 0)
          keepRouteState(day, 0, null, false);
        routeQuestions.delete(day);
        continue;
      }
      const step = decideRouteRestore({
        local: buildSharedRoute(source, day),
        server: route,
        neverSent: neverSent(day),
        asked,
      });
      if (step === "skip") continue;
      if (route.itemIds.length) usable = true;
      if (step === "restore") restore.push(route);
      else if (step === "ask") routeQuestions.set(day, route);
      else {
        routeQuestions.delete(day);
        keepRouteState(day, route.rowVersion, routeText(route), false);
      }
    }
    const taken = await takeIn(restore, !asked);
    showQuestions();
    return routeQuestions.size
      ? "asked"
      : taken
        ? "restored"
        : usable
          ? "same"
          : "none";
  };
  /** Those who wait for the answer to "take the server's routes in". */
  let restoreRequests: Array<(outcome: RouteRestoreOutcome) => void> = [];
  const answerRequests = (outcome: RouteRestoreOutcome): void => {
    const waiting = restoreRequests;
    restoreRequests = [];
    for (const answer of waiting) answer(outcome);
  };

  let routeDelay = 0;
  const sendRoutes = runner(
    async () => {
      let source = application.readEventMaps(eventName);
      // The days the host's settings name; a route of another day is refused.
      if (!source || !layout || layout === "unreadable") {
        answerRequests("unavailable");
        return;
      }
      const named = layout.days;
      if (routePort && broughtIn()) {
        // Before anything is sent: what another device of the account sent
        // is not replaced by a device that has never seen it.
        // The server is looked at once each time the room is live again: a
        // day this device has never sent may have been sent since, and a
        // day it has sent may be gone from the server (the member was taken
        // out of the room and joined again).
        const days = sharedEventDays(source).days;
        if (restoreRequests.length) answerRequests(await compareRoutes(true));
        else if (
          days.length &&
          (!routesChecked || days.some((day) => !compared(day)))
        )
          await compareRoutes(false);
        routesChecked = true;
        source = application.readEventMaps(eventName);
        if (!source) return;
        // The question tells how many items this device holds of each day.
        if (routeQuestions.size) showQuestions();
      } else answerRequests("unavailable");
      let unsent = false;
      let problem: string | null = null;
      for (const day of sharedEventDays(source).days) {
        // Waits for the user's answer; the status shows the question.
        if (routeQuestions.has(day)) continue;
        const route = buildSharedRoute(source, day);
        if (!compared(day) || (routePort && !routesChecked && neverSent(day))) {
          // Not compared with the server yet (at all, or since the room is
          // live again for a day this device has never sent): sent after
          // the room's maps and settings are in the event.
          if (!route || route.itemIds.length) unsent = true;
          continue;
        }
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
      answerRequests("unavailable");
      setRoutes({ unsent: true });
      routeDelay = Math.min(
        RETRY_MAX_MS,
        routeDelay ? routeDelay * 2 : RETRY_FIRST_MS,
      );
      room.later(sendRoutes, room.retryWait(error, routeDelay));
    },
    () => {
      answerRequests("unavailable");
      // Not sent now: the mark stays until the room is live again.
      const source = application.readEventMaps(eventName);
      if (!source) return;
      for (const day of sharedEventDays(source).days) {
        if (routeQuestions.has(day)) continue;
        const route = buildSharedRoute(source, day);
        const state = routeStates.get(day);
        if (
          !route ||
          state?.sent === routeText(route) ||
          (!state?.rowVersion && !route.itemIds.length)
        )
          continue;
        // A day that was never compared with the server gets no record
        // here: the record is what says that it was compared.
        if (!state?.unsent && compared(day))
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
              noteDays();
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
      // Live again: another device of the host may have written meanwhile.
      markChecked = false;
      // And another device of the account may have sent a route.
      routesChecked = false;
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
        noteDays();
        // The question is worked out anew from what the server holds now.
        markChecked = false;
        asking = false;
        overwriteAnswer = null;
        send();
      } else receive();
      sendRoutes();
    },
    restoreRoutes() {
      if (!routePort || !room.live()) return Promise.resolve("unavailable");
      // Through the run that sends the routes: nothing is sent between the
      // comparison and what follows from it.
      return new Promise<RouteRestoreOutcome>((resolve) => {
        restoreRequests.push(resolve);
        sendRoutes();
      });
    },
    async answerRouteRestore(dayKey, choice) {
      await loaded;
      const route = routeQuestions.get(dayKey);
      if (!route) return;
      if (choice === "server") await takeIn([route], false);
      // The server's version is known now: the device's route goes out as
      // the next one.
      else keepRouteState(dayKey, route.rowVersion, routeText(route), false);
      // The other days stay asked about: nothing of them changes.
      routeQuestions.delete(dayKey);
      showQuestions();
      sendRoutesSoon(0);
    },
    answerMapOverwrite(choice) {
      if (!host || !asking) return;
      overwriteAnswer = choice;
      asking = false;
      markChecked = false;
      setMaps({ overwriteQuestion: undefined });
      send();
    },
    maps: () => mapView,
    routes: () => routeView,
    sharedDays: () => knownDays,
    routeCompared: (day) => compared(day),
  };
}
