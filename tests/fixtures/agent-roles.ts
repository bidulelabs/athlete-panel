import type { AgentRole, RoleScope } from '@athlete-panel/contracts';

export function savedRole(role: AgentRole, date = '2026-10-31'): RoleScope {
  const full = role === 'Full coaching';
  return {
    version: 3,
    decisionId: '00000000-0000-4000-8000-000000000aaa',
    terms: 1,
    role,
    approvedOn: date,
    history: {
      from: null,
      to: date,
      weekStartsOn: 1,
      categories: ['activities', 'health', 'training', 'context'],
    },
    planning:
      role === 'Analyse'
        ? null
        : { from: date, to: null, ...(full && { workoutDates: { from: null, to: null } }) },
    ...(full && {
      files: 'all',
      recordings: 'all',
      pastRaces: { from: date.slice(0, 4) + '-01-01', to: date, raceIds: 'all' },
    }),
  };
}
