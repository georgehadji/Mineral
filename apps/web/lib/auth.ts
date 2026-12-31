import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { allowSignInAttempt, clearSignInAttempts, userForAccount } from '@mineral/db';
import { authTables } from './auth-options';
import { pool } from './pool';

/**
 * Better Auth, minimal (report J.9): email and password, nothing else.
 *
 * Research state is global -- every claim, thesis and valuation is shared, and
 * reading one needs no account. What an account is for here is the one thing a
 * visitor must not be able to do: start a run, which spends money on model
 * calls and writes rows. So the session guards the write and nothing else, and
 * the read models stay public.
 *
 * That only holds if an account cannot be had for the asking. Sign-up is
 * closed; the operator creates accounts with `pnpm user add`, which also links
 * them to the `core.users` row that `research.runs.user_id` refers to. The two
 * tables stay separate, joined by that id and not by a foreign key, so an
 * upgrade of one cannot force a migration of the other.
 *
 * Everything here is reached over HTTP. The rate limiter runs on requests, so
 * calling `auth.api.signInEmail` from a server action would walk around it.
 */
const ipHeader = process.env.MINERAL_CLIENT_IP_HEADER?.trim();

const attemptedEmail = (body: unknown): string | null => {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email : null;
};

export const auth = betterAuth({
  ...authTables,
  database: pool,
  baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: { enabled: true, disableSignUp: true },
  rateLimit: { enabled: true, storage: 'database', modelName: 'auth_rate_limits' },
  advanced: ipHeader ? { ipAddress: { ipAddressHeaders: [ipHeader] } } : {},
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return;
      const email = attemptedEmail(ctx.body);
      if (email && !(await allowSignInAttempt(pool, email))) {
        throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many attempts for this account.' });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email' || !ctx.context.newSession) return;
      await clearSignInAttempts(pool, ctx.context.newSession.user.email);
    }),
  },
  databaseHooks: {
    session: {
      create: {
        // An account from before approval existed gets no session until the
        // operator links it.
        before: async (session) => {
          if (await userForAccount(pool, session.userId)) return;
          throw new APIError('FORBIDDEN', { message: 'This account has not been approved.' });
        },
      },
    },
  },
  plugins: [nextCookies()],
});
