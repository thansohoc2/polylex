import { beforeEach, describe, expect, it } from 'vitest';
import { captureReferralFromUrl, clearPendingReferral, inviteLink, pendingReferralCode } from './referral';

describe('referral link handling', () => {
  beforeEach(() => clearPendingReferral());

  it('remembers a valid ?ref code, upper-cased', () => {
    captureReferralFromUrl('?ref=k7p2qrm&utm_source=zalo');
    expect(pendingReferralCode()).toBe('K7P2QRM');
  });

  it('ignores missing or malformed codes', () => {
    captureReferralFromUrl('?utm_source=zalo');
    captureReferralFromUrl('?ref=<script>');
    expect(pendingReferralCode()).toBeNull();
  });

  it('builds a register link carrying the code', () => {
    expect(inviteLink('K7P2QRM')).toMatch(/\/register\?ref=K7P2QRM$/);
  });
});
