/**
 * Two requests that reach the server at the same moment (verification plan
 * 8.4), against the repository's own rules in the Firestore emulator: the end
 * of a room and a member's purchase record, a new invite and a join with the
 * old one, a member that leaves or is taken out while its own change is on
 * the way. Which request wins is not decided here. Whichever does, the server
 * must be left in one of the states the protocol allows, and a retry of the
 * request that lost must change nothing. Run with
 * `npm run test:sharing-client`; without the emulator the suite is skipped.
 * Synthetic data only.
 */
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  setLogLevel,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import type { InviteDocument } from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import type { ItemOperation } from "../domain/syncOperations";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  closeRoom,
  createRoom,
  issueInvite,
  joinRoom,
  leaveRoom,
  listRoomInvites,
  removeMember,
  revokeRoomInvites,
  type RoomServiceContext,
} from "./roomService";
import type { SharingServerApi } from "./sharingServerApi";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: "1日目",
    block: "あ",
    number: `${index}a`,
    title: `新刊${index}`,
    price: 500,
    purchaseStatus: "None",
    quantity: 1,
    remarks: "",
  }));

/**
 * Which of the two requests starts first, and by how many milliseconds. Each
 * race runs once for every entry, so both orders reach the server.
 */
const HEAD_STARTS: ReadonlyArray<readonly [first: number, second: number]> = [
  [0, 0],
  [0, 0],
  [15, 0],
  [0, 15],
  [60, 0],
  [0, 60],
];

const later = <T>(ms: number, work: () => Promise<T>): Promise<T> =>
  new Promise<void>((resolve) => setTimeout(resolve, ms)).then(work);

describe.skipIf(!emulatorHost)(
  "requests that race under the real rules",
  () => {
    let environment: RulesTestEnvironment;

    const admin = async (work: (db: Firestore) => Promise<void>) =>
      environment.withSecurityRulesDisabled((context) =>
        work(context.firestore() as unknown as Firestore),
      );
    const read = async (path: string) => {
      let data: Record<string, unknown> | undefined;
      await admin(async (db) => {
        data = (await getDoc(doc(db, path))).data();
      });
      return data;
    };
    const idsOf = async (path: string) => {
      let ids: string[] = [];
      await admin(async (db) => {
        ids = (await getDocs(collection(db, path))).docs.map(
          (entry) => entry.id,
        );
      });
      return ids;
    };
    const setGate = () =>
      admin((db) =>
        setDoc(doc(db, "sharingConfig/runtime"), {
          protocolVersions: ["sharing-fs-v1"],
          createEnabled: true,
          joinEnabled: true,
          writesEnabled: true,
          reason: "test",
          updatedAt: Timestamp.now(),
        }),
      );
    /** A connection of its own, as a device has. */
    const serverOf = (uid: string): SharingServerApi =>
      createFirebaseSharingApi(
        environment
          .authenticatedContext(uid)
          .firestore() as unknown as Firestore,
      );
    const contextOf = (
      uid: string,
      server: SharingServerApi = serverOf(uid),
    ): RoomServiceContext => ({
      server,
      uid,
      now: Date.now,
      random: (length) => crypto.getRandomValues(new Uint8Array(length)),
    });
    /** An open room of `host` with its invite, and `member` in it. */
    const roomWithMember = async (host: RoomServiceContext) => {
      const created = await createRoom(host, {
        eventLabel: "夏の即売会",
        items: items(3),
        nickname: "ほすと",
      });
      const invite = await issueInvite(host, created.roomId);
      const member = contextOf("member");
      await joinRoom(member, invite.inviteId, "めんばー");
      return { roomId: created.roomId, invite, member };
    };
    /** The member records a purchase of `item-0`, which it knows at version 1. */
    const purchase = (operationId: string): ItemOperation => ({
      kind: "purchase",
      operationId,
      itemId: "item-0",
      expectedVersion: 1,
      fields: {
        purchaseStatus: "Purchased",
        limitedPurchasedQuantity: null,
        price: 700,
        remarks: "",
      },
    });
    /** The failure of a request the server refused, by its stable code. */
    const refusalOf = (
      result: PromiseSettledResult<unknown>,
    ): string | null => {
      if (result.status === "fulfilled") return null;
      expect(result.reason).toBeInstanceOf(SharingServerError);
      return (result.reason as SharingServerError).code;
    };

    beforeAll(async () => {
      setLogLevel("silent");
      environment = await initializeTestEnvironment({
        projectId: process.env.GCLOUD_PROJECT ?? "demo-esp-sharing",
        firestore: {
          rules: readFileSync(
            new URL("../../../../firebase/firestore.rules", import.meta.url),
            "utf8",
          ),
        },
      });
    });
    afterAll(async () => {
      await environment.cleanup();
    });
    beforeEach(async () => {
      await environment.clearFirestore();
      await setGate();
    });

    // 検証計画8.4：room終了とitem mutationの競合。
    it("leaves no item behind when the host ends the room while a member records a purchase", async () => {
      const outcomes = new Set<string>();
      for (const [index, [closeAfter, writeAfter]] of HEAD_STARTS.entries()) {
        await environment.clearFirestore();
        await setGate();
        const host = contextOf("host");
        const { roomId, member } = await roomWithMember(host);
        const operation = purchase(`race-close-${index}`);

        const [closed, written] = await Promise.allSettled([
          later(closeAfter, () => closeRoom(host, roomId)),
          later(writeAfter, () =>
            member.server.commitItemOperations(roomId, "member", [operation]),
          ),
        ]);

        // The room ends whatever the member's request did.
        expect(closed.status).toBe("fulfilled");
        expect((await read(`sharingRooms/${roomId}`))?.status).toBe("closed");
        // The purchase was either written before the end (and then deleted with
        // the room's content) or refused. It is never left on the server.
        const refusal = refusalOf(written);
        if (written.status === "fulfilled")
          expect(written.value.map((entry) => entry.outcome)).toEqual([
            "applied",
          ]);
        outcomes.add(refusal ?? "applied");
        expect(await idsOf(`sharingRooms/${roomId}/items`)).toEqual([]);
        expect(await idsOf(`sharingRooms/${roomId}/members`)).toEqual([]);
        expect(await idsOf("sharingInvites")).toEqual([]);

        // The device tries once more with the same ID: nothing comes back.
        const retried = await Promise.allSettled([
          member.server.commitItemOperations(roomId, "member", [operation]),
        ]);
        expect(retried[0].status).toBe("rejected");
        expect(await idsOf(`sharingRooms/${roomId}/items`)).toEqual([]);
      }
      // Recorded for the reader of the run; the order is not forced.
      console.info(`[races] end of the room vs purchase: ${[...outcomes]}`);
    }, 120_000);

    // 検証計画8.4：招待の再発行とjoinの競合。
    it("lets a join with the old invite either finish whole or leave nothing, while the host makes a new invite", async () => {
      const outcomes = new Set<string>();
      const hostOutcomes = new Set<string>();
      for (const [index, [replaceAfter, joinAfter]] of HEAD_STARTS.entries()) {
        await environment.clearFirestore();
        await setGate();
        const host = contextOf("host");
        const created = await createRoom(host, {
          eventLabel: "夏の即売会",
          items: items(2),
          nickname: "ほすと",
        });
        const roomId = created.roomId;
        const old = await issueInvite(host, roomId);
        const guest = contextOf("guest");

        const [replaced, joined] = await Promise.allSettled([
          later(replaceAfter, async () => {
            await revokeRoomInvites(host, roomId);
            return issueInvite(host, roomId);
          }),
          later(joinAfter, () =>
            joinRoom(guest, old.inviteId, `げすと${index}`),
          ),
        ]);

        // The host's side. The old invites are deleted first, and that is not
        // refused. Making the new one can be: its rule reads the room, and in
        // the emulator that read fails when the join's write to the room
        // lands at the same moment (the server then reports a refusal; the
        // sender of item operations sends again for the same reason,
        // sharingSync.ts). `issueInvite` reads the room again and sends the
        // invite once more, so the host normally gets the new invite. When
        // the second try is refused too, the host is told, nothing is half
        // done, and making the invite again works. Whether a real project
        // answers the same way is not known from here.
        const hostRefusal = refusalOf(replaced);
        hostOutcomes.add(hostRefusal ?? "made");
        let fresh: InviteDocument;
        if (replaced.status === "fulfilled") fresh = replaced.value;
        else {
          expect(hostRefusal).toBe("not_authorized");
          expect(await idsOf("sharingInvites")).toEqual([]);
          fresh = await issueInvite(host, roomId);
        }
        // Only the new invite is left.
        expect(await idsOf("sharingInvites")).toEqual([fresh.inviteId]);
        expect(
          (await listRoomInvites(host, roomId)).map(
            (invite) => invite.inviteId,
          ),
        ).toEqual([fresh.inviteId]);

        const room = await read(`sharingRooms/${roomId}`);
        const members = await idsOf(`sharingRooms/${roomId}/members`);
        const proofs = await idsOf(`sharingRooms/${roomId}/joinProofs`);
        const lists = await read("sharingUsers/guest");
        const refusal = refusalOf(joined);
        outcomes.add(refusal ?? "joined");
        if (refusal === null) {
          // Joined before the old invite was gone: every part of the join is
          // there.
          expect(room?.memberUids).toEqual(["host", "guest"]);
          expect(members.sort()).toEqual(["guest", "host"]);
          expect(proofs).toContain("guest");
          expect(lists?.joinedRoomIds).toEqual([roomId]);
        } else {
          // Refused: no part of the join is there, and the reason names the
          // invite.
          expect(["invite_invalid", "invite_expired"]).toContain(refusal);
          expect(room?.memberUids).toEqual(["host"]);
          expect(members).toEqual(["host"]);
          expect(proofs).not.toContain("guest");
          expect(lists?.joinedRoomIds ?? []).toEqual([]);
          // The old invite stays unusable, and the new one works.
          await expect(
            joinRoom(guest, old.inviteId, "げすと"),
          ).rejects.toMatchObject({ code: "invite_invalid" });
          await joinRoom(guest, fresh.inviteId, "げすと");
          expect((await read(`sharingRooms/${roomId}`))?.memberUids).toEqual([
            "host",
            "guest",
          ]);
        }
      }
      console.info(
        `[races] new invite vs join: ${[...outcomes]}; the host's side: ${[...hostOutcomes]}`,
      );
    }, 120_000);

    /**
     * A member's change is on its way while the member stops being one. The
     * change is applied at most once, and not at all after the member is out.
     */
    const memberGoesWhileSending = async (
      label: string,
      go: (
        host: RoomServiceContext,
        member: RoomServiceContext,
        roomId: string,
      ) => Promise<void>,
    ) => {
      const outcomes = new Set<string>();
      for (const [index, [goAfter, writeAfter]] of HEAD_STARTS.entries()) {
        await environment.clearFirestore();
        await setGate();
        const host = contextOf("host");
        const { roomId, member } = await roomWithMember(host);
        const operation = purchase(`race-${label}-${index}`);

        const [gone, written] = await Promise.allSettled([
          later(goAfter, () => go(host, member, roomId)),
          later(writeAfter, () =>
            member.server.commitItemOperations(roomId, "member", [operation]),
          ),
        ]);

        expect(gone.status).toBe("fulfilled");
        const room = await read(`sharingRooms/${roomId}`);
        expect(room?.status).toBe("open");
        expect(room?.memberUids).toEqual(["host"]);
        expect(await idsOf(`sharingRooms/${roomId}/members`)).toEqual(["host"]);

        const refusal = refusalOf(written);
        outcomes.add(refusal ?? "applied");
        const item = await read(`sharingRooms/${roomId}/items/item-0`);
        if (refusal === null) {
          // It arrived while the account was still a member: applied once.
          expect(item).toMatchObject({
            purchaseStatus: "Purchased",
            price: 700,
            rowVersion: 2,
            lastOperationId: operation.operationId,
            purchaseUpdatedByUid: "member",
          });
        } else {
          expect(item).toMatchObject({ purchaseStatus: "None", rowVersion: 1 });
        }

        // The device still holds the operation and sends it again: the server
        // refuses it, and the item stays as the race left it.
        const retried = await Promise.allSettled([
          member.server.commitItemOperations(roomId, "member", [operation]),
        ]);
        expect(retried[0].status).toBe("rejected");
        expect(await read(`sharingRooms/${roomId}/items/item-0`)).toEqual(item);
        // The rest of the room is as it was.
        expect(await read(`sharingRooms/${roomId}/items/item-1`)).toMatchObject(
          {
            purchaseStatus: "None",
            rowVersion: 1,
          },
        );
      }
      console.info(`[races] ${label} vs purchase: ${[...outcomes]}`);
    };

    // 検証計画8.4：member退出とoutboxの送信の競合。
    it("applies a member's purchase at most once when the member leaves while it is being sent", async () => {
      await memberGoesWhileSending("leave", (_host, member, roomId) =>
        leaveRoom(member, roomId),
      );
      // The account's own list no longer names the room.
      expect((await read("sharingUsers/member"))?.joinedRoomIds).toEqual([]);
    }, 120_000);

    // 検証計画8.4：hostによるremoveと、対象memberの送信の競合。
    it("applies a member's purchase at most once when the host takes the member out while it is being sent", async () => {
      await memberGoesWhileSending("remove", (host, _member, roomId) =>
        removeMember(host, roomId, "member"),
      );
    }, 120_000);
  },
);
