import type { Plan } from "@/lib/account/plan";
import { apiJSON } from "@/lib/core/api";
import { HELPER_PROVIDER, getModelProvider, type ProviderId } from "@/lib/models/providers";

export interface BillingStatus {
  tier: Plan;
  used_usd_nanos: number;
  limit_usd_nanos: number;
  window_reset_at?: string;
  renewal_pending?: boolean;
  credits_usd_nanos: number;
  credit_min_usd: number;
  credit_max_usd: number;
  credit_fee_percent: number;
  credit_min_fee_cents: number;
}

export function getBillingStatus(signal?: AbortSignal): Promise<BillingStatus> {
  return apiJSON<BillingStatus>("/api/billing/status", { method: "GET", signal });
}

interface UsdNanosPerToken {
  input: number;
  cached_input: number;
  output: number;
}

export interface ModelRate {
  model: string;
  provider: ProviderId;
  helper: boolean;
  rates: UsdNanosPerToken;
}

interface CatalogResponse {
  models: {
    id: string;
    provider_rates?: Partial<Record<ProviderId, UsdNanosPerToken>>;
  }[];
}

interface HelperModelsResponse {
  models: Partial<Record<ProviderId, { model: string; rates: UsdNanosPerToken }>>;
}

export async function getModelRates(signal?: AbortSignal): Promise<ModelRate[]> {
  const [catalog, helpers] = await Promise.all([
    apiJSON<CatalogResponse>("/api/ai/models", { method: "GET", signal }),
    apiJSON<HelperModelsResponse>("/api/ai/helper-models", { method: "GET", signal }),
  ]);

  const rates: ModelRate[] = [];
  for (const model of catalog.models) {
    const provider = getModelProvider(model.id);
    const providerRates = provider ? model.provider_rates?.[provider] : undefined;
    if (!provider || !providerRates) continue;
    rates.push({ model: model.id, provider, helper: false, rates: providerRates });
  }

  const helper = helpers.models[HELPER_PROVIDER];
  if (helper) {
    rates.push({ model: helper.model, provider: HELPER_PROVIDER, helper: true, rates: helper.rates });
  }

  return rates;
}
