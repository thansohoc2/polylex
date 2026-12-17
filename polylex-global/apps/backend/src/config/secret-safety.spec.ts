import { findUnsafeSecrets } from './secret-safety';

describe('findUnsafeSecrets', () => {
  it('accepts distinct random secrets', () => {
    expect(
      findUnsafeSecrets({
        JWT_ACCESS_SECRET: 'a'.repeat(48),
        JWT_REFRESH_SECRET: 'b'.repeat(48),
      }),
    ).toEqual([]);
  });

  it('flags placeholder secrets from .env.example', () => {
    const problems = findUnsafeSecrets({
      JWT_ACCESS_SECRET: 'change-me-access-secret-at-least-32-chars',
      JWT_REFRESH_SECRET: 'b'.repeat(48),
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('JWT_ACCESS_SECRET');
  });

  it('flags secrets that were committed to git', () => {
    const problems = findUnsafeSecrets({
      JWT_ACCESS_SECRET: 'a'.repeat(48),
      JWT_REFRESH_SECRET: '292Qaiq0LsMnic7qDFEBjttFxPxl9LjjgMrUPFk8',
    });
    expect(problems[0]).toContain('committed to git');
  });

  it('flags identical access and refresh secrets', () => {
    const same = 'x'.repeat(48);
    expect(findUnsafeSecrets({ JWT_ACCESS_SECRET: same, JWT_REFRESH_SECRET: same })).toContain(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.',
    );
  });
});
