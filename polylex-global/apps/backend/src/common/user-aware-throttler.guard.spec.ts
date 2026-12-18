import { JwtService } from '@nestjs/jwt';
import { throttleKey } from './user-aware-throttler.guard';
import { GuestCleanupScheduler } from '../modules/users/guest-cleanup.scheduler';

const SECRET = 's'.repeat(40);
const token = new JwtService().sign({ sub: 'user-123' }, { secret: SECRET, expiresIn: '5m' });

describe('throttleKey', () => {
  it('limits authenticated requests per user, not per shared carrier IP', () => {
    expect(throttleKey({ ip: '100.64.0.1', headers: { authorization: `Bearer ${token}` } }, SECRET)).toBe(
      'user:user-123',
    );
  });

  it('falls back to IP for invalid or forged tokens', () => {
    const forged = new JwtService().sign({ sub: 'victim' }, { secret: 'x'.repeat(40) });
    expect(throttleKey({ ip: '1.2.3.4', headers: { authorization: `Bearer ${forged}` } }, SECRET)).toBe(
      'ip:1.2.3.4',
    );
    expect(throttleKey({ ip: '1.2.3.4', headers: { authorization: 'Bearer nope' } }, SECRET)).toBe('ip:1.2.3.4');
  });

  it('keys login attempts by IP + normalised email', () => {
    expect(
      throttleKey({ ip: '1.2.3.4', originalUrl: '/api/v1/auth/login', body: { email: ' A@B.com ' } }, SECRET),
    ).toBe('ip:1.2.3.4:email:a@b.com');
  });

  it('uses the proxied client IP when present', () => {
    expect(throttleKey({ ip: '10.0.0.2', ips: ['203.0.113.9', '10.0.0.2'] }, SECRET)).toBe('ip:203.0.113.9');
  });
});

describe('GuestCleanupScheduler', () => {
  function setup(enabled: boolean, pages: { id: string }[][]) {
    const prisma = {
      user: {
        findMany: jest.fn().mockImplementation(async () => pages.shift() ?? []),
        deleteMany: jest.fn().mockImplementation(async ({ where }) => ({ count: where.id.in.length })),
      },
    };
    const config = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key === 'GUEST_CLEANUP_ENABLED' ? enabled : key === 'GUEST_RETENTION_DAYS' ? 30 : fallback,
      ),
    };
    return { job: new GuestCleanupScheduler(prisma as any, config as any), prisma };
  }

  it('does nothing unless explicitly enabled', async () => {
    const { job, prisma } = setup(false, [[{ id: 'g1' }]]);
    expect(await job.handle()).toBe(0);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('only targets old, inactive guests without path templates', async () => {
    const { job, prisma } = setup(true, [[{ id: 'g1' }, { id: 'g2' }]]);
    const now = new Date('2026-12-18T00:00:00Z');
    expect(await job.purge(now)).toBe(2);
    const where = prisma.user.findMany.mock.calls[0][0].where;
    const cutoff = new Date('2026-11-18T00:00:00Z');
    expect(where).toEqual({
      email: { endsWith: '@polylex.guest' },
      createdAt: { lt: cutoff },
      reviewHistories: { none: { reviewedAt: { gte: cutoff } } },
      pathTemplates: { none: {} },
    });
  });
});
