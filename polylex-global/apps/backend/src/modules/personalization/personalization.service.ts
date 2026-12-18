import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiService, LearnerInsightText } from '../ai/ai.service';
import { getMinimumPathCefrLevel } from '../paths/path-levels';
import {
  LearnerSignals,
  PathPlan,
  PronunciationRow,
  ReviewRow,
  computeSignals,
  planPath,
} from './learner-signals';

/** Reviews older than this say little about how someone learns today. */
const HISTORY_DAYS = 90;
const MAX_REVIEWS = 3000;
/** A cached analysis is reused while nothing new happened, or for this long. */
const FRESH_MS = 6 * 60 * 60 * 1000;
/** Ignore refresh taps closer together than this. */
const MIN_REFRESH_MS = 2 * 60 * 1000;

export interface LearnerInsightResponse {
  languageCode: string;
  languageName: string;
  generatedAt: string;
  signals: LearnerSignals;
  insight: LearnerInsightText | null;
  /** What the next path would look like, for a path to the learner's usual target level. */
  plan: PathPlan;
  aiAvailable: boolean;
}

interface Language {
  id: string;
  code: string;
  name: string;
}

@Injectable()
export class PersonalizationService {
  private readonly logger = new Logger(PersonalizationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
  ) {}

  /**
   * The learner's profile for one language (their latest path's language when
   * none is given). Recomputed only when they have studied since, or on refresh.
   */
  async getInsight(
    userId: string,
    opts: { languageCode?: string; targetCefrLevel?: string; refresh?: boolean; pronunciation?: PronunciationRow[] } = {},
  ): Promise<LearnerInsightResponse | null> {
    const language = await this.resolveLanguage(userId, opts.languageCode);
    if (!language) return null;
    const targetCefrLevel = opts.targetCefrLevel ?? (await this.usualTargetLevel(userId, language.id));
    const { signals, insight, generatedAt } = await this.ensureInsight(userId, language, {
      force: opts.refresh === true,
      pronunciation: opts.pronunciation,
    });
    const base = signals.currentCefrLevel ?? 'A1';
    return {
      languageCode: language.code,
      languageName: language.name,
      generatedAt: generatedAt.toISOString(),
      signals,
      insight,
      plan: planPath(signals, targetCefrLevel, getMinimumPathCefrLevel(base, targetCefrLevel)),
      aiAvailable: this.ai.isEnabled,
    };
  }

  /**
   * Called while generating a path. Never throws: without data or without AI
   * the path simply falls back to the defaults.
   */
  async planForPath(
    userId: string,
    language: Language,
    targetCefrLevel: string,
    baseMinCefrLevel: string,
  ): Promise<{ plan: PathPlan; insight: LearnerInsightText | null; signals: LearnerSignals | null }> {
    try {
      const { signals, insight } = await this.ensureInsight(userId, language, {});
      return { plan: planPath(signals, targetCefrLevel, baseMinCefrLevel), insight, signals };
    } catch (err) {
      this.logger.warn(`Personalization unavailable for path, using defaults: ${(err as Error).message}`);
      return { plan: planPath(null, targetCefrLevel, baseMinCefrLevel), insight: null, signals: null };
    }
  }

  private async ensureInsight(
    userId: string,
    language: Language,
    opts: { force?: boolean; pronunciation?: PronunciationRow[] },
  ): Promise<{ signals: LearnerSignals; insight: LearnerInsightText | null; generatedAt: Date }> {
    const [cached, reviewCount] = await Promise.all([
      this.prisma.learnerInsight.findUnique({
        where: { userId_languageId: { userId, languageId: language.id } },
      }),
      this.countReviews(userId, language.id),
    ]);

    const previousSignals = cached?.signals as unknown as LearnerSignals | undefined;
    const previousInsight = (cached?.insight as unknown as LearnerInsightText | null | undefined) ?? null;
    // Numbers are cheap and always current; only the AI reading is reused.
    const signals = await this.collectSignals(userId, language, opts.pronunciation ?? previousSignals?.pronunciation);

    const age = cached ? Date.now() - cached.generatedAt.getTime() : Infinity;
    const changed = !cached || cached.reviewCount !== reviewCount || !!opts.pronunciation || previousSignals?.dataLevel !== signals.dataLevel;
    const wantsAi = signals.dataLevel !== 'none' && this.ai.isEnabled;
    const runAi =
      wantsAi &&
      (previousInsight === null
        ? age >= MIN_REFRESH_MS || changed // first analysis, or retry after a failed one
        : opts.force
          ? age >= MIN_REFRESH_MS
          : changed && age >= FRESH_MS);

    if (!runAi) {
      const insight = signals.dataLevel === 'none' ? null : previousInsight;
      if (cached && !changed) return { signals, insight, generatedAt: cached.generatedAt };
      // Keep the stored signals current even when the AI text is reused.
      await this.prisma.learnerInsight.upsert({
        where: { userId_languageId: { userId, languageId: language.id } },
        create: { userId, languageId: language.id, signals: signals as unknown as Prisma.InputJsonValue, reviewCount },
        update: { signals: signals as unknown as Prisma.InputJsonValue, reviewCount },
      });
      return { signals, insight, generatedAt: cached?.generatedAt ?? new Date() };
    }

    const native = await this.nativeLanguage(userId);
    const targetCefrLevel = await this.usualTargetLevel(userId, language.id);
    const base = signals.currentCefrLevel ?? 'A1';
    let insight: LearnerInsightText | null;
    try {
      insight = await this.ai.analyzeLearner({
        signals: compactForAi(signals),
        plan: planPath(signals, targetCefrLevel, getMinimumPathCefrLevel(base, targetCefrLevel)),
        targetLanguage: language.name,
        nativeLanguage: native.name,
        features: featureNames(native.code),
      });
    } catch (err) {
      this.logger.warn(`Learner analysis failed: ${(err as Error).message}`);
      insight = previousInsight;
    }

    const generatedAt = new Date();
    const data = {
      signals: signals as unknown as Prisma.InputJsonValue,
      insight: insight === null ? Prisma.DbNull : (insight as unknown as Prisma.InputJsonValue),
      reviewCount,
      generatedAt,
    };
    await this.prisma.learnerInsight.upsert({
      where: { userId_languageId: { userId, languageId: language.id } },
      create: { userId, languageId: language.id, ...data },
      update: data,
    });
    return { signals, insight, generatedAt };
  }

  async collectSignals(userId: string, language: Language, pronunciation?: PronunciationRow[]): Promise<LearnerSignals> {
    const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000);
    const [user, nativeLanguageId, reviews, vocab, userPaths, learningPath, dueNow] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { createdAt: true, streak: { select: { currentStreak: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { nativeLanguageId: true } }).then((u) => u?.nativeLanguageId ?? null),
      this.prisma.$queryRaw<
        { vocabulary_base_id: string; review_mode: string; recall_quality: number; response_time_ms: number; reviewed_at: Date }[]
      >`SELECT rh.vocabulary_base_id, rh.review_mode, rh.recall_quality, rh.response_time_ms, rh.reviewed_at
        FROM review_history rh
        JOIN vocabulary_base vb ON vb.id = rh.vocabulary_base_id
        WHERE rh.user_id = ${userId} AND vb.language_id = ${language.id} AND rh.reviewed_at >= ${since}
        ORDER BY rh.reviewed_at DESC
        LIMIT ${MAX_REVIEWS}`,
      this.prisma.userVocabulary.findMany({
        where: { userId, vocabularyBase: { languageId: language.id } },
        select: {
          vocabularyBaseId: true,
          sourceType: true,
          memoryStrength: true,
          reviewCount: true,
          isLeech: true,
          isLearned: true,
          addedAt: true,
          vocabularyBase: {
            select: {
              term: true,
              cefrLevel: true,
              partOfSpeech: true,
              translations: { select: { targetLanguageId: true, translation: true } },
            },
          },
        },
      }),
      this.prisma.userPath.findMany({
        where: { userId, pathTemplate: { targetLanguageId: language.id } },
        orderBy: { startedAt: 'desc' },
        take: 5,
        select: {
          startedAt: true,
          completedAt: true,
          pathTemplate: { select: { goalInput: true, title: true, targetCefrLevel: true } },
          userStages: { select: { unlockedAt: true, completedAt: true, isCompleted: true } },
        },
      }),
      this.prisma.learningPath.findUnique({
        where: { userId_targetLanguageId: { userId, targetLanguageId: language.id } },
        select: { currentCefrLevel: true },
      }),
      this.prisma.userVocabulary.count({
        // Only words already studied at least once: new path words waiting to be learned are not a backlog.
        where: {
          userId,
          isSuspended: false,
          reviewCount: { gte: 1 },
          nextReview: { lte: new Date() },
          vocabularyBase: { languageId: language.id },
        },
      }),
    ]);

    const reviewRows: ReviewRow[] = reviews.map((r) => ({
      vocabularyBaseId: r.vocabulary_base_id,
      reviewMode: r.review_mode,
      recallQuality: Number(r.recall_quality),
      responseTimeMs: Number(r.response_time_ms),
      reviewedAt: new Date(r.reviewed_at),
    }));

    return computeSignals({
      now: new Date(),
      signedUpAt: user.createdAt,
      currentCefrLevel: learningPath?.currentCefrLevel ?? null,
      currentStreak: user.streak?.currentStreak ?? 0,
      dueNow,
      reviews: reviewRows,
      words: vocab.map((v) => ({
        vocabularyBaseId: v.vocabularyBaseId,
        term: v.vocabularyBase.term,
        translation:
          v.vocabularyBase.translations.find((t) => t.targetLanguageId === nativeLanguageId)?.translation ??
          v.vocabularyBase.translations[0]?.translation ??
          null,
        cefrLevel: v.vocabularyBase.cefrLevel,
        partOfSpeech: v.vocabularyBase.partOfSpeech,
        sourceType: v.sourceType,
        memoryStrength: v.memoryStrength,
        reviewCount: v.reviewCount,
        isLeech: v.isLeech,
        isLearned: v.isLearned,
        addedAt: v.addedAt,
      })),
      paths: userPaths.map((p) => ({
        goal: p.pathTemplate.goalInput,
        title: p.pathTemplate.title,
        targetCefrLevel: p.pathTemplate.targetCefrLevel,
        startedAt: p.startedAt,
        completedAt: p.completedAt,
        stages: p.userStages,
      })),
      pronunciation,
    });
  }

  private async countReviews(userId: string, languageId: string): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM review_history rh
      JOIN vocabulary_base vb ON vb.id = rh.vocabulary_base_id
      WHERE rh.user_id = ${userId} AND vb.language_id = ${languageId}`;
    return Number(row?.n ?? 0);
  }

  private async resolveLanguage(userId: string, languageCode?: string): Promise<Language | null> {
    if (languageCode) {
      const language = await this.prisma.language.findUnique({
        where: { code: languageCode },
        select: { id: true, code: true, name: true },
      });
      if (!language) throw new NotFoundException('Unknown language');
      return language;
    }
    const latest = await this.prisma.userPath.findFirst({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      select: { pathTemplate: { select: { targetLanguage: { select: { id: true, code: true, name: true } } } } },
    });
    return latest?.pathTemplate.targetLanguage ?? null;
  }

  private async usualTargetLevel(userId: string, languageId: string): Promise<string> {
    const latest = await this.prisma.pathTemplate.findFirst({
      where: { createdByUserId: userId, targetLanguageId: languageId },
      orderBy: { createdAt: 'desc' },
      select: { targetCefrLevel: true },
    });
    return latest?.targetCefrLevel ?? 'B1';
  }

  private async nativeLanguage(userId: string): Promise<{ code: string; name: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { nativeLanguage: { select: { code: true, name: true } } },
    });
    return user?.nativeLanguage ?? { code: 'en', name: 'English' };
  }
}

/**
 * Features the learner can open, by the names the app shows them. The app's UI
 * language follows the learner's native language (en, vi or pt).
 */
const FEATURES: Record<string, string[]> = {
  en: [
    '"Review" tab (daily spaced review; the app picks the exercises)',
    '"Pronunciation gym" (hear minimal pairs like ship/sheep and pick the right one)',
    '"Stage Dialogue" (a short conversation using a stage\'s words)',
    '"Videos" (short videos picked for each stage)',
    '"Quick Notes" (add any word you meet; the app explains it and adds it to your deck)',
  ],
  vi: [
    'tab "Ôn tập" (ôn hằng ngày, app tự chọn dạng bài)',
    '"Gym phát âm" (nghe các cặp từ dễ nhầm như ship/sheep và chọn đúng từ)',
    '"Hội thoại chặng" (đoạn hội thoại ngắn dùng từ của chặng)',
    '"Videos" (video ngắn chọn cho từng chặng)',
    '"Ghi chú nhanh" (thêm từ bạn gặp, app giải thích và đưa vào bộ ôn)',
  ],
  pt: [
    'aba "Revisão" (revisão diária; o app escolhe os exercícios)',
    '"Academia de pronúncia" (ouvir pares como ship/sheep e escolher a palavra certa)',
    '"Diálogo de Etapa" (uma conversa curta com as palavras da etapa)',
    '"Vídeos" (vídeos curtos escolhidos para cada etapa)',
    '"Notas Rápidas" (adicione qualquer palavra; o app explica e põe no seu baralho)',
  ],
};

function featureNames(languageCode: string): string[] {
  return FEATURES[languageCode] ?? FEATURES.en;
}

/** Drops what the AI does not need, to keep the prompt small. */
function compactForAi(signals: LearnerSignals) {
  return {
    ...signals,
    recentOwnWords: signals.recentOwnWords.slice(0, 20),
    paths: signals.paths.map(({ goal, targetCefrLevel, stagesCompleted, stagesTotal, completed, medianDaysPerStage }) => ({
      goal,
      targetCefrLevel,
      stagesCompleted,
      stagesTotal,
      completed,
      medianDaysPerStage,
    })),
  };
}
