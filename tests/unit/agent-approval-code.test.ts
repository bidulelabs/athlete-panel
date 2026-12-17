import { describe, expect, it } from 'vitest';
import { approvalCodeFromHash } from '../../packages/ui/src/hooks/use-agent-approval-code';

describe('agent approval code in the URL fragment', () => {
  it('accepts the CLI format and normalizes lowercase hex digits', () => {
    expect(approvalCodeFromHash('#code=ABCD-1234')).toBe('ABCD-1234');
    expect(approvalCodeFromHash('#code=abcd-1234')).toBe('ABCD-1234');
  });

  it.each([
    '',
    '#code=',
    '#other=ABCD-1234',
    '#code=ABCD-123G',
    '#code=ABCD-1234extra',
    '#code=ABCD%2D1234',
    '##code=ABCD-1234',
    '#code=ABCD-1234#',
    '#code=ABCD-1234&code=5678-EFAB',
  ])('leaves the field empty for %j', (hash) => {
    expect(approvalCodeFromHash(hash)).toBe('');
  });
});
