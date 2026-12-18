import { computeSignals, planPath, ReviewRow, SignalsInput, WordRow } from './learner-signals';

const NOW = new Date('2026-12-18T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);

function word(id: string, overrides: Partial<WordRow> = {}): WordRow {
  return {
    vocabularyBaseId: id,
    term: id,
    translation: `vi-${id}`,
    cefrLevel: 'A2',
    partOfSpeech: 'noun',
    sourceType: 'path',
    memoryStrength: 0.6,
    reviewCount: 3,
    isLeech: false,
    isLearned: false,
    addedAt: daysAgo(20),
    ...overrides,
  };
}

/** `count` reviews spread over `days` days, remembered with probability `accuracy` (deterministic). */
function reviews(ids: string[], count: number, accuracy: number, mode = 'flashcard', days = 20): ReviewRow[] {
  return Array.from({ length: count }, (_, i) => ({
    vocabularyBaseId: ids[i % ids.length],
    reviewMode: mode,
    recallQuality: i < Math.round(count * accuracy) ? 4 : 1,
    responseTimeMs: 3000,
    reviewedAt: daysAgo((i % days) + 0.5),
  }));
}

function input(overrides: Partial<SignalsInput> = {}): SignalsInput {
  return {
    now: NOW,
    signedUpAt: daysAgo(60),
    currentCefrLevel: 'A2',
    currentStreak: 3,
    reviews: [],
    words: [],
    paths: [],
    ...overrides,
  };
}

describe('computeSignals', () => {
  it('reports no data for a brand-new learner', () => {
    const s = computeSignals(input());
    expect(s.dataLevel).toBe('none');
    expect(s.retention.overall).toBeNull();
    expect(planPath(s, 'B1', 'A2').reasons).toEqual([{ code: 'new_learner' }]);
  });

  it('measures accuracy overall, by mode and by level, ignoring thin groups', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const s = computeSignals(
      input({
        words: ids.map((id) => word(id)),
        reviews: [...reviews(ids, 100, 0.9), ...reviews(ids, 40, 0.5, 'listening'), ...reviews(ids, 5, 0, 'type_answer')],
      }),
    );
    expect(s.dataLevel).toBe('some');
    expect(s.retention.byMode.flashcard.accuracy).toBe(0.9);
    expect(s.retention.byMode.listening.accuracy).toBe(0.5);
    expect(s.retention.byMode.type_answer).toBeUndefined(); // only 5 answers
    expect(s.retention.byCefr.A2.answers).toBe(145);
    expect(s.activity.activeDaysLast30).toBe(20);
  });

  it('lists leeches and the least remembered words as weak, and own words as interests', () => {
    const s = computeSignals(
      input({
        words: [
          word('strong', { memoryStrength: 0.9 }),
          word('shaky', { memoryStrength: 0.2 }),
          word('leech', { isLeech: true, memoryStrength: 0.4 }),
          word('learned', { memoryStrength: 0.1, isLearned: true }),
          word('recipe', { sourceType: 'quicknote', addedAt: daysAgo(1) }),
        ],
      }),
    );
    expect(s.weakWords.map((w) => w.term)).toEqual(['leech', 'shaky']);
    expect(s.recentOwnWords).toEqual(['recipe']);
  });

  it('measures how long stages take', () => {
    const s = computeSignals(
      input({
        paths: [
          {
            goal: 'Travel',
            title: 'Travel',
            targetCefrLevel: 'B1',
            startedAt: daysAgo(40),
            completedAt: null,
            stages: [
              { unlockedAt: daysAgo(40), completedAt: daysAgo(30), isCompleted: true },
              { unlockedAt: daysAgo(30), completedAt: daysAgo(22), isCompleted: true },
              { unlockedAt: daysAgo(22), completedAt: null, isCompleted: false },
            ],
          },
        ],
      }),
    );
    expect(s.paths[0]).toMatchObject({ stagesCompleted: 2, stagesTotal: 3, medianDaysPerStage: 9, completed: false });
  });
});

describe('planPath', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `w${i}`);

  it('steps the level up and grows stages for a strong, regular learner', () => {
    const s = computeSignals(input({ words: ids.map((id) => word(id)), reviews: reviews(ids, 200, 0.92, 'flashcard', 15) }));
    const plan = planPath(s, 'B2', 'A2');
    expect(plan.minCefrLevel).toBe('B1');
    expect(plan.wordsPerStage).toEqual([12, 15]);
    expect(plan.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(['level_up', 'bigger_stages']));
  });

  it('never steps above the target level', () => {
    const s = computeSignals(input({ words: ids.map((id) => word(id, { cefrLevel: 'B1' })), reviews: reviews(ids, 200, 0.95) }));
    expect(planPath(s, 'B1', 'B1').minCefrLevel).toBe('B1');
  });

  it('eases off for a struggling learner and recycles their weak words', () => {
    const words = ids.map((id, i) => word(id, { memoryStrength: 0.2, isLeech: i < 3 }));
    const s = computeSignals(input({ words, reviews: reviews(ids, 120, 0.45) }));
    const plan = planPath(s, 'B1', 'A2');
    expect(plan.minCefrLevel).toBe('A1');
    expect(plan.wordsPerStage).toEqual([6, 8]);
    expect(plan.reviewTerms).toHaveLength(8);
    expect(plan.reviewTerms.slice(0, 3)).toEqual(['w0', 'w1', 'w2']); // leeches first
    expect(plan.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(['level_down', 'smaller_stages', 'recycle_weak_words']),
    );
  });

  it('shortens the path for a learner who left the last one half done', () => {
    const s = computeSignals(
      input({
        reviews: reviews(ids, 30, 0.7),
        words: ids.map((id) => word(id)),
        paths: [
          {
            goal: 'Work',
            title: 'Work',
            targetCefrLevel: 'B1',
            startedAt: daysAgo(45),
            completedAt: null,
            stages: [
              { unlockedAt: daysAgo(45), completedAt: daysAgo(44), isCompleted: true },
              ...Array.from({ length: 5 }, () => ({ unlockedAt: null, completedAt: null, isCompleted: false })),
            ],
          },
        ],
      }),
    );
    const plan = planPath(s, 'B1', 'A2');
    expect(plan.stageCount).toEqual([4, 5]);
    expect(plan.reasons.map((r) => r.code)).toContain('fewer_stages');
  });

  it('flags listening that lags behind the rest', () => {
    const s = computeSignals(
      input({ words: ids.map((id) => word(id)), reviews: [...reviews(ids, 80, 0.85), ...reviews(ids, 30, 0.5, 'listening')] }),
    );
    expect(planPath(s, 'B1', 'A2').reasons).toContainEqual({ code: 'weak_listening', params: { accuracy: 50 } });
  });
});

describe('recent results and review backlog', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const older = (rows: ReviewRow[], offsetDays: number) =>
    rows.map((r) => ({ ...r, reviewedAt: new Date(r.reviewedAt.getTime() - offsetDays * 24 * 60 * 60 * 1000) }));

  it('judges a learner who improved on the last three weeks, and says so', () => {
    const s = computeSignals(
      input({
        words: ids.map((id) => word(id)),
        reviews: [...reviews(ids, 140, 0.9, 'flashcard', 20), ...older(reviews(ids, 120, 0.4, 'flashcard', 20), 25)],
      }),
    );
    expect(s.retention.windowDays).toBe(21);
    expect(s.retention.overall?.accuracy).toBeCloseTo(0.9, 1);
    expect(s.retention.earlier?.accuracy).toBeCloseTo(0.4, 1);
    const plan = planPath(s, 'B1', 'A2');
    expect(plan.reasons[0]).toEqual({ code: 'recent_progress', params: { before: 40, now: 90, days: 21 } });
    expect(plan.reasons.map((r) => r.code)).not.toContain('level_down');
  });

  it('falls back to 90 days when the recent weeks are thin', () => {
    const s = computeSignals(input({ words: ids.map((id) => word(id)), reviews: older(reviews(ids, 80, 0.7), 30) }));
    expect(s.retention.windowDays).toBe(90);
    expect(s.retention.earlier).toBeNull();
  });

  it('keeps stages small and recycles less when reviews pile up', () => {
    const weak = ids.map((id) => word(id, { isLeech: true, memoryStrength: 0.1 }));
    const base = { words: weak, reviews: reviews(ids, 100, 0.75, 'flashcard', 20) };
    const backlog = planPath(computeSignals(input({ ...base, dueNow: 160 })), 'B1', 'A2');
    expect(backlog.wordsPerStage).toEqual([6, 8]);
    expect(backlog.stageCount).toEqual([4, 5]);
    expect(backlog.reviewTerms.length).toBeLessThanOrEqual(4);
    expect(backlog.reasons).toContainEqual({ code: 'review_backlog', params: { count: 160 } });

    // The same pile is fine for someone who reviews a lot every day.
    const busy = computeSignals(input({ ...base, reviews: reviews(ids, 1200, 0.75, 'flashcard', 20), dueNow: 160 }));
    expect(planPath(busy, 'B1', 'A2').reasons.map((r) => r.code)).not.toContain('review_backlog');
  });
});
