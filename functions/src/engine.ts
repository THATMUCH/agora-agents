import { resolveAgentTargetIds } from "./agentMentions.js";
import { cleanQueuedHuman, type QueuedHuman, type SteerNote } from "./busyInput.js";
import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { planRoutineTurn, type RoutineGrant } from "./routines/turn.js";
import { contextToText, type RoomContext } from "./roomContext.js";
import { formatPlan, isStatusRequest, mergeTasks, type PlanOps, type PlanTask, type TaskDraft } from "./plan.js";
import { formatRestLabel, restFrom, type RestState } from "./rest.js";

export type { QueuedHuman, SteerNote };

/**
 * Moteur de Maestro, côté serveur. Plus rien ne dépend d'une page ouverte : chaque étape est déclenchée par un
 * message Firestore (demande de l'humain, réponse d'un bot) et ne garde aucun état en mémoire.
 *
 * L'état vit dans `rooms/{id}.turn` et ne change que par des mises à jour conditionnelles (transactions) :
 *  - `epoch` : compteur de session. Une nouvelle demande ou une interruption l'augmente ; toute étape en cours
 *    qui trouve un autre epoch s'arrête sans rien écrire (elle est périmée).
 *  - `handled` : dernier message traité, pour qu'une livraison en double d'un événement ne rejoue pas l'étape.
 *  - `speakerId` : le bot qui a la parole ; « orchestrator » pendant que l'orchestrateur réfléchit ; null quand il vient de répondre.
 */

export const MAX_TURNS_WITHOUT_HUMAN = 5;
/** Sous ce nombre de tours, pas de synthèse : un simple « tour terminé » suffit. */
export const MIN_TURNS_FOR_SUMMARY = 2;
/** Un bot qui ne répond pas dans ce délai est considéré absent. */
export const BOT_TIMEOUT_MS = 90_000;
/** Si Maestro lui-même reste « en réflexion » plus longtemps, c'est qu'une étape a planté : on rend la main. */
export const ORCHESTRATOR_STUCK_MS = 150_000;
/** Un bot qui annonce son activité (set_status) garde la parole tant qu'il la renouvelle dans ce délai… */
export const ACTIVITY_GRACE_MS = 180_000;
/** …mais jamais plus longtemps que ce plafond, pour qu'un bot bloqué ne garde pas le salon indéfiniment. */
export const WORK_CAP_MS = 600_000;
/** Un bot est en ligne s'il s'est manifesté depuis moins d'une minute. */
export const PRESENCE_WINDOW_MS = 60_000;
/** Au-delà, une activité annoncée n'est plus d'actualité (même durée que dans le salon). */
const ACTIVITY_SHOWN_MS = 120_000;

export interface Turn {
  state: "idle" | "waiting_bot" | "waiting_human" | "summarizing";
  speakerId: string | null;
  turnsSinceHuman: number;
  instruction: string | null;
  epoch: number;
  since: number;
  handled: string | null;
  lastSpeakerId: string | null;
  errEpoch: number;
  /** True when a routine granted this turn: the bot reply returns the floor, no relay. */
  routineHold?: boolean;
  /**
   * Active reply thread (root message id) for posts in this room turn.
   * Floor, epoch and the 5-turn limit stay per room — never per thread.
   */
  threadId?: string | null;
  /**
   * Human messages waiting for the current round to finish (queue mode).
   * Cap: MAX_QUEUED_HUMAN. Written only by sendWhileBusy; drained by release.
   */
  queuedHuman?: QueuedHuman[];
  /**
   * Mid-turn notes for the MCP bot that holds the floor (steer mode).
   * Delivered on set_status / work_note / read_room; never resets turnsSinceHuman or epoch.
   */
  steers?: SteerNote[];
}

export const IDLE_TURN: Turn = {
  state: "idle",
  speakerId: null,
  turnsSinceHuman: 0,
  instruction: null,
  epoch: 0,
  since: 0,
  handled: null,
  lastSpeakerId: null,
  errEpoch: -1,
  threadId: null,
  queuedHuman: [],
  steers: [],
};

export interface BotInfo {
  id: string;
  name: string;
  role: string;
  lastSeen: number;
  /** Date de sa dernière activité annoncée (set_status) ; 0 = aucune */
  activityTs?: number;
  /** Ce qu'il a annoncé faire (set_status), en une courte phrase */
  activity?: string;
  /** Repos déclaré (voir rest.ts) : fin (ms epoch) et raison ; absents = pas de repos */
  restUntil?: number;
  restReason?: string;
  /** mcp (default) = polls; api = server calls a model provider. */
  mode?: "mcp" | "api";
  /** API bots with a sealed key are treated as online without MCP presence. */
  hasApiKey?: boolean;
}

/**
 * Optional driver for API-mode bots: when the floor is granted, the server calls the provider
 * and posts one reply (same turn gate as MCP). Return a user-facing error to announce in the room.
 */
export interface ApiBotDriver {
  run(input: { botId: string; instruction: string | null; epoch: number }): Promise<{ ok: true } | { ok: false; error: string }>;
}
export interface Msg {
  id: string;
  authorId: string;
  kind: string;
  text: string;
  ts: number;
  /** Étiquettes d'actions jointes par un bot (branche, fichier, vérification…) */
  chips?: { kind: string; label: string }[];
  /** Bot ids chosen by the mention picker. Absent when the text was not picked from the list. */
  targets?: string[];
  /** Reply-thread root id when this message belongs to a thread. */
  threadId?: string;
}
export interface BrainInput {
  mode: "route" | "summarize" | "answer";
  messages: { author: string; text: string }[];
  turnsSinceHuman: number;
  agents: { id: string; name: string; role: string }[];
  /** Contexte du salon en texte (objectif, règles, rôles par nom de bot) ; "" = aucun */
  context: string;
  /** Règles durables de la mémoire partagée */
  rules: string[];
  /** Plan actuel du projet */
  plan: { title: string; owner: string; status: string; branch: string | null }[];
}
export interface BrainDecision {
  next: string | null;
  reason?: string;
  summary?: string;
  say?: string;
  proposals?: string[];
  tasks?: TaskDraft[];
  /** Réponse directe de Maestro quand on la mentionne (mode « answer »). */
  reply?: string;
}
/** Le « cerveau » (l'IA configurée). Lève une erreur en cas de panne : le moteur l'annonce puis continue en mode simple. */
export interface Brain {
  decide(input: BrainInput): Promise<BrainDecision>;
}

export interface RoomPort {
  /** Atomic turn update: `fn` returns the patch, or null to leave the turn unchanged. */
  update(fn: (t: Turn) => Partial<Turn> | null): Promise<Turn | null>;
  turn(): Promise<Turn>;
  messages(): Promise<Msg[]>;
  /** One message by id; null when missing. Keeps a thread root available outside the recent window. */
  message(id: string): Promise<Msg | null>;
  bots(): Promise<BotInfo[]>;
  /** Write a message as Maestro. Optional threadId keeps proposals/notes inside the active reply thread. */
  post(m: { kind: "text" | "system" | "proposal"; text: string; status?: "pending"; threadId?: string }): Promise<void>;
  /**
   * Write a normal human text message (queue drain). Uses the stored authorUid so
   * lastHumanUid / approvals routing stay correct. Create-trigger onHuman is a no-op
   * when handled already equals this id.
   */
  postHuman(m: {
    id: string;
    text: string;
    authorUid: string;
    targets?: string[];
    threadId?: string;
    /** Drain time (transcript order). */
    ts?: number;
    /** Original enqueue time, when the item waited in the queue. */
    queuedAt?: number;
  }): Promise<void>;
  addFact(f: { text: string; source: string; kind?: string }): Promise<void>;
  /** Room fiche (objective, rules, roles); null = none. */
  context(): Promise<RoomContext | null>;
  /** Shared note (context.md). Empty when the room has none. */
  sharedNote(): Promise<string>;
  /** Durable rules from shared memory. */
  rules(): Promise<string[]>;
  /** Project plan for this room. */
  tasks(): Promise<PlanTask[]>;
  saveTasks(ops: PlanOps): Promise<void>;
}

/** The shared note follows the room fiche. An empty note leaves the fiche unchanged. */
export function withSharedNote(fiche: string, note: string): string {
  const text = note.trim().slice(0, 700);
  if (!text) return fiche;
  return `${fiche}${fiche ? "\n\n" : ""}Note partagée :\n${text}`.slice(0, 1500);
}

/** Les raisons de l'IA sont des phrases entières : dans une pastille, on les garde courtes. */
export const short = (s: string, max = 90) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * Le tour d'un bot est-il expiré ? Sans activité annoncée : 90 s. Avec une activité annoncée pendant ce tour :
 * il est au travail, il garde la parole tant qu'il la renouvelle (180 s) et dans la limite de 10 minutes.
 * Maestro lui-même : 150 s (une étape qui a planté).
 */
export function turnExpired(t: Pick<Turn, "speakerId" | "since">, speaker: BotInfo | undefined, now: number): boolean {
  if (t.speakerId === "orchestrator") return now - t.since > ORCHESTRATOR_STUCK_MS;
  const working = (speaker?.activityTs ?? 0) > t.since;
  if (!working) return now - t.since > BOT_TIMEOUT_MS;
  return now - (speaker?.activityTs ?? 0) > ACTIVITY_GRACE_MS || now - t.since > WORK_CAP_MS;
}

/** Marque du message de relais : sert aussi à ne relayer qu'une fois par session. */
export const RELAY_MARK = "prend le relais";

/** Consigne du bot relayé : celle de Maestro si elle existe, précédée du contexte du relais. */
export const relayInstruction = (previous: string | null) =>
  `Relais : le bot précédent ne répondait plus, reprends la demande de ${HUMAN_NAME} depuis le fil.${previous ? ` Consigne d'origine : ${previous}` : ""}`;

/** « @Nom » dans le texte, sans tenir compte de la casse (le nom est un réglage : rien n'est écrit en dur). */
export const mentionsName = (text: string, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)@${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
};

/** The "session" = everything after the last human text message (included). */
export function sessionMessages(messages: Msg[]): Msg[] {
  const lastHuman = messages.map((m) => m.authorId === "human" && m.kind === "text").lastIndexOf(true);
  return lastHuman < 0 ? messages : messages.slice(lastHuman);
}

interface Choice {
  id?: string;
  reason?: string;
  say?: string;
}

export class Engine {
  constructor(
    private port: RoomPort,
    private brain: Brain | null,
    private now: () => number = Date.now,
    private apiDriver: ApiBotDriver | null = null,
  ) {}

  // ---------- entrées ----------

  /** New human text: takes over anything in progress (interrupt). Clears queue and steers. */
  async onHuman(msg: Msg): Promise<void> {
    const t = await this.port.update((t) =>
      t.handled === msg.id
        ? null
        : {
            state: "waiting_bot",
            speakerId: "orchestrator",
            instruction: null,
            routineHold: false,
            turnsSinceHuman: 0,
            epoch: t.epoch + 1,
            since: this.now(),
            handled: msg.id,
            lastSpeakerId: null,
            // Floor stays per room; threadId only scopes bot context and where replies are written.
            threadId: msg.threadId || null,
            queuedHuman: [],
            steers: [],
          },
    );
    if (!t) return; // already handled (duplicate delivery)
    await this.runHumanRound(msg, t.epoch);
  }

  /** Shared path after a human round has been claimed on `turn` (onHuman or queue drain). */
  private async runHumanRound(msg: Pick<Msg, "text" | "targets" | "threadId">, epoch: number): Promise<void> {
    const bots = await this.port.bots();
    const mentioned = this.addressedBot(msg.text, bots, msg.targets);
    const rest = mentioned ? this.rest(mentioned) : null;
    if (mentioned && rest) {
      await this.note(`${mentioned.name} est en repos ${formatRestLabel(rest.until, this.now())}${rest.reason ? ` (${rest.reason})` : ""} : ta demande reste dans le fil, elle lui sera présentée à son retour.`);
      await this.release(epoch);
      return;
    }
    if (isStatusRequest(msg.text) && !mentioned) {
      const names = Object.fromEntries(bots.map((b) => [b.id, b.name]));
      await this.port.post({ kind: "text", text: formatPlan(await this.port.tasks(), names) });
      await this.release(epoch);
      return;
    }
    if (mentionsName(msg.text, AGENT_NAME) && !mentioned) {
      await this.answerDirectly(epoch, bots);
      return;
    }
    const first = await this.pickFirstSpeaker(msg.text, bots, epoch, msg.targets);
    await this.proceed(epoch, first, 0, bots);
  }

  /** Un bot vient de poster sa réponse (le serveur MCP a libéré la parole). */
  async onBotReply(msg: Msg): Promise<void> {
    const t = await this.port.update((t) =>
      t.state === "waiting_bot" && t.speakerId === null && t.handled !== msg.id && t.lastSpeakerId === msg.authorId
        ? { speakerId: "orchestrator", handled: msg.id, turnsSinceHuman: t.turnsSinceHuman + 1, instruction: null, since: this.now() }
        : null,
    );
    if (!t) return; // réponse tardive, périmée, ou déjà traitée
    // Une routine n'ouvre pas une conversation entre bots et ne demande pas de cartes à l'IA.
    if (t.routineHold) {
      await this.note(`routine terminée, la main est à ${HUMAN_NAME}.`);
      await this.release(t.epoch);
      return;
    }
    const bots = await this.port.bots();
    if (t.turnsSinceHuman >= MAX_TURNS_WITHOUT_HUMAN) return this.conclude(t.epoch, t.turnsSinceHuman, undefined);
    const next = await this.routeAfterReply(bots, msg.authorId, t, t.epoch);
    await this.proceed(t.epoch, next, t.turnsSinceHuman, bots);
  }

  /**
   * Appelé chaque minute : si un bot ne répond plus, Maestro passe la consigne à un autre bot en ligne
   * (un seul relais par session, dans la limite des tours sans humain) ; sinon la main est rendue à Admin.
   * Maestro qui reste bloquée n'est jamais relayée.
   */
  async checkTimeout(): Promise<boolean> {
    let who: string | null = null;
    let orchestratorStuck = false;
    let relay: BotInfo | null = null;
    let drained: QueuedHuman | null = null;
    const bots = await this.port.bots();
    const alreadyRelayed = sessionMessages(await this.port.messages()).some((m) => m.kind === "system" && m.text.includes(RELAY_MARK));
    const t = await this.port.update((t) => {
      if (t.state !== "waiting_bot" || !t.speakerId) return null;
      if (!turnExpired(t, bots.find((b) => b.id === t.speakerId), this.now())) return null;
      const stuck = t.speakerId === "orchestrator";
      who = t.speakerId;
      orchestratorStuck = stuck;
      relay = stuck || alreadyRelayed || t.turnsSinceHuman + 1 >= MAX_TURNS_WITHOUT_HUMAN ? null : (bots.find((b) => b.id !== t.speakerId && this.isAvailable(b)) ?? null);
      if (relay) {
        const next: BotInfo = relay;
        return { state: "waiting_bot", speakerId: next.id, lastSpeakerId: next.id, turnsSinceHuman: t.turnsSinceHuman + 1, instruction: relayInstruction(t.instruction), epoch: t.epoch + 1, since: this.now(), steers: [] };
      }
      const queue = cleanQueuedHuman(t.queuedHuman);
      if (queue.length > 0) {
        const item = queue[0];
        drained = item;
        return {
          state: "waiting_bot",
          speakerId: "orchestrator",
          instruction: null,
          routineHold: false,
          turnsSinceHuman: 0,
          epoch: t.epoch + 1,
          since: this.now(),
          handled: item.id,
          lastSpeakerId: null,
          threadId: item.threadId || null,
          queuedHuman: queue.slice(1),
          steers: [],
        };
      }
      return { state: "waiting_human", speakerId: null, instruction: null, epoch: t.epoch + 1, since: this.now(), steers: [] };
    });
    if (!t) return false;
    const name = await this.nameOf(who!);
    const next = relay as BotInfo | null;
    if (next) {
      await this.note(`${name} ne répond plus, ${next.name} ${RELAY_MARK} (même demande, reprends depuis le fil).`);
      if (next.mode === "api") await this.runApiDriver(next, t.instruction, t.epoch);
    } else {
      await this.note(orchestratorStuck ? `tour interrompu (un incident côté serveur). La main est à ${HUMAN_NAME}.` : `${name} n'a pas répondu (est-il connecté ?). La main est à ${HUMAN_NAME}.`);
      const item = drained as QueuedHuman | null;
      if (item) await this.drainQueued(item, t.epoch);
    }
    return true;
  }

  async grantRoutine(input: { botId: string; name: string; text: string; firedAt: number; ttlMs?: number; dedupeKey: string }): Promise<RoutineGrant> {
    const found = (await this.port.bots()).find((b) => b.id === input.botId);
    const bot = found ? { id: found.id, name: found.name, online: this.isOnline(found), resting: this.rest(found) !== null } : undefined;
    const decide = (turn: Turn) => planRoutineTurn({ ...input, turn, bot, now: this.now() });
    const preview = decide(await this.port.turn());
    if (!preview.ok) {
      if (preview.note) await this.note(preview.note);
      return preview;
    }
    const applied = await this.port.update((turn) => {
      const again = decide(turn);
      return again.ok ? again.patch : null;
    });
    if (!applied) {
      const lost = decide(await this.port.turn());
      return lost.ok ? { ok: false, reason: "busy" } : lost;
    }
    if (preview.note) await this.note(preview.note);
    if (found?.mode === "api") await this.runApiDriver(found, applied.instruction ?? null, applied.epoch);
    return preview;
  }

  // ---------- étapes ----------

  /** Passe la parole à `next` (ou conclut). `epoch` : si la session a changé entre-temps, on s'arrête sans rien écrire. */
  private async proceed(epoch: number, next: Choice, turns: number, bots: BotInfo[]): Promise<void> {
    if (!next.id) return this.conclude(epoch, turns, next.reason);
    if (turns >= MAX_TURNS_WITHOUT_HUMAN) return this.conclude(epoch, turns, undefined);

    const bot = bots.find((b) => b.id === next.id);
    const rest = bot ? this.rest(bot) : null;
    if (bot && rest) {
      // Pas d'attente non plus pour un bot en repos : la demande reste dans le fil, elle lui sera présentée à son retour.
      if (!(await this.current(epoch))) return;
      await this.note(`${bot.name} est en repos ${formatRestLabel(rest.until, this.now())}${rest.reason ? ` (${rest.reason})` : ""} : la demande lui sera présentée à son retour. La main est à ${HUMAN_NAME}.`);
      await this.release(epoch);
      return;
    }
    if (!bot || !this.isOnline(bot)) {
      // Pas d'attente de 90 s pour un bot qu'on sait absent.
      if (!(await this.current(epoch))) return;
      await this.note(`${bot?.name ?? next.id} est hors ligne (aucune manifestation depuis plus d'une minute). La main est à ${HUMAN_NAME}.`);
      await this.release(epoch);
      return;
    }

    if (!(await this.current(epoch))) return;
    // La consigne est publiée AVANT d'être posée dans le tour : le bot la voit aussi dans le fil.
    if (next.say) await this.port.post({ kind: "text", text: next.say });
    else await this.note(`la parole passe à ${bot.name}${next.reason ? ` — ${short(next.reason)}` : ""}`);
    const granted = await this.port.update((t) =>
      t.epoch === epoch ? { state: "waiting_bot", speakerId: bot.id, lastSpeakerId: bot.id, instruction: next.say ?? null, since: this.now() } : null,
    );
    if (granted && bot.mode === "api") await this.runApiDriver(bot, next.say ?? null, epoch);
  }

  /**
   * Call the provider for an API bot that just got the floor. Any thrown error
   * (not only ProviderError) returns the floor to the human with a clear note.
   */
  private async runApiDriver(bot: BotInfo, instruction: string | null, epoch: number): Promise<void> {
    if (!this.apiDriver) return;
    let problem: string;
    try {
      const result = await this.apiDriver.run({ botId: bot.id, instruction, epoch });
      if (result.ok) return;
      problem = `${bot.name} : ${result.error}`;
    } catch {
      problem = `${bot.name} : appel au fournisseur impossible.`;
    }
    if (!(await this.current(epoch))) return;
    // One AI failing (wrong key, retired model, outage) should not stop the room: another available bot takes over, once per session.
    if (await this.relayAfterFailure(bot, instruction, epoch, problem)) return;
    await this.note(`${problem} La main est à ${HUMAN_NAME}.`);
    await this.release(epoch);
  }

  /** Same rules as the silent-bot relay (checkTimeout): one relay per session, bounded by the turns without a human. */
  private async relayAfterFailure(failed: BotInfo, instruction: string | null, epoch: number, problem: string): Promise<boolean> {
    const bots = await this.port.bots();
    const alreadyRelayed = sessionMessages(await this.port.messages()).some((m) => m.kind === "system" && m.text.includes(RELAY_MARK));
    if (alreadyRelayed) return false;
    let relay: BotInfo | null = null;
    const t = await this.port.update((t) => {
      if (t.epoch !== epoch || t.state !== "waiting_bot" || t.speakerId !== failed.id) return null;
      if (t.turnsSinceHuman + 1 >= MAX_TURNS_WITHOUT_HUMAN) return null;
      relay = bots.find((b) => b.id !== failed.id && this.isAvailable(b)) ?? null;
      if (!relay) return null;
      const next: BotInfo = relay;
      return { state: "waiting_bot", speakerId: next.id, lastSpeakerId: next.id, turnsSinceHuman: t.turnsSinceHuman + 1, instruction: relayInstruction(instruction), epoch: t.epoch + 1, since: this.now() };
    });
    const next = relay as BotInfo | null;
    if (!t || !next) return false;
    await this.note(`${problem} ${next.name} ${RELAY_MARK} (même demande, reprends depuis le fil).`);
    if (next.mode === "api") await this.runApiDriver(next, t.instruction, t.epoch);
    return true;
  }

  /** Fin de session : synthèse (déposée en mémoire) si la conversation a compté, sinon simple « tour terminé ». */
  private async conclude(epoch: number, turns: number, reason: string | undefined): Promise<void> {
    const capped = turns >= MAX_TURNS_WITHOUT_HUMAN;
    if (capped || turns >= MIN_TURNS_FOR_SUMMARY) {
      const ok = await this.port.update((t) => (t.epoch === epoch ? { state: "summarizing", speakerId: "orchestrator", instruction: null, since: this.now() } : null));
      if (!ok) return;
      const bots = await this.port.bots();
      const decided = await this.askBrain("summarize", turns, bots, epoch);
      if (!(await this.current(epoch))) return;
      const summary = decided?.summary;
      if (summary) {
        await this.note(`Synthèse : ${summary}`);
        await this.port.addFact({ text: `Synthèse : ${summary}`, source: AGENT_NAME, kind: "state" });
        await this.applyTasks(decided?.tasks ?? []);
        // Maestro propose, l'humain dispose : chaque proposition devient une carte à valider.
        for (const p of decided?.proposals ?? []) await this.port.post({ kind: "proposal", text: p, status: "pending" });
        await this.release(epoch);
        return;
      }
      if (capped) {
        await this.note(`${MAX_TURNS_WITHOUT_HUMAN} tours sans humain : je m'arrête et j'attends ta réponse.`);
        await this.release(epoch);
        return;
      }
    }
    if (!(await this.current(epoch))) return;
    await this.note(`tour terminé${reason ? ` (${short(reason)})` : ""}, la main est à ${HUMAN_NAME}.`);
    await this.release(epoch);
  }

  /** L'humain s'adresse à Maestro : réponse de l'IA en son nom, et cartes à valider si elle en propose. */
  private async answerDirectly(epoch: number, bots: BotInfo[]): Promise<void> {
    const decided = await this.askBrain("answer", 0, bots, epoch);
    if (!(await this.current(epoch))) return;
    if (decided?.reply) {
      await this.port.post({ kind: "text", text: decided.reply });
      for (const p of decided.proposals ?? []) await this.port.post({ kind: "proposal", text: p, status: "pending" });
    } else if (!decided) {
      await this.note("je ne peux pas te répondre pour l'instant (IA indisponible). Demande « où on en est ? » : je réponds avec le plan.");
    } else {
      await this.note("je n'ai pas de réponse à te donner là-dessus : reformule, ou mentionne un bot.");
    }
    await this.release(epoch);
  }

  /** Met le plan à jour d'après la synthèse de l'IA, et le dit dans le chat. */
  private async applyTasks(drafts: TaskDraft[]): Promise<void> {
    if (!drafts.length) return;
    const ops = mergeTasks(await this.port.tasks(), drafts);
    if (!ops.create.length && !ops.update.length) return;
    await this.port.saveTasks(ops);
    const parts = [ops.create.length ? `${ops.create.length} nouvelle${ops.create.length > 1 ? "s" : ""}` : "", ops.update.length ? `${ops.update.length} mise${ops.update.length > 1 ? "s" : ""} à jour` : ""].filter(Boolean);
    await this.note(`plan mis à jour (${parts.join(", ")}).`);
  }

  private async pickFirstSpeaker(text: string, bots: BotInfo[], epoch: number, targets?: string[]): Promise<Choice> {
    const mentioned = this.addressedBot(text, bots, targets);
    if (mentioned) return { id: mentioned.id, reason: `mentionné par ${HUMAN_NAME}` }; // une @mention explicite l'emporte (le repos est traité dans onHuman)

    const online = bots.filter((b) => this.isAvailable(b));
    if (online.length === 0) return { reason: bots.some((b) => this.isOnline(b)) ? "tous les bots en ligne sont en repos" : "aucun bot en ligne" };
    if (online.length === 1) return { id: online[0].id, reason: "seul bot en ligne" }; // inutile de solliciter l'IA

    const decided = await this.askBrain("route", 0, bots, epoch);
    if (decided?.next && online.some((b) => b.id === decided.next)) return { id: decided.next, reason: decided.reason, say: decided.say };
    const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
    const why = !decided
      ? "mode simple"
      : decided.next
        ? `${nameOf(decided.next)} est hors ligne`
        : `l'IA n'a désigné personne${decided.reason ? ` : ${short(decided.reason, 70)}` : ""}`;
    return { id: online[0].id, reason: `choix par défaut (${why})` };
  }

  /** Après une réponse : l'IA tranche s'il est là ; sinon la session se termine (les bots MCP ne passent pas la main eux-mêmes). */
  private async routeAfterReply(bots: BotInfo[], speaker: string, turn: Turn, epoch: number): Promise<Choice> {
    const online = bots.filter((b) => this.isAvailable(b));
    if (online.every((b) => b.id === speaker)) return { reason: "aucun autre bot en ligne" }; // personne d'autre : pas d'appel à l'IA
    const decided = await this.askBrain("route", turn.turnsSinceHuman, bots, epoch);
    if (!decided) return {};
    const valid = !!decided.next && online.some((b) => b.id === decided.next);
    return { id: valid ? decided.next! : undefined, reason: decided.reason, say: valid ? decided.say : undefined };
  }

  /** null = pas de cerveau ou panne : l'appelant retombe sur le comportement sans IA (et la panne est annoncée une fois par session). */
  private async askBrain(mode: "route" | "summarize" | "answer", turns: number, bots: BotInfo[], epoch: number): Promise<BrainDecision | null> {
    if (!this.brain) return null;
    const names = new Map(bots.map((b) => [b.id, b.name]));
    const author = (id: string) => (id === "human" ? HUMAN_NAME : id === "orchestrator" ? AGENT_NAME : (names.get(id) ?? id));
    const candidates = mode === "route" ? bots.filter((b) => this.isAvailable(b)) : bots;
    try {
      const messages = sessionMessages(await this.port.messages()).filter((m) => m.kind === "text");
      const plan = (await this.port.tasks()).map((t) => ({ title: t.title, owner: t.owner, status: t.status, branch: t.branch }));
      return await this.brain.decide({
        mode,
        turnsSinceHuman: turns,
        messages: messages.map((m) => ({ author: author(m.authorId), text: m.chips?.length ? `${m.text} [actions : ${m.chips.map((c) => `${c.kind}: ${c.label}`).join(" ; ")}]` : m.text })),
        plan,
        context: withSharedNote(contextToText(await this.port.context(), (id) => names.get(id) ?? id), await this.port.sharedNote()),
        rules: await this.port.rules(),
        // L'état vient en tête du rôle : il reste lisible même si le rôle est long.
        agents: candidates.map((b) => ({ id: b.id, name: b.name, role: `(${this.stateOf(b)}) ${b.role}`.trim() })),
      });
    } catch (e) {
      console.error(`Cerveau de ${AGENT_NAME} indisponible`, e);
      const first = await this.port.update((t) => (t.epoch === epoch && t.errEpoch !== epoch ? { errEpoch: epoch } : null));
      if (first) await this.note(`IA en erreur (${(e as Error).message || "cause inconnue"}) : je continue en mode simple.`);
      return null;
    }
  }

  // ---------- utilitaires ----------

  private isOnline(b: BotInfo) {
    // API bots stay reachable while a key is stored; MCP bots need a recent tool call.
    if (b.mode === "api") return !!b.hasApiKey;
    return this.now() - b.lastSeen < PRESENCE_WINDOW_MS;
  }

  /** Le repos en cours de ce bot (null = pas de repos, ou repos déjà terminé : le réveil est automatique). */
  private rest(b: BotInfo): RestState | null {
    return restFrom(b, this.now());
  }

  /** Désignable par Maestro : en ligne ET pas en repos. */
  private isAvailable(b: BotInfo) {
    return this.isOnline(b) && !this.rest(b);
  }

  /** L'état réel d'un bot au moment de réfléchir : sans lui, l'IA le croirait là parce qu'il a parlé plus tôt. */
  private stateOf(b: BotInfo): string {
    const rest = this.rest(b);
    if (rest) return `en repos ${formatRestLabel(rest.until, this.now())}, ne pas désigner`;
    if (!this.isOnline(b)) return "hors ligne, ne pas désigner";
    const doing = b.activity && this.now() - (b.activityTs ?? 0) < ACTIVITY_SHOWN_MS ? short(b.activity.replace(/\s+/g, " "), 60) : "";
    return doing ? `en ligne, en ce moment : ${doing}` : "en ligne";
  }

  /**
   * The bot this message addresses. Ids from the mention picker win.
   * A typed @name selects a bot only when exactly one bot has that name.
   */
  private addressedBot(text: string, bots: BotInfo[], targets?: string[]): BotInfo | undefined {
    if (targets && targets.length > 0) {
      for (const id of targets) {
        const bot = bots.find((b) => b.id === id);
        if (bot) return bot;
      }
      return undefined;
    }
    const ids = resolveAgentTargetIds(
      text,
      bots.map((b) => ({ id: b.id, name: b.name })),
      [],
    );
    for (const id of ids) {
      const bot = bots.find((b) => b.id === id);
      if (bot) return bot;
    }
    return undefined;
  }

  /** Is session `epoch` still the current session? */
  private async current(epoch: number) {
    return (await this.port.turn()).epoch === epoch;
  }

  /**
   * End the current round. If human messages were queued, start exactly one next
   * round from the first item (FIFO); remaining items stay queued. Clears steers.
   */
  private async release(epoch: number): Promise<void> {
    let drained: QueuedHuman | null = null;
    const t = await this.port.update((t) => {
      if (t.epoch !== epoch) return null;
      const queue = cleanQueuedHuman(t.queuedHuman);
      if (queue.length > 0) {
        const item = queue[0];
        drained = item;
        return {
          state: "waiting_bot",
          speakerId: "orchestrator",
          instruction: null,
          routineHold: false,
          turnsSinceHuman: 0,
          epoch: t.epoch + 1,
          since: this.now(),
          handled: item.id,
          lastSpeakerId: null,
          threadId: item.threadId || null,
          queuedHuman: queue.slice(1),
          steers: [],
        };
      }
      return { state: "waiting_human", speakerId: null, instruction: null, routineHold: false, threadId: null, since: this.now(), steers: [] };
    });
    const item = drained as QueuedHuman | null;
    if (t && item) await this.drainQueued(item, t.epoch);
  }

  /** Post the queued item as a normal human text message, then continue the round. */
  private async drainQueued(item: QueuedHuman, epoch: number): Promise<void> {
    // Drain-time ts so "send after the reply" appears after the bot reply in the transcript.
    // Keep the enqueue time as queuedAt for UI that wants to show when it was typed.
    await this.port.postHuman({
      id: item.id,
      text: item.text,
      authorUid: item.authorUid,
      ts: this.now(),
      queuedAt: item.ts,
      ...(item.targets?.length ? { targets: item.targets } : {}),
      ...(item.threadId ? { threadId: item.threadId } : {}),
    });
    await this.runHumanRound(item, epoch);
  }

  private async note(text: string) {
    const threadId = (await this.port.turn()).threadId || undefined;
    return this.port.post({ kind: "system", text: `${AGENT_NAME} · ${text}`, ...(threadId ? { threadId } : {}) });
  }

  private async nameOf(id: string) {
    return (await this.port.bots()).find((b) => b.id === id)?.name ?? id;
  }
}
