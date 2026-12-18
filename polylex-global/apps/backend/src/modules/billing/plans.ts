/**
 * Plan catalogue and daily limits for metered features.
 *
 * Metered features are the ones that cost money per call (LLM, cloud speech,
 * realtime TTS). Core learning (reviews, library, roadmap) is never metered:
 * the free tier must stay genuinely useful so users build a habit first.
 */

export const METERED_FEATURES = [
  'ai_word_analysis',
  'ai_context_sentence',
  'ai_memory_hint',
  'speech_assessment',
  'tts_preview',
  'quick_note',
  'path_generate',
] as const;

export type MeteredFeature = (typeof METERED_FEATURES)[number];

/** Effective tier used for limits. DEMO = unauthenticated guest session. */
export type PlanTier = 'DEMO' | 'FREE' | 'PRO';

export const DAILY_LIMITS: Record<PlanTier, Record<MeteredFeature, number>> = {
  DEMO: {
    ai_word_analysis: 2,
    ai_context_sentence: 5,
    ai_memory_hint: 3,
    speech_assessment: 5,
    tts_preview: 10,
    quick_note: 3,
    path_generate: 1,
  },
  FREE: {
    ai_word_analysis: 5,
    ai_context_sentence: 20,
    ai_memory_hint: 10,
    speech_assessment: 20,
    tts_preview: 30,
    quick_note: 15,
    path_generate: 1,
  },
  // PRO is "unlimited" for a human; the caps only stop scripted abuse.
  PRO: {
    ai_word_analysis: 200,
    ai_context_sentence: 300,
    ai_memory_hint: 300,
    speech_assessment: 400,
    tts_preview: 500,
    quick_note: 300,
    path_generate: 3,
  },
};

export interface PlanState {
  role: string;
  email?: string | null;
  plan: 'FREE' | 'PRO';
  planExpiresAt: Date | null;
}

export function isDemoUser(role: string | undefined, email?: string | null): boolean {
  return role === 'DEMO' || !!email?.endsWith('@polylex.guest');
}

/** PRO is active when granted and not expired (null expiry = lifetime/manual). */
export function isProActive(plan: 'FREE' | 'PRO', expiresAt: Date | null, now = new Date()): boolean {
  return plan === 'PRO' && (expiresAt === null || expiresAt.getTime() > now.getTime());
}

export function resolveTier(state: PlanState, now = new Date()): PlanTier {
  if (state.role === 'ADMIN') return 'PRO';
  if (isProActive(state.plan, state.planExpiresAt, now)) return 'PRO';
  if (isDemoUser(state.role, state.email)) return 'DEMO';
  return 'FREE';
}

/** YYYY-MM-DD in the user's timezone; falls back to UTC for invalid zones. */
export function periodKeyFor(now: Date, timezone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
