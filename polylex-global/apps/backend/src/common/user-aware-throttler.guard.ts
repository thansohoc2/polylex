import { ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ThrottlerGenerateKeyFunction,
  ThrottlerGetTrackerFunction,
  ThrottlerGuard,
  ThrottlerOptions,
} from '@nestjs/throttler';

type Req = {
  ip?: string;
  ips?: string[];
  headers?: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
  originalUrl?: string;
  url?: string;
};

const CREDENTIAL_ROUTES = ['/auth/login', '/auth/register'];
const jwt = new JwtService();

/** Name of the throttler that always counts per client IP (flood guard). */
export const IP_THROTTLER = 'ip';

export function clientIp(req: Req): string {
  return req.ips?.length ? req.ips[0] : req.ip ?? 'unknown';
}

/**
 * Rate-limit key for the per-identity ("default") throttler.
 *
 * Vietnamese mobile carriers put many subscribers behind one public IP
 * (CGNAT), so a pure per-IP limit would throttle unrelated real users
 * together. Instead:
 * - authenticated requests (valid access token) are limited per user;
 * - login/register are limited per IP + email, so guessing one account's
 *   password is stopped without blocking other people on the same IP;
 * - everything else falls back to the client IP.
 * The separate "ip" throttler still caps total volume per IP.
 */
export function throttleKey(req: Req, accessSecret: string | undefined): string {
  const ip = clientIp(req);

  const auth = req.headers?.authorization;
  const header = Array.isArray(auth) ? auth[0] : auth;
  if (header?.startsWith('Bearer ') && accessSecret) {
    try {
      const payload = jwt.verify<{ sub?: string }>(header.slice(7), { secret: accessSecret });
      if (payload?.sub) return `user:${payload.sub}`;
    } catch {
      // invalid or expired token: fall through to IP
    }
  }

  const url = req.originalUrl ?? req.url ?? '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (email && CREDENTIAL_ROUTES.some((route) => url.includes(route))) {
    return `ip:${ip}:email:${email}`;
  }

  return `ip:${ip}`;
}

@Injectable()
export class UserAwareThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return throttleKey(req as Req, process.env.JWT_ACCESS_SECRET);
  }

  protected async handleRequest(
    context: ExecutionContext,
    limit: number,
    ttl: number,
    throttler: ThrottlerOptions,
    getTracker: ThrottlerGetTrackerFunction,
    generateKey: ThrottlerGenerateKeyFunction,
  ): Promise<boolean> {
    const tracker: ThrottlerGetTrackerFunction =
      throttler.name === IP_THROTTLER ? async (req) => `ip:${clientIp(req as Req)}` : getTracker;
    return super.handleRequest(context, limit, ttl, throttler, tracker, generateKey);
  }
}
