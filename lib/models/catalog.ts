// The chat models the client offers. The backend keeps its own catalogue: an id missing there gets a 400 on send, and
// a provider that differs sends the model somewhere that does not serve it.

import type { ProviderId } from "@/lib/models/providers";

export type ModelTier = "light" | "heavy" | "more";

// Each family accepts its own reasoning levels; lib/models/reasoning.ts holds them.
export type ReasoningFamily = "deepseek" | "glm";

interface ModelFacts {
  provider: ProviderId;
  tier: ModelTier;
  name: string;
  description: string;
  images: boolean;
  reasoning: ReasoningFamily;
}

export const MODEL_CATALOG = {
  fast: {
    provider: "phala",
    tier: "light",
    name: "DeepSeek V4.1 Flash",
    description: "Solid default for everyday conversations",
    images: true,
    reasoning: "deepseek",
  },
  smart: {
    provider: "phala",
    tier: "heavy",
    name: "GLM 5.3",
    description: "More depth when the answer is hard",
    images: false,
    reasoning: "glm",
  },
  "glm-flash": {
    provider: "phala",
    tier: "more",
    name: "GLM 5.3 Flash",
    description: "Fast reasoning model on Privatemode",
    images: true,
    reasoning: "glm",
  },
  "glm-uncensored": {
    provider: "phala",
    tier: "more",
    name: "GLM 5.3 Uncensored",
    description: "Heavy's model with fewer refusals",
    images: false,
    reasoning: "glm",
  },
  "deepseek-uncensored": {
    provider: "phala",
    tier: "more",
    name: "DeepSeek V4.1 Flash Uncensored",
    description: "Light's model with fewer refusals",
    images: true,
    reasoning: "deepseek",
  },
} as const satisfies Record<string, ModelFacts>;

export type ModelType = keyof typeof MODEL_CATALOG;

export function isModelType(id: string): id is ModelType {
  return Object.hasOwn(MODEL_CATALOG, id);
}

export function modelFacts(id: string): ModelFacts | null {
  return isModelType(id) ? MODEL_CATALOG[id] : null;
}

// Light and Heavy keep their tier's name where the model behind it is not known, such as a message from an old provider.
export const TIER_NAMES = { light: "Light", heavy: "Heavy" } as const satisfies Partial<Record<ModelTier, string>>;

export const HELPER_MODEL = { id: "gemma-helper", name: "Gemma 4 31B" } as const;

// Ids no longer offered, named for the model column of old messages.
export const RETIRED_MODEL_NAMES: Record<string, string> = {
  "qwen3-8-27b": "Qwen 3.8 27B",
  "glm-5-3-flash": "GLM 5.3 Flash",
  "glm-5-3": "GLM 5.3",
};
