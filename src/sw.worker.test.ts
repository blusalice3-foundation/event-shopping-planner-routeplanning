import { afterEach, describe, expect, it, vi } from "vitest";
import type { UpdateBlockerSnapshot } from "./pwa/recovery/updateBlockerRegistry";

type TestClient = {
  id: string;
  postMessage: ReturnType<typeof vi.fn>;
};

type WorkerMessageEvent = Event & {
  data: unknown;
  ports: Array<{ postMessage(message: unknown): void }>;
  source: TestClient | null;
  waitUntil(promise: Promise<unknown>): void;
};

type WorkerFetchEvent = Event & {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
};

type WorkerExtendableEvent = Event & {
  waitUntil(promise: Promise<unknown>): void;
};

const createClient = (id: string): TestClient => ({
  id,
  postMessage: vi.fn(),
});

const createSnapshot = (
  clientId: string,
  blockers: UpdateBlockerSnapshot["blockers"] = [],
): UpdateBlockerSnapshot => ({
  clientId,
  capturedAt: "2026-08-08T00:00:00.000Z",
  responsive: true,
  blockers,
  flushError: false,
});

const bootWorkerListeners = async (
  clients: TestClient[],
): Promise<Map<string, EventListener>> => {
  vi.resetModules();
  const listeners = new Map<string, EventListener>();
  vi.stubGlobal("self", {
    __WB_MANIFEST: [
      "/index.html",
      `/release-identity.${"1".repeat(40)}.${"2".repeat(64)}.json`,
    ],
  });
  vi.stubGlobal("location", {
    href: "https://planner.test/sw.js",
    origin: "https://planner.test",
  });
  vi.stubGlobal("clients", {
    matchAll: vi.fn(async () => clients),
  });
  vi.stubGlobal(
    "addEventListener",
    vi.fn((type: string, listener: EventListener) => {
      listeners.set(type, listener);
    }),
  );

  await import("./sw");
  return listeners;
};

const bootWorker = async (clients: TestClient[]): Promise<EventListener> => {
  const listeners = await bootWorkerListeners(clients);
  const listener = listeners.get("message");
  if (!listener) throw new Error("Service Worker message listener is missing.");
  return listener;
};

const dispatchMessage = (
  listener: EventListener,
  data: unknown,
  options: {
    source?: TestClient | null;
    portPostMessage?: (message: unknown) => void;
  } = {},
): Promise<unknown> => {
  let task: Promise<unknown> | undefined;
  const event = {
    data,
    ports: options.portPostMessage
      ? [{ postMessage: options.portPostMessage }]
      : [],
    source: options.source ?? null,
    waitUntil(promise: Promise<unknown>) {
      task = promise;
    },
  } as unknown as WorkerMessageEvent;
  listener(event);
  if (!task)
    throw new Error("Service Worker did not extend the message event.");
  return task;
};

const aggregateRequest = (requestId: string, flush = true) => ({
  type: "PWA_GET_ALL_BLOCKER_SNAPSHOTS",
  protocolVersion: 1,
  requestId,
  flush,
});

const clientResponse = (
  requestId: string,
  snapshot: UpdateBlockerSnapshot,
) => ({
  type: "PWA_BLOCKER_SNAPSHOT_RESPONSE",
  protocolVersion: 1,
  requestId,
  snapshot,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Service Worker blocker snapshot aggregation", () => {
  it("aggregates snapshots from every matched client", async () => {
    const clients = [
      createClient("client-a"),
      createClient("client-b"),
      createClient("client-c"),
    ];
    const listener = await bootWorker(clients);
    const postResponse = vi.fn();
    const requestId = "aggregate-all";

    const aggregateTask = dispatchMessage(
      listener,
      aggregateRequest(requestId),
      { portPostMessage: postResponse },
    );
    await vi.waitFor(() => {
      for (const client of clients) {
        expect(client.postMessage).toHaveBeenCalledWith({
          type: "PWA_BLOCKER_SNAPSHOT_REQUEST",
          protocolVersion: 1,
          requestId,
          clientId: client.id,
          flush: true,
        });
      }
    });

    const snapshots = [
      createSnapshot("client-a", [{ id: "save", label: "保存中" }]),
      createSnapshot("client-b"),
      createSnapshot("client-c", [{ id: "export", label: "出力中" }]),
    ];
    await Promise.all(
      snapshots.map((snapshot, index) =>
        dispatchMessage(listener, clientResponse(requestId, snapshot), {
          source: clients[index],
        }),
      ),
    );
    await aggregateTask;

    expect(postResponse).toHaveBeenCalledOnce();
    expect(postResponse).toHaveBeenCalledWith({
      type: "PWA_ALL_BLOCKER_SNAPSHOTS_RESPONSE",
      protocolVersion: 1,
      requestId,
      snapshots,
    });
  });

  it("reports silent and already-closed clients as unresponsive", async () => {
    vi.useFakeTimers();
    const responsive = createClient("client-responsive");
    const silent = createClient("client-silent");
    const closed = createClient("client-closed");
    closed.postMessage.mockImplementation(() => {
      throw new Error("Client is already closed.");
    });
    const listener = await bootWorker([responsive, silent, closed]);
    const postResponse = vi.fn();
    const requestId = "aggregate-fail-closed";

    const aggregateTask = dispatchMessage(
      listener,
      aggregateRequest(requestId),
      { portPostMessage: postResponse },
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(responsive.postMessage).toHaveBeenCalledOnce();
    expect(silent.postMessage).toHaveBeenCalledOnce();
    expect(closed.postMessage).toHaveBeenCalledOnce();

    const responsiveSnapshot = createSnapshot("client-responsive");
    await dispatchMessage(
      listener,
      clientResponse(requestId, responsiveSnapshot),
      { source: responsive },
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await aggregateTask;

    expect(postResponse).toHaveBeenCalledOnce();
    const response = postResponse.mock.calls[0]?.[0] as {
      snapshots: UpdateBlockerSnapshot[];
    };
    expect(response.snapshots).toEqual([
      responsiveSnapshot,
      expect.objectContaining({
        clientId: "client-silent",
        responsive: false,
        blockers: [],
        flushError: false,
      }),
      expect.objectContaining({
        clientId: "client-closed",
        responsive: false,
        blockers: [],
        flushError: false,
      }),
    ]);

    const lateSnapshot = createSnapshot("client-silent", [
      { id: "late-save", label: "遅延保存" },
    ]);
    await dispatchMessage(listener, clientResponse(requestId, lateSnapshot), {
      source: silent,
    });
    expect(postResponse).toHaveBeenCalledOnce();

    const nextPostResponse = vi.fn();
    const nextRequestId = "aggregate-after-late-response";
    const nextTask = dispatchMessage(
      listener,
      aggregateRequest(nextRequestId, false),
      { portPostMessage: nextPostResponse },
    );
    await Promise.resolve();
    await Promise.resolve();
    const nextResponsiveSnapshot = createSnapshot("client-responsive");
    await dispatchMessage(
      listener,
      clientResponse(nextRequestId, nextResponsiveSnapshot),
      { source: responsive },
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await nextTask;

    for (const client of [responsive, silent, closed]) {
      expect(client.postMessage).toHaveBeenLastCalledWith({
        type: "PWA_BLOCKER_SNAPSHOT_REQUEST",
        protocolVersion: 1,
        requestId: nextRequestId,
        clientId: client.id,
        flush: false,
      });
    }

    const nextResponse = nextPostResponse.mock.calls[0]?.[0] as {
      snapshots: UpdateBlockerSnapshot[];
    };
    expect(nextResponse.snapshots).toEqual([
      nextResponsiveSnapshot,
      expect.objectContaining({
        clientId: "client-silent",
        responsive: false,
        blockers: [],
      }),
      expect.objectContaining({
        clientId: "client-closed",
        responsive: false,
        blockers: [],
      }),
    ]);
    expect(nextResponse.snapshots).not.toContainEqual(lateSnapshot);
  });
});

describe("Service Worker offline precache fetch", () => {
  const navigationRequest = () =>
    ({
      method: "GET",
      mode: "navigate",
      url: "https://planner.test/",
    }) as Request;

  const dispatchFetch = (
    listener: EventListener,
    request: Request,
  ): Promise<Response> => {
    let responseTask: Promise<Response> | undefined;
    const event = {
      request,
      respondWith(response: Promise<Response> | Response) {
        responseTask = Promise.resolve(response);
      },
    } as unknown as WorkerFetchEvent;

    listener(event);
    if (!responseTask) {
      throw new Error("Service Worker did not handle the fetch event.");
    }
    return responseTask;
  };

  it("serves the controller-owned shell for online navigation", async () => {
    const cachedShell = new Response("controller-owned shell");
    const match = vi.fn(async () => cachedShell);
    vi.stubGlobal("caches", {
      open: vi.fn(async () => ({ match })),
    });
    const networkFetch = vi.fn(async () => new Response("new network shell"));
    vi.stubGlobal("fetch", networkFetch);
    const listeners = await bootWorkerListeners([]);
    const fetchListener = listeners.get("fetch");
    if (!fetchListener) {
      throw new Error("Service Worker fetch listener is missing.");
    }

    await expect(
      dispatchFetch(fetchListener, navigationRequest()),
    ).resolves.toBe(cachedShell);
    expect(match).toHaveBeenCalledOnce();
    expect(match).toHaveBeenCalledWith("https://planner.test/index.html", {
      ignoreSearch: false,
      ignoreVary: true,
    });
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("uses the network only when the controller-owned shell is absent", async () => {
    const networkShell = new Response("network shell");
    const match = vi.fn(async () => undefined);
    vi.stubGlobal("caches", {
      open: vi.fn(async () => ({ match })),
    });
    const networkFetch = vi.fn(async () => networkShell);
    vi.stubGlobal("fetch", networkFetch);
    const listeners = await bootWorkerListeners([]);
    const fetchListener = listeners.get("fetch");
    if (!fetchListener) {
      throw new Error("Service Worker fetch listener is missing.");
    }
    const request = navigationRequest();

    await expect(dispatchFetch(fetchListener, request)).resolves.toBe(
      networkShell,
    );
    expect(match).toHaveBeenCalledOnce();
    expect(networkFetch).toHaveBeenCalledOnce();
    expect(networkFetch).toHaveBeenCalledWith(request);
  });

  it("fails navigation when both the controller-owned shell and network are unavailable", async () => {
    const match = vi.fn(async () => undefined);
    vi.stubGlobal("caches", {
      open: vi.fn(async () => ({ match })),
    });
    const networkError = new Error("network unavailable");
    const networkFetch = vi.fn(async () => {
      throw networkError;
    });
    vi.stubGlobal("fetch", networkFetch);
    const listeners = await bootWorkerListeners([]);
    const fetchListener = listeners.get("fetch");
    if (!fetchListener) {
      throw new Error("Service Worker fetch listener is missing.");
    }

    await expect(
      dispatchFetch(fetchListener, navigationRequest()),
    ).rejects.toBe(networkError);
    expect(match).toHaveBeenCalledOnce();
    expect(networkFetch).toHaveBeenCalledOnce();
  });

  it("serves same-origin module requests despite an Origin Vary mismatch", async () => {
    const cachedResponse = new Response("export const cached = true;", {
      headers: {
        "Content-Type": "text/javascript",
        Vary: "Origin",
      },
    });
    const match = vi.fn(
      async (
        _request: Request,
        options?: CacheQueryOptions,
      ): Promise<Response | undefined> =>
        options?.ignoreVary ? cachedResponse : undefined,
    );
    vi.stubGlobal("caches", {
      open: vi.fn(async () => ({ match })),
    });
    const networkFetch = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", networkFetch);
    const listeners = await bootWorkerListeners([]);
    const fetchListener = listeners.get("fetch");
    if (!fetchListener) {
      throw new Error("Service Worker fetch listener is missing.");
    }
    const request = new Request(
      "https://planner.test/assets/outer-recovery-agent.js",
      {
        headers: { Origin: "https://planner.test" },
      },
    );
    let responseTask: Promise<Response> | undefined;
    const event = {
      request,
      respondWith(response: Promise<Response> | Response) {
        responseTask = Promise.resolve(response);
      },
    } as unknown as WorkerFetchEvent;

    fetchListener(event);

    await expect(responseTask).resolves.toBe(cachedResponse);
    expect(match).toHaveBeenCalledWith(request, {
      ignoreSearch: false,
      ignoreVary: true,
    });
    expect(networkFetch).not.toHaveBeenCalled();
  });
});

describe("Service Worker precache restore", () => {
  const identityUrl = `https://planner.test/release-identity.${"1".repeat(40)}.${"2".repeat(64)}.json`;
  const shellUrl = "https://planner.test/index.html";
  const identityBytes = '{"sourceSha":"restored"}';

  const identityRequest = (suffix: string) => ({
    type: "GET_RELEASE_IDENTITY",
    protocolVersion: 1,
    requestId: `00000000-0000-4000-8000-0000000000${suffix}`,
    expectedWorkerState: "active",
  });

  // Models Cache Storage after filtering software deleted every cache: the
  // cache can be opened again, but it is empty until addAll() refills it.
  const stubDeletedPrecache = (
    network: (url: string) => Promise<Response>,
    initial: Array<[string, string]> = [],
  ) => {
    const stored = new Map<string, string>(initial);
    const addAll = vi.fn(async (requests: Request[]) => {
      const bodies = await Promise.all(
        requests.map(async ({ url }) => {
          const response = await network(url);
          if (!response.ok) throw new TypeError("Request failed.");
          return [url, await response.text()] as const;
        }),
      );
      bodies.forEach(([url, body]) => stored.set(url, body));
    });
    const match = vi.fn(async (key: string | Request) => {
      const body = stored.get(typeof key === "string" ? key : key.url);
      return body === undefined ? undefined : new Response(body);
    });
    vi.stubGlobal("caches", {
      open: vi.fn(async () => ({ match, addAll })),
    });
    return { stored, addAll, match };
  };

  const onlineNetwork = async (url: string): Promise<Response> =>
    new Response(url === identityUrl ? identityBytes : "network shell");

  it("refills the deleted precache and then reports the release identity", async () => {
    const { addAll, stored } = stubDeletedPrecache(onlineNetwork);
    const listener = await bootWorker([]);
    const postResponse = vi.fn();

    await dispatchMessage(listener, identityRequest("01"), {
      portPostMessage: postResponse,
    });

    expect(addAll).toHaveBeenCalledOnce();
    // The refill is the install request: past the browser HTTP cache.
    expect(
      (addAll.mock.calls[0]?.[0] ?? []).map(({ cache, url }) => ({
        cache,
        url,
      })),
    ).toEqual([
      { cache: "reload", url: shellUrl },
      { cache: "reload", url: identityUrl },
    ]);
    expect(stored.get(shellUrl)).toBe("network shell");
    expect(postResponse).toHaveBeenCalledOnce();
    expect(postResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        requestId: identityRequest("01").requestId,
        workerState: "active",
        canonicalIdentityBytes: identityBytes,
      }),
    );
  });

  it("does not touch the network while the precache is intact", async () => {
    const network = vi.fn(onlineNetwork);
    const { addAll } = stubDeletedPrecache(network, [
      [shellUrl, "controller-owned shell"],
      [identityUrl, identityBytes],
    ]);
    const listener = await bootWorker([]);
    const postResponse = vi.fn();

    await dispatchMessage(listener, identityRequest("02"), {
      portPostMessage: postResponse,
    });

    expect(addAll).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(postResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        canonicalIdentityBytes: identityBytes,
      }),
    );
  });

  it("keeps reporting the missing identity while the refill fails, and retries on the next request", async () => {
    let online = false;
    const { addAll, stored } = stubDeletedPrecache(async (url) => {
      if (!online) throw new TypeError("network unavailable");
      return onlineNetwork(url);
    });
    const listener = await bootWorker([]);
    const offlineResponse = vi.fn();

    await dispatchMessage(listener, identityRequest("03"), {
      portPostMessage: offlineResponse,
    });

    expect(addAll).toHaveBeenCalledOnce();
    expect(stored.size).toBe(0);
    expect(offlineResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        errorCode: "IDENTITY_NOT_PRECACHED",
      }),
    );

    online = true;
    const onlineResponse = vi.fn();
    await dispatchMessage(listener, identityRequest("04"), {
      portPostMessage: onlineResponse,
    });

    expect(addAll).toHaveBeenCalledTimes(2);
    expect(onlineResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        canonicalIdentityBytes: identityBytes,
      }),
    );
  });

  it("stores nothing when one precached file cannot be fetched", async () => {
    const { stored } = stubDeletedPrecache(async (url) =>
      url === identityUrl
        ? new Response("gone", { status: 404 })
        : new Response("shell of a newer release"),
    );
    const listener = await bootWorker([]);
    const postResponse = vi.fn();

    await dispatchMessage(listener, identityRequest("05"), {
      portPostMessage: postResponse,
    });

    expect(stored.size).toBe(0);
    expect(postResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        errorCode: "IDENTITY_NOT_PRECACHED",
      }),
    );
  });

  it("starts the refill on a navigation without the shell and shares it with the identity request", async () => {
    let releaseNetwork: (() => void) | undefined;
    const networkGate = new Promise<void>((resolve) => {
      releaseNetwork = resolve;
    });
    const { addAll } = stubDeletedPrecache(async (url) => {
      await networkGate;
      return onlineNetwork(url);
    });
    const networkShell = new Response("network shell");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => networkShell),
    );
    const listeners = await bootWorkerListeners([]);
    const fetchListener = listeners.get("fetch");
    const messageListener = listeners.get("message");
    if (!fetchListener || !messageListener) {
      throw new Error("Service Worker listeners are missing.");
    }
    let navigationResponse: Promise<Response> | undefined;
    const keptAlive: Array<Promise<unknown>> = [];
    fetchListener({
      request: {
        method: "GET",
        mode: "navigate",
        url: "https://planner.test/",
      } as Request,
      respondWith(response: Promise<Response> | Response) {
        navigationResponse = Promise.resolve(response);
      },
      waitUntil(promise: Promise<unknown>) {
        keptAlive.push(promise);
      },
    } as unknown as WorkerFetchEvent);

    await expect(navigationResponse).resolves.toBe(networkShell);
    expect(keptAlive).toHaveLength(1);
    expect(addAll).toHaveBeenCalledOnce();

    const postResponse = vi.fn();
    const identityTask = dispatchMessage(
      messageListener,
      identityRequest("06"),
      { portPostMessage: postResponse },
    );
    await Promise.resolve();
    expect(postResponse).not.toHaveBeenCalled();

    releaseNetwork?.();
    await identityTask;
    await expect(keptAlive[0]).resolves.toBe(true);

    expect(addAll).toHaveBeenCalledOnce();
    expect(postResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        canonicalIdentityBytes: identityBytes,
      }),
    );
  });
});

describe("Service Worker precache install", () => {
  const dispatchInstall = (listener: EventListener): Promise<unknown> => {
    let installTask: Promise<unknown> | undefined;
    const event = {
      waitUntil(promise: Promise<unknown>) {
        installTask = promise;
      },
    } as unknown as WorkerExtendableEvent;

    listener(event);
    if (!installTask) {
      throw new Error("Service Worker did not extend the install event.");
    }
    return installTask;
  };

  it("fetches every precache entry past the browser HTTP cache", async () => {
    const addAll = vi.fn(async (_requests: RequestInfo[]) => undefined);
    const open = vi.fn(async () => ({ addAll }));
    vi.stubGlobal("caches", { open });
    const listeners = await bootWorkerListeners([]);
    const installListener = listeners.get("install");
    if (!installListener) {
      throw new Error("Service Worker install listener is missing.");
    }

    await expect(dispatchInstall(installListener)).resolves.toBeUndefined();

    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(
      `event-shopping-planner-precache-${"1".repeat(40)}-${"2".repeat(64)}`,
    );
    expect(addAll).toHaveBeenCalledOnce();
    const requests = addAll.mock.calls[0]?.[0] ?? [];
    expect(requests.every((request) => request instanceof Request)).toBe(true);
    expect(
      (requests as Request[]).map(({ cache, method, url }) => ({
        cache,
        method,
        url,
      })),
    ).toEqual([
      {
        cache: "reload",
        method: "GET",
        url: "https://planner.test/index.html",
      },
      {
        cache: "reload",
        method: "GET",
        url: `https://planner.test/release-identity.${"1".repeat(40)}.${"2".repeat(64)}.json`,
      },
    ]);
  });

  it("fails the install when a precache entry cannot be fetched", async () => {
    const fetchError = new TypeError("Failed to fetch");
    const addAll = vi.fn(async () => {
      throw fetchError;
    });
    vi.stubGlobal("caches", { open: vi.fn(async () => ({ addAll })) });
    const listeners = await bootWorkerListeners([]);
    const installListener = listeners.get("install");
    if (!installListener) {
      throw new Error("Service Worker install listener is missing.");
    }

    await expect(dispatchInstall(installListener)).rejects.toBe(fetchError);
  });
});

describe("Service Worker cache activation", () => {
  it("deletes only stale owned precaches and preserves the current and foreign caches", async () => {
    const currentCache = `event-shopping-planner-precache-${"1".repeat(40)}-${"2".repeat(64)}`;
    const staleOwnedCache =
      "event-shopping-planner-precache-stale-source-stale-variant";
    const foreignCache = "another-application-precache-v1";
    const similarlyNamedForeignCache = "event-shopping-planner-runtime-v1";
    const deleteCache = vi.fn(async () => true);
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => [
        staleOwnedCache,
        currentCache,
        foreignCache,
        similarlyNamedForeignCache,
      ]),
      delete: deleteCache,
    });
    const listeners = await bootWorkerListeners([]);
    const activateListener = listeners.get("activate");
    if (!activateListener) {
      throw new Error("Service Worker activate listener is missing.");
    }
    let activationTask: Promise<unknown> | undefined;
    const event = {
      waitUntil(promise: Promise<unknown>) {
        activationTask = promise;
      },
    } as unknown as WorkerExtendableEvent;

    activateListener(event);

    await expect(activationTask).resolves.toBeUndefined();
    expect(deleteCache).toHaveBeenCalledOnce();
    expect(deleteCache).toHaveBeenCalledWith(staleOwnedCache);
    expect(deleteCache).not.toHaveBeenCalledWith(currentCache);
    expect(deleteCache).not.toHaveBeenCalledWith(foreignCache);
    expect(deleteCache).not.toHaveBeenCalledWith(similarlyNamedForeignCache);
  });
});
