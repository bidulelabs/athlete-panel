import type { AgentRole, RoleScope } from '@athlete-panel/contracts';

export function savedRole(role: AgentRole, date = '2026-10-31'): RoleScope {
  const full = role === 'Full coaching';
  return {
    version: 4,
    demo: false,
    weekStartsOn: 1,
    decisionId: '00000000-0000-4000-8000-000000000aaa',
    terms: 1,
    role,
    approvedOn: date,
    ...(full && {
      workoutDates: { from: null, to: null },
      files: 'all',
      recordings: 'all',
      pastRaces: { from: date.slice(0, 4) + '-01-01', to: date, raceIds: 'all' },
    }),
  };
}
