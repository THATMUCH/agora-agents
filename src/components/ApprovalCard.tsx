import { useState } from "react";
import { approvalState, canDecideApproval, commandWarnings, revealText, timeLeft, type RoomApproval } from "../data/approvals";
import { approvalUi } from "../data/approvalUi";
import { currentLanguage } from "../data/uiLanguage";
import { userErrorMessage } from "../data/userError";

/** Text from a bot: invisible characters are replaced by a marker. Never HTML or links. */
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

function formatWhen(ts: number, language: string): string {
  try {
    return new Intl.DateTimeFormat(language === "en" ? "en" : "fr", { dateStyle: "short", timeStyle: "short" }).format(ts);
  } catch {
    return new Date(ts).toISOString();
  }
}

/** Pending request: bot, action, exact command and folder; only expected deciders see the buttons. */
export function ApprovalCard({
  approval: a,
  now,
  uid,
  onResolve,
  onOpenThread,
}: {
  approval: RoomApproval;
  now: number;
  /** Signed-in human; buttons stay hidden when this uid is not an expected decider. */
  uid?: string | null;
  onResolve: (id: string, allow: boolean) => Promise<void>;
  onOpenThread?: (threadId: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const language = currentLanguage();
  const ui = approvalUi(language);
  const warnings = a.command ? commandWarnings(a.command, a.cwd, language) : [];
  const mayDecide = canDecideApproval(a, uid);
  const waitingLabel =
    a.expectedDeciders && a.expectedDeciders.length > 0 ? ui.waitingFor(a.expectedDeciders.join(", ")) : ui.waitingForAnyone;

  const answer = async (allow: boolean) => {
    if (!mayDecide) return;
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
    <section className="rail-card proposal proposal--inline approval" aria-label={`Approval requested by ${a.agentName}`}>
      <h3 className="rail-card__title">
        <i className="rail-card__dot" aria-hidden="true" />
        {ui.kindLabel[a.kind].toUpperCase()}
      </h3>
      <p className="approval__meta">
        <strong>
          <Revealed text={a.agentName} />
        </strong>{" "}
        · {timeLeft(a, now, language)}
      </p>
      <p className="approval__meta">{waitingLabel}</p>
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
          <p className="approval__label">{ui.commandLabel.toUpperCase()}</p>
          <code className="approval__code">
            <Revealed text={a.command} newlines />
          </code>
        </>
      )}
      {a.cwd && (
        <>
          <p className="approval__label">{ui.folderLabel.toUpperCase()}</p>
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
          {ui.threadHint}
          {onOpenThread ? (
            <>
              {" · "}
              <button type="button" className="thread-link" onClick={() => onOpenThread(a.threadId!)}>
                {ui.openThread}
              </button>
            </>
          ) : null}
        </p>
      )}
      <p className="approval__meta">{ui.allowHint}</p>
      {mayDecide ? (
        <div className="proposal__actions">
          <button type="button" className="proposal__ok" disabled={sending} onClick={() => void answer(true)}>
            {ui.allow}
          </button>
          <button type="button" disabled={sending} onClick={() => void answer(false)}>
            {ui.deny}
          </button>
        </div>
      ) : (
        <p className="approval__meta" role="status">
          {waitingLabel}
        </p>
      )}
      {error && (
        <p className="approval__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Settled request: a short trace in the thread, with who decided when known. */
export function ApprovalTrace({ approval: a, now }: { approval: RoomApproval; now: number }) {
  const state = approvalState(a, now);
  if (state === "pending") return null;
  const language = currentLanguage();
  const ui = approvalUi(language);
  const decided =
    a.decidedBy && a.decidedAt
      ? ui.decidedBy(a.decidedBy, formatWhen(a.decidedAt, language))
      : a.decidedBy
        ? ui.decidedBy(a.decidedBy, "")
        : null;
  return (
    <div className="approval-trace">
      <div className="system-note">
        {ui.outcome[state]} : « <Revealed text={a.title} /> » (<Revealed text={a.agentName} />)
        {decided ? ` · ${decided}` : ""}
      </div>
      {a.command && (
        <code className="approval__code">
          <Revealed text={a.command} newlines />
        </code>
      )}
    </div>
  );
}
