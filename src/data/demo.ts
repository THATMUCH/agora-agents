import { AGENT_NAME } from "../config";
import type { Message, RoomState } from "../types";
import { ORCHESTRATOR, botAgent } from "./agents";
import { MemoryRoomStore } from "./store";

/**
 * Demo mode (VITE_USE_FIRESTORE is not "true"): a sample room kept in memory, to try the interface without
 * Firebase, accounts or API keys. Everything here is fictional; nothing is saved and no AI is called.
 */
export const demoRooms = [
  { id: "local", name: "mobile-app", createdAt: 0, description: "Ship the first public version", tag: "demo" },
];

export function demoStore(now = Date.now()): MemoryRoomStore {
  const min = 60_000;
  const agents = [
    botAgent("atlas", { name: "Atlas", subtitle: "Backend · any MCP client", initials: "A", color: "#2a9d6f" }),
    botAgent("nova", { name: "Nova", subtitle: "Design · any MCP client", initials: "N", color: "#1f8fc7" }),
    botAgent("scout", { name: "Scout", subtitle: "QA · any MCP client", initials: "S", color: "#c2410c" }),
    ORCHESTRATOR,
  ];
  const seed: Partial<RoomState> = {
    context: {
      objective: "Ship the first public version of the mobile app.",
      rules: ["A plan is approved by a human before any code is written.", "All tests pass before a merge.", "Never paste a key or token in the room."],
      roles: { atlas: "API and database", nova: "Screens and styles", scout: "Tests and release checks" },
      updatedAt: now - 50 * min,
      updatedBy: "human",
    },
    messages: [
      { id: "m1", authorId: "human", kind: "text", text: "Let's add sign-in with email. Who does what?", ts: now - 14 * min },
      { id: "m2", authorId: "orchestrator", kind: "text", text: "Atlas, create the branch for the sign-in API and add its tests. Nova will build the screen next, then Scout checks both.", ts: now - 13 * min },
      {
        id: "m3", authorId: "atlas", kind: "text", ts: now - 9 * min,
        instruction: "Create the branch for the sign-in API and add its tests.",
        text: "The sign-in endpoint is on its own branch and the 12 new tests pass. Nova can plug the screen into it.",
        chips: [{ kind: "branch", label: "feature/sign-in-api" }, { kind: "check", label: "12 tests pass" }],
      },
      {
        id: "m4", authorId: "nova", kind: "text", ts: now - 3 * min,
        instruction: "Build the sign-in screen on top of Atlas's endpoint.",
        text: "The screen is ready, with the error states. Scout, please check it on a small phone.",
        chips: [{ kind: "branch", label: "feature/sign-in-screen" }, { kind: "file", label: "SignIn.tsx" }],
      },
      { id: "m5", authorId: "orchestrator", kind: "proposal", status: "pending", text: "Approve merging feature/sign-in-api into main", ts: now - 2 * min },
    ],
    memory: [
      { id: "f1", text: "All tests pass before a merge.", source: "Admin", kind: "rule", ts: now - 300 * min },
      { id: "f2", text: "Decision: email sign-in first, social sign-in later.", source: "Admin (validé)", kind: "decision", ts: now - 40 * min },
      { id: "f3", text: "The API runs in the europe-west1 region.", source: "Atlas", kind: "fact", ts: now - 25 * min },
      { id: "f4", text: "Sign-in API ready for review.", source: AGENT_NAME, kind: "state", ts: now - 8 * min },
    ],
    skills: [
      { id: "s1", name: "Release checklist", description: "Runs the tests, checks the build and writes the release notes.", owner: "scout", ts: now - 90 * min },
      { id: "s2", name: "API contract review", description: "Compares an endpoint with the documented contract.", owner: "atlas", ts: now - 70 * min },
      { id: "s3", name: "Screen mock-ups", description: "Turns a short description into a screen proposal.", owner: "nova", ts: now - 60 * min },
    ],
    tasks: [
      { id: "t1", title: "Sign-in API", owner: "atlas", status: "review", branch: "feature/sign-in-api", updatedAt: now - 9 * min },
      { id: "t2", title: "Sign-in screen", owner: "nova", status: "doing", branch: "feature/sign-in-screen", updatedAt: now - 3 * min },
      { id: "t3", title: "Small-screen checks", owner: "scout", status: "todo", branch: null, updatedAt: now - 3 * min },
    ],
    presence: {
      atlas: { lastSeen: now },
      nova: { lastSeen: now, activity: { text: "Polishing the error states", ts: now } },
      orchestrator: { lastSeen: now - min },
    },
    turn: { state: "waiting_human", speakerId: null, turnsSinceHuman: 3 },
  };
  const olderMessages: Message[] = [{ id: "o1", authorId: "human", kind: "text", text: "We need sign-in before the public launch.", ts: now - 20 * min }, { id: "o2", authorId: "orchestrator", kind: "text", text: "Agreed. Email sign-in first.", ts: now - 19 * min }, { id: "o3", authorId: "atlas", kind: "text", text: "The account tables are ready.", ts: now - 18 * min }, { id: "o4", authorId: "nova", kind: "text", text: "The sign-in mock-up is shared.", ts: now - 17 * min }]; return new MemoryRoomStore(agents, seed, olderMessages);
}
