import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AppShell from '@/components/layout/AppShell';
import Button from '@/components/ui/Button';
import ProgressBar from '@/components/ui/ProgressBar';
import SkeletonCard from '@/components/ui/SkeletonCard';
import { billingApi } from '@/api/client';
import type { EntitlementSummary, MeteredFeature } from '@/api/billing';
import { usePaywallStore } from '@/store/paywall.store';

/** Features shown to the user, in order of how much they matter to learners. */
const VISIBLE_FEATURES: MeteredFeature[] = [
  'ai_word_analysis',
  'speech_assessment',
  'quick_note',
  'ai_context_sentence',
  'ai_memory_hint',
  'path_generate',
];

export default function PlanPage() {
  const { t, i18n } = useTranslation();
  const openPaywall = usePaywallStore((s) => s.open);
  const [summary, setSummary] = useState<EntitlementSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    billingApi
      .getMine()
      .then((data) => active && setSummary(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const usage = new Map(summary?.usage.map((u) => [u.feature, u]) ?? []);
  const expires = summary?.planExpiresAt
    ? new Date(summary.planExpiresAt).toLocaleDateString(i18n.language)
    : null;

  return (
    <AppShell title={t('billing.planTitle')}>
      <div className="space-y-6 px-4 pb-6 sm:px-6 lg:px-8">
        {!summary && !failed && <SkeletonCard />}
        {failed && <p className="text-sm text-[var(--color-bad)]">{t('billing.loadFailed')}</p>}

        {summary && (
          <>
            <section
              className="rounded-[var(--radius-card)] p-5 text-white shadow-coral"
              style={{ background: 'linear-gradient(135deg, var(--color-grape), var(--color-coral))' }}
            >
              <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
                {t('billing.currentPlan')}
              </p>
              <p className="mt-1 text-3xl font-display font-extrabold">{t(`billing.tiers.${summary.tier}`)}</p>
              <p className="mt-1 text-sm text-white/85">
                {summary.isPro
                  ? expires
                    ? t('billing.renewsOn', { date: expires })
                    : t('billing.lifetime')
                  : t('billing.freeTagline')}
              </p>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                {t('billing.todayUsage')}
              </h3>
              <div className="space-y-4 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
                {VISIBLE_FEATURES.map((feature) => {
                  const item = usage.get(feature);
                  if (!item) return null;
                  return (
                    <div key={feature}>
                      <div className="mb-1 flex items-center justify-between text-sm">
                        <span className="text-[var(--color-ink)]">{t(`billing.features.${feature}`)}</span>
                        <span className="tabular-nums text-[var(--color-ink-3)]">
                          {item.used}/{item.limit}
                        </span>
                      </div>
                      <ProgressBar value={item.used} max={Math.max(1, item.limit)} tone="grape" />
                    </div>
                  );
                })}
                <p className="text-xs text-[var(--color-ink-3)]">{t('billing.resetsDaily')}</p>
              </div>
            </section>

            {!summary.isPro && (
              <Button fullWidth size="lg" onClick={() => openPaywall('plan_page', summary.tier)}>
                {t('billing.seePro')}
              </Button>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
