import { useState } from "react";
import { APPROVAL_KIND_LABEL, APPROVAL_OUTCOME, approvalState, commandWarnings, revealText, timeLeft, type RoomApproval } from "../data/approvals";
import { userErrorMessage } from "../data/userError";

/** Texte écrit par un bot : les caractères invisibles sont remplacés par un signalement. Jamais de HTML ni de liens. */
function Revealed({ text, newlines = false }: { text: string; newlines?: boolean }) {
  return (
    <>
      {revealText(text, newlines).map((part, i) =>
        part.mark ? (
          <span key={i} className="approval__mark">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/** Demande en attente : le bot, l'action, la commande exacte et son dossier ; seuls deux boutons la tranchent. */
export function ApprovalCard({
  approval: a,
  now,
  onResolve,
  onOpenThread,
}: {
  approval: RoomApproval;
  now: number;
  onResolve: (id: string, allow: boolean) => Promise<void>;
  onOpenThread?: (threadId: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const warnings = a.command ? commandWarnings(a.command, a.cwd) : [];

  const answer = async (allow: boolean) => {
    setSending(true);
    setError("");
    try {
      await onResolve(a.id, allow);
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="rail-card proposal proposal--inline approval" aria-label={`Validation demandée par ${a.agentName}`}>
      <h3 className="rail-card__title">
        <i className="rail-card__dot" aria-hidden="true" />
        VALIDATION DEMANDÉE · {APPROVAL_KIND_LABEL[a.kind].toUpperCase()}
      </h3>
      <p className="approval__meta">
        <strong>
          <Revealed text={a.agentName} />
        </strong>{" "}
        · {timeLeft(a, now)}
      </p>
      <p className="approval__title">
        <Revealed text={a.title} />
      </p>
      {a.summary && (
        <p className="approval__text">
          <Revealed text={a.summary} />
        </p>
      )}
      {a.command && (
        <>
          <p className="approval__label">COMMANDE EXACTE</p>
          <code className="approval__code">
            <Revealed text={a.command} newlines />
          </code>
        </>
      )}
      {a.cwd && (
        <>
          <p className="approval__label">DOSSIER</p>
          <code className="approval__code">
            <Revealed text={a.cwd} newlines />
          </code>
        </>
      )}
      {warnings.length > 0 && (
        <ul className="approval__warnings">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {a.threadId && (
        <p className="approval__meta">
          Demandée dans un fil de réponses
          {onOpenThread ? (
            <>
              {" · "}
              <button type="button" className="thread-link" onClick={() => onOpenThread(a.threadId!)}>
                Ouvrir le fil
              </button>
            </>
          ) : null}
        </p>
      )}
      <p className="approval__meta">Valider donne le feu vert au bot, qui agit de son côté : le salon n'exécute rien.</p>
      <div className="proposal__actions">
        <button type="button" className="proposal__ok" disabled={sending} onClick={() => void answer(true)}>
          Valider
        </button>
        <button type="button" disabled={sending} onClick={() => void answer(false)}>
          Refuser
        </button>
      </div>
      {error && (
        <p className="approval__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Demande tranchée : une trace dans le fil, avec la commande concernée. */
export function ApprovalTrace({ approval: a, now }: { approval: RoomApproval; now: number }) {
  const state = approvalState(a, now);
  if (state === "pending") return null;
  return (
    <div className="approval-trace">
      <div className="system-note">
        {APPROVAL_OUTCOME[state]} : « <Revealed text={a.title} /> » (<Revealed text={a.agentName} />)
      </div>
      {a.command && (
        <code className="approval__code">
          <Revealed text={a.command} newlines />
        </code>
      )}
    </div>
  );
}
