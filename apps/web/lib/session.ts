import { headers } from 'next/headers';
import { localOperator, userForAccount } from '@mineral/db';
import { auth } from './auth';
import { pool } from './pool';

export interface Viewer {
  /** Better Auth's own id. Not a domain id. */
  authUserId: string;
  email: string;
  name: string;
  /** The `core.users` row, which is what `research.runs.user_id` refers to. */
  userId: string;
  /** True when MINERAL_LOCAL_OPERATOR granted this, not a signed-in session. */
  local: boolean;
}

/**
 * The signed-in viewer, or null. Reading is public, so every page calls this
 * and renders either way; only the run trigger insists on a result.
 *
 * MINERAL_LOCAL_OPERATOR disconnects the sign-in instead of removing it. On a
 * single machine there is nobody to tell apart: the account exists to stop an
 * anonymous visitor spending money on model calls (see lib/auth.ts), and a
 * localhost app with one person at it has no anonymous visitor. Setting it
 * names that person, so runs are still attributed to a real core.users row
 * rather than to nobody. Better Auth stays wired and takes the session path
 * back the moment the variable is unset -- so this is opt-in, and an
 * environment that forgets to set it is guarded, not open. A production build
 * ignores it: that is the build other people can reach.
 */
export async function currentViewer(): Promise<Viewer | null> {
  const operator =
    process.env.NODE_ENV === 'production' ? undefined : process.env.MINERAL_LOCAL_OPERATOR?.trim();
  if (operator) {
    return {
      authUserId: 'local-operator',
      email: operator,
      name: operator,
      userId: await localOperator(pool, operator),
      local: true,
    };
  }

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const userId = await userForAccount(pool, session.user.id);
  if (!userId) return null;
  return {
    authUserId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    userId,
    local: false,
  };
}
