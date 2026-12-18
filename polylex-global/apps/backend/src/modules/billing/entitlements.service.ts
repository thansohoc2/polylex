import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DAILY_LIMITS,
  METERED_FEATURES,
  MeteredFeature,
  PlanTier,
  isProActive,
  periodKeyFor,
  resolveTier,
} from './plans';

export interface FeatureUsage {
  feature: MeteredFeature;
  used: number;
  limit: number;
}

export interface EntitlementSummary {
  tier: PlanTier;
  isPro: boolean;
  planExpiresAt: string | null;
  planSource: string | null;
  periodKey: string;
  usage: FeatureUsage[];
}

/**
 * Thrown when a metered feature is over its daily limit. HTTP 402 lets the
 * clients tell "upgrade to continue" apart from real permission errors.
 */
export class QuotaExceededException extends HttpException {
  constructor(feature: MeteredFeature, limit: number, tier: PlanTier) {
    super(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        error: 'QUOTA_EXCEEDED',
        message: `Daily limit reached for ${feature}`,
        feature,
        limit,
        tier,
        upgradeAvailable: tier !== 'PRO',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

interface UserPlanRow {
  id: string;
  role: string;
  email: string;
  timezone: string;
  plan: 'FREE' | 'PRO';
  planExpiresAt: Date | null;
  planSource: string | null;
}

@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  private async loadUser(userId: string): Promise<UserPlanRow> {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        email: true,
        timezone: true,
        plan: true,
        planExpiresAt: true,
        planSource: true,
      },
    }) as Promise<UserPlanRow>;
  }

  async getTier(userId: string): Promise<PlanTier> {
    return resolveTier(await this.loadUser(userId));
  }

  /**
   * Counts one use of a metered feature, or throws QuotaExceededException.
   * Returns a refund callback so callers can give the unit back when the
   * upstream provider fails (users should not pay for our errors).
   */
  async consume(userId: string, feature: MeteredFeature, now = new Date()): Promise<() => Promise<void>> {
    const user = await this.loadUser(userId);
    const tier = resolveTier(user, now);
    const limit = DAILY_LIMITS[tier][feature];
    const periodKey = periodKeyFor(now, user.timezone);
    const where = { userId_feature_periodKey: { userId, feature, periodKey } };

    const counter = await this.prisma.usageCounter.upsert({
      where,
      create: { userId, feature, periodKey, count: 1 },
      update: { count: { increment: 1 } },
    });

    if (counter.count > limit) {
      await this.prisma.usageCounter.update({ where, data: { count: { decrement: 1 } } });
      throw new QuotaExceededException(feature, limit, tier);
    }

    let refunded = false;
    return async () => {
      if (refunded) return;
      refunded = true;
      await this.prisma.usageCounter
        .update({ where, data: { count: { decrement: 1 } } })
        .catch(() => undefined);
    };
  }

  /** Runs fn as one metered use; the unit is refunded if fn throws. */
  async metered<T>(userId: string, feature: MeteredFeature, fn: () => Promise<T>): Promise<T> {
    const refund = await this.consume(userId, feature);
    try {
      return await fn();
    } catch (error) {
      await refund();
      throw error;
    }
  }

  async getSummary(userId: string, now = new Date()): Promise<EntitlementSummary> {
    const user = await this.loadUser(userId);
    const tier = resolveTier(user, now);
    const periodKey = periodKeyFor(now, user.timezone);
    const counters = await this.prisma.usageCounter.findMany({
      where: { userId, periodKey },
      select: { feature: true, count: true },
    });
    const used = new Map(counters.map((c) => [c.feature, c.count]));

    return {
      tier,
      isPro: tier === 'PRO',
      planExpiresAt:
        isProActive(user.plan, user.planExpiresAt, now) && user.planExpiresAt
          ? user.planExpiresAt.toISOString()
          : null,
      planSource: user.planSource,
      periodKey,
      usage: METERED_FEATURES.map((feature) => ({
        feature,
        used: used.get(feature) ?? 0,
        limit: DAILY_LIMITS[tier][feature],
      })),
    };
  }
}
