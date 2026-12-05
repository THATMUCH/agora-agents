import { AGENT_NAME } from "../config";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HUMAN, findAgent } from "../data/agents";
import { buildThread } from "../data/approvals";
import { MAX_TURNS_WITHOUT_HUMAN } from "../data/rules";
import { activityOf, seenAgo } from "../data/presence";
import type { Agent, Message, RoomState } from "../types";
import { ApprovalCard, ApprovalTrace } from "./ApprovalCard";
import { Composer } from "./Composer";
import { MentionText } from "./MentionText";
import { Avatar } from "./Sidebar";
import { currentLanguage } from "../data/runtimeMode";
import { roomLifecycleUi } from "../data/roomLifecycleUi";
import { badgeFor, orchestratorTour, latestFact, parseBlocks, pendingProposals, railStatus } from "./chatLogic";

const fmt = (ts: number) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

type Resolve = (id: string, verdict: "validated" | "rejected", editedText?: string) => void;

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
 * Carte à trancher. Colonne de droite : « Décision en attente », Valider (→ mémoire), Modifier puis valider, ou Refuser.
 * Carte de branchement (`m.setup`) : dans la conversation, là où elle est demandée, sans « Modifier » ni mémoire.
 */
function ProposalCard({ m, onResolve }: { m: Message; onResolve: Resolve }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  return (
    <section className={m.setup ? "rail-card proposal proposal--inline" : "rail-card proposal"} aria-label={m.setup ? "Branchement à valider" : "Décision en attente"}>
      <h3 className="rail-card__title">
        <i className="rail-card__dot" aria-hidden="true" />
        {m.setup ? "À VALIDER" : "DÉCISION EN ATTENTE"}
      </h3>
      {editing ? (
        <textarea value={draft} maxLength={220} rows={3} autoFocus onChange={(e) => setDraft(e.target.value)} aria-label="Modifier la décision proposée" />
      ) : (
        <p className="proposal__text">{m.text}</p>
      )}
      <div className="proposal__actions">
        <button className="proposal__ok" onClick={() => onResolve(m.id, "validated", editing ? draft : undefined)} disabled={editing && !draft.trim()}>
          Valider
        </button>
        {!m.setup && <button onClick={() => setEditing((e) => !e)}>{editing ? "Annuler" : "Modifier"}</button>}
        <button onClick={() => onResolve(m.id, "rejected")}>Refuser</button>
      </div>
    </section>
  );
}

/** Colonne de droite de l'écran Conversation : décisions en attente, état réel des bots, dernier fait de mémoire. */
function Rail({ room, now, busy, onResolve, onOpenMemory, onSelectBot }: {
  room: RoomState;
  now: number;
  busy: boolean;
  onResolve: Resolve;
  onOpenMemory?: () => void;
  onSelectBot?: (id: string) => void;
}) {
  const pending = pendingProposals(room.messages).filter((m) => !m.setup); // les branchements sont dans la conversation
  const fact = latestFact(room.memory);
  return (
    <aside className="rail" aria-label="État du salon">
      {pending.map((m) => (
        <ProposalCard key={m.id} m={m} onResolve={onResolve} />
      ))}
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

function Item({ m, agents, presence, now, tourLabel, onResolve }: {
  onResolve: Resolve;
  m: Message;
  agents: Agent[];
  presence: RoomState["presence"];
  now: number;
  tourLabel?: string;
}) {
  if (m.kind === "proposal") {
    // En attente : la carte vit dans la colonne de droite ; le fil garde la trace chronologique, sans dupliquer les boutons.
    if (m.status === "pending" && m.setup) return <ProposalCard m={m} onResolve={onResolve} />;
    if (m.status === "pending") return <div className="system-note">Décision en attente : « {m.text} »</div>;
    return (
      <div className="system-note">
        {m.status === "validated" ? (m.setup ? "✓ Branchement validé" : "✓ Décision validée · ajoutée à la mémoire. Aucun bot n'a été lancé : mentionne un bot (@nom) pour continuer") : m.setup ? "✗ Branchement refusé" : "✗ Décision refusée"} : « {m.text} »
      </div>
    );
  }
  if (m.kind === "system") return <div className="system-note">{m.text}</div>;

  const agent = findAgent(agents, m.authorId);
  // Auteur inconnu (ex. bot retiré de la liste) : on l'affiche tel quel, jamais sous le nom de l'humain.
  const unknown = !agent && m.authorId !== HUMAN.id;
  const author = agent ?? (unknown ? { initials: "?", color: "#9a9aa5" } : HUMAN);
  const name = agent ? agent.name : unknown ? m.authorId : HUMAN.name;
  const sub = agent ? `${agent.subtitle || agent.house} · ${fmt(m.ts)}` : fmt(m.ts);

  if (agent?.id === "orchestrator") {
    return (
      <article className="orchestrator-card">
        <header className="msg-card__head">
          <Avatar initials={author.initials} color={author.color} size={34} />
          <span className="msg-card__id">
            <strong>{name}</strong>
            <span>{sub}</span>
          </span>
          {tourLabel && <span className="orchestrator-card__tour">{tourLabel}</span>}
        </header>
        <MessageBody text={m.text} agents={agents} />
      </article>
    );
  }

  const badge = agent ? badgeFor(agent, presence, now) : null;
  return (
    <article className="msg-card">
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
    </article>
  );
}

export function Chat({
  room,
  roomName,
  archived = false,
  onSend,
  onInterrupt,
  onLoadOlder,
  onResolveProposal,
  onResolveApproval,
  onOpenMemory,
  onSelectBot,
}: {
  room: RoomState;
  roomName: string;
  /** Archived rooms: composer is hidden; Maestro and bots stay silent server-side. */
  archived?: boolean;
  onSend: (text: string) => void;
  onInterrupt: () => void;
  /** Affiche une page de messages plus anciens. */
  onLoadOlder: () => Promise<boolean>;
  onResolveProposal: Resolve;
  onResolveApproval: (id: string, allow: boolean) => Promise<void>;
  onOpenMemory?: () => void;
  onSelectBot?: (id: string) => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const now = useNow(10_000);
  const { turn } = room;
  const busy = turn.state === "waiting_bot" || turn.state === "summarizing";
  const speaker = findAgent(room.agents, turn.speakerId ?? "");
  const tour = orchestratorTour(room.messages, turn.turnsSinceHuman);
  const { thread, waiting } = buildThread(room.messages, room.approvals, now, !!room.hasOlderMessages);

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
    if (keepPosition.current) {
      keepPosition.current = null;
      return;
    }
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [room.messages.length, waiting.length, turn.state]);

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
            return <Item key={m.id} onResolve={onResolveProposal} m={m} agents={room.agents} presence={room.presence} now={now} tourLabel={tour?.messageId === m.id ? tour.label : undefined} />;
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
            <ApprovalCard key={a.id} approval={a} now={now} onResolve={onResolveApproval} />
          ))}
          <div ref={endRef} />
        </div>
        <Composer
          agents={room.agents}
          presence={room.presence}
          roomName={roomName}
          onSend={onSend}
          disabled={archived}
          disabledReason={roomLifecycleUi(currentLanguage()).composerDisabled}
        />
      </main>
      <Rail room={room} now={now} busy={busy} onResolve={onResolveProposal} onOpenMemory={onOpenMemory} onSelectBot={onSelectBot} />
    </div>
  );
}
