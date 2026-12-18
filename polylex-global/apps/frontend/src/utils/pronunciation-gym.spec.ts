import { existsSync } from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONTRASTS,
  accuracyOf,
  buildRound,
  gymAudioFile,
  gymWords,
  loadStats,
  recommendContrast,
  recordRound,
} from './pronunciation-gym';

describe('pronunciation gym', () => {
  beforeEach(() => localStorage.clear());

  it('has distinct words in every pair and unique ids', () => {
    expect(new Set(CONTRASTS.map((c) => c.id)).size).toBe(CONTRASTS.length);
    for (const c of CONTRASTS) {
      expect(c.pairs.length).toBeGreaterThanOrEqual(4);
      for (const [a, b] of c.pairs) expect(a.toLowerCase()).not.toBe(b.toLowerCase());
    }
  });

  it('builds a round that uses every pair before repeating', () => {
    const contrast = CONTRASTS[0];
    const round = buildRound(contrast, 10);
    expect(round).toHaveLength(10);
    const firstCycle = round.slice(0, contrast.pairs.length).map((t) => t.pair[0]);
    expect(new Set(firstCycle).size).toBe(contrast.pairs.length);
    expect(round.every((t) => t.answer === 0 || t.answer === 1)).toBe(true);
  });

  it('recommends untried sounds in order, then the weakest', () => {
    expect(recommendContrast({}).id).toBe(CONTRASTS[0].id);
    let stats = {};
    for (const c of CONTRASTS) stats = recordRound(stats, c.id, 9, 10);
    stats = recordRound(stats, 'l-r', 4, 10);
    expect(recommendContrast(stats).id).toBe('l-r');
  });

  it('persists latest score and running totals', () => {
    recordRound({}, 'i-ee', 6, 10);
    const stats = recordRound(loadStats(), 'i-ee', 10, 10);
    expect(accuracyOf(stats, 'i-ee')).toBe(100);
    expect(loadStats()['i-ee']).toMatchObject({ correct: 16, total: 20 });
    expect(accuracyOf(stats, 'th-s')).toBeNull();
  });

  it('has a Gemini recording for every word (npm run generate:gym-audio)', () => {
    const dir = path.resolve(__dirname, '../../public/audio/gym');
    const missing = gymWords().filter((w) => !existsSync(path.join(dir, gymAudioFile(w))));
    expect(missing).toEqual([]);
  });
});
