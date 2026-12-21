import { openPlanDetails } from './plan-picker';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  workspaceStateSchema,
  type TrainerRide,
  type CommandInput,
} from '@athlete-panel/contracts';
import { isApiWrite } from '../support/plugin-write';

const omitted = process.env.TRAINER_CONTROL_OMITTED === 'true';
const activationUrl = '/api/plugins/host/plugins';
const pluginId = 'trainer-control';

type MockBluetoothLog = {
  events: string[];
  writes: number[][];
};

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
}

async function setTrainerActivation(page: Page, active: boolean) {
  const response = await page.request.post(activationUrl, {
    headers: { Origin: new URL(page.url()).origin },
    data: { id: pluginId, enabled: active },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function mutate(page: Page, commands: CommandInput[]) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: new URL(page.url()).origin },
    data: { commands, idempotencyKey: randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function setupCyclingRide(page: Page) {
  const date = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
  );
  const id = randomUUID();
  const planId = randomUUID();
  const title = `Trainer ride ${id.slice(0, 8)}`;
  const planTitle = `Trainer plan ${id.slice(0, 8)}`;
  const steps = [
    {
      kind: 'warmup' as const,
      durationSeconds: 300,
      notes: 'Spin smoothly in range.',
      target: { kind: 'powerWatts' as const, min: 180, max: 220 },
    },
    {
      kind: 'work' as const,
      durationSeconds: 240,
      notes: 'Steady ERG block.',
      target: { kind: 'powerWatts' as const, min: 240, max: 240 },
    },
    {
      kind: 'cooldown' as const,
      durationSeconds: 180,
      notes: 'Easy spin.',
      target: { kind: 'powerWatts' as const, min: 120, max: 120 },
    },
  ];
  await mutate(page, [
    { action: 'plan.create', values: { id: planId, title: planTitle, startDate: null } },
    {
      action: 'workout.create',
      values: {
        id,
        title,
        sport: 'cycling',
        sportSubgroup: 'virtual_ride',
        notes: 'Synthetic trainer control test ride.',
        schedule: { kind: 'independent', date },
        steps,
      },
    },
    {
      action: 'workout.create',
      values: {
        title,
        sport: 'cycling',
        sportSubgroup: 'virtual_ride',
        notes: 'Synthetic undated plan ride.',
        schedule: { kind: 'plan', planId, day: 1 },
        steps,
      },
    },
  ]);
  return { date, id, title, planTitle };
}

async function installMockKickr(page: Page, options: { targetFeatures?: number } = {}) {
  const targetFeatures = options.targetFeatures ?? (1 << 2) | (1 << 3) | (1 << 13);
  await page.addInitScript((configuredTargetFeatures) => {
    const events: string[] = [];
    const writes: number[][] = [];
    const charListeners = new Map<number, Set<(e: Event) => void>>();
    const deviceListeners = new Set<(e: Event) => void>();
    let rejectNextRelease = false;
    let rejectNextPower = false;
    let failConnect = false;

    const emitChar = (uuid: number, bytes: number[]) => {
      const buf = new Uint8Array(bytes);
      const view = new DataView(buf.buffer);
      const evt = { target: { value: view } } as unknown as Event;
      for (const cb of charListeners.get(uuid) ?? []) cb(evt);
    };

    const makeChar = (uuid: number, readBytes?: number[]) => ({
      async readValue() {
        return new DataView(new Uint8Array(readBytes ?? []).buffer);
      },
      async startNotifications() {
        events.push(`notify:0x${uuid.toString(16)}`);
        return this;
      },
      async writeValueWithResponse(value: Uint8Array) {
        const arr = Array.from(value);
        writes.push(arr);
        events.push(`write:0x${uuid.toString(16)}:${arr.join(',')}`);
        if (uuid === 0x2ad9) {
          const opcode = arr[0] ?? 0;
          const isZeroRelease = opcode === 0x11 && arr[3] === 0 && arr[4] === 0;
          let resultCode = 0x01;
          if (rejectNextRelease && isZeroRelease) {
            resultCode = 0x04;
            rejectNextRelease = false;
          } else if (rejectNextPower && opcode === 0x05) {
            resultCode = 0x04;
            rejectNextPower = false;
          }
          queueMicrotask(() => emitChar(0x2ad9, [0x80, opcode, resultCode]));
        }
      },
      addEventListener(type: string, cb: (e: Event) => void) {
        if (type !== 'characteristicvaluechanged') return;
        let set = charListeners.get(uuid);
        if (!set) {
          set = new Set();
          charListeners.set(uuid, set);
        }
        set.add(cb);
      },
      removeEventListener(type: string, cb: (e: Event) => void) {
        if (type !== 'characteristicvaluechanged') return;
        charListeners.get(uuid)?.delete(cb);
      },
    });

    // Feature bits: cadence + power + configurable target settings
    const featureBuf = new Uint8Array(8);
    const fv = new DataView(featureBuf.buffer);
    fv.setUint32(0, (1 << 1) | (1 << 14), true);
    fv.setUint32(4, configuredTargetFeatures, true);

    const powerRangeBuf = new Uint8Array(6);
    const pv = new DataView(powerRangeBuf.buffer);
    pv.setInt16(0, 0, true);
    pv.setInt16(2, 1800, true);
    pv.setUint16(4, 1, true);

    const chars = new Map<number, ReturnType<typeof makeChar>>([
      [0x2acc, makeChar(0x2acc, Array.from(featureBuf))],
      [0x2ad8, makeChar(0x2ad8, Array.from(powerRangeBuf))],
      [0x2ad6, makeChar(0x2ad6, [0, 0, 100, 0, 1, 0])],
      [0x2ad2, makeChar(0x2ad2)],
      [0x2ada, makeChar(0x2ada)],
      [0x2ad9, makeChar(0x2ad9)],
    ]);

    const gatt = {
      connected: false,
      async connect() {
        if (failConnect) {
          events.push('gatt:connect-failed');
          throw new Error('Trainer unreachable');
        }
        this.connected = true;
        events.push('gatt:connect');
        return this;
      },
      disconnect() {
        this.connected = false;
        events.push('gatt:disconnect');
      },
      async getPrimaryService(uuid: number) {
        if (uuid !== 0x1826) throw new Error('Optional service absent');
        return {
          async getCharacteristic(charUuid: number) {
            const c = chars.get(charUuid);
            if (!c) throw new Error(`Missing char ${charUuid}`);
            return c;
          },
        };
      },
    };

    const device = {
      id: 'kickr-core-synthetic',
      name: 'KICKR CORE 5B2A',
      gatt,
      addEventListener(type: string, cb: (e: Event) => void) {
        if (type === 'gattserverdisconnected') deviceListeners.add(cb);
      },
      removeEventListener(type: string, cb: (e: Event) => void) {
        if (type === 'gattserverdisconnected') deviceListeners.delete(cb);
      },
    };

    const heart = new EventTarget();
    const strap = Object.assign(heart, {
      id: 'strap',
      name: 'Synthetic strap',
      gatt: {
        ...gatt,
        async getPrimaryService(uuid: number) {
          if (uuid !== 0x180d) throw new Error('Expected HR service');
          return {
            async getCharacteristic(id: number) {
              if (id !== 0x2a37) throw new Error('Expected HR measurement');
              return makeChar(id);
            },
          };
        },
      },
    });
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: {
        async requestDevice(options: { filters: { services: number[] }[] }) {
          if (options.filters[0]?.services.includes(0x180d)) return strap;
          events.push('bluetooth:requestDevice');
          return device;
        },
      },
    });

    (window as unknown as Record<string, unknown>).__mockKickr = {
      log: (): MockBluetoothLog => ({ events: [...events], writes: writes.map((w) => [...w]) }),
      emitTelemetry(powerWatts: number | null, cadenceRpm: number, heartRateBpm?: number) {
        const hasHr = typeof heartRateBpm === 'number';
        const flags = 0x0004 | (powerWatts !== null ? 0x0040 : 0) | (hasHr ? 0x0200 : 0);
        const bytes = new Uint8Array(6 + (powerWatts !== null ? 2 : 0) + (hasHr ? 1 : 0));
        const dv = new DataView(bytes.buffer);
        dv.setUint16(0, flags, true);
        dv.setUint16(2, 3100, true); // 31.0 km/h
        dv.setUint16(4, Math.round(cadenceRpm * 2), true);
        if (powerWatts !== null) dv.setInt16(6, powerWatts, true);
        if (hasHr) dv.setUint8(bytes.length - 1, heartRateBpm);
        emitChar(0x2ad2, Array.from(bytes));
      },
      emitHeart(bpm: number) {
        emitChar(0x2a37, [1, bpm, 0]);
      },
      loseHeart() {
        heart.dispatchEvent(new Event('gattserverdisconnected'));
      },
      emitControlLost() {
        emitChar(0x2ada, [0xff]);
      },
      rejectNextRelease() {
        rejectNextRelease = true;
      },
      rejectNextPower() {
        rejectNextPower = true;
      },
      setFailConnect(shouldFail: boolean) {
        failConnect = shouldFail;
      },
      dropConnection() {
        gatt.connected = false;
        events.push('gatt:dropped');
        const evt = new Event('gattserverdisconnected');
        for (const cb of deviceListeners) cb(evt);
      },
    };
  }, targetFeatures);
}

async function readMockLog(page: Page): Promise<MockBluetoothLog> {
  return page.evaluate(() =>
    (window as unknown as { __mockKickr: { log(): MockBluetoothLog } }).__mockKickr.log(),
  );
}

async function emitTelemetry(page: Page, power: number | null, cadence: number, hr?: number) {
  await page.evaluate(
    ({ power, cadence, hr }) => {
      const mock = (
        window as unknown as {
          __mockKickr: { emitTelemetry(p: number | null, c: number, hr?: number): void };
        }
      ).__mockKickr;
      mock.emitTelemetry(power, cadence, hr);
    },
    { power, cadence, hr },
  );
}

test('disabled or omitted plugin hides Trainer route and Ride on trainer button', async ({
  page,
  baseURL,
}) => {
  await login(page);
  const { date, title } = await setupCyclingRide(page);
  await page.goto('/trainer');
  await expect(
    page.getByRole('heading', { name: 'This workspace is not available' }),
  ).toBeVisible();
  expect(await page.locator('a[href="/trainer"]').count()).toBe(0);

  await page.goto(`/calendar?date=${date}`);
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ride on trainer' })).toHaveCount(0);

  if (omitted) {
    await page.goto('/plugins');
    await expect(page.getByText('Smart trainer control', { exact: true })).toHaveCount(0);
    const response = await page.request.post(activationUrl, {
      headers: { Origin: new URL(baseURL!).origin },
      data: { id: pluginId, enabled: true },
    });
    expect(response.status()).toBe(404);
  }
});

test.describe('installed live smart trainer control', () => {
  test.skip(omitted, 'This build omits Smart trainer control.');

  test.afterEach(async ({ page, baseURL }) => {
    const response = await page.request.post(activationUrl, {
      headers: { Origin: new URL(baseURL!).origin },
      data: { id: pluginId, enabled: false },
    });
    expect(response.ok()).toBe(true);
  });

  for (const theme of ['light', 'dark']) {
    test(`activates live, launches from Calendar and Plans, and drives FTMS ERG/slope with zero API writes in ${theme}`, async ({
      page,
    }, info) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await installMockKickr(page);
      await login(page);
      const { date, title, planTitle } = await setupCyclingRide(page);

      // Live activation on /plugins
      await page.goto('/plugins');
      const row = page.locator('.plugin-row').filter({ hasText: 'Smart trainer control' });
      await expect(row).toContainText('Off now');
      await row.getByRole('switch', { name: 'Enable Smart trainer control' }).click();
      await expect(
        row.getByRole('switch', { name: 'Disable Smart trainer control' }),
      ).toBeChecked();
      await expect(row).toContainText('Chrome, Edge, Brave, or Opera');
      await expect(row.getByRole('link', { name: 'Open Smart trainer' })).toBeVisible();

      // Launch from Calendar inspector
      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      const rideBtn = page.getByRole('button', { name: 'Ride on trainer' });
      await expect(rideBtn).toBeVisible();
      await rideBtn.click();
      await expect(page).toHaveURL(/\/trainer\?workout=/);
      await expect(page.getByRole('heading', { name: 'Smart trainer', exact: true })).toBeVisible();
      if (info.project.name === 'desktop') {
        const navLabels = await page
          .getByRole('navigation', { name: 'Main navigation' })
          .locator('a.nav-link')
          .allTextContents();
        const entryIndex = (name: string) => navLabels.findIndex((label) => label.startsWith(name));
        expect(entryIndex('Trainer')).toBe(entryIndex('Settings') + 1);
      }

      // Track any unintended backend writes during the entire trainer session
      const writes: string[] = [];
      page.on('request', (req) => {
        if (isApiWrite(req)) writes.push(req.url());
      });

      // Connect mocked KICKR CORE and verify indication-before-control handshake
      await page.getByRole('button', { name: 'Connect trainer' }).click();
      const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
      await expect(disconnect).toHaveText('Disconnect · KICKR CORE 5B2A');
      await expect(disconnect).toHaveAttribute('data-paired', 'true');
      await expect(disconnect).toBeInViewport();
      await expect(
        page.getByRole('status').filter({ hasText: 'Connected · KICKR CORE 5B2A' }),
      ).toHaveCount(1);
      if (info.project.name === 'desktop') {
        await expect(disconnect.getByText('Disconnect · KICKR CORE 5B2A')).toBeVisible();
      }
      const finish = page.getByRole('button', { name: 'Finish ride' });
      await expect(finish).toHaveText('Finish');
      await expect(finish).toBeInViewport();
      await expect(finish).toBeDisabled();
      const afterConnect = await readMockLog(page);
      const notifyIdx = afterConnect.events.indexOf('notify:0x2ad9');
      const reqIdx = afterConnect.events.indexOf('write:0x2ad9:0');
      const startIdx = afterConnect.events.indexOf('write:0x2ad9:7');
      expect(notifyIdx).toBeGreaterThanOrEqual(0);
      expect(reqIdx).toBeGreaterThan(notifyIdx);
      expect(startIdx).toBeGreaterThan(reqIdx);

      // Start ride on Segment 1 (watt range 180-220 W -> ERG-first midpoint 200 W, Zwift Cog ready)
      await page.getByRole('button', { name: 'Start ride' }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('200W');
      await expect(page.getByText(/Pedal to start the timer/)).toBeVisible();
      await expect(page.getByTestId('trainer-timer-value')).toHaveText('05:00');
      const cockpit = page.getByRole('region', { name: 'Live trainer cockpit' });
      await cockpit.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await cockpit.screenshot({
        path: `.runtime/trainer-control-review/waiting-${info.project.name}-${theme}.png`,
        animations: 'disabled',
      });
      await expect
        .poll(async () => (await readMockLog(page)).writes)
        .toContainEqual([0x05, 200, 0]);

      // Open inline ERG vs. Slope explainer and verify plain-language guide
      await page.getByRole('button', { name: /How ERG & Slope work/ }).click();
      await expect(
        page.getByRole('region', { name: 'How ERG and Slope modes work' }),
      ).toBeVisible();
      await page.getByRole('button', { name: /How ERG & Slope work/ }).click();

      // Switch to Slope · Virtual Grade and test virtual resistance preset (Flat +1.5%)
      await page.getByRole('button', { name: /Slope · Virtual Grade/ }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('+0.5%');
      await expect
        .poll(async () => (await readMockLog(page)).writes)
        .toContainEqual([0x11, 0x00, 0x00, 50, 0x00, 40, 51]);
      await page.getByRole('button', { name: 'Flat +1.5%', exact: true }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('+1.5%');
      await expect
        .poll(async () => (await readMockLog(page)).writes)
        .toContainEqual([0x11, 0x00, 0x00, 150, 0x00, 40, 51]);

      // Switch back to ERG · Auto-Watts (200 W midpoint)
      await page.getByRole('button', { name: /ERG · Auto-Watts/ }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('200W');

      // Emit synthetic FTMS telemetry (power + cadence + passive HR)
      await emitTelemetry(page, 198, 91, 144);
      await expect(page.getByText(/Pedal to start the timer/)).toHaveCount(0);
      await expect(page.getByTestId('trainer-power-value')).toHaveText('198W');
      await expect(page.getByTestId('trainer-cadence-value')).toHaveText('91rpm');
      await expect(page.getByTestId('trainer-heart-rate')).toContainText('144bpm');
      await expect(page.getByText(/-2 W · On target/)).toBeVisible();
      await expect(page.getByTestId('trainer-timer-value')).toHaveText(/^04:5\d$/);

      // Skip to Segment 2 (240 W ERG), apply +5% bias -> 252 W
      await page.getByRole('button', { name: 'Next interval' }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('240W');
      await page.getByRole('button', { name: 'Increase intensity 5%' }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('252W');
      await expect
        .poll(async () => (await readMockLog(page)).writes)
        .toContainEqual([0x05, 252, 0]);

      // Visual check + zero horizontal overflow (including viewport width on mobile)
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      if (info.project.name === 'mobile') {
        expect(layout.scrollWidth).toBeLessThanOrEqual(420);
      }
      await page.screenshot({
        path: `.runtime/trainer-control-review/cockpit-${info.project.name}-${theme}.png`,
        fullPage: true,
        animations: 'disabled',
      });

      // Slope bailout via mode switcher and resume ERG
      await page.getByRole('button', { name: /Slope · Virtual Grade/ }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('+1.5%');
      await page.getByRole('button', { name: /ERG · Auto-Watts/ }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('252W');

      // Control Permission Lost (0xFF) pauses target writes until Reclaim control
      await page.evaluate(() => {
        (
          window as unknown as { __mockKickr: { emitControlLost(): void } }
        ).__mockKickr.emitControlLost();
      });
      await expect(page.getByText('Trainer control permission lost')).toBeVisible();
      const writesDuringControlLost = (await readMockLog(page)).writes.length;
      await page.getByRole('button', { name: 'Increase intensity 5%' }).click();
      await expect(page.getByTestId('trainer-target-value')).toHaveText('264W');
      await page.waitForTimeout(600);
      expect((await readMockLog(page)).writes.length).toBe(writesDuringControlLost);
      await page.getByRole('button', { name: 'Reclaim control' }).click();
      await expect(page.getByText('Trainer control reclaimed.')).toBeVisible();
      await expect
        .poll(async () => (await readMockLog(page)).writes.at(-1))
        .toEqual([0x05, 264 & 0xff, (264 >> 8) & 0xff]);

      // Pause load-release failure stays honest until Retry release succeeds
      await page.evaluate(() => {
        (
          window as unknown as { __mockKickr: { rejectNextRelease(): void } }
        ).__mockKickr.rejectNextRelease();
      });
      await page.getByRole('button', { name: 'Pause' }).click();
      await expect(page.getByText('Paused · load release failed')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry release' })).toBeVisible();
      await page.getByRole('button', { name: 'Retry release' }).click();
      await expect(page.getByText('Paused · flywheel load released')).toBeVisible();
      await expect
        .poll(async () => (await readMockLog(page)).writes.at(-1))
        .toEqual([0x11, 0x00, 0x00, 0x00, 0x00, 40, 51]);

      // Resume then drop connection -> auto-pause + automatic reconnect
      await page.getByRole('button', { name: 'Resume' }).click();
      await page.evaluate(() => {
        (
          window as unknown as { __mockKickr: { dropConnection(): void } }
        ).__mockKickr.dropConnection();
      });
      await expect(page.getByText(/Session paused automatically/)).toBeVisible();
      await expect(disconnect).toBeVisible({ timeout: 5000 });

      await disconnect.click();
      await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeVisible();

      // Verify undated Training plan launch as well
      await page.goto('/plans');
      await openPlanDetails(page, planTitle);
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await page.getByRole('button', { name: 'Ride on trainer' }).click();
      await expect(page).toHaveURL(/\/trainer\?workout=/);
      await expect(page.getByRole('heading', { name: title })).toBeVisible();

      expect(writes).toEqual([]);
    });
  }

  test('runs Quick ERG / Slope mode without selecting a workout', async ({ page }) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);

    await page.goto('/trainer');
    await expect(page.getByRole('heading', { name: 'Smart trainer', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Start ride' }).click();
    const initialTarget = await page.getByTestId('trainer-target-value').textContent();
    const initialWatts = Number(initialTarget?.replace(/\D/g, ''));
    expect(initialWatts).toBeGreaterThanOrEqual(60);

    // Pausing before the first stroke releases the load and ignores watts until Resume.
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('Paused · flywheel load released')).toBeVisible();
    await emitTelemetry(page, 80, 65);
    await expect(page.getByTestId('trainer-power-value')).toHaveText('80W');
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByText(/Pedal to start the timer/)).toBeVisible();
    await emitTelemetry(page, 100, 75);
    await expect(page.getByText(/Pedal to start the timer/)).toHaveCount(0);

    await page.getByRole('button', { name: '+10 W' }).click();
    const nextWatts = initialWatts + 10;
    await expect(page.getByTestId('trainer-target-value')).toHaveText(`${nextWatts}W`);
    await expect
      .poll(async () => (await readMockLog(page)).writes)
      .toContainEqual([0x05, nextWatts & 0xff, (nextWatts >> 8) & 0xff]);

    // Focusing a cockpit button and pressing Space activates that button instead of toggling Pause
    const slopeModeBtn = page.getByRole('button', { name: /Slope · Virtual Grade/ });
    await slopeModeBtn.focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.getByRole('button', { name: 'Increase slope 0.5%' }).click();
    await expect(page.getByTestId('trainer-target-value')).toHaveText('+1.0%');
    await expect
      .poll(async () => (await readMockLog(page)).writes)
      .toContainEqual([0x11, 0x00, 0x00, 100, 0x00, 40, 51]);
    await page.getByRole('button', { name: 'Tempo +3.5%', exact: true }).click();
    await expect(page.getByTestId('trainer-target-value')).toHaveText('+3.5%');
    await expect
      .poll(async () => (await readMockLog(page)).writes)
      .toContainEqual([0x11, 0x00, 0x00, 350 & 0xff, (350 >> 8) & 0xff, 40, 51]);
  });

  test('stops a running session and releases trainer load when switching to an unloadable workout', async ({
    page,
  }) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);

    const date = await page.evaluate(() =>
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
    );
    const brokenId = randomUUID();
    const brokenTitle = `No-steps ride ${brokenId.slice(0, 8)}`;
    await mutate(page, [
      {
        action: 'workout.create',
        values: {
          id: brokenId,
          title: brokenTitle,
          sport: 'cycling',
          sportSubgroup: 'virtual_ride',
          notes: 'Missing structured steps.',
          schedule: { kind: 'independent', date },
          steps: [],
        },
      },
    ]);

    await page.goto('/trainer');
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Start ride' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect
      .poll(async () => (await readMockLog(page)).writes.some((w) => w[0] === 0x05))
      .toBe(true);

    await emitTelemetry(page, 120, 80);
    await expect(page.getByText(/Pedal to start the timer/)).toHaveCount(0);
    // Switch directly to the unloadable workout while running
    await page.getByLabel('Session').selectOption(brokenId);
    await expect(
      page.getByRole('heading', { name: 'Cannot load this workout on the trainer yet' }),
    ).toBeVisible();

    // Trainer load must be released immediately (0.0% simulation grade)
    await expect
      .poll(async () => (await readMockLog(page)).writes.at(-1))
      .toEqual([0x11, 0x00, 0x00, 0x00, 0x00, 40, 51]);

    // Switching back to Quick ERG starts idle (not still running the previous session)
    await page.getByRole('button', { name: 'Switch to Quick ERG / Slope' }).click();
    await expect(page.getByRole('button', { name: 'Start ride' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  });

  test('releases a deferred Screen Wake Lock if acquired after pausing', async ({ page }) => {
    await page.addInitScript(() => {
      const pendingResolvers: Array<() => void> = [];
      let requestCount = 0;
      let releaseCount = 0;
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: {
          request() {
            requestCount += 1;
            return new Promise((resolve) => {
              pendingResolvers.push(() => {
                const sentinel = {
                  released: false,
                  async release() {
                    if (!this.released) {
                      this.released = true;
                      releaseCount += 1;
                    }
                  },
                };
                resolve(sentinel);
              });
            });
          },
        },
      });
      (window as unknown as Record<string, unknown>).__wakeLockMock = {
        resolveAll() {
          while (pendingResolvers.length > 0) pendingResolvers.shift()?.();
        },
        counts: () => ({ requestCount, releaseCount }),
      };
    });
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);

    await page.goto('/trainer');
    await page.getByRole('button', { name: 'Start ride' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __wakeLockMock: { counts(): { requestCount: number; releaseCount: number } };
              }
            ).__wakeLockMock.counts().requestCount,
        ),
      )
      .toBe(1);

    // Pause while wakeLock.request('screen') is still pending, then resolve the deferred lock
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.evaluate(() => {
      (window as unknown as { __wakeLockMock: { resolveAll(): void } }).__wakeLockMock.resolveAll();
    });
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __wakeLockMock: { counts(): { requestCount: number; releaseCount: number } };
              }
            ).__wakeLockMock.counts().releaseCount,
        ),
      )
      .toBe(1);
  });

  for (const theme of ['light', 'dark']) {
    test(
      'rides ramps with a separate HR sensor and saves a single activity in ' + theme,
      async ({ page }, info) => {
        await page.addInitScript(
          (value) => localStorage.setItem('athlete-panel-theme', value),
          theme,
        );
        await installMockKickr(page);
        await login(page);
        await setTrainerActivation(page, true);
        const id = randomUUID();
        const date = await page.evaluate(() =>
          new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
        );
        await mutate(page, [
          {
            action: 'workout.create',
            values: {
              id,
              title: 'Pyramid ' + id.slice(0, 6),
              sport: 'cycling',
              sportSubgroup: 'virtual_ride',
              schedule: { kind: 'independent', date },
              steps: [
                {
                  kind: 'warmup',
                  durationSeconds: 60,
                  target: { kind: 'powerRampPercentFtp', startPercent: 45, endPercent: 85 },
                },
                {
                  kind: 'work',
                  durationSeconds: 30,
                  target: { kind: 'powerPercentFtp', percent: 110 },
                },
                {
                  kind: 'recovery',
                  durationSeconds: 15,
                  target: { kind: 'powerPercentFtp', percent: 50 },
                },
                {
                  kind: 'work',
                  durationSeconds: 30,
                  target: { kind: 'powerWatts', min: 220, max: 250 },
                },
                {
                  kind: 'cooldown',
                  durationSeconds: 45,
                  target: { kind: 'powerRampPercentFtp', startPercent: 75, endPercent: 45 },
                },
              ],
            },
          },
        ]);
        await page.goto('/trainer?workout=' + id);
        await page.getByRole('button', { name: 'Connect trainer' }).click();
        await page.getByRole('button', { name: 'Connect HR' }).click();
        await expect(page.getByRole('button', { name: 'Disconnect HR' })).toBeVisible();
        await page.getByRole('button', { name: 'Mute countdown cues', exact: true }).click();
        const start = Date.now();
        await page.clock.setFixedTime(start);
        await page.getByRole('button', { name: 'Start ride' }).click();
        await emitTelemetry(page, 132, 90);
        await page.evaluate(() =>
          (
            window as unknown as { __mockKickr: { emitHeart(n: number): void } }
          ).__mockKickr.emitHeart(148),
        );
        await expect(page.getByTestId('trainer-heart-rate')).toHaveText('148bpmZ3');
        await expect(page.locator('.trainer-seg-group')).toHaveCount(5);
        await expect(page.locator('.trainer-profile-svg linearGradient')).toHaveCount(2);
        await page.clock.setFixedTime(start + 57000);
        await expect(page.locator('.trainer-countdown')).toHaveText('3');
        await page.clock.setFixedTime(start + 61000);
        await emitTelemetry(page, 251, 91, 144);
        await expect(page.locator('.trainer-seg-group[data-past=true]')).toHaveCount(1);
        await expect(page.locator('.trainer-up-next')).toContainText('Recovery');
        await expect(page.locator('.trainer-up-next')).toContainText('00:15');
        await page.evaluate(() =>
          (
            window as unknown as { __mockKickr: { emitHeart(n: number): void } }
          ).__mockKickr.emitHeart(162),
        );
        await expect(page.getByTestId('trainer-heart-rate')).toHaveText('162bpmZ4');
        const cockpit = page.getByRole('region', { name: 'Live trainer cockpit' });
        if (info.project.name === 'mobile') {
          const bounds = await cockpit.boundingBox();
          expect(bounds?.y).toBeGreaterThanOrEqual(56);
          await expect(page.getByTestId('trainer-heart-rate')).toBeInViewport();
        }
        await cockpit.screenshot({
          path:
            '.runtime/trainer-control-review/profile-' + info.project.name + '-' + theme + '.png',
          animations: 'disabled',
        });
        if (info.project.name === 'desktop') {
          await page.setViewportSize({ width: 820, height: 1180 });
          await expect(page.locator('.trainer-seg-group[data-current=true]')).toHaveCount(1);
          await cockpit.screenshot({
            path: '.runtime/trainer-control-review/profile-tablet-' + theme + '.png',
            animations: 'disabled',
          });
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.evaluate(() =>
          (window as unknown as { __mockKickr: { loseHeart(): void } }).__mockKickr.loseHeart(),
        );
        await expect(page.getByTestId('trainer-heart-rate')).toContainText('144bpm');
        await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Disconnect HR' })).toBeVisible();
        await page.getByRole('button', { name: 'Disconnect HR' }).click();
        const response = page.waitForResponse((r) => r.url().endsWith('/save-ride'));
        await page.clock.setFixedTime(start + 181000);
        const saved = await response;
        expect(saved.ok(), await saved.text()).toBe(true);
        const posted = saved.request().postDataJSON() as TrainerRide;
        expect(posted.heartSamples).toEqual([
          [0, 148],
          [61, 162],
        ]);
        expect(posted.durationSeconds).toBe(180);
        await expect(page.getByText(/Ride saved and linked/)).toBeVisible();
        const state = workspaceStateSchema.parse(
          (
            await (
              await page.request.get(
                '/api/workspace?from=' + date + '&to=' + date + '&workouts=all',
              )
            ).json()
          ).state,
        );
        const completion = state.workouts.find((w) => w.id === id)?.completion;
        expect(completion?.status).toBe('completed');
        expect(state.activities.find((a) => a.id === completion?.activityId)).toMatchObject({
          provider: 'trainer',
          durationSeconds: 180,
          averagePowerWatts: 192,
        });
        expect(completion?.linkMethod).toBe('automatic');
        await page.goto('/activities');
        await page.getByRole('button', { name: 'View Pyramid ' + id.slice(0, 6) }).click();
        const details = page.getByRole('dialog');
        await expect(details.getByText('192 W')).toBeVisible();
        await expect(details.getByRole('heading', { name: 'Heart-rate zones' })).toBeVisible();
      },
    );
  }

  test('Hybrid B previews a future edit, holds a recovery, switches loads and records the extension', async ({
    page,
  }, info) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);
    const { id } = await setupCyclingRide(page);
    await page.goto('/trainer?workout=' + id);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const target = page.getByTestId('trainer-target-value');
    const timer = page.getByTestId('trainer-timer-value');
    await button('Connect trainer').click();
    await expect(button('Disconnect')).toBeVisible();
    const start = Date.now();
    await page.clock.setFixedTime(start);
    await button('Start ride').click();
    await emitTelemetry(page, 0, 0);
    await expect(page.getByText('Pedal to start the timer')).toBeVisible();
    await emitTelemetry(page, 198, 92, 155);
    await expect.poll(async () => (await readMockLog(page)).writes.at(-1)).toEqual([5, 200, 0]);
    const writes = (await readMockLog(page)).writes.length;
    await page.locator('.trainer-seg-group').nth(1).click();
    if (info.project.name === 'desktop') {
      const handle = button('Change power');
      const box = await handle.boundingBox();
      await page.mouse.move(box!.x + 20, box!.y + 20);
      await page.mouse.down();
      await page.mouse.move(box!.x + 20, box!.y - 12, { steps: 5 });
      await page.mouse.up();
      await expect(button('Apply')).toBeEnabled();
      await expect(page.locator('.hb-picked')).toContainText('Preview');
    }
    await button('Edit').click();
    await page.getByLabel('Watts', { exact: true }).fill('275');
    await page.getByLabel('Min rpm').fill('85');
    await page.getByLabel('Max rpm').fill('95');
    await button('Unlimited for selected block').click();
    await expect(target).toHaveText('200W');
    await expect(button('Pause')).toBeInViewport();
    await page.screenshot({
      path: '.runtime/trainer-control-review/edit-' + info.project.name + '.png',
      animations: 'disabled',
    });
    await button('Apply').click();
    await expect(page.locator('.trainer-up-next')).toContainText('275 W');
    await expect(page.locator('.trainer-up-next')).toContainText('85–95 rpm');
    expect((await readMockLog(page)).writes.length).toBe(writes);
    await button('Undo edit').click();
    await expect(page.locator('.trainer-up-next')).toContainText('240 W');
    await button('Ride settings').click();
    await button('2%').click();
    await button('Close panel').click();
    await button('Decrease intensity 2%').click();
    await button('Decrease intensity 2%').click();
    await expect(target).toHaveText('192W');
    await button('Reset target').click();
    await button('Unlimited interval').click();
    await page.clock.setFixedTime(start + 310000);
    await expect(timer).toHaveText('+00:10');
    await expect(target).toHaveText('200W');
    await button('Unlimited interval').click();
    await expect(target).toHaveText('240W');
    await button('Resistance').click();
    await expect.poll(async () => (await readMockLog(page)).writes.at(-1)).toEqual([4, 35, 0]);
    await button('Increase resistance 5%').click();
    await expect.poll(async () => (await readMockLog(page)).writes.at(-1)).toEqual([4, 40, 0]);
    await button('HR+').click();
    await expect(target).toHaveText('145bpm');
    await button('Increase heart rate 5 bpm').click();
    await expect(target).toHaveText('150bpm');
    await expect(page.getByText(/Holding power/)).toBeVisible();
    await button('ERG · Auto-Watts').click();
    await page.clock.setFixedTime(start + 551000);
    await expect(target).toHaveText('120W');
    await button('Unlimited interval').click();
    await page.clock.setFixedTime(start + 750000);
    await expect(timer).toHaveText('+00:20');
    const save = page.waitForRequest((r) => r.url().endsWith('/save-ride'));
    await button('Unlimited interval').click();
    const body = (await save).postDataJSON();
    expect(body).toMatchObject({ durationSeconds: 750, partial: false });
    await expect(page.getByRole('dialog', { name: 'Ride summary' })).toContainText(
      '+00:30 extended',
    );
    await expect(page.getByText(/Ride saved and linked/)).toBeVisible();
    await page.screenshot({
      path: '.runtime/trainer-control-review/summary-' + info.project.name + '.png',
      animations: 'disabled',
    });
  });
  test('HR+ waits for fresh power, makes one bounded change and stops adapting when HR drops out', async ({
    page,
  }) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);
    await page.goto('/trainer');
    const btn = (name: string) => page.getByRole('button', { name, exact: true });
    await btn('Devices').click();
    const sheet = page.getByRole('dialog', { name: 'Devices' });
    await sheet.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(sheet.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await btn('Close panel').click();
    const start = Date.now();
    await page.clock.setFixedTime(start);
    await btn('HR+').click();
    await btn('Start ride').click();
    await expect(page.getByText('Pedal to start the timer')).toBeVisible();
    const targets = async () => (await readMockLog(page)).writes.filter((w) => w[0] === 5);
    await expect.poll(targets).toEqual([[5, 100, 0]]);
    const elapsed = page.getByTestId('trainer-timer-value');
    // HR+ samples once per rendered ride second. Let each tick land before advancing time.
    for (let second = 0; second <= 21; second++) {
      await page.clock.setFixedTime(start + second * 1000);
      await emitTelemetry(page, 100, 80, 115);
      if (second === 0)
        await expect(page.getByTestId('trainer-heart-rate')).toContainText('115bpm');
      await expect(elapsed).toHaveText('00:' + String(second).padStart(2, '0'));
    }
    await expect.poll(targets).toEqual([
      [5, 100, 0],
      [5, 106, 0],
    ]);
    await page.clock.setFixedTime(start + 30000);
    await emitTelemetry(page, 105, 82);
    await expect(page.getByText(/Holding power/)).toBeVisible();
    await page.clock.setFixedTime(start + 57000);
    await emitTelemetry(page, 105, 82);
    await expect(elapsed).toHaveText('00:57');
    await expect(page.getByText(/Holding power/)).toBeVisible();
    expect(await targets()).toHaveLength(2);
    await btn('ERG · Auto-Watts').click();
    await expect.poll(async () => (await targets()).length).toBe(3);
  });
  test('Hybrid B keeps the clock and transport reachable on tablet and landscape phone', async ({
    page,
  }, info) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);
    const { id } = await setupCyclingRide(page);
    await page.goto('/trainer?workout=' + id);
    await page.getByRole('button', { name: 'Start ride' }).click();
    for (const [width, height] of [
      [1024, 768],
      [844, 390],
      [390, 844],
      [360, 740],
    ]) {
      await page.setViewportSize({ width, height });
      await page.getByRole('button', { name: 'Full screen', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
      await page.locator('.trainer-seg-group').nth(1).click();
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Unlimited interval', exact: true }),
      ).toBeInViewport();
      await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeInViewport();
      await expect(
        page.getByRole('button', { name: 'Next interval', exact: true }),
      ).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const fields = await page.locator('#hb-edit').boundingBox();
      const controls = await page.locator('.hb-footer').boundingBox();
      expect(fields!.y + fields!.height).toBeLessThanOrEqual(controls!.y + 1);
      await page.screenshot({
        path:
          '.runtime/trainer-control-review/full-edit-' + info.project.name + '-' + width + '.png',
        animations: 'disabled',
      });
      await page.getByRole('button', { name: 'Close selection' }).click();
      await page.getByRole('button', { name: 'Exit full screen' }).click();
    }
  });
  test('customizes cycling power zones and restores automatic values', async ({ page }) => {
    await login(page);
    await page.goto('/settings?tab=profile');
    const limits = page.getByLabel('Cycling power zones · % FTP');
    const save = page.getByRole('button', { name: 'Save profile', exact: true });
    await limits.fill('55, 55, 85, 100, 120, 140');
    await save.click();
    await expect(page.getByText(/Enter six increasing/)).toBeVisible();
    await limits.fill('50, 70, 85, 100, 120, 140');
    await save.click();
    await expect(page.getByText('Profile saved.')).toBeVisible();
    await page.reload();
    await expect(limits).toHaveValue('50, 70, 85, 100, 120, 140');
    await page.getByRole('button', { name: 'Reset power zones' }).click();
    await expect(limits).toHaveValue('55, 75, 90, 105, 120, 150');
    await save.click();
    await expect(page.getByText('Profile saved.')).toBeVisible();
  });

  for (const phase of ['waiting', 'running', 'paused']) {
    test(`keeps the original ride when the workout disappears while ${phase}`, async ({ page }) => {
      await installMockKickr(page);
      await login(page);
      await setTrainerActivation(page, true);
      const { id, title } = await setupCyclingRide(page);
      await page.goto('/trainer?workout=' + id);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const timer = page.getByTestId('trainer-timer-value');
      await button('Connect trainer').click();
      await expect(button('Disconnect')).toBeVisible();
      const start = Date.now();
      await page.clock.setFixedTime(start);
      await button('Start ride').click();
      const pedal = async () => {
        await emitTelemetry(page, 196, 90, 141);
        await expect(page.getByTestId('trainer-heart-rate')).toContainText('141bpm');
        await page.clock.setFixedTime(start + 12000);
        await expect(timer).toHaveText('04:48');
      };
      if (phase !== 'waiting') await pedal();
      if (phase === 'paused') await button('Pause').click();

      // Another tab deletes the workout. Returning to the ride refreshes the workspace.
      await mutate(page, [{ action: 'workout.delete', id, expectedRevision: 1 }]);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(page.locator(`optgroup option[value="${id}"]`)).toHaveCount(0);
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Workout issues' })).toHaveCount(0);
      if (phase === 'waiting') {
        await expect(page.getByText('Pedal to start the timer')).toBeVisible();
        await pedal();
      }
      await page.clock.setFixedTime(start + 20000);
      await expect(timer).toHaveText(phase === 'paused' ? '04:48' : '04:40');
      await expect(button(phase === 'paused' ? 'Resume' : 'Pause')).toBeVisible();
      await button('Finish ride').click();
      const saving = page.waitForResponse((r) => r.url().endsWith('/save-ride'));
      await button('Confirm finish').click();
      const response = await saving;
      expect(response.request().postDataJSON()).toMatchObject({
        workout: { id, expectedRevision: 1 },
        title,
        partial: true,
        durationSeconds: phase === 'paused' ? 12 : 20,
        averagePowerWatts: 196,
        heartSamples: [[0, 141]],
      });
      expect(await response.json()).toMatchObject({ link: 'conflict' });
      await expect(page.getByText(/Ride saved separately/)).toBeVisible();
    });
  }

  test('recovers a partial ride after server failure and reload without a heart sensor', async ({
    page,
  }) => {
    await login(page);
    await setTrainerActivation(page, true);
    const { id } = await setupCyclingRide(page);
    await page.goto('/trainer?workout=' + id);
    const path = '**/api/plugins/activity-records/save-ride';
    let original: TrainerRide | undefined;
    await page.route(path, async (route) => {
      original = route.request().postDataJSON() as TrainerRide;
      await route.abort();
    });
    await page.getByRole('button', { name: 'Start ride' }).click();
    await page.getByRole('button', { name: 'Finish ride' }).click();
    await page.getByRole('button', { name: 'Confirm finish' }).click();
    await expect(page.getByText(/Ride stored on this device/)).toBeVisible();
    expect(original).toMatchObject({ partial: true, heartSamples: [] });
    await page.unroute(path);
    const retry = page.waitForResponse((r) => r.url().endsWith('/save-ride') && r.ok());
    await page.goto('/calendar');
    const ack = await retry;
    expect(ack.request().postDataJSON()).toEqual(original);
    expect(await ack.json()).toMatchObject({ link: 'linked' });
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve) => {
            const open = indexedDB.open('athlete-panel-trainer-v1');
            open.onsuccess = () => resolve(open.result);
          });
          const count = db.transaction('pending').objectStore('pending').count();
          db.close();
          return new Promise<number>((resolve) => {
            count.onsuccess = () => resolve(count.result);
          });
        }),
      )
      .toBe(0);
  });

  test('waits for fresh watts on Resume and saves both efforts when finishing during another wait', async ({
    page,
  }) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);
    const { id } = await setupCyclingRide(page);
    await page.goto('/trainer?workout=' + id);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const timer = page.getByTestId('trainer-timer-value');
    const waiting = page.getByText('Pedal to resume the timer');
    await button('Connect trainer').click();
    await expect(button('Disconnect')).toBeVisible();
    const start = Date.now();
    await page.clock.setFixedTime(start);
    await button('Start ride').click();
    await emitTelemetry(page, 180, 90, 134);
    await expect(page.getByText('Riding · REC')).toBeVisible();
    await page.clock.setFixedTime(start + 12000);
    await expect(timer).toHaveText('04:48');
    await button('Pause').click();
    await emitTelemetry(page, 300, 90, 150);
    await button('Resume').click();
    await expect(waiting).toBeVisible();
    await page.clock.setFixedTime(start + 20000);
    await emitTelemetry(page, null, 60);
    await emitTelemetry(page, 0, 65, 145);
    await page.clock.setFixedTime(start + 30000);
    await expect(waiting).toBeVisible();
    await expect(timer).toHaveText('04:48');
    await emitTelemetry(page, 220, 92, 142);
    await expect(waiting).toHaveCount(0);
    await page.clock.setFixedTime(start + 38000);
    await expect(timer).toHaveText('04:40');
    await button('Pause').click();
    await button('Resume').click();
    await expect(waiting).toBeVisible();
    await page.clock.setFixedTime(start + 60000);
    await button('Finish ride').click();
    const saving = page.waitForResponse((r) => r.url().endsWith('/save-ride'));
    await button('Confirm finish').click();
    const response = await saving;
    expect(response.ok(), await response.text()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({
      startedAt: new Date(start).toISOString(),
      durationSeconds: 20,
      averagePowerWatts: 200,
      heartSamples: [
        [0, 134],
        [12, 142],
      ],
      partial: true,
    });
  });

  for (const phase of ['waiting for power', 'riding']) {
    test(`Disconnect pauses the timer while ${phase} until the rider resumes`, async ({ page }) => {
      await installMockKickr(page);
      await login(page);
      await setTrainerActivation(page, true);
      await page.goto('/trainer');
      const connect = page.getByRole('button', { name: 'Connect trainer' });
      const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
      const timer = page.getByTestId('trainer-timer-value');
      const waiting = page.getByText(/Pedal to (start|resume) the timer/);
      const resume = page.getByRole('button', { name: 'Resume' });
      await connect.click();
      await expect(disconnect).toBeVisible();

      const start = Date.now();
      await page.clock.setFixedTime(start);
      await page.getByRole('button', { name: 'Start ride' }).click();
      await expect(waiting).toBeVisible();
      if (phase === 'riding') {
        await emitTelemetry(page, 180, 90);
        await expect(waiting).toHaveCount(0);
      }
      await page.clock.setFixedTime(start + 10000);
      const elapsed = phase === 'riding' ? '00:10' : '00:00';
      await expect(timer).toHaveText(elapsed);

      await disconnect.click();
      await expect(page.getByText('Paused · timer stopped')).toBeVisible();
      await expect(resume).toBeVisible();
      await expect(waiting).toHaveCount(0);
      await expect
        .poll(async () => (await readMockLog(page)).writes.at(-1))
        .toEqual([0x11, 0, 0, 0, 0, 40, 51]);

      // Neither a minute offline nor fresh watts on reconnect count toward the ride.
      await page.clock.setFixedTime(start + 70000);
      await connect.click();
      await expect(disconnect).toBeVisible();
      await emitTelemetry(page, 135, 80);
      await expect(page.getByTestId('trainer-power-value')).toHaveText('135W');
      await expect(resume).toBeVisible();
      await expect(timer).toHaveText(elapsed);
      await resume.click();
      await expect(waiting).toBeVisible();
      await page.clock.setFixedTime(start + 80000);
      await expect(timer).toHaveText(elapsed);
      await emitTelemetry(page, 150, 85);
      await expect(waiting).toHaveCount(0);
      await page.clock.setFixedTime(start + 85000);
      await expect(timer).toHaveText(phase === 'riding' ? '00:15' : '00:05');
    });
  }

  test('handles telemetry ticks, visibilitychange catch-up, pagehide release, and terminal reconnect-failed state', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const realNow = Date.now.bind(Date);
      let clockOffsetMs = 0;
      Date.now = () => realNow() + clockOffsetMs;

      // Suppress the 250 ms foreground ticker so only telemetry & visibilitychange can advance elapsed time
      const realSetInterval = window.setInterval.bind(window);
      window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 250) return 0;
        return realSetInterval(handler, timeout, ...args);
      }) as typeof window.setInterval;

      (window as unknown as Record<string, unknown>).__clockMock = {
        advance(ms: number) {
          clockOffsetMs += ms;
        },
      };
    });
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);

    await page.goto('/trainer');
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();

    // Neither pre-start watts, a cadence-only packet carrying cached watts, nor 0 W start the clock.
    await emitTelemetry(page, 150, 80);
    await page.getByRole('button', { name: 'Start ride' }).click();
    const waiting = page.getByText(/Pedal to start the timer/);
    await expect(waiting).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __clockMock: { advance(ms: number): void } }).__clockMock.advance(
        60000,
      );
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await emitTelemetry(page, null, 65);
    await expect(page.getByTestId('trainer-cadence-value')).toHaveText('65rpm');
    await expect(waiting).toBeVisible();
    await emitTelemetry(page, 0, 0);
    await expect(page.getByTestId('trainer-power-value')).toHaveText('0W');
    await expect(waiting).toBeVisible();
    await expect(page.getByTestId('trainer-timer-value')).toHaveText('00:00');
    await emitTelemetry(page, 185, 88);
    await expect(waiting).toHaveCount(0);
    await expect(page.getByTestId('trainer-timer-value')).toHaveText('00:00');

    // 1. Coasting still advances the clock even when setInterval is throttled.
    await page.evaluate(() => {
      (window as unknown as { __clockMock: { advance(ms: number): void } }).__clockMock.advance(
        4000,
      );
    });
    await emitTelemetry(page, 0, 0);
    await expect(page.getByTestId('trainer-timer-value')).toHaveText('00:04');

    // 2. visibilitychange catch-up advances elapsed time immediately when returning to the tab
    await page.evaluate(() => {
      (window as unknown as { __clockMock: { advance(ms: number): void } }).__clockMock.advance(
        6000,
      );
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('trainer-timer-value')).toHaveText('00:10');

    // 3. pagehide triggers best-effort load release and GATT disconnect
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
    });
    await expect
      .poll(async () => (await readMockLog(page)).writes.at(-1))
      .toEqual([0x11, 0x00, 0x00, 0x00, 0x00, 40, 51]);
    await expect
      .poll(async () => (await readMockLog(page)).events.includes('gatt:disconnect'))
      .toBe(true);
    await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeVisible();
    // pagehide bypasses the Disconnect button, so the transport event itself must pause the ride.
    await expect(page.getByText('Paused · timer stopped')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();

    // 4. Exhausting all 4 reconnect attempts exits Reconnecting cleanly and restores Connect trainer
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await page.evaluate(() => {
      const mock = (
        window as unknown as {
          __mockKickr: { setFailConnect(fail: boolean): void; dropConnection(): void };
        }
      ).__mockKickr;
      // Accelerate only the reconnect delays. The 5 s telemetry expiry must stay real.
      const realSetTimeout = window.setTimeout.bind(window);
      const backoff = new Set([1000, 2000, 4000, 8000]);
      window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        const delay = timeout !== undefined && backoff.has(timeout) ? 25 : timeout;
        return realSetTimeout(handler, delay, ...args);
      }) as typeof window.setTimeout;
      mock.setFailConnect(true);
      mock.dropConnection();
    });
    await expect(
      page.getByText(/Could not reconnect to the trainer after 4 attempts/),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeEnabled();
  });

  test('offers Retry target on rejected ERG writes and pauses honestly during control-lost', async ({
    page,
  }) => {
    await installMockKickr(page);
    await login(page);
    await setTrainerActivation(page, true);

    await page.goto('/trainer');
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Start ride' }).click();
    const initialTarget = await page.getByTestId('trainer-target-value').textContent();
    const initialWatts = Number(initialTarget?.replace(/\D/g, ''));
    const nextWatts = initialWatts + 10;

    // Rejected active target write exposes a Retry target button that resends the exact target
    await page.evaluate(() => {
      (
        window as unknown as { __mockKickr: { rejectNextPower(): void } }
      ).__mockKickr.rejectNextPower();
    });
    await page.getByRole('button', { name: '+10 W' }).click();
    await expect(page.getByRole('button', { name: 'Retry target' })).toBeVisible();
    await page.getByRole('button', { name: 'Retry target' }).click();
    await expect(page.getByRole('button', { name: 'Retry target' })).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await readMockLog(page)).writes.filter(
            (w) =>
              w[0] === 0x05 && w[1] === (nextWatts & 0xff) && w[2] === ((nextWatts >> 8) & 0xff),
          ).length,
      )
      .toBe(2);

    // Pausing during control-lost must NOT claim releasing flywheel load; reclaiming then releases
    await page.evaluate(() => {
      (
        window as unknown as { __mockKickr: { emitControlLost(): void } }
      ).__mockKickr.emitControlLost();
    });
    await expect(page.getByText('Trainer control permission lost')).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('Paused · reclaim control to release load')).toBeVisible();
    await expect(
      page.getByText('Trainer control lost · reclaim control or disconnect to release load'),
    ).toBeVisible();
    await expect(page.getByText(/releasing flywheel load/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Reclaim control' }).click();
    await expect(page.getByText('Paused · flywheel load released')).toBeVisible();
    await expect
      .poll(async () => (await readMockLog(page)).writes.at(-1))
      .toEqual([0x11, 0x00, 0x00, 0x00, 0x00, 40, 51]);
  });

  test('disables ERG and switches to Slope on simulation-only trainers', async ({ page }) => {
    await installMockKickr(page, { targetFeatures: 1 << 13 });
    await login(page);
    await setTrainerActivation(page, true);

    await page.goto('/trainer');
    await page.getByRole('button', { name: 'Connect trainer' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await expect(
      page.getByText(/does not advertise FTMS ERG power control/i).first(),
    ).toBeVisible();

    const ergBtn = page.getByRole('button', { name: /ERG · Auto-Watts/ });
    const slopeBtn = page.getByRole('button', { name: /Slope · Virtual Grade/ });
    await expect(ergBtn).toBeDisabled();
    await expect(slopeBtn).toHaveAttribute('aria-pressed', 'true');

    // Pressing E must not re-enable ERG; starting the ride sends simulation grade and never 0x05
    await page.keyboard.press('e');
    await expect(slopeBtn).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Start ride' }).click();
    await expect
      .poll(async () => (await readMockLog(page)).writes)
      .toContainEqual([0x11, 0x00, 0x00, 50, 0x00, 40, 51]);
    expect((await readMockLog(page)).writes.some((w) => w[0] === 0x05)).toBe(false);
  });

  test('shows clear Chromium guidance and read-only preview when navigator.bluetooth is absent', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: undefined });
    });
    await login(page);
    await setTrainerActivation(page, true);
    const { id, title } = await setupCyclingRide(page);

    await page.goto(`/trainer?workout=${encodeURIComponent(id)}`);
    await expect(page.getByText('Web Bluetooth is unavailable in this browser')).toBeVisible();
    await expect(page.getByText(/Chrome, Edge, Brave, or Opera/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeDisabled();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  });

  test('hides Ride on trainer on rest days and non-cycling workouts', async ({ page }) => {
    await login(page);
    await setTrainerActivation(page, true);
    const date = await page.evaluate(() =>
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
    );
    const suffix = randomUUID().slice(0, 8);
    const titles = [`Rest ${suffix}`, `Run ${suffix}`];
    await mutate(page, [
      {
        action: 'workout.create',
        values: {
          title: titles[0],
          kind: 'rest',
          sport: null,
          schedule: { kind: 'independent', date },
        },
      },
      {
        action: 'workout.create',
        values: { title: titles[1], sport: 'running', schedule: { kind: 'independent', date } },
      },
    ]);
    for (const title of titles) {
      await page.goto('/calendar');
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Ride on trainer' })).toHaveCount(0);
    }
  });
});
