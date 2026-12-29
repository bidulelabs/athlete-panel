import { pairSyntheticAgent } from './lib/synthetic-agent';
import { digest } from '../packages/host/src/crypto';
import { randomUUID } from 'node:crypto';
import type { CommandInput } from '../packages/contracts/src';
import { closeDatabase, connection, transaction } from '../packages/host/src/db';
import { initialOnboarding, writeOnboarding } from '../packages/host/src/onboarding';
import { bootstrapOwner } from '../packages/host/src/auth';
import { setPluginActivation } from '../packages/host/src/plugins';
import { PUBLIC_DEMO_PASSWORD } from '../packages/host/src/public-demo';
import { addDays, mondayOf } from '../plugins/training/dates';
import { autoLinkImportedActivities, mutate } from '../plugins/training/public/server';
import { recordsRepository } from '../plugins/activity-records/repository';
import {
  analysis as readRaceAnalysis,
  settings as updateRaceSettings,
  upload as uploadRaceTrack,
} from '../plugins/race-analysis/service';
import { contextForToken, submitProposal } from '../plugins/agent-bridge/service';
import { demoDatabaseTarget, verifyConnectedDatabase } from './lib/demo-database';
import {
  buildDemoNotes,
  buildDemoNutritionProfile,
  buildDemoPhases,
  buildDemoWorkoutCommands,
  DEMO_PROFILE_FTP_WATTS,
  DEMO_PROFILE_TIME_ZONE,
  demoProfileDate,
  DEMO_PROFILE_MAX_HR_BPM,
  DEMO_PROFILE_RESTING_HR_BPM,
} from './lib/demo-plan';
import { buildDemoActivities, buildDemoHealthRecords } from './lib/demo-history';
import {
  buildDemoCourseGpx,
  buildDemoRacePlanCommand,
  buildDemoRaceScenarios,
  buildDemoRaceStations,
  buildDemoReferenceEfforts,
  buildDemoRehearsalCommand,
  DEMO_COURSE_FILENAME,
  DEMO_RACE_TITLE,
  DEMO_SECONDARY_RACE_TITLE,
} from './lib/demo-race';
import { buildDemoProposalSubmission } from './lib/demo-proposal';

const PUBLIC_DEMO_LIVE_PLUGINS = ['cycling-zwo-export', 'trainer-control'] as const;

type DemoSeed = {
  publicDemo: boolean;
  today: string;
  day: (offset: number) => string;
  planId: string;
  primaryRaceId: string;
  proposalTargetWorkoutId: string;
  rehearsalWorkoutId: string;
};

function buildBaseCommands(seed: DemoSeed): CommandInput[] {
  const { publicDemo, day, planId } = seed;
  return [
    {
      action: 'profile.set',
      expectedRevision: null,
      values: {
        displayName: 'Alex Morgan',
        timezone: DEMO_PROFILE_TIME_ZONE,
        units: 'metric',
        goals: publicDemo
          ? `Build consistent aerobic cycling and trail volume for ${DEMO_RACE_TITLE}.`
          : 'Build consistent cycling volume and prepare for an autumn 10 km.',
        ftpWatts: DEMO_PROFILE_FTP_WATTS,
        restingHeartRateBpm: DEMO_PROFILE_RESTING_HR_BPM,
        maxHeartRateBpm: DEMO_PROFILE_MAX_HR_BPM,
        weeklyAvailability: {
          monday: 3600,
          tuesday: 5400,
          wednesday: 3600,
          thursday: 5400,
          friday: 1800,
          saturday: 10800,
          sunday: 7200,
        },
        heartRateZones: { cycling: [120, 140, 155, 170], running: [125, 145, 160, 178] },
        ...(publicDemo
          ? { nutrition: buildDemoNutritionProfile(), weekStartsOnPreference: 'monday' }
          : {}),
      },
    },
    {
      action: 'plan.create',
      values: {
        id: planId,
        title: 'Build a steady foundation',
        description: publicDemo
          ? `Three weeks of structured cycling progression and aerobic consistency leading into ${DEMO_RACE_TITLE}.`
          : 'Three weeks of aerobic consistency and structured cycling progression.',
        startDate: day(0),
      },
    },
    ...buildDemoWorkoutCommands(seed),
  ];
}

function buildCoreCommands(seed: DemoSeed): CommandInput[] {
  const { publicDemo, day, primaryRaceId } = seed;
  const baseCommands = buildBaseCommands(seed);
  if (!publicDemo) {
    return [
      ...baseCommands,
      {
        action: 'event.create',
        values: {
          title: 'Autumn 10 km',
          date: day(20),
          kind: 'race',
          notes: 'Run with friends; focus on an even pace.',
        },
      },
      {
        action: 'note.create',
        values: {
          title: 'Keep it sustainable',
          body: 'Consistency first. Protect the easy days.',
          schedule: { kind: 'independent', date: day(2) },
        },
      },
    ];
  }
  return [
    ...baseCommands,
    ...buildDemoPhases(day).map((values) => ({ action: 'period.create' as const, values })),
    {
      action: 'event.create',
      values: {
        id: primaryRaceId,
        title: DEMO_RACE_TITLE,
        date: day(20),
        kind: 'race',
        priority: 'A',
        notes: '28 km synthetic Prealps trail loop with two sustained climbs and 1,400 m+ gain.',
      },
    },
    {
      action: 'event.create',
      values: {
        title: DEMO_SECONDARY_RACE_TITLE,
        date: day(62),
        kind: 'race',
        priority: 'B',
        notes: 'Late-season trail half marathon to carry autumn fitness forward.',
      },
    },
    ...buildDemoNotes(day).map((values) => ({ action: 'note.create' as const, values })),
  ];
}

async function seedPublicDemoRace(primaryRaceId: string, rehearsalWorkoutId: string) {
  let revision = 0;
  const courseUpload = await uploadRaceTrack(
    { name: DEMO_COURSE_FILENAME, bytes: Buffer.from(buildDemoCourseGpx(), 'utf8') },
    {
      raceId: primaryRaceId,
      expectedRevision: revision,
      idempotencyKey: randomUUID(),
      purpose: 'course',
    },
  );
  revision = courseUpload.revision;
  for (const reference of buildDemoReferenceEfforts()) {
    const uploaded = await uploadRaceTrack(
      { name: reference.filename, bytes: Buffer.from(reference.gpx, 'utf8') },
      {
        raceId: primaryRaceId,
        expectedRevision: revision,
        idempotencyKey: randomUUID(),
        purpose: 'reference',
        title: reference.title,
        durationSeconds: null,
        terrain: reference.terrain,
      },
    );
    revision = uploaded.revision;
  }

  const initialAnalysis = await readRaceAnalysis({ raceId: primaryRaceId });
  const steepestSection = initialAnalysis.sections.reduce((best, section) =>
    (section.ascentMeters ?? 0) > (best.ascentMeters ?? 0) ? section : best,
  );
  await updateRaceSettings({
    raceId: primaryRaceId,
    expectedRevision: initialAnalysis.revision,
    idempotencyKey: randomUUID(),
    terrain: 3,
    sections: initialAnalysis.sections.map(({ id, toMeters }) => ({ id, toMeters })),
    sectionTerrain: steepestSection ? { [steepestSection.id]: 4 } : {},
  });

  const raceAnalysis = await readRaceAnalysis({ raceId: primaryRaceId });
  const totalMeters = raceAnalysis.course!.analysis.distanceMeters;
  const courseId = raceAnalysis.course!.id;
  const stations = buildDemoRaceStations(totalMeters);
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      buildDemoRacePlanCommand({
        eventId: primaryRaceId,
        courseId,
        sections: raceAnalysis.sections,
        totalMeters,
      }),
      ...buildDemoRaceScenarios({
        eventId: primaryRaceId,
        courseId,
        stations,
        estimate: raceAnalysis.estimate!,
      }),
      buildDemoRehearsalCommand({ eventId: primaryRaceId, workoutId: rehearsalWorkoutId }),
    ],
  });
}

async function seedPublicDemoExtras({
  day,
  primaryRaceId,
  proposalTargetWorkoutId,
  rehearsalWorkoutId,
}: DemoSeed) {
  await seedPublicDemoRace(primaryRaceId, rehearsalWorkoutId);
  const sql = connection();
  // This throwaway session has no browser cookie and ends at final owner bootstrap.
  const demoSessionHash = digest(randomUUID());
  await sql`insert into host.sessions(token_hash,expires_at) values(${demoSessionHash},now()+interval '10 minutes')`;
  const { grant, token } = await pairSyntheticAgent(
    { label: 'Training Coach (Demo)', expiresInHours: 1 },
    { actor: 'owner', demoSessionHash },
  );
  await sql`insert into host.settings(key,value) values('demoAgentGrant',${sql.json({ id: grant.id })})`;
  const context = await contextForToken(token);
  await submitProposal(
    token,
    buildDemoProposalSubmission({
      targetWorkout: { id: proposalTargetWorkoutId, revision: 1 },
      noteDate: day(7),
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
      includeZwiftRequirement: context.capabilities.zwiftWorkouts,
    }),
  );
  return grant.id;
}

const target = demoDatabaseTarget('seed');
const today = demoProfileDate();
const monday = mondayOf(today);
const day = (offset: number) => addDays(monday, offset);

try {
  await verifyConnectedDatabase(connection(), target.name);
  // A scheduled refresh can have live visitors. Open login only after every fixture commits.
  await bootstrapOwner(
    target.publicDemo ? randomUUID() : (process.env.DEMO_PASSWORD ?? 'AthletePanel-demo-only-2026'),
  );
  const completedAt = new Date().toISOString();
  await transaction((tx) =>
    writeOnboarding(tx, {
      ...initialOnboarding('completed'),
      step: 3,
      updatedAt: completedAt,
      completedAt,
    }),
  );
  if (target.publicDemo) {
    for (const id of PUBLIC_DEMO_LIVE_PLUGINS) await setPluginActivation({ id, enabled: true });
  }

  const seed: DemoSeed = {
    publicDemo: target.publicDemo,
    today,
    day,
    planId: randomUUID(),
    primaryRaceId: randomUUID(),
    proposalTargetWorkoutId: randomUUID(),
    rehearsalWorkoutId: randomUUID(),
  };
  await mutate({ idempotencyKey: randomUUID(), commands: buildCoreCommands(seed) });

  const healthRecords = buildDemoHealthRecords(today);
  const activities = buildDemoActivities(seed);
  await transaction(async (tx) => {
    await recordsRepository.saveMany('health', healthRecords, tx);
    await recordsRepository.saveMany('activity', activities, tx);
    if (target.publicDemo) {
      await autoLinkImportedActivities(
        tx,
        activities.map((activity) => activity.localDate),
        activities.map((activity) => activity.id),
      );
    }
  });

  if (target.publicDemo) {
    const demoGrantId = await seedPublicDemoExtras(seed);
    await bootstrapOwner(PUBLIC_DEMO_PASSWORD, true);
    // bootstrapOwner revokes grants on password replace; reactivate only the synthetic demo grant
    // (its plaintext token was discarded immediately after submitting the sample pending proposal).
    await connection()`update host.grants set revoked = false where id = ${demoGrantId}`;
  }
  console.log('Synthetic demo workspace created.');
} finally {
  await closeDatabase();
}
