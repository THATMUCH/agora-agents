import { cleanSteerNotes } from "./busyInput.js";
import { AGENT_NAME } from "./config.js";
import { adminDb } from "./admin.js";
import { healthPatch } from "./orchestratorHealth.js";
import type { Chip } from "./guards.js";
import { inRoom } from "./membership.js";
import { contextFromData } from "./roomContext.js";
import type { RoomGateway, TurnInfo } from "./mcpServer.js";
import { isRoomArchived } from "./roomsLifecycle.js";
import { applySharedChange, boardFromData, rejectedRoomHint } from "./sharedBoard.js";

/**
 * Named room access for a bot. When the bot is a member of an archived room,
 * the answer is `archived` (caller must refuse, not fall back).
 */
export function namedRoomAccess(
  data: { ownerUid?: unknown; botIds?: unknown; archivedAt?: unknown } | undefined,
  ctx: { uid: string; botId: string },
): "open" | "archived" | "foreign" {
  if (!data || data.ownerUid !== ctx.uid || !inRoom(data.botIds, ctx.botId)) return "foreign";
  return isRoomArchived(data) ? "archived" : "open";
}

/**
 * Accès d'UN bot aux salons de SON propriétaire (jamais à ceux d'un autre compte).
 * Le salon visé : celui où le bot a la parole ; sinon celui qu'il nomme ; sinon le plus ancien du compte.
 * Un salon archivé n'est jamais ouvert : ni tour, ni fallback vers un autre salon.
 */
export function firestoreGateway(ctx: { uid: string; botId: string }): RoomGateway {
  const db = adminDb();
  const rooms = db.collection("rooms");
  const mine = () => rooms.where("ownerUid", "==", ctx.uid);

  const openForBot = (data: { ownerUid?: unknown; botIds?: unknown; archivedAt?: unknown } | undefined) =>
    namedRoomAccess(data, ctx) === "open";

  const waitingRoom = async () => {
    const snap = await mine().where("turn.speakerId", "==", ctx.botId).where("turn.state", "==", "waiting_bot").limit(1).get();
    const doc = snap.docs[0] ?? null;
    if (!doc || isRoomArchived(doc.data())) return null;
    return doc;
  };

  const resolveRoom = async (hint?: string) => {
    const wanted = hint?.trim();
    if (wanted) {
      if (!wanted.includes("/")) {
        const byId = await rooms.doc(wanted).get();
        if (byId.exists) {
          const access = namedRoomAccess(byId.data(), ctx);
          // Member of an archived room: refuse, do not fall back to another room.
          if (access === "archived") return null;
          if (access === "open") return byId.ref;
        }
      }
      const membership = (await mine().get()).docs.filter((d) => {
        const access = namedRoomAccess(d.data(), ctx);
        return access === "open" || access === "archived";
      });
      const byName = membership.find((d) => String(d.data().name).toLowerCase() === wanted.toLowerCase());
      if (byName) return namedRoomAccess(byName.data(), ctx) === "open" ? byName.ref : null;
    }
    const waiting = await waitingRoom();
    if (waiting) return waiting.ref;
    // Par défaut : le plus ancien des salons où ce bot est invité.
    const all = (await mine().get()).docs.filter((d) => openForBot(d.data()));
    return all.sort((a, b) => Number(a.data().createdAt ?? 0) - Number(b.data().createdAt ?? 0))[0]?.ref ?? null;
  };

  // A named room that this bot is not in is a refusal, not a fallback to another room.
  const roomForShared = async (hint?: string) => {
    if (hint === undefined) return resolveRoom(undefined);
    const wanted = hint.trim();
    if (rejectedRoomHint(wanted)) return null;
    const byId = await rooms.doc(wanted).get();
    if (byId.exists) {
      const access = namedRoomAccess(byId.data(), ctx);
      if (access === "archived") return null;
      if (access === "open") return byId.ref;
    }
    const membership = (await mine().get()).docs.filter((d) => {
      const access = namedRoomAccess(d.data(), ctx);
      return access === "open" || access === "archived";
    });
    const byName = membership.find((d) => String(d.data().name).toLowerCase() === wanted.toLowerCase());
    if (byName) return namedRoomAccess(byName.data(), ctx) === "open" ? byName.ref : null;
    return null;
  };

  return {
    async getTurn() {
      const w = await waitingRoom();
      if (!w) return null;
      const d = w.data();
      return { ...(d.turn as TurnInfo), roomId: w.id, roomName: String(d.name ?? w.id) };
    },

    async recent(limit, room) {
      const ref = await resolveRoom(room);
      if (!ref) return [];
      const snap = await ref.collection("messages").orderBy("ts", "desc").limit(limit).get();
      return snap.docs
        .map((d) => {
          const data = d.data() as { authorId: string; text: string; ts: number; threadId?: string };
          return {
            id: d.id,
            authorId: data.authorId,
            text: data.text,
            ts: data.ts,
            ...(typeof data.threadId === "string" && data.threadId ? { threadId: data.threadId } : {}),
          };
        })
        .reverse();
    },

    async getMessage(id, room) {
      const ref = await resolveRoom(room);
      if (!ref || !id) return null;
      const snap = await ref.collection("messages").doc(id).get();
      if (!snap.exists) return null;
      const data = snap.data() as { authorId: string; text: string; ts: number; threadId?: string };
      return {
        id: snap.id,
        authorId: data.authorId,
        text: data.text,
        ts: data.ts,
        ...(typeof data.threadId === "string" && data.threadId ? { threadId: data.threadId } : {}),
      };
    },

    async facts(limit, room) {
      const ref = await resolveRoom(room);
      if (!ref) return [];
      const snap = await ref.collection("memory").orderBy("ts", "desc").limit(limit).get();
      return snap.docs.map((d) => ({ text: String(d.data().text), source: String(d.data().source), ...(d.data().kind ? { kind: String(d.data().kind) } : {}) }));
    },

    async skills(room) {
      const ref = await resolveRoom(room);
      if (!ref) return [];
      const snap = await ref.collection("skills").orderBy("ts").limit(50).get();
      return snap.docs.map((d) => ({ name: String(d.data().name ?? ""), description: String(d.data().description ?? ""), owner: String(d.data().owner ?? "human") }));
    },

    // Transaction : on vérifie le tour, on écrit le message et on libère la parole d'un seul bloc.
    async postIfTurn(agentId, text, chips, detail) {
      const w = await waitingRoom();
      if (!w) return false;
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(w.ref);
        const data = snap.data();
        if (!data || isRoomArchived(data)) return false;
        const turn = data.turn as TurnInfo | undefined;
        if (!turn || turn.state !== "waiting_bot" || turn.speakerId !== agentId) return false;
        const threadId = typeof turn.threadId === "string" && turn.threadId ? turn.threadId : undefined;
        tx.set(w.ref.collection("messages").doc(), {
          authorId: agentId,
          kind: "text",
          text,
          ts: Date.now(),
          ...(chips?.length ? { chips } : {}),
          // La consigne de Maestro pour CE tour reste attachée à la réponse (bloc « Consigne de Maestro » du design), le détail aussi.
          ...(turn.instruction ? { instruction: turn.instruction } : {}),
          ...(detail ? { detail } : {}),
          // Bots never invent a thread: they inherit the room turn's threadId when the human started from one.
          ...(threadId ? { threadId } : {}),
        });
        tx.set(w.ref, { turn: { ...turn, speakerId: null } }, { merge: true });
        return true;
      });
    },

    async setActivity(agentId, text) {
      await db.doc(`bots/${agentId}`).update({ activity: text ? { text, ts: Date.now() } : null });
    },

    // Repos déclaré : sur la même fiche que la présence (lu par le moteur de Maestro et par l'interface).
    async getRest(agentId) {
      const d = (await db.doc(`bots/${agentId}`).get()).data();
      const until = Number(d?.restUntil) || 0;
      return until ? { until, reason: String(d?.restReason ?? "") } : null;
    },

    async setRest(agentId, rest) {
      await db.doc(`bots/${agentId}`).update({ restUntil: rest?.until ?? null, restReason: rest?.reason || null });
    },

    // Présence réelle : chaque appel du bot l'écrit sur sa fiche (visible dans tous les salons du compte).
    async touch(agentId) {
      await db.doc(`bots/${agentId}`).update({ lastSeen: Date.now() });
    },

    async addFact(_agentId, text, source, room, kind) {
      const ref = await resolveRoom(room);
      if (!ref) throw new Error("Aucun salon.");
      await ref.collection("memory").add({ text, source, ts: Date.now(), ...(kind ? { kind } : {}) });
    },

    async context(room) {
      const ref = await resolveRoom(room);
      if (!ref) return null;
      const raw = (await ref.get()).data()?.context;
      return raw ? contextFromData(raw) : null;
    },

    async rules(room) {
      const ref = await resolveRoom(room);
      if (!ref) return [];
      // Pas d'index composite : on lit les 100 derniers faits et on garde les règles durables.
      const snap = await ref.collection("memory").orderBy("ts", "desc").limit(100).get();
      return snap.docs.filter((d) => d.data().kind === "rule").map((d) => String(d.data().text)).slice(0, 10);
    },

    async botNames() {
      const snap = await db.collection("bots").where("ownerUid", "==", ctx.uid).get();
      return Object.fromEntries(snap.docs.map((d) => [d.id, String(d.data().name ?? d.id)]));
    },

    async readShared(room) {
      const ref = await roomForShared(room);
      if (!ref) return null;
      return boardFromData((await ref.get()).data()?.shared);
    },

    // The transaction only replaces `shared`. It does not add a message, so the orchestrator does not take a turn.
    async mutateShared(room, change) {
      const ref = await roomForShared(room);
      if (!ref) return { ok: false, code: "room", error: "Aucun salon pour ce bot." };
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const data = snap.data();
        if (!snap.exists || data?.ownerUid !== ctx.uid || isRoomArchived(data) || !inRoom(data?.botIds, ctx.botId)) {
          return { ok: false, code: "room" as const, error: "Ce salon ne t'est pas ouvert." };
        }
        const applied = applySharedChange(data?.shared, change);
        if (!applied.ok) return applied;
        tx.update(ref, { shared: applied.stored });
        return { ok: true as const, board: applied.board };
      });
    },

    async takeSteers(agentId) {
      const w = await waitingRoom();
      if (!w) return [];
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(w.ref);
        const data = snap.data();
        if (!data || isRoomArchived(data)) return [];
        const turn = data.turn as { state?: string; speakerId?: string | null; steers?: unknown } | undefined;
        if (!turn || turn.state !== "waiting_bot" || turn.speakerId !== agentId) return [];
        const steers = cleanSteerNotes(turn.steers);
        if (!steers.length) return [];
        tx.update(w.ref, { "turn.steers": [] });
        return steers;
      });
    },
  };
}

/** Note l'état de l'IA du compte (affiché sur Maestro). Ne doit jamais faire échouer l'appel qui l'utilise. */
export async function recordOrchestratorHealth(uid: string, ok: boolean, error?: string): Promise<void> {
  try {
    await adminDb().doc(`users/${uid}`).set({ orchestrator: healthPatch(ok, Date.now(), error) }, { merge: true });
  } catch (e) {
    console.error(`Suivi de l'état de ${AGENT_NAME} impossible`, e);
  }
}
