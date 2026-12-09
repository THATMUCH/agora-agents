import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export type ShareScope = "whole" | "fromNow";

export interface ShareStatus {
  enabled: boolean;
  sinceTs: number;
  includeNote: boolean;
  includeMemory: boolean;
  createdAt: number;
}

export interface EnableShareResult {
  token: string;
  path: string;
  share: ShareStatus;
}

export interface ExportShareResult {
  format: "html" | "markdown";
  content: string;
  filename: string;
}

export async function getRoomShareStatus(roomId: string): Promise<ShareStatus> {
  const { data } = await httpsCallable<{ roomId: string }, { share: ShareStatus }>(functions, "getRoomShareStatus")({ roomId });
  return data.share;
}

export async function enableRoomShare(
  roomId: string,
  opts: { scope: ShareScope; includeNote: boolean; includeMemory: boolean },
): Promise<EnableShareResult> {
  const { data } = await httpsCallable<
    { roomId: string; scope: ShareScope; includeNote: boolean; includeMemory: boolean },
    EnableShareResult
  >(functions, "enableRoomShare")({ roomId, ...opts });
  return data;
}

export async function disableRoomShare(roomId: string): Promise<ShareStatus> {
  const { data } = await httpsCallable<{ roomId: string }, { share: ShareStatus }>(functions, "disableRoomShare")({ roomId });
  return data.share;
}

export async function rotateRoomShare(roomId: string): Promise<EnableShareResult> {
  const { data } = await httpsCallable<{ roomId: string }, EnableShareResult>(functions, "rotateRoomShare")({ roomId });
  return data;
}

export async function exportRoomShare(
  roomId: string,
  opts: { format: "html" | "markdown"; scope: ShareScope; includeNote: boolean; includeMemory: boolean },
): Promise<ExportShareResult> {
  const { data } = await httpsCallable<
    { roomId: string; format: "html" | "markdown"; scope: ShareScope; includeNote: boolean; includeMemory: boolean },
    ExportShareResult
  >(functions, "exportRoomShare")({ roomId, ...opts });
  return data;
}

/** Trigger a browser download for an export payload. */
export function downloadShareExport(result: ExportShareResult): void {
  const type = result.format === "html" ? "text/html;charset=utf-8" : "text/markdown;charset=utf-8";
  const blob = new Blob([result.content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function shareLinkFromPath(path: string, origin = typeof window !== "undefined" ? window.location.origin : ""): string {
  if (!path.startsWith("/")) return path;
  return `${origin.replace(/\/$/, "")}${path}`;
}
