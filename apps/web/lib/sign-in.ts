export type Field = 'email' | 'password';
export type Problems = Partial<Record<Field, string>>;

/** What is wrong with one field, in words that say how to fix it. */
export function problemWith(field: Field, value: string): string | undefined {
  if (field === 'password') return value ? undefined : 'Enter your password.';
  if (!value.trim()) return 'Enter your email address.';
  return /^\S+@\S+$/.test(value.trim())
    ? undefined
    : 'This email address is not complete. It should look like name@example.com.';
}
