import { getModelProvider, type ProviderId } from "@/lib/models/providers";
import { modelFacts, type ReasoningFamily } from "@/lib/models/catalog";
import { accountSettingKey } from "@/lib/account/session";

// Keep levels aligned with the backend's offerings. Hide thinking controls when support is unconfirmed.

export type ReasoningEffort = "none" | "low" | "medium" | "high" | "max";

// DeepSeek V4.1 Flash has three levels: it also accepts "medium" and "xhigh", but reads both as "high".
const DEEPSEEK: ReasoningEffort[] = ["none", "low", "high", "max"];

// GLM 5.3, GLM 5.3 Uncensored and GLM 5.3 Flash: the chat template reads "low" as about no thinking, "high"
// as a short thought, and anything else as "max" (measured 2026-10-09). The picker names them by effect: Off,
// Low, High; Off sends "low" because real off makes GLM think inside the answer instead.
const GLM: ReasoningEffort[] = ["none", "low", "high"];
const GLM_TEMPLATE: Partial<Record<ReasoningEffort, string>> = { none: "low", low: "high", high: "max" };

// Kimi K3.1 Pro can't stop thinking, so there is no Off.
const KIMI: ReasoningEffort[] = ["low", "high", "max"];

const LEVELS: Record<ReasoningFamily, ReasoningEffort[]> = { deepseek: DEEPSEEK, glm: GLM, kimi: KIMI };

const TEMPLATE_EFFORT: Partial<Record<ReasoningFamily, Partial<Record<ReasoningEffort, string>>>> = {
  glm: GLM_TEMPLATE,
};

export function templateEffort(modelId: string, effort: ReasoningEffort): string {
  const family = modelFacts(modelId)?.reasoning;
  return (family && TEMPLATE_EFFORT[family]?.[effort]) ?? effort;
}

export function buildReasoningParams(
  modelId: string,
  effort: ReasoningEffort | null,
): { reasoning_effort?: string } {
  return effort ? { reasoning_effort: templateEffort(modelId, effort) } : {};
}

export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  none: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  max: "Max",
};

export function getReasoningLevelsFor(
  modelId: string,
  provider: ProviderId | null,
): ReasoningEffort[] {
  const facts = modelFacts(modelId);
  if (!facts || facts.provider !== provider) return [];
  return LEVELS[facts.reasoning];
}

export function getReasoningLevelsForModel(modelId: string): ReasoningEffort[] {
  return getReasoningLevelsFor(modelId, getModelProvider(modelId));
}

const STORAGE_KEY = "karui_reasoning_effort";
const DEFAULT_EFFORT: ReasoningEffort = "low";
const ORDER: ReasoningEffort[] = ["none", "low", "medium", "high", "max"];

function isReasoningEffort(value: string): value is ReasoningEffort {
  return (ORDER as string[]).includes(value);
}

export function getReasoningEffort(): ReasoningEffort {
  if (typeof window === "undefined") return DEFAULT_EFFORT;
  try {
    const raw = window.localStorage.getItem(accountSettingKey(STORAGE_KEY));
    // The picker once offered "xhigh", which the model reads as "high".
    if (raw === "xhigh") return "high";
    if (raw && isReasoningEffort(raw)) return raw;
  } catch {}
  return DEFAULT_EFFORT;
}

export function setReasoningEffort(effort: ReasoningEffort | null): void {
  if (typeof window === "undefined") return;
  try {
    if (effort) window.localStorage.setItem(accountSettingKey(STORAGE_KEY), effort);
    else window.localStorage.removeItem(accountSettingKey(STORAGE_KEY));
  } catch {}
}

export function clampReasoningEffort(
  modelId: string,
  effort: ReasoningEffort | null,
): ReasoningEffort | null {
  const levels = getReasoningLevelsForModel(modelId);
  if (levels.length === 0 || !effort) return null;
  if (levels.includes(effort)) return effort;
  const pool = levels.filter((l) => l !== "none");
  if (pool.length === 0) return levels[0];
  const at = ORDER.indexOf(effort);
  const distance = (l: ReasoningEffort) => Math.abs(ORDER.indexOf(l) - at);
  return pool.reduce((best, l) => (distance(l) <= distance(best) ? l : best));
}

export function resolveReasoningEffort(modelId: string): ReasoningEffort | null {
  return clampReasoningEffort(modelId, getReasoningEffort());
}
