import type { AxiosInstance } from 'axios';

export type MeteredFeature =
  | 'ai_word_analysis'
  | 'ai_context_sentence'
  | 'ai_memory_hint'
  | 'speech_assessment'
  | 'tts_preview'
  | 'quick_note'
  | 'path_generate';

export type PlanTier = 'DEMO' | 'FREE' | 'PRO';

export interface FeatureUsage {
  feature: MeteredFeature;
  used: number;
  limit: number;
}

export interface EntitlementSummary {
  tier: PlanTier;
  isPro: boolean;
  planExpiresAt: string | null;
  planSource: string | null;
  periodKey: string;
  usage: FeatureUsage[];
}

/** Body of the backend's HTTP 402 response. */
export interface QuotaExceededBody {
  error: 'QUOTA_EXCEEDED';
  feature: MeteredFeature;
  limit: number;
  tier: PlanTier;
  upgradeAvailable: boolean;
}

export function isQuotaExceeded(error: unknown): error is { response: { status: 402; data: QuotaExceededBody } } {
  const response = (error as { response?: { status?: number; data?: { error?: string } } })?.response;
  return response?.status === 402 && response.data?.error === 'QUOTA_EXCEEDED';
}

export function createBillingApi(client: AxiosInstance) {
  return {
    getMine: () => client.get<EntitlementSummary>('/billing/me').then((r) => r.data),
  };
}

export interface ReferralSummary {
  code: string | null;
  rewardDays: number;
  invitedCount: number;
  canRedeem: boolean;
  redeemedCode: boolean;
}

export interface RedeemResult {
  rewardDays: number;
  referrerRewarded: boolean;
}

export function createReferralApi(client: AxiosInstance) {
  return {
    getMine: () => client.get<ReferralSummary>('/billing/referrals/me').then((r) => r.data),
    redeem: (code: string) => client.post<RedeemResult>('/billing/referrals/redeem', { code }).then((r) => r.data),
  };
}
