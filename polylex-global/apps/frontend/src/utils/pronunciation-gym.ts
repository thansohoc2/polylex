/**
 * Pronunciation gym: minimal-pair listening drills for the English sound
 * contrasts Vietnamese speakers most often merge. Learners hear one word of a
 * pair and pick which one it was; hearing the difference comes before saying it.
 */

export interface Contrast {
  id: string;
  /** IPA shown to the learner, e.g. "/ɪ/ – /iː/". */
  sounds: string;
  /**
   * Pairs keep the same order: the first word always has the first sound.
   * gym.explain.<id>.a / .b describe each side in plain words, .trick how to hear it.
   */
  pairs: readonly (readonly [string, string])[];
}

export const CONTRASTS: readonly Contrast[] = [
  {
    id: 'i-ee',
    sounds: '/ɪ/ – /iː/',
    pairs: [['ship', 'sheep'], ['bit', 'beat'], ['live', 'leave'], ['fill', 'feel'], ['sit', 'seat'], ['chip', 'cheap']],
  },
  {
    id: 'th-s',
    sounds: '/θ/ – /s/ /t/',
    pairs: [['think', 'sink'], ['thick', 'sick'], ['thank', 'tank'], ['three', 'tree'], ['path', 'pass'], ['mouth', 'mouse']],
  },
  {
    id: 'dh-d',
    sounds: '/ð/ – /d/',
    pairs: [['they', 'day'], ['then', 'den'], ['those', 'doze'], ['breathe', 'breed'], ['though', 'dough']],
  },
  {
    id: 's-sh',
    sounds: '/s/ – /ʃ/',
    pairs: [['see', 'she'], ['sip', 'ship'], ['sell', 'shell'], ['save', 'shave'], ['seat', 'sheet'], ['mass', 'mash']],
  },
  {
    id: 'l-r',
    sounds: '/l/ – /r/',
    pairs: [['light', 'right'], ['lead', 'read'], ['long', 'wrong'], ['collect', 'correct'], ['glass', 'grass'], ['fly', 'fry']],
  },
  {
    id: 'finals',
    sounds: '-p -t -k -d -z',
    pairs: [['cap', 'cab'], ['bet', 'bed'], ['back', 'bag'], ['rice', 'rise'], ['cart', 'card'], ['bat', 'bad']],
  },
  {
    id: 'ae-e',
    sounds: '/æ/ – /e/',
    pairs: [['bad', 'bed'], ['man', 'men'], ['sat', 'set'], ['bag', 'beg'], ['pan', 'pen'], ['had', 'head']],
  },
  {
    id: 'v-b',
    sounds: '/v/ – /b/ /w/',
    pairs: [['very', 'berry'], ['vote', 'boat'], ['van', 'ban'], ['vest', 'best'], ['vine', 'wine']],
  },
  {
    id: 'z-s',
    sounds: '/z/ – /s/',
    pairs: [['zoo', 'sue'], ['zip', 'sip'], ['prize', 'price'], ['eyes', 'ice'], ['buzz', 'bus']],
  },
  {
    id: 'ch-sh',
    sounds: '/tʃ/ – /ʃ/',
    pairs: [['chair', 'share'], ['cheap', 'sheep'], ['watch', 'wash'], ['catch', 'cash'], ['chop', 'shop']],
  },
  {
    id: 'u-oo',
    sounds: '/ʊ/ – /uː/',
    pairs: [['full', 'fool'], ['pull', 'pool'], ['look', 'Luke'], ['soot', 'suit']],
  },
];

/** Every word used in the drills, each once. */
export function gymWords(contrasts: readonly Contrast[] = CONTRASTS): string[] {
  return [...new Set(contrasts.flatMap((c) => c.pairs.flat()))];
}

/** File name of a word's recording under public/audio/gym/. */
export function gymAudioFile(word: string): string {
  return `${word.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mp3`;
}

/** URL of a word's recording, made with Gemini TTS by scripts/generate-gym-audio.ts. */
export function gymAudioUrl(word: string): string {
  return `${import.meta.env.BASE_URL ?? '/'}audio/gym/${gymAudioFile(word)}`;
}

export interface Trial {
  pair: readonly [string, string];
  /** Index (0/1) of the word that is spoken. */
  answer: 0 | 1;
}

export const ROUND_LENGTH = 10;

/** Builds a round that cycles through every pair before repeating one. */
export function buildRound(contrast: Contrast, length = ROUND_LENGTH, random: () => number = Math.random): Trial[] {
  const trials: Trial[] = [];
  let bag: (readonly [string, string])[] = [];
  while (trials.length < length) {
    if (bag.length === 0) bag = shuffle([...contrast.pairs], random);
    const pair = bag.pop()!;
    trials.push({ pair, answer: random() < 0.5 ? 0 : 1 });
  }
  return trials;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export interface ContrastStats {
  correct: number;
  total: number;
  /** Score of the latest round, 0-100. */
  last: number;
  updatedAt: string;
}

export type GymStats = Record<string, ContrastStats>;

const STORAGE_KEY = 'polylex-pronunciation-gym-v1';

export function loadStats(): GymStats {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as GymStats) : {};
  } catch {
    return {};
  }
}

export function recordRound(stats: GymStats, contrastId: string, correct: number, total: number, now = new Date()): GymStats {
  const prev = stats[contrastId];
  const next: GymStats = {
    ...stats,
    [contrastId]: {
      correct: (prev?.correct ?? 0) + correct,
      total: (prev?.total ?? 0) + total,
      last: total > 0 ? Math.round((correct / total) * 100) : 0,
      updatedAt: now.toISOString(),
    },
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: keep in memory */
  }
  return next;
}

/** Accuracy 0-100 from the latest round, or null if never practised. */
export function accuracyOf(stats: GymStats, contrastId: string): number | null {
  const s = stats[contrastId];
  return s && s.total > 0 ? s.last : null;
}

/**
 * What to practise next: an untried contrast first (in curriculum order),
 * then the one with the lowest latest score.
 */
export function recommendContrast(stats: GymStats, contrasts: readonly Contrast[] = CONTRASTS): Contrast {
  const untried = contrasts.find((c) => accuracyOf(stats, c.id) === null);
  if (untried) return untried;
  return [...contrasts].sort((a, b) => (accuracyOf(stats, a.id) ?? 0) - (accuracyOf(stats, b.id) ?? 0))[0];
}
