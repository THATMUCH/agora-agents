/**
 * Ported from Zooid `packages/core/src/render-template.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora. `${...}` is one CEL expression over the same bindings as
 * `match`. The result is not scanned again, so a payload cannot inject a placeholder.
 * A bad placeholder becomes empty text rather than an error object in the room.
 */
import { isCelError, run, type CelInput } from "@bufbuild/cel";
import type { MatchContext } from "./matchExpression.js";

const PLACEHOLDER_RE = /\$\{([\s\S]+?)\}/g;

export function renderTemplate(template: string, ctx: MatchContext): string {
  return template.replace(PLACEHOLDER_RE, (_match, expr: string) => {
    let result: unknown;
    try {
      result = run(expr, ctx as unknown as Record<string, CelInput>);
    } catch {
      return "";
    }
    if (result === undefined || result === null || isCelError(result)) return "";
    return String(result);
  });
}
