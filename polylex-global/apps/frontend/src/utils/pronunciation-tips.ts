import type { PronunciationAssessment } from '@polylex/shared-types';

/**
 * Sounds Vietnamese speakers most often get wrong in English, mapped to a
 * translation key under `pronunciation.tips.*`. Keys are ASCII because IPA
 * symbols are awkward as i18n keys.
 */
const PHONEME_TIPS: Record<string, string> = {
  'θ': 'thVoiceless',
  'ð': 'thVoiced',
  'ʃ': 'sh',
  'ʒ': 'zh',
  'tʃ': 'ch',
  'dʒ': 'j',
  'z': 'z',
  'v': 'v',
  'r': 'r',
  'ɹ': 'r',
  'l': 'l',
  'æ': 'ae',
  'ɪ': 'shortI',
  'iː': 'longI',
  'i': 'longI',
  'ʊ': 'shortU',
  'ɜː': 'er',
  'ɝ': 'er',
  'ɚ': 'er',
};

/** Consonants that Vietnamese speakers tend to drop at the end of a word. */
const FINAL_CONSONANTS = new Set(['t', 'd', 'k', 'g', 'p', 'b', 's', 'z', 'v', 'f', 'l', 'tʃ', 'dʒ', 'ʃ', 'θ', 'ð']);

export const WEAK_PHONEME_THRESHOLD = 60;

export interface PronunciationTip {
  /** Translation key under pronunciation.tips */
  key: string;
  phoneme: string;
  word: string;
}

/**
 * Picks up to `max` distinct tips for the weakest sounds, worst first.
 * A weak last sound of a word becomes the "final consonant" tip.
 */
export function pickTips(assessment: PronunciationAssessment, max = 2): PronunciationTip[] {
  const candidates: (PronunciationTip & { accuracy: number })[] = [];

  for (const word of assessment.words) {
    if (word.errorType === 'Omission') continue;
    word.phonemes.forEach((p, index) => {
      if (p.accuracy >= WEAK_PHONEME_THRESHOLD) return;
      const isLast = index === word.phonemes.length - 1 && word.phonemes.length > 1;
      const key = isLast && FINAL_CONSONANTS.has(p.phoneme) ? 'finalConsonant' : PHONEME_TIPS[p.phoneme];
      if (key) candidates.push({ key, phoneme: p.phoneme, word: word.word, accuracy: p.accuracy });
    });
  }

  candidates.sort((a, b) => a.accuracy - b.accuracy);
  const seen = new Set<string>();
  const tips: PronunciationTip[] = [];
  for (const c of candidates) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    tips.push({ key: c.key, phoneme: c.phoneme, word: c.word });
    if (tips.length >= max) break;
  }
  return tips;
}

export function scoreTone(score: number): 'ok' | 'warn' | 'bad' {
  if (score >= 80) return 'ok';
  if (score >= WEAK_PHONEME_THRESHOLD) return 'warn';
  return 'bad';
}
