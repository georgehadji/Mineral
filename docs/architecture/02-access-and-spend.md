# Access and spend

Decision record. The audit of `24c6d79` found that anyone could create an
account, start any number of runs, and act as an existing user by registering
that person's address.

1. **Accounts are created by the operator**, with `pnpm user`. Sign-up over HTTP
   is closed. An allow-list of addresses was rejected: with no mail provider an
   address cannot be verified, so a stranger could register an allowed one first.
2. **An account reaches `core.users` through `auth_user_id`**, written when the
   operator approves it, never through a matching email. There is still no
   foreign key, so Better Auth's tables can change without migrating the domain.
3. **Auth is called over HTTP only.** Better Auth limits requests; a server
   action calling `auth.api.signInEmail` skips the limiter. Attempts are also
   counted per address in `auth_sign_in_attempts`, since an attacker can change IP.
4. **Runs are admitted in the transaction that creates them**
   (`packages/research/src/admission.ts` decides, `packages/db` counts): one
   active and ten a day per person.
5. **The daily budget is enforced at the model call**, not at the start of a run,
   because one run is many calls. Each call reserves the most it could cost in
   `research.spend_ledger` and settles to what the provider reports. A call whose
   cost never became known keeps its reservation. The price ceilings in
   `packages/ai` exist only for that reservation and are never recorded as cost.
