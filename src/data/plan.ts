import { HUMAN_NAME } from "../config";
import type { Agent, Task, TaskStatus } from "../types";

/** Plan du projet : des tâches avec responsable et état, tenues à jour par Maestro et modifiables par Admin. */

export const TASK_STATUSES: TaskStatus[] = ["todo", "doing", "review", "done", "blocked"];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "À faire",
  doing: "En cours",
  review: "En revue",
  done: "Fait",
  blocked: "Bloquée",
};

export const MAX_TASK_TITLE = 100;
const BRANCH_RE = /^[\w./-]{1,60}$/;

export interface TaskInput {
  title: string;
  /** id d'un bot ou "human" */
  owner: string;
  status?: TaskStatus;
  branch?: string | null;
}

/** Nettoie une tâche avant écriture. null = titre vide ou propriétaire absent. */
export function cleanTask(input: TaskInput): Omit<Task, "id" | "updatedAt"> | null {
  const title = input.title.trim().replace(/\s+/g, " ").slice(0, MAX_TASK_TITLE);
  if (!title || !input.owner) return null;
  const branch = input.branch && BRANCH_RE.test(input.branch.trim()) ? input.branch.trim() : null;
  return { title, owner: input.owner, status: input.status && TASK_STATUSES.includes(input.status) ? input.status : "todo", branch };
}

/** Les tâches par colonne, dans l'ordre du tableau ; ordre interne : plus récentes d'abord. */
export function groupByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  const groups = Object.fromEntries(TASK_STATUSES.map((s) => [s, [] as Task[]])) as Record<TaskStatus, Task[]>;
  for (const t of [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)) groups[t.status].push(t);
  return groups;
}

/** Propriétaires possibles : Admin et les bots (Maestro coordonne, elle ne détient pas de tâche). */
export const taskOwners = (agents: Agent[]): { id: string; label: string }[] => [
  { id: "human", label: HUMAN_NAME },
  ...agents.filter((a) => a.mode === "mcp" || a.mode === "api").map((a) => ({ id: a.id, label: a.name })),
];

export const ownerName = (owner: string, agents: Agent[]) => (owner === "human" ? HUMAN_NAME : (agents.find((a) => a.id === owner)?.name ?? owner));
