import { AGENT_NAME } from "../config";
/** Room description, tag, and optional project label (issue #130). */
export const MAX_DESCRIPTION = 120;
export const MAX_TAG = 20;
/** Repository name or URL shown in the header and in the AGENTS.md section. */
export const MAX_PROJECT = 120;

export interface RoomMeta {
  description: string;
  tag: string;
  /** Short project label (repository name or URL); "" = none. */
  project: string;
}

const oneLine = (s: unknown, max: number) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** Clean description, tag, and project (one line, bounded; empty clears the field). */
export function cleanRoomMeta(input: { description?: string; tag?: string; project?: string }): RoomMeta {
  return {
    description: oneLine(input.description, MAX_DESCRIPTION),
    tag: oneLine(input.tag, MAX_TAG).toLowerCase(),
    project: oneLine(input.project, MAX_PROJECT),
  };
}

/** Read these fields from a stored room without assuming they exist. */
export const metaFromData = (data: Record<string, unknown> | undefined): RoomMeta =>
  cleanRoomMeta({
    description: data?.description as string,
    tag: data?.tag as string,
    project: data?.project as string,
  });

/**
 * Header subtitle: optional project, description, then bot count.
 * `botCount`: room bots (Maestro is not counted; she is always there).
 */
export function roomSubtitle(description: string, botCount: number, orchestratorName = AGENT_NAME, project = ""): string {
  const bots = botCount === 0 ? `aucun bot · ${orchestratorName}` : `${botCount} bot${botCount > 1 ? "s" : ""} et ${orchestratorName}`;
  const lead = [project, description].filter((part) => part.trim().length > 0).join(" · ");
  return lead ? `${lead} · ${bots}` : bots;
}
