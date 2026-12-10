import { useEffect, useRef } from "react";
import { findAgent, HUMAN } from "../data/agents";
import { messagesInThread } from "../data/replyThreads";
import type { Agent, BusyInputMode, Message, RoomState } from "../types";
import { Composer } from "./Composer";
import { MentionText } from "./MentionText";
import { useEscapeClose } from "./modalHooks";
import { Avatar } from "./Sidebar";

const fmt = (ts: number) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

function ThreadMessage({ m, agents, focused = false }: { m: Message; agents: Agent[]; focused?: boolean }) {
  const agent = findAgent(agents, m.authorId);
  const unknown = !agent && m.authorId !== HUMAN.id;
  const author = agent ?? (unknown ? { initials: "?", color: "#9a9aa5" } : HUMAN);
  const name = agent ? agent.name : unknown ? m.authorId : HUMAN.name;
  const focusClass = focused ? " msg--focus" : "";
  return (
    <article id={`msg-${m.id}`} className={`${agent?.id === "orchestrator" ? "orchestrator-card" : "msg-card"}${focusClass}`}>
      <header className="msg-card__head">
        <Avatar initials={author.initials} color={author.color} size={34} />
        <span className="msg-card__id">
          <strong>{name}</strong>
          <span>{fmt(m.ts)}</span>
        </span>
      </header>
      <div className="msg__text">
        <p className="msg__p">
          <MentionText text={m.text} agents={agents} />
        </p>
      </div>
    </article>
  );
}

/**
 * Reply-thread panel: root + replies, Escape closes like the other modals.
 * Sending posts with `threadId` set to the root; the room floor stays shared.
 */
export function ThreadPanel({
  rootId,
  room,
  roomName,
  archived = false,
  focusMessageId = null,
  onClose,
  onSend,
  disabledReason,
  busy = false,
  busyDefault = "interrupt",
  steerFallbackHint = null,
  onBusyDefaultChange,
}: {
  rootId: string;
  room: RoomState;
  roomName: string;
  archived?: boolean;
  /** Scroll/highlight this reply after a search hit (issue #133). */
  focusMessageId?: string | null;
  onClose: () => void;
  onSend: (text: string, mode: BusyInputMode, threadId: string) => void;
  disabledReason?: string;
  busy?: boolean;
  busyDefault?: BusyInputMode;
  steerFallbackHint?: string | null;
  onBusyDefaultChange?: (mode: BusyInputMode) => void;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEscapeClose(onClose);
  useEffect(() => {
    titleRef.current?.focus();
  }, [rootId]);

  useEffect(() => {
    if (!focusMessageId) return;
    const el = document.getElementById(`msg-${focusMessageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusMessageId, rootId, room.messages]);

  const thread = messagesInThread(room.messages, rootId);
  const root = thread.find((m) => m.id === rootId) ?? room.messages.find((m) => m.id === rootId);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="thread-title" onClick={onClose}>
      <div className="modal__card thread-panel" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal__close" onClick={onClose}>
          Fermer
        </button>
        <h2 id="thread-title" ref={titleRef} tabIndex={-1}>
          Fil de réponses
        </h2>
        <p className="modal__muted">
          Une seule parole dans le salon : ce fil partage le tour et la limite de 5 messages sans humain.
        </p>
        <div className="thread-panel__scroll">
          {!root && <p className="modal__muted">Le message d&apos;origine n&apos;est plus dans la fenêtre affichée. Chargez les messages plus anciens, ou répondez quand même.</p>}
          {thread.map((m) => (
            <ThreadMessage key={m.id} m={m} agents={room.agents} focused={focusMessageId === m.id} />
          ))}
          {thread.length === 0 && root && <ThreadMessage m={root} agents={room.agents} focused={focusMessageId === root.id} />}
        </div>
        <Composer
          agents={room.agents}
          presence={room.presence}
          roomName={roomName}
          onSend={(text, mode) => onSend(text, mode, rootId)}
          disabled={archived}
          disabledReason={disabledReason}
          busy={busy}
          busyDefault={busyDefault}
          steerFallbackHint={steerFallbackHint}
          onBusyDefaultChange={onBusyDefaultChange}
        />
      </div>
    </div>
  );
}
