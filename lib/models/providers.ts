// Chat models have a fixed provider. HELPER_PROVIDER runs memory, compression and
// the other helper phases. Settings are local (localStorage, per device).

import { accountSettingKey } from "@/lib/account/session";

export type ProviderId = "phala";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  models: { name: string; tier: "light" | "heavy" }[];
  links: string[];
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  phala: {
    id: "phala",
    name: "Phala",
    models: [
      { name: "DeepSeek V4.1 Flash", tier: "light" },
      { name: "GLM 5.3", tier: "heavy" },
    ],
    links: ["https://phala.com/", "https://tinfoil.sh/"],
  },
};

export const HELPER_PROVIDER: ProviderId = "phala";

// Mirror of the backend's offerings. Drift here sends a model to a provider that does not serve it.
export const MODEL_PROVIDERS: Record<string, ProviderId> = {
  fast: "phala",
  smart: "phala",
  "glm-flash": "phala",
  "glm-uncensored": "phala",
  "deepseek-uncensored": "phala",
};

export function getModelProvider(modelId: string): ProviderId | null {
  return MODEL_PROVIDERS[modelId] ?? null;
}

export function isModelAvailable(modelId: string): boolean {
  return getModelProvider(modelId) !== null;
}

const STORAGE_KEY = "karui_provider_settings";

// Legacy keys are read once, on the first read per device, so existing settings are not lost.
const LEGACY_AUTO_SEARCH_KEY = "karui_auto_websearch";

export interface ProviderSettings {
  autoWebSearch: boolean;
}

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  autoWebSearch: true,
};

function readLegacySettings(): Partial<ProviderSettings> {
  const out: Partial<ProviderSettings> = {};
  try {
    const rawAuto = window.localStorage.getItem(LEGACY_AUTO_SEARCH_KEY);
    if (rawAuto !== null) out.autoWebSearch = rawAuto === "1";
  } catch {}

  return out;
}

function normalizeSettings(raw: unknown): ProviderSettings {
  const s = { ...DEFAULT_PROVIDER_SETTINGS };
  if (raw && typeof raw === "object") {
    const r = raw as Partial<ProviderSettings>;
    if (typeof r.autoWebSearch === "boolean") s.autoWebSearch = r.autoWebSearch;
  }
  return s;
}

export function getProviderSettings(): ProviderSettings {
  if (typeof window === "undefined") return { ...DEFAULT_PROVIDER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(accountSettingKey(STORAGE_KEY));
    if (raw) return normalizeSettings(JSON.parse(raw));
    return normalizeSettings({ ...DEFAULT_PROVIDER_SETTINGS, ...readLegacySettings() });
  } catch {
    return { ...DEFAULT_PROVIDER_SETTINGS };
  }
}

export function setProviderSettings(patch: Partial<ProviderSettings>): ProviderSettings {
  const next = normalizeSettings({ ...getProviderSettings(), ...patch });
  try {
    window.localStorage.setItem(accountSettingKey(STORAGE_KEY), JSON.stringify(next));
  } catch {
  }
  return next;
}
