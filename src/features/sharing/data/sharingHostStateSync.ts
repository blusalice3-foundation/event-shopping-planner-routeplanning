/**
 * Keeps the room's document of the event's sheet in line with this device,
 * on the devices of the host (protocol 3.12, 5.10; SHR-DEV-004). The sheet's
 * address, its sheet name and the time of the last import let another
 * device of the host go on updating the items from the sheet.
 *
 * The server is asked once after the room is followed, and again only when
 * the event's own values changed. Nothing is shown to the user: the document
 * is a copy for a later device, and sharing works without it.
 */
import type { ExternalEventSheetSourcePort } from "../../../app/ports/ExternalEventSheetSourcePort";
import {
  decideHostState,
  hostStateText,
  type HostStateMark,
} from "../domain/hostState";
import { isSharingServerError } from "../domain/serverErrors";
import type { SharingRuntime } from "../types";
import type { SharingServerApi } from "./sharingServerApi";

const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 60_000;
/** Refusals in a row after which nothing is tried until something changes. */
const DENIAL_LIMIT = 3;

export type HostStateStore = Pick<
  SharingRuntime,
  "readHostStateMark" | "storeHostStateMark"
>;

export interface HostStateDependencies {
  application: ExternalEventSheetSourcePort;
  store: HostStateStore;
}

/** What the sync session lends to the host's document of one room. */
export interface HostStateRoom {
  roomId: string;
  eventName: string;
  server: SharingServerApi;
  /** The room is followed and the server can be reached. */
  live: () => boolean;
  /** Runs `work` after `ms` unless the room has ended by then. */
  later: (work: () => void, ms: number) => void;
  /** How long to wait before a failed exchange is tried again. */
  retryWait: (error: unknown, backoff: number) => number;
}

export interface HostStateSession {
  /** The room is live (again): whatever waited is done now. */
  resume(): void;
  /** The application saved a change. Returns at once. */
  committed(): void;
}

export function createHostStateSession(
  room: HostStateRoom,
  dependencies: HostStateDependencies,
): HostStateSession {
  const { application, store } = dependencies;
  const { roomId, eventName, server } = room;

  /** What this device recorded; undefined until it has been read. */
  let mark: HostStateMark | null | undefined;
  /** The event's values the server was last compared with, as a text. */
  let settled: string | null = null;
  /** The values the exchange in progress is about. */
  let attempted: string | null = null;
  /** The server refused them: tried again when the room is live again. */
  let refused = false;
  let running = false;
  let again = false;
  let delay = 0;
  let denials = 0;

  const keep = (next: HostStateMark): void => {
    mark = next;
    // Without the record the next start asks the server first, as now.
    void store.storeHostStateMark(roomId, next).catch(() => {});
  };

  const work = async (): Promise<void> => {
    if (mark === undefined)
      mark = await store.readHostStateMark(roomId).catch(() => null);
    const local = application.readEventSheetSource(eventName);
    if (!local) return;
    const text = hostStateText(local);
    if (settled === text) return;
    attempted = text;
    const read = await server.getHostState(roomId);
    // A shape of a later version: neither replaced nor brought in.
    if (read === "unreadable") {
      settled = text;
      return;
    }
    const step = decideHostState({ local, mark, server: read });
    if (step.kind === "send") {
      await server.putHostState(roomId, step.fields, step.rowVersion);
      keep({ rowVersion: step.rowVersion, sent: text });
      settled = text;
    } else if (step.kind === "receive") {
      const { fields } = step;
      await application.applyEventSheetSource(eventName, () => fields);
      keep(step.mark);
      settled = step.mark.sent;
    } else {
      if (step.kind === "agree") keep(step.mark);
      settled = text;
    }
    delay = 0;
    denials = 0;
  };

  const run = (): void => {
    if (running) {
      again = true;
      return;
    }
    if (!room.live()) return;
    running = true;
    void work()
      .then(
        () => {},
        (error: unknown) => {
          if (isSharingServerError(error, "not_authorized")) {
            // Another device of the host wrote first, or the room no longer
            // takes writes: the server is read again, a few times at most.
            denials += 1;
            if (denials < DENIAL_LIMIT) again = true;
            else {
              // Left alone until the values change or the room comes back.
              refused = true;
              settled = attempted;
            }
            return;
          }
          delay = Math.min(RETRY_MAX_MS, delay ? delay * 2 : RETRY_FIRST_MS);
          room.later(run, room.retryWait(error, delay));
        },
      )
      .then(() => {
        running = false;
        if (again) {
          again = false;
          run();
        }
      });
  };

  return {
    resume() {
      if (refused) {
        refused = false;
        settled = null;
        denials = 0;
      }
      run();
    },
    committed() {
      const local = application.readEventSheetSource(eventName);
      if (!local || hostStateText(local) === settled) return;
      refused = false;
      denials = 0;
      run();
    },
  };
}
