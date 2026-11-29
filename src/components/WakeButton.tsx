import { useState } from "react";
import { requestBotWake, setBotRest } from "../data/botsApi";
import { currentLanguage, hostedAction, runtimeMode } from "../data/runtimeMode";
import { userErrorMessage } from "../data/userError";
import type { Agent, RoomState } from "../types";
import { wakeAction } from "./wakeLogic";

/**
 * Bouton « Réveiller » / « Mettre en veille » d'un bot (barre de gauche et fiche du bot).
 * Dépose la demande sur la fiche du bot ; le lanceur local démarre ou arrête sa session.
 * Désactivé pendant l'envoi et tant qu'une demande attend la réponse du lanceur.
 */
export function WakeButton({ bot, presence, now, variant = "sidebar" }: {
  bot: Agent;
  presence: RoomState["presence"];
  now: number;
  variant?: "sidebar" | "profile";
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const action = wakeAction(bot, presence, now);
  if (!action) return null;
  const hosted = hostedAction(runtimeMode(), action.action === "stop" ? "sleep" : action.action === "lift-rest" ? "rest" : "wake", currentLanguage());

  const click = async () => {
    if (!hosted.enabled) return;
    setSending(true);
    setError("");
    try {
      if (action.action === "lift-rest") await setBotRest(bot.id, null);
      else await requestBotWake(bot.id, action.action);
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <span className={`wake wake--${variant}`}>
      <button
        type="button"
        className="wake__btn"
        disabled={!hosted.enabled || action.disabled || sending}
        title={hosted.enabled ? (action.action === "stop" ? `Endormir ${bot.name} (arrêter sa session via le lanceur)` : `Réveiller ${bot.name} (lancer sa session via le lanceur)`) : hosted.reason}
        onClick={(e) => {
          e.stopPropagation();
          void click();
        }}
      >
        {sending ? "Envoi…" : action.label}
      </button>
      {error && (
        <span className="wake__error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
