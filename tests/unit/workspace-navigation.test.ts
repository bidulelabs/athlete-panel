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
    expect(markup).toMatch(/<span>Settings<\/span><span class="nav-dot"><\/span><\/a>/);
  });

  it('has no description when nothing is pending', () => {
    const markup = navigation('/calendar');
    expect(linkTo(markup, '/plugins')).not.toContain('aria-describedby');
    expect(markup).not.toContain('plugins-pending');
  });
});

describe('workspace destinations', () => {
  const render = (paths: string[], path: string) =>
    renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        pages: paths.map((path) => ({ path, title: path.slice(1), pluginId: path.slice(1) })),
        path,
        navigate: () => {},
        children: null,
        renderFact: (page) =>
          ['/races', '/health', '/garmin'].includes(page.path) ? 'Fact for ' + page.pluginId : null,
      }),
    );
  it('omits empty groups, keeps shell management and does not duplicate a single page', () => {
    const empty = render([], '/charts');
    expect(empty).not.toMatch(/Season|Progress|Assistant|workspace-pages/);
    expect(empty).toContain('href="/plugins"');
    const one = render(['/health', '/races', '/activities'], '/health');
    expect(one).not.toContain('workspace-pages');
    expect(linkTo(one, '/health')).toContain('aria-current="page"');
    expect(one).toContain('Progress');
    expect(one).toContain('Fact for health');
    expect(one).toContain('Season');
    expect(one).toContain('Calendar');
  });
  it('uses the directory for Settings and keeps tools reachable if the directory is missing', () => {
    const sources = ['/apple-health', '/garmin'];
    for (const path of ['/settings', '/plugins', ...sources]) {
      const markup = render(['/settings', ...sources], path);
      expect(linkTo(markup, '/settings')).toContain('aria-current="page"');
      expect(markup).not.toMatch(/workspace-pages|Settings pages|Overview/);
      expect(markup).toContain('Fact for garmin');
    }
    const fallback = render(sources, '/apple-health');
    expect(linkTo(fallback, '/apple-health')).toContain('aria-current="page"');
    expect(linkTo(fallback, '/plugins')).not.toContain('aria-current');
    expect(fallback).toContain('href="/garmin"');
    expect(fallback).not.toContain('workspace-pages');
  });

  it('orders groups independently of providers and retains unknown tools once', () => {
    const paths = [
      '/races',
      '/health',
      '/charts',
      '/plans',
      '/settings',
      '/garmin',
      '/trainer',
      '/my-tool',
      '/my-tool',
    ];
    const nav = render(paths, '/health');
    expect(linkTo(nav, '/charts')).toContain('aria-current="page"');
    expect(nav).toContain('Progress pages');
    expect(nav).toContain('Health &amp; Recovery');
    expect(nav).toContain('Training');
    for (const provider of ['races', 'health', 'garmin']) {
      expect(nav).toContain('Fact for ' + provider);
      expect(linkTo(nav, '/' + provider)).toContain('class="fact-link"');
    }
    expect(nav.match(/href="\/my-tool"/g)).toHaveLength(1);
    expect(nav.indexOf('href="/trainer"')).toBeLessThan(nav.indexOf('href="/my-tool"'));
    expect(
      render(
        paths.filter((p) => p !== '/health'),
        '/charts',
      ),
    ).not.toMatch(/Fact for health|href="\/health"|workspace-pages/);
  });
});

describe('deployment identity', () => {
  const render = (options: { publicDemo?: boolean; offline?: boolean }) =>
    renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        ...options,
        pages,
        path: '/calendar',
        navigate: () => {},
        children: null,
      }),
    );

  it('distinguishes a shared demo, a private server and a standalone saved calendar', () => {
    expect(render({ publicDemo: true })).toContain('Account menu, Athlete, Shared public demo');
    expect(render({ publicDemo: false })).toContain('Account menu, Athlete, Private instance');
    const saved = render({ offline: true });
    expect(saved).toContain('Account menu, Athlete, Saved Calendar');
    expect(saved).not.toMatch(/Private instance|Shared public demo/);
  });
});
