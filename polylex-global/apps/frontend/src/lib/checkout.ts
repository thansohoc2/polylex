import { Capacitor } from '@capacitor/core';

/**
 * Where an upgrade can be completed on this platform.
 *
 * - store: native iOS/Android. Apple and Google require their own billing for
 *   digital subscriptions, so no external checkout link is shown there.
 *   Purchases go through RevenueCat once its SDK is added; until then the
 *   app says Pro is coming to the app and that web purchases sync.
 * - web: an external checkout (e.g. a Stripe Payment Link) when configured.
 * - contact: no checkout configured; the user is sent to Support, where the
 *   team can take a bank transfer and grant Pro via /billing/admin/grant.
 */
export type CheckoutMode = 'store' | 'web' | 'contact';

export function getCheckoutMode(): CheckoutMode {
  if (Capacitor.isNativePlatform()) return 'store';
  return getCheckoutUrlTemplate() ? 'web' : 'contact';
}

function getCheckoutUrlTemplate(): string {
  return ((import.meta.env.VITE_PRO_CHECKOUT_URL as string | undefined) ?? '').trim();
}

/**
 * Builds the web checkout URL. Stripe Payment Links accept
 * client_reference_id, which comes back in the webhook to match the payer.
 */
export function buildCheckoutUrl(userId: string | undefined): string | null {
  const template = getCheckoutUrlTemplate();
  if (!template) return null;
  try {
    const url = new URL(template);
    if (userId) url.searchParams.set('client_reference_id', userId);
    return url.toString();
  } catch {
    return null;
  }
}

export interface PriceDisplay {
  monthly: string;
  yearly: string;
}

/** Display prices are configured per build so they can follow the market. */
export function getDisplayPrices(): PriceDisplay {
  return {
    monthly: (import.meta.env.VITE_PRO_PRICE_MONTHLY as string | undefined) || '79.000đ',
    yearly: (import.meta.env.VITE_PRO_PRICE_YEARLY as string | undefined) || '499.000đ',
  };
}
