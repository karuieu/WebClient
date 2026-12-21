import { accountSettingKey } from "@/lib/account/session";
import { modelFacts } from "@/lib/models/catalog";

export type ProviderId = "phala";

interface ProviderInfo {
  id: ProviderId;
  name: string;
  links: string[];
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  phala: {
    id: "phala",
    name: "Phala",
    links: ["https://phala.com/", "https://tinfoil.sh/"],
  },
};

export const HELPER_PROVIDER: ProviderId = "phala";

export function getModelProvider(modelId: string): ProviderId | null {
  return modelFacts(modelId)?.provider ?? null;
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
  const settings: Partial<ProviderSettings> = {};
  try {
    const rawAuto = window.localStorage.getItem(LEGACY_AUTO_SEARCH_KEY);
    if (rawAuto !== null) settings.autoWebSearch = rawAuto === "1";
  } catch {}

  return settings;
}

function normalizeSettings(raw: unknown): ProviderSettings {
  const settings = { ...DEFAULT_PROVIDER_SETTINGS };
  if (raw && typeof raw === "object") {
    const stored = raw as Partial<ProviderSettings>;
    if (typeof stored.autoWebSearch === "boolean") settings.autoWebSearch = stored.autoWebSearch;
  }
  return settings;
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
