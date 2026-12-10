import { AGENT_NAME } from "./config.js";
import { defineSecret } from "firebase-functions/params";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { adminDb } from "./admin.js";
import { isAllowed } from "./access.js";
import { aiSettings } from "./ai.js";
import { aiBrain } from "./brain.js";
import { apiBotDriver } from "./apiBotDriver.js";
import { BOT_API_CRYPTO_KEY, readBotCryptoSecret } from "./botSecrets.js";
import { getAuth } from "firebase-admin/auth";
import { readMessageTargets } from "./agentMentions.js";
import { Engine, type Brain, type Msg } from "./engine.js";
import { roomPort } from "./enginePort.js";
import { requesterAfterHumanMessage } from "./messageWrite.js";
import { isRoomArchived } from "./roomsLifecycle.js";

// Défini par : firebase functions:secrets:set AI_API_KEY   (jamais dans le code ; « none » si AI_PROVIDER=none)
const AI_API_KEY = defineSecret("AI_API_KEY");
const REGION = "europe-west1";

/**
 * Maestro, côté serveur : chaque message texte d'un salon déclenche l'étape suivante.
 *  - message de l'humain  → cadrage, choix du premier bot, consigne
 *  - réponse d'un bot     → relais vers le suivant, ou synthèse + cartes à valider
 * Les messages de Maestro elle-même, les notes et les cartes ne déclenchent rien.
 * Un bot en mode API est appelé ici (clé scellée), pas via MCP.
 *
 * BOT_API_CRYPTO_KEY is required on hosted deploys (even MCP-only): Firebase binds
 * declared secrets at deploy time. Set it with `openssl rand -hex 32`.
 */
export const orchestratorOnMessage = onDocumentCreated(
  { document: "rooms/{roomId}/messages/{msgId}", region: REGION, secrets: [AI_API_KEY, BOT_API_CRYPTO_KEY], timeoutSeconds: 180, maxInstances: 10 },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.kind !== "text" || data.authorId === "orchestrator") return;
    const { roomId, msgId } = event.params;
    const roomData = (await adminDb().doc(`rooms/${roomId}`).get()).data();
    const uid = roomData?.ownerUid as string | undefined;
    if (!uid || isRoomArchived(roomData)) return;

    // Un compte non autorisé ne consomme jamais ta clé, même s'il a réussi à créer un salon.
    if (!isAllowed((await getAuth().getUser(uid)).email)) return;
    let brain: Brain | null = null;
    try {
      const settings = aiSettings();
      const key = AI_API_KEY.value();
      if (settings.provider !== "none" && key) brain = aiBrain(uid, settings, key);
    } catch (e) {
      console.error("Réglage de l'IA invalide", e);
    }
    const engine = new Engine(roomPort(roomId, uid), brain, Date.now, apiBotDriver(roomId, uid, readBotCryptoSecret()));
    const targets = readMessageTargets(data.targets);
    const threadId = typeof data.threadId === "string" && data.threadId ? data.threadId : undefined;
    const msg: Msg = {
      id: msgId,
      authorId: String(data.authorId),
      kind: "text",
      text: String(data.text ?? ""),
      ts: Number(data.ts) || Date.now(),
      ...(targets ? { targets } : {}),
      ...(threadId ? { threadId } : {}),
    };
    try {
      if (msg.authorId === "human") {
        // Server-written requester for approval routing. Rules already require
        // authorUid == auth.uid on client creates; admin SDK writes are trusted.
        // Bridge inbound (bridgeSource) must not set or overwrite lastHumanUid.
        const members = [uid, ...(Array.isArray(roomData?.memberUids) ? roomData.memberUids : [])]
          .filter((id): id is string => typeof id === "string" && id.trim() !== "")
          .map((id) => id.trim());
        const requester = requesterAfterHumanMessage(data, members, uid);
        if (requester) {
          await adminDb().doc(`rooms/${roomId}`).update({ lastHumanUid: requester, lastHumanAt: Date.now() });
        }
        await engine.onHuman(msg);
      } else await engine.onBotReply(msg);
    } catch (e) {
      // Le chien de garde rendra la main si Maestro reste bloquée en réflexion.
      console.error(`${AGENT_NAME} : étape en échec`, roomId, e);
    }
  },
);

/** Chien de garde : toutes les minutes, rend la main aux salons où un bot (ou Maestro) ne répond plus. */
export const orchestratorWatchdog = onSchedule(
  { schedule: "every 1 minutes", region: REGION, timeoutSeconds: 120, maxInstances: 1, secrets: [BOT_API_CRYPTO_KEY] },
  async () => {
    const db = adminDb();
    const waiting = await db.collection("rooms").where("turn.state", "==", "waiting_bot").get();
    const cryptoKey = readBotCryptoSecret();
    for (const room of waiting.docs) {
      const data = room.data();
      const uid = data.ownerUid as string | undefined;
      if (!uid || isRoomArchived(data)) continue;
      try {
        await new Engine(roomPort(room.id, uid), null, Date.now, apiBotDriver(room.id, uid, cryptoKey)).checkTimeout();
      } catch (e) {
        console.error("Chien de garde : échec", room.id, e);
      }
    }
  },
);
