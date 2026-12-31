'use client';

import { useState, type FormEvent } from 'react';

const MESSAGES: Record<number, string> = {
  // Deliberately not saying which half was wrong.
  401: 'That email and password do not match.',
  403: 'This account has not been approved yet.',
  429: 'Too many attempts. Wait a while, then try again.',
};

/** Posts to the auth endpoint itself, because that is where attempts are limited. */
export function SignInForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      if (response.ok) {
        window.location.assign('/');
        return;
      }
      setError(MESSAGES[response.status] ?? 'Signing in failed. Try again.');
    } catch {
      setError('The server did not answer. Try again.');
    }
    setPending(false);
  }

  return (
    // `method` matters only before the script loads: a form sent then must not
    // put the password in the address bar.
    <form method="post" onSubmit={submit}>
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="email" required />
      <label htmlFor="password">Password</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required />
      <p style={{ marginTop: 14 }}>
        <button type="submit" disabled={pending}>
          Sign in
        </button>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
