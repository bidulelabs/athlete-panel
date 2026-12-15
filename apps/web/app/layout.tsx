import type { Metadata } from 'next';
import './globals.css';
import { UiProvider } from '@athlete-panel/ui';
import { applySavedThemeScript } from '@athlete-panel/ui/theme';
import { isDeployedPluginEnabled } from '../../../packages/host/src/plugins';

export const metadata: Metadata = {
  title: { default: 'Athlete Panel · Your training workspace', template: '%s · Athlete Panel' },
  description: 'Your private training calendar, activities and health history.',
  icons: { apple: '/icons/athlete-panel-180.png' },
  appleWebApp: { capable: true, title: 'Athlete Panel' },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        {isDeployedPluginEnabled('agent-bridge') && (
          <link
            rel="help"
            type="text/markdown"
            title="Athlete Panel agent setup"
            href="/agent-setup/start.md"
          />
        )}
        <script dangerouslySetInnerHTML={{ __html: applySavedThemeScript }} />
      </head>
      <body>
        <UiProvider>{children}</UiProvider>
      </body>
    </html>
  );
}
