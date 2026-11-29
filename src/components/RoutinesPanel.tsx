import { useEffect, useState } from "react";
import { createRoutine, deleteRoutine, listRoutines, setRoutineEnabled, type RoutineView } from "../data/routinesApi";
import { messageForError, userErrorMessage } from "../data/userError";
import { useEscapeClose } from "./modalHooks";

interface BotChoice {
  id: string;
  name: string;
}

const ERRORS: Record<string, string> = {
  busy: "le salon était déjà en train de parler, cette occurrence a été sautée",
  offline: "le bot était hors ligne",
  resting: "le bot était en repos",
  unknown_bot: "le bot n'est plus dans le salon",
  expired: "l'occurrence était trop ancienne",
  rejected: "le texte a été refusé",
  duplicate: "déjà traitée",
  nomatch: "le filtre n'a pas correspondu",
  paused: "en pause",
  "skipped: stale": "l'application était fermée trop longtemps",
};

/**
 * Liste, pause et suppression des routines du salon. La création passe par les fonctions
 * (le secret d'un webhook n'est jamais relu). Indisponible dans le mode démo, qui n'a pas de serveur.
 */
export function RoutinesPanel({ roomId, roomName, bots, onClose }: { roomId: string; roomName: string; bots: BotChoice[]; onClose: () => void }) {
  const [routines, setRoutines] = useState<RoutineView[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [botId, setBotId] = useState(bots[0]?.id ?? "");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<"schedule" | "webhook">("schedule");
  const [cron, setCron] = useState("0 9 * * 1-5");
  const [timezone, setTimezone] = useState("UTC");
  const [provider, setProvider] = useState<"github" | "stripe" | "slack" | "standard">("github");
  const [secret, setSecret] = useState("");
  const [match, setMatch] = useState("");
  const [createdUrl, setCreatedUrl] = useState("");

  const reload = () => {
    setError("");
    return listRoutines(roomId)
      .then(setRoutines)
      .catch((e: unknown) => setError(userErrorMessage(e)));
  };

  useEscapeClose(onClose);

  useEffect(() => {
    void reload();
  }, [roomId]);

  const submit = async () => {
    setError("");
    setCreatedUrl("");
    try {
      const saved = await createRoutine({
        name,
        roomId,
        botId,
        prompt,
        trigger: kind === "schedule" ? { type: "schedule", cron, timezone } : { type: "webhook", provider, secret, ...(match.trim() ? { match: match.trim() } : {}) },
      });
      setName("");
      setPrompt("");
      setSecret("");
      setMatch("");
      if (saved.webhookUrl) setCreatedUrl(saved.webhookUrl);
      await reload();
    } catch (e) {
      setError(userErrorMessage(e));
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="routines-title" onClick={onClose}>
      <div className="modal__card routines" onClick={(e) => e.stopPropagation()}>
        <h2 id="routines-title">Routines · {roomName}</h2>
        <p className="modal__muted">Une routine donne la parole à un bot, une seule fois. Elle n'écrit pas à sa place et n'interrompt pas un tour en cours.</p>
        {routines === null && <p className="modal__muted">Chargement…</p>}
        {routines?.length === 0 && <p className="modal__muted">Aucune routine pour ce salon.</p>}
        <ul className="routines__list">
          {routines?.map((routine) => (
            <li key={routine.id} className="routine">
              <strong>{routine.name}</strong>
              <span className="modal__muted">
                {routine.triggerType === "schedule" ? `${routine.cron} (${routine.timezone || "UTC"})` : `webhook ${routine.provider}`}
                {routine.enabled ? "" : " · en pause"}
                {routine.lastError ? ` · ${ERRORS[routine.lastError] ?? messageForError({ code: routine.lastError })}` : ""}
              </span>
              <span className="modal__muted">{routine.prompt}</span>
              {routine.webhookUrl && <code className="routine__url">{routine.webhookUrl}</code>}
              <div className="routine__actions">
                <button type="button" onClick={() => void setRoutineEnabled(routine.id, !routine.enabled).then(reload).catch((e: unknown) => setError(userErrorMessage(e)))}>
                  {routine.enabled ? "Pause" : "Reprendre"}
                </button>
                <button type="button" className="modal__close" onClick={() => void deleteRoutine(routine.id).then(reload).catch((e: unknown) => setError(userErrorMessage(e)))}>
                  Supprimer
                </button>
              </div>
            </li>
          ))}
        </ul>
        <h3>Nouvelle routine</h3>
        {bots.length === 0 ? (
          <p className="modal__muted">Branche d'abord un bot dans ce salon.</p>
        ) : (
          <>
            <input placeholder="Nom" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <select value={botId} onChange={(e) => setBotId(e.target.value)} aria-label="Bot">
              {bots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name}
                </option>
              ))}
            </select>
            <textarea placeholder="Consigne donnée au bot" value={prompt} maxLength={2000} rows={3} onChange={(e) => setPrompt(e.target.value)} />
            <div className="routine__actions">
              <button type="button" className={kind === "schedule" ? "tab tab--active" : "tab"} onClick={() => setKind("schedule")}>
                Horaire
              </button>
              <button type="button" className={kind === "webhook" ? "tab tab--active" : "tab"} onClick={() => setKind("webhook")}>
                Webhook
              </button>
            </div>
            {kind === "schedule" ? (
              <>
                <input aria-label="Expression cron" placeholder="0 9 * * 1-5" value={cron} onChange={(e) => setCron(e.target.value)} />
                <input aria-label="Fuseau horaire" placeholder="UTC" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
              </>
            ) : (
              <>
                <select aria-label="Fournisseur" value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
                  <option value="github">GitHub</option>
                  <option value="stripe">Stripe</option>
                  <option value="slack">Slack</option>
                  <option value="standard">Standard</option>
                </select>
                <input aria-label="Secret" type="password" placeholder="Secret de signature" value={secret} onChange={(e) => setSecret(e.target.value)} />
                <input aria-label="Filtre" placeholder={'Filtre optionnel, ex. body.action == "closed"'} value={match} onChange={(e) => setMatch(e.target.value)} />
              </>
            )}
            <button type="button" disabled={!name.trim() || !prompt.trim() || !botId} onClick={() => void submit()}>
              Créer
            </button>
          </>
        )}
        {createdUrl && (
          <p className="modal__muted">
            Adresse du webhook (le secret ne sera plus affiché) : <code className="routine__url">{createdUrl}</code>
          </p>
        )}
        {error && (
          <p className="room-new__error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="modal__close" onClick={onClose}>
          Fermer
        </button>
      </div>
    </div>
  );
}
