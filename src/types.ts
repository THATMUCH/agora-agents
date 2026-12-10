import type { RoomApproval } from "./data/approvals";
import type { SharedBoard } from "./data/sharedBoard";

/** driven = Maestro; mcp = bot polls MCP; api = server calls a model provider for that bot. */
export type AgentMode = "driven" | "mcp" | "api";
export type AgentStatus = "online" | "standby";

/** Repos déclaré d'un bot (voir functions/src/rest.ts) : il ne reçoit plus la parole jusqu'à `until`. */
export interface RestInfo {
  /** Heure de fin du repos (ms epoch) */
  until: number;
  /** Raison du repos (« crédit épuisé »…) ; peut être vide */
  reason: string;
}

export interface Agent {
  id: string;
  name: string;
  /** Ex: "Meta · espaces, synthèse" */
  subtitle: string;
  /** Maison / éditeur, utilisé dans l'en-tête des messages */
  house: string;
  initials: string;
  color: string;
  status: AgentStatus;
  /** driven = Maestro appelle le modèle ; mcp = le bot vient chercher son tour ; api = le serveur appelle un fournisseur */
  mode: AgentMode;
  /** Provider id when mode is api (e.g. muse, openai, anthropic, gemini). */
  provider?: string;
  /** Model id when mode is api. */
  model?: string;
  /** Custom base URL when the provider allows it (OpenAI-compatible). */
  baseUrl?: string;
  /** True when a sealed API key is stored server-side (never the key). */
  hasApiKey?: boolean;
  /** Repos déclaré sur sa fiche (registre) ; absent = pas de repos déclaré */
  rest?: RestInfo | null;
  /** Dernière demande de réveil / d'arrêt faite depuis le chat (le lanceur local y répond) ; absente = aucune. */
  wake?: WakeInfo | null;
}

export type WakeState = "requested" | "started" | "stopped" | "failed";
export interface WakeInfo {
  action: "start" | "stop";
  requestedAt: number;
  state: WakeState;
  error?: string;
}

/** file = fichier modifié · branch = branche · check = test ou vérification · delegation = tâche confiée · memory = fait déposé */
export type ChipKind = "delegation" | "file" | "memory" | "branch" | "check";

export interface Chip {
  kind: ChipKind;
  label: string;
}

export interface Message {
  id: string;
  /** id d'un Agent, "human" pour le propriétaire, "orchestrator" pour les notes système */
  authorId: string;
  kind: "text" | "system" | "proposal";
  text: string;
  chips?: Chip[];
  /** Consigne de Maestro donnée à ce bot pour CE tour (bloc « Consigne de Maestro » de la carte du bot) */
  instruction?: string;
  /** Journal technique du tour joint par le bot (repliable sous son message) */
  detail?: string;
  /** Carte à valider (kind "proposal") : l'humain tranche */
  status?: "pending" | "validated" | "rejected";
  /** Carte de branchement posée par l'orchestrateur (version locale) : la valider déclenche une action, rien n'entre en mémoire */
  setup?: boolean;
  ts: number;
  /** When a queued "send after the reply" was typed; `ts` is the drain time. */
  queuedAt?: number;
  /** Bot ids chosen in the mention picker. Routing only: it does not grant a permission. */
  targets?: string[];
  /**
   * Reply-thread root message id. Absent on main-timeline messages and on the root itself.
   * Old rooms without this field stay unchanged.
   */
  threadId?: string;
}

/** rule = règle durable · decision = décision validée · fact = fait · state = état (statut, synthèse). Absent sur les anciens faits : voir `kindOf`. */
export type MemoryFactKind = "rule" | "decision" | "fact" | "state";

export interface MemoryFact {
  id: string;
  text: string;
  /** Provenance : qui a déposé ce fait */
  source: string;
  ts: number;
  kind?: MemoryFactKind;
}

/** Fiche contexte d'un salon : reçue par chaque bot et par Maestro à chaque consigne. Propre au salon. */
export interface RoomContext {
  objective: string;
  rules: string[];
  /** id du bot → son rôle dans CE salon */
  roles: Record<string, string>;
  /** Dernière modification (ms epoch ; 0 = jamais) et auteur (« human » ou id d'un bot) */
  updatedAt: number;
  updatedBy: string;
}

export interface Skill {
  id: string;
  name: string;
  /** Ce que la skill permet de faire, en une ou deux phrases */
  description: string;
  /** id de l'agent qui la détient ("human" pour Admin) ; « transférer » = changer ce champ */
  owner: string;
  ts: number;
}

/** interrupt | queue | steer — what a human send does while a bot holds the floor. */
export type BusyInputMode = "interrupt" | "queue" | "steer";

/** Item waiting on turn.queuedHuman until the round ends (server-written only). */
export interface QueuedHuman {
  id: string;
  text: string;
  authorUid: string;
  targets?: string[];
  threadId?: string;
  ts: number;
}

/** Mid-turn note for the MCP bot that holds the floor (server-written only). */
export interface SteerNote {
  id: string;
  text: string;
  authorUid: string;
  ts: number;
}

/** États de la machine de Maestro : un seul bot parle à la fois. */
export type TurnState = "idle" | "waiting_bot" | "waiting_human" | "summarizing";

/** Dernière manifestation réelle d'un agent. `lastError` > `lastSeen` = en erreur (orchestrateur). */
export interface PresenceInfo {
  lastSeen: number;
  /** Ce que le bot dit faire en ce moment (outil MCP set_status) */
  activity?: { text: string; ts: number };
  lastError?: number;
  error?: string;
}

export type TaskStatus = "todo" | "doing" | "review" | "done" | "blocked";

/** Une tâche du plan du projet (tenue à jour par Maestro, modifiable par Admin). */
export interface Task {
  id: string;
  title: string;
  /** id d'un bot, ou "human" */
  owner: string;
  status: TaskStatus;
  branch: string | null;
  updatedAt: number;
}

export interface RoomState {
  /** Contexte du salon (objectif, règles, rôles) */
  context: RoomContext;
  /** Note partagée (context.md) et journal de travail. Propre au salon. */
  shared: SharedBoard;
  /** Maestro + les bots enregistrés (registre Firestore `bots`) */
  agents: Agent[];
  /** Tous les bots du compte (pas seulement ceux de ce salon) : sert à choisir les participants */
  accountBots: Agent[];
  /** Bots invités dans ce salon ; null = salon sans liste (accueille tous les bots du compte) */
  roomBotIds: string[] | null;
  messages: Message[];
  /** Vrai s'il reste des messages plus anciens que ceux affichés (bouton « Charger les messages plus anciens »). */
  hasOlderMessages?: boolean;
  memory: MemoryFact[];
  skills: Skill[];
  /** Plan du projet de ce salon */
  tasks: Task[];
  /** Demandes de validation des bots (les plus récentes). */
  approvals: RoomApproval[];
  /** id de l'agent → sa présence réelle (bots : appels MCP ; Maestro : appels à l'IA) */
  presence: Record<string, PresenceInfo>;
  turn: {
    state: TurnState;
    speakerId: string | null;
    turnsSinceHuman: number;
    /** Consigne de Maestro pour le bot qui a la parole (null = aucune) */
    instruction?: string | null;
    /** Compteur de session côté serveur : une interruption l'augmente pour périmer les étapes en cours */
    epoch?: number;
    /**
     * Active reply thread for this room turn (root message id), or null/absent on the main timeline.
     * Floor, epoch and the 5-turn limit stay per room — never per thread.
     */
    threadId?: string | null;
    /** Queued human items (server-only; drained as normal text messages). */
    queuedHuman?: QueuedHuman[];
    /** Mid-turn notes for the MCP bot that holds the floor (steer mode). */
    steers?: SteerNote[];
  };
  /** Default busy-input mode for this room; omit / unknown = interrupt. */
  busyInputDefault?: BusyInputMode;
}
