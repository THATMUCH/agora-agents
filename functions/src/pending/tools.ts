import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PendingBoard } from "./board.js";

/**
 * MCP tools a bot uses to ask the human. The bot's identity comes from its
 * token. Nothing here approves a request: timeout denies it, and the bot
 * cannot resolve its own ask.
 */

const POLL_MS = 1500;

const reply = (obj: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj) }],
  ...(isError ? { isError: true } : {}),
});

export interface PendingToolContext {
  bot: { id: string; name: string; ownerUid?: string };
  pending?: PendingBoard;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Active reply-thread root when the bot holds a threaded room turn. */
  activeThreadId?: () => Promise<string | null>;
}

function caller(ctx: PendingToolContext): { ok: true; board: PendingBoard; bot: { id: string; name: string; ownerUid: string } } | { ok: false; error: string } {
  if (!ctx.pending) return { ok: false, error: "Pending requests are not available on this server." };
  if (!ctx.bot.ownerUid) return { ok: false, error: "This bot has no owner, so it cannot ask for a decision." };
  return { ok: true, board: ctx.pending, bot: { id: ctx.bot.id, name: ctx.bot.name, ownerUid: ctx.bot.ownerUid } };
}

export function registerPendingTools(server: McpServer, ctx: PendingToolContext) {
  server.registerTool(
    "request_approval",
    {
      description:
        "Ask the human to approve one action (a merge, a deploy, or an exact shell command and its working folder). You cannot approve it yourself. If the human does not answer before the timeout, the result is deny. Pass approval_id to keep waiting on a request you already opened, without opening another.",
      inputSchema: {
        room_id: z.string().min(1).max(128),
        approval_id: z.string().min(1).max(80).optional(),
        title: z.string().min(1).max(200).optional(),
        summary: z.string().min(1).max(2000).optional(),
        kind: z.enum(["merge", "deploy", "command", "other"]).optional(),
        command: z.string().min(1).max(2000).optional(),
        cwd: z.string().min(1).max(500).optional(),
        timeout_ms: z.number().int().min(1000).max(600_000).optional(),
        wait_seconds: z.number().int().min(1).max(25).optional(),
        session_id: z.string().min(1).max(40).optional(),
      },
    },
    async (args) => {
      const ready = caller(ctx);
      if (!ready.ok) return reply({ ok: false, error: ready.error }, true);
      const deadline = ctx.now() + (args.wait_seconds ?? 20) * 1000;
      let approvalId = args.approval_id;
      if (!approvalId) {
        if (!args.title || !args.summary || !args.kind) return reply({ ok: false, error: "Invalid request (title)." }, true);
        const threadId = (await ctx.activeThreadId?.().catch(() => null)) || null;
        const opened = await ready.board.requestApproval(
          ready.bot,
          {
            roomId: args.room_id,
            title: args.title,
            summary: args.summary,
            kind: args.kind,
            ...(args.command ? { command: args.command } : {}),
            ...(args.cwd ? { cwd: args.cwd } : {}),
            ...(args.timeout_ms ? { timeoutMs: args.timeout_ms } : {}),
            ...(args.session_id ? { sessionId: args.session_id } : {}),
            ...(threadId ? { threadId } : {}),
          },
          ctx.now(),
        );
        if (!opened.ok) return reply({ ok: false, error: opened.error }, true);
        approvalId = opened.record.id;
      }
      for (;;) {
        const current = await ready.board.readApprovalForBot(ready.bot.id, args.room_id, approvalId, ctx.now());
        if (!current.ok) return reply({ ok: false, error: current.error }, true);
        if (current.record.status !== "pending") {
          return reply({
            ok: true,
            approvalId: current.record.id,
            roomId: current.record.roomId,
            status: current.record.status,
            label: current.record.label,
            decision: current.record.decision ?? null,
            command: current.record.action.command ?? null,
            cwd: current.record.action.cwd ?? null,
          });
        }
        if (ctx.now() >= deadline) {
          return reply({ ok: true, status: "pending", approvalId, roomId: args.room_id, message: "Still waiting for a human." });
        }
        await ctx.sleep(POLL_MS);
      }
    },
  );

  server.registerTool(
    "ask_human",
    {
      description:
        "Ask the human a structured question. You cannot answer it yourself. On timeout the question is cancelled and there is no answer. Pass question_id to keep waiting on a question you already asked.",
      inputSchema: {
        room_id: z.string().min(1).max(128),
        question_id: z.string().min(1).max(80).optional(),
        message: z.string().min(1).max(2000).optional(),
        fields: z
          .array(
            z.object({
              name: z.string().min(1).max(41),
              label: z.string().min(1).max(200),
              type: z.enum(["string", "number", "boolean", "enum"]),
              required: z.boolean().optional(),
              options: z.array(z.string().min(1).max(200)).max(20).optional(),
              description: z.string().max(500).optional(),
            }),
          )
          .min(1)
          .max(12)
          .optional(),
        timeout_ms: z.number().int().min(1000).max(600_000).optional(),
        wait_seconds: z.number().int().min(1).max(25).optional(),
        session_id: z.string().min(1).max(40).optional(),
      },
    },
    async (args) => {
      const ready = caller(ctx);
      if (!ready.ok) return reply({ ok: false, error: ready.error }, true);
      const deadline = ctx.now() + (args.wait_seconds ?? 20) * 1000;
      let questionId = args.question_id;
      if (!questionId) {
        if (!args.message || !args.fields) return reply({ ok: false, error: "Invalid request (message)." }, true);
        const threadId = (await ctx.activeThreadId?.().catch(() => null)) || null;
        const opened = await ready.board.requestQuestion(
          ready.bot,
          {
            roomId: args.room_id,
            message: args.message,
            fields: args.fields,
            ...(args.timeout_ms ? { timeoutMs: args.timeout_ms } : {}),
            ...(args.session_id ? { sessionId: args.session_id } : {}),
            ...(threadId ? { threadId } : {}),
          },
          ctx.now(),
        );
        if (!opened.ok) return reply({ ok: false, error: opened.error }, true);
        questionId = opened.record.id;
      }
      for (;;) {
        const current = await ready.board.readQuestionForBot(ready.bot.id, args.room_id, questionId, ctx.now());
        if (!current.ok) return reply({ ok: false, error: current.error }, true);
        if (current.record.state !== "pending") {
          return reply({
            ok: true,
            questionId: current.record.id,
            roomId: current.record.roomId,
            state: current.record.state,
            message: current.record.message,
            content: current.record.content ?? null,
            reason: current.record.reason ?? null,
          });
        }
        if (ctx.now() >= deadline) return reply({ ok: true, state: "pending", questionId, roomId: args.room_id, message: "Still waiting for a human." });
        await ctx.sleep(POLL_MS);
      }
    },
  );

  server.registerTool(
    "pending_items",
    {
      description: "List your own pending approvals and questions in a room. Expired approvals are denied and drop off the list.",
      inputSchema: { room_id: z.string().min(1).max(128) },
    },
    async ({ room_id }) => {
      const ready = caller(ctx);
      if (!ready.ok) return reply({ ok: false, error: ready.error }, true);
      const listed = await ready.board.listForBot(ready.bot, room_id, ctx.now());
      if (!listed.ok) return reply({ ok: false, error: listed.error }, true);
      return reply({ ok: true, approvals: listed.approvals, questions: listed.questions });
    },
  );

  server.registerTool(
    "cancel_my_requests",
    {
      description: "Withdraw your own pending approvals and questions in a room. This does not approve anything. You cannot cancel another bot's request.",
      inputSchema: { room_id: z.string().min(1).max(128), session_id: z.string().min(1).max(40).optional() },
    },
    async ({ room_id, session_id }) => {
      const ready = caller(ctx);
      if (!ready.ok) return reply({ ok: false, error: ready.error }, true);
      const cancelled = await ready.board.cancelOwn(ready.bot, room_id, ctx.now(), session_id);
      if (!cancelled.ok) return reply({ ok: false, error: cancelled.error }, true);
      return reply({ ok: true, cancelled: cancelled.cancelled });
    },
  );
}
