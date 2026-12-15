import { HELPER_MODEL, modelFacts, RETIRED_MODEL_NAMES, TIER_NAMES } from "@/lib/models/catalog";

const PROVIDER_NAMES: Record<string, string> = {
  nearai: "NEAR AI",
  phala: "Phala",
};

export function modelName(model: string, provider?: string): string {
  const facts = modelFacts(model);
  if (!facts) return model === HELPER_MODEL.id ? HELPER_MODEL.name : (RETIRED_MODEL_NAMES[model] ?? model);
  return facts.tier === "more" || facts.provider === provider ? facts.name : TIER_NAMES[facts.tier];
}

export function modelLabel(model?: string, provider?: string): string | undefined {
  if (!model) return undefined;
  const name = modelName(model, provider);
  const p = provider ? (PROVIDER_NAMES[provider] ?? provider) : "";
  return p ? `${name} · ${p}` : name;
}
