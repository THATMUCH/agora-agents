import { signOut, type User } from "firebase/auth";
import { ComponentProps, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "./auth";
import { Authorize } from "./components/Authorize";
const BotProfileLazy = lazy(() => import("./components/BotProfile").then((m) => ({ default: m.BotProfile }))); function BotProfile(props: ComponentProps<typeof BotProfileLazy>) { return (<Suspense fallback={<p>Chargement…</p>}><BotProfileLazy {...props} /></Suspense>); }
import { Chat } from "./components/Chat";
import { ConnectBot } from "./components/ConnectBot";
import { CreateRoomDialog, type CreateRoomRequest } from "./components/CreateRoomDialog";
const PlanBoardLazy = lazy(() => import("./components/PlanBoard").then((m) => ({ default: m.PlanBoard }))); function PlanBoard(props: ComponentProps<typeof PlanBoardLazy>) { return (<Suspense fallback={<p>Chargement…</p>}><PlanBoardLazy {...props} /></Suspense>); }
import { RoomMembers } from "./components/RoomMembers";
import { Denied, Login } from "./components/Login";
import { HUMAN, ORCHESTRATOR } from "./data/agents"; const SidePanelLazy = lazy(() => import("./components/SidePanel").then((m) => ({ default: m.SidePanel }))); function SidePanel(props: ComponentProps<typeof SidePanelLazy>) { return (<Suspense fallback={<p>Chargement…</p>}><SidePanelLazy {...props} /></Suspense>); }
import { RoomContextView } from "./components/RoomContextView";
import { RoomHeader } from "./components/RoomHeader";
import { BridgePanel } from "./components/BridgePanel";
import { RoutinesPanel } from "./components/RoutinesPanel";
import type { RoomTab } from "./components/roomTabsLogic";
import { SearchPanel } from "./components/SearchPanel";
import { Sidebar } from "./components/Sidebar";
import { auth } from "./firebase";
import { answerProposal, interruptRoom, resolveProposal, sendHumanMessage } from "./data/actions";
import { removeBot, renameBot, setBotRest } from "./data/botsApi";
import { demoRooms, demoStore, sendDemoHumanMessage } from "./data/demo";
import { FirestoreRoomStore } from "./data/firestoreStore";
import { applyRoomSetupToStore, type RoomSetup } from "./data/roomSetup";
import { archiveRoom, createRoom, deleteRoom, renameRoom, selectableRooms, unarchiveRoom, updateRoomMeta, useRooms, type RoomInfo } from "./data/rooms";
import type { SearchHit } from "./data/roomSearch";
import { createRoutine, listRoutines } from "./data/routinesApi";
import { setPendingSearchFocus, takePendingSearchFocus } from "./data/searchFocus";
import { isRoomId, rememberRoom, restoreSelectedRoom, ROOM_STORAGE_KEY } from "./data/selectedRoom";
import { opensSearchShortcut } from "./data/searchUi";
import { currentLanguage, demoBanner, runtimeMode } from "./data/runtimeMode";
import { MemoryRoomStore, useRoom, type RoomStore } from "./data/store";
import type { Agent } from "./types";

const USE_FIRESTORE = import.meta.env.VITE_USE_FIRESTORE === "true";

type PendingSetup = {
  setup: RoomSetup;
  roleMap: Record<string, string>;
  description?: string;
  tag?: string;
  /** Only create schedule routines when the human opted in on the preview. */
  createScheduleRoutines: boolean;
};

/** Onglet ouvert au chargement : `?tab=contexte|skills|memoire` (pratique pour partager un lien vers un écran). */
const initialTab = (): RoomTab => {
  const t = new URLSearchParams(window.location.search).get("tab");
  return t === "contexte" || t === "skills" || t === "memoire" ? t : "conversation";
};

function useApplyPendingSetup(
  store: RoomStore,
  roomId: string,
  uid: string | null,
  pending: PendingSetup | null,
  clearPending: () => void,
) {
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    if (applied.current === roomId) return;
    applied.current = roomId;
    const work = pending;
    clearPending();
    void (async () => {
      await applyRoomSetupToStore(store, work.setup, work.roleMap, {
        createScheduleRoutine:
          work.createScheduleRoutines && uid
            ? async (input) => {
                await createRoutine({
                  name: input.name,
                  roomId,
                  botId: input.botId,
                  prompt: input.prompt,
                  trigger: { type: "schedule", cron: input.cron, ...(input.timezone ? { timezone: input.timezone } : {}) },
                });
              }
            : undefined,
      });
      if (uid && (work.description || work.tag)) {
        await updateRoomMeta(roomId, { description: work.description ?? "", tag: work.tag ?? "" });
      }
    })();
  }, [store, roomId, uid, pending, clearPending]);
}

/** Un salon : store propre (on repart de zéro à chaque changement de salon). */
function Salon({
  uid,
  rooms,
  room,
  onSelectRoom,
  onCreateRoom,
  onCreateFromSetup,
  onRenameRoom,
  onArchiveRoom,
  onUnarchiveRoom,
  onDeleteRoom,
  account,
  onSignOut,
  banner = null,
  language,
  pendingSetup = null,
  onClearPendingSetup,
  demoStoreFactory,
}: {
  uid: string | null;
  rooms: RoomInfo[];
  room: RoomInfo;
  onSelectRoom: (id: string) => void;
  onCreateRoom?: (name: string, botIds: string[]) => Promise<void>;
  onCreateFromSetup?: (request: CreateRoomRequest, accountBots: Agent[]) => Promise<void>;
  onRenameRoom?: (roomId: string, name: string) => Promise<void>;
  onArchiveRoom?: (roomId: string) => Promise<void>;
  onUnarchiveRoom?: (roomId: string) => Promise<void>;
  onDeleteRoom?: (roomId: string) => Promise<void>;
  account: string;
  onSignOut?: () => void;
  /** Demo sentence, or null. No control dismisses it. */
  banner?: string | null;
  /** Interface language for the in-memory demo seed and simulated reply. */
  language?: string;
  pendingSetup?: PendingSetup | null;
  onClearPendingSetup?: () => void;
  /** Demo-only: build a MemoryRoomStore for a room id (seeded demo or empty). */
  demoStoreFactory?: (roomId: string) => RoomStore;
}) {
  // Un store par salon. L'orchestrateur ne tourne pas ici : il est côté serveur et réagit aux messages du salon.
  // En mode démo (pas d'uid), le navigateur simule une réponse de Maestro — pas d'appel réseau.
  const [sendError, setSendError] = useState<string | null>(null);
  const store = useMemo<RoomStore>(
    () =>
      uid
        ? new FirestoreRoomStore(uid, room.id, (e) => setSendError(e.message))
        : (demoStoreFactory?.(room.id) ?? demoStore(Date.now(), language)),
    [uid, room.id, language, demoStoreFactory],
  );
  const state = useRoom(store);
  const postHuman = (text: string, mode?: import("./types").BusyInputMode, threadId?: string) => {
    setSendError(null);
    if (uid) {
      const result = sendHumanMessage(store, text, mode ?? "interrupt", threadId);
      if (!result.ok) setSendError(result.error);
      return;
    }
    const result = sendDemoHumanMessage(store, text, language, mode ?? "interrupt", threadId);
    if (!result.ok) setSendError(result.error);
  };
  const [connecting, setConnecting] = useState(false);
  const [managing, setManaging] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [creatingSetup, setCreatingSetup] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(() => takePendingSearchFocus(room.id));
  const [bridgeOpen, setBridgeOpen] = useState(false);
  const [profileBotId, setProfileBotId] = useState<string | null>(null);
  const [tab, setTab] = useState<RoomTab>(initialTab);
  const profileBot = state.agents.find((a) => a.id === profileBotId && (a.mode === "mcp" || a.mode === "api")) ?? null;
  const clearPending = onClearPendingSetup ?? (() => undefined);
  useApplyPendingSetup(store, room.id, uid, pendingSetup, clearPending);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!opensSearchShortcut(e)) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      e.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openSearchHit = (hit: SearchHit) => {
    setSearchOpen(false);
    setTab("conversation");
    const scrollToMessage = hit.path.includes("/messages/") || hit.kind === "message" || hit.kind === "decision";
    if (hit.roomId !== room.id) {
      if (scrollToMessage) setPendingSearchFocus(hit.roomId, hit.docId);
      onSelectRoom(hit.roomId);
      return;
    }
    setFocusMessageId(scrollToMessage ? hit.docId : null);
  };

  return (
    <div className={banner ? "app app--demo" : "app"}>
      {banner && (
        <p className="demo-banner" role="status">
          {banner}
        </p>
      )}
      <Sidebar
        account={account}
        rooms={rooms}
        currentRoomId={room.id}
        onSelectRoom={onSelectRoom}
        onCreateRoom={onCreateRoom && ((name) => onCreateRoom(name, state.accountBots.map((b) => b.id)))}
        onCreateFromSetup={onCreateFromSetup ? () => setCreatingSetup(true) : undefined}
        onRenameRoom={onRenameRoom}
        onArchiveRoom={onArchiveRoom}
        onUnarchiveRoom={onUnarchiveRoom}
        onDeleteRoom={onDeleteRoom}
        agents={state.agents}
        turn={state.turn}
        presence={state.presence}
        onManageBots={uid ? () => setManaging(true) : undefined}
        onOpenPlan={() => setPlanOpen(true)}
        onOpenRoutines={uid ? () => setRoutinesOpen(true) : undefined}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenBridge={uid ? () => setBridgeOpen(true) : undefined}
        taskCount={state.tasks.length}
        onSelectBot={setProfileBotId}
        onSignOut={onSignOut}
      />
      <div className="room-main">
        <RoomHeader room={room} botCount={state.agents.filter((a) => a.id !== "orchestrator").length} tab={tab} onTab={setTab} onConnect={() => setConnecting(true)} />
        <div className="room-tabpanel" role="tabpanel" id={`room-panel-${tab}`} aria-labelledby={`room-tab-${tab}`}>
          {tab === "conversation" && (
            <Chat
              room={state}
              roomName={room.name}
              archived={!!room.archivedAt}
              uid={uid}
              onSend={postHuman}
              sendError={sendError}
              onInterrupt={() => interruptRoom(store)}
              onLoadOlder={() => store.loadOlderMessages()}
              onResolveProposal={(id, v, t) => resolveProposal(store, id, v, t)}
              onAnswerProposal={(id, a) => answerProposal(store, id, a, (t) => postHuman(t, "interrupt"))}
              onResolveApproval={(id, allow) => store.resolveApproval(id, allow)}
              onOpenMemory={() => setTab("memoire")}
              onSelectBot={setProfileBotId}
              onBusyDefaultChange={(mode) => store.setBusyInputDefault(mode)}
              focusMessageId={focusMessageId}
              onFocusMessageHandled={() => setFocusMessageId(null)}
            />
          )}
          {tab === "contexte" && (
            <RoomContextView
              room={state}
              roomName={room.name}
              description={room.description}
              tag={room.tag}
              onSave={(input) => store.setRoomContext(input)}
              onSaveNote={(text, version) => store.saveSharedNote(text, version)}
              loadRoutines={uid ? () => listRoutines(room.id) : undefined}
            />
          )}
          {(tab === "skills" || tab === "memoire") && (
            <SidePanel
              room={state}
              roomName={room.name}
              view={tab === "skills" ? "skills" : "memory"}
              onAdd={(text) => store.addFact({ text, source: HUMAN.name })}
              onUpdate={(id, text) => store.updateFact(id, text)}
              onRemove={(id) => store.removeFact(id)}
              onAddSkill={(input) => store.addSkill(input)}
              onUpdateSkill={(id, patch) => store.updateSkill(id, patch)}
              onRemoveSkill={(id) => store.removeSkill(id)}
              onTransferSkill={(id, owner) => store.transferSkill(id, owner)}
            />
          )}
        </div>
      </div>
      {creatingSetup && onCreateFromSetup && (
        <CreateRoomDialog
          roomNames={rooms.map((r) => r.name)}
          bots={state.accountBots}
          language={language}
          onCreate={async (request) => onCreateFromSetup(request, state.accountBots)}
          onClose={() => setCreatingSetup(false)}
        />
      )}
      {routinesOpen && uid && (
        <RoutinesPanel
          roomId={room.id}
          roomName={room.name}
          bots={state.agents.filter((a) => a.mode === "mcp" || a.mode === "api").map((a) => ({ id: a.id, name: a.name }))}
          onClose={() => setRoutinesOpen(false)}
        />
      )}
      {bridgeOpen && uid && <BridgePanel roomId={room.id} roomName={room.name} onClose={() => setBridgeOpen(false)} />}
      {planOpen && (
        <PlanBoard
          tasks={state.tasks}
          agents={state.agents}
          roomName={room.name}
          onAdd={(input) => store.addTask(input)}
          onUpdate={(id, patch) => store.updateTask(id, patch)}
          onRemove={(id) => store.removeTask(id)}
          onClose={() => setPlanOpen(false)}
        />
      )}
      {managing && <RoomMembers roomName={room.name} accountBots={state.accountBots} roomBotIds={state.roomBotIds} presence={state.presence} onChange={(ids) => store.setRoomBots(ids)} onClose={() => setManaging(false)} />}
      {connecting && (
        <ConnectBot
          agents={state.agents}
          presence={state.presence}
          messages={state.messages}
          roomName={room.name}
          roomDescription={room.description}
          roomProject={room.project}
          onTest={postHuman}
          onClose={() => setConnecting(false)}
        />
      )}
      {searchOpen && (
        <SearchPanel
          uid={uid ?? "demo"}
          rooms={rooms.map((r) => ({
            id: r.id,
            name: r.name,
            ownerUid: uid ?? "demo",
            archivedAt: r.archivedAt,
          }))}
          currentRoomId={room.id}
          currentRoomName={room.name}
          currentRoomState={state}
          currentArchived={!!room.archivedAt}
          onOpenHit={openSearchHit}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {profileBot && (
        <BotProfile
          bot={profileBot}
          agents={state.agents}
          presence={state.presence}
          messages={state.messages}
          memory={state.memory}
          skills={state.skills}
          roomName={room.name}
          roomBotIds={state.roomBotIds}
          onTest={postHuman}
          onRename={(botId, name, subtitle) => renameBot(botId, name, subtitle)}
          onRemove={(botId) => removeBot(botId)}
          onRest={(botId, until, reason) => setBotRest(botId, until, reason)}
          onClose={() => setProfileBotId(null)}
        />
      )}
    </div>
  );
}

/** Writes the open room into the URL and local storage. An id that fails the check is removed. */
function applyRoomLocation(next: { search: string; stored: string | null }) {
  const url = `${window.location.pathname}${next.search}${window.location.hash}`;
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
    window.history.replaceState(null, "", url);
  }
  if (next.stored) window.localStorage.setItem(ROOM_STORAGE_KEY, next.stored);
  else window.localStorage.removeItem(ROOM_STORAGE_KEY);
}

/** Les salons du compte connecté : choix du salon courant et création. */
function Workspace({ user }: { user: User }) {
  const rooms = useRooms(user.uid);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [pendingSetup, setPendingSetup] = useState<PendingSetup | null>(null);

  useEffect(() => {
    if (!rooms || restored) return;
    const stored = window.localStorage.getItem(ROOM_STORAGE_KEY);
    const preferred = selectableRooms(rooms);
    const decision = restoreSelectedRoom(
      window.location.search,
      stored,
      // Prefer an active room on first load; archived rooms stay reachable by id.
      (preferred.length ? preferred : rooms).map((room) => ({ id: room.id, member: true })),
    );
    setRoomId(decision.id);
    applyRoomLocation(rememberRoom({ search: window.location.search }, decision.id));
    setRestored(true);
  }, [rooms, restored]);

  const openRoom = (id: string) => {
    if (!isRoomId(id)) return;
    setRoomId(id);
    applyRoomLocation(rememberRoom({ search: window.location.search }, id));
  };

  if (!rooms || !restored) return <main className="gate"><p>Chargement de tes salons…</p></main>;
  const active = selectableRooms(rooms);
  const current = rooms.find((r) => r.id === roomId) ?? active[0] ?? rooms[0];
  if (!current) return <main className="gate"><p>Préparation de ton premier salon…</p></main>;

  const afterLeave = (leftId: string) => {
    const next = selectableRooms(rooms.filter((r) => r.id !== leftId))[0] ?? rooms.find((r) => r.id !== leftId);
    if (next) openRoom(next.id);
  };

  return (
    <Salon
      key={current.id}
      uid={user.uid}
      rooms={rooms}
      room={current}
      onSelectRoom={openRoom}
      onCreateRoom={async (name, botIds) => openRoom(await createRoom(user.uid, name, botIds, rooms.map((room) => room.name)))}
      onCreateFromSetup={async (request) => {
        const id = await createRoom(user.uid, request.name, request.botIds.length ? request.botIds : undefined, rooms.map((room) => room.name));
        setPendingSetup({
          setup: request.setup,
          roleMap: request.roleMap,
          description: request.setup.description,
          tag: request.setup.tag,
          createScheduleRoutines: request.createScheduleRoutines,
        });
        openRoom(id);
      }}
      pendingSetup={pendingSetup}
      onClearPendingSetup={() => setPendingSetup(null)}
      onRenameRoom={async (roomId, name) => void (await renameRoom(roomId, name, rooms.filter((r) => r.id !== roomId).map((r) => r.name)))}
      onArchiveRoom={async (id) => {
        await archiveRoom(id);
        if (id === current.id) afterLeave(id);
      }}
      onUnarchiveRoom={async (id) => {
        await unarchiveRoom(id);
        openRoom(id);
      }}
      onDeleteRoom={async (id) => {
        await deleteRoom(id);
        if (id === current.id) afterLeave(id);
      }}
      account={user.email ?? "Mon espace"}
      // Sur ta machine il n'y a pas de compte : rien à déconnecter.
      onSignOut={import.meta.env.VITE_LOCAL === "true" ? undefined : () => void signOut(auth)}
    />
  );
}

/** Demo mode: one seeded room plus optional rooms created from templates / imports. */
function DemoWorkspace() {
  const language = currentLanguage();
  const banner = demoBanner(runtimeMode(), language);
  const seed = useMemo(() => demoRooms(language), [language]);
  const [rooms, setRooms] = useState<RoomInfo[]>(seed);
  const [roomId, setRoomId] = useState(seed[0]?.id ?? "local");
  const [pendingSetup, setPendingSetup] = useState<PendingSetup | null>(null);
  const agentsRef = useRef<Agent[] | null>(null);
  const emptyRooms = useRef(new Set<string>());

  if (!agentsRef.current) {
    agentsRef.current = demoStore(Date.now(), language).getSnapshot().agents;
  }

  const demoStoreFactory = useMemo(
    () => (id: string) => {
      if (id === "local" && !emptyRooms.current.has(id)) return demoStore(Date.now(), language);
      const agents = agentsRef.current ?? [ORCHESTRATOR];
      return new MemoryRoomStore(agents, {
        accountBots: agents.filter((a) => a.mode === "mcp" || a.mode === "api"),
        roomBotIds: null,
      });
    },
    [language],
  );

  const current = rooms.find((r) => r.id === roomId) ?? rooms[0];
  if (!current) return <main className="gate"><p>Mode démo indisponible.</p></main>;

  return (
    <Salon
      key={current.id}
      uid={null}
      rooms={rooms}
      room={current}
      onSelectRoom={setRoomId}
      onCreateRoom={async (name) => {
        const id = `demo-${Date.now().toString(36)}`;
        emptyRooms.current.add(id);
        setRooms((prev) => [...prev, { id, name, createdAt: Date.now(), description: "", tag: "", project: "", archivedAt: null }]);
        setRoomId(id);
      }}
      onCreateFromSetup={async (request) => {
        const id = `demo-${Date.now().toString(36)}`;
        emptyRooms.current.add(id);
        setRooms((prev) => [
          ...prev,
          {
            id,
            name: request.name,
            createdAt: Date.now(),
            description: request.setup.description ?? "",
            tag: request.setup.tag ?? "",
            project: "",
            archivedAt: null,
          },
        ]);
        setPendingSetup({
          setup: request.setup,
          roleMap: request.roleMap,
          description: request.setup.description,
          tag: request.setup.tag,
          createScheduleRoutines: request.createScheduleRoutines,
        });
        setRoomId(id);
      }}
      pendingSetup={pendingSetup}
      onClearPendingSetup={() => setPendingSetup(null)}
      demoStoreFactory={demoStoreFactory}
      account={banner ?? "Mode démo"}
      banner={banner}
      language={language}
    />
  );
}

export default function App() {
  if (!USE_FIRESTORE) return <DemoWorkspace />;
  return <Gate />;
}

function Gate() {
  const session = useSession();
  if (session.status === "loading") return <main className="gate"><p>Chargement…</p></main>;
  if (session.status === "signedOut") return <Login />;
  if (session.status === "denied") return <Denied email={session.user.email} onSignOut={() => void signOut(auth)} />;
  // Le bot qui se branche arrive ici : on est connecté, on affiche l'autorisation.
  if (window.location.pathname === "/authorize") return <Authorize />;
  return <Workspace user={session.user} />;
}
