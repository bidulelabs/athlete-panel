import { afterEach, expect, it, vi } from 'vitest';
import { createSessionEndHandler } from '../../packages/ui/src/workspace-read';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shares cleanup and one login redirect across concurrent and late session failures', async () => {
  const assign = vi.fn();
  vi.stubGlobal('window', {
    location: { pathname: '/calendar', search: '?date=2026-01-03', assign },
  });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const cleanup = vi.fn(() => pending);
  const endSession = createSessionEndHandler(cleanup);
  const workspace = endSession();
  const plugin = endSession();
  await Promise.resolve();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(assign).not.toHaveBeenCalled();
  finish();
  await Promise.all([workspace, plugin]);
  await endSession();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith('/login?next=%2Fcalendar%3Fdate%3D2026-01-03');
});

it('still redirects once if the device cannot clear its saved calendar', async () => {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { pathname: '/calendar', search: '', assign } });
  const endSession = createSessionEndHandler(async () => {
    throw new Error('Storage unavailable');
  });
  await Promise.all([endSession(), endSession()]);
  expect(assign).toHaveBeenCalledOnce();
});
