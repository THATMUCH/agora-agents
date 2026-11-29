import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createGitHub } from "./github-api.mjs";

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replaceAll('\\"', '"').replaceAll("\\'", "'");
  }
  return trimmed;
}

/**
 * Parses the narrow labels.yml this repository writes:
 * comments, blank lines, and items with name, color, and description.
 */
export function parseLabels(text) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const labels = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    if (!current.name) throw new Error("A label is missing its name");
    if (!/^[0-9a-f]{6}$/.test(current.color || "")) {
      throw new Error(`Label '${current.name}' needs a 6-digit hex color`);
    }
    if (!current.description) throw new Error(`Label '${current.name}' needs a description`);
    if (current.description.length > 100) {
      throw new Error(`Label '${current.name}' description is longer than 100 characters`);
    }
    labels.push(current);
    current = null;
  };

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const name = line.match(/^- name:\s*(.+)$/);
    if (name) {
      finish();
      current = { name: unquote(name[1]) };
      continue;
    }
    if (!current) throw new Error(`Unexpected labels.yml line: ${raw}`);
    const color = line.match(/^color:\s*"?([0-9A-Fa-f]{6})"?$/);
    if (color) {
      current.color = color[1].toLowerCase();
      continue;
    }
    const description = line.match(/^description:\s*(.*)$/);
    if (description) {
      current.description = unquote(description[1]);
      continue;
    }
    throw new Error(`Unexpected labels.yml line: ${raw}`);
  }
  finish();

  const seen = new Set();
  for (const label of labels) {
    if (seen.has(label.name)) throw new Error(`Duplicate label '${label.name}'`);
    seen.add(label.name);
  }
  return labels;
}

export async function syncLabels({ client, labels, dryRun }) {
  const existing = await client.listLabels();
  const byName = new Map(existing.map((label) => [label.name, label]));
  const changes = [];
  for (const label of labels) {
    const found = byName.get(label.name);
    if (!found) {
      changes.push({ action: "create", name: label.name, color: label.color, description: label.description });
      continue;
    }
    const color = String(found.color || "").toLowerCase();
    const description = found.description || "";
    if (color !== label.color || description !== label.description) {
      changes.push({
        action: "update",
        name: label.name,
        color: label.color,
        description: label.description,
      });
    }
  }
  if (!dryRun) {
    for (const change of changes) {
      if (change.action === "create") await client.createLabel(change);
      else await client.updateLabel(change);
    }
  }
  return changes;
}

export function formatChanges(changes, dryRun) {
  const verb = dryRun ? "Would" : "Will";
  if (changes.length === 0) return `${verb} change labels: none`;
  const lines = [`${verb} change labels:`];
  for (const change of changes) {
    lines.push(`- ${change.action} ${change.name} (${change.color})`);
  }
  return lines.join("\n");
}

function flagValue(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  return argv[index + 1];
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`Usage: node .github/scripts/sync-labels.mjs [--dry-run] [--repo owner/name] [--file .github/labels.yml]

Creates labels that are missing and updates color or description.
Does not delete labels that are absent from the file.
`);
    return;
  }
  const file = flagValue(argv, "--file") || new URL("../labels.yml", import.meta.url);
  const labels = parseLabels(readFileSync(file, "utf8"));
  const dryRun = argv.includes("--dry-run") || process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";
  const repository = flagValue(argv, "--repo") || process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const client = createGitHub({ token, repository });
  const changes = await syncLabels({ client, labels, dryRun });
  console.log(formatChanges(changes, dryRun));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Sync labels\n\n\`\`\`\n${formatChanges(changes, dryRun)}\n\`\`\`\n`);
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
