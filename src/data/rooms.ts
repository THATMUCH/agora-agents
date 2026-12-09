import { collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";
import { db, functions } from "../firebase";
import { cleanRoomName, prepareRoomCreation, roomNameError } from "./roomName";
import { cleanRoomMeta, metaFromData } from "./roomMeta";

export { cleanRoomName };
export { partitionRooms, selectableRooms } from "./roomLifecycle";

export interface RoomInfo {
  id: string;
  name: string;
  createdAt: number;
  /** « Salon de développement » (sous le titre) ; "" = aucune */
  description: string;
  /** « tests » (à côté du nom dans la liste) ; "" = aucune */
  tag: string;
  /** Repository name or URL for this room; "" = none (issue #130). */
  project: string;
  /** When set, the room is hidden from the default list and restorable. */
  archivedAt: number | null;
}

function archivedAtFrom(data: Record<string, unknown> | undefined): number | null {
  const at = data?.archivedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0 ? at : null;
}

/** Les salons du compte connecté (triés du plus ancien au plus récent ; pas d'index composite nécessaire). */
export function useRooms(uid: string): RoomInfo[] | null {
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "rooms"), where("ownerUid", "==", uid)),
        (s) =>
          setRooms(
            s.docs
              .map((d) => ({
                id: d.id,
                name: String(d.data().name ?? d.id),
                createdAt: Number(d.data().createdAt) || 0,
                ...metaFromData(d.data()),
                archivedAt: archivedAtFrom(d.data()),
              }))
              .sort((a, b) => a.createdAt - b.createdAt),
          ),
        (e) => console.error("rooms", e),
      ),
    [uid],
  );
  return rooms;
}

/**
 * Creates the room on the server so the admission limit applies in hosted and local mode.
 * `uid` is the signed-in member; the server reads the session and does not trust this argument.
 * `botIds`, when set, are the bots invited at creation (the list can change later). With no list, the room admits every bot of the account.
 * `otherNames` are the account's current room names. A duplicate is refused here, and again on the server.
 */
export async function createRoom(_uid: string, rawName: string, botIds?: string[], otherNames: string[] = []): Promise<string> {
  const prepared = prepareRoomCreation(rawName, otherNames);
  if (!prepared.ok) throw new Error(prepared.error);
  const call = httpsCallable<{ name: string; botIds?: string[] }, { id: string }>(functions, "createRoom");
  const { data } = await call({ name: prepared.name, ...(botIds ? { botIds } : {}) });
  return data.id;
}

/**
 * Renomme un salon (réservé à son propriétaire par `firestore.rules`). `otherNames` : les noms des autres salons du compte,
 * pour refuser un doublon. Seul le nom change : messages, mémoire, bots et tour en cours restent intacts.
 */
export async function renameRoom(roomId: string, rawName: string, otherNames: string[] = []): Promise<string> {
  const error = roomNameError(rawName, otherNames);
  if (error) throw new Error(error);
  const name = cleanRoomName(rawName);
  await updateDoc(doc(db, "rooms", roomId), { name });
  return name;
}

/**
 * Change description, tag and/or project (owner-only via `firestore.rules`).
 * Only keys present on `input` are written; omit a key to leave it unchanged.
 * Pass an empty string to clear that field.
 */
export async function updateRoomMeta(roomId: string, input: { description?: string; tag?: string; project?: string }): Promise<void> {
  const cleaned = cleanRoomMeta(input);
  const patch: { description?: string; tag?: string; project?: string } = {};
  if ("description" in input) patch.description = cleaned.description;
  if ("tag" in input) patch.tag = cleaned.tag;
  if ("project" in input) patch.project = cleaned.project;
  if (Object.keys(patch).length === 0) return;
  await updateDoc(doc(db, "rooms", roomId), patch);
}

/** Hide a room from the default list. Owner-only; enforced by the `archiveRoom` callable. */
export async function archiveRoom(roomId: string): Promise<void> {
  await httpsCallable<{ roomId: string }, { id: string }>(functions, "archiveRoom")({ roomId });
}

/** Restore an archived room to the default list. */
export async function unarchiveRoom(roomId: string): Promise<void> {
  await httpsCallable<{ roomId: string }, { id: string }>(functions, "unarchiveRoom")({ roomId });
}

/**
 * Permanently delete a room and its related data. Owner-only; the server refuses
 * a direct client delete and cleans subcollections plus routines.
 */
export async function deleteRoom(roomId: string): Promise<void> {
  await httpsCallable<{ roomId: string }, { id: string }>(functions, "deleteRoom")({ roomId });
}
