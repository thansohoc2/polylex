import { useTranslation } from 'react-i18next';
import type { PlanReason, ReasonCode } from '@/api/personalization';

const ICONS: Record<ReasonCode, string> = {
  new_learner: '🌱',
  level_up: '📈',
  level_steady: '🎯',
  level_down: '🪜',
  smaller_stages: '🧩',
  bigger_stages: '🚀',
  fewer_stages: '⏱️',
  recycle_weak_words: '🔁',
  own_interests: '💡',
  weak_listening: '👂',
  weak_spelling: '✍️',
  weak_part_of_speech: '🔤',
  returning_after_break: '👋',
  recent_progress: '🌟',
  review_backlog: '📥',
};

/** The reasons a path was fitted to the learner, one line each. */
export default function PlanReasons({ reasons, reviewTerms = [] }: { reasons: PlanReason[]; reviewTerms?: string[] }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-2">
      {reasons.map((reason) => {
        const params = { ...reason.params };
        if (typeof params.pos === 'string') params.pos = t(`personalize.pos.${params.pos}`, { defaultValue: params.pos });
        return (
          <li key={reason.code} className="flex gap-2 text-sm leading-relaxed text-[var(--color-ink-2)]">
            <span aria-hidden="true">{ICONS[reason.code] ?? '✨'}</span>
            <span>
              {t(`personalize.reasons.${reason.code}`, params)}
              {reason.code === 'recycle_weak_words' && reviewTerms.length > 0 && (
                <span className="mt-1 block text-xs text-[var(--color-ink-3)]">{reviewTerms.join(' · ')}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
