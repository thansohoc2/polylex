import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import AppShell from '@/components/layout/AppShell';
import Button from '@/components/ui/Button';
import SkeletonCard from '@/components/ui/SkeletonCard';
import { referralApi } from '@/api/client';
import type { ReferralSummary } from '@/api/billing';
import { inviteLink } from '@/lib/referral';
import { track } from '@/lib/analytics';

function errorCode(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown } } })?.response?.data;
  return typeof data?.message === 'string' ? data.message : 'UNKNOWN';
}

export default function InvitePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [friendCode, setFriendCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const load = useCallback(() => {
    referralApi
      .getMine()
      .then(setSummary)
      .catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);

  const link = summary?.code ? inviteLink(summary.code) : '';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t('invite.copied'));
    } catch {
      toast.error(t('invite.copyFailed'));
    }
  };

  const share = async () => {
    track('invite_shared', { method: 'share' in navigator ? 'native' : 'copy' });
    const text = t('invite.shareText', { days: summary?.rewardDays ?? 7 });
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'PolyLex', text, url: link });
        return;
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') return;
      }
    }
    await copyLink();
  };

  const redeem = async (event: FormEvent) => {
    event.preventDefault();
    if (!friendCode.trim()) return;
    setRedeeming(true);
    try {
      const result = await referralApi.redeem(friendCode);
      track('referral_redeemed', { source: 'manual' });
      toast.success(t('invite.redeemed', { days: result.rewardDays }));
      setFriendCode('');
      load();
    } catch (error) {
      toast.error(t(`invite.errors.${errorCode(error)}`, { defaultValue: t('invite.errors.UNKNOWN') }));
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <AppShell title={t('invite.title')}>
      <div className="space-y-6 px-4 pb-6 sm:px-6 lg:px-8">
        {!summary && !failed && <SkeletonCard />}
        {failed && <p className="text-sm text-[var(--color-bad)]">{t('invite.loadFailed')}</p>}

        {summary && (
          <>
            <section
              className="rounded-[var(--radius-card)] p-5 text-white shadow-coral"
              style={{ background: 'linear-gradient(135deg, var(--color-ok), var(--color-grape))' }}
            >
              <p className="text-3xl" aria-hidden="true">🎁</p>
              <h2 className="mt-2 text-xl font-display font-extrabold">
                {t('invite.headline', { days: summary.rewardDays })}
              </h2>
              <p className="mt-1 text-sm text-white/85">{t('invite.subline')}</p>
              {summary.invitedCount > 0 && (
                <p className="mt-3 text-sm font-semibold">{t('invite.invitedCount', { count: summary.invitedCount })}</p>
              )}
            </section>

            {summary.code ? (
              <section className="space-y-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                  {t('invite.yourCode')}
                </p>
                <p
                  className="text-center font-mono text-3xl font-extrabold tracking-[0.3em] text-[var(--color-ink)]"
                  data-testid="referral-code"
                >
                  {summary.code}
                </p>
                <Button fullWidth size="lg" onClick={share}>
                  {t('invite.share')}
                </Button>
                <Button fullWidth variant="secondary" onClick={copyLink}>
                  {t('invite.copyLink')}
                </Button>
              </section>
            ) : (
              <section className="space-y-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft">
                <p className="text-sm text-[var(--color-ink-2)]">{t('invite.guestHint')}</p>
                <Button fullWidth onClick={() => navigate('/register')}>
                  {t('billing.ctaGuest')}
                </Button>
              </section>
            )}

            {summary.canRedeem && (
              <form
                onSubmit={redeem}
                className="space-y-3 rounded-[var(--radius-card)] bg-[var(--color-card)] p-4 shadow-soft"
              >
                <label htmlFor="friend-code" className="block text-sm font-semibold text-[var(--color-ink)]">
                  {t('invite.haveCode')}
                </label>
                <input
                  id="friend-code"
                  value={friendCode}
                  onChange={(e) => setFriendCode(e.target.value.toUpperCase())}
                  maxLength={12}
                  autoComplete="off"
                  className="w-full rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)] px-4 py-3 font-mono text-base uppercase tracking-widest text-[var(--color-ink)]"
                  placeholder="K7P2QRM"
                />
                <Button type="submit" fullWidth variant="secondary" disabled={redeeming || !friendCode.trim()}>
                  {redeeming ? '…' : t('invite.apply')}
                </Button>
              </form>
            )}

            <p className="text-center text-xs text-[var(--color-ink-3)]">{t('invite.terms')}</p>
          </>
        )}
      </div>
    </AppShell>
  );
}
