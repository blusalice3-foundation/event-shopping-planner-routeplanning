import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

// Sharing across browsers, against the Authentication and Firestore
// emulators with the real rules. Run with `npm run test:sharing-browser`
// (scripts/sharing/run-sharing-browser-tests.mjs builds the app for the
// emulators and starts them).
//
// Each browser context is one device. The Google login page is answered by
// the test: nothing leaves this computer.

const PROJECT_ID = "demo-esp-sharing";
const FIRESTORE = "http://127.0.0.1:8085";
const AUTH = "http://127.0.0.1:9099";
const EVENT = "共有試験イベント";
const HOST_NAME = "ほすと";
const MEMBER_NAME = "げすと";

const backup = (eventName: string, idPrefix: string) => ({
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
      })),
    },
    eventMetadata: {},
    executeModeItems: {},
    dayModes: {},
    mapData: {},
    mapRotationSettings: {},
    routeSettings: {},
    hallDefinitions: {},
    hallRouteSettings: {},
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
const resetServer = async (): Promise<void> => {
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
            arrayValue: { values: [{ stringValue: "sharing-fs-v1" }] },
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
 * One device: its own storage, and a Google account. Google's login page is
 * answered here with a token for `googleSubject`, in the shape the app checks
 * (state, nonce, audience, issuer). The Authentication emulator accepts a
 * token without a signature.
 */
const newDevice = async (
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

const openApp = async (page: Page, url = "/"): Promise<void> => {
  await page.goto(url);
  await expect(page.locator("#loading-screen")).toBeHidden();
  await expect(page.locator("#root")).not.toBeEmpty();
};

const panelOf = (page: Page) => page.getByTestId("sharing-panel");

const closePanel = async (page: Page): Promise<void> => {
  const panel = panelOf(page);
  await panel.getByRole("button", { name: "閉じる" }).click();
  await expect(panel).toBeHidden();
};

/**
 * From the event list: opens sharing and logs in. The app comes back from
 * the login page with sharing open again.
 */
const signIn = async (page: Page): Promise<void> => {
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

/** Restores a backup with one event, which the app then opens. */
const restoreEvent = async (
  page: Page,
  eventName: string,
  idPrefix: string,
): Promise<void> => {
  await page
    .locator('input[aria-label="バックアップファイルを選択"]')
    .setInputFiles({
      name: "sharing-browser-test-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup(eventName, idPrefix)), "utf8"),
    });
  const dialog = page.getByRole("dialog", {
    name: "バックアップからイベントを復元",
  });
  await dialog.getByRole("radio", { name: /同名で置換/ }).check();
  await dialog.getByRole("button", { name: "置換して復元" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: eventName })).toBeVisible();
};

/** With an event open: the main menu's entry opens sharing for that event. */
const openSharingOfOpenEvent = async (page: Page): Promise<void> => {
  await page
    .getByRole("button", { name: "メインメニュー", exact: true })
    .click();
  await page.getByTestId("sharing-entry").click();
  await expect(panelOf(page)).toBeVisible();
};

/** Logs in, restores the event and shares it. Returns the invite link. */
const hostSharesEvent = async (page: Page): Promise<string> => {
  await openApp(page);
  await signIn(page);
  await closePanel(page);
  await restoreEvent(page, EVENT, "item");
  await openSharingOfOpenEvent(page);

  const create = page.getByTestId("sharing-create-room");
  await expect(create).toContainText(`「${EVENT}」の共有を始める`);
  await expect(create).toContainText("3件（上限300件）");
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
const openInviteAndSignIn = async (page: Page, invite: string) => {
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
const storedOnDevice = (page: Page): Promise<string> =>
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

test.beforeEach(resetServer);

test("a host shares an event, and a member joins by the invite link in another browser", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);
  const secret = invite.slice(invite.indexOf("#join=") + "#join=".length);

  const hostDetail = host.page.getByTestId("sharing-room-detail");
  await expect(hostDetail).toContainText("1人（上限5人）");
  await expect(hostDetail).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(
    host.page.getByRole("img", { name: "招待のQRコード" }),
  ).toBeVisible();
  // The host's device keeps the secret nowhere but on the screen.
  expect(new URL(host.page.url()).hash).toBe("");
  const hostStored = await storedOnDevice(host.page);
  expect(hostStored).toContain(EVENT);
  expect(hostStored).not.toContain(secret);

  // The member opens the link before logging in. The invite survives the
  // trip to the login page and back.
  await openInviteAndSignIn(member.page, invite);
  const preview = member.page.getByTestId("sharing-join-preview");
  await expect(preview).toContainText(`イベント${EVENT}`);
  await expect(preview).toContainText(`招待した人${HOST_NAME}`);
  await expect(preview).toContainText("品目3件");
  await expect(preview).toContainText("人数の上限5人");
  expect(new URL(member.page.url()).hash).toBe("");

  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();
  const attach = member.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有の品目は3件です。");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();

  // Taking the room in saves a new event, which the app asks to confirm.
  const memberDetail = member.page.getByTestId("sharing-room-detail");
  const save = member.page.getByRole("button", { name: "確認して保存" });
  await expect(memberDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(memberDetail).toContainText("2人（上限5人）");
  const members = memberDetail.getByRole("list", { name: "参加者" });
  await expect(members.getByRole("listitem")).toHaveCount(2);
  await expect(members).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(members).toContainText(MEMBER_NAME);
  const memberStored = await storedOnDevice(member.page);
  expect(memberStored).toContain(EVENT);
  expect(memberStored).not.toContain(secret);

  // The member's device now holds the event, after a reload too.
  await openApp(member.page);
  await expect(member.page.getByTestId("sharing-account-row-rooms")).toHaveText(
    `共有中: ${EVENT}`,
  );
  await expect(
    member.page.getByText(EVENT, { exact: true }).first(),
  ).toBeVisible();

  // The host reads the room again from the server and sees the member.
  await openApp(host.page);
  await host.page
    .getByTestId("sharing-account-row")
    .getByRole("button", { name: "共有を開く" })
    .click();
  await host.page
    .getByTestId("sharing-room-link")
    .getByRole("button", { name: "開く" })
    .click();
  await expect(host.page.getByTestId("sharing-room-detail")).toContainText(
    "2人（上限5人）",
  );
  await expect(host.page.getByRole("list", { name: "参加者" })).toContainText(
    MEMBER_NAME,
  );

  await host.context.close();
  await member.context.close();
});

test("a device with an event of the same name takes the room in as another event", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const member = await newDevice(browser, "google-member");
  const invite = await hostSharesEvent(host.page);

  // The member already has an event with the same name and other items.
  await openApp(member.page);
  await restoreEvent(member.page, EVENT, "other");
  await openInviteAndSignIn(member.page, invite);
  const join = member.page.getByTestId("sharing-join-room");
  await join.getByLabel(/ニックネーム/).fill(MEMBER_NAME);
  await join.getByRole("button", { name: "参加する" }).click();

  const attach = member.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("別のイベントとして取り込みます");
  await expect(
    attach.getByRole("button", { name: /へ結び付ける/ }),
  ).toHaveCount(0);
  await attach
    .getByRole("button", {
      name: `新しいイベント「${EVENT}（共有）」として取り込む`,
    })
    .click();
  const detail = member.page.getByTestId("sharing-room-detail");
  const save = member.page.getByRole("button", { name: "確認して保存" });
  await expect(detail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(detail).toBeVisible();

  await openApp(member.page);
  await expect(member.page.getByTestId("sharing-account-row-rooms")).toHaveText(
    `共有中: ${EVENT}（共有）`,
  );

  await host.context.close();
  await member.context.close();
});

test("the account finds its room from a second browser, and a replaced invite stops working", async ({
  browser,
}) => {
  const host = await newDevice(browser, "google-host");
  const firstInvite = await hostSharesEvent(host.page);

  // The same Google account on a device that has never seen the room.
  const second = await newDevice(browser, "google-host");
  await openApp(second.page);
  await signIn(second.page);
  const found = second.page.getByTestId("sharing-account-room");
  await expect(found).toContainText("あなたが始めた共有");
  await found.getByRole("button", { name: "開く" }).click();
  const unlinked = second.page.getByTestId("sharing-room-detail");
  await expect(unlinked).toContainText(
    "まだこの端末のイベントに結び付いていません",
  );
  await expect(unlinked).toContainText(`「${EVENT}」の共有`);
  // The one who started the room reads its invite from the server.
  await expect(second.page.getByTestId("sharing-invite-url")).toHaveValue(
    firstInvite,
  );
  await unlinked.getByRole("button", { name: "この端末へ取り込む" }).click();
  const attach = second.page.getByTestId("sharing-attach-room");
  await expect(attach).toContainText("共有の品目は3件です。");
  await attach
    .getByRole("button", { name: `新しいイベント「${EVENT}」として取り込む` })
    .click();
  const secondDetail = second.page.getByTestId("sharing-room-detail");
  const save = second.page.getByRole("button", { name: "確認して保存" });
  await expect(secondDetail.or(save).first()).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(second.page.getByTestId("sharing-room-phase")).toHaveText(
    "共有中です。",
  );
  await expect(secondDetail).toContainText(`${HOST_NAME}（共有を始めた人）`);
  await expect(secondDetail).not.toContainText("結び付いていません");

  // The host makes a new invite: the old link is refused.
  const hostPanel = panelOf(host.page);
  await hostPanel.getByRole("button", { name: "招待を作り直す" }).click();
  await hostPanel
    .getByRole("group", { name: "招待の作り直しの確認" })
    .getByRole("button", { name: "作り直す" })
    .click();
  const link = host.page.getByTestId("sharing-invite-url");
  await expect(link).not.toHaveValue(firstInvite);
  await expect(link).toHaveValue(/#join=[A-Za-z0-9_-]{32}$/);

  const member = await newDevice(browser, "google-member");
  await openInviteAndSignIn(member.page, firstInvite);
  await expect(panelOf(member.page).getByRole("alert")).toContainText(
    "この招待は無効です。",
  );

  await host.context.close();
  await second.context.close();
  await member.context.close();
});
