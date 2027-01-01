import type { Say } from './lang';

export type Field = 'email' | 'password';
export type Problems = Partial<Record<Field, string>>;

/** What is wrong with one field, in words that say how to fix it. */
export function problemWith(field: Field, value: string, t: Say): string | undefined {
  if (field === 'password') return value ? undefined : t('Enter your password.', 'Γράψε τον κωδικό σου.');
  if (!value.trim()) return t('Enter your email address.', 'Γράψε το email σου.');
  return /^\S+@\S+$/.test(value.trim())
    ? undefined
    : t(
      'This email address is not complete. It should look like name@example.com.',
      'Αυτό το email δεν είναι πλήρες. Πρέπει να μοιάζει με name@example.com.',
    );
}
