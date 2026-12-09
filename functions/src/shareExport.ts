/**
 * Self-contained HTML / Markdown export of a projected share view.
 * No third-party scripts, fonts, or embeds.
 */
import type { ShareRoomView } from "./shareProjection.js";

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Escape inline Markdown so titles, authors and memory lines cannot introduce
 * headings, links, emphasis, or raw HTML.
 */
export function escapeMdInline(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/</g, "\\<")
    .replace(/>/g, "\\>")
    .replace(/#/g, "\\#")
    .replace(/!/g, "\\!")
    .replace(/\|/g, "\\|");
}

/** Fence longer than any backtick run in `text`, so the block cannot close early. */
export function markdownFence(text: string): string {
  const runs = text.match(/`+/g);
  const longest = runs ? Math.max(...runs.map((run) => run.length)) : 0;
  return "`".repeat(Math.max(3, longest + 1));
}

const fenced = (text: string): string[] => {
  const fence = markdownFence(text);
  return [fence, text, fence];
};

const formatTs = (ts: number): string => {
  if (!ts) return "";
  try {
    return new Date(ts).toISOString();
  } catch {
    return String(ts);
  }
};

/** One self-contained HTML document. Inline CSS only; robots noindex; no external resources. */
export function renderShareHtml(view: ShareRoomView): string {
  const rows: string[] = [];
  for (const m of view.messages) {
    const status = m.status ? ` <em>(${escapeHtml(m.status)})</em>` : "";
    rows.push(
      `<article class="msg"><header><strong>${escapeHtml(m.author)}</strong> <time datetime="${escapeHtml(formatTs(m.ts))}">${escapeHtml(formatTs(m.ts))}</time>${status}</header><pre>${escapeHtml(m.text)}</pre></article>`,
    );
  }
  for (const a of view.approvals) {
    rows.push(
      `<article class="approval"><header>Approval · ${escapeHtml(a.kind)} · ${escapeHtml(a.status)}</header><p><strong>${escapeHtml(a.title)}</strong> — ${escapeHtml(a.agentName)}</p>${a.summary ? `<pre>${escapeHtml(a.summary)}</pre>` : ""}</article>`,
    );
  }
  const note =
    view.note !== null
      ? `<section class="note"><h2>Shared note</h2><pre>${escapeHtml(view.note)}</pre></section>`
      : "";
  const memory =
    view.memory !== null
      ? `<section class="memory"><h2>Memory</h2><ul>${view.memory
          .map((f) => `<li>${f.kind ? `<code>${escapeHtml(f.kind)}</code> ` : ""}${escapeHtml(f.text)}</li>`)
          .join("")}</ul></section>`
      : "";
  const description = view.description ? `<p class="desc">${escapeHtml(view.description)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(view.roomName)} — read-only</title>
<style>
  :root { color-scheme: light; font-family: ui-sans-serif, system-ui, sans-serif; }
  body { margin: 0; background: #f6f4ef; color: #1c1b1a; }
  .banner { background: #2c3e50; color: #fff; padding: 0.75rem 1.25rem; font-size: 0.95rem; }
  main { max-width: 42rem; margin: 0 auto; padding: 1.5rem 1.25rem 3rem; }
  h1 { font-size: 1.5rem; margin: 0 0 0.35rem; }
  .desc { color: #555; margin: 0 0 1.25rem; }
  article { background: #fff; border: 1px solid #ddd6c8; border-radius: 8px; padding: 0.75rem 1rem; margin: 0 0 0.75rem; }
  article header { font-size: 0.85rem; color: #555; margin-bottom: 0.35rem; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 0; font: inherit; }
  .approval { border-left: 3px solid #7a6a4f; }
  section { margin-top: 1.5rem; }
  h2 { font-size: 1.1rem; }
</style>
</head>
<body>
<p class="banner" role="status">Read-only view — posting, approvals, and Connect are not available.</p>
<main>
<h1>${escapeHtml(view.roomName)}</h1>
${description}
${rows.join("\n")}
${note}
${memory}
</main>
</body>
</html>`;
}

/** Markdown export of the same projection. */
export function renderShareMarkdown(view: ShareRoomView): string {
  const lines: string[] = [`# ${escapeMdInline(view.roomName)}`, "", "> Read-only export. Posting, approvals, and Connect are not included.", ""];
  if (view.description) {
    lines.push(escapeMdInline(view.description), "");
  }
  for (const m of view.messages) {
    const status = m.status ? ` (${m.status})` : "";
    lines.push(`## ${escapeMdInline(m.author)}${status}`, "", ...fenced(m.text), "");
  }
  for (const a of view.approvals) {
    lines.push(`### Approval · ${a.kind} · ${a.status}`, "", `**${escapeMdInline(a.title)}** — ${escapeMdInline(a.agentName)}`, "");
    if (a.summary) lines.push(...fenced(a.summary), "");
  }
  if (view.note !== null) {
    lines.push("## Shared note", "", ...fenced(view.note), "");
  }
  if (view.memory !== null) {
    lines.push("## Memory", "");
    for (const f of view.memory) {
      lines.push(`- ${f.kind ? `\`${escapeMdInline(f.kind)}\` ` : ""}${escapeMdInline(f.text)}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function shareExportFilename(roomName: string, format: "html" | "markdown"): string {
  const slug = roomName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "room";
  return format === "html" ? `${slug}-share.html` : `${slug}-share.md`;
}
