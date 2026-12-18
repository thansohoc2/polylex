import { Capacitor } from '@capacitor/core';
import {
  createAnalyticsApi,
  createApiClientWithAuth,
  createAuthApi,
  createGamificationApi,
  createPathApi,
  createReviewApi,
  createUserApi,
  createVocabularyApi,
  type DialogueLine,
  type ReviewQueueResponse,
  type StageDialogueDto,
  type VideoDto,
  type PathDto,
} from '../../../../packages/shared-types/src/index.ts';
import { useAuthStore } from '@/store/auth.store';
import { usePaywallStore } from '@/store/paywall.store';
import { createBillingApi, createReferralApi, isQuotaExceeded } from './billing';
import { createPersonalizationApi } from './personalization';
import { track } from '@/lib/analytics';

// In dev (Vite proxy) leave empty → relative '/api/v1'.
// In production/native builds set VITE_API_BASE_URL=https://vocafree.com/api/v1
const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
  (Capacitor.isNativePlatform() ? 'https://vocafree.com/api/v1' : '/api/v1');

export const apiClient = createApiClientWithAuth({
  baseURL: API_BASE,
  includeAccessTokenInRefreshHeader: true,
  auth: {
    getAccessToken: () => useAuthStore.getState().accessToken,
    getRefreshToken: () => useAuthStore.getState().refreshToken,
    onRefreshed: (tokens) => {
      useAuthStore.getState().setTokens(tokens);
      return true;
    },
    onAuthFailed: () => {
      useAuthStore.getState().logout();
    },
  },
});

// A metered feature over its daily limit answers 402 QUOTA_EXCEEDED: open the
// upgrade sheet globally so every screen gets the same upgrade path. The error
// still propagates so the calling screen can stop its spinner.
apiClient.interceptors.response.use(undefined, (error) => {
  if (isQuotaExceeded(error)) {
    const { feature, tier } = error.response.data;
    track('quota_exceeded', { feature, tier });
    usePaywallStore.getState().open(feature, tier);
  }
  return Promise.reject(error);
});

export const billingApi = createBillingApi(apiClient);
export const referralApi = createReferralApi(apiClient);
export const personalizationApi = createPersonalizationApi(apiClient);

// ─── Auth endpoints ───────────────────────────────────────────────────────────

export const authApi = createAuthApi(apiClient);
export const userApi = createUserApi(apiClient);

// ─── Language endpoints ───────────────────────────────────────────────────────

export const languageApi = {
  getAll: () => apiClient.get('/languages').then((r) => r.data),
};

export const vocabularyApi = createVocabularyApi(apiClient);
export const reviewApi = createReviewApi(apiClient);
export const analyticsApi = createAnalyticsApi(apiClient);

// ─── Roadmap endpoints ────────────────────────────────────────────────────────

export const roadmapApi = {
  getRecommendations: (languageCode: string) =>
    apiClient.get(`/roadmap/${languageCode}`).then((r) => r.data),
};

export const gamificationApi = createGamificationApi(apiClient);

export const quickNoteApi = {
  create: (data: { term: string; sourceLanguageCode: string; targetLanguageCode: string }) =>
    apiClient.post('/quick-notes', data).then((r) => r.data),
  list: () => apiClient.get('/quick-notes').then((r) => r.data),
  remove: (id: string) => apiClient.delete(`/quick-notes/${id}`).then((r) => r.data),
};

export const pathApi = createPathApi(apiClient);

export type { DialogueLine, ReviewQueueResponse, StageDialogueDto, VideoDto, PathDto };
