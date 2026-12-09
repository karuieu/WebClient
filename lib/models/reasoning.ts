// Keep levels aligned with the backend's offerings. Hide thinking controls when support is unconfirmed.

import { getModelProvider, type ProviderId } from "@/lib/models/providers";
import { modelFacts, type ReasoningFamily } from "@/lib/models/catalog";
import { accountSettingKey } from "@/lib/account/session";

export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

// DeepSeek V4.1 Flash (Light) at Tinfoil accepts none/low/high/xhigh/max; unsupported values return 400.
const DEEPSEEK: ReasoningEffort[] = ["none", "low", "high", "xhigh", "max"];

// GLM 5.3, GLM 5.3 Uncensored and GLM 5.3 Flash: the chat template reads "low" as about no thinking, "high" as a
// short thought, and anything else as "max", full thinking like sending no level (measured 2026-10-09). So the
// picker names them by effect: Off, Low, High. Real off (enable_thinking: false) makes GLM think inside the
// answer instead, so Off sends "low".
const GLM: ReasoningEffort[] = ["none", "low", "high"];
const GLM_TEMPLATE: Partial<Record<ReasoningEffort, string>> = { none: "low", low: "high", high: "max" };

const LEVELS: Record<ReasoningFamily, ReasoningEffort[]> = { deepseek: DEEPSEEK, glm: GLM };

// What a model's template is sent for a picker level; a family without an entry gets the level itself.
const TEMPLATE_EFFORT: Partial<Record<ReasoningFamily, Partial<Record<ReasoningEffort, string>>>> = { glm: GLM_TEMPLATE };

export function templateEffort(modelId: string, effort: ReasoningEffort): string {
  const family = modelFacts(modelId)?.reasoning;
  return (family && TEMPLATE_EFFORT[family]?.[effort]) ?? effort;
}

export function buildReasoningParams(modelId: string, effort: ReasoningEffort | null): { reasoning_effort?: string } {
  return effort ? { reasoning_effort: templateEffort(modelId, effort) } : {};
}

export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  none: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "X-High",
  max: "Max",
};

export function getReasoningLevelsFor(
  modelId: string,
  provider: ProviderId | null
): ReasoningEffort[] {
  const facts = modelFacts(modelId);
  return facts && facts.provider === provider ? LEVELS[facts.reasoning] : [];
}

export function getReasoningLevelsForModel(modelId: string): ReasoningEffort[] {
  return getReasoningLevelsFor(modelId, getModelProvider(modelId));
}

const STORAGE_KEY = "karui_reasoning_effort";
const DEFAULT_EFFORT: ReasoningEffort = "low";
const ORDER: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];

function isReasoningEffort(v: string): v is ReasoningEffort {
  return (ORDER as string[]).includes(v);
}

export function getReasoningEffort(): ReasoningEffort {
  if (typeof window === "undefined") return DEFAULT_EFFORT;
  try {
    const raw = window.localStorage.getItem(accountSettingKey(STORAGE_KEY));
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
  effort: ReasoningEffort | null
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
