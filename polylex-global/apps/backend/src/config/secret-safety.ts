const PLACEHOLDER_MARKERS = ['change-me', 'changeme', 'your-secret', 'replace-me'];

// Prefixes of JWT secrets that were committed to git in .env.deploy.example.
// Anyone with repo access can forge tokens with them, so they must be rotated.
const LEAKED_SECRET_PREFIXES = ['Bp5R4X8ZC_qGdJSa', '292Qaiq0LsMnic7q'];

const JWT_SECRET_KEYS = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const;

/**
 * Returns a human-readable problem for every JWT secret that is a placeholder
 * or a value known to be public. Empty when all secrets look safe.
 */
export function findUnsafeSecrets(env: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  for (const key of JWT_SECRET_KEYS) {
    const value = env[key] ?? '';
    const lower = value.toLowerCase();
    if (LEAKED_SECRET_PREFIXES.some((prefix) => value.startsWith(prefix))) {
      problems.push(
        `${key} matches a secret that was committed to git. Rotate it now (openssl rand -base64 48).`,
      );
    } else if (PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker))) {
      problems.push(`${key} is still a placeholder value. Set a random secret (openssl rand -base64 48).`);
    }
  }
  if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.');
  }
  return problems;
}
