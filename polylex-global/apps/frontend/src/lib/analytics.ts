/**
 * Minimal product analytics (TICKET-052 baseline).
 *
 * Sends events straight to PostHog's capture API when VITE_POSTHOG_KEY is set,
 * with no SDK and no autocapture. Without a key every call is a no-op, so
 * local builds and tests never send anything.
 *
 * Privacy contract: only the pseudonymous user id and the small, typed
 * properties below. Never vocabulary content, emails, names, tokens or
 * free-form text.
 */
import { Capacitor } from '@capacitor/core';

export type AnalyticsEvent =
  | 'app_opened'
  | 'signup_completed'
  | 'onboarding_completed'
  | 'review_session_started'
  | 'review_session_completed'
  | 'quota_exceeded'
  | 'paywall_viewed'
  | 'upgrade_clicked'
  | 'pronunciation_assessed'
  | 'invite_shared'
  | 'referral_redeemed'
  | 'pronunciation_gym_round'
  | 'learning_profile_refreshed';

type Primitive = string | number | boolean | null;
export type AnalyticsProps = Record<string, Primitive>;

const API_KEY = (import.meta.env.VITE_POSTHOG_KEY as string | undefined)?.trim() ?? '';
const HOST = ((import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com').replace(/\/+$/, '');

let distinctId: string | null = null;

function anonymousId(): string {
  const key = 'polylex-anon-id';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = crypto.randomUUID();
    localStorage.setItem(key, created);
    return created;
  } catch {
    return 'anonymous';
  }
}

export function identify(userId: string | null): void {
  distinctId = userId;
}

export function isAnalyticsEnabled(): boolean {
  return API_KEY.length > 0;
}

export function track(event: AnalyticsEvent, props: AnalyticsProps = {}): void {
  if (!isAnalyticsEnabled()) return;
  const body = JSON.stringify({
    api_key: API_KEY,
    event,
    distinct_id: distinctId ?? anonymousId(),
    timestamp: new Date().toISOString(),
    properties: {
      ...props,
      platform: Capacitor.getPlatform(),
      $process_person_profile: false,
    },
  });
  // Fire and forget: analytics must never break or slow the app.
  try {
    void fetch(`${HOST}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}
