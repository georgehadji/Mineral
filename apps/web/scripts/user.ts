import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { betterAuth } from 'better-auth';
import { createPool, linkAccount, unlinkAccount } from '@mineral/db';
import { authTables } from '../lib/auth-options.ts';

/**
 * The only way an account comes to exist.
 *
 *   pnpm user add someone@example.com       # asks for a password
 *   pnpm user approve someone@example.com   # an account from before approval
 *   pnpm user remove someone@example.com    # ends its sessions, keeps its runs
 *   pnpm user list
 *
 * The app's own instance has sign-up closed. This one opens it, in a process
 * that only someone with the database URL can run.
 */
const [command, rawEmail] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
if (!command || !['add', 'approve', 'remove', 'list'].includes(command) || (command !== 'list' && !email)) {
  console.error('usage: pnpm user add|approve|remove <email> | pnpm user list');
  process.exit(2);
}

/** Read without echo from a terminal, or as one line from a pipe. */
async function readPassword(): Promise<string> {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = Boolean(process.stdin.isTTY);
  if (terminal) process.stdout.write('Password (at least 8 characters): ');
  const lines = createInterface({ input: process.stdin, output: silent, terminal });
  try {
    for await (const line of lines) return line;
    return '';
  } finally {
    lines.close();
    if (terminal) process.stdout.write('\n');
  }
}

const pool = createPool();
try {
  const existing = email
    ? (await pool.query<{ id: string }>(`select id from public.auth_users where email = $1`, [email])).rows[0]
    : undefined;

  if (command === 'list') {
    const { rows } = await pool.query<{ email: string; approved: boolean; created: string }>(
      `select a.email, u.id is not null as approved, a."createdAt"::date::text as created
         from public.auth_users a left join core.users u on u.auth_user_id = a.id
        order by a."createdAt"`,
    );
    for (const row of rows) {
      console.log(`${row.approved ? 'approved    ' : 'not approved'}  ${row.created}  ${row.email}`);
    }
    if (rows.length === 0) console.log('no accounts');
  } else if (command === 'add') {
    if (existing) throw new Error(`${email} already has an account; pnpm user approve links it`);
    const auth = betterAuth({
      ...authTables,
      database: pool,
      baseURL: 'http://localhost',
      secret: process.env.BETTER_AUTH_SECRET,
      emailAndPassword: { enabled: true, autoSignIn: false },
    });
    await auth.api.signUpEmail({ body: { email: email!, password: await readPassword(), name: email! } });
    // Read back rather than taken from the response, which hides ids by design.
    const { rows } = await pool.query<{ id: string }>(`select id from public.auth_users where email = $1`, [email]);
    await linkAccount(pool, email!, rows[0]!.id);
    console.log(`${email} can sign in and start runs`);
  } else if (!existing) {
    throw new Error(`no account for ${email}`);
  } else if (command === 'approve') {
    await linkAccount(pool, email!, existing.id);
    console.log(`${email} is approved`);
  } else {
    await unlinkAccount(pool, existing.id);
    // Sessions and credentials go with it, by the foreign keys on those tables.
    await pool.query(`delete from public.auth_users where id = $1`, [existing.id]);
    console.log(`${email} is removed`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
