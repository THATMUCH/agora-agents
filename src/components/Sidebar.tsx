import { AGENT_NAME } from "../config";
import { useEffect, useState } from "react";
import { HUMAN } from "../data/agents";
import { connectUi } from "../data/connectUi";
import { currentLanguage, demoAccountLabel, runtimeMode } from "../data/runtimeMode";
import { searchUi } from "../data/searchUi";
import { userErrorMessage } from "../data/userError";
import { agentStatus, restOf } from "../data/presence";
import type { Agent, RoomState } from "../types";
import { prepareRoomCreation } from "../data/roomName";
import { partitionRooms, type RoomInfo } from "../data/rooms";
import { roomLifecycleUi } from "../data/roomLifecycleUi";
import { prepareRename } from "./renameRoomLogic";
import { SharePanel } from "./SharePanel";
import { WakeButton } from "./WakeButton";
import { wakeLabel } from "./wakeLogic";

export function Avatar({ initials, color, size = 30, dimmed = false }: { initials: string; color: string; size?: number; dimmed?: boolean }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: 12, ...(dimmed ? { filter: "grayscale(1)", opacity: 0.5 } : {}) }}>
      {initials}
    </span>
  );
}

/** Heure courante, rafraîchie régulièrement pour que la présence expire sans action de l'utilisateur. */
function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

const DOT = { online: "dot dot--on", offline: "dot dot--off", error: "dot dot--err", resting: "dot dot--rest" } as const;
const TITLE = { online: "En ligne", offline: "Hors ligne", error: "En erreur", resting: "En repos" } as const;

type RoomAction = "archive" | "unarchive" | "delete";

interface SidebarProps {
  account: string;
  rooms: RoomInfo[];
  currentRoomId: string;
  onSelectRoom: (id: string) => void;
  /** undefined = création impossible (mode local) */
  onCreateRoom?: (name: string) => Promise<void>;
  /** Open the template / import dialog (new room only). */
  onCreateFromSetup?: () => void;
  /** Renommer un salon ; undefined = indisponible (mode local) */
  onRenameRoom?: (roomId: string, name: string) => Promise<void>;
  /** Archiver / restaurer / supprimer ; undefined = indisponible (mode démo) */
  onArchiveRoom?: (roomId: string) => Promise<void>;
  onUnarchiveRoom?: (roomId: string) => Promise<void>;
  onDeleteRoom?: (roomId: string) => Promise<void>;
  agents: Agent[];
  turn: RoomState["turn"];
  presence: RoomState["presence"];
  /** Choisir les bots de ce salon (indisponible hors Firestore) */
  onManageBots?: () => void;
  /** Ouvrir le plan du projet (nombre de tâches affiché) */
  onOpenPlan?: () => void;
  /** Routines de ce salon (horaire ou webhook). Indisponible en mode démo. */
  onOpenRoutines?: () => void;
  /** Bridge Telegram (notifications d'approbation). Indisponible en mode démo. */
  onOpenBridge?: () => void;
  taskCount?: number;
  /** Ouvrir la fiche d'un bot (bots MCP uniquement) */
  onSelectBot?: (id: string) => void;
  /** Cross-room search panel (issue #133). */
  onOpenSearch?: () => void;
  onSignOut?: () => void;
}

export function Sidebar({
  account,
  rooms,
  currentRoomId,
  onSelectRoom,
  onCreateRoom,
  onCreateFromSetup,
  onRenameRoom,
  onArchiveRoom,
  onUnarchiveRoom,
  onDeleteRoom,
  agents,
  turn,
  presence,
  onManageBots,
  onOpenPlan,
  onOpenRoutines,
  onOpenBridge,
  taskCount,
  onSelectBot,
  onOpenSearch,
  onSignOut,
}: SidebarProps) {
  const now = useNow(5_000);
  const searchCopy = searchUi(currentLanguage());
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [editedName, setEditedName] = useState("");
  const [renameError, setRenameError] = useState("");
  const [confirm, setConfirm] = useState<RoomAction | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const { active, archived } = partitionRooms(rooms);
  const currentRoom = rooms.find((r) => r.id === currentRoomId);
  const currentArchived = !!currentRoom?.archivedAt;
  const demoLabel = demoAccountLabel(runtimeMode(), currentLanguage());
  const copy = roomLifecycleUi(currentLanguage());
  const ui = connectUi();
  const canManage = !!(onArchiveRoom || onUnarchiveRoom || onDeleteRoom);
  /** Last *active* room: archive/delete refused when no other non-archived room remains. */
  const onlyActive = active.length <= 1;
  const noOtherActive = active.length === 0;

  const create = async () => {
    if (!onCreateRoom) return;
    const prepared = prepareRoomCreation(newName, rooms.map((r) => r.name));
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    setError("");
    try {
      await onCreateRoom(prepared.name);
      setNewName("");
      setAdding(false);
    } catch (e) {
      setError(userErrorMessage(e));
    }
  };

  const startRename = () => {
    setEditedName(currentRoom?.name ?? "");
    setRenameError("");
    setRenaming(true);
    setConfirm(null);
  };

  const rename = async () => {
    if (!onRenameRoom || !currentRoom) return;
    const prepared = prepareRename(currentRoom.name, editedName, rooms.filter((r) => r.id !== currentRoom.id).map((r) => r.name));
    if (!prepared.ok) {
      setRenameError(prepared.error);
      return;
    }
    setRenameError("");
    try {
      await onRenameRoom(currentRoom.id, prepared.name);
      setRenaming(false);
    } catch (e) {
      setRenameError(userErrorMessage(e));
    }
  };

  const runAction = async (action: RoomAction) => {
    if (!currentRoom) return;
    const run =
      action === "archive"
        ? onArchiveRoom
        : action === "unarchive"
          ? onUnarchiveRoom
          : onDeleteRoom;
    if (!run) return;
    setBusy(true);
    setActionError("");
    try {
      await run(currentRoom.id);
      setConfirm(null);
    } catch (e) {
      setActionError(userErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const roomLink = (r: RoomInfo, archivedList: boolean) => (
    <a
      key={r.id}
      className={r.id === currentRoomId ? "channel channel--active" : "channel"}
      role="button"
      tabIndex={0}
      aria-current={r.id === currentRoomId ? "true" : undefined}
      onClick={() => onSelectRoom(r.id)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelectRoom(r.id))}
    >
      # {r.name}
      {r.tag && <span className="channel__tag">{r.tag}</span>}
      {archivedList && <span className="channel__tag">{copy.archivedTag}</span>}
    </a>
  );

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <span className="sidebar__logo" aria-hidden="true">S</span>
        <h1>Salon des agents</h1>
      </div>
      {onOpenSearch && (
        <button type="button" className="sidebar__search" onClick={onOpenSearch} title={searchCopy.shortcutHint}>
          {searchCopy.button}
          <kbd>{searchCopy.shortcutHint}</kbd>
        </button>
      )}

      <h2 className="eyebrow eyebrow--dark">SALONS</h2>
      <nav className="channels">
        {active.map((r) => roomLink(r, false))}
        {onCreateRoom &&
          (adding ? (
            <form
              className="room-new"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input autoFocus placeholder="Nom du salon" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
              {error && <span className="room-new__error" role="alert">{error}</span>}
            </form>
          ) : (
            <>
              <a className="channel channel--add" role="button" tabIndex={0} onClick={() => setAdding(true)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setAdding(true))}>
                + Créer un salon
              </a>
              {onCreateFromSetup && (
                <a
                  className="channel channel--add"
                  role="button"
                  tabIndex={0}
                  onClick={() => onCreateFromSetup()}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onCreateFromSetup())}
                >
                  + Modèle ou import…
                </a>
              )}
            </>
          ))}
      </nav>

      {archived.length > 0 && (
        <>
          <h2 className="eyebrow eyebrow--dark">{copy.archivesHeading}</h2>
          <nav className="channels">{archived.map((r) => roomLink(r, true))}</nav>
        </>
      )}

      {onRenameRoom && currentRoom && !currentArchived &&
        (renaming ? (
          <form
            className="room-new room-rename"
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <label htmlFor="room-rename-input">Renommer « {currentRoom.name} »</label>
            <input id="room-rename-input" autoFocus placeholder="Nouveau nom" value={editedName} maxLength={60} onChange={(e) => setEditedName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRenaming(false)} />
            {renameError && <span className="room-new__error" role="alert">{renameError}</span>}
            <span className="room-rename__actions">
              <button type="submit">Renommer</button>
              <button type="button" onClick={() => setRenaming(false)}>
                {copy.cancel}
              </button>
            </span>
          </form>
        ) : (
          <button type="button" className="room-rename__open" onClick={startRename}>
            Renommer ce salon
          </button>
        ))}

      {canManage && currentRoom && (
        <div className="room-lifecycle">
          {confirm === "archive" && onArchiveRoom ? (
            <>
              <p className="room-lifecycle__hint">{copy.archiveConfirm(currentRoom.name)}</p>
              <span className="room-rename__actions">
                <button type="button" className="fact__danger" disabled={busy || onlyActive} onClick={() => void runAction("archive")}>
                  {copy.archiveAction}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirm(null)}>
                  {copy.cancel}
                </button>
              </span>
              {onlyActive && <span className="room-new__error" role="alert">{copy.keepOneActive}</span>}
            </>
          ) : confirm === "unarchive" && onUnarchiveRoom ? (
            <>
              <p className="room-lifecycle__hint">{copy.restoreConfirm(currentRoom.name)}</p>
              <span className="room-rename__actions">
                <button type="button" disabled={busy} onClick={() => void runAction("unarchive")}>
                  {copy.restoreAction}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirm(null)}>
                  {copy.cancel}
                </button>
              </span>
            </>
          ) : confirm === "delete" && onDeleteRoom ? (
            <>
              <p className="room-lifecycle__hint">{copy.deleteConfirm(currentRoom.name)}</p>
              <span className="room-rename__actions">
                <button type="button" className="fact__danger" disabled={busy || noOtherActive} onClick={() => void runAction("delete")}>
                  {copy.deleteAction}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirm(null)}>
                  {copy.cancel}
                </button>
              </span>
              {noOtherActive && <span className="room-new__error" role="alert">{copy.keepOneActive}</span>}
            </>
          ) : currentArchived ? (
            <span className="room-rename__actions room-lifecycle__actions">
              {onUnarchiveRoom && (
                <button type="button" className="room-rename__open" onClick={() => { setConfirm("unarchive"); setActionError(""); }}>
                  {copy.restoreOpen}
                </button>
              )}
              {onDeleteRoom && (
                <button type="button" className="room-rename__open" onClick={() => { setConfirm("delete"); setActionError(""); }}>
                  {copy.deleteOpen}
                </button>
              )}
            </span>
          ) : (
            onArchiveRoom && (
              <button type="button" className="room-rename__open" onClick={() => { setRenaming(false); setConfirm("archive"); setActionError(""); }}>
                {copy.archiveOpen}
              </button>
            )
          )}
          {actionError && <span className="room-new__error" role="alert">{actionError}</span>}
        </div>
      )}

      {currentRoom && <SharePanel roomId={currentRoom.id} archived={currentArchived} />}

      <h2 className="eyebrow eyebrow--dark">AGENTS DE CE SALON</h2>
      <ul className="agents">
        {agents.map((a) => {
          const st = agentStatus(a, presence, now);
          const resting = !!restOf(a, now);
          const open = onSelectBot && (a.mode === "mcp" || a.mode === "api") ? () => onSelectBot(a.id) : undefined;
          const wake = wakeLabel(a.wake, now);
          const showWake = !!wake && wake.tone !== "ok";
          const identity = (
            <>
              <Avatar initials={a.initials} color={a.color} size={28} dimmed={resting} />
              <div className="agent__text">
                <strong>
                  {a.name}
                  {resting && <span className="agent__rest">En repos</span>}
                </strong>
                {showWake ? (
                  <span className={`agent__wake agent__wake--${wake.tone}`} title={wake.command ? `${wake.label} — ${wake.command}` : wake.label}>
                    {wake.label}
                  </span>
                ) : (
                  <span title={st.label}>{st.label}</span>
                )}
              </div>
            </>
          );
          return (
            <li key={a.id} className={turn.speakerId === a.id ? "agent agent--speaking" : "agent"}>
              {open ? (
                <button type="button" className="agent__open" title={`Voir la fiche de ${a.name}`} onClick={open}>
                  {identity}
                </button>
              ) : (
                <span className="agent__open">{identity}</span>
              )}
              <WakeButton bot={a} presence={presence} now={now} />
              <i className={DOT[st.state]} title={TITLE[st.state]} />
            </li>
          );
        })}
      </ul>
      {onOpenPlan && (
        <button className="connect-btn" onClick={onOpenPlan}>
          Plan du projet{taskCount ? ` (${taskCount})` : ""}
        </button>
      )}
      {onOpenRoutines && (
        <button className="connect-btn" onClick={onOpenRoutines}>
          Routines
        </button>
      )}
      {onOpenBridge && (
        <button className="connect-btn" onClick={onOpenBridge}>
          Bridge Telegram
        </button>
      )}
      {onManageBots && (
        <button className="connect-btn" onClick={onManageBots}>
          {ui.roomParticipants}
        </button>
      )}

      {onSignOut && (
        <button className="connect-btn" onClick={onSignOut}>
          Se déconnecter
        </button>
      )}

      <p className="sidebar__note">
        {AGENT_NAME} anime le salon : il cadre la demande, donne une consigne à chaque bot, relaie, puis fait la synthèse. 5 tours maximum sans réponse humaine.
      </p>

      <div className="sidebar__account" title={account}>
        <Avatar initials={HUMAN.initials} color={HUMAN.color} size={30} />
        <span className="sidebar__account-text">
          <strong>{HUMAN.name}</strong>
          <span>{account.includes("@") ? account : demoLabel ?? (account === "Mode local" ? "Mode local" : "Propriétaire")}</span>
        </span>
      </div>
    </aside>
  );
}
