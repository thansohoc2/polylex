import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID, timingSafeEqual } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Subset of a RevenueCat webhook event that we rely on. */
export interface RevenueCatEvent {
  id: string;
  type: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  transferred_to?: string[];
  product_id?: string;
  expiration_at_ms?: number | null;
  environment?: string;
  store?: string;
}

/** Events that start or extend paid access. */
const GRANT_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
  'NON_RENEWING_PURCHASE',
  'PRODUCT_CHANGE',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
]);

export type WebhookOutcome = 'granted' | 'revoked' | 'ignored' | 'duplicate' | 'unknown_user';

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * RevenueCat sends the Authorization header value configured in its
   * dashboard. Without a configured secret the webhook is disabled.
   */
  assertRevenueCatAuth(authorization: string | undefined): void {
    const expected = this.config.get<string>('REVENUECAT_WEBHOOK_AUTH', '');
    if (!expected) {
      throw new UnauthorizedException('RevenueCat webhook is not configured');
    }
    const received = (authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!safeEqual(received, expected.replace(/^Bearer\s+/i, ''))) {
      throw new UnauthorizedException('Invalid webhook authorization');
    }
  }

  private async findUserId(event: RevenueCatEvent): Promise<string | null> {
    // Clients log in to RevenueCat with appUserID = our user id, so any of
    // these ids may be ours. Anonymous ($RCAnonymousID:...) ids are skipped.
    const candidates = [
      ...(event.type === 'TRANSFER' ? event.transferred_to ?? [] : []),
      event.app_user_id,
      event.original_app_user_id,
      ...(event.aliases ?? []),
    ].filter((id): id is string => !!id && UUID_RE.test(id));

    for (const id of candidates) {
      const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
      if (user) return user.id;
    }
    return null;
  }

  async handleRevenueCatEvent(event: RevenueCatEvent): Promise<WebhookOutcome> {
    if (!event?.id || !event?.type) {
      throw new BadRequestException('Malformed RevenueCat event');
    }

    const userId = await this.findUserId(event);

    try {
      await this.prisma.billingEvent.create({
        data: {
          provider: 'revenuecat',
          eventId: event.id,
          type: event.type,
          userId,
          payload: event as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return 'duplicate';
      }
      throw error;
    }

    if (!userId) {
      this.logger.warn(`RevenueCat ${event.type} ${event.id}: no matching user`);
      return 'unknown_user';
    }

    const expiresAt =
      typeof event.expiration_at_ms === 'number' ? new Date(event.expiration_at_ms) : null;

    if (GRANT_EVENTS.has(event.type) || event.type === 'TRANSFER') {
      const current = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { plan: true, planExpiresAt: true },
      });
      // Webhooks can arrive out of order: never shorten an existing grant.
      const keepCurrent =
        current.plan === 'PRO' &&
        (current.planExpiresAt === null ||
          (expiresAt !== null && current.planExpiresAt > expiresAt));
      if (!keepCurrent) {
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            plan: 'PRO',
            planExpiresAt: expiresAt,
            planSource: 'revenuecat',
            planProductId: event.product_id ?? null,
          },
        });
      }
      return 'granted';
    }

    if (event.type === 'EXPIRATION') {
      // Only revoke if no later renewal has already extended access.
      const result = await this.prisma.user.updateMany({
        where: {
          id: userId,
          planSource: 'revenuecat',
          OR: [{ planExpiresAt: null }, { planExpiresAt: { lte: expiresAt ?? new Date() } }],
        },
        data: { plan: 'FREE', planExpiresAt: null, planProductId: null },
      });
      return result.count > 0 ? 'revoked' : 'ignored';
    }

    // CANCELLATION / BILLING_ISSUE keep access until EXPIRATION arrives.
    return 'ignored';
  }

  /**
   * Manual grant for payments taken outside the stores (bank transfer,
   * ZaloPay/MoMo while not integrated yet, promotions, B2B codes).
   */
  async grantManually(params: {
    userId?: string;
    email?: string;
    days: number | null;
    source: string;
    grantedBy: string;
  }) {
    const user = await this.prisma.user.findFirst({
      where: params.userId
        ? { id: params.userId }
        : { email: { equals: params.email?.trim() ?? '', mode: 'insensitive' } },
      select: { id: true, email: true, plan: true, planExpiresAt: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const { planExpiresAt } = await this.extendPro(user.id, params.days, params.source, {
      provider: 'manual',
      type: 'MANUAL_GRANT',
      payload: { days: params.days, source: params.source, grantedBy: params.grantedBy },
    });

    return { userId: user.id, email: user.email, plan: 'PRO', planExpiresAt };
  }

  /**
   * Adds `days` of PRO on top of any active access (or lifetime when null),
   * and records a billing event. A lifetime PRO is never shortened.
   */
  async extendPro(
    userId: string,
    days: number | null,
    source: string,
    event: { provider: string; type: string; payload: Prisma.InputJsonValue },
  ): Promise<{ planExpiresAt: Date | null }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    const now = new Date();
    const isLifetime = user.plan === 'PRO' && user.planExpiresAt === null;

    let planExpiresAt: Date | null = null;
    if (days !== null && !isLifetime) {
      const base =
        user.plan === 'PRO' && user.planExpiresAt && user.planExpiresAt > now ? user.planExpiresAt : now;
      planExpiresAt = new Date(base.getTime() + days * 86_400_000);
    }

    await this.prisma.$transaction([
      ...(isLifetime
        ? []
        : [
            this.prisma.user.update({
              where: { id: userId },
              data: { plan: 'PRO', planExpiresAt, planSource: source, planProductId: null },
            }),
          ]),
      this.prisma.billingEvent.create({
        data: {
          provider: event.provider,
          eventId: `${event.type.toLowerCase()}-${userId}-${randomUUID()}`,
          type: event.type,
          userId,
          payload: event.payload,
        },
      }),
    ]);

    return { planExpiresAt };
  }
}
