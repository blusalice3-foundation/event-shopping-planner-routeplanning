// @vitest-environment jsdom

import { createElement } from "react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PromptCloseAllReleaseIdentity,
  VerifiedWorkerIdentity,
} from "../releaseIdentityProtocol";
import {
  appendRoleEntryModule,
  getVersionedIdentityPath,
  identityMatchesRuntime,
  readRuntimeBuildMeta,
  startOuterRecoveryAgent,
  type OuterRecoveryAgentDependencies,
  type RuntimeBuildMeta,
} from "./outerRecoveryAgent";
import {
  resetUpdateBlockerRegistryForTests,
  type UpdateBlockerSnapshot,
} from "./updateBlockerRegistry";

const SOURCE_SHA = "a".repeat(40);
const VARIANT_ID = "b".repeat(64);
const SHA = "c".repeat(64);

const blockerSnapshot = (
  overrides: Partial<UpdateBlockerSnapshot> = {},
): UpdateBlockerSnapshot => ({
  clientId: "client-a",
  capturedAt: "2026-08-09T00:00:00.000Z",
  responsive: true,
  blockers: [],
  flushError: false,
  ...overrides,
});

const identity: PromptCloseAllReleaseIdentity = {
  schemaVersion: 1,
  sourceSha: SOURCE_SHA,
  buildId: SOURCE_SHA,
  variantId: VARIANT_ID,
  releaseRole: "standard",
  requiredDbCompatibilityFingerprint: SHA,
  pwaLifecycle: "prompt-close-all-v1",
  roleEntryUrl: "/assets/standard-entry.js",
  roleEntrySha256: SHA,
  serviceWorkerUrl: "/sw.js",
  serviceWorkerSha256: SHA,
  outerAgentUrl: "/assets/outer-agent.js",
  outerAgentSha256: SHA,
};

const meta: RuntimeBuildMeta = {
  sourceSha: SOURCE_SHA,
  buildId: SOURCE_SHA,
  variantId: VARIANT_ID,
  releaseRole: "standard",
  outerAgentUrl: "/assets/outer-agent.js",
};

const canonicalize = (value: unknown): string => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(",")}}`;
};

const runtimeDocument = (
  overrides: Partial<Record<keyof RuntimeBuildMeta, string>> = {},
): Document => {
  const runtime = { ...meta, ...overrides };
  const created = document.implementation.createHTMLDocument("runtime");
  const values = {
    "event-shopping-planner-source-sha": runtime.sourceSha,
    "event-shopping-planner-build-id": runtime.buildId,
    "event-shopping-planner-variant-id": runtime.variantId,
    "event-shopping-planner-release-role": runtime.releaseRole,
    "event-shopping-planner-outer-agent-url": runtime.outerAgentUrl,
  };
  for (const [name, content] of Object.entries(values)) {
    const element = created.createElement("meta");
    element.name = name;
    element.content = content;
    created.head.appendChild(element);
  }
  return created;
};

const verifiedWorkerIdentity = (
  workerState: "active" | "waiting" = "active",
  value: PromptCloseAllReleaseIdentity = identity,
): VerifiedWorkerIdentity => ({
  workerState,
  scriptUrl: "https://planner.test/sw.js",
  versionedIdentityUrl: `https://planner.test${getVersionedIdentityPath(value)}`,
  canonicalIdentityBytes: canonicalize(value),
  identity: value,
});

const identityResponse = (bytes: string) => ({
  ok: true,
  status: 200,
  text: async () => bytes,
});

const registration = (
  waiting: ServiceWorker | null = null,
  installing: ServiceWorker | null = null,
) =>
  Object.assign(new EventTarget(), {
    installing,
    waiting,
    update: vi.fn<() => Promise<unknown>>(async () => undefined),
  });

const serviceWorker = (
  state: ServiceWorkerState = "installing",
): ServiceWorker => {
  const worker = new EventTarget() as ServiceWorker;
  Object.defineProperty(worker, "state", {
    configurable: true,
    value: state,
    writable: true,
  });
  return worker;
};

const transitionWorker = (
  worker: ServiceWorker,
  state: ServiceWorkerState,
): void => {
  Object.defineProperty(worker, "state", {
    configurable: true,
    value: state,
    writable: true,
  });
  worker.dispatchEvent(new Event("statechange"));
};

const serviceWorkerContainer = ({
  controller = {} as ServiceWorker,
  currentRegistration = registration(),
  registrationError,
}: {
  controller?: ServiceWorker | null;
  currentRegistration?: ReturnType<typeof registration>;
  registrationError?: Error;
} = {}): NonNullable<OuterRecoveryAgentDependencies["serviceWorker"]> => ({
  controller,
  getRegistration: vi.fn(async () => {
    if (registrationError) throw registrationError;
    return currentRegistration;
  }),
  addEventListener: vi.fn(),
});

const dependencies = (
  overrides: Partial<OuterRecoveryAgentDependencies> = {},
): OuterRecoveryAgentDependencies => ({
  root: document.createElement("div"),
  document: runtimeDocument(),
  location: { origin: "https://planner.test" } as Location,
  serviceWorker: serviceWorkerContainer(),
  fetch: vi.fn() as unknown as typeof fetch,
  currentOuterAgentUrl: "https://planner.test/assets/outer-agent.js",
  loadRoleEntry: vi.fn(async () => undefined),
  queryIdentity: vi.fn(async () => verifiedWorkerIdentity()),
  requestBlockerSnapshots: vi.fn(async () => []),
  ...overrides,
});

const getOuterAgentHost = (
  bound: Pick<OuterRecoveryAgentDependencies, "root">,
): HTMLElement | null =>
  bound.root.ownerDocument.querySelector<HTMLElement>(
    "[data-pwa-outer-agent-host]",
  );

const getUpdateNotice = (
  bound: Pick<OuterRecoveryAgentDependencies, "root">,
): HTMLElement | null =>
  getOuterAgentHost(bound)?.querySelector<HTMLElement>(
    "[data-pwa-update-notice]",
  ) ?? null;

afterEach(() => {
  vi.useRealTimers();
  resetUpdateBlockerRegistryForTests();
  document
    .querySelectorAll("[data-pwa-outer-agent-host]")
    .forEach((host) => host.remove());
});

describe("outer recovery runtime identity gate", () => {
  it("accepts only an exact source, variant, role, and local outer path", () => {
    expect(
      identityMatchesRuntime(
        identity,
        meta,
        "https://planner.test/assets/outer-agent.js",
        "https://planner.test",
      ),
    ).toBe(true);
    expect(
      identityMatchesRuntime(
        { ...identity, variantId: "d".repeat(64) },
        meta,
        "https://planner.test/assets/outer-agent.js",
        "https://planner.test",
      ),
    ).toBe(false);
  });

  it("rejects a cross-origin role entry", () => {
    expect(
      identityMatchesRuntime(
        {
          ...identity,
          roleEntryUrl: "https://attacker.test/entry.js",
        },
        meta,
        "https://planner.test/assets/outer-agent.js",
        "https://planner.test",
      ),
    ).toBe(false);
  });

  it("reads only a complete runtime meta envelope", () => {
    expect(
      readRuntimeBuildMeta(
        runtimeDocument(),
        "https://planner.test/assets/outer-agent.js",
      ),
    ).toEqual(meta);

    const invalid = runtimeDocument({
      releaseRole: "invalid",
    });
    expect(
      readRuntimeBuildMeta(
        invalid,
        "https://planner.test/assets/outer-agent.js",
      ),
    ).toBeNull();

    const fallback = runtimeDocument();
    fallback
      .querySelector('[name="event-shopping-planner-source-sha"]')
      ?.remove();
    expect(
      readRuntimeBuildMeta(
        fallback,
        "https://planner.test/assets/outer-agent.js",
      )?.sourceSha,
    ).toBe(SOURCE_SHA);
  });

  it("loads the verified role entry through a module element", async () => {
    const created = document.implementation.createHTMLDocument("role");
    const loaded = appendRoleEntryModule(created, identity);
    const script = created.head.querySelector("script");
    expect(script).not.toBeNull();
    expect(script?.getAttribute("type")).toBe("module");
    expect(script?.getAttribute("src")).toBe(identity.roleEntryUrl);
    expect(script?.getAttribute("data-release-role")).toBe("standard");
    script?.dispatchEvent(new Event("load"));
    await expect(loaded).resolves.toBeUndefined();

    const failed = appendRoleEntryModule(created, identity);
    created.head
      .querySelectorAll("script")
      .item(1)
      .dispatchEvent(new Event("error"));
    await expect(failed).rejects.toThrow(/could not be loaded/);
  });

  it("fails closed for invalid meta, unsupported workers, and registration errors", async () => {
    const invalidDocument = runtimeDocument();
    invalidDocument
      .querySelector('[name="event-shopping-planner-variant-id"]')
      ?.remove();
    const invalid = dependencies({ document: invalidDocument });
    await expect(startOuterRecoveryAgent(invalid)).resolves.toEqual({
      status: "recovery",
      reasonCode: "html-meta-invalid",
    });
    expect(invalid.root).toHaveAttribute("data-pwa-recovery", "true");

    const unsupported = dependencies({ serviceWorker: undefined });
    await expect(startOuterRecoveryAgent(unsupported)).resolves.toEqual({
      status: "unsupported",
      reasonCode: "service-worker-unsupported",
    });

    const failedRegistration = dependencies({
      serviceWorker: serviceWorkerContainer({
        registrationError: new Error("denied"),
      }),
    });
    await expect(startOuterRecoveryAgent(failedRegistration)).resolves.toEqual({
      status: "recovery",
      reasonCode: "registration-read-failed",
    });
  });

  it("starts a controller-bound role only after exact worker verification", async () => {
    const queryIdentity = vi.fn(async () => verifiedWorkerIdentity());
    const loadRoleEntry = vi.fn(async () => undefined);
    const bound = dependencies({ queryIdentity, loadRoleEntry });

    await expect(startOuterRecoveryAgent(bound)).resolves.toEqual({
      status: "role-started",
      identity,
      source: "controller",
    });
    expect(queryIdentity).toHaveBeenCalledWith(
      bound.serviceWorker?.controller,
      "active",
    );
    expect(loadRoleEntry).toHaveBeenCalledWith(identity);
  });

  it("renders retry recovery for a controller identity mismatch", async () => {
    const currentRegistration = registration();
    const mismatch = {
      ...verifiedWorkerIdentity(),
      scriptUrl: "https://planner.test/wrong-sw.js",
    };
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi.fn(async () => mismatch),
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toEqual({
      status: "recovery",
      reasonCode: "active-worker-identity-mismatch",
    });
    bound.root.querySelector("button")?.click();
    await Promise.resolve();
    expect(currentRegistration.update).toHaveBeenCalledOnce();
  });

  it("starts a first-install role only when stable and versioned bytes match", async () => {
    const bytes = canonicalize(identity);
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => bytes,
    })) as unknown as typeof fetch;
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ controller: null }),
      fetch: fetcher,
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toEqual({
      status: "role-started",
      identity,
      source: "network-first-install",
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "/release-identity.json",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      getVersionedIdentityPath(identity),
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });

  it("retries a failed first-install identity request and starts the role", async () => {
    vi.useFakeTimers();
    const bytes = canonicalize(identity);
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(identityResponse(bytes));
    const loadRoleEntry = vi.fn(async () => undefined);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ controller: null }),
      fetch: fetcher as unknown as typeof fetch,
      loadRoleEntry,
    });

    const started = startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(299);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(bound.root).not.toHaveAttribute("data-pwa-recovery");
    await vi.advanceTimersByTimeAsync(1);

    await expect(started).resolves.toEqual({
      status: "role-started",
      identity,
      source: "network-first-install",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "/release-identity.json",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      getVersionedIdentityPath(identity),
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(loadRoleEntry).toHaveBeenCalledExactlyOnceWith(identity);
    expect(bound.root).not.toHaveAttribute("data-pwa-recovery");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a first-install identity response that is a server error or loses its body", async () => {
    vi.useFakeTimers();
    const bytes = canonicalize(identity);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(identityResponse(bytes))
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => "" })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => {
          throw new TypeError("network error");
        },
      })
      .mockResolvedValue(identityResponse(bytes));
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ controller: null }),
      fetch: fetcher as unknown as typeof fetch,
    });

    const started = startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(300);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);

    await expect(started).resolves.toEqual({
      status: "role-started",
      identity,
      source: "network-first-install",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const call of [2, 3, 4]) {
      expect(fetcher).toHaveBeenNthCalledWith(
        call,
        getVersionedIdentityPath(identity),
        expect.anything(),
      );
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts a stalled first-install identity request as one failed attempt", async () => {
    vi.useFakeTimers();
    const bytes = canonicalize(identity);
    const signals: AbortSignal[] = [];
    const fetcher = vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal;
      if (!signal) throw new Error("The request has no abort signal.");
      signals.push(signal);
      if (signals.length > 1) return Promise.resolve(identityResponse(bytes));
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    });
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ controller: null }),
      fetch: fetcher as unknown as typeof fetch,
    });

    const started = startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);

    await expect(started).resolves.toEqual({
      status: "role-started",
      identity,
      source: "network-first-install",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(signals[1]?.aborted).toBe(false);
    expect(signals[2]?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renders first-install recovery once both identity files have used up the shared retries", async () => {
    vi.useFakeTimers();
    const bytes = canonicalize(identity);
    const currentRegistration = registration();
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(identityResponse(bytes))
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const loadRoleEntry = vi.fn(async () => undefined);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({
        controller: null,
        currentRegistration,
      }),
      fetch: fetcher as unknown as typeof fetch,
      loadRoleEntry,
    });

    const started = startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(300);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);

    await expect(started).resolves.toEqual({
      status: "recovery",
      reasonCode: "first-install-identity-unavailable",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(loadRoleEntry).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    {
      name: "a client error status",
      responses: [{ ok: false, status: 404, text: async () => "" }],
    },
    {
      name: "bytes that are not a canonical identity",
      responses: [identityResponse("{}")],
    },
    {
      name: "versioned bytes that differ from the stable bytes",
      responses: [
        identityResponse(canonicalize(identity)),
        identityResponse(
          canonicalize({ ...identity, outerAgentSha256: "d".repeat(64) }),
        ),
      ],
    },
    {
      name: "an identity that differs from the runtime",
      responses: [
        identityResponse(canonicalize(identity)),
        identityResponse(canonicalize(identity)),
      ],
      document: runtimeDocument({ variantId: "d".repeat(64) }),
    },
  ])(
    "fails closed without another request for $name",
    async ({ responses, document: runtime }) => {
      vi.useFakeTimers();
      const fetcher = vi.fn();
      responses.forEach((response) => fetcher.mockResolvedValueOnce(response));
      const loadRoleEntry = vi.fn(async () => undefined);
      const bound = dependencies({
        ...(runtime ? { document: runtime } : {}),
        serviceWorker: serviceWorkerContainer({ controller: null }),
        fetch: fetcher as unknown as typeof fetch,
        loadRoleEntry,
      });

      await expect(startOuterRecoveryAgent(bound)).resolves.toEqual({
        status: "recovery",
        reasonCode: "first-install-identity-unavailable",
      });
      expect(fetcher).toHaveBeenCalledTimes(responses.length);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetcher).toHaveBeenCalledTimes(responses.length);
      expect(loadRoleEntry).not.toHaveBeenCalled();
    },
  );

  it("fails closed for unavailable first-install identity and role entry", async () => {
    vi.useFakeTimers();
    const currentRegistration = registration();
    const fetcher = vi.fn(async () => ({
      ok: false,
      status: 503,
      text: async () => "",
    }));
    const unavailable = dependencies({
      serviceWorker: serviceWorkerContainer({
        controller: null,
        currentRegistration,
      }),
      fetch: fetcher as unknown as typeof fetch,
    });
    const started = startOuterRecoveryAgent(unavailable);
    await vi.advanceTimersByTimeAsync(300);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(unavailable.root).not.toHaveAttribute("data-pwa-recovery");
    await vi.advanceTimersByTimeAsync(999);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(unavailable.root).not.toHaveAttribute("data-pwa-recovery");
    await vi.advanceTimersByTimeAsync(1);
    await expect(started).resolves.toEqual({
      status: "recovery",
      reasonCode: "first-install-identity-unavailable",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const call of [1, 2, 3]) {
      expect(fetcher).toHaveBeenNthCalledWith(
        call,
        "/release-identity.json",
        expect.anything(),
      );
    }
    expect(unavailable.root).toHaveAttribute("data-pwa-recovery", "true");
    expect(
      unavailable.root.querySelector(
        '[data-diagnostic-code="first-install-identity-unavailable"]',
      ),
    ).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    unavailable.root.querySelector("button")?.click();
    await Promise.resolve();
    expect(currentRegistration.update).toHaveBeenCalledOnce();

    const roleFailure = dependencies({
      loadRoleEntry: vi.fn(async () => {
        throw new Error("chunk unavailable");
      }),
    });
    await expect(startOuterRecoveryAgent(roleFailure)).resolves.toEqual({
      status: "recovery",
      reasonCode: "role-entry-load-failed",
    });
  });

  it("ignores an invalid waiting worker without replacing the active role", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce({
        ...verifiedWorkerIdentity("waiting"),
        scriptUrl: "https://planner.test/unexpected-sw.js",
      });
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toMatchObject({
      status: "role-started",
      source: "controller",
    });
    await vi.waitFor(() => expect(queryIdentity).toHaveBeenCalledTimes(2));
    expect(getUpdateNotice(bound)).toBeNull();
  });

  it("requires an explicit save before rendering the close-all notice", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi
      .fn()
      .mockResolvedValueOnce([
        blockerSnapshot({
          blockers: [{ id: "pending-save", label: "保存待ち" }],
        }),
      ])
      .mockResolvedValueOnce([blockerSnapshot()]);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toMatchObject({
      status: "role-started",
      source: "controller",
    });
    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledWith(waiting, false),
    );
    const notice = getUpdateNotice(bound);
    expect(notice).toHaveAttribute("data-pwa-update-phase", "save-required");
    expect(notice).not.toHaveTextContent("保存が完了しました");

    notice?.querySelector<HTMLButtonElement>("button")?.click();
    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenNthCalledWith(2, waiting, true),
    );
    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-pwa-update-phase",
        "ready-to-close",
      ),
    );
    expect(getUpdateNotice(bound)).toHaveTextContent("保存が完了しました");
  });

  it("renders the update notice outside the React-managed root and reuses its host", async () => {
    const reactContainer = document.createElement("div");
    reactContainer.id = "root";
    document.body.appendChild(reactContainer);
    const reactView = render(
      createElement("main", { "data-react-owned": "initial" }, "React app"),
      { container: reactContainer },
    );
    const waiting = serviceWorker("installed");
    const currentRegistration = registration(waiting);
    const bound = dependencies({
      root: reactContainer,
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi
        .fn()
        .mockResolvedValueOnce(verifiedWorkerIdentity())
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting")),
      requestBlockerSnapshots: vi
        .fn()
        .mockResolvedValueOnce([
          blockerSnapshot({
            blockers: [{ id: "pending-save", label: "保存待ち" }],
          }),
        ])
        .mockResolvedValueOnce([blockerSnapshot()]),
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() => expect(getUpdateNotice(bound)).not.toBeNull());
    const host = getOuterAgentHost(bound);
    expect(host?.parentElement).toBe(document.body);
    expect(host?.nextSibling).toBe(reactContainer);
    expect(reactContainer.querySelector("[data-pwa-update-notice]")).toBeNull();
    expect(reactContainer.querySelector("[data-react-owned]")).toHaveAttribute(
      "data-react-owned",
      "initial",
    );

    reactView.rerender(
      createElement(
        "main",
        { "data-react-owned": "updated" },
        "React rerender",
      ),
    );
    expect(getOuterAgentHost(bound)).toBe(host);
    expect(getUpdateNotice(bound)).toHaveAttribute(
      "data-pwa-update-phase",
      "save-required",
    );
    expect(reactContainer.querySelector("[data-react-owned]")).toHaveAttribute(
      "data-react-owned",
      "updated",
    );

    getUpdateNotice(bound)
      ?.querySelector<HTMLButtonElement>("[data-pwa-save-and-flush]")
      ?.click();
    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-pwa-update-phase",
        "ready-to-close",
      ),
    );
    expect(getOuterAgentHost(bound)).toBe(host);
    expect(reactContainer.querySelector("[data-pwa-update-notice]")).toBeNull();

    reactView.unmount();
    reactContainer.remove();
  });

  it.each([
    ["an empty response", []],
    [
      "a remaining blocker",
      [
        blockerSnapshot({
          blockers: [{ id: "pending-save", label: "保存待ち" }],
        }),
      ],
    ],
    ["an unresponsive client", [blockerSnapshot({ responsive: false })]],
    ["a flush failure", [blockerSnapshot({ flushError: true })]],
  ])("fails closed after explicit save returns %s", async (_label, result) => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi
      .fn()
      .mockResolvedValueOnce([blockerSnapshot()])
      .mockResolvedValueOnce(result);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-pwa-update-phase",
        "save-required",
      ),
    );
    getUpdateNotice(bound)
      ?.querySelector<HTMLButtonElement>("[data-pwa-save-and-flush]")
      ?.click();

    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-pwa-update-phase",
        "save-incomplete",
      ),
    );
    expect(getUpdateNotice(bound)).not.toHaveTextContent(
      "すべてのタブとPWAウィンドウを閉じて",
    );
    expect(getUpdateNotice(bound)?.querySelector("button")).toHaveTextContent(
      "保存を再試行",
    );
  });

  it("fails closed when the explicit flush request rejects", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const requestBlockerSnapshots = vi
      .fn()
      .mockResolvedValueOnce([blockerSnapshot()])
      .mockRejectedValueOnce(new Error("flush channel unavailable"));
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi
        .fn()
        .mockResolvedValueOnce(verifiedWorkerIdentity())
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting")),
      requestBlockerSnapshots,
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() => expect(getUpdateNotice(bound)).not.toBeNull());
    getUpdateNotice(bound)?.querySelector<HTMLButtonElement>("button")?.click();

    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-pwa-update-phase",
        "snapshot-error",
      ),
    );
    expect(getUpdateNotice(bound)).not.toHaveTextContent("保存が完了しました");
  });

  it("does not flush a worker that stopped waiting before the user action", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const requestBlockerSnapshots = vi.fn(async () => [blockerSnapshot()]);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi
        .fn()
        .mockResolvedValueOnce(verifiedWorkerIdentity())
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting")),
      requestBlockerSnapshots,
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() => expect(getUpdateNotice(bound)).not.toBeNull());
    currentRegistration.waiting = {} as ServiceWorker;
    getUpdateNotice(bound)?.querySelector<HTMLButtonElement>("button")?.click();

    await vi.waitFor(() => expect(getUpdateNotice(bound)).toBeNull());
    expect(getOuterAgentHost(bound)).toBeNull();
    expect(requestBlockerSnapshots).toHaveBeenCalledOnce();
  });

  it("does not report save completion when the worker changes during flush", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    let resolveFlush: ((value: UpdateBlockerSnapshot[]) => void) | undefined;
    const requestBlockerSnapshots = vi
      .fn()
      .mockResolvedValueOnce([blockerSnapshot()])
      .mockImplementationOnce(
        () =>
          new Promise<UpdateBlockerSnapshot[]>((resolve) => {
            resolveFlush = resolve;
          }),
      );
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi
        .fn()
        .mockResolvedValueOnce(verifiedWorkerIdentity())
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting")),
      requestBlockerSnapshots,
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() => expect(getUpdateNotice(bound)).not.toBeNull());
    getUpdateNotice(bound)?.querySelector<HTMLButtonElement>("button")?.click();
    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledTimes(2),
    );
    currentRegistration.waiting = {} as ServiceWorker;
    resolveFlush?.([blockerSnapshot()]);

    await vi.waitFor(() => expect(getUpdateNotice(bound)).toBeNull());
    expect(getOuterAgentHost(bound)).toBeNull();
  });

  it("keeps worker B notice when worker A flush resolves after ownership changes", async () => {
    const waitingA = serviceWorker("installed");
    const waitingB = serviceWorker("installed");
    const currentRegistration = registration(waitingA);
    const identityB: PromptCloseAllReleaseIdentity = {
      ...identity,
      variantId: "d".repeat(64),
    };
    let resolveAFlush:
      | ((snapshots: UpdateBlockerSnapshot[]) => void)
      | undefined;
    const requestBlockerSnapshots = vi.fn(
      (
        worker: Parameters<
          OuterRecoveryAgentDependencies["requestBlockerSnapshots"]
        >[0],
        flush: boolean,
      ) => {
        if (worker === waitingA && !flush) {
          return Promise.resolve([
            blockerSnapshot({
              clientId: "client-a",
              blockers: [{ id: "save-a", label: "Aを保存中" }],
            }),
          ]);
        }
        if (worker === waitingA && flush) {
          return new Promise<UpdateBlockerSnapshot[]>((resolve) => {
            resolveAFlush = resolve;
          });
        }
        if (worker === waitingB && !flush) {
          return Promise.resolve([
            blockerSnapshot({
              clientId: "client-b",
              blockers: [{ id: "save-b", label: "Bを保存中" }],
            }),
          ]);
        }
        return Promise.reject(new Error("Unexpected blocker request"));
      },
    );
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity: vi
        .fn()
        .mockResolvedValueOnce(verifiedWorkerIdentity())
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"))
        .mockResolvedValueOnce(verifiedWorkerIdentity("waiting", identityB)),
      requestBlockerSnapshots,
    });

    await startOuterRecoveryAgent(bound);
    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveTextContent("Aを保存中"),
    );
    getUpdateNotice(bound)
      ?.querySelector<HTMLButtonElement>("[data-pwa-save-and-flush]")
      ?.click();
    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledWith(waitingA, true),
    );

    currentRegistration.installing = waitingB;
    currentRegistration.waiting = waitingB;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    await vi.waitFor(() =>
      expect(getUpdateNotice(bound)).toHaveAttribute(
        "data-variant-id",
        identityB.variantId,
      ),
    );
    const workerBNotice = getUpdateNotice(bound);
    expect(workerBNotice).toHaveTextContent("Bを保存中");

    resolveAFlush?.([blockerSnapshot({ clientId: "client-a" })]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getUpdateNotice(bound)).toBe(workerBNotice);
    expect(getUpdateNotice(bound)).toHaveAttribute(
      "data-pwa-update-phase",
      "save-required",
    );
    expect(getUpdateNotice(bound)).toHaveTextContent("Bを保存中");
  });

  it("discovers an updatefound worker after its installed statechange", async () => {
    const currentRegistration = registration();
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi.fn(async () => []);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toMatchObject({
      status: "role-started",
      source: "controller",
    });

    const installing = serviceWorker();
    currentRegistration.installing = installing;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    currentRegistration.waiting = installing;
    transitionWorker(installing, "installed");

    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledWith(installing, false),
    );
    expect(getUpdateNotice(bound)).not.toBeNull();
  });

  it("discovers a worker that is already installed when updatefound fires", async () => {
    const currentRegistration = registration();
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi.fn(async () => []);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });
    await startOuterRecoveryAgent(bound);

    const installed = serviceWorker("installed");
    currentRegistration.installing = installed;
    currentRegistration.waiting = installed;
    currentRegistration.dispatchEvent(new Event("updatefound"));

    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledWith(installed, false),
    );
  });

  it("deduplicates repeated lifecycle events for the same waiting worker", async () => {
    const currentRegistration = registration();
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi.fn(async () => []);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });
    await startOuterRecoveryAgent(bound);

    const installed = serviceWorker("installed");
    currentRegistration.installing = installed;
    currentRegistration.waiting = installed;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    currentRegistration.dispatchEvent(new Event("updatefound"));
    installed.dispatchEvent(new Event("statechange"));

    await vi.waitFor(() => expect(requestBlockerSnapshots).toHaveBeenCalled());
    expect(queryIdentity).toHaveBeenCalledTimes(2);
    expect(requestBlockerSnapshots).toHaveBeenCalledOnce();
  });

  it("ignores stale installing workers and invalid waiting identities", async () => {
    const currentRegistration = registration();
    const invalidIdentity = {
      ...verifiedWorkerIdentity("waiting"),
      scriptUrl: "https://planner.test/unexpected-sw.js",
    };
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(invalidIdentity);
    const requestBlockerSnapshots = vi.fn(async () => []);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });
    await startOuterRecoveryAgent(bound);

    const stale = serviceWorker();
    currentRegistration.installing = stale;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    const current = serviceWorker("installed");
    currentRegistration.installing = current;
    currentRegistration.waiting = current;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    currentRegistration.waiting = stale;
    transitionWorker(stale, "installed");
    currentRegistration.waiting = current;
    current.dispatchEvent(new Event("statechange"));

    await vi.waitFor(() => expect(queryIdentity).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requestBlockerSnapshots).not.toHaveBeenCalled();
    expect(getUpdateNotice(bound)).toBeNull();
    expect(bound.root).not.toHaveAttribute("data-pwa-recovery");
  });

  it("retries a transient waiting identity failure without another lifecycle event", async () => {
    vi.useFakeTimers();
    const installed = serviceWorker("installed");
    const currentRegistration = registration(installed, installed);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockRejectedValueOnce(new Error("waiting identity unavailable"))
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi.fn(async () => []);
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });
    await startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(0);

    expect(queryIdentity).toHaveBeenCalledTimes(2);
    expect(requestBlockerSnapshots).not.toHaveBeenCalled();
    expect(getUpdateNotice(bound)).toBeNull();
    expect(bound.root).not.toHaveAttribute("data-pwa-recovery");

    currentRegistration.dispatchEvent(new Event("updatefound"));
    installed.dispatchEvent(new Event("statechange"));
    await vi.advanceTimersByTimeAsync(999);
    expect(queryIdentity).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(queryIdentity).toHaveBeenNthCalledWith(3, installed, "waiting");
    expect(requestBlockerSnapshots).toHaveBeenCalledExactlyOnceWith(
      installed,
      false,
    );
    expect(getUpdateNotice(bound)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryIdentity).toHaveBeenCalledTimes(3);
  });

  it("backs off repeated waiting identity failures and recovers after the delay cap", async () => {
    vi.useFakeTimers();
    const installed = serviceWorker("installed");
    const currentRegistration = registration(installed);
    let waitingAttempts = 0;
    const queryIdentity = vi.fn<
      OuterRecoveryAgentDependencies["queryIdentity"]
    >(async (_worker, state) => {
      if (state === "active") return verifiedWorkerIdentity();
      waitingAttempts += 1;
      if (waitingAttempts <= 7) throw new Error("temporary channel failure");
      return verifiedWorkerIdentity("waiting");
    });
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
    });
    await startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(0);
    for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      const previousAttempts = waitingAttempts;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(waitingAttempts).toBe(previousAttempts);
      await vi.advanceTimersByTimeAsync(1);
      expect(waitingAttempts).toBe(previousAttempts + 1);
    }
    expect(getUpdateNotice(bound)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("abandons a failed worker retry when a replacement waiting worker is discovered", async () => {
    vi.useFakeTimers();
    const oldWorker = serviceWorker("installed");
    const replacement = serviceWorker("installed");
    const currentRegistration = registration(oldWorker);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockRejectedValueOnce(new Error("temporary channel failure"))
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
    });
    await startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(0);
    currentRegistration.installing = replacement;
    currentRegistration.waiting = replacement;
    currentRegistration.dispatchEvent(new Event("updatefound"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryIdentity).toHaveBeenCalledTimes(3);
    expect(queryIdentity).toHaveBeenLastCalledWith(replacement, "waiting");
    expect(getUpdateNotice(bound)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not retry a worker that no longer waits", async () => {
    vi.useFakeTimers();
    const installed = serviceWorker("installed");
    const currentRegistration = registration(installed);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockRejectedValueOnce(new Error("temporary channel failure"));
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
    });
    await startOuterRecoveryAgent(bound);
    await vi.advanceTimersByTimeAsync(0);
    currentRegistration.waiting = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryIdentity).toHaveBeenCalledTimes(2);
    expect(getUpdateNotice(bound)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renders a fail-closed retry action when blocker aggregation fails", async () => {
    const waiting = {} as ServiceWorker;
    const currentRegistration = registration(waiting);
    const queryIdentity = vi
      .fn()
      .mockResolvedValueOnce(verifiedWorkerIdentity())
      .mockResolvedValueOnce(verifiedWorkerIdentity("waiting"));
    const requestBlockerSnapshots = vi.fn(async () => {
      throw new Error("snapshot channel unavailable");
    });
    const bound = dependencies({
      serviceWorker: serviceWorkerContainer({ currentRegistration }),
      queryIdentity,
      requestBlockerSnapshots,
    });

    await expect(startOuterRecoveryAgent(bound)).resolves.toMatchObject({
      status: "role-started",
      source: "controller",
    });
    await vi.waitFor(() =>
      expect(requestBlockerSnapshots).toHaveBeenCalledWith(waiting, false),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getUpdateNotice(bound)).toHaveAttribute(
      "data-pwa-update-phase",
      "snapshot-error",
    );
    expect(getUpdateNotice(bound)?.querySelector("button")).toHaveTextContent(
      "保存を再試行",
    );
    expect(getUpdateNotice(bound)).not.toHaveTextContent("保存が完了しました");
  });
});
