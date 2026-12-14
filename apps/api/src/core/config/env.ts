import { z } from 'zod';

/**
 * A comma-separated list of browser origins (`scheme://host[:port]`, no path) allowed to call
 * the API cross-origin with cookies. Empty = no cross-origin access (production is same-origin
 * behind Nginx and the dev web app goes through the Vite proxy, so neither needs CORS).
 */
const originListSchema = z
  .string()
  .default('')
  .transform((value, ctx) => {
    const origins: string[] = [];
    // Origins are compared exactly by the CORS plugin, so normalise them (lower-case host, no slash).
    for (const raw of value.split(',')) {
      const entry = raw.trim();
      if (entry === '') continue;
      let url: URL;
      try {
        url = new URL(entry);
      } catch {
        ctx.addIssue({ code: 'custom', message: `"${entry}" is not a valid URL` });
        return z.NEVER;
      }
      const isOriginOnly =
        url.pathname === '/' &&
        url.search === '' &&
        url.hash === '' &&
        url.username === '' &&
        url.password === '';
      if (!['http:', 'https:'].includes(url.protocol) || !isOriginOnly) {
        ctx.addIssue({
          code: 'custom',
          message: `"${entry}" must be an origin like https://app.example.com (no path)`,
        });
        return z.NEVER;
      }
      origins.push(url.origin);
    }
    return origins;
  });

/**
 * The public origin of the web app (`scheme://host[:port]`, no path), e.g. `https://erp.example.com`.
 * Better Auth uses it as its base URL; the API is served from the same origin under `/api`.
 */
const originSchema = z.string().transform((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be an origin like https://erp.example.com' });
    return z.NEVER;
  }
  const isOriginOnly =
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '' &&
    url.username === '' &&
    url.password === '';
  if (!['http:', 'https:'].includes(url.protocol) || !isOriginOnly) {
    ctx.addIssue({
      code: 'custom',
      message: 'must be an origin like https://erp.example.com (no path)',
    });
    return z.NEVER;
  }
  return url.origin;
});

/**
 * Which proxy hops to trust for `X-Forwarded-For` (the client IP used by rate limits and logs).
 * `false` (default) = trust none; `true` = trust all; a number = trust that many hops.
 * Behind the production Nginx container set `1`, or every user shares Nginx's IP.
 */
const trustProxySchema = z
  .string()
  .default('false')
  .transform((value, ctx) => {
    const text = value.trim().toLowerCase();
    if (text === 'true') return true;
    if (text === 'false' || text === '') return false;
    if (/^\d{1,2}$/.test(text)) return Number(text);
    ctx.addIssue({ code: 'custom', message: 'must be true, false or a hop count (e.g. 1)' });
    return z.NEVER;
  });

/**
 * Environment variables the API needs. Parsed once at startup; the process exits
 * with a readable message when anything is missing or invalid (fail fast).
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    BETTER_AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    APP_URL: originSchema,
    FILE_STORAGE_DIR: z.string().min(1),
    /** Document PDFs rendered at the same time by this process (headless Chromium pages). */
    PDF_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
    WEB_ORIGIN: originListSchema,
    TRUST_PROXY: trustProxySchema,
    /** Requests one client (IP) may make per window, across all routes without their own limit. */
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
    /**
     * ZeptoMail (Zoho) Send Mail token, from Mail Agents → SMTP/API. Empty = email is not sent
     * (each email is logged as skipped), so development needs no account.
     */
    ZEPTOMAIL_TOKEN: z.string().trim().default(''),
    /** ZeptoMail's send endpoint for the account's region (India: api.zeptomail.in). */
    ZEPTOMAIL_API_URL: z
      .url({ protocol: /^https$/ })
      .default('https://api.zeptomail.in/v1.1/email'),
    /** Sender address on the domain verified in ZeptoMail (SPF + DKIM). Required with a token. */
    MAIL_FROM_ADDRESS: z.union([z.literal(''), z.email()]).default(''),
    MAIL_FROM_NAME: z.string().trim().min(1).max(100).default('Small ERP'),
  })
  .superRefine((env, ctx) => {
    if (env.ZEPTOMAIL_TOKEN !== '' && env.MAIL_FROM_ADDRESS === '') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_FROM_ADDRESS'],
        message: 'is required when ZEPTOMAIL_TOKEN is set',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Validates `source` (defaults to `process.env`) and returns a typed, frozen config. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Readonly<AppConfig> {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${problems}`);
  }
  return Object.freeze(result.data);
}
