import { describe, expect, it } from 'vitest';
import { stamp } from './format';
import { problemWith } from './sign-in';

describe('stamp', () => {
  it('reads the zone the database wrote instead of dropping it', () => {
    expect(stamp('2027-01-01 16:42:49.123+02')).toBe('1 Jan 2027, 14:42 UTC');
    expect(stamp('2027-01-01 20:12:00+05:30')).toBe('1 Jan 2027, 14:42 UTC');
    expect(stamp('2027-01-01T14:42:49.123Z')).toBe('1 Jan 2027, 14:42 UTC');
  });
  it('shows a dash for a missing time', () => expect(stamp(null)).toBe('--'));
});

describe('problemWith', () => {
  it('accepts a usable email and password', () => {
    expect(problemWith('email', ' name@example.com ')).toBeUndefined();
    expect(problemWith('password', ' ')).toBeUndefined();
  });
  it('says what is missing', () => {
    expect(problemWith('email', '')).toMatch(/Enter/);
    expect(problemWith('email', 'name')).toMatch(/name@example.com/);
    expect(problemWith('password', '')).toMatch(/Enter/);
  });
});
