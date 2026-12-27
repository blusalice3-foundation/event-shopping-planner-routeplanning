import { describe, expect, it } from "vitest";
import type { OutboxRecord, OutboxState } from "../types";
import {
  buildSharingDiagnostics,
  formatSharingDiagnostics,
  shortRoomId,
  type SharingDiagnosticsInput,
} from "./diagnostics";
import type { HandoffDocument } from "./handoffs";
import type { MemberDocument } from "./roomDocuments";
import type { SharedItemFields } from "./sharedItem";
import type { RoomSyncView, SyncAttention } from "./syncState";

// SHR-NFR-005 / A-NFR-005: the diagnostics hold versions, states, counts,
// times and stable codes, and nothing that names a person, an event or an item.

const ROOM = "Rm7Qx2ZkLw9TfB4cVn1H";
const OTHER_ROOM = "Zz0Yy1Xx2Ww3Vv4Uu5Tt";
// Each of these must be absent from the diagnostics.
const SECRETS = {
  uid: "uid-SECRET-9f3a",
  otherUid: "uid-OTHER-77b1",
  nickname: "ニックネーム太郎",
  eventName: "秘密のイベント名",
  itemId: "item-SECRET-0042",
  circle: "サークル名シークレット",
  title: "新刊タイトルシークレット",
  remarks: "備考シークレット",
  operationId: "op-SECRET-5c1d",
  price: 98765,
} as const;

const fields = {
  circle: SECRETS.circle,
  title: SECRETS.title,
  remarks: SECRETS.remarks,
  price: SECRETS.price,
  purchaseStatus: "Purchased",
} as unknown as SharedItemFields;

const attention = (kind: SyncAttention["kind"]): SyncAttention => ({
  roomId: ROOM,
  itemId: SECRETS.itemId,
  kind,
  label: `${SECRETS.circle} ${SECRETS.title}`,
  device: fields,
  server: fields,
  serverChangedByUid: SECRETS.otherUid,
  changes: [],
  canReapply: true,
});

const member = {
  uid: SECRETS.otherUid,
  nickname: SECRETS.nickname,
} as unknown as MemberDocument;

const handoff = (handoffId: string): HandoffDocument =>
  ({
    handoffId,
    itemId: SECRETS.itemId,
    dayKey: "1日目",
    holderUid: SECRETS.otherUid,
    takerUid: SECRETS.uid,
    kind: "give",
    status: "open",
    createdByUid: SECRETS.otherUid,
    respondedByUid: null,
    holderKept: false,
    rowVersion: 1,
    createdAt: 1,
    updatedAt: 1,
  }) satisfies HandoffDocument;

const view = (patch: Partial<RoomSyncView> = {}): RoomSyncView => ({
  roomId: ROOM,
  eventName: SECRETS.eventName,
  role: "member",
  uid: SECRETS.uid,
  phase: "live",
  stopCode: null,
  linkStop: null,
  pendingCount: 3,
  unknownCount: 1,
  isolatedCount: 2,
  quotaRetryAt: null,
  attention: [attention("conflict"), attention("conflict"), attention("held")],
  members: [member],
  marks: new Map([
    [
      SECRETS.itemId,
      {
        uid: SECRETS.otherUid,
        nickname: SECRETS.nickname,
        color: "blue" as MemberDocument["color"],
        self: false,
      },
    ],
  ]),
  lastConfirmedAt: Date.UTC(2026, 11, 14, 3, 4, 5),
  maps: {
    working: false,
    done: 0,
    total: 0,
    unsent: false,
    problems: [`地図「${SECRETS.eventName}」を送れません`],
    settled: true,
  },
  routes: {
    unsent: false,
    problem: `${SECRETS.nickname}の順番を読めません`,
    watched: new Map(),
    restoreDays: [],
  },
  handoffs: {
    source: "live",
    asOf: 5,
    incoming: [handoff(`${SECRETS.otherUid}_${SECRETS.itemId}`)],
    outgoing: [],
    entrusted: [handoff("second"), handoff("third")],
    leaving: new Set(),
    paused: [],
    takenOver: new Map(),
    unanswered: [],
    dropped: [],
    setAside: [],
    activity: {},
    openByItem: new Map([[SECRETS.itemId, [handoff("first")]]]),
    acceptedByItem: new Map(),
    people: new Map([
      [
        SECRETS.otherUid,
        {
          uid: SECRETS.otherUid,
          nickname: SECRETS.nickname,
          color: "blue" as MemberDocument["color"],
        },
      ],
    ]),
    refused: { handoff_already_settled: 2, handoff_target_gone: 1 },
  },
  ...patch,
});

const outboxRecord = (
  state: OutboxState,
  createdAt: number,
  operationId: string = SECRETS.operationId,
): OutboxRecord => ({
  schemaVersion: 1,
  operationId,
  roomId: ROOM,
  uid: SECRETS.uid,
  itemId: SECRETS.itemId,
  kind: "purchase",
  fields: {
    purchaseStatus: "Purchased",
    limitedPurchasedQuantity: null,
    price: SECRETS.price,
    remarks: SECRETS.remarks,
  },
  expectedVersion: 4,
  state,
  blockedCode: state === "blocked" ? "not_authenticated" : null,
  createdAt,
  attempts: 1,
  lastAttemptAt: createdAt,
});

const input = (
  patch: Partial<SharingDiagnosticsInput> = {},
): SharingDiagnosticsInput => ({
  now: Date.UTC(2026, 11, 14, 3, 10, 0),
  appBuildId: "87ca1c4",
  protocolVersion: "sharing-fs-v4",
  bridgeStatus: "running",
  database: "ready",
  tabRole: "owner",
  connection: "ready",
  authStatus: "signed-in",
  links: [
    { roomId: ROOM, state: "linked", role: "member" },
    { roomId: OTHER_ROOM, state: "event-deleted", role: "host" },
  ],
  rooms: [view()],
  outboxes: new Map<string, readonly unknown[]>([
    [
      ROOM,
      [
        outboxRecord("queued", 2_000),
        outboxRecord("outcome_unknown", 1_000),
        outboxRecord("blocked", 3_000),
        // A record this version cannot read.
        { schemaVersion: 99, uid: SECRETS.uid, remarks: SECRETS.remarks },
      ],
    ],
  ]),
  ...patch,
});

describe("shortRoomId", () => {
  it("shows only the first characters of a room's ID", () => {
    expect(shortRoomId(ROOM)).toBe("Rm7Qx2…");
    expect(shortRoomId("short")).toBe("short");
  });
});

describe("buildSharingDiagnostics", () => {
  it("reports versions, states, counts, times and codes", () => {
    const diagnostics = buildSharingDiagnostics(
      input({
        rooms: [
          view({ phase: "stopped", stopCode: "room_closed", quotaRetryAt: 9 }),
        ],
      }),
    );
    expect(diagnostics).toMatchObject({
      createdAt: Date.UTC(2026, 11, 14, 3, 10, 0),
      appBuildId: "87ca1c4",
      protocolVersion: "sharing-fs-v4",
      bridgeStatus: "running",
      database: "ready",
      tabRole: "owner",
      connection: "ready",
      authStatus: "signed-in",
    });
    expect(diagnostics.rooms).toEqual([
      {
        room: "Rm7Qx2…",
        role: "member",
        link: "linked",
        sync: {
          phase: "stopped",
          stopCode: "room_closed",
          linkStop: null,
          pending: 3,
          unknown: 1,
          isolated: 2,
          attention: {
            conflict: 2,
            held: 1,
            unshareable: 0,
            failed: 0,
            offline: 0,
          },
          lastConfirmedAt: Date.UTC(2026, 11, 14, 3, 4, 5),
          quotaRetryAt: 9,
          mapProblems: 1,
          routeProblem: true,
          // The two codes of a refused step are counted apart (SHR-DEC-064).
          handoffs: {
            source: "live",
            incoming: 1,
            outgoing: 0,
            entrusted: 2,
            refusedSettled: 2,
            refusedGone: 1,
          },
          // The view of this fixture does not say whether an item can be
          // added (as on the host's device).
          memberAdd: null,
        },
        outbox: {
          byState: { queued: 1, sending: 0, outcome_unknown: 1, blocked: 1 },
          unreadable: 1,
          oldestCreatedAt: 1_000,
        },
      },
      // Linked, but not followed by this tab, and its outbox was not read.
      {
        room: "Zz0Yy1…",
        role: "host",
        link: "event-deleted",
        sync: null,
        outbox: null,
      },
    ]);
  });

  it("tells a session without maps and routes from one without problems", () => {
    const [room] = buildSharingDiagnostics(
      input({ rooms: [view({ maps: undefined, routes: undefined })] }),
    ).rooms;
    expect(room?.sync).toMatchObject({
      mapProblems: null,
      routeProblem: null,
    });
  });

  it("tells a session without handoffs from one without refusals", () => {
    const without = (handoffs: RoomSyncView["handoffs"]) =>
      buildSharingDiagnostics(input({ rooms: [view({ handoffs })] })).rooms[0]
        ?.sync?.handoffs;
    expect(without(undefined)).toBeNull();
    expect(without(null)).toBeNull();
    const kept = view().handoffs;
    expect(
      kept &&
        without({
          ...kept,
          source: "kept",
          refused: { handoff_already_settled: 0, handoff_target_gone: 0 },
        }),
    ).toEqual({
      source: "kept",
      incoming: 1,
      outgoing: 0,
      entrusted: 2,
      refusedSettled: 0,
      refusedGone: 0,
    });
  });

  // SHR-DEC-133：メンバーがアイテムを追加できる状態かどうかと、自分が追加した件数。
  it("reports whether a member can add an item, and how many it added (deleted ones count)", () => {
    const self = {
      uid: SECRETS.uid,
      nickname: SECRETS.nickname,
      addedItemIds: [SECRETS.itemId, "item-2", "item-3"],
    } as unknown as MemberDocument;
    const other = {
      ...member,
      addedItemIds: ["item-9"],
    } as unknown as MemberDocument;
    const of = (patch: Partial<RoomSyncView>) =>
      buildSharingDiagnostics(input({ rooms: [view(patch)] })).rooms[0]?.sync
        ?.memberAdd;
    expect(of({ memberAdd: "own-limit", members: [other, self] })).toEqual({
      state: "own-limit",
      own: 3,
    });
    // The account's own document has not arrived yet.
    expect(of({ memberAdd: "unready", members: [other] })).toEqual({
      state: "unready",
      own: 0,
    });
    // The host's device: the limits do not concern it.
    expect(of({ role: "host", members: [other, self] })).toBeNull();

    const text = formatSharingDiagnostics(
      buildSharingDiagnostics(
        input({
          rooms: [view({ memberAdd: "room-limit", members: [other, self] })],
        }),
      ),
    );
    expect(text).toContain("  アイテムの追加: room-limit / 自分が追加 3件");
    expect(text).not.toContain(SECRETS.itemId);
  });

  it("lists a followed room that has no link", () => {
    const diagnostics = buildSharingDiagnostics(
      input({ links: [], outboxes: new Map() }),
    );
    expect(diagnostics.rooms).toHaveLength(1);
    expect(diagnostics.rooms[0]).toMatchObject({
      room: "Rm7Qx2…",
      link: "none",
      role: "member",
      outbox: null,
    });
  });

  it("holds nothing that names a person, an event or an item", () => {
    const diagnostics = buildSharingDiagnostics(input());
    const outputs = [
      JSON.stringify(diagnostics),
      formatSharingDiagnostics(diagnostics),
    ];
    for (const output of outputs) {
      for (const secret of Object.values(SECRETS))
        expect(output).not.toContain(String(secret));
      // The whole ID of a room is not there either.
      expect(output).not.toContain(ROOM);
      expect(output).not.toContain(OTHER_ROOM);
    }
  });
});

describe("formatSharingDiagnostics", () => {
  it("writes the diagnostics as lines of text", () => {
    const text = formatSharingDiagnostics(buildSharingDiagnostics(input()));
    expect(text.split("\n")).toEqual([
      "共有の診断情報",
      "作成: 2026-12-14T03:10:00.000Z",
      "アプリの版: 87ca1c4",
      "protocol: sharing-fs-v4",
      "共有の部品: running",
      "保存領域: ready",
      "タブの役割: owner",
      "接続: ready",
      "ログイン: signed-in",
      "共有ルーム: 2件",
      "[Rm7Qx2…] 役割: member / 結び付け: linked",
      "  同期: live / 停止の理由: -",
      "  未確定: 3件（うち結果不明 1件） / 送らない記録: 2件",
      "  要確認: conflict 2, held 1, unshareable 0, failed 0, offline 0",
      "  最後のサーバー確認: 2026-12-14T03:04:05.000Z / 上限の待ち: -",
      "  地図の問題: 1件 / 回る順番の問題: あり",
      "  受け渡し: live / 自分宛て 1件 / 自分から 0件 / 受託 2件 / 断られた操作: handoff_already_settled 2, handoff_target_gone 1",
      "  アイテムの追加: -",
      "  保存中の変更: queued 1, sending 0, outcome_unknown 1, blocked 1, unreadable 1 / 最も古いもの: 1970-01-01T00:00:01.000Z",
      "[Zz0Yy1…] 役割: host / 結び付け: event-deleted",
      "  同期: このタブでは送受信していません",
      "  保存中の変更: 読み取れませんでした",
    ]);
  });

  it("writes a stop by the link, and a build without a commit", () => {
    const text = formatSharingDiagnostics(
      buildSharingDiagnostics(
        input({
          appBuildId: "",
          database: null,
          tabRole: null,
          links: [{ roomId: ROOM, state: "linked", role: null }],
          rooms: [
            view({
              phase: "stopped",
              role: null,
              linkStop: "identity-mismatch",
              maps: undefined,
              routes: undefined,
              handoffs: undefined,
            }),
          ],
        }),
      ),
    );
    expect(text).toContain("受け渡し: -");
    expect(text).toContain("アプリの版: -");
    expect(text).toContain("保存領域: -");
    expect(text).toContain("タブの役割: -");
    expect(text).toContain("役割: - / 結び付け: linked");
    expect(text).toContain("同期: stopped / 停止の理由: identity-mismatch");
    expect(text).toContain("地図の問題: - / 回る順番の問題: -");
  });
});
