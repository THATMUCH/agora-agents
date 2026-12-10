import { AGENT_NAME } from "../config";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HUMAN, findAgent } from "../data/agents";
import { buildThread } from "../data/approvals";
import { mainTimelineMessages, replyPreview, searchFocusTarget } from "../data/replyThreads";
import { MAX_TURNS_WITHOUT_HUMAN } from "../data/rules";
import { activityOf, seenAgo } from "../data/presence";
import type { Agent, BusyInputMode, Message, RoomState } from "../types";
import { normalizeBusyInputDefault, resolveBusyMode } from "../data/busyInput";
import { ApprovalCard, ApprovalTrace } from "./ApprovalCard";
import { Composer } from "./Composer";
import { MentionText } from "./MentionText";
import { Avatar } from "./Sidebar";
import { ThreadPanel } from "./ThreadPanel";
import { currentLanguage } from "../data/runtimeMode";
import { roomLifecycleUi } from "../data/roomLifecycleUi";
import { activeProposal, badgeFor, isQuestion, orchestratorTour, latestFact, parseBlocks, proposalTarget, railStatus } from "./chatLogic";

const fmt = (ts: number) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

type Resolve = (id: string, verdict: "validated" | "rejected", editedText?: string) => void;
type Answer = (id: string, answer: string) => void;

/** Heure courante rafraîchie : les badges d'état (présence, repos) expirent sans action de l'utilisateur. */
function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Paragraphes et listes d'un message, mentions mises en avant ligne par ligne. */
function MessageBody({ text, agents }: { text: string; agents: Agent[] }) {
  return (
    <div className="msg__text">
      {parseBlocks(text).map((b, i) =>
        b.type === "p" ? (
          <p key={i} className="msg__p">
            <MentionText text={b.text} agents={agents} />
          </p>
        ) : (
          <ul key={i} className="msg__list">
            {b.items.map((item, j) => (
              <li key={j}>
                <span className={item.check ? "msg__mark msg__mark--check" : "msg__mark"} aria-hidden="true">
                  {item.check ? "✓" : "•"}
                </span>
                <span>
                  <MentionText text={item.text} agents={agents} />
                </span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

/**
 * Carte à trancher, dans la conversation, une à la fois : Valider (→ mémoire), Modifier puis valider, ou Refuser.
 * Carte de branchement (`m.setup`) : sans « Modifier » ni mémoire. Carte-question (texte en « ? ») : un champ de
 * réponse, qui part dans le salon comme un message d'Admin, sans rien écrire en mémoire.
 */
function ProposalCard({ m, onResolve, onAnswer }: { m: Message; onResolve: Resolve; onAnswer: Answer }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  const [reply, setReply] = useState("");
  const [missing, setMissing] = useState(false);
  const question = isQuestion(m);
  const label = question ? "Question de " + AGENT_NAME : m.setup ? "Branchement à valider" : "Décision en attente";
  return (
    <section className="rail-card proposal proposal--inline" aria-label={label}>
      <h3 className="rail-card__title">
        <i className="rail-card__dot" aria-hidden="true" />
        {question ? `${AGENT_NAME.toUpperCase()} TE POSE UNE QUESTION` : m.setup ? "À VALIDER" : "DÉCISION EN ATTENTE"}
      </h3>
      {editing ? (
        <textarea value={draft} maxLength={220} rows={3} autoFocus onChange={(e) => setDraft(e.target.value)} aria-label="Modifier la décision proposée" />
      ) : (
        <p className="proposal__text">{m.text}</p>
      )}
      {question ? (
        <>
          <input value={reply} maxLength={500} placeholder="Ta réponse" aria-label="Ta réponse" onChange={(e) => (setReply(e.target.value), setMissing(false))} />
          {missing && <p className="gate__error">Écris ta réponse pour continuer.</p>}
          <div className="proposal__actions">
            <button
              className="proposal__ok"
              onClick={() => (reply.trim() ? onAnswer(m.id, reply) : setMissing(true))}
            >
              Répondre
            </button>
            <button onClick={() => onResolve(m.id, "rejected")}>Passer</button>
          </div>
        </>
      ) : (
        <div className="proposal__actions">
          <button className="proposal__ok" onClick={() => onResolve(m.id, "validated", editing ? draft : undefined)} disabled={editing && !draft.trim()}>
            Valider
          </button>
          {!m.setup && <button onClick={() => setEditing((e) => !e)}>{editing ? "Annuler" : "Modifier"}</button>}
          <button onClick={() => onResolve(m.id, "rejected")}>Refuser</button>
        </div>
      )}
    </section>
  );
}

/** Trace d'une décision validée : ce qui s'est passé, et, si un bot est nommé, un bouton (un clic d'Admin) pour lui demander d'agir. */
function ValidatedNote({ m, agents, onSend }: { m: Message; agents: Agent[]; onSend: (text: string) => void }) {
  const [sent, setSent] = useState(false);
  const bot = !m.setup && !isQuestion(m) ? proposalTarget(m, agents) : null;
  return (
    <div className="system-note">
      {m.setup ? "✓ Branchement validé" : isQuestion(m) ? "✓ Réponse envoyée" : "✓ Décision validée · ajoutée à la mémoire. Aucun bot n'a été lancé : mentionne un bot (@nom) pour continuer"} : « {m.text} »
      {bot && (
        <div className="proposal__actions">
          <button
            disabled={sent}
            onClick={() => {
              setSent(true);
              onSend(`@${bot.name} peux-tu agir sur cette décision validée : ${m.text}`);
            }}
          >
            {sent ? "Message envoyé" : `Demander à @${bot.name} d'agir là-dessus`}
          </button>
        </div>
      )}
    </div>
  );
}

/** Colonne de droite de l'écran Conversation : décisions en attente, état réel des bots, dernier fait de mémoire. */
function Rail({ room, now, busy, onOpenMemory, onSelectBot }: {
  room: RoomState;
  now: number;
  busy: boolean;
  onOpenMemory?: () => void;
  onSelectBot?: (id: string) => void;
}) {
  const fact = latestFact(room.memory);
  return (
    <aside className="rail" aria-label="État du salon">
            <section className="rail-card" aria-label="État des bots du salon">
        <h3 className="rail-card__title">ÉTAT DES BOTS DU SALON</h3>
        <ul className="rail-bots">
          {room.agents.map((a) => {
            const st = railStatus(a, room.presence, now, busy);
            const open = onSelectBot && (a.mode === "mcp" || a.mode === "api") ? () => onSelectBot(a.id) : undefined;
            return (
              <li
                key={a.id}
                className={open ? "rail-bot rail-bot--clickable" : "rail-bot"}
                {...(open
                  ? {
                      role: "button" as const,
                      tabIndex: 0,
                      title: `Voir la fiche de ${a.name}`,
                      onClick: open,
                      onKeyDown: (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open()),
                    }
                  : {})}
              >
                <Avatar initials={a.initials} color={a.color} size={30} />
                <span className="rail-bot__text">
                  <strong>{a.name}</strong>
                  <span title={st.label}>{st.label}</span>
                </span>
                <i className={`dot dot--${st.tone}`} title={st.label} />
              </li>
            );
          })}
        </ul>
      </section>
      <section className="rail-card" aria-label="Mémoire du salon">
        <h3 className="rail-card__title">MÉMOIRE DU SALON</h3>
        {fact ? (
          <>
            <p className="rail-memory__text">{fact.text}</p>
            {fact.ts > 0 && (
              <p className="rail-memory__meta">
                Déposé par {fact.source} · {seenAgo(Math.max(now - fact.ts, 0))}
              </p>
            )}
          </>
        ) : (
          <p className="rail-memory__meta">Rien en mémoire pour l'instant dans ce salon.</p>
        )}
        {onOpenMemory && (
          <button type="button" className="rail-memory__open" onClick={onOpenMemory}>
            Ouvrir la mémoire du salon
          </button>
        )}
      </section>
    </aside>
  );
}

function Item({ m, agents, presence, now, tourLabel, onResolve, onAnswer, onSend, active, focused, replyHint, onOpenThread, onReply }: {
  onResolve: Resolve;
  onAnswer: Answer;
  onSend: (text: string) => void;
  /** Id de la seule carte à trancher maintenant. */
  active: string | null;
  m: Message;
  agents: Agent[];
  presence: RoomState["presence"];
  now: number;
  tourLabel?: string;
  /** Highlighted after opening a search hit. */
  focused?: boolean;
  replyHint?: { count: number; lastSpeaker: string } | null;
  onOpenThread?: (threadId: string) => void;
  onReply?: (rootId: string) => void;
}) {
  const focusClass = focused ? " msg--focus" : "";
  if (m.kind === "proposal") {
    // Une seule carte se tranche à la fois, dans le fil : la plus ancienne. Les autres attendent leur tour.
    if (m.status === "pending") {
      return active === m.id ? (
        <div id={`msg-${m.id}`} className={focused ? "msg--focus" : undefined}>
          <ProposalCard m={m} onResolve={onResolve} onAnswer={onAnswer} />
        </div>
      ) : (
        <div id={`msg-${m.id}`} className={`system-note${focusClass}`}>
          {isQuestion(m) ? "Question en attente" : "Décision en attente"} (après la précédente) : « {m.text} »
        </div>
      );
    }
    if (m.status === "validated") {
      return (
        <div id={`msg-${m.id}`} className={focused ? "msg--focus" : undefined}>
          <ValidatedNote m={m} agents={agents} onSend={onSend} />
        </div>
      );
    }
    return (
      <div id={`msg-${m.id}`} className={`system-note${focusClass}`}>
        {m.setup ? "✗ Branchement refusé" : isQuestion(m) ? "Question passée" : "✗ Décision refusée"} : « {m.text} »
      </div>
    );
  }
  if (m.kind === "system") return <div id={`msg-${m.id}`} className={`system-note${focusClass}`}>{m.text}</div>;

  const agent = findAgent(agents, m.authorId);
  // Auteur inconnu (ex. bot retiré de la liste) : on l'affiche tel quel, jamais sous le nom de l'humain.
  const unknown = !agent && m.authorId !== HUMAN.id;
  const author = agent ?? (unknown ? { initials: "?", color: "#9a9aa5" } : HUMAN);
  const name = agent ? agent.name : unknown ? m.authorId : HUMAN.name;
  const sub = agent ? `${agent.subtitle || agent.house} · ${fmt(m.ts)}` : fmt(m.ts);

  const replyBar =
    onReply || replyHint ? (
      <div className="msg-card__thread">
        {replyHint && onOpenThread ? (
          <button type="button" className="thread-summary" onClick={() => onOpenThread(m.id)}>
            {replyHint.count} réponse{replyHint.count > 1 ? "s" : ""} · dernier : {replyHint.lastSpeaker}
          </button>
        ) : null}
        {onReply ? (
          <button type="button" className="thread-reply" onClick={() => onReply(m.id)}>
            Répondre
          </button>
        ) : null}
      </div>
    ) : null;

  if (agent?.id === "orchestrator") {
    return (
      <article id={`msg-${m.id}`} className={`orchestrator-card${focusClass}`}>
        <header className="msg-card__head">
          <Avatar initials={author.initials} color={author.color} size={34} />
          <span className="msg-card__id">
            <strong>{name}</strong>
            <span>{sub}</span>
          </span>
          {tourLabel && <span className="orchestrator-card__tour">{tourLabel}</span>}
        </header>
        <MessageBody text={m.text} agents={agents} />
        {replyBar}
      </article>
    );
  }

  const badge = agent ? badgeFor(agent, presence, now) : null;
  return (
    <article id={`msg-${m.id}`} className={`msg-card${focusClass}`}>
      <header className="msg-card__head">
        <Avatar initials={author.initials} color={author.color} size={38} />
        <span className="msg-card__id">
          <strong>{name}</strong>
          <span>{sub}</span>
        </span>
        {badge && (
          <span className={`status-badge status-badge--${badge.tone}`}>
            <i className="status-badge__dot" aria-hidden="true" />
            {badge.label}
          </span>
        )}
      </header>
      {m.instruction && (
        <div className="instruction">
          <p className="instruction__title">CONSIGNE DE {AGENT_NAME.toUpperCase()}</p>
          <p className="instruction__text">{m.instruction}</p>
        </div>
      )}
      <MessageBody text={m.text} agents={agents} />
      {m.chips && m.chips.length > 0 && (
        <div className="msg-card__chips">
          {m.chips.map((c, i) => (
            <span key={i} className={`chip chip--${c.kind}`}>
              {c.label}
            </span>
          ))}
        </div>
      )}
      {m.detail && (
        <details className="detail">
          <summary>Détail du tour : journal technique et fichiers touchés</summary>
          <pre className="detail__body">{m.detail}</pre>
        </details>
      )}
      {replyBar}
    </article>
  );
}

export function Chat({
  room,
  roomName,
  archived = false,
  uid = null,
  onSend,
  sendError = null,
  onInterrupt,
  onLoadOlder,
  onResolveProposal,
  onAnswerProposal,
  onResolveApproval,
  onOpenMemory,
  onSelectBot,
  onBusyDefaultChange,
  focusMessageId = null,
  onFocusMessageHandled,
}: {
  room: RoomState;
  roomName: string;
  /** Archived rooms: composer is hidden; Maestro and bots stay silent server-side. */
  archived?: boolean;
  /** Signed-in human; used to hide Allow / Reject when this person is not an expected decider. */
  uid?: string | null;
  onSend: (text: string, mode?: BusyInputMode, threadId?: string) => void;
  /** Failed human send (e.g. clock skew vs the ±60 s create window). */
  sendError?: string | null;
  onInterrupt: () => void;
  /** Affiche une page de messages plus anciens. */
  onLoadOlder: () => Promise<boolean>;
  onResolveProposal: Resolve;
  onAnswerProposal: Answer;
  onResolveApproval: (id: string, allow: boolean) => Promise<void>;
  onOpenMemory?: () => void;
  onSelectBot?: (id: string) => void;
  onBusyDefaultChange?: (mode: BusyInputMode) => void;
  /** Scroll to this message id after a search hit (issue #133). */
  focusMessageId?: string | null;
  onFocusMessageHandled?: () => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const now = useNow(10_000);
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const { turn } = room;
  const busy = turn.state === "waiting_bot" || turn.state === "summarizing";
  const speaker = findAgent(room.agents, turn.speakerId ?? "");
  const steerResolved = resolveBusyMode("steer", { id: turn.speakerId, mode: speaker?.mode ?? null });
  const steerFallbackHint = steerResolved.fallback ? steerResolved.reason : null;
  const tour = orchestratorTour(room.messages, turn.turnsSinceHuman);
  const timelineMessages = mainTimelineMessages(room.messages);
  const active = activeProposal(timelineMessages)?.id ?? null;
  const { thread, waiting } = buildThread(timelineMessages, room.approvals, now, !!room.hasOlderMessages);
  const speakerName = (id: string) => findAgent(room.agents, id)?.name ?? (id === HUMAN.id ? HUMAN.name : id);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Quand des messages plus anciens s'ajoutent en haut, on garde l'écran où il était : pas de saut vers le bas.
  const keepPosition = useRef<{ height: number; top: number } | null>(null);

  const loadOlder = async () => {
    const box = scrollRef.current;
    if (!box || loadingOlder) return;
    setLoadingOlder(true);
    keepPosition.current = { height: box.scrollHeight, top: box.scrollTop };
    try {
      await onLoadOlder();
    } finally {
      setLoadingOlder(false);
      // Rien n'a changé à l'écran (erreur, plus rien à charger) : la consigne ne doit pas bloquer le défilement suivant.
      requestAnimationFrame(() => (keepPosition.current = null));
    }
  };

  useLayoutEffect(() => {
    const box = scrollRef.current;
    const before = keepPosition.current;
    if (!box || !before) return;
    box.scrollTop = before.top + (box.scrollHeight - before.height);
  }, [room.messages[0]?.id]);

  useEffect(() => {
    if (focusMessageId) return;
    if (keepPosition.current) {
      keepPosition.current = null;
      return;
    }
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [room.messages.length, waiting.length, turn.state, focusMessageId]);

  useEffect(() => {
    if (!focusMessageId) return;
    const target = searchFocusTarget(room.messages, focusMessageId);
    if (!target) {
      if (room.hasOlderMessages && !loadingOlder) {
        void loadOlder();
        return;
      }
      onFocusMessageHandled?.();
      return;
    }
    if (target.kind === "thread") {
      setOpenThreadId(target.rootId);
      document.getElementById(`msg-${target.rootId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      const timer = window.setTimeout(() => onFocusMessageHandled?.(), 1600);
      return () => window.clearTimeout(timer);
    }
    const el = document.getElementById(`msg-${target.messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const timer = window.setTimeout(() => onFocusMessageHandled?.(), 1600);
      return () => window.clearTimeout(timer);
    }
    if (room.hasOlderMessages && !loadingOlder) {
      void loadOlder();
      return;
    }
    onFocusMessageHandled?.();
  }, [focusMessageId, room.messages, room.hasOlderMessages, loadingOlder]);

  return (
    <div className="conv">
      <main className="chat">
        <div className="chat__scroll" ref={scrollRef}>
          {room.hasOlderMessages && (
            <button type="button" className="chat__load-older" onClick={() => void loadOlder()} disabled={loadingOlder}>
              {loadingOlder ? "Chargement…" : "Charger les messages plus anciens"}
            </button>
          )}
          {thread.length === 0 && waiting.length === 0 && (
            <p className="empty">
              Écris un message : {AGENT_NAME} choisit quel bot répond.
              <br />
              Tape <code>@</code> pour donner la parole à un bot précis.
            </p>
          )}
          {thread.map((entry) => {
            if (entry.type === "approval") return <ApprovalTrace key={`approval:${entry.approval.id}`} approval={entry.approval} now={now} />;
            const m = entry.message;
            const preview = replyPreview(room.messages, m.id);
            const hint = preview ? { count: preview.count, lastSpeaker: speakerName(preview.lastAuthorId) } : null;
            const canReply = m.kind === "text" && !archived;
            return (
              <Item
                key={m.id}
                onResolve={onResolveProposal}
                onAnswer={onAnswerProposal}
                onSend={(text) => onSend(text, "interrupt")}
                active={active}
                m={m}
                agents={room.agents}
                presence={room.presence}
                now={now}
                tourLabel={tour?.messageId === m.id ? tour.label : undefined}
                focused={focusMessageId === m.id}
                replyHint={hint}
                onOpenThread={setOpenThreadId}
                onReply={canReply ? setOpenThreadId : undefined}
              />
            );
          })}
          {busy && (
            <div className="typing">
              {turn.state === "summarizing" ? `${AGENT_NAME} rédige la synthèse…` : `${speaker?.name ?? "…"} ${speaker ? (activityOf(speaker.id, room.presence, Date.now()) ?? "écrit") : "écrit"}…`}
              <span className="typing__count">
                tour {turn.turnsSinceHuman + 1}/{MAX_TURNS_WITHOUT_HUMAN}
              </span>
              <button className="stop" onClick={onInterrupt}>
                Interrompre
              </button>
            </div>
          )}
          {waiting.map((a) => (
            <ApprovalCard key={a.id} approval={a} now={now} uid={uid} onResolve={onResolveApproval} onOpenThread={setOpenThreadId} />
          ))}
          <div ref={endRef} />
        </div>
        <Composer
          agents={room.agents}
          presence={room.presence}
          roomName={roomName}
          onSend={(text, mode) => onSend(text, mode)}
          sendError={sendError}
          disabled={archived}
          disabledReason={roomLifecycleUi(currentLanguage()).composerDisabled}
          busy={busy}
          busyDefault={normalizeBusyInputDefault(room.busyInputDefault)}
          steerFallbackHint={steerFallbackHint}
          onBusyDefaultChange={onBusyDefaultChange}
        />
      </main>
      <Rail room={room} now={now} busy={busy} onOpenMemory={onOpenMemory} onSelectBot={onSelectBot} />
      {openThreadId && (
        <ThreadPanel
          rootId={openThreadId}
          room={room}
          roomName={roomName}
          archived={archived}
          focusMessageId={
            focusMessageId && searchFocusTarget(room.messages, focusMessageId)?.kind === "thread"
              ? focusMessageId
              : null
          }
          onClose={() => setOpenThreadId(null)}
          busy={busy}
          busyDefault={normalizeBusyInputDefault(room.busyInputDefault)}
          steerFallbackHint={steerFallbackHint}
          onBusyDefaultChange={onBusyDefaultChange}
          onSend={(text, mode, threadId) => onSend(text, mode, threadId)}
          disabledReason={roomLifecycleUi(currentLanguage()).composerDisabled}
        />
      )}
    </div>
  );
}
