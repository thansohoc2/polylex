import { ForbiddenException } from '@nestjs/common';
import {
  capStageSizes,
  isMalformedTerm,
  filterGeneratedPathVocabulary,
  spreadReviewWords,
  getMinimumPathCefrLevel,
  PathsService,
} from './paths.service';

describe('PathsService.createFromAI', () => {
  const prisma = {
    pathTemplate: { count: jest.fn() },
    language: { findUniqueOrThrow: jest.fn(), findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    userPath: { findFirst: jest.fn() },
    learningPath: { findUnique: jest.fn() },
    vocabularyBase: { findMany: jest.fn() },
    userVocabulary: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };

  const defaultPlan = (min: string): any => ({
    minCefrLevel: min,
    wordsPerStage: [8, 12],
    stageCount: [5, 7],
    reviewTerms: [] as string[],
    reasons: [{ code: 'new_learner' }],
    promptHints: [] as string[],
  });
  const personalization = {
    planForPath: jest.fn(async (_u: string, _l: unknown, _t: string, min: string) => ({
      plan: defaultPlan(min),
      insight: null,
      signals: null,
    })),
  };

  const aiService = {
    generateLearningPath: jest.fn(),
    isEnabled: true,
  };

  const vocabularyService = {
    upsertBulk: jest.fn(),
  };

  const youtubeService = {
    isEnabled: jest.fn(() => false),
  };

  let service: PathsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PathsService(
      prisma as any,
      aiService as any,
      vocabularyService as any,
      youtubeService as any,
      personalization as any,
    );
  });

  it('throws when the user already has an incomplete path for the same target language', async () => {
    prisma.language.findUniqueOrThrow.mockResolvedValue({ id: 'lang-ja', name: 'Japanese' });
    prisma.userPath.findFirst.mockResolvedValue({ id: 'existing-path' });

    await expect(
      service.createFromAI(
        'user-1',
        {
          goal: 'Travel to Japan',
          targetLanguageCode: 'ja',
          nativeLanguageCode: 'vi',
          targetCefrLevel: 'B1',
        },
        'USER',
        'user@example.com',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.userPath.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          pathTemplate: { targetLanguageId: 'lang-ja' },
          completedAt: null,
        },
      }),
    );
    expect(aiService.generateLearningPath).not.toHaveBeenCalled();
  });

  it('excludes easier shared words and the learner\'s known words, listing only known words in the prompt', async () => {
    const generationError = new Error('stop after context assertion');
    prisma.pathTemplate.count.mockResolvedValue(0);
    prisma.language.findUniqueOrThrow.mockResolvedValue({ id: 'lang-ja', name: 'Japanese' });
    prisma.language.findUnique.mockResolvedValue({ id: 'lang-vi', name: 'Vietnamese' });
    prisma.userPath.findFirst.mockResolvedValue(null);
    prisma.learningPath.findUnique.mockResolvedValue({ currentCefrLevel: 'B1' });
    prisma.vocabularyBase.findMany.mockResolvedValue([{ term: 'こんにちは' }]);
    prisma.userVocabulary.findMany.mockResolvedValue([{ vocabularyBase: { term: '予約' } }]);
    aiService.generateLearningPath.mockRejectedValue(generationError);

    await expect(
      service.createFromAI('user-1', {
        goal: 'Travel to Japan',
        targetLanguageCode: 'ja',
        nativeLanguageCode: 'vi',
        targetCefrLevel: 'B2',
      }),
    ).rejects.toBe(generationError);

    expect(prisma.vocabularyBase.findMany).toHaveBeenCalledWith({
      where: { languageId: 'lang-ja', cefrLevel: { in: ['A1', 'A2'] } },
      select: { term: true },
    });
    expect(prisma.userVocabulary.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', vocabularyBase: { languageId: 'lang-ja' } },
      }),
    );
    expect(aiService.generateLearningPath).toHaveBeenCalledWith(
      'Travel to Japan',
      'Japanese',
      'Vietnamese',
      'B2',
      expect.objectContaining({ currentCefrLevel: 'B1', excludedTerms: ['予約'], wordsPerStage: [8, 12], stageCount: [5, 7] }),
    );
  });

  it('passes the personalized plan and analysis to the generator', async () => {
    const generationError = new Error('stop after context assertion');
    prisma.pathTemplate.count.mockResolvedValue(0);
    prisma.language.findUniqueOrThrow.mockResolvedValue({ id: 'lang-en', name: 'English' });
    prisma.language.findUnique.mockResolvedValue({ id: 'lang-vi', name: 'Vietnamese' });
    prisma.userPath.findFirst.mockResolvedValue(null);
    prisma.learningPath.findUnique.mockResolvedValue({ currentCefrLevel: 'A2' });
    prisma.vocabularyBase.findMany.mockResolvedValue([]);
    prisma.userVocabulary.findMany.mockResolvedValue([]);
    personalization.planForPath.mockResolvedValueOnce(<any>{
      plan: {
        minCefrLevel: 'A2',
        wordsPerStage: [6, 8],
        stageCount: [4, 5],
        reviewTerms: ['schedule'],
        reasons: [{ code: 'smaller_stages', params: { accuracy: 52 } } as any, { code: 'own_interests', params: { count: 6 } } as any],
        promptHints: ['Start gently'],
      },
      insight: { interestTopics: ['cooking'], pathGuidance: ['Give verbs more context'] } as any,
      signals: null,
    });
    aiService.generateLearningPath.mockRejectedValue(generationError);

    await expect(
      service.createFromAI('user-1', { goal: 'Work', targetLanguageCode: 'en', targetCefrLevel: 'B1' }),
    ).rejects.toBe(generationError);

    expect(aiService.generateLearningPath).toHaveBeenCalledWith(
      'Work',
      'English',
      'English',
      'B1',
      expect.objectContaining({
        currentCefrLevel: 'A2',
        wordsPerStage: [6, 8],
        stageCount: [4, 5],
        reviewTerms: ['schedule'],
        interestTopics: ['cooking'],
        guidance: ['Start gently'],
      }),
    );
  });
});

describe('filterGeneratedPathVocabulary', () => {
  it('removes excluded, repeated, and below-level words', () => {
    const path = {
      title: 'Travel',
      emoji: 'plane',
      stages: [
        {
          order: 1,
          title: 'Airport',
          vocab: [
            { term: 'Hello', cefrLevel: 'A1', translation: 'xin chao' },
            { term: 'Reservation', cefrLevel: 'B1', translation: 'dat cho' },
          ],
        },
        {
          order: 2,
          title: 'Hotel',
          vocab: [
            { term: ' reservation ', cefrLevel: 'B1', translation: 'dat cho' },
            { term: 'Availability', cefrLevel: 'B2', translation: 'tinh trang con cho' },
            { term: 'Itinerary', cefrLevel: 'C1', translation: 'lich trinh' },
          ],
        },
      ],
    };

    const filtered = filterGeneratedPathVocabulary(path, ['HELLO'], 'B1', 'B2');

    expect(filtered.stages[0].vocab.map((word) => word.term)).toEqual(['Reservation']);
    expect(filtered.stages[1].vocab.map((word) => word.term)).toEqual(['Availability']);
  });

  it.each([
    ['A1', 'A1', 'A1'],
    ['A1', 'B1', 'A2'],
    ['B1', 'B2', 'B1'],
    ['B2', 'B1', 'B1'],
  ])('uses a practical range for current %s and target %s', (current, target, expected) => {
    expect(getMinimumPathCefrLevel(current, target)).toBe(expected);
  });
});

describe('filterGeneratedPathVocabulary with review words', () => {
  it('lets weak words back in at any level, once', () => {
    const path = {
      title: 'Work',
      emoji: 'briefcase',
      stages: [
        { order: 1, title: 'Office', vocab: [
          { term: 'meeting', cefrLevel: 'A2', translation: 'cuoc hop' },
          { term: 'deadline', cefrLevel: 'B1', translation: 'han chot' },
        ] },
        { order: 2, title: 'Email', vocab: [
          { term: 'Meeting', cefrLevel: 'A2', translation: 'cuoc hop' },
          { term: 'hello', cefrLevel: 'A1', translation: 'xin chao' },
        ] },
      ],
    };
    const result = filterGeneratedPathVocabulary(path, ['meeting', 'hello'], 'B1', 'B2', ['meeting']);
    expect(result.stages.map((s) => s.vocab.map((v) => v.term))).toEqual([['meeting', 'deadline'], []]);
  });
});

describe('spreadReviewWords', () => {
  const word = (term: string) => ({ term, cefrLevel: 'A2', translation: term });
  it('moves bunched recycled words to the stages with fewest', () => {
    const path = {
      title: 'Work',
      emoji: 'x',
      stages: [
        { order: 1, title: 'A', vocab: ['r1', 'r2', 'r3', 'r4', 'new1'].map(word) },
        { order: 2, title: 'B', vocab: ['new2'].map(word) },
        { order: 3, title: 'C', vocab: ['new3', 'r5'].map(word) },
      ],
    };
    const result = spreadReviewWords(path, ['r1', 'r2', 'r3', 'r4', 'r5']);
    const reviewPerStage = result.stages.map((s) => s.vocab.filter((v) => v.term.startsWith('r')).length);
    expect(reviewPerStage).toEqual([2, 2, 1]);
    expect(result.stages.flatMap((s) => s.vocab).length).toBe(8);
  });
});

describe('path clean-up', () => {
  const word = (term: string) => ({ term, cefrLevel: 'B1', translation: term });
  it('spots terms the AI numbered to dodge the no-repeat rule', () => {
    expect(['advocate_v2', 'plan (2)', 'meeting2', 'face_to_face'].every(isMalformedTerm)).toBe(true);
    expect(['advocate', 'follow up', "o'clock", 'e-mail', 'ありがとう'].some(isMalformedTerm)).toBe(false);
  });

  it('caps stages at the planned size, keeping recycled words', () => {
    const path = { title: 'Work', emoji: 'x', stages: [{ order: 1, title: 'A', vocab: ['a', 'b', 'c', 'review', 'd'].map(word) }] };
    expect(capStageSizes(path, 3, ['review']).stages[0].vocab.map((v) => v.term)).toEqual(['a', 'b', 'review']);
  });
});
