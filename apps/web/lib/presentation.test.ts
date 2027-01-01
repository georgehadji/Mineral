import { describe, expect, it } from 'vitest';
import { stamp } from './format';
import { problemWith } from './sign-in';
import { readLang, sayIn } from './lang';

const english = sayIn('en');

describe('language', () => {
  it('accepts only the two languages from the cookie, and starts in English', () => {
    expect(['el', 'en', undefined, '\"><script>'].map(readLang)).toEqual(['el', 'en', 'en', 'en']);
  });
});

describe('stamp', () => {
  it('reads the zone the database wrote instead of dropping it', () => {
    expect(stamp('2027-01-01 16:42:49.123+02', 'en')).toBe('1 Jan 2027, 14:42 UTC');
    expect(stamp('2027-01-01 20:12:00+05:30', 'en')).toBe('1 Jan 2027, 14:42 UTC');
    expect(stamp('2027-01-01T14:42:49.123Z', 'en')).toBe('1 Jan 2027, 14:42 UTC');
  });
  it('shows a dash for a missing time', () => expect(stamp(null, 'en')).toBe('--'));
});

describe('problemWith', () => {
  it('accepts a usable email and password', () => {
    expect(problemWith('email', ' name@example.com ', english)).toBeUndefined();
    expect(problemWith('password', ' ', english)).toBeUndefined();
  });
  it('says what is missing', () => {
    expect(problemWith('email', '', english)).toMatch(/Enter/);
    expect(problemWith('email', 'name', english)).toMatch(/name@example.com/);
    expect(problemWith('password', '', english)).toMatch(/Enter/);
  });
});
