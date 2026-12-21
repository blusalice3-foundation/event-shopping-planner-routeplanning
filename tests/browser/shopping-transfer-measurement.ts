import { readBrowserEventLists } from "./shopping-transfer-persisted-store";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { writeEvidenceFiles } from "./evidence-file-writes";
import {
  expect,
  type CDPSession,
  type Page,
  type TestInfo,
  type Worker as BrowserWorker,
} from "@playwright/test";
import { performanceMeasurementSampleCount } from "./shopping-performance-evidence";
import { FrameObservationError } from "./shopping-transfer-frame-observation";
import { transferPerformanceItemCount } from "./performance-item-counts";
export {
  FrameObservationError,
  appendBaselineFrameObservation,
  canRecordBaselineFrameObservation,
} from "./shopping-transfer-frame-observation";
export type {
  BaselineFrameObservation,
  FrameObservationEvidence,
} from "./shopping-transfer-frame-observation";

export type TransferCondition = {
  count: number;
  input: "native" | "touch";
  grouped: boolean;
  load: "light" | "practical";
  direction: "candidate-to-execute" | "execute-to-candidate";
};
export type TransferSample = {
  measurementId: string;
  targetId: string;
  durationMs: number;
  matched: boolean;
  [key: string]: unknown;
};
export type TransferMeasurementOptions = {
  sourceId?: string;
  anchorId?: string;
  measurementId?: string;
  sourceColumn?: "execute" | "candidate";
  sameColumn?: boolean;
  expectedTransferredIds?: readonly string[];
  requiredDestinationIds?: readonly string[];
  destinationCardExemptions?: readonly {
    itemId: string;
    reason: "offscreen-merge-target";
    targetId: string;
  }[];
  expectedDestinationDisplayIds?: readonly string[];
  anchorPosition?: "before" | "after" | "any";
  gestureTargetSelector?: string;
  guideKind?: "insert" | "merge" | "either";
  pendingInput?: boolean;
  nextInputId?: string;
  nextInputTarget?: "anchor" | "topmost-visible-unmoved-destination";
  gesture?: () => Promise<Record<string, unknown> | void>;
  recaptureAfterGesture?: boolean;
  scenarioEvidence?: Record<string, unknown>;
};
type Rect = { x: number; y: number; width: number; height: number };
export type FrameRect = Rect & {
  itemId: string;
  role: "source-gap" | "source-origin" | "destination-card";
};
type InputHit = {
  itemId: string | null;
  column: string | null;
  tagName: string | null;
  type: string | null;
  exactInput: boolean;
};
type InputPreparation = {
  targetId: string;
  point: { x: number; y: number };
  rect: Rect;
  checked: boolean;
  viewport: { width: number; height: number };
  actualHit: InputHit;
  hitTestMatched: boolean;
};
type ClickObservation = {
  durationMs: number;
  eventEpoch: number;
  targetId: string;
  matched: boolean;
  trusted: boolean;
  queueDelayMs: number;
  inputPoint: { x: number; y: number };
  actualHit: InputHit;
};
type Probe = {
  id: string;
  anchor: string;
  nextInputId: string;
  source: string;
  destination: string;
  startMs: number;
  startEpoch: number;
  markerDelayMs: number;
  probeCpuMs: number;
  probeChecks: number;
  domMs: number | null;
  responseMs: number | null;
  matched: boolean;
  trusted: boolean;
  mountedTransferredIds: string[];
  pending?: ClickObservation;
  applied?: ClickObservation;
  clicks: number;
  failure?: string;
  timeout?: number;
  stop?: () => void;
};
type Commit = {
  at: number;
  stores: string[];
  operationId?: string;
  writes: Array<{ store: string; method: string }>;
};
type TraceEvent = {
  name: string;
  cat?: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  args?: {
    snapshot?: string;
    data?: { clip?: number[]; nodeId?: number };
    [key: string]: unknown;
  };
};
declare global {
  interface Window {
    __shoppingTransferProbe?: Probe;
    __shoppingTransferRpc?: Array<{
      direction: string;
      at: number;
      method?: string;
      operationId?: string;
      bytes?: number;
      payload?: unknown;
    }>;
  }
}
export const transferEventName = "列間移動の描画性能";
const day = "1日目";
// The measured transfer list has 100 items (AGENTS.md, 2026-12-21).
export { transferPerformanceItemCount };
export const transferConditions: TransferCondition[] = [];
for (const load of ["light", "practical"] as const)
  for (const count of [transferPerformanceItemCount])
    for (const input of ["native", "touch"] as const)
      for (const grouped of [false, true])
        for (const direction of [
          "candidate-to-execute",
          "execute-to-candidate",
        ] as const)
          transferConditions.push({ count, input, grouped, load, direction });
export const transferRow = (page: Page, id: string) =>
  page.locator(
    `[data-item-id="${id}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
  );
const sha256 = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const practicalMapSide = 200;
const practicalMapItemCoords = (i: number) => ({
  row: 2 + Math.floor(i / 99) * 2,
  col: 2 + (i % 99) * 2,
});
// The practical fixture hands the app a 200 x 200 map (40,000 cells). The app
// stores only the cells that hold a number or a colour: every third cell is
// coloured (13,334), and the numbered cells that are not coloured come on top.
// That makes 13,401 for 100 items and 13,668 for 500 items.
const practicalStoredMapCellCount = (count: number) => {
  const numbered = new Set(
    Array.from({ length: count }, (_, i) => {
      const { row, col } = practicalMapItemCoords(i);
      return (row - 1) * practicalMapSide + (col - 1);
    }),
  );
  let stored = 0;
  for (let i = 0; i < practicalMapSide * practicalMapSide; i += 1)
    if (numbered.has(i) || i % 3 === 0) stored += 1;
  return stored;
};
export function createTransferFixture(condition: TransferCondition) {
  const half = Math.floor(condition.count / 2);
  const makeItem = (id: string, number: number) => ({
    id,
    eventDate: day,
    circle: id,
    title: `ユーザー登録 ${id}`,
    block: "A",
    number: String(number),
    price: 500,
    quantity: 1,
    purchaseStatus: "None",
    remarks: "エラーが発生しました",
    priorityLevel: "none",
  });
  const execute = Array.from({ length: half }, (_, i) =>
    makeItem(`e${i}`, half - i),
  );
  const candidate = Array.from({ length: condition.count - half }, (_, i) =>
    makeItem(`c${i}`, half + i + 1),
  );
  const items = [...execute, ...candidate];
  const histories =
    condition.load === "practical"
      ? Object.fromEntries(
          Array.from({ length: 10 }, (_, e) => [
            `過去イベント${e}`,
            Array.from({ length: 1000 }, (_, i) =>
              makeItem(`past-${e}-${i}`, i + 1),
            ),
          ]),
        )
      : {};
  const coords = practicalMapItemCoords;
  const numbered = new Map(
    items.map((item, i) => {
      const point = coords(i);
      return [`${point.row}-${point.col}`, Number(item.number)];
    }),
  );
  const maps =
    condition.load === "practical"
      ? {
          [transferEventName]: {
            [`${day}マップ`]: {
              maxRow: 200,
              maxCol: 200,
              mergedCells: [],
              cells: Array.from({ length: 40000 }, (_, i) => {
                const row = Math.floor(i / 200) + 1,
                  col = (i % 200) + 1;
                return {
                  row,
                  col,
                  value: numbered.get(`${row}-${col}`) ?? null,
                  backgroundColor: numbered.has(`${row}-${col}`)
                    ? null
                    : i % 3 === 0
                      ? "#fef3c7"
                      : null,
                  borders: { top: null, right: null, bottom: null, left: null },
                };
              }),
              blocks: [
                {
                  name: "A",
                  startRow: 1,
                  startCol: 1,
                  endRow: 200,
                  endCol: 200,
                  numberCells: items.map((item, i) => ({
                    ...coords(i),
                    value: Number(item.number),
                  })),
                },
              ],
            },
          },
        }
      : {};
  return {
    kind: "event-shopping-planner-backup",
    version: 1,
    exportedAt: "2026-10-21T00:00:00.000Z",
    eventSettings: { blockDetectionSettings: {} },
    data: {
      eventLists: { [transferEventName]: items, ...histories },
      eventMetadata: {},
      executeModeItems: {
        [transferEventName]: { [day]: execute.map((item) => item.id) },
      },
      dayModes: { [transferEventName]: { [day]: "edit" } },
      mapData: maps,
      mapRotationSettings: {},
      mapViewportSettings: {},
      routeSettings: {},
      hallDefinitions: {},
      hallRouteSettings: {},
    },
  };
}
const rpcProbePages = new WeakSet<Page>();
export async function restoreTransferFixture(
  page: Page,
  condition: TransferCondition,
  frame: boolean,
  customBackup?: ReturnType<typeof createTransferFixture>,
) {
  if (frame && !rpcProbePages.has(page)) {
    rpcProbePages.add(page);
    await page.addInitScript(() => {
      const entries: NonNullable<Window["__shoppingTransferRpc"]> = [];
      window.__shoppingTransferRpc = entries;
      const observed = new WeakSet<Worker>();
      const original = globalThis.Worker.prototype.postMessage;
      globalThis.Worker.prototype.postMessage = function (
        ...args: [unknown, (StructuredSerializeOptions | Transferable[])?]
      ) {
        const message = args[0] as { method?: string; args?: unknown[] };
        if (!observed.has(this as unknown as Worker)) {
          observed.add(this as unknown as Worker);
          this.addEventListener("message", (event) =>
            entries.push({
              direction: "receive",
              at: performance.timeOrigin + performance.now(),
              payload: event.data,
            }),
          );
        }
        entries.push({
          direction: "send",
          at: performance.timeOrigin + performance.now(),
          method: message?.method,
          operationId:
            typeof message?.args?.[1] === "string"
              ? message.args[1]
              : undefined,
          payload: message,
        });
        return Reflect.apply(original, this, args);
      };
    });
  }
  await page.goto("/");
  const backup = customBackup ?? createTransferFixture(condition);
  const fixtureHash = sha256(JSON.stringify(backup));
  for (const [name, items] of Object.entries(backup.data.eventLists)) {
    const one = {
      ...backup,
      data: {
        ...backup.data,
        eventLists: { [name]: items },
        mapData: name === transferEventName ? backup.data.mapData : {},
        executeModeItems:
          name === transferEventName ? backup.data.executeModeItems : {},
        dayModes: name === transferEventName ? backup.data.dayModes : {},
      },
    };
    await page
      .locator('input[aria-label="バックアップファイルを選択"]')
      .setInputFiles({
        name: `transfer-${name}.json`,
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(one), "utf8"),
      });
    const dialog = page.getByRole("dialog", {
      name: "バックアップからイベントを復元",
    });
    await dialog.getByLabel("復元するイベント").selectOption(name);
    await dialog.getByRole("radio", { name: /同名で置換/ }).check();
    await dialog.getByRole("button", { name: "置換して復元" }).click();
    await expect(dialog).toBeHidden({ timeout: 60000 });
  }
  if (condition.load === "practical") {
    await page
      .getByRole("button", { name: "メインメニュー", exact: true })
      .click();
    await page
      .getByRole("button", { name: "イベント一覧画面へ", exact: true })
      .click();
    await page.getByText(transferEventName, { exact: true }).click();
  }
  await expect(
    page.getByRole("heading", { name: transferEventName, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTitle("表示項目の設定", { exact: true }).click();
  await page.getByLabel("画面の表示倍率").selectOption("100");
  await page
    .locator("div.fixed.inset-0.z-40")
    .first()
    .click({ position: { x: 2, y: 100 } });
  const group = page
    .getByRole("button", { name: "スペース別", exact: true })
    .first();
  if (
    (await group.getAttribute("class"))?.includes("bg-blue-600") !==
    condition.grouped
  )
    await group.click();
  await expect(transferRow(page, "e0")).toBeVisible();
  await expect(transferRow(page, "c0")).toBeVisible();
  const all = await readBrowserEventLists(page);
  const mapCells = await page.evaluate(
    async ({ eventName, day }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("EventShoppingPlannerDB");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<number>((resolve, reject) => {
          const tx = db.transaction("mapData", "readonly");
          const map = tx
            .objectStore("mapData")
            .get(`mapData:${JSON.stringify([eventName, `${day}マップ`])}`);
          tx.oncomplete = () => resolve(map.result?.cells?.length ?? 0);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { eventName: transferEventName, day },
  );
  const size = {
    count: all[transferEventName].length,
    historicalItems: Object.entries(all)
      .filter(([name]) => name.startsWith("過去イベント"))
      .reduce((sum, [, items]) => sum + items.length, 0),
    mapCells,
  };
  expect(size).toEqual({
    count: condition.count,
    historicalItems: condition.load === "practical" ? 10000 : 0,
    mapCells:
      condition.load === "practical"
        ? practicalStoredMapCellCount(condition.count)
        : 0,
  });
  return {
    fixtureHash,
    size,
    inputMapCells: condition.load === "practical" ? 40000 : 0,
    mapVisible: false,
  };
}
export async function installCommitProbe(page: Page) {
  const worker = page
    .workers()
    .find((entry) => entry.url().includes("persistence.worker"));
  expect(worker).toBeDefined();
  await worker!.evaluate(() => {
    const state = globalThis as unknown as {
      __transferCommits: Commit[];
      __transferCurrentOperation?: string;
      __shoppingWorkerDiagnosticProbe?: unknown;
      __transferCommitProbe?: {
        marker: symbol;
        identity: object;
        transaction: typeof IDBDatabase.prototype.transaction;
      };
    };
    const installed = state.__transferCommitProbe;
    if (installed) {
      // Transparent outer diagnostic Proxies forward this private marker.
      // Reinstallation resets records without adding another dispatch/tx wrapper.
      if (
        typeof globalThis.onmessage !== "function" ||
        Reflect.get(globalThis.onmessage, installed.marker) !==
          installed.identity ||
        IDBDatabase.prototype.transaction !== installed.transaction
      )
        throw new Error("Transfer commit probe hooks were replaced");
      state.__transferCommits = [];
      state.__transferCurrentOperation = undefined;
      return;
    }
    if (state.__shoppingWorkerDiagnosticProbe)
      throw new Error(
        "Install the transfer commit probe before the Worker diagnostic dispatcher",
      );
    const originalHandler = globalThis.onmessage;
    if (typeof originalHandler !== "function")
      throw new Error("The existing Worker onmessage handler is not callable");
    const marker = Symbol("transfer-commit-probe");
    const identity = {};
    const handler = new Proxy(originalHandler, {
      apply(target, receiver, args) {
        try {
          const event = args[0] as
            | MessageEvent<{ method?: string; args?: unknown[] }>
            | undefined;
          const data = event?.data;
          const method = data?.method;
          state.__transferCurrentOperation =
            (method === "shopping" ||
              method === "commitDay" ||
              method === "day") &&
            typeof data?.args?.[1] === "string"
              ? data.args[1]
              : undefined;
        } catch {
          state.__transferCurrentOperation = undefined;
        }
        // Same call stack, before the original handler can queue cached-first work.
        // Preserve the original receiver, arguments, return and thrown error.
        return Reflect.apply(target, receiver, args);
      },
      get(target, key, receiver) {
        if (key === marker) return identity;
        return Reflect.get(target, key, receiver);
      },
    });
    const original = IDBDatabase.prototype.transaction;
    const transaction: typeof original = function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase["transaction"]>
    ) {
      const tx = original.apply(this, args);
      if (tx.mode === "readwrite") {
        const commit: Commit = {
          at: 0,
          stores: Array.from(tx.objectStoreNames),
          operationId: state.__transferCurrentOperation,
          writes: [],
        };
        const store = tx.objectStore.bind(tx);
        tx.objectStore = function (name: string) {
          const value = store(name);
          for (const method of ["put", "add", "delete", "clear"] as const) {
            const write = value[method].bind(value) as (
              ...args: unknown[]
            ) => IDBRequest;
            Object.defineProperty(value, method, {
              configurable: true,
              value: (...values: unknown[]) => {
                commit.writes.push({ store: name, method });
                return write(...values);
              },
            });
          }
          return value;
        };
        tx.addEventListener("complete", () => {
          commit.at = performance.timeOrigin + performance.now();
          state.__transferCommits.push(commit);
        });
      }
      return tx;
    };
    state.__transferCommits = [];
    state.__transferCurrentOperation = undefined;
    try {
      globalThis.onmessage = handler;
      if (globalThis.onmessage !== handler)
        throw new Error(
          "Transfer commit dispatch Proxy assignment did not persist",
        );
      IDBDatabase.prototype.transaction = transaction;
      if (IDBDatabase.prototype.transaction !== transaction)
        throw new Error(
          "Transfer commit transaction wrapper assignment did not persist",
        );
      state.__transferCommitProbe = { marker, identity, transaction };
    } catch (error) {
      if (globalThis.onmessage === handler)
        globalThis.onmessage = originalHandler;
      if (IDBDatabase.prototype.transaction === transaction)
        IDBDatabase.prototype.transaction = original;
      throw error;
    }
  });
  return worker!;
}

export async function waitForTransferIdle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}
export async function armTransferResponseProbe(
  page: Page,
  id: string,
  anchor: string,
  destination: string,
  input: "native" | "touch",
  measurementId: string,
  options: Pick<
    TransferMeasurementOptions,
    | "sourceColumn"
    | "sameColumn"
    | "expectedTransferredIds"
    | "requiredDestinationIds"
    | "expectedDestinationDisplayIds"
    | "anchorPosition"
    | "pendingInput"
    | "nextInputId"
  > = {},
) {
  return page.evaluate(
    ({ id, anchor, destination, input, measurementId, options }) => {
      window.__shoppingTransferProbe?.stop?.();
      const source =
        options.sourceColumn ??
        (destination === "execute" ? "candidate" : "execute");
      const state: Probe = {
        id,
        anchor,
        nextInputId: options.nextInputId ?? anchor,
        source,
        destination,
        startMs: 0,
        startEpoch: 0,
        markerDelayMs: 0,
        probeCpuMs: 0,
        probeChecks: 0,
        domMs: null,
        responseMs: null,
        matched: false,
        trusted: false,
        mountedTransferredIds: [],
        clicks: 0,
      };
      window.__shoppingTransferProbe = state;
      const roots = [source, destination].map(
        (column) =>
          document.querySelector(`[data-shopping-drag-column="${column}"]`)!,
      );
      const rootByColumn = new Map([
        [source, roots[0]],
        [destination, roots[1]],
      ]);
      const row = (column: string, item: string) =>
        rootByColumn
          .get(column)!
          .querySelector<HTMLElement>(
            `[data-item-id="${item}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
          );
      const removed = options.expectedTransferredIds ?? [id];
      const required = options.requiredDestinationIds ?? removed;
      const moved = new Set(removed);
      const expectedTransferredOrder =
        options.expectedDestinationDisplayIds?.filter((item) =>
          moved.has(item),
        );
      const correct = () => {
        const began = performance.now();
        state.probeChecks++;
        try {
          const target = row(destination, id),
            anchorRow = row(destination, anchor);
          if (!target || !anchorRow) return false;
          if (!options.sameColumn && removed.some((item) => row(source, item)))
            return false;
          const position = options.anchorPosition ?? "after";
          if (
            position !== "any" &&
            !(
              anchorRow.compareDocumentPosition(target) &
              (position === "after"
                ? Node.DOCUMENT_POSITION_FOLLOWING
                : Node.DOCUMENT_POSITION_PRECEDING)
            )
          )
            return false;
          // Freeze the required identities before input. Missing offscreen cards are
          // allowed only by the scenario's explicit pre-input visibility exemption.
          // This hot path uses targeted selectors and DOM order, never layout reads.
          const mounted = new Map(
            removed.flatMap((item) => {
              const element = row(destination, item);
              return element ? [[item, element] as const] : [];
            }),
          );
          if (
            required.some((item) => !mounted.has(item)) ||
            [...mounted.values()].some(
              (element) => !element.querySelector('input[type="checkbox"]'),
            )
          )
            return false;
          const expectedOrder = expectedTransferredOrder;
          const orderedIds = expectedOrder
            ? expectedOrder.filter((item) => mounted.has(item))
            : [...mounted.keys()];
          if (
            expectedOrder &&
            orderedIds.some(
              (item, index) =>
                index > 0 &&
                !(
                  mounted
                    .get(orderedIds[index - 1])!
                    .compareDocumentPosition(mounted.get(item)!) &
                  Node.DOCUMENT_POSITION_FOLLOWING
                ),
            )
          )
            return false;
          state.mountedTransferredIds = orderedIds;
          return true;
        } finally {
          state.probeCpuMs += performance.now() - began;
        }
      };
      const observer = new MutationObserver(() => {
        if (!state.startEpoch || state.domMs !== null || !correct()) return;
        state.domMs = performance.now() - state.startMs;
        performance.mark(`${measurementId}:dom`);
        requestAnimationFrame(() =>
          setTimeout(() => {
            state.matched = correct();
            state.responseMs = performance.now() - state.startMs;
            observer.disconnect();
          }, 0),
        );
      });
      const began = (event: Event) => {
        if (state.startEpoch) return;
        state.startMs = event.timeStamp;
        state.startEpoch = performance.timeOrigin + event.timeStamp;
        state.trusted = event.isTrusted;
        state.markerDelayMs = performance.now() - state.startMs;
        performance.mark(`${measurementId}:input`);
        for (const root of roots)
          observer.observe(root, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["class", "style", "data-item-id"],
          });
        if (correct()) {
          state.domMs = performance.now() - state.startMs;
          performance.mark(`${measurementId}:dom`);
          requestAnimationFrame(() =>
            setTimeout(() => {
              state.matched = correct();
              state.responseMs = performance.now() - state.startMs;
              observer.disconnect();
            }, 0),
          );
        }
      };
      const click = (event: MouseEvent) => {
        const target = event.target as HTMLElement;
        if (!target.matches('input[type="checkbox"]')) return;
        const targetId =
          target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ?? "";
        const inputPoint = { x: event.clientX, y: event.clientY };
        const actualHit = {
          itemId: targetId || null,
          column:
            target.closest<HTMLElement>("[data-shopping-drag-column]")?.dataset
              .shoppingDragColumn ?? null,
          tagName: target.tagName,
          type: (target as HTMLInputElement).type,
          exactInput: target.matches("input[type=checkbox]"),
        };
        const expected = state.clicks++ === 0;
        const field =
          options.pendingInput === false
            ? "applied"
            : expected
              ? "pending"
              : "applied";
        const eventEpoch = performance.timeOrigin + event.timeStamp;
        const queueDelayMs = performance.now() - event.timeStamp;
        requestAnimationFrame(() =>
          setTimeout(() => {
            state[field] = {
              durationMs: performance.now() - event.timeStamp,
              eventEpoch,
              targetId,
              matched:
                targetId === state.nextInputId &&
                (target as HTMLInputElement).checked === expected,
              trusted: event.isTrusted,
              queueDelayMs,
              inputPoint,
              actualHit,
            };
          }, 0),
        );
      };
      const eventName = input === "native" ? "drop" : "touchend";
      document.addEventListener(eventName, began, {
        capture: true,
        once: true,
      });
      document.addEventListener("click", click, true);
      state.timeout = window.setTimeout(() => {
        state.failure = "Expected destination UI was not established";
        observer.disconnect();
      }, 15000);
      state.stop = () => {
        observer.disconnect();
        clearTimeout(state.timeout);
        document.removeEventListener(eventName, began, true);
        document.removeEventListener("click", click, true);
      };
      return { source, destination };
    },
    { id, anchor, destination, input, measurementId, options },
  );
}
/** Validate the actual source owner before any trusted drag input or measured clock. */
export async function prepareTransferSourceOrigin(page: Page, id: string) {
  const proof = await transferRow(page, id).evaluate((source, sourceId) => {
    const bounds = source.getBoundingClientRect();
    const sourceRect = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
    const candidates = [
      {
        origin: "card-edge",
        point: { x: bounds.x + 4, y: bounds.y + 35 },
      },
    ];
    const handle = source.querySelector("[data-drag-handle] > svg");
    if (handle) {
      const box = handle.getBoundingClientRect();
      candidates.push({
        origin: "drag-handle",
        point: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      });
    }
    for (const [x, y] of [
      [80, 35],
      [bounds.width * 0.3, bounds.height * 0.4],
      [bounds.width * 0.5, 24],
      [bounds.width * 0.6, bounds.height * 0.65],
    ])
      candidates.push({
        origin: "card-body",
        point: { x: bounds.x + x, y: bounds.y + y },
      });
    const describe = (candidate: (typeof candidates)[number]) => {
      const { point } = candidate;
      const hit = document.elementFromPoint(point.x, point.y);
      const owner = hit?.closest<HTMLElement>("[data-item-id]");
      const sourceContainsHit = !!hit && source.contains(hit);
      const sourceOwnerMatched = owner === source;
      const interactive = !!hit?.closest(
        '[data-no-long-press],button,input,select,textarea,a,[contenteditable="true"]',
      );
      const withinSource =
        bounds.width > 0 &&
        bounds.height > 0 &&
        point.x > bounds.left &&
        point.x < bounds.right &&
        point.y > bounds.top &&
        point.y < bounds.bottom;
      const withinViewport =
        point.x > 0 &&
        point.x < innerWidth &&
        point.y > 0 &&
        point.y < innerHeight;
      const hitBounds = hit?.getBoundingClientRect();
      return {
        ...candidate,
        hitTagName: hit?.tagName ?? null,
        hitTitle: hit?.getAttribute("title") ?? null,
        hitItemId: owner?.dataset.itemId ?? null,
        sourceContainsHit,
        sourceOwnerMatched,
        interactive,
        withinSource,
        withinViewport,
        matched:
          sourceContainsHit &&
          sourceOwnerMatched &&
          !interactive &&
          withinSource &&
          withinViewport &&
          source.getAttribute("draggable") === "true",
        hitRect: hitBounds
          ? {
              x: hitBounds.x,
              y: hitBounds.y,
              width: hitBounds.width,
              height: hitBounds.height,
            }
          : null,
      };
    };
    const attempts: ReturnType<typeof describe>[] = [];
    let selectedHit: ReturnType<typeof describe> | null = null;
    for (const candidate of candidates) {
      const attempt = describe(candidate);
      attempts.push(attempt);
      if (attempt.matched) {
        selectedHit = attempt;
        break;
      }
    }
    return {
      sourceId,
      sourceRect,
      attempts,
      initialRejection: attempts[0].matched ? null : attempts[0],
      selectedHit,
    };
  }, id);
  expect(
    proof.selectedHit,
    `No eligible real source origin: ${JSON.stringify(proof)}`,
  ).not.toBeNull();
  return {
    sourcePoint: proof.selectedHit!.point,
    sourceOrigin: proof.selectedHit!.origin,
    sourceHitTest: proof,
  };
}
export async function beginGesture(
  page: Page,
  session: CDPSession,
  input: "native" | "touch",
  id: string,
  anchor: string,
  options: Pick<
    TransferMeasurementOptions,
    "gestureTargetSelector" | "guideKind"
  > = {},
) {
  const origin = await prepareTransferSourceOrigin(page, id);
  const target = await (
    options.gestureTargetSelector
      ? page.locator(options.gestureTargetSelector)
      : transferRow(page, anchor)
  ).boundingBox();
  expect(target).not.toBeNull();
  const from = origin.sourcePoint;
  const to = {
    x: target!.x + 4,
    y: target!.y + Math.min(target!.height - 4, target!.height * 0.8),
  };
  if (input === "native") {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 8, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.move(to.x + 1, to.y + 1);
  } else {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ ...from, id: 1 }],
    });
    await expect(page.locator(".esp-shopping-touch-clone")).toBeVisible();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...to, id: 1 }],
    });
  }
  await expect(
    page
      .locator(
        options.guideKind === "either"
          ? `[data-shopping-drag-guide],[data-shopping-drag-status="accepted"]`
          : `[data-shopping-drag-guide="${options.guideKind ?? "insert"}"],[data-shopping-drag-column="candidate"] [data-shopping-drag-status="accepted"]`,
      )
      .first(),
  ).toBeVisible();
  return { ...to, ...origin };
}
/** Resolve one real checkbox before input. Never scroll, wait, or retarget a fixed ID. */
async function prepareNextInput(
  page: Page,
  destination: string,
  excludedIds: readonly string[],
  targetId: string | undefined,
  expectedChecked: boolean,
): Promise<InputPreparation> {
  const result = await page.evaluate(
    ({ destination, excludedIds, targetId, expectedChecked }) => {
      const root = document.querySelector<HTMLElement>(
        `[data-shopping-drag-column="${destination}"]`,
      );
      const candidates = [
        ...(root?.querySelectorAll<HTMLInputElement>(
          'input[type="checkbox"]',
        ) ?? []),
      ].flatMap((input) => {
        const row = input.closest<HTMLElement>(
          "[data-item-id]:not([data-space-group-key]):not(.esp-shopping-touch-clone)",
        );
        const id = row?.dataset.itemId;
        if (!id || (targetId && id !== targetId)) return [];
        const r = input.getBoundingClientRect();
        const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        const hit = document.elementFromPoint(point.x, point.y);
        const actualHit = {
          itemId:
            hit?.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ?? null,
          column:
            hit?.closest<HTMLElement>("[data-shopping-drag-column]")?.dataset
              .shoppingDragColumn ?? null,
          tagName: hit?.tagName ?? null,
          type: hit instanceof HTMLInputElement ? hit.type : null,
          exactInput: hit === input,
        };
        return [
          {
            targetId: id,
            point,
            rect: { x: r.x, y: r.y, width: r.width, height: r.height },
            checked: input.checked,
            viewport: { width: innerWidth, height: innerHeight },
            actualHit,
            hitTestMatched:
              !excludedIds.includes(id) &&
              !input.disabled &&
              input.checked === expectedChecked &&
              r.width > 0 &&
              r.height > 0 &&
              point.x > 0 &&
              point.x < innerWidth &&
              point.y > 0 &&
              point.y < innerHeight &&
              hit === input,
          },
        ];
      });
      candidates.sort((a, b) => a.point.y - b.point.y || a.point.x - b.point.x);
      return {
        selected: targetId
          ? candidates[0]
          : candidates.find((candidate) => candidate.hitTestMatched),
        candidates,
      };
    },
    { destination, excludedIds: [...excludedIds], targetId, expectedChecked },
  );
  expect(
    result.selected,
    `No eligible next-input checkbox: ${JSON.stringify(result.candidates)}`,
  ).toBeDefined();
  expect(
    result.selected!.hitTestMatched,
    `Next-input hit-test failed: ${JSON.stringify(result.selected)}`,
  ).toBe(true);
  return result.selected!;
}
const clickAt = (session: CDPSession, point: { x: number; y: number }) => {
  const down = session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...point,
    button: "left",
    clickCount: 1,
    timestamp: Date.now() / 1000,
  });
  const up = session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...point,
    button: "left",
    clickCount: 1,
    timestamp: Date.now() / 1000,
  });
  return Promise.all([down, up]);
};
export async function measureTransfer(
  page: Page,
  session: CDPSession,
  worker: BrowserWorker,
  condition: TransferCondition,
  index: number,
  frame: boolean,
  testInfo: TestInfo,
  options: TransferMeasurementOptions = {},
) {
  const prefix = condition.direction === "candidate-to-execute" ? "c" : "e",
    destination = options.sameColumn
      ? (options.sourceColumn ?? (prefix === "c" ? "candidate" : "execute"))
      : prefix === "c"
        ? "execute"
        : "candidate";
  const id = options.sourceId ?? `${prefix}${index}`,
    anchor =
      options.anchorId ??
      (prefix === "c" ? "e0" : index > 0 ? `e${index - 1}` : "c0"),
    measurementId = options.measurementId ?? `transfer-${index}`;
  await transferRow(page, id).scrollIntoViewIfNeeded();
  await transferRow(page, anchor).scrollIntoViewIfNeeded();
  await waitForTransferIdle(page);
  const collectSourceOrigins = () =>
    page.evaluate(
      (ids) =>
        ids
          .flatMap((itemId) => {
            const element = document.querySelector<HTMLElement>(
              `[data-item-id="${itemId}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
            );
            if (!element) return [];
            const r = element.getBoundingClientRect();
            // Edit mode scrolls each column inside its own container
            // (AGENTS.md, 2026-12-20): the visible area of a card is its
            // column container's rect intersected with the window.
            const container = element
              .closest<HTMLElement>("[data-list-scroll-container]")
              ?.getBoundingClientRect();
            const visible = {
              left: Math.max(0, container?.left ?? 0),
              top: Math.max(0, container?.top ?? 0),
              right: Math.min(innerWidth, container?.right ?? innerWidth),
              bottom: Math.min(innerHeight, container?.bottom ?? innerHeight),
            };
            if (
              r.bottom <= visible.top ||
              r.top >= visible.bottom ||
              r.right <= visible.left ||
              r.left >= visible.right
            )
              return [];
            return [
              {
                itemId,
                x: Math.max(visible.left, r.x),
                y: Math.max(visible.top, r.y),
                width:
                  Math.min(visible.right, r.right) -
                  Math.max(visible.left, r.x),
                height: Math.min(
                  180,
                  Math.min(visible.bottom, r.bottom) -
                    Math.max(visible.top, r.y),
                ),
                role: "source-gap" as const,
              },
            ];
          })
          .sort((a, b) => a.y - b.y || a.x - b.x),
      [...(options.expectedTransferredIds ?? [id])],
    );
  let sourceRects: FrameRect[] = frame ? await collectSourceOrigins() : [];
  let sourceBox = await transferRow(page, id).boundingBox();
  expect(sourceBox).not.toBeNull();
  let beforeFrame = frame
    ? await page.screenshot({ animations: "allow" })
    : undefined;
  const trace: TraceEvent[] = [];
  const collect = (value: { value: object[] }) => {
    trace.push(...(value.value as TraceEvent[]));
  };
  let traceStopped = false;
  let traceSaved = false;
  let screencastStopped = false;
  let frameObservationFailure: FrameObservationError | undefined;
  const capturedFrames: Array<{
    data: string;
    metadata: { timestamp?: number; [key: string]: unknown };
    sessionId: number;
    acknowledged: boolean;
  }> = [];
  const acknowledgements: Promise<unknown>[] = [];
  const capture = (event: {
    data: string;
    metadata: object;
    sessionId: number;
  }) => {
    const recorded = {
      ...event,
      metadata: event.metadata as {
        timestamp?: number;
        [key: string]: unknown;
      },
      acknowledged: false,
    };
    capturedFrames.push(recorded);
    acknowledgements.push(
      session
        .send("Page.screencastFrameAck", { sessionId: event.sessionId })
        .then(() => {
          recorded.acknowledged = true;
        }),
    );
  };
  if (frame) {
    session.on("Tracing.dataCollected", collect);
    await session.send("Tracing.start", {
      categories:
        "devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame",
      transferMode: "ReportEvents",
    });
    session.on("Page.screencastFrame", capture);
    await session.send("Page.startScreencast", {
      format: "png",
      maxWidth: 1440,
      maxHeight: 1000,
      everyNthFrame: 1,
    });
  }
  try {
    const gestureObservation = options.gesture
      ? await options.gesture()
      : await beginGesture(page, session, condition.input, id, anchor, options);
    if (frame && options.recaptureAfterGesture) {
      sourceRects = await collectSourceOrigins();
      sourceBox = await transferRow(page, id).boundingBox();
      expect(sourceBox).not.toBeNull();
      beforeFrame = await page.screenshot({ animations: "allow" });
    }
    if (frame) {
      expect(
        sourceRects.some((rect) => rect.itemId === id),
        "primary source origin must remain physically visible before drop",
      ).toBe(true);
      for (const rect of sourceRects)
        expect(
          rect.height,
          `${rect.itemId}: source identity must be observable before drop`,
        ).toBeGreaterThan(20);
    }
    const nextInputStrategy = options.nextInputTarget ?? "anchor";
    const nextInput = !frame
      ? await prepareNextInput(
          page,
          destination,
          options.expectedTransferredIds ?? [id],
          options.nextInputId ??
            (nextInputStrategy === "anchor" ? anchor : undefined),
          false,
        )
      : undefined;
    const nextInputId = nextInput?.targetId ?? anchor;
    const transferredIds = [...(options.expectedTransferredIds ?? [id])];
    const requiredDestinationIds = [
      ...(options.requiredDestinationIds ?? transferredIds),
    ];
    const destinationCardExemptions = [
      ...(options.destinationCardExemptions ?? []),
    ];
    const independentOrder = (options.scenarioEvidence
      ?.forwardOrderExpectation ??
      options.scenarioEvidence?.reverseOrderExpectation) as
      | { expectedDisplayIds: readonly string[] }
      | undefined;
    const expectedDestinationDisplayIds =
      options.expectedDestinationDisplayIds ??
      independentOrder?.expectedDisplayIds;
    expect(new Set(requiredDestinationIds).size).toBe(
      requiredDestinationIds.length,
    );
    expect(requiredDestinationIds).toContain(id);
    expect(
      requiredDestinationIds.every((item) => transferredIds.includes(item)),
    ).toBe(true);
    expect(
      transferredIds.filter((item) => !requiredDestinationIds.includes(item)),
    ).toEqual(destinationCardExemptions.map((entry) => entry.itemId));
    if (destinationCardExemptions.length > 0) {
      expect(options.scenarioEvidence?.offscreenBeforeDrop).toBe(true);
      for (const exemption of destinationCardExemptions) {
        expect(exemption.reason).toBe("offscreen-merge-target");
        expect(exemption.targetId).toBe(
          options.scenarioEvidence?.offscreenTargetId,
        );
      }
    }
    if (expectedDestinationDisplayIds) {
      expect(new Set(expectedDestinationDisplayIds).size).toBe(
        expectedDestinationDisplayIds.length,
      );
      expect(
        transferredIds.every((item) =>
          expectedDestinationDisplayIds.includes(item),
        ),
      ).toBe(true);
    }
    await armTransferResponseProbe(
      page,
      id,
      anchor,
      destination,
      condition.input,
      measurementId,
      {
        sourceColumn: options.sourceColumn,
        sameColumn: options.sameColumn,
        expectedTransferredIds: transferredIds,
        requiredDestinationIds,
        expectedDestinationDisplayIds,
        anchorPosition:
          options.anchorPosition ?? (prefix === "e" ? "before" : "after"),
        pendingInput: options.pendingInput,
        nextInputId,
      },
    );

    // Playwright completes the browser's native drag dispatch; it does not await application persistence.
    if (condition.input === "native") await page.mouse.up();
    else
      await session.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
        timestamp: Date.now() / 1000,
      });
    // Do not wait for UI or save completion before sending the next trusted input.
    if (!frame && options.pendingInput !== false)
      await clickAt(session, nextInput!.point);
    await page.waitForFunction(
      () =>
        window.__shoppingTransferProbe?.responseMs !== null ||
        !!window.__shoppingTransferProbe?.failure,
      {},
      { timeout: 16000 },
    );
    let state = await page.evaluate(() => ({
      ...window.__shoppingTransferProbe!,
      stop: undefined,
    }));
    expect(state.failure).toBeUndefined();
    expect(state.trusted).toBe(true);
    expect(state.matched).toBe(true);
    expect(state.responseMs).not.toBeNull();
    await expect
      .poll(async () =>
        worker.evaluate(
          (start) =>
            (
              globalThis as unknown as { __transferCommits: Commit[] }
            ).__transferCommits.filter((commit) => commit.at >= start),
          state.startEpoch,
        ),
      )
      .not.toHaveLength(0);
    const commits = await worker.evaluate(
      (start) =>
        (
          globalThis as unknown as { __transferCommits: Commit[] }
        ).__transferCommits.filter((commit) => commit.at >= start),
      state.startEpoch,
    );
    expect(commits).toHaveLength(1);
    const saved = commits[0];
    const observedVisibleIds = await page.evaluate(
      ({ ids, destination }) =>
        ids.filter((item) => {
          const element = document.querySelector<HTMLElement>(
            `[data-shopping-drag-column="${destination}"] [data-item-id="${item}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
          );
          if (!element) return false;
          const r = element.getBoundingClientRect();
          // Visible means inside the column container, within the window.
          const container = element
            .closest<HTMLElement>("[data-list-scroll-container]")
            ?.getBoundingClientRect();
          return (
            r.bottom > Math.max(0, container?.top ?? 0) &&
            r.top < Math.min(innerHeight, container?.bottom ?? innerHeight) &&
            r.right > Math.max(0, container?.left ?? 0) &&
            r.left < Math.min(innerWidth, container?.right ?? innerWidth)
          );
        }),
      { ids: [...(options.expectedTransferredIds ?? [id])], destination },
    );
    const common = {
      measurementId,
      targetId: id,
      matched: true,
      startEpoch: state.startEpoch,
      domMs: state.domMs,
      markerDelayMs: state.markerDelayMs,
      probeCpuMs: state.probeCpuMs,
      probeChecks: state.probeChecks,
      operationId: saved.operationId ?? null,
      operationIdUnavailableReason: saved.operationId
        ? undefined
        : "Persistence request did not expose an operation ID",
      commits,
      gestureObservation,
      scenarioEvidence: options.scenarioEvidence,
      expectedTransferredIds: transferredIds,
      requiredDestinationIds,
      destinationCardExemptions,
      requiredDestinationCardsVerified: state.matched,
      mountedTransferredIds: state.mountedTransferredIds,
      expectedDestinationDisplayIds,
      visibleTransferredIds: observedVisibleIds,
      ...(!frame ? { nextInputId, nextInputStrategy } : {}),
    };
    if (!frame) {
      if (options.pendingInput !== false) {
        await page.waitForFunction(
          () => !!window.__shoppingTransferProbe?.pending,
        );
        state = await page.evaluate(() => ({
          ...window.__shoppingTransferProbe!,
          stop: undefined,
        }));
        expect(state.pending?.trusted).toBe(true);
        expect(state.pending?.matched).toBe(true);
        expect(
          state.pending!.eventEpoch,
          "pending input must follow this move input",
        ).toBeGreaterThan(state.startEpoch);
        expect(
          state.pending!.eventEpoch,
          "pending input must occur before this move's save complete",
        ).toBeLessThan(saved.at);
      }
      const appliedInput = await prepareNextInput(
        page,
        destination,
        options.expectedTransferredIds ?? [id],
        nextInputId,
        options.pendingInput !== false,
      );
      await clickAt(session, appliedInput.point);
      await page.waitForFunction(
        () => !!window.__shoppingTransferProbe?.applied,
      );
      state = await page.evaluate(() => ({
        ...window.__shoppingTransferProbe!,
        stop: undefined,
      }));
      expect(state.applied?.trusted).toBe(true);
      expect(state.applied?.matched).toBe(true);
      expect(state.applied!.eventEpoch).toBeGreaterThan(saved.at);
      return {
        response: { ...common, durationMs: state.responseMs! },
        ...(options.pendingInput !== false
          ? {
              nextPending: {
                ...common,
                ...state.pending!,
                targetId: nextInputId,
                inputPreparation: nextInput,
              },
            }
          : {}),
        nextApplied: {
          ...common,
          ...state.applied!,
          targetId: nextInputId,
          inputPreparation: appliedInput,
        },
        save: { ...common, durationMs: saved.at - state.startEpoch },
      };
    }
    // A final reference is auxiliary: it never substitutes for a captured compositor frame.
    const visibleTargets = await page.evaluate(
      async ({ ids, destination }) => {
        // The destination column scrolls inside its own container in edit
        // mode: its visible area is that container's rect within the window,
        // and its scroll position is the container's scrollTop.
        const scrollContainer = document
          .querySelector<HTMLElement>(
            `[data-shopping-drag-column="${destination}"]`,
          )
          ?.closest<HTMLElement>("[data-list-scroll-container]");
        const visibleBounds = () => {
          const container = scrollContainer?.getBoundingClientRect();
          return {
            left: Math.max(0, container?.left ?? 0),
            top: Math.max(0, container?.top ?? 0),
            right: Math.min(innerWidth, container?.right ?? innerWidth),
            bottom: Math.min(innerHeight, container?.bottom ?? innerHeight),
          };
        };
        const rows = () =>
          ids.flatMap((itemId) => {
            const element = document.querySelector<HTMLElement>(
              `[data-shopping-drag-column="${destination}"] [data-item-id="${itemId}"]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
            );
            if (!element) return [];
            const r = element.getBoundingClientRect();
            const visible = visibleBounds();
            if (
              r.bottom <= visible.top ||
              r.top >= visible.bottom ||
              r.right <= visible.left ||
              r.left >= visible.right
            )
              return [];
            return [{ itemId, element, r, visible }];
          });
        let previous = "",
          stable = 0;
        const began = performance.now();
        await new Promise<void>((resolve, reject) => {
          function check() {
            const entries = rows();
            const ready =
              entries.length > 0 &&
              entries.every(({ element, r, visible }) => {
                let opacity = 1;
                for (
                  let node: HTMLElement | null = element;
                  node;
                  node = node.parentElement
                )
                  opacity *= Number(getComputedStyle(node).opacity);
                const y =
                  Math.max(visible.top, r.top) +
                  Math.min(
                    35,
                    (Math.min(visible.bottom, r.bottom) -
                      Math.max(visible.top, r.top)) /
                      2,
                  );
                return (
                  opacity >= 0.999 &&
                  element.contains(document.elementFromPoint(r.left + 20, y)) &&
                  !!element.querySelector('input[type="checkbox"]')
                );
              });
            const geometry = JSON.stringify([
              scrollContainer ? scrollContainer.scrollTop : scrollY,
              ...entries.map(({ itemId, r }) => [
                itemId,
                r.x,
                r.y,
                r.width,
                r.height,
              ]),
            ]);
            stable = ready && geometry === previous ? stable + 1 : 0;
            previous = geometry;
            if (stable >= 3) return resolve();
            if (performance.now() - began > 10000)
              return reject(
                new Error(
                  "Visible moved cards never became opaque, hit-testable and stable",
                ),
              );
            requestAnimationFrame(check);
          }
          requestAnimationFrame(check);
        });
        return rows()
          .sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x)
          .map(({ itemId, r, visible }) => ({
            itemId,
            x: Math.max(visible.left, r.x),
            y: Math.max(visible.top, r.y),
            width:
              Math.min(visible.right, r.right) - Math.max(visible.left, r.x),
            height: Math.min(
              180,
              Math.min(visible.bottom, r.bottom) - Math.max(visible.top, r.y),
            ),
            role: "destination-card" as const,
          }));
      },
      { ids: [...(options.expectedTransferredIds ?? [id])], destination },
    );
    expect(
      visibleTargets.some((row) => row.itemId === id),
      "primary moved card must be physically visible",
    ).toBe(true);
    for (const target of visibleTargets) {
      try {
        expect(
          target.height,
          `${target.itemId}: card identity must be observable inside viewport`,
        ).toBeGreaterThan(20);
      } catch (error) {
        throw new FrameObservationError(
          "identity-clipped",
          measurementId,
          error instanceof Error ? error.message : String(error),
          {
            ...common,
            postInput: true,
            trusted: state.trusted,
            matched: state.matched,
            startEpoch: state.startEpoch,
            domMs: state.domMs,
            markerDelayMs: state.markerDelayMs,
            commits,
            sourceRects,
            targetRects: visibleTargets,
            captures: [],
            guard: {
              itemId: target.itemId,
              actualHeight: target.height,
              minimumHeightExclusive: 20,
            },
          },
        );
      }
    }
    if (expectedDestinationDisplayIds) {
      const mountedDestinationIds = await page.evaluate(
        (column) =>
          [
            ...document.querySelectorAll<HTMLElement>(
              `[data-shopping-drag-column="${column}"] [data-item-id]:not([data-space-group-key]):not(.esp-shopping-touch-clone)`,
            ),
          ].map((element) => element.dataset.itemId!),
        destination,
      );
      expect(
        mountedDestinationIds,
        "frame reference follows the frozen independent display order",
      ).toEqual(
        expectedDestinationDisplayIds.filter((item) =>
          mountedDestinationIds.includes(item),
        ),
      );
      const visibleIds = visibleTargets.map((target) => target.itemId);
      expect(
        visibleIds,
        "frame target coordinates follow the frozen independent display order",
      ).toEqual(
        expectedDestinationDisplayIds.filter((item) =>
          visibleIds.includes(item),
        ),
      );
    }
    const reference = await page.screenshot({ animations: "allow" });
    await session.send("Page.stopScreencast");
    screencastStopped = true;
    session.off("Page.screencastFrame", capture);
    await Promise.all(acknowledgements);
    const complete = new Promise<void>((resolve) =>
      session.once("Tracing.tracingComplete", () => resolve()),
    );
    await session.send("Tracing.end");
    await complete;
    traceStopped = true;
    session.off("Tracing.dataCollected", collect);
    const tracePath = testInfo.outputPath(`${measurementId}-trace.json`),
      referencePath = testInfo.outputPath(`${measurementId}-reference.png`),
      baselinePath = testInfo.outputPath(`${measurementId}-baseline.png`);
    const traceBytes = Buffer.from(
      JSON.stringify({ traceEvents: trace }),
      "utf8",
    );
    await writeEvidenceFiles([
      { path: tracePath, data: traceBytes },
      { path: referencePath, data: reference },
      { path: baselinePath, data: beforeFrame! },
    ]);
    traceSaved = true;
    await testInfo.attach(`${measurementId}-trace`, {
      path: tracePath,
      contentType: "application/json",
    });
    await testInfo.attach(`${measurementId}-reference`, {
      path: referencePath,
      contentType: "image/png",
    });
    const marks = trace.filter(
        (event) => event.name === `${measurementId}:input`,
      ),
      dom = trace.find((event) => event.name === `${measurementId}:dom`);
    expect(marks).toHaveLength(1);
    expect(dom).toBeDefined();
    const mark = marks[0];
    const sourceRect = sourceRects.find((rect) => rect.itemId === id)!;
    const targetRects: FrameRect[] = visibleTargets;
    const targetRect = targetRects.find((rect) => rect.itemId === id)!;
    const covers = (event: TraceEvent, rect: Rect) => {
      const clip = event.args?.data?.clip;
      if (!clip || clip.length < 8) return false;
      const xs = clip.filter((_, i) => i % 2 === 0),
        ys = clip.filter((_, i) => i % 2 === 1);
      return (
        Math.min(...xs) <= rect.x &&
        Math.max(...xs) >= rect.x + rect.width &&
        Math.min(...ys) <= rect.y &&
        Math.max(...ys) >= rect.y + rect.height
      );
    };
    const paints = trace.filter(
      (event) =>
        event.name === "Paint" && event.pid === dom!.pid && event.ts >= dom!.ts,
    );
    const candidateComparisons: unknown[] = [];
    let selected:
      | {
          data: string;
          metadata: { timestamp?: number; [key: string]: unknown };
          sessionId: number;
          acknowledged: boolean;
          traceTs: number;
        }
      | undefined;
    let comparison: unknown;
    let paint: TraceEvent | undefined;
    let sourcePaint: TraceEvent | undefined;
    let draw: TraceEvent | undefined;
    let selectedSourcePaints: Array<{
      itemId: string;
      pid: number;
      ts: number;
      clip?: number[];
    }> = [];
    let selectedTargetPaints: Array<{
      itemId: string;
      pid: number;
      ts: number;
      clip?: number[];
    }> = [];
    let comparator:
      | Awaited<ReturnType<typeof createFrameContentComparator>>
      | undefined;
    try {
      for (const captured of capturedFrames) {
        if (
          !captured.acknowledged ||
          !Number.isFinite(captured.metadata.timestamp)
        )
          continue;
        const frameEpochMs = captured.metadata.timestamp! * 1000;
        const frameTraceTs =
          mark.ts +
          (frameEpochMs - state.startEpoch - state.markerDelayMs) * 1000;
        if (frameTraceTs < dom!.ts) continue;
        const targetPaints = targetRects.map((rect) => ({
          itemId: rect.itemId,
          paint: paints.find(
            (event) => event.ts <= frameTraceTs && covers(event, rect),
          ),
        }));
        const targetPaint = targetPaints.find(
          (entry) => entry.itemId === id,
        )?.paint;
        const sourcePaints = sourceRects.map((rect) => ({
          itemId: rect.itemId,
          paint: paints.find(
            (event) => event.ts <= frameTraceTs && covers(event, rect),
          ),
        }));
        const removedSourcePaint = sourcePaints.find(
          (entry) => entry.itemId === id,
        )?.paint;
        if (
          !targetPaint ||
          !removedSourcePaint ||
          targetPaints.some((entry) => !entry.paint) ||
          sourcePaints.some((entry) => !entry.paint)
        )
          continue;
        const drawFrame = trace.find(
          (event) =>
            event.name === "DrawFrame" &&
            event.pid === dom!.pid &&
            event.ts >=
              Math.max(
                ...sourcePaints.map((entry) => entry.paint!.ts),
                ...targetPaints.map((entry) => entry.paint!.ts),
              ) &&
            event.ts <= frameTraceTs,
        );
        if (!drawFrame) continue;
        comparator ??= await createFrameContentComparator(
          page,
          reference.toString("base64"),
          beforeFrame!.toString("base64"),
          [...sourceRects, ...targetRects],
        );
        const checked = await comparator.compare(captured.data);
        const candidatePath = testInfo.outputPath(
          `${measurementId}-candidate-${candidateComparisons.length}.png`,
        );
        const candidateBytes = Buffer.from(captured.data, "base64");
        await writeFile(candidatePath, candidateBytes);
        candidateComparisons.push({
          frameSwapEpochMs: frameEpochMs,
          framePath: candidatePath,
          frameSha256: sha256(candidateBytes),
          captureTs: frameTraceTs,
          checked,
          sourceRect,
          sourceRects,
          targetRect,
          targetRects,
        });
        if (checked.matched) {
          selected = { ...captured, traceTs: frameTraceTs };
          comparison = checked;
          paint = targetPaint;
          sourcePaint = removedSourcePaint;
          draw = drawFrame;
          selectedSourcePaints = sourcePaints.map(({ itemId, paint }) => ({
            itemId,
            pid: paint!.pid,
            ts: paint!.ts,
            clip: paint!.args?.data?.clip,
          }));
          selectedTargetPaints = targetPaints.map(({ itemId, paint }) => ({
            itemId,
            pid: paint!.pid,
            ts: paint!.ts,
            clip: paint!.args?.data?.clip,
          }));
          break;
        }
      }
    } finally {
      await comparator?.close();
    }
    await testInfo.attach(`${measurementId}-frame-verification`, {
      body: JSON.stringify(candidateComparisons, null, 2),
      contentType: "application/json",
    });
    try {
      expect(
        selected,
        "No captured compositor frame had verified source/destination card content after the corresponding Paint/DrawFrame",
      ).toBeDefined();
    } catch (error) {
      const verificationPath = testInfo.outputPath(
        `${measurementId}-failed-frame-verification.json`,
      );
      const verificationBytes = Buffer.from(
        JSON.stringify(candidateComparisons, null, 2),
        "utf8",
      );
      await writeFile(verificationPath, verificationBytes);
      throw new FrameObservationError(
        "no-content-verified-frame",
        measurementId,
        error instanceof Error ? error.message : String(error),
        {
          ...common,
          postInput: true,
          trusted: state.trusted,
          matched: state.matched,
          startEpoch: state.startEpoch,
          domMs: state.domMs,
          markerDelayMs: state.markerDelayMs,
          commits,
          sourceRects,
          targetRects,
          captures: [],
          candidateCount: candidateComparisons.length,
          tracePath,
          traceSha256: sha256(traceBytes),
          baselinePath,
          baselineSha256: sha256(beforeFrame!),
          referencePath,
          referenceSha256: sha256(reference),
          verificationPath,
          verificationSha256: sha256(verificationBytes),
        },
      );
    }
    const frameBytes = Buffer.from(selected!.data, "base64"),
      framePath = testInfo.outputPath(`${measurementId}-frame.png`);
    await writeFile(framePath, frameBytes);
    await testInfo.attach(`${measurementId}-frame`, {
      path: framePath,
      contentType: "image/png",
    });
    const durationMs = selected!.metadata.timestamp! * 1000 - state.startEpoch;
    const frameMetadata = {
      method: "Page.startScreencast",
      format: "png",
      maxWidth: 1440,
      maxHeight: 1000,
      everyNthFrame: 1,
      sessionId: selected!.sessionId,
      acknowledged: selected!.acknowledged,
      metadata: selected!.metadata,
      frameSha256: sha256(frameBytes),
    };
    const metadataBytes = Buffer.from(JSON.stringify(frameMetadata), "utf8");
    const frameMetadataPath = testInfo.outputPath(
      `${measurementId}-frame-metadata.json`,
    );
    await writeFile(frameMetadataPath, metadataBytes);
    return {
      frame: {
        ...common,
        durationMs,
        frameTimestampMs: durationMs,
        captureMethod: "Page.startScreencast(png)",
        captureTimestampKind: "frame-swap-upper-bound",
        frameMetadataPath,
        frameMetadataSha256: sha256(metadataBytes),
        frameVerified: true,
        visibleTransferredIds: targetRects.map((rect) => rect.itemId),
        allVisibleDestinationCardsVerified: true,
        visibleSourceIds: sourceRects.map((rect) => rect.itemId),
        sourceOriginsVerified: true,
        sourceAbsent: !options.sameColumn,
        sourceOriginVacated: !!options.sameColumn,
        destinationOrderVerified: true,
        controlsVerified: true,
        paintCorrelated: true,
        drawFrameCorrelated: true,
        tracePath,
        traceSha256: sha256(traceBytes),
        framePath,
        frameSha256: sha256(frameBytes),
        referencePath,
        referenceSha256: sha256(reference),
        baselinePath,
        baselineSha256: sha256(beforeFrame!),
        correlation: {
          input: { pid: mark.pid, ts: mark.ts },
          dom: { pid: dom!.pid, ts: dom!.ts },
          paint: {
            pid: paint!.pid,
            ts: paint!.ts,
            clip: paint!.args?.data?.clip,
          },
          drawFrame: { pid: draw!.pid, ts: draw!.ts },
          frame: {
            epochMs: selected!.metadata.timestamp! * 1000,
            traceTs: selected!.traceTs,
            sessionId: selected!.sessionId,
          },
          sourcePaint: {
            pid: sourcePaint!.pid,
            ts: sourcePaint!.ts,
            clip: sourcePaint!.args?.data?.clip,
          },
          sourceRect,
          sourceRects,
          sourceProofs: sourceRects.map((rect, index) => ({
            sourceId: rect.itemId,
            rect,
            paint: selectedSourcePaints.find(
              (paint) => paint.itemId === rect.itemId,
            ),
            scoreIndex: index,
          })),
          targetRect,
          targetRects,
          targetPaints: selectedTargetPaints,
          targetProofs: targetRects.map((rect, index) => ({
            targetId: rect.itemId,
            rect,
            paint: selectedTargetPaints.find(
              (paint) => paint.itemId === rect.itemId,
            ),
            scoreIndex: sourceRects.length + index,
          })),
          comparison,
        },
        rpc: await page.evaluate(
          (start) =>
            window.__shoppingTransferRpc
              ?.filter((event) => event.at >= start)
              .map(({ payload, ...metadata }) => ({
                ...metadata,
                bytes: new Blob([JSON.stringify(payload)]).size,
              })),
          state.startEpoch,
        ),
      },
    };
  } catch (error) {
    const state = await page.evaluate(() => ({
      probe: { ...window.__shoppingTransferProbe, stop: undefined },
      columns: [
        ...document.querySelectorAll<HTMLElement>(
          "[data-shopping-drag-column]",
        ),
      ].map((root) => ({
        column: root.dataset.shoppingDragColumn,
        ids: [
          ...root.querySelectorAll<HTMLElement>(
            "[data-item-id]:not([data-space-group-key])",
          ),
        ]
          .slice(0, 10)
          .map((row) => row.dataset.itemId),
      })),
    }));
    if (error instanceof FrameObservationError) {
      frameObservationFailure = error;
      const failedObservationPath = testInfo.outputPath(
        `${measurementId}-failed-observation.json`,
      );
      const failedObservationBytes = Buffer.from(
        JSON.stringify(state, null, 2),
        "utf8",
      );
      await writeFile(failedObservationPath, failedObservationBytes);
      Object.assign(error.evidence, {
        failedObservationPath,
        failedObservationSha256: sha256(failedObservationBytes),
      });
    }
    await testInfo.attach(`${measurementId}-failed-observation`, {
      body: JSON.stringify(state, null, 2),
      contentType: "application/json",
    });
    throw error;
  } finally {
    await page.evaluate(() => window.__shoppingTransferProbe?.stop?.());
    if (frame) {
      if (!screencastStopped) await session.send("Page.stopScreencast");
      session.off("Page.screencastFrame", capture);
      await Promise.all(acknowledgements);
      if (!traceStopped) {
        const complete = new Promise<void>((resolve) =>
          session.once("Tracing.tracingComplete", () => resolve()),
        );
        await session.send("Tracing.end");
        await complete;
      }
      session.off("Tracing.dataCollected", collect);
      if (!traceSaved) {
        const output = testInfo.outputPath(
          `${measurementId}-failed-trace.json`,
        );
        await writeFile(output, JSON.stringify({ traceEvents: trace }), "utf8");
        await testInfo.attach(`${measurementId}-failed-trace`, {
          path: output,
          contentType: "application/json",
        });
        if (frameObservationFailure)
          Object.assign(frameObservationFailure.evidence, {
            tracePath: output,
            traceSha256: sha256(JSON.stringify({ traceEvents: trace })),
          });
      }
      if (frameObservationFailure) {
        const evidence = frameObservationFailure.evidence;
        const inputMarkers = trace.filter(
          (event) => event.name === `${measurementId}:input`,
        );
        const domMarker = trace.find(
          (event) => event.name === `${measurementId}:dom`,
        );
        evidence.inputMarkerCount = inputMarkers.length;
        if (inputMarkers[0])
          evidence.inputMarker = {
            pid: inputMarkers[0].pid,
            ts: inputMarkers[0].ts,
          };
        if (domMarker)
          evidence.domMarker = { pid: domMarker.pid, ts: domMarker.ts };
        if (!evidence.baselinePath && beforeFrame) {
          const baselinePath = testInfo.outputPath(
            `${measurementId}-failed-baseline.png`,
          );
          await writeFile(baselinePath, beforeFrame);
          evidence.baselinePath = baselinePath;
          evidence.baselineSha256 = sha256(beforeFrame);
        }
        // Preserve every actually captured PNG, even when no candidate qualifies.
        // These files are diagnostic witnesses, never replacement frame samples.
        for (const [captureIndex, captured] of capturedFrames.entries()) {
          const framePath = testInfo.outputPath(
            `${measurementId}-failed-capture-${captureIndex}.png`,
          );
          const bytes = Buffer.from(captured.data, "base64");
          await writeFile(framePath, bytes);
          evidence.captures.push({
            index: captureIndex,
            framePath,
            frameSha256: sha256(bytes),
            sessionId: captured.sessionId,
            acknowledged: captured.acknowledged,
            metadata: captured.metadata,
          });
        }
      }
    }
  }
}
// This helper is created only after capture/trace collection has stopped. Its
// immutable reference crops live for one sample and never overlap the next input.
export async function createFrameContentComparator(
  page: Page,
  reference: string,
  baseline: string,
  rects: FrameRect[],
) {
  const handle = await page.evaluateHandle(
    async ({ reference, baseline, rects }) => {
      const image = async (data: string) => {
        const bytes = Uint8Array.from(atob(data), (character) =>
          character.charCodeAt(0),
        );
        return createImageBitmap(new Blob([bytes], { type: "image/png" }));
      };
      const decoded = await Promise.allSettled([
        image(reference),
        image(baseline),
      ]);
      const failed = decoded.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") {
        for (const result of decoded)
          if (result.status === "fulfilled") result.value.close();
        throw failed.reason;
      }
      const [expected, before] = decoded.map(
        (result) => (result as PromiseFulfilledResult<ImageBitmap>).value,
      );
      const crop = (bitmap: ImageBitmap, rect: Rect) => {
        const canvas = new OffscreenCanvas(
            Math.ceil(rect.width),
            Math.ceil(rect.height),
          ),
          context = canvas.getContext("2d")!;
        context.drawImage(
          bitmap,
          (rect.x * bitmap.width) / innerWidth,
          (rect.y * bitmap.height) / innerHeight,
          (rect.width * bitmap.width) / innerWidth,
          (rect.height * bitmap.height) / innerHeight,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        return context.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      // Compare dark foreground ink, preserving glyph shape and opacity while excluding
      // the allowed striping/hover background color transition from readiness.
      const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
        let disagreement = 0,
          inkWeight = 0;
        for (let i = 0; i < a.length; i += 4) {
          const ink = (pixels: Uint8ClampedArray) =>
            Math.max(
              0,
              170 -
                (0.2126 * pixels[i] +
                  0.7152 * pixels[i + 1] +
                  0.0722 * pixels[i + 2]),
            ) / 170;
          const actualInk = ink(a),
            expectedInk = ink(b);
          disagreement += Math.abs(actualInk - expectedInk);
          inkWeight += Math.max(actualInk, expectedInk);
        }
        return inkWeight > 0 ? disagreement / inkWeight : 1;
      };
      const prepare = (width: number, height: number) => {
        // Normalize complete images to the trace screenshot raster before comparing glyphs.
        const resize = (bitmap: ImageBitmap) => {
          const canvas = new OffscreenCanvas(width, height);
          canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
          return canvas.transferToImageBitmap();
        };
        let normalizedExpected: ImageBitmap | undefined,
          normalizedBefore: ImageBitmap | undefined;
        try {
          normalizedExpected = resize(expected);
          normalizedBefore = resize(before);
          return rects.map((rect) => {
            const identityRect = {
              x: rect.x + 70,
              y: rect.y + 5,
              width: Math.min(300, rect.width - 70),
              height: Math.min(100, rect.height - 5),
            };
            const controls = [
              {
                x: rect.x + 7,
                y: rect.y + 7,
                width: 38,
                height: Math.min(30, rect.height - 7),
              },
              {
                x: rect.x + rect.width - 200,
                y: rect.y + 5,
                width: 190,
                height: Math.min(75, rect.height - 5),
              },
            ];
            const ref = crop(normalizedExpected!, identityRect);
            return {
              rect,
              identityRect,
              controls,
              referenceIdentity: ref,
              baselineError: difference(
                crop(normalizedBefore!, identityRect),
                ref,
              ),
              referenceControls: controls.map((control) =>
                crop(normalizedExpected!, control),
              ),
            };
          });
        } finally {
          normalizedExpected?.close();
          normalizedBefore?.close();
        }
      };
      // Raster/viewport changes must not reuse crops scaled for a previous candidate.
      const crops = new Map<string, ReturnType<typeof prepare>>();
      let closed = false;
      return {
        async compare(frame: string) {
          if (closed) throw new Error("Frame content comparator is closed");
          const actual = await image(frame);
          try {
            const key = `${actual.width}:${actual.height}:${innerWidth}:${innerHeight}`;
            let prepared = crops.get(key);
            if (!prepared) {
              prepared = prepare(actual.width, actual.height);
              crops.set(key, prepared);
            }
            const scores = prepared.map((entry) => ({
              itemId: entry.rect.itemId,
              role: entry.rect.role,
              rect: entry.rect,
              identityRect: entry.identityRect,
              controlRects: entry.controls,
              frameError: difference(
                crop(actual, entry.identityRect),
                entry.referenceIdentity,
              ),
              baselineError: entry.baselineError,
              controlErrors: entry.controls.map((control, index) =>
                difference(
                  crop(actual, control),
                  entry.referenceControls[index],
                ),
              ),
            }));
            return {
              method: "dark-ink-shape-native-v2",
              matched: scores.every(
                (score) =>
                  score.baselineError > 0.001 &&
                  score.frameError <= 0.025 &&
                  score.frameError < score.baselineError * 0.55 &&
                  score.controlErrors.every((error) => error <= 0.025),
              ),
              scores,
            };
          } finally {
            actual.close();
          }
        },
        close() {
          if (closed) return;
          closed = true;
          expected.close();
          before.close();
          crops.clear();
        },
      };
    },
    { reference, baseline, rects },
  );
  return {
    compare: (frame: string) =>
      handle.evaluate((value, frame) => value.compare(frame), frame),
    async close() {
      try {
        await handle.evaluate((value) => value.close());
      } finally {
        await handle.dispose();
      }
    },
  };
}

export async function compareFrameContent(
  page: Page,
  frame: string,
  reference: string,
  baseline: string,
  rects: FrameRect[],
) {
  const comparator = await createFrameContentComparator(
    page,
    reference,
    baseline,
    rects,
  );
  try {
    return await comparator.compare(frame);
  } finally {
    await comparator.close();
  }
}
export async function readTransferDurable(page: Page) {
  const all = await readBrowserEventLists<{
    id: string;
    number: string;
    [key: string]: unknown;
  }>(page);
  const executeIds = await page.evaluate(async (eventName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("EventShoppingPlannerDB");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const tx = db.transaction("executeModeItems", "readonly");
        const store = tx.objectStore("executeModeItems");
        const execute = store.get("data");
        const scoped = store.get(
          "__esp_internal__:day-record:v1:" +
            JSON.stringify([eventName, ["1日目"]]),
        );
        tx.oncomplete = () =>
          resolve(
            scoped.result?.value ??
              execute.result?.[eventName]?.["1日目"] ??
              [],
          );
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, transferEventName);
  return {
    items: all[transferEventName],
    executeIds,
    historicalItems: Object.entries(all)
      .filter(([name]) => name.startsWith("過去イベント"))
      .reduce((sum, [, items]) => sum + items.length, 0),
  };
}
/** Include deferred rows; focused offscreen controls need not form a prefix. */
export async function verifyTransferLogicalOrder(
  page: Page,
  column: "execute" | "candidate",
  expectedIds: readonly string[],
) {
  const { rowKeys, mountedCards } = await page
    .locator(`[data-shopping-drag-column="${column}"]`)
    .evaluate((root) => ({
      rowKeys: [
        ...root.querySelectorAll<HTMLElement>(
          '[role="listitem"][data-row-key^="item:"]',
        ),
      ].map((row) => row.dataset.rowKey),
      mountedCards: [
        ...root.querySelectorAll<HTMLElement>(
          "[data-item-id]:not([data-space-group-key]):not(.esp-shopping-touch-clone)",
        ),
      ]
        .filter((card) => !!card.querySelector('input[type="checkbox"]'))
        .map((card) => ({
          rowKey: card.closest<HTMLElement>(
            '[role="listitem"][data-row-key^="item:"]',
          )?.dataset.rowKey,
          expectedRowKey: `item:${JSON.stringify(card.dataset.itemId)}`,
        })),
    }));
  expect(rowKeys, `${column}: logical DOM item order`).toEqual(
    expectedIds.map((id) => `item:${JSON.stringify(id)}`),
  );
  const mountedRowKeys = mountedCards.map((card) => card.rowKey);
  expect(
    mountedRowKeys,
    `${column}: mounted card identity matches logical row`,
  ).toEqual(mountedCards.map((card) => card.expectedRowKey));
  expect(
    new Set(mountedRowKeys).size,
    `${column}: mounted item cards are unique`,
  ).toBe(mountedRowKeys.length);
}
export async function verifyContinuousTransferResult(
  page: Page,
  condition: TransferCondition,
) {
  const saved = await readTransferDurable(page);
  const half = Math.floor(condition.count / 2);
  const execute = Array.from({ length: half }, (_, i) => `e${i}`);
  const candidates = Array.from(
    { length: condition.count - half },
    (_, i) => `c${i}`,
  );
  const moved = Array.from(
    { length: performanceMeasurementSampleCount + 1 },
    (_, i) => i,
  ).reverse();
  // Execute-to-candidate keeps every durable slot (2026-12-02, AGENTS.md
  // 「候補列へ戻すドラッグの保存順の検証を変更」): the drop position no longer
  // sets the saved candidate order, and the visible order stays numeric.
  const expectedItems = [...execute, ...candidates];
  const expectedExecute =
    condition.direction === "candidate-to-execute"
      ? ["e0", ...moved.map((i) => `c${i}`), ...execute.slice(1)]
      : execute.slice(performanceMeasurementSampleCount + 1);
  expect(saved.items.map((item) => item.id)).toEqual(expectedItems);
  expect(saved.executeIds).toEqual(expectedExecute);
  const expectedVisible =
    condition.direction === "execute-to-candidate"
      ? [...moved.map((i) => `e${i}`), ...candidates]
      : ["e0", ...moved.map((i) => `c${i}`), ...execute.slice(1)];
  await verifyTransferLogicalOrder(
    page,
    condition.direction === "execute-to-candidate" ? "candidate" : "execute",
    expectedVisible,
  );
  expect(saved.historicalItems).toBe(
    condition.load === "practical" ? 10000 : 0,
  );
  return {
    expectedItems,
    expectedExecute,
    actualItems: saved.items.map((item) => item.id),
    actualExecute: saved.executeIds,
    historicalItems: saved.historicalItems,
  };
}
