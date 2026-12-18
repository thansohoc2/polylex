import { referralApi } from '@/api/client';

const STORAGE_KEY = 'polylex-pending-ref';
const CODE_RE = /^[A-Z0-9]{4,32}$/;

/** Public web origin used in invite links (native builds run on capacitor://). */
export function publicWebOrigin(): string {
  const configured = (import.meta.env.VITE_PUBLIC_WEB_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) return window.location.origin;
  return 'https://vocafree.com';
}

export function inviteLink(code: string): string {
  return `${publicWebOrigin()}/register?ref=${encodeURIComponent(code)}`;
}

/** Remembers ?ref=CODE from the landing URL until the visitor signs up. */
export function captureReferralFromUrl(search: string = typeof window !== 'undefined' ? window.location.search : ''): void {
  const code = new URLSearchParams(search).get('ref')?.trim().toUpperCase();
  if (!code || !CODE_RE.test(code)) return;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* storage unavailable */
  }
}

export function pendingReferralCode(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearPendingReferral(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Applies a remembered invite code right after sign-up. Returns the reward
 * days on success, null otherwise. Never throws: sign-up must not fail
 * because of a bad or expired code.
 */
export async function redeemPendingReferral(): Promise<number | null> {
  const code = pendingReferralCode();
  if (!code) return null;
  try {
    const result = await referralApi.redeem(code);
    return result.rewardDays;
  } catch {
    return null;
  } finally {
    clearPendingReferral();
  }
}
