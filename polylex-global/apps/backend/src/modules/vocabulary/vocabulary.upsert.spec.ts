import { VocabularyService } from './vocabulary.service';

describe('VocabularyService.upsertBulk', () => {
  function setup(existing: Record<string, unknown> | null) {
    const prisma = {
      language: { findUniqueOrThrow: jest.fn().mockResolvedValue({ code: 'en' }) },
      vocabularyBase: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ id: 'v1', term: 'reply' }),
        create: jest.fn().mockResolvedValue({ id: 'v2', term: 'reply' }),
      },
      vocabularyTranslation: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const service = new (VocabularyService as any)(prisma, { isEnabled: false }, {}, { add: jest.fn() });
    return { service: service as VocabularyService, prisma };
  }
  const item = {
    term: 'reply',
    phonetic: '/rɪˈplaɪ/',
    cefrLevel: 'B1',
    partOfSpeech: 'verb',
    exampleSentence: 'Please reply to the cooking club email.',
    translation: 'trả lời',
  };

  it('never overwrites what a shared word already has', async () => {
    const { service, prisma } = setup({
      id: 'v1',
      term: 'reply',
      audioUrl: 'x',
      phonetic: '/rɪˈplaɪ/',
      phoneticRomaji: null,
      cefrLevel: 'A2',
      partOfSpeech: 'verb',
      exampleSentence: 'Please reply to my email.',
    });
    await service.upsertBulk([item], 'en-id', 'vi-id');
    expect(prisma.vocabularyBase.update).not.toHaveBeenCalled();
    expect(prisma.vocabularyTranslation.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: {} }));
  });

  it('fills in only the missing fields', async () => {
    const { service, prisma } = setup({
      id: 'v1',
      term: 'reply',
      audioUrl: null,
      phonetic: null,
      phoneticRomaji: null,
      cefrLevel: 'A2',
      partOfSpeech: null,
      exampleSentence: null,
    });
    await service.upsertBulk([item], 'en-id', 'vi-id');
    expect(prisma.vocabularyBase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { phonetic: item.phonetic, partOfSpeech: 'verb', exampleSentence: item.exampleSentence },
      }),
    );
  });
});
