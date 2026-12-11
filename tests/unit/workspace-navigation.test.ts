import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkspaceFrame } from '@athlete-panel/ui/workspace-frame';

const pages = [
  { path: '/calendar', title: 'Calendar' },
  { path: '/charts', title: 'Charts' },
];

function navigation(path: string, pluginsPending = false) {
  return renderToStaticMarkup(
    createElement(WorkspaceFrame, {
      pages,
      path,
      navigate: () => {},
      pluginsPending,
      children: null,
    }),
  );
}

function linkTo(markup: string, href: string) {
  return markup.match(new RegExp(`<a [^>]*href="${href}"[^>]*>`))![0];
}

describe('skip link and main content', () => {
  it('puts the skip link before the phone bar and the navigation', () => {
    const markup = navigation('/calendar');
    const skipLink = markup.indexOf('Skip to main content');
    expect(skipLink).toBeGreaterThan(-1);
    expect(skipLink).toBeLessThan(markup.indexOf('class="mobile-bar"'));
    expect(skipLink).toBeLessThan(markup.indexOf('Main navigation'));
  });

  it('points the skip link at the main content, which can take focus', () => {
    const markup = navigation('/calendar');
    expect(markup).toContain('<a href="#main" class="skip-link">');
    expect(markup).toMatch(/<main id="main" tabindex="-1" class="workspace-main">/);
  });
});

describe('current page in the navigation', () => {
  it('marks only the link of the open page', () => {
    const markup = navigation('/charts');
    expect(linkTo(markup, '/charts')).toContain('aria-current="page"');
    expect(linkTo(markup, '/calendar')).not.toContain('aria-current');
    expect(markup.match(/aria-current/g)).toHaveLength(1);
  });

  it('marks nothing for a page that is not in the navigation', () => {
    expect(navigation('/unknown')).not.toContain('aria-current');
  });
});

describe('Plugins dot', () => {
  it('is described in text without changing the link name', () => {
    const markup = navigation('/calendar', true);
    expect(linkTo(markup, '/plugins')).toContain('aria-describedby="plugins-pending"');
    expect(markup).toContain(
      '<span id="plugins-pending" class="sr-only">A plugin change is waiting</span>',
    );
    expect(markup).toMatch(/<span>Plugins<\/span><span class="nav-dot"><\/span><\/a>/);
  });

  it('has no description when nothing is pending', () => {
    const markup = navigation('/calendar');
    expect(linkTo(markup, '/plugins')).not.toContain('aria-describedby');
    expect(markup).not.toContain('plugins-pending');
  });
});
