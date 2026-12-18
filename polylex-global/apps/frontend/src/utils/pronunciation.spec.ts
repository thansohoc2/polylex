import { describe, expect, it } from 'vitest';
import type { PronunciationAssessment } from '@polylex/shared-types';
import { encodeWav } from './wav';
import { pickTips, scoreTone } from './pronunciation-tips';

describe('encodeWav', () => {
  it('writes a valid 16-bit mono PCM header and clamps samples', () => {
    const buffer = encodeWav(new Float32Array([0, 1, -1, 2]), 16_000);
    const view = new DataView(buffer);
    const text = (offset: number) =>
      String.fromCharCode(...new Uint8Array(buffer.slice(offset, offset + 4)));

    expect(buffer.byteLength).toBe(44 + 4 * 2);
    expect(text(0)).toBe('RIFF');
    expect(text(8)).toBe('WAVE');
    expect(text(36)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
    expect(view.getInt16(50, true)).toBe(0x7fff); // 2 clamped to 1
  });
});

function assessment(words: PronunciationAssessment['words']): PronunciationAssessment {
  return { provider: 'azure', pronunciation: 70, accuracy: 70, fluency: 90, completeness: 100, prosody: null, words };
}

describe('pickTips', () => {
  it('targets the weakest Vietnamese-typical sounds first', () => {
    const tips = pickTips(
      assessment([
        {
          word: 'think',
          accuracy: 50,
          errorType: 'Mispronunciation',
          phonemes: [
            { phoneme: 'θ', accuracy: 10 },
            { phoneme: 'ɪ', accuracy: 95 },
            { phoneme: 'ŋ', accuracy: 90 },
            { phoneme: 'k', accuracy: 40 },
          ],
        },
      ]),
    );
    expect(tips.map((t) => t.key)).toEqual(['thVoiceless', 'finalConsonant']);
    expect(tips[0]).toMatchObject({ phoneme: 'θ', word: 'think' });
  });

  it('returns nothing when every sound is good', () => {
    expect(
      pickTips(
        assessment([{ word: 'cat', accuracy: 95, errorType: 'None', phonemes: [{ phoneme: 'k', accuracy: 95 }] }]),
      ),
    ).toEqual([]);
  });

  it('deduplicates tips and respects the maximum', () => {
    const words = ['this', 'that', 'those'].map((word) => ({
      word,
      accuracy: 40,
      errorType: 'Mispronunciation' as const,
      phonemes: [
        { phoneme: 'ð', accuracy: 20 },
        { phoneme: 'ɪ', accuracy: 30 },
        { phoneme: 's', accuracy: 30 },
      ],
    }));
    const tips = pickTips(assessment(words), 2);
    expect(tips).toHaveLength(2);
    expect(new Set(tips.map((t) => t.key)).size).toBe(2);
    expect(tips[0].key).toBe('thVoiced');
  });
});

describe('scoreTone', () => {
  it('buckets scores', () => {
    expect(scoreTone(85)).toBe('ok');
    expect(scoreTone(65)).toBe('warn');
    expect(scoreTone(30)).toBe('bad');
  });
});
