import { describe, expect, it } from 'vitest';
import { readTheme, toggled } from './theme';

describe('theme', () => {
  it('accepts only the two themes from the cookie', () => {
    expect(readTheme('dark')).toBe('dark');
    expect(readTheme('light')).toBe('light');
    expect(readTheme('"><script>')).toBeUndefined();
    expect(readTheme(undefined)).toBeUndefined();
  });

  it('stores a choice that differs from the system, and drops one that matches it', () => {
    expect(toggled('light', 'light')).toEqual({ show: 'dark', store: 'dark' });
    expect(toggled('dark', 'light')).toEqual({ show: 'light', store: undefined });
    expect(toggled('dark', 'dark')).toEqual({ show: 'light', store: 'light' });
  });
});
