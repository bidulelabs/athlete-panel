import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RaceAnalysis } from '@athlete-panel/contracts';
import { UiProvider } from '../../packages/ui/src/provider';
import { AnalysisView } from '../../plugins/race-analysis/client';
import { RaceOverview } from '../../plugins/race-analysis/race-overview';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { parseTrack } from '../../plugins/race-analysis/parse';
import { courseTrackOf, syntheticGpx } from '../fixtures/race-analysis';

const course = () => courseTrackOf(track);
const track = analyzeTrack(
  parseTrack({ name: 'course.gpx', bytes: Buffer.from(syntheticGpx()) }, 'course'),
);
/**
 * A race whose finish time is unknown: a course is uploaded but nothing can estimate it yet.
 * That is the state a cycling race sits in until a pacing plan exists, and the state in which
 * every view offers the athlete a way out of it.
 */
const analysis = (reason: string): RaceAnalysis =>
  ({
    race: {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Test race',
      date: '2027-06-12',
      revision: 1,
    },
    revision: 1,
    course: {
      id: '00000000-0000-4000-8000-0000000000c1',
      filename: 'course.gpx',
      format: 'gpx',
      bytes: 1024,
      importedAt: '2026-12-01T00:00:00.000Z',
      analysis: course(),
    },
    terrain: 2,
    sectionTerrain: {},
    sections: course().sections,
    references: [],
    estimate: null,
    estimateReasons: [reason],
  }) as unknown as RaceAnalysis;

/** What Pacing hands the Course tab once a plan exists: a finish time solved in watts. */
const planned = {
  revision: 1,
  seconds: 14400,
  lowSeconds: 13800,
  highSeconds: 15200,
  sections: course().sections.map((section: { id: string }) => ({
    sectionId: section.id,
    seconds: 1200,
  })),
  explanations: ['Critical power fitted on 4 rides', 'Fade assumed at 2% an hour'],
} as never;

const overview = (cycling: boolean) =>
  renderToStaticMarkup(
    createElement(RaceOverview, {
      value: analysis(
        cycling ? 'Record more rides with power to plan this race.' : 'Add a past effort.',
      ),
      units: 'metric',
      onOpen: () => {},
      onGear: () => {},
      onCourse: () => {},
      // The forecast panel reads through this only in an effect, which a static render
      // never runs, so nothing here calls it.
      request: (() => {}) as never,
      cycling,
    }),
  );

describe('what a race with no finish time offers the athlete', () => {
  it('sends a runner to the past efforts their estimate is built from', () => {
    const html = overview(false);
    expect(html).toContain('Review past efforts');
    expect(html).not.toContain('Open Pacing');
  });

  it('sends a cyclist to Pacing, which is the only place a cycling finish comes from', () => {
    // Past efforts are this course run or hiked. A cyclist cannot supply one, and no number
    // of them would ever produce a cycling plan, so offering them here is a dead end.
    const html = overview(true);
    expect(html).toContain('Open Pacing');
    expect(html).not.toContain('Review past efforts');
  });

  it('still says why the finish is unknown, in the words the plan gave', () => {
    expect(overview(true)).toContain('Record more rides with power to plan this race.');
  });
});

const courseTab = (cycling: boolean, plan: never | null = null) =>
  renderToStaticMarkup(
    createElement(
      UiProvider,
      null,
      createElement(AnalysisView, {
        cursor: { meters: 0, sectionId: null } as never,
        onCursor: () => {},
        onRaceDay: () => {},
        value: analysis('Record more rides with power to plan this race.'),
        request: (() => {
          throw new Error('no request in this render');
        }) as never,
        reload: async () => null,
        loading: false,
        loadError: null,
        units: 'metric',
        racePlan: undefined,
        draft: null,
        setDraft: () => {},
        onReferenceChanged: (() => {}) as never,
        onEditorChange: () => {},
        pacing: cycling
          ? ({ value: null, loadError: null, loading: false, reload: async () => null } as never)
          : null,
        plan,
      }),
    ),
  );

describe('the past-effort upload on Course', () => {
  it('offers it for a race estimated from past efforts', () => {
    expect(courseTab(false)).toContain('No past efforts yet');
  });

  it('withholds it from a cycling race, which reads none of them', () => {
    // Past efforts are this course run or hiked. A cycling race is planned in watts on Pacing
    // and never reads a reference, so the upload here could only waste the athlete's time.
    expect(courseTab(true)).not.toContain('No past efforts yet');
  });

  it('asks for no efforts anywhere else on a cycling Course either', () => {
    // Removing the upload while leaving the invitations behind is worse than leaving both:
    // the race asks for something it then gives no way to provide.
    const html = courseTab(true);
    expect(html).not.toContain('Add reference efforts');
    expect(html).not.toContain('Add past efforts');
  });

  it('leaves out the method disclosure until a cycling race has a plan', () => {
    // With the upload withheld, the disclosure's body is the model rows alone. Before a plan
    // exists there are none, so the block would open on an empty panel under a heading
    // promising to explain a figure the race does not yet have.
    expect(courseTab(true)).not.toContain('How we worked this out');
    expect(courseTab(false)).toContain('How we worked this out');
  });

  it('brings the disclosure back once the plan gives it something to say', () => {
    // Withholding it is about an empty panel, not about cycling: a plan's assumptions are
    // exactly what the athlete needs to read before trusting the finish time.
    const html = courseTab(true, planned);
    expect(html).toContain('How we worked this out');
    expect(html).toContain('Critical power fitted on 4 rides');
    // The two rows a watts plan does not fit stay out rather than reading zero.
    expect(html).not.toContain('Climbing cost');
    expect(html).not.toContain('Slowdown');
  });

  it('still asks a trail race for them, in both places', () => {
    const html = courseTab(false);
    expect(html).toContain('Add reference efforts for a personal estimate');
  });

  it('does not open the method disclosure just because a cyclist has no efforts', () => {
    // An empty reference list is the normal, permanent state of a cycling race, so opening the
    // disclosure on it would leave every cycling course with a panel hanging open for good.
    expect(courseTab(true)).not.toMatch(/<details[^>]*\sopen=""/);
    expect(courseTab(false)).toMatch(/<details[^>]*\sopen=""/);
  });
});
