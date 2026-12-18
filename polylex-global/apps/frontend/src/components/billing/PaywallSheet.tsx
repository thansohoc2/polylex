import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import BottomSheet from '@/components/layout/BottomSheet';
import Button from '@/components/ui/Button';
import { usePaywallStore } from '@/store/paywall.store';
import { useAuthStore } from '@/store/auth.store';
import { buildCheckoutUrl, getCheckoutMode, getDisplayPrices } from '@/lib/checkout';
import { track } from '@/lib/analytics';

const BENEFITS = ['unlimitedAi', 'pronunciation', 'paths', 'support'] as const;

/**
 * Global upgrade sheet. Opens automatically when the API answers HTTP 402
 * QUOTA_EXCEEDED (see api/client.ts), or from the Plan page / Profile.
 */
export default function PaywallSheet() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isOpen, trigger, tier, close } = usePaywallStore();
  const user = useAuthStore((s) => s.user);
  const mode = getCheckoutMode();
  const prices = getDisplayPrices();
  const isGuest = tier === 'DEMO' || !!user?.email?.endsWith('@polylex.guest');

  useEffect(() => {
    if (isOpen) track('paywall_viewed', { trigger: trigger ?? 'unknown', mode });
  }, [isOpen, trigger, mode]);

  const headline =
    trigger && trigger !== 'profile' && trigger !== 'plan_page'
      ? t('billing.limitReached', { feature: t(`billing.features.${trigger}`) })
      : t('billing.title');

  const handleUpgrade = () => {
    track('upgrade_clicked', { trigger: trigger ?? 'unknown', mode });
    if (isGuest) {
      close();
      navigate('/register');
      return;
    }
    if (mode === 'web') {
      const url = buildCheckoutUrl(user?.id);
      if (url) window.open(url, '_blank', 'noopener');
      return;
    }
    close();
    navigate('/support?topic=upgrade');
  };

  return (
    <BottomSheet isOpen={isOpen} onClose={close} title={headline}>
      <div className="space-y-5 px-5 pt-4 pb-8">
        <div
          className="rounded-[var(--radius-card)] p-4 text-white shadow-coral"
          style={{ background: 'linear-gradient(135deg, var(--color-grape), var(--color-coral))' }}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-white/80">PolyLex Pro</p>
          <p className="mt-1 text-2xl font-display font-extrabold">
            {t('billing.priceMonthly', { price: prices.monthly })}
          </p>
          <p className="text-sm text-white/85">{t('billing.priceYearly', { price: prices.yearly })}</p>
        </div>

        <ul className="space-y-3">
          {BENEFITS.map((benefit) => (
            <li key={benefit} className="flex items-start gap-3">
              <span aria-hidden="true" className="mt-0.5 text-[var(--color-ok)]">✓</span>
              <span className="text-sm text-[var(--color-ink)]">{t(`billing.benefits.${benefit}`)}</span>
            </li>
          ))}
        </ul>

        {mode === 'store' && !isGuest ? (
          <p className="rounded-xl bg-[var(--color-card-2)] p-3 text-sm text-[var(--color-ink-2)]">
            {t('billing.storeComingSoon')}
          </p>
        ) : (
          <Button fullWidth size="lg" onClick={handleUpgrade}>
            {isGuest ? t('billing.ctaGuest') : mode === 'web' ? t('billing.ctaUpgrade') : t('billing.ctaContact')}
          </Button>
        )}

        {!isGuest && (
          <button
            type="button"
            onClick={() => {
              close();
              navigate('/invite');
            }}
            className="press w-full rounded-2xl border border-[var(--color-line)] px-4 py-3 text-sm font-semibold text-[var(--color-ink)]"
          >
            🎁 {t('invite.paywallOption')}
          </button>
        )}

        <p className="text-center text-xs text-[var(--color-ink-3)]">{t('billing.freeReminder')}</p>
      </div>
    </BottomSheet>
  );
}
