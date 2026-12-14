import { vi } from "vitest";
import type {
  SharingClient,
  SharingClientState,
} from "../features/sharing/data/sharingClient";
import type { SharingRoomActions } from "../features/sharing/data/sharingRoomActions";
import type { SharingSdkHandle } from "../features/sharing/data/sharingSdkLoader";
import type {
  SharingAuthApi,
  SharingServerApi,
  SharingUser,
} from "../features/sharing/data/sharingServerApi";
import type { ShoppingItem } from "../types/item";

/** An account store the test drives. No network, no SDK. */
export function fakeAuthApi(initial: SharingUser | null = null) {
  let user = initial;
  const listeners = new Set<(user: SharingUser | null) => void>();
  const emit = (next: SharingUser | null): void => {
    user = next;
    for (const listener of [...listeners]) listener(user);
  };
  const api: SharingAuthApi = {
    whenReady: () => Promise.resolve(),
    currentUser: () => user,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    signInWithGoogleIdToken: vi.fn((idToken: string) => {
      // The fake account is named after the token, so tests can tell them apart.
      emit({ uid: `uid-of-${idToken.length}` });
      return Promise.resolve(user as SharingUser);
    }),
    signOut: vi.fn(() => {
      emit(null);
      return Promise.resolve();
    }),
  };
  return { api, emit };
}

/** The SDK handle with a fake account store and no server. */
export const fakeSdkHandle = (
  auth: SharingAuthApi = fakeAuthApi().api,
  server: SharingServerApi = {} as SharingServerApi,
): SharingSdkHandle => ({
  projectId: "esp-sharing-test",
  auth,
  server,
  stop: async () => {},
});

export interface FakeSharingClient {
  client: SharingClient;
  set(patch: Partial<SharingClientState>): void;
}

/**
 * A sharing client whose state the test sets (inside `act` when a component
 * is mounted). `connect` runs `load` and ends connected and signed out,
 * unless the test set another account state.
 */
export function fakeSharingClient(
  initial: Partial<SharingClientState> = {},
  load: () => Promise<void> = () => Promise.resolve(),
): FakeSharingClient {
  let state: SharingClientState = {
    connection: "idle",
    auth: { status: "unknown" },
    signInNotice: null,
    pendingInvite: null,
    inviteNotice: null,
    ...initial,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SharingClientState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const client: SharingClient = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasLaunchWork: vi.fn(() => false),
    connect: vi.fn(async () => {
      set({ connection: "loading" });
      try {
        await load();
      } catch (error) {
        set({ connection: "failed" });
        throw error;
      }
      set({
        connection: "ready",
        auth:
          state.auth.status === "unknown"
            ? { status: "signed-out" }
            : state.auth,
      });
    }),
    startSignIn: vi.fn(),
    signOut: vi.fn(() => {
      set({ auth: { status: "signed-out" } });
      return Promise.resolve();
    }),
    setPendingInvite: vi.fn((secret: string | null) =>
      set({ pendingInvite: secret, inviteNotice: null }),
    ),
    receiveAddressFragment: vi.fn((fragment) => {
      if (fragment.kind !== "invite") return false;
      set({ pendingInvite: fragment.secret, inviteNotice: null });
      return true;
    }),
    dismissNotices: vi.fn(() =>
      set({ signInNotice: null, inviteNotice: null }),
    ),
    session: () => null,
  };
  return { client, set };
}

const unused = (name: string) => () =>
  Promise.reject(new Error(`${name} was not expected in this test`));

/** Room actions that fail unless the test supplies them. */
export const fakeRoomActions = (
  overrides: Partial<SharingRoomActions> = {},
): SharingRoomActions => ({
  // An event without maps: nothing but the (empty) per-day settings to send.
  prepareSharedContent: vi.fn(() =>
    Promise.resolve({
      content: { maps: [], layout: {} },
      maps: [],
      excluded: [],
      notes: [],
      dayCount: 0,
    }),
  ),
  createRoom: vi.fn(unused("createRoom")),
  resumeCreation: vi.fn(unused("resumeCreation")),
  loadRoom: vi.fn(unused("loadRoom")),
  loadInvite: vi.fn(unused("loadInvite")),
  replaceInvite: vi.fn(unused("replaceInvite")),
  revokeInvite: vi.fn(unused("revokeInvite")),
  removeMember: vi.fn(unused("removeMember")),
  previewInvite: vi.fn(unused("previewInvite")),
  joinRoom: vi.fn(unused("joinRoom")),
  attachRoom: vi.fn(unused("attachRoom")),
  listAccountRooms: vi.fn(() =>
    Promise.resolve({ hostedRoomIds: [], joinedRoomIds: [] }),
  ),
  leaveRoom: vi.fn(unused("leaveRoom")),
  closeRoom: vi.fn(unused("closeRoom")),
  unlinkRoom: vi.fn(unused("unlinkRoom")),
  ...overrides,
});

/** A local item with the fields a test does not care about filled in. */
export const shoppingItem = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate: "1日目",
  block: "あ",
  number: "01a",
  title: `新刊${id}`,
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});
