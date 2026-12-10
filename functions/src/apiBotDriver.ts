import { adminDb } from "./admin.js";
import { runApiBotTurn } from "./apiBot.js";
import { botCryptoKey } from "./botSecrets.js";
import type { ApiBotDriver, Msg } from "./engine.js";
import { roomPort } from "./enginePort.js";
import { contextToText } from "./roomContext.js";
import { withSharedNote } from "./engine.js";
import { oauthStore } from "./oauthFirestore.js";
import { isRoomArchived } from "./roomsLifecycle.js";
import { withThreadRoot } from "./replyThreads.js";

/** Build the driver that calls a model provider when an API bot gets the floor. */
export function apiBotDriver(roomId: string, uid: string, cryptoKey = botCryptoKey()): ApiBotDriver {
  const port = roomPort(roomId, uid);
  const store = oauthStore();
  return {
    async run({ botId, instruction, epoch }) {
      const roomData = (await adminDb().doc(`rooms/${roomId}`).get()).data();
      if (!roomData || roomData.ownerUid !== uid || isRoomArchived(roomData)) {
        return { ok: false, error: "Salon archivé ou introuvable." };
      }
      const turn = await port.turn();
      if (turn.epoch !== epoch || turn.speakerId !== botId) return { ok: false, error: "Tour déjà terminé." };
      const bot = await store.getBot(botId);
      if (!bot || bot.ownerUid !== uid || bot.mode !== "api") return { ok: false, error: "Bot API introuvable." };
      const bots = await port.bots();
      const names = new Map(bots.map((b) => [b.id, b.name]));
      const context = withSharedNote(contextToText(await port.context(), (id) => names.get(id) ?? id), await port.sharedNote());
      const threadId = turn.threadId || null;
      let messages = await port.messages();
      if (threadId && !messages.some((m) => m.id === threadId)) {
        const root = await port.message(threadId);
        messages = withThreadRoot(messages, threadId, root as Msg | null);
      }
      return runApiBotTurn({
        roomId,
        bot,
        instruction,
        messages,
        context,
        names,
        threadId,
        cryptoKey,
      });
    },
  };
}
