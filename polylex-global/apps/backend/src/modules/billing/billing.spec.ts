import { Prisma } from '@prisma/client';
import { UnauthorizedException } from '@nestjs/common';
import { DAILY_LIMITS, isProActive, periodKeyFor, resolveTier } from './plans';
import { EntitlementsService, QuotaExceededException } from './entitlements.service';
import { BillingService } from './billing.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('plans', () => {
  const now = new Date('2026-12-18T10:00:00Z');

  it('resolves tiers', () => {
    const base = { role: 'LEARNER', email: 'a@b.c', plan: 'FREE' as const, planExpiresAt: null };
    expect(resolveTier(base, now)).toBe('FREE');
    expect(resolveTier({ ...base, role: 'DEMO' }, now)).toBe('DEMO');
    expect(resolveTier({ ...base, email: 'demo-x@polylex.guest' }, now)).toBe('DEMO');
    expect(resolveTier({ ...base, role: 'ADMIN' }, now)).toBe('PRO');
    expect(resolveTier({ ...base, plan: 'PRO' }, now)).toBe('PRO');
    expect(
      resolveTier({ ...base, plan: 'PRO', planExpiresAt: new Date('2026-12-01T00:00:00Z') }, now),
    ).toBe('FREE');
  });

  it('treats null expiry as lifetime PRO', () => {
    expect(isProActive('PRO', null, now)).toBe(true);
    expect(isProActive('FREE', null, now)).toBe(false);
  });

  it('computes the day in the user timezone and falls back to UTC', () => {
    const lateUtc = new Date('2026-12-18T20:00:00Z');
    expect(periodKeyFor(lateUtc, 'Asia/Ho_Chi_Minh')).toBe('2026-12-19');
    expect(periodKeyFor(lateUtc, 'UTC')).toBe('2026-12-18');
    expect(periodKeyFor(lateUtc, 'Not/AZone')).toBe('2026-12-18');
  });

  it('keeps PRO limits above FREE above DEMO for every feature', () => {
    for (const feature of Object.keys(DAILY_LIMITS.FREE) as (keyof typeof DAILY_LIMITS.FREE)[]) {
      expect(DAILY_LIMITS.PRO[feature]).toBeGreaterThanOrEqual(DAILY_LIMITS.FREE[feature]);
      expect(DAILY_LIMITS.FREE[feature]).toBeGreaterThanOrEqual(DAILY_LIMITS.DEMO[feature]);
    }
  });
});

describe('EntitlementsService', () => {
  function setup(user: Partial<Record<string, unknown>> = {}) {
    let count = 0;
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: USER_ID,
          role: 'LEARNER',
          email: 'a@b.c',
          timezone: 'UTC',
          plan: 'FREE',
          planExpiresAt: null,
          planSource: null,
          ...user,
        }),
      },
      usageCounter: {
        upsert: jest.fn().mockImplementation(async () => ({ count: ++count })),
        update: jest.fn().mockImplementation(async () => ({ count: --count })),
        findMany: jest.fn().mockImplementation(async () => [{ feature: 'ai_word_analysis', count }]),
      },
    };
    return { service: new EntitlementsService(prisma as any), prisma, getCount: () => count };
  }

  it('allows up to the FREE limit then throws 402 and rolls back the extra unit', async () => {
    const { service, getCount } = setup();
    const limit = DAILY_LIMITS.FREE.ai_word_analysis;
    for (let i = 0; i < limit; i++) {
      await service.consume(USER_ID, 'ai_word_analysis');
    }
    await expect(service.consume(USER_ID, 'ai_word_analysis')).rejects.toBeInstanceOf(
      QuotaExceededException,
    );
    expect(getCount()).toBe(limit);
  });

  it('returns 402 with upgrade metadata', async () => {
    const { service } = setup({ role: 'DEMO' });
    for (let i = 0; i < DAILY_LIMITS.DEMO.ai_word_analysis; i++) {
      await service.consume(USER_ID, 'ai_word_analysis');
    }
    try {
      await service.consume(USER_ID, 'ai_word_analysis');
      fail('expected quota error');
    } catch (error) {
      const e = error as QuotaExceededException;
      expect(e.getStatus()).toBe(402);
      expect(e.getResponse()).toMatchObject({
        error: 'QUOTA_EXCEEDED',
        feature: 'ai_word_analysis',
        tier: 'DEMO',
        upgradeAvailable: true,
      });
    }
  });

  it('refunds the unit when the metered call fails', async () => {
    const { service, getCount } = setup();
    await expect(
      service.metered(USER_ID, 'ai_word_analysis', async () => {
        throw new Error('provider down');
      }),
    ).rejects.toThrow('provider down');
    expect(getCount()).toBe(0);
  });

  it('reports usage and PRO state in the summary', async () => {
    const { service } = setup({ plan: 'PRO', planExpiresAt: new Date('2099-01-01T00:00:00Z') });
    await service.consume(USER_ID, 'ai_word_analysis');
    const summary = await service.getSummary(USER_ID);
    expect(summary.isPro).toBe(true);
    expect(summary.planExpiresAt).toBe('2099-01-01T00:00:00.000Z');
    expect(summary.usage.find((u) => u.feature === 'ai_word_analysis')).toEqual({
      feature: 'ai_word_analysis',
      used: 1,
      limit: DAILY_LIMITS.PRO.ai_word_analysis,
    });
  });
});

describe('BillingService (RevenueCat)', () => {
  function setup(current: { plan: 'FREE' | 'PRO'; planExpiresAt: Date | null } = { plan: 'FREE', planExpiresAt: null }) {
    const prisma = {
      user: {
        findUnique: jest.fn().mockImplementation(async ({ where }) => (where.id === USER_ID ? { id: USER_ID } : null)),
        findUniqueOrThrow: jest.fn().mockResolvedValue(current),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      billingEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const config = { get: jest.fn((key: string) => (key === 'REVENUECAT_WEBHOOK_AUTH' ? 'Bearer s3cret' : '')) };
    return { service: new BillingService(prisma as any, config as any), prisma };
  }

  const expiry = Date.parse('2027-01-18T00:00:00Z');

  it('rejects webhooks with a wrong secret', () => {
    const { service } = setup();
    expect(() => service.assertRevenueCatAuth('Bearer nope')).toThrow(UnauthorizedException);
    expect(() => service.assertRevenueCatAuth('Bearer s3cret')).not.toThrow();
  });

  it('grants PRO on INITIAL_PURCHASE', async () => {
    const { service, prisma } = setup();
    const outcome = await service.handleRevenueCatEvent({
      id: 'evt1',
      type: 'INITIAL_PURCHASE',
      app_user_id: USER_ID,
      product_id: 'polylex_pro_monthly',
      expiration_at_ms: expiry,
    });
    expect(outcome).toBe('granted');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: {
        plan: 'PRO',
        planExpiresAt: new Date(expiry),
        planSource: 'revenuecat',
        planProductId: 'polylex_pro_monthly',
      },
    });
  });

  it('does not shorten a later grant when events arrive out of order', async () => {
    const { service, prisma } = setup({ plan: 'PRO', planExpiresAt: new Date(expiry + 86_400_000) });
    await service.handleRevenueCatEvent({ id: 'evt2', type: 'RENEWAL', app_user_id: USER_ID, expiration_at_ms: expiry });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('ignores duplicate deliveries', async () => {
    const { service, prisma } = setup();
    prisma.billingEvent.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    expect(await service.handleRevenueCatEvent({ id: 'evt1', type: 'RENEWAL', app_user_id: USER_ID })).toBe('duplicate');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('revokes on EXPIRATION only when not renewed later', async () => {
    const { service, prisma } = setup();
    expect(
      await service.handleRevenueCatEvent({ id: 'evt3', type: 'EXPIRATION', app_user_id: USER_ID, expiration_at_ms: expiry }),
    ).toBe('revoked');
    expect(prisma.user.updateMany.mock.calls[0][0].where.OR[1]).toEqual({ planExpiresAt: { lte: new Date(expiry) } });
  });

  it('keeps access on CANCELLATION until expiry', async () => {
    const { service, prisma } = setup();
    expect(await service.handleRevenueCatEvent({ id: 'evt4', type: 'CANCELLATION', app_user_id: USER_ID })).toBe('ignored');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('records events for unknown or anonymous users without granting', async () => {
    const { service, prisma } = setup();
    expect(
      await service.handleRevenueCatEvent({ id: 'evt5', type: 'INITIAL_PURCHASE', app_user_id: '$RCAnonymousID:abc' }),
    ).toBe('unknown_user');
    expect(prisma.billingEvent.create).toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
