#!/usr/bin/env node
/**
 * Write (or refresh) the Agora room block in a project's AGENTS.md.
 *
 *   node tools/agora-room/agora-room.mjs project --origin https://<instance>.web.app
 *   node tools/agora-room/agora-room.mjs project --origin http://127.0.0.1:4517 --local
 *
 * Never writes tokens or keys. Joining still goes through Authorize / Connect a bot.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyAgoraSection, formatAgoraProjectSection, wrapAgoraSection } from "./section.mjs";

const HELP = `Usage:
  agora-room project [options]

Options:
  --origin <url>       Room origin (required), e.g. https://my-project.web.app
                       or http://127.0.0.1:4517 for local mode
  --name <room>        Room display name (default: current directory name)
  --project <label>    Repository name or URL shown in the section
  --description <text> Short purpose line
  --file <path>        File to update (default: AGENTS.md in the current directory)
  --print              Print the section to stdout; do not write a file
  --local              Mark the address as local (cloud agents cannot reach 127.0.0.1)
  --lang <en|fr>       Section language (default: en)
  --server <name>      MCP server name (default: salon, or agora-local with --local)
  -h, --help           Show this help

Examples:
  agora-room project --origin https://my-app.web.app --name "Mobile app"
  agora-room project --origin http://127.0.0.1:4517 --local --print
`;

/**
 * @param {string[]} argv
 * @returns {Record<string, string | boolean>}
 */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const out = { _: "" };
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      out.help = true;
      continue;
    }
    if (a === "--print" || a === "--local") {
      out[a.slice(2)] = true;
      continue;
    }
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = true;
        continue;
      }
      out[key] = next;
      i++;
      continue;
    }
    positionals.push(a);
  }
  out._ = positionals[0] || "";
  return out;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args._) {
    process.stdout.write(HELP);
    process.exit(args.help ? 0 : 1);
  }
  if (args._ !== "project") fail(`Unknown command "${args._}". Only "project" is supported.\n\n${HELP}`);

  const origin = typeof args.origin === "string" ? args.origin.trim() : "";
  if (!origin) fail("Missing --origin (e.g. https://my-project.web.app or http://127.0.0.1:4517).");

  // Refuse origins that already look like a secret token link.
  if (/\/mcp\/sa[bcr]_[0-9a-f]{20,}/i.test(origin) || /sa[bcr]_[0-9a-f]{32,}/i.test(origin)) {
    fail("Refusing to write a token or secret link. Use the public /mcp address only.");
  }

  const local = args.local === true || /127\.0\.0\.1|localhost/i.test(origin);
  const mode = local ? "local" : "cloud";
  const cwdName = process.cwd().split(/[/\\]/).filter(Boolean).pop() || "project";
  const roomName = typeof args.name === "string" ? args.name : cwdName;
  const project = typeof args.project === "string" ? args.project : "";
  const description = typeof args.description === "string" ? args.description : "";
  const language = args.lang === "fr" ? "fr" : "en";
  const serverName = typeof args.server === "string" ? args.server : undefined;

  const body = formatAgoraProjectSection({
    roomName,
    origin,
    mode,
    project,
    description,
    language,
    serverName,
  });
  const section = wrapAgoraSection(body);

  if (args.print) {
    process.stdout.write(section);
    return;
  }

  const filePath = resolve(typeof args.file === "string" ? args.file : "AGENTS.md");
  const previous = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
  const next = applyAgoraSection(previous, body);
  writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath} (Agora room block between markers).`);
  console.log("No token was written. Authorize bots from Connect a bot in the room.");
}

main();
