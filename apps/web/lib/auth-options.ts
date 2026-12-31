import type { BetterAuthOptions } from 'better-auth';

/**
 * What the app and the user CLI have to agree on: which tables hold the
 * accounts. Everything about who may reach them is in auth.ts.
 */
export const authTables = {
  user: { modelName: 'auth_users' },
  session: { modelName: 'auth_sessions' },
  account: { modelName: 'auth_accounts' },
  verification: { modelName: 'auth_verifications' },
} satisfies BetterAuthOptions;
