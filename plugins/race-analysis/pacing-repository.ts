import {
  bikeSetupSchema,
  defaultBikeSetup,
  pacingObjectives,
  type BikeSetup,
  type CyclingPacing,
  type PacingObjective,
} from '@athlete-panel/contracts';
import { z } from 'zod';
import type { Transaction } from '../../packages/host/src/db';

const storedObjective = z.enum(pacingObjectives);

export type StoredPacing = {
  setup: BikeSetup;
  setupSource: CyclingPacing['setupSource'];
  objective: PacingObjective;
  arriveBySeconds: number | null;
};

type SetupRow = {
  total_mass_kg: number;
  cda_square_meters: number;
  drivetrain_loss_percent: number;
  objective?: string;
  arrive_by_seconds?: number | null;
};

const rowToSetup = (row: SetupRow) =>
  bikeSetupSchema.parse({
    totalMassKg: Number(row.total_mass_kg),
    cdaSquareMeters: Number(row.cda_square_meters),
    drivetrainLossPercent: Number(row.drivetrain_loss_percent),
  });

/**
 * The setup saved for this race. With none, the setup of the most recently updated other
 * cycling race is offered, and failing that the stated defaults. Nothing is written until
 * the owner saves, so a suggested setup is always visibly a suggestion.
 */
export async function readPacing(raceId: string, tx: Transaction): Promise<StoredPacing> {
  const [row] = await tx<
    SetupRow[]
  >`select total_mass_kg,cda_square_meters,drivetrain_loss_percent,objective,arrive_by_seconds
    from race_analysis.pacing where race_id=${raceId}`;
  if (row)
    return {
      setup: rowToSetup(row),
      setupSource: 'race',
      objective: storedObjective.parse(row.objective),
      arriveBySeconds: row.arrive_by_seconds == null ? null : Number(row.arrive_by_seconds),
    };
  const [previous] = await tx<
    SetupRow[]
  >`select total_mass_kg,cda_square_meters,drivetrain_loss_percent
    from race_analysis.pacing where race_id<>${raceId} order by updated_at desc limit 1`;
  return {
    setup: previous ? rowToSetup(previous) : defaultBikeSetup,
    setupSource: previous ? 'previous-race' : 'default',
    objective: 'recommended',
    arriveBySeconds: null,
  };
}

export async function writePacing(
  raceId: string,
  value: Pick<StoredPacing, 'setup' | 'objective' | 'arriveBySeconds'>,
  tx: Transaction,
) {
  await tx`insert into race_analysis.pacing(race_id,total_mass_kg,cda_square_meters,drivetrain_loss_percent,objective,arrive_by_seconds)
    values(${raceId},${value.setup.totalMassKg},${value.setup.cdaSquareMeters},${value.setup.drivetrainLossPercent},${value.objective},${value.arriveBySeconds})
    on conflict(race_id) do update set total_mass_kg=excluded.total_mass_kg,
      cda_square_meters=excluded.cda_square_meters,
      drivetrain_loss_percent=excluded.drivetrain_loss_percent,
      objective=excluded.objective,arrive_by_seconds=excluded.arrive_by_seconds,updated_at=now()`;
}
