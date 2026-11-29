import { describe, expect, it } from "vitest";
import { MemoryRoomStore } from "./store";
import { sendHumanMessage } from "./actions";
import {
  readMessageTargets,
  resolveAgentTargetIds,
  resolveSelectedAgentTargetIds,
  stageAddressedBotIds,
  takeAddressedBotIds,
  type AgentMentionCandidate,
  type SelectedAgentMention,
} from "./agentMentions";

const atlas: AgentMentionCandidate = { id: "atlas-a", name: "Atlas" };
const atlasTwin: AgentMentionCandidate = { id: "atlas-b", name: "Atlas" };
const ceo: AgentMentionCandidate = { id: "ceo", name: "CEO" };
const short: AgentMentionCandidate = { id: "c", name: "C" };

describe("resolveSelectedAgentTargetIds", () => {
  it("returns the picker id when the typed @name is still a complete mention", () => {
    const selected: SelectedAgentMention[] = [{ id: "atlas-b", name: "Atlas" }];

    expect(resolveSelectedAgentTargetIds("@Atlas please review", selected)).toEqual(["atlas-b"]);
    expect(resolveSelectedAgentTargetIds("hello @atlas,", selected)).toEqual(["atlas-b"]);
  });

  it("does not let a hand-typed @name choose a bot that was not picked", () => {
    const selected: SelectedAgentMention[] = [{ id: "atlas-a", name: "Atlas" }];

    expect(resolveSelectedAgentTargetIds("@CEO please review", selected)).toEqual([]);
    expect(resolveSelectedAgentTargetIds("@AtlasExtra go", selected)).toEqual([]);
    expect(resolveSelectedAgentTargetIds("write a@Atlas.com", selected)).toEqual([]);
    expect(resolveSelectedAgentTargetIds("@Atlas_bot", selected)).toEqual([]);
  });

  it("keeps every picked id whose mention is still present, in picker order", () => {
    const selected: SelectedAgentMention[] = [
      { id: "ceo", name: "CEO" },
      { id: "atlas-a", name: "Atlas" },
      { id: "atlas-a", name: "Atlas" },
    ];

    expect(resolveSelectedAgentTargetIds("@Atlas and @CEO", selected)).toEqual(["ceo", "atlas-a", "atlas-a"]);
  });

  it("returns nothing for an empty picker or an empty name", () => {
    expect(resolveSelectedAgentTargetIds("@Atlas", [])).toEqual([]);
    expect(resolveSelectedAgentTargetIds("@", [{ id: "x", name: "" }])).toEqual([]);
  });
});

describe("resolveAgentTargetIds", () => {
  it("uses a picked id even when another connected bot has the same name", () => {
    const selected: SelectedAgentMention[] = [{ id: "atlas-b", name: "Atlas" }];

    expect(resolveAgentTargetIds("@Atlas go", [atlas, atlasTwin], selected)).toEqual(["atlas-b"]);
  });

  it("uses the only connected bot with that typed name when nobody was picked", () => {
    expect(resolveAgentTargetIds("@CEO go", [atlas, ceo, short], [])).toEqual(["ceo"]);
    expect(resolveAgentTargetIds("(@CEO)", [ceo], [])).toEqual(["ceo"]);
  });

  it("does not guess when two connected bots share the typed name", () => {
    expect(resolveAgentTargetIds("@Atlas go", [atlas, atlasTwin, ceo], [])).toEqual([]);
  });

  it("does not treat a prefix or an email as a mention", () => {
    expect(resolveAgentTargetIds("@CEO please", [short, ceo], [])).toEqual(["ceo"]);
    expect(resolveAgentTargetIds("@C", [short, ceo], [])).toEqual(["c"]);
    expect(resolveAgentTargetIds("mail a@CEO.com", [ceo], [])).toEqual([]);
  });

  it("adds a unique typed name after the picked ids", () => {
    const selected: SelectedAgentMention[] = [{ id: "atlas-a", name: "Atlas" }];

    expect(resolveAgentTargetIds("@Atlas then @CEO", [atlas, ceo], selected)).toEqual(["atlas-a", "ceo"]);
  });
});

describe("readMessageTargets", () => {
  it("keeps only non-empty strings from a stored message", () => {
    expect(readMessageTargets(["ceo", "", 3, "atlas"])).toEqual(["ceo", "atlas"]);
    expect(readMessageTargets("ceo")).toBeUndefined();
    expect(readMessageTargets([])).toBeUndefined();
  });
});

describe("staging picker ids onto the human message", () => {
  it("attaches the staged ids once, and a later send does not inherit them", () => {
    const store = new MemoryRoomStore();
    stageAddressedBotIds(["ceo"]);
    sendHumanMessage(store, "  @Atlas please  ");
    sendHumanMessage(store, "no mention");

    const messages = store.getSnapshot().messages;
    expect(messages.map((m) => m.text)).toEqual(["@Atlas please", "no mention"]);
    expect(messages[0].targets).toEqual(["ceo"]);
    expect(messages[1].targets).toBeUndefined();
  });

  it("drops staged ids when the text is empty, so they cannot stick to the next message", () => {
    const store = new MemoryRoomStore();
    stageAddressedBotIds(["ceo"]);
    sendHumanMessage(store, "   ");
    expect(takeAddressedBotIds()).toBeUndefined();
    sendHumanMessage(store, "hello");
    expect(store.getSnapshot().messages[0].targets).toBeUndefined();
  });
});
