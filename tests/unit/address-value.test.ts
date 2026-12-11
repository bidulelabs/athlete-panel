import { describe, expect, it } from 'vitest';
import { addressWithValue } from '../../packages/ui/src/hooks/use-address-value';

describe('value in the page address', () => {
  it('writes a chosen value and keeps the other parameters', () => {
    expect(addressWithValue('http://app.test/activities', 'sport', 'running', 'all')).toBe(
      '/activities?sport=running',
    );
    expect(addressWithValue('http://app.test/activities?q=ride', 'sport', 'running', 'all')).toBe(
      '/activities?q=ride&sport=running',
    );
  });

  it('replaces the value already in the address', () => {
    expect(
      addressWithValue(
        'http://app.test/activities?sport=cycling&q=ride',
        'sport',
        'running',
        'all',
      ),
    ).toBe('/activities?sport=running&q=ride');
  });

  it('removes the parameter when the value is the fallback', () => {
    expect(
      addressWithValue('http://app.test/activities?sport=cycling', 'sport', 'all', 'all'),
    ).toBe('/activities');
    expect(addressWithValue('http://app.test/activities?q=ride', 'q', '', '')).toBe('/activities');
  });

  it('escapes what the owner typed', () => {
    expect(addressWithValue('http://app.test/activities', 'q', 'a&b=c #1', '')).toBe(
      '/activities?q=a%26b%3Dc+%231',
    );
  });
});
