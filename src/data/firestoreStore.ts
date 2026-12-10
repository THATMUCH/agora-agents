import { collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "../firebase";
import type { BusyInputMode, MemoryFact, MemoryFactKind, Message, RoomState, Skill, Task } from "../types";
import { ORCHESTRATOR, botAgent } from "./agents";
import { APPROVAL_WINDOW, approvalFromData, type RoomApproval } from "./approvals";
import { resolveApproval } from "./approvalsApi";
import { normalizeBusyInputDefault } from "./busyInput";
import { hasMoreMessages, MESSAGE_WINDOW, newestFirstToChronological, nextMessageLimit } from "./messageWindow";
import { roomBots, type RoomBotIds } from "./membership";
import { cleanTask, TASK_STATUSES, type TaskInput } from "./plan";
import { cleanContext, contextFromData, emptyContext, type ContextInput } from "./roomContext";
import { busySendErrorMessage, busySendFailureAction } from "./busySend";
import { interruptRoomRemote, sendWhileBusyRemote } from "./roomsApi";
import { saveSharedNoteRemote } from "./sharedApi";
import { boardFromData, emptyBoard } from "./sharedBoard";
import { cleanSkill, type SkillInput } from "./skills";
import { messagesForCommit } from "./messageReconciliation";
import type { RoomStore } from "./store";
import { messageForPostFailure } from "./postFailure";


/**
 * Même interface que MemoryRoomStore ; les écritures sont visibles localement tout de suite (cache Firestore).
 * Un store = un salon d'un compte. Les bots et la présence viennent des fiches de bots du compte (`bots`).
 */
export class FirestoreRoomStore implements RoomStore {
  private state: RoomState = {
    context: emptyContext(),
    shared: emptyBoard(),
    agents: [ORCHESTRATOR],
    accountBots: [],
    roomBotIds: null,
    messages: [],
    memory: [],
    skills: [],
    tasks: [],
    approvals: [],
    presence: {},
    turn: { state: "idle", speakerId: null, turnsSinceHuman: 0 },
  };
  private listeners = new Set<() => void>();
  private uid: string;
  private roomId;
  private roomRef;
  private messagesCol;
  private memoryCol;
  private skillsCol;
  private tasksCol;
  private allBots: RoomState["accountBots"] = [];
  private botIds: RoomBotIds = null;

  private onError: (e: Error) => void;
  private messageLimit = MESSAGE_WINDOW;
  private stopMessages: (() => void) | null = null;

  /**
   * Les `messageLimit` messages les PLUS RÉCENTS (tri décroissant), remis dans l'ordre chronologique. Trier par ordre
   * croissant montrait les plus anciens : dans un salon actif, les nouveaux messages devenaient invisibles.
   * « Charger les messages plus anciens » agrandit simplement la fenêtre : même requête, limite plus grande
   * (ça marche pareil avec Firestore et avec le salon local, et aucun message n'est sauté).
   */
  private watchMessages(onFirst?: () => void, onFail?: () => void) {
    this.stopMessages?.();
    const limitNow = this.messageLimit;
    this.stopMessages = onSnapshot(
      query(this.messagesCol, orderBy("ts", "desc"), limit(limitNow)),
      (s) => {
        // Une réponse arrivée après un nouveau changement de fenêtre est ignorée.
        if (limitNow !== this.messageLimit) return;
        this.commit({
          messages: newestFirstToChronological(s.docs.map((d) => ({ ...(d.data() as Message), id: d.id }))),
          hasOlderMessages: hasMoreMessages(s.docs.length, limitNow),
        });
        onFirst?.();
      },
      (e) => {
        this.onError(e);
        onFail?.();
      },
    );
  }

  loadOlderMessages(): Promise<boolean> {
    if (!this.state.hasOlderMessages) return Promise.resolve(false);
    this.messageLimit = nextMessageLimit(this.messageLimit);
    return new Promise((resolve) => {
      this.watchMessages(
        () => resolve(!!this.state.hasOlderMessages),
        () => resolve(false),
      );
    });
  }

  constructor(uid: string, roomId: string, onError: (e: Error) => void = console.error) {
    this.uid = uid;
    this.roomId = roomId;
    this.roomRef = doc(db, "rooms", roomId);
    this.messagesCol = collection(this.roomRef, "messages");
    this.memoryCol = collection(this.roomRef, "memory");
    this.skillsCol = collection(this.roomRef, "skills");
    this.tasksCol = collection(this.roomRef, "tasks");
    const { roomRef, messagesCol, memoryCol } = this;
    this.onError = onError;
    this.watchMessages();
    onSnapshot(
      query(memoryCol, orderBy("ts", "desc"), limit(100)),
      (s) => this.commit({ memory: s.docs.map((d) => ({ ...(d.data() as MemoryFact), id: d.id })) }),
      onError,
    );
    onSnapshot(
      query(this.skillsCol, orderBy("ts")),
      (s) =>
        this.commit({
          skills: s.docs.map((d) => {
            const x = d.data();
            return { id: d.id, name: String(x.name ?? ""), description: String(x.description ?? ""), owner: String(x.owner ?? "human"), ts: Number(x.ts) || 0 } satisfies Skill;
          }),
        }),
      onError,
    );
    onSnapshot(
      query(this.tasksCol, orderBy("createdAt")),
      (s) =>
        this.commit({
          tasks: s.docs.map((d) => {
            const x = d.data();
            return {
              id: d.id,
              title: String(x.title ?? ""),
              owner: String(x.owner ?? "human"),
              status: TASK_STATUSES.includes(x.status) ? x.status : "todo",
              branch: x.branch ? String(x.branch) : null,
              updatedAt: Number(x.updatedAt) || 0,
            } satisfies Task;
          }),
        }),
      onError,
    );
    // Demandes de validation des bots : lecture seule ici, la réponse passe par la fonction serveur.
    onSnapshot(
      query(collection(this.roomRef, "approvals"), orderBy("createdAt", "desc"), limit(APPROVAL_WINDOW)),
      (s) => this.commit({ approvals: s.docs.map((d) => approvalFromData(d.id, d.data())).filter((a): a is RoomApproval => a !== null) }),
      onError,
    );
    // Bots du compte : liste ET présence réelle (lastSeen écrit par le serveur MCP à chaque appel du bot).
    onSnapshot(
      query(collection(db, "bots"), where("ownerUid", "==", uid)),
      (s) => {
        const bots = s.docs.map((d) => ({ id: d.id, data: d.data() }));
        this.allBots = bots.map((b) => botAgent(b.id, b.data)).sort((a, b) => a.name.localeCompare(b.name));
        this.commit({
          ...this.membership(),
          presence: { ...this.state.presence, ...Object.fromEntries(bots.map((b) => [b.id, { lastSeen: Number(b.data.lastSeen) || 0, activity: b.data.activity?.text ? { text: String(b.data.activity.text), ts: Number(b.data.activity.ts) || 0 } : undefined }])) },
        });
      },
      onError,
    );
    // État de l'IA (Maestro) du compte.
    onSnapshot(
      doc(db, "users", uid),
      (s) => {
        const a = s.data()?.orchestrator;
        this.commit({
          presence: {
            ...this.state.presence,
            orchestrator: { lastSeen: Number(a?.lastSeen) || 0, lastError: a?.lastError ? Number(a.lastError) : undefined, error: a?.error ? String(a.error) : undefined },
          },
        });
      },
      onError,
    );
    onSnapshot(
      roomRef,
      (s) => {
        const data = s.data();
        const ids = data?.botIds;
        this.botIds = Array.isArray(ids) ? ids.map(String) : null; // pas de liste = tous les bots du compte
        this.commit({
          ...(data?.turn ? { turn: data.turn } : {}),
          busyInputDefault: normalizeBusyInputDefault(data?.busyInputDefault),
          context: contextFromData(data?.context),
          shared: boardFromData(data?.shared),
          ...this.membership(),
        });
      },
      onError,
    );
  }

  /** Bots du compte, bots de CE salon (liste `botIds` du salon), et Maestro. */
  private membership(): Pick<RoomState, "agents" | "accountBots" | "roomBotIds"> {
    return { accountBots: this.allBots, roomBotIds: this.botIds, agents: [...roomBots(this.allBots, this.botIds), ORCHESTRATOR] };
  }

  resolveApproval(id: string, allow: boolean) {
    return resolveApproval(this.roomId, id, allow);
  }

  addTask(input: TaskInput) {
    const clean = cleanTask(input);
    if (!clean) return false;
    const now = Date.now();
    void setDoc(doc(this.tasksCol), { ...clean, createdAt: now, updatedAt: now }).catch(console.error);
    return true;
  }

  updateTask(id: string, patch: Partial<Pick<Task, "title" | "owner" | "status" | "branch">>) {
    const current = this.state.tasks.find((t) => t.id === id);
    if (!current) return;
    const clean = cleanTask({ title: patch.title ?? current.title, owner: patch.owner ?? current.owner, status: patch.status ?? current.status, branch: patch.branch === undefined ? current.branch : patch.branch });
    if (clean) void updateDoc(doc(this.tasksCol, id), { ...clean, updatedAt: Date.now() }).catch(console.error);
  }

  removeTask(id: string) {
    void deleteDoc(doc(this.tasksCol, id)).catch(console.error);
  }

  setRoomBots(ids: string[]) {
    this.botIds = ids;
    this.commit(this.membership());
    void updateDoc(this.roomRef, { botIds: ids }).catch(console.error);
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = () => this.state;

  private commit(patch: Partial<RoomState>) {
    const messages = patch.messages ? messagesForCommit(this.state.messages, patch.messages) : undefined;
    this.state = messages ? { ...this.state, ...patch, messages } : { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  postMessage(m: Omit<Message, "id" | "ts">): Message {
    const ref = doc(this.messagesCol);
    const msg: Message = { ...m, id: ref.id, ts: Date.now() };
    const { id: _id, ...data } = msg;
    // authorUid attributes the turn starter for approval routing (issue #135).
    const payload = m.authorId === "human" ? { ...data, authorUid: this.uid } : data;
    // Firestore refuses undefined fields. Human creates can fail on clock skew (±60 s).
    const write = setDoc(ref, JSON.parse(JSON.stringify(payload)));
    if (m.authorId === "human") {
      void write.catch((e) => {
        console.error(e);
        this.onError(new Error(messageForPostFailure(e)));
      });
    } else {
      // Non-human client writes are refused by rules; interrupt uses interruptRoom instead.
      void write.catch(console.error);
    }
    return msg;
  }

  interruptTurn() {
    const t = this.state.turn;
    if (t.state === "idle" || t.state === "waiting_human") return;
    // Optimistic local turn only — the callable writes turn + system message and clears queue/steers.
    this.commit({
      turn: {
        ...t,
        state: "waiting_human",
        speakerId: null,
        instruction: null,
        epoch: (t.epoch ?? 0) + 1,
        queuedHuman: [],
        steers: [],
      },
    });
    void interruptRoomRemote(this.roomId).catch((e) => {
      console.error(e);
      this.onError(e instanceof Error ? e : new Error(String(e)));
    });
  }

  async sendWhileBusy(input: { mode: "queue" | "steer"; text: string; targets?: string[]; threadId?: string }) {
    try {
      await sendWhileBusyRemote(this.roomId, input);
    } catch (e) {
      // Only the not-busy race falls back to a normal text create. Queue/steer caps
      // (resource-exhausted) and archived rooms surface the error — never interrupt.
      if (busySendFailureAction(e) === "post-text") {
        this.postMessage({
          authorId: "human",
          kind: "text",
          text: input.text,
          ...(input.targets ? { targets: input.targets } : {}),
          ...(input.threadId ? { threadId: input.threadId } : {}),
        });
        return;
      }
      console.error(e);
      this.onError(new Error(busySendErrorMessage(e)));
    }
  }

  updateMessage(id: string, patch: Partial<Pick<Message, "text" | "status">>) {
    void updateDoc(doc(this.messagesCol, id), patch).catch(console.error);
  }

  addSkill(input: SkillInput) {
    const clean = cleanSkill(input);
    if (!clean) return false;
    void setDoc(doc(this.skillsCol), { ...clean, ts: Date.now() }).catch(console.error);
    return true;
  }

  updateSkill(id: string, patch: { name?: string; description?: string }) {
    const current = this.state.skills.find((s) => s.id === id);
    if (!current) return;
    const clean = cleanSkill({ name: patch.name ?? current.name, description: patch.description ?? current.description, owner: current.owner });
    if (clean) void updateDoc(doc(this.skillsCol, id), { name: clean.name, description: clean.description }).catch(console.error);
  }

  removeSkill(id: string) {
    void deleteDoc(doc(this.skillsCol, id)).catch(console.error);
  }

  transferSkill(id: string, owner: string) {
    if (!this.state.agents.some((a) => a.id === owner) && owner !== "human") return;
    void updateDoc(doc(this.skillsCol, id), { owner }).catch(console.error);
  }

  updateFactKind(id: string, kind: MemoryFactKind) {
    void updateDoc(doc(this.memoryCol, id), { kind }).catch(console.error);
  }

  setRoomContext(input: ContextInput) {
    const context = cleanContext(input, Date.now(), "human");
    this.commit({ context });
    void updateDoc(this.roomRef, { context }).catch(console.error);
  }

  saveSharedNote(text: string, expectedVersion: number) {
    return saveSharedNoteRemote(this.roomRef.id, text, expectedVersion);
  }

  updateFact(id: string, text: string) {
    void updateDoc(doc(this.memoryCol, id), { text }).catch(console.error);
  }

  removeFact(id: string) {
    void deleteDoc(doc(this.memoryCol, id)).catch(console.error);
  }

  addFact(f: Omit<MemoryFact, "id" | "ts">) {
    void setDoc(doc(this.memoryCol), { ...f, ts: Date.now() }).catch(console.error);
  }

  setTurn(patch: Partial<RoomState["turn"]>) {
    // Optimistic UI only — turn.* is server-written (sendWhileBusy / interrupt / engine).
    this.commit({ turn: { ...this.state.turn, ...patch } });
  }

  setBusyInputDefault(mode: BusyInputMode) {
    const busyInputDefault = normalizeBusyInputDefault(mode);
    this.commit({ busyInputDefault });
    void updateDoc(this.roomRef, { busyInputDefault }).catch(console.error);
  }
}
