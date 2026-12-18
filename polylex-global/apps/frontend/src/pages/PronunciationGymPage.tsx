import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AppShell from '@/components/layout/AppShell';
import Button from '@/components/ui/Button';
import { speakText } from '@/utils/audio';
import { track } from '@/lib/analytics';
import {
  CONTRASTS,
  type Contrast,
  type GymStats,
  type Trial,
  accuracyOf,
  buildRound,
  gymAudioUrl,
  loadStats,
  recommendContrast,
  recordRound,
} from '@/utils/pronunciation-gym';

const VOICE_LANG = 'en-US';

// Recordings made with Gemini TTS ship with the app (public/audio/gym). One
// element per word, kept warm so a tap plays at once.
const players = new Map<string, HTMLAudioElement>();

function player(word: string): HTMLAudioElement {
  let audio = players.get(word);
  if (!audio) {
    audio = new Audio(gymAudioUrl(word));
    audio.preload = 'auto';
    players.set(word, audio);
  }
  return audio;
}

/** Start loading a round's words before they are needed. */
function preload(trials: readonly Trial[]) {
  for (const trial of trials) for (const word of trial.pair) player(word);
}

/** Device voice, only if a recording is missing or will not play. */
function speakWithDevice(word: string, slow: boolean) {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    speakText(word, VOICE_LANG, slow ? 0.7 : 0.9);
  }
}

// Called from tap handlers: iOS only lets audio start from a user gesture.
function say(word: string, slow = false) {
  for (const other of players.values()) if (!other.paused) other.pause();
  const audio = player(word);
  audio.playbackRate = slow ? 0.7 : 1;
  audio.currentTime = 0;
  audio.play().catch(() => speakWithDevice(word, slow));
}

function scoreColor(score: number | null): string {
  if (score === null) return 'var(--color-ink-3)';
  if (score >= 85) return 'var(--color-ok)';
  if (score >= 60) return 'var(--color-gold)';
  return 'var(--color-bad)';
}

export default function PronunciationGymPage() {
  const { t } = useTranslation();
  const [stats, setStats] = useState<GymStats>(() => loadStats());
  const [active, setActive] = useState<{ contrast: Contrast; trials: Trial[] } | null>(null);

  // Speak inside the tap handler: iOS only allows speech started by a user gesture.
  const start = (contrast: Contrast) => {
    const trials = buildRound(contrast);
    preload(trials);
    say(trials[0].pair[trials[0].answer]);
    setActive({ contrast, trials });
  };

  const recommended = useMemo(() => recommendContrast(stats), [stats]);

  if (active) {
    return (
      <AppShell title={t('gym.title')}>
        <Drill
          key={active.contrast.id}
          contrast={active.contrast}
          initialTrials={active.trials}
          onFinish={(correct, total) => {
            setStats((prev) => recordRound(prev, active.contrast.id, correct, total));
            track('pronunciation_gym_round', {
              contrast: active.contrast.id,
              score: Math.round((correct / total) * 100),
            });
          }}
          onExit={() => setActive(null)}
        />
      </AppShell>
    );
  }

  const recScore = accuracyOf(stats, recommended.id);

  return (
    <AppShell title={t('gym.title')}>
      <div className="space-y-5 px-4 pb-24 sm:px-6 lg:px-8">
        <p className="text-sm text-[var(--color-ink-2)]">{t('gym.intro')}</p>

        <section
          className="rounded-[var(--radius-card)] p-5 text-white shadow-coral"
          style={{ background: 'linear-gradient(135deg, var(--color-grape), var(--color-coral))' }}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
            {recScore === null ? t('gym.startHere') : t('gym.weakest')}
          </p>
          <p className="mt-1 font-display text-2xl font-extrabold">{recommended.sounds}</p>
          <p className="mt-1 text-sm text-white/85">
            {recommended.pairs
              .slice(0, 3)
              .map(([a, b]) => `${a} – ${b}`)
              .join(' · ')}
          </p>
          <Button className="mt-4" variant="secondary" fullWidth onClick={() => start(recommended)}>
            {t('gym.train')}
          </Button>
        </section>

        <section>
          <h3 className="mb-2 px-1 font-display font-bold text-[var(--color-ink)]">{t('gym.allSounds')}</h3>
          <ul className="space-y-2">
            {CONTRASTS.map((c) => {
              const score = accuracyOf(stats, c.id);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => start(c)}
                   
                    className="press flex w-full items-center gap-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-3.5 text-left shadow-soft disabled:opacity-60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-sm font-bold text-[var(--color-ink)]">{c.sounds}</p>
                      <p className="truncate text-xs text-[var(--color-ink-3)]">
                        {c.pairs
                          .slice(0, 2)
                          .map(([a, b]) => `${a} – ${b}`)
                          .join(' · ')}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold" style={{ color: scoreColor(score) }}>
                      {score === null ? t('gym.new') : `${score}%`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </AppShell>
  );
}

function Drill({
  contrast,
  initialTrials,
  onFinish,
  onExit,
}: {
  contrast: Contrast;
  initialTrials: Trial[];
  onFinish: (correct: number, total: number) => void;
  onExit: () => void;
}) {
  const { t } = useTranslation();
  const [trials, setTrials] = useState<Trial[]>(initialTrials);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<0 | 1 | null>(null);
  const [correct, setCorrect] = useState(0);
  const [done, setDone] = useState(false);

  const trial = trials[index];
  const target = trial?.pair[trial.answer];

  const play = (slow = false) => {
    if (target) say(target, slow);
  };

  const choose = (choice: 0 | 1) => {
    if (picked !== null) return;
    setPicked(choice);
    if (choice === trial.answer) setCorrect((c) => c + 1);
  };

  const next = () => {
    if (index + 1 >= trials.length) {
      setDone(true);
      onFinish(correct, trials.length);
      return;
    }
    const upcoming = trials[index + 1];
    say(upcoming.pair[upcoming.answer]);
    setPicked(null);
    setIndex(index + 1);
  };

  const restart = () => {
    const round = buildRound(contrast);
    preload(round);
    say(round[0].pair[round[0].answer]);
    setTrials(round);
    setIndex(0);
    setPicked(null);
    setCorrect(0);
    setDone(false);
  };

  if (done) {
    const score = Math.round((correct / trials.length) * 100);
    return (
      <div className="space-y-5 px-4 pb-24 sm:px-6 lg:px-8">
        <section className="rounded-[var(--radius-card)] bg-[var(--color-card)] p-5 text-center shadow-soft">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">{contrast.sounds}</p>
          <p className="mt-2 font-display text-5xl font-extrabold" style={{ color: scoreColor(score) }}>
            {score}%
          </p>
          <p className="mt-2 text-sm text-[var(--color-ink-2)]">
            {t(score >= 85 ? 'gym.resultGreat' : score >= 60 ? 'gym.resultOk' : 'gym.resultLow', {
              correct,
              total: trials.length,
            })}
          </p>
        </section>
        <section className="space-y-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
          <p className="text-sm font-semibold text-[var(--color-ink)]">{t('gym.howTo')}</p>
          <SoundGuide contrast={contrast} pair={contrast.pairs[0]} />
          <p className="pt-1 text-sm font-semibold text-[var(--color-ink)]">{t('gym.morePairs')}</p>
          <div className="flex flex-wrap gap-2">
            {contrast.pairs.slice(1).map(([a, b]) => (
              <span key={a} className="flex items-center gap-1 text-sm">
                <button type="button" className="press rounded-full bg-[var(--color-card-2)] px-3 py-1.5" onClick={() => say(a, true)}>
                  🔊 {a}
                </button>
                <button type="button" className="press rounded-full bg-[var(--color-card-2)] px-3 py-1.5" onClick={() => say(b, true)}>
                  🔊 {b}
                </button>
              </span>
            ))}
          </div>
        </section>
        <Button fullWidth size="lg" onClick={restart}>
          {t('gym.again')}
        </Button>
        <Button fullWidth variant="secondary" onClick={onExit}>
          {t('gym.otherSounds')}
        </Button>
      </div>
    );
  }

  const answeredRight = picked !== null && picked === trial.answer;

  return (
    <div className="space-y-5 px-4 pb-24 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between text-sm text-[var(--color-ink-3)]">
        <button type="button" onClick={onExit} className="press font-semibold">
          ← {t('gym.otherSounds')}
        </button>
        <span aria-live="polite">
          {index + 1}/{trials.length}
        </span>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-[var(--color-card-2)]">
        <div
          className="h-full rounded-full bg-[var(--color-coral)] transition-all"
          style={{ width: `${(index / trials.length) * 100}%` }}
        />
      </div>

      <section className="space-y-4 rounded-[var(--radius-card)] bg-[var(--color-card)] p-5 text-center shadow-soft">
        <p className="text-sm font-semibold text-[var(--color-ink-2)]">{t('gym.whichWord')}</p>
        <div className="flex justify-center gap-3">
          <button
            type="button"
            onClick={() => play()}
            aria-label={t('gym.replay')}
            className="press flex h-20 w-20 items-center justify-center rounded-full bg-[var(--color-coral)] text-3xl text-white shadow-coral"
          >
            🔊
          </button>
          <button
            type="button"
            onClick={() => play(true)}
            aria-label={t('gym.replaySlow')}
            className="press flex h-12 w-12 items-center justify-center self-end rounded-full bg-[var(--color-card-2)] text-xl"
          >
            🐢
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {trial.pair.map((word, i) => {
            const isAnswer = i === trial.answer;
            const state =
              picked === null ? 'idle' : isAnswer ? 'right' : picked === i ? 'wrong' : 'idle';
            return (
              <button
                key={word}
                type="button"
                onClick={() => choose(i as 0 | 1)}
                disabled={picked !== null}
                className="press rounded-2xl border-2 px-3 py-4 font-display text-xl font-bold text-[var(--color-ink)]"
                style={{
                  borderColor:
                    state === 'right' ? 'var(--color-ok)' : state === 'wrong' ? 'var(--color-bad)' : 'var(--color-line)',
                  background:
                    state === 'right' ? 'var(--color-ok-soft)' : state === 'wrong' ? 'var(--color-bad-soft)' : 'transparent',
                }}
              >
                {word}
              </button>
            );
          })}
        </div>
      </section>

      {picked !== null && (
        <section className="space-y-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft" aria-live="polite">
          <p className="font-display font-bold" style={{ color: answeredRight ? 'var(--color-ok)' : 'var(--color-bad)' }}>
            {answeredRight ? t('gym.right') : t('gym.wrong', { word: target })}
          </p>
          {!answeredRight && <SoundGuide contrast={contrast} pair={trial.pair} />}
          <Button fullWidth onClick={next}>
            {index + 1 >= trials.length ? t('gym.finish') : t('gym.next')}
          </Button>
        </section>
      )}
    </div>
  );
}

/**
 * One row per word: a button to hear it slowly and, beside it, how its sound
 * is made in plain words. Ends with a tip for telling the two apart by ear.
 */
function SoundGuide({ contrast, pair }: { contrast: Contrast; pair: readonly [string, string] }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {pair.map((word, i) => (
        <div key={word} className="flex items-start gap-3 rounded-2xl bg-[var(--color-card-2)] p-3">
          <button
            type="button"
            className="press shrink-0 rounded-full bg-[var(--color-card)] px-3 py-1.5 text-sm font-semibold text-[var(--color-ink)] shadow-soft"
            onClick={() => say(word, true)}
            aria-label={t('gym.hearSlow', { word })}
          >
            🔊 {word}
          </button>
          <p className="pt-1 text-sm leading-relaxed text-[var(--color-ink-2)]">
            {t(`gym.explain.${contrast.id}.${i === 0 ? 'a' : 'b'}`)}
          </p>
        </div>
      ))}
      <p className="rounded-2xl bg-[var(--color-warn-soft)] px-3 py-2.5 text-sm leading-relaxed text-[var(--color-ink)]">
        👂 {t(`gym.explain.${contrast.id}.trick`)}
      </p>
    </div>
  );
}
