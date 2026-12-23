/**
 * Whether the member who is marked as paused was asked on this tab whether
 * the mark comes off (SHR-TAKE-005): once for each mark. A mark that is set
 * again has another time, and is asked about once more. Kept for the tab
 * (the session storage), and in memory where that cannot be used.
 */
import type { PauseDocument } from "../domain/pauses";

const STORAGE_KEY = "esp-sharing-pause-back-asked";
/** No tab has more marks to remember than this. */
const LIMIT = 40;

let memory: Record<string, number> | null = null;

const read = (): Record<string, number> => {
  if (memory) return memory;
  let stored: Record<string, number> = {};
  try {
    const parsed: unknown = JSON.parse(
      window.sessionStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
      stored = Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          (entry): entry is [string, number] => typeof entry[1] === "number",
        ),
      );
  } catch {
    // Without the storage the answer holds until the tab is loaded again.
  }
  memory = stored;
  return stored;
};

const keyOf = (roomId: string, pause: PauseDocument): string =>
  JSON.stringify([roomId, pause.memberUid, pause.dayKey]);

/** The time of a mark; a mark this device has just written has none yet. */
const timeOf = (pause: PauseDocument): number => pause.createdAt ?? 0;

export function pauseBackAsked(roomId: string, pause: PauseDocument): boolean {
  return read()[keyOf(roomId, pause)] === timeOf(pause);
}

export function rememberPauseBackAsked(
  roomId: string,
  pause: PauseDocument,
): void {
  const entries = Object.entries({
    ...read(),
    [keyOf(roomId, pause)]: timeOf(pause),
  }).slice(-LIMIT);
  memory = Object.fromEntries(entries);
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // Kept in memory only.
  }
}

/** For the tests: nothing was asked. */
export function forgetPauseBackAsked(): void {
  memory = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to remove.
  }
}
