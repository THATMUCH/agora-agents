/**
 * Ported from Zooid `packages/core/src/match-expression.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora. Only a boolean `true` matches. A missing field, a non-boolean
 * value, or a thrown error is "no match", so a typo cannot open the filter.
 */
import { parse, run, type CelInput } from "@bufbuild/cel";

export interface MatchContext {
  event: string | undefined;
  body: unknown;
  headers: Record<string, string>;
  output: string;
}

/** Parse-check an expression. Throws on a syntax error so a bad filter is refused when the routine is saved. */
export function compileMatch(expr: string): string {
  parse(expr);
  return expr;
}

export function evaluateMatch(expr: string, ctx: MatchContext): boolean {
  try {
    const result = run(expr, ctx as unknown as Record<string, CelInput>);
    return result === true;
  } catch {
    return false;
  }
}
