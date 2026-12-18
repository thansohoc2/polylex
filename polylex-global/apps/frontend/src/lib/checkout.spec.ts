import { afterEach, describe, expect, it, vi } from 'vitest';
import { isQuotaExceeded } from '@/api/billing';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => false), getPlatform: () => 'web' },
}));

async function loadCheckout(env: Record<string, string>, native = false) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { Capacitor } = await import('@capacitor/core');
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(native);
  return import('./checkout');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isQuotaExceeded', () => {
  it('recognises the backend 402 body', () => {
    expect(
      isQuotaExceeded({ response: { status: 402, data: { error: 'QUOTA_EXCEEDED', feature: 'quick_note' } } }),
    ).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isQuotaExceeded({ response: { status: 403, data: { error: 'QUOTA_EXCEEDED' } } })).toBe(false);
    expect(isQuotaExceeded({ response: { status: 402, data: {} } })).toBe(false);
    expect(isQuotaExceeded(new Error('network'))).toBe(false);
    expect(isQuotaExceeded(undefined)).toBe(false);
  });
});

describe('checkout', () => {
  it('never offers external checkout inside native apps (store rules)', async () => {
    const checkout = await loadCheckout({ VITE_PRO_CHECKOUT_URL: 'https://buy.stripe.com/test' }, true);
    expect(checkout.getCheckoutMode()).toBe('store');
  });

  it('uses web checkout when configured and passes the user id for reconciliation', async () => {
    const checkout = await loadCheckout({ VITE_PRO_CHECKOUT_URL: 'https://buy.stripe.com/test' });
    expect(checkout.getCheckoutMode()).toBe('web');
    expect(checkout.buildCheckoutUrl('user-1')).toBe('https://buy.stripe.com/test?client_reference_id=user-1');
  });

  it('falls back to contacting support without a checkout URL', async () => {
    const checkout = await loadCheckout({ VITE_PRO_CHECKOUT_URL: '' });
    expect(checkout.getCheckoutMode()).toBe('contact');
    expect(checkout.buildCheckoutUrl('user-1')).toBeNull();
  });
});
