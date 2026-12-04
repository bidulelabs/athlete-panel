import { chromium } from '@playwright/test';
import { isPublicDemo } from '../packages/host/src/public-demo';
import { checkPublicDemo } from './lib/check-public-demo';

// The live check only signs in and reads. The mutation suite has its own loopback guard.
if (!isPublicDemo()) throw new Error('Public demo mode is required for the visitor check.');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'en-GB', timezoneId: 'Europe/Paris' });
  await checkPublicDemo(page, 'https://athlete-panel.bidulelabs.com');
} finally {
  await browser.close();
}
