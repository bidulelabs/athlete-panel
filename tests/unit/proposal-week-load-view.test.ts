import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProposalWeekLoad } from '../../plugins/agent-bridge/proposal-week-load-view';
import { sessionVolume } from '../../plugins/training/summary';

const run = (durationSeconds: number | null, distanceMeters: number | null) => ({
  sport: 'running',
  durationSeconds,
  distanceMeters,
});
const ride = (durationSeconds: number | null, distanceMeters: number | null) => ({
  sport: 'cycling',
  durationSeconds,
  distanceMeters,
});
const render = (
  now: ReturnType<typeof run>[],
  afterProposal: ReturnType<typeof run>[],
  units: 'metric' | 'imperial' = 'metric',
) =>
  renderToStaticMarkup(
    createElement(ProposalWeekLoad, {
      load: {
        weekStart: '2026-11-02',
        now: sessionVolume(now),
        afterProposal: sessionVolume(afterProposal),
      },
      units,
    }),
  );

describe('planned load of a proposal week', () => {
  it('shows each total before and after, with a distance row only for a sport the week has', () => {
    const html = render([run(3600, 10000)], [run(5400, 15000)]);
    expect(html).toContain('Planned load, now to after proposal');
    expect(html).toMatch(/1h.*→.*1h 30m/);
    expect(html).toMatch(/10\.0 km.*→.*15\.0 km/);
    expect(html).not.toContain('Cycling');
  });

  it('adds the cycling row when only the proposal brings a ride', () => {
    const html = render([run(3600, 10000)], [run(3600, 10000), ride(7200, 50000)]);
    expect(html).toMatch(/0\.0 km.*→.*50\.0 km/);
  });

  it('says so, with no arrow, when nothing changes', () => {
    const html = render([run(3600, 10000)], [run(3600, 10000)]);
    expect(html).toContain('Planned load, unchanged by this proposal');
    expect(html).not.toContain('→');
  });

  it('marks a partial total with + and a total with nothing known as unknown', () => {
    const partial = render([run(3600, 10000)], [run(3600, 10000), run(null, null)]);
    expect(partial).toContain('1h+');
    expect(partial).toContain('+ means some planned sessions have no value');
    const unknown = render([run(3600, 10000)], [run(null, null)]);
    expect(unknown).toContain('unknown');
    expect(unknown).not.toContain('+ means');
  });

  it('writes distances in the athlete units', () => {
    expect(render([run(3600, 16093.44)], [run(3600, 32186.88)], 'imperial')).toContain('10.0 mi');
  });
});
