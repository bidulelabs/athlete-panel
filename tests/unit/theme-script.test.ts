import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applySavedThemeScript, themeStorageKey } from '@athlete-panel/ui/theme';

function themeAfterScript(getItem: (key: string) => string | null) {
  const documentElement = { dataset: { theme: 'dark' } };
  runInNewContext(applySavedThemeScript, {
    localStorage: { getItem },
    document: { documentElement },
  });
  return documentElement.dataset.theme;
}

describe('saved theme script', () => {
  it('applies the theme saved under the storage key', () => {
    expect(themeAfterScript((key) => (key === themeStorageKey ? 'light' : null))).toBe('light');
  });

  it('keeps dark when no theme is saved', () => {
    expect(themeAfterScript(() => null)).toBe('dark');
  });

  it('keeps dark without throwing when device storage is blocked', () => {
    expect(
      themeAfterScript(() => {
        throw new DOMException('Storage is blocked.', 'SecurityError');
      }),
    ).toBe('dark');
  });
});
