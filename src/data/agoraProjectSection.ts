/**
 * Agora project section for AGENTS.md / CLAUDE.md (issue #130).
 * Implementation lives in tools/agora-room/section.mjs so the CLI and UI share one module.
 */

export type AgoraProjectSectionInput = {
  roomName: string;
  origin: string;
  mode: "local" | "cloud";
  description?: string;
  project?: string;
  language?: string;
  serverName?: string;
};

type ParseOriginOk = { ok: true; origin: string; hostname: string };
type ParseOriginErr = { ok: false; error: string };
type ParseServerOk = { ok: true; name: string };
type ParseServerErr = { ok: false; error: string };

type SectionModule = {
  AGORA_SECTION_START: string;
  AGORA_SECTION_END: string;
  mcpUrl: (origin: string) => string;
  serverNameForMode: (mode: "local" | "cloud") => string;
  shellSingleQuote: (value: string) => string;
  isSafeHostname: (hostname: string) => boolean;
  stripAgoraMarkers: (text: string) => string;
  parseRoomOrigin: (raw: string) => ParseOriginOk | ParseOriginErr;
  isLoopbackHostname: (hostname: string) => boolean;
  parseServerName: (value: unknown) => ParseServerOk | ParseServerErr;
  formatAgoraProjectSection: (input: AgoraProjectSectionInput) => string;
  wrapAgoraSection: (body: string) => string;
  applyAgoraSection: (fileText: string, sectionBody: string) => string;
};

// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- .mjs shared with the CLI; types asserted below
// @ts-expect-error TS7016: no types for tools/agora-room/section.mjs outside the app graph
import * as sectionNs from "../../tools/agora-room/section.mjs";

const section = sectionNs as SectionModule;

export const AGORA_SECTION_START = section.AGORA_SECTION_START;
export const AGORA_SECTION_END = section.AGORA_SECTION_END;
export const mcpUrl = section.mcpUrl;
export const serverNameForMode = section.serverNameForMode;
export const shellSingleQuote = section.shellSingleQuote;
export const isSafeHostname = section.isSafeHostname;
export const stripAgoraMarkers = section.stripAgoraMarkers;
export const parseRoomOrigin = section.parseRoomOrigin;
export const isLoopbackHostname = section.isLoopbackHostname;
export const parseServerName = section.parseServerName;
export const formatAgoraProjectSection = section.formatAgoraProjectSection;
export const wrapAgoraSection = section.wrapAgoraSection;
export const applyAgoraSection = section.applyAgoraSection;
