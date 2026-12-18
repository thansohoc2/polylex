import { useTranslation } from 'react-i18next';
import type { PronunciationAssessment } from '@polylex/shared-types';
import { pickTips, scoreTone } from '@/utils/pronunciation-tips';

const TONE_COLOR = {
  ok: 'var(--color-ok)',
  warn: 'var(--color-warn)',
  bad: 'var(--color-bad)',
} as const;

interface Props {
  assessment: PronunciationAssessment;
}

/**
 * Sound-by-sound feedback: every word, every phoneme coloured by accuracy,
 * plus targeted tips for the weakest sounds.
 */
export default function PronunciationBreakdown({ assessment }: Props) {
  const { t } = useTranslation();
  const tips = pickTips(assessment);

  const metrics = [
    { key: 'accuracy', value: assessment.accuracy },
    { key: 'fluency', value: assessment.fluency },
    { key: 'completeness', value: assessment.completeness },
    ...(assessment.prosody !== null ? [{ key: 'prosody', value: assessment.prosody }] : []),
  ];

  return (
    <div className="mt-4 w-full space-y-3" data-testid="pronunciation-breakdown">
      <div className="flex flex-wrap justify-center gap-2">
        {assessment.words.map((word, wi) => {
          const tone = word.errorType === 'Omission' ? 'bad' : scoreTone(word.accuracy);
          return (
            <div
              key={`${word.word}-${wi}`}
              className="rounded-xl border px-2.5 py-1.5 text-center"
              style={{ borderColor: TONE_COLOR[tone] }}
            >
              <p className="text-sm font-semibold" style={{ color: TONE_COLOR[tone] }}>
                {word.word}
                {word.errorType === 'Omission' && (
                  <span className="ml-1 text-[10px] font-normal">({t('pronunciation.missed')})</span>
                )}
              </p>
              {word.phonemes.length > 0 && (
                <p className="mt-0.5 flex justify-center gap-0.5 font-mono text-xs" aria-label={t('pronunciation.soundsOf', { word: word.word })}>
                  {word.phonemes.map((p, pi) => (
                    <span
                      key={pi}
                      title={`/${p.phoneme}/ ${p.accuracy}%`}
                      className="rounded px-0.5"
                      style={{ color: TONE_COLOR[scoreTone(p.accuracy)] }}
                    >
                      {p.phoneme}
                    </span>
                  ))}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-center gap-3 text-[11px] text-[var(--color-ink-3)]">
        {metrics.map((m) => (
          <span key={m.key}>
            {t(`pronunciation.metrics.${m.key}`)} <b className="text-[var(--color-ink-2)]">{m.value}</b>
          </span>
        ))}
      </div>

      {tips.length > 0 && (
        <ul className="space-y-2">
          {tips.map((tip) => (
            <li
              key={tip.key}
              className="rounded-xl bg-[var(--color-card-2)] p-3 text-left text-xs text-[var(--color-ink-2)]"
            >
              <span className="font-semibold text-[var(--color-ink)]">
                /{tip.phoneme}/ · {tip.word}
              </span>
              <br />
              {t(`pronunciation.tips.${tip.key}`)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
