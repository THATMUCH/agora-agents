import { useSyncExternalStore } from "react";
import type { Agent, BusyInputMode, MemoryFact, MemoryFactKind, Message, PresenceInfo, RoomState, Skill, Task, TurnState } from "../types";
import { AGENT_NAME } from "../config";
import { HUMAN, ORCHESTRATOR } from "./agents";
import { approvalErrorMessage, approvalState } from "./approvals";
import { normalizeBusyInputDefault } from "./busyInput";
import { roomBots } from "./membership";
import { cleanTask, type TaskInput } from "./plan";
import { cleanContext, emptyContext, type ContextInput } from "./roomContext";
import { emptyBoard, writeNote } from "./sharedBoard";
import { prependOlderMessages } from "./messageWindow";
import { cleanSkill, type SkillInput } from "./skills";

/**
 * Interface du salon. Aujourd'hui : implémentation en mémoire (MemoryRoomStore).
 * Étape suivante : FirestoreRoomStore (onSnapshot) derrière la même interface,
 * sans toucher à l'UI ni à l'orchestrateur.
 */
export interface RoomStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): RoomState;
  postMessage(m: Omit<Message, "id" | "ts">): Message;
  addFact(f: Omit<MemoryFact, "id" | "ts">): void;
  /** Change le type d'un fait (règle durable, décision, fait, état) : réservé à Admin. */
  updateFactKind(id: string, kind: MemoryFactKind): void;
  /** Contexte du salon : remplace l'objectif, les règles et les rôles ; l'auteur et la date sont enregistrés. */
  setRoomContext(input: ContextInput): void;
  /** Note partagée. `expectedVersion` est celui lu ; un numéro périmé ne change rien. */
  saveSharedNote(text: string, expectedVersion: number): Promise<{ ok: true; version: number; note: string } | { ok: false; error: string }>;
  /** Mémoire partagée : modifier / supprimer un fait (l'ajout passe par addFact). */
  updateFact(id: string, text: string): void;
  removeFact(id: string): void;
  /** Skills du salon : créer, modifier, supprimer, transférer à un autre agent. Retourne false si l'entrée est invalide. */
  addSkill(input: SkillInput): boolean;
  updateSkill(id: string, patch: { name?: string; description?: string }): void;
  removeSkill(id: string): void;
  transferSkill(id: string, owner: string): void;
  /** Plan du projet : créer, modifier, supprimer une tâche. addTask retourne false si l'entrée est invalide. */
  addTask(input: TaskInput): boolean;
  updateTask(id: string, patch: Partial<Pick<Task, "title" | "owner" | "status" | "branch">>): void;
  removeTask(id: string): void;
  /** Choisit les bots de CE salon (Maestro ne donne la parole qu'à eux). */
  setRoomBots(ids: string[]): void;
  /** Modifie un message existant (ex. carte à valider : statut, texte retouché). */
  updateMessage(id: string, patch: Partial<Pick<Message, "text" | "status">>): void;
  setTurn(patch: Partial<RoomState["turn"]>): void;
  /**
   * Stop the current bot turn (bump epoch, return the floor). Demo writes the
   * system note locally; hosted/local mode call the interruptRoom callable so
   * the orchestrator/system message is server-written.
   */
  interruptTurn(): void;
  /** Persist the room's default busy-input mode (owner-only on hosted/local). */
  setBusyInputDefault(mode: BusyInputMode): void;
  /**
   * Hosted/local: call sendWhileBusy. Demo omits this and uses local setTurn appends.
   */
  sendWhileBusy?(input: {
    mode: "queue" | "steer";
    text: string;
    targets?: string[];
    threadId?: string;
  }): Promise<void>;
  /** Valider ou refuser la demande d'un bot : réservé à Admin. Échoue si elle n'est plus en attente. */
  resolveApproval(id: string, allow: boolean): Promise<void>;
  /** Affiche une page de messages plus anciens. Retourne false s'il n'y en a plus. */
  loadOlderMessages(): Promise<boolean>;
}

const uid = () => Math.random().toString(36).slice(2, 10);

const SEED_SKILLS: Skill[] = [];

const SEED_FACTS: MemoryFact[] = [];

export class MemoryRoomStore implements RoomStore {
  private state: RoomState;
  private _init = (agents: Agent[]): RoomState => ({
    context: emptyContext(),
    shared: emptyBoard(),
    agents,
    accountBots: agents.filter((a) => a.mode === "mcp" || a.mode === "api"),
    roomBotIds: null,
    messages: [],
    memory: SEED_FACTS,
    skills: SEED_SKILLS,
    tasks: [],
    approvals: [],
    presence: {},
    turn: { state: "idle", speakerId: null, turnsSinceHuman: 0 },
  });
  private listeners = new Set<() => void>();

  /** `seed` : état de départ (mode démo, voir demo.ts). */
  /** `archive` : messages plus anciens que ceux affichés, révélés par « Charger les messages plus anciens » (démo). */
  private archive: Message[];

  constructor(agents: Agent[] = [ORCHESTRATOR], seed: Partial<RoomState> = {}, archive: Message[] = []) {
    this.archive = archive;
    this.state = { ...this._init(agents), ...seed, hasOlderMessages: archive.length > 0 };
  }

  async loadOlderMessages(): Promise<boolean> {
    if (this.archive.length === 0) return false;
    const older = this.archive;
    this.archive = [];
    this.commit({ ...this.state, messages: prependOlderMessages(this.state.messages, older), hasOlderMessages: false });
    return false;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = () => this.state;

  private commit(next: RoomState) {
    this.state = next; // nouvelle référence → useSyncExternalStore re-rend
    this.listeners.forEach((l) => l());
  }

  postMessage(m: Omit<Message, "id" | "ts">): Message {
    const msg: Message = { ...m, id: uid(), ts: Date.now() };
    this.commit({ ...this.state, messages: [...this.state.messages, msg] });
    return msg;
  }

  updateMessage(id: string, patch: Partial<Pick<Message, "text" | "status">>) {
    this.commit({ ...this.state, messages: this.state.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  }

  addSkill(input: SkillInput) {
    const clean = cleanSkill(input);
    if (!clean) return false;
    this.commit({ ...this.state, skills: [...this.state.skills, { ...clean, id: uid(), ts: Date.now() }] });
    return true;
  }

  updateSkill(id: string, patch: { name?: string; description?: string }) {
    this.commit({
      ...this.state,
      skills: this.state.skills.map((s) => {
        if (s.id !== id) return s;
        const clean = cleanSkill({ name: patch.name ?? s.name, description: patch.description ?? s.description, owner: s.owner });
        return clean ? { ...s, ...clean } : s; // un nom vide est refusé : la skill ne change pas
      }),
    });
  }

  removeSkill(id: string) {
    this.commit({ ...this.state, skills: this.state.skills.filter((s) => s.id !== id) });
  }

  transferSkill(id: string, owner: string) {
    if (!this.state.agents.some((a) => a.id === owner) && owner !== "human") return; // on ne transfère qu'à un agent connu
    this.commit({ ...this.state, skills: this.state.skills.map((s) => (s.id === id ? { ...s, owner } : s)) });
  }

  addTask(input: TaskInput) {
    const clean = cleanTask(input);
    if (!clean) return false;
    this.commit({ ...this.state, tasks: [...this.state.tasks, { ...clean, id: uid(), updatedAt: Date.now() }] });
    return true;
  }

  updateTask(id: string, patch: Partial<Pick<Task, "title" | "owner" | "status" | "branch">>) {
    this.commit({
      ...this.state,
      tasks: this.state.tasks.map((t) => {
        if (t.id !== id) return t;
        const clean = cleanTask({ title: patch.title ?? t.title, owner: patch.owner ?? t.owner, status: patch.status ?? t.status, branch: patch.branch === undefined ? t.branch : patch.branch });
        return clean ? { ...t, ...clean, updatedAt: Date.now() } : t; // un titre vide est refusé : la tâche ne change pas
      }),
    });
  }

  removeTask(id: string) {
    this.commit({ ...this.state, tasks: this.state.tasks.filter((t) => t.id !== id) });
  }

  setRoomBots(ids: string[]) {
    const account = this.state.accountBots;
    this.commit({ ...this.state, roomBotIds: ids, agents: [...roomBots(account, ids), ...this.state.agents.filter((a) => a.mode !== "mcp" && a.mode !== "api")] });
  }

  updateFactKind(id: string, kind: MemoryFactKind) {
    this.commit({ ...this.state, memory: this.state.memory.map((f) => (f.id === id ? { ...f, kind } : f)) });
  }

  setRoomContext(input: ContextInput) {
    this.commit({ ...this.state, context: cleanContext(input, Date.now(), "human") });
  }

  async saveSharedNote(text: string, expectedVersion: number) {
    const result = writeNote(this.state.shared, { text, expectedVersion, by: "human", now: Date.now() });
    if (!result.ok) return { ok: false as const, error: result.error };
    this.commit({ ...this.state, shared: result.board });
    return { ok: true as const, version: result.board.noteVersion, note: result.board.note };
  }

  updateFact(id: string, text: string) {
    this.commit({ ...this.state, memory: this.state.memory.map((f) => (f.id === id ? { ...f, text } : f)) });
  }

  removeFact(id: string) {
    this.commit({ ...this.state, memory: this.state.memory.filter((f) => f.id !== id) });
  }

  addFact(f: Omit<MemoryFact, "id" | "ts">) {
    const fact: MemoryFact = { ...f, id: uid(), ts: Date.now() };
    this.commit({ ...this.state, memory: [fact, ...this.state.memory] });
  }

  setTurn(patch: Partial<RoomState["turn"]>) {
    this.commit({ ...this.state, turn: { ...this.state.turn, ...patch } });
  }

  interruptTurn() {
    const t = this.state.turn;
    if (t.state === "idle" || t.state === "waiting_human") return;
    this.setTurn({
      state: "waiting_human",
      speakerId: null,
      instruction: null,
      epoch: (t.epoch ?? 0) + 1,
      queuedHuman: [],
      steers: [],
    });
    this.postMessage({
      authorId: "orchestrator",
      kind: "system",
      text: `${AGENT_NAME} · tour interrompu, la main est à ${HUMAN.name}.`,
    });
  }

  setBusyInputDefault(mode: BusyInputMode) {
    this.commit({ ...this.state, busyInputDefault: normalizeBusyInputDefault(mode) });
  }

  async resolveApproval(id: string, allow: boolean) {
    const current = this.state.approvals.find((a) => a.id === id);
    if (!current || approvalState(current, Date.now()) !== "pending") throw new Error(approvalErrorMessage({ code: "failed-precondition" }));
    if (current.expectedDeciders && current.expectedDeciders.length > 0 && !current.expectedDeciders.includes("local")) {
      throw new Error(approvalErrorMessage({ code: "permission-denied", message: "This request is waiting for someone else to decide." }));
    }
    const status = allow ? ("allowed" as const) : ("denied" as const);
    const decidedAt = Date.now();
    this.commit({
      ...this.state,
      approvals: this.state.approvals.map((a) => (a.id === id ? { ...a, status, decidedBy: "local", decidedAt } : a)),
    });
  }

  /** Hors Firestore, la présence n'existe pas : ce setter sert aux tests et au développement local. */
  setPresence(id: string, info: PresenceInfo) {
    this.commit({ ...this.state, presence: { ...this.state.presence, [id]: info } });
  }
}

export function useRoom(store: RoomStore): RoomState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export type { TurnState };
