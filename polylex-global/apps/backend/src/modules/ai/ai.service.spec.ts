import { ServiceUnavailableException } from '@nestjs/common';
import { AiService, buildPersonalBlock, spreadOverStages } from './ai.service';

describe('AiService.generateWordAnalysis', () => {
  it('returns valid analysis when Gemini JSON is well-formed', async () => {
    const config = { get: jest.fn((key: string) => (key === 'GEMINI_ENABLED' ? true : undefined)) } as any;
    const service = new AiService(config);

    (service as any).geminiJson = {
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify({
            term: 'take off',
            languageCode: 'en',
            nuance: {
              title: 'Nuance and meaning',
              summary: 'To leave the ground or to start something.',
              examples: ['The plane took off on time.', 'We took off our jackets.'],
            },
            verbForms: null,
            tenseUsage: {
              title: 'Tense usage',
              summary: 'Common in past and present perfect.',
              examples: ['The plane takes off at 7.', 'The plane took off at 7.'],
            },
            prepositions: null,
            phrasalVerbs: {
              title: 'Phrasal verbs',
              summary: 'Strongly linked to separation and departure.',
              examples: ['The plane took off quickly.', 'We took off for lunch.'],
            },
            collocations: {
              title: 'Collocations',
              summary: 'Used with time, speed, and travel contexts.',
              examples: ['take off quickly', 'take off in the morning'],
            },
          }),
        },
      }),
    };

    const result = await service.generateWordAnalysis('take off', 'en', 'vi', 'B1', 'phrasal verb');

    expect(result.term).toBe('take off');
    expect(result.nuance.examples).toHaveLength(2);
    expect(result.collocations?.title).toBe('Collocations');
  });

  it('accepts nullable summary and empty or null example arrays from Gemini for optional sections', async () => {
    const config = { get: jest.fn((key: string) => (key === 'GEMINI_ENABLED' ? true : undefined)) } as any;
    const service = new AiService(config);

    (service as any).geminiJson = {
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify({
            term: 'take off',
            languageCode: 'en',
            nuance: {
              title: 'Nuance and meaning',
              summary: 'To leave the ground or to begin something.',
              examples: ['The plane took off on time.'],
            },
            verbForms: null,
            tenseUsage: {
              title: 'Tense usage',
              summary: 'Often used in the past and present perfect.',
              examples: ['He took off his jacket.', 'They take off early.'],
            },
            prepositions: null,
            phrasalVerbs: {
              title: 'Phrasal verbs',
              summary: null,
              examples: null,
            },
            collocations: {
              title: 'Collocations',
              summary: 'Common with flight and travel language.',
              examples: ['take off quickly', 'take off in the morning'],
            },
          }),
        },
      }),
    };

    const result = await service.generateWordAnalysis('take off', 'en', 'vi', 'B1', 'phrasal verb');

    expect(result.phrasalVerbs).toEqual({
      title: 'Phrasal verbs',
      summary: null,
      examples: [],
    });
  });

  it('throws a ServiceUnavailableException when the AI response is malformed JSON', async () => {
    const config = { get: jest.fn((key: string) => (key === 'GEMINI_ENABLED' ? true : undefined)) } as any;
    const service = new AiService(config);

    (service as any).geminiJson = {
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () => 'not-json',
        },
      }),
    };

    await expect(service.generateWordAnalysis('hello', 'en', 'vi', 'A2', 'noun')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('personalized path prompt', () => {
  it('deals recycled words out over stages, two at most each', () => {
    expect(spreadOverStages(['a', 'b', 'c', 'd', 'e', 'f'], 4)).toEqual([['a', 'e'], ['b', 'f'], ['c'], ['d']]);
    expect(spreadOverStages(['a'], 5)).toEqual([['a']]);
  });

  it('adds nothing without personalization, and the stage plan with it', () => {
    expect(buildPersonalBlock()).toBe('');
    expect(buildPersonalBlock({ currentCefrLevel: 'A2', excludedTerms: [] })).toBe('');
    const block = buildPersonalBlock({
      currentCefrLevel: 'A2',
      excludedTerms: [],
      stageCount: [4, 5],
      reviewTerms: ['archive', 'postpone', 'organize'],
      interestTopics: ['cooking'],
      guidance: ['Start gently'],
    });
    expect(block).toContain('stage 1: ["archive"]; stage 2: ["postpone"]; stage 3: ["organize"]');
    expect(block).toContain('cooking');
    expect(block).toContain('- Start gently');
  });
});

describe('AiService.analyzeLearner', () => {
  it('accepts list items the model wraps in objects, and trims long lists', async () => {
    const config = { get: jest.fn((key: string) => (key === 'GEMINI_ENABLED' ? true : undefined)) } as any;
    const service = new AiService(config);
    (service as any).geminiJson = {
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () =>
            JSON.stringify({
              summary: 'Bạn học đều.',
              strengths: ['a', 'b', 'c', 'd'],
              focusAreas: [{ title: 'Động từ', detail: 'postpone, organize' }],
              nextSteps: [{ title: 'Ôn tập', detail: 'mỗi ngày' }],
              interestTopics: ['cooking'],
              pathGuidance: ['Give verbs context'],
            }),
        },
      }),
    };
    const result = await service.analyzeLearner({ signals: {}, plan: {}, targetLanguage: 'English', nativeLanguage: 'Vietnamese', features: [] });
    expect(result.strengths).toHaveLength(3);
    expect(result.nextSteps).toEqual(['Ôn tập: mỗi ngày']);
  });
});
