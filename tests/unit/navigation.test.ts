import { describe, expect, it } from 'vitest';
import { sortedNavigation, workoutScopes } from '../../apps/web/navigation';

describe('sortedNavigation', () => {
  it('keeps /calendar first and places unknown and optional plugin routes after known routes in stable order', () => {
    const input = [
      { path: '/printable-training-week', title: 'Printable week' },
      { path: '/settings', title: 'Settings' },
      { path: '/ride-report', title: 'Ride report' },
      { path: '/calendar', title: 'Calendar' },
      { path: '/custom-dashboard', title: 'Custom dashboard' },
      { path: '/plans', title: 'Plans' },
      { path: '/charts', title: 'Charts' },
    ];
    const snapshot = [...input];

    const sorted = sortedNavigation(input);

    expect(sorted.map((page) => page.path)).toEqual([
      '/calendar',
      '/charts',
      '/plans',
      '/settings',
      '/printable-training-week',
      '/ride-report',
      '/custom-dashboard',
    ]);
    expect(input).toEqual(snapshot);
  });

  it('orders every known core route according to workoutScopes ahead of custom routes', () => {
    const known = Object.keys(workoutScopes);
    const input = [
      { path: '/z-custom' },
      ...[...known].reverse().map((path) => ({ path })),
      { path: '/a-custom' },
    ];

    expect(sortedNavigation(input).map((page) => page.path)).toEqual([
      ...known,
      '/z-custom',
      '/a-custom',
    ]);
  });
});
