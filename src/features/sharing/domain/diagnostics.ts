/**
 * The diagnostics of sharing (SHR-NFR-005, design chapter 16): what a user can
 * read out or copy when something does not work. Pure: no clock, no network,
 * no storage.
 *
 * Only versions, states, counts, times and stable codes are put in. Never a
 * token, an invite, an account's identifier, a nickname, an event's name, or
 * anything of an item. A room is named by the first characters of its ID,
 * which tell two rooms of a device apart and open nothing.
 */
import type { OutboxState, RoomLinkRecord } from "../types";
import { readOutboxRecord } from "./outbox";
import type { RoomSyncView, SyncAttentionKind } from "./syncState";

/** How much of a room's ID is shown. */
const ROOM_ID_SHOWN = 6;

export const shortRoomId = (roomId: string): string =>
  roomId.length > ROOM_ID_SHOWN ? `${roomId.slice(0, ROOM_ID_SHOWN)}…` : roomId;

export interface SharingDiagnosticsInput {
  /** When the diagnostics are made (milliseconds). */
  now: number;
  /** The commit the app was built from; empty when the build has none. */
  appBuildId: string;
  protocolVersion: string;
  /** The states below are the stable names the code itself uses. */
  bridgeStatus: string;
  /** Null: the local half of sharing has not started. */
  database: string | null;
  tabRole: string | null;
  connection: string;
  authStatus: string;
  links: readonly Pick<RoomLinkRecord, "roomId" | "state" | "role">[];
  /** The rooms this tab follows. */
  rooms: readonly RoomSyncView[];
  /** The stored outbox of each linked room, as the database returned it. */
  outboxes: ReadonlyMap<string, readonly unknown[]>;
}

export interface RoomOutboxDiagnostics {
  byState: Readonly<Record<OutboxState, number>>;
  /** Records this version cannot read; they are never sent. */
  unreadable: number;
  /** When the oldest readable record was made; null without one. */
  oldestCreatedAt: number | null;
}

export interface RoomDiagnostics {
  room: string;
  role: string | null;
  link: string;
  /** Null: this tab does not follow the room. */
  sync: {
    phase: string;
    stopCode: string | null;
    linkStop: string | null;
    pending: number;
    unknown: number;
    isolated: number;
    attention: Readonly<Record<SyncAttentionKind, number>>;
    lastConfirmedAt: number | null;
    quotaRetryAt: number | null;
    /** Null where the session does not share maps and routes. */
    mapProblems: number | null;
    routeProblem: boolean | null;
    /**
     * The handoffs: where the lists come from, how many there are, and how
     * many steps of this account were refused in this session, by the code
     * that tells why (SHR-DEC-064). Null where the session follows none or
     * knows nothing of them yet.
     */
    handoffs: {
      source: string;
      incoming: number;
      outgoing: number;
      entrusted: number;
      refusedSettled: number;
      refusedGone: number;
    } | null;
    /**
     * Adding items as a member who is not the host (SHR-ADD-005): whether the
     * device can add one now, by the state's name, and how many this account
     * has added (deleted ones count: that is what the limit counts). Null on
     * the host's device, which the limits do not concern.
     */
    memberAdd: { state: string; own: number } | null;
  } | null;
  /** Null: the stored outbox could not be read. */
  outbox: RoomOutboxDiagnostics | null;
}

export interface SharingDiagnostics {
  createdAt: number;
  appBuildId: string;
  protocolVersion: string;
  bridgeStatus: string;
  database: string | null;
  tabRole: string | null;
  connection: string;
  authStatus: string;
  rooms: readonly RoomDiagnostics[];
}

const ATTENTION_KINDS: readonly SyncAttentionKind[] = [
  "conflict",
  "held",
  "unshareable",
  "failed",
  "offline",
];

const OUTBOX_STATES: readonly OutboxState[] = [
  "queued",
  "sending",
  "outcome_unknown",
  "blocked",
];

function describeOutbox(
  stored: readonly unknown[],
  roomId: string,
): RoomOutboxDiagnostics {
  const byState: Record<OutboxState, number> = {
    queued: 0,
    sending: 0,
    outcome_unknown: 0,
    blocked: 0,
  };
  let unreadable = 0;
  let oldestCreatedAt: number | null = null;
  for (const value of stored) {
    const record = readOutboxRecord(value, roomId);
    if (!record) {
      unreadable += 1;
      continue;
    }
    byState[record.state] += 1;
    if (oldestCreatedAt === null || record.createdAt < oldestCreatedAt)
      oldestCreatedAt = record.createdAt;
  }
  return { byState, unreadable, oldestCreatedAt };
}

function describeSync(
  view: RoomSyncView,
): NonNullable<RoomDiagnostics["sync"]> {
  const attention: Record<SyncAttentionKind, number> = {
    conflict: 0,
    held: 0,
    unshareable: 0,
    failed: 0,
    offline: 0,
  };
  for (const entry of view.attention) attention[entry.kind] += 1;
  return {
    phase: view.phase,
    stopCode: view.stopCode,
    linkStop: view.linkStop,
    pending: view.pendingCount,
    unknown: view.unknownCount,
    isolated: view.isolatedCount,
    attention,
    lastConfirmedAt: view.lastConfirmedAt,
    quotaRetryAt: view.quotaRetryAt,
    mapProblems: view.maps ? view.maps.problems.length : null,
    routeProblem: view.routes ? view.routes.problem !== null : null,
    handoffs: view.handoffs
      ? {
          source: view.handoffs.source,
          incoming: view.handoffs.incoming.length,
          outgoing: view.handoffs.outgoing.length,
          entrusted: view.handoffs.entrusted.length,
          refusedSettled: view.handoffs.refused.handoff_already_settled,
          refusedGone: view.handoffs.refused.handoff_target_gone,
        }
      : null,
    memberAdd:
      view.memberAdd === undefined
        ? null
        : {
            state: view.memberAdd,
            own:
              view.members.find((member) => member.uid === view.uid)
                ?.addedItemIds.length ?? 0,
          },
  };
}

export function buildSharingDiagnostics(
  input: SharingDiagnosticsInput,
): SharingDiagnostics {
  // A room this tab follows without a link is not expected; it is listed all
  // the same, so that the diagnostics show it.
  const roomIds = [
    ...new Set([
      ...input.links.map((link) => link.roomId),
      ...input.rooms.map((room) => room.roomId),
    ]),
  ];
  return {
    createdAt: input.now,
    appBuildId: input.appBuildId,
    protocolVersion: input.protocolVersion,
    bridgeStatus: input.bridgeStatus,
    database: input.database,
    tabRole: input.tabRole,
    connection: input.connection,
    authStatus: input.authStatus,
    rooms: roomIds.map((roomId) => {
      const link = input.links.find((entry) => entry.roomId === roomId);
      const view = input.rooms.find((entry) => entry.roomId === roomId);
      const stored = input.outboxes.get(roomId);
      return {
        room: shortRoomId(roomId),
        role: link?.role ?? view?.role ?? null,
        link: link?.state ?? "none",
        sync: view ? describeSync(view) : null,
        outbox: stored ? describeOutbox(stored, roomId) : null,
      };
    }),
  };
}

const time = (value: number | null): string =>
  value === null ? "-" : new Date(value).toISOString();
const text = (value: string | null): string => value ?? "-";

/** The diagnostics as lines of text, for the screen and for copying. */
export function formatSharingDiagnostics(
  diagnostics: SharingDiagnostics,
): string {
  const lines = [
    "共有の診断情報",
    `作成: ${time(diagnostics.createdAt)}`,
    `アプリの版: ${diagnostics.appBuildId || "-"}`,
    `protocol: ${diagnostics.protocolVersion}`,
    `共有の部品: ${diagnostics.bridgeStatus}`,
    `保存領域: ${text(diagnostics.database)}`,
    `タブの役割: ${text(diagnostics.tabRole)}`,
    `接続: ${diagnostics.connection}`,
    `ログイン: ${diagnostics.authStatus}`,
    `共有ルーム: ${diagnostics.rooms.length}件`,
  ];
  for (const room of diagnostics.rooms) {
    lines.push(
      `[${room.room}] 役割: ${text(room.role)} / 結び付け: ${room.link}`,
    );
    if (room.sync) {
      const { sync } = room;
      lines.push(
        `  同期: ${sync.phase} / 停止の理由: ${text(sync.stopCode ?? sync.linkStop)}`,
        `  未確定: ${sync.pending}件（うち結果不明 ${sync.unknown}件） / 送らない記録: ${sync.isolated}件`,
        `  要確認: ${ATTENTION_KINDS.map(
          (kind) => `${kind} ${sync.attention[kind]}`,
        ).join(", ")}`,
        `  最後のサーバー確認: ${time(sync.lastConfirmedAt)} / 上限の待ち: ${time(sync.quotaRetryAt)}`,
        `  地図の問題: ${sync.mapProblems ?? "-"}${
          sync.mapProblems === null ? "" : "件"
        } / 回る順番の問題: ${
          sync.routeProblem === null ? "-" : sync.routeProblem ? "あり" : "なし"
        }`,
        sync.handoffs
          ? `  受け渡し: ${sync.handoffs.source} / 自分宛て ${sync.handoffs.incoming}件 / 自分から ${sync.handoffs.outgoing}件 / 受託 ${sync.handoffs.entrusted}件 / 断られた操作: handoff_already_settled ${sync.handoffs.refusedSettled}, handoff_target_gone ${sync.handoffs.refusedGone}`
          : "  受け渡し: -",
        sync.memberAdd
          ? `  アイテムの追加: ${sync.memberAdd.state} / 自分が追加 ${sync.memberAdd.own}件`
          : "  アイテムの追加: -",
      );
    } else lines.push("  同期: このタブでは送受信していません");
    if (room.outbox) {
      const { outbox } = room;
      lines.push(
        `  保存中の変更: ${OUTBOX_STATES.map(
          (state) => `${state} ${outbox.byState[state]}`,
        ).join(
          ", ",
        )}, unreadable ${outbox.unreadable} / 最も古いもの: ${time(outbox.oldestCreatedAt)}`,
      );
    } else lines.push("  保存中の変更: 読み取れませんでした");
  }
  return lines.join("\n");
}
