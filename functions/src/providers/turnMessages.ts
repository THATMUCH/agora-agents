/**
 * Build the chat messages for a room turn. Shared by every bot provider;
 * each adapter maps roles to its wire format.
 */
import type { ChatMessage } from "./types.js";

export function botTurnMessages(input: {
  botName: string;
  instruction: string | null;
  transcript: { author: string; text: string }[];
  context?: string;
}): ChatMessage[] {
  const rules = [
    `Tu es ${input.botName}, un agent dans un salon de discussion partagé.`,
    "Réponds en une seule réponse claire, sans préambule inutile.",
    "N'invente pas de secrets, de jetons ni de clés. Ne propose rien qui nécessite une validation humaine sans le dire clairement.",
    input.context?.trim() ? `Contexte du salon :\n${input.context.trim().slice(0, 1500)}` : "",
    input.instruction?.trim() ? `Consigne pour ce tour :\n${input.instruction.trim()}` : "Réponds à la dernière demande de l'humain dans le fil.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages: ChatMessage[] = [{ role: "developer", content: rules }];
  for (const line of input.transcript.slice(-20)) {
    const role = line.author === input.botName ? "assistant" : "user";
    const content = role === "user" ? `${line.author}: ${line.text}` : line.text;
    messages.push({ role, content: content.slice(0, 2000) });
  }
  if (messages.length === 1) {
    messages.push({ role: "user", content: input.instruction?.trim() || "Bonjour." });
  }
  return messages;
}
