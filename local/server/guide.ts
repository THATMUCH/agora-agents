/**
 * L'orchestrateur guide le branchement d'une IA dans la conversation (« @Maestro ajoute un agent »).
 *
 * Scénario fixe, sans appel à l'IA. Il n'agit QUE lorsque la carte qu'il a posée est validée : seul l'humain peut
 * valider une carte (l'interface), ni un bot ni l'IA de l'orchestrateur. Aucun jeton n'est jamais écrit dans un salon : les bots
 * le lisent.
 */
import { AGENT_NAME } from "../../functions/src/config.js";
import { slugify } from "../../functions/src/oauthCore.js";
import { isRoomArchived } from "../../functions/src/roomsLifecycle.js";
import type { DocDb } from "./db.js";
import { LOCAL_UID } from "./uiApi.js";

export type Ai = "claude" | "muse" | "grok";

/** Ce que l'application sait faire pour l'orchestrateur. */
export interface GuideActions {
  installed(ai: Ai): Promise<boolean>;
  startClaude(name: string): Promise<"started" | "already">;
  prepareGrok(name: string, role: string): Promise<{ tunnelTool: boolean }>;
  openWindow(ai: Ai): void;
}

interface State {
  step: "ai" | "name" | "role" | "confirm";
  ai?: Ai;
  name?: string;
  role?: string;
  cardId?: string;
  cardText?: string;
  ts: number;
}

export const GUIDE_TTL_MS = 10 * 60 * 1000;
const LABEL: Record<Ai, string> = { claude: "Claude Code", muse: "Muse", grok: "Grok Bot" };
const DEFAULT_NAME: Record<Ai, string> = { claude: "Claude", muse: "Muse", grok: "" };

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Le nom de l'orchestrateur, tel qu'il est comparé (sans accents ni majuscules), prêt pour une expression régulière. */
const ME = plain(AGENT_NAME).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MENTION = new RegExp(`(^|\\s)@${ME}(?![\\p{L}\\p{N}])`, "gu");
const withoutMention = (text: string) => plain(text).replace(MENTION, " ").trim();

export function asksForAgent(text: string): boolean {
  const t = plain(text);
  if (!t.match(MENTION)) return false;
  return /\b(ajoute[rz]?|branche[rz]?|connecte[rz]?|cree[rz]?)(\s+moi)?(\s+(un|une))?(\s+(nouvel|nouvelle|nouveau|autre))?\s+(agent|bot|ia)\b/.test(t) || /\b(nouvel agent|nouveau bot|nouvelle ia)\b/.test(t);
}

/** « 1 », « Claude Code », « le grok stp »… : une seule IA reconnue, dans une réponse courte. */
export function parseAi(text: string): Ai | null {
  const t = withoutMention(text);
  const numbered = { "1": "claude", "2": "muse", "3": "grok" }[t.replace(/[.)]$/, "")] as Ai | undefined;
  if (numbered) return numbered;
  if (t.length > 40) return null;
  const found = (["claude", "muse", "grok"] as Ai[]).filter((ai) => new RegExp(`\\b${ai}\\b`).test(t));
  return found.length === 1 ? found[0] : null;
}

const isCancel = (text: string) => /^(annule[rz]?|stop|laisse tomber|non merci)\b/.test(withoutMention(text));
const isYes = (text: string) => /^(ok|oui|d'accord|ca marche|passer|-)[.!]?$/.test(withoutMention(text));
/** Une mention d'un autre que l'orchestrateur, ou une vraie question : l'humain est passé à autre chose. */
const movedOn = (text: string) => /(^|\s)@\S/.test(withoutMention(text)) || /\?\s*$/.test(text.trim());

export class Guide {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private db: DocDb,
    private actions: GuideActions,
    private now: () => number = Date.now,
  ) {}

  /** Une chose à la fois : deux messages rapprochés ne se marchent pas dessus. */
  private next<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  private ref(roomId: string) {
    return this.db.doc(`local_guide/${roomId}`);
  }
  private async load(roomId: string): Promise<State | null> {
    const state = (await this.ref(roomId).get()).data() as unknown as State | undefined;
    return state && this.now() - state.ts < GUIDE_TTL_MS ? state : null;
  }
  private save(roomId: string, state: Omit<State, "ts">) {
    return this.ref(roomId).set({ ...state, ts: this.now() });
  }

  private async post(roomId: string, message: Record<string, unknown>) {
    return this.db.collection(`rooms/${roomId}/messages`).add({ authorId: "orchestrator", ts: this.now(), ...message });
  }
  private say(roomId: string, text: string) {
    return this.post(roomId, { kind: "text", text });
  }

  /** Vrai si ce message de l'humain fait partie du branchement : l'orchestration habituelle ne doit alors pas y répondre. */
  onHumanMessage(roomId: string, text: string): Promise<boolean> {
    return this.next(() => this.handle(roomId, text));
  }

  private async handle(roomId: string, text: string): Promise<boolean> {
    const room = (await this.db.doc(`rooms/${roomId}`).get()).data();
    // Archived rooms stay silent: no guide replies and the orchestrator is skipped.
    if (isRoomArchived(room)) return true;
    const state = await this.load(roomId);
    if (asksForAgent(text)) {
      if (state?.step === "confirm") await this.reject(roomId, state);
      const ai = parseAi(plain(text).match(/\b(claude|muse|grok)\b/)?.[0] ?? "");
      if (ai) await this.chose(roomId, ai);
      else {
        await this.save(roomId, { step: "ai" });
        await this.say(roomId, "Avec plaisir. Quelle IA veux-tu brancher ?\n1 · Claude Code\n2 · Muse\n3 · Grok Bot\nRéponds par le numéro ou le nom (« annuler » pour arrêter).");
      }
      return true;
    }
    if (!state) return false;

    if (isCancel(text)) {
      if (state.step === "confirm") await this.reject(roomId, state);
      await this.ref(roomId).delete();
      await this.say(roomId, "D'accord, j'arrête là. Rien n'a été branché.");
      return true;
    }
    // Carte posée : le reste de la conversation suit son cours, la carte attend.
    if (state.step === "confirm") return false;

    // « @Claude relis le plan » s'adresse à un bot : ce n'est pas une réponse à la question posée.
    if (movedOn(text)) return this.drop(roomId);
    if (state.step === "ai") {
      const ai = parseAi(text);
      if (ai) await this.chose(roomId, ai);
      else if (text.trim().length > 40) return this.drop(roomId);
      else await this.say(roomId, "Je n'ai pas reconnu l'IA. Réponds 1 (Claude Code), 2 (Muse) ou 3 (Grok Bot), ou « annuler ».");
      return true;
    }
    const ai = state.ai!;
    const answer = text.replace(new RegExp(`@${AGENT_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "giu"), "").trim().replace(/\s+/g, " ");

    if (state.step === "name") {
      const name = isYes(text) ? DEFAULT_NAME[ai] : answer;
      if (answer.length > 40 || answer.split(" ").length > 4) return this.drop(roomId);
      if (slugify(name).length < 2) {
        await this.say(roomId, "Il me faut un nom d'au moins 2 lettres (« annuler » pour arrêter).");
        return true;
      }
      if (ai === "grok") {
        await this.save(roomId, { step: "role", ai, name });
        await this.say(roomId, `Quel est le rôle de « ${name} » ? Une courte phrase, ou « passer ».`);
      } else await this.propose(roomId, { ai, name });
      return true;
    }

    if (answer.length > 60) return this.drop(roomId);
    await this.propose(roomId, { ai, name: state.name, role: isYes(text) ? "" : answer });
    return true;
  }

  /** L'humain parle d'autre chose : on met le branchement de côté sans retenir son message. */
  private async drop(roomId: string) {
    await this.ref(roomId).delete();
    await this.post(roomId, { kind: "system", text: `${AGENT_NAME} · branchement mis de côté. Redis « @${AGENT_NAME} ajoute un agent » quand tu veux.` });
    return false;
  }

  private async chose(roomId: string, ai: Ai) {
    if (!(await this.actions.installed(ai)) && ai !== "grok") {
      await this.ref(roomId).delete();
      await this.say(roomId, `Je ne trouve pas ${LABEL[ai]} sur cet ordinateur. Installe-le, puis redemande-moi.`);
      return;
    }
    if (ai === "muse") return this.propose(roomId, { ai });
    await this.save(roomId, { step: "name", ai });
    await this.say(roomId, ai === "claude" ? "Quel nom dans le salon ? Réponds « ok » pour « Claude »." : "Chaque bot Grok a sa propre identité. Quel nom pour celui-ci ?");
  }

  private async propose(roomId: string, choice: { ai: Ai; name?: string; role?: string }) {
    const cardText =
      choice.ai === "claude"
        ? `Mettre « ${choice.name} » (Claude Code) en ligne`
        : choice.ai === "muse"
          ? "Ouvrir « Connecter une IA » pour connecter Muse"
          : `Préparer le bot Grok « ${choice.name} » et ouvrir « Connecter une IA » pour copier ses accès`;
    const why =
      choice.ai === "claude"
        ? "La session n'aura que les outils du salon. Elle consomme ton abonnement et s'arrêtera après 30 minutes sans message."
        : choice.ai === "muse"
          ? "Muse demande une connexion dans la fenêtre ; sa mise en ligne automatique n'est pas encore activée."
          : "Les accès s'affichent dans la fenêtre, jamais ici : les bots lisent ce salon.";
    await this.say(roomId, `${why} Valide juste en dessous pour que je le fasse, ou refuse.`);
    const card = this.db.collection(`rooms/${roomId}/messages`).doc();
    await this.save(roomId, { step: "confirm", ...choice, cardId: card.id, cardText });
    await card.set({ authorId: "orchestrator", kind: "proposal", setup: true, status: "pending", text: cardText, ts: this.now() + 1 });
  }

  private async reject(roomId: string, state: State) {
    const card = this.db.doc(`rooms/${roomId}/messages/${state.cardId}`);
    const data = (await card.get()).data();
    await this.ref(roomId).delete();
    if (data?.status === "pending") await card.update({ status: "rejected" });
  }

  /** À appeler quand des collections changent : une carte de branchement a peut-être été tranchée. */
  onChanged(collections: string[]): Promise<void> {
    return this.next(async () => {
      for (const path of collections) {
        const roomId = path.match(/^rooms\/([^/]+)\/messages$/)?.[1];
        if (roomId) await this.decided(roomId);
      }
    });
  }

  private async decided(roomId: string) {
    const state = (await this.ref(roomId).get()).data() as unknown as State | undefined;
    if (state?.step !== "confirm") return;
    const card = (await this.db.doc(`rooms/${roomId}/messages/${state.cardId}`).get()).data();
    if (!card || card.status === "pending") return;
    // L'état est retiré avant d'agir : une carte ne déclenche son action qu'une fois.
    await this.ref(roomId).delete();
    if (card.status !== "validated") return void (await this.say(roomId, "D'accord, je ne fais rien."));
    if (this.now() - state.ts >= GUIDE_TTL_MS) return void (await this.say(roomId, "Cette demande date de plus de 10 minutes : redemande-moi."));
    if (card.text !== state.cardText) return void (await this.say(roomId, "La carte a été modifiée : je n'ai rien fait. Redemande-moi avec le bon nom."));
    try {
      await this.say(roomId, await this.run(roomId, state));
    } catch (e) {
      await this.say(roomId, `Je n'y arrive pas : ${(e as Error).message}`);
    }
  }

  private async run(roomId: string, { ai, name = "", role = "" }: State): Promise<string> {
    if (ai === "claude") {
      const result = await this.actions.startClaude(name);
      if (result === "already") return "Claude Code est déjà en ligne. Pour changer, arrête-le d'abord dans « Connecter une IA » (⌘J).";
      await this.invite(roomId, name);
      return `C'est parti : « ${name} » se connecte. Dans quelques secondes, écris @${name}.`;
    }
    if (ai === "muse") {
      this.actions.openWindow("muse");
      return "J'ai ouvert la fenêtre : clique sur « Se connecter », puis approuve le code dans ton navigateur. Pour le mettre en ligne, passe encore par « Connecter un bot ».";
    }
    const { tunnelTool } = await this.actions.prepareGrok(name, role);
    await this.invite(roomId, name);
    this.actions.openWindow("grok");
    const missing = tunnelTool ? "" : " Il manque d'abord l'outil « cloudflared » (étape 1 de la fenêtre).";
    return `« ${name} » est prêt.${missing} Dans la fenêtre, ouvre l'accès Internet puis copie l'adresse, l'en-tête et la consigne dans Grok Bot.`;
  }

  /** Un salon qui a sa liste de participants reçoit le nouveau bot. */
  private async invite(roomId: string, name: string) {
    const room = this.db.doc(`rooms/${roomId}`);
    const list = (await room.get()).data()?.botIds;
    if (!Array.isArray(list)) return;
    const bots = await this.db.collection("bots").where("ownerUid", "==", LOCAL_UID).get();
    const bot = bots.docs.find((d) => slugify(String(d.data()!.name)) === slugify(name));
    if (bot && !list.includes(bot.id)) await room.update({ botIds: [...list, bot.id] });
  }
}
