import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const MINIMUM_TEXT_CONTRAST = 4.5;
const CALENDAR_CARD_KINDS = ['completed', 'partial', 'planned', 'note', 'injury', 'sleep'];

function readColorTokens(css: string, selector: string) {
  const block = css.slice(css.indexOf(selector));
  const body = block.slice(block.indexOf('{') + 1, block.indexOf('}'));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6})\s*;/gi)].map((match) => [match[1], match[2]]),
  );
}

function readLightDarkTokens(css: string) {
  return Object.fromEntries(
    [...css.matchAll(/--([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)].map(
      (match) => [match[1], { light: match[2], dark: match[3] }],
    ),
  );
}

function relativeLuminance(hex: string) {
  const sixDigits =
    hex.length === 4 ? `#${[...hex.slice(1)].map((digit) => digit + digit).join('')}` : hex;
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(sixDigits.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first: string, second: string) {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

const globalStyles = readFileSync('apps/web/app/globals.css', 'utf8');
const darkTokens = readColorTokens(globalStyles, ':root {');
const lightTokens = readColorTokens(globalStyles, ":root[data-theme='light']");
const calendarTokens = readLightDarkTokens(readFileSync('plugins/calendar/cards.css', 'utf8'));
const themes = [
  {
    name: 'light',
    tokens: { ...darkTokens, ...lightTokens },
    side: 'light' as const,
    inkSurfaces: ['bg', 'surface', 'surface-raised', 'accent-soft'],
  },
  {
    name: 'dark',
    tokens: darkTokens,
    side: 'dark' as const,
    inkSurfaces: ['bg', 'surface', 'surface-raised'],
  },
];
const smallOrangeTextSelectors = [
  '.eyebrow',
  ".plugin-status[data-tone='pending']",
  '.week-summary-legend a',
  '.inspector-frame .inspector-plan a',
];

describe('text contrast in both themes', () => {
  for (const { name, tokens, inkSurfaces } of themes) {
    it(`keeps plugin metadata and warnings readable in ${name}`, () => {
      for (const ink of ['muted', 'danger', 'success']) {
        for (const surface of ['surface', 'surface-raised']) {
          expect(
            contrastRatio(tokens[ink], tokens[surface]),
            `${ink} on ${surface}`,
          ).toBeGreaterThanOrEqual(MINIMUM_TEXT_CONTRAST);
        }
      }
    });
    it(`keeps small orange text readable on every ${name} surface`, () => {
      for (const surface of inkSurfaces) {
        expect(
          contrastRatio(tokens['accent-ink'], tokens[surface]),
          `accent-ink on ${surface}`,
        ).toBeGreaterThanOrEqual(MINIMUM_TEXT_CONTRAST);
      }
    });
  }

  for (const { name, side } of themes) {
    it(`keeps each calendar card ink readable on its fill in the ${name} theme`, () => {
      for (const kind of CALENDAR_CARD_KINDS) {
        expect(
          contrastRatio(
            calendarTokens[`calendar-${kind}-ink`][side],
            calendarTokens[`calendar-${kind}-fill`][side],
          ),
          `${kind} ink on ${kind} fill`,
        ).toBeGreaterThanOrEqual(MINIMUM_TEXT_CONTRAST);
      }
    });
  }

  it('writes small orange text with the ink token, not the fill token', () => {
    const stylesheets = [
      'apps/web/app/globals.css',
      'packages/ui/src/styles/plugins.css',
      'plugins/calendar/weekly-summary.css',
      'plugins/training/inspector.css',
    ]
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    for (const selector of smallOrangeTextSelectors) {
      const rule = new RegExp(
        `^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`,
        'm',
      );
      expect(stylesheets.match(rule)?.[1], selector).toMatch(/(^|\s)color: var\(--accent-ink\);/);
    }
  });
});
