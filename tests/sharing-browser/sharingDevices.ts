import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

// What the browser tests of sharing have in common: the emulators, a device
// (a browser context with its own storage and Google account), and the steps
// that bring a device into a room. Nothing leaves this computer.

const PROJECT_ID = "demo-esp-sharing";
const FIRESTORE = "http://127.0.0.1:8085";
const AUTH = "http://127.0.0.1:9099";
export const EVENT = "共有試験イベント";
export const HOST_NAME = "ほすと";
export const MEMBER_NAME = "げすと";

// A small map of the first day: block 東A with the spaces 1 to 3 in one
// column. At 100% zoom and the initial offset, space 1 is row 2 / column 2.
const MAP_NAMES = ["1日目マップ", "１日目マップ"];
const forEachMapName = <T>(value: T): Record<string, T> =>
  Object.fromEntries(MAP_NAMES.map((name) => [name, value]));
const map = {
  cells: [],
  mergedCells: [],
  maxRow: 6,
  maxCol: 6,
  blocks: [
    {
      name: "東A",
      startRow: 1,
      startCol: 1,
      endRow: 5,
      endCol: 5,
      numberCells: [1, 2, 3].map((value) => ({
        row: value + 1,
        col: 2,
        value,
      })),
    },
  ],
};
const hall = {
  id: "hall",
  name: "東館",
  vertices: [
    { row: 1, col: 1 },
    { row: 1, col: 5 },
    { row: 5, col: 5 },
    { row: 5, col: 1 },
  ],
};

// The same map with its three spaces as cells of the sheet (a value and a
// background), as a map read from a file has them: the map of the app draws
// the cells of the sheet, and colours and numbers them.
const noBorders = { top: null, right: null, bottom: null, left: null };
const mapWithCells = {
  ...map,
  cells: [1, 2, 3].map((value) => ({
    row: value + 1,
    col: 2,
    value,
    backgroundColor: "#FFFFFF",
    borders: noBorders,
  })),
};

/** What a test adds to the event it restores. */
export interface RestoredEventExtras {
  /** The map has its spaces as cells of the sheet, which the map draws. */
  mapCells?: boolean;
  /** More fields of each item (its number is 1 to 3), over the usual ones. */
  item?: (index: number) => Record<string, unknown>;
  /** Where the sheet of the event is, as the app saves it for an event. */
  metadata?: Record<string, unknown>;
}

const backup = (
  eventName: string,
  idPrefix: string,
  executeMode: boolean,
  withMap = false,
  executeOrder: readonly number[] = [1, 2, 3],
  extras: RestoredEventExtras = {},
) => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-12T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: {
      [eventName]: [1, 2, 3].map((index) => ({
        id: `${idPrefix}-${index}`,
        circle: `サークル${index}`,
        eventDate: "1日目",
        block: "東A",
        number: `0${index}a`,
        title: `新刊${index}`,
        price: 500 * index,
        purchaseStatus: "None",
        quantity: 1,
        remarks: "",
        priorityLevel: "none",
        ...(executeMode ? { protectionLevel: "none" } : {}),
        ...extras.item?.(index),
      })),
    },
    eventMetadata: extras.metadata ? { [eventName]: extras.metadata } : {},
    executeModeItems: executeMode
      ? {
          [eventName]: {
            "1日目": executeOrder.map((index) => `${idPrefix}-${index}`),
          },
        }
      : {},
    dayModes: executeMode ? { [eventName]: { "1日目": "execute" } } : {},
    mapData: withMap
      ? { [eventName]: forEachMapName(extras.mapCells ? mapWithCells : map) }
      : {},
    mapRotationSettings: {},
    routeSettings: {},
    hallDefinitions: withMap ? { [eventName]: forEachMapName([hall]) } : {},
    hallRouteSettings: withMap
      ? {
          [eventName]: forEachMapName({
            hallOrder: ["hall"],
            hallVisitLists: [
              {
                hallId: "hall",
                itemIds: executeOrder.map((index) => `${idPrefix}-${index}`),
              },
            ],
          }),
        }
      : {},
    mapViewportSettings: {},
  },
});

const base64Url = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64url");

const emulatorRequest = async (
  url: string,
  init: { method: string; body?: unknown },
): Promise<void> => {
  const response = await fetch(url, {
    method: init.method,
    headers: {
      authorization: "Bearer owner",
      "content-type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok)
    throw new Error(
      `${init.method} ${url} answered ${response.status}: ${await response.text()}`,
    );
};

/** Empties both emulators and opens the server gate. */
export const resetServer = async (): Promise<void> => {
  await emulatorRequest(
    `${FIRESTORE}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  await emulatorRequest(`${AUTH}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: "DELETE",
  });
  await emulatorRequest(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/sharingConfig/runtime`,
    {
      method: "PATCH",
      body: {
        fields: {
          protocolVersions: {
            arrayValue: { values: [{ stringValue: "sharing-fs-v4" }] },
          },
          createEnabled: { booleanValue: true },
          joinEnabled: { booleanValue: true },
          writesEnabled: { booleanValue: true },
          reason: { stringValue: "browser test" },
          updatedAt: { timestampValue: new Date().toISOString() },
        },
      },
    },
  );
};

/**
 * The documents of a collection as the server holds them, read past the
 * rules: each with its ID and its fields in Firestore's own notation.
 */
export const serverDocuments = async (
  collectionPath: string,
): Promise<Array<{ id: string; fields: Record<string, unknown> }>> => {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionPath}?pageSize=300`,
    { headers: { authorization: "Bearer owner" } },
  );
  if (!response.ok)
    throw new Error(
      `GET ${collectionPath} answered ${response.status}: ${await response.text()}`,
    );
  const body = (await response.json()) as {
    documents?: Array<{ name: string; fields?: Record<string, unknown> }>;
  };
  return (body.documents ?? []).map((document) => ({
    id: document.name.slice(document.name.lastIndexOf("/") + 1),
    fields: document.fields ?? {},
  }));
};

/**
 * Writes fields of a document on the server past the rules, leaving its
 * other fields as they are: to bring the server into a state that would take
 * many steps on the screen. `fields` is in Firestore's own notation.
 */
export const patchServerDocument = (
  documentPath: string,
  fields: Record<string, unknown>,
): Promise<void> =>
  emulatorRequest(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${documentPath}?${Object.keys(
      fields,
    )
      .map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`)
      .join("&")}`,
    { method: "PATCH", body: { fields } },
  );

/**
 * What the application has saved in one of its stores, without its own
 * bookkeeping: `[key, value]` pairs in the order of the keys. A store that
 * keeps one record for each day or map gives the path of each record (the
 * event's name, then the day or the map's name) as the key.
 */
export const savedInStore = (
  page: Page,
  storeName: string,
): Promise<Array<[string, unknown]>> =>
  page.evaluate(async (name) => {
    const settled = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const database = await settled(indexedDB.open("EventShoppingPlannerDB"));
    try {
      const store = database.transaction(name).objectStore(name);
      const keys = await settled(store.getAllKeys());
      const values = await settled(store.getAll());
      const recordPrefix = "__esp_internal__:day-record:v1:";
      return keys.flatMap((key, index): Array<[string, unknown]> => {
        const text = String(key);
        const value = values[index] as { kind?: unknown; value?: unknown };
        if (text.startsWith(recordPrefix))
          return [[text.slice(recordPrefix.length), value.value]];
        // The app's own records, and the head that counts the records.
        if (
          text.startsWith("__esp_internal__:") ||
          value?.kind === "event-shopping-planner-day-records"
        )
          return [];
        return [[text, value]];
      });
    } finally {
      database.close();
    }
  }, storeName);

/**
 * One device: its own storage, and a Google account. Google's login page is
 * answered here with a token for `googleSubject`, in the shape the app checks
 * (state, nonce, audience, issuer). The Authentication emulator accepts a
 * token without a signature.
 */
export const newDevice = async (
  browser: Browser,
  googleSubject: string,
): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext();
  // Nothing but this computer is reached.
  await context.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    (route) => route.abort(),
  );
  await context.route("https://accounts.google.com/**", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const issuedAt = Math.floor(Date.now() / 1000);
    const idToken = [
      base64Url(JSON.stringify({ alg: "none", typ: "JWT" })),
      base64Url(
        JSON.stringify({
          iss: "https://accounts.google.com",
          aud: query.get("client_id"),
          sub: googleSubject,
          nonce: query.get("nonce"),
          iat: issuedAt,
          exp: issuedAt + 3600,
        }),
      ),
      "",
    ].join(".");
    const fragment = new URLSearchParams({
      state: query.get("state") ?? "",
      id_token: idToken,
    });
    const target = `${query.get("redirect_uri") ?? ""}#${fragment.toString()}`;
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><script>location.replace(${JSON.stringify(target)})</script>`,
    });
  });
  return { context, page: await context.newPage() };
};

export const openApp = async (page: Page, url = "/"): Promise<void> => {
  await page.goto(url);
  await expect(page.locator("#loading-screen")).toBeHidden();
  await expect(page.locator("#root")).not.toBeEmpty();
};

export const panelOf = (page: Page) => page.getByTestId("sharing-panel");

export const closePanel = async (page: Page): Promise<void> => {
  const panel = panelOf(page);
  await panel.getByRole("button", { name: "閉じる" }).click();
  await expect(panel).toBeHidden();
};

/**
 * The icon that says how the sync of the shared event on the screen stands.
 * It is there without any operation of the user, in the header or in the
 * footer, and carries the state in its attributes (`data-sync-tone`,
 * `data-sync-phase`, `data-sync-pending`, ...) and in its name.
 */
export const syncIcon = (page: Page): Locator =>
  page.getByTestId("sharing-sync-icon");

/**
 * The panel the icon opens, which holds the words: the state, the members,
 * the notices and the controls. Opens it if it is closed. A press anywhere
 * else on the page closes it again, and it lies over what is below it: close
 * it (`closeSyncPanel`) before the page is used for something else.
 */
export const openSyncPanel = async (page: Page): Promise<Locator> => {
  const panel = page.getByTestId("sharing-sync-panel");
  if ((await syncIcon(page).getAttribute("aria-expanded")) !== "true")
    await syncIcon(page).click();
  await expect(panel).toBeVisible();
  return panel;
};

/** Closes the panel of the sync state with its own button, if it is open. */
export const closeSyncPanel = async (page: Page): Promise<void> => {
  const panel = page.getByTestId("sharing-sync-panel");
  if (await panel.isVisible())
    await panel.getByTestId("sharing-sync-close").click();
  await expect(panel).toBeHidden();
};

/**
 * Whether a press at the centre of `part` would reach it: nothing lies over
 * it there. With `within` (a selector of an ancestor of `part`), whether the
 * press would reach something inside that ancestor. The page is not
 * scrolled for it, as it would be for a click.
 */
export const onTopAtCentre = (
  part: Locator,
  within?: string,
): Promise<boolean> =>
  part.evaluate((element, selector) => {
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    const container = selector ? element.closest(selector) : element;
    return container !== null && container.contains(top);
  }, within);

/**
 * From the event list: opens sharing and logs in. The app comes back from
 * the login page with sharing open again.
 */
export const signIn = async (page: Page): Promise<void> => {
  await page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await panelOf(page).getByRole("button", { name: "Googleでログイン" }).click();
  await expect(page.getByTestId("sharing-account-row-state")).toHaveText(
    "ログイン中",
  );
  await expect(panelOf(page)).toBeVisible();
  // The fragment of the return (the ID token) is gone from the address.
  expect(new URL(page.url()).hash).toBe("");
};

/**
 * Chooses a backup with one event as the file to restore from, and returns
 * the dialog that asks how to restore it. The parameters are those of
 * `restoreEvent`.
 */
export const chooseBackup = async (
  page: Page,
  eventName: string,
  idPrefix: string,
  executeMode = false,
  withMap = false,
  executeOrder: readonly number[] = [1, 2, 3],
  extras: RestoredEventExtras = {},
): Promise<Locator> => {
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "sharing-browser-test-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify(
          backup(
            eventName,
            idPrefix,
            executeMode,
            withMap,
            executeOrder,
            extras,
          ),
        ),
        "utf8",
      ),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await expect(dialog).toBeVisible();
  return dialog;
};

/**
 * Restores a backup with one event, which the app then opens. With
 * `executeMode` the items are in the list where purchases are recorded; with
 * `withMap` the event has a map of its first day. With `overExisting` the
 * device already holds items under that name: the app shows what will be
 * replaced and asks once more. `executeOrder` is the order of the items in
 * the list where purchases are recorded (the order the device visits them).
 * `extras` adds fields to the items and the place of the event's sheet.
 */
export const restoreEvent = async (
  page: Page,
  eventName: string,
  idPrefix: string,
  executeMode = false,
  withMap = false,
  overExisting = false,
  executeOrder: readonly number[] = [1, 2, 3],
  extras: RestoredEventExtras = {},
): Promise<void> => {
  const dialog = await chooseBackup(
    page,
    eventName,
    idPrefix,
    executeMode,
    withMap,
    executeOrder,
    extras,
  );
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  if (overExisting)
    await page
      .getByRole("dialog", { name: `「${eventName}」の復元内容を確認` })
      .getByRole("button", { name: "確認して保存" })
      .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: eventName })).toBeVisible();
};

/** With an event open: the main menu's entry opens sharing for that event. */
export const openSharingOfOpenEvent = async (page: Page): Promise<void> => {
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTestId("sharing-entry").click();
  await expect(panelOf(page)).toBeVisible();
};

/** Logs in, restores the event and shares it. Returns the invite link. */
export const hostSharesEvent = async (
  page: Page,
  executeMode = false,
  withMap = false,
): Promise<string> => {
  await openApp(page);
  await signIn(page);
  await closePanel(page);
  await restoreEvent(page, EVENT, "item", executeMode, withMap);
  await openSharingOfOpenEvent(page);

  const create = page.getByTestId("sharing-create-room");
  await expect(create).toContainText(`「${EVENT}」の共有を始める`);
  await expect(create).toContainText("3件（上限600件）");
  await create.getByLabel(/ニックネーム/).fill(HOST_NAME);
  await create.getByRole("button", { name: "共有を始める" }).click();

  await expect(page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  const link = page.getByTestId("sharing-invite-url");
  await expect(link).toHaveValue(/#join=[A-Za-z0-9_-]{32}$/);
  return link.inputValue();
};

/** Opens the invite on a logged-out device and logs in from there. */
export const openInviteAndSignIn = async (page: Page, invite: string) => {
  await openApp(page, invite);
  const waiting = page.getByTestId("sharing-invite-waiting");
  await expect(waiting).toContainText("共有への招待を開いています。");
  // The secret leaves the address bar as soon as the app has read it.
  expect(new URL(page.url()).hash).toBe("");
  await panelOf(page).getByRole("button", { name: "Googleでログイン" }).click();
};

/**
 * Everything the device keeps, as one text: localStorage, sessionStorage and
 * every store of every IndexedDB database (keys and values).
 */
export const storedOnDevice = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const settled = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const stores: unknown[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const database = await settled(indexedDB.open(name));
      for (const storeName of Array.from(database.objectStoreNames)) {
        const store = database.transaction(storeName).objectStore(storeName);
        stores.push([
          name,
          storeName,
          await settled(store.getAllKeys()),
          await settled(store.getAll()),
        ]);
      }
      database.close();
    }
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, stores]);
  });
