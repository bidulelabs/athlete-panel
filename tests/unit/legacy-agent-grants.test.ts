import { expect, it } from 'vitest';
import { effectiveAgentAccess, grantScopeSchema } from '@athlete-panel/contracts';
import { legacyAgentGrants } from '../fixtures/legacy-agent-grants';

it.each(Object.entries(legacyAgentGrants))(
  'preserves the original %s approval and exclusions',
  (_, saved) => {
    const grant = grantScopeSchema.parse(saved);
    expect(grant).toStrictEqual(saved);
    expect(effectiveAgentAccess(grant, '2026-12-01')).toStrictEqual(saved);
  },
);
