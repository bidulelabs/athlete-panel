import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const reference = JSON.parse(readFileSync('docs/reference/contracts.json', 'utf8')) as {
  commands: { $defs: Record<string, unknown> };
  agentCommands: { $defs: Record<string, unknown> };
};

it('writes a schema used more than once a single time, under $defs', () => {
  expect(Object.keys(reference.commands.$defs).length).toBeGreaterThan(100);
  expect(Object.keys(reference.agentCommands.$defs).length).toBeGreaterThan(50);
  expect(JSON.stringify(reference.commands).match(/"\$ref"/g)!.length).toBeGreaterThan(100);
});
