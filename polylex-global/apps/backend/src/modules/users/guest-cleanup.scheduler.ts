import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

const GUEST_EMAIL_SUFFIX = '@polylex.guest';
const BATCH_SIZE = 500;

/**
 * Every app open without an account creates a guest user, so the users table
 * grows with rows nobody will come back to. This job deletes guests that are
 * older than GUEST_RETENTION_DAYS and had no review activity in that window.
 *
 * Off by default (GUEST_CLEANUP_ENABLED=false) because it permanently deletes
 * rows: turn it on deliberately in production.
 *
 * Guests that created AI path templates are kept: templates are referenced by
 * other tables without cascading deletes.
 */
@Injectable()
export class GuestCleanupScheduler {
  private readonly logger = new Logger(GuestCleanupScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async handle(): Promise<number> {
    if (!this.config.get<boolean>('GUEST_CLEANUP_ENABLED', false)) return 0;
    return this.purge();
  }

  async purge(now = new Date()): Promise<number> {
    const days = Number(this.config.get<number>('GUEST_RETENTION_DAYS', 30)) || 30;
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    let total = 0;

    // Bounded batches keep each delete short.
    for (let i = 0; i < 20; i++) {
      const stale = await this.prisma.user.findMany({
        where: {
          email: { endsWith: GUEST_EMAIL_SUFFIX },
          createdAt: { lt: cutoff },
          reviewHistories: { none: { reviewedAt: { gte: cutoff } } },
          pathTemplates: { none: {} },
        },
        select: { id: true },
        take: BATCH_SIZE,
      });
      if (stale.length === 0) break;
      const { count } = await this.prisma.user.deleteMany({
        where: { id: { in: stale.map((u) => u.id) } },
      });
      total += count;
      if (stale.length < BATCH_SIZE) break;
    }

    if (total > 0) this.logger.log(`Deleted ${total} stale guest users (older than ${days} days)`);
    return total;
  }
}
