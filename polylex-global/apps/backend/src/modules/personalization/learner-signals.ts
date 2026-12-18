/**
 * Learner signals: what a user's own history says about how they learn one
 * language. Everything here is plain arithmetic over database rows, so it is
 * cheap, testable and the same every time. The AI reads these numbers to write
 * its analysis; the path plan (sizes, level, words to recycle) is decided here,
 * not by the AI, so a bad AI answer can never produce an unusable path.
 */

export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

/** A recall counts as remembered at quality 3+ (0–5 scale). */
const REMEMBERED_QUALITY = 3;
/** Below this many answers a per-group accuracy is noise. */
const MIN_GROUP_ANSWERS = 8;
/**
 * Learners change: judge them on the last three weeks when those hold enough
 * answers, so someone who struggled early but improved is not held back (and
 * someone slipping now is not judged on an old good run).
 */
const RECENT_DAYS = 21;
const MIN_RECENT_ANSWERS = 60;
/** A backlog this many days of the learner's usual reviewing (and at least BACKLOG_MIN words) is too much to add to. */
const BACKLOG_DAYS = 4;
const BACKLOG_MIN = 60;

export interface ReviewRow {
  vocabularyBaseId: string;
  reviewMode: string;
  recallQuality: number;
  responseTimeMs: number;
  reviewedAt: Date;
}

export interface WordRow {
  vocabularyBaseId: string;
  term: string;
  translation: string | null;
  cefrLevel: string | null;
  partOfSpeech: string | null;
  sourceType: string | null;
  memoryStrength: number;
  reviewCount: number;
  isLeech: boolean;
  isLearned: boolean;
  addedAt: Date;
}

export interface PathRow {
  goal: string;
  title: string;
  targetCefrLevel: string;
  startedAt: Date;
  completedAt: Date | null;
  stages: { unlockedAt: Date | null; completedAt: Date | null; isCompleted: boolean }[];
}

export interface PronunciationRow {
  /** Contrast id from the pronunciation gym, e.g. "th-s". */
  contrast: string;
  /** Latest round score 0–100. */
  score: number;
  answers: number;
}

export interface SignalsInput {
  now: Date;
  signedUpAt: Date;
  currentCefrLevel: string | null;
  currentStreak: number;
  /** Words studied before and due for review right now (not new words). */
  dueNow?: number;
  reviews: ReviewRow[];
  words: WordRow[];
  paths: PathRow[];
  pronunciation?: PronunciationRow[];
}

export interface Accuracy {
  accuracy: number; // 0–1
  answers: number;
}

export type DataLevel = 'none' | 'some' | 'rich';

export interface WeakWord {
  term: string;
  translation: string | null;
  cefrLevel: string | null;
  accuracy: number | null;
  reviews: number;
  isLeech: boolean;
}

export interface LearnerSignals {
  version: 1;
  dataLevel: DataLevel;
  activity: {
    daysSinceSignup: number;
    activeDaysLast30: number;
    reviewsLast30: number;
    avgReviewsPerActiveDay: number;
    currentStreak: number;
    daysSinceLastReview: number | null;
  };
  retention: {
    /** Days the accuracy figures cover: the last 21 when they hold enough answers, else 90. */
    windowDays: number;
    overall: Accuracy | null;
    /** Accuracy before the window (only when the window is the recent one); shows progress or a dip. */
    earlier: Accuracy | null;
    /** Trend: last 14 days minus the 14 before, in accuracy points; null without enough data. */
    trend: number | null;
    byMode: Record<string, Accuracy>;
    byCefr: Record<string, Accuracy>;
    byPartOfSpeech: Record<string, Accuracy>;
    medianResponseMs: number | null;
  };
  vocabulary: {
    total: number;
    learned: number;
    leeches: number;
    ownWords: number;
    /** Words due for review right now. */
    dueNow: number;
    /** dueNow in days of the learner's usual reviewing (null when they have no recent rhythm). */
    backlogDays: number | null;
  };
  weakWords: WeakWord[];
  /** Words the learner added on their own: the best hint at what they care about. */
  recentOwnWords: string[];
  paths: {
    goal: string;
    targetCefrLevel: string;
    stagesCompleted: number;
    stagesTotal: number;
    completed: boolean;
    /** Median days from unlocking a stage to completing it. */
    medianDaysPerStage: number | null;
    daysSinceStart: number;
  }[];
  pronunciation: PronunciationRow[];
  currentCefrLevel: string | null;
}

const DAY = 24 * 60 * 60 * 1000;

const round2 = (n: number) => Math.round(n * 100) / 100;

function accuracyOf(rows: { recallQuality: number }[]): Accuracy | null {
  if (rows.length === 0) return null;
  const remembered = rows.filter((r) => r.recallQuality >= REMEMBERED_QUALITY).length;
  return { accuracy: round2(remembered / rows.length), answers: rows.length };
}

function groupAccuracy<T extends { recallQuality: number }>(rows: T[], key: (row: T) => string | null): Record<string, Accuracy> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = groups.get(k) ?? [];
    list.push(row);
    groups.set(k, list);
  }
  const out: Record<string, Accuracy> = {};
  for (const [k, list] of groups) {
    if (list.length >= MIN_GROUP_ANSWERS) out[k] = accuracyOf(list)!;
  }
  return out;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export function computeSignals(input: SignalsInput): LearnerSignals {
  const { now, reviews, words } = input;
  const wordById = new Map(words.map((w) => [w.vocabularyBaseId, w]));
  const last30 = reviews.filter((r) => now.getTime() - r.reviewedAt.getTime() <= 30 * DAY);
  const activeDays = new Set(last30.map((r) => dayKey(r.reviewedAt))).size;
  const lastReview = reviews.reduce<Date | null>((latest, r) => (!latest || r.reviewedAt > latest ? r.reviewedAt : latest), null);

  const recent = reviews.filter((r) => now.getTime() - r.reviewedAt.getTime() <= 14 * DAY);
  const before = reviews.filter((r) => {
    const age = now.getTime() - r.reviewedAt.getTime();
    return age > 14 * DAY && age <= 28 * DAY;
  });
  const recentAcc = recent.length >= 20 ? accuracyOf(recent) : null;

  const inWindow = reviews.filter((r) => now.getTime() - r.reviewedAt.getTime() <= RECENT_DAYS * DAY);
  const useRecent = inWindow.length >= MIN_RECENT_ANSWERS;
  const judged = useRecent ? inWindow : reviews;
  const earlierRows = useRecent ? reviews.filter((r) => now.getTime() - r.reviewedAt.getTime() > RECENT_DAYS * DAY) : [];
  const beforeAcc = before.length >= 20 ? accuracyOf(before) : null;

  // Per-word accuracy, for picking weak words.
  const perWord = new Map<string, { remembered: number; total: number }>();
  for (const r of reviews) {
    const s = perWord.get(r.vocabularyBaseId) ?? { remembered: 0, total: 0 };
    s.total += 1;
    if (r.recallQuality >= REMEMBERED_QUALITY) s.remembered += 1;
    perWord.set(r.vocabularyBaseId, s);
  }

  const weakWords: WeakWord[] = words
    .filter((w) => !w.isLearned && (w.isLeech || (w.reviewCount >= 2 && w.memoryStrength < 0.5)))
    .map((w) => {
      const s = perWord.get(w.vocabularyBaseId);
      return {
        term: w.term,
        translation: w.translation,
        cefrLevel: w.cefrLevel,
        accuracy: s && s.total > 0 ? round2(s.remembered / s.total) : null,
        reviews: s?.total ?? w.reviewCount,
        isLeech: w.isLeech,
      };
    })
    // Leeches first, then the least remembered.
    .sort((a, b) => Number(b.isLeech) - Number(a.isLeech) || (a.accuracy ?? 1) - (b.accuracy ?? 1))
    .slice(0, 15);

  const ownWords = words
    .filter((w) => w.sourceType === 'quicknote' || w.sourceType === 'manual')
    .sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());

  const paths = input.paths.map((p) => {
    const durations = p.stages
      .filter((s) => s.isCompleted && s.unlockedAt && s.completedAt)
      .map((s) => (s.completedAt!.getTime() - s.unlockedAt!.getTime()) / DAY);
    const med = median(durations);
    return {
      goal: p.goal,
      targetCefrLevel: p.targetCefrLevel,
      stagesCompleted: p.stages.filter((s) => s.isCompleted).length,
      stagesTotal: p.stages.length,
      completed: p.completedAt !== null,
      medianDaysPerStage: med === null ? null : round2(med),
      daysSinceStart: Math.floor((now.getTime() - p.startedAt.getTime()) / DAY),
    };
  });

  const stagesCompleted = paths.reduce((n, p) => n + p.stagesCompleted, 0);
  const dataLevel: DataLevel =
    reviews.length >= 150 || (reviews.length >= 60 && stagesCompleted >= 3)
      ? 'rich'
      : reviews.length >= 20 || stagesCompleted >= 1
        ? 'some'
        : 'none';

  return {
    version: 1,
    dataLevel,
    activity: {
      daysSinceSignup: Math.floor((now.getTime() - input.signedUpAt.getTime()) / DAY),
      activeDaysLast30: activeDays,
      reviewsLast30: last30.length,
      avgReviewsPerActiveDay: activeDays ? Math.round(last30.length / activeDays) : 0,
      currentStreak: input.currentStreak,
      daysSinceLastReview: lastReview ? Math.floor((now.getTime() - lastReview.getTime()) / DAY) : null,
    },
    retention: {
      windowDays: useRecent ? RECENT_DAYS : 90,
      overall: accuracyOf(judged),
      earlier: earlierRows.length >= 30 ? accuracyOf(earlierRows) : null,
      trend: recentAcc && beforeAcc ? round2(recentAcc.accuracy - beforeAcc.accuracy) : null,
      byMode: groupAccuracy(judged, (r) => r.reviewMode),
      byCefr: groupAccuracy(judged, (r) => wordById.get(r.vocabularyBaseId)?.cefrLevel ?? null),
      byPartOfSpeech: groupAccuracy(judged, (r) => normalizePos(wordById.get(r.vocabularyBaseId)?.partOfSpeech)),
      medianResponseMs: median(reviews.map((r) => r.responseTimeMs).filter((ms) => ms > 0 && ms < 120_000)),
    },
    vocabulary: {
      total: words.length,
      learned: words.filter((w) => w.isLearned).length,
      leeches: words.filter((w) => w.isLeech).length,
      ownWords: ownWords.length,
      dueNow: input.dueNow ?? 0,
      backlogDays:
        activeDays > 0 && last30.length > 0 ? Math.round(((input.dueNow ?? 0) / (last30.length / activeDays)) * 10) / 10 : null,
    },
    weakWords,
    recentOwnWords: ownWords.slice(0, 30).map((w) => w.term),
    paths,
    pronunciation: (input.pronunciation ?? []).filter((p) => p.answers > 0),
    currentCefrLevel: input.currentCefrLevel,
  };
}

function normalizePos(pos: string | null | undefined): string | null {
  if (!pos) return null;
  const p = pos.toLowerCase();
  if (p.startsWith('noun')) return 'noun';
  if (p.startsWith('verb') || p.includes('phrasal')) return 'verb';
  if (p.startsWith('adj')) return 'adjective';
  if (p.startsWith('adv')) return 'adverb';
  if (p.includes('phrase') || p.includes('idiom') || p.includes('expression')) return 'phrase';
  return 'other';
}

// ─── Path plan ───────────────────────────────────────────────────────────────

/** Why a path was shaped the way it was; the app shows these to the learner. */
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

export interface Reason {
  code: ReasonCode;
  params?: Record<string, string | number>;
}

export interface PathPlan {
  /** Lowest CEFR level words may have. */
  minCefrLevel: string;
  wordsPerStage: [number, number];
  stageCount: [number, number];
  /** Weak words to weave back in, as they are stored (target language). */
  reviewTerms: string[];
  reasons: Reason[];
  /** Instructions for the path writer that back up the reasons (English). */
  promptHints: string[];
}

/** Stored on a path template: how it was fitted to its creator. */
export interface PathPersonalization {
  version: 1;
  minCefrLevel: string;
  wordsPerStage: [number, number];
  stageCount: [number, number];
  /** Weak words that made it into the path. */
  reviewTerms: string[];
  reasons: Reason[];
  /** Title of the analysis's top focus area, in the learner's language. */
  focus: string | null;
}

const DEFAULT_WORDS: [number, number] = [8, 12];
const DEFAULT_STAGES: [number, number] = [5, 7];

/**
 * Turns signals into the concrete shape of the next path. Conservative on
 * purpose: it moves level by at most one step and only on clear evidence.
 */
export function planPath(signals: LearnerSignals | null, targetCefrLevel: string, baseMinCefrLevel: string): PathPlan {
  const plan: PathPlan = {
    minCefrLevel: baseMinCefrLevel,
    wordsPerStage: [...DEFAULT_WORDS],
    stageCount: [...DEFAULT_STAGES],
    reviewTerms: [],
    reasons: [],
    promptHints: [],
  };
  if (!signals || signals.dataLevel === 'none') {
    plan.reasons.push({ code: 'new_learner' });
    return plan;
  }

  const { retention, activity } = signals;
  const overall = retention.overall?.accuracy ?? null;
  const targetIdx = CEFR_LEVELS.indexOf(targetCefrLevel as (typeof CEFR_LEVELS)[number]);
  const baseIdx = CEFR_LEVELS.indexOf(baseMinCefrLevel as (typeof CEFR_LEVELS)[number]);

  // Level: judge by how well the learner remembers words at the level they would start at.
  const atLevel = retention.byCefr[baseMinCefrLevel];
  if (atLevel && atLevel.answers >= 40 && atLevel.accuracy >= 0.85 && baseIdx < targetIdx) {
    plan.minCefrLevel = CEFR_LEVELS[baseIdx + 1];
    plan.reasons.push({ code: 'level_up', params: { from: baseMinCefrLevel, to: plan.minCefrLevel, accuracy: pct(atLevel.accuracy) } });
  } else if (atLevel && atLevel.answers >= 30 && atLevel.accuracy < 0.55 && baseIdx > 0) {
    plan.minCefrLevel = CEFR_LEVELS[baseIdx - 1];
    plan.reasons.push({ code: 'level_down', params: { from: baseMinCefrLevel, to: plan.minCefrLevel, accuracy: pct(atLevel.accuracy) } });
  } else if (atLevel && atLevel.answers >= 30) {
    plan.reasons.push({ code: 'level_steady', params: { level: baseMinCefrLevel, accuracy: pct(atLevel.accuracy) } });
  }

  const earlier = retention.earlier;
  if (overall !== null && earlier && overall - earlier.accuracy >= 0.15) {
    plan.reasons.unshift({ code: 'recent_progress', params: { before: pct(earlier.accuracy), now: pct(overall), days: retention.windowDays } });
  }

  // Stage size: smaller bites when recall is shaky, bigger when it is strong and the learner studies regularly.
  if (overall !== null && retention.overall!.answers >= 30) {
    if (overall < 0.6 || signals.vocabulary.leeches >= 8) {
      plan.wordsPerStage = [6, 8];
      plan.reasons.push({ code: 'smaller_stages', params: { accuracy: pct(overall) } });
    } else if (overall >= 0.85 && activity.activeDaysLast30 >= 12) {
      plan.wordsPerStage = [12, 15];
      plan.reasons.push({ code: 'bigger_stages', params: { accuracy: pct(overall) } });
    }
  }

  // Path length: learners who take a week or more per stage, or left a path half done, get a shorter path.
  const paces = signals.paths.map((p) => p.medianDaysPerStage).filter((d): d is number => d !== null);
  const slowPace = paces.length > 0 && (median(paces) ?? 0) >= 7;
  const abandoned = signals.paths.some((p) => !p.completed && p.daysSinceStart >= 30 && p.stagesCompleted < p.stagesTotal / 2);
  if (slowPace || abandoned) {
    plan.stageCount = [4, 5];
    plan.reasons.push({ code: 'fewer_stages' });
  }

  if (activity.daysSinceLastReview !== null && activity.daysSinceLastReview >= 14) {
    plan.reasons.push({ code: 'returning_after_break', params: { days: activity.daysSinceLastReview } });
    plan.promptHints.push(
      'The learner is coming back after a long break: make stage 1 a gentle warm-up of the most common, useful words.',
    );
  }

  // A big pile of due reviews: new words would only add to it. Keep stages small and recycle less,
  // since the backlog already brings the weak words back.
  const { dueNow, backlogDays } = signals.vocabulary;
  const backlog = dueNow >= BACKLOG_MIN && (backlogDays === null || backlogDays >= BACKLOG_DAYS);
  if (backlog) {
    plan.wordsPerStage = [6, 8];
    plan.stageCount = [Math.min(plan.stageCount[0], 4), Math.min(plan.stageCount[1], 5)];
    plan.reasons = plan.reasons.filter((r) => r.code !== 'smaller_stages' && r.code !== 'bigger_stages');
    plan.reasons.push({ code: 'review_backlog', params: { count: dueNow } });
  }

  // Bring back words the learner keeps forgetting: seeing them in a new context helps them stick.
  // About one or two per stage, so they stay a small share of the new words.
  const recycleMax = backlog ? 4 : Math.min(8, plan.stageCount[1] + 1);
  plan.reviewTerms = signals.weakWords.slice(0, recycleMax).map((w) => w.term);
  if (plan.reviewTerms.length > 0) {
    plan.reasons.push({ code: 'recycle_weak_words', params: { count: plan.reviewTerms.length } });
  }

  const listening = retention.byMode['listening'];
  if (listening && overall !== null && listening.accuracy < overall - 0.15) {
    plan.reasons.push({ code: 'weak_listening', params: { accuracy: pct(listening.accuracy) } });
    plan.promptHints.push('The learner struggles to recognise words by ear: avoid adding words that sound alike within the same stage.');
  }
  const typing = retention.byMode['type_answer'];
  if (typing && overall !== null && typing.accuracy < overall - 0.15) {
    plan.reasons.push({ code: 'weak_spelling', params: { accuracy: pct(typing.accuracy) } });
    plan.promptHints.push('The learner struggles to spell words from memory: prefer regularly spelled words where there is a choice.');
  }
  const weakPos = Object.entries(retention.byPartOfSpeech)
    .filter(([pos, acc]) => pos !== 'other' && overall !== null && acc.accuracy < overall - 0.15)
    .sort((a, b) => a[1].accuracy - b[1].accuracy)[0];
  if (weakPos) {
    plan.reasons.push({ code: 'weak_part_of_speech', params: { pos: weakPos[0], accuracy: pct(weakPos[1].accuracy) } });
    plan.promptHints.push(
      `The learner finds ${weakPos[0]}s hard to remember: give every ${weakPos[0]} a short, typical example sentence showing its most common pattern.`,
    );
  }

  if (signals.recentOwnWords.length >= 5) {
    plan.reasons.push({ code: 'own_interests', params: { count: signals.recentOwnWords.length } });
    plan.promptHints.push(
      `Words the learner added on their own (their interests): ${JSON.stringify(signals.recentOwnWords.slice(0, 15))}. Do not repeat them; set some example sentences in these areas where it fits the goal.`,
    );
  }

  return plan;
}

const pct = (n: number) => Math.round(n * 100);
