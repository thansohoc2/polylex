import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { AsyncState } from '@polylex/shared-ui';
import AppShell from '@/components/layout/AppShell';
import Button from '@/components/ui/Button';
import SkeletonCard from '@/components/ui/SkeletonCard';
import PlanReasons from '@/components/personalization/PlanReasons';
import { personalizationApi } from '@/api/client';
import type { LearnerInsight, PronunciationStat } from '@/api/personalization';
import { loadStats } from '@/utils/pronunciation-gym';
import { track } from '@/lib/analytics';

/** Exercise types in the order learners meet them. */
const MODES = ['flashcard', 'reverse', 'type_answer', 'context', 'listening', 'shadowing'];

function gymResults(): PronunciationStat[] {
  return Object.entries(loadStats()).map(([contrast, s]) => ({ contrast, score: s.last, answers: s.total }));
}

function tone(accuracy: number): string {
  if (accuracy >= 0.8) return 'var(--color-ok)';
  if (accuracy >= 0.6) return 'var(--color-gold)';
  return 'var(--color-bad)';
}

export default function LearningProfilePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [data, setData] = useState<LearnerInsight | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    setState('loading');
    personalizationApi
      .getInsight()
      .then((d) => {
        setData(d);
        setState('ready');
      })
      .catch(() => setState('failed'));
  }, []);

  useEffect(load, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await personalizationApi.refresh({ languageCode: data?.languageCode, pronunciation: gymResults() });
      setData(fresh);
      track('learning_profile_refreshed', { dataLevel: fresh?.signals.dataLevel ?? 'none' });
    } catch {
      toast.error(t('personalize.refreshFailed'));
    } finally {
      setRefreshing(false);
    }
  };

  if (state === 'loading') {
    return (
      <AppShell title={t('personalize.title')}>
        <div className="space-y-4 px-4 sm:px-6 lg:px-8">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </AppShell>
    );
  }

  if (state === 'failed') {
    return (
      <AppShell title={t('personalize.title')}>
        <div className="px-4 sm:px-6 lg:px-8">
          <AsyncState status="error" errorMessage={t('personalize.loadFailed')} retryLabel={t('review.tryAgain')} onRetry={load} />
        </div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell title={t('personalize.title')}>
        <div className="flex flex-col items-center px-6 py-16 text-center">
          <span className="mb-4 text-5xl">🧭</span>
          <p className="mb-6 max-w-sm text-sm text-[var(--color-ink-2)]">{t('personalize.noPath')}</p>
          <Button onClick={() => navigate('/roadmap')}>{t('roadmap.createFirst')}</Button>
        </div>
      </AppShell>
    );
  }

  const { signals, insight, plan } = data;
  const overall = signals.retention.overall;
  const modes = MODES.filter((m) => signals.retention.byMode[m]);
  const updated = new Date(data.generatedAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <AppShell title={t('personalize.title')}>
      <div className="space-y-4 px-4 pb-24 sm:px-6 lg:px-8">
        <section
          className="rounded-[var(--radius-card)] p-5 text-white shadow-coral"
          style={{ background: 'linear-gradient(135deg, var(--color-grape), var(--color-coral))' }}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
            {t('personalize.aiSays', { language: data.languageName })}
          </p>
          <p className="mt-2 text-[15px] leading-relaxed">
            {insight?.summary ??
              t(signals.dataLevel === 'none' ? 'personalize.notEnoughData' : data.aiAvailable ? 'personalize.aiPending' : 'personalize.aiOff')}
          </p>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-xs text-white/75">{t('personalize.updated', { time: updated })}</span>
            <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => void refresh()} disabled={refreshing}>
              {refreshing ? t('personalize.refreshing') : t('personalize.refresh')}
            </Button>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label={t('personalize.stats.accuracyDays', { days: signals.retention.windowDays ?? 90 })}
            value={overall ? `${Math.round(overall.accuracy * 100)}%` : '–'}
          />
          <Stat label={t('personalize.stats.activeDays')} value={`${signals.activity.activeDaysLast30}/30`} />
          <Stat label={t('personalize.stats.due')} value={String(signals.vocabulary.dueNow ?? 0)} />
          <Stat label={t('personalize.stats.words')} value={String(signals.vocabulary.total)} />
        </section>

        {insight && insight.strengths.length > 0 && (
          <Card title={t('personalize.strengths')}>
            <ul className="space-y-2">
              {insight.strengths.map((s) => (
                <li key={s} className="flex gap-2 text-sm leading-relaxed text-[var(--color-ink-2)]">
                  <span aria-hidden="true">✅</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {insight && insight.focusAreas.length > 0 && (
          <Card title={t('personalize.focus')}>
            <ul className="space-y-2">
              {insight.focusAreas.map((f) => (
                <li key={f.title} className="rounded-2xl bg-[var(--color-card-2)] p-3">
                  <p className="text-sm font-semibold text-[var(--color-ink)]">{f.title}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-ink-2)]">{f.detail}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {insight && insight.nextSteps.length > 0 && (
          <Card title={t('personalize.nextSteps')}>
            <ol className="space-y-2">
              {insight.nextSteps.map((s, i) => (
                <li key={s} className="flex gap-3 text-sm leading-relaxed text-[var(--color-ink-2)]">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-coral-soft)] text-xs font-bold text-[var(--color-coral)]">
                    {i + 1}
                  </span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </Card>
        )}

        {modes.length > 0 && (
          <Card title={t('personalize.byExercise')}>
            <ul className="space-y-2.5">
              {modes.map((m) => {
                const acc = signals.retention.byMode[m];
                return (
                  <li key={m}>
                    <div className="mb-1 flex justify-between text-xs text-[var(--color-ink-2)]">
                      <span>{t(`personalize.modes.${m}`)}</span>
                      <span>{Math.round(acc.accuracy * 100)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--color-line)]">
                      <div className="h-2 rounded-full" style={{ width: `${Math.round(acc.accuracy * 100)}%`, background: tone(acc.accuracy) }} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-[var(--color-ink-3)]">{t('personalize.byExerciseNote')}</p>
          </Card>
        )}

        {signals.weakWords.length > 0 && (
          <Card title={t('personalize.weakWords')}>
            <div className="flex flex-wrap gap-2">
              {signals.weakWords.map((w) => (
                <span key={w.term} className="rounded-full bg-[var(--color-card-2)] px-3 py-1.5 text-sm text-[var(--color-ink)]">
                  {w.term}
                  {w.translation && <span className="text-[var(--color-ink-3)]"> · {w.translation}</span>}
                </span>
              ))}
            </div>
          </Card>
        )}

        <Card title={t('personalize.nextPath')}>
          <PlanReasons reasons={plan.reasons} reviewTerms={plan.reviewTerms} />
          <Button className="mt-4" fullWidth variant="secondary" onClick={() => navigate('/roadmap')}>
            {t('personalize.toRoadmap')}
          </Button>
        </Card>
      </div>
    </AppShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
      <p className="font-display text-2xl font-extrabold text-[var(--color-ink)]">{value}</p>
      <p className="mt-0.5 text-xs text-[var(--color-ink-3)]">{label}</p>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
      <h3 className="mb-3 font-display font-bold text-[var(--color-ink)]">{title}</h3>
      {children}
    </section>
  );
}
