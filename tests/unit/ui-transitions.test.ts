import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('shared UI components', () => {
  it.each(['button', 'toggle', 'switch', 'badge', 'tabs'])(
    '%s transitions listed properties, not transition-all',
    (componentName) => {
      const componentSource = readFileSync(
        `packages/ui/src/components/${componentName}.tsx`,
        'utf8',
      );
      expect(componentSource).not.toContain('transition-all');
      expect(componentSource).toMatch(
        /transition-\[color,background-color,border-color,box-shadow/,
      );
    },
  );

  it('animates the sidebar rail by its own properties, not transition-all', () => {
    const sidebarSource = readFileSync('packages/ui/src/components/sidebar.tsx', 'utf8');
    expect(sidebarSource).not.toContain('transition-all');
    expect(sidebarSource).toContain('transition-[left,right,translate,background-color]');
  });
});
