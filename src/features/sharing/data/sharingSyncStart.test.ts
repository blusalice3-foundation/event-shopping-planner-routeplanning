import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SharingApplicationPort } from "../bridge/sharingBridge";
import type { SharingRuntime } from "../types";
import type { SharingSyncDependencies } from "./sharingSync";

const created = vi.hoisted(() => ({
  dependencies: [] as unknown[],
}));
vi.mock("./sharingSync", () => ({
  createSharingSync: (dependencies: unknown) => {
    created.dependencies.push(dependencies);
    return {};
  },
}));
vi.mock("./sharingClient", () => ({
  sharingClient: { session: () => null, subscribe: () => () => {} },
}));
vi.mock("./mapCodecClient", () => ({ sharedMapCodec: () => ({}) }));

const { startSharingSync } = await import("./sharingSyncStart");

const runtime = {} as SharingRuntime;
const items = {
  readEventItems: () => null,
  applyItemChanges: async () => {},
} as unknown as SharingApplicationPort;
const maps = {
  readEventMaps: () => null,
  applyMapLayout: async () => {},
};
const routes = {
  applyRoutes: async () => {},
  changeRouteItems: async () => [],
  userIsOperating: () => false,
};
const start = (application: object): SharingSyncDependencies => {
  startSharingSync(runtime, application as SharingApplicationPort);
  return created.dependencies.at(-1) as SharingSyncDependencies;
};

beforeEach(() => {
  created.dependencies.length = 0;
});

describe("what the sync session is given of the application", () => {
  it("shares the items only while the application offers no maps", () => {
    const dependencies = start({ ...items, ...routes });
    expect(dependencies.shared).toBeUndefined();
    expect(dependencies.handoffs).toBeUndefined();
  });

  it("gives the handoffs the way to change the execute list, with the judgment of the screen", () => {
    const application = { ...items, ...maps, ...routes };
    const dependencies = start(application);
    expect(dependencies.shared?.routes).toBe(application);
    expect(dependencies.handoffs?.store).toBe(runtime);
    expect(dependencies.handoffs?.routes?.changeRouteItems).toBe(
      routes.changeRouteItems,
    );
    expect(dependencies.handoffs?.routes?.userIsOperating).toBe(
      routes.userIsOperating,
    );
  });

  it("lets the handoffs change no list while the application offers no way to", () => {
    const dependencies = start({
      ...items,
      ...maps,
      applyRoutes: routes.applyRoutes,
    });
    expect(dependencies.shared?.routes).toBeDefined();
    expect(dependencies.handoffs?.store).toBe(runtime);
    expect(dependencies.handoffs?.routes).toBeUndefined();
  });

  it("asks for both halves: the change and whether the user is operating", () => {
    const dependencies = start({
      ...items,
      ...maps,
      changeRouteItems: routes.changeRouteItems,
    });
    expect(dependencies.handoffs?.routes).toBeUndefined();
  });
});
