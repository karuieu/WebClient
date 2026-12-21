import { isPaidTier } from "@/lib/account/plan";

// Trims history in the browser before encryption, since the backend cannot read it. Billing uses only
// provider-reported usage.

const FREE_CONTEXT_TOKEN_LIMIT = 16_000;

const PRO_CONTEXT_TOKEN_LIMIT = 150_000;

const OUTPUT_RESERVE = 32_000;

const TOKENS_PER_IMAGE = 1_200;

export function estimateTokens(text: string): number {
  let ascii = 0;
  let wide = 0;
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) < 128) ascii++;
    else wide++;
  }
  if (ascii === 0 && wide === 0) return 0;
  return Math.ceil(ascii / 4) + wide;
}

export function tokenLimitForTier(tier: string): number {
  return isPaidTier(tier.trim().toLowerCase()) ? PRO_CONTEXT_TOKEN_LIMIT : FREE_CONTEXT_TOKEN_LIMIT;
}

export function contextBudget(tier: string, contextWindow: number, systemPrompt: string): number {
  let budget = tokenLimitForTier(tier);
  if (contextWindow > 0) {
    budget = Math.min(budget, contextWindow - OUTPUT_RESERVE);
  }
  return Math.max(0, budget - estimateTokens(systemPrompt));
}

export type ModelImage = string | (() => Promise<string>);

export interface TrimmableTurn {
  role: string;
  content: string;
  images?: ModelImage[];
}

export function estimateTurnTokens(turn: TrimmableTurn): number {
  const images = turn.images?.length ?? 0;
  return estimateTokens(turn.content) + estimateTokens(turn.role) + images * TOKENS_PER_IMAGE;
}

/** Trim history only; the system prompt comes later. Always keep the latest turn. */
export function trimTurns<T extends TrimmableTurn>(turns: T[], tokenBudget: number): T[] {
  if (turns.length <= 1) return turns;

  let total = 0;
  for (const turn of turns) total += estimateTurnTokens(turn);

  let dropIndex = 0;
  while (total > tokenBudget && dropIndex < turns.length - 1) {
    total -= estimateTurnTokens(turns[dropIndex]);
    dropIndex++;
  }

  return dropIndex === 0 ? turns : turns.slice(dropIndex);
}
