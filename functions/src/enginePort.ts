import { adminDb } from "./admin.js";
import { inRoom } from "./membership.js";
import { contextFromData } from "./roomContext.js";
import { boardFromData } from "./sharedBoard.js";
import { TASK_STATUSES, type PlanOps, type PlanTask, type TaskStatus } from "./plan.js";
import { IDLE_TURN, type BotInfo, type Msg, type RoomPort, type Turn } from "./engine.js";

const asTurn = (raw: unknown): Turn => ({ ...IDLE_TURN, ...((raw as Partial<Turn> | undefined) ?? {}) });

/** Le salon `roomId` du compte `uid`, vu par le moteur de Maestro. Mises à jour du tour par champs (jamais l'objet entier). */
export function roomPort(roomId: string, uid: string): RoomPort {
  const db = adminDb();
  const ref = db.doc(`rooms/${roomId}`);

  return {
    async turn() {
      return asTurn((await ref.get()).data()?.turn);
    },

    async update(fn) {
      return db.runTransaction(async (tx) => {
        const current = asTurn((await tx.get(ref)).data()?.turn);
        const patch = fn(current);
        if (!patch) return null;
        tx.update(ref, Object.fromEntries(Object.entries(patch).map(([k, v]) => [`turn.${k}`, v])));
        return { ...current, ...patch };
      });
    },

    async messages(): Promise<Msg[]> {
      const snap = await ref.collection("messages").orderBy("ts", "desc").limit(60).get();
      return snap.docs.reverse().map((d) => {
        const data = d.data();
        const threadId = typeof data.threadId === "string" && data.threadId ? data.threadId : undefined;
        return {
          id: d.id,
          authorId: String(data.authorId),
          kind: String(data.kind ?? "text"),
          text: String(data.text ?? ""),
          ts: Number(data.ts) || 0,
          chips: Array.isArray(data.chips) ? data.chips.map((c: { kind?: unknown; label?: unknown }) => ({ kind: String(c.kind), label: String(c.label) })) : undefined,
          ...(threadId ? { threadId } : {}),
        };
      });
    },

    async message(id) {
      if (!id) return null;
      const snap = await ref.collection("messages").doc(id).get();
      if (!snap.exists) return null;
      const data = snap.data()!;
      const threadId = typeof data.threadId === "string" && data.threadId ? data.threadId : undefined;
      return {
        id: snap.id,
        authorId: String(data.authorId),
        kind: String(data.kind ?? "text"),
        text: String(data.text ?? ""),
        ts: Number(data.ts) || 0,
        chips: Array.isArray(data.chips) ? data.chips.map((c: { kind?: unknown; label?: unknown }) => ({ kind: String(c.kind), label: String(c.label) })) : undefined,
        ...(threadId ? { threadId } : {}),
      };
    },

    async bots(): Promise<BotInfo[]> {
      // Seulement les bots invités dans CE salon (liste `botIds` ; sans liste : tous les bots du compte).
      const [snap, room] = await Promise.all([db.collection("bots").where("ownerUid", "==", uid).get(), ref.get()]);
      const botIds = room.data()?.botIds;
      return snap.docs.filter((d) => inRoom(botIds, d.id)).map((d) => {
        const data = d.data();
        const mode = data.mode === "api" ? "api" as const : "mcp" as const;
        return {
          id: d.id,
          name: String(data.name ?? d.id),
          role: String(data.subtitle ?? ""),
          lastSeen: Number(data.lastSeen) || 0,
          activityTs: Number(data.activity?.ts) || 0,
          activity: String(data.activity?.text ?? ""),
          restUntil: Number(data.restUntil) || 0,
          restReason: String(data.restReason ?? ""),
          mode,
          hasApiKey: mode === "api" ? !!data.hasApiKey : undefined,
        };
      });
    },

    async post(m) {
      const turn = asTurn((await ref.get()).data()?.turn);
      const threadId = m.threadId || turn.threadId || undefined;
      await ref.collection("messages").add({
        authorId: "orchestrator",
        kind: m.kind,
        text: m.text,
        ts: Date.now(),
        ...(m.status ? { status: m.status } : {}),
        ...(threadId ? { threadId } : {}),
      });
    },

    async postHuman(m) {
      const turn = asTurn((await ref.get()).data()?.turn);
      const threadId = m.threadId || turn.threadId || undefined;
      const ts = typeof m.ts === "number" && Number.isFinite(m.ts) ? m.ts : Date.now();
      const queuedAt = typeof m.queuedAt === "number" && Number.isFinite(m.queuedAt) ? m.queuedAt : undefined;
      await ref.collection("messages").doc(m.id).set({
        authorId: "human",
        authorUid: m.authorUid,
        kind: "text",
        text: m.text,
        ts,
        ...(queuedAt !== undefined ? { queuedAt } : {}),
        ...(m.targets?.length ? { targets: m.targets } : {}),
        ...(threadId ? { threadId } : {}),
      });
    },

    async tasks(): Promise<PlanTask[]> {
      const snap = await ref.collection("tasks").orderBy("createdAt").limit(60).get();
      return snap.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          title: String(x.title ?? ""),
          owner: String(x.owner ?? "human"),
          status: (TASK_STATUSES.includes(x.status) ? x.status : "todo") as TaskStatus,
          branch: x.branch ? String(x.branch) : null,
          updatedAt: Number(x.updatedAt) || 0,
        };
      });
    },

    async saveTasks(ops: PlanOps) {
      const batch = db.batch();
      const now = Date.now();
      for (const t of ops.create) batch.set(ref.collection("tasks").doc(), { ...t, createdAt: now, updatedAt: now });
      for (const u of ops.update) batch.update(ref.collection("tasks").doc(u.id), { ...u.patch, updatedAt: now });
      await batch.commit();
    },

    async context() {
      const raw = (await ref.get()).data()?.context;
      return raw ? contextFromData(raw) : null;
    },

    async sharedNote() {
      return boardFromData((await ref.get()).data()?.shared).note;
    },

    async rules() {
      const snap = await ref.collection("memory").orderBy("ts", "desc").limit(100).get();
      return snap.docs.filter((d) => d.data().kind === "rule").map((d) => String(d.data().text)).slice(0, 10);
    },

    async addFact(f) {
      await ref.collection("memory").add({ ...f, ts: Date.now() });
    },
  };
}
