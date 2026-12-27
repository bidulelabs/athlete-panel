import { expect, it } from 'vitest';
import { isApiWrite, isPluginWrite } from '../support/plugin-write';

it.each([
  ['GET', '/api/workspace', false, false],
  ['POST', '/api/plugins/training/workout-files', false, false],
  ['POST', '/api/plugins/training/history-details', false, false],
  ['POST', '/api/plugins/training/history-page', false, false],
  ['POST', '/api/plugins/training/mutate', true, true],
  ['POST', '/api/plugins/training/uploads/file', true, true],
  ['POST', '/api/plugins/training/unknown', true, true],
  ['POST', '/api/plugins/training/workout-files/extra', true, true],
  ['POST', '/api/auth/logout', true, false],
  ['DELETE', '/api/plugins/training/workout-files', true, false],
  ['POST', '/calendar', false, false],
] as const)('classifies %s %s for browser write assertions', (method, path, api, plugin) => {
  const request = { method: () => method, url: () => 'http://127.0.0.1' + path };
  expect(isApiWrite(request)).toBe(api);
  expect(isPluginWrite(request)).toBe(plugin);
});
