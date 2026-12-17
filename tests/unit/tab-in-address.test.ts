import { describe, expect, it } from 'vitest';
import { addressWithTab, tabFromSearch } from '../../packages/ui/src/hooks/use-tab-in-address';

const tabs = ['course', 'preparation', 'review'] as const;

describe('tab in the page address', () => {
  it('opens the tab named in the address', () => {
    expect(tabFromSearch(tabs, '?race=abc&tab=review')).toBe('review');
  });

  it('opens the tab that replaced a renamed one', () => {
    const renamedTabs = { nutrition: 'preparation' } as const;
    expect(tabFromSearch(tabs, '?race=abc&tab=nutrition', renamedTabs)).toBe('preparation');
    expect(tabFromSearch(tabs, '?tab=review', renamedTabs)).toBe('review');
    expect(tabFromSearch(tabs, '?tab=unknown', renamedTabs)).toBe('course');
    expect(tabFromSearch(tabs, '?tab=constructor', renamedTabs)).toBe('course');
  });

  it('opens the first tab when the address names no tab or an unknown one', () => {
    expect(tabFromSearch(tabs, '')).toBe('course');
    expect(tabFromSearch(tabs, '?tab=nutrition')).toBe('course');
    expect(tabFromSearch(tabs, '?tab=')).toBe('course');
  });

  it('writes a chosen tab and keeps the other parameters', () => {
    expect(addressWithTab('http://app.test/races?race=abc', tabs, 'preparation')).toBe(
      '/races?race=abc&tab=preparation',
    );
    expect(addressWithTab('http://app.test/races?race=abc&tab=review', tabs, 'preparation')).toBe(
      '/races?race=abc&tab=preparation',
    );
  });

  it('removes the parameter when the first tab is chosen', () => {
    expect(addressWithTab('http://app.test/races?race=abc&tab=review', tabs, 'course')).toBe(
      '/races?race=abc',
    );
    expect(addressWithTab('http://app.test/settings?tab=review', tabs, 'course')).toBe('/settings');
  });
});
