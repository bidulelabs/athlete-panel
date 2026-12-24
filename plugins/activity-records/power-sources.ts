import type { PluginInfo } from '@athlete-panel/contracts';

/**
 * The plugins that write to the power store, and what a rider does to make each one write.
 *
 * Both are optional, so an instance may have neither. Advice that names a source the owner
 * does not have is worse than no advice, which is why this is read from the envelope the
 * client already carries rather than assumed — the host rule for naming another plugin.
 */
const powerSources = [
  { id: 'trainer-control', doing: 'record a ride with the trainer control' },
  { id: 'igpsport', doing: 'import a ride from an iGPSPORT head unit' },
] as const;

/**
 * What to tell a rider looking at a page that has no recorded power to read, given the
 * sources this instance actually has. Never names a source that is absent or switched off,
 * and says plainly that nothing records power where none is enabled.
 *
 * Only the trainer control and the iGPSPORT importer write watts today: every other importer
 * stores a ride's summary and not its samples, however much its own file holds.
 */
export function recordingSourceHint(plugins: readonly PluginInfo[]): string {
  const available = powerSources.filter((source) =>
    plugins.some((plugin) => plugin.id === source.id && plugin.enabled),
  );
  if (!available.length)
    return 'Nothing in this instance records power: the trainer control and the iGPSPORT import are the only sources that write watts, and neither is on. An imported ride from anywhere else carries none, whatever its own file holds.';
  const doing =
    available.length === 1
      ? available[0]!.doing
      : `${available
          .slice(0, -1)
          .map((source) => source.doing)
          .join(', ')} or ${available.at(-1)!.doing}`;
  return `To fill this in, ${doing}; those are the only sources that write watts. An imported ride from anywhere else carries none, whatever its own file holds.`;
}
