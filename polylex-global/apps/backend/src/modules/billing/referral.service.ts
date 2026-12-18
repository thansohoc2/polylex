import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingService } from './billing.service';
import { isDemoUser } from './plans';

/** Days of PRO each side receives for a successful referral. */
export const REFERRAL_REWARD_DAYS = 7;
/** A referral code can only be redeemed by accounts younger than this. */
export const REFERRAL_REDEEM_WINDOW_DAYS = 14;
/** Referrer rewards are capped to blunt fake-account farming. */
export const REFERRER_MAX_REWARDS_PER_30_DAYS = 10;

// No 0/O/1/I/L to keep codes easy to read aloud and type.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 7;

export function generateReferralCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function normalizeReferralCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export interface ReferralSummary {
  code: string | null;
  rewardDays: number;
  invitedCount: number;
  canRedeem: boolean;
  redeemedCode: boolean;
}

@Injectable()
export class ReferralService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  /** Returns (creating on first use) the user's own invite code. Guests get none. */
  async getOrCreateCode(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { referralCode: true, role: true, email: true },
    });
    if (user.referralCode) return user.referralCode;
    if (isDemoUser(user.role, user.email)) return null;

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const updated = await this.prisma.user.update({
          where: { id: userId },
          data: { referralCode: generateReferralCode() },
          select: { referralCode: true },
        });
        return updated.referralCode;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        throw error;
      }
    }
    throw new Error('Could not allocate a referral code');
  }

  async getSummary(userId: string, now = new Date()): Promise<ReferralSummary> {
    const [code, user, invitedCount] = await Promise.all([
      this.getOrCreateCode(userId),
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { createdAt: true, referredById: true, role: true, email: true },
      }),
      this.prisma.user.count({ where: { referredById: userId } }),
    ]);
    return {
      code,
      rewardDays: REFERRAL_REWARD_DAYS,
      invitedCount,
      redeemedCode: !!user.referredById,
      canRedeem:
        !user.referredById &&
        !isDemoUser(user.role, user.email) &&
        now.getTime() - user.createdAt.getTime() <= REFERRAL_REDEEM_WINDOW_DAYS * 86_400_000,
    };
  }

  /**
   * Applies a friend's invite code to the current (new) account. Both sides
   * get REFERRAL_REWARD_DAYS of PRO; the referrer's reward is skipped (but the
   * referral still counts) once they hit the rolling cap.
   */
  async redeem(userId: string, rawCode: string, now = new Date()) {
    const code = normalizeReferralCode(rawCode);
    if (code.length !== CODE_LENGTH) throw new BadRequestException('INVALID_REFERRAL_CODE');

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, role: true, email: true, createdAt: true, referredById: true },
    });
    if (isDemoUser(user.role, user.email)) throw new ForbiddenException('REFERRAL_REQUIRES_ACCOUNT');
    if (user.referredById) throw new BadRequestException('REFERRAL_ALREADY_REDEEMED');
    if (now.getTime() - user.createdAt.getTime() > REFERRAL_REDEEM_WINDOW_DAYS * 86_400_000) {
      throw new BadRequestException('REFERRAL_WINDOW_EXPIRED');
    }

    const referrer = await this.prisma.user.findUnique({
      where: { referralCode: code },
      select: { id: true, referredById: true },
    });
    if (!referrer) throw new NotFoundException('INVALID_REFERRAL_CODE');
    // Self-referral, and A↔B swaps that would double the reward.
    if (referrer.id === userId || referrer.referredById === userId) {
      throw new BadRequestException('CANNOT_REFER_SELF');
    }

    // Conditional update: wins exactly once even with concurrent requests.
    const claimed = await this.prisma.user.updateMany({
      where: { id: userId, referredById: null },
      data: { referredById: referrer.id, referredAt: now },
    });
    if (claimed.count === 0) throw new BadRequestException('REFERRAL_ALREADY_REDEEMED');

    const payload = { referrerId: referrer.id, refereeId: userId, code };
    await this.billing.extendPro(userId, REFERRAL_REWARD_DAYS, 'referral', {
      provider: 'referral',
      type: 'REFERRAL_REFEREE_REWARD',
      payload,
    });

    const recentRewards = await this.prisma.user.count({
      where: {
        referredById: referrer.id,
        referredAt: { gte: new Date(now.getTime() - 30 * 86_400_000) },
      },
    });
    const referrerRewarded = recentRewards <= REFERRER_MAX_REWARDS_PER_30_DAYS;
    if (referrerRewarded) {
      await this.billing.extendPro(referrer.id, REFERRAL_REWARD_DAYS, 'referral', {
        provider: 'referral',
        type: 'REFERRAL_REFERRER_REWARD',
        payload,
      });
    }

    return { rewardDays: REFERRAL_REWARD_DAYS, referrerRewarded };
  }
}
