import type { Plan } from '@athlete-panel/contracts';

function planGroup(plan: Plan, today: string) {
  if (!plan.startDate) return 2;
  return plan.startDate >= today ? 0 : 1;
}

export function sortPlans(plans: readonly Plan[], today: string): Plan[] {
  return [...plans].sort((a, b) => {
    const group = planGroup(a, today);
    const byGroup = group - planGroup(b, today);
    if (byGroup) return byGroup;
    const byStart =
      group === 0
        ? a.startDate!.localeCompare(b.startDate!)
        : group === 1
          ? b.startDate!.localeCompare(a.startDate!)
          : 0;
    return byStart || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
}
