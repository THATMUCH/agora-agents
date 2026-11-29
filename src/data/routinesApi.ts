import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export interface RoutineView {
  id: string;
  name: string;
  roomId: string;
  botId: string;
  prompt: string;
  enabled: boolean;
  triggerType: "schedule" | "webhook";
  cron?: string;
  timezone?: string;
  provider?: "github" | "stripe" | "slack" | "standard";
  match?: string;
  ttlMs?: number;
  nextRunAt?: number;
  lastFiredAt?: number;
  lastError?: string;
  createdAt: number;
  webhookUrl?: string;
}

export type RoutineInput = {
  name: string;
  roomId: string;
  botId: string;
  prompt: string;
  trigger:
    | { type: "schedule"; cron: string; timezone?: string }
    | { type: "webhook"; provider: "github" | "stripe" | "slack" | "standard"; secret: string; match?: string };
};

const create = httpsCallable<RoutineInput, RoutineView>(functions, "createRoutine");
const list = httpsCallable<{ roomId?: string }, { routines: RoutineView[] }>(functions, "listRoutines");
const setEnabled = httpsCallable<{ id: string; enabled: boolean }, { id: string; enabled: boolean }>(functions, "setRoutineEnabled");
const remove = httpsCallable<{ id: string }, { id: string }>(functions, "deleteRoutine");

export async function createRoutine(input: RoutineInput): Promise<RoutineView> {
  return (await create(input)).data;
}

export async function listRoutines(roomId: string): Promise<RoutineView[]> {
  return (await list({ roomId })).data.routines;
}

export async function setRoutineEnabled(id: string, enabled: boolean): Promise<void> {
  await setEnabled({ id, enabled });
}

export async function deleteRoutine(id: string): Promise<void> {
  await remove({ id });
}
