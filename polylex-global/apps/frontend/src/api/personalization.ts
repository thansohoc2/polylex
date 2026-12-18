import type { AxiosInstance } from 'axios';

/** Why a path was shaped the way it was (see backend learner-signals.ts). */
export type ReasonCode =
  | 'new_learner'
  | 'level_up'
  | 'level_steady'
  | 'level_down'
  | 'smaller_stages'
  | 'bigger_stages'
  | 'fewer_stages'
  | 'recycle_weak_words'
  | 'own_interests'
  | 'weak_listening'
  | 'weak_spelling'
  | 'weak_part_of_speech'
  | 'returning_after_break'
  | 'recent_progress'
  | 'review_backlog';

export interface PlanReason {
  code: ReasonCode;
  params?: Record<string, string | number>;
}

export interface Accuracy {
  accuracy: number;
  answers: number;
}

export interface LearnerSignals {
  dataLevel: 'none' | 'some' | 'rich';
  activity: {
    daysSinceSignup: number;
    activeDaysLast30: number;
    reviewsLast30: number;
    avgReviewsPerActiveDay: number;
    currentStreak: number;
    daysSinceLastReview: number | null;
  };
  retention: {
    windowDays?: number;
    overall: Accuracy | null;
    earlier?: Accuracy | null;
    trend: number | null;
    byMode: Record<string, Accuracy>;
    byCefr: Record<string, Accuracy>;
    byPartOfSpeech: Record<string, Accuracy>;
    medianResponseMs: number | null;
  };
  vocabulary: { total: number; learned: number; leeches: number; ownWords: number; dueNow?: number; backlogDays?: number | null };
  weakWords: { term: string; translation: string | null; cefrLevel: string | null; accuracy: number | null; reviews: number; isLeech: boolean }[];
  recentOwnWords: string[];
}

export interface LearnerInsightText {
  summary: string;
  strengths: string[];
  focusAreas: { title: string; detail: string }[];
  nextSteps: string[];
  interestTopics: string[];
}

export interface PathPlan {
  minCefrLevel: string;
  wordsPerStage: [number, number];
  stageCount: [number, number];
  reviewTerms: string[];
  reasons: PlanReason[];
}

export interface LearnerInsight {
  languageCode: string;
  languageName: string;
  generatedAt: string;
  signals: LearnerSignals;
  insight: LearnerInsightText | null;
  plan: PathPlan;
  aiAvailable: boolean;
}

export interface PronunciationStat {
  contrast: string;
  score: number;
  answers: number;
}

export function createPersonalizationApi(client: AxiosInstance) {
  return {
    /** null when the learner has no learning path yet and no language was given. */
    getInsight: (languageCode?: string, targetCefrLevel?: string) =>
      client
        .get<LearnerInsight | null>('/personalization/insight', { params: { languageCode, targetCefrLevel } })
        .then((r) => r.data || null),
    refresh: (body: { languageCode?: string; pronunciation?: PronunciationStat[] }) =>
      client.post<LearnerInsight | null>('/personalization/insight/refresh', body).then((r) => r.data || null),
  };
}
