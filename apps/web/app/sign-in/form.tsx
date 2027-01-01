'use client';

import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { problemWith, type Field, type Problems } from '../../lib/sign-in';

const MESSAGES: Record<number, string> = {
  // Deliberately not saying which half was wrong.
  401: 'That email and password do not match. Check both, then try again.',
  403: 'This account has not been approved yet. Ask the person who runs Mineral to approve it.',
  429: 'Too many attempts. Wait a while, then try again.',
};

/** Posts to the auth endpoint itself, because that is where attempts are limited. */
export function SignInForm() {
  const [refused, setRefused] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  /** What the last press of the button found. Fixing a field does not move this box. */
  const [listed, setListed] = useState<Problems>({});
  const [tries, setTries] = useState(0);
  const [pending, setPending] = useState(false);
  const [shown, setShown] = useState(false);
  const summary = useRef<HTMLDivElement>(null);

  // Every failed press moves the focus to what went wrong.
  useEffect(() => {
    if (tries > 0) summary.current?.focus();
  }, [tries]);

  function check(event: FocusEvent<HTMLInputElement>) {
    const { name, value } = event.currentTarget;
    const field = name as Field;
    // Passing through an empty field is not a mistake yet.
    if (!value && !problems[field]) return;
    setProblems((before) => ({ ...before, [field]: problemWith(field, value) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const found: Problems = {
      email: problemWith('email', email),
      password: problemWith('password', password),
    };
    setRefused(null);
    setProblems(found);
    setListed(found);
    if (found.email || found.password) {
      setTries((n) => n + 1);
      return;
    }
    setShown(false);
    setPending(true);
    let answer = 'The server did not answer. Check that it is running, then try again.';
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (response.ok) {
        window.location.assign('/');
        return;
      }
      answer = MESSAGES[response.status] ?? 'Signing in failed. Try again.';
    } catch {
      // No answer at all, which is what it already says.
    }
    setRefused(answer);
    setTries((n) => n + 1);
    setPending(false);
  }

  const wrong = (['email', 'password'] as const).filter((field) => listed[field]);
  const described = (field: Field) =>
    problems[field]
      ? { 'aria-invalid': true, 'aria-describedby': `${field}-problem` }
      : {};
  const problem = (field: Field) =>
    problems[field] && (
      <p id={`${field}-problem`} className="error">
        {problems[field]}
      </p>
    );

  return (
    // `method` matters only before the script loads: a form sent then must not
    // put the password in the address bar.
    <form method="post" onSubmit={submit} noValidate>
      {(refused || wrong.length > 0) && (
        <div ref={summary} className="problems" role="alert" tabIndex={-1}>
          <p>
            <strong>{refused ?? 'Fix this before signing in:'}</strong>
          </p>
          {!refused && (
            <ul>
              {wrong.map((field) => (
                <li key={field}>
                  <a
                    href={`#${field}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document.getElementById(field)?.focus();
                    }}
                  >
                    {listed[field]}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="sub">Both fields are required.</p>
      <label htmlFor="email">
        Email <span aria-hidden="true">*</span>
      </label>
      <input
        id="email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        onBlur={check}
        {...described('email')}
      />
      {problem('email')}
      <label htmlFor="password">
        Password <span aria-hidden="true">*</span>
      </label>
      <div className="with-button">
        <input
          id="password"
          name="password"
          type={shown ? 'text' : 'password'}
          autoComplete="current-password"
          required
          onBlur={check}
          {...described('password')}
        />
        <button
          type="button"
          className="quiet"
          aria-label={shown ? 'Hide password' : 'Show password'}
          onClick={() => setShown(!shown)}
        >
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {problem('password')}
      <p>
        <button type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </p>
    </form>
  );
}
