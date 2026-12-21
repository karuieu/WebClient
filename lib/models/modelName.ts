import { HELPER_MODEL, modelFacts, RETIRED_MODEL_NAMES, TIER_NAMES } from "@/lib/models/catalog";

const PROVIDER_NAMES: Record<string, string> = {
  nearai: "NEAR AI",
  phala: "Phala",
};

export function modelName(model: string, provider?: string): string {
  const facts = modelFacts(model);
  if (!facts) {
    if (model === HELPER_MODEL.id) return HELPER_MODEL.name;
    return RETIRED_MODEL_NAMES[model] ?? model;
  }
  if (facts.tier === "more" || facts.provider === provider) return facts.name;
  return TIER_NAMES[facts.tier];
}

export function modelLabel(model?: string, provider?: string): string | undefined {
  if (!model) return undefined;
  const name = modelName(model, provider);
  const providerName = provider ? (PROVIDER_NAMES[provider] ?? provider) : "";
  return providerName ? `${name} · ${providerName}` : name;
}
