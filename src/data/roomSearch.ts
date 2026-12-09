import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import type { RoomState } from "../types";
import {
  cleanSearchFilters,
  searchLoadedContent,
  type LoadedRoomContent,
  type SearchFilters,
  type SearchHit,
  type SearchKind,
  type SearchMode,
  type SearchResult,
} from "../../functions/src/roomSearch.js";
import { runtimeMode, type RuntimeMode } from "./runtimeMode";

export type { SearchFilters, SearchHit, SearchKind, SearchMode, SearchResult };

export interface SearchRoomInfo {
  id: string;
  name: string;
  ownerUid?: string;
  memberUids?: string[];
  archivedAt?: number | null;
}

/** Build the loaded-window payload for the current room (hosted / demo). */
export function loadedContentFromRoom(roomId: string, roomName: string, state: RoomState, archived = false): LoadedRoomContent {
  return {
    roomId,
    roomName,
    archived,
    messages: state.messages.map((m) => ({
      id: m.id,
      authorId: m.authorId,
      kind: m.kind,
      text: m.text,
      instruction: m.instruction,
      detail: m.detail,
      status: m.status,
      ts: m.ts,
    })),
    memory: state.memory.map((f) => ({
      id: f.id,
      text: f.text,
      source: f.source,
      kind: f.kind,
      ts: f.ts,
    })),
    approvals: state.approvals.map((a) => ({
      id: a.id,
      agentId: a.agentId,
      title: a.title,
      summary: a.summary,
      command: a.command,
      status: a.status,
      createdAt: a.createdAt,
    })),
    shared: {
      note: state.shared.note,
      noteUpdatedBy: state.shared.noteUpdatedBy,
      noteUpdatedAt: state.shared.noteUpdatedAt,
      log: state.shared.log.map((e) => ({ id: e.id, text: e.text, by: e.by, op: e.op, at: e.at })),
    },
  };
}

function accessFromRooms(uid: string, rooms: readonly SearchRoomInfo[]) {
  return rooms.map((room) => ({
    id: room.id,
    data: {
      ownerUid: room.ownerUid ?? uid,
      memberUids: room.memberUids,
      archivedAt: room.archivedAt ?? null,
      name: room.name,
    },
  }));
}

/**
 * Run search for the signed-in person.
 * Local mode calls the FTS callable. Hosted and demo scan only the loaded window.
 */
export async function runRoomSearch(input: {
  uid: string;
  filters: SearchFilters;
  rooms: readonly SearchRoomInfo[];
  loaded: readonly LoadedRoomContent[];
  mode?: RuntimeMode;
}): Promise<SearchResult> {
  const filters = cleanSearchFilters(input.filters);
  if (!filters) return { mode: runtimeMode() === "local" ? "fts" : "clientLimited", hits: [] };

  const mode = input.mode ?? runtimeMode();
  if (mode === "local") {
    const call = httpsCallable<SearchFilters, SearchResult>(functions, "searchRoomContent");
    const { data } = await call(filters);
    return data;
  }

  return searchLoadedContent(input.uid, input.loaded, filters, accessFromRooms(input.uid, input.rooms));
}

/** Format a hit timestamp for the results list. */
export function formatSearchHitTime(ts: number, language?: string): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString(language?.startsWith("en") ? "en-GB" : "fr-FR", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return new Date(ts).toISOString();
  }
}
