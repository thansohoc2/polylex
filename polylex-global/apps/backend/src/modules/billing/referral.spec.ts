import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import {
  REFERRAL_REWARD_DAYS,
  REFERRER_MAX_REWARDS_PER_30_DAYS,
  ReferralService,
  generateReferralCode,
  normalizeReferralCode,
} from './referral.service';

const NOW = new Date('2026-12-18T00:00:00Z');
const DAY = 86_400_000;

describe('referral codes', () => {
  it('are 7 unambiguous characters', () => {
    for (let i = 0; i < 50; i++) expect(generateReferralCode()).toMatch(/^[A-HJKMNP-Z2-9]{7}$/);
  });

  it('normalise user input', () => {
    expect(normalizeReferralCode(' k7p-2qrm ')).toBe('K7P2QRM');
  });
});

describe('ReferralService.redeem', () => {
  function setup(opts: { referee?: Record<string, unknown>; referrer?: { id: string; referredById?: string } | null; recent?: number; claimed?: number } = {}) {
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'referee',
          role: 'LEARNER',
          email: 'new@example.com',
          createdAt: new Date(NOW.getTime() - 2 * DAY),
          referredById: null,
          ...opts.referee,
        }),
        findUnique: jest.fn().mockResolvedValue(opts.referrer === undefined ? { id: 'referrer' } : opts.referrer),
        updateMany: jest.fn().mockResolvedValue({ count: opts.claimed ?? 1 }),
        count: jest.fn().mockResolvedValue(opts.recent ?? 1),
      },
    };
    const billing = { extendPro: jest.fn().mockResolvedValue({ planExpiresAt: null }) };
    return { service: new ReferralService(prisma as any, billing as any), prisma, billing };
  }

  it('rewards both sides', async () => {
    const { service, billing, prisma } = setup();
    await expect(service.redeem('referee', 'k7p2qrm', NOW)).resolves.toEqual({
      rewardDays: REFERRAL_REWARD_DAYS,
      referrerRewarded: true,
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'referee', referredById: null },
      data: { referredById: 'referrer', referredAt: NOW },
    });
    expect(billing.extendPro.mock.calls.map((c) => c[0])).toEqual(['referee', 'referrer']);
  });

  it('stops rewarding the referrer past the rolling cap', async () => {
    const { service, billing } = setup({ recent: REFERRER_MAX_REWARDS_PER_30_DAYS + 1 });
    const result = await service.redeem('referee', 'K7P2QRM', NOW);
    expect(result.referrerRewarded).toBe(false);
    expect(billing.extendPro).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['guests', { referee: { role: 'DEMO' } }, ForbiddenException],
    ['already referred', { referee: { referredById: 'x' } }, BadRequestException],
    ['old accounts', { referee: { createdAt: new Date(NOW.getTime() - 30 * DAY) } }, BadRequestException],
    ['unknown codes', { referrer: null }, NotFoundException],
    ['self referral', { referrer: { id: 'referee' } }, BadRequestException],
    ['a referral swap', { referrer: { id: 'referrer', referredById: 'referee' } }, BadRequestException],
    ['a concurrent double redeem', { claimed: 0 }, BadRequestException],
  ])('rejects %s without granting anything', async (_label, opts, error) => {
    const { service, billing } = setup(opts as never);
    await expect(service.redeem('referee', 'K7P2QRM', NOW)).rejects.toBeInstanceOf(error);
    expect(billing.extendPro).not.toHaveBeenCalled();
  });

  it('rejects malformed codes early', async () => {
    const { service, prisma } = setup();
    await expect(service.redeem('referee', 'abc', NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('BillingService.extendPro', () => {
  function setup(current: { plan: 'FREE' | 'PRO'; planExpiresAt: Date | null }) {
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(current),
        update: jest.fn().mockReturnValue('update-op'),
      },
      billingEvent: { create: jest.fn().mockReturnValue('event-op') },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    return { service: new BillingService(prisma as any, { get: jest.fn() } as any), prisma };
  }
  const event = { provider: 'referral', type: 'REFERRAL_REFEREE_REWARD', payload: {} };

  it('stacks days on top of active PRO', async () => {
    const until = new Date(Date.now() + 10 * DAY);
    const { service } = setup({ plan: 'PRO', planExpiresAt: until });
    const { planExpiresAt } = await service.extendPro('u', 7, 'referral', event);
    expect(planExpiresAt!.getTime()).toBe(until.getTime() + 7 * DAY);
  });

  it('never turns lifetime PRO into a time-limited plan', async () => {
    const { service, prisma } = setup({ plan: 'PRO', planExpiresAt: null });
    const { planExpiresAt } = await service.extendPro('u', 7, 'referral', event);
    expect(planExpiresAt).toBeNull();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(['event-op']);
  });
});
